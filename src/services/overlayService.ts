import type {
  HardwareMonitorSnapshot,
  OverlayBehaviorConfig,
  OverlayConfig,
  OverlayDisplayInfo,
  OverlayFpsStatus,
  OverlayMetricConfig,
  OverlayMetricId,
  OverlayMetricState,
  OverlayMetricStatusInfo,
  OverlayOperationMode,
  OverlayPlatformCompatibility,
  OverlayPositionConfig,
  OverlayProfile,
  OverlayRuntimeState,
  OverlayThemeId,
  OverlayVisualConfig,
  TelemetryProviderActionResult,
} from '../types';
import { selectPrimaryGpu } from './hardwareMonitor';

export interface DesktopOverlayBridge {
  getState: () => Promise<OverlayRuntimeState | null>;
  updateConfig: (patch: Record<string, unknown>) => Promise<OverlayRuntimeState | null>;
  setEnabled: (enabled: boolean) => Promise<OverlayRuntimeState | null>;
  setVisible: (visible: boolean) => Promise<OverlayRuntimeState | null>;
  setMode: (mode: OverlayOperationMode) => Promise<OverlayRuntimeState | null>;
  pauseMonitoring: () => Promise<OverlayRuntimeState | null>;
  resumeMonitoring: () => Promise<OverlayRuntimeState | null>;
  setClickThrough: (flag: boolean) => Promise<OverlayRuntimeState | null>;
  upsertProfile: (profile: Partial<OverlayProfile> & { activate?: boolean }) => Promise<OverlayRuntimeState | null>;
  deleteProfile: (profileId: string) => Promise<OverlayRuntimeState | null>;
  duplicateProfile: (profileId: string, name?: string) => Promise<OverlayRuntimeState | null>;
  switchProfile: (profileId: string) => Promise<OverlayRuntimeState | null>;
  exitBackground: () => Promise<OverlayRuntimeState | null>;
  refreshDisplays: () => Promise<OverlayDisplayInfo[]>;
  checkProviders?: () => Promise<OverlayRuntimeState | null>;
  installProvider?: (userConfirmed: boolean) => Promise<TelemetryProviderActionResult | null>;
  configureMangoHud?: (userConfirmed: boolean) => Promise<TelemetryProviderActionResult | null>;
  relaunchElevated?: (userConfirmed: boolean) => Promise<TelemetryProviderActionResult | null>;
  grantPerfLogUsers?: (userConfirmed: boolean) => Promise<TelemetryProviderActionResult | null>;
  onStateChange: (cb: (state: OverlayRuntimeState) => void) => () => void;
}

declare global {
  interface Window {
    secretAreaDesktop?: {
      overlay?: DesktopOverlayBridge;
    };
  }
}

export function getDesktopOverlayBridge(): DesktopOverlayBridge | null {
  if (typeof window === 'undefined') return null;
  return window.secretAreaDesktop?.overlay ?? null;
}

export const OVERLAY_WEB_STORAGE_KEY = 'secretarea_overlay_config_v1';

export const OVERLAY_METRIC_ORDER: OverlayMetricId[] = [
  'fps',
  'frametime',
  'fps_avg',
  'fps_1_low',
  'cpu_usage',
  'cpu_temp',
  'cpu_freq',
  'gpu_usage',
  'gpu_temp',
  'gpu_freq',
  'gpu_power',
  'vram_usage',
  'ram_usage',
  'net_down',
  'net_up',
];

export interface OverlayThemePresetDef {
  id: OverlayThemeId;
  backgroundColor: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  graphColor: string;
  warningColor: string;
  criticalColor: string;
  borderColor: string;
  defaultOpacity: number;
  defaultBlur: number;
}

export const OVERLAY_THEME_PRESETS: Record<OverlayThemeId, OverlayThemePresetDef> = {
  telemetry_card: {
    id: 'telemetry_card',
    backgroundColor: 'rgba(20, 21, 23, 0.94)',
    textColor: '#ffffff',
    mutedColor: '#d1d5db',
    accentColor: '#9ef075',
    graphColor: '#9ef075',
    warningColor: '#eab308',
    criticalColor: '#ef3340',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    defaultOpacity: 96,
    defaultBlur: 6,
  },
  classic_osd: {
    id: 'classic_osd',
    backgroundColor: 'rgba(15, 20, 28, 0.72)',
    textColor: '#facc15',
    mutedColor: '#38bdf8',
    accentColor: '#22c55e',
    graphColor: '#f87171',
    warningColor: '#facc15',
    criticalColor: '#f87171',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    defaultOpacity: 92,
    defaultBlur: 4,
  },
  glass: {
    id: 'glass',
    backgroundColor: 'rgba(13, 19, 29, 0.72)',
    textColor: '#f1f5f9',
    mutedColor: '#94a3b8',
    accentColor: '#38bdf8',
    graphColor: '#38bdf8',
    warningColor: '#f59e0b',
    criticalColor: '#fb7185',
    borderColor: 'rgba(148, 163, 184, 0.24)',
    defaultOpacity: 88,
    defaultBlur: 14,
  },
  dark: {
    id: 'dark',
    backgroundColor: 'rgba(18, 24, 33, 0.92)',
    textColor: '#f8fafc',
    mutedColor: '#94a3b8',
    accentColor: '#38bdf8',
    graphColor: '#38bdf8',
    warningColor: '#fbbf24',
    criticalColor: '#f87171',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    defaultOpacity: 94,
    defaultBlur: 0,
  },
  pure_black: {
    id: 'pure_black',
    backgroundColor: 'rgba(0, 0, 0, 0.94)',
    textColor: '#ffffff',
    mutedColor: '#a1a1aa',
    accentColor: '#22c55e',
    graphColor: '#22c55e',
    warningColor: '#f59e0b',
    criticalColor: '#ef4444',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    defaultOpacity: 96,
    defaultBlur: 0,
  },
  light: {
    id: 'light',
    backgroundColor: 'rgba(248, 250, 252, 0.92)',
    textColor: '#0f172a',
    mutedColor: '#475569',
    accentColor: '#0284c7',
    graphColor: '#0284c7',
    warningColor: '#d97706',
    criticalColor: '#dc2626',
    borderColor: 'rgba(15, 23, 42, 0.14)',
    defaultOpacity: 94,
    defaultBlur: 10,
  },
  custom: {
    id: 'custom',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    textColor: '#f8fafc',
    mutedColor: '#94a3b8',
    accentColor: '#38bdf8',
    graphColor: '#38bdf8',
    warningColor: '#f59e0b',
    criticalColor: '#fb7185',
    borderColor: 'rgba(56, 189, 248, 0.3)',
    defaultOpacity: 90,
    defaultBlur: 12,
  },
};

const DEFAULT_METRIC_DEFS: Record<
  OverlayMetricId,
  {
    enabled: boolean;
    group: OverlayMetricConfig['group'];
    showGraph: boolean;
    warningThreshold: number | null;
  }
> = {
  fps: { enabled: true, group: 'performance', showGraph: true, warningThreshold: null },
  frametime: { enabled: true, group: 'performance', showGraph: false, warningThreshold: 25 },
  fps_avg: { enabled: false, group: 'performance', showGraph: false, warningThreshold: null },
  fps_1_low: { enabled: false, group: 'performance', showGraph: false, warningThreshold: null },
  cpu_usage: { enabled: true, group: 'cpu', showGraph: true, warningThreshold: 88 },
  cpu_temp: { enabled: true, group: 'cpu', showGraph: false, warningThreshold: 82 },
  cpu_freq: { enabled: false, group: 'cpu', showGraph: false, warningThreshold: null },
  gpu_usage: { enabled: true, group: 'gpu', showGraph: true, warningThreshold: 95 },
  gpu_temp: { enabled: true, group: 'gpu', showGraph: false, warningThreshold: 83 },
  gpu_freq: { enabled: false, group: 'gpu', showGraph: false, warningThreshold: null },
  gpu_power: { enabled: false, group: 'gpu', showGraph: false, warningThreshold: null },
  vram_usage: { enabled: true, group: 'gpu', showGraph: false, warningThreshold: 90 },
  ram_usage: { enabled: true, group: 'memory', showGraph: false, warningThreshold: 88 },
  net_down: { enabled: false, group: 'network', showGraph: false, warningThreshold: null },
  net_up: { enabled: false, group: 'network', showGraph: false, warningThreshold: null },
};

export function createDefaultMetricsList(presetMode: 'detailed' | 'compact' = 'detailed'): OverlayMetricConfig[] {
  return OVERLAY_METRIC_ORDER.map((id, idx) => {
    const def = DEFAULT_METRIC_DEFS[id];
    const enabled =
      presetMode === 'compact'
        ? ['fps', 'cpu_usage', 'cpu_temp', 'gpu_usage', 'gpu_temp', 'ram_usage'].includes(id)
        : def.enabled;
    return {
      id,
      enabled,
      order: idx,
      group: def.group,
      showGraph: def.showGraph,
      warningThreshold: def.warningThreshold,
      colorOverride: null,
    };
  });
}

export function createDefaultVisualConfig(themeId: OverlayThemeId = 'glass'): OverlayVisualConfig {
  const preset = OVERLAY_THEME_PRESETS[themeId] || OVERLAY_THEME_PRESETS.glass;
  return {
    theme: preset.id,
    backgroundColor: preset.backgroundColor,
    textColor: preset.textColor,
    mutedColor: preset.mutedColor,
    accentColor: preset.accentColor,
    graphColor: preset.graphColor,
    warningColor: preset.warningColor,
    criticalColor: preset.criticalColor,
    borderColor: preset.borderColor,
    opacity: preset.defaultOpacity,
    blurIntensity: preset.defaultBlur,
    fontFamily: 'mono',
    fontSize: 12,
    fontWeight: 'semibold',
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    rowGap: 6,
    shadowIntensity: 'medium',
    layoutMode: 'detailed',
    columns: 'auto',
    showMetricLabels: true,
    showGraphs: true,
    showHeader: true,
    showDateTime: true,
    hideUnavailableMetrics: false,
  };
}

export function createDefaultPositionConfig(): OverlayPositionConfig {
  return {
    anchor: 'top-left',
    x: 20,
    y: 20,
    width: 0,
    height: 0,
    displayId: 'primary',
    uiScale: 1,
    respectDpiScaling: true,
    alwaysOnTop: true,
    clickThrough: true,
  };
}

export function createDefaultBehaviorConfig(): OverlayBehaviorConfig {
  return {
    mode: 'desktop',
    startWithOs: false,
    startMonitoringOnLaunch: false,
    showOnlyWhenGameRunning: false,
    showOnDesktopWithoutGames: true,
    destroyWindowWhenHidden: true,
    updateIntervalMs: 1000,
    gameWatchIntervalMs: 3000,
    fpsSourceMode: 'auto',
    fpsTelemetryPath: '',
    autoHideApps: [],
    perGameRules: [],
    hotkeys: {
      toggleVisibility: 'CommandOrControl+Shift+O',
      togglePauseMonitoring: 'CommandOrControl+Shift+P',
      toggleClickThrough: 'CommandOrControl+Shift+L',
    },
  };
}

export function createDefaultOverlayProfiles(): OverlayProfile[] {
  return [
    {
      id: 'gaming-hud',
      name: 'Gaming Telemetry',
      isDefault: true,
      metrics: createDefaultMetricsList('detailed'),
      visual: {
        ...createDefaultVisualConfig('glass'),
        layoutMode: 'detailed',
        columns: 1,
      },
      position: createDefaultPositionConfig(),
    },
    {
      id: 'minimal-bar',
      name: 'Minimal Compact Bar',
      isDefault: false,
      metrics: createDefaultMetricsList('compact'),
      visual: {
        ...createDefaultVisualConfig('pure_black'),
        layoutMode: 'compact',
        columns: 'auto',
        showGraphs: false,
        showHeader: false,
        padding: 8,
        fontSize: 11,
      },
      position: createDefaultPositionConfig(),
    },
    {
      id: 'desktop-light',
      name: 'Clean Desktop Light',
      isDefault: false,
      metrics: createDefaultMetricsList('detailed'),
      visual: {
        ...createDefaultVisualConfig('light'),
        layoutMode: 'detailed',
        columns: 1,
        opacity: 92,
      },
      position: createDefaultPositionConfig(),
    },
  ];
}

export function createDefaultOverlayConfig(): OverlayConfig {
  const profiles = createDefaultOverlayProfiles();
  return {
    schemaVersion: 1,
    enabled: false,
    visible: true,
    monitoringPaused: false,
    activeProfileId: profiles[0].id,
    profiles,
    behavior: createDefaultBehaviorConfig(),
  };
}

export function createWebFallbackRuntimeState(
  config: OverlayConfig = createDefaultOverlayConfig()
): OverlayRuntimeState {
  const activeProfile =
    config.profiles.find((p) => p.id === config.activeProfileId) || config.profiles[0];
  const compatibility: OverlayPlatformCompatibility = {
    platform: 'web',
    displayServer: 'browser-preview',
    supportsDesktopOverlay: false,
    supportsInGameBorderless: false,
    supportsInGameExclusiveFullscreen: false,
    supportsClickThrough: false,
    supportsTransparency: true,
    supportsBlur: true,
    supportsGlobalHotkeys: false,
    supportsPositioning: true,
    fpsMethod: 'external_only',
    notes: [
      'Running in Web Preview: live floating overlay window, tray menu, and OS process detection run only in the SecretArea Desktop app.',
    ],
  };
  const webMetricStates = OVERLAY_METRIC_ORDER.reduce((acc, id) => {
    acc[id] = {
      state: 'unsupported',
      reason: 'Desktop runtime required for real OS hardware and FPS telemetry providers.',
    };
    return acc;
  }, {} as Record<OverlayMetricId, OverlayMetricStatusInfo>);

  return {
    config,
    effectiveProfileId: activeProfile.id,
    shouldDisplay: Boolean(config.enabled && config.visible),
    windowCreated: false,
    windowVisible: false,
    backgroundActive: false,
    monitoringActive: false,
    monitoringPaused: config.monitoringPaused,
    activeGame: null,
    autoHideApp: null,
    activeProcessCount: 0,
    compatibility,
    displays: [
      {
        id: 'primary',
        label: 'Browser Preview Viewport (1920x1080)',
        isPrimary: true,
        scaleFactor: 1,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      },
    ],
    providerState: {
      platform: 'web',
      providerId: 'web_preview',
      providerName: 'Desktop Telemetry Providers',
      installed: false,
      version: null,
      executablePath: null,
      permissionState: 'unsupported',
      permissionReason: 'Real PresentMon / MangoHud telemetry requires the SecretArea Desktop app.',
      mangohudLogDir: null,
      installInProgress: false,
      lastInstallError: null,
      sessionActive: false,
      sessionPid: null,
      sessionError: null,
      lastCheckedAt: null,
      consentInfo: {
        providerId: 'web_preview',
        name: 'Intel PresentMon (Windows) / MangoHud (Linux)',
        license: 'MIT License',
        sourceUrl: 'https://github.com/GameTechDev/PresentMon/releases/latest',
        downloadSizeApprox: '3–12 MB',
        permissionsRequired: 'Desktop app required; user confirmation is always requested first.',
        compatibility: 'Windows 10/11 (PresentMon ETW), Linux X11/Wayland (MangoHud logs).',
        resourceImpact: 'Only runs when gaming with overlay enabled.',
        installMethod: 'Available inside SecretArea Desktop.',
      },
    },
    metricStates: webMetricStates,
    fpsStatus: {
      available: false,
      state: 'unsupported',
      fps: null,
      frametimeMs: null,
      fpsAvg: null,
      fps1Low: null,
      source: null,
      reason: 'Desktop runtime required for PresentMon / MangoHud telemetry',
    },
    lastError: null,
    resourceStats: {
      overlayRssMB: null,
      overlayCpuPercent: null,
      mainCpuPercent: null,
      mainRssMB: null,
      totalAppRssMB: null,
      activeTimers: 0,
      activeWatchers: 0,
      providerSessionActive: false,
      providerPid: null,
      lastPayloadBytes: 0,
      windowCreated: false,
    },
  };
}

export function loadWebOverlayConfig(): OverlayConfig {
  const fallback = createDefaultOverlayConfig();
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(OVERLAY_WEB_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<OverlayConfig>;
    if (!parsed || !Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
      return fallback;
    }
    const normalizedProfiles = parsed.profiles.map((p) => {
      const baseVisual = createDefaultVisualConfig(p?.visual?.theme || 'glass');
      return {
        ...p,
        visual: {
          ...baseVisual,
          ...(p?.visual || {}),
        },
        position: {
          ...createDefaultPositionConfig(),
          ...(p?.position || {}),
        },
      };
    });
    const activeProfileId = normalizedProfiles.some((p) => p?.id === parsed.activeProfileId)
      ? String(parsed.activeProfileId)
      : normalizedProfiles[0].id;
    return {
      ...fallback,
      ...parsed,
      profiles: normalizedProfiles,
      activeProfileId,
      behavior: {
        ...fallback.behavior,
        ...(parsed.behavior || {}),
        hotkeys: {
          ...fallback.behavior.hotkeys,
          ...(parsed.behavior?.hotkeys || {}),
        },
      },
    };
  } catch {
    return fallback;
  }
}

export function saveWebOverlayConfig(config: OverlayConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(OVERLAY_WEB_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota failure cleanly
  }
}

export function applyThemePresetToVisual(
  current: OverlayVisualConfig,
  themeId: OverlayThemeId
): OverlayVisualConfig {
  const preset = OVERLAY_THEME_PRESETS[themeId] || OVERLAY_THEME_PRESETS.glass;
  return {
    ...current,
    theme: preset.id,
    backgroundColor: preset.backgroundColor,
    textColor: preset.textColor,
    mutedColor: preset.mutedColor,
    accentColor: preset.accentColor,
    graphColor: preset.graphColor,
    warningColor: preset.warningColor,
    criticalColor: preset.criticalColor,
    borderColor: preset.borderColor,
    opacity: preset.defaultOpacity,
    blurIntensity: preset.defaultBlur,
  };
}

export interface FormattedOverlayMetric {
  id: OverlayMetricId;
  text: string;
  state: OverlayMetricState;
  reason: string | null;
  available: boolean;
  numericForThreshold: number | null;
  graphRatio: number | null;
}

const PREVIEW_SAMPLE_VALUES = {
  fps: 118,
  frametimeMs: 8.5,
  fpsAvg: 114,
  fps1Low: 89,
  cpuUsage: 34,
  cpuTemp: 61,
  cpuFreqGhz: 4.55,
  gpuUsage: 86,
  gpuTemp: 69,
  gpuFreqMhz: 2490,
  gpuPowerW: 195,
  vramUsedMB: 6240,
  vramTotalMB: 12288,
  ramUsedGB: 14.2,
  ramTotalGB: 32,
  ramPercent: 44,
  netDownBytes: 3_450_000,
  netUpBytes: 420_000,
};

function formatPreviewNetRate(bytesPerSec: number | null): string {
  if (bytesPerSec === null || !Number.isFinite(bytesPerSec) || bytesPerSec < 0) return 'Unavailable';
  if (bytesPerSec === 0) return '0 KB/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  const mb = bytesPerSec / (1024 * 1024);
  if (mb >= 1) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB/s`;
  const kb = bytesPerSec / 1024;
  return `${Math.round(kb)} KB/s`;
}

export function formatHonestMissingStateLabel(state: OverlayMetricState): string {
  switch (state) {
    case 'unsupported':
      return 'Unsupported';
    case 'permission_required':
      return 'Perm. Required';
    case 'error':
      return 'Error';
    case 'unavailable':
    default:
      return 'Unavailable';
  }
}

function buildMissingMetric(
  metricId: OverlayMetricId,
  metricStates?: Partial<Record<OverlayMetricId, OverlayMetricStatusInfo>>,
  fallbackState: OverlayMetricState = 'unavailable',
  fallbackReason: string | null = null
): FormattedOverlayMetric {
  const statusInfo = metricStates?.[metricId];
  const rawState = statusInfo?.state;
  const resolvedState: OverlayMetricState =
    rawState && rawState !== 'live' ? rawState : fallbackState;
  return {
    id: metricId,
    text: formatHonestMissingStateLabel(resolvedState),
    state: resolvedState,
    reason: statusInfo?.reason || fallbackReason,
    available: false,
    numericForThreshold: null,
    graphRatio: null,
  };
}

export function formatOverlayMetricValue(
  metricId: OverlayMetricId,
  snapshot: HardwareMonitorSnapshot | null,
  fpsStatus: OverlayFpsStatus | null,
  options: {
    usePreviewSamples?: boolean;
    metricStates?: Partial<Record<OverlayMetricId, OverlayMetricStatusInfo>>;
  } = {}
): FormattedOverlayMetric {
  const sampleMode = Boolean(options.usePreviewSamples);
  const metricStates = options.metricStates;
  const gpu = selectPrimaryGpu(snapshot?.gpus);
  const liveReason = metricStates?.[metricId]?.reason || null;

  switch (metricId) {
    case 'fps': {
      const val =
        fpsStatus?.available && typeof fpsStatus.fps === 'number'
          ? fpsStatus.fps
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.fps
          : null;
      if (val === null) {
        return buildMissingMetric(metricId, metricStates, fpsStatus?.state || 'unavailable', fpsStatus?.reason || null);
      }
      return {
        id: metricId,
        text: `${Math.round(val)}`,
        state: 'live',
        reason: fpsStatus?.source || liveReason,
        available: true,
        numericForThreshold: val,
        graphRatio: Math.min(1, Math.max(0, val / 240)),
      };
    }
    case 'frametime': {
      const val =
        fpsStatus?.available && typeof fpsStatus.frametimeMs === 'number'
          ? fpsStatus.frametimeMs
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.frametimeMs
          : null;
      if (val === null) {
        return buildMissingMetric(metricId, metricStates, fpsStatus?.state || 'unavailable', fpsStatus?.reason || null);
      }
      return {
        id: metricId,
        text: `${val.toFixed(1)} ms`,
        state: 'live',
        reason: fpsStatus?.source || liveReason,
        available: true,
        numericForThreshold: val,
        graphRatio: Math.min(1, Math.max(0, val / 40)),
      };
    }
    case 'fps_avg': {
      const val =
        fpsStatus?.available && typeof fpsStatus.fpsAvg === 'number'
          ? fpsStatus.fpsAvg
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.fpsAvg
          : null;
      if (val === null) {
        return buildMissingMetric(metricId, metricStates, fpsStatus?.state || 'unavailable', fpsStatus?.reason || null);
      }
      return {
        id: metricId,
        text: `${Math.round(val)}`,
        state: 'live',
        reason: fpsStatus?.source || liveReason,
        available: true,
        numericForThreshold: val,
        graphRatio: Math.min(1, Math.max(0, val / 240)),
      };
    }
    case 'fps_1_low': {
      const val =
        fpsStatus?.available && typeof fpsStatus.fps1Low === 'number'
          ? fpsStatus.fps1Low
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.fps1Low
          : null;
      if (val === null) {
        return buildMissingMetric(metricId, metricStates, fpsStatus?.state || 'unavailable', fpsStatus?.reason || null);
      }
      return {
        id: metricId,
        text: `${Math.round(val)}`,
        state: 'live',
        reason: fpsStatus?.source || liveReason,
        available: true,
        numericForThreshold: val,
        graphRatio: Math.min(1, Math.max(0, val / 240)),
      };
    }
    case 'cpu_usage': {
      const raw = snapshot?.cpu?.usagePercent ?? (sampleMode ? PREVIEW_SAMPLE_VALUES.cpuUsage : null);
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)}%`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 100)),
      };
    }
    case 'cpu_temp': {
      const raw =
        snapshot?.cpu?.temperatureCelsius && snapshot.cpu.temperatureCelsius > 0
          ? snapshot.cpu.temperatureCelsius
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.cpuTemp
          : null;
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)}°C`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 105)),
      };
    }
    case 'cpu_freq': {
      const raw =
        snapshot?.cpu?.clockSpeedGhz && snapshot.cpu.clockSpeedGhz > 0
          ? snapshot.cpu.clockSpeedGhz
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.cpuFreqGhz
          : null;
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${raw.toFixed(2)} GHz`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 6)),
      };
    }
    case 'gpu_usage': {
      const raw = gpu?.utilizationPercent ?? (sampleMode ? PREVIEW_SAMPLE_VALUES.gpuUsage : null);
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)}%`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 100)),
      };
    }
    case 'gpu_temp': {
      const raw =
        gpu?.temperatureCelsius && gpu.temperatureCelsius > 0
          ? gpu.temperatureCelsius
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.gpuTemp
          : null;
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)}°C`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 100)),
      };
    }
    case 'gpu_freq': {
      const raw =
        gpu?.clockSpeedMhz && gpu.clockSpeedMhz > 0
          ? gpu.clockSpeedMhz
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.gpuFreqMhz
          : null;
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)} MHz`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 3200)),
      };
    }
    case 'gpu_power': {
      const raw =
        gpu?.powerWatts !== null && gpu?.powerWatts !== undefined && Number.isFinite(gpu.powerWatts)
          ? gpu.powerWatts
          : sampleMode
          ? PREVIEW_SAMPLE_VALUES.gpuPowerW
          : null;
      if (raw === null || !Number.isFinite(raw)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: `${Math.round(raw)} W`,
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: raw,
        graphRatio: Math.min(1, Math.max(0, raw / 450)),
      };
    }
    case 'vram_usage': {
      const usedMB = gpu?.vramUsedMB ?? (sampleMode ? PREVIEW_SAMPLE_VALUES.vramUsedMB : null);
      const totalMB = gpu?.vramTotalMB ?? (sampleMode ? PREVIEW_SAMPLE_VALUES.vramTotalMB : null);
      if (usedMB !== null && totalMB && totalMB > 0) {
        const pct = (usedMB / totalMB) * 100;
        return {
          id: metricId,
          text: `${(usedMB / 1024).toFixed(1)}/${(totalMB / 1024).toFixed(0)} GB`,
          state: 'live',
          reason: liveReason,
          available: true,
          numericForThreshold: pct,
          graphRatio: Math.min(1, Math.max(0, pct / 100)),
        };
      }
      if (usedMB !== null && Number.isFinite(usedMB)) {
        return {
          id: metricId,
          text: `${(usedMB / 1024).toFixed(1)} GB`,
          state: 'live',
          reason: liveReason,
          available: true,
          numericForThreshold: null,
          graphRatio: null,
        };
      }
      return buildMissingMetric(metricId, metricStates);
    }
    case 'ram_usage': {
      const usedB = snapshot?.ram?.usedBytes ?? null;
      const totalB = snapshot?.ram?.totalBytes ?? null;
      const pct = snapshot?.ram?.usagePercent ?? (sampleMode ? PREVIEW_SAMPLE_VALUES.ramPercent : null);
      if (usedB !== null && totalB && totalB > 0) {
        const usedGB = usedB / 1024 ** 3;
        const totalGB = totalB / 1024 ** 3;
        return {
          id: metricId,
          text: `${usedGB.toFixed(1)}/${Math.round(totalGB)} GB`,
          state: 'live',
          reason: liveReason,
          available: true,
          numericForThreshold: pct ?? (usedB / totalB) * 100,
          graphRatio: Math.min(1, Math.max(0, usedB / totalB)),
        };
      }
      if (sampleMode) {
        return {
          id: metricId,
          text: `${PREVIEW_SAMPLE_VALUES.ramUsedGB.toFixed(1)}/${PREVIEW_SAMPLE_VALUES.ramTotalGB} GB`,
          state: 'live',
          reason: liveReason,
          available: true,
          numericForThreshold: PREVIEW_SAMPLE_VALUES.ramPercent,
          graphRatio: PREVIEW_SAMPLE_VALUES.ramPercent / 100,
        };
      }
      return buildMissingMetric(metricId, metricStates);
    }
    case 'net_down': {
      const bytes =
        snapshot?.network?.totalDownloadBytesPerSec ??
        (sampleMode ? PREVIEW_SAMPLE_VALUES.netDownBytes : null);
      if (bytes === null || !Number.isFinite(bytes)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: formatPreviewNetRate(bytes),
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: bytes / (1024 * 1024),
        graphRatio: Math.min(1, Math.max(0, bytes / (100 * 1024 * 1024))),
      };
    }
    case 'net_up': {
      const bytes =
        snapshot?.network?.totalUploadBytesPerSec ??
        (sampleMode ? PREVIEW_SAMPLE_VALUES.netUpBytes : null);
      if (bytes === null || !Number.isFinite(bytes)) {
        return buildMissingMetric(metricId, metricStates);
      }
      return {
        id: metricId,
        text: formatPreviewNetRate(bytes),
        state: 'live',
        reason: liveReason,
        available: true,
        numericForThreshold: bytes / (1024 * 1024),
        graphRatio: Math.min(1, Math.max(0, bytes / (50 * 1024 * 1024))),
      };
    }
  }
}

export function evaluateOverlayMetricSeverity(
  value: number | null,
  warningThreshold: number | null
): 'normal' | 'warning' | 'critical' {
  if (value === null || warningThreshold === null || !Number.isFinite(value) || !Number.isFinite(warningThreshold)) {
    return 'normal';
  }
  if (value >= warningThreshold * 1.1) return 'critical';
  if (value >= warningThreshold) return 'warning';
  return 'normal';
}
