const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

const overlayFileUrl = pathToFileURL(
  path.resolve(__dirname, '../electron/overlay/overlay.html')
).href;

const {
  OVERLAY_METRIC_IDS,
  OVERLAY_THEMES,
  createDefaultOverlayConfig,
  normalizeOverlayConfig,
  resolveOverlayDisplayBounds,
  getOverlayPlatformCompatibility,
} = require('../electron/overlay/overlayConfig.cjs');
const {
  KNOWN_GAME_CATALOG,
  parseWindowsTasklistCsv,
  parseWindowsTasklistDetailedCsv,
  parseMacPsOutput,
  listLinuxProcProcesses,
  matchRunningProcesses,
} = require('../electron/overlay/processDetector.cjs');
const {
  computeFpsStatsFromFrametimes,
  parseExternalTelemetryTail,
  createFpsProbe,
} = require('../electron/overlay/fpsProbe.cjs');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const {
  createOverlayManager,
  buildOverlayTelemetryPacket,
  buildOverlayMetricStates,
} = require('../electron/overlay/overlayManager.cjs');
const {
  isAllowedHttpsProviderUrl,
  parseWindowsWhoamiGroups,
  extractPresentMonSessionError,
  parsePresentMonPermissionError,
  parseMangoHudConfigOutputFolder,
  selectPresentMonReleaseAsset,
  createTelemetryProviderManager,
} = require('../electron/overlay/telemetryProviderManager.cjs');

test('overlayConfig normalizes values, clamps bounds, preserves metric list, and deduplicates profile IDs', () => {
  const normalized = normalizeOverlayConfig({
    enabled: true,
    visible: false,
    monitoringPaused: true,
    activeProfileId: 'dup-id',
    profiles: [
      {
        id: 'dup-id',
        name: 'First',
        metrics: [{ id: 'fps', enabled: true, order: 5, showGraph: true, warningThreshold: 99999 }],
        visual: {
          theme: 'unknown_theme',
          opacity: 2,
          blurIntensity: 99,
          fontSize: 40,
          borderRadius: -5,
          borderWidth: 12,
          padding: 1,
          rowGap: 50,
          backgroundColor: 'javascript:alert(1)',
        },
        position: {
          anchor: 'bottom-right',
          uiScale: 4.0,
          x: -99999,
          y: 99999,
        },
      },
      {
        id: 'dup-id',
        name: 'Second',
      },
    ],
    behavior: {
      mode: 'in-game',
      updateIntervalMs: 50,
      gameWatchIntervalMs: 100,
      autoHideApps: ['obs64.exe', 'OBS64.EXE', '/usr/bin/discord'],
      perGameRules: [
        { processName: 'C:\\Games\\Cyberpunk2077.exe', gameTitle: 'CP2077', action: 'use-profile', profileId: 'dup-id' },
        { processName: 'cyberpunk2077.exe', gameTitle: 'Duplicate Should Skip', action: 'hide' },
      ],
      hotkeys: {
        toggleVisibility: 'invalid key with spaces!!',
      },
    },
  });

  assert.equal(normalized.enabled, true);
  assert.equal(normalized.visible, false);
  assert.equal(normalized.monitoringPaused, true);
  assert.equal(normalized.profiles.length, 2);
  assert.notEqual(normalized.profiles[0].id, normalized.profiles[1].id);

  const p0 = normalized.profiles[0];
  assert.equal(p0.metrics.length, OVERLAY_METRIC_IDS.length);
  assert.equal(p0.visual.theme, 'glass');
  assert.equal(p0.visual.opacity, 15);
  assert.equal(p0.visual.blurIntensity, 32);
  assert.equal(p0.visual.fontSize, 22);
  assert.equal(p0.visual.borderRadius, 0);
  assert.equal(p0.visual.borderWidth, 4);
  assert.equal(p0.visual.padding, 4);
  assert.equal(p0.visual.rowGap, 16);
  assert.equal(p0.visual.backgroundColor, OVERLAY_THEMES.glass.backgroundColor);
  assert.equal(p0.position.uiScale, 1.5);
  assert.equal(p0.position.x, -8000);
  assert.equal(p0.position.y, 16000);

  assert.equal(normalized.behavior.mode, 'in-game');
  assert.equal(normalized.behavior.showOnlyWhenGameRunning, true);
  assert.equal(normalized.behavior.showOnDesktopWithoutGames, false);
  assert.equal(normalized.behavior.updateIntervalMs, 500);
  assert.equal(normalized.behavior.gameWatchIntervalMs, 1500);
  assert.deepEqual(normalized.behavior.autoHideApps, ['obs64.exe', 'discord']);
  assert.equal(normalized.behavior.perGameRules.length, 1);
  assert.equal(normalized.behavior.perGameRules[0].processName, 'cyberpunk2077.exe');
  assert.equal(normalized.behavior.hotkeys.toggleVisibility, 'CommandOrControl+Shift+O');
});

test('resolveOverlayDisplayBounds handles multi-monitor anchors, custom clamping, and DPI scaling', () => {
  const displays = [
    {
      id: '10',
      isPrimary: true,
      scaleFactor: 1.5,
      bounds: { x: 0, y: 0, width: 2560, height: 1440 },
      workArea: { x: 0, y: 0, width: 2560, height: 1392 },
    },
    {
      id: '20',
      isPrimary: false,
      scaleFactor: 2,
      bounds: { x: 2560, y: 0, width: 1920, height: 1080 },
      workArea: { x: 2560, y: 40, width: 1920, height: 1040 },
    },
  ];

  const topRightSecondary = resolveOverlayDisplayBounds({
    displays,
    primaryDisplay: displays[0],
    position: {
      anchor: 'top-right',
      displayId: '20',
      respectDpiScaling: true,
      uiScale: 1.25,
    },
    overlayWidth: 240,
    overlayHeight: 160,
  });

  assert.equal(topRightSecondary.displayId, '20');
  assert.equal(topRightSecondary.scaleFactor, 2);
  assert.equal(topRightSecondary.width, 300);
  assert.equal(topRightSecondary.height, 200);
  assert.equal(topRightSecondary.x, 2560 + 1920 - 300 - 16);
  assert.equal(topRightSecondary.y, 40 + 16);

  const clampedCustom = resolveOverlayDisplayBounds({
    displays,
    primaryDisplay: displays[0],
    position: {
      anchor: 'custom',
      x: 5000,
      y: 5000,
      displayId: 'primary',
      respectDpiScaling: false,
      uiScale: 1,
    },
    overlayWidth: 260,
    overlayHeight: 200,
  });

  assert.equal(clampedCustom.scaleFactor, 1);
  assert.equal(clampedCustom.x, 2560 - 260);
  assert.equal(clampedCustom.y, 1392 - 200);
});

test('getOverlayPlatformCompatibility enforces Windows-only overlay support and reports unsupported on Linux/macOS', () => {
  const win = getOverlayPlatformCompatibility('win32', {});
  assert.equal(win.displayServer, 'dwm');
  assert.equal(win.supportsDesktopOverlay, true);
  assert.equal(win.supportsInGameBorderless, true);
  assert.equal(win.supportsClickThrough, true);
  assert.equal(win.supportsGlobalHotkeys, true);
  assert.equal(win.supportsPositioning, true);
  assert.equal(win.supportsInGameExclusiveFullscreen, false);

  const linuxX11 = getOverlayPlatformCompatibility('linux', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' });
  assert.equal(linuxX11.displayServer, 'x11');
  assert.equal(linuxX11.supportsDesktopOverlay, false);
  assert.equal(linuxX11.supportsClickThrough, false);
  assert.equal(linuxX11.supportsGlobalHotkeys, false);
  assert.equal(linuxX11.supportsPositioning, false);
  assert.equal(linuxX11.fpsMethod, 'unavailable');

  const linuxWayland = getOverlayPlatformCompatibility('linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' });
  assert.equal(linuxWayland.displayServer, 'wayland');
  assert.equal(linuxWayland.supportsDesktopOverlay, false);
  assert.equal(linuxWayland.fpsMethod, 'unavailable');

  const mac = getOverlayPlatformCompatibility('darwin', {});
  assert.equal(mac.displayServer, 'quartz');
  assert.equal(mac.supportsDesktopOverlay, false);
  assert.equal(mac.supportsInGameExclusiveFullscreen, false);
  assert.equal(mac.fpsMethod, 'unavailable');
});

test('processDetector parses Windows/macOS lists, reads Linux /proc without spawning, and prioritizes rules cleanly', async () => {
  const winProcs = parseWindowsTasklistCsv(
    '"System Idle Process","0","Services","0","8 K"\n"Cyberpunk2077.exe","4120","Console","1","2,100,000 K"\n"obs64.exe","980","Console","1","120,000 K"\n'
  );
  assert.deepEqual(winProcs, [
    { pid: 4120, name: 'cyberpunk2077.exe' },
    { pid: 980, name: 'obs64.exe' },
  ]);

  const macProcs = parseMacPsOutput(
    '  101 /System/Library/CoreServices/Finder.app/Contents/MacOS/Finder\n  555 /Applications/Factorio.app/Contents/MacOS/factorio\n'
  );
  assert.deepEqual(macProcs, [
    { pid: 101, name: 'finder' },
    { pid: 555, name: 'factorio' },
  ]);

  const fakeProc = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-proc-'));
  try {
    fs.mkdirSync(path.join(fakeProc, '123'));
    fs.writeFileSync(path.join(fakeProc, '123', 'comm'), 'cs2\n', 'utf8');
    fs.mkdirSync(path.join(fakeProc, 'not-a-pid'));
    const linuxProcs = await listLinuxProcProcesses(fakeProc);
    assert.deepEqual(linuxProcs, [{ pid: 123, name: 'cs2' }]);

    const matchAutoHide = matchRunningProcesses({
      processes: [{ pid: 10, name: 'cs2' }, { pid: 20, name: 'obs64.exe' }],
      perGameRules: [
        { id: 'r1', processName: 'cs2', gameTitle: 'CS2 Custom', action: 'use-profile', profileId: 'minimal-bar', enabled: true },
      ],
      autoHideApps: ['obs64.exe'],
      knownGames: KNOWN_GAME_CATALOG,
    });
    assert.equal(matchAutoHide.autoHideApp?.processName, 'obs64.exe');
    assert.equal(matchAutoHide.activeGame?.source, 'user_rule');
    assert.equal(matchAutoHide.activeGame?.profileId, 'minimal-bar');

    const disabledRuleFallback = matchRunningProcesses({
      processes: [{ pid: 10, name: 'cs2' }],
      perGameRules: [
        { id: 'r1', processName: 'cs2', gameTitle: 'Disabled', action: 'hide', enabled: false },
      ],
      knownGames: KNOWN_GAME_CATALOG,
    });
    assert.equal(disabledRuleFallback.activeGame?.source, 'catalog');
    assert.equal(disabledRuleFallback.activeGame?.action, 'show');
  } finally {
    fs.rmSync(fakeProc, { recursive: true, force: true });
  }
});

test('fpsProbe computes real FPS / 1% low stats, parses PresentMon/MangoHud/NDJSON, and rejects stale/missing files', async () => {
  const frameStats = computeFpsStatsFromFrametimes([
    ...Array(99).fill(10), // 100 FPS
    50, // slowest 1% frame = 20 FPS
  ]);
  assert.equal(frameStats.fps, 20);
  assert.equal(frameStats.fpsAvg, 96);
  assert.equal(frameStats.fpsMax, 100);
  assert.equal(frameStats.fpsMin, 20);
  assert.equal(frameStats.fps1Low, 20);
  assert.equal(frameStats.fps01Low, 20);
  assert.ok(Array.isArray(frameStats.frametimes) && frameStats.frametimes.length > 0);

  const ndjson = parseExternalTelemetryTail('{"fps":144,"frametimeMs":6.9,"fpsAvg":138,"fps1Low":102}\n');
  assert.deepEqual(ndjson, {
    fps: 144,
    frametimeMs: 6.9,
    fpsAvg: 138,
    fps1Low: 102,
    appName: null,
  });

  const presentMon = parseExternalTelemetryTail(
    'Application,ProcessID,MsBetweenPresents\nGame.exe,100,8.0\nGame.exe,100,8.0\nGame.exe,100,10.0\n'
  );
  assert.equal(presentMon?.fps, 100);
  assert.equal(presentMon?.frametimeMs, 10);
  assert.ok(presentMon && presentMon.fpsAvg >= 110);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-fps-'));
  try {
    const csvPath = path.join(tmpDir, 'presentmon.csv');
    fs.writeFileSync(
      csvPath,
      'Application,MsBetweenPresents\nGame.exe,8.33\nGame.exe,8.33\n',
      'utf8'
    );
    const probe = createFpsProbe({ staleAfterMs: 4000 });

    const missing = await probe.sample({ fpsSourceMode: 'auto', fpsTelemetryPath: '', platform: 'win32' });
    assert.equal(missing.available, false);
    assert.equal(missing.fps, null);

    const disabled = await probe.sample({ fpsSourceMode: 'disabled', fpsTelemetryPath: csvPath });
    assert.equal(disabled.available, false);

    const live = await probe.sample({
      fpsSourceMode: 'custom_file',
      fpsTelemetryPath: csvPath,
      now: fs.statSync(csvPath).mtimeMs + 100,
    });
    assert.equal(live.available, true);
    assert.equal(live.fps, 120);
    assert.equal(live.frametimeMs, 8.3);

    const stale = await probe.sample({
      fpsSourceMode: 'custom_file',
      fpsTelemetryPath: csvPath,
      now: fs.statSync(csvPath).mtimeMs + 10000,
    });
    assert.equal(stale.available, false);
    assert.equal(stale.fps, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function createMockOverlayHarness({
  initialProcesses = [],
  platform = 'win32',
  env = {},
} = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-ov-mgr-'));
  let runningProcs = initialProcesses;
  let hwActive = false;
  let hwIntervalMs = 1500;
  let hwStartCount = 0;
  let hwStopCount = 0;
  let traySyncs = 0;
  let backgroundExitedCount = 0;
  const createdWindows = [];
  const mainMessages = [];
  const shortcutMap = new Map();
  const ipcHandlers = new Map();

  class MockBrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.listeners = new Map();
      this.destroyed = false;
      this.visible = false;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.ignoreMouse = Boolean(opts.focusable === false);
      this.alwaysOnTop = Boolean(opts.alwaysOnTop);
      this.sent = [];
      this.webContents = {
        send: (channel, payload) => {
          this.sent.push({ channel, payload });
        },
        getOSProcessId: () => 4242,
      };
      createdWindows.push(this);
    }
    on(ev, cb) {
      const arr = this.listeners.get(ev) || [];
      arr.push(cb);
      this.listeners.set(ev, arr);
    }
    emit(ev) {
      for (const cb of this.listeners.get(ev) || []) cb();
    }
    loadFile() {
      this.emit('ready-to-show');
      return Promise.resolve();
    }
    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      return this.visible;
    }
    showInactive() {
      this.visible = true;
    }
    show() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    destroy() {
      this.destroyed = true;
      this.visible = false;
      this.emit('closed');
    }
    setBounds(b) {
      this.bounds = { ...b };
    }
    getBounds() {
      return { ...this.bounds };
    }
    setPosition(x, y) {
      this.bounds.x = x;
      this.bounds.y = y;
    }
    setAlwaysOnTop(flag) {
      this.alwaysOnTop = flag;
    }
    setVisibleOnAllWorkspaces() {}
    setIgnoreMouseEvents(flag) {
      this.ignoreMouse = flag;
    }
    setFocusable() {}
  }

  const hardwareMonitor = {
    isActive: () => hwActive,
    start: async (ms) => {
      hwActive = true;
      if (ms) hwIntervalMs = ms;
      hwStartCount += 1;
    },
    stop: () => {
      hwActive = false;
      hwStopCount += 1;
    },
    setIntervalMs: (ms) => {
      hwIntervalMs = ms;
    },
    getRuntimeStats: () => ({ intervalMs: hwIntervalMs, active: hwActive }),
    getLastSnapshot: () => null,
  };

  const mainWindowMock = {
    isDestroyed: () => false,
    webContents: {
      id: 1,
      send: (ch, payload) => mainMessages.push({ ch, payload }),
    },
  };

  let mainOpen = true;
  const manager = createOverlayManager({
    electronApp: {
      getAppMetrics: () => [
        { pid: process.pid, memory: { workingSetSize: 120 * 1024 }, cpu: { percentCPUUsage: 0.4 } },
        { pid: 4242, memory: { workingSetSize: 24 * 1024 }, cpu: { percentCPUUsage: 0.2 } },
      ],
    },
    BrowserWindowCtor: MockBrowserWindow,
    screenApi: {
      getPrimaryDisplay: () => ({
        id: '1',
        label: 'Primary Monitor',
        scaleFactor: 1,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      }),
      getAllDisplays: () => [
        {
          id: '1',
          label: 'Primary Monitor',
          scaleFactor: 1,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        },
        {
          id: '2',
          label: 'Secondary Monitor',
          scaleFactor: 1.5,
          bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
          workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
        },
      ],
    },
    globalShortcutApi: {
      register: (acc, fn) => {
        shortcutMap.set(acc, fn);
        return true;
      },
      unregister: (acc) => {
        shortcutMap.delete(acc);
      },
    },
    getMainWindow: () => (mainOpen ? mainWindowMock : null),
    getUserDataPath: () => tmpDir,
    hardwareMonitor,
    onTraySyncNeeded: () => {
      traySyncs += 1;
    },
    onBackgroundExited: () => {
      backgroundExitedCount += 1;
    },
    processSampler: async () => runningProcs,
    fpsProbe: {
      sample: async () => ({
        available: false,
        fps: null,
        frametimeMs: null,
        fpsAvg: null,
        fps1Low: null,
        source: null,
        reason: 'External telemetry not configured',
      }),
    },
    platform,
    env,
  });

  manager.registerIpc(
    {
      handle: (channel, fn) => ipcHandlers.set(channel, fn),
    },
    (event) => event?.sender === mainWindowMock.webContents
  );

  return {
    tmpDir,
    manager,
    createdWindows,
    shortcutMap,
    ipcHandlers,
    mainWindowMock,
    setProcesses: (next) => {
      runningProcs = next;
    },
    setMainOpen: (flag) => {
      mainOpen = flag;
    },
    getStats: () => ({
      hwActive,
      hwStartCount,
      hwStopCount,
      traySyncs,
      backgroundExitedCount,
      mainMessagesCount: mainMessages.length,
    }),
    cleanup: () => {
      manager.shutdown();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('overlayManager lifecycle supports independent background operation, in-game idle savings, profiles, dragging, IPC security, and full exit', async () => {
  const h = createMockOverlayHarness();
  try {
    const initial = h.manager.init();
    assert.equal(initial.config.enabled, false);
    assert.equal(initial.windowCreated, false);
    assert.equal(h.createdWindows.length, 0);

    // 1. Enable overlay in desktop mode -> creates detached window, registers 3 shortcuts, starts hardwareMonitor
    const enabledState = h.manager.setEnabled(true);
    assert.equal(enabledState.shouldDisplay, true);
    assert.equal(enabledState.windowCreated, true);
    assert.equal(enabledState.windowVisible, true);
    assert.equal(enabledState.monitoringActive, true);
    assert.equal(h.shortcutMap.size, 3);
    assert.equal(enabledState.resourceStats.overlayRssMB, 24);
    assert.equal(enabledState.resourceStats.overlayCpuPercent, 0.2);

    // 2. Main window closes while desktop overlay active -> survives in background & keeps monitoring active
    h.setMainOpen(false);
    h.manager.onMainWindowClosed();
    assert.equal(h.manager.shouldKeepBackgroundAlive(), true);
    assert.equal(h.manager.getRuntimeState().backgroundActive, true);
    assert.equal(h.getStats().hwActive, true);

    // 3. Switch to in-game mode when NO game is running -> overlay window destroyed & hardware polling STOPPED to save PC resources
    const inGameIdle = h.manager.setMode('in-game');
    assert.equal(inGameIdle.shouldDisplay, false);
    assert.equal(inGameIdle.windowCreated, false);
    assert.equal(inGameIdle.monitoringActive, false);
    assert.equal(h.getStats().hwActive, false);

    // 4. Launch a matching game with a per-game profile rule -> overlay auto-shows & switches profile cleanly
    h.manager.updateConfig({
      behavior: {
        perGameRules: [
          {
            id: 'rule-cp',
            processName: 'cyberpunk2077.exe',
            gameTitle: 'Cyberpunk 2077',
            action: 'use-profile',
            profileId: 'minimal-bar',
            enabled: true,
          },
        ],
        autoHideApps: ['obs64.exe'],
      },
    });
    h.setProcesses([{ pid: 9001, name: 'cyberpunk2077.exe' }]);
    await h.manager.runProcessScanOnce();

    const inGameActive = h.manager.getRuntimeState();
    assert.equal(inGameActive.activeGame?.gameTitle, 'Cyberpunk 2077');
    assert.equal(inGameActive.effectiveProfileId, 'minimal-bar');
    assert.equal(inGameActive.shouldDisplay, true);
    assert.equal(inGameActive.windowCreated, true);
    assert.equal(inGameActive.monitoringActive, true);

    // 5. Auto-hide app launches (e.g., OBS recording) -> hides overlay cleanly without terminating service
    h.setProcesses([{ pid: 9001, name: 'cyberpunk2077.exe' }, { pid: 9002, name: 'obs64.exe' }]);
    await h.manager.runProcessScanOnce();
    assert.equal(h.manager.getRuntimeState().shouldDisplay, false);
    assert.equal(h.manager.getRuntimeState().windowCreated, false);

    // 6. Auto-hide app closes, overlay returns -> test drag commit on secondary display & profile CRUD
    h.setProcesses([{ pid: 9001, name: 'cyberpunk2077.exe' }]);
    await h.manager.runProcessScanOnce();
    assert.equal(h.manager.getRuntimeState().windowCreated, true);

    // Pause / resume + click-through
    h.manager.pauseMonitoring();
    assert.equal(h.manager.getRuntimeState().monitoringPaused, true);
    h.manager.resumeMonitoring();
    assert.equal(h.manager.getRuntimeState().monitoringPaused, false);

    const unlocked = h.manager.setClickThrough(false);
    assert.equal(unlocked.config.profiles.find((p) => p.id === unlocked.effectiveProfileId)?.position.clickThrough, false);

    const activeWin = h.createdWindows[h.createdWindows.length - 1];
    activeWin.setPosition(2120, 180);
    const dragCommitted = await h.ipcHandlers.get('overlay-win:commit-drag')({
      sender: activeWin.webContents,
      senderFrame: { url: overlayFileUrl },
    });
    const draggedPos = dragCommitted.config.profiles.find((p) => p.id === dragCommitted.effectiveProfileId).position;
    assert.equal(draggedPos.anchor, 'custom');
    assert.equal(draggedPos.displayId, '2');
    assert.equal(draggedPos.x, 200);
    assert.equal(draggedPos.y, 180);

    // Reject spoofed senders & untrusted senderFrame URLs on both main & overlay IPC channels
    assert.equal(await h.ipcHandlers.get('overlay:get-state')({ sender: activeWin.webContents }), null);
    assert.equal(await h.ipcHandlers.get('overlay-win:commit-drag')({ sender: h.mainWindowMock.webContents }), null);
    assert.equal(
      await h.ipcHandlers.get('overlay-win:commit-drag')({
        sender: activeWin.webContents,
        senderFrame: { url: 'https://evil.example/overlay.html' },
      }),
      null
    );
    assert.ok(await h.ipcHandlers.get('overlay:get-state')({ sender: h.mainWindowMock.webContents }));

    // Profile CRUD: create, duplicate, switch, delete
    const createdState = h.manager.createOrUpdateProfile({ id: 'custom-1', name: 'Bench Profile', activate: true });
    assert.equal(createdState.config.activeProfileId, 'custom-1');
    const dupState = h.manager.duplicateProfile('custom-1', 'Bench Copy');
    assert.equal(dupState.config.profiles.length, 5);
    const afterDelete = h.manager.deleteProfile(dupState.config.activeProfileId);
    assert.equal(afterDelete.config.profiles.length, 4);

    // 7. Full background exit -> clears timers, destroys overlay window, unregisters hotkeys, stops hardware monitor, calls onBackgroundExited
    const exited = h.manager.exitBackgroundService();
    assert.equal(exited.config.enabled, false);
    assert.equal(exited.windowCreated, false);
    assert.equal(exited.resourceStats.activeTimers, 0);
    assert.equal(h.shortcutMap.size, 0);
    assert.equal(h.getStats().hwActive, false);
    assert.equal(h.getStats().backgroundExitedCount, 1);
  } finally {
    h.cleanup();
  }
});

test('Overlay telemetry packet & push path achieve ultra-low payload bytes, zero timer leaks, and sub-millisecond per-tick overhead', () => {
  const h = createMockOverlayHarness();
  try {
    h.manager.init();
    h.manager.setEnabled(true);

    const sampleSnapshot = {
      timestamp: Date.now(),
      isMonitoring: true,
      intervalMs: 1000,
      cpu: { usagePercent: 34.2, temperatureCelsius: 62, clockSpeedGhz: 4.65 },
      ram: { totalBytes: 32 * 1024 ** 3, usedBytes: 14.5 * 1024 ** 3, usagePercent: 45.3 },
      gpus: [
        {
          model: 'NVIDIA GeForce RTX 4070',
          manufacturer: 'NVIDIA',
          utilizationPercent: 88,
          temperatureCelsius: 68,
          clockSpeedMhz: 2520,
          powerWatts: 194,
          vramUsedMB: 6400,
          vramTotalMB: 12288,
        },
      ],
      network: { totalDownloadBytesPerSec: 1250000, totalUploadBytesPerSec: 84000 },
    };

    const startNs = process.hrtime.bigint();
    for (let i = 0; i < 250; i += 1) {
      h.manager.onHardwareSnapshot({
        ...sampleSnapshot,
        cpu: { ...sampleSnapshot.cpu, usagePercent: 30 + (i % 40) },
      });
    }
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    const stats = h.manager.getResourceStats();
    assert.ok(stats.lastPayloadBytes > 0 && stats.lastPayloadBytes < 900, `Expected compact packet <900B, got ${stats.lastPayloadBytes}`);
    assert.ok(elapsedMs < 150, `Expected 250 telemetry pushes < 150ms total, took ${elapsedMs.toFixed(2)}ms`);

    // Verify zero timer leaks across repeated enable/disable toggles
    for (let i = 0; i < 10; i += 1) {
      h.manager.setEnabled(false);
      assert.equal(h.manager.getResourceStats().activeTimers, 0);
      h.manager.setEnabled(true);
      assert.ok(h.manager.getResourceStats().activeTimers <= 3);
    }

    h.manager.setEnabled(false);
    assert.equal(h.manager.getResourceStats().activeTimers, 0);

    // Honest missing FPS packet check (never fabricates FPS or returns 0)
    const honestPacket = buildOverlayTelemetryPacket({
      hwSnapshot: sampleSnapshot,
      fpsSample: null,
      monitoringPaused: false,
      mode: 'desktop',
      platform: 'win32',
    });
    assert.equal(honestPacket.fps, null);
    assert.equal(honestPacket.fpsAvailable, false);
    assert.equal(honestPacket.fpsState, 'unavailable');
    assert.equal(honestPacket.cpuUsage, 34.2);

    const macHonestPacket = buildOverlayTelemetryPacket({
      hwSnapshot: sampleSnapshot,
      fpsSample: null,
      monitoringPaused: false,
      mode: 'desktop',
      platform: 'darwin',
    });
    assert.equal(macHonestPacket.fps, null);
    assert.equal(macHonestPacket.fpsAvailable, false);
    assert.equal(macHonestPacket.fpsState, 'unsupported');
  } finally {
    h.cleanup();
  }
});

test('fpsProbe parses 3-line MangoHud CSVs, skips PresentMon 2.x 0.0ms rows, caches unchanged files, and cleans fs.watch', async () => {
  const mangoSample = parseExternalTelemetryTail(
    [
      'os,cpu,gpu,ram,kernel,driver,cpuscheduler',
      'Debian 12,AMD Ryzen 7,RTX 4070,32GB,6.1.0,550.54,none',
      'fps,frametime,cpu_load,gpu_load',
      '144.0,6.94,25,84',
      '125.0,8.00,27,86',
    ].join('\n')
  );
  assert.equal(mangoSample?.fps, 125);
  assert.equal(mangoSample?.frametimeMs, 8);
  assert.ok(mangoSample && mangoSample.fpsAvg >= 133);

  const presentMonV2 = parseExternalTelemetryTail(
    [
      'Application,ProcessID,MsBetweenPresents,MsBetweenDisplayChange',
      'Cyberpunk2077.exe,8120,0.0,8.3',
      'Cyberpunk2077.exe,8120,8.33,8.33',
      'Cyberpunk2077.exe,8120,10.0,10.0',
    ].join('\n')
  );
  assert.equal(presentMonV2?.fps, 100);
  assert.equal(presentMonV2?.frametimeMs, 10);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-watch-'));
  try {
    const csvPath = path.join(tmpDir, 'game_log.csv');
    fs.writeFileSync(
      csvPath,
      'os,cpu,gpu\nLinux,CPU,GPU\nfps,frametime\n120,8.33\n120,8.33\n',
      'utf8'
    );
    const probe = createFpsProbe({ staleAfterMs: 10000 });
    const nowMs = fs.statSync(csvPath).mtimeMs + 100;

    const first = await probe.sample({
      fpsSourceMode: 'custom_file',
      fpsTelemetryPath: csvPath,
      now: nowMs,
    });
    assert.equal(first.state, 'live');
    assert.equal(first.fps, 120);

    // Second read with identical mtime/size short-circuits cleanly and still returns live sample
    const cached = await probe.sample({
      fpsSourceMode: 'custom_file',
      fpsTelemetryPath: csvPath,
      now: nowMs + 50,
    });
    assert.equal(cached.state, 'live');
    assert.equal(cached.fps, 120);

    // Event-driven watcher attaches & detaches cleanly with zero leaked watchers
    const attached = probe.startWatching({ targetPath: csvPath, onChange: () => {} });
    assert.equal(attached, true);
    assert.equal(probe.isWatching(), true);
    probe.stopWatching();
    assert.equal(probe.isWatching(), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('telemetryProviderManager enforces explicit user consent, checksums, Windows ETW permissions, PresentMon streaming, and macOS honesty', async () => {
  // URL allowlist & asset selector checks
  assert.equal(
    isAllowedHttpsProviderUrl('https://github.com/GameTechDev/PresentMon/releases/download/v2.2.0/PresentMon-2.2.0-x64.exe'),
    true
  );
  assert.equal(isAllowedHttpsProviderUrl('http://github.com/GameTechDev/PresentMon'), false);
  assert.equal(isAllowedHttpsProviderUrl('https://evil.example.com/PresentMon.exe'), false);

  const selected = selectPresentMonReleaseAsset({
    tag_name: 'v2.3.0',
    assets: [
      {
        name: 'PresentMon-2.3.0-installer.exe',
        browser_download_url: 'https://github.com/GameTechDev/PresentMon/releases/download/v2.3.0/PresentMon-2.3.0-installer.exe',
        size: 10000000,
      },
      {
        name: 'PresentMon-2.3.0-x64.exe',
        browser_download_url: 'https://github.com/GameTechDev/PresentMon/releases/download/v2.3.0/PresentMon-2.3.0-x64.exe',
        size: 4200000,
        digest: `sha256:${'a'.repeat(64)}`,
      },
    ],
  });
  assert.equal(selected?.name, 'PresentMon-2.3.0-x64.exe');
  assert.equal(selected?.sha256, 'a'.repeat(64));
  assert.equal(selected?.version, '2.3.0');

  assert.equal(parseWindowsWhoamiGroups('BUILTIN\\Administrators S-1-5-32-544').hasEtwRights, true);
  assert.equal(
    parseWindowsWhoamiGroups('BUILTIN\\Administrators Alias S-1-5-32-544 Group used for deny only').hasEtwRights,
    false
  );
  assert.equal(
    parseWindowsWhoamiGroups(
      'BUILTIN\\Administrators Alias S-1-5-32-544 Group used for deny only\nBUILTIN\\Performance Log Users Alias S-1-5-32-559 Enabled group'
    ).hasEtwRights,
    true
  );
  assert.equal(parseWindowsWhoamiGroups('BUILTIN\\Users S-1-5-32-545').hasEtwRights, false);
  assert.equal(
    extractPresentMonSessionError(
      'warning: PresentMon requires elevated privilege\nerror: failed to start session (Access is denied)\n'
    ),
    'error: failed to start session (Access is denied)'
  );
  assert.equal(parsePresentMonPermissionError('error: failed to start trace session (Access is denied 0x80070005)'), true);
  assert.equal(
    parseMangoHudConfigOutputFolder('# comment\noutput_folder=~/Documents/MangoLogs\n', '/home/tester'),
    '/home/tester/Documents/MangoLogs'
  );

  // Never silently install when userConfirmed === false
  const tmpWin = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-pm-win-'));
  try {
    let fetchCount = 0;
    let spawnKillCalled = false;
    const mockChild = new EventEmitter();
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    mockChild.killed = false;
    mockChild.exitCode = null;
    mockChild.kill = () => {
      spawnKillCalled = true;
      mockChild.killed = true;
      mockChild.exitCode = 0;
      mockChild.emit('exit', 0);
    };

    const validPe = Buffer.alloc(120 * 1024, 0x41);
    validPe[0] = 0x4d; // 'M'
    validPe[1] = 0x5a; // 'Z'
    const validSha = crypto.createHash('sha256').update(validPe).digest('hex');

    const winProv = createTelemetryProviderManager({
      getUserDataPath: () => tmpWin,
      platform: 'win32',
      env: {},
      execFn: async (cmd) => {
        if (cmd === 'whoami') {
          return { ok: true, code: 0, stdout: 'BUILTIN\\Performance Log Users  S-1-5-32-559', stderr: '' };
        }
        return { ok: false, code: 1, stdout: '', stderr: '' };
      },
      spawnFn: () => mockChild,
      fetchFn: async (url) => {
        fetchCount += 1;
        if (url.includes('api.github.com')) {
          return {
            ok: true,
            json: async () => ({
              tag_name: 'v2.3.0',
              assets: [
                {
                  name: 'PresentMon-2.3.0-x64.exe',
                  browser_download_url: 'https://objects.githubusercontent.com/PresentMon-2.3.0-x64.exe',
                  digest: `sha256:${validSha}`,
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          arrayBuffer: async () => validPe,
        };
      },
    });

    const unconfirmed = await winProv.installProvider({ userConfirmed: false });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.status, 'confirmation_required');
    assert.ok(unconfirmed.consentInfo?.permissionsRequired.includes('ETW'));
    assert.equal(fetchCount, 0);

    // Consented install writes PE verified binary cleanly
    const installed = await winProv.installProvider({ userConfirmed: true });
    assert.equal(installed.ok, true);
    assert.equal(installed.state.installed, true);
    assert.equal(installed.state.permissionState, 'live');
    assert.equal(fetchCount, 2);

    // Streaming PresentMon stdout produces live FPS stats & shuts down child cleanly
    const samples = [];
    const started = winProv.startPresentMonSession({
      pid: 7777,
      intervalMs: 500,
      onSample: (s) => samples.push(s),
    });
    assert.equal(started, true);
    assert.equal(winProv.getState().sessionActive, true);
    assert.equal(winProv.getState().sessionPid, 7777);

    mockChild.stdout.emit('data', Buffer.from('Application,ProcessID,MsBetweenPresents\nGame.exe,7777,8.33\nGame.exe,7777,10.0\n'));
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(samples.length >= 1, 'Expected streamed FPS sample from PresentMon stdout');
    assert.equal(samples[samples.length - 1].state, 'live');
    assert.equal(samples[samples.length - 1].source, 'presentmon_etw');

    // PresentMon stderr Access Denied clears sessionActive BEFORE notifying callback
    let stateDuringPermCallback = null;
    const permProvSamples = [];
    const permRes = winProv.startPresentMonSession({
      pid: 7777,
      intervalMs: 500,
      onSample: (s) => {
        permProvSamples.push(s);
        if (s.state === 'permission_required') {
          stateDuringPermCallback = winProv.getState();
        }
      },
    });
    assert.equal(permRes, true);
    mockChild.stderr.emit(
      'data',
      Buffer.from(
        'warning: PresentMon requires elevated privilege in order to query processes.\nerror: Access is denied starting ETW trace session\n'
      )
    );
    assert.equal(winProv.getState().permissionState, 'permission_required');
    assert.equal(spawnKillCalled, true);
    assert.equal(winProv.getState().sessionActive, false);
    assert.equal(stateDuringPermCallback?.sessionActive, false);
    winProv.shutdown();
  } finally {
    fs.rmSync(tmpWin, { recursive: true, force: true });
  }

  // Linux MangoHud consent-gated log configuration + macOS honest unsupported check
  const tmpLinHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-mh-home-'));
  try {
    const linProv = createTelemetryProviderManager({
      getUserDataPath: () => tmpLinHome,
      platform: 'linux',
      homeDir: tmpLinHome,
      execFn: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }),
    });
    const denyConfig = await linProv.configureMangoHudLogging({ userConfirmed: false });
    assert.equal(denyConfig.ok, false);
    assert.equal(denyConfig.status, 'confirmation_required');

    const confRes = await linProv.configureMangoHudLogging({ userConfirmed: true });
    assert.equal(confRes.ok, true);
    assert.ok(fs.existsSync(confRes.confPath));
    const confBody = fs.readFileSync(confRes.confPath, 'utf8');
    assert.ok(confBody.includes(`output_folder=${confRes.logDir}`));

    const macProv = createTelemetryProviderManager({
      getUserDataPath: () => tmpLinHome,
      platform: 'darwin',
    });
    const macDisc = await macProv.refreshDiscovery();
    assert.equal(macDisc.permissionState, 'unsupported');
    const macMetricStates = buildOverlayMetricStates({ platform: 'darwin', providerState: macDisc });
    assert.equal(macMetricStates.fps.state, 'unsupported');
    assert.equal(macMetricStates.gpu_usage.state, 'unsupported');
  } finally {
    fs.rmSync(tmpLinHome, { recursive: true, force: true });
  }
});

test('AUDIT (synthetic fixtures): handles genuine MangoHud CSV naming/BOM/quoted GPU commas, PresentMon 2.x NotMeasured/FrameType/NA filtering, and avoids duplicate push timers', async () => {
  // 1. Synthetic fixture modeling real MangoHud CSV (<Game>_YYYY-MM-DD_HH-MM-SS.csv, BOM, quoted GPU comma)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-audit-mh-'));
  try {
    const mangoCsvPath = path.join(tmpDir, 'Cyberpunk2077_2026-12-12_01-15-00.csv');
    const mangoContent =
      '\uFEFFos,cpu,gpu,ram,kernel,driver,cpuscheduler\n' +
      'Debian 12,"AMD Ryzen 7 7800X3D","NVIDIA GeForce RTX 4070, 12GB",32GB,6.6.0,550.54,none\n' +
      'fps,frametime,cpu_load,gpu_load,elapsed\n' +
      '125.0,8.0,22,88,500000\n' +
      '100.0,10.0,24,90,1000000\n';
    fs.writeFileSync(mangoCsvPath, mangoContent, 'utf8');

    const probe = createFpsProbe({ staleAfterMs: 4000 });
    const nowMs = fs.statSync(mangoCsvPath).mtimeMs + 500;
    const autoDetected = await probe.sample({
      fpsSourceMode: 'auto',
      platform: 'linux',
      mangohudLogDir: tmpDir,
      now: nowMs,
    });
    assert.equal(autoDetected.available, true);
    assert.equal(autoDetected.state, 'live');
    assert.equal(autoDetected.source, 'mangohud_log');
    assert.equal(autoDetected.fps, 100);
    assert.equal(autoDetected.frametimeMs, 10);

    // Log aged 6s (> staleAfterMs 4000) in mangohudLogDir must NOT be reported as live
    const staleDetected = await probe.sample({
      fpsSourceMode: 'auto',
      platform: 'linux',
      mangohudLogDir: tmpDir,
      now: fs.statSync(mangoCsvPath).mtimeMs + 6000,
    });
    assert.equal(staleDetected.available, false);
    assert.equal(staleDetected.state, 'unavailable');
    assert.equal(staleDetected.fps, null);

    // 2. Synthetic PresentMon 2.x v2_metrics fixture with NotMeasured, Generated FrameType, NA, and 0.0 placeholders
    const pmV2Parsed = parseExternalTelemetryTail(
      [
        '\uFEFFApplication,ProcessID,FrameType,NotMeasured,FrameTime,MsBetweenPresents',
        '"My, Game.exe",4040,Application,1,5.0,5.0',
        '"My, Game.exe",4040,Intel-XeSS-FG,0,4.0,0.0',
        '"My, Game.exe",4040,Generated,0,4.2,4.2',
        '"My, Game.exe",4040,Application,0,NA,NA',
        '"My, Game.exe",4040,Application,0,10.0,10.0',
        '"My, Game.exe",4040,Application,0,12.5,12.5',
      ].join('\n')
    );
    assert.equal(pmV2Parsed?.fps, 80);
    assert.equal(pmV2Parsed?.frametimeMs, 12.5);
    assert.equal(pmV2Parsed?.fps1Low, 80);

    // 3. Explicit MangoHud consent info metadata check (no file written when userConfirmed === false)
    const linProv = createTelemetryProviderManager({
      getUserDataPath: () => tmpDir,
      platform: 'linux',
      homeDir: tmpDir,
      execFn: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }),
    });
    const consentMeta = await linProv.configureMangoHudLogging({ userConfirmed: false });
    assert.equal(consentMeta.status, 'confirmation_required');
    assert.equal(consentMeta.vulkanLaunchCmd, 'MANGOHUD=1 %command%');
    assert.equal(consentMeta.openglLaunchCmd, 'mangohud %command%');
    assert.ok(Array.isArray(consentMeta.keysUpdated) && consentMeta.keysUpdated.includes('output_folder'));

    // 4. Verify hardwareMonitor at 1000ms does NOT spawn a duplicate telemetryPushTimer (activeTimers <= 2)
    const h = createMockOverlayHarness();
    try {
      h.manager.init();
      const s = h.manager.setEnabled(true);
      assert.ok(s.resourceStats.activeTimers <= 2, `Expected <= 2 active timers without duplicate push timer, got ${s.resourceStats.activeTimers}`);
    } finally {
      h.cleanup();
    }

    // 5. Generic Unreal Win64-Shipping detection & PresentMon FrameTime fallback when MsBetweenPresents=NA
    const ueMatch = matchRunningProcesses({
      processes: [{ pid: 8888, name: 'Robocop-Win64-Shipping.exe' }],
    });
    assert.equal(ueMatch.activeGame?.pid, 8888);
    assert.equal(ueMatch.activeGame?.gameTitle, 'Robocop');

    const altFtParsed = parseExternalTelemetryTail(
      'Application,ProcessID,FrameType,FrameTime,MsBetweenPresents\nGame.exe,8888,Application,10.0,NA\nGame.exe,8888,Application,12.5,0.0\n'
    );
    assert.equal(altFtParsed?.fps, 80);
    assert.equal(altFtParsed?.frametimeMs, 12.5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Windows uncataloged game candidate detection triggers PresentMon v2.6 FrameTime ETW streaming', async () => {
  const detailed = parseWindowsTasklistDetailedCsv([
    '"chrome.exe","1200","Console","1","1,800,000 K"',
    '"SecretArea.exe","2200","Console","1","320,000 K"',
    '"BackgroundSvc.exe","3200","Services","0","900,000 K"',
    '"UnityCrashHandler64.exe","4100","Console","1","220,000 K"',
    '"NewAdventure2026.exe","5510","Console","1","4,200,500 K"',
  ].join('\n'));

  const matched = matchRunningProcesses({ processes: detailed });
  assert.equal(matched.activeGame?.pid, 5510);
  assert.equal(matched.activeGame?.processName, 'newadventure2026.exe');
  assert.equal(matched.activeGame?.gameTitle, 'New Adventure 2026');
  assert.equal(matched.activeGame?.source, 'heuristic');

  const tmpWin = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-pm26-'));
  try {
    const toolsDir = path.join(tmpWin, 'tools', 'presentmon');
    fs.mkdirSync(toolsDir, { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'PresentMon.exe'), 'MZ-stub', 'utf8');

    const mockChild = new EventEmitter();
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    mockChild.killed = false;
    mockChild.exitCode = null;
    mockChild.kill = () => {
      mockChild.killed = true;
      mockChild.exitCode = 0;
      mockChild.emit('exit', 0);
    };

    const spawnCalls = [];
    const prov = createTelemetryProviderManager({
      getUserDataPath: () => tmpWin,
      platform: 'win32',
      env: {},
      execFn: async (cmd) => {
        if (cmd === 'whoami') {
          return { ok: true, code: 0, stdout: 'BUILTIN\\Administrators S-1-5-32-544', stderr: '' };
        }
        return { ok: true, code: 0, stdout: 'PresentMon 2.6.1', stderr: '' };
      },
      spawnFn: (exe, args) => {
        spawnCalls.push({ exe, args });
        return mockChild;
      },
    });
    await prov.refreshDiscovery();

    const samples = [];
    const started = prov.startPresentMonSession({
      pid: matched.activeGame.pid,
      intervalMs: 500,
      onSample: (s) => samples.push(s),
    });
    assert.equal(started, true);
    assert.ok(spawnCalls[0].args.includes('--session_name'));
    assert.ok(spawnCalls[0].args.includes('SecretAreaPresentMon'));
    assert.ok(spawnCalls[0].args.includes('--no_console_stats'));
    assert.ok(spawnCalls[0].args.includes('--terminate_on_proc_exit'));

    // PresentMon 2.6 stdout schema using FrameTime instead of MsBetweenPresents
    mockChild.stdout.emit(
      'data',
      Buffer.from(
        'Application,ProcessID,SwapChainAddress,Runtime,SyncInterval,PresentFlags,Dropped,TimeInMs,FrameTime,CPUBusy\n' +
          'NewAdventure2026.exe,5510,0x100,DXGI,1,0,0,1000.0,33.33,4.0\n' +
          'NewAdventure2026.exe,5510,0x100,DXGI,1,0,0,1033.3,33.33,4.2\n'
      )
    );
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(samples.length >= 1, 'Expected live sample from PresentMon 2.6 FrameTime CSV stream');
    assert.equal(samples[samples.length - 1].fps, 30);
    assert.equal(samples[samples.length - 1].frametimeMs, 33.3);
    prov.shutdown();
  } finally {
    fs.rmSync(tmpWin, { recursive: true, force: true });
  }
});

test('parseWindowsWhoamiGroups detects Windows integrity SIDs cleanly across non-English locales', () => {
  // Localized Windows (e.g. French) at Medium Integrity where Administrators is non-English & deny-only or unlabelled
  const mediumFrench = [
    'BUILTIN\\Administrateurs                         Alias            S-1-5-32-544   Groupe utilisé uniquement pour refuser',
    'Étiquette obligatoire\\Niveau obligatoire moyen    Étiquette        S-1-16-8192',
  ].join('\n');
  const medParsed = parseWindowsWhoamiGroups(mediumFrench);
  assert.equal(medParsed.isAdmin, false);
  assert.equal(medParsed.isPerfLogUser, false);
  assert.equal(medParsed.hasEtwRights, false);

  // Medium Integrity + localized Performance Log Users (S-1-5-32-559) -> ETW rights granted without UAC
  const mediumWithPerfLog = [
    'BUILTIN\\Utilisateurs du journal de performances   Alias            S-1-5-32-559   Groupe obligatoire',
    'Étiquette obligatoire\\Niveau obligatoire moyen     Étiquette        S-1-16-8192',
  ].join('\n');
  const perfParsed = parseWindowsWhoamiGroups(mediumWithPerfLog);
  assert.equal(perfParsed.isAdmin, false);
  assert.equal(perfParsed.isPerfLogUser, true);
  assert.equal(perfParsed.hasEtwRights, true);

  // High Integrity (S-1-16-12288) on any locale -> Admin + ETW rights
  const highArabic = [
    'BUILTIN\\Administrators S-1-5-32-544',
    'Mandatory Label\\High Mandatory Level S-1-16-12288',
  ].join('\n');
  const highParsed = parseWindowsWhoamiGroups(highArabic);
  assert.equal(highParsed.isAdmin, true);
  assert.equal(highParsed.hasEtwRights, true);
});

test('Windows telemetryProviderManager supports consent-gated UAC relaunch, Perf Log Users grant, and clears stale errors', async () => {
  const tmpWin = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-win-elev-'));
  try {
    const toolsDir = path.join(tmpWin, 'tools', 'presentmon');
    fs.mkdirSync(toolsDir, { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'PresentMon.exe'), 'MZ-stub', 'utf8');

    let whoamiOut = 'BUILTIN\\Users S-1-5-32-545\nMandatory Label\\Medium Mandatory Level S-1-16-8192';
    let psShouldSucceed = false;
    const execCalls = [];
    let lockReleased = 0;
    let lockReclaimed = 0;
    let exitRequested = 0;

    const prov = createTelemetryProviderManager({
      getUserDataPath: () => tmpWin,
      platform: 'win32',
      env: {},
      getRelaunchSpec: () => ({ execPath: 'C:\\Apps\\SecretArea.exe', args: ['--from-test'] }),
      onReleaseSingleInstanceLock: () => {
        lockReleased += 1;
      },
      onReclaimSingleInstanceLock: () => {
        lockReclaimed += 1;
      },
      onRequestRelaunchExit: () => {
        exitRequested += 1;
      },
      execFn: async (cmd, args, _timeout, extraEnv) => {
        execCalls.push({ cmd, args, extraEnv });
        if (cmd === 'whoami') {
          return { ok: true, code: 0, stdout: whoamiOut, stderr: '' };
        }
        if (cmd === 'powershell.exe') {
          return psShouldSucceed
            ? { ok: true, code: 0, stdout: '', stderr: '' }
            : { ok: false, code: 1, stdout: '', stderr: 'The operation was canceled by the user.' };
        }
        return { ok: true, code: 0, stdout: 'PresentMon 2.6.1', stderr: '' };
      },
    });

    const initialState = await prov.refreshDiscovery();
    assert.equal(initialState.installed, true);
    assert.equal(initialState.permissionState, 'permission_required');
    assert.equal(initialState.isAdmin, false);
    assert.equal(initialState.isPerfLogUser, false);
    assert.equal(initialState.sessionError, null);
    assert.ok(typeof initialState.lastCheckedAt === 'number');

    // Without consent, no side effects occur
    const unconfirmedRelaunch = await prov.relaunchElevated({ userConfirmed: false });
    assert.equal(unconfirmedRelaunch.status, 'confirmation_required');
    assert.equal(lockReleased, 0);

    // Cancelled UAC reclaims single-instance lock & passes launch args safely via env
    const cancelledRelaunch = await prov.relaunchElevated({ userConfirmed: true });
    assert.equal(cancelledRelaunch.ok, false);
    assert.equal(cancelledRelaunch.status, 'cancelled_or_failed');
    assert.equal(lockReleased, 1);
    assert.equal(lockReclaimed, 1);
    assert.equal(exitRequested, 0);
    const psCall1 = execCalls.find((c) => c.cmd === 'powershell.exe');
    assert.equal(psCall1.extraEnv.SECRETAREA_RELAUNCH_EXE, 'C:\\Apps\\SecretArea.exe');
    assert.ok(psCall1.extraEnv.SECRETAREA_RELAUNCH_ARGS_JSON.includes(`--wait-pid=${process.pid}`));

    // Approved UAC triggers graceful exit
    psShouldSucceed = true;
    const approvedRelaunch = await prov.relaunchElevated({ userConfirmed: true });
    assert.equal(approvedRelaunch.ok, true);
    assert.equal(approvedRelaunch.status, 'relaunching');
    assert.equal(exitRequested, 1);

    // Performance Log Users grant requires consent & detects relogon requirement cleanly
    const unconfirmedGrant = await prov.grantPerfLogUsersAccess({ userConfirmed: false });
    assert.equal(unconfirmedGrant.status, 'confirmation_required');

    whoamiOut = 'DESKTOP\\Player';
    const grantedRelogon = await prov.grantPerfLogUsersAccess({ userConfirmed: true });
    assert.equal(grantedRelogon.ok, true);
    assert.equal(grantedRelogon.status, 'granted_relogon_required');
    assert.equal(grantedRelogon.relogonRequired, true);
    const grantCall = execCalls.filter((c) => c.cmd === 'powershell.exe').pop();
    assert.ok(grantCall && grantCall.extraEnv && typeof grantCall.extraEnv.SECRETAREA_ENCODED_PS === 'string');
    const decodedScript = Buffer.from(grantCall.extraEnv.SECRETAREA_ENCODED_PS, 'base64').toString('utf16le');
    assert.ok(decodedScript.includes('S-1-5-32-559'));
    assert.ok(decodedScript.includes('FromBase64String'));
    assert.ok(decodedScript.includes(Buffer.from('DESKTOP\\Player', 'utf8').toString('base64')));

    const callCountBeforeRejectedGrant = execCalls.filter((c) => c.cmd === 'powershell.exe').length;
    whoamiOut = "DESKTOP\\Player'; calc.exe #";
    const rejectedGrant = await prov.grantPerfLogUsersAccess({ userConfirmed: true });
    assert.equal(rejectedGrant.ok, false);
    assert.equal(execCalls.filter((c) => c.cmd === 'powershell.exe').length, callCountBeforeRejectedGrant);
  } finally {
    fs.rmSync(tmpWin, { recursive: true, force: true });
  }
});

test('overlayManager refuses Linux/macOS activation and syncs Windows placement, telemetry_card, and classic_osd themes cleanly', async () => {
  // 1. Verify Linux & macOS refuse to activate or spawn an overlay window
  for (const unsupportedPlat of ['linux', 'darwin']) {
    const hUnsupported = createMockOverlayHarness({ platform: unsupportedPlat });
    try {
      const initState = hUnsupported.manager.init();
      assert.equal(initState.compatibility.supportsDesktopOverlay, false);
      const afterEnable = hUnsupported.manager.setEnabled(true);
      assert.equal(afterEnable.config.enabled, false);
      assert.equal(afterEnable.windowCreated, false);
      assert.equal(afterEnable.shouldDisplay, false);
      assert.equal(hUnsupported.createdWindows.length, 0);
    } finally {
      hUnsupported.cleanup();
    }
  }

  // 2. Verify Windows overlay window placement & new theme syncing
  const tmpWin = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-win-ov-'));
  try {
    const createdWindows = [];
    const ipcHandlers = new Map();
    const callOrder = [];

    class WinBoundsBrowserWindow {
      constructor(opts) {
        this.opts = opts;
        this.listeners = new Map();
        this.wcListeners = new Map();
        this.destroyed = false;
        this.visible = false;
        this.resizable = Boolean(opts.resizable);
        this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
        this.sent = [];
        this.webContents = {
          send: (channel, payload) => {
            this.sent.push({ channel, payload });
          },
          on: (ev, cb) => {
            const arr = this.wcListeners.get(ev) || [];
            arr.push(cb);
            this.wcListeners.set(ev, arr);
          },
          getOSProcessId: () => 5151,
        };
        createdWindows.push(this);
      }
      on(ev, cb) {
        const arr = this.listeners.get(ev) || [];
        arr.push(cb);
        this.listeners.set(ev, arr);
      }
      emit(ev) {
        for (const cb of this.listeners.get(ev) || []) cb();
      }
      emitWc(ev) {
        for (const cb of this.wcListeners.get(ev) || []) cb();
      }
      loadFile() {
        queueMicrotask(() => this.emitWc('did-finish-load'));
        return Promise.resolve();
      }
      isDestroyed() {
        return this.destroyed;
      }
      isVisible() {
        return this.visible;
      }
      isResizable() {
        return this.resizable;
      }
      setResizable(flag) {
        this.resizable = Boolean(flag);
        callOrder.push(`setResizable:${this.resizable}`);
      }
      showInactive() {
        this.visible = true;
        callOrder.push('showInactive');
      }
      hide() {
        this.visible = false;
      }
      destroy() {
        this.destroyed = true;
        this.visible = false;
        this.emit('closed');
      }
      setBounds(b) {
        this.bounds = { ...b };
        callOrder.push(`setBounds:${b.x},${b.y},${b.width}x${b.height}`);
      }
      setSize(w, h) {
        this.bounds.width = w;
        this.bounds.height = h;
      }
      getBounds() {
        return { ...this.bounds };
      }
      setPosition(x, y) {
        this.bounds.x = x;
        this.bounds.y = y;
        callOrder.push(`setPosition:${x},${y}`);
      }
      setAlwaysOnTop() {}
      setVisibleOnAllWorkspaces() {}
      setIgnoreMouseEvents() {}
      setFocusable() {}
    }

    const mainWindowMock = {
      isDestroyed: () => false,
      webContents: { id: 1, send: () => {} },
    };

    const manager = createOverlayManager({
      electronApp: { getAppMetrics: () => [] },
      BrowserWindowCtor: WinBoundsBrowserWindow,
      screenApi: {
        getPrimaryDisplay: () => ({
          id: '1',
          label: 'Windows Display',
          scaleFactor: 1,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        }),
        getAllDisplays: () => [
          {
            id: '1',
            label: 'Windows Display',
            scaleFactor: 1,
            bounds: { x: 0, y: 0, width: 1920, height: 1080 },
            workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          },
        ],
      },
      globalShortcutApi: { register: () => true, unregister: () => {} },
      getMainWindow: () => mainWindowMock,
      getUserDataPath: () => tmpWin,
      hardwareMonitor: {
        isActive: () => false,
        start: async () => {},
        stop: () => {},
        setIntervalMs: () => {},
        getLastSnapshot: () => null,
      },
      processSampler: async () => [],
      fpsProbe: {
        sample: async () => ({
          available: false,
          fps: null,
          frametimeMs: null,
          fpsAvg: null,
          fps1Low: null,
          source: null,
          reason: null,
        }),
      },
      platform: 'win32',
      env: {},
    });

    manager.registerIpc(
      { handle: (ch, fn) => ipcHandlers.set(ch, fn) },
      (ev) => ev?.sender === mainWindowMock.webContents
    );

    manager.init();
    manager.setEnabled(true);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(createdWindows.length, 1);
    const ovWin = createdWindows[0];
    assert.equal(ovWin.visible, true);

    assert.ok(callOrder.includes('setResizable:true') && callOrder.includes('setResizable:false'));

    const rejectedPull = await ipcHandlers.get('overlay-win:get-initial-state')({
      sender: mainWindowMock.webContents,
    });
    assert.equal(rejectedPull, null);

    const untrustedFramePull = await ipcHandlers.get('overlay-win:get-initial-state')({
      sender: ovWin.webContents,
      senderFrame: { url: 'https://untrusted.example/index.html' },
    });
    assert.equal(untrustedFramePull, null);

    const initialPull = await ipcHandlers.get('overlay-win:get-initial-state')({
      sender: ovWin.webContents,
      senderFrame: { url: overlayFileUrl },
    });
    assert.equal(initialPull.profile.visual.theme, 'glass');

    const initialBounds = ovWin.getBounds();
    const activeProfile = manager.getEffectiveProfile();
    manager.updateConfig({
      profiles: manager.getConfig().profiles.map((p) =>
        p.id === activeProfile.id
          ? {
              ...p,
              position: { ...p.position, anchor: 'bottom-right' },
              visual: { ...p.visual, theme: 'telemetry_card', showDateTime: true },
            }
          : p
      ),
    });

    const updatedBounds = ovWin.getBounds();
    assert.ok(
      updatedBounds.x > 1400 && updatedBounds.y > initialBounds.y + 300 && updatedBounds.y + updatedBounds.height === 1040 - 16,
      `Expected bottom-right coordinates, got ${JSON.stringify(updatedBounds)}`
    );
    const configMessages = ovWin.sent.filter((m) => m.channel === 'overlay:config');
    assert.ok(configMessages.length >= 2);
    assert.equal(configMessages[configMessages.length - 1].payload.profile.visual.theme, 'telemetry_card');
    assert.equal(configMessages[configMessages.length - 1].payload.profile.position.anchor, 'bottom-right');

    // Switch to classic_osd theme & verify packet stays compact (<900B)
    manager.updateConfig({
      profiles: manager.getConfig().profiles.map((p) =>
        p.id === activeProfile.id
          ? {
              ...p,
              visual: { ...p.visual, theme: 'classic_osd' },
            }
          : p
      ),
    });
    const packet = buildOverlayTelemetryPacket({
      hwSnapshot: {
        cpu: { manufacturer: 'AMD', brand: 'Ryzen 7 7800X3D', usagePercent: 24, temperatureCelsius: 62, clockSpeedGhz: 4.85, powerWatts: 64 },
        ram: { totalBytes: 32 * 1024 ** 3, usedBytes: 14 * 1024 ** 3, usagePercent: 43.8 },
        gpus: [{ manufacturer: 'NVIDIA', model: 'NVIDIA GeForce RTX 4080', utilizationPercent: 95, temperatureCelsius: 55, clockSpeedMhz: 2850, memoryClockMhz: 11202, powerWatts: 263, fanSpeedPercent: 64, fanSpeedRpm: 1470, vramUsedMB: 11496, vramTotalMB: 16384 }],
      },
      fpsSample: { available: true, fps: 165, frametimeMs: 6.1, fpsAvg: 158, fpsMax: 240, fpsMin: 82, fps1Low: 118, fps01Low: 94, frametimes: [6.0, 6.2, 5.9, 6.4, 6.1] },
      monitoringPaused: false,
      mode: 'desktop',
      platform: 'win32',
    });
    const payloadSize = Buffer.byteLength(JSON.stringify(packet), 'utf8');
    assert.ok(payloadSize < 900, `Expected compact packet <900B, got ${payloadSize}`);
    assert.equal(packet.gpuMemClockMhz, 11202);
    assert.equal(packet.fpsMax, 240);

    manager.shutdown();
  } finally {
    fs.rmSync(tmpWin, { recursive: true, force: true });
  }
});


