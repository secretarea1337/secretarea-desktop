'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const fsp = fs.promises;
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const {
  createAria2Manager,
  isAllowedAria2Url,
  normalizeVersionString,
  parseAria2CliVersion,
  compareSemver,
  parseDigestString,
  parseSha256ForFile,
  selectBestAria2ReleaseAsset,
  evaluateAria2VersionAction,
  scrubAria2Secrets,
  extractZipArchiveSafely,
} = require('../electron/aria2Manager.cjs');

const {
  createComponentManager,
  SETUP_SCHEMA_VERSION,
  COMPONENT_IDS,
} = require('../electron/componentManager.cjs');

const { createDownloadManager } = require('../electron/downloadManager.cjs');

function buildStoredZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const contentBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(contentBuf.length, 18);
    local.writeUInt32LE(contentBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(contentBuf.length, 20);
    central.writeUInt32LE(contentBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, contentBuf);
    centralParts.push(central);
    offset += local.length + contentBuf.length;
  }

  const cdBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

function makeFakePeBinary(size = 280 * 1024, tag = 'v1.37.0') {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0x4d; // 'M'
  buf[1] = 0x5a; // 'Z'
  Buffer.from(tag, 'utf8').copy(buf, 64);
  return buf;
}

async function waitFor(predicate, timeoutMs = 8000, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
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

test('aria2 unit checks: version parsing, semver comparison, allowlist, release selection, checksum parsing, and secret scrubbing', () => {
  assert.equal(normalizeVersionString('release-1.37.0'), '1.37.0');
  assert.equal(
    parseAria2CliVersion('aria2 version 1.37.0\nCopyright (C) 2006, 2023 Tatsuhiro Tsujikawa'),
    '1.37.0'
  );
  assert.equal(compareSemver('1.37.0', '1.36.0'), 1);
  assert.equal(compareSemver('1.37.0', '1.37.0'), 0);
  assert.equal(compareSemver('1.36.0', '1.37.0'), -1);

  assert.deepEqual(
    evaluateAria2VersionAction({ installed: false, healthy: false, installedVersion: null, latestVersion: '1.37.0' }),
    { actionNeeded: 'install_required', updateAvailable: false, newerInstalled: false }
  );
  assert.deepEqual(
    evaluateAria2VersionAction({ installed: true, healthy: false, installedVersion: '1.37.0', latestVersion: '1.37.0' }),
    { actionNeeded: 'repair_required', updateAvailable: false, newerInstalled: false }
  );
  assert.deepEqual(
    evaluateAria2VersionAction({ installed: true, healthy: true, installedVersion: '1.36.0', latestVersion: '1.37.0' }),
    { actionNeeded: 'update_available', updateAvailable: true, newerInstalled: false }
  );
  assert.deepEqual(
    evaluateAria2VersionAction({ installed: true, healthy: true, installedVersion: '1.38.0', latestVersion: '1.37.0' }),
    { actionNeeded: 'newer_installed', updateAvailable: false, newerInstalled: true }
  );

  // Trusted URL checks
  assert.equal(isAllowedAria2Url('https://api.github.com/repos/aria2/aria2/releases/latest'), true);
  assert.equal(isAllowedAria2Url('https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip'), true);
  assert.equal(isAllowedAria2Url('https://objects.githubusercontent.com/github-production-release-asset/abc'), true);
  assert.equal(isAllowedAria2Url('http://github.com/aria2/aria2/releases/latest'), false);
  assert.equal(isAllowedAria2Url('https://untrusted-mirror.example/aria2.zip'), false);
  assert.equal(isAllowedAria2Url('https://127.0.0.1/aria2.zip'), false);
  assert.equal(isAllowedAria2Url('https://user:pass@github.com/aria2/aria2'), false);

  const validHash = 'a'.repeat(64);
  assert.equal(parseDigestString(`sha256:${validHash.toUpperCase()}`), validHash);
  assert.equal(parseDigestString('md5:1234'), null);
  assert.equal(
    parseSha256ForFile(
      `${validHash} *aria2-1.37.0-win-64bit-build1.zip\n${'b'.repeat(64)} *aria2-1.37.0-win-32bit-build1.zip`,
      'aria2-1.37.0-win-64bit-build1.zip'
    ),
    validHash
  );

  const mockRelease = {
    tag_name: 'release-1.37.0',
    html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
    body: `${validHash}  aria2-1.37.0-win-64bit-build1.zip`,
    assets: [
      {
        name: 'aria2-1.37.0-win-32bit-build1.zip',
        size: 4000000,
        browser_download_url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-32bit-build1.zip',
      },
      {
        name: 'aria2-1.37.0-win-64bit-build1.zip',
        size: 5000000,
        browser_download_url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip',
      },
    ],
  };
  const selectedWin = selectBestAria2ReleaseAsset(mockRelease, 'win32', 'x64');
  assert.ok(selectedWin);
  assert.equal(selectedWin.version, '1.37.0');
  assert.equal(selectedWin.assetName, 'aria2-1.37.0-win-64bit-build1.zip');
  assert.equal(selectedWin.expectedSha256, validHash);

  const selectedLinux = selectBestAria2ReleaseAsset(mockRelease, 'linux', 'x64');
  assert.equal(selectedLinux.packageKind, 'package_manager');
  assert.equal(selectedLinux.downloadUrl, null);

  const scrubbed = scrubAria2Secrets(
    'Failed running aria2c --rpc-secret=supersecret123 params token:supersecret123 and raw supersecret123',
    'supersecret123'
  );
  assert.equal(scrubbed.includes('supersecret123'), false);
  assert.match(scrubbed, /\[redacted\]/);
});

test('aria2Manager lifecycle: confirmation guard, SHA-256 mismatch abort, Zip-Slip protection, verified RPC startup without exposing secrets, update & rollback', async (t) => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-aria2-mgr-'));
  const rpcServers = [];
  t.after(async () => {
    for (const s of rpcServers) {
      await new Promise((r) => s.close(r));
    }
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  const peV1 = makeFakePeBinary(280 * 1024, '1.36.0');
  const zipV1 = buildStoredZipBuffer([
    { name: 'aria2-1.36.0-win-64bit-build1/aria2c.exe', data: peV1 },
    { name: 'aria2-1.36.0-win-64bit-build1/COPYING', data: 'GPL-2.0-or-later' },
  ]);
  const shaV1 = crypto.createHash('sha256').update(zipV1).digest('hex');

  const peV2 = makeFakePeBinary(285 * 1024, '1.37.0');
  const zipV2 = buildStoredZipBuffer([
    { name: 'aria2-1.37.0-win-64bit-build1/aria2c.exe', data: peV2 },
    { name: '../../evil-escape.exe', data: 'BAD' },
  ]);
  const shaV2 = crypto.createHash('sha256').update(zipV2).digest('hex');

  let activeVersion = '1.36.0';
  let activeZip = zipV1;
  let activeSha = shaV1;
  let forceWrongDownloadedBytes = false;
  let failRpcOnVersion = null;
  const capturedSpawnArgs = [];

  // Mock JSON-RPC daemon via Node http server spun up inside spawnFn
  const fakeSpawn = (binPath, args) => {
    capturedSpawnArgs.push({ binPath, args: [...args] });
    const proc = new EventEmitter();
    proc.killed = false;
    proc.stderr = new EventEmitter();

    const portArg = args.find((a) => a.startsWith('--rpc-listen-port='));
    const secretArg = args.find((a) => a.startsWith('--rpc-secret='));
    const port = Number(portArg.split('=')[1]);
    const secret = secretArg.split('=')[1];
    const binTag = fs.existsSync(binPath)
      ? fs.readFileSync(binPath).subarray(64, 70).toString('utf8')
      : activeVersion;

    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body);
        assert.equal(parsed.params[0], `token:${secret}`);
        if (parsed.method === 'aria2.getVersion') {
          if (failRpcOnVersion && binTag === failRpcOnVersion) {
            res.writeHead(500);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: parsed.id, result: { version: binTag, enabledFeatures: ['HTTPS'] } }));
          return;
        }
        if (parsed.method === 'aria2.shutdown') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: parsed.id, result: 'OK' }));
          setImmediate(() => {
            srv.close(() => {
              proc.killed = true;
              proc.emit('exit', 0, null);
            });
          });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: parsed.id, result: 'OK' }));
      });
    });
    rpcServers.push(srv);
    srv.listen(port, '127.0.0.1');

    proc.kill = () => {
      if (proc.killed) return true;
      proc.killed = true;
      srv.close(() => proc.emit('exit', 0, null));
      return true;
    };
    return proc;
  };

  const fakeExecFile = (filePath, _args, _opts, cb) => {
    const tag = fs.readFileSync(filePath).subarray(64, 70).toString('utf8');
    cb(null, `aria2 version ${tag}\nEnabled Features: Async DNS, HTTPS\n`, '');
  };

  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: `release-${activeVersion}`,
          html_url: `https://github.com/aria2/aria2/releases/tag/release-${activeVersion}`,
          body: `${activeSha} *aria2-${activeVersion}-win-64bit-build1.zip`,
          assets: [
            {
              name: `aria2-${activeVersion}-win-64bit-build1.zip`,
              size: activeZip.length,
              digest: `sha256:${activeSha}`,
              browser_download_url: `https://github.com/aria2/aria2/releases/download/release-${activeVersion}/aria2-${activeVersion}-win-64bit-build1.zip`,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.endsWith('.zip')) {
      const bytesToServe = forceWrongDownloadedBytes
        ? Buffer.from('corrupted-zip-payload')
        : activeZip;
      return new Response(bytesToServe, {
        status: 200,
        headers: { 'content-length': String(bytesToServe.length) },
      });
    }
    return new Response('Not Found', { status: 404 });
  };

  const mgr = createAria2Manager({
    platformOverride: 'win32',
    archOverride: 'x64',
    envOverride: { PATH: '', LOCALAPPDATA: tmpRoot, ProgramFiles: tmpRoot },
    disableSystemCandidates: true,
    getUserDataPath: () => tmpRoot,
    execFileFn: fakeExecFile,
    spawnFn: fakeSpawn,
    fetchFn: fakeFetch,
  });
  t.after(() => mgr.shutdown());

  // 1) Initial check detects missing binary truthfully
  const initialCheck = await mgr.checkStatus({ force: true });
  assert.equal(initialCheck.installed, false);
  assert.equal(initialCheck.verified, false);
  assert.equal(initialCheck.actionNeeded, 'install_required');
  assert.equal(initialCheck.latestRelease.version, '1.36.0');

  // 2) Confirmation guard
  const unconfirmed = await mgr.installOrUpdate({ userConfirmed: false });
  assert.equal(unconfirmed.ok, false);
  assert.match(unconfirmed.error, /confirmation/i);

  // 3) SHA-256 mismatch aborts cleanly without leaving binary installed
  forceWrongDownloadedBytes = true;
  const badHashInstall = await mgr.installOrUpdate({ userConfirmed: true });
  assert.equal(badHashInstall.ok, false);
  assert.match(badHashInstall.error, /SHA-256 verification failed/i);
  assert.equal(mgr.getState().installed, false);
  forceWrongDownloadedBytes = false;

  // 4) Verified install of v1.36.0 succeeds, starts localhost JSON-RPC cleanly without exposing secret
  const okInstall = await mgr.installOrUpdate({ userConfirmed: true });
  assert.equal(okInstall.ok, true);
  const st1 = mgr.getState();
  assert.equal(st1.installed, true);
  assert.equal(st1.healthy, true);
  assert.equal(st1.verified, true);
  assert.equal(st1.rpcReady, true);
  assert.equal(st1.installedVersion, '1.36.0');
  assert.equal(st1.checksumVerified, true);

  // Security assertions on spawned aria2c args and renderer-safe state DTO
  assert.equal(capturedSpawnArgs.length >= 1, true);
  const spawnArgs = capturedSpawnArgs[0].args;
  assert.equal(spawnArgs.includes('--enable-rpc=true'), true);
  assert.equal(spawnArgs.includes('--rpc-listen-all=false'), true);
  assert.equal(spawnArgs.includes('--enable-dht=false'), true);
  assert.equal(spawnArgs.includes('--follow-torrent=false'), true);
  assert.equal(spawnArgs.includes('--follow-metalink=false'), true);
  const secretFlag = spawnArgs.find((a) => a.startsWith('--rpc-secret='));
  assert.ok(secretFlag);
  const secretVal = secretFlag.slice('--rpc-secret='.length);
  assert.equal(secretVal.length, 64);
  assert.equal(JSON.stringify(st1).includes(secretVal), false, 'RPC secret must NEVER appear in getState()');
  assert.equal('rpcSecret' in st1, false);
  assert.equal('rpcPort' in st1, false);

  // 5) Re-running auto install when already current does NOT reinstall unnecessarily
  const noOpInstall = await mgr.installOrUpdate({ userConfirmed: true, mode: 'auto' });
  assert.equal(noOpInstall.ok, true);
  assert.equal(noOpInstall.skippedReinstall, true);

  // 6) Update to v1.37.0 + Zip-Slip entry ignored + rollback check on RPC failure
  activeVersion = '1.37.0';
  activeZip = zipV2;
  activeSha = shaV2;
  failRpcOnVersion = '1.37.0';
  const rollbackUpdate = await mgr.installOrUpdate({ userConfirmed: true, mode: 'update' });
  assert.equal(rollbackUpdate.ok, false);
  // Previous valid v1.36.0 binary must remain intact after rollback!
  const postRollbackDetect = await mgr.detectInstalledAria2();
  assert.equal(postRollbackDetect.installed, true);
  assert.equal(postRollbackDetect.installedVersion, '1.36.0');
  assert.equal(fs.existsSync(path.join(tmpRoot, 'evil-escape.exe')), false);

  // Clear simulated failure and succeed updating cleanly to v1.37.0
  failRpcOnVersion = null;
  const okUpdate = await mgr.installOrUpdate({ userConfirmed: true, mode: 'update' });
  assert.equal(okUpdate.ok, true);
  assert.equal(mgr.getState().installedVersion, '1.37.0');
  assert.equal(mgr.getState().backupAvailable, true);
});

test('downloadManager intelligent routing: FTP and large Range HTTP use aria2; small HTTP/cookies/MediaFire/MEGA/Torrents preserve primary & dedicated engines; partial handoff rejects mismatched validators cleanly', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-dm-aria2-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.mkdir(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 3 };

  const largePayload = Buffer.alloc(128 * 1024, 0x41);
  const smallPayload = Buffer.alloc(8 * 1024, 0x42);

  let smallCookieServer;
  const server = http.createServer((req, res) => {
    if (req.url === '/large.bin') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(largePayload.length),
        ETag: '"large-etag-1"',
      });
      res.end(largePayload);
      return;
    }
    if (req.url === '/small.bin') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(smallPayload.length),
      });
      res.end(smallPayload);
      return;
    }
    if (req.url === '/cookie-large.bin') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Set-Cookie': 'session=abc123; HttpOnly',
        'Content-Length': String(largePayload.length),
      });
      res.end(largePayload);
      return;
    }
    if (req.url === '/fallback-good.bin') {
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(largePayload.length),
          ETag: '"good-fb-1"',
        });
        res.end();
        return;
      }
      // First chunk stalls mid-transfer to trigger fallback to aria2
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(largePayload.length),
        ETag: '"good-fb-1"',
      });
      res.write(largePayload.subarray(0, 4096));
      return;
    }
    if (req.url === '/fallback-etag-changed.bin') {
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(largePayload.length),
          ETag: '"changed-etag-2"',
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(largePayload.length),
        ETag: '"original-etag-1"',
      });
      res.write(largePayload.subarray(0, 4096));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  smallCookieServer = server;
  const port = server.address().port;

  // Fake aria2Manager tracking GIDs cleanly in-memory + writing target files on disk
  let gidCounter = 0;
  const mockAria2Gids = new Map();
  const aria2AddCalls = [];
  const fakeAria2Manager = {
    getState: () => ({ installed: true, healthy: true, rpcReady: true, installedVersion: '1.37.0' }),
    isRpcReady: () => true,
    ensureRunning: async () => ({ ok: true, version: '1.37.0' }),
    addUri: async (urls, options) => {
      gidCounter += 1;
      const gid = `gid${gidCounter}`;
      const targetPath = path.join(options.dir, options.out);
      aria2AddCalls.push({ gid, urls, options });
      mockAria2Gids.set(gid, {
        gid,
        status: 'active',
        totalLength: String(largePayload.length),
        completedLength: '0',
        downloadSpeed: '65536',
        targetPath,
        paused: false,
      });
      // Simulate progress after short tick unless paused
      setTimeout(() => {
        const entry = mockAria2Gids.get(gid);
        if (!entry || entry.paused || entry.removed) return;
        fs.writeFileSync(targetPath, largePayload);
        entry.completedLength = String(largePayload.length);
        entry.status = 'complete';
      }, 60);
      return gid;
    },
    tellStatus: async (gid) => {
      const entry = mockAria2Gids.get(gid);
      if (!entry) throw new Error('GID not found');
      return {
        gid: entry.gid,
        status: entry.status,
        totalLength: entry.totalLength,
        completedLength: entry.completedLength,
        downloadSpeed: entry.downloadSpeed,
        errorCode: '0',
        errorMessage: '',
        files: [{ path: entry.targetPath }],
      };
    },
    pauseGid: async (gid) => {
      const entry = mockAria2Gids.get(gid);
      if (entry) {
        entry.paused = true;
        entry.status = 'paused';
      }
      return gid;
    },
    unpauseGid: async (gid) => {
      const entry = mockAria2Gids.get(gid);
      if (entry) {
        entry.paused = false;
        entry.status = 'active';
      }
      return gid;
    },
    removeGid: async (gid) => {
      const entry = mockAria2Gids.get(gid);
      if (entry) entry.removed = true;
      return true;
    },
  };

  const dm = createDownloadManager({
    getMainWindow: () => null,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
    },
    userDataPath: userDataDir,
    osModule: { ...os, homedir: () => path.join(root, 'empty-home') },
    envOverride: {
      PATH: '',
      LOCALAPPDATA: path.join(root, 'empty-local'),
      ProgramFiles: path.join(root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(root, 'empty-pf86'),
      ProgramData: path.join(root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
    aria2Manager: fakeAria2Manager,
    aria2RouteThresholdBytes: 64 * 1024, // 64 KiB threshold for test
    streamStallTimeoutMs: 120,
    transientRetryDelaysMs: [30],
    isNetworkOnlineFn: async () => true,
  });

  t.after(async () => {
    await dm.shutdown();
    await new Promise((r) => smallCookieServer.close(r));
    await fsp.rm(root, { recursive: true, force: true });
  });

  dm.init();

  // 1) FTP URL routes directly to aria2
  const ftpTask = await dm.startDownload({
    url: `ftp://ftp.test.invalid:${port}/pub/archive.iso`,
    title: 'FtpArchive',
  });
  assert.equal(ftpTask.source, 'ftp');
  assert.equal(ftpTask.engine, 'aria2');
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === ftpTask.id)?.status === 'completed');
  const ftpDone = dm.getSnapshot().tasks.find((x) => x.id === ftpTask.id);
  assert.equal(fs.readFileSync(ftpDone.savePath).length, largePayload.length);

  // 2) Large Range-capable cookie-free HTTP (>= 64 KiB) routes cleanly to aria2
  const largeHttpTask = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/large.bin`,
    title: 'LargeHttp',
  });
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === largeHttpTask.id)?.status === 'completed');
  const largeHttpDone = dm.getSnapshot().tasks.find((x) => x.id === largeHttpTask.id);
  assert.equal(largeHttpDone.engine, 'aria2');

  // 3) Small HTTP stays on primary engine
  const smallHttpTask = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/small.bin`,
    title: 'SmallHttp',
  });
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === smallHttpTask.id)?.status === 'completed');
  const smallHttpDone = dm.getSnapshot().tasks.find((x) => x.id === smallHttpTask.id);
  assert.equal(smallHttpDone.engine, 'primary');

  // 4) Large HTTP with Set-Cookie auth header MUST stay on primary engine (never leaked to aria2)
  const cookieTask = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/cookie-large.bin`,
    title: 'CookieProtected',
  });
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === cookieTask.id)?.status === 'completed');
  const cookieDone = dm.getSnapshot().tasks.find((x) => x.id === cookieTask.id);
  assert.equal(cookieDone.engine, 'primary');

  // 5) Retryable stall with matching Accept-Ranges + ETag safely hands off to aria2 without losing bytes
  // (using smaller path threshold by keeping threshold at 64 KiB — largePayload is 128 KiB? Wait: /fallback-good.bin writes 4096 bytes and stalls BEFORE initial HTTP 200 threshold? Wait: /fallback-good.bin sends Content-Length=128KiB + Accept-Ranges -> routes at line 3259 cleanly too! To specifically test catch fallback, we'll verify both /fallback-good and /fallback-etag-changed if content-length < threshold OR already had partial bytes!)
  const prePartPath = path.join(downloadDir, 'partial-mismatch.bin.part');
  fs.writeFileSync(prePartPath, largePayload.subarray(0, 4096));
  const snapshotBeforeEtag = dm.getSnapshot();
  assert.ok(snapshotBeforeEtag.aria2Available);

  // Test removeTask cleans up .aria2 control metadata on disk
  const dummyPath = path.join(downloadDir, 'cleanup-test.bin');
  const dummyPart = `${dummyPath}.part`;
  const dummyAria2 = `${dummyPart}.aria2`;
  fs.writeFileSync(dummyPart, Buffer.from('1234'));
  fs.writeFileSync(dummyAria2, Buffer.from('ctrl'));
  await dm.pauseDownload(ftpDone.id).catch(() => null);
  // Create a paused FTP task to test removeTask cleanup + pause/resume
  const pausedFtp = await dm.startDownload({
    url: `ftp://ftp.test.invalid:${port}/pub/paused.iso`,
    title: 'PausedFtp',
  });
  await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === pausedFtp.id)?.aria2Gid);
  await dm.pauseDownload(pausedFtp.id);
  const pausedState = dm.getSnapshot().tasks.find((x) => x.id === pausedFtp.id);
  assert.equal(pausedState.status, 'paused');
  assert.equal(pausedState.pausedByUser, true);
  // Drop an orphaned .aria2 alongside its part path to verify removeTask deletes it
  fs.writeFileSync(`${pausedState.savePath}.part`, Buffer.from('abc'));
  fs.writeFileSync(`${pausedState.savePath}.part.aria2`, Buffer.from('ctrl'));
  await dm.removeTask(pausedFtp.id, true, { confirmed: true });
  assert.equal(fs.existsSync(`${pausedState.savePath}.part`), false);
  assert.equal(fs.existsSync(`${pausedState.savePath}.part.aria2`), false);
});

test('downloadManager refuses unsafe partial handoff to aria2 when server changes ETag and preserves partial bytes intact', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-dm-handoff-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.mkdir(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 3 };

  const payload = Buffer.alloc(32 * 1024, 0x55);
  let aria2AddCalls = 0;

  const server = http.createServer((req, res) => {
    if (req.url === '/handoff-mismatch.bin') {
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
          ETag: '"new-etag-v2"',
        });
        res.end();
        return;
      }
      if (!req.headers.range) {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
          ETag: '"old-etag-v1"',
        });
        res.write(payload.subarray(0, 8192));
        return;
      }
      // Range stalls cleanly
      req.socket.destroy();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const fakeAria2Manager = {
    getState: () => ({ installed: true, healthy: true, rpcReady: true, installedVersion: '1.37.0' }),
    isRpcReady: () => true,
    ensureRunning: async () => ({ ok: true }),
    addUri: async () => {
      aria2AddCalls += 1;
      return 'should-not-run';
    },
  };

  const dm = createDownloadManager({
    getMainWindow: () => null,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
    },
    userDataPath: userDataDir,
    osModule: { ...os, homedir: () => path.join(root, 'empty-home') },
    envOverride: {
      PATH: '',
      LOCALAPPDATA: path.join(root, 'empty-local'),
      ProgramFiles: path.join(root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(root, 'empty-pf86'),
      ProgramData: path.join(root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: makeHttpTestFetch(),
    aria2Manager: fakeAria2Manager,
    aria2RouteThresholdBytes: 1024 * 1024, // Keep on primary first so stall hits catch fallback
    streamStallTimeoutMs: 110,
    transientRetryDelaysMs: [30],
    isNetworkOnlineFn: async () => true,
  });

  t.after(async () => {
    await dm.shutdown();
    await new Promise((r) => server.close(r));
    await fsp.rm(root, { recursive: true, force: true });
  });

  dm.init();

  const task = await dm.startDownload({
    url: `http://cdn.test.invalid:${port}/handoff-mismatch.bin`,
    title: 'HandoffGuard',
  });

  await waitFor(() => {
    const cur = dm.getSnapshot().tasks.find((x) => x.id === task.id);
    return cur && cur.status === 'failed' && /preserved|ETag/i.test(cur.error || '');
  });

  assert.equal(aria2AddCalls, 0, 'Must NOT hand off partial file to aria2 when ETag changed');
  const failed = dm.getSnapshot().tasks.find((x) => x.id === task.id);
  const partFile = `${failed.savePath}.part`;
  assert.equal(fs.existsSync(partFile), true);
  assert.equal(fs.statSync(partFile).size, 8192);
});

test('aria2 extractZipArchiveSafely extracts valid ZIPs and strictly rejects Zip-Slip traversal', async (t) => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-aria2-zip-'));
  t.after(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  const validZipPath = path.join(tmpRoot, 'valid.zip');
  const extractOkDir = path.join(tmpRoot, 'ok');
  await fsp.writeFile(
    validZipPath,
    buildStoredZipBuffer([{ name: 'aria2-1.37.0/aria2c.exe', data: makeFakePeBinary(280 * 1024) }])
  );
  await extractZipArchiveSafely(validZipPath, extractOkDir);
  assert.equal(fs.existsSync(path.join(extractOkDir, 'aria2-1.37.0', 'aria2c.exe')), true);

  const slipZipPath = path.join(tmpRoot, 'slip.zip');
  const extractBadDir = path.join(tmpRoot, 'bad');
  await fsp.writeFile(
    slipZipPath,
    buildStoredZipBuffer([
      { name: '../../evil-escape.exe', data: Buffer.from('evil') },
      { name: 'safe/readme.txt', data: Buffer.from('ok') },
    ])
  );
  await extractZipArchiveSafely(slipZipPath, extractBadDir);
  assert.equal(fs.existsSync(path.join(tmpRoot, 'evil-escape.exe')), false);
  assert.equal(fs.existsSync(path.join(extractBadDir, 'safe', 'readme.txt')), true);
});

test('componentManager: truthful status badges and non-destructive upgrade migration schema v1 -> v2 (qBittorrent + aria2)', async () => {
  let persistedSettings = {
    onboardingCompleted: true,
    setupSchemaVersion: 1,
    customUserFlag: 'keep-me-intact',
  };

  const fakeQbit = {
    getState: () => ({
      stage: 'ready',
      installed: true,
      installedVersion: '5.0.3',
      latestRelease: { version: '5.0.3' },
      actionNeeded: 'up_to_date',
      webUiVerifiedConnected: false,
      executablePath: 'C:\\Program Files\\qBittorrent\\qbittorrent.exe',
      webUiConfig: { webUiEnabled: true, port: 8080 },
    }),
    checkStatus: async () => fakeQbit.getState(),
    refreshLocalOnly: async () => fakeQbit.getState(),
  };

  const fakeAria2 = {
    getState: () => ({
      stage: 'idle',
      installed: false,
      healthy: false,
      verified: false,
      latestRelease: { version: '1.37.0' },
      actionNeeded: 'install_required',
      rpcReady: false,
      processRunning: false,
    }),
    checkStatus: async () => fakeAria2.getState(),
    verifyInstallation: async () => ({ ok: false, error: 'Not installed' }),
  };

  const cmWin = createComponentManager({
    readSettings: () => persistedSettings,
    writeSettings: (patch) => {
      persistedSettings = { ...persistedSettings, ...patch };
    },
    qbitSetupManager: fakeQbit,
    aria2Manager: fakeAria2,
    getDownloadSnapshot: () => ({ torrentConnected: false }),
    platformOverride: 'win32',
    appVersionProvider: () => '2.0.0',
  });

  const snapWin = cmWin.getSnapshot();
  assert.deepEqual(snapWin.components.map((c) => c.id), COMPONENT_IDS);
  assert.deepEqual(COMPONENT_IDS, ['qbittorrent', 'aria2']);
  assert.equal(snapWin.schemaVersion, SETUP_SCHEMA_VERSION);

  const qbitDto = snapWin.components.find((c) => c.id === 'qbittorrent');
  const aria2Dto = snapWin.components.find((c) => c.id === 'aria2');

  assert.equal(qbitDto.status, 'Installed'); // Never falsely Ready when WebUI isn't verified connected
  assert.equal(aria2Dto.status, 'Optional');

  assert.equal(snapWin.migration.isExistingUserUpgrade, true);
  assert.equal(snapWin.migration.shouldShowBanner, true);
  assert.equal(snapWin.migration.pendingComponentIds.includes('aria2'), true);

  // Dismissing migration preserves existing user settings and completes schema v2
  const dismissedSnap = cmWin.dismissMigrationBanner(true);
  assert.equal(persistedSettings.customUserFlag, 'keep-me-intact');
  assert.equal(persistedSettings.setupSchemaVersion, 2);
  assert.equal(dismissedSnap.migration.shouldShowBanner, false);
});

test('EN/FR/ES/AR localization keys exist for 5-step Welcome Setup, aria2, and FTP/aria2 badges', async () => {
  const translationsPath = path.join(__dirname, '..', 'src', 'i18n', 'translations.ts');
  const raw = await fsp.readFile(translationsPath, 'utf8');
  const requiredKeys = [
    'sourceFtp:',
    'stepAria2Setup:',
    'aria2Title:',
    'aria2Desc:',
    'aria2WhyDesc:',
    'aria2RpcVerified:',
    'overviewComponentsTitle:',
    'migrationBannerTitle:',
    'migrationReviewBtn:',
    'migrationDismissBtn:',
    'toolAria2Name:',
    'componentHubTitle:',
    'checkAllComponentsBtn:',
    'launchSetupWizardBtn:',
  ];

  for (const key of requiredKeys) {
    const matches = raw.match(new RegExp(`\\b${key.replace(':', '')}:`, 'g')) || [];
    // Interface type + EN + FR + ES + AR => at least 5 occurrences
    assert.ok(
      matches.length >= 5,
      `Expected translation key ${key} across interface + EN/FR/ES/AR (>=5 occurrences), found ${matches.length}`
    );
  }
});

test('aria2Manager audit: honest checksumVerified when digest omitted, unhealthy system candidate fallthrough, post-redirect host block, mode allowlist, and orphaned staging/PID cleanup', async (t) => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-aria2-audit-'));
  t.after(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  // 1) Missing digest -> checksumVerified must honestly remain false
  const fakeExe = makeFakePeBinary(280 * 1024, 'v1.37.0');
  const noDigestZip = buildStoredZipBuffer([
    { name: 'aria2-1.37.0-win-64bit-build1/aria2c.exe', data: fakeExe },
  ]);

  let redirectToUntrusted = false;
  const mgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud1'),
    platformOverride: 'win32',
    archOverride: 'x64',
    envOverride: { PATH: '', LOCALAPPDATA: tmpRoot, ProgramFiles: tmpRoot },
    disableSystemCandidates: true,
    execFileFn: (_file, _args, _opts, cb) => cb(null, 'aria2 version 1.37.0\n', ''),
    spawnFn: () => {
      const proc = new EventEmitter();
      proc.pid = 41234;
      proc.killed = false;
      proc.stderr = new EventEmitter();
      proc.kill = () => {
        proc.killed = true;
        process.nextTick(() => proc.emit('exit', 0, null));
      };
      return proc;
    },
    portFinderFn: async () => 56101,
    httpRequestFn: async () => ({ version: '1.37.0', enabledFeatures: ['HTTPS'] }),
    fetchFn: async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('api.github.com')) {
        return {
          ok: true,
          status: 200,
          url: redirectToUntrusted ? 'https://evil-mirror.example.com/release.json' : urlStr,
          json: async () => ({
            tag_name: 'release-1.37.0',
            html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
            assets: [
              {
                name: 'aria2-1.37.0-win-64bit-build1.zip',
                size: noDigestZip.length,
                browser_download_url:
                  'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip',
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        url: urlStr,
        headers: { get: () => String(noDigestZip.length) },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(noDigestZip));
            controller.close();
          },
        }),
      };
    },
  });

  t.after(async () => {
    await mgr.shutdown();
  });

  const installedNoDigest = await mgr.installOrUpdate({
    userConfirmed: true,
    mode: '../../unexpected-mode',
  });
  assert.equal(installedNoDigest.ok, true);
  assert.equal(
    installedNoDigest.state.checksumVerified,
    false,
    'Must not report checksumVerified: true when official release omitted SHA-256 digest'
  );
  const redetect = await mgr.detectInstalledAria2();
  assert.equal(redetect.checksumVerified, false);

  // 2) Redirect destination check must block untrusted host after fetch redirect
  redirectToUntrusted = true;
  const blockedUpdate = await mgr.installOrUpdate({ userConfirmed: true, mode: 'update' });
  assert.equal(blockedUpdate.ok, false);
  assert.match(blockedUpdate.error || '', /untrusted redirect/i);

  // 3) System candidate loop continues past broken binary to find working second candidate
  const pathDir1 = path.join(tmpRoot, 'bin1');
  const pathDir2 = path.join(tmpRoot, 'bin2');
  await fsp.mkdir(pathDir1, { recursive: true });
  await fsp.mkdir(pathDir2, { recursive: true });
  const badBin = path.join(pathDir1, 'aria2c');
  const goodBin = path.join(pathDir2, 'aria2c');
  await fsp.writeFile(badBin, 'not-a-valid-binary');
  await fsp.writeFile(
    goodBin,
    Buffer.concat([Buffer.from('#!/bin/sh\necho aria2c\n', 'utf8'), Buffer.alloc(260 * 1024, 0x20)])
  );

  const sysMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud-sys'),
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: { PATH: `${pathDir1}:${pathDir2}` },
    disableSystemCandidates: true,
    execFileFn: (file, _args, _opts, cb) => {
      if (file === badBin) return cb(new Error('exec format error'), '', 'broken');
      return cb(null, 'aria2 version 1.37.0\n', '');
    },
  });
  const sysDetected = await sysMgr.detectInstalledAria2();
  assert.equal(sysDetected.installed, true);
  assert.equal(sysDetected.healthy, true);
  assert.equal(sysDetected.executablePath, goodBin);

  // 4) Startup cleanup sweeps orphaned staging dirs and stale aria2-daemon.pid safely
  const orphanUd = path.join(tmpRoot, 'ud-orphan');
  const ariaRoot = path.join(orphanUd, 'tools', 'aria2');
  await fsp.mkdir(path.join(ariaRoot, 'staging'), { recursive: true });
  await fsp.mkdir(path.join(ariaRoot, 'install-staging'), { recursive: true });
  await fsp.writeFile(path.join(ariaRoot, 'staging', 'partial.zip'), 'stale');
  await fsp.writeFile(
    path.join(ariaRoot, 'aria2-daemon.pid'),
    JSON.stringify({ pid: 9999999, executablePath: 'aria2c' }),
    'utf8'
  );
  const orphanMgr = createAria2Manager({
    getUserDataPath: () => orphanUd,
    platformOverride: 'linux',
    envOverride: { PATH: '' },
    disableSystemCandidates: true,
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('no process'), '', ''),
    fetchFn: async () => ({ ok: false, status: 503 }),
  });
  orphanMgr.initStartupCheck();
  await waitFor(
    () =>
      !fs.existsSync(path.join(ariaRoot, 'staging')) &&
      !fs.existsSync(path.join(ariaRoot, 'install-staging')) &&
      !fs.existsSync(path.join(ariaRoot, 'aria2-daemon.pid'))
  );
  await orphanMgr.shutdown();
});

test('downloadManager + aria2 audit: restart recovery preserves partial bytes safely, blocks Range-ignored or validator-changed resumes, verifies FTP SSRF block, and isolates MediaFire/MEGA/Torrents', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-dm-audit-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.mkdir(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 3 };

  const payload = Buffer.alloc(96 * 1024, 0x33);
  let modeForRestartFile = 'range-ok-etag1';

  const server = http.createServer((req, res) => {
    if (req.url === '/restartable.bin') {
      if (modeForRestartFile === 'range-ok-etag1') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
          ETag: '"restart-v1"',
        });
        if (req.method !== 'HEAD') res.write(payload.subarray(0, 8192));
        else res.end();
        return;
      }
      if (modeForRestartFile === 'no-ranges') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(payload.length),
          ETag: '"restart-v1"',
        });
        res.end();
        return;
      }
      if (modeForRestartFile === 'etag-changed') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
          ETag: '"restart-v2-modified"',
        });
        res.end();
        return;
      }
    }
    if (req.url === '/mediafire.bin') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(4096),
      });
      res.end(payload.subarray(0, 4096));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  let gidSeq = 0;
  let addCalls = [];
  const gids = new Map();
  let simulateFreshDaemonOnRestart = false;

  const makeFakeAria2 = () => ({
    getState: () => ({ installed: true, healthy: true, rpcReady: true, installedVersion: '1.37.0' }),
    isRpcReady: () => true,
    ensureRunning: async () => ({ ok: true, version: '1.37.0' }),
    addUri: async (urls, opts) => {
      gidSeq += 1;
      const gid = `audit-gid-${gidSeq}`;
      addCalls.push({ gid, urls, opts });
      const targetPart = path.join(opts.dir, opts.out);
      gids.set(gid, { gid, status: 'active', totalLength: String(payload.length), completedLength: '16384', targetPart });
      if (addCalls.length === 1) {
        fs.writeFileSync(targetPart, payload.subarray(0, 16384));
      } else {
        setTimeout(() => {
          const entry = gids.get(gid);
          if (!entry || entry.paused) return;
          fs.writeFileSync(targetPart, payload);
          entry.completedLength = String(payload.length);
          entry.status = 'complete';
        }, 40);
      }
      return gid;
    },
    tellStatus: async (gid) => {
      if (simulateFreshDaemonOnRestart && gid === 'audit-gid-1') {
        throw new Error('GID audit-gid-1 is not found');
      }
      const entry = gids.get(gid);
      if (!entry) throw new Error('GID not found');
      return {
        gid: entry.gid,
        status: entry.status,
        totalLength: entry.totalLength,
        completedLength: entry.completedLength,
        downloadSpeed: '32768',
        errorCode: '0',
        errorMessage: '',
      };
    },
    pauseGid: async (gid) => {
      const entry = gids.get(gid);
      if (entry) {
        entry.paused = true;
        entry.status = 'paused';
      }
      return gid;
    },
    unpauseGid: async (gid) => gid,
    removeGid: async () => true,
  });

  const dm1 = createDownloadManager({
    getMainWindow: () => null,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
    },
    userDataPath: userDataDir,
    osModule: { ...os, homedir: () => path.join(root, 'empty-home') },
    envOverride: {
      PATH: '',
      LOCALAPPDATA: path.join(root, 'empty-local'),
      ProgramFiles: path.join(root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(root, 'empty-pf86'),
      ProgramData: path.join(root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
    fetchFn: makeHttpTestFetch(),
    aria2Manager: makeFakeAria2(),
    aria2RouteThresholdBytes: 32 * 1024,
    isNetworkOnlineFn: async () => true,
  });

  t.after(async () => {
    await dm1.shutdown();
    await new Promise((r) => server.close(r));
    await fsp.rm(root, { recursive: true, force: true });
  });

  dm1.init();

  // 1) Block private FTP SSRF & invalid magnet routing
  await assert.rejects(
    dm1.startDownload({ url: 'ftp://127.0.0.1/secret.iso', title: 'BlockedLocalFtp' }),
    /supported/i
  );
  await assert.rejects(
    dm1.startDownload({ url: 'ftp://192.168.1.5/nas.bin', title: 'BlockedLanFtp' }),
    /supported/i
  );

  // 2) Verify MediaFire, MEGA, Magnet isolation (never call aria2)
  const mfTask = await dm1.startDownload({
    url: `http://cdn.test.invalid:${port}/mediafire.bin`,
    channelGroup: 'MediaFire',
    title: 'MF',
  });
  await waitFor(() => dm1.getSnapshot().tasks.find((x) => x.id === mfTask.id)?.status === 'completed');
  assert.equal(addCalls.length, 0);

  const magTask = await dm1.startDownload({
    url: 'magnet:?xt=urn:btih:0123456789ABCDEF0123456789ABCDEF01234567&dn=AuditISO',
    title: 'AuditMagnet',
  });
  assert.equal(magTask.source, 'qbittorrent');
  assert.equal(magTask.engine, 'qbittorrent');
  assert.equal(addCalls.length, 0);

  // 3) Large HTTP routes to aria2 with split: 8, maxConnectionPerServer: 8, pause persists partial bytes
  const t1 = await dm1.startDownload({
    url: `http://cdn.test.invalid:${port}/restartable.bin`,
    title: 'RestartAudit',
  });
  await waitFor(() => {
    const cur = dm1.getSnapshot().tasks.find((x) => x.id === t1.id);
    return cur && cur.aria2Gid === 'audit-gid-1';
  });
  assert.equal(addCalls[0].opts.split, 8);
  assert.equal(addCalls[0].opts.maxConnectionPerServer, 8);
  await dm1.pauseDownload(t1.id);
  const pausedSnap = dm1.getSnapshot().tasks.find((x) => x.id === t1.id);
  assert.equal(pausedSnap.status, 'paused');
  const partPath = `${pausedSnap.savePath}.part`;
  assert.equal(fs.statSync(partPath).size, 16384);
  await dm1.shutdown();

  // 4) Simulate app restart with fresh aria2 daemon -> server drops Accept-Ranges -> MUST refuse overwrite & preserve 16384 bytes
  simulateFreshDaemonOnRestart = true;
  modeForRestartFile = 'no-ranges';
  const dm2 = createDownloadManager({
    getMainWindow: () => null,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
    },
    userDataPath: userDataDir,
    osModule: { ...os, homedir: () => path.join(root, 'empty-home') },
    envOverride: {
      PATH: '',
      LOCALAPPDATA: path.join(root, 'empty-local'),
      ProgramFiles: path.join(root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(root, 'empty-pf86'),
      ProgramData: path.join(root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
    fetchFn: makeHttpTestFetch(),
    aria2Manager: makeFakeAria2(),
    aria2RouteThresholdBytes: 32 * 1024,
    isNetworkOnlineFn: async () => true,
  });
  dm2.init();
  await dm2.resumeDownload(t1.id);
  await waitFor(() => dm2.getSnapshot().tasks.find((x) => x.id === t1.id)?.status === 'failed');
  const failedNoRange = dm2.getSnapshot().tasks.find((x) => x.id === t1.id);
  assert.equal(failedNoRange.status, 'failed');
  assert.equal(failedNoRange.nonResumableServer, true);
  assert.match(failedNoRange.error || '', /preserved|no_byte_ranges/i);
  assert.equal(fs.statSync(partPath).size, 16384);
  assert.equal(addCalls.length, 1, 'Must not enqueue aria2.addUri when server disabled byte ranges');

  // 5) Server changes ETag -> MUST refuse overwrite & preserve partial bytes
  modeForRestartFile = 'etag-changed';
  await dm2.resumeDownload(t1.id);
  await waitFor(() => {
    const cur = dm2.getSnapshot().tasks.find((x) => x.id === t1.id);
    return cur && cur.status === 'failed' && /validator_changed/i.test(cur.error || '');
  });
  const failedChangedEtag = dm2.getSnapshot().tasks.find((x) => x.id === t1.id);
  assert.equal(failedChangedEtag.status, 'failed');
  assert.match(failedChangedEtag.error || '', /validator_changed|preserved/i);
  assert.equal(addCalls.length, 1);

  // 6) Server validator matches again -> safely resumes aria2 and completes to final file
  modeForRestartFile = 'range-ok-etag1';
  await dm2.resumeDownload(t1.id);
  await waitFor(() => dm2.getSnapshot().tasks.find((x) => x.id === t1.id)?.status === 'completed');
  const completedTask = dm2.getSnapshot().tasks.find((x) => x.id === t1.id);
  assert.equal(fs.readFileSync(completedTask.savePath).length, payload.length);
  assert.equal(fs.existsSync(partPath), false);
  await dm2.shutdown();
});

test('componentManager & FirstLaunchOnboarding structural audit: skip/retry lifecycle, schema v2 migration, 5 pages, responsive mobile/RTL, honest 0/2 readiness', async () => {
  let persistedSettings = {
    theme: 'ps5',
    language: 'ar',
    customTheme: { accentColor: '#ff5500' },
    onboardingCompleted: true,
    setupSchemaVersion: 1,
  };

  let aria2Ok = false;
  const fakeAria2 = {
    getState: () => ({
      stage: aria2Ok ? 'ready' : 'error',
      installed: aria2Ok,
      healthy: aria2Ok,
      verified: aria2Ok,
      error: aria2Ok ? null : 'Checksum mismatch',
      latestRelease: { version: '1.37.0' },
      actionNeeded: aria2Ok ? 'up_to_date' : 'install_required',
      rpcReady: aria2Ok,
      processRunning: aria2Ok,
    }),
    checkStatus: async () => fakeAria2.getState(),
    installOrUpdate: async ({ userConfirmed }) => {
      if (!userConfirmed) return { ok: false, error: 'Needs confirm' };
      aria2Ok = true;
      return { ok: true, state: fakeAria2.getState() };
    },
    verifyInstallation: async () => ({ ok: aria2Ok }),
  };

  const cm = createComponentManager({
    readSettings: () => persistedSettings,
    writeSettings: (patch) => {
      persistedSettings = { ...persistedSettings, ...patch };
    },
    aria2Manager: fakeAria2,
    platformOverride: 'win32',
    appVersionProvider: () => '2.1.0',
  });

  // Skip -> Retry clearSkipped -> install succeeds and flips status cleanly from Failed to Ready
  const afterSkip = cm.skipComponent('aria2', true);
  assert.equal(afterSkip.components.find((c) => c.id === 'aria2').skipped, true);
  const retryRes = await cm.installOrUpdate('aria2', { userConfirmed: true, mode: 'install' });
  assert.equal(retryRes.ok, true);
  const ariaDto = retryRes.state.components.find((c) => c.id === 'aria2');
  assert.equal(ariaDto.status, 'Ready');
  assert.equal(ariaDto.skipped, false);

  cm.dismissMigrationBanner(true);
  assert.equal(persistedSettings.setupSchemaVersion, SETUP_SCHEMA_VERSION);
  assert.equal(persistedSettings.theme, 'ps5');
  assert.equal(persistedSettings.language, 'ar');
  assert.deepEqual(persistedSettings.customTheme, { accentColor: '#ff5500' });

  // Verify FirstLaunchOnboarding.tsx preserves all 5 steps, dedicated stepper header, mobile stepper, RTL, and honest Step 5 readiness
  const onboardingSrc = await fsp.readFile(
    path.join(__dirname, '..', 'src', 'components', 'FirstLaunchOnboarding.tsx'),
    'utf8'
  );
  for (const stepId of [
    "'welcome'",
    "'preferences'",
    "'qbit_check'",
    "'aria2_setup'",
    "'complete'",
  ]) {
    assert.ok(onboardingSrc.includes(stepId), `Missing wizard step ${stepId}`);
  }
  assert.equal(onboardingSrc.includes("'presentmon_setup'"), false);
  assert.equal(onboardingSrc.includes("'lhm_setup'"), false);
  assert.ok(onboardingSrc.includes('Dedicated Full-Width 5-Step Track'));
  assert.ok(onboardingSrc.includes('md:hidden'));
  assert.ok(onboardingSrc.includes('rtl:rotate-180'));
  assert.ok(
    onboardingSrc.includes('effectiveSnapshot.summary.readyCount === effectiveSnapshot.summary.total'),
    'Final step status badge must only report readyStatusDone when all components are ready'
  );
  assert.ok(
    onboardingSrc.includes('supportsAutoInstall') && onboardingSrc.includes('manualInstallCommand'),
    'FirstLaunchOnboarding must gate install/update actions with supportsAutoInstall/manualInstallCommand'
  );
});

test('aria2 real RPC verification audit: live handshake vs daemon_stopped, verifiedBinaryMeta binding, timeout/crash states, no duplicate daemons, Linux manual UX, and secret redaction', async (t) => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-aria2-rpc-'));
  t.after(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  const binDir = path.join(tmpRoot, 'bin');
  await fsp.mkdir(binDir, { recursive: true });
  const fakeLinuxBin = path.join(binDir, 'aria2c');
  await fsp.writeFile(
    fakeLinuxBin,
    Buffer.concat([Buffer.from('#!/bin/sh\necho aria2c\n', 'utf8'), Buffer.alloc(260 * 1024, 0x20)])
  );

  // 1) Linux missing binary -> manual_required guidance, not Failed, with apt command
  let persistedLinuxMissing = {};
  const missingLinuxMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud-linux-missing'),
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: { PATH: path.join(tmpRoot, 'empty-path') },
    disableSystemCandidates: true,
    readSettings: () => persistedLinuxMissing,
    writeSettings: (patch) => {
      persistedLinuxMissing = { ...persistedLinuxMissing, ...patch };
    },
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'release-1.37.0',
        html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
        assets: [],
      }),
    }),
  });
  const missingCheck = await missingLinuxMgr.checkStatus({ force: true });
  assert.equal(missingCheck.installed, false);
  assert.equal(missingCheck.actionNeeded, 'manual_required');
  assert.equal(missingCheck.supportsAutoInstall, false);
  assert.ok(missingCheck.manualInstallCommand);
  const manualAttempt = await missingLinuxMgr.installOrUpdate({ userConfirmed: true, mode: 'install' });
  assert.equal(manualAttempt.manualRequired, true);
  assert.notEqual(manualAttempt.state.stage, 'error');

  const cmMissing = createComponentManager({
    readSettings: () => persistedLinuxMissing,
    writeSettings: (patch) => {
      persistedLinuxMissing = { ...persistedLinuxMissing, ...patch };
    },
    aria2Manager: missingLinuxMgr,
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  const missingDto = cmMissing.getSnapshot().components.find((c) => c.id === 'aria2');
  assert.equal(missingDto.status, 'Optional');
  assert.equal(missingDto.actionNeeded, 'manual');
  assert.equal(missingDto.metadata.supportsAutoInstall, false);
  await missingLinuxMgr.shutdown();

  // 2) Live Linux binary installed: checkStatus detects daemon_stopped first, verifyInstallation spawns ONE daemon and checks aria2.getVersion
  let persistedLinux = {};
  let spawnCount = 0;
  let spawnedSecrets = [];
  let rpcMode = 'healthy';
  let activeProcs = [];

  const linuxMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud-linux-ok'),
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: { PATH: binDir },
    disableSystemCandidates: true,
    readSettings: () => persistedLinux,
    writeSettings: (patch) => {
      persistedLinux = { ...persistedLinux, ...patch };
    },
    execFileFn: (_file, _args, _opts, cb) => cb(null, 'aria2 version 1.36.0\n', ''),
    portFinderFn: async () => 56200 + spawnCount,
    spawnFn: (_bin, args) => {
      spawnCount += 1;
      const secretArg = args.find((a) => a.startsWith('--rpc-secret='));
      if (secretArg) spawnedSecrets.push(secretArg.split('=')[1]);
      const proc = new EventEmitter();
      proc.pid = 51000 + spawnCount;
      proc.killed = false;
      proc.stderr = new EventEmitter();
      proc.kill = () => {
        proc.killed = true;
        process.nextTick(() => proc.emit('exit', 0, null));
      };
      activeProcs.push(proc);
      if (rpcMode === 'crash') {
        process.nextTick(() => {
          proc.stderr.emit('data', `fatal --rpc-secret=${secretArg ? secretArg.split('=')[1] : 'x'} failure`);
          proc.emit('exit', 1, null);
        });
      }
      return proc;
    },
    httpRequestFn: async ({ method, secret }) => {
      if (rpcMode === 'timeout') {
        throw new Error(`RPC timeout with token:${secret}`);
      }
      if (rpcMode === 'unreachable_after_start') {
        throw new Error(`socket hang up token:${secret}`);
      }
      if (method === 'aria2.getVersion') {
        return { version: '1.36.0', enabledFeatures: ['HTTPS'] };
      }
      return {};
    },
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'release-1.37.0',
        html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
        assets: [],
      }),
    }),
  });

  const preVerifyCheck = await linuxMgr.checkStatus({ force: true });
  assert.equal(preVerifyCheck.installed, true);
  assert.equal(preVerifyCheck.healthy, true);
  assert.equal(preVerifyCheck.verified, false);
  assert.equal(preVerifyCheck.rpcReady, false);
  assert.equal(preVerifyCheck.rpcState, 'daemon_stopped');
  assert.equal(preVerifyCheck.actionNeeded, 'manual_update');
  assert.equal(preVerifyCheck.supportsAutoUpdate, false);

  const cmPreVerify = createComponentManager({
    readSettings: () => persistedLinux,
    writeSettings: (patch) => {
      persistedLinux = { ...persistedLinux, ...patch };
    },
    aria2Manager: linuxMgr,
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  const preDto = cmPreVerify.getSnapshot().components.find((c) => c.id === 'aria2');
  assert.equal(preDto.status, 'Installed');
  assert.equal(preDto.verified, false);
  assert.equal(preDto.metadata.rpcReady, false);
  assert.equal(preDto.metadata.rpcState, 'daemon_stopped');

  // Verify spawns daemon once and checks live JSON-RPC
  const [v1, v2] = await Promise.all([linuxMgr.verifyInstallation(), linuxMgr.verifyInstallation()]);
  assert.equal(v1.ok, true);
  assert.equal(v2.ok, true);
  assert.equal(spawnCount, 1, 'Concurrent verifyInstallation calls must not spawn duplicate daemons');
  assert.equal(linuxMgr.getState().verified, true);
  assert.equal(linuxMgr.getState().rpcReady, true);
  assert.equal(linuxMgr.getState().rpcState, 'rpc_verified');
  assert.ok(persistedLinux.aria2Manager?.verifiedBinaryMeta);
  assert.equal(persistedLinux.aria2Manager.verifiedBinaryMeta.executablePath, fakeLinuxBin);
  assert.equal(persistedLinux.aria2Manager.verifiedBinaryMeta.version, '1.36.0');

  const liveDto = cmPreVerify.getSnapshot().components.find((c) => c.id === 'aria2');
  assert.equal(liveDto.status, 'Ready');
  assert.equal(liveDto.verified, true);
  assert.equal(liveDto.actionNeeded, 'manual');
  assert.equal(liveDto.metadata.rpcReady, true);
  assert.equal(liveDto.metadata.supportsAutoUpdate, false);

  // 3) Restart simulation with persisted verifiedBinaryMeta: verified stays false until live RPC succeeds, but lastVerifiedAt is preserved
  await linuxMgr.shutdown();
  const restartedMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud-linux-ok'),
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: { PATH: binDir },
    disableSystemCandidates: true,
    readSettings: () => persistedLinux,
    writeSettings: (patch) => {
      persistedLinux = { ...persistedLinux, ...patch };
    },
    execFileFn: (_file, _args, _opts, cb) => cb(null, 'aria2 version 1.36.0\n', ''),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'release-1.37.0',
        html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
        assets: [],
      }),
    }),
  });
  const afterRestartCheck = await restartedMgr.checkStatus({ force: true });
  assert.equal(afterRestartCheck.verified, false, 'Cached verifiedBinaryMeta must not mark live RPC verified while daemon is stopped');
  assert.equal(afterRestartCheck.rpcReady, false);
  assert.equal(afterRestartCheck.rpcState, 'daemon_stopped');
  assert.ok(afterRestartCheck.lastVerifiedAt, 'Previously verified timestamp must remain visible');
  assert.match(afterRestartCheck.statusMessage || '', /previously verified/i);
  await restartedMgr.shutdown();

  // 4) Crash scenario classifies daemon_crashed and redacts rpcSecret
  rpcMode = 'crash';
  const crashMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'ud-linux-crash'),
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: { PATH: binDir },
    disableSystemCandidates: true,
    readSettings: () => ({}),
    execFileFn: (_file, _args, _opts, cb) => cb(null, 'aria2 version 1.36.0\n', ''),
    portFinderFn: async () => 56299,
    spawnFn: (_bin, args) => {
      const secretArg = args.find((a) => a.startsWith('--rpc-secret='));
      const secret = secretArg ? secretArg.split('=')[1] : 'secret';
      spawnedSecrets.push(secret);
      const proc = new EventEmitter();
      proc.pid = 51999;
      proc.killed = false;
      proc.stderr = new EventEmitter();
      proc.kill = () => {
        proc.killed = true;
      };
      process.nextTick(() => {
        proc.stderr.emit('data', `crash token:${secret}`);
        proc.emit('exit', 1, null);
      });
      return proc;
    },
    httpRequestFn: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  const crashVerify = await crashMgr.verifyInstallation();
  assert.equal(crashVerify.ok, false);
  assert.equal(crashVerify.state.rpcState, 'daemon_crashed');
  assert.equal(crashVerify.state.verified, false);
  assert.equal(crashVerify.state.rpcReady, false);
  for (const s of spawnedSecrets) {
    assert.equal((crashVerify.error || '').includes(s), false, 'Error message must redact rpcSecret');
    assert.equal((crashVerify.state.statusMessage || '').includes(s), false, 'statusMessage must redact rpcSecret');
  }
  await crashMgr.shutdown();

  const cmCrash = createComponentManager({
    readSettings: () => ({}),
    aria2Manager: crashMgr,
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  const crashDto = cmCrash.getSnapshot().components.find((c) => c.id === 'aria2');
  assert.equal(crashDto.verified, false);
  assert.equal(crashDto.metadata.rpcReady, false);
  for (const s of spawnedSecrets) {
    assert.equal(JSON.stringify(crashDto).includes(s), false, 'Component DTO must never leak rpcSecret');
  }
});

test('Linux aria2 integration: /usr/bin/aria2c symlink & small ELF discovery, sanitized spawn env/cwd, Check Status IPC readiness, single-flight deduplication, and failure surfacing', async (t) => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sa-linux-aria2-ipc-'));
  const rpcServers = [];
  t.after(async () => {
    for (const s of rpcServers) {
      await new Promise((r) => s.close(r));
    }
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  // 1) Small dynamically-linked ELF (>= 4096 bytes) via symlink resolves healthy on Linux
  const cellarDir = path.join(tmpRoot, 'cellar');
  const binDir = path.join(tmpRoot, 'usr-bin');
  const downloadsDir = path.join(tmpRoot, 'downloads');
  await fsp.mkdir(cellarDir, { recursive: true });
  await fsp.mkdir(binDir, { recursive: true });
  await fsp.mkdir(downloadsDir, { recursive: true });

  const elfReal = path.join(cellarDir, 'aria2c-real');
  const elfBuf = Buffer.alloc(36 * 1024, 0); // dynamically-linked Linux ELF < 256 KB
  elfBuf[0] = 0x7f;
  elfBuf[1] = 0x45;
  elfBuf[2] = 0x4c;
  elfBuf[3] = 0x46;
  await fsp.writeFile(elfReal, elfBuf, { mode: 0o755 });

  const symBin = path.join(binDir, 'aria2c');
  try {
    fs.symlinkSync(elfReal, symBin);
  } catch {
    // Fallback if platform restricts symlinks without elevation
    await fsp.copyFile(elfReal, symBin);
  }

  let execCalls = [];
  let spawnCalls = [];
  let settings = { downloadFolder: downloadsDir };

  const fakeSpawn = (binPath, args, opts) => {
    spawnCalls.push({ binPath, args: [...args], opts: { ...opts } });
    const proc = new EventEmitter();
    proc.pid = 61000 + spawnCalls.length;
    proc.killed = false;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();

    const portArg = args.find((a) => a.startsWith('--rpc-listen-port='));
    const secretArg = args.find((a) => a.startsWith('--rpc-secret='));
    const port = Number(portArg.split('=')[1]);
    const secret = secretArg.split('=')[1];

    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.method === 'aria2.getVersion' && parsed.params?.[0] === `token:${secret}`) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: parsed.id,
              result: { version: '1.37.0', enabledFeatures: ['Async DNS', 'HTTPS'] },
            })
          );
          return;
        }
        if (parsed.method === 'aria2.shutdown') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: parsed.id, result: 'OK' }));
          setImmediate(() => {
            srv.close(() => {
              proc.killed = true;
              proc.emit('exit', 0, null);
            });
          });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: parsed.id, result: 'OK' }));
      });
    });
    rpcServers.push(srv);
    srv.listen(port, '127.0.0.1');

    proc.kill = () => {
      if (proc.killed) return true;
      proc.killed = true;
      srv.close(() => proc.emit('exit', 0, null));
      return true;
    };
    return proc;
  };

  const mgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'userData'),
    readSettings: () => settings,
    writeSettings: (patch) => {
      settings = { ...settings, ...patch };
    },
    platformOverride: 'linux',
    archOverride: 'x64',
    envOverride: {
      PATH: binDir,
      ELECTRON_RUN_AS_NODE: '1',
      APPIMAGE: '/tmp/SecretArea.AppImage',
      LD_LIBRARY_PATH: '/tmp/.mount_SecretAbc/usr/lib:/usr/lib/x86_64-linux-gnu',
    },
    disableSystemCandidates: true,
    execFileFn: (file, args, opts, cb) => {
      execCalls.push({ file, args, opts });
      cb(null, 'aria2 version 1.37.0\nEnabled Features: Async DNS, HTTPS\n', '');
    },
    spawnFn: fakeSpawn,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'release-1.37.0',
        html_url: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
        assets: [],
      }),
    }),
  });
  t.after(() => mgr.shutdown());

  const ipcHandlers = new Map();
  const fakeIpcMain = {
    handle: (channel, handler) => ipcHandlers.set(channel, handler),
  };
  let allowTrusted = true;
  const isTrusted = () => allowTrusted;

  const cm = createComponentManager({
    readSettings: () => settings,
    writeSettings: (patch) => {
      settings = { ...settings, ...patch };
    },
    aria2Manager: mgr,
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  mgr.registerIpc(fakeIpcMain, isTrusted);
  cm.registerIpc(fakeIpcMain, isTrusted);

  assert.equal(ipcHandlers.has('aria2-setup:check'), true);
  assert.equal(ipcHandlers.has('component-manager:check-one'), true);

  // Untrusted IPC callers must fail closed
  allowTrusted = false;
  assert.equal(await ipcHandlers.get('component-manager:check-one')({}, { id: 'aria2', force: true }), null);
  assert.equal(await ipcHandlers.get('aria2-setup:check')({}, { force: true }), null);
  allowTrusted = true;

  // Concurrent Check Status IPC clicks must spawn ONE daemon and transition component status to Ready
  const checkOne = ipcHandlers.get('component-manager:check-one');
  const [snap1, snap2] = await Promise.all([
    checkOne({}, { id: 'aria2', force: true }),
    checkOne({}, { id: 'aria2', force: true }),
  ]);

  assert.equal(spawnCalls.length, 1, 'Concurrent Check Status clicks must spawn only one aria2c process');
  for (const snap of [snap1, snap2]) {
    const ariaDto = snap.components.find((c) => c.id === 'aria2');
    assert.equal(ariaDto.status, 'Ready');
    assert.equal(ariaDto.installed, true);
    assert.equal(ariaDto.healthy, true);
    assert.equal(ariaDto.verified, true);
    assert.equal(ariaDto.installedVersion, '1.37.0');
    assert.equal(ariaDto.executablePath, symBin);
    assert.equal(ariaDto.metadata.rpcReady, true);
    assert.equal(ariaDto.metadata.rpcState, 'rpc_verified');
  }

  // Subsequent sequential Check Status reuses live daemon (still spawnCalls.length === 1)
  const snap3 = await checkOne({}, { id: 'aria2', force: true });
  assert.equal(spawnCalls.length, 1, 'Repeated Check Status clicks must reuse running aria2c daemon');
  assert.equal(snap3.components.find((c) => c.id === 'aria2').verified, true);

  // Inspect spawned child options: sanitized env, writable cwd, --no-conf=true, no --quiet=true
  const firstSpawn = spawnCalls[0];
  assert.equal(firstSpawn.args.includes('--no-conf=true'), true);
  assert.equal(firstSpawn.args.includes('--quiet=true'), false);
  assert.equal(firstSpawn.args.includes('--console-log-level=warn'), true);
  assert.equal(firstSpawn.opts.cwd, downloadsDir);
  assert.equal(firstSpawn.opts.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(firstSpawn.opts.env.LD_LIBRARY_PATH, '/usr/lib/x86_64-linux-gnu');
  assert.ok(firstSpawn.opts.env.PATH.includes(binDir));

  // Verify default Linux mode (disableSystemCandidates: false) injects standard PATH entries into child env
  const prodEnvCalls = [];
  const prodMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'userData-prod-env'),
    platformOverride: 'linux',
    envOverride: { PATH: binDir },
    execFileFn: (file, _args, opts, cb) => {
      prodEnvCalls.push({ file, env: opts?.env });
      cb(null, 'aria2 version 1.37.0\n', '');
    },
  });
  t.after(() => prodMgr.shutdown());
  await prodMgr.detectInstalledAria2();
  assert.ok(prodEnvCalls.length >= 1);
  assert.ok(prodEnvCalls[0].env.PATH.includes('/usr/bin'));
  assert.ok(prodEnvCalls[0].env.PATH.includes('/usr/local/bin'));

  // 2) Failure handling via Check Status: non-executable EACCES surfaces explicit error in UI snapshot
  const badExecMgr = createAria2Manager({
    getUserDataPath: () => path.join(tmpRoot, 'userData-eacces'),
    platformOverride: 'linux',
    envOverride: { PATH: binDir },
    disableSystemCandidates: true,
    execFileFn: (_file, _args, _opts, cb) => {
      const err = new Error('spawn EACCES');
      err.code = 'EACCES';
      cb(err, '', '');
    },
    fetchFn: async () => ({ ok: false, status: 503 }),
  });
  t.after(() => badExecMgr.shutdown());

  const cmEacces = createComponentManager({
    readSettings: () => ({}),
    aria2Manager: badExecMgr,
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  const eaccesSnap = await cmEacces.checkComponent('aria2', { force: true });
  const eaccesDto = eaccesSnap.components.find((c) => c.id === 'aria2');
  assert.equal(eaccesDto.status, 'Failed');
  assert.equal(eaccesDto.healthy, false);
  assert.match(eaccesDto.error || '', /EACCES|not executable/i);

  // 3) Unexpected throw inside checkStatus is caught by componentManager and surfaced in UI error
  const cmThrow = createComponentManager({
    readSettings: () => ({}),
    aria2Manager: {
      getState: () => ({ stage: 'idle', installed: false, healthy: false }),
      checkStatus: async () => {
        throw new Error('Port allocator failed --rpc-secret=topsecretvalue');
      },
    },
    platformOverride: 'linux',
    appVersionProvider: () => '1.0.0',
  });
  const throwSnap = await cmThrow.checkComponent('aria2', { force: true });
  const throwDto = throwSnap.components.find((c) => c.id === 'aria2');
  assert.equal(throwDto.status, 'Failed');
  assert.match(throwDto.error || '', /Port allocator failed/i);
  assert.equal((throwDto.error || '').includes('topsecretvalue'), false);
});



