'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function getFreeUnusedPort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

const qbitLifecycle = require('../electron/qbitLifecycle.cjs');
const { createDownloadManager, scrubSensitiveText } = require('../electron/downloadManager.cjs');

function makeTempDir(prefix = 'sa-qbit-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failures on temp dir
  }
}

async function startMockQbitWebUiServer(options = {}) {
  const validUser = options.username ?? 'admin';
  const validPass = options.password ?? 'secretpass';
  const version = options.version ?? 'v5.0.3';
  const webApiVersion = options.webApiVersion ?? '2.11.2';
  const force403Ban = Boolean(options.force403Ban);
  const sidToken = 'MockSidToken123456';

  const calls = {
    loginAttempts: 0,
    apiCalls: [],
    addedMagnets: [],
    stoppedHashes: [],
    startedHashes: [],
    deletedHashes: [],
    shutdownCalled: 0,
  };

  let torrents = Array.isArray(options.initialTorrents) ? [...options.initialTorrents] : [];

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');

    calls.apiCalls.push(reqUrl.pathname);

    if (reqUrl.pathname === '/api/v2/auth/login') {
      calls.loginAttempts += 1;
      if (force403Ban) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('User IP is banned for too many failed login attempts');
        return;
      }
      const params = new URLSearchParams(rawBody);
      const u = params.get('username') || '';
      const p = params.get('password') || '';
      if (u === validUser && p === validPass) {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Set-Cookie': `SID=${sidToken}; HttpOnly; Path=/`,
        });
        res.end('Ok.');
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Fails.');
      }
      return;
    }

    const cookieHeader = String(req.headers.cookie || '');
    const authed =
      Boolean(options.localhostBypass) || cookieHeader.includes(`SID=${sidToken}`);

    if (!authed) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    if (reqUrl.pathname === '/api/v2/app/version') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(version);
      return;
    }

    if (reqUrl.pathname === '/api/v2/app/webapiVersion') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(webApiVersion);
      return;
    }

    if (reqUrl.pathname === '/api/v2/torrents/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(torrents));
      return;
    }

    if (reqUrl.pathname === '/api/v2/torrents/add') {
      calls.addedMagnets.push(rawBody);
      torrents.push({
        hash: '0123456789abcdef0123456789abcdef01234567',
        name: 'Test Game Repack',
        size: 1024 * 1024 * 100,
        completed: 1024 * 1024 * 25,
        progress: 0.25,
        dlspeed: 5 * 1024 * 1024,
        upspeed: 128 * 1024,
        eta: 15,
        state: 'downloading',
        num_leechs: 4,
        num_incomplete: 12,
        num_seeds: 18,
        num_complete: 40,
        ratio: 0.12,
        save_path: '/downloads',
      });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Ok.');
      return;
    }

    if (reqUrl.pathname === '/api/v2/torrents/stop' || reqUrl.pathname === '/api/v2/torrents/pause') {
      const params = new URLSearchParams(rawBody);
      calls.stoppedHashes.push({ endpoint: reqUrl.pathname, hashes: params.get('hashes') });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      return;
    }

    if (reqUrl.pathname === '/api/v2/torrents/start' || reqUrl.pathname === '/api/v2/torrents/resume') {
      const params = new URLSearchParams(rawBody);
      calls.startedHashes.push({ endpoint: reqUrl.pathname, hashes: params.get('hashes') });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      return;
    }

    if (reqUrl.pathname === '/api/v2/torrents/delete') {
      const params = new URLSearchParams(rawBody);
      calls.deletedHashes.push(params.get('hashes'));
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      return;
    }

    if (reqUrl.pathname === '/api/v2/app/shutdown') {
      calls.shutdownCalled += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('');
      setImmediate(() => {
        if (options.onShutdown) options.onShutdown();
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    port: address.port,
    calls,
    setTorrents(next) {
      torrents = next;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function createMockEnvAndFs({ iniContent = null, platform = 'linux', fakeBinaryPath = '/usr/bin/qbittorrent' } = {}) {
  const tempDir = makeTempDir();
  const fakeHome = path.join(tempDir, 'home');
  const fakeAppData = path.join(tempDir, 'AppData');
  const userDataDir = path.join(tempDir, 'userData');
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.mkdirSync(fakeAppData, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  if (iniContent !== null) {
    let iniTarget;
    if (platform === 'win32') {
      iniTarget = path.join(fakeAppData, 'qBittorrent', 'qBittorrent.ini');
    } else if (platform === 'darwin') {
      iniTarget = path.join(fakeHome, 'Library', 'Preferences', 'qBittorrent', 'qBittorrent.ini');
    } else {
      iniTarget = path.join(fakeHome, '.config', 'qBittorrent', 'qBittorrent.conf');
    }
    fs.mkdirSync(path.dirname(iniTarget), { recursive: true });
    fs.writeFileSync(iniTarget, iniContent, 'utf8');
  }

  const fakeFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (targetPath) => {
          const clean = String(targetPath || '');
          if (fakeBinaryPath && clean === fakeBinaryPath) return true;
          if (clean.startsWith(tempDir)) return target.existsSync(clean);
          return false;
        };
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  const env = {
    HOME: fakeHome,
    APPDATA: fakeAppData,
    LOCALAPPDATA: path.join(tempDir, 'LocalAppData'),
    XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
    ProgramFiles: path.join(tempDir, 'ProgramFiles'),
    'ProgramFiles(x86)': path.join(tempDir, 'ProgramFilesX86'),
  };

  return {
    tempDir,
    userDataDir,
    fakeFs,
    fakeOs: {
      homedir: () => fakeHome,
      tmpdir: () => tempDir,
    },
    env,
    cleanup() {
      cleanupTempDir(tempDir);
    },
  };
}

test('1. qBittorrent already running -> reuses existing process, connects via WebUI API v2, zero duplicate spawns', async () => {
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'secret' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  let spawnCount = 0;
  let settingsStore = { downloadFolder: envFixture.tempDir };

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => settingsStore,
      writeSettings: (next) => { settingsStore = next; },
      backoffDelaysMs: [20, 40],
      execFileFn: (file, args, _opts, cb) => {
        if (file === 'pgrep') {
          return cb(null, '4242\n', '');
        }
        return cb(new Error('not found'), '', '');
      },
      spawnFn: () => {
        spawnCount += 1;
        return { unref() {} };
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
    });

    const snap = dm.getSnapshot();
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');
    assert.equal(snap.torrentVersion, 'v5.0.3');
    assert.equal(snap.torrentWebApiVersion, '2.11.2');
    assert.equal(spawnCount, 0, 'Must not spawn duplicate process when qBittorrent is already running');
    assert.ok(srv.calls.apiCalls.includes('/api/v2/app/version'));
    assert.ok(srv.calls.apiCalls.includes('/api/v2/app/webapiVersion'));
    assert.ok(srv.calls.apiCalls.includes('/api/v2/torrents/info'));

    dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('2 & 7. qBittorrent installed but stopped + slow WebUI startup -> auto-launches minimized, waits with backoff, authenticates & connects', async () => {
  let serverReady = false;
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'secret' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent-nox',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  let processRunning = false;
  let spawnCalls = [];

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [40, 60, 80, 120],
      maxStartupWaitMs: 3000,
      netTcpConnectFn: async (_host, port) => serverReady && port === srv.port,
      execFileFn: (file, args, _opts, cb) => {
        if (file === 'pgrep' && processRunning) {
          return cb(null, '9001\n', '');
        }
        return cb(new Error('not running'), '', '');
      },
      spawnFn: (exe, args, opts) => {
        spawnCalls.push({ exe, args, opts });
        processRunning = true;
        // Simulate slow WebUI startup (becomes ready after ~90ms, spanning initial refused backoff attempts)
        setTimeout(() => {
          serverReady = true;
        }, 90);
        return { unref() {} };
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
    });

    const snap = dm.getSnapshot();
    assert.equal(spawnCalls.length, 1, 'Should auto-launch qBittorrent once');
    assert.equal(spawnCalls[0].exe, '/usr/bin/qbittorrent-nox');
    assert.equal(spawnCalls[0].opts.detached, true);
    assert.equal(spawnCalls[0].opts.shell, false);
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');
    assert.equal(snap.torrentConnectionDetail.managedByApp, true);

    dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('3. qBittorrent not installed -> reports not_installed cleanly with zero spawns', async () => {
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: null,
  });

  let spawnCount = 0;
  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      netTcpConnectFn: async () => false,
      execFileFn: (_file, _args, _opts, cb) => cb(new Error('missing'), '', ''),
      spawnFn: () => {
        spawnCount += 1;
        return { unref() {} };
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: 18080,
      username: 'admin',
      password: 'pw',
    });

    const snap = dm.getSnapshot();
    assert.equal(snap.torrentConnected, false);
    assert.equal(snap.torrentConnectionState, 'not_installed');
    assert.equal(snap.torrentConnectionDetail.reasonCode, 'not_installed');
    assert.equal(spawnCount, 0);

    dm.shutdown();
  } finally {
    envFixture.cleanup();
  }
});

test('4. WebUI disabled in qBittorrent configuration -> reports webui_disabled and stops retrying', async () => {
  const envFixture = createMockEnvAndFs({
    platform: 'win32',
    fakeBinaryPath: null,
    iniContent: '[Preferences]\nWebUI\\Enabled=false\nWebUI\\Port=8080\n',
  });
  const winExePath = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
  const winEnv = {
    ...envFixture.env,
    APPDATA: path.join(envFixture.tempDir, 'AppData'),
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };
  const winTempPrefix = envFixture.tempDir.replace(/\//g, '\\');
  const mapWinTempPath = (p) => {
    const raw = String(p || '');
    return raw.startsWith(winTempPrefix) ? raw.replace(/\\/g, '/') : raw;
  };
  const winMockFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) => String(p) === winExePath || target.existsSync(mapWinTempPath(p));
      }
      if (prop === 'readFileSync') {
        return (p, ...rest) => target.readFileSync(mapWinTempPath(p), ...rest);
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  let spawnCount = 0;
  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'win32',
      fsModule: winMockFs,
      osModule: envFixture.fakeOs,
      envOverride: winEnv,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      netTcpConnectFn: async () => false,
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'tasklist.exe') {
          return cb(null, 'INFO: No tasks are running which match the specified criteria.\r\n', '');
        }
        return cb(new Error('nope'), '', '');
      },
      spawnFn: () => {
        spawnCount += 1;
        return { unref() {} };
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: 8080,
      username: 'admin',
      password: 'pw',
    });

    const snap = dm.getSnapshot();
    assert.equal(snap.torrentConnected, false);
    assert.equal(snap.torrentConnectionState, 'webui_disabled');
    assert.equal(snap.torrentConnectionDetail.reasonCode, 'webui_disabled');
    assert.equal(snap.torrentConnectionDetail.webUiEnabledInConfig, false);
    assert.equal(spawnCount, 0, 'Should not spam launch when WebUI is explicitly disabled in config');

    dm.shutdown();
  } finally {
    envFixture.cleanup();
  }
});

test('5. Incorrect WebUI credentials -> reports auth_required immediately without brute-forcing login', async () => {
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'right-password' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [20, 40, 80],
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep') return cb(null, '1234\n', '');
        return cb(new Error('nope'), '', '');
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'wrong-password',
    });

    const snap = dm.getSnapshot();
    assert.equal(snap.torrentConnected, false);
    assert.equal(snap.torrentConnectionState, 'auth_required');
    assert.equal(snap.torrentConnectionDetail.reasonCode, 'auth_failed');
    assert.equal(srv.calls.loginAttempts, 1, 'Must stop immediately on failed credentials so localhost is not 403-banned');

    dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('6. Incorrect WebUI port -> detects config/open port mismatch and switches cleanly via applyDetectedTorrentPort', async () => {
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'secret' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  try {
    const wrongPort = await getFreeUnusedPort();
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [15],
      maxStartupWaitMs: 60,
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep') return cb(null, '5555\n', '');
        return cb(new Error('nope'), '', '');
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: wrongPort,
      username: 'admin',
      password: 'secret',
    });

    let snap = dm.getSnapshot();
    assert.equal(snap.torrentConnected, false);
    assert.equal(snap.torrentConnectionState, 'failed');
    assert.equal(snap.torrentConnectionDetail.reasonCode, 'port_mismatch');
    assert.equal(snap.torrentConnectionDetail.detectedConfigPort, srv.port);

    // One-click fix applies detected port and connects
    snap = await dm.applyDetectedTorrentPort(snap.torrentConnectionDetail.detectedConfigPort);
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');
    assert.equal(snap.torrentConfig.port, srv.port);

    dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('8. Failure after max timeout -> bounded backoff terminates cleanly with failed state and no infinite loop', async () => {
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: '[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=19191\n',
  });

  let probeCount = 0;
  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [15, 25],
      maxStartupWaitMs: 120,
      netTcpConnectFn: async () => {
        probeCount += 1;
        return false;
      },
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep') return cb(null, '7777\n', '');
        return cb(new Error('nope'), '', '');
      },
    });

    const result = await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: 19191,
      username: 'admin',
      password: 'secret',
    });

    assert.equal(result.torrentConnected, false);
    assert.equal(result.torrentConnectionState, 'failed');
    assert.equal(result.torrentConnectionDetail.reasonCode, 'timeout');
    assert.ok(probeCount >= 2 && probeCount <= 8, 'Retries must stay strictly bounded');

    dm.shutdown();
  } finally {
    envFixture.cleanup();
  }
});

test('9. Concurrent ensureQbitConnected calls -> single-flight deduplication prevents duplicate qBittorrent launches', async () => {
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'secret' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  let procRunning = false;
  let spawnCount = 0;
  let webReady = false;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [35, 60],
      netTcpConnectFn: async (_h, port) => webReady && port === srv.port,
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep' && procRunning) return cb(null, '8888\n', '');
        return cb(new Error('not running'), '', '');
      },
      spawnFn: () => {
        spawnCount += 1;
        procRunning = true;
        setTimeout(() => {
          webReady = true;
        }, 40);
        return { unref() {} };
      },
    });

    // Save config disabled first, then manually flip & launch 5 concurrent recovery attempts
    await dm.saveTorrentConfig({
      enabled: false,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
    });

    const results = await Promise.all([
      dm.reconnectTorrent(),
      dm.reconnectTorrent(),
      dm.reconnectTorrent(),
      dm.startQbitInBackground(),
      dm.ensureQbitConnected({ trigger: 'manual', allowAutoStart: true, ignoreUserQuit: true }),
    ]);

    assert.equal(spawnCount, 1, 'Concurrent startup calls must never spawn duplicate qBittorrent processes');
    for (const r of results) {
      assert.equal(r.torrentConnected || r.ok, true);
    }

    dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('10. Background persistence on close + active download protection + explicit quitQbitClient', async () => {
  let procRunning = false;
  const srv = await startMockQbitWebUiServer({
    username: 'admin',
    password: 'secret',
    onShutdown: () => {
      procRunning = false;
    },
  });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  try {
    // Case A: Auto-launched by SecretArea, keepQbitRunningOnClose = true (default) -> shutdown() keeps qBit running
    const dm1 = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [20],
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep' && procRunning) return cb(null, '3210\n', '');
        return cb(new Error('not running'), '', '');
      },
      spawnFn: () => {
        procRunning = true;
        return { unref() {} };
      },
    });

    await dm1.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
    });
    assert.equal(dm1.getSnapshot().torrentConnected, true);
    dm1.shutdown();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(srv.calls.shutdownCalled, 0, 'Must NOT kill qBittorrent when keepQbitRunningOnClose is true');

    // Case B: keepQbitRunningOnClose = false, but an active torrent exists -> MUST NOT kill qBittorrent
    const dm2 = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [20],
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep' && procRunning) return cb(null, '3210\n', '');
        return cb(new Error('not running'), '', '');
      },
      spawnFn: () => {
        procRunning = true;
        return { unref() {} };
      },
    });

    procRunning = false; // pretend launched fresh by SecretArea
    await dm2.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
      lifecyclePrefs: { keepQbitRunningOnClose: false },
    });

    await dm2.startDownload({
      url: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Test%20Game%20Repack',
      title: 'Test Game Repack',
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(srv.calls.addedMagnets.length >= 1, 'Magnet must be submitted to WebUI API v2');

    dm2.shutdown();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(srv.calls.shutdownCalled, 0, 'Must NOT terminate active torrent downloads on SecretArea close');

    // Case C: Explicit quitQbitClient() shuts down qBit and prevents auto-restart
    const quitRes = await dm2.quitQbitClient();
    assert.equal(srv.calls.shutdownCalled, 1);
    assert.equal(quitRes.snapshot.torrentConnected, false);
    assert.equal(quitRes.snapshot.torrentConnectionDetail.reasonCode, 'user_stopped');
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('11. Platform-specific detection & background launch: Windows, Linux (GUI + nox + systemd), and macOS (Intel & Apple Silicon)', async () => {
  // --- WINDOWS ---
  const winFixture = createMockEnvAndFs({ platform: 'win32', fakeBinaryPath: null });
  const winExe = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
  const winEnv = {
    ...winFixture.env,
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };
  const winFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) => String(p) === winExe;
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  const winDetected = await qbitLifecycle.detectInstalledQbitPaths({
    platform: 'win32',
    fsModule: winFs,
    osModule: winFixture.fakeOs,
    env: winEnv,
    execFilePromise: async () => ({ ok: false, stdout: '', stderr: '' }),
  });
  assert.equal(winDetected.installed, true);
  assert.equal(winDetected.executablePath, winExe);

  const winExecCalls = [];
  const winLaunch = await qbitLifecycle.launchQbitProcess(
    { executablePath: winExe, minimized: true },
    {
      platform: 'win32',
      fsModule: winFs,
      env: winEnv,
      execFilePromise: async (file, args) => {
        winExecCalls.push({ file, args });
        if (file === 'tasklist.exe') {
          return { ok: true, stdout: 'INFO: No tasks running.\r\n', stderr: '' };
        }
        return { ok: true, stdout: '', stderr: '' };
      },
      spawnFn: () => ({ unref() {} }),
    }
  );
  assert.equal(winLaunch.ok, true);
  assert.equal(winLaunch.launched, true);
  assert.ok(
    winExecCalls.some((c) => c.file === 'powershell.exe' && c.args.join(' ').includes('Minimized')),
    'Windows minimized launch should invoke Start-Process -WindowStyle Minimized'
  );
  winFixture.cleanup();

  // --- LINUX (qbittorrent-nox + systemd user check + GUI) ---
  const linuxFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent-nox',
  });
  const linuxDetected = await qbitLifecycle.detectInstalledQbitPaths({
    platform: 'linux',
    fsModule: linuxFixture.fakeFs,
    osModule: linuxFixture.fakeOs,
    env: linuxFixture.env,
    execFilePromise: async (file, args) => {
      if (file === 'which' && args[0] === 'qbittorrent-nox') {
        return { ok: true, stdout: '/usr/bin/qbittorrent-nox\n', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: '' };
    },
  });
  assert.equal(linuxDetected.installed, true);
  assert.equal(linuxDetected.noxExecutablePath, '/usr/bin/qbittorrent-nox');

  const linuxProcStatus = await qbitLifecycle.detectQbitProcessStatus({
    platform: 'linux',
    execFilePromise: async (file, args) => {
      if (file === 'systemctl' && args.includes('qbittorrent-nox')) {
        return { ok: true, stdout: 'active\n', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: '' };
    },
  });
  assert.equal(linuxProcStatus.running, true);
  assert.equal(linuxProcStatus.viaSystemdUser, true);
  linuxFixture.cleanup();

  // --- MACOS (Apple Silicon Homebrew + Intel /usr/local + .app bundle) ---
  const macFixture = createMockEnvAndFs({
    platform: 'darwin',
    fakeBinaryPath: '/opt/homebrew/bin/qbittorrent',
  });
  const macDetected = await qbitLifecycle.detectInstalledQbitPaths({
    platform: 'darwin',
    fsModule: macFixture.fakeFs,
    osModule: macFixture.fakeOs,
    env: macFixture.env,
    execFilePromise: async () => ({ ok: false, stdout: '', stderr: '' }),
  });
  assert.equal(macDetected.installed, true);
  assert.equal(macDetected.executablePath, '/opt/homebrew/bin/qbittorrent');

  const macExecCalls = [];
  const macAppFixture = createMockEnvAndFs({
    platform: 'darwin',
    fakeBinaryPath: '/Applications/qBittorrent.app/Contents/MacOS/qbittorrent',
  });
  // Allow /Applications/qBittorrent.app directory check cleanly
  const origExists = macAppFixture.fakeFs.existsSync;
  const macFsWithApp = new Proxy(macAppFixture.fakeFs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) =>
          p === '/Applications/qBittorrent.app' || origExists(p);
      }
      return target[prop];
    },
  });
  await qbitLifecycle.launchQbitProcess(
    { executablePath: '/Applications/qBittorrent.app/Contents/MacOS/qbittorrent', minimized: true },
    {
      platform: 'darwin',
      fsModule: macFsWithApp,
      env: macAppFixture.env,
      execFilePromise: async (file, args) => {
        macExecCalls.push({ file, args });
        if (file === 'pgrep') return { ok: false, stdout: '', stderr: '' };
        return { ok: true, stdout: '', stderr: '' };
      },
      spawnFn: () => ({ unref() {} }),
    }
  );
  assert.ok(
    macExecCalls.some((c) => c.file === 'open' && c.args.includes('-g') && c.args.includes('-j')),
    'macOS background launch should use open -g -j -a'
  );
  macFixture.cleanup();
  macAppFixture.cleanup();
});

test('12. Startup & lifecycle preferences persistence, autoStartQbit=false enforcement, security & WebUI API v2 regressions', async () => {
  const srv = await startMockQbitWebUiServer({
    username: 'admin',
    password: 'secret',
    version: 'v4.6.7',
    webApiVersion: '2.9.3',
  });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  let osAutoLaunchWrites = 0;
  let launcherSettings = { downloadFolder: envFixture.tempDir, startWithComputer: false };
  let spawnCount = 0;

  try {
    const dm1 = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => launcherSettings,
      writeSettings: (next) => {
        if (next.startWithComputer !== launcherSettings.startWithComputer) {
          osAutoLaunchWrites += 1;
        }
        launcherSettings = next;
      },
      backoffDelaysMs: [20],
      execFileFn: (file, _args, _opts, cb) => cb(new Error('stopped'), '', ''),
      spawnFn: () => {
        spawnCount += 1;
        return { unref() {} };
      },
    });

    await dm1.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'secret',
    });

    await dm1.saveQbitLifecyclePrefs({
      autoStartQbit: false,
      keepQbitRunningOnClose: true,
      launchQbitMinimized: false,
      autoReconnect: false,
    });
    dm1.shutdown();

    assert.equal(osAutoLaunchWrites, 0, 'Must NEVER modify OS startup consent when saving qBit lifecycle prefs');

    // Second session loads persisted lifecycle prefs and obeys autoStartQbit=false
    spawnCount = 0;
    const dm2 = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => launcherSettings,
      backoffDelaysMs: [20],
      netTcpConnectFn: async () => false,
      execFileFn: (_file, _args, _opts, cb) => cb(new Error('stopped'), '', ''),
      spawnFn: () => {
        spawnCount += 1;
        return { unref() {} };
      },
    });
    dm2.init();
    await new Promise((r) => setTimeout(r, 80));

    const snap2 = dm2.getSnapshot();
    assert.deepEqual(snap2.qbitLifecyclePrefs, {
      autoStartQbit: false,
      keepQbitRunningOnClose: true,
      launchQbitMinimized: false,
      autoReconnect: false,
    });
    assert.equal(spawnCount, 0, 'autoStartQbit=false must prevent automatic launch on SecretArea startup');

    // Loopback security enforcement: non-loopback host is rejected/sanitized
    const badHostSnap = await dm2.saveTorrentConfig({
      enabled: true,
      host: '192.168.1.50',
      port: srv.port,
    });
    assert.equal(badHostSnap.torrentConfig.host, '127.0.0.1', 'Non-loopback host must never be persisted');

    // Sensitive text scrubbing preserves security (no SID or credentials leaked)
    const scrubbed = scrubSensitiveText('Cookie SID=SuperSecretSid; Bearer tok12345; https://user:pass@127.0.0.1:8080');
    assert.ok(!scrubbed.includes('SuperSecretSid'));
    assert.ok(!scrubbed.includes('tok12345'));
    assert.ok(!scrubbed.includes('user:pass'));

    dm2.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('13. Cold-boot auto-enable from qBittorrent.ini + window lifecycle unpause & recovery without manual toggle', async () => {
  const srv = await startMockQbitWebUiServer({
    username: 'admin',
    password: '',
    localhostBypass: true,
    version: 'v5.0.3',
    webApiVersion: '2.11.2',
  });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\nWebUI\\Username=admin\n`,
  });

  let launcherSettings = { downloadFolder: envFixture.tempDir };
  let winRef = null;
  let processRunning = false;
  let spawnCount = 0;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      getMainWindow: () => winRef,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => launcherSettings,
      writeSettings: (next) => {
        launcherSettings = next;
      },
      backoffDelaysMs: [20, 40],
      maxStartupWaitMs: 400,
      netTcpConnectFn: async () => processRunning,
      execFileFn: (_file, _args, _opts, cb) => {
        if (processRunning) return cb(null, '9001 qbittorrent\n', '');
        return cb(new Error('not running'), '', '');
      },
      spawnFn: () => {
        spawnCount += 1;
        processRunning = true;
        return { unref() {} };
      },
    });

    // Simulate Electron main.cjs: init() called BEFORE createWindow()!
    // Initially qBittorrent fails to start on first attempt (not yet spawned because we override wait or fail first)
    dm.init();
    const initialStats = dm.getRuntimeStats();
    assert.equal(initialStats.torrentEnabled, true, 'Must auto-enable from qBittorrent.ini on cold boot without torrent-webui.json');
    assert.equal(initialStats.pausedTorrentPollingByHide, true, 'Poller pauses when mainWindow does not exist yet');

    // Now createWindow() + ready-to-show fires on mainWindow
    winRef = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      webContents: { send: () => {} },
    };
    dm.onWindowCreated();
    assert.equal(dm.getRuntimeStats().pausedTorrentPollingByHide, false, 'onWindowCreated must unpause torrent poller');
    assert.equal(dm.getRuntimeStats().torrentPollerActive, true, 'Torrent poller must be active after window created');

    await dm.onWindowShown();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !dm.getSnapshot().torrentConnected) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(dm.getSnapshot().torrentConnected, true, 'Cold-boot startup must auto-launch and connect to qBittorrent');
    assert.equal(spawnCount, 1, 'Should auto-launch qBittorrent cleanly in background');

    // Verify ensureTorrentConnectedIfNeeded is idempotent when already connected
    const ensured = await dm.ensureTorrentConnectedIfNeeded();
    assert.equal(ensured.torrentConnected, true);

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('14. Localhost -> 127.0.0.1 fallback avoids ERR_CONNECTION_REFUSED + Windows slow PowerShell prevents duplicate spawn', async () => {
  const srv = await startMockQbitWebUiServer({
    username: 'admin',
    password: '',
    localhostBypass: true,
    version: 'v5.0.3',
    webApiVersion: '2.11.2',
  });
  const envFixture = createMockEnvAndFs({
    platform: 'win32',
    fakeBinaryPath: 'C:\\Program Files\\qBittorrent\\qbittorrent.exe',
  });

  let launcherSettings = { downloadFolder: envFixture.tempDir };
  const attemptedHosts = [];

  try {
    // Part A: localhost rejects with ECONNREFUSED (e.g. ::1 mismatch), 127.0.0.1 succeeds
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => launcherSettings,
      writeSettings: (next) => {
        launcherSettings = next;
      },
      backoffDelaysMs: [20],
      maxStartupWaitMs: 300,
      netTcpConnectFn: async (host) => {
        attemptedHosts.push(`tcp:${host}`);
        return host === '127.0.0.1';
      },
      fetchFn: async (url, opts) => {
        const parsed = new URL(String(url));
        attemptedHosts.push(`http:${parsed.hostname}`);
        if (parsed.hostname === 'localhost') {
          const err = new Error('fetch failed');
          err.cause = { code: 'ECONNREFUSED' };
          throw err;
        }
        return globalThis.fetch(url, opts);
      },
    });

    const snap = await dm.saveTorrentConfig({
      enabled: true,
      host: 'localhost',
      port: srv.port,
      username: 'admin',
    });
    assert.equal(snap.torrentConnected, true, 'localhost config must fall back cleanly to 127.0.0.1');
    assert.ok(attemptedHosts.includes('http:localhost'));
    assert.ok(attemptedHosts.includes('http:127.0.0.1'));
    await dm.shutdown();

    // Part B: Windows launchQbitProcess slow PowerShell re-checks tasklist before fallback spawnFn
    let tasklistChecks = 0;
    let fallbackSpawnCount = 0;
    const launchRes = await qbitLifecycle.launchQbitProcess(
      { executablePath: 'C:\\Program Files\\qBittorrent\\qbittorrent.exe', minimized: true },
      {
        platform: 'win32',
        fsModule: {
          existsSync: () => true,
        },
        execFilePromise: async (file) => {
          if (String(file).toLowerCase().includes('powershell')) {
            // Simulate PowerShell timing out even though Start-Process actually started qBittorrent
            return { ok: false, stdout: '', stderr: 'timed out' };
          }
          if (String(file).toLowerCase().includes('tasklist')) {
            tasklistChecks += 1;
            return {
              ok: true,
              stdout: '"qbittorrent.exe","4321","Console","1","25,000 K"',
              stderr: '',
            };
          }
          return { ok: false, stdout: '', stderr: '' };
        },
        spawnFn: () => {
          fallbackSpawnCount += 1;
          return { unref() {} };
        },
      }
    );

    assert.equal(tasklistChecks >= 1, true, 'Must re-check tasklist before falling back to spawnFn');
    assert.equal(fallbackSpawnCount, 0, 'Must NOT spawn duplicate qbittorrent.exe when PowerShell actually started it');
    assert.equal(launchRes.ok, true);
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('15. HTTP .torrent URL fetches bencode metadata + uploads multipart file to qBittorrent WebUI and blocks unsafe SSRF .torrent URLs', async () => {
  const srv = await startMockQbitWebUiServer({
    username: 'admin',
    password: '',
    localhostBypass: true,
    version: 'v5.0.3',
    webApiVersion: '2.11.2',
  });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
  });
  let launcherSettings = { downloadFolder: envFixture.tempDir };

  // Minimal valid bencoded .torrent: d4:infod6:lengthi1024e4:name12:Ubuntu.24.0412:piece lengthi16384e6:pieces20:0123456789abcdefghijee
  const infoDict = 'd6:lengthi1024e4:name12:Ubuntu.24.0412:piece lengthi16384e6:pieces20:0123456789abcdefghijee';
  const torrentBytes = Buffer.from(`d4:info${infoDict.slice(0, -1)}ee`, 'utf8');
  const fullTorrentBuf = Buffer.from(
    'd4:infod6:lengthi1024e4:name12:Ubuntu.24.0412:piece lengthi16384e6:pieces20:0123456789abcdefghijee',
    'utf8'
  );
  assert.ok(torrentBytes.length > 0);

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => launcherSettings,
      writeSettings: (next) => {
        launcherSettings = next;
      },
      backoffDelaysMs: [20],
      netTcpConnectFn: async () => true,
      fetchFn: async (url, opts) => {
        const s = String(url);
        if (s === 'https://releases.ubuntu.com/24.04/ubuntu.torrent') {
          return new Response(fullTorrentBuf, {
            status: 200,
            headers: { 'content-type': 'application/x-bittorrent' },
          });
        }
        return globalThis.fetch(url, opts);
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
    });

    const task = await dm.startDownload({
      title: 'Ubuntu Torrent',
      url: 'https://releases.ubuntu.com/24.04/ubuntu.torrent',
      channelGroup: 'uTorrent Mirror',
    });
    assert.equal(task.source, 'qbittorrent');

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && srv.calls.addedMagnets.length === 0) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(srv.calls.addedMagnets.length, 1, 'Multipart .torrent payload must be posted to /api/v2/torrents/add');
    assert.ok(
      srv.calls.addedMagnets[0].includes('name="torrents"'),
      'HTTP .torrent link should upload actual fetched torrent bytes when valid bencode'
    );
    const updatedTask = dm.getSnapshot().tasks.find((t) => t.id === task.id);
    assert.ok(updatedTask.torrentHash && updatedTask.torrentHash.length === 40, 'Should extract infoHash from fetched bencode');
    assert.equal(updatedTask.fileName, 'Ubuntu.24.04');

    // SSRF negative case: HTTP .torrent pointing to loopback must be blocked before fetching
    await assert.rejects(
      () =>
        dm.startDownload({
          title: 'Private Torrent',
          url: 'http://127.0.0.1:9000/secret.torrent',
          channelGroup: 'Torrent',
        }),
      /valid http:\/\/, https:\/\/, ftp:\/\/, or magnet:/i
    );

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('16. startQbitInBackground when WebUI disabled & stopped -> enables WebUI in qBittorrent.ini, launches, and connects via localhost-bypass', async () => {
  const srv = await startMockQbitWebUiServer({ localhostBypass: true });
  const envFixture = createMockEnvAndFs({
    platform: 'win32',
    fakeBinaryPath: null,
    iniContent: `[LegalNote]\r\nAccepted=true\r\n\r\n[Preferences]\r\nDownloads\\SavePath=C:\\\\Downloads\r\nWebUI\\Enabled=false\r\nWebUI\\Port=${srv.port}\r\n`,
  });
  const winExePath = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
  const winEnv = {
    ...envFixture.env,
    APPDATA: path.join(envFixture.tempDir, 'AppData'),
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };
  const winTempPrefix = envFixture.tempDir.replace(/\//g, '\\');
  const mapWinTempPath = (p) => {
    const raw = String(p || '');
    return raw.startsWith(winTempPrefix) ? raw.replace(/\\/g, '/') : raw;
  };
  const winMockFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) => String(p) === winExePath || target.existsSync(mapWinTempPath(p));
      }
      if (prop === 'readFileSync') {
        return (p, ...rest) => target.readFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'writeFileSync') {
        return (p, ...rest) => target.writeFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'mkdirSync') {
        return (p, ...rest) => target.mkdirSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'lstatSync') {
        return (p, ...rest) => target.lstatSync(mapWinTempPath(p), ...rest);
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  let serverReady = false;
  let processRunning = false;
  let launchCount = 0;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'win32',
      fsModule: winMockFs,
      osModule: envFixture.fakeOs,
      envOverride: winEnv,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [25, 45, 70],
      maxStartupWaitMs: 3000,
      netTcpConnectFn: async (_host, port) => serverReady && port === srv.port,
      execFileFn: (file, args, _opts, cb) => {
        if (file === 'tasklist.exe') {
          if (processRunning) {
            return cb(null, '"qbittorrent.exe","7788","Console","1","25,000 K"\r\n', '');
          }
          return cb(null, 'INFO: No tasks are running which match the specified criteria.\r\n', '');
        }
        if (file === 'powershell.exe' && String(args.join(' ')).includes('Start-Process')) {
          launchCount += 1;
          processRunning = true;
          serverReady = true;
          return cb(null, '7788\r\n', '');
        }
        return cb(new Error('nope'), '', '');
      },
    });

    // Passive saveTorrentConfig should still report webui_disabled without mutating INI
    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: '',
    });
    assert.equal(dm.getSnapshot().torrentConnectionState, 'webui_disabled');
    assert.equal(launchCount, 0);

    // Clicking "Enable WebUI & Start" (startQbitInBackground) writes INI, launches, and connects via localhost-bypass
    const snap = await dm.startQbitInBackground();
    assert.equal(launchCount, 1, 'Should launch qBittorrent in background after enabling WebUI');
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');
    assert.equal(srv.calls.loginAttempts, 0, 'Localhost bypass with empty password must not hit /auth/login');

    const iniAfter = fs.readFileSync(path.join(envFixture.tempDir, 'AppData', 'qBittorrent', 'qBittorrent.ini'), 'utf8');
    assert.ok(iniAfter.includes('WebUI\\Enabled=true'));
    assert.ok(iniAfter.includes('WebUI\\Address=127.0.0.1'));
    assert.ok(iniAfter.includes('WebUI\\LocalHostAuth=false'));
    assert.ok(iniAfter.includes('Downloads\\SavePath=C:\\\\Downloads'), 'Must preserve unrelated INI keys');

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('17. startQbitInBackground when qBittorrent is running with WebUI disabled -> restarts cleanly, enables WebUI, and connects', async () => {
  const srv = await startMockQbitWebUiServer({ localhostBypass: true });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=false\nWebUI\\Port=${srv.port}\nWebUI\\Password_PBKDF2="@ByteArray(existing)"\n`,
  });

  let processRunning = true;
  let serverReady = false;
  let killedPid = false;
  let spawnCount = 0;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [25, 45, 70],
      maxStartupWaitMs: 3000,
      netTcpConnectFn: async (_host, port) => serverReady && port === srv.port,
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep') {
          return cb(processRunning ? null : new Error('none'), processRunning ? '3344\n' : '', '');
        }
        if (file === 'pkill') {
          killedPid = true;
          processRunning = false;
          return cb(null, '', '');
        }
        return cb(new Error('nope'), '', '');
      },
      spawnFn: () => {
        spawnCount += 1;
        processRunning = true;
        serverReady = true;
        return { unref() {} };
      },
    });

    await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: '',
    });
    assert.equal(dm.getSnapshot().torrentConnectionState, 'webui_disabled');

    const snap = await dm.startQbitInBackground();
    assert.equal(killedPid, true, 'Should gracefully terminate running qBittorrent before rewriting config');
    assert.equal(spawnCount, 1, 'Should relaunch qBittorrent after updating config');
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');

    const iniAfter = fs.readFileSync(
      path.join(envFixture.tempDir, 'home', '.config', 'qBittorrent', 'qBittorrent.conf'),
      'utf8'
    );
    assert.ok(iniAfter.includes('WebUI\\Enabled=true'));
    assert.ok(
      !iniAfter.includes('LocalHostAuth=false'),
      'Must NOT disable LocalHostAuth when INI already has a user-configured password hash'
    );

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('18. Zero-human cold boot: qBittorrent installed on Windows with WebUI=false & LegalNotice unaccepted -> init() auto-enables INI, accepts LegalNotice, launches minimized, and connects', async () => {
  const srv = await startMockQbitWebUiServer({ localhostBypass: true });
  const envFixture = createMockEnvAndFs({
    platform: 'win32',
    fakeBinaryPath: null,
    iniContent: `[LegalNotice]\r\nAccepted=false\r\n\r\n[Preferences]\r\nWebUI\\Enabled=false\r\nWebUI\\Port=${srv.port}\r\n`,
  });
  const winExePath = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
  const winEnv = {
    ...envFixture.env,
    APPDATA: path.join(envFixture.tempDir, 'AppData'),
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };
  const winTempPrefix = envFixture.tempDir.replace(/\//g, '\\');
  const mapWinTempPath = (p) => {
    const raw = String(p || '');
    return raw.startsWith(winTempPrefix) ? raw.replace(/\\/g, '/') : raw;
  };
  const winMockFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) => String(p) === winExePath || target.existsSync(mapWinTempPath(p));
      }
      if (prop === 'readFileSync') {
        return (p, ...rest) => target.readFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'writeFileSync') {
        return (p, ...rest) => target.writeFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'mkdirSync') {
        return (p, ...rest) => target.mkdirSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'lstatSync') {
        return (p, ...rest) => target.lstatSync(mapWinTempPath(p), ...rest);
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  let processRunning = false;
  let serverReady = false;
  let launchCount = 0;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'win32',
      fsModule: winMockFs,
      osModule: envFixture.fakeOs,
      envOverride: winEnv,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [20, 40],
      maxStartupWaitMs: 3000,
      netTcpConnectFn: async (_host, port) => serverReady && port === srv.port,
      execFileFn: (file, args, _opts, cb) => {
        if (file === 'tasklist.exe') {
          if (processRunning) {
            return cb(null, '"qbittorrent.exe","4102","Console","1","28,000 K"\r\n', '');
          }
          return cb(null, 'INFO: No tasks are running which match the specified criteria.\r\n', '');
        }
        if (file === 'powershell.exe' && String(args.join(' ')).includes('Start-Process')) {
          launchCount += 1;
          processRunning = true;
          serverReady = true;
          return cb(null, '4102\r\n', '');
        }
        return cb(new Error('nope'), '', '');
      },
    });

    // Cold boot without any torrent-webui.json or human clicks
    dm.init();
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !dm.getSnapshot().torrentConnected) {
      await new Promise((r) => setTimeout(r, 25));
    }

    const snap = dm.getSnapshot();
    assert.equal(launchCount, 1, 'init() must auto-launch qBittorrent automatically on cold boot');
    assert.equal(snap.torrentConfig.enabled, true);
    assert.equal(snap.torrentConnected, true);
    assert.equal(snap.torrentConnectionState, 'connected');

    const iniAfter = fs.readFileSync(path.join(envFixture.tempDir, 'AppData', 'qBittorrent', 'qBittorrent.ini'), 'utf8');
    assert.ok(iniAfter.includes('Accepted=true'), 'Must automatically accept [LegalNotice] in qBittorrent.ini');
    assert.ok(iniAfter.includes('WebUI\\Enabled=true'));
    assert.ok(iniAfter.includes('WebUI\\LocalHostAuth=false'));

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('19. Zero-human self-heal: qBittorrent running stuck on missing LegalNotice while foreign HTTP server holds configured port -> stops stuck process, picks free port, updates INI, relaunches & connects', async () => {
  const srv = await startMockQbitWebUiServer({ localhostBypass: true });
  // Foreign HTTP server returning HTML on /api/v2/app/version (must NOT be mistaken for qBittorrent)
  const foreignServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><html><body>Foreign App</body></html>');
  });
  await new Promise((resolve) => foreignServer.listen(0, '127.0.0.1', resolve));
  const occupiedPort = foreignServer.address().port;

  const envFixture = createMockEnvAndFs({
    platform: 'win32',
    fakeBinaryPath: null,
    // No [LegalNotice] at all, and WebUI\Port points to the occupied foreign port
    iniContent: `[Preferences]\r\nWebUI\\Enabled=true\r\nWebUI\\Port=${occupiedPort}\r\n`,
  });
  const winExePath = 'C:\\Program Files\\qBittorrent\\qbittorrent.exe';
  const winEnv = {
    ...envFixture.env,
    APPDATA: path.join(envFixture.tempDir, 'AppData'),
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };
  const winTempPrefix = envFixture.tempDir.replace(/\//g, '\\');
  const mapWinTempPath = (p) => {
    const raw = String(p || '');
    return raw.startsWith(winTempPrefix) ? raw.replace(/\\/g, '/') : raw;
  };
  const winMockFs = new Proxy(fs, {
    get(target, prop) {
      if (prop === 'existsSync') {
        return (p) => String(p) === winExePath || target.existsSync(mapWinTempPath(p));
      }
      if (prop === 'readFileSync') {
        return (p, ...rest) => target.readFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'writeFileSync') {
        return (p, ...rest) => target.writeFileSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'mkdirSync') {
        return (p, ...rest) => target.mkdirSync(mapWinTempPath(p), ...rest);
      }
      if (prop === 'lstatSync') {
        return (p, ...rest) => target.lstatSync(mapWinTempPath(p), ...rest);
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  // Pre-seed SecretArea's persisted config on occupiedPort with autoStartQbit=true
  fs.writeFileSync(
    path.join(envFixture.userDataDir, 'torrent-webui.json'),
    JSON.stringify({
      enabled: true,
      host: '127.0.0.1',
      port: occupiedPort,
      username: 'admin',
      lifecyclePrefs: {
        autoStartQbit: true,
        keepQbitRunningOnClose: true,
        launchQbitMinimized: true,
        autoReconnect: true,
      },
    })
  );

  // qBittorrent starts running stuck (e.g., modal Legal Notice dialog blocks graceful WM_CLOSE!)
  let processRunning = true;
  let forceKilled = false;
  let relaunchedPort = null;
  let webReady = false;

  try {
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'win32',
      fsModule: winMockFs,
      osModule: envFixture.fakeOs,
      envOverride: winEnv,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      backoffDelaysMs: [25, 45],
      maxStartupWaitMs: 3000,
      netTcpConnectFn: async (_host, port) => {
        if (port === occupiedPort) return true; // foreign server is always open
        if (webReady && port === relaunchedPort) return true;
        return false;
      },
      fetchFn: async (url, opts) => {
        const u = new URL(String(url));
        if (Number(u.port) === occupiedPort) {
          return globalThis.fetch(url, opts);
        }
        if (relaunchedPort && Number(u.port) === Number(relaunchedPort)) {
          u.port = String(srv.port);
          return globalThis.fetch(u.toString(), opts);
        }
        return globalThis.fetch(url, opts);
      },
      execFileFn: (file, args, _opts, cb) => {
        if (file === 'tasklist.exe') {
          if (processRunning) {
            return cb(null, '"qbittorrent.exe","9988","Console","1","28,000 K"\r\n', '');
          }
          return cb(null, 'INFO: No tasks are running which match the specified criteria.\r\n', '');
        }
        if (file === 'taskkill.exe') {
          if (args.includes('/F')) {
            forceKilled = true;
            processRunning = false;
          }
          // Non-forced taskkill simulates modal dialog ignoring WM_CLOSE
          return cb(null, '', '');
        }
        if (file === 'powershell.exe' && String(args.join(' ')).includes('Start-Process')) {
          const iniContent = fs.readFileSync(
            path.join(envFixture.tempDir, 'AppData', 'qBittorrent', 'qBittorrent.ini'),
            'utf8'
          );
          const parsedIni = qbitLifecycle.parseQbitIniWebUi(iniContent);
          relaunchedPort = parsedIni.port;
          processRunning = true;
          webReady = true;
          return cb(null, '5501\r\n', '');
        }
        return cb(new Error('nope'), '', '');
      },
    });

    const snap = await dm.ensureTorrentConnectedIfNeeded();
    assert.equal(forceKilled, true, 'Must escalate to forced taskkill when stuck modal dialog ignores graceful close');
    assert.ok(relaunchedPort && relaunchedPort !== occupiedPort, 'Must automatically switch away from occupied foreign port');
    assert.equal(snap.torrentConnected, true, 'Must connect automatically on the newly assigned free port');
    assert.equal(snap.torrentConnectionState, 'connected');
    assert.equal(snap.torrentConfig.port, relaunchedPort);

    const iniAfter = fs.readFileSync(path.join(envFixture.tempDir, 'AppData', 'qBittorrent', 'qBittorrent.ini'), 'utf8');
    assert.ok(iniAfter.includes('[LegalNotice]'));
    assert.ok(iniAfter.includes('Accepted=true'));
    assert.ok(iniAfter.includes(`WebUI\\Port=${relaunchedPort}`));

    await dm.shutdown();
  } finally {
    await new Promise((r) => foreignServer.close(r));
    await srv.close();
    envFixture.cleanup();
  }
});

test('20. Saving wrong qBittorrent port/credentials fails fast, supports clearPassword/clearApiKey, and recovers cleanly on immediate re-save', async () => {
  const srv = await startMockQbitWebUiServer({ username: 'admin', password: 'right-password' });
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: '/usr/bin/qbittorrent',
    iniContent: `[Preferences]\nWebUI\\Enabled=true\nWebUI\\Port=${srv.port}\n`,
  });

  try {
    const unusedPort = await getFreeUnusedPort();
    const dm = createDownloadManager({
      userDataPath: envFixture.userDataDir,
      platformOverride: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      envOverride: envFixture.env,
      readSettings: () => ({ downloadFolder: envFixture.tempDir }),
      // Simulate realistic large backoff delays — fromSaveConfig must cap wait fast!
      backoffDelaysMs: [1500, 3000, 5000],
      maxStartupWaitMs: 35000,
      execFileFn: (file, _args, _opts, cb) => {
        if (file === 'pgrep') return cb(null, '6060\n', '');
        return cb(new Error('not found'), '', '');
      },
    });

    // 1. User accidentally saves wrong port + wrong password -> must fail fast (< 2.5s, NOT 35s)
    const t0 = Date.now();
    const wrongPortSnap = await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: unusedPort,
      username: 'admin',
      password: 'wrong-password',
      apiKey: 'wrong_key',
    });
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 2500, `Wrong port saveTorrentConfig took ${elapsedMs}ms (should fail fast)`);
    assert.equal(wrongPortSnap.torrentConnected, false);
    assert.equal(wrongPortSnap.torrentConfig.hasSavedPassword, true);
    assert.equal(wrongPortSnap.torrentConfig.hasSavedApiKey, true);

    // 2. User clears wrong password/apiKey via clearPassword/clearApiKey
    const clearedSnap = await dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      clearPassword: true,
      clearApiKey: true,
    });
    assert.equal(clearedSnap.torrentConfig.hasSavedPassword, false);
    assert.equal(clearedSnap.torrentConfig.hasSavedApiKey, false);
    assert.equal(clearedSnap.torrentConnected, false);
    assert.equal(clearedSnap.torrentConnectionState, 'auth_required');

    // 3. User fires two overlapping saves (wrong password then immediately correct password)
    const firstSave = dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'still-wrong',
    });
    const secondSave = dm.saveTorrentConfig({
      enabled: true,
      host: '127.0.0.1',
      port: srv.port,
      username: 'admin',
      password: 'right-password',
    });

    await firstSave;
    const finalSnap = await secondSave;
    assert.equal(finalSnap.torrentConnected, true, 'Latest valid saveTorrentConfig must succeed and connect');
    assert.equal(finalSnap.torrentConnectionState, 'connected');
    assert.equal(dm.getSnapshot().torrentConnected, true);

    await dm.shutdown();
  } finally {
    await srv.close();
    envFixture.cleanup();
  }
});

test('21. Linux Flatpak qBittorrent compatibility: Flatpak config priority, unreadable EACCES surface, flatpak info version, flatpak ps detection, and flatpak kill stop', async () => {
  const flatpakExport = '/var/lib/flatpak/exports/bin/org.qbittorrent.qBittorrent';
  const envFixture = createMockEnvAndFs({
    platform: 'linux',
    fakeBinaryPath: flatpakExport,
    // Pre-populate stale native ~/.config file so Flatpak priority MUST win
    iniContent: '[Preferences]\nWebUI\\Enabled=false\nWebUI\\Port=9999\n',
  });

  try {
    const flatpakConfPath = path.posix.join(
      envFixture.env.HOME,
      '.var',
      'app',
      'org.qbittorrent.qBittorrent',
      'config',
      'qBittorrent',
      'qBittorrent.conf'
    );
    fs.mkdirSync(path.dirname(flatpakConfPath), { recursive: true });
    fs.writeFileSync(
      flatpakConfPath,
      '[Preferences]\nWebUI\\Enabled=true\nWebUI\\Address=127.0.0.1\nWebUI\\Port=8085\nWebUI\\Username=flatpakuser\n',
      'utf8'
    );

    const inspected = qbitLifecycle.inspectQbitWebUiConfig({
      platform: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      env: envFixture.env,
    });
    assert.equal(inspected.iniPath, flatpakConfPath, 'Flatpak .var/app config must take precedence when only Flatpak qBittorrent is installed');
    assert.equal(inspected.configFound, true);
    assert.equal(inspected.webUiEnabled, true);
    assert.equal(inspected.port, 8085);
    assert.equal(inspected.username, 'flatpakuser');

    // EACCES unreadable .conf file surfaces readError honestly instead of silent success
    const eaccesFs = new Proxy(envFixture.fakeFs, {
      get(target, prop) {
        if (prop === 'readFileSync') {
          return () => {
            const err = new Error('EACCES: permission denied');
            err.code = 'EACCES';
            throw err;
          };
        }
        return target[prop];
      },
    });
    const unreadable = qbitLifecycle.inspectQbitWebUiConfig({
      platform: 'linux',
      fsModule: eaccesFs,
      osModule: envFixture.fakeOs,
      env: envFixture.env,
    });
    assert.equal(unreadable.configFound, false);
    assert.equal(unreadable.readError, 'EACCES');

    // Flatpak version parsing via `flatpak info org.qbittorrent.qBittorrent`
    const detected = await qbitLifecycle.detectInstalledQbitPaths({
      platform: 'linux',
      fsModule: envFixture.fakeFs,
      osModule: envFixture.fakeOs,
      env: envFixture.env,
      execFilePromise: async (file, args) => {
        if (file === 'flatpak' && args[0] === 'info') {
          return {
            ok: true,
            stdout: '        ID: org.qbittorrent.qBittorrent\n   Version: 5.0.4\n',
            stderr: '',
          };
        }
        return { ok: false, stdout: '', stderr: '' };
      },
    });
    assert.equal(detected.installed, true);
    assert.equal(detected.isFlatpak, true);
    assert.equal(detected.executablePath, flatpakExport);
    assert.equal(detected.installedVersion, '5.0.4');

    // Flatpak running detection via `flatpak ps` + graceful stop via `flatpak kill`
    let flatpakRunning = true;
    const stopCalls = [];
    const runningStatus = await qbitLifecycle.detectQbitProcessStatus({
      platform: 'linux',
      execFilePromise: async (file, args) => {
        if (file === 'flatpak' && args[0] === 'ps' && flatpakRunning) {
          return {
            ok: true,
            stdout: 'org.qbittorrent.qBittorrent\t7421\n',
            stderr: '',
          };
        }
        return { ok: false, stdout: '', stderr: '' };
      },
    });
    assert.equal(runningStatus.running, true);
    assert.equal(runningStatus.viaFlatpak, true);
    assert.equal(runningStatus.processes[0].pid, 7421);

    const stopRes = await qbitLifecycle.stopQbitProcessGracefully({
      platform: 'linux',
      timeoutMs: 800,
      execFilePromise: async (file, args) => {
        stopCalls.push({ file, args });
        if (file === 'flatpak' && args[0] === 'kill') {
          flatpakRunning = false;
          return { ok: true, stdout: '', stderr: '' };
        }
        if (file === 'flatpak' && args[0] === 'ps' && flatpakRunning) {
          return { ok: true, stdout: 'org.qbittorrent.qBittorrent\t7421\n', stderr: '' };
        }
        return { ok: false, stdout: '', stderr: '' };
      },
    });
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.stopped, true);
    assert.ok(
      stopCalls.some((c) => c.file === 'flatpak' && c.args[0] === 'kill' && c.args[1] === 'org.qbittorrent.qBittorrent'),
      'Should invoke flatpak kill org.qbittorrent.qBittorrent for Flatpak instances'
    );
  } finally {
    envFixture.cleanup();
  }
});
