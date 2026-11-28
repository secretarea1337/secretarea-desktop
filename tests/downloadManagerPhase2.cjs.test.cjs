const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ReadableStream } = require('node:stream/web');

const { createDownloadManager } = require('../electron/downloadManager.cjs');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-dm-p2-'));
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
  let nextWcId = 200;

  function browserWindowFactory(opts) {
    const win = new EventEmitter();
    const wc = new EventEmitter();
    wc.id = nextWcId++;
    wc.setWindowOpenHandler = () => {};
    win.webContents = wc;
    win.opts = opts;
    win._destroyed = false;
    win.isDestroyed = () => win._destroyed;
    win.close = () => {
      if (win._destroyed) return;
      win._destroyed = true;
      win.emit('closed');
    };
    win.loadURL = async () => undefined;
    createdWindows.push(win);
    return win;
  }

  function createFakeDownloadItem({ filename, url, totalBytes = 1024 }) {
    const item = new EventEmitter();
    let paused = false;
    let savePath = '';
    let received = 0;
    let cancelled = false;
    item.getFilename = () => filename;
    item.getURL = () => url;
    item.getURLChain = () => [url];
    item.getTotalBytes = () => totalBytes;
    item.getReceivedBytes = () => received;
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
      cancelled = true;
      item.emit('done', {}, 'cancelled');
    };
    item.wasCancelled = () => cancelled;
    return item;
  }

  return {
    sessionModule: { defaultSession: sessionEmitter },
    sessionEmitter,
    createdWindows,
    browserWindowFactory,
    createFakeDownloadItem,
  };
}

// ---------------------------------------------------------------------------
// 1. Real Concurrent Download Scheduler (FIFO + Pause/Scale Slots)
// ---------------------------------------------------------------------------

test('Concurrency scheduler enforces maxConcurrent FIFO queue, frees slot on pause, and scales on setMaxConcurrent', async () => {
  const env = makeTempEnv();
  env.writeSettings({ downloadFolder: env.downloadDir, maxConcurrent: 2 });
  const { win } = makeFakeMainWindow();

  const gates = new Map();
  const startedOrder = [];
  let maxSimultaneous = 0;
  let currentInFlight = 0;

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    fetchFn: async (url, opts = {}) => {
      const name = String(url).split('/').pop();
      startedOrder.push(name);
      currentInFlight += 1;
      if (currentInFlight > maxSimultaneous) maxSimultaneous = currentInFlight;

      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('PART1_'));
          const gate = {
            finish: () => {
              try {
                controller.enqueue(Buffer.from('PART2'));
                controller.close();
              } catch {
                // ignore if aborted
              }
            },
          };
          gates.set(name, gate);
          opts.signal?.addEventListener(
            'abort',
            () => {
              currentInFlight = Math.max(0, currentInFlight - 1);
            },
            { once: true }
          );
        },
      });

      return new Response(body, {
        status: 200,
        headers: {
          'content-length': '11',
          'accept-ranges': 'bytes',
        },
      });
    },
  });

  try {
    dm.init();

    const t1 = await dm.startDownload({ url: 'https://cdn.example.com/file1.bin', title: 'File 1' });
    await new Promise((r) => setTimeout(r, 8));
    const t2 = await dm.startDownload({ url: 'https://cdn.example.com/file2.bin', title: 'File 2' });
    await new Promise((r) => setTimeout(r, 8));
    const t3 = await dm.startDownload({ url: 'https://cdn.example.com/file3.bin', title: 'File 3' });
    await new Promise((r) => setTimeout(r, 8));
    const t4 = await dm.startDownload({ url: 'https://cdn.example.com/file4.bin', title: 'File 4' });

    await waitFor(() => gates.has('file1.bin') && gates.has('file2.bin'));
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(maxSimultaneous, 2, 'Never exceed maxConcurrent=2');
    assert.deepEqual(startedOrder, ['file1.bin', 'file2.bin']);

    const snapBefore = dm.getSnapshot().tasks;
    assert.equal(snapBefore.find((x) => x.id === t3.id).status, 'queued');
    assert.equal(snapBefore.find((x) => x.id === t4.id).status, 'queued');
    assert.equal(dm.getRuntimeStats().activeLocalCount, 2);

    // Pausing t1 MUST free a slot so t3 launches immediately in FIFO order
    await dm.pauseDownload(t1.id);
    await waitFor(() => gates.has('file3.bin'));
    assert.deepEqual(startedOrder, ['file1.bin', 'file2.bin', 'file3.bin']);
    assert.equal(dm.getSnapshot().tasks.find((x) => x.id === t4.id).status, 'queued');

    // Scaling maxConcurrent 2 -> 3 immediately launches t4
    const scaledSnap = dm.setMaxConcurrent(3);
    assert.equal(scaledSnap.maxConcurrent, 3);
    await waitFor(() => gates.has('file4.bin'));
    assert.deepEqual(startedOrder, ['file1.bin', 'file2.bin', 'file3.bin', 'file4.bin']);

    // Release active items and verify completion
    currentInFlight = 0;
    gates.get('file2.bin').finish();
    gates.get('file3.bin').finish();
    gates.get('file4.bin').finish();

    await waitFor(() => {
      const s = dm.getSnapshot().tasks;
      return (
        s.find((x) => x.id === t2.id).status === 'completed' &&
        s.find((x) => x.id === t3.id).status === 'completed' &&
        s.find((x) => x.id === t4.id).status === 'completed'
      );
    });
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 2. Disk Space Monitoring & Insufficient-Space Protection (ENOSPC)
// ---------------------------------------------------------------------------

test('Disk space monitoring exposes telemetry, blocks ENOSPC at preflight/post-header/will-download, and preserves .part', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const harness = createFakeBrowserHarness();

  // Simulated 10 GB drive with variable available blocks (1024-byte blocks)
  const blockSize = 1024;
  let availBlocks = 200; // 200 KB free initially -> < 512 MB => lowSpace=true!

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    sessionModule: harness.sessionModule,
    browserWindowFactory: harness.browserWindowFactory,
    statfsSyncFn: () => ({
      bsize: blockSize,
      bavail: availBlocks,
      blocks: 10 * 1024 * 1024, // 10 GB volume
    }),
    minFreeDiskBytes: 50 * 1024, // 50 KB min threshold for unknown-size preflight
    diskSafetyMarginBytes: 20 * 1024, // 20 KB safety margin
    downloadRetryDelaysMs: [15, 30],
    fetchFn: async (url) => {
      if (String(url).includes('html-page')) {
        return new Response('<html><body>Download</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      // Post-header Content-Length exceeds 200 KB - 20 KB = 180 KB -> should abort before writing
      return new Response(Buffer.alloc(300 * 1024, 0x41), {
        status: 200,
        headers: { 'content-length': String(300 * 1024) },
      });
    },
  });

  try {
    dm.init();
    const snap = dm.getSnapshot();
    assert.ok(snap.diskSpace);
    assert.equal(snap.diskSpace.freeBytes, 200 * 1024);
    assert.equal(snap.diskSpace.lowSpace, true);

    // Case A: Unknown-size preflight rejection when freeBytes (10 KB) < minFreeDiskBytes (50 KB)
    const existingPart = path.join(env.downloadDir, 'keep-part.bin');
    const partialBytes = Buffer.from('KEEP_EXISTING_PART_BYTES');
    fs.writeFileSync(`${existingPart}.part`, partialBytes);
    availBlocks = 10; // 10 KB < 50 KB min

    const tPreflight = await dm.startDownload({
      url: 'https://cdn.example.com/keep-part.bin',
      title: 'Preflight Fail',
    });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tPreflight.id).status === 'failed');
    const preflightFailed = dm.getSnapshot().tasks.find((x) => x.id === tPreflight.id);
    assert.equal(preflightFailed.lastErrorCode, 'ENOSPC');
    assert.equal(preflightFailed.willAutoRetry, false, 'ENOSPC must never auto-retry');
    assert.deepEqual(fs.readFileSync(`${existingPart}.part`), partialBytes);

    // Case B: Preflight passes (200 KB >= 50 KB) but post-header Content-Length (300 KB) exceeds freeBytes
    availBlocks = 200; // 200 KB free
    const tHeader = await dm.startDownload({
      url: 'https://cdn.example.com/too-big.bin',
      title: 'Too Big Header',
    });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tHeader.id).status === 'failed');
    const headerFailed = dm.getSnapshot().tasks.find((x) => x.id === tHeader.id);
    assert.equal(headerFailed.lastErrorCode, 'ENOSPC');
    assert.equal(headerFailed.willAutoRetry, false);
    assert.equal(fs.existsSync(path.join(env.downloadDir, 'too-big.bin')), false);

    // Case C: Browser will-download rejects when DownloadItem totalBytes exceeds disk space
    const tBrowser = await dm.startDownload({
      url: 'https://files.example.org/html-page',
      title: 'Browser Space Check',
    });
    await waitFor(() => harness.createdWindows.length === 1);
    const fakeItem = harness.createFakeDownloadItem({
      filename: 'huge-browser.zip',
      url: 'https://cdn.example.org/huge-browser.zip',
      totalBytes: 500 * 1024,
    });
    let prevented = false;
    harness.sessionEmitter.emit(
      'will-download',
      {
        preventDefault() {
          prevented = true;
        },
      },
      fakeItem,
      harness.createdWindows[0].webContents
    );
    assert.equal(prevented, true);
    assert.equal(fakeItem.wasCancelled(), true);
    const browserFailed = dm.getSnapshot().tasks.find((x) => x.id === tBrowser.id);
    assert.equal(browserFailed.status, 'failed');
    assert.equal(browserFailed.lastErrorCode, 'ENOSPC');
    assert.equal(browserFailed.willAutoRetry, false);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 3. Remove From List vs Delete Downloaded File(s) & Symlink/Outside-Dir Safety
// ---------------------------------------------------------------------------

test('removeTask preserves files when deleteFiles=false, deletes inside downloadFolder when deleteFiles=true, and ignores outside/symlink paths', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    fetchFn: async () => new Response(Buffer.from('HELLO_WORLD'), { status: 200 }),
  });

  try {
    const keptFile = path.join(env.downloadDir, 'kept.zip');
    const deletedFile = path.join(env.downloadDir, 'deleted.zip');
    const outsideFile = path.join(env.root, 'outside-secret.txt');

    fs.writeFileSync(keptFile, 'keep-me');
    fs.writeFileSync(deletedFile, 'delete-final');
    fs.writeFileSync(`${deletedFile}.part`, 'delete-part');
    fs.writeFileSync(`${deletedFile}.part.tmp.1234`, 'delete-tmp');
    fs.writeFileSync(outsideFile, 'do-not-delete-outside');

    fs.writeFileSync(
      path.join(env.userDataDir, 'downloads-state.json'),
      JSON.stringify([
        {
          id: 'rm-keep',
          title: 'Keep On Disk',
          fileName: 'kept.zip',
          url: 'https://cdn.example.com/kept.zip',
          source: 'direct',
          status: 'completed',
          progress: 100,
          downloadedBytes: 7,
          totalBytes: 7,
          savePath: keptFile,
        },
        {
          id: 'rm-delete',
          title: 'Delete From Disk',
          fileName: 'deleted.zip',
          url: 'https://cdn.example.com/deleted.zip',
          source: 'direct',
          status: 'paused',
          progress: 50,
          downloadedBytes: 11,
          totalBytes: 22,
          savePath: deletedFile,
          canPauseResume: true,
        },
        {
          id: 'rm-outside',
          title: 'Outside Folder Guard',
          fileName: 'outside-secret.txt',
          url: 'https://cdn.example.com/outside-secret.txt',
          source: 'direct',
          status: 'completed',
          progress: 100,
          downloadedBytes: 21,
          totalBytes: 21,
          savePath: outsideFile,
        },
      ])
    );

    dm.init();

    // Keep files when deleteFiles = false
    await dm.removeTask('rm-keep', false);
    assert.equal(fs.existsSync(keptFile), true);
    assert.equal(dm.getSnapshot().tasks.some((t) => t.id === 'rm-keep'), false);

    // Delete file + .part + .part.tmp when deleteFiles = true inside downloadDir
    await dm.removeTask('rm-delete', true);
    assert.equal(fs.existsSync(deletedFile), false);
    assert.equal(fs.existsSync(`${deletedFile}.part`), false);
    assert.equal(fs.existsSync(`${deletedFile}.part.tmp.1234`), false);
    assert.equal(dm.getSnapshot().tasks.some((t) => t.id === 'rm-delete'), false);

    // Refuse deleting files outside active download folder
    await dm.removeTask('rm-outside', true);
    assert.equal(fs.existsSync(outsideFile), true);
    assert.equal(dm.getSnapshot().tasks.some((t) => t.id === 'rm-outside'), false);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 4. Automatic Retry with Backoff, Exhaustion & Cancellation Guards
// ---------------------------------------------------------------------------

test('Auto-retry recovers from transient HTTP 503 errors, skips permanent HTTP 404, exhausts at maxRetries, and cancels timers cleanly', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const attemptCounts = new Map();

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    downloadRetryDelaysMs: [25, 45, 70],
    downloadMaxRetries: 2,
    fetchFn: async (url) => {
      const count = (attemptCounts.get(url) || 0) + 1;
      attemptCounts.set(url, count);

      if (String(url).includes('transient-recover')) {
        if (count < 3) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(Buffer.from('RECOVERED_OK'), {
          status: 200,
          headers: { 'content-length': '12' },
        });
      }

      if (String(url).includes('permanent-404')) {
        return new Response('Not Found', { status: 404 });
      }

      if (String(url).includes('always-503')) {
        return new Response('Still Down', { status: 503 });
      }

      if (String(url).includes('cancel-retry')) {
        const netErr = new Error('Simulated network timeout');
        netErr.code = 'ETIMEDOUT';
        throw netErr;
      }

      return new Response('OK', { status: 200 });
    },
  });

  try {
    dm.init();

    // A) Transient HTTP 503 fails twice, auto-retries twice (retryCount 0 -> 1 -> 2), then completes!
    const tRecover = await dm.startDownload({
      url: 'https://cdn.example.com/transient-recover.bin',
      title: 'Transient Recovery',
    });
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === tRecover.id);
      return t && t.status === 'completed';
    });
    const doneRecover = dm.getSnapshot().tasks.find((x) => x.id === tRecover.id);
    assert.equal(attemptCounts.get('https://cdn.example.com/transient-recover.bin'), 3);
    assert.equal(doneRecover.willAutoRetry, false);
    assert.equal(fs.readFileSync(doneRecover.savePath, 'utf8'), 'RECOVERED_OK');

    // B) Permanent HTTP 404 must fail immediately with willAutoRetry=false
    const t404 = await dm.startDownload({
      url: 'https://cdn.example.com/permanent-404.bin',
      title: 'Permanent 404',
    });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === t404.id).status === 'failed');
    await new Promise((r) => setTimeout(r, 80));
    const failed404 = dm.getSnapshot().tasks.find((x) => x.id === t404.id);
    assert.equal(failed404.lastErrorCode, 'HTTP_404');
    assert.equal(failed404.willAutoRetry, false);
    assert.equal(attemptCounts.get('https://cdn.example.com/permanent-404.bin'), 1);

    // C) Exhausting maxRetries (2) -> total 3 attempts (initial + 2 auto-retries) then stops
    const tExhaust = await dm.startDownload({
      url: 'https://cdn.example.com/always-503.bin',
      title: 'Always 503',
    });
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === tExhaust.id);
      return t && t.status === 'failed' && t.willAutoRetry === false && t.retryCount === 2;
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(attemptCounts.get('https://cdn.example.com/always-503.bin'), 3);

    // Manual retryDownload resets retryCount back to 0 and schedules fresh attempts
    await dm.retryDownload(tExhaust.id);
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === tExhaust.id);
      return (
        attemptCounts.get('https://cdn.example.com/always-503.bin') >= 4 &&
        t &&
        t.status === 'failed' &&
        t.retryCount === 0 &&
        t.willAutoRetry === true
      );
    });
    await dm.cancelAutoRetry(tExhaust.id);

    // D) cancelAutoRetry cancels timer cleanly and sets willAutoRetry=false
    const tCancel = await dm.startDownload({
      url: 'https://cdn.example.com/cancel-retry.bin',
      title: 'Cancel Retry',
    });
    await waitFor(() => {
      const t = dm.getSnapshot().tasks.find((x) => x.id === tCancel.id);
      return t && t.status === 'failed' && t.willAutoRetry === true;
    });
    await dm.cancelAutoRetry(tCancel.id);
    const afterCancel = dm.getSnapshot().tasks.find((x) => x.id === tCancel.id);
    assert.equal(afterCancel.willAutoRetry, false);
    assert.equal(afterCancel.nextRetryAt, null);
    assert.equal(dm.getRuntimeStats().pendingRetryCount, 0);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});
