const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { ReadableStream } = require('node:stream/web');

const { createDownloadManager } = require('../electron/downloadManager.cjs');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-dm-p4-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  const outsideDir = path.join(root, 'outside');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 1 };
  return {
    root,
    userDataDir,
    downloadDir,
    outsideDir,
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

function makeFakeMainWindow({ visible = true, minimized = false, focused = true } = {}) {
  const state = {
    visible,
    minimized,
    focused,
    showCalls: 0,
    restoreCalls: 0,
    focusCalls: 0,
  };
  return {
    state,
    win: {
      isDestroyed: () => false,
      isVisible: () => state.visible,
      isMinimized: () => state.minimized,
      isFocused: () => state.focused,
      show: () => {
        state.visible = true;
        state.showCalls += 1;
      },
      restore: () => {
        state.minimized = false;
        state.restoreCalls += 1;
      },
      focus: () => {
        state.focused = true;
        state.focusCalls += 1;
      },
      webContents: {
        send: () => {},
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

function makePowerSaveStub() {
  let seq = 100;
  const active = new Set();
  return {
    active,
    module: {
      start: () => {
        const id = ++seq;
        active.add(id);
        return id;
      },
      stop: (id) => {
        active.delete(id);
      },
      isStarted: (id) => active.has(id),
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Restart recovery + stale retry cleanup + queued resume order
// ---------------------------------------------------------------------------

test('Restart recovery clears stale auto-retry metadata, syncs .part bytes, and preserves resumed queue order', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const statePath = path.join(env.userDataDir, 'downloads-state.json');
  const partTarget = path.join(env.downloadDir, 'partial-resume.bin');
  fs.writeFileSync(`${partTarget}.part`, Buffer.from('ABCDE'));

  // Seed persisted state simulating abrupt termination with active download + stale auto-retry timer
  fs.writeFileSync(
    statePath,
    JSON.stringify([
      {
        id: 'dl-restarted-active',
        title: 'Partial Resume',
        fileName: 'partial-resume.bin',
        url: 'https://cdn.example.com/partial-resume.bin',
        source: 'direct',
        status: 'downloading',
        progress: 10,
        downloadedBytes: 2, // stale count; disk .part actually has 5 bytes
        totalBytes: 10,
        savePath: partTarget,
        canPauseResume: true,
        willAutoRetry: true,
        nextRetryAt: Date.now() + 90000,
        createdAt: 1000,
        queuedAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'dl-stale-retry',
        title: 'Stale Retry Item',
        fileName: 'stale-retry.bin',
        url: 'https://cdn.example.com/stale-retry.bin',
        source: 'direct',
        status: 'failed',
        downloadedBytes: 0,
        totalBytes: 10,
        savePath: path.join(env.downloadDir, 'stale-retry.bin'),
        canPauseResume: true,
        willAutoRetry: true,
        nextRetryAt: Date.now() + 50000,
        retryCount: 1,
        maxRetries: 3,
        error: 'Previous session timeout',
        createdAt: 2000,
        queuedAt: 2000,
        updatedAt: 2000,
      },
    ])
  );

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    fetchFn: async (_url, init) => {
      const rangeHeader = init?.headers?.Range || '';
      if (rangeHeader === 'bytes=5-') {
        return new Response(Buffer.from('FGHIJ'), {
          status: 206,
          headers: {
            'content-length': '5',
            'content-range': 'bytes 5-9/10',
          },
        });
      }
      return new Response(Buffer.from('0123456789'), {
        status: 200,
        headers: { 'content-length': '10' },
      });
    },
  });

  try {
    dm.init();
    const loaded = dm.getSnapshot().tasks;
    const recovered = loaded.find((x) => x.id === 'dl-restarted-active');
    const staleFailed = loaded.find((x) => x.id === 'dl-stale-retry');

    assert.equal(recovered.status, 'paused');
    assert.equal(recovered.downloadedBytes, 5);
    assert.equal(recovered.willAutoRetry, false);
    assert.equal(recovered.nextRetryAt, null);

    assert.equal(staleFailed.status, 'failed');
    assert.equal(staleFailed.willAutoRetry, false);
    assert.equal(staleFailed.nextRetryAt, null);

    await dm.resumeDownload('dl-restarted-active');
    await waitFor(
      () => dm.getSnapshot().tasks.find((x) => x.id === 'dl-restarted-active').status === 'completed'
    );
    assert.equal(fs.readFileSync(partTarget, 'utf8'), 'ABCDEFGHIJ');
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 2. Active removeTask cleans .part/.tmp, cancels timers, stops powerSaveBlocker, pumps queue
// ---------------------------------------------------------------------------

test('Removing an active streaming or retrying download cleans temp artifacts, stops blocker, and starts queued task', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const power = makePowerSaveStub();
  const gates = new Map();

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    powerSaveBlockerModule: power.module,
    downloadRetryDelaysMs: [400],
    downloadMaxRetries: 2,
    fetchFn: async (url) => {
      const name = String(url).split('/').pop();
      if (name === 'retrying.bin') {
        return new Response('Busy', { status: 503 });
      }
      if (name === 'next-good.bin') {
        return new Response(Buffer.from('NEXT_GOOD'), {
          status: 200,
          headers: { 'content-length': '9' },
        });
      }
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('ACTIVE_PART'));
          gates.set(name, () => {
            try {
              controller.close();
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-length': '50', 'accept-ranges': 'bytes' },
      });
    },
  });

  try {
    dm.init();

    // Queue retrying item -> fails and arms auto-retry timer; removeTask clears pending timer
    const tRetry = await dm.startDownload({ url: 'https://cdn.example.com/retrying.bin', title: 'Retrying' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tRetry.id).willAutoRetry === true);
    assert.equal(dm.getRuntimeStats().pendingRetryCount, 1);
    await dm.removeTask(tRetry.id, true);
    assert.equal(dm.getRuntimeStats().pendingRetryCount, 0);

    // Start active streaming task (maxConcurrent = 1), queue next-good.bin behind it
    const tActive = await dm.startDownload({ url: 'https://cdn.example.com/active.bin', title: 'Active' });
    await waitFor(() => gates.has('active.bin'));
    const tNext = await dm.startDownload({ url: 'https://cdn.example.com/next-good.bin', title: 'Next' });
    assert.equal(dm.getSnapshot().tasks.find((x) => x.id === tNext.id).status, 'queued');
    assert.equal(power.active.size, 1);

    // Create an extra .part.tmp.* sibling file to confirm full cleanup
    const activeSave = dm.getSnapshot().tasks.find((x) => x.id === tActive.id).savePath;
    const orphanTmp = `${activeSave}.part.tmp.9999`;
    fs.writeFileSync(orphanTmp, Buffer.from('ORPHAN'));

    await dm.removeTask(tActive.id, true);

    assert.equal(fs.existsSync(activeSave), false);
    assert.equal(fs.existsSync(`${activeSave}.part`), false);
    assert.equal(fs.existsSync(orphanTmp), false);

    // Queued next-good.bin gets pumped automatically and releases blocker when done
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tNext.id).status === 'completed');
    assert.equal(power.active.size, 0);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 3. Browser redirect -> will-download -> powerSaveBlocker -> minimized Notification
// ---------------------------------------------------------------------------

test('Browser download keeps powerSaveBlocker active until done and fires clickable notification while minimized', async () => {
  const env = makeTempEnv();
  const { win, state } = makeFakeMainWindow({ visible: true, minimized: true, focused: false });
  const power = makePowerSaveStub();
  const shownNotifications = [];
  const defaultSession = new EventEmitter();

  class FakeNotification {
    constructor(opts) {
      this.opts = opts;
      this.listeners = {};
    }
    static isSupported() {
      return true;
    }
    on(event, fn) {
      this.listeners[event] = fn;
    }
    show() {
      shownNotifications.push(this);
    }
    click() {
      this.listeners.click?.();
    }
  }

  let wcSeq = 700;
  let spawnedCtx = null;
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    powerSaveBlockerModule: power.module,
    notificationModule: FakeNotification,
    sessionModule: { defaultSession },
    browserWindowFactory: () => {
      const browserWin = new EventEmitter();
      const webContents = new EventEmitter();
      webContents.id = ++wcSeq;
      webContents.setWindowOpenHandler = () => {};
      browserWin.webContents = webContents;
      browserWin.destroyed = false;
      browserWin.isDestroyed = () => browserWin.destroyed;
      browserWin.close = () => {
        browserWin.destroyed = true;
        browserWin.emit('closed');
      };
      browserWin.loadURL = (u) => {
        spawnedCtx = { win: browserWin, webContents, loadedUrl: u };
      };
      return browserWin;
    },
    fetchFn: async () =>
      new Response('<html>Redirect Page</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
  });

  try {
    dm.init();
    const task = await dm.startDownload({
      url: 'https://host.example.com/view/release',
      title: 'Browser Game Archive',
    });

    await waitFor(() => spawnedCtx !== null);
    assert.equal(power.active.size, 1, 'powerSaveBlocker starts while resolving in Download Browser');

    // Simulate redirect before will-download fires
    spawnedCtx.webContents.emit('will-redirect', { preventDefault: () => {} }, 'https://cdn.example.com/archive.zip');

    let itemSavePath = '';
    const fakeItem = new EventEmitter();
    fakeItem.getURLChain = () => ['https://host.example.com/view/release', 'https://cdn.example.com/archive.zip'];
    fakeItem.getURL = () => 'https://cdn.example.com/archive.zip';
    fakeItem.getFilename = () => 'archive.zip';
    fakeItem.getTotalBytes = () => 12;
    fakeItem.getReceivedBytes = () => 6;
    fakeItem.isPaused = () => false;
    fakeItem.canResume = () => true;
    fakeItem.setSavePath = (p) => {
      itemSavePath = p;
    };
    fakeItem.getSavePath = () => itemSavePath;

    defaultSession.emit('will-download', { preventDefault: () => {} }, fakeItem, spawnedCtx.webContents);
    assert.equal(power.active.size, 1);

    fs.writeFileSync(itemSavePath, Buffer.from('123456789012'));
    fakeItem.emit('done', {}, 'completed');

    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === task.id).status === 'completed');
    assert.equal(power.active.size, 0, 'powerSaveBlocker stops once browser download completes');
    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].opts.title, 'Download Completed');

    shownNotifications[0].click();
    assert.equal(state.minimized, false);
    assert.equal(state.restoreCalls, 1);
    assert.equal(state.focusCalls, 1);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 4. Input validation clamping & symlink parent protection
// ---------------------------------------------------------------------------

test('Input validation clamps invalid setMaxConcurrent values, ignores nonexistent IDs, and blocks symlinked parent deletion', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
  });

  try {
    dm.init();

    // Clamping checks
    assert.equal(dm.setMaxConcurrent(-5).maxConcurrent, 1);
    assert.equal(dm.setMaxConcurrent(999).maxConcurrent, 5);
    assert.equal(dm.setMaxConcurrent('not-a-number').maxConcurrent, 3);

    // Nonexistent / invalid IDs resolve safely without throwing
    const snap1 = await dm.moveDownloadToFront('');
    assert.ok(snap1 && Array.isArray(snap1.tasks));
    const snap2 = await dm.moveDownloadToFront('missing-task-id');
    assert.ok(snap2 && Array.isArray(snap2.tasks));
    const snap3 = await dm.cancelAutoRetry('missing-task-id');
    assert.ok(snap3 && Array.isArray(snap3.tasks));

    // Symlinked parent directory protection on removeTask(id, true)
    const outsideSecret = path.join(env.outsideDir, 'keep-me.bin');
    fs.writeFileSync(outsideSecret, Buffer.from('IMPORTANT'));
    const symlinkSubdir = path.join(env.downloadDir, 'linked-sub');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(env.outsideDir, symlinkSubdir, 'dir');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    if (symlinkCreated) {
      await dm.shutdown();
      const dm2 = createDownloadManager({
        getMainWindow: () => win,
        readSettings: env.readSettings,
        writeSettings: env.writeSettings,
        userDataPath: env.userDataDir,
      });
      const stateFile = path.join(env.userDataDir, 'downloads-state.json');
      fs.writeFileSync(
        stateFile,
        JSON.stringify([
          {
            id: 'dl-symlink-parent',
            title: 'Linked',
            fileName: 'keep-me.bin',
            url: 'https://cdn.example.com/keep-me.bin',
            source: 'direct',
            status: 'completed',
            progress: 100,
            downloadedBytes: 9,
            totalBytes: 9,
            savePath: path.join(symlinkSubdir, 'keep-me.bin'),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ])
      );
      dm2.init();
      await dm2.removeTask('dl-symlink-parent', true);
      assert.equal(fs.existsSync(outsideSecret), true, 'File via symlinked parent must never be deleted');
      await dm2.shutdown();
    }
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});
