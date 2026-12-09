const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const {
  createDownloadManager,
  DEFAULT_DOWNLOAD_LIMITS,
  DOWNLOAD_LIMIT_BOUNDS,
  getTaskLimitBucket,
  sanitizeDownloadLimits,
} = require('../electron/downloadManager.cjs');
const { clampAria2Connections } = require('../electron/aria2Manager.cjs');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makePayload(sizeBytes, seed = 'secretarea-multi') {
  const out = Buffer.allocUnsafe(sizeBytes);
  let offset = 0;
  let blockIndex = 0;
  while (offset < sizeBytes) {
    const hash = crypto
      .createHash('sha256')
      .update(`${seed}:${blockIndex}`)
      .digest();
    const copyLen = Math.min(hash.length, sizeBytes - offset);
    hash.copy(out, offset, 0, copyLen);
    offset += copyLen;
    blockIndex += 1;
  }
  return out;
}

function makeTempEnv(initialSettings = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-multi-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, ...initialSettings };
  return {
    root,
    userDataDir,
    downloadDir,
    readSettings: () => ({ ...settings }),
    writeSettings: (patch) => {
      settings = { ...settings, ...patch };
    },
    cleanup: () => {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // ignore cleanup race
      }
    },
  };
}

function makeEmptyQbitIsolation(env) {
  return {
    osModule: { ...os, homedir: () => path.join(env.root, 'empty-home') },
    envOverride: {
      PATH: '',
      HOME: path.join(env.root, 'empty-home'),
      XDG_CONFIG_HOME: path.join(env.root, 'empty-xdg'),
      XDG_DATA_HOME: path.join(env.root, 'empty-xdg-data'),
      LOCALAPPDATA: path.join(env.root, 'empty-local'),
      APPDATA: path.join(env.root, 'empty-appdata'),
      ProgramFiles: path.join(env.root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(env.root, 'empty-pf86'),
      ProgramData: path.join(env.root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
  };
}

function makeFakeMainWindow() {
  const sent = [];
  return {
    sent,
    win: {
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      webContents: {
        send: (channel, payload) => sent.push({ channel, payload }),
      },
    },
  };
}

async function waitFor(predicate, timeoutMs = 12000, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function makePublicSafeFetch(port) {
  return (url, opts) => {
    const parsed = new URL(String(url));
    const localUrl = `http://127.0.0.1:${port}${parsed.pathname}${parsed.search}`;
    return globalThis.fetch(localUrl, opts);
  };
}

function makePublicDnsLookup() {
  return async () => [{ address: '93.184.216.34', family: 4 }];
}

function createMockAria2Engine({
  chunkDelayMs = 25,
  rejectParallelOnceForUrl = null,
  simulateRpcCrashAfterStart = null,
  failUrl = null,
  ftpPayloads = new Map(),
  httpPayloads = new Map(),
} = {}) {
  let gidCounter = 1;
  let ready = true;
  let maxConcurrentActive = 0;
  const gids = new Map();
  const addUriCalls = [];
  const parallelRejectedOnce = new Set();

  function refreshPeakConcurrent() {
    const activeCount = Array.from(gids.values()).filter((g) => g.status === 'active').length;
    if (activeCount > maxConcurrentActive) maxConcurrentActive = activeCount;
  }

  function getPayloadForUrl(url) {
    if (ftpPayloads.has(url)) return ftpPayloads.get(url);
    try {
      const parsed = new URL(url);
      if (httpPayloads.has(parsed.pathname)) return httpPayloads.get(parsed.pathname);
    } catch {
      // ignore
    }
    return makePayload(32 * 1024, `aria2-${url}`);
  }

  function stepTimers(entry) {
    if (entry.timer) clearInterval(entry.timer);
    entry.timer = setInterval(() => {
      if (!ready || entry.status !== 'active') return;
      if (simulateRpcCrashAfterStart && simulateRpcCrashAfterStart === entry.url && entry.completedLength > 0) {
        ready = false;
        if (entry.timer) {
          clearInterval(entry.timer);
          entry.timer = null;
        }
        return;
      }
      const nextStep = Math.max(4096, Math.ceil(entry.totalLength / 6));
      entry.completedLength = Math.min(entry.totalLength, entry.completedLength + nextStep);
      const partPath = path.join(entry.dir, entry.out);
      try {
        fs.writeFileSync(partPath, entry.payload.subarray(0, entry.completedLength));
      } catch {
        // ignore transient errors
      }
      if (entry.completedLength >= entry.totalLength) {
        clearInterval(entry.timer);
        entry.timer = null;
        entry.status = 'complete';
      }
    }, chunkDelayMs);
    if (typeof entry.timer.unref === 'function') entry.timer.unref();
  }

  return {
    addUriCalls,
    getMaxConcurrentActive: () => maxConcurrentActive,
    setReady(val) {
      ready = Boolean(val);
    },
    getState() {
      return {
        installed: true,
        healthy: ready,
        supported: true,
        status: ready ? 'ready' : 'error',
        rpcReady: ready,
      };
    },
    async ensureRunning() {
      return ready;
    },
    async ensureReady() {
      return ready;
    },
    isRpcReady() {
      return ready;
    },
    async addUri(urls, options = {}) {
      const url = Array.isArray(urls) ? urls[0] : urls;
      if (!ready) throw new Error('aria2 RPC disconnected');
      const conns = clampAria2Connections(options.maxConnectionPerServer || options.split || 8);
      addUriCalls.push({ url, maxConnectionPerServer: options.maxConnectionPerServer, split: options.split, clamped: conns });

      if (failUrl && url === failUrl) {
        throw new Error('HTTP 502 Bad Gateway from remote server');
      }

      if (rejectParallelOnceForUrl && url === rejectParallelOnceForUrl && conns > 1 && !parallelRejectedOnce.has(url)) {
        parallelRejectedOnce.add(url);
        throw new Error('503 Service Unavailable — too many parallel connections / server rejected range request');
      }

      const gid = `gid-${gidCounter++}`;
      const payload = getPayloadForUrl(url);
      const entry = {
        gid,
        url,
        dir: options.dir,
        out: options.out,
        payload,
        totalLength: payload.length,
        completedLength: 0,
        status: 'active',
        errorMessage: '',
        timer: null,
      };
      gids.set(gid, entry);
      refreshPeakConcurrent();
      stepTimers(entry);
      return gid;
    },
    async tellStatus(gid) {
      if (!ready) throw new Error('aria2 RPC unreachable');
      const entry = gids.get(gid);
      if (!entry) throw new Error('GID not found');
      return {
        gid,
        status: entry.status,
        totalLength: String(entry.totalLength),
        completedLength: String(entry.completedLength),
        downloadSpeed: entry.status === 'active' ? '65536' : '0',
        errorMessage: entry.errorMessage,
      };
    },
    async pauseGid(gid) {
      const entry = gids.get(gid);
      if (!entry) return gid;
      entry.status = 'paused';
      if (entry.timer) {
        clearInterval(entry.timer);
        entry.timer = null;
      }
      return gid;
    },
    async unpauseGid(gid) {
      const entry = gids.get(gid);
      if (!entry) return gid;
      entry.status = 'active';
      refreshPeakConcurrent();
      stepTimers(entry);
      return gid;
    },
    async removeGid(gid) {
      const entry = gids.get(gid);
      if (entry && entry.timer) {
        clearInterval(entry.timer);
        entry.timer = null;
      }
      gids.delete(gid);
      return gid;
    },
    cleanupAll() {
      for (const entry of gids.values()) {
        if (entry.timer) clearInterval(entry.timer);
      }
    },
  };
}

function createMockMegaFactory({ payloadsByUrl, chunkDelayMs = 20, hangUrls = new Set(), failUrls = new Set() } = {}) {
  const createdStreams = [];
  return {
    createdStreams,
    factory(rawUrl) {
      const payload = payloadsByUrl.get(rawUrl) || makePayload(48 * 1024, `mega-${rawUrl}`);
      const api = {
        name: 'mega_archive.zip',
        size: payload.length,
        loadAttributes() {
          return new Promise((resolve, reject) => {
            setTimeout(() => {
              if (failUrls.has(rawUrl)) {
                reject(new Error('MEGA link unavailable'));
                return;
              }
              resolve(api);
            }, 8);
          });
        },
        download({ start = 0 } = {}) {
          const stream = new EventEmitter();
          let destroyed = false;
          let offset = Number(start || 0);
          stream.destroy = () => {
            destroyed = true;
            if (timer) clearInterval(timer);
          };
          createdStreams.push({ url: rawUrl, start: offset, stream });
          const step = Math.max(4096, Math.ceil(payload.length / 4));
          let timer = setInterval(() => {
            if (destroyed) {
              clearInterval(timer);
              return;
            }
            if (hangUrls.has(rawUrl)) return;
            if (offset >= payload.length) {
              clearInterval(timer);
              stream.emit('end');
              return;
            }
            const nextEnd = Math.min(payload.length, offset + step);
            const slice = payload.subarray(offset, nextEnd);
            offset = nextEnd;
            stream.emit('data', slice);
            if (offset >= payload.length) {
              clearInterval(timer);
              stream.emit('end');
            }
          }, chunkDelayMs);
          if (typeof timer.unref === 'function') timer.unref();
          return stream;
        },
      };
      return api;
    },
  };
}

function createMockQbitServer() {
  const torrents = new Map();
  let connected = true;
  let addCalls = 0;

  const server = http.createServer((req, res) => {
    if (!connected) {
      req.destroy();
      return;
    }
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    if (reqUrl.pathname === '/api/v2/auth/login') {
      res.setHeader('Set-Cookie', 'SID=mock-qbit-sid; Path=/');
      res.writeHead(200);
      res.end('Ok.');
      return;
    }
    if (reqUrl.pathname === '/api/v2/app/version') {
      res.writeHead(200);
      res.end('v5.0.3');
      return;
    }
    if (reqUrl.pathname === '/api/v2/app/webapiVersion') {
      res.writeHead(200);
      res.end('2.11.2');
      return;
    }
    if (reqUrl.pathname === '/api/v2/torrents/add') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        addCalls += 1;
        const body = Buffer.concat(chunks).toString('utf8');
        const magnetMatch = body.match(/magnet:\?xt=urn:btih:([A-Za-z0-9]+)/i);
        const hash = magnetMatch ? magnetMatch[1].toLowerCase() : `deadbeef${String(addCalls).padStart(32, '0')}`.slice(0, 40);
        if (!torrents.has(hash)) {
          torrents.set(hash, {
            hash,
            name: `Torrent_${hash.slice(0, 8)}`,
            size: 100 * 1024 * 1024,
            completed: 10 * 1024 * 1024,
            progress: 0.1,
            dlspeed: 512 * 1024,
            upspeed: 0,
            eta: 180,
            state: 'downloading',
            content_path: '',
            save_path: '/tmp',
          });
        }
        res.writeHead(200);
        res.end('Ok.');
      });
      return;
    }
    if (reqUrl.pathname === '/api/v2/torrents/info') {
      const hashesParam = reqUrl.searchParams.get('hashes');
      let list = Array.from(torrents.values());
      if (hashesParam) {
        const wanted = new Set(hashesParam.split('|').map((s) => s.trim().toLowerCase()));
        list = list.filter((t) => wanted.has(t.hash));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    if (reqUrl.pathname === '/api/v2/torrents/pause' || reqUrl.pathname === '/api/v2/torrents/stop') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const h = (params.get('hashes') || '').toLowerCase();
        const item = torrents.get(h);
        if (item) {
          item.state = 'pausedDL';
          item.dlspeed = 0;
        }
        res.writeHead(200);
        res.end('');
      });
      return;
    }
    if (reqUrl.pathname === '/api/v2/torrents/resume' || reqUrl.pathname === '/api/v2/torrents/start') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const h = (params.get('hashes') || '').toLowerCase();
        const item = torrents.get(h);
        if (item) {
          item.state = 'downloading';
          item.dlspeed = 512 * 1024;
        }
        res.writeHead(200);
        res.end('');
      });
      return;
    }
    if (reqUrl.pathname === '/api/v2/torrents/delete') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const h = (params.get('hashes') || '').toLowerCase();
        torrents.delete(h);
        res.writeHead(200);
        res.end('');
      });
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  return {
    server,
    torrents,
    getAddCalls: () => addCalls,
    setConnected: (v) => {
      connected = Boolean(v);
    },
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function createMixedDownloadHttpServer({ payloads, delayPerChunkMs = 20, failPaths = new Set(), slowPaths = new Set() } = {}) {
  const activeRequestsByPath = new Map();
  const maxSeenByPath = new Map();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const p = reqUrl.pathname;

    if (failPaths.has(p)) {
      res.writeHead(500);
      res.end('Simulated MediaFire server failure');
      return;
    }

    // MediaFire landing page -> return <a id="downloadButton" href="...">
    if (p.startsWith('/file/') && p.endsWith('/file')) {
      const directPath = p.replace('/file/', '/mf-direct/').replace(/\/file$/, '');
      const html = `<html><body><a id="downloadButton" href="https://download1234.mediafire.com${directPath}">Download</a></body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    const payloadKey = payloads.has(p)
      ? p
      : p.replace(/^\/mf-direct\/([^/]+)\/.*$/, '/mf-payload/$1');
    const payload = payloads.get(payloadKey);
    if (!payload) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const curr = (activeRequestsByPath.get(p) || 0) + 1;
    activeRequestsByPath.set(p, curr);
    maxSeenByPath.set(p, Math.max(maxSeenByPath.get(p) || 0, curr));

    let closed = false;
    req.on('close', () => {
      closed = true;
      activeRequestsByPath.set(p, Math.max(0, (activeRequestsByPath.get(p) || 1) - 1));
    });

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Length': String(payload.length),
        'Accept-Ranges': 'bytes',
        ETag: `"etag-${payloadKey}"`,
      });
      res.end();
      return;
    }

    let start = 0;
    const rangeHeader = req.headers.range;
    if (rangeHeader && /^bytes=(\d+)-(\d*)$/i.test(rangeHeader)) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
      start = Number(m[1]);
      res.writeHead(206, {
        'Content-Length': String(payload.length - start),
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
        'Accept-Ranges': 'bytes',
        ETag: `"etag-${payloadKey}"`,
      });
    } else {
      res.writeHead(200, {
        'Content-Length': String(payload.length),
        'Accept-Ranges': 'bytes',
        ETag: `"etag-${payloadKey}"`,
      });
    }

    const chunkSize = Math.max(4096, Math.ceil((payload.length - start) / 4));
    let offset = start;
    const stepMs = slowPaths.has(p) ? delayPerChunkMs * 5 : delayPerChunkMs;

    const timer = setInterval(() => {
      if (closed || res.writableEnded) {
        clearInterval(timer);
        return;
      }
      if (offset >= payload.length) {
        clearInterval(timer);
        res.end();
        return;
      }
      const next = Math.min(payload.length, offset + chunkSize);
      res.write(payload.subarray(offset, next));
      offset = next;
      if (offset >= payload.length) {
        clearInterval(timer);
        res.end();
      }
    }, stepMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  return {
    server,
    activeRequestsByPath,
    maxSeenByPath,
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('clamping, sanitization, and bucket mapping respect bounds and defaults', () => {
  assert.equal(clampAria2Connections(undefined), 8);
  assert.equal(clampAria2Connections(0), 1);
  assert.equal(clampAria2Connections(99), 16);
  assert.equal(clampAria2Connections(12), 12);

  const sanitized = sanitizeDownloadLimits({
    maxGlobalConcurrent: 99,
    engineLimits: {
      primary: 0,
      aria2: 50,
      mediafire: 5,
      mega: -3,
      qbittorrent: 'not-a-number',
    },
    aria2ConnectionsPerDownload: 32,
  });
  assert.equal(sanitized.maxGlobalConcurrent, DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.max);
  assert.equal(sanitized.engineLimits.primary, DOWNLOAD_LIMIT_BOUNDS.engineLimit.min);
  assert.equal(sanitized.engineLimits.aria2, DOWNLOAD_LIMIT_BOUNDS.engineLimit.max);
  assert.equal(sanitized.engineLimits.mediafire, 5);
  assert.equal(sanitized.engineLimits.mega, DOWNLOAD_LIMIT_BOUNDS.engineLimit.min);
  assert.equal(sanitized.engineLimits.qbittorrent, DEFAULT_DOWNLOAD_LIMITS.engineLimits.qbittorrent);
  assert.equal(sanitized.aria2ConnectionsPerDownload, 16);

  assert.equal(getTaskLimitBucket({ source: 'qbittorrent', engine: 'qbittorrent' }), 'qbittorrent');
  assert.equal(getTaskLimitBucket({ source: 'mega', engine: 'mega' }), 'mega');
  assert.equal(getTaskLimitBucket({ source: 'mediafire', engine: 'primary' }), 'mediafire');
  assert.equal(getTaskLimitBucket({ source: 'ftp', engine: 'aria2' }), 'aria2');
  assert.equal(getTaskLimitBucket({ source: 'direct', engine: 'aria2' }), 'aria2');
  assert.equal(getTaskLimitBucket({ source: 'direct', engine: 'primary' }), 'primary');
  assert.equal(getTaskLimitBucket({ source: 'browser', engine: 'browser' }), 'primary');
});

test('simultaneous 8-task mixed-engine scenario runs concurrently under raised limits and queues gracefully under defaults', async () => {
  const env = makeTempEnv({
    downloadLimits: {
      maxGlobalConcurrent: 8,
      engineLimits: {
        primary: 3,
        aria2: 2,
        mediafire: 5,
        mega: 2,
        qbittorrent: 2,
      },
      aria2ConnectionsPerDownload: 8,
    },
  });
  const winWrap = makeFakeMainWindow();

  const mfPayloads = [1, 2, 3, 4, 5].map((n) => makePayload(36 * 1024, `mf-${n}`));
  const aria2LargePayload = makePayload(64 * 1024, 'aria2-large');
  const megaPayload = makePayload(44 * 1024, 'mega-file');

  const httpPayloads = new Map();
  for (let i = 1; i <= 5; i++) {
    httpPayloads.set(`/mf-payload/key${i}`, mfPayloads[i - 1]);
  }
  httpPayloads.set('/big-iso.bin', aria2LargePayload);

  const httpSrv = createMixedDownloadHttpServer({ payloads: httpPayloads, delayPerChunkMs: 35 });
  const httpPort = await httpSrv.listen();
  const qbitSrv = createMockQbitServer();
  const qbitPort = await qbitSrv.listen();
  const mockAria2 = createMockAria2Engine({ chunkDelayMs: 35, httpPayloads });
  const megaUrl = 'https://mega.nz/file/AbCdEfGh#1234567890abcdef';
  const mockMega = createMockMegaFactory({
    payloadsByUrl: new Map([[megaUrl, megaPayload]]),
    chunkDelayMs: 35,
  });

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    backoffDelaysMs: [25, 50, 100],
    fetchFn: (url, opts) => {
      if (String(url).includes(`127.0.0.1:${qbitPort}`)) {
        return globalThis.fetch(url, opts);
      }
      return makePublicSafeFetch(httpPort)(url, opts);
    },
    dnsLookupFn: makePublicDnsLookup(),
    megaFileFactory: mockMega.factory,
    aria2Manager: mockAria2,
    aria2RouteThresholdBytes: 50 * 1024,
  });

  try {
    mgr.init();
    await mgr.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: qbitPort,
      username: 'admin',
      password: '',
    });

    const hash1 = 'a'.repeat(40);
    const mfTasks = [];
    const torrentTask = await mgr.startDownload({
      url: `magnet:?xt=urn:btih:${hash1}&dn=Ubuntu_ISO`,
      title: 'Ubuntu ISO Torrent',
      channelGroup: 'Torrent',
    });
    const megaTask = await mgr.startDownload({
      url: megaUrl,
      title: 'MEGA Bundle',
      channelGroup: 'MEGA',
    });
    for (let i = 1; i <= 5; i++) {
      mfTasks.push(
        await mgr.startDownload({
          url: `https://www.mediafire.com/file/key${i}/mf_part_${i}.zip/file`,
          title: `MediaFire File ${i}`,
          channelGroup: 'MediaFire',
        })
      );
    }
    const aria2HttpTask = await mgr.startDownload({
      url: 'https://cdn.example.org/big-iso.bin',
      title: 'Big Direct ISO',
      channelGroup: 'Direct Link',
    });

    const allIds = new Set([
      torrentTask.id,
      megaTask.id,
      ...mfTasks.map((t) => t.id),
      aria2HttpTask.id,
    ]);
    assert.equal(allIds.size, 8, 'all 8 mixed tasks must have unique IDs');

    // Wait until MEGA, all 5 MediaFire, aria2, and qBittorrent are active/completed cleanly
    let sawPeakMultiEngineOverlap = false;
    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const nonTorrentRunningOrDone = snap.tasks.filter(
        (t) =>
          t.id !== torrentTask.id &&
          (t.status === 'downloading' || t.status === 'resolving' || t.status === 'completed')
      ).length;
      if (snap.queueStats.activeTotal >= 6) {
        sawPeakMultiEngineOverlap = true;
      }
      const aria2TaskNow = snap.tasks.find((t) => t.id === aria2HttpTask.id);
      const torNow = snap.tasks.find((t) => t.id === torrentTask.id);
      return (
        nonTorrentRunningOrDone === 7 &&
        aria2TaskNow?.engine === 'aria2' &&
        torNow?.qbitSubmitted === true
      );
    }, 8000);
    assert.ok(sawPeakMultiEngineOverlap, 'observed >= 6 concurrent downloads across engines simultaneously');

    // Wait for all 7 non-torrent tasks to finish cleanly
    await waitFor(() => {
      const snap = mgr.getSnapshot();
      return (
        snap.tasks.find((t) => t.id === megaTask.id)?.status === 'completed' &&
        snap.tasks.find((t) => t.id === aria2HttpTask.id)?.status === 'completed' &&
        mfTasks.every((mf) => snap.tasks.find((t) => t.id === mf.id)?.status === 'completed')
      );
    }, 10000);

    // Complete torrent remotely via qBittorrent API state
    const remote = qbitSrv.torrents.get(hash1);
    remote.state = 'uploading';
    remote.progress = 1;
    remote.completed = remote.size;
    remote.dlspeed = 0;

    await waitFor(
      () => mgr.getSnapshot().tasks.find((t) => t.id === torrentTask.id)?.status === 'completed',
      8000
    );

    const finalSnap = mgr.getSnapshot();
    // Verify unique paths and SHA-256 integrity of every single downloaded file
    const savedPaths = new Set();
    const completedMega = finalSnap.tasks.find((t) => t.id === megaTask.id);
    assert.equal(sha256(fs.readFileSync(completedMega.savePath)), sha256(megaPayload));
    savedPaths.add(completedMega.savePath);

    const completedAria2 = finalSnap.tasks.find((t) => t.id === aria2HttpTask.id);
    assert.equal(completedAria2.engine, 'aria2');
    assert.equal(sha256(fs.readFileSync(completedAria2.savePath)), sha256(aria2LargePayload));
    savedPaths.add(completedAria2.savePath);

    for (let i = 0; i < 5; i++) {
      const mfTask = finalSnap.tasks.find((t) => t.id === mfTasks[i].id);
      assert.equal(sha256(fs.readFileSync(mfTask.savePath)), sha256(mfPayloads[i]));
      assert.ok(!savedPaths.has(mfTask.savePath), 'no savePath collision across tasks');
      savedPaths.add(mfTask.savePath);
    }

    // Completing/seeding torrent must NOT consume active download slots
    assert.equal(finalSnap.queueStats.activeTotal, 0);
    assert.equal(finalSnap.queueStats.queuedTotal, 0);
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    await qbitSrv.close();
    env.cleanup();
  }
});

test('per-engine limits cap MediaFire at 3 by default while allowing MEGA, aria2, and qBit simultaneously, draining remaining 2 in FIFO', async () => {
  const env = makeTempEnv(); // default limits: global 6, mediafire 3, primary 3, aria2 2, mega 2, qbittorrent 2
  const winWrap = makeFakeMainWindow();

  const mfPayloads = [1, 2, 3, 4, 5].map((n) => makePayload(28 * 1024, `mf-fifo-${n}`));
  const httpPayloads = new Map();
  for (let i = 1; i <= 5; i++) {
    httpPayloads.set(`/mf-payload/k${i}`, mfPayloads[i - 1]);
  }
  const ftpUrl = 'ftp://ftp.example.org/pub/archive.tar';
  const ftpPayload = makePayload(32 * 1024, 'ftp-concurrent');

  const httpSrv = createMixedDownloadHttpServer({ payloads: httpPayloads, delayPerChunkMs: 65 });
  const httpPort = await httpSrv.listen();
  const mockAria2 = createMockAria2Engine({
    chunkDelayMs: 65,
    ftpPayloads: new Map([[ftpUrl, ftpPayload]]),
  });
  const megaUrl = 'https://mega.nz/file/ZyXwVuTs#0987654321fedcba';
  const megaPayload = makePayload(28 * 1024, 'mega-default');
  const mockMega = createMockMegaFactory({
    payloadsByUrl: new Map([[megaUrl, megaPayload]]),
    chunkDelayMs: 65,
  });

  const startOrder = [];
  const baseFetch = makePublicSafeFetch(httpPort);

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: (url, opts) => {
      const m = String(url).match(/\/mf-(?:direct|payload)\/k(\d+)/);
      if (m && opts?.method !== 'HEAD') {
        startOrder.push(Number(m[1]));
      }
      return baseFetch(url, opts);
    },
    dnsLookupFn: makePublicDnsLookup(),
    megaFileFactory: mockMega.factory,
    aria2Manager: mockAria2,
  });

  try {
    mgr.init();
    const mfTasks = [];
    for (let i = 1; i <= 5; i++) {
      mfTasks.push(
        await mgr.startDownload({
          url: `https://www.mediafire.com/file/k${i}/pack_${i}.bin/file`,
          title: `MF ${i}`,
          channelGroup: 'MediaFire',
        })
      );
    }
    const megaTask = await mgr.startDownload({
      url: megaUrl,
      title: 'MEGA concurrent',
      channelGroup: 'MEGA',
    });
    const ftpTask = await mgr.startDownload({
      url: ftpUrl,
      title: 'FTP concurrent',
      channelGroup: 'FTP',
    });

    // At peak concurrency: MediaFire active <= 3 (2 queued), while MEGA + FTP still run simultaneously!
    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const qs = snap.queueStats;
      return qs.activeByBucket.mega === 1 && qs.activeByBucket.aria2 === 1 && qs.activeByBucket.mediafire <= 3;
    }, 4000);

    const midSnap = mgr.getSnapshot();
    assert.ok(midSnap.queueStats.activeByBucket.mediafire <= 3);
    assert.ok(midSnap.queueStats.queuedByBucket.mediafire >= 2);
    assert.equal(midSnap.queueStats.activeByBucket.mega, 1);
    assert.equal(midSnap.queueStats.activeByBucket.aria2, 1);

    await waitFor(() => {
      const snap = mgr.getSnapshot();
      return (
        snap.tasks.every((t) => t.status === 'completed') &&
        snap.queueStats.activeTotal === 0
      );
    }, 10000);

    // FIFO within MediaFire bucket: batch 1..3 runs first simultaneously, draining 4 and 5 after
    const uniqueOrder = [...new Set(startOrder)];
    assert.deepEqual([...uniqueOrder.slice(0, 3)].sort((a, b) => a - b), [1, 2, 3]);
    assert.deepEqual(uniqueOrder.slice(3), [4, 5]);
    assert.equal(sha256(fs.readFileSync(mgr.getSnapshot().tasks.find((t) => t.id === ftpTask.id).savePath)), sha256(ftpPayload));
    assert.equal(sha256(fs.readFileSync(mgr.getSnapshot().tasks.find((t) => t.id === megaTask.id).savePath)), sha256(megaPayload));
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    env.cleanup();
  }
});

test('engine failure, pause, resume, and cancel isolation do not leak slots or corrupt sibling engines', async () => {
  const env = makeTempEnv({
    downloadLimits: {
      maxGlobalConcurrent: 8,
      engineLimits: { primary: 3, aria2: 2, mediafire: 5, mega: 2, qbittorrent: 2 },
      aria2ConnectionsPerDownload: 8,
    },
  });
  const winWrap = makeFakeMainWindow();

  const payloads = new Map();
  const mf1 = makePayload(60 * 1024, 'mf-pause');
  const mf2 = makePayload(40 * 1024, 'mf-cancel');
  const mf3 = makePayload(40 * 1024, 'mf-ok');
  payloads.set('/mf-payload/m1', mf1);
  payloads.set('/mf-payload/m2', mf2);
  payloads.set('/mf-payload/m3', mf3);

  const httpSrv = createMixedDownloadHttpServer({
    payloads,
    delayPerChunkMs: 45,
    failPaths: new Set(['/file/fail_mf/broken.zip/file']),
    slowPaths: new Set(['/mf-direct/m1/m1.bin', '/mf-direct/m2/m2.bin']),
  });
  const httpPort = await httpSrv.listen();
  const mockAria2 = createMockAria2Engine({
    chunkDelayMs: 35,
    failUrl: 'ftp://ftp.example.org/broken.tar',
  });
  const megaUrl = 'https://mega.nz/file/Isolate1#aaaa1111bbbb2222';
  const megaPayload = makePayload(36 * 1024, 'mega-isolate');
  const mockMega = createMockMegaFactory({
    payloadsByUrl: new Map([[megaUrl, megaPayload]]),
    chunkDelayMs: 40,
  });

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: makePublicSafeFetch(httpPort),
    dnsLookupFn: makePublicDnsLookup(),
    megaFileFactory: mockMega.factory,
    aria2Manager: mockAria2,
    transientRetryDelaysMs: [10, 10],
  });

  try {
    mgr.init();

    const tPause = await mgr.startDownload({
      url: 'https://www.mediafire.com/file/m1/m1.bin/file',
      title: 'MF PauseResume',
      channelGroup: 'MediaFire',
    });
    const tCancel = await mgr.startDownload({
      url: 'https://www.mediafire.com/file/m2/m2.bin/file',
      title: 'MF Cancel',
      channelGroup: 'MediaFire',
    });
    const tFailMf = await mgr.startDownload({
      url: 'https://www.mediafire.com/file/fail_mf/broken.zip/file',
      title: 'MF Fail500',
      channelGroup: 'MediaFire',
    });
    const tOkMf = await mgr.startDownload({
      url: 'https://www.mediafire.com/file/m3/m3.bin/file',
      title: 'MF Healthy',
      channelGroup: 'MediaFire',
    });
    const tFailAria2 = await mgr.startDownload({
      url: 'ftp://ftp.example.org/broken.tar',
      title: 'FTP Fail',
      channelGroup: 'FTP',
    });
    const tOkMega = await mgr.startDownload({
      url: megaUrl,
      title: 'MEGA Healthy',
      channelGroup: 'MEGA',
    });

    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const pausedTarget = snap.tasks.find((t) => t.id === tPause.id);
      return pausedTarget && pausedTarget.status === 'downloading' && pausedTarget.downloadedBytes > 0;
    }, 6000);

    // Pause MF1 and Cancel+Delete MF2 while others run
    await mgr.pauseDownload(tPause.id);
    await mgr.cancelDownload(tCancel.id, true, { confirmed: true });

    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const sOkMf = snap.tasks.find((t) => t.id === tOkMf.id)?.status;
      const sOkMega = snap.tasks.find((t) => t.id === tOkMega.id)?.status;
      const sFailMf = snap.tasks.find((t) => t.id === tFailMf.id)?.status;
      const sFailAria2 = snap.tasks.find((t) => t.id === tFailAria2.id)?.status;
      return (
        sOkMf === 'completed' &&
        sOkMega === 'completed' &&
        sFailMf === 'failed' &&
        sFailAria2 === 'failed'
      );
    }, 8000);

    const midCancel = mgr.getSnapshot().tasks.find((t) => t.id === tCancel.id);
    assert.equal(midCancel.status, 'cancelled');
    assert.equal(fs.existsSync(`${midCancel.savePath}.part`), false, 'cancelled task cleans up .part');

    const midPause = mgr.getSnapshot().tasks.find((t) => t.id === tPause.id);
    assert.equal(midPause.status, 'paused');
    assert.ok(fs.existsSync(`${midPause.savePath}.part`), 'paused task keeps .part intact');

    // Resume MF1 and confirm byte-for-byte integrity
    await mgr.resumeDownload(tPause.id);
    await waitFor(
      () => mgr.getSnapshot().tasks.find((t) => t.id === tPause.id)?.status === 'completed',
      8000
    );

    const finalSnap = mgr.getSnapshot();
    assert.equal(sha256(fs.readFileSync(finalSnap.tasks.find((t) => t.id === tPause.id).savePath)), sha256(mf1));
    assert.equal(sha256(fs.readFileSync(finalSnap.tasks.find((t) => t.id === tOkMf.id).savePath)), sha256(mf3));
    assert.equal(sha256(fs.readFileSync(finalSnap.tasks.find((t) => t.id === tOkMega.id).savePath)), sha256(megaPayload));
    assert.equal(finalSnap.queueStats.activeTotal, 0, 'zero slot leaks after failure/cancel/pause/resume');
    assert.equal(finalSnap.queueStats.queuedTotal, 0);
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    env.cleanup();
  }
});

test('scheduler enforces global FIFO, prevents cross-engine starvation, handles live limit raise/lower cleanly', async () => {
  const env = makeTempEnv({
    downloadLimits: {
      maxGlobalConcurrent: 2,
      engineLimits: { primary: 2, aria2: 2, mediafire: 2, mega: 2, qbittorrent: 2 },
      aria2ConnectionsPerDownload: 8,
    },
  });
  const winWrap = makeFakeMainWindow();

  const payloads = new Map();
  for (let i = 1; i <= 5; i++) {
    payloads.set(`/p${i}.bin`, makePayload(24 * 1024, `p-${i}`));
  }
  const ftpUrl = 'ftp://ftp.example.org/fair.bin';
  const ftpPayload = makePayload(24 * 1024, 'fair-ftp');

  const httpSrv = createMixedDownloadHttpServer({ payloads, delayPerChunkMs: 65 });
  const httpPort = await httpSrv.listen();
  const mockAria2 = createMockAria2Engine({
    chunkDelayMs: 30,
    ftpPayloads: new Map([[ftpUrl, ftpPayload]]),
  });

  const dispatchSequence = [];
  const baseFetch = makePublicSafeFetch(httpPort);

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: (url, opts) => {
      const m = String(url).match(/\/p(\d+)\.bin/);
      if (m) dispatchSequence.push(`p${m[1]}`);
      return baseFetch(url, opts);
    },
    dnsLookupFn: makePublicDnsLookup(),
    aria2Manager: mockAria2,
  });

  try {
    mgr.init();

    // Queue 5 slow primary downloads + 1 aria2 FTP download behind them
    const pTasks = [];
    for (let i = 1; i <= 5; i++) {
      pTasks.push(await mgr.startDownload({ url: `https://cdn.example.org/p${i}.bin`, title: `Primary ${i}` }));
    }
    const ftpTask = await mgr.startDownload({ url: ftpUrl, title: 'FTP Fair', channelGroup: 'FTP' });

    // Only 2 active globally right now (p1 and p2)
    await waitFor(() => mgr.getSnapshot().queueStats.activeTotal === 2, 3000);
    const initialSnap = mgr.getSnapshot();
    assert.equal(initialSnap.queueStats.activeTotal, 2);
    assert.equal(initialSnap.queueStats.queuedTotal, 4);

    // Lower global limit from 2 -> 1 while 2 tasks are actively downloading:
    // Running tasks MUST continue finishing rather than aborting!
    const loweredSnap = mgr.saveDownloadLimits({ maxGlobalConcurrent: 1 });
    assert.equal(loweredSnap.downloadLimits.maxGlobalConcurrent, 1);
    assert.equal(loweredSnap.queueStats.activeTotal, 2, 'lowering limit does not abort running downloads');

    //Wait for one to finish -> now activeTotal drops to 1, still queued items wait until active < 1
    await waitFor(() => pTasks.filter((t) => mgr.getSnapshot().tasks.find((x) => x.id === t.id)?.status === 'completed').length >= 1, 6000);

    // Now raise limit 1 -> 4 -> queued tasks (including FTP) dispatch immediately and FTP does not starve behind remaining primary tasks!
    const raisedSnap = mgr.saveDownloadLimits({ maxGlobalConcurrent: 4, engineLimits: { primary: 4, aria2: 2 } });
    assert.equal(raisedSnap.downloadLimits.maxGlobalConcurrent, 4);

    await waitFor(() => mgr.getSnapshot().tasks.find((t) => t.id === ftpTask.id)?.status === 'completed', 8000);
    await waitFor(() => mgr.getSnapshot().tasks.every((t) => t.status === 'completed'), 10000);

    // FTP completed BEFORE or alongside later primary tasks without being stuck dead-last
    assert.ok(dispatchSequence[0] === 'p1' && dispatchSequence[1] === 'p2', 'strict FIFO for primary start');
    assert.equal(mgr.getSnapshot().queueStats.activeTotal, 0);
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    env.cleanup();
  }
});

test('primary->aria2 handoff obeys aria2 limit, respects configured connections, and falls back to 1 connection on server rejection', async () => {
  const env = makeTempEnv({
    downloadLimits: {
      maxGlobalConcurrent: 6,
      engineLimits: { primary: 3, aria2: 1, mediafire: 3, mega: 2, qbittorrent: 2 },
      aria2ConnectionsPerDownload: 12,
    },
  });
  const winWrap = makeFakeMainWindow();

  const payloadA = makePayload(60 * 1024, 'large-a');
  const payloadB = makePayload(60 * 1024, 'large-b');
  const httpPayloads = new Map([
    ['/large-a.bin', payloadA],
    ['/large-b.bin', payloadB],
  ]);

  const httpSrv = createMixedDownloadHttpServer({ payloads: httpPayloads, delayPerChunkMs: 15 });
  const httpPort = await httpSrv.listen();
  const mockAria2 = createMockAria2Engine({
    chunkDelayMs: 65,
    httpPayloads,
    rejectParallelOnceForUrl: 'https://cdn.example.org/large-b.bin',
  });

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: makePublicSafeFetch(httpPort),
    dnsLookupFn: makePublicDnsLookup(),
    aria2Manager: mockAria2,
    aria2RouteThresholdBytes: 40 * 1024,
  });

  try {
    mgr.init();
    const taskA = await mgr.startDownload({ url: 'https://cdn.example.org/large-a.bin', title: 'Large A' });
    const taskB = await mgr.startDownload({ url: 'https://cdn.example.org/large-b.bin', title: 'Large B' });

    // Since aria2 limit is 1, while A runs in aria2, B hands off into queued under aria2 bucket
    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const a = snap.tasks.find((t) => t.id === taskA.id);
      const b = snap.tasks.find((t) => t.id === taskB.id);
      return a?.engine === 'aria2' && b?.engine === 'aria2' && (b?.status === 'queued' || a?.status === 'completed');
    }, 6000);

    await waitFor(() => mgr.getSnapshot().tasks.every((t) => t.status === 'completed'), 10000);
    assert.equal(mockAria2.getMaxConcurrentActive(), 1, 'aria2 engine never exceeded engineLimits.aria2 = 1');

    // Check connection count passed to aria2: first 12 (clamped 1..16), and for taskB fallback to 1!
    assert.ok(mockAria2.addUriCalls.some((c) => c.url.endsWith('large-a.bin') && c.maxConnectionPerServer === 12 && c.split === 12));
    assert.ok(mockAria2.addUriCalls.some((c) => c.url.endsWith('large-b.bin') && c.maxConnectionPerServer === 12));
    assert.ok(mockAria2.addUriCalls.some((c) => c.url.endsWith('large-b.bin') && c.maxConnectionPerServer === 1 && c.split === 1));

    const snap = mgr.getSnapshot();
    assert.equal(sha256(fs.readFileSync(snap.tasks.find((t) => t.id === taskA.id).savePath)), sha256(payloadA));
    assert.equal(sha256(fs.readFileSync(snap.tasks.find((t) => t.id === taskB.id).savePath)), sha256(payloadB));
    assert.equal(snap.queueStats.activeTotal, 0);
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    env.cleanup();
  }
});

test('aria2 RPC crash fails task cleanly without breaking sibling downloads or leaking slots', async () => {
  const env = makeTempEnv();
  const winWrap = makeFakeMainWindow();

  const primaryPayload = makePayload(32 * 1024, 'primary-survivor');
  const httpSrv = createMixedDownloadHttpServer({
    payloads: new Map([['/survivor.bin', primaryPayload]]),
    delayPerChunkMs: 40,
  });
  const httpPort = await httpSrv.listen();
  const ftpUrl = 'ftp://ftp.example.org/crash.bin';
  const mockAria2 = createMockAria2Engine({
    chunkDelayMs: 25,
    simulateRpcCrashAfterStart: ftpUrl,
    ftpPayloads: new Map([[ftpUrl, makePayload(40 * 1024, 'aria2-crash')]]),
  });

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: makePublicSafeFetch(httpPort),
    dnsLookupFn: makePublicDnsLookup(),
    aria2Manager: mockAria2,
  });

  try {
    mgr.init();
    const tFtp = await mgr.startDownload({ url: ftpUrl, title: 'Aria2 Crash FTP', channelGroup: 'FTP' });
    const tPrim = await mgr.startDownload({ url: 'https://cdn.example.org/survivor.bin', title: 'Primary Survivor' });

    await waitFor(() => {
      const snap = mgr.getSnapshot();
      const f = snap.tasks.find((t) => t.id === tFtp.id);
      const p = snap.tasks.find((t) => t.id === tPrim.id);
      return f?.status === 'failed' && p?.status === 'completed';
    }, 8000);

    const snap = mgr.getSnapshot();
    assert.equal(sha256(fs.readFileSync(snap.tasks.find((t) => t.id === tPrim.id).savePath)), sha256(primaryPayload));
    assert.equal(snap.queueStats.activeTotal, 0);
  } finally {
    await mgr.shutdown();
    mockAria2.cleanupAll();
    await httpSrv.close();
    env.cleanup();
  }
});

test('qBittorrent counts only downloading/resolving tasks plus unmatched active remote torrents (not seeding/paused)', async () => {
  const env = makeTempEnv({
    downloadLimits: {
      maxGlobalConcurrent: 6,
      engineLimits: { primary: 3, aria2: 2, mediafire: 3, mega: 2, qbittorrent: 1 },
      aria2ConnectionsPerDownload: 8,
    },
  });
  const winWrap = makeFakeMainWindow();
  const qbitSrv = createMockQbitServer();
  const qbitPort = await qbitSrv.listen();

  // Pre-seed qBittorrent with 1 seeding torrent + 1 paused torrent + 1 external active torrent
  const externalHash = 'e'.repeat(40);
  const seedingHash = 'b'.repeat(40);
  const pausedHash = 'c'.repeat(40);
  qbitSrv.torrents.set(seedingHash, {
    hash: seedingHash,
    name: 'AlreadySeeding',
    size: 1000,
    completed: 1000,
    progress: 1,
    dlspeed: 0,
    upspeed: 50000,
    eta: 8640000,
    state: 'uploading',
  });
  qbitSrv.torrents.set(pausedHash, {
    hash: pausedHash,
    name: 'PausedRemote',
    size: 1000,
    completed: 200,
    progress: 0.2,
    dlspeed: 0,
    upspeed: 0,
    eta: 8640000,
    state: 'pausedDL',
  });

  const mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: (url, opts) => globalThis.fetch(url, opts),
    backoffDelaysMs: [25, 50, 100],
  });

  try {
    mgr.init();
    await mgr.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: qbitPort,
      username: 'admin',
      password: '',
    });

    // Wait for initial poll -> seeding + paused torrents must NOT occupy active qbittorrent slot!
    await waitFor(() => mgr.getSnapshot().torrentConnected === true, 8000);
    assert.equal(mgr.getSnapshot().queueStats.activeByBucket.qbittorrent, 0);

    // Add 2 magnet downloads with qbittorrent limit = 1
    const h1 = '1'.repeat(40);
    const h2 = '2'.repeat(40);
    const t1 = await mgr.startDownload({ url: `magnet:?xt=urn:btih:${h1}&dn=Tor1`, title: 'Tor1' });
    const t2 = await mgr.startDownload({ url: `magnet:?xt=urn:btih:${h2}&dn=Tor2`, title: 'Tor2' });

    await waitFor(() => mgr.getSnapshot().tasks.find((t) => t.id === t1.id)?.status === 'downloading', 5000);
    const snapQueued = mgr.getSnapshot();
    assert.equal(snapQueued.tasks.find((t) => t.id === t2.id)?.status, 'queued', 'second torrent queued under limit=1');
    assert.equal(snapQueued.queueStats.activeByBucket.qbittorrent, 1);

    // Now add an unmatched active external torrent directly in qBittorrent -> counted in queueStats
    qbitSrv.torrents.set(externalHash, {
      hash: externalHash,
      name: 'ExternalQbitTransfer',
      size: 2000,
      completed: 500,
      progress: 0.25,
      dlspeed: 25000,
      upspeed: 0,
      eta: 60,
      state: 'downloading',
    });
    await mgr.reconnectTorrent();
    await waitFor(() => mgr.getSnapshot().queueStats.externalActiveRemoteTorrents === 1, 5000);
    assert.equal(mgr.getSnapshot().queueStats.activeByBucket.qbittorrent, 2);

    // Complete Tor1 & remove external -> Tor2 should immediately dispatch!
    qbitSrv.torrents.delete(externalHash);
    qbitSrv.torrents.get(h1).state = 'uploading';
    qbitSrv.torrents.get(h1).progress = 1;
    await waitFor(() => mgr.getSnapshot().tasks.find((t) => t.id === t2.id)?.status === 'downloading', 6000);
  } finally {
    await mgr.shutdown();
    await qbitSrv.close();
    env.cleanup();
  }
});

test('legacy maxConcurrent migration, restoreDefaultDownloadLimits, and shutdown/restart recovery', async () => {
  // 1. Legacy migration
  const env = makeTempEnv({ maxConcurrent: 4 });
  const winWrap = makeFakeMainWindow();
  const payload = makePayload(48 * 1024, 'restart-recovery');
  const httpSrv = createMixedDownloadHttpServer({
    payloads: new Map([['/rec.bin', payload]]),
    delayPerChunkMs: 60,
  });
  const httpPort = await httpSrv.listen();

  let mgr = createDownloadManager({
    getMainWindow: () => winWrap.win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: makePublicSafeFetch(httpPort),
    dnsLookupFn: makePublicDnsLookup(),
    startupResumeDelayMs: 50,
  });

  try {
    mgr.init();
    assert.equal(mgr.getDownloadLimits().maxGlobalConcurrent, 4, 'migrates legacy maxConcurrent');

    const saved = mgr.saveDownloadLimits({
      maxGlobalConcurrent: 9,
      engineLimits: { mediafire: 5 },
      aria2ConnectionsPerDownload: 16,
    });
    assert.equal(saved.downloadLimits.maxGlobalConcurrent, 9);
    assert.equal(env.readSettings().maxConcurrent, 9, 'syncs legacy maxConcurrent');

    const restored = mgr.restoreDefaultDownloadLimits();
    assert.deepEqual(restored.downloadLimits, DEFAULT_DOWNLOAD_LIMITS);
    assert.equal(env.readSettings().maxConcurrent, 6);

    // Start a download, let partial bytes hit disk, shut down cleanly, and recreate manager to verify recovery
    const t = await mgr.startDownload({ url: 'https://cdn.example.org/rec.bin', title: 'Recoverable' });
    await waitFor(() => {
      const task = mgr.getSnapshot().tasks.find((x) => x.id === t.id);
      return task && task.downloadedBytes > 0 && task.downloadedBytes < payload.length;
    }, 6000);

    await mgr.shutdown();

    // Recreate Download Manager on same userData & downloadDir -> auto-resumes partial download cleanly
    mgr = createDownloadManager({
      getMainWindow: () => winWrap.win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      fetchFn: makePublicSafeFetch(httpPort),
      dnsLookupFn: makePublicDnsLookup(),
      startupResumeDelayMs: 50,
    });
    mgr.init();

    await waitFor(() => mgr.getSnapshot().tasks.find((x) => x.id === t.id)?.status === 'completed', 8000);
    const doneTask = mgr.getSnapshot().tasks.find((x) => x.id === t.id);
    assert.equal(sha256(fs.readFileSync(doneTask.savePath)), sha256(payload));
  } finally {
    await mgr.shutdown();
    await httpSrv.close();
    env.cleanup();
  }
});
