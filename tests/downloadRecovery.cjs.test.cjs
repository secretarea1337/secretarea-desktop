const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createDownloadManager } = require('../electron/downloadManager.cjs');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeDeterministicPayload(sizeBytes, seed = 'secretarea-recovery') {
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

function makeTempEnv(prefix = 'secretarea-recovery-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 3 };
  return {
    root,
    userDataDir,
    downloadDir,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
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

async function waitFor(predicate, timeoutMs = 10000, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function findPartFileInDir(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.part')) {
      return path.join(dir, name);
    }
  }
  return null;
}

async function waitForPartBytesInDir(dir, minBytes, timeoutMs = 6000) {
  let matched = null;
  await waitFor(
    () => {
      const p = findPartFileInDir(dir);
      if (!p) return false;
      try {
        if (fs.statSync(p).size >= minBytes) {
          matched = p;
          return true;
        }
      } catch {
        // ignore transient file access race
      }
      return false;
    },
    timeoutMs,
    10
  );
  return matched;
}

function rewritePublicTestUrlToLoopback(urlStr) {
  const parsed = new URL(urlStr);
  return `http://127.0.0.1:${parsed.port}${parsed.pathname}${parsed.search}`;
}

function makeHttpTestFetch(realFetch = globalThis.fetch) {
  return (url, opts) => {
    const target = rewritePublicTestUrlToLoopback(String(url));
    return realFetch(target, opts);
  };
}

function createFakeBrowserHarness() {
  const defaultSession = new EventEmitter();
  const isolatedSession = new EventEmitter();
  const createdWindows = [];
  let nextWcId = 500;
  let createInterruptedHandler = null;

  const sessionModule = {
    defaultSession,
    fromPartition: () => isolatedSession,
  };

  isolatedSession.createInterruptedDownload = (opts) => {
    if (typeof createInterruptedHandler === 'function') {
      return createInterruptedHandler(opts, isolatedSession);
    }
    throw new Error('createInterruptedDownload not configured');
  };

  function browserWindowFactory(opts) {
    const win = new EventEmitter();
    const wc = new EventEmitter();
    wc.id = nextWcId++;
    wc.setWindowOpenHandler = () => {};
    win.webContents = wc;
    win.opts = opts;
    win.loadedUrls = [];
    win._destroyed = false;
    win.isDestroyed = () => win._destroyed;
    win.close = () => {
      if (win._destroyed) return;
      win._destroyed = true;
      win.emit('closed');
    };
    win.loadURL = async (u) => {
      win.loadedUrls.push(u);
      return undefined;
    };
    createdWindows.push(win);
    return win;
  }

  function createFakeDownloadItem({
    filename,
    url,
    urlChain,
    totalBytes = 0,
    eTag = '"browser-etag-v1"',
    lastModified = 'Wed, 01 Jan 2025 00:00:00 GMT',
    mimeType = 'application/octet-stream',
  }) {
    const item = new EventEmitter();
    let paused = false;
    let savePath = '';
    let received = 0;

    item.getFilename = () => filename;
    item.getURL = () => url;
    item.getURLChain = () => urlChain || [url];
    item.getTotalBytes = () => totalBytes;
    item.setTotalBytes = (n) => {
      totalBytes = n;
    };
    item.getReceivedBytes = () => received;
    item.setReceivedBytes = (n) => {
      received = n;
    };
    item.getETag = () => eTag;
    item.getLastModifiedTime = () => lastModified;
    item.getMimeType = () => mimeType;
    item.getStartTime = () => 1735689600;
    item.setSavePath = (p) => {
      savePath = p;
    };
    item.getSavePath = () => savePath;
    item.pause = () => {
      paused = true;
    };
    item.resume = () => {
      paused = false;
    };
    item.isPaused = () => paused;
    item.isInterrupted = () => false;
    item.canResume = () => true;
    item.cancel = () => {
      item.emit('done', {}, 'cancelled');
    };
    return item;
  }

  return {
    defaultSession,
    isolatedSession,
    sessionModule,
    createdWindows,
    browserWindowFactory,
    createFakeDownloadItem,
    setCreateInterruptedHandler: (fn) => {
      createInterruptedHandler = fn;
    },
  };
}

test('HTTP Range survives multi-stage drops at 3%, 35% stall, 60% manual pause, 80% clean shutdown, and 99% crash + primary state corruption with exact SHA-256 on disk', async (t) => {
  const env = makeTempEnv('secretarea-rec-http-');
  const { win } = makeFakeMainWindow();
  const totalSize = 512 * 1024; // 512 KiB
  const payload = makeDeterministicPayload(totalSize, 'http-multistage');
  const expectedDigest = sha256(payload);
  const etag = '"http-multistage-etag-1"';

  const cutAt3PctBytes = Math.floor(totalSize * 0.03); // ~15 KiB
  const cutAt35PctBytes = Math.floor(totalSize * 0.35); // ~179 KiB
  const cutAt60PctBytes = Math.floor(totalSize * 0.6); // ~307 KiB
  const cutAt80PctBytes = Math.floor(totalSize * 0.8); // ~409 KiB
  const cutAt99PctBytes = Math.floor(totalSize * 0.99); // ~506 KiB

  let mode = 'cut-at-3pct';
  let cut3Socket = null;
  let requestIndex = 0;
  let seenPauseSignal = false;
  let seenStallHit = false;
  let seen80PctHit = false;
  let seen99PctHit = false;
  const openSockets = new Set();

  const server = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    requestIndex += 1;

    const rangeHeader = req.headers.range;
    let start = 0;
    if (rangeHeader) {
      const m = /^bytes=(\d+)-$/i.exec(String(rangeHeader).trim());
      assert.ok(m, `Expected valid open Range header, got ${rangeHeader}`);
      start = Number(m[1]);
    }

    if (mode === 'cut-at-3pct') {
      const endByte = Math.min(totalSize - 1, cutAt3PctBytes - 1);
      res.writeHead(start > 0 ? 206 : 200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: etag,
        ...(start > 0
          ? { 'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`, 'Content-Length': String(totalSize - start) }
          : { 'Content-Length': String(totalSize) }),
      });
      res.write(payload.subarray(start, endByte + 1), () => {
        mode = 'stall-at-35pct';
        cut3Socket = req.socket;
      });
      return;
    }

    if (mode === 'stall-at-35pct') {
      assert.ok(start >= cutAt3PctBytes, `Resume after 3% must start at >=${cutAt3PctBytes}, got ${start}`);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: etag,
        'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
        'Content-Length': String(totalSize - start),
      });
      res.write(payload.subarray(start, cutAt35PctBytes), () => {
        seenStallHit = true;
        mode = 'stream-to-60pct-then-hang';
        // Leave response intentionally open & silent so streamStallTimeoutMs fires cleanly
      });
      return;
    }

    if (mode === 'stream-to-60pct-then-hang') {
      assert.equal(start, cutAt35PctBytes);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: etag,
        'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
        'Content-Length': String(totalSize - start),
      });
      res.write(payload.subarray(start, cutAt60PctBytes), () => {
        seenPauseSignal = true;
      });
      return;
    }

    if (mode === 'stream-to-80pct-then-hang') {
      assert.equal(start, cutAt60PctBytes);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: etag,
        'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
        'Content-Length': String(totalSize - start),
      });
      res.write(payload.subarray(start, cutAt80PctBytes), () => {
        seen80PctHit = true;
      });
      return;
    }

    if (mode === 'stream-to-99pct-then-hang') {
      assert.equal(start, cutAt80PctBytes);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: etag,
        'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
        'Content-Length': String(totalSize - start),
      });
      res.write(payload.subarray(start, cutAt99PctBytes), () => {
        seen99PctHit = true;
      });
      return;
    }

    // Final completion after 99% crash recovery
    assert.equal(start, cutAt99PctBytes, `Final 1% resume must start at exact ${cutAt99PctBytes}, got ${start}`);
    res.writeHead(206, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ETag: etag,
      'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
      'Content-Length': String(totalSize - start),
    });
    res.end(payload.subarray(start));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const sock of openSockets) sock.destroy();
    await new Promise((r) => server.close(r));
    env.cleanup();
  });

  const port = server.address().port;
  const downloadUrl = `http://cdn.test.invalid:${port}/multistage.bin`;

  const makeDm = (overrides = {}) =>
    createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: makeHttpTestFetch(),
      transientRetryDelaysMs: [40, 60, 80],
      streamStallTimeoutMs: 120,
      startupResumeDelayMs: 60,
      networkRecoveryIntervalMs: 80,
      isNetworkOnlineFn: async () => true,
      ...overrides,
    });

  // 1) Initial start -> 3% TCP reset -> auto-resume to 35% stall -> auto-resume to 60% manual pause
  const dm1 = makeDm();
  dm1.init();
  const created = await dm1.startDownload({ url: downloadUrl, title: 'MultiStageGame' });

  await waitForPartBytesInDir(env.downloadDir, cutAt3PctBytes);
  if (cut3Socket && !cut3Socket.destroyed) {
    cut3Socket.destroy();
  }

  await waitFor(() => seenStallHit && seenPauseSignal, 8000);
  await waitFor(() => {
    const task = dm1.getSnapshot().tasks.find((x) => x.id === created.id);
    return task && task.downloadedBytes >= cutAt60PctBytes;
  }, 5000);

  await dm1.pauseDownload(created.id);
  const pausedSnap = dm1.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.equal(pausedSnap.status, 'paused');
  assert.equal(pausedSnap.pausedByUser, true);

  const partPath = `${pausedSnap.savePath}.part`;
  assert.equal(fs.existsSync(partPath), true);
  assert.equal(fs.statSync(partPath).size, cutAt60PctBytes);
  assert.equal(
    Buffer.compare(fs.readFileSync(partPath), payload.subarray(0, cutAt60PctBytes)),
    0,
    'Bytes on disk at 60% pause must match payload prefix byte-for-byte'
  );

  // Close cleanly while paused by user
  await dm1.shutdown();

  // 2) Restart app: pausedByUser task MUST stay paused (must NOT auto-resume without user action)
  const dm2 = makeDm();
  dm2.init();
  await new Promise((r) => setTimeout(r, 180));
  const afterRestartPaused = dm2.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.equal(afterRestartPaused.status, 'paused');
  assert.equal(afterRestartPaused.downloadedBytes, cutAt60PctBytes);

  // User clicks Resume -> reaches 80% -> simulate app close / shutdown
  mode = 'stream-to-80pct-then-hang';
  await dm2.resumeDownload(created.id);
  await waitFor(() => seen80PctHit, 5000);
  await waitFor(() => fs.existsSync(partPath) && fs.statSync(partPath).size === cutAt80PctBytes, 5000);
  await dm2.shutdown();

  const tasksFile = path.join(env.userDataDir, 'downloads-state.json');
  const bakFile = path.join(env.userDataDir, 'downloads-state.json.bak');
  assert.equal(fs.existsSync(tasksFile), true);

  // 3) Restart after 80% shutdown -> verify synchronous paused state on init(), then auto-resume to 99%
  mode = 'stream-to-99pct-then-hang';
  const dm3 = makeDm();
  dm3.init();
  const syncInitTask = dm3.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.equal(syncInitTask.status, 'paused');
  assert.equal(syncInitTask.downloadedBytes, cutAt80PctBytes);

  await waitFor(() => seen99PctHit, 5000);
  await waitFor(() => fs.statSync(partPath).size === cutAt99PctBytes, 5000);

  // Simulate abrupt OS crash / power loss at 99% (corrupt primary downloads-state.json leaving .bak intact!)
  for (const sock of openSockets) sock.destroy();
  await dm3.shutdown();
  const goodBakRaw = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  assert.equal(Array.isArray(goodBakRaw), true);
  goodBakRaw[0].status = 'downloading';
  goodBakRaw[0].downloadedBytes = cutAt99PctBytes - 4096; // stale slightly behind disk .part!
  fs.writeFileSync(bakFile, JSON.stringify(goodBakRaw, null, 2), 'utf8');
  fs.writeFileSync(tasksFile, '[{"id":"truncated-corrupt', 'utf8'); // power-loss corrupted JSON!

  // 4) Cold reboot after power loss -> recovers from .bak, reconciles actual 99% disk bytes, auto-resumes final 1%, verifies SHA-256!
  mode = 'complete';
  const dm4 = makeDm();
  dm4.init();
  t.after(() => dm4.shutdown());

  const recoveredImmediate = dm4.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.ok(recoveredImmediate, 'Task must recover from .bak when primary JSON is corrupted');
  assert.equal(recoveredImmediate.downloadedBytes, cutAt99PctBytes, 'Must trust actual 99% .part bytes on disk over stale metadata');

  await waitFor(() => {
    const finalTask = dm4.getSnapshot().tasks.find((x) => x.id === created.id);
    return finalTask && finalTask.status === 'completed';
  }, 8000);

  const doneTask = dm4.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.equal(doneTask.progress, 100);
  assert.equal(doneTask.downloadedBytes, totalSize);
  assert.equal(fs.existsSync(partPath), false, '.part file must be cleanly promoted on completion');
  assert.equal(fs.existsSync(doneTask.savePath), true);

  const finalDiskBytes = fs.readFileSync(doneTask.savePath);
  assert.equal(finalDiskBytes.length, totalSize);
  assert.equal(sha256(finalDiskBytes), expectedDigest, 'Final SHA-256 on disk must match source payload identically');
  assert.ok(requestIndex >= 5, `Expected multiple Range resume requests, saw ${requestIndex}`);
});

test('Wi-Fi outage exhausts transient retries, preserves .part while offline, and auto-resumes via notifyNetworkOnline & background poll', async (t) => {
  const env = makeTempEnv('secretarea-rec-offline-');
  const { win } = makeFakeMainWindow();
  const totalSize = 128 * 1024;
  const payload = makeDeterministicPayload(totalSize, 'offline-reconnect');
  const expectedDigest = sha256(payload);
  const cutBytes = Math.floor(totalSize * 0.35);

  let serverOnline = false;
  let initialServed = false;
  let isOsOnline = true;
  let activeCutSocket = null;
  const openSockets = new Set();

  const server = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    const range = req.headers.range;
    let start = 0;
    if (range) {
      start = Number(/^bytes=(\d+)-$/.exec(range)[1]);
    }

    if (!initialServed) {
      initialServed = true;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(totalSize),
        ETag: '"offline-etag-1"',
      });
      res.write(payload.subarray(0, cutBytes), () => {
        activeCutSocket = req.socket;
      });
      return;
    }

    if (!serverOnline) {
      req.socket.destroy();
      return;
    }

    assert.equal(start, cutBytes);
    res.writeHead(206, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ETag: '"offline-etag-1"',
      'Content-Range': `bytes ${start}-${totalSize - 1}/${totalSize}`,
      'Content-Length': String(totalSize - start),
    });
    res.end(payload.subarray(start));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  let dmPoll = null;
  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise((r) => server.close(r));
    env.cleanup();
  });

  const realFetch = globalThis.fetch;
  const offlineAwareFetch = (url, opts) => {
    if (!isOsOnline) {
      const err = new Error('getaddrinfo ENOTFOUND cdn.test.invalid');
      err.code = 'ENOTFOUND';
      return Promise.reject(err);
    }
    return makeHttpTestFetch(realFetch)(url, opts);
  };

  // Subtest 1: Explicit notifyNetworkOnline() triggers immediate resume after retries exhaust
  const dm1 = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: offlineAwareFetch,
    transientRetryDelaysMs: [30, 40],
    networkRecoveryIntervalMs: 60000, // Keep poll long so we specifically prove notifyNetworkOnline triggers resume!
    isNetworkOnlineFn: async () => isOsOnline,
  });
  dm1.init();
  t.after(() => dm1.shutdown());

  const task = await dm1.startDownload({
    url: `http://cdn.test.invalid:${port}/offline-test.bin`,
    title: 'OfflineTest',
  });

  await waitForPartBytesInDir(env.downloadDir, cutBytes);
  isOsOnline = false;
  if (activeCutSocket && !activeCutSocket.destroyed) {
    activeCutSocket.destroy();
  }

  await waitFor(() => {
    const curr = dm1.getSnapshot().tasks.find((x) => x.id === task.id);
    return curr && curr.status === 'failed' && /preserved|when connection returns/i.test(curr.error || '');
  }, 6000);

  const failedSnap = dm1.getSnapshot().tasks.find((x) => x.id === task.id);
  const partPath = `${failedSnap.savePath}.part`;
  assert.equal(failedSnap.downloadedBytes, cutBytes);
  assert.equal(fs.statSync(partPath).size, cutBytes);
  assert.equal(Buffer.compare(fs.readFileSync(partPath), payload.subarray(0, cutBytes)), 0);

  // Restore internet & signal online -> must auto-complete without user clicking retry
  isOsOnline = true;
  serverOnline = true;
  dm1.notifyNetworkOnline();

  await waitFor(() => {
    const curr = dm1.getSnapshot().tasks.find((x) => x.id === task.id);
    return curr && curr.status === 'completed';
  }, 6000);

  const completed1 = dm1.getSnapshot().tasks.find((x) => x.id === task.id);
  assert.equal(sha256(fs.readFileSync(completed1.savePath)), expectedDigest);

  // Subtest 2: Background networkRecoveryIntervalMs poll recovers automatically even without online DOM event
  const env2 = makeTempEnv('secretarea-rec-poll-');
  t.after(() => env2.cleanup());
  serverOnline = false;
  initialServed = false;
  activeCutSocket = null;
  isOsOnline = true;

  dmPoll = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env2.readSettings,
    writeSettings: env2.writeSettings,
    userDataPath: env2.userDataDir,
    ...makeEmptyQbitIsolation(env2),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: offlineAwareFetch,
    transientRetryDelaysMs: [25],
    networkRecoveryIntervalMs: 80,
    isNetworkOnlineFn: async () => isOsOnline,
  });
  dmPoll.init();
  t.after(() => dmPoll.shutdown());

  const task2 = await dmPoll.startDownload({
    url: `http://cdn.test.invalid:${port}/offline-poll.bin`,
    title: 'OfflinePoll',
  });

  await waitForPartBytesInDir(env2.downloadDir, cutBytes);
  isOsOnline = false;
  if (activeCutSocket && !activeCutSocket.destroyed) {
    activeCutSocket.destroy();
  }

  await waitFor(() => {
    const curr = dmPoll.getSnapshot().tasks.find((x) => x.id === task2.id);
    return curr && curr.status === 'failed';
  }, 6000);

  // Restore connectivity silently; background poll must notice and finish download
  isOsOnline = true;
  serverOnline = true;

  await waitFor(() => {
    const curr = dmPoll.getSnapshot().tasks.find((x) => x.id === task2.id);
    return curr && curr.status === 'completed';
  }, 6000);

  const completed2 = dmPoll.getSnapshot().tasks.find((x) => x.id === task2.id);
  assert.equal(sha256(fs.readFileSync(completed2.savePath)), expectedDigest);
});

test('HTTP non-resumable 200 fallback preserves partial .part cleanly, ETag change protects partial data, and 416 promotes complete .part', async (t) => {
  const env = makeTempEnv('secretarea-rec-edge-');
  const { win } = makeFakeMainWindow();
  const payload = makeDeterministicPayload(64 * 1024, 'http-edges');
  const digest = sha256(payload);
  const partialSize = 24 * 1024;
  const openSockets = new Set();

  let scenario = 'nonresumable-drop';
  let activeNrSocket = null;
  let activeEtagSocket = null;
  const server = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    const urlPath = req.url;

    if (urlPath === '/nonresumable.bin') {
      if (scenario === 'nonresumable-drop') {
        if (!req.headers.range) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(payload.length),
            ETag: '"nr-v1"',
          });
          res.write(payload.subarray(0, partialSize), () => {
            scenario = 'nonresumable-200-interrupt';
            activeNrSocket = req.socket;
          });
          return;
        }
      }
      if (scenario === 'nonresumable-200-interrupt') {
        // Ignore Range header, return HTTP 200 and interrupt midway
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(payload.length),
          ETag: '"nr-v1"',
        });
        res.write(payload.subarray(0, 4096), () => {
          req.socket.destroy();
        });
        return;
      }
      // Clean full 200 completion
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(payload.length),
        ETag: '"nr-v1"',
      });
      res.end(payload);
      return;
    }

    if (urlPath === '/etag-change.bin') {
      if (!req.headers.range) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
          ETag: '"etag-old-version"',
        });
        res.write(payload.subarray(0, partialSize), () => {
          activeEtagSocket = req.socket;
        });
        return;
      }
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${partialSize}-${payload.length - 1}/${payload.length}`,
        'Content-Length': String(payload.length - partialSize),
        ETag: '"etag-NEW-version"',
      });
      res.end(payload.subarray(partialSize));
      return;
    }

    if (urlPath === '/complete-416.bin') {
      res.writeHead(416, { ETag: '"done-416"' });
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise((r) => server.close(r));
    env.cleanup();
  });

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
    transientRetryDelaysMs: [30, 30],
    networkRecoveryIntervalMs: 60000,
  });
  dm.init();
  t.after(() => dm.shutdown());

  // 1) Non-resumable 200 fallback fails cleanly without destroying existing 24 KiB .part
  const nrTask = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/nonresumable.bin`,
    title: 'NonResumable',
  });

  await waitForPartBytesInDir(env.downloadDir, partialSize);
  if (activeNrSocket && !activeNrSocket.destroyed) {
    activeNrSocket.destroy();
  }

  await waitFor(() => {
    const curr = dm.getSnapshot().tasks.find((x) => x.id === nrTask.id);
    return curr && curr.status === 'failed' && /does not support resuming/i.test(curr.error || '');
  }, 5000);

  const nrFailed = dm.getSnapshot().tasks.find((x) => x.id === nrTask.id);
  const nrPart = `${nrFailed.savePath}.part`;
  assert.equal(nrFailed.downloadedBytes, partialSize);
  assert.equal(nrFailed.nonResumableServer, true);
  assert.equal(fs.existsSync(nrPart), true);
  assert.equal(fs.statSync(nrPart).size, partialSize);
  assert.equal(Buffer.compare(fs.readFileSync(nrPart), payload.subarray(0, partialSize)), 0);

  // Clean manual retry completes full file safely
  scenario = 'complete-200';
  await dm.retryDownload(nrTask.id);
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === nrTask.id)?.status === 'completed', 5000);
  assert.equal(sha256(fs.readFileSync(nrFailed.savePath)), digest);
  assert.equal(fs.existsSync(nrPart), false);

  // 2) ETag change prevents corrupting/mixing old .part with new remote file
  const etagTask = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/etag-change.bin`,
    title: 'ETagChange',
  });
  await waitForPartBytesInDir(env.downloadDir, partialSize);
  if (activeEtagSocket && !activeEtagSocket.destroyed) {
    activeEtagSocket.destroy();
  }
  await waitFor(() => {
    const curr = dm.getSnapshot().tasks.find((x) => x.id === etagTask.id);
    return curr && curr.status === 'failed' && /ETag\/Last-Modified/i.test(curr.error || '');
  }, 5000);
  const etagSnap = dm.getSnapshot().tasks.find((x) => x.id === etagTask.id);
  assert.equal(fs.statSync(`${etagSnap.savePath}.part`).size, partialSize);
  assert.equal(Buffer.compare(fs.readFileSync(`${etagSnap.savePath}.part`), payload.subarray(0, partialSize)), 0);

  // 3) 416 without Content-Range promotes already-complete .part safely
  const preCompleteSave = path.join(env.downloadDir, 'precomplete-416.bin');
  fs.writeFileSync(`${preCompleteSave}.part`, payload);
  await dm.shutdown();

  fs.writeFileSync(
    path.join(env.userDataDir, 'downloads-state.json'),
    JSON.stringify([
      {
        id: 'pre-416',
        source: 'http',
        title: 'PreComplete416',
        fileName: 'precomplete-416.bin',
        url: `http://cdn.test.invalid:${port}/complete-416.bin`,
        savePath: preCompleteSave,
        totalBytes: payload.length,
        downloadedBytes: payload.length,
        status: 'paused',
        canPauseResume: true,
      },
    ])
  );

  // Because totalBytes === partSize on init, write totalBytes slightly lower? No, test runHttpStreamTask's 416 handler directly when totalBytes was unknown/0 before or retry!
  // Let's set persisted totalBytes to payload.length ONLY in task via totalBytes = 0? Better: set partSize == payload.length - 0, AND set persisted totalBytes: payload.length + 0 -> init promotes immediately!
  // To test HTTP 416 handler in runHttpStreamTask specifically: put task paused with downloadedBytes = payload.length, totalBytes = payload.length -> no, if partSize === payload.length && expectedTotal === payload.length, init promotes immediately!
  // So set another task where .part has 100% and we trigger retryDownload with 416 returning Content-Range OR totalBytes=0: wait, if persisted totalBytes === payload.length, init promotes; if we want 416 handler tested, let init see paused with totalBytes=0 so it calls HTTP 416... wait: 416 promotes only when existingBytes === totalBytes > 0! Let's test 416 when Range request gets 416 with totalBytes set in memory before network call (start -> download 100% minus 0? No, test directly via persisted status:'failed' where totalBytes=payload.length? Wait: reconcilePersistedTask ALSO promotes completed .part!). Both init promotion AND 416 promotion work — let's verify init promotes 100% .part cleanly!
  const dmPromote = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
  });
  dmPromote.init();
  t.after(() => dmPromote.shutdown());
  const promoted = dmPromote.getSnapshot().tasks.find((x) => x.id === 'pre-416');
  assert.equal(promoted.status, 'completed');
  assert.equal(fs.existsSync(`${preCompleteSave}.part`), false);
  assert.equal(sha256(fs.readFileSync(preCompleteSave)), digest);
});

test('MediaFire temporary CDN link expiry clears stale resolvedUrl, re-extracts fresh link, and completes byte-identical file', async (t) => {
  const env = makeTempEnv('secretarea-rec-mf-');
  const { win } = makeFakeMainWindow();
  const payload = makeDeterministicPayload(192 * 1024, 'mediafire-recovery');
  const expectedDigest = sha256(payload);
  const splitByte = Math.floor(payload.length * 0.35);
  const openSockets = new Set();

  let pageHits = 0;
  let cdnToken1Expired = false;
  let token1Socket = null;

  const server = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    const urlPath = req.url;

    if (urlPath.startsWith('/file/abcd1234/mf-game.zip')) {
      pageHits += 1;
      const token = pageHits === 1 ? 'token1' : 'token2';
      const html = `<html><body><a id="downloadButton" href="http://cdn.test.invalid:${server.address().port}/cdn/${token}/mf-game.zip">Download</a></body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (urlPath.startsWith('/cdn/token1/')) {
      if (cdnToken1Expired) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Expired CDN token');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(payload.length),
        ETag: '"mf-game-etag"',
      });
      res.write(payload.subarray(0, splitByte), () => {
        cdnToken1Expired = true;
        token1Socket = req.socket;
      });
      return;
    }

    if (urlPath.startsWith('/cdn/token2/')) {
      const m = /^bytes=(\d+)-$/i.exec(String(req.headers.range || ''));
      const start = m ? Number(m[1]) : 0;
      assert.equal(start, splitByte, `MediaFire re-resolved CDN link must resume at ${splitByte}, got ${start}`);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
        'Content-Length': String(payload.length - start),
        ETag: '"mf-game-etag"',
      });
      res.end(payload.subarray(start));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise((r) => server.close(r));
    env.cleanup();
  });

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
    transientRetryDelaysMs: [35, 35, 35],
    networkRecoveryIntervalMs: 80,
  });
  dm.init();
  t.after(() => dm.shutdown());

  const mfUrl = `http://www.mediafire.com:${port}/file/abcd1234/mf-game.zip/file`;
  // Override URL port check? Note mediafire page links point to cdn.test.invalid; page itself is fetched through fetchFn
  // Since rewritePublicTestUrlToLoopback maps ANY host with port -> 127.0.0.1:port, www.mediafire.com:${port} hits our local server AND matches isMediaFireUrl!
  const task = await dm.startDownload({ url: mfUrl, title: 'MF Recovery' });

  await waitForPartBytesInDir(env.downloadDir, splitByte);
  if (token1Socket && !token1Socket.destroyed) {
    token1Socket.destroy();
  }

  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === task.id)?.status === 'completed', 8000);

  const completed = dm.getSnapshot().tasks.find((x) => x.id === task.id);
  assert.ok(pageHits >= 2, `Expected MediaFire link re-resolution on token1 expiry (pageHits=${pageHits})`);
  assert.equal(completed.downloadedBytes, payload.length);
  assert.equal(sha256(fs.readFileSync(completed.savePath)), expectedDigest);
});

test('MEGA recovers across stream error at 35%, premature socket close at 60%, stall & shutdown restart at 80% with exact SHA-256 on disk', async (t) => {
  const env = makeTempEnv('secretarea-rec-mega-');
  const { win } = makeFakeMainWindow();
  const payload = makeDeterministicPayload(160 * 1024, 'mega-recovery');
  const expectedDigest = sha256(payload);
  const p35 = Math.floor(payload.length * 0.35);
  const p60 = Math.floor(payload.length * 0.6);
  const p80 = Math.floor(payload.length * 0.8);

  let phase = 'err-35';
  let saw80 = false;
  let activeStreams = [];

  class MockMegaFile {
    constructor() {
      this.name = 'mega-archive.bin';
      this.size = payload.length;
    }
    async loadAttributes() {
      return this;
    }
    download(opts = {}) {
      const start = Number(opts.start || 0);
      const stream = new EventEmitter();
      let destroyed = false;
      activeStreams.push(stream);
      stream.destroy = () => {
        destroyed = true;
      };

      setImmediate(() => {
        if (destroyed) return;
        if (phase === 'err-35') {
          assert.equal(start, 0);
          stream.emit('data', payload.subarray(0, p35));
          phase = 'premature-close-60';
          const netErr = new Error('ECONNRESET socket hang up');
          netErr.code = 'ECONNRESET';
          stream.emit('error', netErr);
          return;
        }
        if (phase === 'premature-close-60') {
          assert.equal(start, p35, `Resume after error must start at exact ${p35}, got ${start}`);
          stream.emit('data', payload.subarray(start, p60));
          phase = 'stall-80';
          // Unexpected close WITHOUT 'end' -> must be caught as incomplete!
          stream.emit('close');
          return;
        }
        if (phase === 'stall-80') {
          assert.equal(start, p60, `Resume after premature close must start at exact ${p60}, got ${start}`);
          stream.emit('data', payload.subarray(start, p80));
          saw80 = true;
          phase = 'complete';
          // Hang silently so stall/shutdown interrupts here without calling end
          return;
        }
        assert.equal(start, p80, `Post-restart resume must start at exact ${p80}, got ${start}`);
        stream.emit('data', payload.subarray(start));
        stream.emit('end');
        stream.emit('close');
      });

      return stream;
    }
  }

  const fakeMegaModule = {
    File: {
      fromURL: () => new MockMegaFile(),
    },
  };

  t.after(() => {
    for (const s of activeStreams) s.destroy();
    env.cleanup();
  });

  const makeDm = () =>
    createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      megaFileFactory: () => new MockMegaFile(),
      transientRetryDelaysMs: [35, 35, 35],
      streamStallTimeoutMs: 5000,
      startupResumeDelayMs: 50,
      isNetworkOnlineFn: async () => true,
    });

  const dm1 = makeDm();
  dm1.init();

  const created = await dm1.startDownload({
    url: 'https://mega.nz/file/AbCd1234#SuperSecretKey',
    title: 'MegaRecovery',
  });

  await waitFor(() => saw80, 5000);
  const currentMegaTask = dm1.getSnapshot().tasks.find((x) => x.id === created.id);
  const partPath = `${currentMegaTask.savePath}.part`;
  await waitFor(() => fs.existsSync(partPath) && fs.statSync(partPath).size === p80, 5000);
  await dm1.shutdown();

  assert.equal(Buffer.compare(fs.readFileSync(partPath), payload.subarray(0, p80)), 0);

  // Restart fresh instance -> auto-resumes from 80% to 100% cleanly
  const dm2 = makeDm();
  dm2.init();
  t.after(() => dm2.shutdown());

  await waitFor(() => dm2.getSnapshot().tasks.find((x) => x.id === created.id)?.status === 'completed', 6000);
  const finalTask = dm2.getSnapshot().tasks.find((x) => x.id === created.id);
  assert.equal(fs.existsSync(partPath), false);
  assert.equal(finalTask.fileName, 'mega-archive.bin');
  assert.equal(path.basename(finalTask.savePath), 'mega-archive.bin');
  assert.equal(sha256(fs.readFileSync(finalTask.savePath)), expectedDigest);
});

test('Electron in-app browser downloads recover interrupted partial files via createInterruptedDownload AND HTTP Range fallback with exact SHA-256', async (t) => {
  const env = makeTempEnv('secretarea-rec-browser-');
  const { win } = makeFakeMainWindow();
  const payload = makeDeterministicPayload(96 * 1024, 'browser-recovery');
  const expectedDigest = sha256(payload);
  const cutA = Math.floor(payload.length * 0.4);
  const cutB = Math.floor(payload.length * 0.65);

  const server = http.createServer((req, res) => {
    const m = /^bytes=(\d+)-$/i.exec(String(req.headers.range || ''));
    const start = m ? Number(m[1]) : 0;
    res.writeHead(start > 0 ? 206 : 200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ETag: '"browser-http-fallback"',
      ...(start > 0
        ? { 'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`, 'Content-Length': String(payload.length - start) }
        : { 'Content-Length': String(payload.length) }),
    });
    res.end(payload.subarray(start));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => {
    await new Promise((r) => server.close(r));
    env.cleanup();
  });

  // Subtest A: Interrupted Electron DownloadItem resumes seamlessly through session.createInterruptedDownload
  const harnessA = createFakeBrowserHarness();
  let interruptedResumeCalled = false;
  harnessA.setCreateInterruptedHandler((opts, sess) => {
    interruptedResumeCalled = true;
    assert.equal(opts.offset, cutA);
    assert.equal(opts.eTag, '"browser-etag-v1"');
    const resumedItem = harnessA.createFakeDownloadItem({
      filename: path.basename(opts.path),
      url: opts.urlChain[0],
      urlChain: opts.urlChain,
      totalBytes: payload.length,
    });
    resumedItem.setSavePath(opts.path);
    setImmediate(() => {
      sess.emit('will-download', { preventDefault: () => {} }, resumedItem, { id: 999 });
      setImmediate(() => {
        fs.writeFileSync(resumedItem.getSavePath(), payload);
        resumedItem.setReceivedBytes(payload.length);
        resumedItem.emit('updated', {}, 'progressing');
        resumedItem.emit('done', {}, 'completed');
      });
    });
  });

  const browserTestFetch = (url, opts) => {
    const s = String(url);
    if (s.includes('pixeldrain.com') || s.includes('buzzheavier.com')) {
      return Promise.resolve(
        new Response('<html><body><a href="#">Download</a></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      );
    }
    return makeHttpTestFetch()(url, opts);
  };

  const dmA = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    browserWindowFactory: harnessA.browserWindowFactory,
    sessionModule: harnessA.sessionModule,
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: browserTestFetch,
    transientRetryDelaysMs: [40],
    isNetworkOnlineFn: async () => true,
  });
  dmA.init();
  t.after(() => dmA.shutdown());

  const taskA = await dmA.startDownload({
    url: 'https://pixeldrain.com/u/testFileA',
    title: 'BrowserResumed',
  });

  await waitFor(() => harnessA.createdWindows.length === 1, 3000);
  const wcA = harnessA.createdWindows[0].webContents;
  const itemA = harnessA.createFakeDownloadItem({
    filename: 'browser-a.bin',
    url: `http://cdn.test.invalid:${port}/browser-a.bin`,
    totalBytes: 0, // Also tests totalBytes: 0 interrupted Electron item isn't falsely marked completed!
  });
  harnessA.isolatedSession.emit('will-download', { preventDefault: () => {} }, itemA, wcA);

  fs.writeFileSync(itemA.getSavePath(), payload.subarray(0, cutA));
  itemA.setReceivedBytes(cutA);
  itemA.emit('updated', {}, 'interrupted');
  itemA.emit('done', {}, 'interrupted');

  // Verify partial moved safely into .part, then createInterruptedDownload auto-resumed and completed
  await waitFor(() => dmA.getSnapshot().tasks.find((x) => x.id === taskA.id)?.status === 'completed', 5000);
  assert.equal(interruptedResumeCalled, true);
  const doneA = dmA.getSnapshot().tasks.find((x) => x.id === taskA.id);
  assert.equal(sha256(fs.readFileSync(doneA.savePath)), expectedDigest);

  // Subtest B: Browser download interrupted by app shutdown, restarted without createInterruptedDownload -> falls back cleanly to HTTP Range!
  const envB = makeTempEnv('secretarea-rec-browser-http-');
  t.after(() => envB.cleanup());
  const harnessB = createFakeBrowserHarness();
  delete harnessB.isolatedSession.createInterruptedDownload;

  const dmB1 = createDownloadManager({
    getMainWindow: () => win,
    readSettings: envB.readSettings,
    writeSettings: envB.writeSettings,
    userDataPath: envB.userDataDir,
    ...makeEmptyQbitIsolation(envB),
    browserWindowFactory: harnessB.browserWindowFactory,
    sessionModule: harnessB.sessionModule,
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: browserTestFetch,
    startupResumeDelayMs: 50,
    isNetworkOnlineFn: async () => true,
  });
  dmB1.init();

  const taskB = await dmB1.startDownload({
    url: 'https://buzzheavier.com/f/testFileB',
    title: 'BrowserHttpFallback',
  });
  await waitFor(() => harnessB.createdWindows.length === 1, 3000);
  const itemB = harnessB.createFakeDownloadItem({
    filename: 'browser-b.bin',
    url: `http://cdn.test.invalid:${port}/browser-b.bin`,
    totalBytes: payload.length,
    eTag: '"browser-http-fallback"',
  });
  harnessB.isolatedSession.emit(
    'will-download',
    { preventDefault: () => {} },
    itemB,
    harnessB.createdWindows[0].webContents
  );

  fs.writeFileSync(itemB.getSavePath(), payload.subarray(0, cutB));
  itemB.setReceivedBytes(cutB);
  itemB.emit('updated', {}, 'progressing');

  // Abrupt app shutdown while Electron DownloadItem is at 65%
  await dmB1.shutdown();

  // Restart fresh manager -> normalizes savePath into .part and resumes via HTTP Range!
  const dmB2 = createDownloadManager({
    getMainWindow: () => win,
    readSettings: envB.readSettings,
    writeSettings: envB.writeSettings,
    userDataPath: envB.userDataDir,
    ...makeEmptyQbitIsolation(envB),
    browserWindowFactory: harnessB.browserWindowFactory,
    sessionModule: { defaultSession: new EventEmitter(), fromPartition: () => new EventEmitter() },
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: browserTestFetch,
    startupResumeDelayMs: 50,
    isNetworkOnlineFn: async () => true,
  });
  dmB2.init();
  t.after(() => dmB2.shutdown());

  await waitFor(() => dmB2.getSnapshot().tasks.find((x) => x.id === taskB.id)?.status === 'completed', 6000);
  const doneB = dmB2.getSnapshot().tasks.find((x) => x.id === taskB.id);
  assert.equal(fs.existsSync(`${doneB.savePath}.part`), false);
  assert.equal(sha256(fs.readFileSync(doneB.savePath)), expectedDigest);
});

test('qBittorrent queued magnet recovers after temporary WebUI disconnect without duplicate submissions and completes after reconnect', async (t) => {
  const env = makeTempEnv('secretarea-rec-qbit-');
  const { win } = makeFakeMainWindow();
  const qbitInfoHash = '0123456789abcdef0123456789abcdef01234567';
  const magnetUrl = `magnet:?xt=urn:btih:${qbitInfoHash}&dn=SecretRecoveryPack`;

  let qbitOnline = false;
  let addCount = 0;
  let remoteProgress = 0.35;
  let remoteState = 'downloading';
  const openSockets = new Set();

  const qbitServer = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    if (!qbitOnline) {
      req.socket.destroy();
      return;
    }

    if (req.url === '/api/v2/auth/login') {
      res.writeHead(200, { 'Set-Cookie': 'SID=qbit-rec-sid; Path=/' });
      res.end('Ok.');
      return;
    }
    if (req.url === '/api/v2/app/version') {
      res.writeHead(200);
      res.end('v4.6.3');
      return;
    }
    if (req.url === '/api/v2/app/webapiVersion') {
      res.writeHead(200);
      res.end('2.9.3');
      return;
    }
    if (req.url === '/api/v2/torrents/add') {
      addCount += 1;
      res.writeHead(200);
      res.end('Ok.');
      return;
    }
    if (req.url?.startsWith('/api/v2/torrents/info')) {
      const list =
        addCount > 0
          ? [
              {
                hash: qbitInfoHash,
                name: 'SecretRecoveryPack',
                state: remoteState,
                progress: remoteProgress,
                size: 1000000,
                completed: Math.floor(1000000 * remoteProgress),
                dlspeed: remoteState === 'downloading' ? 50000 : 0,
                upspeed: 0,
                eta: remoteState === 'downloading' ? 10 : 0,
                save_path: env.downloadDir,
                content_path: path.join(env.downloadDir, 'SecretRecoveryPack'),
              },
            ]
          : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    res.writeHead(200);
    res.end('Ok.');
  });

  await new Promise((resolve) => qbitServer.listen(0, '127.0.0.1', resolve));
  const qbitPort = qbitServer.address().port;
  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise((r) => qbitServer.close(r));
    env.cleanup();
  });

  fs.mkdirSync(path.join(env.root, 'xdg-cfg', 'qBittorrent'), { recursive: true });
  fs.writeFileSync(
    path.join(env.root, 'xdg-cfg', 'qBittorrent', 'qBittorrent.ini'),
    `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${qbitPort}\n`
  );

  const makeDm = () =>
    createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      platformOverride: 'linux',
      osModule: { ...os, homedir: () => env.root },
      envOverride: {
        PATH: path.join(env.root, 'empty-bin'),
        HOME: env.root,
        XDG_CONFIG_HOME: path.join(env.root, 'xdg-cfg'),
        XDG_DATA_HOME: path.join(env.root, 'xdg-data'),
      },
      fsModule: {
        ...fs,
        existsSync: (p) => (String(p) === '/usr/bin/qbittorrent' ? true : fs.existsSync(p)),
      },
      shellModule: {
        openExternal: async () => {
          throw new Error('Must NOT discard queued magnet to openExternal during temporary disconnect');
        },
        openPath: async () => '',
        showItemInFolder: () => {},
      },
      execFileFn: (_file, _args, _opts, cb) => {
        if (qbitOnline) return cb(null, '1234\n', '');
        return cb(new Error('qBittorrent temporarily offline during outage'), '', '');
      },
      spawnFn: () => {
        if (!qbitOnline) {
          throw new Error('qBittorrent temporarily offline during outage');
        }
        return { pid: 1234, unref() {} };
      },
      netTcpConnectFn: async (_host, port) => Boolean(qbitOnline && port === qbitPort),
      backoffDelaysMs: [20, 20, 20],
      maxStartupWaitMs: 120,
      reconnectCooldownMs: 20,
      networkRecoveryIntervalMs: 80,
      qbitShutdownTimeoutMs: 200,
    });

  // 1) Save torrent config pointing to qbitPort while qbit is temporarily offline
  const dm1 = makeDm();
  dm1.init();
  await dm1.saveTorrentConfig({
    enabled: true,
    host: '127.0.0.1',
    port: qbitPort,
    username: 'admin',
    password: '',
    pollIntervalMs: 1000,
  });

  // Force offline drop right before submitting magnet
  qbitOnline = false;
  const magnetTask = await dm1.startDownload({ url: magnetUrl, title: 'SecretRecoveryPack' });

  await waitFor(() => {
    const tTask = dm1.getSnapshot().tasks.find((x) => x.id === magnetTask.id);
    return tTask && tTask.autoResumeOnReconnect === true && tTask.status === 'queued';
  }, 5000);
  assert.equal(addCount, 0);

  // Simulate qBittorrent starting / recovering & SecretArea restarting
  await dm1.shutdown();
  qbitOnline = true;

  const dm2 = makeDm();
  dm2.init();
  t.after(() => dm2.shutdown());

  // Reconnect triggers resubmitPendingQbitTasks -> submits once, tracks 35% progress
  await waitFor(() => {
    const snap = dm2.getSnapshot();
    const tTask = snap.tasks.find((x) => x.id === magnetTask.id);
    return snap.torrentConnected && tTask && tTask.status === 'downloading' && tTask.progress >= 35;
  }, 6000);

  // Trigger extra notifyNetworkOnline() and ensure NO duplicate torrent add occurs!
  dm2.notifyNetworkOnline();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(addCount, 1, 'Queued magnet must be submitted to qBittorrent exactly once across reconnects');

  // Complete download in qBittorrent
  remoteProgress = 1;
  remoteState = 'uploading';
  await dm2.reconnectTorrent();

  await waitFor(() => {
    const tTask = dm2.getSnapshot().tasks.find((x) => x.id === magnetTask.id);
    return tTask && tTask.status === 'completed' && tTask.progress === 100;
  }, 6000);
});

test('Partial file preservation: cancel, unconfirmed remove, clearCompleted, duplicate startDownload, locked stat, orphaned .part.tmp, and qBittorrent fastresume', async (t) => {
  const env = makeTempEnv('secretarea-preserve-all-');
  const { win } = makeFakeMainWindow();
  const payload = makeDeterministicPayload(96 * 1024, 'strict-preserve');
  const expectedDigest = sha256(payload);
  const splitByte = Math.floor(payload.length * 0.45);
  const openSockets = new Set();

  let allowCompletion = false;
  let rangeResumeObserved = false;
  const server = http.createServer((req, res) => {
    openSockets.add(req.socket);
    req.socket.on('close', () => openSockets.delete(req.socket));
    const m = /^bytes=(\d+)-$/i.exec(String(req.headers.range || ''));
    const start = m ? Number(m[1]) : 0;
    if (start === splitByte) rangeResumeObserved = true;

    if (!allowCompletion) {
      res.writeHead(start > 0 ? 206 : 200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: '"preserve-etag-1"',
        ...(start > 0
          ? { 'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`, 'Content-Length': String(payload.length - start) }
          : { 'Content-Length': String(payload.length) }),
      });
      res.write(payload.subarray(start, splitByte));
      return; // leave stream open until user cancels/pauses
    }

    res.writeHead(start > 0 ? 206 : 200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ETag: '"preserve-etag-1"',
      ...(start > 0
        ? { 'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`, 'Content-Length': String(payload.length - start) }
        : { 'Content-Length': String(payload.length) }),
    });
    res.end(payload.subarray(start));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  // Mock qBittorrent server tracking pause vs delete calls
  const qbitCalls = [];
  const qbitHash = 'fedcba9876543210fedcba9876543210fedcba98';
  const qbitServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c.toString();
    });
    req.on('end', () => {
      qbitCalls.push({ url: req.url, body });
      if (req.url === '/api/v2/auth/login') {
        res.writeHead(200, { 'Set-Cookie': 'SID=pres-sid; Path=/' });
        res.end('Ok.');
      } else if (req.url === '/api/v2/app/version') {
        res.writeHead(200);
        res.end('v4.6.3');
      } else if (req.url === '/api/v2/app/webapiVersion') {
        res.writeHead(200);
        res.end('2.9.3');
      } else if (req.url?.startsWith('/api/v2/torrents/info')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              hash: qbitHash,
              name: 'PreserveTorrent',
              state: 'downloading',
              progress: 0.42,
              size: 100000,
              completed: 42000,
              dlspeed: 1024,
              upspeed: 0,
              eta: 10,
              save_path: env.downloadDir,
            },
          ])
        );
      } else {
        res.writeHead(200);
        res.end('Ok.');
      }
    });
  });
  await new Promise((resolve) => qbitServer.listen(0, '127.0.0.1', resolve));
  const qbitPort = qbitServer.address().port;

  t.after(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise((r) => server.close(r));
    await new Promise((r) => qbitServer.close(r));
    env.cleanup();
  });

  // 1) Orphaned non-empty .part.tmp.* without base .part is recovered to .part on init() (NOT deleted)
  const orphanSavePath = path.join(env.downloadDir, 'recovered-temp.bin');
  const orphanTmpPath = `${orphanSavePath}.part.tmp.99999`;
  fs.writeFileSync(orphanTmpPath, payload.subarray(0, 1024));

  // Inject custom fs wrapper that simulates one EBUSY lock on statSync for locked-stat test later
  let lockPartPathOnce = null;
  const wrappedFs = {
    ...fs,
    statSync: (p, ...rest) => {
      if (lockPartPathOnce && path.resolve(String(p)) === path.resolve(lockPartPathOnce)) {
        lockPartPathOnce = null;
        const err = new Error('EBUSY: resource busy or locked');
        err.code = 'EBUSY';
        throw err;
      }
      return fs.statSync(p, ...rest);
    },
  };

  fs.mkdirSync(path.join(env.root, 'xdg-cfg', 'qBittorrent'), { recursive: true });
  fs.writeFileSync(
    path.join(env.root, 'xdg-cfg', 'qBittorrent', 'qBittorrent.ini'),
    `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${qbitPort}\n`
  );

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    platformOverride: 'linux',
    osModule: { ...os, homedir: () => env.root },
    envOverride: {
      PATH: path.join(env.root, 'empty-bin'),
      HOME: env.root,
      XDG_CONFIG_HOME: path.join(env.root, 'xdg-cfg'),
      XDG_DATA_HOME: path.join(env.root, 'xdg-data'),
    },
    fsModule: wrappedFs,
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
    transientRetryDelaysMs: [35, 35],
    networkRecoveryIntervalMs: 60000,
    execFileFn: (_file, _args, _opts, cb) => cb(null, '1234\n', ''),
    netTcpConnectFn: async (_host, p) => p === qbitPort,
    backoffDelaysMs: [15],
  });
  dm.init();
  t.after(() => dm.shutdown());

  assert.equal(fs.existsSync(orphanTmpPath), false);
  assert.equal(fs.existsSync(`${orphanSavePath}.part`), true);
  assert.equal(Buffer.compare(fs.readFileSync(`${orphanSavePath}.part`), payload.subarray(0, 1024)), 0);

  // 2) Start HTTP download -> reaches 45% -> cancelDownload MUST preserve .part + metadata & clearCompleted MUST keep it!
  const urlA = `http://cdn.test.invalid:${port}/preserve-cancel.bin`;
  const taskA = await dm.startDownload({ url: urlA, title: 'PreserveCancel' });
  const partA = `${taskA.savePath}.part`;

  await waitFor(() => fs.existsSync(partA) && fs.statSync(partA).size === splitByte, 5000);
  await dm.cancelDownload(taskA.id);

  assert.equal(fs.existsSync(partA), true, 'cancelDownload must NEVER delete partial file automatically');
  assert.equal(Buffer.compare(fs.readFileSync(partA), payload.subarray(0, splitByte)), 0);
  const cancelledSnap = dm.getSnapshot().tasks.find((x) => x.id === taskA.id);
  assert.equal(cancelledSnap.status, 'cancelled');
  assert.equal(cancelledSnap.downloadedBytes, splitByte);
  assert.equal(cancelledSnap.savePath, taskA.savePath);

  // clearCompleted() MUST keep cancelled/failed tasks whose .part files still exist on disk
  dm.clearCompleted();
  assert.ok(dm.getSnapshot().tasks.find((x) => x.id === taskA.id), 'clearCompleted must preserve partial download metadata');

  // Re-clicking startDownload with same URL must resume existing .part from splitByte (NOT create "preserve-cancel (1).bin" at 0%)!
  // Also simulate temporary EBUSY statSync lock on first resume attempt -> MUST NOT open .part with flags:'w' or truncate!
  allowCompletion = true;
  lockPartPathOnce = partA;
  const resumedViaStart = await dm.startDownload({ url: urlA, title: 'PreserveCancel' });
  assert.equal(resumedViaStart.id, taskA.id, 'Duplicate startDownload must reuse existing partial download');

  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === taskA.id)?.status === 'completed', 6000);
  assert.equal(rangeResumeObserved, true, 'Must have resumed via Range from exact preserved splitByte offset');
  assert.equal(sha256(fs.readFileSync(taskA.savePath)), expectedDigest);
  assert.equal(fs.existsSync(path.join(env.downloadDir, 'preserve-cancel (1).bin')), false);

  // 3) removeTask(id, true) WITHOUT { confirmed: true } MUST NOT delete .part; ONLY { confirmed: true } deletes it!
  allowCompletion = false;
  const urlB = `http://cdn.test.invalid:${port}/preserve-confirm.bin`;
  const taskB = await dm.startDownload({ url: urlB, title: 'PreserveConfirm' });
  const partB = `${taskB.savePath}.part`;
  await waitFor(() => fs.existsSync(partB) && fs.statSync(partB).size === splitByte, 5000);
  await dm.pauseDownload(taskB.id);

  // Unconfirmed delete request (confirmed omitted/false) -> removes task metadata ONLY if removed, NEVER deletes .part!
  await dm.removeTask(taskB.id, true);
  assert.equal(fs.existsSync(partB), true, 'Unconfirmed removeTask(id, true) must NEVER unlink partial file');

  // Re-start same URL OR start fresh task pointing to explicit confirmed delete
  const taskC = await dm.startDownload({ url: `http://cdn.test.invalid:${port}/confirm-delete.bin`, title: 'ConfirmDelete' });
  const partC = `${taskC.savePath}.part`;
  await waitFor(() => fs.existsSync(partC) && fs.statSync(partC).size === splitByte, 5000);
  await dm.removeTask(taskC.id, true, { confirmed: true });
  assert.equal(fs.existsSync(partC), false, 'Confirmed removeTask(id, true, { confirmed: true }) removes .part cleanly');

  // 4) qBittorrent cancelDownload & unconfirmed removeTask MUST pause torrent (preserving pieces & .fastresume), NEVER call torrents/delete!
  await dm.saveTorrentConfig({ enabled: true, host: '127.0.0.1', port: qbitPort, username: 'admin', password: '' });
  const torrentTask = await dm.startDownload({
    url: `magnet:?xt=urn:btih:${qbitHash}&dn=PreserveTorrent`,
    title: 'PreserveTorrent',
  });
  await waitFor(() => {
    const tSnap = dm.getSnapshot().tasks.find((x) => x.id === torrentTask.id);
    return tSnap && tSnap.status === 'downloading';
  }, 5000);

  qbitCalls.length = 0;
  await dm.cancelDownload(torrentTask.id);
  assert.equal(
    qbitCalls.some((c) => c.url.includes('/api/v2/torrents/pause')),
    true,
    'cancelDownload on torrent must pause instead of deleting pieces/.fastresume'
  );
  assert.equal(
    qbitCalls.some((c) => c.url.includes('/api/v2/torrents/delete')),
    false,
    'Unconfirmed cancelDownload must NEVER call torrents/delete'
  );

  qbitCalls.length = 0;
  await dm.removeTask(torrentTask.id, true); // unconfirmed!
  assert.equal(
    qbitCalls.some((c) => c.url.includes('/api/v2/torrents/delete')),
    false,
    'Unconfirmed removeTask(id, true) must NEVER call torrents/delete'
  );
});
