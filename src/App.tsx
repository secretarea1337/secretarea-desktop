import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle,
  Info,
  WarningCircle,
  WifiHigh,
  WifiSlash,
  X,
} from '@phosphor-icons/react';
import {
  fetchCatalogFromGas,
  getSavedGasUrl,
  loadCachedCatalog,
  loadFavorites,
  saveCachedCatalog,
  saveFavorites,
} from './services/sheetsApi';
import { precacheCatalogImages } from './services/imageCache';
import type {
  CloseBehaviorMode,
  ComponentId,
  ComponentManagerSnapshot,
  DiskDriveSpaceInfo,
  DownloadHistoryRecord,
  DownloadLimitsConfig,
  DownloadManagerSnapshot,
  DownloadTask,
  GameItem,
  HardwareMonitorSnapshot,
  LibrarySectionTab,
  MirrorLink,
  OverlayRuntimeState,
  PerformanceAdvancedSettings,
  PerformanceMode,
  PrimarySection,
  QbitConnectionState,
  QbitLifecyclePreferences,
  QbitSetupState,
  SheetCatalogData,
  SortOption,
  TorrentConnectionTestResult,
  TorrentDetectionResult,
  TorrentIntegrationConfig,
} from './types';
import {
  ALL_SHEET_TABS,
  computeSmartSearchScore,
  EMPTY_SHEET_CATALOG,
  toGameSlug,
} from './utils/parsers';
import { TopUtilityBar } from './components/TopUtilityBar';
import { Navbar } from './components/Navbar';
import { StoreView } from './components/StoreView';
import { NotificationCenterDrawer } from './components/NotificationCenterDrawer';
import type { OnboardingThemeChoice } from './components/FirstLaunchOnboarding';
import { AppBootLoader } from './components/reload/AppBootLoader';
import {
  markReloadCompleted,
  setReloadSoundMuted,
  wasRecentlyReloaded,
} from './components/reload/reloadAudio';

const LibrarySidebar = lazy(() =>
  import('./components/LibrarySidebar').then((m) => ({ default: m.LibrarySidebar }))
);
const LibraryView = lazy(() =>
  import('./components/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const ExtrasView = lazy(() =>
  import('./components/ExtrasView').then((m) => ({ default: m.ExtrasView }))
);
const StudiosView = lazy(() =>
  import('./components/StudiosView').then((m) => ({ default: m.StudiosView }))
);
const StudioDetailModal = lazy(() =>
  import('./components/StudioDetailModal').then((m) => ({ default: m.StudioDetailModal }))
);
const RequestsView = lazy(() =>
  import('./components/RequestsView').then((m) => ({ default: m.RequestsView }))
);
const DownloadsView = lazy(() =>
  import('./components/DownloadsView').then((m) => ({ default: m.DownloadsView }))
);
const HardwareMonitorView = lazy(() =>
  import('./components/HardwareMonitorView').then((m) => ({ default: m.HardwareMonitorView }))
);
const PerformanceOverlayView = lazy(() =>
  import('./components/overlay/PerformanceOverlayView').then((m) => ({
    default: m.PerformanceOverlayView,
  }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const GameDealsView = lazy(() =>
  import('./components/deals/GameDealsView').then((m) => ({ default: m.GameDealsView }))
);
const GameDetailModal = lazy(() =>
  import('./components/GameDetailModal').then((m) => ({ default: m.GameDetailModal }))
);
const DesktopUpdaterModal = lazy(() =>
  import('./components/DesktopUpdaterModal').then((m) => ({ default: m.DesktopUpdaterModal }))
);
const UpdateHistoryModal = lazy(() =>
  import('./components/UpdateHistoryModal').then((m) => ({ default: m.UpdateHistoryModal }))
);
const SpinWheelModal = lazy(() =>
  import('./components/SpinWheelModal').then((m) => ({ default: m.SpinWheelModal }))
);
const QbitSetupWizardModal = lazy(() =>
  import('./components/QbitSetupWizardModal').then((m) => ({
    default: m.QbitSetupWizardModal,
  }))
);
const FirstLaunchOnboarding = lazy(() =>
  import('./components/FirstLaunchOnboarding').then((m) => ({
    default: m.FirstLaunchOnboarding,
  }))
);
const HypervisorGuideModal = lazy(() =>
  import('./components/HypervisorGuideModal').then((m) => ({
    default: m.HypervisorGuideModal,
  }))
);
import {
  createBackgroundUpdateScheduler,
  getDesktopAppearanceBridge,
  getDesktopSettingsBridge,
  getDesktopUpdaterBridge,
  getDesktopWindowBridge,
  type DesktopReleaseNotesPayload,
  type DesktopUpdateState,
} from './services/desktopUpdater';
import {
  buildMirrorDownloadPayload,
  clampDownloadLimits,
  createWebFallbackTask,
  DEFAULT_DOWNLOAD_LIMITS,
  EMPTY_DOWNLOAD_SNAPSHOT,
  getDesktopDownloadsBridge,
  isSafeExternalBrowserUrl,
  loadWebFallbackSnapshot,
  saveWebFallbackDownloadLimits,
  saveWebFallbackTasks,
  saveWebFallbackTorrentConfig,
  type StartDownloadPayload,
} from './services/downloadManager';
import {
  EMPTY_QBIT_SETUP_STATE,
  getDesktopQbitSetupBridge,
  QBIT_OFFICIAL_DOWNLOAD_URL,
} from './services/qbitSetup';
import { getDesktopHardwareMonitorBridge } from './services/hardwareMonitor';
import { getDesktopOverlayBridge } from './services/overlayService';
import {
  ARIA2_OFFICIAL_RELEASES_URL,
  createWebFallbackComponentSnapshot,
  getDesktopComponentManagerBridge,
} from './services/componentManager';
import {
  applyDocumentLanguageSettings,
  applyDocumentPerformanceSettings,
  applyDocumentThemeSettings,
  buildPerformancePayloadForDesktop,
  compareAppVersions,
  DEFAULT_CUSTOM_THEME,
  DEFAULT_LAUNCHER_SETTINGS,
  detectRuntimePlatform,
  detectSystemPrefersDark,
  ensureCleanUpdateHistoryEpoch,
  getActiveConsoleTheme,
  getAppVersionString,
  getEffectivePerformanceConfig,
  getLastSeenAppVersion,
  getLocalDismissedUpgradeBannerVersion,
  isLocalOnboardingCompleted,
  loadLauncherSettings,
  resolveActiveOsTheme,
  resolveEffectiveLightMode,
  restoreDefaultThemeSettings,
  saveLauncherSettings,
  setLastSeenAppVersion,
  setLocalDismissedUpgradeBannerVersion,
  setLocalOnboardingCompleted,
  setLocalSetupSchemaVersion,
  SETUP_SCHEMA_VERSION,
  type AnimationMode,
  type AppearanceMode,
  type AppLanguage,
  type CustomThemeConfig,
  type LauncherSettings,
  type OsThemePreference,
} from './services/launcherSettings';
import { getTranslations } from './i18n/translations';
import {
  playPsBackSound,
  playPsBootChime,
  playPsClickSound,
  playPsHoverSound,
  setPsVolume,
  startPsAmbientSound,
  stopPsAmbientSound,
} from './utils/psSounds';
import {
  playXboxBackSound,
  playXboxBootChime,
  playXboxClickSound,
  playXboxHoverSound,
  setXboxVolume,
  startXboxAmbientSound,
  stopXboxAmbientSound,
} from './utils/xboxSounds';
import {
  playCursorClickSound,
  playCursorHoverSound,
  setUiCursorVolume,
} from './utils/uiCursorSounds';
import {
  setDefaultAmbientOsTone,
  setDefaultAmbientVolume,
  startDefaultAmbientSound,
  stopDefaultAmbientSound,
} from './utils/ambientSoundscape';
import { CustomCursorOverlay } from './components/CustomCursorOverlay';
import {
  detectAutoSystemSpecs,
  detectBrowserSystemSpecs,
  loadSavedCustomSystemSpecs,
  mergeSpecsWithHardwareSnapshot,
  saveCustomSystemSpecs,
  type SystemHardwareSpecs,
} from './services/systemSpecs';
import { evaluateCanRunGame } from './services/canRunIt';
import {
  buildNotificationFeed,
  ensureInitialUnreadSeeding,
  loadPersistedLiveNotificationEvents,
  reconcileCatalogNotifications,
  saveReadNotificationIds,
  seedNotificationBaselineIfEmpty,
  type CatalogNotificationItem,
} from './services/notificationCenter';
import {
  computeActiveTransferSpeeds,
  recordSpeedActivitySample,
} from './services/downloadSpeedActivity';
import {
  dismissDownloadAlert,
  getUnreadDownloadAlertsCount,
  loadDownloadAlerts,
  markAllDownloadAlertsRead,
  markDownloadAlertRead,
  reconcileDownloadNotifications,
  saveDownloadAlerts,
  type DownloadAlertNotification,
} from './services/downloadNotifications';
import {
  loadWebFallbackHistory,
  saveWebFallbackHistory,
  syncWebFallbackHistoryFromTasks,
} from './services/downloadHistory';

interface ToastItem {
  id: string;
  message: string;
  type: 'success' | 'info' | 'error';
}

function ViewLoadingSpinner() {
  return (
    <div className="flex-1 min-h-0 flex items-center justify-center p-8">
      <div className="w-7 h-7 rounded-full border-2 border-[var(--sa-accent)] border-t-transparent animate-spin" />
    </div>
  );
}

function findItemBySlug(catalog: SheetCatalogData, slug: string): GameItem | null {
  const clean = slug.trim().toLowerCase();
  if (!clean) return null;

  const searchOrder = [
    'game' as const,
    ...ALL_SHEET_TABS.filter((t) => t !== 'game' && t !== 'profil' && t !== 'maintenance'),
  ];

  for (const tab of searchOrder) {
    const match = (catalog[tab] || []).find(
      (item) => toGameSlug(item.name) === clean || item.id.toLowerCase() === clean
    );
    if (match) return match;
  }
  return null;
}

function updateGameUrlParam(slug: string | null, replace = false) {
  const url = new URL(window.location.href);
  const current = url.searchParams.get('game');
  if (slug) {
    if (current === slug) return;
    url.searchParams.set('game', slug);
  } else {
    if (!current) return;
    url.searchParams.delete('game');
  }
  if (replace) {
    window.history.replaceState({}, '', url.toString());
  } else {
    window.history.pushState({}, '', url.toString());
  }
}

function computeCatalogTabSignature(items: GameItem[]): string {
  if (!items || items.length === 0) return '0';
  let hash = items.length;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const mirrorsSig = (item.mirrors || [])
      .map((m) => `${m.group}:${m.label}:${m.url}:${m.note || ''}`)
      .join(',');
    const dlcsSig = (item.arabicDlcs || [])
      .map((d) => `${d.id}:${d.label}:${d.url}:${d.note || ''}`)
      .join(',');
    const modsSig = (item.mods || [])
      .map((m) => `${m.id}:${m.label}:${m.url}:${m.note || ''}`)
      .join(',');
    const rawEntriesSig = Object.entries(item.rawFields || {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    const token = `${item.id}|${item.name}|${item.version}|${item.coverImage}|${mirrorsSig}|${dlcsSig}|${modsSig}|${item.dateAdded}|${item.repackSize}|${item.originalSize}|${item.repackBy}|${item.genresRaw}|${item.languages}|${item.category}|${item.isPinned ? 1 : 0}|${item.isFree ? 1 : 0}|${item.description}|${item.trailerUrl}|${item.parsedRequirements?.raw || ''}|${(item.parsedSteps || []).join('|')}|${rawEntriesSig}`;
    for (let j = 0; j < token.length; j += 1) {
      hash = ((hash << 5) - hash + token.charCodeAt(j)) | 0;
    }
  }
  return `${items.length}:${hash >>> 0}`;
}

let defaultCatalogPromise: Promise<SheetCatalogData> | null = null;
function loadDefaultCatalogSnapshot(): Promise<SheetCatalogData> {
  if (!defaultCatalogPromise) {
    defaultCatalogPromise = import('./data/gamesCatalog').then((m) => m.DEFAULT_CATALOG);
  }
  return defaultCatalogPromise;
}

export default function App() {
  const [catalog, setCatalog] = useState<SheetCatalogData>(EMPTY_SHEET_CATALOG);
  const [isCatalogHydrating, setIsCatalogHydrating] = useState(true);
  const [catalogDataSource, setCatalogDataSource] = useState<
    'loading' | 'fallback' | 'cached_live' | 'live'
  >('loading');
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const catalogRef = useRef<SheetCatalogData>(catalog);
  catalogRef.current = catalog;
  const [gasUrl] = useState<string>(() => getSavedGasUrl());
  const tabSignaturesRef = useRef<Partial<Record<keyof SheetCatalogData, string>>>({});

  const [activeSection, setActiveSection] = useState<PrimarySection>(() => {
    const sectionParam = new URLSearchParams(window.location.search).get('section');
    return sectionParam === 'deals' ? 'deals' : 'store';
  });
  const [selectedGame, setSelectedGame] = useState<GameItem | null>(null);
  const [selectedStudio, setSelectedStudio] = useState<GameItem | null>(null);
  const [modalViewMode, setModalViewMode] = useState<'overview' | 'trailer' | 'downloads'>('overview');

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [connectivityBadge, setConnectivityBadge] = useState<
    'offline' | 'online-restored' | 'hidden'
  >(() => (typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'hidden'));
  const onlineBadgeTimerRef = useRef<number | null>(null);
  const hasCompletedLiveSyncRef = useRef(false);

  const [favorites, setFavorites] = useState<Set<string>>(() => new Set(loadFavorites()));
  const [libraryTab, setLibraryTab] = useState<LibrarySectionTab>('game');
  const [searchQuery, setSearchQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState('all');
  const [canRunFilter, setCanRunFilter] = useState<'all' | 'can-run' | 'minimum-only' | 'cannot-run'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('smart');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [systemSpecs, setSystemSpecs] = useState<SystemHardwareSpecs>(
    () => loadSavedCustomSystemSpecs() || detectBrowserSystemSpecs()
  );
  const [isRefreshingSpecs, setIsRefreshingSpecs] = useState(false);

  const runtimePlatform = useMemo(() => detectRuntimePlatform(), []);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    detectSystemPrefersDark(true)
  );
  const [launcherSettings, setLauncherSettings] = useState<LauncherSettings>(() =>
    loadLauncherSettings()
  );
  const [isUpdatingAutoLaunch, setIsUpdatingAutoLaunch] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [reloadMode, setReloadMode] = useState<'boot' | 'manual' | null>(() =>
    wasRecentlyReloaded(6000) ? null : 'boot'
  );

  const updaterBridge = useMemo(() => getDesktopUpdaterBridge(), []);
  const windowBridge = useMemo(() => getDesktopWindowBridge(), []);
  const settingsBridge = useMemo(() => getDesktopSettingsBridge(), []);
  const appearanceBridge = useMemo(() => getDesktopAppearanceBridge(), []);
  const downloadsBridge = useMemo(() => getDesktopDownloadsBridge(), []);
  const qbitSetupBridge = useMemo(() => getDesktopQbitSetupBridge(), []);
  const hardwareMonitorBridge = useMemo(() => getDesktopHardwareMonitorBridge(), []);
  const overlayBridge = useMemo(() => getDesktopOverlayBridge(), []);
  const componentBridge = useMemo(() => getDesktopComponentManagerBridge(), []);
  const [desktopUpdateState, setDesktopUpdateState] = useState<DesktopUpdateState | null>(null);
  const [isUpdaterModalOpen, setIsUpdaterModalOpen] = useState(false);
  const [downloadSnapshot, setDownloadSnapshot] = useState<DownloadManagerSnapshot>(() =>
    getDesktopDownloadsBridge() ? EMPTY_DOWNLOAD_SNAPSHOT : loadWebFallbackSnapshot()
  );
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryRecord[]>(() =>
    getDesktopDownloadsBridge() ? [] : loadWebFallbackHistory()
  );
  const [downloadAlerts, setDownloadAlerts] = useState<DownloadAlertNotification[]>(() =>
    loadDownloadAlerts()
  );
  const downloadAlertsRef = useRef<DownloadAlertNotification[]>(downloadAlerts);
  downloadAlertsRef.current = downloadAlerts;
  const alertsSeededRef = useRef(false);
  const hasReceivedDesktopDownloadSnapshotRef = useRef(!getDesktopDownloadsBridge());
  const prevAlertTasksRef = useRef<DownloadTask[]>(downloadSnapshot.tasks);
  const prevAlertQbitStateRef = useRef<QbitConnectionState | undefined>(
    downloadSnapshot.torrentConnectionState
  );
  const downloadTasksRef = useRef<DownloadTask[]>(downloadSnapshot.tasks);
  downloadTasksRef.current = downloadSnapshot.tasks;
  const lastInstantSpeedSigRef = useRef<string>('');
  const [qbitSetupState, setQbitSetupState] = useState<QbitSetupState>(EMPTY_QBIT_SETUP_STATE);
  const [isQbitSetupModalOpen, setIsQbitSetupModalOpen] = useState(false);
  const hasAutoPromptedQbitRef = useRef(false);
  const [hardwareSnapshot, setHardwareSnapshot] = useState<HardwareMonitorSnapshot | null>(null);
  const [overlayRuntimeState, setOverlayRuntimeState] = useState<OverlayRuntimeState | null>(null);
  const [componentSnapshot, setComponentSnapshot] = useState<ComponentManagerSnapshot>(() =>
    createWebFallbackComponentSnapshot()
  );
  const [isCheckingAllComponents, setIsCheckingAllComponents] = useState(false);
  const [dismissedMigrationVersion, setDismissedMigrationVersion] = useState<string | null>(() =>
    getLocalDismissedUpgradeBannerVersion()
  );
  const [isNotificationCenterOpen, setIsNotificationCenterOpen] = useState(false);
  const [isUpdateHistoryOpen, setIsUpdateHistoryOpen] = useState(false);
  const [isJustUpdatedOpen, setIsJustUpdatedOpen] = useState(false);
  const [justUpdatedFromVersion, setJustUpdatedFromVersion] = useState<string | null>(null);
  const hasCheckedPostUpdateNoticeRef = useRef(false);
  const [isSpinWheelOpen, setIsSpinWheelOpen] = useState(false);
  const [isHypervisorGuideOpen, setIsHypervisorGuideOpen] = useState(false);
  const [settingsFocusToolRequest, setSettingsFocusToolRequest] = useState<{
    toolId: string;
    nonce: number;
  } | null>(null);
  const [celebrateWinKey, setCelebrateWinKey] = useState(0);
  const [liveNotificationEvents, setLiveNotificationEvents] = useState<CatalogNotificationItem[]>(
    () => loadPersistedLiveNotificationEvents()
  );
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => new Set());
  const hasSeededReadIdsRef = useRef(false);
  const isDesktopApp = Boolean(settingsBridge || qbitSetupBridge || downloadsBridge);
  const showOverlayNav = !isDesktopApp || runtimePlatform === 'win32';
  const [resolvedAppVersion, setResolvedAppVersion] = useState<string>(() =>
    getAppVersionString()
  );
  const [isPackagedBuild, setIsPackagedBuild] = useState<boolean>(() => !import.meta.env.DEV);
  const [fetchedUpdateReleaseNotes, setFetchedUpdateReleaseNotes] =
    useState<DesktopReleaseNotesPayload | null>(null);
  const [onboardingPhase, setOnboardingPhase] = useState<'checking' | 'active' | 'completed'>(() => {
    if (getDesktopSettingsBridge()) return 'checking';
    return isLocalOnboardingCompleted() ? 'completed' : 'active';
  });
  const onboardingPhaseRef = useRef(onboardingPhase);
  onboardingPhaseRef.current = onboardingPhase;

  const t = useMemo(() => getTranslations(launcherSettings.language), [launcherSettings.language]);

  useEffect(() => {
    applyDocumentLanguageSettings(launcherSettings.language);
  }, [launcherSettings.language]);

  useEffect(() => {
    saveLauncherSettings(launcherSettings);
  }, [launcherSettings]);

  // Follow OS dark/light theme changes cleanly (matchMedia + Electron nativeTheme)
  useEffect(() => {
    let active = true;
    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (active) {
        setSystemPrefersDark(Boolean(event.matches));
      }
    };

    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handleMediaChange);
      }
    }

    let unsubBridge: (() => void) | undefined;
    if (appearanceBridge) {
      void appearanceBridge
        .getSystemAppearance()
        .then((payload) => {
          if (active && typeof payload?.shouldUseDarkColors === 'boolean') {
            setSystemPrefersDark(payload.shouldUseDarkColors);
          }
        })
        .catch(() => {
          // Ignore non-fatal bridge error cleanly
        });
      unsubBridge = appearanceBridge.onSystemAppearanceChange((payload) => {
        if (active && typeof payload?.shouldUseDarkColors === 'boolean') {
          setSystemPrefersDark(payload.shouldUseDarkColors);
        }
      });
    }

    return () => {
      active = false;
      if (mql && typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', handleMediaChange);
      }
      unsubBridge?.();
    };
  }, [appearanceBridge]);

  // Sync persisted Electron desktop settings & first-install-only Welcome Setup
  useEffect(() => {
    if (!settingsBridge) {
      ensureCleanUpdateHistoryEpoch(getAppVersionString());
      return;
    }
    let active = true;
    void settingsBridge
      .getDesktopSettings()
      .then((desktopSettings) => {
        if (!active) return;
        const currentVer = desktopSettings?.appVersion?.trim() || getAppVersionString();
        const epochCleanup = ensureCleanUpdateHistoryEpoch(currentVer);
        setResolvedAppVersion(currentVer);
        if (typeof desktopSettings?.isPackaged === 'boolean') {
          setIsPackagedBuild(desktopSettings.isPackaged);
        }

        if (!desktopSettings) {
          setOnboardingPhase(isLocalOnboardingCompleted() ? 'completed' : 'active');
          return;
        }

        const nextCloseBehavior: CloseBehaviorMode =
          desktopSettings.closeBehavior === 'minimize-to-tray'
            ? 'minimize-to-tray'
            : desktopSettings.closeBehavior === 'exit'
            ? 'exit'
            : desktopSettings.startWithComputer
            ? 'minimize-to-tray'
            : 'exit';

        setLauncherSettings((prev) =>
          prev.startWithComputer === desktopSettings.startWithComputer &&
          prev.closeBehavior === nextCloseBehavior
            ? prev
            : {
                ...prev,
                startWithComputer: desktopSettings.startWithComputer,
                closeBehavior: nextCloseBehavior,
              }
        );

        const desktopCompleted = Boolean(desktopSettings.onboardingCompleted);
        if (typeof desktopSettings.setupSchemaVersion === 'number') {
          setLocalSetupSchemaVersion(desktopSettings.setupSchemaVersion);
        }
        if (desktopSettings.dismissedUpgradeBannerVersion) {
          setDismissedMigrationVersion(desktopSettings.dismissedUpgradeBannerVersion);
          setLocalDismissedUpgradeBannerVersion(desktopSettings.dismissedUpgradeBannerVersion);
        }
        setLocalOnboardingCompleted(desktopCompleted);
        if (desktopCompleted) {
          setOnboardingPhase('completed');

          if (!hasCheckedPostUpdateNoticeRef.current) {
            hasCheckedPostUpdateNoticeRef.current = true;
            const previousSeen =
              desktopSettings.lastSeenVersion ||
              desktopSettings.lastOnboardedVersion ||
              epochCleanup.previousVersion ||
              getLastSeenAppVersion();
            const versionChanged =
              !previousSeen || compareAppVersions(currentVer, previousSeen) !== 0;
            const sameVersionUpdated = Boolean(desktopSettings.justUpdatedSameVersion);

            if (versionChanged || sameVersionUpdated) {
              setJustUpdatedFromVersion(
                previousSeen || (sameVersionUpdated ? currentVer : null)
              );
              setIsJustUpdatedOpen(true);
              setIsUpdateHistoryOpen(true);
              setLastSeenAppVersion(currentVer);
              void settingsBridge.markVersionSeen?.(currentVer);
            } else {
              setLastSeenAppVersion(currentVer);
              if (desktopSettings.lastSeenVersion !== currentVer) {
                void settingsBridge.markVersionSeen?.(currentVer);
              }
            }
          }
        } else {
          setOnboardingPhase('active');
        }
      })
      .catch(() => {
        if (active) {
          setOnboardingPhase((prev) => (prev === 'checking' ? 'active' : prev));
        }
      });
    return () => {
      active = false;
    };
  }, [settingsBridge]);

  // Fetch GitHub release notes when a newer update version is available or ready to install
  useEffect(() => {
    const availableVer = desktopUpdateState?.availableVersion?.trim();
    const shouldFetch =
      Boolean(availableVer) &&
      !desktopUpdateState?.releaseNotes &&
      (desktopUpdateState?.status === 'available' ||
        desktopUpdateState?.status === 'downloading' ||
        desktopUpdateState?.status === 'downloaded');

    if (!shouldFetch || !availableVer || !updaterBridge?.getReleaseNotes) return;

    let active = true;
    void updaterBridge
      .getReleaseNotes(availableVer)
      .then((payload) => {
        if (active && payload) {
          setFetchedUpdateReleaseNotes(payload);
        }
      })
      .catch(() => {
        // Fallback cleanly to built-in localized changelog parser
      });
    return () => {
      active = false;
    };
  }, [
    desktopUpdateState?.availableVersion,
    desktopUpdateState?.releaseNotes,
    desktopUpdateState?.status,
    updaterBridge,
  ]);

  // Sync Electron Download Manager snapshot + live progress updates + durable download history
  useEffect(() => {
    if (!downloadsBridge) return;
    let active = true;
    void downloadsBridge.getState().then((snapshot) => {
      if (active && snapshot) {
        hasReceivedDesktopDownloadSnapshotRef.current = true;
        setDownloadSnapshot(snapshot);
      }
    });
    void downloadsBridge.getHistory?.().then((records) => {
      if (active && Array.isArray(records)) {
        setDownloadHistory(records);
      }
    });
    const unsubscribe = downloadsBridge.onUpdated((snapshot) => {
      if (active && snapshot) {
        hasReceivedDesktopDownloadSnapshotRef.current = true;
        setDownloadSnapshot(snapshot);
      }
    });
    const unsubscribeHistory = downloadsBridge.onHistoryUpdated?.((records) => {
      if (active && Array.isArray(records)) {
        setDownloadHistory(records);
      }
    });
    return () => {
      active = false;
      unsubscribe();
      unsubscribeHistory?.();
    };
  }, [downloadsBridge]);

  // Web Preview fallback history sync when desktop bridge is absent
  useEffect(() => {
    if (downloadsBridge) return;
    setDownloadHistory((prev) => {
      const next = syncWebFallbackHistoryFromTasks(downloadSnapshot.tasks, prev);
      if (next.length !== prev.length || next[0]?.id !== prev[0]?.id) {
        saveWebFallbackHistory(next);
        return next;
      }
      return prev;
    });
  }, [downloadsBridge, downloadSnapshot.tasks]);

  // Centralized app-level Speed Activity sampler (persists across all page navigation & sub-tabs)
  useEffect(() => {
    const { downloadSpeed, uploadSpeed, activeTransfersCount } = computeActiveTransferSpeeds(
      downloadSnapshot.tasks
    );
    const sig = `${Math.round(downloadSpeed)}|${Math.round(uploadSpeed)}|${activeTransfersCount}`;
    if (sig !== lastInstantSpeedSigRef.current) {
      lastInstantSpeedSigRef.current = sig;
      recordSpeedActivitySample(downloadSnapshot.tasks);
    }
  }, [downloadSnapshot.tasks]);

  const hasActiveSpeedSamplingTarget = useMemo(() => {
    const { downloadSpeed, uploadSpeed, activeTransfersCount } = computeActiveTransferSpeeds(
      downloadSnapshot.tasks
    );
    return (
      activeTransfersCount > 0 ||
      downloadSpeed > 0 ||
      uploadSpeed > 0 ||
      downloadSnapshot.tasks.some(
        (t) => t.status === 'downloading' || t.status === 'resolving' || t.status === 'queued'
      )
    );
  }, [downloadSnapshot.tasks]);

  useEffect(() => {
    let intervalId: number | null = null;

    const resolveIntervalMs = (): number => {
      const hidden = typeof document !== 'undefined' && Boolean(document.hidden);
      if (hasActiveSpeedSamplingTarget) {
        return hidden ? 5000 : 1000;
      }
      return hidden ? 15000 : 10000;
    };

    const startLoop = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      const intervalMs = resolveIntervalMs();
      intervalId = window.setInterval(() => {
        recordSpeedActivitySample(downloadTasksRef.current);
      }, intervalMs);
    };

    startLoop();

    const handleVisibility = () => {
      if (!document.hidden) {
        recordSpeedActivitySample(downloadTasksRef.current);
      }
      startLoop();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hasActiveSpeedSamplingTarget]);

  // Smart Download Alerts reconciliation (completed / failed / interrupted / qBittorrent attention)
  useEffect(() => {
    if (!hasReceivedDesktopDownloadSnapshotRef.current) return;
    const outcome = reconcileDownloadNotifications({
      seeded: alertsSeededRef.current,
      prevTasks: prevAlertTasksRef.current,
      nextTasks: downloadSnapshot.tasks,
      prevQbitState: prevAlertQbitStateRef.current,
      nextQbitState: downloadSnapshot.torrentConnectionState,
      torrentEnabled: Boolean(downloadSnapshot.torrentConfig?.enabled),
      existingAlerts: downloadAlertsRef.current,
      notificationsEnabled: launcherSettings.downloadNotificationsEnabled !== false,
    });
    alertsSeededRef.current = outcome.seeded;
    prevAlertTasksRef.current = downloadSnapshot.tasks;
    prevAlertQbitStateRef.current = downloadSnapshot.torrentConnectionState;
    if (outcome.addedCount > 0) {
      downloadAlertsRef.current = outcome.alerts;
      setDownloadAlerts(outcome.alerts);
      saveDownloadAlerts(outcome.alerts);
    }
  }, [
    downloadSnapshot.tasks,
    downloadSnapshot.torrentConnectionState,
    downloadSnapshot.torrentConfig?.enabled,
    launcherSettings.downloadNotificationsEnabled,
  ]);

  // Sync automated qBittorrent installation & version management state + first-launch wizard
  useEffect(() => {
    if (!qbitSetupBridge) return;
    let active = true;
    const applySetupState = (next: QbitSetupState | null) => {
      if (!active || !next) return;
      setQbitSetupState(next);
      if (
        next.shouldPromptOnFirstLaunch &&
        !hasAutoPromptedQbitRef.current &&
        onboardingPhaseRef.current === 'completed'
      ) {
        hasAutoPromptedQbitRef.current = true;
        setIsQbitSetupModalOpen(true);
      }
    };
    void qbitSetupBridge.getState().then(applySetupState);
    const unsubscribe = qbitSetupBridge.onStateChange(applySetupState);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [qbitSetupBridge]);

  // Single centralized Hardware Monitor stream feeding both TopUtilityBar and HardwareMonitorView
  useEffect(() => {
    if (!hardwareMonitorBridge) return;
    let active = true;

    const unsubscribe = hardwareMonitorBridge.onUpdate((snap) => {
      if (active && snap) {
        setHardwareSnapshot(snap);
      }
    });

    const syncSnapshot = () => {
      if (!active || document.hidden) return;
      void hardwareMonitorBridge
        .getSnapshot()
        .then((snap) => {
          if (!active || !snap) return;
          setHardwareSnapshot(snap);
          if (!snap.isMonitoring) {
            void hardwareMonitorBridge.start();
          }
        })
        .catch(() => {
          // ignore transient startup bridge errors
        });
    };

    syncSnapshot();

    const handleVisibility = () => {
      if (!document.hidden) {
        syncSnapshot();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hardwareMonitorBridge]);

  // Redirect away from Overlay if non-Windows desktop runtime
  useEffect(() => {
    if (!showOverlayNav && activeSection === 'overlay') {
      setActiveSection('hardware');
    }
  }, [showOverlayNav, activeSection]);

  // Sync Performance Overlay state from lightweight background service (Windows only)
  useEffect(() => {
    if (!overlayBridge || !showOverlayNav) return;
    let active = true;
    void overlayBridge.getState().then((state) => {
      if (active && state) setOverlayRuntimeState(state);
    });
    const unsubscribe = overlayBridge.onStateChange((state) => {
      if (active && state) setOverlayRuntimeState(state);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [overlayBridge, showOverlayNav]);

  // Sync unified ComponentManager snapshot (qBittorrent, aria2)
  useEffect(() => {
    if (!componentBridge) return;
    let active = true;
    void componentBridge.getState().then((next) => {
      if (active && next) setComponentSnapshot(next);
    });
    const unsubscribe = componentBridge.onUpdated((next) => {
      if (active && next) setComponentSnapshot(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [componentBridge]);

  useEffect(() => {
    if (!componentBridge) return;
    let active = true;
    void componentBridge.getState().then((next) => {
      if (active && next) setComponentSnapshot(next);
    });
    return () => {
      active = false;
    };
  }, [
    componentBridge,
    qbitSetupState.stage,
    qbitSetupState.installed,
    qbitSetupState.webUiVerifiedConnected,
    downloadSnapshot.torrentConnected,
  ]);

  // Automatically detect real PC/laptop specs when SecretArea.exe starts (unless custom override saved)
  useEffect(() => {
    const savedCustom = loadSavedCustomSystemSpecs();
    if (savedCustom) return;
    let active = true;
    void detectAutoSystemSpecs(false).then((detected) => {
      if (active) setSystemSpecs(detected);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleRefreshSystemSpecs = useCallback(async () => {
    setIsRefreshingSpecs(true);
    try {
      saveCustomSystemSpecs(null);
      const [fresh, snap] = await Promise.all([
        detectAutoSystemSpecs(true),
        hardwareMonitorBridge ? hardwareMonitorBridge.getSnapshot().catch(() => null) : Promise.resolve(null),
      ]);
      setSystemSpecs(fresh);
      if (snap) setHardwareSnapshot(snap);
    } finally {
      setIsRefreshingSpecs(false);
    }
  }, [hardwareMonitorBridge]);

  const handleSaveCustomSystemSpecs = useCallback((next: SystemHardwareSpecs) => {
    saveCustomSystemSpecs(next);
    setSystemSpecs({ ...next, source: 'custom', ramIsApprox: false });
  }, []);

  const handleResetSystemSpecs = useCallback(async () => {
    saveCustomSystemSpecs(null);
    setIsRefreshingSpecs(true);
    try {
      const detected = await detectAutoSystemSpecs(true);
      setSystemSpecs(detected);
    } finally {
      setIsRefreshingSpecs(false);
    }
  }, []);

  const effectiveSystemSpecs = useMemo(() => {
    if (systemSpecs.source === 'custom' || !hardwareSnapshot) {
      return systemSpecs;
    }
    return mergeSpecsWithHardwareSnapshot(systemSpecs, hardwareSnapshot);
  }, [systemSpecs, hardwareSnapshot]);

  useEffect(() => {
    if (!updaterBridge) return;
    let active = true;

    void updaterBridge.getState().then((initialState) => {
      if (active && initialState) {
        setDesktopUpdateState(initialState);
      }
    });

    const unsubscribe = updaterBridge.onStateChange((nextState) => {
      if (active) {
        setDesktopUpdateState(nextState);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [updaterBridge]);

  const handleCheckForUpdates = useCallback(() => {
    const checkingAt = new Date().toISOString();
    setDesktopUpdateState((prev) => ({
      status: 'checking',
      currentVersion: prev?.currentVersion || resolvedAppVersion,
      availableVersion: prev?.availableVersion || null,
      releaseName: prev?.releaseName || null,
      releaseNotes: prev?.releaseNotes || null,
      releaseDate: prev?.releaseDate || null,
      progress: null,
      error: null,
      isManualCheck: true,
      postponed: false,
      lastCheckedAt: checkingAt,
      autoUpdateSupported: Boolean(updaterBridge),
      manualDownloadUrl:
        prev?.manualDownloadUrl ||
        'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
      linuxPackageType: prev?.linuxPackageType || null,
    }));

    if (updaterBridge) {
      void updaterBridge
        .checkForUpdates()
        .then((nextState) => {
          if (nextState) {
            setDesktopUpdateState(nextState);
          } else {
            setDesktopUpdateState((prev) => ({
              status: 'error',
              currentVersion: prev?.currentVersion || resolvedAppVersion,
              availableVersion: null,
              releaseName: null,
              releaseNotes: null,
              releaseDate: null,
              progress: null,
              error: 'Desktop updater IPC did not return a response.',
              isManualCheck: true,
              postponed: false,
              lastCheckedAt: new Date().toISOString(),
              autoUpdateSupported: true,
              manualDownloadUrl:
                'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
            }));
          }
        })
        .catch((err) => {
          setDesktopUpdateState((prev) => ({
            status: 'error',
            currentVersion: prev?.currentVersion || resolvedAppVersion,
            availableVersion: null,
            releaseName: null,
            releaseNotes: null,
            releaseDate: null,
            progress: null,
            error: err instanceof Error ? err.message : 'Unable to check for updates.',
            isManualCheck: true,
            postponed: false,
            lastCheckedAt: new Date().toISOString(),
            autoUpdateSupported: true,
            manualDownloadUrl:
              'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
          }));
        });
      return;
    }

    // Web preview fallback: query public GitHub Releases directly
    void fetch('https://api.github.com/repos/secretarea1337/secretarea-desktop/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then(async (res) => {
        const nowIso = new Date().toISOString();
        if (res.status === 404) {
          setDesktopUpdateState({
            status: 'not-available',
            currentVersion: resolvedAppVersion,
            availableVersion: null,
            releaseName: null,
            releaseNotes: null,
            releaseDate: null,
            progress: null,
            error: null,
            isManualCheck: true,
            postponed: false,
            lastCheckedAt: nowIso,
            autoUpdateSupported: false,
            manualDownloadUrl:
              'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
          });
          return;
        }
        if (!res.ok) {
          throw new Error(`Update check failed (HTTP ${res.status}).`);
        }
        const release = (await res.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
          html_url?: string;
        };
        const latestVersion = String(release.tag_name || '').replace(/^v/i, '').trim();
        const isNewer = Boolean(latestVersion && latestVersion !== resolvedAppVersion);
        setDesktopUpdateState({
          status: isNewer ? 'available' : 'not-available',
          currentVersion: resolvedAppVersion,
          availableVersion: isNewer ? latestVersion : null,
          releaseName: isNewer ? release.name || release.tag_name || null : null,
          releaseNotes: isNewer ? release.body || null : null,
          releaseDate: isNewer ? release.published_at || null : null,
          progress: null,
          error: null,
          isManualCheck: true,
          postponed: false,
          lastCheckedAt: nowIso,
          autoUpdateSupported: false,
          manualDownloadUrl:
            release.html_url ||
            'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
        });
      })
      .catch((err) => {
        setDesktopUpdateState({
          status: 'error',
          currentVersion: resolvedAppVersion,
          availableVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseDate: null,
          progress: null,
          error: err instanceof Error ? err.message : 'Unable to check for updates.',
          isManualCheck: true,
          postponed: false,
          lastCheckedAt: new Date().toISOString(),
          autoUpdateSupported: false,
          manualDownloadUrl:
            'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
        });
      });
  }, [updaterBridge, resolvedAppVersion]);

  const handleDownloadUpdate = useCallback(() => {
    if (!updaterBridge) return;
    void updaterBridge.downloadUpdate().then((nextState) => {
      if (nextState) setDesktopUpdateState(nextState);
    });
  }, [updaterBridge]);

  const handlePostponeUpdate = useCallback(() => {
    if (!updaterBridge) return;
    void updaterBridge.postponeUpdate().then((nextState) => {
      if (nextState) setDesktopUpdateState(nextState);
    });
  }, [updaterBridge]);

  const handleInstallAndRestart = useCallback(() => {
    if (!updaterBridge) return;
    void updaterBridge.installUpdate();
  }, [updaterBridge]);

  const updateBadgeStatus: 'none' | 'checking' | 'available' | 'downloading' | 'downloaded' =
    desktopUpdateState?.status === 'checking' ||
    desktopUpdateState?.status === 'available' ||
    desktopUpdateState?.status === 'downloading' ||
    desktopUpdateState?.status === 'downloaded'
      ? desktopUpdateState.status
      : 'none';

  // Theme activates strictly from Settings (PS5, Xbox, or Default) — never forced by Fullscreen
  const activeTheme = useMemo(
    () => getActiveConsoleTheme(launcherSettings),
    [launcherSettings]
  );

  const activeOsTheme = useMemo(
    () => resolveActiveOsTheme(launcherSettings, runtimePlatform),
    [launcherSettings, runtimePlatform]
  );

  useEffect(() => {
    applyDocumentThemeSettings(launcherSettings, systemPrefersDark, runtimePlatform);
    void appearanceBridge?.setWindowTheme?.({
      activeTheme,
      activeOsTheme,
      lightMode: resolveEffectiveLightMode(launcherSettings, systemPrefersDark),
      customEnabled: Boolean(launcherSettings.customTheme?.enabled),
    });
  }, [
    launcherSettings,
    systemPrefersDark,
    runtimePlatform,
    appearanceBridge,
    activeTheme,
    activeOsTheme,
  ]);

  const effectivePerformance = useMemo(
    () => getEffectivePerformanceConfig(launcherSettings),
    [launcherSettings.performanceMode, launcherSettings.performanceAdvanced]
  );

  const precacheOptionsRef = useRef({
    deferBackground: effectivePerformance.deferBackgroundChecks,
    maxEntries: effectivePerformance.maxImageCacheEntries,
    pauseWhenHidden: effectivePerformance.pauseBackgroundWhenMinimized,
  });
  precacheOptionsRef.current = {
    deferBackground: effectivePerformance.deferBackgroundChecks,
    maxEntries: effectivePerformance.maxImageCacheEntries,
    pauseWhenHidden: effectivePerformance.pauseBackgroundWhenMinimized,
  };

  useEffect(() => {
    applyDocumentPerformanceSettings(launcherSettings);
  }, [launcherSettings.performanceMode, launcherSettings.performanceAdvanced]);

  const lastSyncedPerfSignatureRef = useRef<string>('');
  useEffect(() => {
    if (!settingsBridge?.setPerformanceSettings) return;
    const payload = buildPerformancePayloadForDesktop(launcherSettings);
    const sig = JSON.stringify(payload);
    if (sig === lastSyncedPerfSignatureRef.current) return;
    lastSyncedPerfSignatureRef.current = sig;
    void settingsBridge.setPerformanceSettings(payload);
  }, [settingsBridge, launcherSettings.performanceMode, launcherSettings.performanceAdvanced]);

  const hasSoundVolume = launcherSettings.soundVolume > 0;

  useEffect(() => {
    const normalized = launcherSettings.soundVolume / 100;
    setPsVolume(normalized);
    setXboxVolume(normalized);
    setDefaultAmbientVolume(normalized);
    setUiCursorVolume(normalized);
  }, [launcherSettings.soundVolume]);

  useEffect(() => {
    setDefaultAmbientOsTone(activeOsTheme);
  }, [activeOsTheme]);

  // Ambient launcher background music/soundscape across Default OS (Windows/Linux/macOS), PS5, and Xbox themes
  useEffect(() => {
    const canPlayAmbient =
      soundEnabled && launcherSettings.ambientMusicEnabled && hasSoundVolume;
    if (activeTheme === 'ps5' && canPlayAmbient) {
      stopXboxAmbientSound();
      stopDefaultAmbientSound();
      startPsAmbientSound();
    } else if (activeTheme === 'xbox' && canPlayAmbient) {
      stopPsAmbientSound();
      stopDefaultAmbientSound();
      startXboxAmbientSound();
    } else if (canPlayAmbient) {
      stopPsAmbientSound();
      stopXboxAmbientSound();
      startDefaultAmbientSound(activeOsTheme);
    } else {
      stopPsAmbientSound();
      stopXboxAmbientSound();
      stopDefaultAmbientSound();
    }
    return () => {
      stopPsAmbientSound();
      stopXboxAmbientSound();
      stopDefaultAmbientSound();
    };
  }, [activeTheme, activeOsTheme, soundEnabled, launcherSettings.ambientMusicEnabled, hasSoundVolume]);

  // Global interactive & custom cursor click + hover sound effects across all themes
  useEffect(() => {
    if (
      !soundEnabled ||
      !launcherSettings.uiClickSoundsEnabled ||
      !hasSoundVolume
    ) {
      return;
    }

    const interactiveSelector =
      'button, a, [role="button"], [role="tab"], [role="menuitem"], select, input[type="checkbox"], input[type="radio"], input[type="range"]';

    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest(interactiveSelector);
      if (!interactive) return;

      const isDisabled =
        interactive.hasAttribute('disabled') ||
        interactive.getAttribute('aria-disabled') === 'true';

      if (isDisabled) {
        playCursorClickSound('disabled', activeOsTheme);
        return;
      }

      const label = (
        interactive.getAttribute('aria-label') ||
        interactive.getAttribute('title') ||
        interactive.textContent ||
        ''
      ).toLowerCase();

      const isBackAction =
        label.includes('close') ||
        label.includes('exit') ||
        label.includes('back') ||
        label.includes('cancel');

      if (activeTheme === 'xbox') {
        if (isBackAction) {
          playXboxBackSound();
        } else {
          playXboxClickSound();
        }
      } else if (activeTheme === 'ps5') {
        if (isBackAction) {
          playPsBackSound();
        } else {
          playPsClickSound();
        }
      } else {
        playCursorClickSound(isBackAction ? 'back' : 'primary', activeOsTheme);
      }
    };

    const handleCanvasPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // Interactive controls & inputs trigger their dedicated click/focus sound on click
      if (target.closest(`${interactiveSelector}, input, textarea, label`)) return;
      playCursorClickSound('soft', activeOsTheme);
    };

    let lastHoverAudioAt = 0;
    const handleGlobalHover = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const now = performance.now();
      if (now - lastHoverAudioAt < 45) return;
      const interactive = target.closest('button, a, [role="button"]');
      if (!interactive) return;
      const related = e.relatedTarget as Node | null;
      if (related && interactive.contains(related)) return;
      lastHoverAudioAt = now;
      if (activeTheme === 'xbox') {
        playXboxHoverSound();
      } else if (activeTheme === 'ps5') {
        playPsHoverSound();
      } else {
        playCursorHoverSound(activeOsTheme);
      }
    };

    document.addEventListener('click', handleGlobalClick, true);
    document.addEventListener('pointerdown', handleCanvasPointerDown, true);
    document.addEventListener('mouseover', handleGlobalHover, true);
    return () => {
      document.removeEventListener('click', handleGlobalClick, true);
      document.removeEventListener('pointerdown', handleCanvasPointerDown, true);
      document.removeEventListener('mouseover', handleGlobalHover, true);
    };
  }, [
    activeTheme,
    activeOsTheme,
    soundEnabled,
    launcherSettings.uiClickSoundsEnabled,
    hasSoundVolume,
  ]);

  // Sync native Fullscreen & Maximize window state without altering the active launcher theme
  useEffect(() => {
    if (windowBridge) {
      let active = true;
      void windowBridge.isFullscreen().then((flag) => {
        if (active) setIsFullscreen(flag);
      });
      void windowBridge.isMaximized?.().then((flag) => {
        if (active) setIsMaximized(Boolean(flag));
      });
      const unsubscribeFs = windowBridge.onFullscreenChange((flag) => {
        setIsFullscreen(flag);
      });
      const unsubscribeMax = windowBridge.onMaximizeChange?.((flag) => {
        setIsMaximized(Boolean(flag));
      });
      return () => {
        active = false;
        unsubscribeFs();
        unsubscribeMax?.();
      };
    }

    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [windowBridge]);

  // Pause heavy CSS ambient animations cleanly when the desktop window is blurred or minimized/hidden
  useEffect(() => {
    const root = document.documentElement;
    const syncActiveState = (inactive: boolean) => {
      root.classList.toggle('sa-window-inactive', inactive);
    };

    syncActiveState(Boolean(document.hidden));

    const handleBlur = () => syncActiveState(true);
    const handleFocus = () => syncActiveState(Boolean(document.hidden));
    const handleVisibility = () => {
      syncActiveState(Boolean(document.hidden));
    };

    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      root.classList.remove('sa-window-inactive');
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    if (windowBridge) {
      const current = await windowBridge.isFullscreen();
      const target = !current;
      await windowBridge.setFullscreen(target);
      setIsFullscreen(target);
      return;
    }

    const currentlyFullscreen = isFullscreen || Boolean(document.fullscreenElement);

    if (!currentlyFullscreen) {
      setIsFullscreen(true);
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fallback cleanly to full-viewport presentation if browser/iframe blocks native Fullscreen API
      }
    } else {
      if (document.fullscreenElement && document.exitFullscreen) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      setIsFullscreen(false);
    }
  }, [isFullscreen, windowBridge]);

  const handleMinimizeWindow = useCallback(() => {
    void windowBridge?.minimize?.();
  }, [windowBridge]);

  const handleToggleMaximizeWindow = useCallback(() => {
    void windowBridge?.toggleMaximize?.().then((flag) => {
      if (typeof flag === 'boolean') setIsMaximized(flag);
    });
  }, [windowBridge]);

  const handleCloseWindow = useCallback(() => {
    void windowBridge?.close?.();
  }, [windowBridge]);

  // Allow Escape key to exit fullscreen when no modal is open
  useEffect(() => {
    if (
      !isFullscreen ||
      selectedGame ||
      selectedStudio ||
      isUpdaterModalOpen ||
      isNotificationCenterOpen ||
      isUpdateHistoryOpen
    ) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isFullscreen,
    selectedGame,
    selectedStudio,
    isUpdaterModalOpen,
    isNotificationCenterOpen,
    isUpdateHistoryOpen,
    handleToggleFullscreen,
  ]);

  const notify = useCallback(
    (message: string, type: 'success' | 'info' | 'error' = 'info') => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3400);
    },
    []
  );

  const handleChangeLanguage = useCallback((language: AppLanguage) => {
    setLauncherSettings((prev) => ({ ...prev, language }));
  }, []);

  const handleToggleStartWithComputer = useCallback(
    async (enabled: boolean) => {
      setLauncherSettings((prev) => ({ ...prev, startWithComputer: enabled }));
      if (!settingsBridge) return;
      setIsUpdatingAutoLaunch(true);
      try {
        const res = await settingsBridge.setStartWithComputer(enabled);
        if (res) {
          setLauncherSettings((prev) => ({
            ...prev,
            startWithComputer: res.startWithComputer,
          }));
        }
      } catch {
        setLauncherSettings((prev) => ({ ...prev, startWithComputer: !enabled }));
        notify('Could not update startup tray setting.', 'error');
      } finally {
        setIsUpdatingAutoLaunch(false);
      }
    },
    [notify, settingsBridge]
  );

  const handleChangeCloseBehavior = useCallback(
    async (behavior: CloseBehaviorMode) => {
      setLauncherSettings((prev) => ({ ...prev, closeBehavior: behavior }));
      if (!settingsBridge?.setCloseBehavior) return;
      try {
        const res = await settingsBridge.setCloseBehavior(behavior);
        if (res?.closeBehavior) {
          setLauncherSettings((prev) => ({
            ...prev,
            closeBehavior: res.closeBehavior === 'minimize-to-tray' ? 'minimize-to-tray' : 'exit',
          }));
        }
      } catch {
        notify('Could not save application closing behavior.', 'error');
      }
    },
    [notify, settingsBridge]
  );

  const handleExitApplication = useCallback(async () => {
    if (!settingsBridge?.exitApplication) return;
    try {
      await settingsBridge.exitApplication();
    } catch {
      notify('Could not exit application cleanly.', 'error');
    }
  }, [notify, settingsBridge]);

  const handleToggleEnableCanRunIt = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, enableCanRunIt: enabled }));
    if (!enabled) {
      setCanRunFilter('all');
    }
  }, []);

  const handleToggleDownloadNotifications = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, downloadNotificationsEnabled: enabled }));
  }, []);

  const handleToggleCompactNavbar = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, compactNavbar: enabled }));
  }, []);

  const handleToggleCustomCursor = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, customCursorEnabled: enabled }));
  }, []);

  const handleToggleLightMode = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({
      ...prev,
      lightMode: enabled,
      appearanceMode: enabled ? 'light' : 'dark',
      alwaysPs5Theme: enabled ? false : prev.alwaysPs5Theme,
      alwaysXboxTheme: enabled ? false : prev.alwaysXboxTheme,
      customTheme: prev.customTheme.enabled
        ? {
            ...prev.customTheme,
            surfaceStyle: enabled
              ? 'daylight'
              : prev.customTheme.surfaceStyle === 'daylight'
              ? 'midnight'
              : prev.customTheme.surfaceStyle,
          }
        : prev.customTheme,
    }));
    if (enabled) {
      stopPsAmbientSound();
      stopXboxAmbientSound();
    }
  }, []);

  const handleChangeOsThemePreference = useCallback((preference: OsThemePreference) => {
    setLauncherSettings((prev) => ({
      ...prev,
      osThemePreference: preference,
      alwaysPs5Theme: false,
      alwaysXboxTheme: false,
    }));
    stopPsAmbientSound();
    stopXboxAmbientSound();
  }, []);

  const handleChangeAppearanceMode = useCallback(
    (mode: AppearanceMode) => {
      setLauncherSettings((prev) => {
        const nextLight =
          mode === 'light' ? true : mode === 'dark' ? false : !systemPrefersDark;
        return {
          ...prev,
          appearanceMode: mode,
          lightMode: nextLight,
          alwaysPs5Theme: false,
          alwaysXboxTheme: false,
          customTheme: prev.customTheme.enabled
            ? {
                ...prev.customTheme,
                surfaceStyle: nextLight
                  ? 'daylight'
                  : prev.customTheme.surfaceStyle === 'daylight'
                  ? 'midnight'
                  : prev.customTheme.surfaceStyle,
              }
            : prev.customTheme,
        };
      });
      stopPsAmbientSound();
      stopXboxAmbientSound();
    },
    [systemPrefersDark]
  );

  const handleChangeAnimationMode = useCallback((mode: AnimationMode) => {
    setLauncherSettings((prev) => ({
      ...prev,
      animationMode: mode,
    }));
  }, []);

  const handleRestoreDefaultThemes = useCallback(() => {
    setLauncherSettings((prev) => restoreDefaultThemeSettings(prev, systemPrefersDark));
    stopPsAmbientSound();
    stopXboxAmbientSound();
    notify(t.settings.themeRestoredToast, 'info');
  }, [notify, systemPrefersDark, t.settings.themeRestoredToast]);

  const handleToggleAlwaysPs5Theme = useCallback(
    (enabled: boolean) => {
      setLauncherSettings((prev) => ({
        ...prev,
        alwaysPs5Theme: enabled,
        alwaysXboxTheme: enabled ? false : prev.alwaysXboxTheme,
        lightMode: enabled ? false : prev.lightMode,
      }));
      if (
        enabled &&
        soundEnabled &&
        launcherSettings.uiClickSoundsEnabled &&
        launcherSettings.soundVolume > 0
      ) {
        stopXboxAmbientSound();
        stopDefaultAmbientSound();
        playPsBootChime();
      }
    },
    [soundEnabled, launcherSettings.uiClickSoundsEnabled, launcherSettings.soundVolume]
  );

  const handleToggleAlwaysXboxTheme = useCallback(
    (enabled: boolean) => {
      setLauncherSettings((prev) => ({
        ...prev,
        alwaysXboxTheme: enabled,
        alwaysPs5Theme: enabled ? false : prev.alwaysPs5Theme,
        lightMode: enabled ? false : prev.lightMode,
      }));
      if (
        enabled &&
        soundEnabled &&
        launcherSettings.uiClickSoundsEnabled &&
        launcherSettings.soundVolume > 0
      ) {
        stopPsAmbientSound();
        stopDefaultAmbientSound();
        playXboxBootChime();
      }
    },
    [soundEnabled, launcherSettings.uiClickSoundsEnabled, launcherSettings.soundVolume]
  );

  const handleUpdateCustomTheme = useCallback((patch: Partial<CustomThemeConfig>) => {
    setLauncherSettings((prev) => {
      const nextCustom: CustomThemeConfig = {
        ...prev.customTheme,
        ...patch,
      };
      const hasConsole = prev.alwaysPs5Theme || prev.alwaysXboxTheme;
      return {
        ...prev,
        lightMode:
          nextCustom.enabled && !hasConsole
            ? nextCustom.surfaceStyle === 'daylight'
            : prev.lightMode,
        customTheme: nextCustom,
      };
    });
  }, []);

  const handleResetCustomTheme = useCallback(() => {
    setLauncherSettings((prev) => ({
      ...prev,
      lightMode:
        prev.alwaysPs5Theme || prev.alwaysXboxTheme
          ? false
          : prev.appearanceMode === 'light'
          ? true
          : prev.appearanceMode === 'dark'
          ? false
          : !systemPrefersDark,
      customTheme: { ...DEFAULT_CUSTOM_THEME, enabled: false },
    }));
  }, [systemPrefersDark]);

  const handleToggleAmbientMusic = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, ambientMusicEnabled: enabled }));
  }, []);

  const handleToggleUiClickSounds = useCallback((enabled: boolean) => {
    setLauncherSettings((prev) => ({ ...prev, uiClickSoundsEnabled: enabled }));
  }, []);

  const handleChangeSoundVolume = useCallback((volume: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(volume)));
    const normalized = clamped / 100;
    setPsVolume(normalized);
    setXboxVolume(normalized);
    setDefaultAmbientVolume(normalized);
    setUiCursorVolume(normalized);
    if (clamped > 0) {
      setSoundEnabled(true);
    }
    setLauncherSettings((prev) => ({ ...prev, soundVolume: clamped }));
  }, []);

  const handlePreviewSoundVolume = useCallback(() => {
    if (launcherSettings.soundVolume <= 0) return;
    if (activeTheme === 'xbox') {
      playXboxClickSound();
    } else if (activeTheme === 'ps5') {
      playPsClickSound();
    } else {
      playCursorClickSound('primary', activeOsTheme);
    }
  }, [activeOsTheme, activeTheme, launcherSettings.soundVolume]);

  const handleChangePerformanceMode = useCallback((mode: PerformanceMode) => {
    setLauncherSettings((prev) => ({
      ...prev,
      performanceMode: mode,
    }));
  }, []);

  const handleUpdatePerformanceAdvanced = useCallback(
    (patch: Partial<PerformanceAdvancedSettings>) => {
      setLauncherSettings((prev) => ({
        ...prev,
        performanceAdvanced: {
          ...prev.performanceAdvanced,
          ...patch,
        },
      }));
    },
    []
  );

  const handleResetLauncherSettings = useCallback(async () => {
    const defaults: LauncherSettings = {
      ...DEFAULT_LAUNCHER_SETTINGS,
      lightMode: !systemPrefersDark,
      osThemePreference: 'auto',
      appearanceMode: 'system',
      animationMode: 'full',
      performanceAdvanced: { ...DEFAULT_LAUNCHER_SETTINGS.performanceAdvanced },
    };
    setLauncherSettings(defaults);
    if (settingsBridge) {
      try {
        await settingsBridge.setStartWithComputer(false);
        await settingsBridge.setCloseBehavior?.(defaults.closeBehavior);
        await settingsBridge.setPerformanceSettings?.(
          buildPerformancePayloadForDesktop(defaults)
        );
      } catch {
        // Ignore desktop reset error cleanly
      }
    }
    notify(getTranslations(defaults.language).settings.resetToast, 'info');
  }, [notify, settingsBridge, systemPrefersDark]);

  const handleStartDownloadPayload = useCallback(
    async (payload: StartDownloadPayload) => {
      if (downloadsBridge) {
        try {
          const task = await downloadsBridge.start(payload);
          const refreshed = await downloadsBridge.getState();
          if (refreshed) setDownloadSnapshot(refreshed);
          notify(`${t.downloads.startedToast}: ${task.title}`, 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : t.downloads.failedToast;
          notify(msg, 'error');
        }
        return;
      }

      const fallbackTask = createWebFallbackTask(payload);
      setDownloadSnapshot((prev) => {
        const nextTasks = [fallbackTask, ...prev.tasks].slice(0, 60);
        saveWebFallbackTasks(nextTasks);
        return { ...prev, tasks: nextTasks };
      });
    },
    [downloadsBridge, notify, t.downloads.failedToast, t.downloads.startedToast]
  );

  const handleAddTorrentFile = useCallback(async () => {
    if (!downloadsBridge) return;
    try {
      const task = await downloadsBridge.addTorrentFile();
      if (!task) return;
      const refreshed = await downloadsBridge.getState();
      if (refreshed) setDownloadSnapshot(refreshed);
      notify(`${t.downloads.startedToast}: ${task.title}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.downloads.failedToast;
      notify(msg, 'error');
    }
  }, [downloadsBridge, notify, t.downloads.failedToast, t.downloads.startedToast]);

  const handleStartMirrorDownload = useCallback(
    (mirror: MirrorLink, game: GameItem) => {
      const payload = buildMirrorDownloadPayload(mirror, game);
      void handleStartDownloadPayload(payload);
    },
    [handleStartDownloadPayload]
  );

  const handlePauseDownload = useCallback(
    async (id: string) => {
      if (!downloadsBridge) return;
      const next = await downloadsBridge.pause(id);
      if (next) setDownloadSnapshot(next);
    },
    [downloadsBridge]
  );

  const handleResumeDownload = useCallback(
    async (id: string) => {
      if (!downloadsBridge) return;
      const next = await downloadsBridge.resume(id);
      if (next) setDownloadSnapshot(next);
    },
    [downloadsBridge]
  );

  const handleCancelDownload = useCallback(
    async (id: string) => {
      if (!downloadsBridge) return;
      const next = await downloadsBridge.cancel(id);
      if (next) setDownloadSnapshot(next);
    },
    [downloadsBridge]
  );

  const handleRetryDownload = useCallback(
    async (id: string) => {
      if (!downloadsBridge) return;
      const next = await downloadsBridge.retry(id);
      if (next) setDownloadSnapshot(next);
    },
    [downloadsBridge]
  );

  const handleRemoveDownload = useCallback(
    async (id: string, deleteFiles = false, confirmed = false) => {
      if (downloadsBridge) {
        const next = await downloadsBridge.remove(id, deleteFiles, confirmed);
        if (next) setDownloadSnapshot(next);
        return;
      }
      setDownloadSnapshot((prev) => {
        const nextTasks = prev.tasks.filter((item) => item.id !== id);
        saveWebFallbackTasks(nextTasks);
        return { ...prev, tasks: nextTasks };
      });
    },
    [downloadsBridge]
  );

  const handleClearCompletedDownloads = useCallback(async () => {
    if (downloadsBridge) {
      const next = await downloadsBridge.clearCompleted();
      if (next) setDownloadSnapshot(next);
      return;
    }
    setDownloadSnapshot((prev) => {
      saveWebFallbackTasks([]);
      return { ...prev, tasks: [] };
    });
  }, [downloadsBridge]);

  const handleChooseDownloadFolder = useCallback(async () => {
    if (!downloadsBridge) return;
    const next = await downloadsBridge.chooseFolder();
    if (next) {
      setDownloadSnapshot(next);
      if (systemSpecs.source !== 'custom') {
        void detectAutoSystemSpecs(false).then((detected) => {
          setSystemSpecs(detected);
        });
      }
    }
  }, [downloadsBridge, systemSpecs.source]);

  const handleOpenDownloadFolder = useCallback(
    async (id?: string) => {
      if (!downloadsBridge) return;
      await downloadsBridge.openFolder(id);
    },
    [downloadsBridge]
  );

  const handleOpenDownloadedFile = useCallback(
    async (id: string) => {
      if (!downloadsBridge) return;
      await downloadsBridge.openFile(id);
    },
    [downloadsBridge]
  );

  const handleRemoveHistoryItems = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      if (downloadsBridge?.removeHistoryItems) {
        const next = await downloadsBridge.removeHistoryItems(ids).catch(() => null);
        if (next) setDownloadHistory(next);
        return;
      }
      const removeSet = new Set(ids);
      setDownloadHistory((prev) => {
        const next = prev.filter((item) => !removeSet.has(item.id));
        saveWebFallbackHistory(next);
        return next;
      });
    },
    [downloadsBridge]
  );

  const handleClearDownloadHistory = useCallback(async () => {
    if (downloadsBridge?.clearHistory) {
      const next = await downloadsBridge.clearHistory().catch(() => null);
      if (next) setDownloadHistory(next);
      return;
    }
    saveWebFallbackHistory([]);
    setDownloadHistory([]);
  }, [downloadsBridge]);

  const handleOpenHistoryFile = useCallback(
    async (historyId: string) => {
      if (!downloadsBridge?.openHistoryFile) return;
      await downloadsBridge.openHistoryFile(historyId);
    },
    [downloadsBridge]
  );

  const handleOpenHistoryFolder = useCallback(
    async (historyId: string) => {
      if (!downloadsBridge?.openHistoryFolder) return;
      await downloadsBridge.openHistoryFolder(historyId);
    },
    [downloadsBridge]
  );

  const handleOpenExternalUrl = useCallback(
    async (url: string) => {
      if (!isSafeExternalBrowserUrl(url)) return;
      if (downloadsBridge) {
        await downloadsBridge.openExternal(url);
        return;
      }
      const a = document.createElement('a');
      a.href = url.trim();
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    },
    [downloadsBridge]
  );

  const handleEnsureTorrentConnected = useCallback(async () => {
    if (!downloadsBridge?.ensureConnected) return;
    const next = await downloadsBridge.ensureConnected().catch(() => null);
    if (next) setDownloadSnapshot(next);
  }, [downloadsBridge]);

  const handleDetectTorrentClient =
    useCallback(async (): Promise<TorrentDetectionResult | null> => {
      if (!downloadsBridge) return null;
      return downloadsBridge.detectTorrentClient();
    }, [downloadsBridge]);

  const handleSaveTorrentConfig = useCallback(
    async (
      cfg: Partial<TorrentIntegrationConfig>
    ): Promise<DownloadManagerSnapshot | null> => {
      if (downloadsBridge) {
        try {
          const next = await downloadsBridge.saveTorrentConfig(cfg);
          if (next) {
            setDownloadSnapshot(next);
            if (next.torrentConfig.enabled && !next.torrentConnected && next.torrentError) {
              notify(next.torrentError, 'error');
            } else {
              notify(t.settings.torrentSavedToast, 'success');
            }
          } else {
            notify(t.settings.torrentSavedToast, 'success');
          }
          return next;
        } catch (err) {
          notify(
            err instanceof Error && err.message ? err.message : t.settings.torrentStatusFailed,
            'error'
          );
          return null;
        }
      }
      saveWebFallbackTorrentConfig(cfg);
      let nextFallback: DownloadManagerSnapshot | null = null;
      setDownloadSnapshot((prev) => {
        nextFallback = {
          ...prev,
          torrentConfig: {
            ...prev.torrentConfig,
            ...cfg,
            password: '',
            apiKey: '',
            hasSavedPassword: cfg.clearPassword
              ? false
              : Boolean(cfg.password) || Boolean(prev.torrentConfig.hasSavedPassword),
            hasSavedApiKey: cfg.clearApiKey
              ? false
              : Boolean(cfg.apiKey) || Boolean(prev.torrentConfig.hasSavedApiKey),
          },
        };
        return nextFallback;
      });
      notify(t.settings.torrentSavedToast, 'success');
      return nextFallback;
    },
    [downloadsBridge, notify, t.settings.torrentSavedToast, t.settings.torrentStatusFailed]
  );

  const handleTestTorrentConnection = useCallback(
    async (
      cfg?: Partial<TorrentIntegrationConfig>
    ): Promise<TorrentConnectionTestResult | null> => {
      if (!downloadsBridge) return null;
      const result = await downloadsBridge.testTorrentConnection(cfg);
      const refreshed = await downloadsBridge.getState().catch(() => null);
      if (refreshed) setDownloadSnapshot(refreshed);
      return result;
    },
    [downloadsBridge]
  );

  const handleReconnectTorrent = useCallback(async () => {
    if (!downloadsBridge) return;
    const next = await downloadsBridge.reconnectTorrent().catch(() => null);
    if (next) setDownloadSnapshot(next);
  }, [downloadsBridge]);

  const handleStartQbitBackground = useCallback(async () => {
    if (!downloadsBridge) return;
    const next = await downloadsBridge.startQbitBackground().catch(() => null);
    if (next) setDownloadSnapshot(next);
  }, [downloadsBridge]);

  const handleQuitQbit = useCallback(async () => {
    if (!downloadsBridge) return;
    const res = await downloadsBridge.quitQbit().catch(() => null);
    if (res?.snapshot) {
      setDownloadSnapshot(res.snapshot);
    } else {
      const refreshed = await downloadsBridge.getState().catch(() => null);
      if (refreshed) setDownloadSnapshot(refreshed);
    }
  }, [downloadsBridge]);

  const handleApplyDetectedTorrentPort = useCallback(
    async (port: number) => {
      if (!downloadsBridge) return;
      const next = await downloadsBridge.applyDetectedPort(port).catch(() => null);
      if (next) setDownloadSnapshot(next);
      notify(t.settings.torrentSavedToast, 'success');
    },
    [downloadsBridge, notify, t.settings.torrentSavedToast]
  );

  const handleSaveQbitLifecyclePrefs = useCallback(
    async (patch: Partial<QbitLifecyclePreferences>) => {
      if (!downloadsBridge) {
        setDownloadSnapshot((prev) => ({
          ...prev,
          qbitLifecyclePrefs: {
            ...(prev.qbitLifecyclePrefs || EMPTY_DOWNLOAD_SNAPSHOT.qbitLifecyclePrefs!),
            ...patch,
          },
        }));
        notify(t.settings.torrentLifecycleSavedToast, 'success');
        return;
      }
      const next = await downloadsBridge.saveQbitLifecyclePrefs(patch).catch(() => null);
      if (next) setDownloadSnapshot(next);
      notify(t.settings.torrentLifecycleSavedToast, 'success');
    },
    [downloadsBridge, notify, t.settings.torrentLifecycleSavedToast]
  );

  const handleSaveDownloadLimits = useCallback(
    async (patch: Partial<DownloadLimitsConfig>, opts?: { silent?: boolean }) => {
      if (!downloadsBridge) {
        setDownloadSnapshot((prev) => {
          const nextLimits = clampDownloadLimits({
            ...(prev.downloadLimits || DEFAULT_DOWNLOAD_LIMITS),
            ...patch,
            engineLimits: {
              ...(prev.downloadLimits?.engineLimits || DEFAULT_DOWNLOAD_LIMITS.engineLimits),
              ...(patch.engineLimits || {}),
            },
          });
          saveWebFallbackDownloadLimits(nextLimits);
          return {
            ...prev,
            downloadLimits: nextLimits,
          };
        });
        if (!opts?.silent) {
          notify(t.settings.downloadLimitsSavedToast, 'success');
        }
        return;
      }
      const next = await downloadsBridge.saveLimits?.(patch)?.catch(() => null);
      if (next) setDownloadSnapshot(next);
      if (!opts?.silent) {
        notify(t.settings.downloadLimitsSavedToast, 'success');
      }
    },
    [downloadsBridge, notify, t.settings.downloadLimitsSavedToast]
  );

  const handleRestoreDefaultDownloadLimits = useCallback(async () => {
    if (!downloadsBridge) {
      const defaults = clampDownloadLimits(DEFAULT_DOWNLOAD_LIMITS);
      saveWebFallbackDownloadLimits(defaults);
      setDownloadSnapshot((prev) => ({
        ...prev,
        downloadLimits: defaults,
      }));
      notify(t.settings.downloadLimitsRestoredToast, 'info');
      return;
    }
    const next = await downloadsBridge.restoreDefaultLimits?.()?.catch(() => null);
    if (next) setDownloadSnapshot(next);
    notify(t.settings.downloadLimitsRestoredToast, 'info');
  }, [downloadsBridge, notify, t.settings.downloadLimitsRestoredToast]);

  const handleOpenTorrentSettings = useCallback(() => {
    setActiveSection('settings');
    setSettingsFocusToolRequest({ toolId: 'qbittorrent', nonce: Date.now() });
  }, []);

  const handleOpenQbitSetupWizard = useCallback(() => {
    setIsQbitSetupModalOpen(true);
    if (qbitSetupBridge) {
      void qbitSetupBridge.checkStatus().then((next) => {
        if (next) setQbitSetupState(next);
      });
    }
  }, [qbitSetupBridge]);

  const handleRecheckQbitSetup = useCallback(async () => {
    if (!qbitSetupBridge) return;
    const next = await qbitSetupBridge.checkStatus();
    if (next) setQbitSetupState(next);
  }, [qbitSetupBridge]);

  const handleStartQbitInstall = useCallback(
    async (userConfirmed: boolean, opts?: { closeIfRunning?: boolean }) => {
      if (!qbitSetupBridge) return;
      const next = await qbitSetupBridge.startInstall(userConfirmed, opts);
      if (next) setQbitSetupState(next);
      if (downloadsBridge) {
        const refreshed = await downloadsBridge.getState().catch(() => null);
        if (refreshed) setDownloadSnapshot(refreshed);
      }
      if (componentBridge) {
        const refreshedComp = await componentBridge.getState().catch(() => null);
        if (refreshedComp) setComponentSnapshot(refreshedComp);
      }
    },
    [qbitSetupBridge, downloadsBridge, componentBridge]
  );

  const handleStopQbitSetupClient = useCallback(async () => {
    if (!qbitSetupBridge?.stopClient) return;
    const res = await qbitSetupBridge.stopClient();
    if (res?.state) setQbitSetupState(res.state);
    if (!res?.ok && res?.error) {
      notify(res.error, 'error');
    }
    if (downloadsBridge) {
      const refreshed = await downloadsBridge.getState().catch(() => null);
      if (refreshed) setDownloadSnapshot(refreshed);
    }
  }, [qbitSetupBridge, downloadsBridge, notify]);

  const handleLaunchQbitClient = useCallback(async () => {
    if (!qbitSetupBridge) return;
    const res = await qbitSetupBridge.launchClient();
    if (!res?.ok && res?.error) {
      notify(res.error, 'error');
    }
    if (downloadsBridge) {
      const refreshed = await downloadsBridge.getState().catch(() => null);
      if (refreshed) setDownloadSnapshot(refreshed);
    }
  }, [qbitSetupBridge, downloadsBridge, notify]);

  const handleDismissQbitSetup = useCallback(() => {
    if (!qbitSetupBridge) return;
    void qbitSetupBridge.dismiss().then((next) => {
      if (next) setQbitSetupState(next);
    });
  }, [qbitSetupBridge]);

  const handleGenerateQbitPassword = useCallback(async (): Promise<string> => {
    if (qbitSetupBridge) {
      return qbitSetupBridge.generatePassword();
    }
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
    const arr = new Uint8Array(16);
    window.crypto.getRandomValues(arr);
    return Array.from(arr, (b) => chars[b % chars.length]).join('');
  }, [qbitSetupBridge]);

  const handleSaveAndVerifyQbitWebUi = useCallback(
    async (cfg: Partial<TorrentIntegrationConfig>): Promise<TorrentConnectionTestResult | null> => {
      await handleSaveTorrentConfig(cfg);
      const res = await handleTestTorrentConnection(cfg);
      if (qbitSetupBridge) {
        const refreshed = await qbitSetupBridge.refreshLocal().catch(() => null);
        if (refreshed) setQbitSetupState(refreshed);
      }
      return res;
    },
    [handleSaveTorrentConfig, handleTestTorrentConnection, qbitSetupBridge]
  );

  const handleOpenOfficialQbitDownload = useCallback(() => {
    if (qbitSetupBridge) {
      void qbitSetupBridge.openOfficialDownload();
      return;
    }
    void handleOpenExternalUrl(QBIT_OFFICIAL_DOWNLOAD_URL);
  }, [qbitSetupBridge, handleOpenExternalUrl]);

  const applyComponentErrorFallback = useCallback(
    (id: ComponentId, errorMsg: string) => {
      setComponentSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          components: prev.components.map((comp) =>
            comp.id === id
              ? {
                  ...comp,
                  busy: false,
                  status: 'Failed',
                  error: errorMsg,
                  statusMessage: errorMsg,
                }
              : comp
          ),
        };
      });
    },
    []
  );

  const handleCheckComponent = useCallback(
    async (id: ComponentId, opts?: { force?: boolean }) => {
      console.info('[component-ui] Check Status clicked', { id, opts: opts || { force: true } });
      if (!componentBridge) {
        const msg = 'Desktop component IPC bridge is unavailable.';
        console.warn('[component-ui] Missing componentBridge for checkOne', { id });
        applyComponentErrorFallback(id, msg);
        notify(msg, 'error');
        return;
      }
      try {
        const next = await componentBridge.checkOne(id, opts);
        if (!next) {
          const msg = `IPC status check for ${id} returned an empty or unauthorized response.`;
          console.warn('[component-ui] checkOne returned null response', { id });
          applyComponentErrorFallback(id, msg);
          notify(msg, 'error');
          return;
        }
        setComponentSnapshot(next);
        const comp = next.components.find((c) => c.id === id);
        console.info('[component-ui] Check Status response received', {
          id,
          status: comp?.status || null,
          installed: comp?.installed ?? null,
          verified: comp?.verified ?? null,
          executablePath: comp?.executablePath || null,
          rpcState: comp?.metadata?.rpcState || null,
          error: comp?.error || null,
        });
        if (comp?.error) {
          notify(comp.error, 'error');
        }
        if (id === 'aria2' && downloadsBridge) {
          const refreshed = await downloadsBridge.getState().catch(() => null);
          if (refreshed) setDownloadSnapshot(refreshed);
        } else if (id === 'qbittorrent' && qbitSetupBridge) {
          const refreshed = await qbitSetupBridge.getState().catch(() => null);
          if (refreshed) setQbitSetupState(refreshed);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : `Failed to check ${id} status.`;
        console.error('[component-ui] Check Status IPC threw error', { id, error: msg });
        applyComponentErrorFallback(id, msg);
        notify(msg, 'error');
      }
    },
    [componentBridge, downloadsBridge, qbitSetupBridge, applyComponentErrorFallback, notify]
  );

  const handleCheckAllComponents = useCallback(async () => {
    if (!componentBridge) return;
    setIsCheckingAllComponents(true);
    try {
      const next = await componentBridge.checkAll({ force: true });
      if (next) {
        setComponentSnapshot(next);
      } else {
        notify('Component status check returned an empty response.', 'error');
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to check component status.';
      notify(msg, 'error');
    } finally {
      setIsCheckingAllComponents(false);
    }
  }, [componentBridge, notify]);

  const handleInstallOrUpdateComponent = useCallback(
    async (
      id: ComponentId,
      userConfirmed: boolean,
      mode: 'auto' | 'install' | 'update' | 'repair' | 'reinstall' = 'auto'
    ) => {
      if (!componentBridge) return;
      const res = await componentBridge.installOrUpdate(id, userConfirmed, mode);
      if (res?.state) setComponentSnapshot(res.state);
      if (!res?.ok && res?.error) {
        notify(res.error, 'error');
      }
      if (id === 'aria2' && downloadsBridge) {
        const refreshed = await downloadsBridge.getState().catch(() => null);
        if (refreshed) setDownloadSnapshot(refreshed);
      } else if (id === 'qbittorrent' && qbitSetupBridge) {
        const refreshed = await qbitSetupBridge.getState().catch(() => null);
        if (refreshed) setQbitSetupState(refreshed);
      }
    },
    [componentBridge, downloadsBridge, qbitSetupBridge, notify]
  );

  const handleRepairComponent = useCallback(
    async (id: ComponentId, userConfirmed: boolean) => {
      if (!componentBridge) return;
      const res = await componentBridge.repair(id, userConfirmed);
      if (res?.state) setComponentSnapshot(res.state);
      if (!res?.ok && res?.error) {
        notify(res.error, 'error');
      }
    },
    [componentBridge, notify]
  );

  const handleVerifyComponent = useCallback(
    async (id: ComponentId) => {
      console.info('[component-ui] Verify clicked', { id });
      if (!componentBridge) {
        const msg = 'Desktop component IPC bridge is unavailable.';
        applyComponentErrorFallback(id, msg);
        notify(msg, 'error');
        return;
      }
      try {
        const res = await componentBridge.verify(id);
        if (res?.state) setComponentSnapshot(res.state);
        console.info('[component-ui] Verify response received', {
          id,
          ok: res?.ok ?? null,
          error: res?.error || null,
        });
        if (!res) {
          const msg = `IPC verification for ${id} returned an empty response.`;
          applyComponentErrorFallback(id, msg);
          notify(msg, 'error');
        } else if (!res.ok) {
          const msg = res.error || `Verification failed for ${id}.`;
          if (!res.state) applyComponentErrorFallback(id, msg);
          notify(msg, 'error');
        }
        if (id === 'aria2' && downloadsBridge) {
          const refreshed = await downloadsBridge.getState().catch(() => null);
          if (refreshed) setDownloadSnapshot(refreshed);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : `Failed to verify ${id}.`;
        console.error('[component-ui] Verify IPC threw error', { id, error: msg });
        applyComponentErrorFallback(id, msg);
        notify(msg, 'error');
      }
    },
    [componentBridge, downloadsBridge, applyComponentErrorFallback, notify]
  );

  const handleSkipComponent = useCallback(
    async (id: ComponentId, skipped = true) => {
      if (!componentBridge) return;
      const next = await componentBridge.skip(id, skipped);
      if (next) setComponentSnapshot(next);
    },
    [componentBridge]
  );

  const handleCancelComponent = useCallback(
    async (id: ComponentId) => {
      if (!componentBridge) return;
      const next = await componentBridge.cancel(id);
      if (next) setComponentSnapshot(next);
    },
    [componentBridge]
  );

  const handleOpenComponentOfficial = useCallback(
    (id: ComponentId) => {
      if (componentBridge) {
        void componentBridge.openOfficial(id);
        return;
      }
      const fallbackUrl =
        id === 'qbittorrent'
          ? QBIT_OFFICIAL_DOWNLOAD_URL
          : ARIA2_OFFICIAL_RELEASES_URL;
      void handleOpenExternalUrl(fallbackUrl);
    },
    [componentBridge, handleOpenExternalUrl]
  );

  const handleDismissMigrationBanner = useCallback(() => {
    const marker = resolvedAppVersion || 'upgraded';
    setDismissedMigrationVersion(marker);
    setLocalDismissedUpgradeBannerVersion(marker);
    setLocalSetupSchemaVersion(SETUP_SCHEMA_VERSION);
    if (componentBridge) {
      void componentBridge.dismissMigration(true).then((next) => {
        if (next) setComponentSnapshot(next);
      });
    }
  }, [componentBridge, resolvedAppVersion]);

  const handleSelectOnboardingTheme = useCallback(
    (choice: OnboardingThemeChoice) => {
      if (choice === 'light') {
        setLauncherSettings((prev) => ({
          ...prev,
          customTheme: { ...prev.customTheme, enabled: false },
        }));
        handleToggleLightMode(true);
      } else if (choice === 'ps5') {
        handleToggleAlwaysPs5Theme(true);
      } else if (choice === 'xbox') {
        handleToggleAlwaysXboxTheme(true);
      } else {
        setLauncherSettings((prev) => ({
          ...prev,
          lightMode: false,
          appearanceMode: 'dark',
          alwaysPs5Theme: false,
          alwaysXboxTheme: false,
          customTheme: { ...prev.customTheme, enabled: false },
        }));
        stopPsAmbientSound();
        stopXboxAmbientSound();
      }
    },
    [handleToggleLightMode, handleToggleAlwaysPs5Theme, handleToggleAlwaysXboxTheme]
  );

  const handleCompleteOnboarding = useCallback(
    (destination: 'store' | 'settings') => {
      setLocalOnboardingCompleted(true);
      setLocalSetupSchemaVersion(SETUP_SCHEMA_VERSION);
      setLastSeenAppVersion(resolvedAppVersion);
      hasCheckedPostUpdateNoticeRef.current = true;
      hasAutoPromptedQbitRef.current = true;
      setOnboardingPhase('completed');
      setActiveSection(destination);
      if (settingsBridge?.completeOnboarding) {
        void settingsBridge
          .completeOnboarding({
            completed: true,
            version: resolvedAppVersion,
            setupSchemaVersion: SETUP_SCHEMA_VERSION,
          })
          .then(() => componentBridge?.getState())
          .then((next) => {
            if (next) setComponentSnapshot(next);
          })
          .catch(() => {
            // ignore non-fatal onboarding sync error
          });
      }
      if (qbitSetupBridge) {
        void qbitSetupBridge.dismiss().then((next) => {
          if (next) setQbitSetupState(next);
        });
      }
    },
    [resolvedAppVersion, settingsBridge, componentBridge, qbitSetupBridge]
  );

  // Welcome Setup reopen trigger — non-destructive for existing user settings & components
  const handleReplayOnboarding = useCallback(() => {
    setOnboardingPhase('active');
    if (componentBridge) {
      void componentBridge.getState().then((next) => {
        if (next) setComponentSnapshot(next);
      });
    }
  }, [componentBridge]);

  const isBackgroundRefreshingRef = useRef(false);
  const lastRefreshAttemptAtRef = useRef(0);

  const applyCatalogDiffSilently = useCallback(
    (
      incoming: SheetCatalogData,
      isLiveSync = false
    ): { changed: boolean; newNotificationsCount: number } => {
      const prev = catalogRef.current;
      let anyChanged = false;
      const merged: SheetCatalogData = { ...prev };

      for (const tab of ALL_SHEET_TABS) {
        const nextItems =
          tab === 'game' && (!incoming.game || incoming.game.length === 0)
            ? prev.game
            : incoming[tab] || [];

        const prevSig =
          tabSignaturesRef.current[tab] ??
          (tabSignaturesRef.current[tab] = computeCatalogTabSignature(prev[tab] || []));
        const nextSig = computeCatalogTabSignature(nextItems);

        if (nextSig !== prevSig) {
          tabSignaturesRef.current[tab] = nextSig;
          merged[tab] = nextItems;
          anyChanged = true;
        } else {
          merged[tab] = prev[tab];
        }
      }

      if (anyChanged) {
        setCatalog(merged);
        if (isLiveSync) {
          window.setTimeout(() => {
            void saveCachedCatalog(merged);
          }, 0);
        }
      } else if (isLiveSync) {
        window.setTimeout(() => {
          void saveCachedCatalog(merged);
        }, 0);
      }

      let newNotificationsCount = 0;
      if (isLiveSync) {
        setCatalogDataSource('live');
        const reconciled = reconcileCatalogNotifications(anyChanged ? merged : prev, {
          isLiveSync: true,
        });
        newNotificationsCount = reconciled.newEvents.length;
        if (reconciled.newEvents.length > 0) {
          setLiveNotificationEvents(reconciled.allEvents);
        }
      }

      return { changed: anyChanged, newNotificationsCount };
    },
    []
  );

  const refreshCatalogSilently = useCallback(
    async (url: string, force = false): Promise<{ synced: boolean; newNotificationsCount: number }> => {
      const clean = url.trim();
      if (!clean || isBackgroundRefreshingRef.current) {
        return { synced: false, newNotificationsCount: 0 };
      }

      const now = Date.now();
      if (!force && now - lastRefreshAttemptAtRef.current < 60000) {
        return { synced: false, newNotificationsCount: 0 };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        setConnectivityBadge('offline');
        return { synced: false, newNotificationsCount: 0 };
      }

      lastRefreshAttemptAtRef.current = now;
      isBackgroundRefreshingRef.current = true;
      setIsSyncingCatalog(true);
      try {
        const latest = await fetchCatalogFromGas(clean);
        hasCompletedLiveSyncRef.current = true;
        const { changed, newNotificationsCount } = applyCatalogDiffSilently(latest, true);
        if (changed) {
          void precacheCatalogImages(latest, precacheOptionsRef.current);
        }
        return { synced: true, newNotificationsCount };
      } catch {
        lastRefreshAttemptAtRef.current = 0;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOnline(false);
          setConnectivityBadge('offline');
        }
        return { synced: false, newNotificationsCount: 0 };
      } finally {
        isBackgroundRefreshingRef.current = false;
        setIsSyncingCatalog(false);
      }
    },
    [applyCatalogDiffSilently]
  );

  // Hydrate catalog from verified live IndexedDB cache immediately; pre-warm bundled snapshot in parallel so zero spinner flashes after boot
  useEffect(() => {
    let cancelled = false;
    const defaultSnapshotPromise = loadDefaultCatalogSnapshot();
    void loadCachedCatalog()
      .then(async (cached) => {
        if (cancelled) return;
        if (cached && cached.game?.length > 0 && !hasCompletedLiveSyncRef.current) {
          setCatalogDataSource((prev) => (prev === 'live' ? prev : 'cached_live'));
          seedNotificationBaselineIfEmpty(cached);
          applyCatalogDiffSilently(cached, false);
          void precacheCatalogImages(cached, precacheOptionsRef.current);
          return;
        }
        if (!hasCompletedLiveSyncRef.current || catalogRef.current.game.length === 0) {
          const fallback = await defaultSnapshotPromise;
          if (cancelled || (hasCompletedLiveSyncRef.current && catalogRef.current.game.length > 0)) return;
          setCatalogDataSource((prev) => (prev === 'loading' ? 'fallback' : prev));
          applyCatalogDiffSilently(fallback, false);
          void precacheCatalogImages(fallback, precacheOptionsRef.current);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsCatalogHydrating(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [applyCatalogDiffSilently]);

  // Monitor WiFi / network state transitions
  useEffect(() => {
    const clearOnlineTimer = () => {
      if (onlineBadgeTimerRef.current !== null) {
        window.clearTimeout(onlineBadgeTimerRef.current);
        onlineBadgeTimerRef.current = null;
      }
    };

    const handleOffline = () => {
      clearOnlineTimer();
      setIsOnline(false);
      setConnectivityBadge('offline');
    };

    const handleOnline = () => {
      clearOnlineTimer();
      setIsOnline(true);
      setConnectivityBadge('online-restored');
      onlineBadgeTimerRef.current = window.setTimeout(() => {
        setConnectivityBadge('hidden');
        onlineBadgeTimerRef.current = null;
      }, 4000);
      if (downloadsBridge?.notifyNetworkOnline) {
        void downloadsBridge.notifyNetworkOnline().catch(() => null);
      }
      if (gasUrl) {
        void refreshCatalogSilently(gasUrl);
      } else {
        void precacheCatalogImages(catalogRef.current, precacheOptionsRef.current);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      clearOnlineTimer();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [downloadsBridge, gasUrl, refreshCatalogSilently]);

  // Quietly fetch live Google Sheet catalog updates shortly after launch & on schedule
  useEffect(() => {
    if (!gasUrl || !isOnline) return;
    const initialDelay = effectivePerformance.mode === 'eco' ? 600 : 250;
    const pollMs = effectivePerformance.mode === 'eco' ? 420000 : 180000;

    const initialTimer = window.setTimeout(() => {
      if (effectivePerformance.pauseBackgroundWhenMinimized && document.hidden) return;
      void refreshCatalogSilently(gasUrl, true);
    }, initialDelay);

    const handleFocusOrVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (effectivePerformance.deferBackgroundChecks) return;
      void refreshCatalogSilently(gasUrl);
    };

    if (!effectivePerformance.deferBackgroundChecks) {
      window.addEventListener('focus', handleFocusOrVisible);
      document.addEventListener('visibilitychange', handleFocusOrVisible);
    }

    const intervalId = window.setInterval(() => {
      if (effectivePerformance.pauseBackgroundWhenMinimized && document.hidden) return;
      if (document.visibilityState === 'visible') {
        void refreshCatalogSilently(gasUrl);
      }
    }, pollMs);
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.clearInterval(intervalId);
    };
  }, [
    gasUrl,
    isOnline,
    refreshCatalogSilently,
    effectivePerformance.mode,
    effectivePerformance.deferBackgroundChecks,
    effectivePerformance.pauseBackgroundWhenMinimized,
  ]);

  // Sync catalog quietly after drawer paint completes so Notification Center opens instantly with real Google Sheet data
  useEffect(() => {
    if (!isNotificationCenterOpen || !gasUrl || !isOnline) return;
    const forceInitialLiveSync = !hasCompletedLiveSyncRef.current;
    const timerId = window.setTimeout(
      () => {
        void refreshCatalogSilently(gasUrl, forceInitialLiveSync);
      },
      forceInitialLiveSync ? 60 : 220
    );
    return () => window.clearTimeout(timerId);
  }, [isNotificationCenterOpen, gasUrl, isOnline, refreshCatalogSilently]);

  useEffect(() => {
    if (!updaterBridge || !isOnline) return;
    const startupDelayMs = effectivePerformance.deferBackgroundChecks ? 12000 : 5000;
    const intervalMs = effectivePerformance.mode === 'eco' ? 3600000 : 1800000;
    const scheduler = createBackgroundUpdateScheduler({
      isHidden: () =>
        typeof document !== 'undefined' &&
        (document.hidden || document.visibilityState !== 'visible'),
      pauseBackgroundWhenMinimized: effectivePerformance.pauseBackgroundWhenMinimized,
      startupDelayMs,
      intervalMs,
      onCheck: async () => {
        const nextState = await updaterBridge.checkForUpdates();
        if (nextState) setDesktopUpdateState(nextState);
      },
    });
    return () => {
      scheduler.dispose();
    };
  }, [
    updaterBridge,
    isOnline,
    effectivePerformance.mode,
    effectivePerformance.deferBackgroundChecks,
    effectivePerformance.pauseBackgroundWhenMinimized,
  ]);

  // Keep selectedGame and selectedStudio synchronized with live catalog updates without abruptly closing them
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get('game');
    setSelectedGame((prev) => {
      if (prev) {
        const sameEntry = catalog[prev.tab]?.find((x) => x.id === prev.id);
        if (sameEntry) {
          const prevMirrorsSig = (prev.mirrors || [])
            .map((m) => `${m.group}:${m.label}:${m.url}:${m.note || ''}`)
            .join('|');
          const nextMirrorsSig = (sameEntry.mirrors || [])
            .map((m) => `${m.group}:${m.label}:${m.url}:${m.note || ''}`)
            .join('|');
          const prevDlcsSig = (prev.arabicDlcs || [])
            .map((d) => `${d.id}:${d.label}:${d.url}:${d.note || ''}`)
            .join('|');
          const nextDlcsSig = (sameEntry.arabicDlcs || [])
            .map((d) => `${d.id}:${d.label}:${d.url}:${d.note || ''}`)
            .join('|');
          const prevModsSig = (prev.mods || [])
            .map((m) => `${m.id}:${m.label}:${m.url}:${m.note || ''}`)
            .join('|');
          const nextModsSig = (sameEntry.mods || [])
            .map((m) => `${m.id}:${m.label}:${m.url}:${m.note || ''}`)
            .join('|');
          const isUnchanged =
            prev.name === sameEntry.name &&
            prev.version === sameEntry.version &&
            prev.description === sameEntry.description &&
            prevMirrorsSig === nextMirrorsSig &&
            prevDlcsSig === nextDlcsSig &&
            prevModsSig === nextModsSig &&
            prev.parsedSteps.length === sameEntry.parsedSteps.length &&
            prev.parsedTools.length === sameEntry.parsedTools.length &&
            prev.rawFields.gameId === sameEntry.rawFields.gameId &&
            prev.rawFields.ratingPositive === sameEntry.rawFields.ratingPositive &&
            prev.rawFields.ratingNegative === sameEntry.rawFields.ratingNegative &&
            prev.rawFields.denuvo === sameEntry.rawFields.denuvo &&
            prev.rawFields.launcher === sameEntry.rawFields.launcher;
          return isUnchanged ? prev : sameEntry;
        }
        return prev;
      }
      if (slug) {
        return findItemBySlug(catalog, slug) || prev;
      }
      return prev;
    });

    setSelectedStudio((prev) => {
      if (!prev) return null;
      const sameStudio = catalog.profil?.find((x) => x.id === prev.id);
      if (sameStudio) {
        return prev.name === sameStudio.name && prev.description === sameStudio.description
          ? prev
          : sameStudio;
      }
      return prev;
    });
  }, [catalog]);

  useEffect(() => {
    const handlePopState = () => {
      const slug = new URLSearchParams(window.location.search).get('game');
      setSelectedGame(slug ? findItemBySlug(catalogRef.current, slug) : null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    document.title = selectedGame
      ? `${selectedGame.name} — SecretArea`
      : 'SecretArea — Desktop Game Launcher & Catalog';
  }, [selectedGame]);

  const handleToggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      saveFavorites(Array.from(next));
      return next;
    });
  }, []);

  const activeSectionItems = catalog[libraryTab] || [];

  const sectionCounts = useMemo<Record<LibrarySectionTab, number>>(
    () => ({
      game: catalog.game?.length || 0,
      hypervisor: catalog.hypervisor?.length || 0,
      steamtools: catalog.steamtools?.length || 0,
      ps5: catalog.ps5?.length || 0,
      architect: catalog.architect?.length || 0,
      extra: catalog.extra?.length || 0,
    }),
    [catalog]
  );

  const availableGenres = useMemo(() => {
    if (activeSection !== 'library') return [];
    const counts = new Map<string, number>();
    for (const item of activeSectionItems) {
      const tags =
        item.genreList.length > 0
          ? item.genreList
          : item.category && item.category.toLowerCase() !== item.tab.toLowerCase()
          ? [item.category]
          : [];
      for (const genre of tags) {
        counts.set(genre, (counts.get(genre) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([genre]) => genre);
  }, [activeSection, activeSectionItems]);

  const filteredGames = useMemo(() => {
    if (activeSection !== 'library') return [];
    const q = searchQuery.trim();

    const scoredMatches: { item: GameItem; score: number }[] = [];

    for (const item of activeSectionItems) {
      const score = q ? computeSmartSearchScore(item, q) : 1;
      if (score <= 0) continue;

      if (genreFilter !== 'all') {
        const target = genreFilter.toLowerCase();
        const matchesSelectedGenre =
          item.genreList.some((g) => g.toLowerCase() === target) ||
          item.category.toLowerCase() === target;
        if (!matchesSelectedGenre) continue;
      }

      if (launcherSettings.enableCanRunIt && canRunFilter !== 'all') {
        const evalRes = evaluateCanRunGame(item, effectiveSystemSpecs);
        if (canRunFilter === 'can-run' && evalRes.status !== 'can-run') continue;
        if (canRunFilter === 'minimum-only' && evalRes.status !== 'minimum-only') continue;
        if (canRunFilter === 'cannot-run' && evalRes.status !== 'cannot-run') continue;
      }

      scoredMatches.push({ item, score });
    }

    scoredMatches.sort((a, b) => {
      if (sortBy === 'smart') {
        if (q) {
          return (
            b.score - a.score ||
            Number(b.item.isNew) - Number(a.item.isNew) ||
            Number(b.item.isPinned) - Number(a.item.isPinned) ||
            b.item.dateTimestamp - a.item.dateTimestamp ||
            a.item.name.localeCompare(b.item.name)
          );
        }
        return (
          Number(b.item.isNew) - Number(a.item.isNew) ||
          (favorites.has(b.item.id) ? 1 : 0) - (favorites.has(a.item.id) ? 1 : 0) ||
          Number(b.item.isPinned) - Number(a.item.isPinned) ||
          b.item.dateTimestamp - a.item.dateTimestamp ||
          Number(b.item.id) - Number(a.item.id)
        );
      }
      if (sortBy === 'latest') {
        return (
          Number(b.item.isNew) - Number(a.item.isNew) ||
          b.item.dateTimestamp - a.item.dateTimestamp ||
          Number(b.item.id) - Number(a.item.id)
        );
      }
      if (sortBy === 'alphabetical') {
        return a.item.name.localeCompare(b.item.name);
      }
      if (sortBy === 'alphabetical-desc') {
        return b.item.name.localeCompare(a.item.name);
      }
      if (sortBy === 'favorites') {
        return (
          (favorites.has(b.item.id) ? 1 : 0) - (favorites.has(a.item.id) ? 1 : 0) ||
          Number(b.item.isNew) - Number(a.item.isNew) ||
          a.item.name.localeCompare(b.item.name)
        );
      }
      if (sortBy === 'size-asc') {
        return (a.item.repackSizeMB || 999999) - (b.item.repackSizeMB || 999999);
      }
      if (sortBy === 'size-desc') {
        return b.item.repackSizeMB - a.item.repackSizeMB;
      }
      if (sortBy === 'mirrors') {
        return (
          b.item.mirrors.length - a.item.mirrors.length ||
          Number(b.item.isNew) - Number(a.item.isNew)
        );
      }
      return 0;
    });

    return scoredMatches.map((entry) => entry.item);
  }, [
    activeSection,
    activeSectionItems,
    searchQuery,
    genreFilter,
    canRunFilter,
    launcherSettings.enableCanRunIt,
    effectiveSystemSpecs,
    sortBy,
    favorites,
  ]);

  const handleOpenGame = useCallback(
    (
      game: GameItem,
      mode: 'overview' | 'trailer' | 'downloads' = 'overview',
      options?: { celebrateWin?: boolean }
    ) => {
      if (game.tab === 'profil') {
        setSelectedStudio(game);
        return;
      }
      setCelebrateWinKey(options?.celebrateWin ? Date.now() : 0);
      setModalViewMode(mode);
      setSelectedGame(game);
      updateGameUrlParam(toGameSlug(game.name) || game.id);
    },
    []
  );

  const handleCloseGame = useCallback(() => {
    setSelectedGame(null);
    setCelebrateWinKey(0);
    updateGameUrlParam(null);
  }, []);

  const handleSelectLibraryTab = useCallback((tab: LibrarySectionTab) => {
    setLibraryTab(tab);
    setGenreFilter('all');
    setCanRunFilter('all');
  }, []);

  const handleBrowseLatestInLibrary = useCallback(() => {
    setLibraryTab('game');
    setGenreFilter('all');
    setSortBy('latest');
    setActiveSection('library');
  }, []);

  const handleOpenStudiosPage = useCallback(() => {
    setActiveSection('studios');
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => !prev);
  }, []);

  const handleOpenUpdaterModal = useCallback(() => {
    setIsUpdaterModalOpen(true);
  }, []);

  const handleOpenUpdateHistoryModal = useCallback(() => {
    setIsJustUpdatedOpen(false);
    setJustUpdatedFromVersion(null);
    setIsUpdateHistoryOpen(true);
  }, []);

  const handleToggleNotificationCenter = useCallback(() => {
    setIsNotificationCenterOpen((prev) => !prev);
  }, []);

  const handleOpenSpinWheel = useCallback(() => {
    setIsSpinWheelOpen(true);
  }, []);

  const handleClearAllLibraryFilters = useCallback(() => {
    setSearchQuery('');
    setGenreFilter('all');
    setCanRunFilter('all');
  }, []);

  const handleSelectGameOverview = useCallback(
    (game: GameItem) => {
      handleOpenGame(game, 'overview');
    },
    [handleOpenGame]
  );

  const handleBackHome = useCallback(() => {
    setActiveSection('store');
  }, []);

  const effectiveSoundEnabled =
    soundEnabled &&
    launcherSettings.soundVolume > 0 &&
    (launcherSettings.ambientMusicEnabled || launcherSettings.uiClickSoundsEnabled);

  const activeDownloadsCount = useMemo(
    () =>
      downloadSnapshot.tasks.filter(
        (task) =>
          task.status === 'downloading' ||
          task.status === 'resolving' ||
          task.status === 'queued'
      ).length,
    [downloadSnapshot.tasks]
  );

  const isLiveNotificationDataReady =
    catalogDataSource === 'live' || catalogDataSource === 'cached_live';

  const notificationFeed = useMemo(
    () => buildNotificationFeed(catalog, liveNotificationEvents),
    [catalog, liveNotificationEvents]
  );

  useEffect(() => {
    if (
      !hasSeededReadIdsRef.current &&
      isLiveNotificationDataReady &&
      notificationFeed.length > 0
    ) {
      hasSeededReadIdsRef.current = true;
      setReadNotificationIds(ensureInitialUnreadSeeding(notificationFeed));
    }
  }, [isLiveNotificationDataReady, notificationFeed]);

  const unreadCatalogNotificationsCount = useMemo(
    () =>
      isLiveNotificationDataReady
        ? notificationFeed.reduce(
            (acc, item) => acc + (readNotificationIds.has(item.id) ? 0 : 1),
            0
          )
        : 0,
    [isLiveNotificationDataReady, notificationFeed, readNotificationIds]
  );

  const unreadNotificationsCount = useMemo(
    () => unreadCatalogNotificationsCount + getUnreadDownloadAlertsCount(downloadAlerts),
    [unreadCatalogNotificationsCount, downloadAlerts]
  );

  const handleManualNotificationSync = useCallback(() => {
    if (!gasUrl || !isOnline) return;
    void refreshCatalogSilently(gasUrl, true);
  }, [gasUrl, isOnline, refreshCatalogSilently]);

  const handleMarkNotificationRead = useCallback((id: string) => {
    setReadNotificationIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      saveReadNotificationIds(next);
      return next;
    });
  }, []);

  const handleMarkDownloadAlertRead = useCallback((id: string) => {
    setDownloadAlerts((prev) => {
      const next = markDownloadAlertRead(prev, id);
      saveDownloadAlerts(next);
      return next;
    });
  }, []);

  const handleDismissDownloadAlert = useCallback((id: string) => {
    setDownloadAlerts((prev) => {
      const next = dismissDownloadAlert(prev, id);
      saveDownloadAlerts(next);
      return next;
    });
  }, []);

  const handleClearDownloadAlerts = useCallback(() => {
    saveDownloadAlerts([]);
    setDownloadAlerts([]);
  }, []);

  const handleMarkAllNotificationsRead = useCallback(() => {
    setReadNotificationIds((prev) => {
      const next = new Set(prev);
      for (const item of notificationFeed) {
        next.add(item.id);
      }
      saveReadNotificationIds(next);
      return next;
    });
    setDownloadAlerts((prev) => {
      if (prev.length === 0) return prev;
      const next = markAllDownloadAlertsRead(prev);
      saveDownloadAlerts(next);
      return next;
    });
  }, [notificationFeed]);

  const customCursorAccent = useMemo(
    () =>
      launcherSettings.customTheme.enabled
        ? {
            enabled: true,
            accentColor: launcherSettings.customTheme.accentColor,
            secondaryColor: launcherSettings.customTheme.secondaryColor,
          }
        : null,
    [
      launcherSettings.customTheme.enabled,
      launcherSettings.customTheme.accentColor,
      launcherSettings.customTheme.secondaryColor,
    ]
  );

  const triggerDesktopReload = useCallback(() => {
    setReloadMode('manual');
  }, []);

  const handleCompleteBootLoader = useCallback(() => {
    if (reloadMode === 'manual') {
      markReloadCompleted();
      if (windowBridge?.reloadMainWindow) {
        void windowBridge.reloadMainWindow().catch(() => {
          window.location.reload();
        });
        return;
      }
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
      return;
    }
    setReloadMode(null);
  }, [reloadMode, windowBridge]);

  useEffect(() => {
    setReloadSoundMuted(!effectiveSoundEnabled);
  }, [effectiveSoundEnabled]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const isReloadHotkey =
        (e.key === 'F5' && !e.shiftKey) ||
        ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r');
      if (!isReloadHotkey) return;
      e.preventDefault();
      triggerDesktopReload();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [triggerDesktopReload]);

  const bootLoaderNode = (
    <AppBootLoader
      isOpen={reloadMode !== null}
      appName="SecretArea"
      signature="Internet For EveryOne"
      logoSrc="./img/logo01.png"
      soundEnabled={effectiveSoundEnabled}
      soundVolume={launcherSettings.soundVolume}
      reducedMotion={
        effectivePerformance.disableHeavyAnimations ||
        launcherSettings.animationMode === 'reduced'
      }
      isReady={
        reloadMode === 'manual'
          ? true
          : !isCatalogHydrating && onboardingPhase !== 'checking'
      }
      onComplete={handleCompleteBootLoader}
      labels={{
        connectingLabel: t.reloadPage.connectingLabel,
        syncingLabel: t.reloadPage.syncingLabel,
        readyLabel: t.reloadPage.readyLabel,
      }}
    />
  );

  const compactDesktopWindowHeader =
    isDesktopApp && windowBridge && runtimePlatform !== 'darwin' ? (
      <div
        onDoubleClick={handleToggleMaximizeWindow}
        className="sa-titlebar-drag h-9 shrink-0 px-3 bg-[var(--sa-bg-surface-solid)] border-b border-[var(--sa-border-subtle)] flex items-center justify-between gap-3 select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <img src="./img/logo01.png" alt="SecretArea" className="w-4 h-4 object-contain shrink-0" />
          <span className="font-display font-bold text-[12px] tracking-tight text-[var(--sa-text-primary)] truncate">
            SecretArea
          </span>
        </div>
        <div className="sa-titlebar-nodrag flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleMinimizeWindow}
            title={t.topbar.minimizeWindow}
            aria-label={t.topbar.minimizeWindow}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/75 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
          >
            <span className="block w-3 h-0.5 bg-current rounded-full" />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximizeWindow}
            title={isMaximized ? t.topbar.restoreWindow : t.topbar.maximizeWindow}
            aria-label={isMaximized ? t.topbar.restoreWindow : t.topbar.maximizeWindow}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/75 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
          >
            <span className="block w-2.5 h-2.5 border-[1.5px] border-current rounded-[2px]" />
          </button>
          <button
            type="button"
            onClick={handleCloseWindow}
            title={t.topbar.closeWindow}
            aria-label={t.topbar.closeWindow}
            className="p-1.5 rounded-md text-slate-500 hover:text-white hover:bg-rose-500 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-rose-500/90 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    ) : null;

  if (onboardingPhase === 'checking') {
    return (
      <>
        <div className="sa-app-shell h-dvh w-full flex flex-col bg-[var(--sa-bg-canvas)] text-[var(--sa-text-primary)]">
          {compactDesktopWindowHeader}
          <div className="flex-1 flex items-center justify-center">
            {reloadMode === null && (
              <div className="w-9 h-9 rounded-full border-2 border-[var(--sa-accent)] border-t-transparent animate-spin" />
            )}
          </div>
        </div>
        {bootLoaderNode}
      </>
    );
  }

  if (onboardingPhase === 'active') {
    return (
      <>
        <div className="sa-app-shell h-dvh w-full flex flex-col overflow-hidden bg-[var(--sa-bg-canvas)] text-[var(--sa-text-primary)]">
          {compactDesktopWindowHeader}
          <div className="flex-1 min-h-0 overflow-hidden">
            <Suspense fallback={<div className="sa-app-shell h-full w-full bg-[var(--sa-bg-canvas)]" />}>
              <FirstLaunchOnboarding
                isDesktopApp={isDesktopApp}
                desktopVersion={desktopUpdateState?.currentVersion || resolvedAppVersion}
                settings={launcherSettings}
                activeTheme={activeTheme}
                activeOsTheme={activeOsTheme}
                setupState={qbitSetupState}
                torrentConfig={downloadSnapshot.torrentConfig}
                torrentConnected={downloadSnapshot.torrentConnected}
                componentSnapshot={componentSnapshot}
                onSelectTheme={handleSelectOnboardingTheme}
                onUpdateCustomTheme={handleUpdateCustomTheme}
                onResetCustomTheme={handleResetCustomTheme}
                onChangeLanguage={handleChangeLanguage}
                onRecheckQbit={handleRecheckQbitSetup}
                onStartQbitInstall={handleStartQbitInstall}
                onLaunchQbitClient={handleLaunchQbitClient}
                onOpenOfficialQbitDownload={handleOpenOfficialQbitDownload}
                onGenerateQbitPassword={handleGenerateQbitPassword}
                onSaveAndVerifyWebUi={handleSaveAndVerifyQbitWebUi}
                onCheckComponent={handleCheckComponent}
                onInstallComponent={handleInstallOrUpdateComponent}
                onRepairComponent={handleRepairComponent}
                onVerifyComponent={handleVerifyComponent}
                onSkipComponent={handleSkipComponent}
                onCancelComponent={handleCancelComponent}
                onOpenComponentOfficial={handleOpenComponentOfficial}
                onCompleteOnboarding={handleCompleteOnboarding}
              />
            </Suspense>
          </div>
        </div>
        <CustomCursorOverlay
          enabled={launcherSettings.customCursorEnabled}
          activeTheme={activeTheme}
          activeOsTheme={activeOsTheme}
          customAccent={customCursorAccent}
        />
        {bootLoaderNode}
      </>
    );
  }

  const shouldMountUpdaterModal =
    isUpdaterModalOpen ||
    desktopUpdateState?.status === 'available' ||
    desktopUpdateState?.status === 'downloading' ||
    desktopUpdateState?.status === 'downloaded';

  return (
    <div className="sa-app-shell h-dvh w-full overflow-hidden flex flex-col bg-[var(--sa-bg-canvas)] text-[var(--sa-text-primary)]">
      <TopUtilityBar
        activeTheme={activeTheme}
        activeOsTheme={activeOsTheme}
        customThemeEnabled={launcherSettings.customTheme.enabled}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        activeDownloadsCount={activeDownloadsCount}
        soundEnabled={effectiveSoundEnabled}
        isFullscreen={isFullscreen}
        onToggleSound={handleToggleSound}
        onToggleFullscreen={handleToggleFullscreen}
        desktopVersion={desktopUpdateState?.currentVersion || resolvedAppVersion}
        updateBadgeStatus={updateBadgeStatus}
        onOpenUpdates={handleOpenUpdaterModal}
        onOpenUpdateHistory={handleOpenUpdateHistoryModal}
        unreadNotificationsCount={unreadNotificationsCount}
        isNotificationCenterOpen={isNotificationCenterOpen}
        onOpenNotifications={handleToggleNotificationCenter}
        hardwareSnapshot={hardwareSnapshot}
        language={launcherSettings.language}
        showOverlayNav={showOverlayNav}
        isDesktopApp={isDesktopApp}
        runtimePlatform={runtimePlatform}
        isMaximized={isMaximized}
        onMinimizeWindow={handleMinimizeWindow}
        onToggleMaximizeWindow={handleToggleMaximizeWindow}
        onCloseWindow={handleCloseWindow}
      />

      <Navbar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onOpenSpinWheel={handleOpenSpinWheel}
        activeTheme={activeTheme}
        activeOsTheme={activeOsTheme}
        customThemeEnabled={launcherSettings.customTheme.enabled}
        compactNavbar={launcherSettings.compactNavbar}
        language={launcherSettings.language}
        activeDownloadsCount={activeDownloadsCount}
        showOverlayNav={showOverlayNav}
      />

      {catalog.maintenance.some(
        (m) => (m.rawFields.active || '').toLowerCase() === 'yes' || m.rawFields.active === 'true'
      ) && (
        <div className="bg-amber-500/15 border-b border-amber-500/35 px-4 py-2 text-[12.5px] text-amber-900 dark:text-[#fde68a] flex items-center justify-center gap-2 shrink-0">
          <WarningCircle className="w-4 h-4 shrink-0" />
          <span>{catalog.maintenance[0]?.description || catalog.maintenance[0]?.name}</span>
        </div>
      )}

      {isDesktopApp &&
        onboardingPhase === 'completed' &&
        componentSnapshot.migration.shouldShowBanner &&
        dismissedMigrationVersion !== (resolvedAppVersion || 'upgraded') && (
          <div className="bg-[var(--sa-accent-soft)] border-b border-[var(--sa-accent)]/30 px-4 py-2.5 text-[12.5px] text-[var(--sa-text-primary)] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <Info className="w-4 h-4 text-[var(--sa-accent)] shrink-0 mt-0.5 sm:mt-0" />
              <div className="min-w-0 text-start">
                <span className="font-semibold me-2">{t.onboarding.migrationBannerTitle}</span>
                <span className="text-[var(--sa-text-secondary)]">
                  {t.onboarding.migrationBannerDesc}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleReplayOnboarding}
                className="px-3 py-1 rounded-[var(--sa-btn-radius)] bg-[var(--sa-accent)] text-[var(--sa-accent-fg)] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.onboarding.migrationReviewBtn}
              </button>
              <button
                type="button"
                onClick={handleDismissMigrationBanner}
                className="px-2.5 py-1 rounded-[var(--sa-btn-radius)] border border-[var(--sa-border-subtle)] text-xs font-medium text-[var(--sa-text-secondary)] hover:text-[var(--sa-text-primary)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.onboarding.migrationDismissBtn}
              </button>
            </div>
          </div>
        )}

      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {activeSection === 'store' && (
          <StoreView
            catalog={catalog}
            isCatalogLoading={isCatalogHydrating}
            favorites={favorites}
            systemSpecs={effectiveSystemSpecs}
            canRunItEnabled={launcherSettings.enableCanRunIt}
            isRefreshingSpecs={isRefreshingSpecs}
            language={launcherSettings.language}
            onRefreshSpecs={handleRefreshSystemSpecs}
            onToggleFavorite={handleToggleFavorite}
            onSelectGame={handleOpenGame}
            onBrowseLatestInLibrary={handleBrowseLatestInLibrary}
            onOpenStudiosPage={handleOpenStudiosPage}
          />
        )}

        <Suspense fallback={<ViewLoadingSpinner />}>
          {activeSection === 'library' && (
            <>
              <LibrarySidebar
                activeSectionTab={libraryTab}
                onSelectSectionTab={handleSelectLibraryTab}
                sectionCounts={sectionCounts}
                games={filteredGames}
                selectedGameId={selectedGame?.id || null}
                genreFilter={genreFilter}
                onGenreFilterChange={setGenreFilter}
                availableGenres={availableGenres}
                favorites={favorites}
                language={launcherSettings.language}
                onSelectGame={handleSelectGameOverview}
              />
              <LibraryView
                activeSectionTab={libraryTab}
                games={filteredGames}
                totalCount={activeSectionItems.length}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                sortBy={sortBy}
                onSortChange={setSortBy}
                genreFilter={genreFilter}
                onGenreFilterChange={setGenreFilter}
                canRunFilter={canRunFilter}
                onCanRunFilterChange={
                  launcherSettings.enableCanRunIt ? setCanRunFilter : undefined
                }
                canRunItEnabled={launcherSettings.enableCanRunIt}
                onClearAllFilters={handleClearAllLibraryFilters}
                availableGenres={availableGenres}
                favorites={favorites}
                systemSpecs={effectiveSystemSpecs}
                language={launcherSettings.language}
                onToggleFavorite={handleToggleFavorite}
                onSelectGame={handleSelectGameOverview}
                studios={catalog.profil}
                onSelectStudio={handleSelectGameOverview}
              />
            </>
          )}

          {activeSection === 'studios' && (
            <StudiosView
              studios={catalog.profil}
              language={launcherSettings.language}
              onSelectStudio={handleSelectGameOverview}
              onBackHome={handleBackHome}
            />
          )}

          {activeSection === 'deals' && (
            <GameDealsView
              language={launcherSettings.language}
              activeTheme={activeTheme}
              onOpenExternal={handleOpenExternalUrl}
              onNotify={notify}
            />
          )}

          {activeSection === 'extras' && (
            <ExtrasView
              catalog={catalog}
              hasLiveUrl={Boolean(gasUrl)}
              language={launcherSettings.language}
              onSelectItem={handleSelectGameOverview}
            />
          )}

          {activeSection === 'requests' && (
            <RequestsView
              gasUrl={gasUrl}
              language={launcherSettings.language}
              activeTheme={activeTheme}
              lightMode={launcherSettings.lightMode}
              onNotify={notify}
            />
          )}

          {activeSection === 'downloads' && (
            <DownloadsView
              snapshot={downloadSnapshot}
              historyRecords={downloadHistory}
              isDesktopApp={Boolean(downloadsBridge)}
              freeSpaceGB={systemSpecs.freeSpaceGB ?? null}
              totalSpaceGB={systemSpecs.totalSpaceGB ?? null}
              spaceDrive={systemSpecs.spaceDrive ?? null}
              diskDrives={
                Array.isArray(systemSpecs.diskDrives) && systemSpecs.diskDrives.length > 0
                  ? systemSpecs.diskDrives
                  : hardwareSnapshot?.storage
                      ?.filter(
                        (d): d is typeof d & { freeBytes: number; totalBytes: number } =>
                          typeof d.freeBytes === 'number' &&
                          typeof d.totalBytes === 'number' &&
                          d.totalBytes > 0
                      )
                      .map((d) => {
                        const rawLabel =
                          (d.mount || d.name || d.id || 'Disk').replace(/[\\/]+$/, '') || '/';
                        return {
                          id: rawLabel,
                          label: rawLabel,
                          mount: d.mount || rawLabel,
                          freeSpaceGB: Number(
                            (Math.max(0, d.freeBytes) / 1024 ** 3).toFixed(1)
                          ),
                          totalSpaceGB: Math.max(1, Math.round(d.totalBytes / 1024 ** 3)),
                          isDownloadDrive:
                            Boolean(systemSpecs.spaceDrive) &&
                            rawLabel.toUpperCase() ===
                              systemSpecs.spaceDrive!.replace(/[\\/]+$/, '').toUpperCase(),
                        } satisfies DiskDriveSpaceInfo;
                      })
              }
              language={launcherSettings.language}
              reduceVisualEffects={effectivePerformance.reduceVisualEffects}
              onStartDownload={handleStartDownloadPayload}
              onAddTorrentFile={handleAddTorrentFile}
              onPauseDownload={handlePauseDownload}
              onResumeDownload={handleResumeDownload}
              onCancelDownload={handleCancelDownload}
              onRetryDownload={handleRetryDownload}
              onRemoveDownload={handleRemoveDownload}
              onClearCompleted={handleClearCompletedDownloads}
              onRemoveHistoryItems={handleRemoveHistoryItems}
              onClearHistory={handleClearDownloadHistory}
              onOpenHistoryFile={handleOpenHistoryFile}
              onOpenHistoryFolder={handleOpenHistoryFolder}
              onChooseFolder={handleChooseDownloadFolder}
              onOpenFolder={handleOpenDownloadFolder}
              onOpenFile={handleOpenDownloadedFile}
              onOpenExternal={handleOpenExternalUrl}
              onOpenTorrentSettings={handleOpenTorrentSettings}
              onOpenQbitSetupWizard={handleOpenQbitSetupWizard}
              onReconnectTorrent={handleReconnectTorrent}
              onStartQbitBackground={handleStartQbitBackground}
              onQuitQbit={handleQuitQbit}
              onApplyDetectedPort={handleApplyDetectedTorrentPort}
              onEnsureTorrentConnected={handleEnsureTorrentConnected}
            />
          )}

          {activeSection === 'hardware' && (
            <HardwareMonitorView
              isDesktopApp={isDesktopApp}
              language={launcherSettings.language}
              snapshot={hardwareSnapshot}
              effectivePerformance={effectivePerformance}
              onOpenOverlay={showOverlayNav ? () => setActiveSection('overlay') : undefined}
            />
          )}

          {showOverlayNav && activeSection === 'overlay' && (
            <PerformanceOverlayView
              isDesktopApp={isDesktopApp}
              language={launcherSettings.language}
              hardwareSnapshot={hardwareSnapshot}
              runtimeState={overlayRuntimeState}
              onUpdateRuntimeState={setOverlayRuntimeState}
              onSyncStartWithOs={handleToggleStartWithComputer}
              onOpenHardwareMonitor={() => setActiveSection('hardware')}
              onNotify={notify}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              settings={launcherSettings}
              isDesktopApp={isDesktopApp}
              desktopVersion={desktopUpdateState?.currentVersion || resolvedAppVersion}
              isUpdatingAutoLaunch={isUpdatingAutoLaunch}
              downloadFolder={downloadSnapshot.downloadFolder}
              torrentConfig={downloadSnapshot.torrentConfig}
              torrentConnected={downloadSnapshot.torrentConnected}
              torrentVersion={downloadSnapshot.torrentVersion}
              torrentWebApiVersion={downloadSnapshot.torrentWebApiVersion}
              torrentError={downloadSnapshot.torrentError}
              torrentConnectionState={downloadSnapshot.torrentConnectionState}
              torrentConnectionDetail={downloadSnapshot.torrentConnectionDetail}
              qbitLifecyclePrefs={downloadSnapshot.qbitLifecyclePrefs}
              onChangeLanguage={handleChangeLanguage}
              onToggleStartWithComputer={handleToggleStartWithComputer}
              onChangeCloseBehavior={handleChangeCloseBehavior}
              onExitApplication={handleExitApplication}
              onToggleEnableCanRunIt={handleToggleEnableCanRunIt}
              onToggleDownloadNotifications={handleToggleDownloadNotifications}
              onToggleCompactNavbar={handleToggleCompactNavbar}
              onToggleCustomCursor={handleToggleCustomCursor}
              onToggleLightMode={handleToggleLightMode}
              onToggleAlwaysPs5Theme={handleToggleAlwaysPs5Theme}
              onToggleAlwaysXboxTheme={handleToggleAlwaysXboxTheme}
              activeOsTheme={activeOsTheme}
              runtimePlatform={runtimePlatform}
              systemPrefersDark={systemPrefersDark}
              onChangeOsThemePreference={handleChangeOsThemePreference}
              onChangeAppearanceMode={handleChangeAppearanceMode}
              onChangeAnimationMode={handleChangeAnimationMode}
              onRestoreDefaultThemes={handleRestoreDefaultThemes}
              onUpdateCustomTheme={handleUpdateCustomTheme}
              onResetCustomTheme={handleResetCustomTheme}
              onToggleAmbientMusic={handleToggleAmbientMusic}
              onToggleUiClickSounds={handleToggleUiClickSounds}
              onChangeSoundVolume={handleChangeSoundVolume}
              onPreviewSoundVolume={handlePreviewSoundVolume}
              onResetDefaults={handleResetLauncherSettings}
              onChooseDownloadFolder={handleChooseDownloadFolder}
              onOpenDownloadFolder={() => handleOpenDownloadFolder()}
              onOpenExternal={handleOpenExternalUrl}
              onDetectTorrentClient={handleDetectTorrentClient}
              onSaveTorrentConfig={handleSaveTorrentConfig}
              onTestTorrentConnection={handleTestTorrentConnection}
              onReconnectTorrent={handleReconnectTorrent}
              onStartQbitBackground={handleStartQbitBackground}
              onQuitQbit={handleQuitQbit}
              onApplyDetectedPort={handleApplyDetectedTorrentPort}
              onSaveQbitLifecyclePrefs={handleSaveQbitLifecyclePrefs}
              downloadLimits={downloadSnapshot.downloadLimits}
              queueStats={downloadSnapshot.queueStats}
              onSaveDownloadLimits={handleSaveDownloadLimits}
              onRestoreDefaultDownloadLimits={handleRestoreDefaultDownloadLimits}
              qbitSetupState={qbitSetupState}
              onOpenQbitSetupWizard={handleOpenQbitSetupWizard}
              componentSnapshot={componentSnapshot}
              isCheckingAllComponents={isCheckingAllComponents}
              onCheckAllComponents={handleCheckAllComponents}
              onCheckComponent={handleCheckComponent}
              onInstallComponent={handleInstallOrUpdateComponent}
              onRepairComponent={handleRepairComponent}
              onVerifyComponent={handleVerifyComponent}
              onCancelComponent={handleCancelComponent}
              onOpenComponentOfficial={handleOpenComponentOfficial}
              onOpenUpdateHistory={() => setIsUpdateHistoryOpen(true)}
              onOpenNotifications={() => setIsNotificationCenterOpen(true)}
              onReplayOnboarding={isDesktopApp ? undefined : handleReplayOnboarding}
              effectivePerformance={effectivePerformance}
              onChangePerformanceMode={handleChangePerformanceMode}
              onUpdatePerformanceAdvanced={handleUpdatePerformanceAdvanced}
              systemSpecs={effectiveSystemSpecs}
              isRefreshingSpecs={isRefreshingSpecs}
              onRefreshSpecs={handleRefreshSystemSpecs}
              onSaveCustomSpecs={handleSaveCustomSystemSpecs}
              onResetCustomSpecs={handleResetSystemSpecs}
              desktopUpdateState={desktopUpdateState}
              onOpenUpdater={() => setIsUpdaterModalOpen(true)}
              onCheckForUpdates={handleCheckForUpdates}
              onOpenSpinWheel={handleOpenSpinWheel}
              onOpenHypervisorGuide={() => setIsHypervisorGuideOpen(true)}
              onNavigateSection={setActiveSection}
              onNotify={notify}
              focusToolRequest={settingsFocusToolRequest}
              onReloadApp={triggerDesktopReload}
            />
          )}
        </Suspense>
      </main>

      <Suspense fallback={null}>
        {selectedStudio && (
          <StudioDetailModal
            studio={selectedStudio}
            catalog={catalog}
            favorites={favorites}
            language={launcherSettings.language}
            disableEscape={Boolean(selectedGame)}
            onToggleFavorite={handleToggleFavorite}
            onSelectItem={(item) => handleOpenGame(item, 'overview')}
            onClose={() => setSelectedStudio(null)}
          />
        )}

        {selectedGame && (
          <GameDetailModal
            game={selectedGame}
            catalog={catalog}
            initialViewMode={modalViewMode}
            favorites={favorites}
            systemSpecs={effectiveSystemSpecs}
            canRunItEnabled={launcherSettings.enableCanRunIt}
            isRefreshingSpecs={isRefreshingSpecs}
            isDesktopApp={Boolean(downloadsBridge)}
            language={launcherSettings.language}
            downloadTasks={downloadSnapshot.tasks}
            onStartDownload={handleStartMirrorDownload}
            onPauseDownload={handlePauseDownload}
            onResumeDownload={handleResumeDownload}
            onCancelDownload={handleCancelDownload}
            onOpenDownloadFolder={handleOpenDownloadFolder}
            onOpenDownloadsTab={() => setActiveSection('downloads')}
            onRefreshSpecs={handleRefreshSystemSpecs}
            onSaveCustomSpecs={handleSaveCustomSystemSpecs}
            onResetCustomSpecs={handleResetSystemSpecs}
            onToggleFavorite={handleToggleFavorite}
            onJumpToItem={(item) => handleOpenGame(item, 'overview')}
            onSelectStudio={(studio) => {
              handleCloseGame();
              setSelectedStudio(studio);
            }}
            celebrateWinKey={celebrateWinKey}
            onClose={handleCloseGame}
          />
        )}

        {shouldMountUpdaterModal && (
          <DesktopUpdaterModal
            isOpen={isUpdaterModalOpen}
            isDesktopApp={Boolean(updaterBridge)}
            activeTheme={activeTheme}
            language={launcherSettings.language}
            state={desktopUpdateState}
            fetchedReleaseNotes={fetchedUpdateReleaseNotes}
            onClose={() => setIsUpdaterModalOpen(false)}
            onCheckForUpdates={handleCheckForUpdates}
            onDownloadUpdate={handleDownloadUpdate}
            onInstallAndRestart={handleInstallAndRestart}
            onPostponeUpdate={handlePostponeUpdate}
            onOpenModal={() => setIsUpdaterModalOpen(true)}
            onOpenUpdateHistory={() => setIsUpdateHistoryOpen(true)}
          />
        )}

        {isUpdateHistoryOpen && (
          <UpdateHistoryModal
            isOpen={isUpdateHistoryOpen}
            activeTheme={activeTheme}
            language={launcherSettings.language}
            currentVersion={desktopUpdateState?.currentVersion || resolvedAppVersion}
            isDevMode={!isPackagedBuild || import.meta.env.DEV}
            isJustUpdated={isJustUpdatedOpen}
            justUpdatedFromVersion={justUpdatedFromVersion}
            availableUpdateVersion={
              desktopUpdateState &&
              (desktopUpdateState.status === 'available' ||
                desktopUpdateState.status === 'downloading' ||
                desktopUpdateState.status === 'downloaded')
                ? desktopUpdateState.availableVersion || null
                : null
            }
            updaterBridge={updaterBridge}
            onClose={() => {
              setIsUpdateHistoryOpen(false);
              setIsJustUpdatedOpen(false);
            }}
            onCheckForUpdates={() => {
              setIsUpdateHistoryOpen(false);
              setIsJustUpdatedOpen(false);
              setIsUpdaterModalOpen(true);
              handleCheckForUpdates();
            }}
          />
        )}

        {isSpinWheelOpen && (
          <SpinWheelModal
            isOpen={isSpinWheelOpen}
            catalog={catalog}
            activeTheme={activeTheme}
            language={launcherSettings.language}
            enableSounds={
              soundEnabled && launcherSettings.uiClickSoundsEnabled && hasSoundVolume
            }
            onSelectGame={(game) =>
              handleOpenGame(game, 'overview', { celebrateWin: true })
            }
            onClose={() => setIsSpinWheelOpen(false)}
          />
        )}

        {isQbitSetupModalOpen && (
          <QbitSetupWizardModal
            isOpen={isQbitSetupModalOpen}
            isDesktopApp={Boolean(qbitSetupBridge || downloadsBridge)}
            language={launcherSettings.language}
            setupState={qbitSetupState}
            torrentConfig={downloadSnapshot.torrentConfig}
            torrentConnected={downloadSnapshot.torrentConnected}
            onClose={() => setIsQbitSetupModalOpen(false)}
            onDismissFirstLaunch={handleDismissQbitSetup}
            onRecheck={handleRecheckQbitSetup}
            onStartInstall={handleStartQbitInstall}
            onStopClient={handleStopQbitSetupClient}
            onLaunchClient={handleLaunchQbitClient}
            onOpenOfficialDownload={handleOpenOfficialQbitDownload}
            onGeneratePassword={handleGenerateQbitPassword}
            onSaveAndVerifyWebUi={handleSaveAndVerifyQbitWebUi}
            onOpenSettings={handleOpenTorrentSettings}
          />
        )}

        {isHypervisorGuideOpen && (
          <HypervisorGuideModal
            isOpen={isHypervisorGuideOpen}
            onClose={() => setIsHypervisorGuideOpen(false)}
          />
        )}
      </Suspense>

      {isNotificationCenterOpen && (
        <NotificationCenterDrawer
          isOpen={isNotificationCenterOpen}
          activeTheme={activeTheme}
          language={launcherSettings.language}
          feed={notificationFeed}
          readIds={readNotificationIds}
          downloadAlerts={downloadAlerts}
          isDesktopApp={isDesktopApp}
          isLiveDataReady={isLiveNotificationDataReady}
          isSyncing={isSyncingCatalog}
          onSyncNow={gasUrl ? handleManualNotificationSync : undefined}
          onClose={() => setIsNotificationCenterOpen(false)}
          onMarkRead={handleMarkNotificationRead}
          onMarkAllRead={handleMarkAllNotificationsRead}
          onOpenGame={(item) => handleOpenGame(item, 'overview')}
          onOpenNewsSection={() => setActiveSection('extras')}
          onMarkDownloadAlertRead={handleMarkDownloadAlertRead}
          onDismissDownloadAlert={handleDismissDownloadAlert}
          onClearDownloadAlerts={handleClearDownloadAlerts}
          onOpenDownloadFile={handleOpenDownloadedFile}
          onOpenDownloadFolder={handleOpenDownloadFolder}
          onOpenDownloadsView={() => setActiveSection('downloads')}
          onOpenTorrentSettings={handleOpenTorrentSettings}
        />
      )}

      {/* Persistent Offline Mode / Auto-hiding Online Mode Badge */}
      {connectivityBadge !== 'hidden' && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-3.5 start-3.5 sm:bottom-4 sm:start-4 z-[85] pointer-events-none select-none"
        >
          {connectivityBadge === 'offline' ? (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[var(--sa-btn-radius)] bg-[#7f1d1d]/95 border border-[#ef4444]/60 shadow-[0_10px_28px_rgba(0,0,0,0.45)] text-xs font-semibold text-[#fecaca] backdrop-blur-md">
              <WifiSlash className="w-4 h-4 text-[#f87171] shrink-0" />
              <span>{t.topbar.offlineMode}</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-[var(--sa-btn-radius)] bg-[#064e3b]/95 border border-[#10b981]/60 shadow-[0_10px_28px_rgba(0,0,0,0.45)] text-xs font-semibold text-[#a7f3d0] backdrop-blur-md">
              <WifiHigh className="w-4 h-4 text-[#34d399] shrink-0" />
              <span>{t.topbar.onlineMode}</span>
            </div>
          )}
        </div>
      )}

      {/* Non-blocking Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 end-4 z-[70] flex flex-col gap-2 max-w-xs pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto px-3.5 py-2.5 rounded-[var(--sa-card-inner-radius)] bg-[var(--sa-bg-surface-solid)] border border-[var(--sa-border-subtle)] shadow-xl flex items-center gap-2.5 text-[12.5px] text-[var(--sa-text-primary)]"
            >
              {toast.type === 'success' && (
                <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-[#34d399] shrink-0" />
              )}
              {toast.type === 'error' && (
                <WarningCircle className="w-4 h-4 text-rose-600 dark:text-[#f87171] shrink-0" />
              )}
              {toast.type === 'info' && (
                <Info className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
              )}
              <span>{toast.message}</span>
            </div>
          ))}
        </div>
      )}
      <CustomCursorOverlay
        enabled={launcherSettings.customCursorEnabled}
        activeTheme={activeTheme}
        activeOsTheme={activeOsTheme}
        customAccent={customCursorAccent}
      />
      {bootLoaderNode}
    </div>
  );
}
