const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ReadableStream } = require('node:stream/web');

const {
  createDownloadManager,
  parseHttpContentRange,
} = require('../electron/downloadManager.cjs');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-dm-p1-'));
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
        // ignore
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

async function waitFor(predicate, timeoutMs = 8000, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for condition');
}

function createFakeBrowserHarness() {
  const sessionEmitter = new EventEmitter();
  const createdWindows = [];
  let nextWcId = 100;

  const sessionModule = {
    defaultSession: sessionEmitter,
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

  function createFakeDownloadItem({ filename, url, urlChain, totalBytes = 1024, diskTarget = true }) {
    const item = new EventEmitter();
    let paused = false;
    let savePath = '';
    let received = 0;

    item.getFilename = () => filename;
    item.getURL = () => url;
    item.getURLChain = () => urlChain || [url];
    item.getTotalBytes = () => totalBytes;
    item.getReceivedBytes = () => received;
    item.setReceivedBytes = (n) => {
      received = n;
    };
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
    item.canResume = () => true;
    item.cancel = () => {
      item.emit('done', {}, 'cancelled');
    };
    item.completeNow = (buf) => {
      if (diskTarget && savePath) {
        fs.mkdirSync(path.dirname(savePath), { recursive: true });
        fs.writeFileSync(savePath, buf || Buffer.alloc(totalBytes, 0x41));
      }
      received = totalBytes;
      item.emit('done', {}, 'completed');
    };
    return item;
  }

  return {
    sessionModule,
    sessionEmitter,
    createdWindows,
    browserWindowFactory,
    createFakeDownloadItem,
  };
}

function createFakeQbitServer({ torrentsProvider } = {}) {
  const calls = {
    login: 0,
    version: 0,
    torrentsInfo: 0,
    shutdown: 0,
  };
  let remoteTorrents = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/v2/auth/login') {
      calls.login += 1;
      res.writeHead(200, { 'Set-Cookie': 'SID=test_sid; Path=/' });
      res.end('Ok.');
      return;
    }
    if (url.pathname === '/api/v2/app/version') {
      calls.version += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('v5.0.3');
      return;
    }
    if (url.pathname === '/api/v2/app/webapiVersion') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('2.11.2');
      return;
    }
    if (url.pathname === '/api/v2/torrents/info') {
      calls.torrentsInfo += 1;
      const list = typeof torrentsProvider === 'function' ? torrentsProvider() : remoteTorrents;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list));
      return;
    }
    if (url.pathname === '/api/v2/app/shutdown') {
      calls.shutdown += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Ok.');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  return {
    calls,
    setRemoteTorrents: (next) => {
      remoteTorrents = next;
    },
    start: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          resolve(server.address().port);
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------------------
// 1. HTTP Range / Resume / 206 / 200 / 416 / Integrity Verification Tests
// ---------------------------------------------------------------------------

test('HTTP parseHttpContentRange handles valid, open total, unsatisfied, and malformed headers', () => {
  assert.deepEqual(parseHttpContentRange('bytes 0-99/100'), {
    unit: 'bytes',
    isUnsatisfied: false,
    start: 0,
    end: 99,
    total: 100,
  });
  assert.deepEqual(parseHttpContentRange('bytes 50-99/*'), {
    unit: 'bytes',
    isUnsatisfied: false,
    start: 50,
    end: 99,
    total: null,
  });
  assert.deepEqual(parseHttpContentRange('bytes */512'), {
    unit: 'bytes',
    isUnsatisfied: true,
    start: null,
    end: null,
    total: 512,
  });
  assert.equal(parseHttpContentRange('items 0-10/20'), null);
  assert.equal(parseHttpContentRange('bytes 50-40/100'), null);
  assert.equal(parseHttpContentRange('bytes 0-100/100'), null); // total <= end invalid
  assert.equal(parseHttpContentRange('invalid'), null);
});

test('HTTP Resume with Range 206 appends remaining bytes cleanly and promotes verified file', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const fullPayload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'); // 36 bytes
  let requestCount = 0;

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: async (_url, opts = {}) => {
      requestCount += 1;
      const rangeHeader = opts.headers?.Range || '';
      if (requestCount === 1) {
        // Stream first 12 bytes immediately on start, then stay open until caller pauses/cancels
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(fullPayload.subarray(0, 12));
          },
          cancel() {},
        });
        return new Response(body, {
          status: 200,
          headers: {
            'content-length': String(fullPayload.length),
            'accept-ranges': 'bytes',
            etag: '"v1-patch"',
            'content-disposition': 'attachment; filename="patch.bin"',
          },
        });
      }

      assert.equal(rangeHeader, 'bytes=12-');
      const slice = fullPayload.subarray(12);
      return new Response(slice, {
        status: 206,
        headers: {
          'content-length': String(slice.length),
          'content-range': `bytes 12-${fullPayload.length - 1}/${fullPayload.length}`,
          etag: '"v1-patch"',
        },
      });
    },
  });

  try {
    dm.init();
    const created = await dm.startDownload({
      url: 'https://cdn.example.com/patch.bin',
      title: 'Game Patch',
    });

    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === created.id);
      return t && t.downloadedBytes >= 12 && t.status === 'downloading';
    });

    await dm.pauseDownload(created.id);
    const pausedTask = dm.getSnapshot().tasks.find((x) => x.id === created.id);
    assert.equal(pausedTask.status, 'paused');
    assert.equal(fs.statSync(`${pausedTask.savePath}.part`).size, 12);

    await dm.resumeDownload(created.id);
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === created.id);
      return t && t.status === 'completed';
    });

    const completedTask = dm.getSnapshot().tasks.find((x) => x.id === created.id);
    assert.equal(completedTask.progress, 100);
    assert.equal(fs.existsSync(completedTask.savePath), true);
    assert.equal(fs.existsSync(`${completedTask.savePath}.part`), false);
    assert.deepEqual(fs.readFileSync(completedTask.savePath), fullPayload);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('HTTP Resume when server ignores Range (returns HTTP 200) preserves existing .part on failure and succeeds cleanly via temp file', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const partialPrefix = Buffer.from('PARTIAL_PREFIX_DATA_1234'); // 24 bytes
  const freshFullBody = Buffer.from('FRESH_FULL_SERVER_RESPONSE_BODY_0001'); // 36 bytes
  let failMidFallback = true;

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: async (_url, opts = {}) => {
      assert.equal(opts.headers?.Range, `bytes=${partialPrefix.length}-`);
      if (failMidFallback) {
        // Server ignores Range, sends 200, and drops early mid-stream
        const brokenStream = new ReadableStream({
          start(controller) {
            controller.enqueue(freshFullBody.subarray(0, 8));
            controller.error(new Error('Connection reset mid-transfer'));
          },
        });
        return new Response(brokenStream, {
          status: 200,
          headers: { 'content-length': String(freshFullBody.length) },
        });
      }
      return new Response(freshFullBody, {
        status: 200,
        headers: { 'content-length': String(freshFullBody.length) },
      });
    },
  });

  try {
    const savePath = path.join(env.downloadDir, 'ignored-range.bin');
    fs.writeFileSync(`${savePath}.part`, partialPrefix);
    fs.writeFileSync(
      path.join(env.userDataDir, 'downloads-state.json'),
      JSON.stringify([
        {
          id: 'dl-http-200-fallback',
          title: 'Ignored Range',
          fileName: 'ignored-range.bin',
          url: 'https://cdn.example.com/ignored-range.bin',
          source: 'direct',
          status: 'paused',
          progress: 50,
          downloadedBytes: partialPrefix.length,
          totalBytes: 48,
          savePath,
          canPauseResume: true,
        },
      ])
    );

    dm.init();
    // 1. First resume: server sends 200 & fails mid-stream -> original .part MUST NOT BE TRUNCATED!
    await dm.resumeDownload('dl-http-200-fallback');
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === 'dl-http-200-fallback');
      return t && t.status === 'failed';
    });

    assert.equal(fs.existsSync(`${savePath}.part`), true);
    assert.deepEqual(
      fs.readFileSync(`${savePath}.part`),
      partialPrefix,
      'Original .part file must remain byte-for-byte intact when HTTP 200 fallback aborts/fails'
    );
    // Zero leftover .tmp files in download folder
    const leftovers = fs.readdirSync(env.downloadDir).filter((f) => f.includes('.tmp.'));
    assert.equal(leftovers.length, 0);

    // 2. Retry when server sends complete HTTP 200 -> completes safely & cleans stale .part
    failMidFallback = false;
    await dm.retryDownload('dl-http-200-fallback');
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === 'dl-http-200-fallback');
      return t && t.status === 'completed';
    });

    const doneTask = dm.getSnapshot().tasks.find((x) => x.id === 'dl-http-200-fallback');
    assert.equal(doneTask.canPauseResume, false);
    assert.equal(fs.existsSync(`${savePath}.part`), false);
    assert.deepEqual(fs.readFileSync(savePath), freshFullBody);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('HTTP Resume rejects mismatched Content-Range, changed ETag, and HTTP 416 preserves or promotes safely', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const existingData = Buffer.from('AAAA_BBBB_CCCC_DDDD'); // 19 bytes

  let mode = 'bad-offset';
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    fetchFn: async (_url, opts = {}) => {
      if (mode === 'bad-offset') {
        return new Response(Buffer.from('ZZZZ'), {
          status: 206,
          headers: {
            'content-length': '4',
            'content-range': 'bytes 0-3/23', // wrong start! Expected 19
          },
        });
      }
      if (mode === 'bad-etag') {
        return new Response(Buffer.from('ZZZZ'), {
          status: 206,
          headers: {
            'content-length': '4',
            'content-range': 'bytes 19-22/23',
            etag: '"server-changed-v2"',
          },
        });
      }
      if (mode === '416-complete') {
        assert.equal(opts.headers?.Range, 'bytes=19-');
        return new Response(null, {
          status: 416,
          headers: {
            'content-range': 'bytes */19', // matches existing 19-byte .part!
          },
        });
      }
      if (mode === 'truncated-body') {
        // Claims 10 bytes in Content-Length, actually closes after 4 bytes
        const shortStream = new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('1234'));
            controller.close();
          },
        });
        return new Response(shortStream, {
          status: 206,
          headers: {
            'content-length': '10',
            'content-range': 'bytes 19-28/29',
            etag: '"v1"',
          },
        });
      }
      return new Response(Buffer.from(''), { status: 500 });
    },
  });

  try {
    const savePath = path.join(env.downloadDir, 'range-checks.bin');
    fs.writeFileSync(`${savePath}.part`, existingData);
    fs.writeFileSync(
      path.join(env.userDataDir, 'downloads-state.json'),
      JSON.stringify([
        {
          id: 'dl-range-check',
          title: 'Range Check',
          fileName: 'range-checks.bin',
          url: 'https://cdn.example.com/range-checks.bin',
          source: 'direct',
          etag: '"v1"',
          status: 'paused',
          downloadedBytes: existingData.length,
          totalBytes: 29,
          savePath,
          canPauseResume: true,
        },
      ])
    );
    dm.init();

    // A) Bad start offset in Content-Range -> must fail and preserve .part untouched
    mode = 'bad-offset';
    await dm.resumeDownload('dl-range-check');
    await waitFor(() => dm.getSnapshot().tasks[0].status === 'failed');
    assert.deepEqual(fs.readFileSync(`${savePath}.part`), existingData);

    // B) ETag mismatch -> must fail and preserve .part untouched
    mode = 'bad-etag';
    await dm.retryDownload('dl-range-check');
    await waitFor(() => dm.getSnapshot().tasks[0].status === 'failed');
    assert.deepEqual(fs.readFileSync(`${savePath}.part`), existingData);

    // C) Truncated 206 body -> must refuse to mark completed!
    mode = 'truncated-body';
    await dm.retryDownload('dl-range-check');
    await waitFor(() => dm.getSnapshot().tasks[0].status === 'failed');
    assert.equal(fs.existsSync(savePath), false);
    assert.equal(fs.existsSync(`${savePath}.part`), true);

    // D) Reset truncated suffix back to 19 bytes and test HTTP 416 `bytes */19` completion promotion
    fs.writeFileSync(`${savePath}.part`, existingData);
    mode = '416-complete';
    await dm.retryDownload('dl-range-check');
    await waitFor(() => dm.getSnapshot().tasks[0].status === 'completed');
    assert.equal(fs.existsSync(`${savePath}.part`), false);
    assert.deepEqual(fs.readFileSync(savePath), existingData);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 2. MEGA Pause / Resume / Cancel / Resource Cleanup Tests
// ---------------------------------------------------------------------------

test('MEGA pause, resume, duplicate guard, and cancel during active writes release handles cleanly', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const fullMegaData = Buffer.from('MEGA_HEADER_BYTES_111122223333444455556666');
  const createdStreams = [];
  let downloadInvocations = 0;

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    megaFileFactory: () => ({
      name: 'mega-archive.bin',
      size: fullMegaData.length,
      directory: false,
      loadAttributes: async () => undefined,
      download: ({ start = 0 } = {}) => {
        downloadInvocations += 1;
        const stream = new EventEmitter();
        stream.destroyed = false;
        stream.paused = false;
        stream.pause = () => {
          stream.paused = true;
        };
        stream.resume = () => {
          stream.paused = false;
        };
        stream.destroy = () => {
          if (stream.destroyed) return;
          stream.destroyed = true;
          stream.emit('close');
        };
        createdStreams.push(stream);

        if (downloadInvocations === 1) {
          // Emit first 16 bytes asynchronously then hold stream open
          setTimeout(() => {
            if (!stream.destroyed) {
              stream.emit('data', fullMegaData.subarray(start, 16));
            }
          }, 15);
        } else {
          // On second invocation, emit remaining bytes incrementally or hold for cancel test
          setTimeout(() => {
            if (!stream.destroyed) {
              stream.emit('data', fullMegaData.subarray(start, Math.min(fullMegaData.length, start + 10)));
            }
          }, 10);
          setTimeout(() => {
            if (!stream.destroyed && start + 10 < fullMegaData.length) {
              stream.emit('data', fullMegaData.subarray(start + 10));
              stream.emit('end');
            }
          }, 80);
        }
        return stream;
      },
    }),
  });

  try {
    dm.init();
    const task = await dm.startDownload({
      url: 'https://mega.nz/file/AbCdEfGh#SecretKey',
      title: 'Mega Archive',
      channelGroup: 'MEGA',
    });

    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === task.id);
      return t && t.status === 'downloading' && t.downloadedBytes >= 16;
    });

    // Pause MEGA download -> destroys stream, flushes write handle, detaches listeners
    await dm.pauseDownload(task.id);
    assert.equal(dm.getRuntimeStats().activeMegaCount, 0);
    assert.equal(createdStreams[0].destroyed, true);
    assert.equal(createdStreams[0].listenerCount('data'), 0);
    assert.equal(createdStreams[0].listenerCount('error'), 0);
    assert.equal(createdStreams[0].listenerCount('close'), 0);

    const afterPause = dm.getSnapshot().tasks.find((x) => x.id === task.id);
    assert.equal(afterPause.status, 'paused');
    assert.equal(fs.statSync(`${afterPause.savePath}.part`).size, 16);

    // Concurrent double-resume MUST only start ONE MEGA stream!
    await Promise.all([dm.resumeDownload(task.id), dm.resumeDownload(task.id)]);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(downloadInvocations, 2);

    // Cancel while active writes are occurring -> waits for writeStream close AND preserves .part until confirmed delete
    await dm.cancelDownload(task.id);
    assert.equal(dm.getRuntimeStats().activeMegaCount, 0);
    assert.equal(createdStreams[1].destroyed, true);
    assert.equal(createdStreams[1].listenerCount('data'), 0);
    assert.equal(createdStreams[1].listenerCount('error'), 0);
    assert.equal(fs.existsSync(`${afterPause.savePath}.part`), true);
    assert.equal(dm.getSnapshot().tasks.find((x) => x.id === task.id).status, 'cancelled');

    // Explicit confirmed delete unlinks .part cleanly
    await dm.removeTask(task.id, true, { confirmed: true });
    assert.equal(fs.existsSync(`${afterPause.savePath}.part`), false);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('MEGA pause followed by complete resume produces exact uncorrupted file', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const fullMegaData = Buffer.from('MEGA_COMPLETE_DATA_AAAABBBBCCCCDDDDEEEE');
  let attempt = 0;

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    megaFileFactory: () => {
      return {
        name: 'mega-full.bin',
        size: fullMegaData.length,
        directory: false,
        loadAttributes: async () => undefined,
        download: ({ start = 0 } = {}) => {
          attempt += 1;
          const stream = new EventEmitter();
          stream.destroyed = false;
          stream.destroy = () => {
            stream.destroyed = true;
            stream.emit('close');
          };
          if (attempt === 1) {
            setTimeout(() => {
              if (!stream.destroyed) stream.emit('data', fullMegaData.subarray(0, 15));
            }, 10);
          } else {
            assert.equal(start, 15);
            setTimeout(() => {
              if (!stream.destroyed) {
                stream.emit('data', fullMegaData.subarray(start));
                stream.emit('end');
              }
            }, 10);
          }
          return stream;
        },
      };
    },
  });

  try {
    dm.init();
    const task = await dm.startDownload({
      url: 'https://mega.nz/file/FullResumable#Key1',
      title: 'Mega Full',
    });

    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === task.id);
      return t && t.downloadedBytes >= 15;
    });

    await dm.pauseDownload(task.id);
    await dm.resumeDownload(task.id);

    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === task.id);
      return t && t.status === 'completed';
    });

    const finished = dm.getSnapshot().tasks.find((x) => x.id === task.id);
    assert.deepEqual(fs.readFileSync(finished.savePath), fullMegaData);
    assert.equal(fs.existsSync(`${finished.savePath}.part`), false);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 3. In-App Browser Download Isolation & Listener Cleanup Tests
// ---------------------------------------------------------------------------

test('Browser download isolation prevents cross-assignment with out-of-order redirects, identical URLs, and cleans all listeners', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const harness = createFakeBrowserHarness();

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
    sessionModule: harness.sessionModule,
    browserWindowFactory: harness.browserWindowFactory,
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: async () =>
      new Response('<html><body>Click Download</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
  });

  try {
    dm.init();
    assert.equal(harness.sessionEmitter.listenerCount('will-download'), 1);

    // Start two concurrent browser downloads pointing to the SAME host URL
    const taskA = await dm.startDownload({
      url: 'https://files.example.org/shared-Mirror',
      title: 'Title Alpha',
      coverImage: 'https://img.example.org/alpha.png',
    });
    const taskB = await dm.startDownload({
      url: 'https://files.example.org/shared-Mirror',
      title: 'Title Beta',
      coverImage: 'https://img.example.org/beta.png',
    });

    await waitFor(() => harness.createdWindows.length === 2);
    const winA = harness.createdWindows.find((w) => w.opts?.title?.includes('Title Alpha'));
    const winB = harness.createdWindows.find((w) => w.opts?.title?.includes('Title Beta'));
    assert.ok(winA, 'Expected Download Browser window for Title Alpha');
    assert.ok(winB, 'Expected Download Browser window for Title Beta');

    // Simulate redirect inside Window A & Window B before download triggers
    winA.webContents.emit('will-redirect', { preventDefault() {} }, 'https://cdn-a.example.org/alpha.zip');
    winB.webContents.emit('will-redirect', { preventDefault() {} }, 'https://cdn-b.example.org/beta.zip');

    // Trigger Task B out-of-order BEFORE Task A triggers to verify strict webContents.id isolation
    const itemA = harness.createFakeDownloadItem({
      filename: 'alpha.zip',
      url: 'https://cdn-a.example.org/alpha.zip',
      urlChain: ['https://files.example.org/shared-Mirror', 'https://cdn-a.example.org/alpha.zip'],
      totalBytes: 120,
    });
    const itemB = harness.createFakeDownloadItem({
      filename: 'beta.zip',
      url: 'https://cdn-b.example.org/beta.zip',
      urlChain: ['https://files.example.org/shared-Mirror', 'https://cdn-b.example.org/beta.zip'],
      totalBytes: 240,
    });

    // Fire Task B first, then A (and test isolation of webContents + metadata)
    harness.sessionEmitter.emit('will-download', { preventDefault() {} }, itemB, winB.webContents);
    assert.equal(winB.isDestroyed(), true, 'Only Window B should close when B starts');
    assert.equal(winA.isDestroyed(), false, 'Window A must stay open until A triggers');
    assert.equal(winB.webContents.listenerCount('will-navigate'), 0);
    assert.equal(winB.webContents.listenerCount('will-redirect'), 0);

    harness.sessionEmitter.emit('will-download', { preventDefault() {} }, itemA, winA.webContents);
    assert.equal(winA.isDestroyed(), true);
    assert.equal(winA.webContents.listenerCount('will-navigate'), 0);
    assert.equal(winA.webContents.listenerCount('will-redirect'), 0);

    const snapDuring = dm.getSnapshot().tasks;
    const snapA = snapDuring.find((t) => t.id === taskA.id);
    const snapB = snapDuring.find((t) => t.id === taskB.id);
    assert.equal(snapA.fileName, 'alpha.zip');
    assert.equal(snapA.title, 'Title Alpha');
    assert.equal(snapA.coverImage, 'https://img.example.org/alpha.png');
    assert.equal(snapB.fileName, 'beta.zip');
    assert.equal(snapB.title, 'Title Beta');
    assert.equal(snapB.coverImage, 'https://img.example.org/beta.png');

    // Complete itemA, cancel itemB -> verify listeners cleaned on both
    itemA.completeNow(Buffer.alloc(120, 0x41));
    await dm.cancelDownload(taskB.id);

    assert.equal(itemA.listenerCount('updated'), 0);
    assert.equal(itemA.listenerCount('done'), 0);
    assert.equal(itemB.listenerCount('updated'), 0);
    assert.equal(itemB.listenerCount('done'), 0);
    assert.equal(dm.getRuntimeStats().activeElectronCount, 0);

    const finalSnap = dm.getSnapshot().tasks;
    assert.equal(finalSnap.find((t) => t.id === taskA.id).status, 'completed');
    assert.equal(finalSnap.find((t) => t.id === taskB.id).status, 'cancelled');

    await dm.shutdown();
    assert.equal(harness.sessionEmitter.listenerCount('will-download'), 0);
  } finally {
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 4. Download Persistence, Atomic Backup & Startup Disk Reconciliation Tests
// ---------------------------------------------------------------------------

test('Persistence reconciles completed/incomplete/missing files, deduplicates IDs, and recovers from corrupted primary JSON via .bak', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();

  const completedOkPath = path.join(env.downloadDir, 'good-complete.iso');
  const completedMissingPath = path.join(env.downloadDir, 'deleted-complete.iso');
  const completedShortPath = path.join(env.downloadDir, 'truncated-complete.iso');
  const interruptedWithPartPath = path.join(env.downloadDir, 'interrupted-part.bin');
  const pausedMissingPartPath = path.join(env.downloadDir, 'missing-partial.bin');
  const tempOrphanPath = path.join(env.downloadDir, 'interrupted-part.bin.part.tmp.9999');

  fs.writeFileSync(completedOkPath, Buffer.alloc(100, 1));
  // completedMissingPath intentionally NOT written on disk
  fs.writeFileSync(completedShortPath, Buffer.alloc(40, 2)); // Expected 100!
  fs.writeFileSync(`${interruptedWithPartPath}.part`, Buffer.alloc(50, 3)); // 50 of 100 bytes on disk
  // pausedMissingPartPath.part intentionally missing!
  fs.writeFileSync(tempOrphanPath, Buffer.from('stale-temp'));

  const initialList = [
    {
      id: 'task-ok',
      title: 'Good Complete',
      source: 'direct',
      status: 'completed',
      progress: 100,
      downloadedBytes: 100,
      totalBytes: 100,
      savePath: completedOkPath,
      canPauseResume: true,
    },
    // Duplicate ID must be deduplicated
    {
      id: 'task-ok',
      title: 'Duplicate Should Drop',
      source: 'direct',
      status: 'completed',
      savePath: completedOkPath,
    },
    {
      id: 'task-missing-final',
      title: 'Deleted Complete',
      source: 'direct',
      status: 'completed',
      progress: 100,
      downloadedBytes: 200,
      totalBytes: 200,
      savePath: completedMissingPath,
      canPauseResume: true,
    },
    {
      id: 'task-short-final',
      title: 'Truncated Complete',
      source: 'direct',
      status: 'completed',
      progress: 100,
      downloadedBytes: 100,
      totalBytes: 100,
      savePath: completedShortPath,
      canPauseResume: true,
    },
    {
      id: 'task-interrupted',
      title: 'Interrupted Crash',
      source: 'direct',
      status: 'downloading',
      progress: 10, // Stale state says 10, disk .part actually has 50!
      downloadedBytes: 10,
      totalBytes: 100,
      savePath: interruptedWithPartPath,
      canPauseResume: true,
    },
    {
      id: 'task-missing-part',
      title: 'Missing Partial',
      source: 'mega',
      status: 'paused',
      progress: 40,
      downloadedBytes: 40,
      totalBytes: 100,
      savePath: pausedMissingPartPath,
      canPauseResume: true,
    },
  ];

  const statePath = path.join(env.userDataDir, 'downloads-state.json');
  const bakPath = `${statePath}.bak`;

  // Simulate primary state written, .bak created on subsequent atomic save, then crash corrupts primary JSON
  fs.writeFileSync(bakPath, JSON.stringify(initialList, null, 2));
  fs.writeFileSync(statePath, '{"corrupted": [truncated mid-crash');

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    ...makeEmptyQbitIsolation(env),
  });

  try {
    dm.init();
    const loaded = dm.getSnapshot().tasks;

    assert.equal(loaded.length, 5, 'Duplicate task-ok must be deduplicated; .bak must recover');
    assert.equal(fs.existsSync(tempOrphanPath), false, 'Leftover .part.tmp files must be cleaned on init');

    const tOk = loaded.find((t) => t.id === 'task-ok');
    assert.equal(tOk.status, 'completed');
    assert.equal(tOk.downloadedBytes, 100);

    const tMissingFinal = loaded.find((t) => t.id === 'task-missing-final');
    assert.equal(tMissingFinal.status, 'failed');

    const tShortFinal = loaded.find((t) => t.id === 'task-short-final');
    assert.equal(tShortFinal.status, 'failed');

    const tInterrupted = loaded.find((t) => t.id === 'task-interrupted');
    assert.equal(tInterrupted.status, 'paused');
    assert.equal(tInterrupted.downloadedBytes, 50);
    assert.equal(tInterrupted.progress, 50);

    const tMissingPart = loaded.find((t) => t.id === 'task-missing-part');
    assert.equal(tMissingPart.status, 'failed');
    assert.equal(tMissingPart.downloadedBytes, 0);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 5. qBittorrent Shutdown Lifecycle & Electron Quit Coordination Tests
// ---------------------------------------------------------------------------

test('qBittorrent shutdown awaits graceful close when managed & idle, respects keepQbitRunningOnClose=true, preserves user-managed & active torrents, and honors timeout', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const srv = createFakeQbitServer();
  const port = await srv.start();

  try {
    const fakeQbitExe = path.join(env.root, 'qbittorrent.exe');
    fs.writeFileSync(fakeQbitExe, '');
    let processRunning = false;
    let processStuck = false;

    const makeMgr = (timeoutMs = 2500) =>
      createDownloadManager({
        getMainWindow: () => win,
        readSettings: env.readSettings,
        writeSettings: env.writeSettings,
        userDataPath: env.userDataDir,
        platformOverride: 'win32',
        envOverride: { ...process.env, LOCALAPPDATA: path.join(env.root, 'empty-local'), ProgramFiles: env.root },
        fsModule: {
          ...fs,
          existsSync: (p) => {
            if (p === 'C:\\Program Files\\qBittorrent\\qbittorrent.exe') return true;
            return fs.existsSync(p);
          },
        },
        netTcpConnectFn: async () => processRunning,
        execFileFn: (_cmd, _args, _opts, cb) => cb(null, processRunning ? 'qbittorrent.exe 1234 Console' : '', ''),
        spawnFn: () => {
          processRunning = true;
          return { pid: 1234, unref() {} };
        },
        fetchFn: (url, opts) => {
          if (String(url).includes('/api/v2/app/shutdown') && !processStuck) {
            setTimeout(() => {
              processRunning = false;
            }, 40);
          }
          return globalThis.fetch(url, opts);
        },
        qbitShutdownTimeoutMs: timeoutMs,
        backoffDelaysMs: [20, 40],
        maxStartupWaitMs: 600,
      });

    // Case A: keepQbitRunningOnClose = false, SecretArea launched it, 0 active torrents -> awaited shutdown!
    fs.writeFileSync(
      path.join(env.userDataDir, 'torrent-webui.json'),
      JSON.stringify({
        enabled: true,
        host: '127.0.0.1',
        port,
        username: 'admin',
        lifecyclePrefs: { autoStartQbit: true, keepQbitRunningOnClose: false },
      })
    );
    const dmManaged = makeMgr();
    dmManaged.init();
    await waitFor(() => dmManaged.getSnapshot().torrentConnected === true);
    assert.equal(dmManaged.needsAsyncShutdown(), true);
    await dmManaged.shutdown();
    assert.equal(srv.calls.shutdown, 1);
    assert.equal(processRunning, false, 'shutdown() must await qBittorrent exit before resolving');

    // Case B: User-managed process (already running before init) -> keepQbitRunningOnClose=false MUST NOT kill it!
    processRunning = true;
    const dmUserManaged = makeMgr();
    dmUserManaged.init();
    await waitFor(() => dmUserManaged.getSnapshot().torrentConnected === true);
    assert.equal(dmUserManaged.needsAsyncShutdown(), false);
    await dmUserManaged.shutdown();
    assert.equal(srv.calls.shutdown, 1, 'Must NEVER shut down user-managed qBittorrent process');

    // Case C: Active torrent reported remotely by WebUI (even if not in local task list) -> MUST NOT kill qBittorrent!
    processRunning = false;
    srv.setRemoteTorrents([
      {
        hash: 'ABCDEF1234567890ABCDEF1234567890ABCDEF12',
        name: 'External Active ISO',
        size: 1000,
        progress: 0.4,
        dlspeed: 50000,
        upspeed: 0,
        state: 'downloading',
      },
    ]);
    const dmRemoteActive = makeMgr();
    dmRemoteActive.init();
    await waitFor(() => dmRemoteActive.getSnapshot().torrentConnected === true);
    await dmRemoteActive.shutdown();
    assert.equal(srv.calls.shutdown, 1, 'Must preserve qBittorrent when remote API reports active torrent');

    // Case D: keepQbitRunningOnClose = true with SecretArea-launched process -> MUST NOT kill qBittorrent
    srv.setRemoteTorrents([]);
    processRunning = false;
    fs.writeFileSync(
      path.join(env.userDataDir, 'torrent-webui.json'),
      JSON.stringify({
        enabled: true,
        host: '127.0.0.1',
        port,
        username: 'admin',
        lifecyclePrefs: { autoStartQbit: true, keepQbitRunningOnClose: true },
      })
    );
    const dmKeepRunning = makeMgr();
    dmKeepRunning.init();
    await waitFor(() => dmKeepRunning.getSnapshot().torrentConnected === true);
    await dmKeepRunning.shutdown();
    assert.equal(srv.calls.shutdown, 1);

    // Case E: Shutdown timeout behavior when process refuses to exit -> resolves within bounded timeout
    processRunning = false;
    processStuck = true;
    fs.writeFileSync(
      path.join(env.userDataDir, 'torrent-webui.json'),
      JSON.stringify({
        enabled: true,
        host: '127.0.0.1',
        port,
        username: 'admin',
        lifecyclePrefs: { autoStartQbit: true, keepQbitRunningOnClose: false },
      })
    );
    const dmTimeout = makeMgr(180);
    dmTimeout.init();
    await waitFor(() => dmTimeout.getSnapshot().torrentConnected === true);
    const startedCloseAt = Date.now();
    await dmTimeout.shutdown();
    const elapsedCloseMs = Date.now() - startedCloseAt;
    assert.equal(srv.calls.shutdown, 2);
    assert.ok(elapsedCloseMs < 1000, `Shutdown timeout did not finish promptly (${elapsedCloseMs}ms)`);

    // Case F: Explicit quitQbitClient() during retry backoff aborts connect cleanly and requests shutdown
    processStuck = false;
    processRunning = true;
    const dmAbortBackoff = makeMgr(300);
    await dmAbortBackoff.quitQbitClient();
    assert.equal(srv.calls.shutdown, 3);
  } finally {
    await srv.stop();
    env.cleanup();
  }
});

test('Security PoC 1: SSRF obfuscated IPs, DNS rebinding, private redirect targets, and unsafe coverImage URIs are blocked', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const { isPrivateOrLoopbackHostname, isSafeRemoteDownloadUrl, sanitizeCoverImageUrl } = require('../electron/downloadManager.cjs');

  try {
    // 1. Obfuscated loopback & private IPv4/IPv6 forms
    for (const host of [
      'localhost',
      'localhost.localdomain',
      'foo.localhost',
      'router.local',
      'metadata.internal',
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
      '127.1',
      '169.254.169.254',
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
      '[fe80::1]',
      '[fc00::1]',
    ]) {
      assert.equal(isPrivateOrLoopbackHostname(host), true, `Must classify ${host} as private/loopback`);
      assert.equal(isSafeRemoteDownloadUrl(`http://${host}/payload.bin`), false, `Must reject http://${host}/payload.bin`);
    }

    assert.equal(isSafeRemoteDownloadUrl('https://cdn.example.com/game-setup.zip'), true);
    assert.equal(isSafeRemoteDownloadUrl('https://user:pass@cdn.example.com/file.zip'), false);

    // 2. Cover image URI sanitization blocks SVG XSS, javascript:, and loopback SSRF
    assert.equal(sanitizeCoverImageUrl('data:image/svg+xml;base64,PHN2Zy8+'), undefined);
    assert.equal(sanitizeCoverImageUrl('javascript:alert(1)'), undefined);
    assert.equal(sanitizeCoverImageUrl('http://127.0.0.1:8080/internal.png'), undefined);
    assert.equal(sanitizeCoverImageUrl('https://cdn.example.com/cover.jpg'), 'https://cdn.example.com/cover.jpg');
    assert.equal(sanitizeCoverImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');

    // 3. DNS rebinding check: public domain resolving to 169.254.169.254 or 127.0.0.1 fails before fetchFn runs
    let fetchedDuringRebind = 0;
    const dmRebind = createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      dnsLookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
      fetchFn: async () => {
        fetchedDuringRebind += 1;
        return new Response('secret', { status: 200 });
      },
    });
    dmRebind.init();

    const rebindTask = await dmRebind.startDownload({
      title: 'DNS Rebind Attempt',
      url: 'https://rebind.attacker.example/file.zip',
    });
    await waitFor(() => dmRebind.getSnapshot().tasks.find((t) => t.id === rebindTask.id)?.status === 'failed');
    const failedRebind = dmRebind.getSnapshot().tasks.find((t) => t.id === rebindTask.id);
    assert.match(failedRebind.error || '', /Blocked unsafe download target resolving to private/i);
    assert.equal(fetchedDuringRebind, 0, 'Fetch must NEVER execute when DNS resolves to private/metadata IP');
    await dmRebind.shutdown();

    // 4. Open-redirect to loopback/private target is blocked cleanly
    const dmRedirect = createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: async () =>
        new Response('', {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/api/v2/app/shutdown' },
        }),
    });
    dmRedirect.init();
    const redirectTask = await dmRedirect.startDownload({
      title: 'SSRF Redirect Attempt',
      url: 'https://cdn.example.com/redirect-me',
    });
    await waitFor(() => dmRedirect.getSnapshot().tasks.find((t) => t.id === redirectTask.id)?.status === 'failed');
    const failedRedir = dmRedirect.getSnapshot().tasks.find((t) => t.id === redirectTask.id);
    assert.match(failedRedir.error || '', /Blocked unsafe redirect/i);
    await dmRedirect.shutdown();
  } finally {
    env.cleanup();
  }
});

test('Security PoC 2: MediaFire data-scrambled-url extraction + Download Browser isolated partition & permission lockdown', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const harness = createFakeBrowserHarness();

  // Upgrade harness session with fromPartition & permission locks to verify isolation
  const partitionEmitter = new EventEmitter();
  let permissionRequestHandler = null;
  let permissionCheckHandler = null;
  let clearedStorage = 0;
  let clearedCache = 0;
  partitionEmitter.setPermissionRequestHandler = (fn) => {
    permissionRequestHandler = fn;
  };
  partitionEmitter.setPermissionCheckHandler = (fn) => {
    permissionCheckHandler = fn;
  };
  partitionEmitter.clearStorageData = async () => {
    clearedStorage += 1;
  };
  partitionEmitter.clearCache = async () => {
    clearedCache += 1;
  };
  harness.sessionModule.fromPartition = () => partitionEmitter;

  const scrambledTarget = Buffer.from('https://download999.mediafire.com/abc/game_patch.7z', 'utf8').toString('base64');

  try {
    const dm = createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      sessionModule: harness.sessionModule,
      browserWindowFactory: harness.browserWindowFactory,
      dnsLookupFn: async () => [{ address: '104.16.1.1', family: 4 }],
      fetchFn: async (url) => {
        const u = String(url);
        if (u.startsWith('https://www.mediafire.com/file/')) {
          return new Response(
            `<html><body><a aria-label="Download file" data-scrambled-url="${scrambledTarget}" id="downloadButton">Download</a></body></html>`,
            { status: 200, headers: { 'content-type': 'text/html' } }
          );
        }
        if (u === 'https://download999.mediafire.com/abc/game_patch.7z') {
          const payload = Buffer.from('MEDIAFIRE_PATCH_BYTES');
          return new Response(payload, {
            status: 200,
            headers: {
              'content-type': 'application/octet-stream',
              'content-length': String(payload.length),
            },
          });
        }
        return new Response('html fallback', { status: 200, headers: { 'content-type': 'text/html' } });
      },
    });
    dm.init();

    // Case A: MediaFire HTML page with reversed attrs + data-scrambled-url completes automatically
    const mfTask = await dm.startDownload({
      title: 'Game Patch',
      url: 'https://www.mediafire.com/file/abc123/game_patch.7z/file',
    });
    assert.equal(mfTask.source, 'mediafire');
    await waitFor(() => dm.getSnapshot().tasks.find((t) => t.id === mfTask.id)?.status === 'completed');
    const doneMf = dm.getSnapshot().tasks.find((t) => t.id === mfTask.id);
    assert.equal(doneMf.fileName, 'game_patch.7z');
    assert.equal(fs.readFileSync(doneMf.savePath, 'utf8'), 'MEDIAFIRE_PATCH_BYTES');

    // Case B: Interactive browser fallback uses isolated partition, denies permissions, captures will-download, and scrubs session on shutdown
    const browserTask = await dm.startDownload({
      title: 'Manual Captcha Mirror',
      url: 'https://mirror.example.com/wait-page',
    });
    await waitFor(() => harness.createdWindows.length === 1);
    const bWin = harness.createdWindows[0];
    assert.equal(bWin.opts.webPreferences.partition, 'secretarea-download-browser');
    assert.equal(bWin.opts.webPreferences.sandbox, true);
    assert.equal(bWin.opts.webPreferences.nodeIntegration, false);
    assert.equal(bWin.opts.webPreferences.contextIsolation, true);

    assert.equal(typeof permissionRequestHandler, 'function');
    assert.equal(typeof permissionCheckHandler, 'function');
    let granted = true;
    permissionRequestHandler({}, 'media', (allowed) => {
      granted = allowed;
    });
    assert.equal(granted, false, 'Download Browser must deny all browser permissions');
    assert.equal(permissionCheckHandler(), false);

    // Trigger will-download inside isolated partition and verify private redirect rejection + valid capture
    const blockedItem = harness.createFakeDownloadItem({
      filename: 'bad.bin',
      url: 'http://127.0.0.1:8080/internal',
      totalBytes: 100,
    });
    let cancelledOnPrivate = false;
    partitionEmitter.emit('will-download', { preventDefault: () => { cancelledOnPrivate = true; } }, blockedItem, bWin.webContents);
    assert.equal(cancelledOnPrivate, true, 'will-download must block loopback/private targets');
    await waitFor(() => dm.getSnapshot().tasks.find((t) => t.id === browserTask.id)?.status === 'failed');

    // Now test clean isolated download capture -> completion
    const browserTask2 = await dm.startDownload({
      title: 'Manual Captcha Mirror 2',
      url: 'https://mirror.example.com/wait-page-2',
    });
    await waitFor(() => harness.createdWindows.length === 2);
    const bWin2 = harness.createdWindows[1];
    const okItem = harness.createFakeDownloadItem({
      filename: 'game_extra.zip',
      url: 'https://mirror.example.com/cdn/game_extra.zip',
      totalBytes: 512,
    });
    partitionEmitter.emit('will-download', { preventDefault: () => {} }, okItem, bWin2.webContents);
    okItem.completeNow();
    await waitFor(() => dm.getSnapshot().tasks.find((t) => t.id === browserTask2.id)?.status === 'completed');

    await dm.shutdown();
    assert.equal(partitionEmitter.listenerCount('will-download'), 0, 'Partition listener must detach cleanly on shutdown');
    assert.equal(clearedStorage, 1, 'Isolated browser session storage must be cleared on shutdown');
    assert.equal(clearedCache, 1, 'Isolated browser session cache must be cleared on shutdown');
  } finally {
    env.cleanup();
  }
});

test('Security PoC 3: openFile / openFolder block traversal, system dirs, out-of-root paths, and symlinks', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const openedPaths = [];
  const revealedPaths = [];

  try {
    const validFile = path.join(env.downloadDir, 'safe-archive.zip');
    fs.writeFileSync(validFile, 'ZIPDATA');

    const outsideSecret = path.join(env.root, 'outside-secret.txt');
    fs.writeFileSync(outsideSecret, 'TOPSECRET');

    const symlinkInsideDownloads = path.join(env.downloadDir, 'link-escape.txt');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideSecret, symlinkInsideDownloads);
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    // Persist malicious/crafted tasks directly in state JSON to test confinement enforcement
    const tasksFile = path.join(env.userDataDir, 'downloads-state.json');
    const craftedTasks = [
      {
        id: 't-valid',
        title: 'Valid Zip',
        fileName: 'safe-archive.zip',
        url: 'https://cdn.example.com/safe-archive.zip',
        source: 'direct',
        status: 'completed',
        savePath: validFile,
        totalBytes: 7,
        downloadedBytes: 7,
        createdAt: Date.now(),
      },
      {
        id: 't-traversal',
        title: 'Outside Task',
        fileName: 'outside-secret.txt',
        url: 'https://cdn.example.com/outside-secret.txt',
        source: 'direct',
        status: 'completed',
        savePath: outsideSecret,
        totalBytes: 9,
        downloadedBytes: 9,
        createdAt: Date.now(),
      },
    ];
    if (symlinkCreated) {
      craftedTasks.push({
        id: 't-symlink',
        title: 'Symlink Escape',
        fileName: 'link-escape.txt',
        url: 'https://cdn.example.com/link-escape.txt',
        source: 'direct',
        status: 'completed',
        savePath: symlinkInsideDownloads,
        totalBytes: 9,
        downloadedBytes: 9,
        createdAt: Date.now(),
      });
    }
    fs.writeFileSync(tasksFile, JSON.stringify(craftedTasks));

    const dm = createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
      ...makeEmptyQbitIsolation(env),
      shellModule: {
        openPath: async (p) => {
          openedPaths.push(p);
          return '';
        },
        showItemInFolder: (p) => {
          revealedPaths.push(p);
        },
        openExternal: async () => {},
      },
    });
    dm.init();

    // Valid task opens cleanly
    assert.equal(await dm.openFile('t-valid'), true);
    assert.equal(await dm.openFolder('t-valid'), true);
    assert.equal(openedPaths.length, 1);
    assert.equal(revealedPaths.length, 1);

    // Crafted outside-root path must have been stripped by reconcilePersistedTask and blocked by openFile/openFolder
    assert.equal(await dm.openFile('t-traversal'), false, 'Outside downloadFolder path must NEVER open');
    assert.equal(await dm.openFolder('t-traversal'), false, 'Outside downloadFolder dir must NEVER open');

    if (symlinkCreated) {
      assert.equal(await dm.openFile('t-symlink'), false, 'Symlink inside downloads must NEVER be opened');
      assert.equal(await dm.openFolder('t-symlink'), false, 'Symlink target must NEVER be revealed');
    }

    assert.equal(openedPaths.includes(outsideSecret), false);
    assert.equal(revealedPaths.includes(symlinkInsideDownloads), false);

    await dm.shutdown();
  } finally {
    env.cleanup();
  }
});
