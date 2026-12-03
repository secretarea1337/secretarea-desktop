import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  compareAppVersions,
  DEFAULT_LAUNCHER_SETTINGS,
  ensureCleanUpdateHistoryEpoch,
  getEffectivePerformanceConfig,
} from '../src/services/launcherSettings.ts';
import { createBackgroundUpdateScheduler } from '../src/services/desktopUpdater.ts';
import {
  buildNotificationFeed,
  MAX_NOTIFICATION_FEED_ITEMS,
  reconcileCatalogNotifications,
  seedNotificationBaselineIfEmpty,
} from '../src/services/notificationCenter.ts';
import {
  buildMergedReleaseHistory,
  classifyReleaseStatus,
} from '../src/data/releaseChangelog.ts';
import { ALL_SHEET_TABS, EMPTY_SHEET_CATALOG, resolveSheetRefItem } from '../src/utils/parsers.ts';
import type { GameItem, SheetCatalogData } from '../src/types.ts';

const require = createRequire(import.meta.url);
const {
  PERF_PRESETS,
  DEFAULT_DESKTOP_PERF_CONFIG,
} = require('../electron/performanceConfig.cjs');

test('Renderer launcherSettings presets and Balanced defaults match electron/performanceConfig.cjs exactly', () => {
  const defaultEffective = getEffectivePerformanceConfig(DEFAULT_LAUNCHER_SETTINGS);
  assert.equal(defaultEffective.mode, DEFAULT_DESKTOP_PERF_CONFIG.mode);
  assert.equal(
    defaultEffective.hardwarePollIntervalMs,
    DEFAULT_DESKTOP_PERF_CONFIG.hardwarePollIntervalMs
  );
  assert.equal(
    defaultEffective.downloadUiThrottleMs,
    DEFAULT_DESKTOP_PERF_CONFIG.downloadUiThrottleMs
  );
  assert.equal(defaultEffective.torrentActivePollMs, DEFAULT_DESKTOP_PERF_CONFIG.torrentActivePollMs);
  assert.equal(defaultEffective.torrentIdlePollMs, DEFAULT_DESKTOP_PERF_CONFIG.torrentIdlePollMs);
  assert.equal(
    defaultEffective.pauseBackgroundWhenMinimized,
    DEFAULT_DESKTOP_PERF_CONFIG.pauseBackgroundWhenMinimized
  );
  assert.equal(defaultEffective.reduceVisualEffects, DEFAULT_DESKTOP_PERF_CONFIG.reduceVisualEffects);
  assert.equal(
    defaultEffective.deferBackgroundChecks,
    DEFAULT_DESKTOP_PERF_CONFIG.deferBackgroundChecks
  );

  for (const mode of ['eco', 'balanced', 'performance'] as const) {
    const rendererCfg = getEffectivePerformanceConfig({
      performanceMode: mode,
      performanceAdvanced: {
        ...DEFAULT_LAUNCHER_SETTINGS.performanceAdvanced,
        reduceVisualEffects: mode === 'eco',
        deferBackgroundChecks: mode === 'eco',
      },
    });
    const electronPreset = PERF_PRESETS[mode];
    assert.equal(rendererCfg.hardwarePollIntervalMs, electronPreset.hardwarePollIntervalMs);
    assert.equal(rendererCfg.downloadUiThrottleMs, electronPreset.downloadUiThrottleMs);
    assert.equal(rendererCfg.torrentActivePollMs, electronPreset.torrentActivePollMs);
    assert.equal(rendererCfg.torrentIdlePollMs, electronPreset.torrentIdlePollMs);
    assert.equal(rendererCfg.reduceVisualEffects, electronPreset.reduceVisualEffects);
    assert.equal(rendererCfg.deferBackgroundChecks, electronPreset.deferBackgroundChecks);
  }
});

test('Background update scheduler skips when hidden, resumes on visibility restoration, and avoids duplicate timers', async () => {
  let hidden = true;
  let checks = 0;
  let listeners: Record<string, () => void> = {};
  let nextTimerId = 1;
  const timeouts = new Map<number, { cb: () => void; ms: number }>();
  const intervals = new Map<number, { cb: () => void; ms: number }>();

  const scheduler = createBackgroundUpdateScheduler({
    isHidden: () => hidden,
    pauseBackgroundWhenMinimized: true,
    startupDelayMs: 5000,
    intervalMs: 1800000,
    onCheck: async () => {
      checks += 1;
    },
    doc: {
      addEventListener: (ev, fn) => {
        listeners[ev] = fn;
      },
      removeEventListener: (ev) => {
        delete listeners[ev];
      },
    },
    timerApi: {
      setTimeout: (cb, ms) => {
        const id = nextTimerId++;
        timeouts.set(id, { cb, ms });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (id) => {
        timeouts.delete(id as unknown as number);
      },
      setInterval: (cb, ms) => {
        const id = nextTimerId++;
        intervals.set(id, { cb, ms });
        return id as unknown as ReturnType<typeof setInterval>;
      },
      clearInterval: (id) => {
        intervals.delete(id as unknown as number);
      },
    },
  });

  assert.equal(timeouts.size, 1);
  assert.equal(intervals.size, 1);
  assert.ok(listeners.visibilitychange);

  // Startup fires while minimized/hidden -> skipped and marked pending
  const startupEntry = Array.from(timeouts.values())[0];
  startupEntry.cb();
  assert.equal(checks, 0);
  assert.equal(scheduler.isPendingWhileHidden(), true);

  // Interval fires while minimized/hidden -> still skipped
  const intervalEntry = Array.from(intervals.values())[0];
  intervalEntry.cb();
  assert.equal(checks, 0);
  assert.equal(scheduler.isPendingWhileHidden(), true);

  // Restoring visibility triggers deferred check once
  hidden = false;
  listeners.visibilitychange();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(checks, 1);
  assert.equal(scheduler.isPendingWhileHidden(), false);

  // Visible interval tick executes normally
  intervalEntry.cb();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(checks, 2);

  // Disposing cleans up all timers & listeners cleanly
  scheduler.dispose();
  assert.equal(timeouts.size, 0);
  assert.equal(intervals.size, 0);
  assert.equal(listeners.visibilitychange, undefined);

  // Disposing prevents any late checks
  hidden = true;
  scheduler.handleVisibilityChange();
  assert.equal(checks, 2);
});

test('Background update scheduler allows background checks when pauseBackgroundWhenMinimized is disabled', async () => {
  let checks = 0;
  const intervals = new Map<number, () => void>();
  let nextId = 1;

  const scheduler = createBackgroundUpdateScheduler({
    isHidden: () => true,
    pauseBackgroundWhenMinimized: false,
    startupDelayMs: 5000,
    intervalMs: 1800000,
    onCheck: async () => {
      checks += 1;
    },
    doc: null,
    timerApi: {
      setTimeout: (cb) => {
        cb();
        return nextId++ as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: () => {},
      setInterval: (cb) => {
        const id = nextId++;
        intervals.set(id, cb);
        return id as unknown as ReturnType<typeof setInterval>;
      },
      clearInterval: (id) => {
        intervals.delete(id as unknown as number);
      },
    },
  });

  await new Promise((r) => setTimeout(r, 0));
  assert.equal(checks, 1);
  for (const cb of intervals.values()) cb();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(checks, 2);
  scheduler.dispose();
  assert.equal(intervals.size, 0);
});

test('EMPTY_SHEET_CATALOG and resolveSheetRefItem resolve catalog tokens without importing ExtrasView', () => {
  assert.deepEqual(Object.keys(EMPTY_SHEET_CATALOG), ALL_SHEET_TABS);
  const item = resolveSheetRefItem('g1', {
    ...EMPTY_SHEET_CATALOG,
    game: [
      {
        id: '1',
        tab: 'game',
        category: 'Games',
        name: 'Test Game',
        version: '1.0',
        repackSize: '10 GB',
        repackSizeMB: 10240,
        originalSize: '20 GB',
        genreList: [],
        genresRaw: '',
        languages: 'English',
        repackBy: '',
        coverImage: '',
        galleryImages: [],
        galleryVideos: [],
        description: '',
        parsedRequirements: { raw: '' },
        parsedSteps: [],
        mirrors: [],
        primaryMagnet: '',
        trailerUrl: '',
        embedTrailerUrl: '',
        isPinned: false,
        isFree: false,
        isNew: false,
        parsedTools: [],
        dateAdded: '',
        dateTimestamp: 0,
        rawFields: {},
      },
    ],
  });
  assert.equal(item?.name, 'Test Game');
  assert.equal(resolveSheetRefItem('invalid:99', EMPTY_SHEET_CATALOG), null);
});

test('buildNotificationFeed strictly returns only the 3 newest updates or newly added games', () => {
  const makeGame = (id: string, name: string, dateTimestamp: number, isNew = false): GameItem => ({
    id,
    tab: 'game',
    category: 'Games',
    name,
    version: 'v1.0',
    repackSize: '12 GB',
    repackSizeMB: 12288,
    originalSize: '24 GB',
    genreList: [],
    genresRaw: '',
    languages: 'English',
    repackBy: '',
    coverImage: '',
    galleryImages: [],
    galleryVideos: [],
    description: '',
    parsedRequirements: { raw: '' },
    parsedSteps: [],
    mirrors: [],
    primaryMagnet: '',
    trailerUrl: '',
    embedTrailerUrl: '',
    isPinned: false,
    isFree: false,
    isNew,
    parsedTools: [],
    dateAdded: '',
    dateTimestamp,
    rawFields: {},
  });

  const games = Array.from({ length: 20 }, (_, i) =>
    makeGame(String(i + 1), `Game ${i + 1}`, 1000 + i * 100, i >= 17)
  );
  const catalog = {
    ...EMPTY_SHEET_CATALOG,
    game: games,
    upcoming: [makeGame('u1', 'Upcoming 1', 999999)],
  };

  const feed = buildNotificationFeed(catalog, []);
  assert.equal(MAX_NOTIFICATION_FEED_ITEMS, 3);
  assert.equal(feed.length, 3);
  assert.deepEqual(
    feed.map((f) => f.title),
    ['Game 20', 'Game 19', 'Game 18']
  );

  // Live diff update takes priority and total count remains capped at 3
  const liveFeed = buildNotificationFeed(catalog, [
    {
      id: 'live:upd:game:5:10',
      importance: 'important',
      tab: 'game',
      kind: 'version_update',
      title: 'Game 5',
      subtitle: 'v2.0',
      timestamp: Date.now(),
      isLiveDiff: true,
    },
  ]);
  assert.equal(liveFeed.length, 3);
  assert.equal(liveFeed[0].title, 'Game 5');

  // Stale live events from removed/fallback rows never lock out newer Google Sheet additions
  const freshFeed = buildNotificationFeed(catalog, [
    {
      id: 'live:add:game:9999',
      importance: 'important',
      tab: 'game',
      kind: 'new_addition',
      title: 'Stale Old Snapshot Item',
      subtitle: 'v1.0',
      timestamp: 500,
      isLiveDiff: true,
    },
  ]);
  assert.deepEqual(
    freshFeed.map((f) => f.title),
    ['Game 20', 'Game 19', 'Game 18']
  );
});

test('reconcileCatalogNotifications ignores static fallback syncs and only records real live Google Sheet changes', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    const makeRow = (id: string, name: string, dateTimestamp: number): GameItem => ({
      id,
      tab: 'game',
      category: 'Games',
      name,
      version: 'v1.0',
      repackSize: '10 GB',
      repackSizeMB: 10240,
      originalSize: '20 GB',
      genreList: [],
      genresRaw: '',
      languages: 'English',
      repackBy: 'FitGirl',
      coverImage: '',
      galleryImages: [],
      galleryVideos: [],
      description: '',
      parsedRequirements: { raw: '' },
      parsedSteps: [],
      mirrors: [],
      primaryMagnet: '',
      trailerUrl: '',
      embedTrailerUrl: '',
      isPinned: false,
      isFree: false,
      isNew: false,
      parsedTools: [],
      dateAdded: new Date(dateTimestamp).toISOString(),
      dateTimestamp,
      rawFields: {},
    });

    const fallbackCatalog = {
      ...EMPTY_SHEET_CATALOG,
      game: [makeRow('1', 'Old Snapshot Game', 1700000000000)],
    };

    // Fallback load MUST NOT touch baseline or create diff events
    const fallbackRes = reconcileCatalogNotifications(fallbackCatalog, { isLiveSync: false });
    assert.equal(fallbackRes.newEvents.length, 0);
    assert.equal(store.has('secretarea_notif_baseline_v2'), false);

    // First live GAS sync initializes baseline cleanly without flooding diffs
    const liveCatalog1 = {
      ...EMPTY_SHEET_CATALOG,
      game: [
        makeRow('1', 'Old Snapshot Game', 1700000000000),
        makeRow('425', 'Phantom Blade Zero', 1795472192127),
      ],
    };
    const firstLive = reconcileCatalogNotifications(liveCatalog1, { isLiveSync: true });
    assert.equal(firstLive.newEvents.length, 0);
    assert.equal(store.has('secretarea_notif_baseline_v2'), true);

    // Next live GAS sync detects real newly added game cleanly
    const liveCatalog2 = {
      ...EMPTY_SHEET_CATALOG,
      game: [
        ...liveCatalog1.game,
        makeRow('426', 'Tokyo Xtreme Racer', 1795597192892),
      ],
    };
    const secondLive = reconcileCatalogNotifications(liveCatalog2, { isLiveSync: true });
    assert.equal(secondLive.newEvents.length, 1);
    assert.equal(secondLive.newEvents[0].title, 'Tokyo Xtreme Racer');

    const finalFeed = buildNotificationFeed(liveCatalog2, secondLive.allEvents);
    assert.equal(finalFeed[0].title, 'Tokyo Xtreme Racer');
    assert.equal(finalFeed[1].title, 'Phantom Blade Zero');
  } finally {
    if (prevStorage) {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
});

test('Notification Center surfaces the 3 newest additions or any field modifications across game, hypervisor, steamtools, ps5, architect, and extra', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    const makeItem = (
      tab: GameItem['tab'],
      id: string,
      name: string,
      overrides: Partial<GameItem> = {}
    ): GameItem => ({
      id,
      tab,
      category: tab,
      name,
      version: 'v1.0',
      repackSize: '5 GB',
      repackSizeMB: 5120,
      originalSize: '10 GB',
      genreList: [],
      genresRaw: '',
      languages: 'English',
      repackBy: 'SecretArea',
      coverImage: '',
      galleryImages: [],
      galleryVideos: [],
      description: 'Base description',
      parsedRequirements: { raw: '' },
      parsedSteps: [],
      mirrors: [{ label: 'Mirror 1', group: 'Direct Mirrors', url: 'https://example.com/a', isMagnet: false }],
      primaryMagnet: '',
      trailerUrl: '',
      embedTrailerUrl: '',
      isPinned: false,
      isFree: false,
      isNew: false,
      parsedTools: [],
      dateAdded: '2026-10-01',
      dateTimestamp: 1790812800000,
      rawFields: { mirror1: 'https://example.com/a' },
      ...overrides,
    });

    const initialCached: SheetCatalogData = {
      ...EMPTY_SHEET_CATALOG,
      game: [makeItem('game', '1', 'Shared Title')],
      hypervisor: [makeItem('hypervisor', '1', 'Shared Title')],
      steamtools: [makeItem('steamtools', '1', 'Steam Tool Helper')],
      ps5: [makeItem('ps5', '1', 'PS5 Exclusive')],
      architect: [makeItem('architect', '1', 'Optimizer Pack')],
      extra: [makeItem('extra', '1', '100% Save File', { dateTimestamp: 0, dateAdded: '' })],
    };

    // Seeding from cached_live enables diff detection immediately on first live sync
    seedNotificationBaselineIfEmpty(initialCached);
    assert.equal(store.has('secretarea_notif_baseline_v2'), true);

    // 1. Mirror-link edit in hypervisor (same title/version/size!), same-length version edit in steamtools, new addition in extra (no date)
    const liveSync1: SheetCatalogData = {
      ...initialCached,
      hypervisor: [
        makeItem('hypervisor', '1', 'Shared Title', {
          mirrors: [{ label: 'Mirror 1', group: 'Direct Mirrors', url: 'https://example.com/b', isMagnet: false }],
          rawFields: { mirror1: 'https://example.com/b' },
        }),
      ],
      steamtools: [
        makeItem('steamtools', '1', 'Steam Tool Helper', { version: 'v1.1' }),
      ],
      extra: [
        ...initialCached.extra,
        makeItem('extra', '2', 'New Boss Savegame', { dateTimestamp: 0, dateAdded: '' }),
      ],
    };

    const res1 = reconcileCatalogNotifications(liveSync1, { isLiveSync: true });
    assert.equal(res1.newEvents.length, 3);
    assert.deepEqual(
      res1.newEvents.map((e) => `${e.tab}:${e.kind}`).sort(),
      ['extra:new_addition', 'hypervisor:version_update', 'steamtools:version_update']
    );

    const feed1 = buildNotificationFeed(liveSync1, res1.allEvents);
    assert.equal(feed1.length, 3);
    assert.deepEqual(
      feed1.map((e) => e.tab).sort(),
      ['extra', 'hypervisor', 'steamtools']
    );

    // 2. Follow-up same-length version edit on steamtools + ps5/architect edits replace older items in top 3
    const liveSync2: SheetCatalogData = {
      ...liveSync1,
      steamtools: [
        makeItem('steamtools', '1', 'Steam Tool Helper', { version: 'v1.2' }),
      ],
      ps5: [
        makeItem('ps5', '1', 'PS5 Exclusive', { description: 'Updated PKG fix' }),
      ],
      architect: [
        ...liveSync1.architect,
        makeItem('architect', '2', 'Shader Cleaner', { dateTimestamp: 1700000000000 }),
      ],
    };

    const res2 = reconcileCatalogNotifications(liveSync2, { isLiveSync: true });
    assert.equal(res2.newEvents.length, 3);
    const feed2 = buildNotificationFeed(liveSync2, res2.allEvents);
    assert.equal(feed2.length, 3);
    assert.deepEqual(
      feed2.map((e) => e.tab).sort(),
      ['architect', 'ps5', 'steamtools']
    );
    const steamtoolsItem = feed2.find((e) => e.tab === 'steamtools');
    assert.equal(steamtoolsItem?.versionLabel, 'v1.2');
  } finally {
    if (prevStorage) {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
});

test('Update History starts cleanly at v1.0.0 without legacy versions and auto-cleans stale v1.0.15 markers', () => {
  assert.equal(compareAppVersions('1.0.15', '1.0.0'), 1);
  assert.equal(compareAppVersions('1.0.0', '1.0.15'), -1);
  assert.equal(compareAppVersions('1.0.0', '1.0.0'), 0);

  const history = buildMergedReleaseHistory({
    language: 'en',
    currentVersion: '1.0.0',
  });
  assert.equal(history.length, 1);
  assert.equal(history[0]?.version, '1.0.0');
  assert.match(history[0]?.releaseTitle || '', /v1\.0\.0/i);

  const downgradeStatus = classifyReleaseStatus({
    release: history[0]!,
    currentVersion: '1.0.15',
    latestPublishedVersion: '1.0.0',
    isDevMode: false,
    isUpdateAvailableOverride: true,
  });
  assert.equal(downgradeStatus.isUpdateAvailable, true);
  assert.equal(downgradeStatus.isPrevious, false);

  const sameVersionUpdateStatus = classifyReleaseStatus({
    release: history[0]!,
    currentVersion: '1.0.0',
    latestPublishedVersion: '1.0.0',
    isDevMode: false,
    isUpdateAvailableOverride: true,
  });
  assert.equal(sameVersionUpdateStatus.isInstalled, true);
  assert.equal(sameVersionUpdateStatus.isUpdateAvailable, true);

  // Simulate pre-reset v1.0.15 browser storage returning to v1.0.0
  const fakeStoreMap = new Map<string, string>([
    ['secretarea_last_seen_app_version_v1', '1.0.15'],
    ['secretarea_last_onboarded_version_v1', '1.0.15'],
    ['secretarea_release_history_cache_v1', 'stale'],
  ]);
  const mockStorage = {
    getItem: (k: string) => fakeStoreMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      fakeStoreMap.set(k, v);
    },
    removeItem: (k: string) => {
      fakeStoreMap.delete(k);
    },
  };
  const cleanup = ensureCleanUpdateHistoryEpoch('1.0.0', mockStorage);
  assert.equal(cleanup.cleaned, true);
  assert.equal(cleanup.previousVersion, '1.0.15');
  assert.equal(fakeStoreMap.get('secretarea_last_seen_app_version_v1'), undefined);
  assert.equal(fakeStoreMap.get('secretarea_last_onboarded_version_v1'), '1.0.0');
  assert.equal(fakeStoreMap.has('secretarea_release_history_cache_v1'), false);

  const futureHistory = buildMergedReleaseHistory({
    language: 'en',
    currentVersion: '1.0.99',
  });
  const futureEntry = futureHistory.find((r) => r.version === '1.0.99');
  assert.ok(futureEntry);
  assert.notEqual(
    futureEntry.items[0]?.title,
    'Hardware Monitor & Gaming Performance Center'
  );
});
