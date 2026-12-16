const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  createDefaultOverlayConfig,
  createProfile,
  getActiveProfile,
  getOverlayPlatformCompatibility,
  normalizeOverlayConfig,
  normalizePerGameRules,
  resolveOverlayDisplayBounds,
  sanitizeProcessName,
} = require('./overlayConfig.cjs');
const { matchRunningProcesses, sampleRunningProcesses } = require('./processDetector.cjs');
const { createFpsProbe, findNewestActiveCsvInDir } = require('./fpsProbe.cjs');
const { createTelemetryProviderManager } = require('./telemetryProviderManager.cjs');

function mapHardwareAvailabilityState(availState) {
  switch (availState) {
    case 'available':
      return 'live';
    case 'unsupported':
      return 'unsupported';
    case 'permission_required':
      return 'permission_required';
    case 'detection_failed':
      return 'error';
    case 'temporarily_unavailable':
    default:
      return 'unavailable';
  }
}

function buildOverlayMetricStates({
  hwSnapshot = null,
  fpsSample = null,
  providerState = null,
  platform = process.platform,
  fpsSourceMode = 'auto',
} = {}) {
  const gpu = pickPrimaryGpuFromSnapshot(hwSnapshot?.gpus);
  const avail = hwSnapshot?.metricAvailability || null;
  const isMac = platform === 'darwin';

  let fpsState = 'unavailable';
  let fpsReason = fpsSample?.reason || providerState?.permissionReason || 'No active FPS source';
  if (fpsSample?.available && fpsSample?.fps !== null) {
    fpsState = 'live';
    fpsReason = fpsSample.source || 'External telemetry active';
  } else if (fpsSample?.state && ['unavailable', 'unsupported', 'permission_required', 'error'].includes(fpsSample.state)) {
    fpsState = fpsSample.state;
    fpsReason = fpsSample.reason || fpsReason;
  } else if (fpsSourceMode === 'disabled') {
    fpsState = 'unavailable';
    fpsReason = 'FPS probing disabled in settings';
  } else if (isMac) {
    fpsState = 'unsupported';
    fpsReason = 'macOS does not expose external game FPS without custom read-only telemetry feed';
  } else if (providerState?.permissionState === 'permission_required') {
    fpsState = 'permission_required';
    fpsReason = providerState.permissionReason || 'Elevated permissions required for telemetry provider';
  }

  const fpsMetricStatus = (val) =>
    fpsState === 'live' && typeof val === 'number'
      ? { state: 'live', reason: fpsReason }
      : { state: fpsState, reason: fpsReason };

  const makeEntry = (hasLiveValue, availItem, fallbackUnsupported, fallbackReason) => {
    if (hasLiveValue) return { state: 'live', reason: availItem?.reason || 'Live sensor reading' };
    if (availItem?.state) {
      return {
        state: mapHardwareAvailabilityState(availItem.state),
        reason: availItem.reason || fallbackReason,
      };
    }
    if (fallbackUnsupported) {
      return { state: 'unsupported', reason: fallbackReason };
    }
    return { state: 'unavailable', reason: fallbackReason };
  };

  return {
    fps: fpsMetricStatus(fpsSample?.fps),
    frametime: fpsMetricStatus(fpsSample?.frametimeMs),
    fps_avg: fpsMetricStatus(fpsSample?.fpsAvg),
    fps_1_low: fpsMetricStatus(fpsSample?.fps1Low),
    cpu_usage: makeEntry(
      typeof hwSnapshot?.cpu?.usagePercent === 'number',
      avail?.cpuUsage,
      false,
      'CPU usage telemetry pending'
    ),
    cpu_temp: makeEntry(
      typeof hwSnapshot?.cpu?.temperatureCelsius === 'number' && hwSnapshot.cpu.temperatureCelsius > 0,
      avail?.cpuTemp,
      false,
      isMac ? 'macOS SMC thermal sensors require elevated access' : 'No CPU thermal sensor exposed'
    ),
    cpu_freq: makeEntry(
      typeof hwSnapshot?.cpu?.clockSpeedGhz === 'number' && hwSnapshot.cpu.clockSpeedGhz > 0,
      null,
      false,
      'CPU clock speed sensor unavailable'
    ),
    gpu_usage: makeEntry(
      typeof gpu?.utilizationPercent === 'number',
      avail?.gpuTelemetry,
      isMac,
      isMac ? 'macOS hides GPU load from unprivileged user-space' : 'GPU utilization counter unavailable'
    ),
    gpu_temp: makeEntry(
      typeof gpu?.temperatureCelsius === 'number' && gpu.temperatureCelsius > 0,
      avail?.gpuTelemetry,
      isMac,
      isMac ? 'macOS hides GPU temperature from unprivileged user-space' : 'GPU thermal sensor unavailable'
    ),
    gpu_freq: makeEntry(
      typeof gpu?.clockSpeedMhz === 'number' && gpu.clockSpeedMhz > 0,
      avail?.gpuTelemetry,
      isMac,
      'GPU clock frequency sensor unavailable'
    ),
    gpu_power: makeEntry(
      typeof gpu?.powerWatts === 'number' && gpu.powerWatts >= 0,
      avail?.gpuTelemetry,
      isMac,
      'GPU power draw sensor unavailable'
    ),
    vram_usage: makeEntry(
      typeof gpu?.vramUsedMB === 'number' || (typeof gpu?.vramTotalMB === 'number' && gpu.vramTotalMB > 0),
      avail?.gpuTelemetry,
      false,
      'GPU VRAM usage counter unavailable'
    ),
    ram_usage: makeEntry(
      typeof hwSnapshot?.ram?.usagePercent === 'number' ||
        (typeof hwSnapshot?.ram?.usedBytes === 'number' && typeof hwSnapshot?.ram?.totalBytes === 'number' && hwSnapshot.ram.totalBytes > 0),
      avail?.ram,
      false,
      'RAM telemetry unavailable'
    ),
    net_down: makeEntry(
      typeof hwSnapshot?.network?.totalDownloadBytesPerSec === 'number',
      avail?.network,
      false,
      'No active network interface'
    ),
    net_up: makeEntry(
      typeof hwSnapshot?.network?.totalUploadBytesPerSec === 'number',
      avail?.network,
      false,
      'No active network interface'
    ),
  };
}

function compactMetricStatesMap(metricStates) {
  const out = {};
  for (const [k, v] of Object.entries(metricStates || {})) {
    const st = v?.state;
    if (st === 'unsupported' || st === 'permission_required' || st === 'error') {
      out[k] = st;
    }
  }
  return out;
}

function pickPrimaryGpuFromSnapshot(gpus) {
  if (!Array.isArray(gpus) || gpus.length === 0) return null;
  if (gpus.length === 1) return gpus[0];
  let best = gpus[0];
  let bestScore = -1000;
  for (const gpu of gpus) {
    if (!gpu) continue;
    const model = String(gpu.model || '').toLowerCase();
    const mfg = String(gpu.manufacturer || '').toLowerCase();
    let score = 0;
    if (/(microsoft basic|virtual|parsec|vnc|citrix|mirage)/i.test(model)) {
      score -= 100;
    } else if (/(nvidia|geforce|rtx|gtx|quadro)/i.test(`${mfg} ${model}`)) {
      score += 100;
    } else if (/\brx\s*\d{3,4}|radeon pro/i.test(model)) {
      score += 90;
    } else if (/amd|radeon/i.test(`${mfg} ${model}`)) {
      score += 45;
    } else if (/intel|uhd|iris|arc/i.test(`${mfg} ${model}`)) {
      score += 25;
    }
    if (typeof gpu.temperatureCelsius === 'number' && gpu.temperatureCelsius > 0) score += 15;
    if (typeof gpu.vramTotalMB === 'number' && gpu.vramTotalMB >= 2048) score += 12;
    if (typeof gpu.utilizationPercent === 'number') score += 6;
    if (score > bestScore) {
      best = gpu;
      bestScore = score;
    }
  }
  return best;
}

function compactShortName(value, maxLen = 22) {
  const s = String(value || '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen).trim();
}

function buildOverlayTelemetryPacket({
  hwSnapshot = null,
  fpsSample = null,
  providerState = null,
  monitoringPaused = false,
  activeGame = null,
  mode = 'desktop',
  platform = process.platform,
  fpsSourceMode = 'auto',
} = {}) {
  const gpu = pickPrimaryGpuFromSnapshot(hwSnapshot?.gpus);
  const metricStates = buildOverlayMetricStates({
    hwSnapshot,
    fpsSample,
    providerState,
    platform,
    fpsSourceMode,
  });
  const ftSeries =
    fpsSample?.available && Array.isArray(fpsSample.frametimes) && fpsSample.frametimes.length > 0
      ? fpsSample.frametimes
          .slice(-12)
          .map((v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(1)) : null))
          .filter((v) => v !== null)
      : null;

  const cpuVendor = compactShortName(hwSnapshot?.cpu?.manufacturer, 14);
  const cpuName = compactShortName(hwSnapshot?.cpu?.brand || hwSnapshot?.cpu?.model, 22);
  const gpuVendor = compactShortName(gpu?.manufacturer, 14);
  const gpuName = compactShortName(gpu?.model, 22);

  return {
    timestamp: Date.now(),
    monitoringPaused: Boolean(monitoringPaused),
    mode,
    activeGameTitle: activeGame?.gameTitle || null,
    activeGameProcess: activeGame?.processName || null,
    fps: fpsSample?.available ? fpsSample.fps : null,
    frametimeMs: fpsSample?.available ? fpsSample.frametimeMs : null,
    fpsAvg: fpsSample?.available ? fpsSample.fpsAvg : null,
    fps1Low: fpsSample?.available ? fpsSample.fps1Low : null,
    ...(fpsSample?.available && typeof fpsSample.fpsMax === 'number' ? { fpsMax: fpsSample.fpsMax } : {}),
    ...(fpsSample?.available && typeof fpsSample.fpsMin === 'number' ? { fpsMin: fpsSample.fpsMin } : {}),
    ...(fpsSample?.available && typeof fpsSample.fps01Low === 'number' ? { fps01Low: fpsSample.fps01Low } : {}),
    ...(ftSeries && ftSeries.length > 0 ? { ftSeries } : {}),
    fpsAvailable: Boolean(fpsSample?.available),
    fpsState: metricStates.fps.state,
    fpsReason: fpsSample?.reason || metricStates.fps.reason || null,
    fpsProviderInstalled: Boolean(providerState?.installed),
    metricStates: compactMetricStatesMap(metricStates),
    ...(cpuVendor ? { cpuVendor } : {}),
    ...(cpuName ? { cpuName } : {}),
    cpuUsage: typeof hwSnapshot?.cpu?.usagePercent === 'number' ? hwSnapshot.cpu.usagePercent : null,
    cpuTemp:
      typeof hwSnapshot?.cpu?.temperatureCelsius === 'number' && hwSnapshot.cpu.temperatureCelsius > 0
        ? hwSnapshot.cpu.temperatureCelsius
        : null,
    cpuFreqGhz:
      typeof hwSnapshot?.cpu?.clockSpeedGhz === 'number' && hwSnapshot.cpu.clockSpeedGhz > 0
        ? hwSnapshot.cpu.clockSpeedGhz
        : null,
    ...(typeof hwSnapshot?.cpu?.powerWatts === 'number' && hwSnapshot.cpu.powerWatts >= 0
      ? { cpuPowerW: hwSnapshot.cpu.powerWatts }
      : {}),
    ...(gpuVendor ? { gpuVendor } : {}),
    ...(gpuName ? { gpuName } : {}),
    gpuUsage: typeof gpu?.utilizationPercent === 'number' ? gpu.utilizationPercent : null,
    gpuTemp:
      typeof gpu?.temperatureCelsius === 'number' && gpu.temperatureCelsius > 0
        ? gpu.temperatureCelsius
        : null,
    gpuFreqMhz:
      typeof gpu?.clockSpeedMhz === 'number' && gpu.clockSpeedMhz > 0 ? gpu.clockSpeedMhz : null,
    ...(typeof gpu?.memoryClockMhz === 'number' && gpu.memoryClockMhz > 0
      ? { gpuMemClockMhz: gpu.memoryClockMhz }
      : {}),
    gpuPowerW:
      typeof gpu?.powerWatts === 'number' && gpu.powerWatts >= 0 ? gpu.powerWatts : null,
    ...(typeof gpu?.fanSpeedPercent === 'number' && gpu.fanSpeedPercent >= 0
      ? { gpuFanPct: gpu.fanSpeedPercent }
      : {}),
    ...(typeof gpu?.fanSpeedRpm === 'number' && gpu.fanSpeedRpm >= 0
      ? { gpuFanRpm: gpu.fanSpeedRpm }
      : {}),
    vramUsedMB: typeof gpu?.vramUsedMB === 'number' ? gpu.vramUsedMB : null,
    vramTotalMB: typeof gpu?.vramTotalMB === 'number' ? gpu.vramTotalMB : null,
    ramUsedBytes: typeof hwSnapshot?.ram?.usedBytes === 'number' ? hwSnapshot.ram.usedBytes : null,
    ramTotalBytes: typeof hwSnapshot?.ram?.totalBytes === 'number' ? hwSnapshot.ram.totalBytes : null,
    ramUsagePercent:
      typeof hwSnapshot?.ram?.usagePercent === 'number' ? hwSnapshot.ram.usagePercent : null,
    netDownBytesPerSec:
      typeof hwSnapshot?.network?.totalDownloadBytesPerSec === 'number'
        ? hwSnapshot.network.totalDownloadBytesPerSec
        : null,
    netUpBytesPerSec:
      typeof hwSnapshot?.network?.totalUploadBytesPerSec === 'number'
        ? hwSnapshot.network.totalUploadBytesPerSec
        : null,
  };
}

function estimateOverlayWindowSize(profile) {
  const visual = profile?.visual || {};
  const padding = Number(visual.padding) || 10;
  if (visual.theme === 'telemetry_card') {
    return {
      width: Math.max(296, 282 + padding),
      height: visual.showDateTime !== false ? 368 : 334,
    };
  }
  if (visual.theme === 'classic_osd') {
    return {
      width: Math.max(292, 278 + padding),
      height: visual.showDateTime !== false ? 396 : 368,
    };
  }
  const enabledCount = Array.isArray(profile?.metrics)
    ? profile.metrics.filter((m) => m && m.enabled).length
    : 6;
  const isCompact = visual.layoutMode === 'compact';
  const fontSize = Number(visual.fontSize) || 12;
  const rowGap = Number(visual.rowGap) || 6;
  const cols =
    visual.columns === 1 || visual.columns === 2 || visual.columns === 3
      ? visual.columns
      : isCompact
      ? Math.min(4, Math.max(2, enabledCount))
      : 1;

  const hasGraphs =
    Boolean(visual.showGraphs) &&
    Array.isArray(profile?.metrics) &&
    profile.metrics.some((m) => m.enabled && m.showGraph);

  if (isCompact && cols >= 2) {
    const rows = Math.max(1, Math.ceil(Math.max(1, enabledCount) / cols));
    const width = Math.min(920, Math.max(240, cols * 124 + padding * 2));
    const rowH = Math.round(fontSize * 1.9) + (hasGraphs ? 14 : 0);
    const headerH = visual.showHeader ? 28 : 0;
    const height = Math.max(46, rows * rowH + Math.max(0, rows - 1) * rowGap + padding * 2 + headerH);
    return { width, height };
  }

  const colCount = typeof cols === 'number' ? cols : 1;
  const rows = Math.max(1, Math.ceil(Math.max(1, enabledCount) / colCount));
  const colWidth = hasGraphs ? 255 : 220;
  const width = Math.max(200, colCount * colWidth + padding * 2);
  const rowH = Math.round(fontSize * 1.75) + (hasGraphs ? 18 : 0);
  const headerH = visual.showHeader ? 30 : 0;
  const height = Math.max(64, rows * rowH + Math.max(0, rows - 1) * rowGap + padding * 2 + headerH + 8);
  return { width, height };
}

function createOverlayManager({
  electronApp,
  BrowserWindowCtor,
  screenApi,
  globalShortcutApi,
  getMainWindow,
  getUserDataPath,
  hardwareMonitor,
  syncStartWithOs,
  onTraySyncNeeded,
  onBackgroundExited,
  processSampler = sampleRunningProcesses,
  fpsProbe = createFpsProbe(),
  providerManager = null,
  platform = process.platform,
  env = process.env,
  getRelaunchSpec = null,
  onReleaseSingleInstanceLock = null,
  onReclaimSingleInstanceLock = null,
  onRequestRelaunchExit = null,
} = {}) {
  const isSupportedPlatform = platform === 'win32';
  const effectiveProviderManager =
    providerManager ||
    createTelemetryProviderManager({
      getUserDataPath,
      platform,
      env,
      getRelaunchSpec,
      onReleaseSingleInstanceLock,
      onReclaimSingleInstanceLock,
      onRequestRelaunchExit,
    });
  let config = createDefaultOverlayConfig();
  let overlayWindow = null;
  let overlayReady = false;
  let readyFallbackTimer = null;
  let postShowBoundsTimers = [];
  let isMainWindowOpen = true;
  let isQuitting = false;
  let activeGame = null;
  let autoHideApp = null;
  let lastHardwareSnapshot = null;
  let lastFpsSample = null;
  let lastPayloadBytes = 0;
  let lastTelemetryPushAt = 0;
  let lastConfigSignature = '';
  let registeredHotkeys = [];
  let gameWatchTimer = null;
  let fpsTimer = null;
  let telemetryPushTimer = null;
  let isSamplingProcesses = false;
  let isSamplingFps = false;
  let lastError = null;
  let activeProcessCount = 0;
  let prevCpuSample = process.cpuUsage();
  let prevCpuTimeNs = process.hrtime.bigint();
  let lastMeasuredMainCpuPercent = 0;

  const overlayHtmlPath = path.join(__dirname, 'overlay.html');
  const allowedOverlayUrl = pathToFileURL(path.resolve(overlayHtmlPath)).href;
  const overlayPreloadPath = path.join(__dirname, 'overlayPreload.cjs');

  function getConfigPath() {
    const base = typeof getUserDataPath === 'function' ? getUserDataPath() : null;
    if (!base) return null;
    return path.join(base, 'overlay-config.json');
  }

  function loadConfigFromDisk() {
    const filePath = getConfigPath();
    if (!filePath) return;
    try {
      if (fs.existsSync(filePath)) {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        config = normalizeOverlayConfig(raw);
        if (config.behavior.startMonitoringOnLaunch && !config.enabled && raw?.enabled !== false) {
          config.enabled = true;
        }
      }
    } catch {
      config = createDefaultOverlayConfig();
    }
  }

  function saveConfigToDisk() {
    const filePath = getConfigPath();
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf8');
    } catch {
      // ignore disk write error cleanly
    }
  }

  function getEffectiveProfile() {
    if (activeGame?.action === 'use-profile' && activeGame.profileId) {
      return getActiveProfile(config, activeGame.profileId);
    }
    return getActiveProfile(config);
  }

  function computeShouldDisplayOverlay() {
    if (!isSupportedPlatform || isQuitting || !config.enabled || !config.visible) return false;
    if (autoHideApp) return false;
    if (activeGame && activeGame.action === 'hide') return false;

    const mode = config.behavior.mode;
    if (mode === 'in-game') {
      return Boolean(activeGame);
    }
    if (mode === 'desktop') {
      return Boolean(config.behavior.showOnDesktopWithoutGames || activeGame);
    }
    // 'both'
    return Boolean(activeGame || config.behavior.showOnDesktopWithoutGames);
  }

  function isMonitoringNeeded() {
    if (!isSupportedPlatform || isQuitting || !config.enabled || config.monitoringPaused) return false;
    if (computeShouldDisplayOverlay()) return true;
    // In desktop/both mode when enabled & not paused, monitoring stays active
    return config.behavior.mode === 'desktop' && Boolean(config.visible);
  }

  function needsProcessWatcher() {
    if (isQuitting || !config.enabled || config.monitoringPaused) return false;
    if (config.behavior.mode === 'in-game' || config.behavior.mode === 'both') return true;
    if (
      platform === 'win32' &&
      needsFpsProbe() &&
      config.behavior.fpsSourceMode === 'auto' &&
      !config.behavior.fpsTelemetryPath &&
      effectiveProviderManager.getState().installed
    ) {
      return true;
    }
    if (Array.isArray(config.behavior.autoHideApps) && config.behavior.autoHideApps.length > 0) {
      return true;
    }
    if (
      Array.isArray(config.behavior.perGameRules) &&
      config.behavior.perGameRules.some((r) => r.enabled !== false)
    ) {
      return true;
    }
    return false;
  }

  function needsFpsProbe() {
    if (isQuitting || !config.enabled || config.monitoringPaused) return false;
    if (!computeShouldDisplayOverlay()) return false;
    if (config.behavior.fpsSourceMode === 'disabled') return false;
    const profile = getEffectiveProfile();
    return Boolean(
      profile?.metrics?.some(
        (m) => m.enabled && (m.id === 'fps' || m.id === 'frametime' || m.id === 'fps_avg' || m.id === 'fps_1_low')
      )
    );
  }

  function getDisplays() {
    if (!screenApi || typeof screenApi.getAllDisplays !== 'function') {
      return [
        {
          id: 'primary',
          label: 'Primary Display',
          isPrimary: true,
          scaleFactor: 1,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        },
      ];
    }
    try {
      const primary =
        typeof screenApi.getPrimaryDisplay === 'function' ? screenApi.getPrimaryDisplay() : null;
      const all = screenApi.getAllDisplays() || [];
      return all.map((d, idx) => ({
        id: String(d.id),
        label: d.label || `Display ${idx + 1}${primary && d.id === primary.id ? ' (Primary)' : ''}`,
        isPrimary: Boolean(primary && d.id === primary.id),
        scaleFactor: Number(d.scaleFactor) || 1,
        bounds: { ...d.bounds },
        workArea: { ...d.workArea },
      }));
    } catch {
      return [];
    }
  }

  function getPrimaryDisplayObj() {
    const displays = getDisplays();
    return displays.find((d) => d.isPrimary) || displays[0] || null;
  }

  function getResolvedBoundsForProfile(profile) {
    const displays = getDisplays();
    const primary = getPrimaryDisplayObj();
    const est = estimateOverlayWindowSize(profile);
    return resolveOverlayDisplayBounds({
      displays,
      primaryDisplay: primary,
      position: profile?.position,
      overlayWidth: est.width,
      overlayHeight: est.height,
    });
  }

  function getResourceStats() {
    const mem = process.memoryUsage();
    const mainRssMB = Number((mem.rss / (1024 * 1024)).toFixed(1));
    const nowNs = process.hrtime.bigint();
    const elapsedUs = Number(nowNs - prevCpuTimeNs) / 1000;
    if (elapsedUs >= 250000) {
      const cpuDelta = process.cpuUsage(prevCpuSample);
      prevCpuSample = process.cpuUsage();
      prevCpuTimeNs = nowNs;
      lastMeasuredMainCpuPercent = Number(
        Math.min(100, Math.max(0, ((cpuDelta.user + cpuDelta.system) / elapsedUs) * 100)).toFixed(2)
      );
    }

    let overlayRssMB = 0;
    let overlayCpuPercent = 0;
    let totalAppRssMB = mainRssMB;

    try {
      if (electronApp && typeof electronApp.getAppMetrics === 'function') {
        const metrics = electronApp.getAppMetrics() || [];
        totalAppRssMB = Number(
          metrics.reduce((acc, m) => acc + Number(m?.memory?.workingSetSize || 0) / 1024, 0).toFixed(1)
        );
        if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.webContents) {
          const overlayPid =
            typeof overlayWindow.webContents.getOSProcessId === 'function'
              ? overlayWindow.webContents.getOSProcessId()
              : null;
          if (overlayPid) {
            const match = metrics.find((m) => Number(m?.pid) === Number(overlayPid));
            if (match) {
              overlayRssMB = Number((Number(match.memory?.workingSetSize || 0) / 1024).toFixed(1));
              overlayCpuPercent = Number(Number(match.cpu?.percentCPUUsage || 0).toFixed(2));
            }
          }
        }
      }
    } catch {
      // ignore metrics read error
    }

    const provState = effectiveProviderManager.getState();
    return {
      overlayRssMB,
      overlayCpuPercent,
      mainCpuPercent: lastMeasuredMainCpuPercent,
      mainRssMB,
      totalAppRssMB,
      activeTimers:
        (gameWatchTimer ? 1 : 0) + (fpsTimer ? 1 : 0) + (telemetryPushTimer ? 1 : 0),
      activeWatchers: fpsProbe.isWatching?.() ? 1 : 0,
      providerSessionActive: Boolean(provState?.sessionActive),
      providerPid: provState?.sessionPid || null,
      lastPayloadBytes,
      windowCreated: Boolean(overlayWindow && !overlayWindow.isDestroyed()),
    };
  }

  function getRuntimeState() {
    const shouldDisplay = computeShouldDisplayOverlay();
    const effectiveProfile = getEffectiveProfile();
    const providerState = effectiveProviderManager.getState();
    const hwSnapshot = lastHardwareSnapshot || hardwareMonitor?.getLastSnapshot?.() || null;
    const metricStates = buildOverlayMetricStates({
      hwSnapshot,
      fpsSample: lastFpsSample,
      providerState,
      platform,
      fpsSourceMode: config.behavior.fpsSourceMode,
    });
    const fpsState = metricStates.fps.state;

    return {
      config,
      effectiveProfileId: effectiveProfile.id,
      shouldDisplay,
      windowCreated: Boolean(overlayWindow && !overlayWindow.isDestroyed()),
      windowVisible: Boolean(
        overlayWindow &&
          !overlayWindow.isDestroyed() &&
          (typeof overlayWindow.isVisible !== 'function' || overlayWindow.isVisible())
      ),
      backgroundActive: Boolean(config.enabled && !isMainWindowOpen),
      monitoringActive: Boolean(hardwareMonitor?.isActive?.()),
      monitoringPaused: Boolean(config.monitoringPaused),
      activeGame,
      autoHideApp,
      activeProcessCount,
      compatibility: getOverlayPlatformCompatibility(platform, env),
      displays: getDisplays(),
      providerState,
      metricStates,
      fpsStatus: lastFpsSample || {
        available: false,
        state: fpsState,
        fps: null,
        frametimeMs: null,
        fpsAvg: null,
        fps1Low: null,
        source: null,
        reason: metricStates.fps.reason,
      },
      lastError,
      resourceStats: getResourceStats(),
    };
  }

  function emitStateToMainWindow() {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (win && !win.isDestroyed() && win.webContents) {
      try {
        win.webContents.send('overlay:state', getRuntimeState());
      } catch {
        // ignore closed window error
      }
    }
    if (typeof onTraySyncNeeded === 'function') {
      try {
        onTraySyncNeeded();
      } catch {
        // ignore tray sync failure
      }
    }
  }

  function pushConfigToOverlayWindow(force = false) {
    if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return;
    const profile = getEffectiveProfile();
    const sig = JSON.stringify({
      profile,
      monitoringPaused: config.monitoringPaused,
      mode: config.behavior.mode,
    });
    if (!force && sig === lastConfigSignature) return;
    lastConfigSignature = sig;
    try {
      overlayWindow.webContents.send('overlay:config', {
        profile,
        monitoringPaused: config.monitoringPaused,
        mode: config.behavior.mode,
      });
    } catch {
      // ignore closed window error
    }
  }

  function buildCurrentTelemetryPacket() {
    return buildOverlayTelemetryPacket({
      hwSnapshot: lastHardwareSnapshot || hardwareMonitor?.getLastSnapshot?.() || null,
      fpsSample: lastFpsSample,
      providerState: effectiveProviderManager.getState(),
      monitoringPaused: config.monitoringPaused,
      activeGame,
      mode: config.behavior.mode,
      platform,
      fpsSourceMode: config.behavior.fpsSourceMode,
    });
  }

  function pushTelemetryToOverlayWindow() {
    if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return;
    const packet = buildCurrentTelemetryPacket();
    try {
      const rawJson = JSON.stringify(packet);
      lastPayloadBytes = Buffer.byteLength(rawJson, 'utf8');
      lastTelemetryPushAt = Date.now();
      overlayWindow.webContents.send('overlay:data', packet);
    } catch {
      // ignore send error
    }
  }

  function clearOverlayWindowSyncTimers() {
    if (readyFallbackTimer) {
      clearTimeout(readyFallbackTimer);
      readyFallbackTimer = null;
    }
    while (postShowBoundsTimers.length > 0) {
      const t = postShowBoundsTimers.pop();
      if (t) clearTimeout(t);
    }
  }

  function applyWindowBounds(bounds) {
    if (!overlayWindow || overlayWindow.isDestroyed() || !bounds) return;
    const wasResizable =
      typeof overlayWindow.isResizable === 'function' ? Boolean(overlayWindow.isResizable()) : false;
    if (typeof overlayWindow.setResizable === 'function') {
      try {
        overlayWindow.setResizable(true);
      } catch {
        // ignore
      }
    }
    try {
      if (typeof overlayWindow.setBounds === 'function') {
        overlayWindow.setBounds({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        });
      }
      if (typeof overlayWindow.setSize === 'function') {
        overlayWindow.setSize(bounds.width, bounds.height);
      }
      if (typeof overlayWindow.setPosition === 'function') {
        overlayWindow.setPosition(bounds.x, bounds.y);
      }
    } catch {
      // Wayland / headless fallback
    } finally {
      if (typeof overlayWindow.setResizable === 'function' && !wasResizable) {
        try {
          overlayWindow.setResizable(false);
        } catch {
          // ignore
        }
      }
    }
  }

  function applyWindowAttributes() {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const profile = getEffectiveProfile();
    const bounds = getResolvedBoundsForProfile(profile);

    applyWindowBounds(bounds);

    const alwaysOnTop = Boolean(profile.position.alwaysOnTop);
    try {
      overlayWindow.setAlwaysOnTop(alwaysOnTop, 'screen-saver');
    } catch {
      try {
        overlayWindow.setAlwaysOnTop(alwaysOnTop);
      } catch {
        // ignore
      }
    }

    try {
      if (typeof overlayWindow.setVisibleOnAllWorkspaces === 'function') {
        overlayWindow.setVisibleOnAllWorkspaces(alwaysOnTop, { visibleOnFullScreen: true });
      }
    } catch {
      // ignore platform unsupported
    }

    const clickThrough = Boolean(profile.position.clickThrough);
    try {
      overlayWindow.setIgnoreMouseEvents(clickThrough, { forward: false });
      if (typeof overlayWindow.setFocusable === 'function') {
        overlayWindow.setFocusable(!clickThrough);
      }
    } catch {
      // ignore
    }
  }

  function showOverlayWindowNow() {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const alreadyVisible =
      typeof overlayWindow.isVisible === 'function' && overlayWindow.isVisible();
    if (!alreadyVisible) {
      if (typeof overlayWindow.showInactive === 'function') {
        overlayWindow.showInactive();
      } else if (typeof overlayWindow.show === 'function') {
        overlayWindow.show();
      }
    }
    // Re-apply bounds after mapping so window placement & opacity remain exact
    applyWindowAttributes();
  }

  function destroyOverlayWindow() {
    clearOverlayWindowSyncTimers();
    overlayReady = false;
    lastConfigSignature = '';
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      try {
        overlayWindow.destroy();
      } catch {
        // ignore
      }
    }
    overlayWindow = null;
  }

  function createOrShowOverlayWindow() {
    const profile = getEffectiveProfile();
    const bounds = getResolvedBoundsForProfile(profile);

    if (!overlayWindow || overlayWindow.isDestroyed()) {
      if (!BrowserWindowCtor) return;
      clearOverlayWindowSyncTimers();
      overlayReady = false;
      lastConfigSignature = '';
      overlayWindow = new BrowserWindowCtor({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        movable: true,
        minimizable: false,
        maximizable: false,
        closable: true,
        skipTaskbar: true,
        focusable: !profile.position.clickThrough,
        alwaysOnTop: Boolean(profile.position.alwaysOnTop),
        show: false,
        webPreferences: {
          preload: overlayPreloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          webviewTag: false,
          backgroundThrottling: false,
        },
      });

      const winRef = overlayWindow;
      const markReadyAndSync = (forcePush = true) => {
        if (!overlayWindow || overlayWindow !== winRef || overlayWindow.isDestroyed()) return;
        if (readyFallbackTimer) {
          clearTimeout(readyFallbackTimer);
          readyFallbackTimer = null;
        }
        const becameReady = !overlayReady;
        overlayReady = true;
        applyWindowAttributes();
        pushConfigToOverlayWindow(forcePush || becameReady);
        pushTelemetryToOverlayWindow();
        if (computeShouldDisplayOverlay()) {
          showOverlayWindowNow();
        }
      };

      if (overlayWindow.webContents) {
        overlayWindow.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
        overlayWindow.webContents.on?.('will-attach-webview', (event) => {
          event.preventDefault();
        });
        overlayWindow.webContents.on?.('will-navigate', (event, navUrl) => {
          if (typeof navUrl !== 'string' || navUrl.split('#')[0] !== allowedOverlayUrl) {
            event.preventDefault();
          }
        });
        overlayWindow.webContents.on?.('did-finish-load', () => {
          markReadyAndSync(true);
        });
      }

      overlayWindow.on('closed', () => {
        clearOverlayWindowSyncTimers();
        if (overlayWindow === winRef) {
          overlayWindow = null;
        }
        overlayReady = false;
        lastConfigSignature = '';
      });

      overlayWindow.on('ready-to-show', () => {
        markReadyAndSync(true);
      });

      if (typeof overlayWindow.loadFile === 'function') {
        void overlayWindow.loadFile(overlayHtmlPath);
      }

      // On some Linux compositors transparent windows with show:false never emit ready-to-show
      readyFallbackTimer = setTimeout(() => {
        readyFallbackTimer = null;
        markReadyAndSync(true);
      }, 350);
      if (typeof readyFallbackTimer.unref === 'function') readyFallbackTimer.unref();
      return;
    }

    if (!overlayReady && overlayWindow.webContents?.isLoading?.() === false) {
      overlayReady = true;
    }
    applyWindowAttributes();
    pushConfigToOverlayWindow(false);
    showOverlayWindowNow();
    pushTelemetryToOverlayWindow();
  }

  function hideOrDestroyOverlayWindow() {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    if (config.behavior.destroyWindowWhenHidden) {
      destroyOverlayWindow();
    } else if (typeof overlayWindow.hide === 'function') {
      overlayWindow.hide();
    }
  }

  let processScanPromise = null;
  let processScanQueued = false;

  async function runProcessScanOnce() {
    if (!needsProcessWatcher()) return;
    if (processScanPromise) {
      processScanQueued = true;
      return processScanPromise;
    }
    processScanPromise = (async () => {
      isSamplingProcesses = true;
      try {
        do {
          processScanQueued = false;
          const processes = await processSampler({ platform });
          activeProcessCount = processes.length;
          const matched = matchRunningProcesses({
            processes,
            perGameRules: config.behavior.perGameRules,
            autoHideApps: config.behavior.autoHideApps,
          });

          const prevGameSig = JSON.stringify(activeGame);
          const nextGameSig = JSON.stringify(matched.activeGame);
          const prevHideSig = JSON.stringify(autoHideApp);
          const nextHideSig = JSON.stringify(matched.autoHideApp);

          if (prevGameSig !== nextGameSig || prevHideSig !== nextHideSig) {
            activeGame = matched.activeGame;
            autoHideApp = matched.autoHideApp;
            reconcileRuntimeState();
          }
        } while (processScanQueued && needsProcessWatcher());
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Process watcher error';
      } finally {
        isSamplingProcesses = false;
        processScanPromise = null;
      }
    })();
    return processScanPromise;
  }

  let fpsProbePromise = null;

  async function runFpsProbeOnce() {
    if (!needsFpsProbe()) return;
    if (fpsProbePromise) return fpsProbePromise;
    fpsProbePromise = (async () => {
      isSamplingFps = true;
      try {
        const provState = effectiveProviderManager.getState();
        // If PresentMon live ETW stream is actively producing samples for the running game, prefer it
        if (
          platform === 'win32' &&
          config.behavior.fpsSourceMode === 'auto' &&
          !config.behavior.fpsTelemetryPath &&
          provState.sessionActive
        ) {
          const streamSample = effectiveProviderManager.getLatestPresentMonSample();
          if (streamSample) {
            lastFpsSample = streamSample;
            if (computeShouldDisplayOverlay()) pushTelemetryToOverlayWindow();
            return;
          }
        }

        const sample = await fpsProbe.sample({
          fpsSourceMode: config.behavior.fpsSourceMode,
          fpsTelemetryPath: config.behavior.fpsTelemetryPath,
          platform,
          providerStatus: provState,
          mangohudLogDir: provState?.mangohudLogDir || null,
        });
        if (isQuitting || !needsFpsProbe()) return;
        if (!sample.available && !config.behavior.fpsTelemetryPath && provState?.sessionError) {
          lastFpsSample = {
            ...sample,
            state: provState.permissionState === 'permission_required' ? 'permission_required' : 'error',
            source: 'presentmon',
            reason: provState.sessionError,
          };
        } else {
          lastFpsSample = sample;
        }

        // Attach event-driven watcher when reading a file or MangoHud log folder
        const watchTarget =
          config.behavior.fpsTelemetryPath ||
          (platform === 'linux' && config.behavior.fpsSourceMode === 'auto' && provState?.mangohudLogDir
            ? findNewestActiveCsvInDir(provState.mangohudLogDir, 4500) || provState.mangohudLogDir
            : '');
        if (watchTarget) {
          fpsProbe.startWatching?.({
            targetPath: watchTarget,
            onChange: () => {
              if (needsFpsProbe()) {
                void runFpsProbeOnce();
              }
            },
          });
        } else {
          fpsProbe.stopWatching?.();
        }

        if (computeShouldDisplayOverlay()) {
          pushTelemetryToOverlayWindow();
        }
      } finally {
        isSamplingFps = false;
        fpsProbePromise = null;
      }
    })();
    return fpsProbePromise;
  }

  function syncTimers() {
    if (isQuitting) {
      stopAllBackgroundTimers();
      return;
    }
    // 1. Game / Auto-hide process watcher timer
    if (needsProcessWatcher()) {
      const watchMs = config.behavior.gameWatchIntervalMs;
      if (!gameWatchTimer || gameWatchTimer._intervalMs !== watchMs) {
        if (gameWatchTimer) clearInterval(gameWatchTimer);
        const timer = setInterval(() => {
          void runProcessScanOnce();
        }, watchMs);
        timer._intervalMs = watchMs;
        gameWatchTimer = timer;
        void runProcessScanOnce();
      }
    } else {
      if (gameWatchTimer) {
        clearInterval(gameWatchTimer);
        gameWatchTimer = null;
      }
      if (!config.monitoringPaused) {
        activeGame = null;
        autoHideApp = null;
      }
    }

    // 2. Trusted Provider Session + Event-Driven FPS Watcher
    const wantFps = needsFpsProbe();
    const provState = effectiveProviderManager.getState();
    const shouldStreamPresentMon =
      wantFps &&
      platform === 'win32' &&
      config.behavior.fpsSourceMode === 'auto' &&
      !config.behavior.fpsTelemetryPath &&
      Boolean(activeGame?.pid) &&
      provState.installed &&
      provState.permissionState !== 'permission_required';

    if (shouldStreamPresentMon) {
      effectiveProviderManager.startPresentMonSession({
        pid: activeGame.pid,
        intervalMs: config.behavior.updateIntervalMs,
        onSample: (sample) => {
          lastFpsSample = sample;
          if (computeShouldDisplayOverlay()) {
            pushTelemetryToOverlayWindow();
          }
          if (sample?.state === 'permission_required' || sample?.state === 'error') {
            emitStateToMainWindow();
          }
        },
        onSessionEnded: ({ error, permissionDenied } = {}) => {
          if (!error && lastFpsSample?.source === 'presentmon_etw') {
            lastFpsSample = {
              available: false,
              state: 'unavailable',
              fps: null,
              frametimeMs: null,
              fpsAvg: null,
              fps1Low: null,
              source: null,
              reason: 'PresentMon session ended cleanly',
            };
          } else if (permissionDenied || error) {
            lastFpsSample = {
              available: false,
              state: permissionDenied ? 'permission_required' : 'error',
              fps: null,
              frametimeMs: null,
              fpsAvg: null,
              fps1Low: null,
              source: 'presentmon',
              reason: error || 'PresentMon ETW session ended unexpectedly',
            };
          }
          if (computeShouldDisplayOverlay()) {
            pushTelemetryToOverlayWindow();
          }
          emitStateToMainWindow();
        },
      });
    } else {
      effectiveProviderManager.stopPresentMonSession();
    }

    if (wantFps && !shouldStreamPresentMon) {
      const watchActive = fpsProbe.isWatching?.();
      // When event-driven fs.watch is active on the telemetry file, poll less aggressively (4s stale watchdog); otherwise poll at updateIntervalMs
      const fpsMs = watchActive
        ? Math.max(2500, config.behavior.updateIntervalMs * 2)
        : Math.max(500, config.behavior.updateIntervalMs);
      if (!fpsTimer || fpsTimer._intervalMs !== fpsMs) {
        if (fpsTimer) clearInterval(fpsTimer);
        const timer = setInterval(() => {
          void runFpsProbeOnce();
        }, fpsMs);
        timer._intervalMs = fpsMs;
        fpsTimer = timer;
        void runFpsProbeOnce();
      }
    } else {
      if (fpsTimer) {
        clearInterval(fpsTimer);
        fpsTimer = null;
      }
      if (!wantFps) {
        fpsProbe.stopWatching?.();
        if (!config.enabled || config.monitoringPaused) {
          lastFpsSample = null;
        }
      }
    }

    // 3. Hardware Monitor shared coordinator
    if (hardwareMonitor) {
      if (isMonitoringNeeded()) {
        const targetIntervalMs = Math.max(1000, config.behavior.updateIntervalMs);
        if (!hardwareMonitor.isActive()) {
          void hardwareMonitor.start(targetIntervalMs);
        } else if (hardwareMonitor.getRuntimeStats?.().intervalMs !== targetIntervalMs) {
          hardwareMonitor.setIntervalMs(targetIntervalMs);
        }
      } else if (!isMainWindowOpen) {
        // Main window closed AND overlay does not need monitoring -> stop hardware polling immediately!
        if (hardwareMonitor.isActive()) {
          hardwareMonitor.stop();
        }
      }
    }

    // 4. Lightweight telemetry push fallback ONLY when hardwareMonitor is inactive or polling slower than pushMs
    const pushMs = Math.max(500, config.behavior.updateIntervalMs);
    const hwIntervalMs = Number(hardwareMonitor?.getRuntimeStats?.()?.intervalMs) || 1500;
    const hwDrivesPushes = Boolean(hardwareMonitor?.isActive?.()) && hwIntervalMs <= pushMs;
    if (computeShouldDisplayOverlay() && !config.monitoringPaused && !hwDrivesPushes) {
      if (!telemetryPushTimer || telemetryPushTimer._intervalMs !== pushMs) {
        if (telemetryPushTimer) clearInterval(telemetryPushTimer);
        const timer = setInterval(() => {
          if (Date.now() - lastTelemetryPushAt >= pushMs * 0.85) {
            pushTelemetryToOverlayWindow();
          }
        }, pushMs);
        timer._intervalMs = pushMs;
        telemetryPushTimer = timer;
      }
    } else if (telemetryPushTimer) {
      clearInterval(telemetryPushTimer);
      telemetryPushTimer = null;
    }
  }

  function unregisterHotkeys() {
    if (!globalShortcutApi || typeof globalShortcutApi.unregister !== 'function') {
      registeredHotkeys = [];
      return;
    }
    for (const acc of registeredHotkeys) {
      try {
        globalShortcutApi.unregister(acc);
      } catch {
        // ignore unregister errors
      }
    }
    registeredHotkeys = [];
  }

  function syncHotkeys() {
    unregisterHotkeys();
    if (!config.enabled || !globalShortcutApi || typeof globalShortcutApi.register !== 'function') {
      return;
    }
    const compat = getOverlayPlatformCompatibility(platform, env);
    if (!compat.supportsGlobalHotkeys) {
      return;
    }
    const bindings = [
      { acc: config.behavior.hotkeys.toggleVisibility, handler: () => toggleVisibility() },
      { acc: config.behavior.hotkeys.togglePauseMonitoring, handler: () => togglePauseMonitoring() },
      { acc: config.behavior.hotkeys.toggleClickThrough, handler: () => toggleClickThrough() },
    ];
    for (const { acc, handler } of bindings) {
      if (!acc || registeredHotkeys.includes(acc)) continue;
      try {
        const ok = globalShortcutApi.register(acc, handler);
        if (ok) registeredHotkeys.push(acc);
      } catch {
        // ignore conflicting OS shortcut cleanly
      }
    }
  }

  function reconcileRuntimeState() {
    syncTimers();
    const shouldDisplay = computeShouldDisplayOverlay();
    if (shouldDisplay) {
      createOrShowOverlayWindow();
    } else {
      hideOrDestroyOverlayWindow();
    }
    syncHotkeys();
    emitStateToMainWindow();
  }

  function onHardwareSnapshot(snapshot) {
    lastHardwareSnapshot = snapshot;
    if (computeShouldDisplayOverlay()) {
      pushTelemetryToOverlayWindow();
    }
  }

  function init() {
    isQuitting = false;
    loadConfigFromDisk();
    if (!isSupportedPlatform) {
      config = normalizeOverlayConfig({
        ...config,
        enabled: false,
        monitoringPaused: false,
      });
      stopAllBackgroundTimers();
      destroyOverlayWindow();
      emitStateToMainWindow();
      return getRuntimeState();
    }
    reconcileRuntimeState();
    // Passive non-spawning provider check once on startup (or deferred); updates UI cleanly when complete
    void effectiveProviderManager.refreshDiscovery().then(() => {
      if (isQuitting) return;
      if (computeShouldDisplayOverlay()) syncTimers();
      emitStateToMainWindow();
    }).catch(() => {});
    return getRuntimeState();
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== 'object') return getRuntimeState();
    const prevStartOs = config.behavior.startWithOs;
    const merged = {
      ...config,
      ...patch,
      behavior: patch.behavior
        ? {
            ...config.behavior,
            ...patch.behavior,
            hotkeys: patch.behavior.hotkeys
              ? { ...config.behavior.hotkeys, ...patch.behavior.hotkeys }
              : config.behavior.hotkeys,
          }
        : config.behavior,
    };
    if (!isSupportedPlatform) {
      merged.enabled = false;
    }
    config = normalizeOverlayConfig(merged);
    saveConfigToDisk();
    if (
      isSupportedPlatform &&
      typeof syncStartWithOs === 'function' &&
      config.behavior.startWithOs !== prevStartOs
    ) {
      syncStartWithOs(config.behavior.startWithOs);
    }
    reconcileRuntimeState();
    return getRuntimeState();
  }

  function setEnabled(enabled) {
    if (!isSupportedPlatform) {
      lastError = 'Performance Overlay is available on Windows only.';
      config = normalizeOverlayConfig({
        ...config,
        enabled: false,
        monitoringPaused: false,
      });
      saveConfigToDisk();
      reconcileRuntimeState();
      return getRuntimeState();
    }
    lastError = null;
    const next = Boolean(enabled);
    config = normalizeOverlayConfig({
      ...config,
      enabled: next,
      visible: next ? true : config.visible,
      monitoringPaused: next ? config.monitoringPaused : false,
    });
    saveConfigToDisk();
    reconcileRuntimeState();
    return getRuntimeState();
  }

  function setVisible(visible) {
    config = normalizeOverlayConfig({ ...config, visible: Boolean(visible) });
    saveConfigToDisk();
    reconcileRuntimeState();
    return getRuntimeState();
  }

  function toggleVisibility() {
    return setVisible(!config.visible);
  }

  function setMode(mode) {
    if (!['in-game', 'desktop', 'both'].includes(mode)) return getRuntimeState();
    const showOnlyWhenGameRunning = mode === 'in-game';
    const showOnDesktopWithoutGames = mode !== 'in-game';
    return updateConfig({
      behavior: {
        mode,
        showOnlyWhenGameRunning,
        showOnDesktopWithoutGames,
      },
    });
  }

  function pauseMonitoring() {
    config = normalizeOverlayConfig({ ...config, monitoringPaused: true });
    saveConfigToDisk();
    reconcileRuntimeState();
    pushTelemetryToOverlayWindow();
    return getRuntimeState();
  }

  function resumeMonitoring() {
    config = normalizeOverlayConfig({ ...config, monitoringPaused: false });
    saveConfigToDisk();
    reconcileRuntimeState();
    pushTelemetryToOverlayWindow();
    return getRuntimeState();
  }

  function togglePauseMonitoring() {
    return config.monitoringPaused ? resumeMonitoring() : pauseMonitoring();
  }

  function setClickThrough(flag) {
    const profile = getEffectiveProfile();
    const updatedProfiles = config.profiles.map((p) =>
      p.id === profile.id
        ? { ...p, position: { ...p.position, clickThrough: Boolean(flag) } }
        : p
    );
    return updateConfig({ profiles: updatedProfiles });
  }

  function toggleClickThrough() {
    const profile = getEffectiveProfile();
    return setClickThrough(!profile.position.clickThrough);
  }

  function createOrUpdateProfile(profilePayload) {
    const incoming = profilePayload && typeof profilePayload === 'object' ? profilePayload : {};
    const id =
      typeof incoming.id === 'string' && incoming.id.trim()
        ? incoming.id.trim()
        : `profile-${Date.now()}`;
    const existingIdx = config.profiles.findIndex((p) => p.id === id);
    const nextProfile = createProfile(id, incoming.name || 'Custom Profile', incoming);
    const profiles =
      existingIdx >= 0
        ? config.profiles.map((p, idx) => (idx === existingIdx ? nextProfile : p))
        : [...config.profiles, nextProfile];
    return updateConfig({
      profiles,
      activeProfileId: incoming.activate ? nextProfile.id : config.activeProfileId,
    });
  }

  function deleteProfile(profileId) {
    if (config.profiles.length <= 1) return getRuntimeState();
    const remaining = config.profiles.filter((p) => p.id !== profileId);
    const nextActiveId =
      config.activeProfileId === profileId ? remaining[0].id : config.activeProfileId;
    const nextRules = normalizePerGameRules(
      config.behavior.perGameRules.map((r) =>
        r.profileId === profileId
          ? { ...r, profileId: null, action: r.action === 'use-profile' ? 'show' : r.action }
          : r
      )
    );
    return updateConfig({
      profiles: remaining,
      activeProfileId: nextActiveId,
      behavior: { perGameRules: nextRules },
    });
  }

  function duplicateProfile(profileId, newName = null) {
    const src = config.profiles.find((p) => p.id === profileId);
    if (!src) return getRuntimeState();
    const copy = createProfile(`profile-${Date.now()}`, newName || `${src.name} (Copy)`, {
      metrics: src.metrics,
      visual: src.visual,
      position: src.position,
      isDefault: false,
    });
    return updateConfig({
      profiles: [...config.profiles, copy],
      activeProfileId: copy.id,
    });
  }

  function switchProfile(profileId) {
    if (!config.profiles.some((p) => p.id === profileId)) return getRuntimeState();
    return updateConfig({ activeProfileId: profileId });
  }

  function saveDraggedPosition(rawPos) {
    if (!rawPos || typeof rawPos !== 'object') return getRuntimeState();
    const profile = getEffectiveProfile();
    const displays = getDisplays();
    const absX = Number(rawPos.x);
    const absY = Number(rawPos.y);
    if (!Number.isFinite(absX) || !Number.isFinite(absY)) return getRuntimeState();

    // Find display containing dragged coordinate
    const matchedDisplay =
      displays.find((d) => {
        const b = d.workArea || d.bounds;
        return absX >= b.x - 40 && absX <= b.x + b.width && absY >= b.y - 40 && absY <= b.y + b.height;
      }) || getPrimaryDisplayObj();

    const area = matchedDisplay?.workArea || matchedDisplay?.bounds || { x: 0, y: 0 };
    const relX = Math.max(0, Math.round(absX - area.x));
    const relY = Math.max(0, Math.round(absY - area.y));
    const displayId = matchedDisplay?.isPrimary ? 'primary' : String(matchedDisplay?.id || 'primary');

    const updatedProfiles = config.profiles.map((p) =>
      p.id === profile.id
        ? {
            ...p,
            position: {
              ...p.position,
              anchor: 'custom',
              x: relX,
              y: relY,
              displayId,
            },
          }
        : p
    );
    config = normalizeOverlayConfig({ ...config, profiles: updatedProfiles });
    saveConfigToDisk();
    emitStateToMainWindow();
    return getRuntimeState();
  }

  function onMainWindowClosed() {
    isMainWindowOpen = false;
    if (!isMonitoringNeeded() && hardwareMonitor?.isActive?.()) {
      hardwareMonitor.stop();
    }
    emitStateToMainWindow();
  }

  function onMainWindowShown() {
    isMainWindowOpen = true;
    emitStateToMainWindow();
  }

  function shouldKeepBackgroundAlive() {
    return Boolean(isSupportedPlatform && !isQuitting && config.enabled);
  }

  function stopAllBackgroundTimers() {
    if (gameWatchTimer) {
      clearInterval(gameWatchTimer);
      gameWatchTimer = null;
    }
    if (fpsTimer) {
      clearInterval(fpsTimer);
      fpsTimer = null;
    }
    if (telemetryPushTimer) {
      clearInterval(telemetryPushTimer);
      telemetryPushTimer = null;
    }
    fpsProbe.stopWatching?.();
    effectiveProviderManager.stopPresentMonSession();
  }

  function exitBackgroundService() {
    config = normalizeOverlayConfig({
      ...config,
      enabled: false,
      monitoringPaused: false,
    });
    saveConfigToDisk();
    stopAllBackgroundTimers();
    effectiveProviderManager.shutdown();
    unregisterHotkeys();
    destroyOverlayWindow();
    activeGame = null;
    autoHideApp = null;
    lastFpsSample = null;
    if (!isMainWindowOpen && hardwareMonitor?.isActive?.()) {
      hardwareMonitor.stop();
    }
    emitStateToMainWindow();
    if (!isMainWindowOpen && typeof onBackgroundExited === 'function') {
      onBackgroundExited();
    }
    return getRuntimeState();
  }

  function shutdown() {
    isQuitting = true;
    stopAllBackgroundTimers();
    effectiveProviderManager.shutdown();
    unregisterHotkeys();
    destroyOverlayWindow();
  }

  function isOverlaySender(event) {
    if (
      !overlayWindow ||
      overlayWindow.isDestroyed() ||
      event?.sender !== overlayWindow.webContents
    ) {
      return false;
    }
    const frameUrl = event?.senderFrame?.url;
    if (typeof frameUrl !== 'string') return false;
    return frameUrl.split('#')[0] === allowedOverlayUrl;
  }

  function registerIpc(ipcMain, isTrustedSender) {
    ipcMain.handle('overlay:get-state', (event) => {
      if (!isTrustedSender(event)) return null;
      return getRuntimeState();
    });

    ipcMain.handle('overlay:update-config', (event, patch) => {
      if (!isTrustedSender(event)) return null;
      return updateConfig(patch);
    });

    ipcMain.handle('overlay:set-enabled', (event, enabled) => {
      if (!isTrustedSender(event)) return null;
      return setEnabled(enabled);
    });

    ipcMain.handle('overlay:set-visible', (event, visible) => {
      if (!isTrustedSender(event)) return null;
      return setVisible(visible);
    });

    ipcMain.handle('overlay:set-mode', (event, mode) => {
      if (!isTrustedSender(event)) return null;
      return setMode(mode);
    });

    ipcMain.handle('overlay:pause-monitoring', (event) => {
      if (!isTrustedSender(event)) return null;
      return pauseMonitoring();
    });

    ipcMain.handle('overlay:resume-monitoring', (event) => {
      if (!isTrustedSender(event)) return null;
      return resumeMonitoring();
    });

    ipcMain.handle('overlay:set-click-through', (event, flag) => {
      if (!isTrustedSender(event)) return null;
      return setClickThrough(flag);
    });

    ipcMain.handle('overlay:upsert-profile', (event, profile) => {
      if (!isTrustedSender(event)) return null;
      return createOrUpdateProfile(profile);
    });

    ipcMain.handle('overlay:delete-profile', (event, profileId) => {
      if (!isTrustedSender(event)) return null;
      return deleteProfile(profileId);
    });

    ipcMain.handle('overlay:duplicate-profile', (event, payload) => {
      if (!isTrustedSender(event)) return null;
      return duplicateProfile(payload?.profileId, payload?.name || null);
    });

    ipcMain.handle('overlay:switch-profile', (event, profileId) => {
      if (!isTrustedSender(event)) return null;
      return switchProfile(profileId);
    });

    ipcMain.handle('overlay:exit-background', (event) => {
      if (!isTrustedSender(event)) return null;
      return exitBackgroundService();
    });

    ipcMain.handle('overlay:refresh-displays', (event) => {
      if (!isTrustedSender(event)) return [];
      return getDisplays();
    });

    ipcMain.handle('overlay:check-providers', async (event) => {
      if (!isTrustedSender(event)) return null;
      await effectiveProviderManager.refreshDiscovery();
      reconcileRuntimeState();
      return getRuntimeState();
    });

    ipcMain.handle('overlay:install-provider', async (event, payload) => {
      if (!isTrustedSender(event)) return null;
      const res = await effectiveProviderManager.installProvider({
        userConfirmed: Boolean(payload?.userConfirmed),
      });
      reconcileRuntimeState();
      return {
        ...res,
        runtimeState: getRuntimeState(),
      };
    });

    ipcMain.handle('overlay:configure-mangohud', async (event, payload) => {
      if (!isTrustedSender(event)) return null;
      const res = await effectiveProviderManager.configureMangoHudLogging({
        userConfirmed: Boolean(payload?.userConfirmed),
      });
      reconcileRuntimeState();
      return {
        ...res,
        runtimeState: getRuntimeState(),
      };
    });

    ipcMain.handle('overlay:relaunch-elevated', async (event, payload) => {
      if (!isTrustedSender(event)) return null;
      const res = await effectiveProviderManager.relaunchElevated({
        userConfirmed: Boolean(payload?.userConfirmed),
      });
      return {
        ...res,
        runtimeState: getRuntimeState(),
      };
    });

    ipcMain.handle('overlay:grant-perf-log-users', async (event, payload) => {
      if (!isTrustedSender(event)) return null;
      const res = await effectiveProviderManager.grantPerfLogUsersAccess({
        userConfirmed: Boolean(payload?.userConfirmed),
      });
      reconcileRuntimeState();
      return {
        ...res,
        runtimeState: getRuntimeState(),
      };
    });

    // Scoped IPC strictly for the lightweight detached overlay window itself
    ipcMain.handle('overlay-win:get-initial-state', (event) => {
      if (!isOverlaySender(event)) return null;
      overlayReady = true;
      const profile = getEffectiveProfile();
      lastConfigSignature = JSON.stringify({
        profile,
        monitoringPaused: config.monitoringPaused,
        mode: config.behavior.mode,
      });
      return {
        profile,
        monitoringPaused: config.monitoringPaused,
        mode: config.behavior.mode,
        packet: buildCurrentTelemetryPacket(),
      };
    });

    ipcMain.handle('overlay-win:save-drag-bounds', (event, pos) => {
      if (!isOverlaySender(event)) return null;
      return saveDraggedPosition(pos);
    });

    ipcMain.handle('overlay-win:request-drag-move', (event, delta) => {
      if (!isOverlaySender(event) || !overlayWindow || overlayWindow.isDestroyed()) return false;
      const dx = Number(delta?.dx);
      const dy = Number(delta?.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      try {
        const b = overlayWindow.getBounds();
        overlayWindow.setPosition(Math.round(b.x + dx), Math.round(b.y + dy));
        return true;
      } catch {
        return false;
      }
    });

    ipcMain.handle('overlay-win:commit-drag', (event) => {
      if (!isOverlaySender(event) || !overlayWindow || overlayWindow.isDestroyed()) return null;
      try {
        const b = overlayWindow.getBounds();
        return saveDraggedPosition({ x: b.x, y: b.y });
      } catch {
        return null;
      }
    });
  }

  return {
    init,
    registerIpc,
    getConfig: () => config,
    getEffectiveProfile,
    getRuntimeState,
    getDisplays,
    getResourceStats,
    getProviderManager: () => effectiveProviderManager,
    updateConfig,
    setEnabled,
    setVisible,
    toggleVisibility,
    setMode,
    pauseMonitoring,
    resumeMonitoring,
    togglePauseMonitoring,
    setClickThrough,
    toggleClickThrough,
    createOrUpdateProfile,
    deleteProfile,
    duplicateProfile,
    switchProfile,
    saveDraggedPosition,
    onHardwareSnapshot,
    onMainWindowClosed,
    onMainWindowShown,
    shouldKeepBackgroundAlive,
    isMonitoringNeeded,
    computeShouldDisplayOverlay,
    runProcessScanOnce,
    runFpsProbeOnce,
    exitBackgroundService,
    shutdown,
  };
}

module.exports = {
  createOverlayManager,
  buildOverlayTelemetryPacket,
  buildOverlayMetricStates,
  estimateOverlayWindowSize,
  pickPrimaryGpuFromSnapshot,
};
