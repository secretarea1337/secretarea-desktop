import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeActiveTransferSpeeds,
  getDownloadSpeedActivitySnapshot,
  MAX_HISTORY_SAMPLES,
  recordSpeedActivitySample,
  resetDownloadSpeedActivityForTest,
  setSpeedActivityCollapsed,
  setSpeedActivityLines,
  setSpeedActivityPeriod,
  subscribeDownloadSpeedActivity,
} from '../src/services/downloadSpeedActivity.ts';
import {
  dismissDownloadAlert,
  getUnreadDownloadAlertsCount,
  loadDownloadAlerts,
  markAllDownloadAlertsRead,
  markDownloadAlertRead,
  reconcileDownloadNotifications,
  saveDownloadAlerts,
  scrubNotificationText,
} from '../src/services/downloadNotifications.ts';
import {
  computeDownloadStatistics,
  filterDownloadHistory,
  formatDurationMs,
  paginateDownloadHistory,
  syncWebFallbackHistoryFromTasks,
} from '../src/services/downloadHistory.ts';
import {
  DEFAULT_LAUNCHER_SETTINGS,
  loadLauncherSettings,
} from '../src/services/launcherSettings.ts';
import type { DownloadHistoryRecord, DownloadTask } from '../src/types.ts';

function makeTask(overrides: Partial<DownloadTask> = {}): DownloadTask {
  const now = 1_750_000_000_000;
  return {
    id: 'task-1',
    title: 'Sample Game',
    fileName: 'sample.iso',
    url: 'https://cdn.example.com/sample.iso',
    source: 'direct',
    engine: 'primary',
    channelGroup: 'Direct',
    status: 'downloading',
    progress: 25,
    downloadedBytes: 250,
    totalBytes: 1000,
    speedBytesPerSec: 1_000_000,
    uploadSpeedBytesPerSec: 0,
    etaSeconds: 10,
    savePath: '',
    canPauseResume: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('Phase 1: downloadSpeedActivity persists samples and preferences across subscriber unmount/remount cycles and bounds at 3600 samples', () => {
  resetDownloadSpeedActivityForTest();

  let subscriberCalls = 0;
  const unsub1 = subscribeDownloadSpeedActivity(() => {
    subscriberCalls += 1;
  });

  setSpeedActivityPeriod('30m');
  setSpeedActivityCollapsed(true);
  setSpeedActivityLines({ showDownloadLine: true, showUploadLine: false });

  recordSpeedActivitySample([makeTask({ speedBytesPerSec: 4_500_000 })], 1000);
  recordSpeedActivitySample([makeTask({ speedBytesPerSec: 6_200_000 })], 2000);
  // Simulate navigating away from DownloadsView (unmounts component subscriber)
  unsub1();

  // App-level sampler keeps feeding samples while user browses Store/Settings
  recordSpeedActivitySample([makeTask({ speedBytesPerSec: 8_000_000 })], 3000);

  // Returning to DownloadsView re-subscribes and sees all previous samples + prefs immediately
  const unsub2 = subscribeDownloadSpeedActivity(() => {
    subscriberCalls += 1;
  });
  const snap = getDownloadSpeedActivitySnapshot();
  assert.equal(snap.samples.length, 3);
  assert.equal(snap.samples[2].downloadSpeed, 8_000_000);
  assert.equal(snap.period, '30m');
  assert.equal(snap.isCollapsed, true);
  assert.equal(snap.showUploadLine, false);
  assert.ok(subscriberCalls >= 1);
  unsub2();

  // Verify bounded sample memory at MAX_HISTORY_SAMPLES (3600)
  for (let i = 0; i < MAX_HISTORY_SAMPLES + 50; i += 1) {
    recordSpeedActivitySample(
      [makeTask({ speedBytesPerSec: 1000 + i })],
      10_000 + i * 1000
    );
  }
  const boundedSnap = getDownloadSpeedActivitySnapshot();
  assert.equal(boundedSnap.samples.length, MAX_HISTORY_SAMPLES);

  resetDownloadSpeedActivityForTest();
});

test('Phase 2B: computeActiveTransferSpeeds excludes resolving, queued, paused, failed DL and paused qBittorrent UL', () => {
  const speeds = computeActiveTransferSpeeds([
    makeTask({ id: 'dl-active', status: 'downloading', speedBytesPerSec: 2_500_000 }),
    makeTask({ id: 'dl-resolving', status: 'resolving', speedBytesPerSec: 9_999_999 }),
    makeTask({ id: 'dl-queued', status: 'queued', speedBytesPerSec: 9_999_999 }),
    makeTask({ id: 'dl-paused', status: 'paused', speedBytesPerSec: 9_999_999 }),
    makeTask({
      id: 'qbit-seeding',
      source: 'qbittorrent',
      engine: 'qbittorrent',
      status: 'completed',
      speedBytesPerSec: 0,
      uploadSpeedBytesPerSec: 750_000,
      torrentStateRaw: 'uploading',
    }),
    makeTask({
      id: 'qbit-paused-up',
      source: 'qbittorrent',
      engine: 'qbittorrent',
      status: 'completed',
      speedBytesPerSec: 0,
      uploadSpeedBytesPerSec: 5_000_000,
      torrentStateRaw: 'pausedUP',
    }),
  ]);

  assert.equal(speeds.downloadSpeed, 2_500_000);
  assert.equal(speeds.uploadSpeed, 750_000);
  assert.equal(speeds.activeTransfersCount, 1);
});

test('Phase 3: Smart Download Notifications handle seeding, lifecycle transitions, deduplication, secret scrubbing, and mute toggle', () => {
  assert.equal(
    scrubNotificationText(
      'https://user:secretpass@cdn.example.com/file.bin?token=abc123&sig=xyz Bearer MySecretToken123'
    ),
    'https://[redacted]@cdn.example.com/file.bin Bearer [redacted]'
  );

  // Backward-compatible launcherSettings default for downloadNotificationsEnabled
  const mapStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mapStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mapStore.set(k, v);
    },
  };
  assert.equal(DEFAULT_LAUNCHER_SETTINGS.downloadNotificationsEnabled, true);
  assert.equal(loadLauncherSettings(mockStorage).downloadNotificationsEnabled, true);

  const initialCompleted = makeTask({
    id: 'old-done',
    status: 'completed',
    completedAt: 1000,
  });
  const activeTask = makeTask({
    id: 'active-1',
    title: 'Cyber Game https://cdn.example.com/game.zip?token=topsecret',
    status: 'downloading',
  });

  // 1. Initial seed MUST NOT alert on pre-existing completed tasks
  const step1 = reconcileDownloadNotifications({
    seeded: false,
    prevTasks: [],
    nextTasks: [initialCompleted, activeTask],
    prevQbitState: 'connecting',
    nextQbitState: 'connecting',
    torrentEnabled: true,
    existingAlerts: [],
    notificationsEnabled: true,
    now: 2000,
  });
  assert.equal(step1.seeded, true);
  assert.equal(step1.addedCount, 0);

  // 2. Completion transition produces scrubbed completion alert with file action
  const doneActive = makeTask({
    ...activeTask,
    status: 'completed',
    savePath: 'C:\\Downloads\\game.zip',
    completedAt: 3000,
  });
  const step2 = reconcileDownloadNotifications({
    seeded: true,
    prevTasks: [initialCompleted, activeTask],
    nextTasks: [initialCompleted, doneActive],
    prevQbitState: 'connecting',
    nextQbitState: 'connected',
    torrentEnabled: true,
    existingAlerts: step1.alerts,
    notificationsEnabled: true,
    now: 3000,
  });
  assert.equal(step2.addedCount, 1);
  assert.equal(step2.alerts[0].kind, 'completed');
  assert.equal(step2.alerts[0].hasFileAction, true);
  assert.ok(!step2.alerts[0].title.includes('topsecret'));

  // 3. Repeated poll with same completed state does NOT duplicate alert
  const step3 = reconcileDownloadNotifications({
    seeded: true,
    prevTasks: [initialCompleted, doneActive],
    nextTasks: [initialCompleted, doneActive],
    prevQbitState: 'connected',
    nextQbitState: 'connected',
    torrentEnabled: true,
    existingAlerts: step2.alerts,
    notificationsEnabled: true,
    now: 4000,
  });
  assert.equal(step3.addedCount, 0);

  // 4. Failure interruption & qBittorrent auth_required transition
  const dl2 = makeTask({ id: 'dl-2', status: 'downloading' });
  const dl2Failed = makeTask({
    id: 'dl-2',
    status: 'failed',
    error: 'Connection lost offline with Bearer SECRET_TOKEN_999',
    updatedAt: 5000,
  });
  const step4 = reconcileDownloadNotifications({
    seeded: true,
    prevTasks: [dl2],
    nextTasks: [dl2Failed],
    prevQbitState: 'connected',
    nextQbitState: 'auth_required',
    torrentEnabled: true,
    existingAlerts: step3.alerts,
    notificationsEnabled: true,
    now: 5000,
  });
  assert.equal(step4.addedCount, 2);
  assert.ok(step4.alerts.some((a) => a.kind === 'interrupted' && !a.errorSummary?.includes('SECRET_TOKEN_999')));
  assert.ok(step4.alerts.some((a) => a.kind === 'attention' && a.engine === 'qbittorrent'));

  // 5. Muted alerts add zero new entries
  const step5Muted = reconcileDownloadNotifications({
    seeded: true,
    prevTasks: [makeTask({ id: 'dl-3', status: 'downloading' })],
    nextTasks: [makeTask({ id: 'dl-3', status: 'completed', completedAt: 6000 })],
    prevQbitState: 'connected',
    nextQbitState: 'webui_disabled',
    torrentEnabled: true,
    existingAlerts: step4.alerts,
    notificationsEnabled: false,
    now: 6000,
  });
  assert.equal(step5Muted.addedCount, 0);

  // Unread / read / dismiss / persistence round-trip
  assert.equal(getUnreadDownloadAlertsCount(step4.alerts), 3);
  const oneRead = markDownloadAlertRead(step4.alerts, step4.alerts[0].id);
  assert.equal(getUnreadDownloadAlertsCount(oneRead), 2);
  const dismissed = dismissDownloadAlert(oneRead, oneRead[0].id);
  assert.equal(dismissed.length, 2);
  const allRead = markAllDownloadAlertsRead(dismissed);
  assert.equal(getUnreadDownloadAlertsCount(allRead), 0);
  saveDownloadAlerts(allRead, mockStorage);
  assert.equal(loadDownloadAlerts(mockStorage).length, 2);
});

test('Phase 4: downloadHistory computes honest statistics, engine breakdown, filtering, pagination, and duration formatting', () => {
  const now = new Date(2026, 5, 10, 14, 0, 0).getTime();
  const records: DownloadHistoryRecord[] = [
    {
      id: 'h1',
      taskId: 't1',
      title: 'Title Alpha',
      fileName: 'alpha.zip',
      source: 'direct',
      engine: 'primary',
      channelGroup: 'Direct',
      status: 'completed',
      totalBytes: 10_000_000,
      downloadedBytes: 10_000_000,
      averageSpeedBytesPerSec: 2_000_000,
      durationMs: 5000,
      destinationFolder: null,
      savePath: null,
      fileAvailable: false,
      errorSummary: null,
      startedAt: now - 5000,
      completedAt: now - 1000,
      createdAt: now - 1000,
    },
    {
      id: 'h2',
      taskId: 't2',
      title: 'Title Beta',
      fileName: 'beta.iso',
      source: 'ftp',
      engine: 'aria2',
      channelGroup: 'FTP',
      status: 'completed',
      totalBytes: 20_000_000,
      downloadedBytes: 20_000_000,
      averageSpeedBytesPerSec: null,
      durationMs: null, // missing duration must not crash or invent speed
      destinationFolder: null,
      savePath: null,
      fileAvailable: false,
      errorSummary: null,
      startedAt: now - 86400_000,
      completedAt: now - 86400_000,
      createdAt: now - 86400_000,
    },
    {
      id: 'h3',
      taskId: 't3',
      title: 'Title Gamma',
      fileName: 'gamma.rar',
      source: 'mega',
      engine: 'mega',
      channelGroup: 'MEGA',
      status: 'failed',
      totalBytes: 5_000_000,
      downloadedBytes: 1_000_000,
      averageSpeedBytesPerSec: null,
      durationMs: 2000,
      destinationFolder: null,
      savePath: null,
      fileAvailable: false,
      errorSummary: 'Checksum error',
      startedAt: now - 10000,
      completedAt: now - 8000,
      createdAt: now - 8000,
    },
  ];

  const stats = computeDownloadStatistics(records, now, 'en');
  assert.equal(stats.totalDownloads, 3);
  assert.equal(stats.completedCount, 2);
  assert.equal(stats.failedCount, 1);
  assert.equal(stats.cancelledCount, 0);
  assert.equal(stats.totalCompletedBytes, 30_000_000);
  // Weighted average only averages records with valid duration >= 500ms & bytes > 0 (h1 only: 10MB / 5s = 2MB/s)
  assert.equal(stats.overallAverageSpeedBytesPerSec, 2_000_000);
  assert.equal(stats.recentDailyActivity.length, 7);
  assert.equal(stats.byEngine.find((e) => e.engine === 'aria2')?.completedCount, 1);

  assert.equal(filterDownloadHistory(records, { search: 'beta' }).length, 1);
  assert.equal(filterDownloadHistory(records, { status: 'failed' }).length, 1);
  assert.equal(filterDownloadHistory(records, { engine: 'aria2' }).length, 1);

  const paged = paginateDownloadHistory(records, 1, 2);
  assert.equal(paged.totalPages, 2);
  assert.equal(paged.items.length, 2);

  assert.equal(formatDurationMs(null, 'N/A'), 'N/A');
  assert.equal(formatDurationMs(400, 'N/A'), '<1s');
  assert.equal(formatDurationMs(65_000, 'N/A'), '1m 5s');

  // Web fallback sync deduplicates cleanly
  const synced = syncWebFallbackHistoryFromTasks(
    [
      makeTask({
        id: 'web-t1',
        status: 'completed',
        totalBytes: 1000,
        downloadedBytes: 1000,
        activeTransferMs: 2000,
        completedAt: now,
      }),
    ],
    []
  );
  assert.equal(synced.length, 1);
  assert.equal(synced[0].averageSpeedBytesPerSec, 500);
  const syncedAgain = syncWebFallbackHistoryFromTasks(
    [
      makeTask({
        id: 'web-t1',
        status: 'completed',
        totalBytes: 1000,
        downloadedBytes: 1000,
        activeTransferMs: 2000,
        completedAt: now,
      }),
    ],
    synced
  );
  assert.equal(syncedAgain.length, 1);
});
