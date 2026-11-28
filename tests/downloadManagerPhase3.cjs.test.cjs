const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ReadableStream } = require('node:stream/web');

const { createDownloadManager } = require('../electron/downloadManager.cjs');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-dm-p3-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 1 };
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

// ---------------------------------------------------------------------------
// 1. Bulk Pause All, Resume All, Retry Failed, Move To Front Priority & PowerSaveBlocker
// ---------------------------------------------------------------------------

test('pauseAll, resumeAll, moveDownloadToFront priority, retryAllFailed, and powerSaveBlocker lifecycle', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const gates = new Map();
  const startedOrder = [];
  let blockerSeq = 10;
  const activeBlockers = new Set();
  const blockerStarts = [];
  const blockerStops = [];

  const powerSaveBlockerModule = {
    start: (type) => {
      const id = ++blockerSeq;
      activeBlockers.add(id);
      blockerStarts.push({ id, type });
      return id;
    },
    stop: (id) => {
      activeBlockers.delete(id);
      blockerStops.push(id);
    },
    isStarted: (id) => activeBlockers.has(id),
  };

  let failTransientOnce = true;
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    powerSaveBlockerModule,
    downloadRetryDelaysMs: [15],
    downloadMaxRetries: 0,
    fetchFn: async (url) => {
      const name = String(url).split('/').pop();
      startedOrder.push(name);
      if (name === 'always404.bin') {
        return new Response('Missing', { status: 404 });
      }
      if (name === 'failonce.bin' && failTransientOnce) {
        failTransientOnce = false;
        return new Response('Busy', { status: 503 });
      }
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('CHUNK1_'));
          gates.set(name, () => {
            try {
              controller.enqueue(Buffer.from('CHUNK2'));
              controller.close();
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(body, {
        status: 200,
        headers: {
          'content-length': '13',
          'accept-ranges': 'bytes',
        },
      });
    },
  });

  try {
    dm.init();
    assert.equal(activeBlockers.size, 0);

    // Queue 4 tasks with maxConcurrent = 1: f1 runs immediately, f2/f3/f4 queued
    const t1 = await dm.startDownload({ url: 'https://cdn.example.com/f1.bin', title: 'F1' });
    await new Promise((r) => setTimeout(r, 8));
    const t2 = await dm.startDownload({ url: 'https://cdn.example.com/f2.bin', title: 'F2' });
    await new Promise((r) => setTimeout(r, 8));
    const t3 = await dm.startDownload({ url: 'https://cdn.example.com/f3.bin', title: 'F3' });
    await new Promise((r) => setTimeout(r, 8));
    const t4 = await dm.startDownload({ url: 'https://cdn.example.com/f4.bin', title: 'F4' });

    await waitFor(() => gates.has('f1.bin'));
    assert.equal(blockerStarts.length, 1);
    assert.equal(blockerStarts[0].type, 'prevent-app-suspension');
    assert.equal(activeBlockers.size, 1);
    assert.equal(dm.getRuntimeStats().powerSaveBlockerActive, true);

    // Move t4 (last queued) to the front of FIFO queue BEFORE pausing or completing f1
    await dm.moveDownloadToFront(t4.id);

    // pauseAllDownloads pauses f1 AND queued f2/f3/f4 without promoting f4 prematurely!
    await dm.pauseAllDownloads();
    const afterPauseAll = dm.getSnapshot().tasks;
    for (const id of [t1.id, t2.id, t3.id, t4.id]) {
      assert.equal(afterPauseAll.find((x) => x.id === id).status, 'paused');
    }
    assert.equal(startedOrder.length, 1, 'Queued items must NOT start during pauseAllDownloads');
    assert.equal(activeBlockers.size, 0, 'powerSaveBlocker must stop when all downloads pause');
    assert.equal(dm.getRuntimeStats().powerSaveBlockerActive, false);

    // Re-queue and test prioritized resume: first resumed task restarts cleanly
    await dm.resumeAllDownloads();
    await waitFor(() => startedOrder.length >= 2);
    assert.equal(activeBlockers.size, 1);

    // Pause again (works even when resumed stream fell back to HTTP 200 temp mode)
    await dm.pauseAllDownloads();
    assert.equal(activeBlockers.size, 0);

    // Seed two failed tasks (permanent 404 + recoverable 503 with autoRetry=0) and verify retryAllFailed
    const tBad = await dm.startDownload({ url: 'https://cdn.example.com/always404.bin', title: 'Bad' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tBad.id).status === 'failed');
    const tRecover = await dm.startDownload({ url: 'https://cdn.example.com/failonce.bin', title: 'Recover' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tRecover.id).status === 'failed');
    assert.equal(activeBlockers.size, 0, 'powerSaveBlocker stops after failure');

    // Retry all failed: tBad fails again, tRecover streams and activates powerSaveBlocker
    await dm.retryAllFailedDownloads();
    await waitFor(() => gates.has('failonce.bin'));
    assert.equal(
      dm.getSnapshot().tasks.find((x) => x.id === tRecover.id).status,
      'downloading'
    );

    // Verify shutdown releases powerSaveBlocker even if downloads are running
    assert.equal(activeBlockers.size, 1);
    await dm.shutdown();
    assert.equal(activeBlockers.size, 0);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

test('moveDownloadToFront moves target queued download ahead of earlier queued entries', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const gates = new Map();
  const startedOrder = [];

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    fetchFn: async (url) => {
      const name = String(url).split('/').pop();
      startedOrder.push(name);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('A'));
          gates.set(name, () => {
            try {
              controller.enqueue(Buffer.from('B'));
              controller.close();
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(body, { status: 200, headers: { 'content-length': '2' } });
    },
  });

  try {
    dm.init();
    const t1 = await dm.startDownload({ url: 'https://cdn.example.com/q1.bin', title: 'Q1' });
    await waitFor(() => gates.has('q1.bin'));
    const t2 = await dm.startDownload({ url: 'https://cdn.example.com/q2.bin', title: 'Q2' });
    await new Promise((r) => setTimeout(r, 8));
    const t3 = await dm.startDownload({ url: 'https://cdn.example.com/q3.bin', title: 'Q3' });
    await new Promise((r) => setTimeout(r, 8));
    const t4 = await dm.startDownload({ url: 'https://cdn.example.com/q4.bin', title: 'Q4' });

    // Prioritize q4 over q2 & q3 while q1 is active
    await dm.moveDownloadToFront(t4.id);
    gates.get('q1.bin')();

    await waitFor(() => gates.has('q4.bin'));
    assert.deepEqual(startedOrder, ['q1.bin', 'q4.bin']);

    // Finish remaining cleanly
    gates.get('q4.bin')();
    await waitFor(() => gates.has('q2.bin'));
    gates.get('q2.bin')();
    await waitFor(() => gates.has('q3.bin'));
    gates.get('q3.bin')();
    await waitFor(() => dm.getSnapshot().tasks.every((x) => x.status === 'completed'));
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 2. Native Desktop Notifications When Window Hidden/Minimized/Unfocused
// ---------------------------------------------------------------------------

test('Native desktop notifications trigger when mainWindow is minimized/hidden, focus window on click, and stay quiet when focused', async () => {
  const env = makeTempEnv();
  const { win, state } = makeFakeMainWindow({ visible: true, minimized: false, focused: true });
  const shownNotifications = [];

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
    triggerClick() {
      this.listeners.click?.();
    }
  }

  let failAttempt = 0;
  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    notificationModule: FakeNotification,
    downloadRetryDelaysMs: [15],
    downloadMaxRetries: 1,
    fetchFn: async (url) => {
      if (String(url).includes('transient-fail')) {
        failAttempt += 1;
        if (failAttempt === 1) {
          return new Response('Temporary 503', { status: 503 });
        }
        return new Response(Buffer.from('OKAY'), { status: 200, headers: { 'content-length': '4' } });
      }
      if (String(url).includes('perm-404')) {
        return new Response('Missing', { status: 404 });
      }
      return new Response(Buffer.from('DONE_BODY'), { status: 200, headers: { 'content-length': '9' } });
    },
  });

  try {
    dm.init();

    // 1. Visible & focused -> NO native OS notification
    const tFocused = await dm.startDownload({ url: 'https://cdn.example.com/focused.bin', title: 'Focused File' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tFocused.id).status === 'completed');
    assert.equal(shownNotifications.length, 0);

    // 2. Minimized -> fires completion notification, and click restores + focuses main window
    state.minimized = true;
    state.focused = false;
    const tBg = await dm.startDownload({ url: 'https://cdn.example.com/bg.bin', title: 'Background File' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tBg.id).status === 'completed');
    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].opts.title, 'Download Completed');
    assert.ok(shownNotifications[0].opts.body.includes('Background File'));
    shownNotifications[0].triggerClick();
    assert.equal(state.minimized, false);
    assert.equal(state.restoreCalls, 1);
    assert.equal(state.focusCalls, 1);

    // 3. Intermediate auto-retry failure (when backgrounded) must NOT fire failure notification;
    //    only completion or permanent failure fires!
    state.visible = false;
    state.focused = false;
    const tRetry = await dm.startDownload({ url: 'https://cdn.example.com/transient-fail.bin', title: 'Retried File' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tRetry.id).status === 'completed');
    assert.equal(shownNotifications.length, 2);
    assert.equal(shownNotifications[1].opts.title, 'Download Completed');

    // 4. Permanent HTTP 404 while hidden -> fires Download Failed notification
    const tPermFail = await dm.startDownload({ url: 'https://cdn.example.com/perm-404.bin', title: 'Broken Link' });
    await waitFor(() => dm.getSnapshot().tasks.find((x) => x.id === tPermFail.id).status === 'failed');
    assert.equal(shownNotifications.length, 3);
    assert.equal(shownNotifications[2].opts.title, 'Download Failed');
    assert.ok(shownNotifications[2].opts.body.includes('Broken Link'));
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});
