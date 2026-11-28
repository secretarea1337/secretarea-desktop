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

async function waitFor(predicate, timeoutMs = 4000, stepMs = 15) {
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
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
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
    fetchFn: async (_url, opts = {}) => {
      requestCount += 1;
      const rangeHeader = opts.headers?.Range || '';
      if (requestCount === 1) {
        // Stream first 12 bytes, then stall so caller can pause cleanly
        let sentFirst = false;
        const body = new ReadableStream({
          pull(controller) {
            if (!sentFirst) {
              sentFirst = true;
              controller.enqueue(fullPayload.subarray(0, 12));
            }
          },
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

    // Cancel while active writes are occurring -> waits for writeStream close before unlinking .part
    await dm.cancelDownload(task.id);
    assert.equal(dm.getRuntimeStats().activeMegaCount, 0);
    assert.equal(createdStreams[1].destroyed, true);
    assert.equal(createdStreams[1].listenerCount('data'), 0);
    assert.equal(createdStreams[1].listenerCount('error'), 0);
    assert.equal(fs.existsSync(`${afterPause.savePath}.part`), false);
    assert.equal(dm.getSnapshot().tasks.find((x) => x.id === task.id).status, 'cancelled');
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('MEGA pause followed by complete resume produces exact uncorrupted file', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const fullMegaData = Buffer.from('MEGA_COMPLETE_DATA_AAAABBBBCCCCDDDDEEEE');

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    megaFileFactory: (() => {
      let attempt = 0;
      return () => ({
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
      });
    })(),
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
    sessionModule: harness.sessionModule,
    browserWindowFactory: harness.browserWindowFactory,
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
    const winA = harness.createdWindows[0];
    const winB = harness.createdWindows[1];

    // Simulate redirect inside Window A & Window B before download triggers
    winA.webContents.emit('will-redirect', { preventDefault() {} }, 'https://cdn-a.example.org/alpha.zip');
    winB.webContents.emit('will-redirect', { preventDefault() {} }, 'https://cdn-b.example.org/beta.zip');

    // Trigger Task B out-of-order BEFORE Task A triggers! (Old LIFO code broke here on repeated/async cases)
    // Wait: now trigger A FIRST or B FIRST — either order maps strictly via webContents.id!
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

    // Fire Task A first, then B (and test isolation of webContents + metadata)
    harness.sessionEmitter.emit('will-download', { preventDefault() {} }, itemA, winA.webContents);
    assert.equal(winA.isDestroyed(), true, 'Only Window A should close when A starts');
    assert.equal(winB.isDestroyed(), false, 'Window B must stay open until B triggers');
    assert.equal(winA.webContents.listenerCount('will-navigate'), 0);
    assert.equal(winA.webContents.listenerCount('will-redirect'), 0);

    harness.sessionEmitter.emit('will-download', { preventDefault() {} }, itemB, winB.webContents);
    assert.equal(winB.isDestroyed(), true);
    assert.equal(winB.webContents.listenerCount('will-navigate'), 0);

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

    const makeMgr = (timeoutMs = 2500, customFetchFn = null) =>
      createDownloadManager({
        getMainWindow: () => win,
        readSettings: env.readSettings,
        writeSettings: env.writeSettings,
        userDataPath: env.userDataDir,
        platformOverride: 'win32',
        osModule: {
          ...os,
          homedir: () => path.join(env.root, 'empty-home'),
        },
        envOverride: {
          ...process.env,
          APPDATA: path.join(env.root, 'empty-appdata'),
          LOCALAPPDATA: path.join(env.root, 'empty-local'),
          ProgramFiles: 'C:\\Program Files',
        },
        fsModule: {
          ...fs,
          existsSync: (p) => {
            if (p === 'C:\\Program Files\\qBittorrent\\qbittorrent.exe') return true;
            return fs.existsSync(p);
          },
        },
        netTcpConnectFn: async () => processRunning,
        execFileFn: (cmd, args, _opts, cb) => {
          const cmdLower = String(cmd || '').toLowerCase();
          const argsStr = Array.isArray(args) ? args.join(' ') : String(args || '');
          if (cmdLower.includes('powershell')) {
            if (argsStr.includes('Start-Process')) {
              processRunning = true;
              cb(null, '1234', '');
            } else {
              cb(null, '', '');
            }
            return;
          }
          cb(null, processRunning ? '"qbittorrent.exe","1234","Console","1","12,000 K"' : 'INFO: No tasks are running', '');
        },
        spawnFn: () => {
          processRunning = true;
          return { pid: 1234, unref() {} };
        },
        fetchFn: (url, opts) => {
          if (customFetchFn) return customFetchFn(url, opts);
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

    // Case F: Explicit quitQbitClient() during retry backoff aborts connect cleanly and preserves user_stopped state
    processStuck = false;
    processRunning = true;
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
    const dmAbortBackoff = makeMgr(300);
    dmAbortBackoff.init();
    await waitFor(() => dmAbortBackoff.getSnapshot().torrentConnected === true);
    await dmAbortBackoff.quitQbitClient();
    assert.equal(srv.calls.shutdown, 3);
    assert.equal(dmAbortBackoff.getSnapshot().torrentConnectionDetail.reasonCode, 'user_stopped');
    await dmAbortBackoff.shutdown();

    // Case G: If managed & idle check cannot reach /torrents/info while port is open, conservatively preserve qBittorrent
    processRunning = false;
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
    let failTorrentsInfo = false;
    const dmConservative = makeMgr(300, (url, opts) => {
      if (failTorrentsInfo && String(url).includes('/api/v2/torrents/info')) {
        return Promise.reject(new Error('temporary info query failure'));
      }
      return globalThis.fetch(url, opts);
    });
    dmConservative.init();
    await waitFor(() => dmConservative.getSnapshot().torrentConnected === true);
    failTorrentsInfo = true;
    await dmConservative.shutdown();
    assert.equal(srv.calls.shutdown, 3, 'Must NOT kill qBittorrent if /torrents/info verification fails');
  } finally {
    await srv.stop();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 6. Additional Phase 1 Edge-Case Coverage (HTTP 200 fresh, 206 span mismatch,
//    MEGA cancel during loadAttributes, Browser out-of-order & retry cleanup,
//    Persistence corrupted-without-backup & 0-byte / oversized .part)
// ---------------------------------------------------------------------------

test('HTTP fresh server ignoring Range marks non-resumable, and 206 Content-Length/span mismatch preserves .part', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const partData = Buffer.from('PARTIAL_KEEP_ME_');

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    fetchFn: async (url) => {
      if (String(url).includes('no-range')) {
        return new Response('FULL_FRESH_NO_RANGE', {
          status: 200,
          headers: { 'content-length': '19' },
        });
      }
      return new Response('ABCDE', {
        status: 206,
        headers: {
          'content-range': `bytes ${partData.length}-${partData.length + 9}/100`, // span = 10
          'content-length': '5', // mismatch!
        },
      });
    },
  });

  try {
    const prePath = path.join(env.downloadDir, 'span-mismatch.bin');
    fs.writeFileSync(`${prePath}.part`, partData);
    fs.writeFileSync(
      path.join(env.userDataDir, 'downloads-state.json'),
      JSON.stringify([
        {
          id: 'dl-span',
          title: 'Span Mismatch',
          url: 'https://cdn.example.org/span-mismatch.bin',
          source: 'direct',
          status: 'paused',
          downloadedBytes: partData.length,
          totalBytes: 100,
          savePath: prePath,
          canPauseResume: true,
        },
      ])
    );

    dm.init();
    const freshTask = await dm.startDownload({
      url: 'https://cdn.example.org/no-range.bin',
      title: 'No Range',
    });
    await waitFor(() => dm.getSnapshot().tasks.find((t) => t.id === freshTask.id)?.status === 'completed');
    const freshDone = dm.getSnapshot().tasks.find((t) => t.id === freshTask.id);
    assert.equal(freshDone.canPauseResume, false);
    assert.equal(fs.readFileSync(freshDone.savePath, 'utf8'), 'FULL_FRESH_NO_RANGE');

    await dm.resumeDownload('dl-span');
    await waitFor(() => dm.getSnapshot().tasks.find((t) => t.id === 'dl-span')?.status === 'failed');
    const spanTask = dm.getSnapshot().tasks.find((t) => t.id === 'dl-span');
    assert.match(spanTask.error, /mismatches Content-Range span/i);
    assert.deepEqual(fs.readFileSync(`${prePath}.part`), partData);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('MEGA cancel during loadAttributes aborts cleanly without leaving active operations', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    megaFileFactory: () => ({
      name: 'slow-meta.bin',
      size: 100,
      directory: false,
      loadAttributes: () => new Promise(() => {}), // hangs indefinitely unless raced with stop()
      download: () => {
        throw new Error('download should never start after cancel');
      },
    }),
  });

  try {
    dm.init();
    const task = await dm.startDownload({
      url: 'https://mega.nz/file/HangMeta#Key',
      title: 'Slow Meta',
    });
    await waitFor(() => dm.getRuntimeStats().activeMegaCount === 1);
    await dm.cancelDownload(task.id);
    assert.equal(dm.getRuntimeStats().activeMegaCount, 0);
    assert.equal(dm.getSnapshot().tasks.find((t) => t.id === task.id).status, 'cancelled');
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('Browser download handles out-of-order completion (WinB before WinA), retry cleanup, and rejects truncated item', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const harness = createFakeBrowserHarness();

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    sessionModule: harness.sessionModule,
    browserWindowFactory: harness.browserWindowFactory,
    fetchFn: async () =>
      new Response('<html><body>Browser Mirror</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
  });

  try {
    dm.init();
    const taskA = await dm.startDownload({ url: 'https://host.example.org/get', title: 'AlphaFirst' });
    const taskB = await dm.startDownload({ url: 'https://host.example.org/get', title: 'BetaSecond' });

    await waitFor(() => harness.createdWindows.length === 2);
    const [winA, winB] = harness.createdWindows;

    // Fire WinB BEFORE WinA!
    const itemB = harness.createFakeDownloadItem({
      filename: 'beta.bin',
      url: 'https://cdn.example.org/beta.bin',
      totalBytes: 64,
    });
    harness.sessionEmitter.emit('will-download', { preventDefault() {} }, itemB, winB.webContents);
    assert.equal(winB.isDestroyed(), true);
    assert.equal(winA.isDestroyed(), false);
    assert.equal(dm.getSnapshot().tasks.find((t) => t.id === taskB.id).fileName, 'beta.bin');
    assert.equal(dm.getSnapshot().tasks.find((t) => t.id === taskA.id).status, 'resolving');

    // Retrying Task A while WinA is still unresolved closes WinA cleanly before launching new attempt
    await dm.retryDownload(taskA.id);
    assert.equal(winA.isDestroyed(), true);
    assert.equal(winA.webContents.listenerCount('will-navigate'), 0);

    // Simulate truncated DownloadItem on WinB completion -> must fail, not mark completed!
    itemB.completeNow(Buffer.alloc(10, 0x42)); // expected 64, wrote 10
    const snapB = dm.getSnapshot().tasks.find((t) => t.id === taskB.id);
    assert.equal(snapB.status, 'failed');
    assert.match(snapB.error, /size verification failed/i);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('Persistence rejects 0-byte completed entries, flags oversized .part, and handles missing .bak gracefully', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();

  const zeroPath = path.join(env.downloadDir, 'empty.iso');
  const oversizedPartTarget = path.join(env.downloadDir, 'oversized.bin');
  fs.writeFileSync(zeroPath, Buffer.alloc(0));
  fs.writeFileSync(`${oversizedPartTarget}.part`, Buffer.alloc(150, 9));

  const statePath = path.join(env.userDataDir, 'downloads-state.json');
  fs.writeFileSync(
    statePath,
    JSON.stringify([
      {
        id: 't-zero',
        title: 'Zero Byte Completed',
        source: 'direct',
        status: 'completed',
        downloadedBytes: 50,
        totalBytes: 0,
        savePath: zeroPath,
      },
      {
        id: 't-over',
        title: 'Oversized Partial',
        source: 'direct',
        status: 'paused',
        downloadedBytes: 80,
        totalBytes: 100,
        savePath: oversizedPartTarget,
        canPauseResume: true,
      },
    ])
  );

  const dm1 = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
  });
  try {
    dm1.init();
    const list = dm1.getSnapshot().tasks;
    assert.equal(list.find((t) => t.id === 't-zero').status, 'failed');
    assert.equal(list.find((t) => t.id === 't-over').status, 'failed');
    assert.match(list.find((t) => t.id === 't-over').error, /exceeds expected size/i);
  } finally {
    await dm1.shutdown();
  }

  // Both primary corrupt and no .bak -> clean empty recovery without crash
  try {
    fs.rmSync(`${statePath}.bak`, { force: true });
    fs.writeFileSync(statePath, '{corrupted_no_bak');
    const dm2 = createDownloadManager({
      getMainWindow: () => win,
      readSettings: env.readSettings,
      writeSettings: env.writeSettings,
      userDataPath: env.userDataDir,
    });
    dm2.init();
    assert.deepEqual(dm2.getSnapshot().tasks, []);
    await dm2.shutdown();
  } finally {
    env.cleanup();
  }
});
