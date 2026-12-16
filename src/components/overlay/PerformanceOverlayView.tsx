import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowClockwise,
  ArrowDown,
  ArrowUp,
  Copy,
  Desktop,
  Eye,
  EyeSlash,
  Gauge,
  Gear,
  Keyboard,
  LockSimple,
  LockSimpleOpen,
  Monitor,
  Palette,
  Pause,
  PencilSimple,
  Play,
  Plus,
  Power,
  ShieldCheck,
  SlidersHorizontal,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import type {
  HardwareMonitorSnapshot,
  OverlayAnchor,
  OverlayBehaviorConfig,
  OverlayConfig,
  OverlayMetricConfig,
  OverlayMetricId,
  OverlayMetricState,
  OverlayOperationMode,
  OverlayPerGameRule,
  OverlayPositionConfig,
  OverlayProfile,
  OverlayRuntimeState,
  OverlayThemeId,
  OverlayVisualConfig,
} from '../../types';
import type { AppLanguage } from '../../services/launcherSettings';
import { getTranslations } from '../../i18n/translations';
import {
  applyThemePresetToVisual,
  createDefaultMetricsList,
  createDefaultPositionConfig,
  createDefaultVisualConfig,
  createWebFallbackRuntimeState,
  getDesktopOverlayBridge,
  loadWebOverlayConfig,
  saveWebOverlayConfig,
} from '../../services/overlayService';
import { OverlayLivePreview } from './OverlayLivePreview';

import { selectPrimaryGpu } from '../../services/hardwareMonitor';

interface PerformanceOverlayViewProps {
  isDesktopApp: boolean;
  language: AppLanguage;
  hardwareSnapshot: HardwareMonitorSnapshot | null;
  runtimeState: OverlayRuntimeState | null;
  onUpdateRuntimeState?: (next: OverlayRuntimeState) => void;
  onSyncStartWithOs?: (enabled: boolean) => Promise<void> | void;
  onOpenHardwareMonitor?: () => void;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type CustomizerTab = 'metrics' | 'appearance' | 'position' | 'behavior';

const ANCHOR_OPTIONS: OverlayAnchor[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
  'custom',
];

function extractColorPickerHex(rawColor: string, fallback = '#0f172a'): string {
  if (/^#[0-9a-fA-F]{6}$/.test(rawColor)) return rawColor;
  const match = rawColor.match(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (!match) return fallback;
  const r = Math.min(255, Number(match[1])).toString(16).padStart(2, '0');
  const g = Math.min(255, Number(match[2])).toString(16).padStart(2, '0');
  const b = Math.min(255, Number(match[3])).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

export const PerformanceOverlayView = memo(function PerformanceOverlayView({
  isDesktopApp,
  language,
  hardwareSnapshot,
  runtimeState,
  onUpdateRuntimeState,
  onSyncStartWithOs,
  onOpenHardwareMonitor,
  onNotify,
}: PerformanceOverlayViewProps) {
  const t = getTranslations(language).overlay;
  const bridge = useMemo(() => getDesktopOverlayBridge(), []);
  const hasDesktopOverlay = Boolean(isDesktopApp && bridge);

  const [localFallbackState, setLocalFallbackState] = useState<OverlayRuntimeState>(() =>
    createWebFallbackRuntimeState(loadWebOverlayConfig())
  );

  const effectiveState = hasDesktopOverlay && runtimeState ? runtimeState : localFallbackState;
  const config = effectiveState.config;

  const activeProfile = useMemo(
    () =>
      config.profiles.find((p) => p.id === config.activeProfileId) || config.profiles[0],
    [config.profiles, config.activeProfileId]
  );

  const activeDisplay = useMemo(() => {
    const displays = effectiveState.displays || [];
    if (activeProfile.position.displayId !== 'primary') {
      const matched = displays.find(
        (d) => String(d.id) === String(activeProfile.position.displayId)
      );
      if (matched) return matched;
    }
    return (
      displays.find((d) => d.isPrimary) ||
      displays[0] || {
        id: 'primary',
        label: 'Primary Display (1920x1080)',
        isPrimary: true,
        scaleFactor: 1,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      }
    );
  }, [effectiveState.displays, activeProfile.position.displayId]);

  const [activeTab, setActiveTab] = useState<CustomizerTab>('metrics');
  const [isRenamingProfile, setIsRenamingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState(activeProfile.name);
  const [autoHideInput, setAutoHideInput] = useState('');
  const [newRuleProcess, setNewRuleProcess] = useState('');
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleAction, setNewRuleAction] = useState<OverlayPerGameRule['action']>('show');
  const [newRuleProfileId, setNewRuleProfileId] = useState<string>('');
  const [isBusyAction, setIsBusyAction] = useState(false);
  const [showProviderConsent, setShowProviderConsent] = useState(false);
  const [showMangoHudConfigConsent, setShowMangoHudConfigConsent] = useState(false);
  const [isProviderBusy, setIsProviderBusy] = useState(false);
  const [providerFeedback, setProviderFeedback] = useState<{
    message: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const [liveClockDisplay, setLiveClockDisplay] = useState<string>(() => {
    const now = new Date();
    return `${now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric' })} · ${now.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  });
  const providerSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setLiveClockDisplay(
        `${now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric' })} · ${now.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      );
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const primaryGpu = useMemo(
    () => selectPrimaryGpu(hardwareSnapshot?.gpus),
    [hardwareSnapshot?.gpus]
  );

  const primaryGpuCapabilities = useMemo(() => {
    const list = hardwareSnapshot?.capabilities?.gpuTechnologies || [];
    if (list.length === 0) return null;
    if (primaryGpu) {
      const matched = list.find(
        (cap) => cap.gpuId === primaryGpu.id || (primaryGpu.model && cap.model === primaryGpu.model)
      );
      if (matched) return matched;
    }
    return list.find((cap) => !cap.isIntegrated) || list[0];
  }, [hardwareSnapshot?.capabilities?.gpuTechnologies, primaryGpu]);

  const supportedFeaturesCount = useMemo(() => {
    if (!primaryGpuCapabilities?.features) return 0;
    return primaryGpuCapabilities.features.filter(
      (f) => f.hardwareSupported || f.status === 'active' || f.status === 'supported'
    ).length;
  }, [primaryGpuCapabilities]);

  const hasEnabledFpsMetrics = useMemo(
    () =>
      activeProfile.metrics.some(
        (m) =>
          m.enabled &&
          (m.id === 'fps' || m.id === 'frametime' || m.id === 'fps_avg' || m.id === 'fps_1_low')
      ),
    [activeProfile.metrics]
  );

  const openProviderSetupFromBanner = useCallback((mode: 'install' | 'mangohud') => {
    setActiveTab('metrics');
    if (mode === 'install') {
      setShowProviderConsent(true);
    } else {
      setShowMangoHudConfigConsent(true);
    }
    setTimeout(() => {
      providerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }, []);

  useEffect(() => {
    setProfileNameDraft(activeProfile.name);
    setIsRenamingProfile(false);
  }, [activeProfile.id, activeProfile.name]);

  const commitConfigPatch = useCallback(
    async (nextConfig: OverlayConfig) => {
      if (hasDesktopOverlay && bridge) {
        const updated = await bridge.updateConfig({
          enabled: nextConfig.enabled,
          visible: nextConfig.visible,
          monitoringPaused: nextConfig.monitoringPaused,
          activeProfileId: nextConfig.activeProfileId,
          profiles: nextConfig.profiles,
          behavior: nextConfig.behavior,
        });
        if (updated) {
          onUpdateRuntimeState?.(updated);
        }
        return;
      }
      saveWebOverlayConfig(nextConfig);
      setLocalFallbackState(createWebFallbackRuntimeState(nextConfig));
    },
    [hasDesktopOverlay, bridge, onUpdateRuntimeState]
  );

  const updateActiveProfile = useCallback(
    (updater: (profile: OverlayProfile) => OverlayProfile) => {
      const nextProfiles = config.profiles.map((p) =>
        p.id === activeProfile.id ? updater(p) : p
      );
      void commitConfigPatch({ ...config, profiles: nextProfiles });
    },
    [config, activeProfile.id, commitConfigPatch]
  );

  const handleUpdateVisual = useCallback(
    (patch: Partial<OverlayVisualConfig>) => {
      updateActiveProfile((p) => ({
        ...p,
        visual: { ...p.visual, ...patch },
      }));
    },
    [updateActiveProfile]
  );

  const handleUpdatePosition = useCallback(
    (patch: Partial<OverlayPositionConfig>) => {
      updateActiveProfile((p) => ({
        ...p,
        position: { ...p.position, ...patch },
      }));
    },
    [updateActiveProfile]
  );

  const handleUpdateBehavior = useCallback(
    async (patch: Partial<OverlayBehaviorConfig>) => {
      const nextBehavior: OverlayBehaviorConfig = {
        ...config.behavior,
        ...patch,
        hotkeys: {
          ...config.behavior.hotkeys,
          ...(patch.hotkeys || {}),
        },
      };
      if (patch.mode) {
        nextBehavior.showOnlyWhenGameRunning = patch.mode === 'in-game';
        nextBehavior.showOnDesktopWithoutGames = patch.mode !== 'in-game';
      }
      if (typeof patch.startWithOs === 'boolean' && onSyncStartWithOs) {
        await onSyncStartWithOs(patch.startWithOs);
      }
      await commitConfigPatch({ ...config, behavior: nextBehavior });
    },
    [config, commitConfigPatch, onSyncStartWithOs]
  );

  const handleToggleEnabled = async () => {
    setIsBusyAction(true);
    try {
      const target = !config.enabled;
      if (hasDesktopOverlay && bridge) {
        const next = await bridge.setEnabled(target);
        if (next) onUpdateRuntimeState?.(next);
      } else {
        await commitConfigPatch({ ...config, enabled: target });
      }
    } finally {
      setIsBusyAction(false);
    }
  };

  const handleToggleVisible = async () => {
    const target = !config.visible;
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.setVisible(target);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      await commitConfigPatch({ ...config, visible: target });
    }
  };

  const handleTogglePause = async () => {
    const target = !config.monitoringPaused;
    if (hasDesktopOverlay && bridge) {
      const next = target ? await bridge.pauseMonitoring() : await bridge.resumeMonitoring();
      if (next) onUpdateRuntimeState?.(next);
    } else {
      await commitConfigPatch({ ...config, monitoringPaused: target });
    }
  };

  const handleToggleClickThrough = async () => {
    const target = !activeProfile.position.clickThrough;
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.setClickThrough(target);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      handleUpdatePosition({ clickThrough: target });
    }
  };

  const handleSetMode = async (mode: OverlayOperationMode) => {
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.setMode(mode);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      await handleUpdateBehavior({ mode });
    }
  };

  const handleStopBackground = async () => {
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.exitBackground();
      if (next) onUpdateRuntimeState?.(next);
      onNotify?.(t.statusDisabled, 'info');
    } else {
      await commitConfigPatch({ ...config, enabled: false, monitoringPaused: false });
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.switchProfile(profileId);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      await commitConfigPatch({ ...config, activeProfileId: profileId });
    }
  };

  const handleCreateProfile = async () => {
    const newId = `profile-${Date.now()}`;
    const newName = `Profile ${config.profiles.length + 1}`;
    const created: OverlayProfile = {
      id: newId,
      name: newName,
      isDefault: false,
      metrics: createDefaultMetricsList('detailed'),
      visual: createDefaultVisualConfig('glass'),
      position: createDefaultPositionConfig(),
    };
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.upsertProfile({ ...created, activate: true });
      if (next) onUpdateRuntimeState?.(next);
    } else {
      await commitConfigPatch({
        ...config,
        profiles: [...config.profiles, created],
        activeProfileId: created.id,
      });
    }
  };

  const handleDuplicateProfile = async () => {
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.duplicateProfile(activeProfile.id);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      const copy: OverlayProfile = {
        ...activeProfile,
        id: `profile-${Date.now()}`,
        name: `${activeProfile.name} (Copy)`,
        isDefault: false,
        metrics: activeProfile.metrics.map((m) => ({ ...m })),
        visual: { ...activeProfile.visual },
        position: { ...activeProfile.position },
      };
      await commitConfigPatch({
        ...config,
        profiles: [...config.profiles, copy],
        activeProfileId: copy.id,
      });
    }
  };

  const handleDeleteProfile = async () => {
    if (config.profiles.length <= 1) return;
    if (hasDesktopOverlay && bridge) {
      const next = await bridge.deleteProfile(activeProfile.id);
      if (next) onUpdateRuntimeState?.(next);
    } else {
      const remaining = config.profiles.filter((p) => p.id !== activeProfile.id);
      await commitConfigPatch({
        ...config,
        profiles: remaining,
        activeProfileId: remaining[0].id,
      });
    }
  };

  const handleSaveProfileName = () => {
    const clean = profileNameDraft.trim().slice(0, 60);
    if (!clean) {
      setIsRenamingProfile(false);
      setProfileNameDraft(activeProfile.name);
      return;
    }
    updateActiveProfile((p) => ({ ...p, name: clean }));
    setIsRenamingProfile(false);
  };

  const sortedMetrics = useMemo(
    () => [...activeProfile.metrics].sort((a, b) => a.order - b.order),
    [activeProfile.metrics]
  );

  const enabledMetricCount = useMemo(
    () => sortedMetrics.filter((m) => m.enabled).length,
    [sortedMetrics]
  );

  const handleUpdateMetric = (metricId: OverlayMetricId, patch: Partial<OverlayMetricConfig>) => {
    updateActiveProfile((p) => ({
      ...p,
      metrics: p.metrics.map((m) => (m.id === metricId ? { ...m, ...patch } : m)),
    }));
  };

  const handleMoveMetric = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sortedMetrics.length) return;
    const reordered = [...sortedMetrics];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    const normalized = reordered.map((m, idx) => ({ ...m, order: idx }));
    updateActiveProfile((p) => ({ ...p, metrics: normalized }));
  };

  const handleApplyLayoutMode = (mode: OverlayVisualConfig['layoutMode']) => {
    if (mode === 'compact') {
      updateActiveProfile((p) => ({
        ...p,
        visual: {
          ...p.visual,
          layoutMode: 'compact',
          columns: 'auto',
          showGraphs: false,
          showHeader: false,
        },
      }));
    } else if (mode === 'detailed') {
      updateActiveProfile((p) => ({
        ...p,
        visual: {
          ...p.visual,
          layoutMode: 'detailed',
          columns: 1,
          showGraphs: true,
          showHeader: true,
        },
      }));
    } else {
      handleUpdateVisual({ layoutMode: 'custom' });
    }
  };

  const handleAddAutoHideApp = () => {
    const clean = autoHideInput.trim().replace(/^.*[/\\]/, '').toLowerCase();
    if (!clean) return;
    if (config.behavior.autoHideApps.includes(clean)) {
      setAutoHideInput('');
      return;
    }
    void handleUpdateBehavior({
      autoHideApps: [...config.behavior.autoHideApps, clean],
    });
    setAutoHideInput('');
  };

  const handleRemoveAutoHideApp = (proc: string) => {
    void handleUpdateBehavior({
      autoHideApps: config.behavior.autoHideApps.filter((a) => a !== proc),
    });
  };

  const handleAddPerGameRule = () => {
    const cleanProc = newRuleProcess.trim().replace(/^.*[/\\]/, '').toLowerCase();
    if (!cleanProc) return;
    const nextRule: OverlayPerGameRule = {
      id: `rule-${Date.now()}`,
      processName: cleanProc,
      gameTitle: newRuleTitle.trim() || cleanProc,
      action: newRuleAction,
      profileId: newRuleAction === 'use-profile' ? newRuleProfileId || activeProfile.id : null,
      enabled: true,
    };
    const filtered = config.behavior.perGameRules.filter(
      (r) => r.processName.toLowerCase() !== cleanProc
    );
    void handleUpdateBehavior({
      perGameRules: [...filtered, nextRule],
    });
    setNewRuleProcess('');
    setNewRuleTitle('');
  };

  const handleRemovePerGameRule = (ruleId: string) => {
    void handleUpdateBehavior({
      perGameRules: config.behavior.perGameRules.filter((r) => r.id !== ruleId),
    });
  };

  const handleRefreshDisplays = async () => {
    if (!hasDesktopOverlay || !bridge) return;
    const displays = await bridge.refreshDisplays();
    const freshState = await bridge.getState();
    if (freshState) {
      onUpdateRuntimeState?.({ ...freshState, displays });
    }
  };

  const handleCheckProviders = async () => {
    if (!hasDesktopOverlay || !bridge?.checkProviders) {
      const msg = t.webPreviewBannerDesc;
      setProviderFeedback({ message: msg, tone: 'info' });
      onNotify?.(msg, 'info');
      return;
    }
    setIsProviderBusy(true);
    setProviderFeedback(null);
    try {
      const next = await bridge.checkProviders();
      if (next) {
        onUpdateRuntimeState?.(next);
        const p = next.providerState;
        if (p) {
          const checkedAt = p.lastCheckedAt
            ? ` (${new Date(p.lastCheckedAt).toLocaleTimeString()})`
            : '';
          if (p.permissionState === 'live') {
            const msg = `${p.permissionReason || t.providerCheckLiveMsg}${checkedAt}`;
            setProviderFeedback({ message: msg, tone: 'success' });
            onNotify?.(msg, 'success');
          } else if (p.permissionState === 'permission_required') {
            const detail = p.permissionReason || t.providerCheckPermRequiredMsg;
            const msg = `${detail}${checkedAt}`;
            setProviderFeedback({ message: msg, tone: 'info' });
            onNotify?.(msg, 'info');
          } else if (!p.installed && p.providerId !== 'macos_native') {
            const msg = `${p.permissionReason || t.providerCheckNotInstalledMsg}${checkedAt}`;
            setProviderFeedback({ message: msg, tone: 'info' });
            onNotify?.(msg, 'info');
          } else {
            const msg = `${p.permissionReason || t.providerCheckLiveMsg}${checkedAt}`;
            setProviderFeedback({ message: msg, tone: 'info' });
            onNotify?.(msg, 'info');
          }
        }
      } else {
        const msg = 'Provider status check returned no update.';
        setProviderFeedback({ message: msg, tone: 'info' });
        onNotify?.(msg, 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to verify telemetry provider';
      setProviderFeedback({ message: msg, tone: 'error' });
      onNotify?.(msg, 'error');
    } finally {
      setIsProviderBusy(false);
    }
  };

  const handleRelaunchElevated = async () => {
    if (!hasDesktopOverlay || !bridge?.relaunchElevated) return;
    setIsProviderBusy(true);
    setProviderFeedback(null);
    try {
      const res = await bridge.relaunchElevated(true);
      if (res?.runtimeState) onUpdateRuntimeState?.(res.runtimeState);
      if (res?.ok) {
        onNotify?.(t.providerRelaunchAdminBtn, 'success');
      } else if (res?.error) {
        setProviderFeedback({ message: res.error, tone: 'error' });
        onNotify?.(res.error, 'error');
      }
    } finally {
      setIsProviderBusy(false);
    }
  };

  const handleGrantPerfLogUsers = async () => {
    if (!hasDesktopOverlay || !bridge?.grantPerfLogUsers) return;
    setIsProviderBusy(true);
    setProviderFeedback(null);
    try {
      const res = await bridge.grantPerfLogUsers(true);
      if (res?.runtimeState) onUpdateRuntimeState?.(res.runtimeState);
      if (res?.ok) {
        const msg = res.relogonRequired
          ? t.providerPerfLogGrantedRelogonMsg
          : t.providerCheckLiveMsg;
        setProviderFeedback({ message: msg, tone: 'success' });
        onNotify?.(msg, 'success');
      } else if (res?.error) {
        setProviderFeedback({ message: res.error, tone: 'error' });
        onNotify?.(res.error, 'error');
      }
    } finally {
      setIsProviderBusy(false);
    }
  };

  const handleInstallProviderConfirmed = async () => {
    if (!hasDesktopOverlay || !bridge?.installProvider) return;
    setIsProviderBusy(true);
    setProviderFeedback(null);
    try {
      const res = await bridge.installProvider(true);
      if (res?.runtimeState) onUpdateRuntimeState?.(res.runtimeState);
      if (res?.ok) {
        setShowProviderConsent(false);
        onNotify?.(`${effectiveState.providerState?.providerName || 'Provider'} installed`, 'success');
      } else if (res?.error) {
        setProviderFeedback({ message: res.error, tone: 'error' });
        onNotify?.(res.error, 'error');
      }
    } finally {
      setIsProviderBusy(false);
    }
  };

  const handleConfigureMangoHudConfirmed = async () => {
    if (!hasDesktopOverlay || !bridge?.configureMangoHud) return;
    setIsProviderBusy(true);
    setProviderFeedback(null);
    try {
      const res = await bridge.configureMangoHud(true);
      if (res?.runtimeState) onUpdateRuntimeState?.(res.runtimeState);
      if (res?.ok) {
        setShowMangoHudConfigConsent(false);
        onNotify?.(`MangoHud logging configured (${res.logDir || ''})`, 'success');
      } else if (res?.error) {
        setProviderFeedback({ message: res.error, tone: 'error' });
        onNotify?.(res.error, 'error');
      }
    } finally {
      setIsProviderBusy(false);
    }
  };

  const formatStateText = (state?: OverlayMetricState): string => {
    switch (state) {
      case 'live':
        return t.stateLive;
      case 'unsupported':
        return t.stateUnsupported;
      case 'permission_required':
        return t.statePermissionRequired;
      case 'error':
        return t.stateError;
      case 'unavailable':
      default:
        return t.stateUnavailable;
    }
  };

  const stateToneClass = (state?: OverlayMetricState): string => {
    switch (state) {
      case 'live':
        return 'text-emerald-600 dark:text-[#34d399]';
      case 'permission_required':
        return 'text-amber-600 dark:text-[#fbbf24]';
      case 'error':
        return 'text-rose-600 dark:text-[#fb7185]';
      case 'unsupported':
      case 'unavailable':
      default:
        return 'text-slate-500 dark:text-[#8b9bb4]';
    }
  };

  const statusText = useMemo(() => {
    if (!config.enabled) return t.statusDisabled;
    if (config.monitoringPaused) return t.statusPaused;
    if (effectiveState.shouldDisplay) {
      return effectiveState.activeGame?.gameTitle
        ? `${t.statusActive} · ${effectiveState.activeGame.gameTitle}`
        : t.statusActive;
    }
    if (config.behavior.mode === 'in-game' && !effectiveState.activeGame) {
      return t.statusWaitingForGame;
    }
    return t.statusBackgroundActive;
  }, [config.enabled, config.monitoringPaused, config.behavior.mode, effectiveState.shouldDisplay, effectiveState.activeGame, t]);

  const statusToneClass = !config.enabled
    ? 'text-slate-500 dark:text-[#8b9bb4]'
    : config.monitoringPaused
    ? 'text-amber-600 dark:text-[#fbbf24]'
    : effectiveState.shouldDisplay
    ? 'text-emerald-600 dark:text-[#34d399]'
    : 'text-[#0284c7] dark:text-[#38bdf8]';

  const stats = effectiveState.resourceStats;
  const compat = effectiveState.compatibility;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 lg:px-8 py-4 sm:py-6">
      <div className="max-w-[1600px] mx-auto space-y-5">
        {/* Web Preview Notice */}
        {!hasDesktopOverlay && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-500/[0.08] border border-amber-200 dark:border-amber-400/25 p-3.5 flex items-start gap-3">
            <WarningCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5 text-[12.5px]">
              <div className="font-bold text-amber-900 dark:text-amber-200">
                {t.webPreviewBannerTitle}
              </div>
              <p className="text-amber-800/90 dark:text-amber-300/85">
                {t.webPreviewBannerDesc}
              </p>
            </div>
          </div>
        )}

        {/* Top Header & Master Lifecycle Controls */}
        <section className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-xs dark:shadow-md">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <Gauge className="w-5 h-5 text-[var(--sa-accent)] shrink-0" />
                <h1 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                  {t.pageTitle}
                </h1>
                <span className="px-2 py-0.5 rounded-md border border-sky-300/60 dark:border-sky-400/30 bg-sky-500/10 text-[10.5px] font-bold tracking-wide text-[#0284c7] dark:text-[#38bdf8] whitespace-nowrap shrink-0">
                  {t.windowsOnlyBadge}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-white/20">
                  ·
                </span>
                <span className={`text-[12.5px] font-semibold ${statusToneClass}`}>
                  {statusText}
                </span>
              </div>
              <p className="text-[12.5px] text-slate-600 dark:text-[#8b9bb4] max-w-3xl">
                {t.pageSubtitle}
              </p>
            </div>

            {/* Primary Controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusyAction}
                onClick={() => void handleToggleEnabled()}
                className={`inline-flex items-center gap-2 min-h-[38px] px-4 py-1.5 rounded-[var(--sa-btn-radius)] text-[12.5px] font-semibold transition-colors cursor-pointer disabled:opacity-55 ${
                  config.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'sa-btn-primary'
                }`}
              >
                <Power className="w-4 h-4 shrink-0" />
                <span>{config.enabled ? t.statusActive : t.masterEnableLabel}</span>
              </button>

              {config.enabled && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleToggleVisible()}
                    className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-[12px] font-semibold cursor-pointer"
                  >
                    {config.visible ? (
                      <>
                        <EyeSlash className="w-4 h-4" />
                        <span>{t.hideOverlayBtn}</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-4 h-4" />
                        <span>{t.showOverlayBtn}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-[12px] font-semibold cursor-pointer"
                  >
                    {config.monitoringPaused ? (
                      <>
                        <Play weight="fill" className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{t.resumeMonitoringBtn}</span>
                      </>
                    ) : (
                      <>
                        <Pause weight="fill" className="w-3.5 h-3.5 text-amber-500" />
                        <span>{t.pauseMonitoringBtn}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleToggleClickThrough()}
                    className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-[12px] font-semibold cursor-pointer"
                  >
                    {activeProfile.position.clickThrough ? (
                      <>
                        <LockSimple className="w-3.5 h-3.5" />
                        <span>{t.clickThroughLockedBtn}</span>
                      </>
                    ) : (
                      <>
                        <LockSimpleOpen className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{t.clickThroughUnlockedBtn}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleStopBackground()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-[var(--sa-btn-radius)] border border-rose-300 dark:border-rose-500/35 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[12px] font-semibold transition-colors cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{t.stopBackgroundBtn}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Operating Mode Segmented Control + Real Footprint Strip */}
          <div className="pt-3.5 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[12px] font-semibold text-slate-700 dark:text-[#cbd5e1]">
                {t.modeLabel}:
              </span>
              <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-slate-100 dark:bg-[#11161d] border border-slate-200 dark:border-white/[0.08] gap-1">
                {(
                  [
                    { id: 'in-game', label: t.modeInGame },
                    { id: 'desktop', label: t.modeDesktop },
                    { id: 'both', label: t.modeBoth },
                  ] as const
                ).map((modeOpt) => {
                  const selected = config.behavior.mode === modeOpt.id;
                  return (
                    <button
                      key={modeOpt.id}
                      type="button"
                      onClick={() => void handleSetMode(modeOpt.id)}
                      className={`px-3 py-1.5 rounded-md text-[12px] font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-white dark:bg-[#1f2937] text-[#0284c7] dark:text-[#38bdf8] shadow-xs'
                          : 'text-slate-600 dark:text-[#9cb0c9] hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Real Footprint Metrics */}
            <div
              dir="ltr"
              className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] font-mono-tabular text-slate-600 dark:text-[#9cb0c9]"
            >
              <span>
                {t.footprintOverlayRam}:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {stats.overlayRssMB !== null ? `${stats.overlayRssMB} MB` : stats.windowCreated ? 'Measured' : '0 MB (Idle)'}
                </strong>
              </span>
              <span>
                {t.footprintOverlayCpu}:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {stats.overlayCpuPercent !== null
                    ? `${stats.overlayCpuPercent}%`
                    : typeof stats.mainCpuPercent === 'number'
                    ? `${stats.mainCpuPercent}%`
                    : '0.0%'}
                </strong>
              </span>
              <span>
                {t.footprintPayload}:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {stats.lastPayloadBytes > 0 ? `${stats.lastPayloadBytes} B` : '0 B'}
                </strong>
              </span>
              <span>
                {t.footprintTimers}:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {stats.activeTimers}
                  {typeof stats.activeWatchers === 'number' && stats.activeWatchers > 0
                    ? ` · ${stats.activeWatchers}W`
                    : ''}
                </strong>
              </span>
            </div>
          </div>

          {/* Profile Switcher & CRUD Bar */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="text-[12px] font-semibold text-slate-700 dark:text-[#cbd5e1]">
                {t.profileBarTitle}:
              </span>
              {isRenamingProfile ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={profileNameDraft}
                    onChange={(e) => setProfileNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveProfileName();
                      if (e.key === 'Escape') {
                        setProfileNameDraft(activeProfile.name);
                        setIsRenamingProfile(false);
                      }
                    }}
                    placeholder={t.profileNamePlaceholder}
                    className="sa-search-input min-h-[34px] px-2.5 py-1 text-[12.5px] w-48"
                  />
                  <button
                    type="button"
                    onClick={handleSaveProfileName}
                    className="sa-btn-primary min-h-[34px] px-3 py-1 text-[12px] cursor-pointer"
                  >
                    {t.profileSaveBtn}
                  </button>
                </div>
              ) : (
                <select
                  value={activeProfile.id}
                  onChange={(e) => void handleSwitchProfile(e.target.value)}
                  aria-label={t.profileBarTitle}
                  className="sa-search-input min-h-[36px] px-3 py-1 text-[12.5px] font-semibold cursor-pointer"
                >
                  {config.profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCreateProfile()}
                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-[12px] font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.profileNewBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDuplicateProfile()}
                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-[12px] font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{t.profileDuplicateBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileNameDraft(activeProfile.name);
                  setIsRenamingProfile(true);
                }}
                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-[12px] font-medium cursor-pointer"
              >
                <PencilSimple className="w-3.5 h-3.5" />
                <span>{t.profileRenameBtn}</span>
              </button>
              <button
                type="button"
                disabled={config.profiles.length <= 1}
                onClick={() => void handleDeleteProfile()}
                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-45 text-rose-600 dark:text-rose-400 cursor-pointer"
              >
                <Trash className="w-3.5 h-3.5" />
                <span>{t.profileDeleteBtn}</span>
              </button>
            </div>
          </div>

          {/* Smart Telemetry & GPU Summary Strip */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-[12px]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-[#8b9bb4] font-medium">
                  {t.liveClockLabel}:
                </span>
                <span dir="ltr" className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                  {liveClockDisplay}
                </span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 dark:text-[#8b9bb4] font-medium">
                  {t.detectedGpuLabel}:
                </span>
                <span dir="ltr" className="font-semibold text-slate-900 dark:text-white truncate max-w-[260px]">
                  {primaryGpu?.model || primaryGpuCapabilities?.model || '--'}
                </span>
                {primaryGpuCapabilities?.architecture && (
                  <span dir="ltr" className="text-[11px] font-mono-tabular text-[#0284c7] dark:text-[#38bdf8]">
                    ({primaryGpuCapabilities.architecture})
                  </span>
                )}
              </div>
              {primaryGpuCapabilities?.driverVersion && (
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-[#8b9bb4] font-medium">
                    {t.driverLabel}:
                  </span>
                  <span dir="ltr" className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                    {primaryGpuCapabilities.driverVersion}
                  </span>
                </div>
              )}
              {supportedFeaturesCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-[#34d399] text-[11px] font-semibold whitespace-nowrap">
                  {supportedFeaturesCount} {t.capabilitiesCountLabel}
                </span>
              )}
            </div>
            {onOpenHardwareMonitor && (
              <button
                type="button"
                onClick={onOpenHardwareMonitor}
                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[30px] px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer shrink-0"
              >
                <Desktop className="w-3.5 h-3.5" />
                <span>{t.openHardwareMonitorBtn}</span>
              </button>
            )}
          </div>

          {hasDesktopOverlay &&
            hasEnabledFpsMetrics &&
            !effectiveState.fpsStatus.available &&
            effectiveState.providerState &&
            config.behavior.fpsSourceMode !== 'disabled' && (
              <div className="pt-3 border-t border-slate-200/80 dark:border-white/[0.06] space-y-2 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <WarningCircle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        effectiveState.providerState.permissionState === 'permission_required'
                          ? 'text-amber-500'
                          : 'text-[#0284c7] dark:text-[#38bdf8]'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white me-2">
                        {t.providerSectionTitle}: {effectiveState.providerState.providerName}
                      </span>
                      {effectiveState.activeGame?.gameTitle && (
                        <span dir="ltr" className="font-mono-tabular text-[11.5px] font-semibold text-emerald-600 dark:text-[#34d399] me-2">
                          [{effectiveState.activeGame.gameTitle} · PID {effectiveState.activeGame.pid}]
                        </span>
                      )}
                      <span className="text-slate-600 dark:text-[#9cb0c9]">
                        {effectiveState.providerState.sessionActive && effectiveState.activeGame?.gameTitle
                          ? `PresentMon ETW streaming for ${effectiveState.activeGame.processName}; waiting for 3D frames...`
                          : effectiveState.fpsStatus.reason || effectiveState.providerState.permissionReason}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!effectiveState.providerState.installed &&
                    effectiveState.providerState.providerId !== 'macos_native' ? (
                      <button
                        type="button"
                        disabled={isProviderBusy || effectiveState.providerState.installInProgress}
                        onClick={() => openProviderSetupFromBanner('install')}
                        className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[30px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <span>{t.providerInstallBtn}</span>
                      </button>
                    ) : (
                      <>
                        {effectiveState.providerState.providerId === 'presentmon' &&
                          effectiveState.providerState.installed &&
                          effectiveState.providerState.permissionState === 'permission_required' && (
                            <>
                              {bridge?.relaunchElevated && (
                                <button
                                  type="button"
                                  disabled={isProviderBusy}
                                  onClick={() => void handleRelaunchElevated()}
                                  className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[30px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{t.providerRelaunchAdminBtn}</span>
                                </button>
                              )}
                              {bridge?.grantPerfLogUsers && !effectiveState.providerState.isPerfLogUser && (
                                <button
                                  type="button"
                                  disabled={isProviderBusy}
                                  onClick={() => void handleGrantPerfLogUsers()}
                                  className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[30px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <span>{t.providerGrantPerfLogBtn}</span>
                                </button>
                              )}
                            </>
                          )}
                        <button
                          type="button"
                          disabled={isProviderBusy}
                          onClick={() => void handleCheckProviders()}
                          className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[30px] px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <ArrowClockwise className={`w-3.5 h-3.5 ${isProviderBusy ? 'animate-spin' : ''}`} />
                          <span>{isProviderBusy ? t.providerCheckingLabel : t.providerCheckBtn}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {providerFeedback && (
                  <p
                    className={`text-[11.5px] font-medium pl-6 ${
                      providerFeedback.tone === 'success'
                        ? 'text-emerald-600 dark:text-[#34d399]'
                        : providerFeedback.tone === 'error'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-[#fbbf24]'
                    }`}
                  >
                    {providerFeedback.message}
                  </p>
                )}
              </div>
            )}
        </section>

        {/* Main Split Workspace: Live Preview + Configurator */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-5 items-start">
          {/* Left Column: Live Preview & OS Compatibility */}
          <div className="space-y-5">
            <OverlayLivePreview
              profile={activeProfile}
              language={language}
              hardwareSnapshot={hardwareSnapshot}
              fpsStatus={effectiveState.fpsStatus}
              metricStates={effectiveState.metricStates}
              activeDisplay={activeDisplay}
              monitoringPaused={config.monitoringPaused}
              activeGameTitle={effectiveState.activeGame?.gameTitle}
              onUpdatePosition={handleUpdatePosition}
            />

            {/* Honest OS Compatibility & Limitations */}
            <section className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-md">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-white/[0.06]">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
                  <h2 className="text-[13.5px] font-bold text-slate-900 dark:text-white">
                    {t.compatTitle}
                  </h2>
                </div>
                <span dir="ltr" className="text-[11.5px] font-mono-tabular text-slate-500 dark:text-[#8b9bb4]">
                  {compat.platform} · {compat.displayServer}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
                <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-white/[0.05]">
                  <span className="text-slate-600 dark:text-[#9cb0c9]">{t.compatDesktopOverlay}</span>
                  <span className={compat.supportsDesktopOverlay ? 'font-semibold text-emerald-600 dark:text-[#34d399]' : 'font-semibold text-amber-600 dark:text-amber-400'}>
                    {compat.supportsDesktopOverlay ? t.compatSupported : t.compatUnsupported}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-white/[0.05]">
                  <span className="text-slate-600 dark:text-[#9cb0c9]">{t.compatBorderlessGames}</span>
                  <span className={compat.supportsInGameBorderless ? 'font-semibold text-emerald-600 dark:text-[#34d399]' : 'font-semibold text-amber-600 dark:text-amber-400'}>
                    {compat.supportsInGameBorderless ? t.compatSupported : t.compatUnsupported}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-white/[0.05]">
                  <span className="text-slate-600 dark:text-[#9cb0c9]">{t.compatExclusiveFullscreen}</span>
                  <span className={compat.supportsInGameExclusiveFullscreen ? 'font-semibold text-emerald-600 dark:text-[#34d399]' : 'font-semibold text-slate-500 dark:text-[#8b9bb4]'}>
                    {compat.supportsInGameExclusiveFullscreen ? t.compatSupported : t.compatUnsupported}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-white/[0.05]">
                  <span className="text-slate-600 dark:text-[#9cb0c9]">{t.compatHotkeys}</span>
                  <span className={compat.supportsGlobalHotkeys ? 'font-semibold text-emerald-600 dark:text-[#34d399]' : 'font-semibold text-amber-600 dark:text-amber-400'}>
                    {compat.supportsGlobalHotkeys ? t.compatSupported : t.compatUnsupported}
                  </span>
                </div>
              </div>

              {compat.notes.length > 0 && (
                <ul className="space-y-1 pt-1 text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
                  {compat.notes.map((note, idx) => (
                    <li key={idx} className="leading-relaxed">
                      · {note}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Right Column: Customizer Tabs */}
          <section className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] overflow-hidden shadow-xs dark:shadow-md">
            {/* Tab Bar */}
            <div className="flex flex-wrap items-center gap-1 p-2 bg-slate-50 dark:bg-[#12171f] border-b border-slate-200 dark:border-white/[0.08]">
              {(
                [
                  { id: 'metrics', label: t.tabMetrics, icon: SlidersHorizontal },
                  { id: 'appearance', label: t.tabAppearance, icon: Palette },
                  { id: 'position', label: t.tabPosition, icon: Monitor },
                  { id: 'behavior', label: t.tabBehavior, icon: Gear },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#1d2633] text-[#0284c7] dark:text-[#38bdf8] border border-slate-200 dark:border-white/[0.1] shadow-2xs'
                        : 'text-slate-600 dark:text-[#9cb0c9] hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-4 sm:p-5 space-y-5">
              {/* TAB 1: METRICS & LAYOUT */}
              {activeTab === 'metrics' && (
                <div className="space-y-5">
                  {/* Layout & Display Switches */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="space-y-1 text-[12px]">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.layoutModeLabel}
                      </span>
                      <select
                        value={activeProfile.visual.layoutMode}
                        onChange={(e) =>
                          handleApplyLayoutMode(e.target.value as OverlayVisualConfig['layoutMode'])
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="detailed">{t.layoutDetailed}</option>
                        <option value="compact">{t.layoutCompact}</option>
                        <option value="custom">{t.layoutCustom}</option>
                      </select>
                    </label>

                    <label className="space-y-1 text-[12px]">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.columnsLabel}
                      </span>
                      <select
                        value={String(activeProfile.visual.columns)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          handleUpdateVisual({
                            columns: raw === 'auto' ? 'auto' : (Number(raw) as 1 | 2 | 3),
                          });
                        }}
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="auto">{t.columnsAuto}</option>
                        <option value="1">1</option>
                        <option value="2">2</option>
                        <option value="3">3</option>
                      </select>
                    </label>

                    <label className="space-y-1 text-[12px]">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.updateIntervalLabel}
                      </span>
                      <select
                        value={config.behavior.updateIntervalMs}
                        onChange={(e) =>
                          void handleUpdateBehavior({ updateIntervalMs: Number(e.target.value) })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular cursor-pointer"
                      >
                        <option value={500}>500 ms</option>
                        <option value={1000}>1000 ms (Recommended)</option>
                        <option value={1500}>1500 ms</option>
                        <option value={2000}>2000 ms</option>
                        <option value={3000}>3000 ms (Low CPU)</option>
                        <option value={5000}>5000 ms (Eco)</option>
                      </select>
                    </label>
                  </div>

                  {/* Quick Toggles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[12px]">
                    {[
                      {
                        label: t.showLabelsToggle,
                        checked: activeProfile.visual.showMetricLabels,
                        onChange: (val: boolean) => handleUpdateVisual({ showMetricLabels: val }),
                      },
                      {
                        label: t.showGraphsToggle,
                        checked: activeProfile.visual.showGraphs,
                        onChange: (val: boolean) => handleUpdateVisual({ showGraphs: val }),
                      },
                      {
                        label: t.showHeaderToggle,
                        checked: activeProfile.visual.showHeader,
                        onChange: (val: boolean) => handleUpdateVisual({ showHeader: val }),
                      },
                      {
                        label: t.showDateTimeToggle,
                        checked: activeProfile.visual.showDateTime !== false,
                        onChange: (val: boolean) => handleUpdateVisual({ showDateTime: val }),
                      },
                      {
                        label: t.hideUnavailableToggle,
                        checked: activeProfile.visual.hideUnavailableMetrics,
                        onChange: (val: boolean) =>
                          handleUpdateVisual({ hideUnavailableMetrics: val }),
                      },
                    ].map((toggle) => (
                      <label
                        key={toggle.label}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12171f] cursor-pointer"
                      >
                        <span className="font-medium text-slate-700 dark:text-[#cbd5e1]">
                          {toggle.label}
                        </span>
                        <input
                          type="checkbox"
                          checked={toggle.checked}
                          onChange={(e) => toggle.onChange(e.target.checked)}
                          className="w-4 h-4 accent-[#0284c7] dark:accent-[#38bdf8] cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>

                  {/* Ordered Metrics Table */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                    <div className="flex items-center justify-between text-[12.5px]">
                      <h3 className="font-bold text-slate-900 dark:text-white">
                        {t.metricsSectionTitle}
                      </h3>
                      <span dir="ltr" className="font-mono-tabular text-[11.5px] text-slate-500 dark:text-[#8b9bb4]">
                        {enabledMetricCount} / {sortedMetrics.length} {t.metricsSelectedCount}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-white/[0.06] border border-slate-200 dark:border-white/[0.08] rounded-lg overflow-hidden">
                      {sortedMetrics.map((metric, idx) => {
                        const metricStatus = effectiveState.metricStates?.[metric.id];
                        return (
                        <div
                          key={metric.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-[#141a22] text-[12px]"
                        >
                          <div className="flex items-center gap-2.5 min-w-[165px]">
                            <input
                              type="checkbox"
                              checked={metric.enabled}
                              onChange={(e) =>
                                handleUpdateMetric(metric.id, { enabled: e.target.checked })
                              }
                              aria-label={t.metricLabels[metric.id]}
                              className="w-4 h-4 accent-[#0284c7] dark:accent-[#38bdf8] cursor-pointer"
                            />
                            <span
                              className={`font-semibold ${
                                metric.enabled
                                  ? 'text-slate-900 dark:text-white'
                                  : 'text-slate-400 dark:text-[#6e7e94]'
                              }`}
                            >
                              {t.metricLabels[metric.id]}
                            </span>
                            {metricStatus && (
                              <span
                                title={metricStatus.reason}
                                className={`text-[10.5px] font-medium ${stateToneClass(metricStatus.state)}`}
                              >
                                · {formatStateText(metricStatus.state)}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {/* Graph Toggle */}
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-[#9cb0c9] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={metric.showGraph}
                                onChange={(e) =>
                                  handleUpdateMetric(metric.id, { showGraph: e.target.checked })
                                }
                                className="w-3.5 h-3.5 accent-[#0284c7] cursor-pointer"
                              />
                              <span>{t.metricGraphToggle}</span>
                            </label>

                            {/* Warning Threshold */}
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-[#9cb0c9]">
                              <span>{t.thresholdLabel}:</span>
                              <input
                                type="number"
                                min={0}
                                max={10000}
                                value={metric.warningThreshold ?? ''}
                                placeholder={t.thresholdPlaceholder}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  handleUpdateMetric(metric.id, {
                                    warningThreshold: raw === '' ? null : Number(raw),
                                  });
                                }}
                                dir="ltr"
                                className="sa-search-input w-16 min-h-[28px] px-1.5 py-0.5 text-[11px] font-mono-tabular"
                              />
                            </label>

                            {/* Per-metric Color Override */}
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="color"
                                value={metric.colorOverride || extractColorPickerHex(activeProfile.visual.textColor, '#f8fafc')}
                                onChange={(e) =>
                                  handleUpdateMetric(metric.id, { colorOverride: e.target.value })
                                }
                                title={t.metricLabels[metric.id]}
                                className="w-6 h-6 rounded border border-slate-200 dark:border-white/15 bg-transparent cursor-pointer"
                              />
                              {metric.colorOverride && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateMetric(metric.id, { colorOverride: null })
                                  }
                                  title={t.metricColorReset}
                                  className="text-[10.5px] text-slate-500 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                                >
                                  ×
                                </button>
                              )}
                            </div>

                            {/* Order Up/Down */}
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveMetric(idx, -1)}
                                aria-label="Move up"
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === sortedMetrics.length - 1}
                                onClick={() => handleMoveMetric(idx, 1)}
                                aria-label="Move down"
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Honest Non-Injecting FPS Telemetry & Consented Provider Setup */}
                  <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                        {t.fpsHonestyTitle}
                      </h3>
                      <span className="text-[11.5px] font-medium text-slate-600 dark:text-[#9cb0c9]">
                        {t.fpsCurrentStatusLabel}:{' '}
                        <strong className={stateToneClass(effectiveState.fpsStatus.state || (effectiveState.fpsStatus.available ? 'live' : 'unavailable'))}>
                          {effectiveState.fpsStatus.available
                            ? `${formatStateText('live')} (${effectiveState.fpsStatus.source})`
                            : formatStateText(effectiveState.fpsStatus.state || 'unavailable')}
                        </strong>
                      </span>
                    </div>
                    <p className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4] leading-relaxed">
                      {t.fpsHonestyDesc}
                    </p>

                    {effectiveState.providerState && (
                      <div
                        ref={providerSectionRef}
                        className="rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#12171f] p-3 space-y-2.5 text-[12px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {t.providerSectionTitle}: {effectiveState.providerState.providerName}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-[#8b9bb4] mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>
                                {effectiveState.providerState.installed
                                  ? `${t.providerInstalledLabel}${
                                      effectiveState.providerState.version
                                        ? ` · ${t.providerVersionLabel} ${effectiveState.providerState.version}`
                                        : ''
                                    }`
                                  : t.providerNotInstalledLabel}
                              </span>
                              <span className={stateToneClass(effectiveState.providerState.permissionState)}>
                                {t.providerPermissionLabel}: {formatStateText(effectiveState.providerState.permissionState)}
                              </span>
                              {effectiveState.providerState.providerId === 'presentmon' &&
                                typeof effectiveState.providerState.isAdmin === 'boolean' && (
                                  <span className={effectiveState.providerState.isAdmin ? 'text-emerald-600 dark:text-[#34d399]' : 'text-slate-500 dark:text-[#8b9bb4]'}>
                                    {t.providerAdminRightsLabel}: {effectiveState.providerState.isAdmin ? 'Yes' : 'No'}
                                  </span>
                                )}
                              {effectiveState.providerState.providerId === 'presentmon' &&
                                typeof effectiveState.providerState.isPerfLogUser === 'boolean' && (
                                  <span className={effectiveState.providerState.isPerfLogUser ? 'text-emerald-600 dark:text-[#34d399]' : 'text-slate-500 dark:text-[#8b9bb4]'}>
                                    {t.providerPerfLogGroupLabel}: {effectiveState.providerState.isPerfLogUser ? 'Yes' : 'No'}
                                  </span>
                                )}
                              {effectiveState.providerState.lastCheckedAt && (
                                <span dir="ltr" className="font-mono-tabular text-slate-500 dark:text-[#7a8ca5]">
                                  {t.providerLastCheckedLabel}:{' '}
                                  {new Date(effectiveState.providerState.lastCheckedAt).toLocaleTimeString()}
                                </span>
                              )}
                              {effectiveState.providerState.sessionActive && (
                                <span dir="ltr" className="font-mono-tabular text-emerald-600 dark:text-[#34d399]">
                                  {t.providerSessionActiveLabel}: {effectiveState.providerState.sessionPid}
                                </span>
                              )}
                            </div>
                          </div>

                          {hasDesktopOverlay && (
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isProviderBusy}
                                onClick={() => void handleCheckProviders()}
                                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <ArrowClockwise className={`w-3.5 h-3.5 ${isProviderBusy ? 'animate-spin' : ''}`} />
                                <span>{isProviderBusy ? t.providerCheckingLabel : t.providerCheckBtn}</span>
                              </button>

                              {!effectiveState.providerState.installed &&
                                effectiveState.providerState.providerId !== 'macos_native' && (
                                  <button
                                    type="button"
                                    disabled={isProviderBusy || effectiveState.providerState.installInProgress}
                                    onClick={() => setShowProviderConsent((prev) => !prev)}
                                    className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <span>{t.providerInstallBtn}</span>
                                  </button>
                                )}

                              {effectiveState.providerState.providerId === 'presentmon' &&
                                effectiveState.providerState.installed &&
                                effectiveState.providerState.permissionState === 'permission_required' && (
                                  <>
                                    {bridge?.relaunchElevated && (
                                      <button
                                        type="button"
                                        disabled={isProviderBusy}
                                        onClick={() => void handleRelaunchElevated()}
                                        className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        <span>{t.providerRelaunchAdminBtn}</span>
                                      </button>
                                    )}
                                    {bridge?.grantPerfLogUsers && !effectiveState.providerState.isPerfLogUser && (
                                      <button
                                        type="button"
                                        disabled={isProviderBusy}
                                        onClick={() => void handleGrantPerfLogUsers()}
                                        className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        <span>{t.providerGrantPerfLogBtn}</span>
                                      </button>
                                    )}
                                  </>
                                )}

                              {effectiveState.providerState.providerId === 'mangohud' &&
                                effectiveState.providerState.installed &&
                                !effectiveState.providerState.mangohudLogDir && (
                                  <button
                                    type="button"
                                    disabled={isProviderBusy}
                                    onClick={() => setShowMangoHudConfigConsent((prev) => !prev)}
                                    className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <span>{t.providerConfigureMangoHudBtn}</span>
                                  </button>
                                )}
                            </div>
                          )}
                        </div>

                        {effectiveState.providerState.permissionReason && (
                          <p className="text-[11px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
                            {effectiveState.providerState.permissionReason}
                          </p>
                        )}

                        {effectiveState.providerState.executablePath && (
                          <div dir="ltr" className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-[#7a8ca5] truncate">
                            {effectiveState.providerState.executablePath}
                          </div>
                        )}

                        {(providerFeedback || effectiveState.providerState.lastInstallError || effectiveState.providerState.sessionError) && (
                          <p
                            className={`text-[11px] font-medium leading-relaxed ${
                              providerFeedback?.tone === 'success'
                                ? 'text-emerald-600 dark:text-[#34d399]'
                                : providerFeedback?.tone === 'info' &&
                                  !effectiveState.providerState.lastInstallError &&
                                  !effectiveState.providerState.sessionError
                                ? 'text-amber-600 dark:text-[#fbbf24]'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {providerFeedback?.message ||
                              effectiveState.providerState.lastInstallError ||
                              effectiveState.providerState.sessionError}
                          </p>
                        )}

                        {showProviderConsent && (
                          <div className="pt-2.5 mt-2 border-t border-slate-200 dark:border-white/[0.08] space-y-2 text-[11.5px]">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {t.consentDialogTitle}: {effectiveState.providerState.consentInfo.name}
                            </div>
                            <dl className="grid grid-cols-1 gap-1.5 text-slate-600 dark:text-[#9cb0c9]">
                              <div>
                                <dt className="inline font-semibold text-slate-800 dark:text-slate-200">{t.consentLicenseLabel}: </dt>
                                <dd className="inline">
                                  {effectiveState.providerState.consentInfo.license} · {effectiveState.providerState.consentInfo.downloadSizeApprox}
                                </dd>
                              </div>
                              <div>
                                <dt className="inline font-semibold text-slate-800 dark:text-slate-200">{t.consentPermissionsLabel}: </dt>
                                <dd className="inline">{effectiveState.providerState.consentInfo.permissionsRequired}</dd>
                              </div>
                              <div>
                                <dt className="inline font-semibold text-slate-800 dark:text-slate-200">{t.consentCompatibilityLabel}: </dt>
                                <dd className="inline">{effectiveState.providerState.consentInfo.compatibility}</dd>
                              </div>
                              <div>
                                <dt className="inline font-semibold text-slate-800 dark:text-slate-200">{t.consentResourcesLabel}: </dt>
                                <dd className="inline">{effectiveState.providerState.consentInfo.resourceImpact}</dd>
                              </div>
                            </dl>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isProviderBusy}
                                onClick={() => void handleInstallProviderConfirmed()}
                                className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <span>{t.consentConfirmBtn}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isProviderBusy}
                                onClick={() => setShowProviderConsent(false)}
                                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer"
                              >
                                <span>{t.consentCancelBtn}</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {showMangoHudConfigConsent && (
                          <div className="pt-2.5 mt-2 border-t border-slate-200 dark:border-white/[0.08] space-y-2 text-[11.5px]">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {t.mangoHudConsentTitle}
                            </div>
                            <p className="text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
                              {t.mangoHudConsentDesc}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isProviderBusy}
                                onClick={() => void handleConfigureMangoHudConfirmed()}
                                className="sa-btn-primary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <span>{t.mangoHudConsentConfirmBtn}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isProviderBusy}
                                onClick={() => setShowMangoHudConfigConsent(false)}
                                className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-[11.5px] font-semibold cursor-pointer"
                              >
                                <span>{t.consentCancelBtn}</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                      <label className="space-y-1">
                        <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.fpsSourceLabel}
                        </span>
                        <select
                          value={config.behavior.fpsSourceMode}
                          onChange={(e) =>
                            void handleUpdateBehavior({
                              fpsSourceMode: e.target.value as OverlayBehaviorConfig['fpsSourceMode'],
                            })
                          }
                          className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                        >
                          <option value="auto">{t.fpsSourceAuto}</option>
                          <option value="custom_file">{t.fpsSourceCustomFile}</option>
                          <option value="disabled">{t.fpsSourceDisabled}</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.fpsTelemetryPathLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          disabled={config.behavior.fpsSourceMode === 'disabled'}
                          value={config.behavior.fpsTelemetryPath}
                          placeholder={t.fpsTelemetryPathPlaceholder}
                          onChange={(e) =>
                            void handleUpdateBehavior({ fpsTelemetryPath: e.target.value })
                          }
                          className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular disabled:opacity-50"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: APPEARANCE & THEME */}
              {activeTab === 'appearance' && (
                <div className="space-y-5">
                  <div className="space-y-2.5">
                    <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                      {t.themePresetsTitle}
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                      {(
                        [
                          { id: 'telemetry_card', label: t.themeTelemetryCard, swatches: ['#141517', '#7c5dfa', '#9ef075', '#ef3340'] },
                          { id: 'classic_osd', label: t.themeClassicOsd, swatches: ['#0f141c', '#22c55e', '#38bdf8', '#f87171'] },
                          { id: 'glass', label: t.themeGlass, swatches: ['#0d131d', '#38bdf8', '#f1f5f9', '#94a3b8'] },
                          { id: 'dark', label: t.themeDark, swatches: ['#121821', '#38bdf8', '#f8fafc', '#fbbf24'] },
                          { id: 'pure_black', label: t.themePureBlack, swatches: ['#000000', '#22c55e', '#ffffff', '#f59e0b'] },
                          { id: 'light', label: t.themeLight, swatches: ['#f8fafc', '#0284c7', '#0f172a', '#d97706'] },
                          { id: 'custom', label: t.themeCustom, swatches: ['#0f172a', '#38bdf8', '#f59e0b', '#fb7185'] },
                        ] as const
                      ).map((preset) => {
                        const selected = activeProfile.visual.theme === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              updateActiveProfile((p) => ({
                                ...p,
                                visual: applyThemePresetToVisual(
                                  p.visual,
                                  preset.id as OverlayThemeId
                                ),
                              }))
                            }
                            className={`flex flex-col items-start gap-1.5 px-3 py-2.5 rounded-lg border text-left text-[11.5px] font-semibold transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#0284c7] dark:border-[#38bdf8] bg-sky-500/10 text-[#0284c7] dark:text-[#38bdf8]'
                                : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12171f] text-slate-700 dark:text-[#cbd5e1] hover:border-slate-300 dark:hover:border-white/[0.2]'
                            }`}
                          >
                            <div dir="ltr" className="flex items-center gap-1 w-full">
                              {preset.swatches.map((hex, i) => (
                                <span
                                  key={i}
                                  style={{ backgroundColor: hex }}
                                  className="h-2 flex-1 rounded-xs border border-black/15 dark:border-white/15"
                                />
                              ))}
                            </div>
                            <span className="truncate w-full">{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Color Controls */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                    <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                      {t.colorsTitle}
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12px]">
                      {(
                        [
                          { key: 'backgroundColor', label: t.colorBg },
                          { key: 'textColor', label: t.colorText },
                          { key: 'accentColor', label: t.colorAccent },
                          { key: 'graphColor', label: t.colorGraph },
                          { key: 'warningColor', label: t.colorWarning },
                          { key: 'borderColor', label: t.colorBorder },
                        ] as const
                      ).map((colorField) => {
                        const currentVal = activeProfile.visual[colorField.key];
                        return (
                          <div key={colorField.key} className="space-y-1">
                            <span className="block font-medium text-slate-600 dark:text-[#9cb0c9]">
                              {colorField.label}
                            </span>
                            <div dir="ltr" className="flex items-center gap-1.5">
                              <input
                                type="color"
                                value={extractColorPickerHex(currentVal)}
                                onChange={(e) =>
                                  handleUpdateVisual({
                                    theme: 'custom',
                                    [colorField.key]: e.target.value,
                                  })
                                }
                                className="w-8 h-8 rounded border border-slate-200 dark:border-white/[0.12] bg-transparent shrink-0 cursor-pointer"
                              />
                              <input
                                type="text"
                                value={currentVal}
                                onChange={(e) =>
                                  handleUpdateVisual({
                                    theme: 'custom',
                                    [colorField.key]: e.target.value,
                                  })
                                }
                                className="sa-search-input w-full min-h-[32px] px-2 py-1 text-[11px] font-mono-tabular"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Opacity & Blur Sliders */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[12px]">
                    <label className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.opacityLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular font-bold text-[#0284c7] dark:text-[#38bdf8]">
                          {activeProfile.visual.opacity}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={100}
                        value={activeProfile.visual.opacity}
                        onChange={(e) =>
                          handleUpdateVisual({ opacity: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] dark:accent-[#38bdf8] cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.blurLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular font-bold text-[#0284c7] dark:text-[#38bdf8]">
                          {activeProfile.visual.blurIntensity} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={32}
                        value={activeProfile.visual.blurIntensity}
                        onChange={(e) =>
                          handleUpdateVisual({ blurIntensity: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] dark:accent-[#38bdf8] cursor-pointer"
                      />
                    </label>
                  </div>

                  {/* Typography & Box Geometry */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[12px]">
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.fontFamilyLabel}
                      </span>
                      <select
                        value={activeProfile.visual.fontFamily}
                        onChange={(e) =>
                          handleUpdateVisual({
                            fontFamily: e.target.value as OverlayVisualConfig['fontFamily'],
                          })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="mono">{t.fontMono}</option>
                        <option value="system">{t.fontSystem}</option>
                        <option value="display">{t.fontDisplay}</option>
                        <option value="inter">{t.fontInter}</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.fontWeightLabel}
                      </span>
                      <select
                        value={activeProfile.visual.fontWeight}
                        onChange={(e) =>
                          handleUpdateVisual({
                            fontWeight: e.target.value as OverlayVisualConfig['fontWeight'],
                          })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="normal">{t.weightNormal}</option>
                        <option value="medium">{t.weightMedium}</option>
                        <option value="semibold">{t.weightSemibold}</option>
                        <option value="bold">{t.weightBold}</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.shadowIntensityLabel}
                      </span>
                      <select
                        value={activeProfile.visual.shadowIntensity}
                        onChange={(e) =>
                          handleUpdateVisual({
                            shadowIntensity: e.target
                              .value as OverlayVisualConfig['shadowIntensity'],
                          })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="none">{t.shadowNone}</option>
                        <option value="subtle">{t.shadowSubtle}</option>
                        <option value="medium">{t.shadowMedium}</option>
                        <option value="strong">{t.shadowStrong}</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.fontSizeLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular">{activeProfile.visual.fontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={22}
                        value={activeProfile.visual.fontSize}
                        onChange={(e) =>
                          handleUpdateVisual({ fontSize: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.borderRadiusLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular">{activeProfile.visual.borderRadius}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        value={activeProfile.visual.borderRadius}
                        onChange={(e) =>
                          handleUpdateVisual({ borderRadius: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.borderWidthLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular">{activeProfile.visual.borderWidth}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={4}
                        value={activeProfile.visual.borderWidth}
                        onChange={(e) =>
                          handleUpdateVisual({ borderWidth: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.paddingLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular">{activeProfile.visual.padding}px</span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={24}
                        value={activeProfile.visual.padding}
                        onChange={(e) =>
                          handleUpdateVisual({ padding: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>

                    <label className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.rowGapLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular">{activeProfile.visual.rowGap}px</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={16}
                        value={activeProfile.visual.rowGap}
                        onChange={(e) =>
                          handleUpdateVisual({ rowGap: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* TAB 3: POSITION & DISPLAYS */}
              {activeTab === 'position' && (
                <div className="space-y-5">
                  {compat.supportsPositioning === false && (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-400/25 bg-amber-50 dark:bg-amber-500/[0.08] px-3 py-2 text-[11.5px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                      <WarningCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{t.waylandPositionNote}</span>
                    </div>
                  )}
                  <div className="space-y-2">
                    <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                      {t.positionAnchorTitle}
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {ANCHOR_OPTIONS.map((anchor) => {
                        const labelMap: Record<OverlayAnchor, string> = {
                          'top-left': t.anchorTopLeft,
                          'top-center': t.anchorTopCenter,
                          'top-right': t.anchorTopRight,
                          'bottom-left': t.anchorBottomLeft,
                          'bottom-center': t.anchorBottomCenter,
                          'bottom-right': t.anchorBottomRight,
                          custom: t.anchorCustom,
                        };
                        const selected = activeProfile.position.anchor === anchor;
                        return (
                          <button
                            key={anchor}
                            type="button"
                            onClick={() => handleUpdatePosition({ anchor })}
                            className={`px-2.5 py-2 rounded-lg border text-[11.5px] font-semibold transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#0284c7] dark:border-[#38bdf8] bg-sky-500/10 text-[#0284c7] dark:text-[#38bdf8]'
                                : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12171f] text-slate-700 dark:text-[#cbd5e1]'
                            }`}
                          >
                            {labelMap[anchor]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Coordinates */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[12px]">
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.coordXLabel}
                      </span>
                      <input
                        type="number"
                        dir="ltr"
                        value={activeProfile.position.x}
                        onChange={(e) =>
                          handleUpdatePosition({
                            anchor: 'custom',
                            x: Number(e.target.value) || 0,
                          })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.coordYLabel}
                      </span>
                      <input
                        type="number"
                        dir="ltr"
                        value={activeProfile.position.y}
                        onChange={(e) =>
                          handleUpdatePosition({
                            anchor: 'custom',
                            y: Number(e.target.value) || 0,
                          })
                        }
                        className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular"
                      />
                    </label>
                  </div>

                  {/* Display Selection & DPI Scale */}
                  <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-[12px]">
                    <div className="flex flex-wrap items-end gap-2.5">
                      <label className="flex-1 min-w-[220px] space-y-1">
                        <span className="block font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.displayLabel}
                        </span>
                        <select
                          value={activeProfile.position.displayId}
                          onChange={(e) => handleUpdatePosition({ displayId: e.target.value })}
                          className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] cursor-pointer"
                        >
                          <option value="primary">Primary Display</option>
                          {(effectiveState.displays || []).map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.label} ({d.bounds.width}×{d.bounds.height} @ {(d.scaleFactor * 100).toFixed(0)}%)
                            </option>
                          ))}
                        </select>
                      </label>
                      {hasDesktopOverlay && (
                        <button
                          type="button"
                          onClick={() => void handleRefreshDisplays()}
                          className="sa-btn-secondary inline-flex items-center gap-1.5 min-h-[36px] px-3 text-[12px] cursor-pointer"
                        >
                          <ArrowClockwise className="w-3.5 h-3.5" />
                          <span>{t.refreshDisplaysBtn}</span>
                        </button>
                      )}
                    </div>

                    <label className="block space-y-1.5">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                          {t.uiScaleLabel}
                        </span>
                        <span dir="ltr" className="font-mono-tabular font-bold text-[#0284c7] dark:text-[#38bdf8]">
                          {Math.round(activeProfile.position.uiScale * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.75}
                        max={1.5}
                        step={0.05}
                        value={activeProfile.position.uiScale}
                        onChange={(e) =>
                          handleUpdatePosition({ uiScale: Number(e.target.value) })
                        }
                        className="w-full accent-[#0284c7] cursor-pointer"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {[
                        {
                          label: t.respectDpiLabel,
                          checked: activeProfile.position.respectDpiScaling,
                          onChange: (val: boolean) =>
                            handleUpdatePosition({ respectDpiScaling: val }),
                        },
                        {
                          label: t.alwaysOnTopLabel,
                          checked: activeProfile.position.alwaysOnTop,
                          onChange: (val: boolean) => handleUpdatePosition({ alwaysOnTop: val }),
                        },
                        {
                          label: t.clickThroughLabel,
                          checked: activeProfile.position.clickThrough,
                          onChange: (val: boolean) => handleUpdatePosition({ clickThrough: val }),
                        },
                      ].map((item) => (
                        <label
                          key={item.label}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12171f] cursor-pointer"
                        >
                          <span className="font-medium text-slate-700 dark:text-[#cbd5e1]">
                            {item.label}
                          </span>
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onChange={(e) => item.onChange(e.target.checked)}
                            className="w-4 h-4 accent-[#0284c7] cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: BEHAVIOR, HOTKEYS & RULES */}
              {activeTab === 'behavior' && (
                <div className="space-y-5 text-[12px]">
                  {/* Background Lifecycle & Startup */}
                  <div className="space-y-2.5">
                    <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                      {t.backgroundLifecycleTitle}
                    </h3>
                    <div className="space-y-2">
                      {[
                        {
                          title: t.startWithOsLabel,
                          desc: t.startWithOsDesc,
                          checked: config.behavior.startWithOs,
                          onChange: (val: boolean) => void handleUpdateBehavior({ startWithOs: val }),
                        },
                        {
                          title: t.startOnLaunchLabel,
                          desc: t.startOnLaunchDesc,
                          checked: config.behavior.startMonitoringOnLaunch,
                          onChange: (val: boolean) =>
                            void handleUpdateBehavior({ startMonitoringOnLaunch: val }),
                        },
                        {
                          title: t.destroyWhenHiddenLabel,
                          desc: t.destroyWhenHiddenDesc,
                          checked: config.behavior.destroyWindowWhenHidden,
                          onChange: (val: boolean) =>
                            void handleUpdateBehavior({ destroyWindowWhenHidden: val }),
                        },
                      ].map((row) => (
                        <label
                          key={row.title}
                          className="flex items-start justify-between gap-3 p-3 rounded-lg bg-slate-50 dark:bg-[#12171f] cursor-pointer"
                        >
                          <div className="space-y-0.5">
                            <div className="font-semibold text-slate-800 dark:text-white">
                              {row.title}
                            </div>
                            <div className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
                              {row.desc}
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => row.onChange(e.target.checked)}
                            className="w-4 h-4 mt-0.5 accent-[#0284c7] shrink-0 cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>

                    <label className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="font-semibold text-slate-700 dark:text-[#cbd5e1]">
                        {t.gameWatchIntervalLabel}
                      </span>
                      <select
                        value={config.behavior.gameWatchIntervalMs}
                        onChange={(e) =>
                          void handleUpdateBehavior({
                            gameWatchIntervalMs: Number(e.target.value),
                          })
                        }
                        className="sa-search-input min-h-[34px] px-2.5 text-[12px] font-mono-tabular cursor-pointer"
                      >
                        <option value={1500}>1500 ms</option>
                        <option value={3000}>3000 ms (Recommended)</option>
                        <option value={5000}>5000 ms</option>
                        <option value={10000}>10000 ms</option>
                      </select>
                    </label>
                  </div>

                  {/* Global Hotkeys */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <Keyboard className="w-4 h-4 text-[var(--sa-accent)]" />
                      <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                        {t.hotkeysTitle}
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {(
                        [
                          { key: 'toggleVisibility', label: t.hotkeyToggleVisibility },
                          { key: 'togglePauseMonitoring', label: t.hotkeyPauseMonitoring },
                          { key: 'toggleClickThrough', label: t.hotkeyClickThrough },
                        ] as const
                      ).map((hk) => (
                        <label key={hk.key} className="space-y-1">
                          <span className="block font-medium text-slate-600 dark:text-[#9cb0c9]">
                            {hk.label}
                          </span>
                          <input
                            type="text"
                            dir="ltr"
                            value={config.behavior.hotkeys[hk.key]}
                            onChange={(e) =>
                              void handleUpdateBehavior({
                                hotkeys: {
                                  ...config.behavior.hotkeys,
                                  [hk.key]: e.target.value,
                                },
                              })
                            }
                            className="sa-search-input w-full min-h-[34px] px-2.5 text-[11.5px] font-mono-tabular"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Auto-Hide Apps */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                    <div>
                      <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                        {t.autoHideAppsTitle}
                      </h3>
                      <p className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
                        {t.autoHideAppsDesc}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={autoHideInput}
                        onChange={(e) => setAutoHideInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAddAutoHideApp();
                        }}
                        placeholder={t.autoHidePlaceholder}
                        className="sa-search-input flex-1 min-h-[34px] px-2.5 text-[12px] font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={handleAddAutoHideApp}
                        className="sa-btn-secondary min-h-[34px] px-3 text-[12px] cursor-pointer"
                      >
                        {t.addBtn}
                      </button>
                    </div>
                    {config.behavior.autoHideApps.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {config.behavior.autoHideApps.map((proc) => (
                          <button
                            key={proc}
                            type="button"
                            onClick={() => handleRemoveAutoHideApp(proc)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#12171f] border border-slate-200 dark:border-white/[0.08] font-mono-tabular text-[11.5px] text-slate-700 dark:text-[#cbd5e1] hover:text-rose-500 cursor-pointer"
                          >
                            <Desktop className="w-3 h-3" />
                            <span>{proc}</span>
                            <span aria-hidden="true">×</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Per-Game Rules */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                    <div>
                      <h3 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                        {t.perGameRulesTitle}
                      </h3>
                      <p className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
                        {t.perGameRulesDesc}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={newRuleProcess}
                        onChange={(e) => setNewRuleProcess(e.target.value)}
                        placeholder={t.ruleProcessPlaceholder}
                        className="sa-search-input min-h-[34px] px-2.5 text-[12px] font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={newRuleTitle}
                        onChange={(e) => setNewRuleTitle(e.target.value)}
                        placeholder={t.ruleTitlePlaceholder}
                        className="sa-search-input min-h-[34px] px-2.5 text-[12px]"
                      />
                      <select
                        value={newRuleAction}
                        onChange={(e) =>
                          setNewRuleAction(e.target.value as OverlayPerGameRule['action'])
                        }
                        className="sa-search-input min-h-[34px] px-2.5 text-[12px] cursor-pointer"
                      >
                        <option value="show">{t.ruleActionShow}</option>
                        <option value="hide">{t.ruleActionHide}</option>
                        <option value="use-profile">{t.ruleActionProfile}</option>
                      </select>

                      <div className="flex items-center gap-2">
                        {newRuleAction === 'use-profile' && (
                          <select
                            value={newRuleProfileId || activeProfile.id}
                            onChange={(e) => setNewRuleProfileId(e.target.value)}
                            className="sa-search-input flex-1 min-h-[34px] px-2.5 text-[12px] cursor-pointer"
                          >
                            {config.profiles.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={handleAddPerGameRule}
                          className="sa-btn-primary min-h-[34px] px-3 text-[12px] cursor-pointer"
                        >
                          {t.addBtn}
                        </button>
                      </div>
                    </div>

                    {config.behavior.perGameRules.length === 0 ? (
                      <p className="text-[11.5px] text-slate-500 dark:text-[#8b9bb4]">
                        {t.ruleEmptyText}
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-white/[0.06] border border-slate-200 dark:border-white/[0.08] rounded-lg overflow-hidden">
                        {config.behavior.perGameRules.map((rule) => (
                          <div
                            key={rule.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-[#141a22]"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-900 dark:text-white me-2">
                                {rule.gameTitle}
                              </span>
                              <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                                ({rule.processName})
                              </span>
                            </div>
                            <div className="flex items-center gap-2.5">
                              <span className="text-[11.5px] font-medium text-[#0284c7] dark:text-[#38bdf8]">
                                {rule.action === 'show'
                                  ? t.ruleActionShow
                                  : rule.action === 'hide'
                                  ? t.ruleActionHide
                                  : `${t.ruleActionProfile}: ${
                                      config.profiles.find((p) => p.id === rule.profileId)?.name ||
                                      activeProfile.name
                                    }`}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemovePerGameRule(rule.id)}
                                aria-label="Remove rule"
                                className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                              >
                                <Trash className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
});
