const OVERLAY_METRIC_IDS = Object.freeze([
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
]);

const OVERLAY_THEMES = Object.freeze({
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
});

const DEFAULT_METRIC_SETTINGS = Object.freeze({
  fps: { enabled: true, group: 'performance', showGraph: true, warningThreshold: null, colorOverride: null },
  frametime: { enabled: true, group: 'performance', showGraph: false, warningThreshold: 25, colorOverride: null },
  fps_avg: { enabled: false, group: 'performance', showGraph: false, warningThreshold: null, colorOverride: null },
  fps_1_low: { enabled: false, group: 'performance', showGraph: false, warningThreshold: null, colorOverride: null },
  cpu_usage: { enabled: true, group: 'cpu', showGraph: true, warningThreshold: 88, colorOverride: null },
  cpu_temp: { enabled: true, group: 'cpu', showGraph: false, warningThreshold: 82, colorOverride: null },
  cpu_freq: { enabled: false, group: 'cpu', showGraph: false, warningThreshold: null, colorOverride: null },
  gpu_usage: { enabled: true, group: 'gpu', showGraph: true, warningThreshold: 95, colorOverride: null },
  gpu_temp: { enabled: true, group: 'gpu', showGraph: false, warningThreshold: 83, colorOverride: null },
  gpu_freq: { enabled: false, group: 'gpu', showGraph: false, warningThreshold: null, colorOverride: null },
  gpu_power: { enabled: false, group: 'gpu', showGraph: false, warningThreshold: null, colorOverride: null },
  vram_usage: { enabled: true, group: 'gpu', showGraph: false, warningThreshold: 90, colorOverride: null },
  ram_usage: { enabled: true, group: 'memory', showGraph: false, warningThreshold: 88, colorOverride: null },
  net_down: { enabled: false, group: 'network', showGraph: false, warningThreshold: null, colorOverride: null },
  net_up: { enabled: false, group: 'network', showGraph: false, warningThreshold: null, colorOverride: null },
});

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function sanitizeColorString(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function sanitizeShortcut(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const clean = value.trim();
  if (!clean || clean.length > 48) return fallback;
  if (!/^[A-Za-z0-9+]+$/.test(clean)) return fallback;
  return clean;
}

function sanitizeProcessName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^.*[/\\]/, '')
    .toLowerCase()
    .slice(0, 120);
}

function createDefaultMetricsList(presetMode = 'detailed') {
  return OVERLAY_METRIC_IDS.map((id, idx) => {
    const def = DEFAULT_METRIC_SETTINGS[id];
    let enabled = def.enabled;
    if (presetMode === 'compact') {
      enabled = ['fps', 'cpu_usage', 'cpu_temp', 'gpu_usage', 'gpu_temp', 'ram_usage'].includes(id);
    }
    return {
      id,
      enabled,
      order: idx,
      group: def.group,
      showGraph: def.showGraph,
      warningThreshold: def.warningThreshold,
      colorOverride: def.colorOverride,
    };
  });
}

function createDefaultVisualSettings(themeId = 'glass') {
  const preset = OVERLAY_THEMES[themeId] || OVERLAY_THEMES.glass;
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
    hideUnavailableMetrics: false,
  };
}

function createDefaultPositionSettings() {
  return {
    anchor: 'top-left',
    x: 20,
    y: 20,
    width: 0, // 0 = auto fit content
    height: 0,
    displayId: 'primary',
    uiScale: 1,
    respectDpiScaling: true,
    alwaysOnTop: true,
    clickThrough: true,
  };
}

function createDefaultBehaviorSettings() {
  return {
    mode: 'desktop', // 'in-game' | 'desktop' | 'both'
    startWithOs: false,
    startMonitoringOnLaunch: false,
    showOnlyWhenGameRunning: false,
    showOnDesktopWithoutGames: true,
    destroyWindowWhenHidden: true,
    updateIntervalMs: 1000,
    gameWatchIntervalMs: 3000,
    fpsSourceMode: 'auto', // 'auto' | 'custom_file' | 'disabled'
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

function createProfile(id, name, overrides = {}) {
  const layoutMode = overrides.visual?.layoutMode || 'detailed';
  const themeId = overrides.visual?.theme || 'glass';
  return {
    id: String(id || `profile-${Date.now()}`),
    name: String(name || 'Default Overlay').slice(0, 60),
    isDefault: Boolean(overrides.isDefault),
    metrics: normalizeMetricsList(overrides.metrics || createDefaultMetricsList(layoutMode)),
    visual: normalizeVisualSettings({
      ...createDefaultVisualSettings(themeId),
      ...(overrides.visual || {}),
    }),
    position: normalizePositionSettings(overrides.position),
  };
}

function createDefaultProfiles() {
  return [
    createProfile('gaming-hud', 'Gaming Telemetry', {
      isDefault: true,
      visual: { theme: 'glass', layoutMode: 'detailed', columns: 1 },
    }),
    createProfile('minimal-bar', 'Minimal Compact Bar', {
      isDefault: false,
      metrics: createDefaultMetricsList('compact'),
      visual: {
        theme: 'pure_black',
        layoutMode: 'compact',
        columns: 'auto',
        showGraphs: false,
        showHeader: false,
        padding: 8,
        fontSize: 11,
      },
    }),
    createProfile('desktop-light', 'Clean Desktop Light', {
      isDefault: false,
      visual: {
        theme: 'light',
        layoutMode: 'detailed',
        columns: 1,
        opacity: 92,
      },
    }),
  ];
}

function normalizeMetricsList(rawList) {
  const defaults = createDefaultMetricsList('detailed');
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return defaults;
  }

  const byId = new Map();
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    if (!OVERLAY_METRIC_IDS.includes(item.id)) continue;
    if (byId.has(item.id)) continue;
    const base = DEFAULT_METRIC_SETTINGS[item.id];
    byId.set(item.id, {
      id: item.id,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : base.enabled,
      order: Number.isFinite(Number(item.order)) ? Number(item.order) : byId.size,
      group: typeof item.group === 'string' && item.group ? item.group : base.group,
      showGraph: typeof item.showGraph === 'boolean' ? item.showGraph : base.showGraph,
      warningThreshold:
        item.warningThreshold === null || item.warningThreshold === undefined || item.warningThreshold === ''
          ? null
          : clampNumber(item.warningThreshold, 0, 10000, base.warningThreshold),
      colorOverride:
        typeof item.colorOverride === 'string' && item.colorOverride.trim()
          ? sanitizeColorString(item.colorOverride, null)
          : null,
    });
  }

  // Ensure any newly introduced metric IDs exist cleanly
  for (const def of defaults) {
    if (!byId.has(def.id)) {
      byId.set(def.id, { ...def, order: byId.size + 100 });
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => a.order - b.order)
    .map((item, idx) => ({ ...item, order: idx }));
}

function normalizeVisualSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const theme = OVERLAY_THEMES[src.theme] ? src.theme : 'glass';
  const preset = OVERLAY_THEMES[theme];
  const fontFamily = ['mono', 'system', 'display', 'inter'].includes(src.fontFamily)
    ? src.fontFamily
    : 'mono';
  const fontWeight = ['normal', 'medium', 'semibold', 'bold'].includes(src.fontWeight)
    ? src.fontWeight
    : 'semibold';
  const shadowIntensity = ['none', 'subtle', 'medium', 'strong'].includes(src.shadowIntensity)
    ? src.shadowIntensity
    : 'medium';
  const layoutMode = ['compact', 'detailed', 'custom'].includes(src.layoutMode)
    ? src.layoutMode
    : 'detailed';
  const columns =
    src.columns === 1 || src.columns === 2 || src.columns === 3 || src.columns === 'auto'
      ? src.columns
      : 'auto';

  return {
    theme,
    backgroundColor: sanitizeColorString(src.backgroundColor, preset.backgroundColor),
    textColor: sanitizeColorString(src.textColor, preset.textColor),
    mutedColor: sanitizeColorString(src.mutedColor, preset.mutedColor),
    accentColor: sanitizeColorString(src.accentColor, preset.accentColor),
    graphColor: sanitizeColorString(src.graphColor, preset.graphColor),
    warningColor: sanitizeColorString(src.warningColor, preset.warningColor),
    criticalColor: sanitizeColorString(src.criticalColor, preset.criticalColor),
    borderColor: sanitizeColorString(src.borderColor, preset.borderColor),
    opacity: clampInt(src.opacity, 15, 100, preset.defaultOpacity),
    blurIntensity: clampInt(src.blurIntensity, 0, 32, preset.defaultBlur),
    fontFamily,
    fontSize: clampInt(src.fontSize, 10, 22, 12),
    fontWeight,
    borderRadius: clampInt(src.borderRadius, 0, 24, 10),
    borderWidth: clampInt(src.borderWidth, 0, 4, 1),
    padding: clampInt(src.padding, 4, 24, 10),
    rowGap: clampInt(src.rowGap, 2, 16, 6),
    shadowIntensity,
    layoutMode,
    columns,
    showMetricLabels: typeof src.showMetricLabels === 'boolean' ? src.showMetricLabels : true,
    showGraphs: typeof src.showGraphs === 'boolean' ? src.showGraphs : true,
    showHeader: typeof src.showHeader === 'boolean' ? src.showHeader : true,
    hideUnavailableMetrics: Boolean(src.hideUnavailableMetrics),
  };
}

function normalizePositionSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const anchor = [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
    'top-center',
    'bottom-center',
    'custom',
  ].includes(src.anchor)
    ? src.anchor
    : 'top-left';

  return {
    anchor,
    x: clampInt(src.x, -8000, 16000, 20),
    y: clampInt(src.y, -8000, 16000, 20),
    width: clampInt(src.width, 0, 1200, 0),
    height: clampInt(src.height, 0, 1200, 0),
    displayId: typeof src.displayId === 'string' && src.displayId.trim() ? src.displayId.trim() : 'primary',
    uiScale: Number(clampNumber(src.uiScale, 0.75, 1.5, 1).toFixed(2)),
    respectDpiScaling: typeof src.respectDpiScaling === 'boolean' ? src.respectDpiScaling : true,
    alwaysOnTop: typeof src.alwaysOnTop === 'boolean' ? src.alwaysOnTop : true,
    clickThrough: typeof src.clickThrough === 'boolean' ? src.clickThrough : true,
  };
}

function normalizePerGameRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  const seen = new Set();
  const rules = [];
  for (const r of rawRules) {
    if (!r || typeof r !== 'object') continue;
    const processName = sanitizeProcessName(r.processName);
    if (!processName || seen.has(processName)) continue;
    seen.add(processName);
    const action = ['show', 'hide', 'use-profile'].includes(r.action) ? r.action : 'show';
    rules.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : `rule-${processName}`,
      processName,
      gameTitle:
        typeof r.gameTitle === 'string' && r.gameTitle.trim()
          ? r.gameTitle.trim().slice(0, 80)
          : processName,
      action,
      profileId:
        typeof r.profileId === 'string' && r.profileId.trim() ? r.profileId.trim() : null,
      enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    });
  }
  return rules;
}

function normalizeBehaviorSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const defaults = createDefaultBehaviorSettings();
  let mode = ['in-game', 'desktop', 'both'].includes(src.mode) ? src.mode : defaults.mode;

  const showOnlyWhenGameRunning = Boolean(src.showOnlyWhenGameRunning);
  const showOnDesktopWithoutGames =
    typeof src.showOnDesktopWithoutGames === 'boolean'
      ? src.showOnDesktopWithoutGames
      : mode !== 'in-game';

  if (src.mode === undefined) {
    if (showOnlyWhenGameRunning && !showOnDesktopWithoutGames) mode = 'in-game';
    else if (showOnDesktopWithoutGames) mode = 'desktop';
  }

  const autoHideApps = Array.isArray(src.autoHideApps)
    ? Array.from(
        new Set(
          src.autoHideApps
            .map((a) => sanitizeProcessName(a))
            .filter(Boolean)
        )
      ).slice(0, 100)
    : [];

  const fpsSourceMode = ['auto', 'custom_file', 'disabled'].includes(src.fpsSourceMode)
    ? src.fpsSourceMode
    : 'auto';

  const hotkeysRaw = src.hotkeys && typeof src.hotkeys === 'object' ? src.hotkeys : {};

  return {
    mode,
    startWithOs: Boolean(src.startWithOs),
    startMonitoringOnLaunch: Boolean(src.startMonitoringOnLaunch),
    showOnlyWhenGameRunning: mode === 'in-game' ? true : showOnlyWhenGameRunning,
    showOnDesktopWithoutGames: mode === 'in-game' ? false : showOnDesktopWithoutGames,
    destroyWindowWhenHidden:
      typeof src.destroyWindowWhenHidden === 'boolean' ? src.destroyWindowWhenHidden : true,
    updateIntervalMs: clampInt(src.updateIntervalMs, 500, 10000, 1000),
    gameWatchIntervalMs: clampInt(src.gameWatchIntervalMs, 1500, 15000, 3000),
    fpsSourceMode,
    fpsTelemetryPath:
      typeof src.fpsTelemetryPath === 'string' ? src.fpsTelemetryPath.trim().slice(0, 500) : '',
    autoHideApps,
    perGameRules: normalizePerGameRules(src.perGameRules),
    hotkeys: {
      toggleVisibility: sanitizeShortcut(
        hotkeysRaw.toggleVisibility,
        defaults.hotkeys.toggleVisibility
      ),
      togglePauseMonitoring: sanitizeShortcut(
        hotkeysRaw.togglePauseMonitoring,
        defaults.hotkeys.togglePauseMonitoring
      ),
      toggleClickThrough: sanitizeShortcut(
        hotkeysRaw.toggleClickThrough,
        defaults.hotkeys.toggleClickThrough
      ),
    },
  };
}

function createDefaultOverlayConfig() {
  const profiles = createDefaultProfiles();
  return {
    schemaVersion: 1,
    enabled: false,
    visible: true,
    monitoringPaused: false,
    activeProfileId: profiles[0].id,
    profiles,
    behavior: createDefaultBehaviorSettings(),
  };
}

function normalizeOverlayConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let profiles = Array.isArray(src.profiles) && src.profiles.length > 0
    ? src.profiles.map((p, idx) =>
        createProfile(p?.id || `profile-${idx + 1}`, p?.name || `Profile ${idx + 1}`, {
          isDefault: Boolean(p?.isDefault),
          metrics: p?.metrics,
          visual: p?.visual,
          position: p?.position,
        })
      )
    : createDefaultProfiles();

  if (profiles.length === 0) {
    profiles = createDefaultProfiles();
  }

  // Deduplicate IDs safely
  const seenIds = new Set();
  profiles = profiles.map((p, idx) => {
    let id = p.id;
    if (seenIds.has(id)) id = `${id}-${idx + 1}`;
    seenIds.add(id);
    return { ...p, id };
  });

  const activeProfileId = profiles.some((p) => p.id === src.activeProfileId)
    ? src.activeProfileId
    : profiles[0].id;

  return {
    schemaVersion: 1,
    enabled: Boolean(src.enabled),
    visible: typeof src.visible === 'boolean' ? src.visible : true,
    monitoringPaused: Boolean(src.monitoringPaused),
    activeProfileId,
    profiles,
    behavior: normalizeBehaviorSettings(src.behavior),
  };
}

function getActiveProfile(config, overrideProfileId = null) {
  const list = Array.isArray(config?.profiles) ? config.profiles : [];
  if (overrideProfileId) {
    const matched = list.find((p) => p.id === overrideProfileId);
    if (matched) return matched;
  }
  return list.find((p) => p.id === config?.activeProfileId) || list[0] || createDefaultProfiles()[0];
}

function resolveOverlayDisplayBounds({
  displays = [],
  primaryDisplay = null,
  position,
  overlayWidth = 280,
  overlayHeight = 260,
}) {
  const fallbackDisplay = primaryDisplay ||
    displays[0] || {
      id: 'primary',
      scaleFactor: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    };

  let target = fallbackDisplay;
  if (position?.displayId && position.displayId !== 'primary') {
    const found = displays.find((d) => String(d.id) === String(position.displayId));
    if (found) target = found;
  }

  const area = target.workArea || target.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const scaleFactor =
    position?.respectDpiScaling && Number.isFinite(Number(target.scaleFactor)) && target.scaleFactor > 0
      ? Number(target.scaleFactor)
      : 1;
  const uiScale = clampNumber(position?.uiScale, 0.75, 1.5, 1);

  const w = clampInt(
    position?.width > 0 ? position.width : Math.round(overlayWidth * uiScale),
    140,
    Math.max(200, area.width),
    280
  );
  const h = clampInt(
    position?.height > 0 ? position.height : Math.round(overlayHeight * uiScale),
    60,
    Math.max(120, area.height),
    240
  );

  const margin = 16;
  let x = area.x + margin;
  let y = area.y + margin;

  switch (position?.anchor) {
    case 'top-right':
      x = area.x + area.width - w - margin;
      y = area.y + margin;
      break;
    case 'bottom-left':
      x = area.x + margin;
      y = area.y + area.height - h - margin;
      break;
    case 'bottom-right':
      x = area.x + area.width - w - margin;
      y = area.y + area.height - h - margin;
      break;
    case 'top-center':
      x = area.x + Math.round((area.width - w) / 2);
      y = area.y + margin;
      break;
    case 'bottom-center':
      x = area.x + Math.round((area.width - w) / 2);
      y = area.y + area.height - h - margin;
      break;
    case 'custom':
      x = area.x + clampInt(position.x, 0, Math.max(0, area.width - w), 20);
      y = area.y + clampInt(position.y, 0, Math.max(0, area.height - h), 20);
      break;
    case 'top-left':
    default:
      x = area.x + margin;
      y = area.y + margin;
      break;
  }

  // Clamp cleanly inside target display bounds
  const clampedX = Math.max(area.x, Math.min(area.x + area.width - w, Math.round(x)));
  const clampedY = Math.max(area.y, Math.min(area.y + area.height - h, Math.round(y)));

  return {
    displayId: String(target.id ?? 'primary'),
    scaleFactor,
    x: clampedX,
    y: clampedY,
    width: w,
    height: h,
    relativeX: clampedX - area.x,
    relativeY: clampedY - area.y,
    workArea: area,
  };
}

function getOverlayPlatformCompatibility(
  platformOverride = process.platform,
  envOverride = process.env
) {
  const platform = platformOverride || process.platform;
  const env = envOverride || {};

  if (platform === 'win32') {
    return {
      platform: 'win32',
      displayServer: 'dwm',
      supportsDesktopOverlay: true,
      supportsInGameBorderless: true,
      supportsInGameExclusiveFullscreen: false,
      supportsClickThrough: true,
      supportsTransparency: true,
      supportsBlur: true,
      supportsGlobalHotkeys: true,
      supportsPositioning: true,
      fpsMethod: 'external_only',
      notes: [
        'Windowed and Borderless Fullscreen games (DirectX 11/12, Vulkan, OpenGL) are supported without injection.',
        'True Exclusive Fullscreen bypasses Windows Desktop Window Manager (DWM) and cannot display external desktop overlays safely without DLL hooking.',
        'FPS/Frametime uses optional user-consented Intel PresentMon ETW streaming (requires Admin or Performance Log Users rights) or a read-only external CSV file; GPU/CPU/RAM/Net telemetry runs natively.',
      ],
    };
  }

  if (platform === 'linux') {
    const xdgType = String(env.XDG_SESSION_TYPE || '').trim().toLowerCase();
    const isWayland = xdgType === 'wayland' || Boolean(env.WAYLAND_DISPLAY);
    const displayServer = isWayland ? 'wayland' : xdgType === 'x11' || env.DISPLAY ? 'x11' : 'unknown';
    return {
      platform: 'linux',
      displayServer,
      supportsDesktopOverlay: true,
      supportsInGameBorderless: true,
      supportsInGameExclusiveFullscreen: false,
      supportsClickThrough: !isWayland,
      supportsTransparency: true,
      supportsBlur: !isWayland,
      supportsGlobalHotkeys: !isWayland,
      supportsPositioning: !isWayland,
      fpsMethod: 'external_only',
      notes: isWayland
        ? [
            'Wayland compositor detected: Wayland restricts cross-window absolute positioning, global shortcuts without portal permissions, and some click-through behaviors.',
            'Running via XWayland / X11 or configuring compositor window rules improves overlay placement.',
            'FPS/Frametime reads MangoHud CSV logs only for games launched with MangoHud (MANGOHUD=1 for Vulkan/DXVK/Proton; mangohud wrapper for OpenGL). Already-running games without MangoHud cannot be hooked; logs flush on Shift_L+F2 or exit.',
          ]
        : [
            'X11 session detected: full overlay positioning, click-through, transparency, and global hotkeys supported.',
            'Supports Windowed and Borderless Fullscreen games (Proton, Wine, Vulkan, OpenGL). True Exclusive Fullscreen overrides X11 compositing.',
            'FPS/Frametime reads MangoHud CSV logs only for games launched with MangoHud (MANGOHUD=1 for Vulkan/DXVK/Proton; mangohud wrapper for OpenGL). Already-running games without MangoHud cannot be hooked; logs flush on Shift_L+F2 or exit.',
          ],
    };
  }

  if (platform === 'darwin') {
    return {
      platform: 'darwin',
      displayServer: 'quartz',
      supportsDesktopOverlay: true,
      supportsInGameBorderless: true,
      supportsInGameExclusiveFullscreen: false,
      supportsClickThrough: true,
      supportsTransparency: true,
      supportsBlur: true,
      supportsGlobalHotkeys: true,
      supportsPositioning: true,
      fpsMethod: 'external_only',
      notes: [
        'Desktop and Borderless Windowed games on macOS Spaces support floating overlay panels.',
        'macOS separate fullscreen Metal Spaces restrict external windows from floating above exclusive fullscreen apps.',
        'FPS/Frametime is unavailable unless a read-only external telemetry feed is provided.',
      ],
    };
  }

  return {
    platform,
    displayServer: 'unknown',
    supportsDesktopOverlay: false,
    supportsInGameBorderless: false,
    supportsInGameExclusiveFullscreen: false,
    supportsClickThrough: false,
    supportsTransparency: false,
    supportsBlur: false,
    supportsGlobalHotkeys: false,
    supportsPositioning: false,
    fpsMethod: 'unavailable',
    notes: ['Unsupported operating system for desktop performance overlay.'],
  };
}

module.exports = {
  OVERLAY_METRIC_IDS,
  OVERLAY_THEMES,
  DEFAULT_METRIC_SETTINGS,
  createDefaultMetricsList,
  createDefaultVisualSettings,
  createDefaultPositionSettings,
  createDefaultBehaviorSettings,
  createProfile,
  createDefaultProfiles,
  createDefaultOverlayConfig,
  normalizeMetricsList,
  normalizeVisualSettings,
  normalizePositionSettings,
  normalizeBehaviorSettings,
  normalizePerGameRules,
  normalizeOverlayConfig,
  getActiveProfile,
  resolveOverlayDisplayBounds,
  getOverlayPlatformCompatibility,
  sanitizeProcessName,
  sanitizeColorString,
  sanitizeShortcut,
};
