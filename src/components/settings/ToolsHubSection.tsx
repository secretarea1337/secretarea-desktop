import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowSquareOut,
  ArrowsClockwise,
  CaretDown,
  CaretUp,
  CheckCircle,
  CloudArrowDown,
  DownloadSimple,
  FloppyDisk,
  Info,
  Key,
  Laptop,
  LockKey,
  Magnet,
  MagnifyingGlass,
  Play,
  PlugsConnected,
  Power,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  SpinnerGap,
  Trash,
  WarningCircle,
  Wrench,
  XCircle,
} from '@phosphor-icons/react';
import type {
  ComponentId,
  ComponentManagerSnapshot,
  DownloadManagerSnapshot,
  PrimarySection,
  QbitConnectionDetail,
  QbitConnectionState,
  QbitLifecyclePreferences,
  QbitSetupState,
  TorrentConnectionTestResult,
  TorrentDetectionResult,
  TorrentIntegrationConfig,
} from '../../types';
import type { SystemHardwareSpecs } from '../../services/systemSpecs';
import type { AppLanguage } from '../../services/launcherSettings';
import type { DesktopUpdateState } from '../../services/desktopUpdater';
import type { DealsCredentialsStatus, OptionalCredentialProviderId } from '../../deals/types';
import { getTranslations } from '../../i18n/translations';
import {
  DEFAULT_QBIT_LIFECYCLE_PREFS,
  DEFAULT_TORRENT_CONFIG,
  isLoopbackHost,
} from '../../services/downloadManager';
import {
  clearDealsMemoryCache,
  getDealsCredentialStatus,
  getDesktopDealsBridge,
  removeDealsProviderCredential,
  saveDealsProviderCredential,
} from '../../deals/httpClient';
import { ToggleSwitch } from './SettingsUiPrimitives';

export type ToolsHubFilter = 'all' | 'hardware' | 'downloads' | 'deals';

export interface ToolsHubSectionProps {
  language: AppLanguage;
  isDesktopApp: boolean;
  searchQuery?: string;
  currentVersion: string;
  enableCanRunIt: boolean;
  onToggleEnableCanRunIt: (enabled: boolean) => void;
  systemSpecs?: SystemHardwareSpecs;
  isRefreshingSpecs?: boolean;
  onRefreshSpecs?: () => Promise<void> | void;
  onSaveCustomSpecs?: (next: SystemHardwareSpecs) => void;
  onResetCustomSpecs?: () => Promise<void> | void;
  torrentConfig?: TorrentIntegrationConfig;
  torrentConnected?: boolean;
  torrentVersion?: string | null;
  torrentWebApiVersion?: string | null;
  torrentError?: string | null;
  torrentConnectionState?: QbitConnectionState;
  torrentConnectionDetail?: QbitConnectionDetail;
  qbitLifecyclePrefs?: QbitLifecyclePreferences;
  onDetectTorrentClient?: () => Promise<TorrentDetectionResult | null>;
  onSaveTorrentConfig?: (
    cfg: Partial<TorrentIntegrationConfig>
  ) => Promise<DownloadManagerSnapshot | void | null>;
  onTestTorrentConnection?: (
    cfg?: Partial<TorrentIntegrationConfig>
  ) => Promise<TorrentConnectionTestResult | null>;
  onReconnectTorrent?: () => Promise<void>;
  onStartQbitBackground?: () => Promise<void>;
  onQuitQbit?: () => Promise<void>;
  onApplyDetectedPort?: (port: number) => Promise<void>;
  onSaveQbitLifecyclePrefs?: (prefs: Partial<QbitLifecyclePreferences>) => Promise<void>;
  qbitSetupState?: QbitSetupState;
  onOpenQbitSetupWizard?: () => void;
  componentSnapshot?: ComponentManagerSnapshot;
  isCheckingAllComponents?: boolean;
  onCheckAllComponents?: () => Promise<void> | void;
  onCheckComponent?: (id: ComponentId, opts?: { force?: boolean }) => Promise<void> | void;
  onInstallComponent?: (
    id: ComponentId,
    userConfirmed: boolean,
    mode?: 'auto' | 'install' | 'update' | 'repair' | 'reinstall'
  ) => Promise<void> | void;
  onRepairComponent?: (id: ComponentId, userConfirmed: boolean) => Promise<void> | void;
  onVerifyComponent?: (id: ComponentId) => Promise<void> | void;
  onCancelComponent?: (id: ComponentId) => Promise<void> | void;
  onOpenComponentOfficial?: (id: ComponentId) => void;
  desktopUpdateState?: DesktopUpdateState | null;
  onOpenUpdater?: () => void;
  onCheckForUpdates?: () => void;
  onOpenUpdateHistory?: () => void;
  onOpenNotifications?: () => void;
  onReplayOnboarding?: () => void;
  onOpenSpinWheel?: () => void;
  onOpenHypervisorGuide?: () => void;
  onNavigateSection?: (section: PrimarySection) => void;
  onOpenExternal?: (url: string) => void;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
  expandedToolId?: string | null;
  onChangeExpandedTool?: (toolId: string | null) => void;
}

const OPTIONAL_PROVIDER_DOCS: Array<{
  id: OptionalCredentialProviderId;
  title: string;
  tierNote: string;
  placeholder: string;
}> = [
  {
    id: 'steam_index',
    title: 'Steam Index API (steamidx.com)',
    tierNote: 'Free tier: 1,440 req/day · Deep Steam price history & achievement labels',
    placeholder: 'sidx_...',
  },
  {
    id: 'metacritic_apish',
    title: 'API.SH Metacritic API (api.sh)',
    tierNote: 'Free tier: 1,000 credits/mo · Full Metacritic Metascore & User Score cards',
    placeholder: 'x-api-key...',
  },
  {
    id: 'opencritic_rapidapi',
    title: 'OpenCritic API (RapidAPI)',
    tierNote: 'RapidAPI subscription key · OpenCritic Top Critic & Recommend %',
    placeholder: 'RapidAPI X-RapidAPI-Key...',
  },
];

const FREE_ACTIVE_APIS = [
  'Steam Web API (Concurrent Charts, Achievements, News & AppDetails)',
  'SteamData (Top 100 Live Counts, 24h Movers & Update Impact)',
  'The Game Census (Health Tiers, 400-day CCU & Review Velocity)',
  'CheapShark (PC Store Price Comparisons & All-Time Low)',
  'GamerPower · Epic Games Store · FreeToGame (Free Games & Giveaways)',
  'ExchangeRate-API & Frankfurter FX (Live Multi-Currency FX)',
];

type ToolId =
  | 'qbittorrent'
  | 'aria2'
  | 'canrunit'
  | 'deals_api';

export function ToolsHubSection({
  language,
  isDesktopApp,
  searchQuery = '',
  currentVersion,
  enableCanRunIt,
  onToggleEnableCanRunIt,
  systemSpecs,
  isRefreshingSpecs = false,
  onRefreshSpecs,
  onSaveCustomSpecs,
  onResetCustomSpecs,
  torrentConfig = DEFAULT_TORRENT_CONFIG,
  torrentConnected = false,
  torrentVersion = null,
  torrentWebApiVersion = null,
  torrentError = null,
  torrentConnectionState,
  torrentConnectionDetail,
  qbitLifecyclePrefs = DEFAULT_QBIT_LIFECYCLE_PREFS,
  onDetectTorrentClient,
  onSaveTorrentConfig,
  onTestTorrentConnection,
  onReconnectTorrent,
  onStartQbitBackground,
  onQuitQbit,
  onApplyDetectedPort,
  onSaveQbitLifecyclePrefs,
  qbitSetupState,
  onOpenQbitSetupWizard,
  componentSnapshot,
  isCheckingAllComponents = false,
  onCheckAllComponents,
  onCheckComponent,
  onInstallComponent,
  onRepairComponent,
  onVerifyComponent,
  onCancelComponent,
  onOpenComponentOfficial,
  desktopUpdateState: _desktopUpdateState,
  onOpenUpdater: _onOpenUpdater,
  onCheckForUpdates: _onCheckForUpdates,
  onOpenUpdateHistory: _onOpenUpdateHistory,
  onOpenNotifications: _onOpenNotifications,
  onReplayOnboarding,
  onOpenSpinWheel: _onOpenSpinWheel,
  onOpenHypervisorGuide: _onOpenHypervisorGuide,
  onNavigateSection,
  onOpenExternal,
  onNotify,
  expandedToolId: controlledExpandedId,
  onChangeExpandedTool,
}: ToolsHubSectionProps) {
  const tr = getTranslations(language);
  const t = tr.settings;
  const to = tr.onboarding;
  const td = tr.downloads;
  const th = tr.settingsHub;
  const tq = tr.qbitSetup;
  const thw = tr.hardware;

  const [filter, setFilter] = useState<ToolsHubFilter>('all');
  const [internalExpanded, setInternalExpanded] = useState<string | null>(null);
  const activeExpanded =
    controlledExpandedId !== undefined ? controlledExpandedId : internalExpanded;

  const setExpanded = (id: string | null) => {
    if (onChangeExpandedTool) {
      onChangeExpandedTool(id);
    } else {
      setInternalExpanded(id);
    }
  };

  // --- qBittorrent state ---
  const [draftTorrent, setDraftTorrent] = useState<TorrentIntegrationConfig>(torrentConfig);
  const [isDetectingTorrent, setIsDetectingTorrent] = useState(false);
  const [isTestingTorrent, setIsTestingTorrent] = useState(false);
  const [isSavingTorrent, setIsSavingTorrent] = useState(false);
  const [clearSavedPassword, setClearSavedPassword] = useState(false);
  const [clearSavedApiKey, setClearSavedApiKey] = useState(false);
  const [detectionResult, setDetectionResult] = useState<TorrentDetectionResult | null>(null);
  const [testResult, setTestResult] = useState<TorrentConnectionTestResult | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);
  const [showTorrentGuide, setShowTorrentGuide] = useState(!torrentConnected);
  const [isCheckingAria2, setIsCheckingAria2] = useState(false);
  const saveAttemptSeqRef = useRef(0);

  const handleCheckAria2Status = async () => {
    if (isCheckingAria2 || !onCheckComponent) return;
    console.info('[aria2][ui] Settings Hub Check Status clicked');
    setIsCheckingAria2(true);
    try {
      await onCheckComponent('aria2', { force: true });
    } finally {
      setIsCheckingAria2(false);
    }
  };

  const markTorrentDraftEdited = () => {
    saveAttemptSeqRef.current += 1;
    setIsSavingTorrent(false);
    setTestResult((prev) => (prev && !prev.ok ? null : prev));
  };

  useEffect(() => {
    setDraftTorrent((prev) => ({
      ...torrentConfig,
      password: prev.password,
      apiKey: prev.apiKey || '',
    }));
  }, [
    torrentConfig.enabled,
    torrentConfig.host,
    torrentConfig.port,
    torrentConfig.username,
    torrentConfig.hasSavedPassword,
    torrentConfig.hasSavedApiKey,
  ]);

  const handleAutoDetectTorrent = async () => {
    markTorrentDraftEdited();
    setIsDetectingTorrent(true);
    setTestResult(null);
    setHostError(null);
    try {
      if (!isDesktopApp || !onDetectTorrentClient) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        setTestResult({
          ok: false,
          message: t.torrentTestingWebPreviewMsg,
          hint: t.torrentTestingWebPreviewHint,
        });
        return;
      }
      const detected = await onDetectTorrentClient();
      setDetectionResult(detected);
      if (detected) {
        setDraftTorrent((prev) => ({
          ...prev,
          enabled: detected.installed ? true : prev.enabled,
          host: detected.recommendedHost || '127.0.0.1',
          port: detected.recommendedPort || prev.port || 8080,
        }));
      }
    } finally {
      setIsDetectingTorrent(false);
    }
  };

  const handleTestTorrent = async () => {
    if (!isLoopbackHost(draftTorrent.host)) {
      setHostError(t.torrentLoopbackError);
      return;
    }
    setHostError(null);
    setIsTestingTorrent(true);
    try {
      if (!isDesktopApp || !onTestTorrentConnection) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        setTestResult({
          ok: false,
          message: t.torrentTestingWebPreviewMsg,
          hint: t.torrentTestingWebPreviewHint,
        });
        return;
      }
      const result = await onTestTorrentConnection(draftTorrent);
      setTestResult(
        result || {
          ok: false,
          message: t.torrentStatusDisconnected,
        }
      );
    } finally {
      setIsTestingTorrent(false);
    }
  };

  const handleSaveTorrent = async () => {
    if (!onSaveTorrentConfig) return;
    if (!isLoopbackHost(draftTorrent.host)) {
      setHostError(t.torrentLoopbackError);
      return;
    }
    const seq = ++saveAttemptSeqRef.current;
    setHostError(null);
    setTestResult(null);
    setIsSavingTorrent(true);
    try {
      const payload: Partial<TorrentIntegrationConfig> = {
        ...draftTorrent,
        clearPassword: clearSavedPassword || undefined,
        clearApiKey: clearSavedApiKey || undefined,
      };
      const savedSnap = await onSaveTorrentConfig(payload);
      if (saveAttemptSeqRef.current !== seq) return;
      if (!savedSnap || savedSnap.torrentConnected || !savedSnap.torrentConfig.enabled) {
        setDraftTorrent((prev) => ({ ...prev, password: '', apiKey: '' }));
        setClearSavedPassword(false);
        setClearSavedApiKey(false);
      } else {
        setClearSavedPassword(false);
        setClearSavedApiKey(false);
      }
    } finally {
      if (saveAttemptSeqRef.current === seq) {
        setIsSavingTorrent(false);
      }
    }
  };

  const handleToggleTorrentEnabled = async (nextEnabled: boolean) => {
    const safeHost = isLoopbackHost(draftTorrent.host) ? draftTorrent.host.trim() : '127.0.0.1';
    const nextCfg = { ...draftTorrent, host: safeHost, enabled: nextEnabled };
    setHostError(null);
    setDraftTorrent(nextCfg);
    if (onSaveTorrentConfig) {
      await onSaveTorrentConfig(nextCfg);
    }
  };

  const isVerifiedTorrentConnected =
    isDesktopApp &&
    !isTestingTorrent &&
    (testResult?.ok === true || (torrentConnected && testResult?.ok !== false));

  const effectiveTorrentVersion = testResult?.ok
    ? testResult.version || torrentVersion
    : torrentVersion;
  const effectiveTorrentWebApiVersion = testResult?.ok
    ? testResult.webApiVersion || torrentWebApiVersion
    : torrentWebApiVersion;

  // --- Deals API Credentials state ---
  const isElectronDeals = Boolean(getDesktopDealsBridge());
  const [dealsCredStatus, setDealsCredStatus] = useState<DealsCredentialsStatus | null>(null);
  const [dealsKeyInputs, setDealsKeyInputs] = useState<Record<OptionalCredentialProviderId, string>>({
    steam_index: '',
    metacritic_apish: '',
    opencritic_rapidapi: '',
  });
  const [dealsBusyId, setDealsBusyId] = useState<OptionalCredentialProviderId | null>(null);
  const [dealsFeedback, setDealsFeedback] = useState<string | null>(null);

  useEffect(() => {
    void getDealsCredentialStatus().then(setDealsCredStatus);
  }, []);

  const configuredOptionalKeysCount = useMemo(() => {
    if (!dealsCredStatus?.providers) return 0;
    return Object.values(dealsCredStatus.providers).filter((p) => p?.configured).length;
  }, [dealsCredStatus]);

  const handleSaveDealsKey = async (providerId: OptionalCredentialProviderId) => {
    const val = dealsKeyInputs[providerId].trim();
    if (!val) return;
    setDealsBusyId(providerId);
    setDealsFeedback(null);
    try {
      const res = await saveDealsProviderCredential(providerId, val);
      if (res.status) setDealsCredStatus(res.status);
      if (!res.ok) {
        setDealsFeedback(res.error || 'Could not save credential.');
      } else {
        setDealsKeyInputs((prev) => ({ ...prev, [providerId]: '' }));
        setDealsFeedback(res.warning || 'Credential encrypted and saved.');
      }
    } finally {
      setDealsBusyId(null);
    }
  };

  const handleClearDealsKey = async (providerId: OptionalCredentialProviderId) => {
    setDealsBusyId(providerId);
    setDealsFeedback(null);
    try {
      const res = await removeDealsProviderCredential(providerId);
      if (res.status) setDealsCredStatus(res.status);
    } finally {
      setDealsBusyId(null);
    }
  };

  // --- Hardware Specs Inline Customizer ---
  const [editingSpecs, setEditingSpecs] = useState(false);
  const [draftCpu, setDraftCpu] = useState(systemSpecs?.cpuName || '');
  const [draftGpu, setDraftGpu] = useState(systemSpecs?.gpuName || '');
  const [draftVram, setDraftVram] = useState(
    systemSpecs?.gpuVramGB != null ? String(systemSpecs.gpuVramGB) : ''
  );
  const [draftRam, setDraftRam] = useState(
    systemSpecs?.ramGB != null ? String(systemSpecs.ramGB) : ''
  );
  const [draftDiskFree, setDraftDiskFree] = useState(
    systemSpecs?.freeSpaceGB != null ? String(systemSpecs.freeSpaceGB) : ''
  );

  useEffect(() => {
    if (!systemSpecs || editingSpecs) return;
    setDraftCpu(systemSpecs.cpuName || '');
    setDraftGpu(systemSpecs.gpuName || '');
    setDraftVram(systemSpecs.gpuVramGB != null ? String(systemSpecs.gpuVramGB) : '');
    setDraftRam(systemSpecs.ramGB != null ? String(systemSpecs.ramGB) : '');
    setDraftDiskFree(systemSpecs.freeSpaceGB != null ? String(systemSpecs.freeSpaceGB) : '');
  }, [systemSpecs, editingSpecs]);

  const handleSaveCustomSpecsForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!systemSpecs || !onSaveCustomSpecs) return;
    const ramNum = Number(draftRam);
    const vramNum = Number(draftVram);
    const diskNum = Number(draftDiskFree);
    onSaveCustomSpecs({
      ...systemSpecs,
      source: 'custom',
      cpuName: draftCpu.trim() || systemSpecs.cpuName,
      gpuName: draftGpu.trim() || systemSpecs.gpuName,
      gpuVramGB:
        draftVram.trim() !== '' && Number.isFinite(vramNum) && vramNum >= 0
          ? Number(vramNum.toFixed(1))
          : systemSpecs.gpuVramGB,
      ramGB:
        draftRam.trim() !== '' && Number.isFinite(ramNum) && ramNum > 0
          ? Math.max(1, Math.round(ramNum))
          : systemSpecs.ramGB,
      freeSpaceGB:
        draftDiskFree.trim() !== '' && Number.isFinite(diskNum) && diskNum >= 0
          ? Math.round(diskNum)
          : systemSpecs.freeSpaceGB,
      ramIsApprox: false,
      detectedAt: new Date().toISOString(),
    });
    setEditingSpecs(false);
    onNotify?.(th.specsCustomOverride, 'success');
  };

  interface ToolDescriptor {
    id: ToolId;
    category: Exclude<ToolsHubFilter, 'all'>;
    name: string;
    purpose: string;
    keywords: string;
    icon: ComponentType<{ className?: string }>;
    statusText: string;
    statusTone: 'ready' | 'attention' | 'standby' | 'builtin';
    metaLine: string;
    hasInlineConfig: boolean;
  }

  const effectiveQbitState: QbitConnectionState = !isDesktopApp
    ? 'idle'
    : torrentConnectionState || (torrentConnected ? 'connected' : torrentConfig.enabled ? 'failed' : 'idle');

  const tools: ToolDescriptor[] = useMemo(() => {
    const qbitStatus: ToolDescriptor['statusTone'] = !isDesktopApp
      ? 'standby'
      : isVerifiedTorrentConnected || effectiveQbitState === 'connected'
      ? 'ready'
      : effectiveQbitState === 'checking' ||
        effectiveQbitState === 'starting' ||
        effectiveQbitState === 'connecting'
      ? 'builtin'
      : effectiveQbitState === 'auth_required' ||
        effectiveQbitState === 'webui_disabled' ||
        effectiveQbitState === 'failed'
      ? 'attention'
      : torrentConfig.enabled && effectiveQbitState !== 'not_installed'
      ? 'attention'
      : 'standby';

    const qbitStatusLabel = !isDesktopApp
      ? t.modeWebPreviewBadge
      : isVerifiedTorrentConnected || effectiveQbitState === 'connected'
      ? t.torrentStatusConnected
      : effectiveQbitState === 'checking'
      ? t.torrentStatusChecking
      : effectiveQbitState === 'starting'
      ? t.torrentStatusStarting
      : effectiveQbitState === 'connecting'
      ? t.torrentStatusConnecting
      : effectiveQbitState === 'auth_required'
      ? t.torrentStatusAuthRequired
      : effectiveQbitState === 'not_installed'
      ? t.torrentStatusNotInstalled
      : effectiveQbitState === 'webui_disabled'
      ? t.torrentStatusWebUiDisabled
      : effectiveQbitState === 'failed'
      ? t.torrentStatusFailed
      : torrentConfig.enabled
      ? t.torrentStatusDisconnected
      : th.hubStatusStandby;

    const aria2Comp = componentSnapshot?.components.find((c) => c.id === 'aria2') || null;
    const aria2Tone: ToolDescriptor['statusTone'] = !isDesktopApp
      ? 'standby'
      : aria2Comp?.status === 'Ready' || aria2Comp?.status === 'Updated'
      ? 'ready'
      : aria2Comp?.status === 'Installed'
      ? 'builtin'
      : aria2Comp?.status === 'Limited' || aria2Comp?.status === 'Failed' || aria2Comp?.updateAvailable
      ? 'attention'
      : 'standby';
    const aria2StatusLabel = !isDesktopApp
      ? t.modeWebPreviewBadge
      : aria2Comp?.status === 'Ready'
      ? to.statusReady
      : aria2Comp?.status === 'Updated'
      ? to.statusUpdated
      : aria2Comp?.status === 'Installed'
      ? to.statusInstalled
      : aria2Comp?.status === 'Limited'
      ? to.statusLimited
      : aria2Comp?.status === 'Failed'
      ? to.statusFailed
      : aria2Comp?.status === 'Unsupported'
      ? to.statusUnsupported
      : to.statusOptional;

    return [
      {
        id: 'qbittorrent',
        category: 'downloads',
        name: th.toolQbitName,
        purpose: th.toolQbitPurpose,
        keywords: 'qbittorrent torrent magnet webui api download p2p seed',
        icon: Magnet,
        statusText: qbitStatusLabel,
        statusTone: qbitStatus,
        metaLine: effectiveTorrentVersion
          ? `${effectiveTorrentVersion}${effectiveTorrentWebApiVersion ? ` · API ${effectiveTorrentWebApiVersion}` : ''}`
          : `${torrentConfig.host}:${torrentConfig.port}`,
        hasInlineConfig: true,
      },
      {
        id: 'aria2',
        category: 'downloads',
        name: th.toolAria2Name,
        purpose: th.toolAria2Purpose,
        keywords: 'aria2 aria2c download engine multi connection ftp http https json rpc secondary',
        icon: CloudArrowDown,
        statusText: aria2StatusLabel,
        statusTone: aria2Tone,
        metaLine: (() => {
          if (!aria2Comp?.installedVersion) return 'HTTP/HTTPS · FTP · Local JSON-RPC';
          const rpcState =
            typeof aria2Comp.metadata?.rpcState === 'string'
              ? aria2Comp.metadata.rpcState
              : '';
          const rpcLive = Boolean(
            aria2Comp.verified &&
              (aria2Comp.metadata?.rpcReady || rpcState === 'rpc_verified')
          );
          const rpcText = rpcLive
            ? to.aria2RpcVerified
            : rpcState === 'rpc_unreachable' ||
              rpcState === 'startup_timeout' ||
              rpcState === 'daemon_crashed'
            ? to.aria2RpcUnreachable
            : aria2Comp.verifiedAt
            ? to.aria2RpcPreviouslyVerified
            : aria2Comp.healthy
            ? to.aria2RpcDaemonStopped
            : to.aria2RpcNotStarted;
          return `v${aria2Comp.installedVersion} · ${rpcText}`;
        })(),
        hasInlineConfig: true,
      },
      {
        id: 'deals_api',
        category: 'deals',
        name: th.toolDealsApiName,
        purpose: th.toolDealsApiPurpose,
        keywords: 'deals api key steam index metacritic opencritic cheapshark steamdata census',
        icon: Key,
        statusText: `${6} Free · ${configuredOptionalKeysCount}/3 Keys`,
        statusTone: 'ready',
        metaLine: isElectronDeals ? 'OS Keychain safeStorage' : t.modeWebPreviewBadge,
        hasInlineConfig: true,
      },
      {
        id: 'canrunit',
        category: 'hardware',
        name: th.toolCanRunItName,
        purpose: th.toolCanRunItPurpose,
        keywords: 'can run it hardware specs cpu gpu ram vram compatibility system requirements',
        icon: Laptop,
        statusText: enableCanRunIt ? t.activeLabel : t.inactiveLabel,
        statusTone: enableCanRunIt ? 'ready' : 'standby',
        metaLine: systemSpecs
          ? `${systemSpecs.source === 'custom' ? th.specsCustomOverride : systemSpecs.source === 'electron' ? th.specsAutoDetected : th.specsBrowserMode}${systemSpecs.ramGB ? ` · ${systemSpecs.ramGB} GB RAM` : ''}`
          : 'Hardware Profiler',
        hasInlineConfig: true,
      },
    ];
  }, [
    isDesktopApp,
    isVerifiedTorrentConnected,
    effectiveQbitState,
    torrentConfig.enabled,
    torrentConfig.host,
    torrentConfig.port,
    effectiveTorrentVersion,
    effectiveTorrentWebApiVersion,
    configuredOptionalKeysCount,
    isElectronDeals,
    enableCanRunIt,
    systemSpecs,
    componentSnapshot,
    t,
    to,
    th,
  ]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleTools = useMemo(() => {
    return tools.filter((tool) => {
      if (filter !== 'all' && tool.category !== filter) return false;
      if (!normalizedQuery) return true;
      const haystack = `${tool.name} ${tool.purpose} ${tool.keywords} ${tool.metaLine} ${tool.statusText}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [tools, filter, normalizedQuery]);

  const filterCounts = useMemo(() => {
    const base = normalizedQuery
      ? tools.filter((tool) =>
          `${tool.name} ${tool.purpose} ${tool.keywords} ${tool.metaLine}`.toLowerCase().includes(normalizedQuery)
        )
      : tools;
    return {
      all: base.length,
      hardware: base.filter((x) => x.category === 'hardware').length,
      downloads: base.filter((x) => x.category === 'downloads').length,
      deals: base.filter((x) => x.category === 'deals').length,
    };
  }, [tools, normalizedQuery]);

  const statusToneStyle = (tone: ToolDescriptor['statusTone']) => {
    switch (tone) {
      case 'ready':
        return 'text-emerald-700 dark:text-[#4ade80]';
      case 'attention':
        return 'text-amber-700 dark:text-amber-300';
      case 'builtin':
        return 'text-[#0284c7] dark:text-[#66c0f4]';
      default:
        return 'text-slate-500 dark:text-[#8b9bb4]';
    }
  };

  const renderInlineToolConfig = (toolId: ToolId) => {
    if (toolId === 'qbittorrent') {
      return (
        <div className="pt-4 mt-4 border-t border-slate-200 dark:border-white/[0.08] space-y-4">
          {!isDesktopApp && (
            <div className="px-3.5 py-2.5 rounded-lg bg-sky-50 dark:bg-[#121a26] border border-sky-200 dark:border-[#1a9fff]/25 text-[12px] text-sky-900 dark:text-[#9fb0c7]">
              {t.torrentWebNotice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <span
                id="setting-torrent-sync"
                className="block text-[13px] font-semibold text-slate-900 dark:text-white"
              >
                {t.torrentEnableTitle}
              </span>
              <p className="text-[12px] text-slate-600 dark:text-[#8b9bb4]">
                {t.torrentEnableDesc}
              </p>
              {isDesktopApp && torrentConfig.enabled && !torrentConnected && (
                <div className="space-y-0.5 pt-1">
                  {torrentError && (
                    <p className="text-[11.5px] font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      {(effectiveQbitState === 'checking' ||
                        effectiveQbitState === 'starting' ||
                        effectiveQbitState === 'connecting') && (
                        <SpinnerGap className="w-3.5 h-3.5 animate-spin shrink-0" />
                      )}
                      <span>{torrentError}</span>
                    </p>
                  )}
                  {torrentConnectionDetail?.hint && (
                    <p className="text-[11.5px] text-slate-500 dark:text-[#8b9bb4]">
                      {torrentConnectionDetail.hint}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isDesktopApp &&
                torrentConnectionDetail?.reasonCode === 'port_mismatch' &&
                torrentConnectionDetail.detectedConfigPort &&
                onApplyDetectedPort && (
                  <button
                    type="button"
                    onClick={() => void onApplyDetectedPort(torrentConnectionDetail.detectedConfigPort!)}
                    className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <PlugsConnected className="w-3.5 h-3.5" />
                    <span>
                      {td.torrentSwitchPortBtn} {torrentConnectionDetail.detectedConfigPort}
                    </span>
                  </button>
                )}

              {isDesktopApp &&
                !torrentConnected &&
                effectiveQbitState !== 'not_installed' &&
                effectiveQbitState !== 'checking' &&
                effectiveQbitState !== 'starting' &&
                effectiveQbitState !== 'connecting' &&
                (!torrentConnectionDetail?.processRunning || effectiveQbitState === 'webui_disabled') &&
                onStartQbitBackground && (
                  <button
                    type="button"
                    onClick={() => void onStartQbitBackground()}
                    className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <Play weight="fill" className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                    <span>
                      {effectiveQbitState === 'webui_disabled'
                        ? torrentConnectionDetail?.processRunning
                          ? td.torrentEnableAndRestartBtn
                          : td.torrentEnableAndStartBtn
                        : td.torrentStartBackgroundBtn}
                    </span>
                  </button>
                )}

              {isDesktopApp &&
                (torrentConnected || torrentConnectionDetail?.processRunning) &&
                onQuitQbit && (
                  <button
                    type="button"
                    onClick={() => void onQuitQbit()}
                    className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <Power className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                    <span>{td.torrentQuitQbitBtn}</span>
                  </button>
                )}

              {onOpenQbitSetupWizard && (
                <button
                  type="button"
                  onClick={onOpenQbitSetupWizard}
                  className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                >
                  <DownloadSimple className="w-3.5 h-3.5" />
                  <span>{t.torrentManageSetupBtn}</span>
                  {(qbitSetupState?.actionNeeded === 'update_available' ||
                    qbitSetupState?.actionNeeded === 'close_required_for_update') && (
                    <span
                      dir="ltr"
                      className="ms-1 font-mono-tabular text-[10.5px] opacity-90"
                    >
                      · {qbitSetupState.latestRelease?.version ? `v${qbitSetupState.latestRelease.version}` : tr.updater.categoryFeature}
                    </span>
                  )}
                </button>
              )}
              <ToggleSwitch
                checked={draftTorrent.enabled}
                labelId="setting-torrent-sync"
                onLabel={t.activeLabel}
                offLabel={t.inactiveLabel}
                onChange={handleToggleTorrentEnabled}
              />
            </div>
          </div>

          {/* Background Process & Lifecycle Preferences */}
          <div className="p-3.5 rounded-xl bg-slate-50/85 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.07] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                {t.torrentLifecycleSectionTitle}
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-[#151b23] border border-slate-200/80 dark:border-white/[0.06]">
                <div className="space-y-0.5 min-w-0">
                  <span id="qbit-pref-autostart" className="block text-[12px] font-semibold text-slate-900 dark:text-white">
                    {t.torrentAutoStartTitle}
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-[#8b9bb4] leading-snug">
                    {t.torrentAutoStartDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={qbitLifecyclePrefs.autoStartQbit}
                  labelId="qbit-pref-autostart"
                  onLabel={t.activeLabel}
                  offLabel={t.inactiveLabel}
                  onChange={(nextVal) => void onSaveQbitLifecyclePrefs?.({ autoStartQbit: nextVal })}
                />
              </div>

              <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-[#151b23] border border-slate-200/80 dark:border-white/[0.06]">
                <div className="space-y-0.5 min-w-0">
                  <span id="qbit-pref-keeprunning" className="block text-[12px] font-semibold text-slate-900 dark:text-white">
                    {t.torrentKeepRunningTitle}
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-[#8b9bb4] leading-snug">
                    {t.torrentKeepRunningDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={qbitLifecyclePrefs.keepQbitRunningOnClose}
                  labelId="qbit-pref-keeprunning"
                  onLabel={t.activeLabel}
                  offLabel={t.inactiveLabel}
                  onChange={(nextVal) => void onSaveQbitLifecyclePrefs?.({ keepQbitRunningOnClose: nextVal })}
                />
              </div>

              <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-[#151b23] border border-slate-200/80 dark:border-white/[0.06]">
                <div className="space-y-0.5 min-w-0">
                  <span id="qbit-pref-minimized" className="block text-[12px] font-semibold text-slate-900 dark:text-white">
                    {t.torrentStartMinimizedTitle}
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-[#8b9bb4] leading-snug">
                    {t.torrentStartMinimizedDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={qbitLifecyclePrefs.launchQbitMinimized}
                  labelId="qbit-pref-minimized"
                  onLabel={t.activeLabel}
                  offLabel={t.inactiveLabel}
                  onChange={(nextVal) => void onSaveQbitLifecyclePrefs?.({ launchQbitMinimized: nextVal })}
                />
              </div>

              <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-[#151b23] border border-slate-200/80 dark:border-white/[0.06]">
                <div className="space-y-0.5 min-w-0">
                  <span id="qbit-pref-reconnect" className="block text-[12px] font-semibold text-slate-900 dark:text-white">
                    {t.torrentAutoReconnectTitle}
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-[#8b9bb4] leading-snug">
                    {t.torrentAutoReconnectDesc}
                  </p>
                </div>
                <ToggleSwitch
                  checked={qbitLifecyclePrefs.autoReconnect}
                  labelId="qbit-pref-reconnect"
                  onLabel={t.activeLabel}
                  offLabel={t.inactiveLabel}
                  onChange={(nextVal) => void onSaveQbitLifecyclePrefs?.({ autoReconnect: nextVal })}
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-[#7f91a8] leading-snug">
              {t.torrentLifecycleNoOsAutostartNote}
            </p>
          </div>

          {detectionResult && (
            <div
              className={`p-3 rounded-lg border text-[12px] space-y-1.5 ${
                detectionResult.installed
                  ? 'bg-sky-50 dark:bg-[#122030] border-sky-200 dark:border-[#1a9fff]/35 text-slate-800 dark:text-[#d5e4f5]'
                  : 'bg-amber-50 dark:bg-[#1e1a12] border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="font-semibold flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0" />
                <span>
                  {detectionResult.installed
                    ? detectionResult.clientName
                    : t.torrentNotInstalledTitle}
                  {detectionResult.installed && detectionResult.openWebUiPorts.length > 0 && (
                    <span dir="ltr" className="ms-2 font-mono-tabular">
                      (Ports: {detectionResult.openWebUiPorts.join(', ')})
                    </span>
                  )}
                </span>
              </div>
              {detectionResult.executablePath && (
                <div dir="ltr" className="font-mono-tabular text-[11.5px] opacity-80 break-all">
                  {detectionResult.executablePath}
                </div>
              )}
              {!detectionResult.installed && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="opacity-90">{t.torrentNotInstalledDesc}</p>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenExternal?.(
                        detectionResult.downloadUrl || 'https://www.qbittorrent.org/download'
                      )
                    }
                    className="sa-btn-secondary px-3 py-1.5 text-[11.5px]"
                  >
                    <ArrowSquareOut className="w-3.5 h-3.5" />
                    <span>{t.torrentDownloadBtn}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {testResult && (
            <div
              className={`p-3 rounded-lg border text-[12px] space-y-1 ${
                testResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-500/40 text-rose-900 dark:text-rose-200'
              }`}
            >
              <div className="font-semibold flex items-center gap-2">
                {testResult.ok ? (
                  <CheckCircle weight="fill" className="w-4 h-4 shrink-0" />
                ) : (
                  <WarningCircle weight="fill" className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {testResult.message}
                  {testResult.version ? ` (${testResult.version})` : ''}
                </span>
              </div>
              {testResult.hint && <p className="opacity-90">{testResult.hint}</p>}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="torrent-host-input"
                className="block text-[11.5px] font-semibold text-slate-700 dark:text-[#c6d4df]"
              >
                {t.torrentHostLabel}
              </label>
              <input
                id="torrent-host-input"
                type="text"
                dir="ltr"
                value={draftTorrent.host}
                onChange={(e) => {
                  const nextHost = e.target.value;
                  markTorrentDraftEdited();
                  setDraftTorrent((prev) => ({ ...prev, host: nextHost }));
                  if (hostError && isLoopbackHost(nextHost)) setHostError(null);
                }}
                placeholder="127.0.0.1"
                className="sa-search-input w-full min-h-[38px] px-3 py-1.5 text-[12.5px] font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="torrent-port-input"
                className="block text-[11.5px] font-semibold text-slate-700 dark:text-[#c6d4df]"
              >
                {t.torrentPortLabel}
              </label>
              <input
                id="torrent-port-input"
                type="number"
                dir="ltr"
                min={1}
                max={65535}
                value={draftTorrent.port}
                onChange={(e) => {
                  markTorrentDraftEdited();
                  setDraftTorrent((prev) => ({
                    ...prev,
                    port: Number(e.target.value) || 8080,
                  }));
                }}
                className="sa-search-input w-full min-h-[38px] px-3 py-1.5 text-[12.5px] font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="torrent-username-input"
                className="block text-[11.5px] font-semibold text-slate-700 dark:text-[#c6d4df]"
              >
                {t.torrentUsernameLabel}
              </label>
              <input
                id="torrent-username-input"
                type="text"
                dir="ltr"
                value={draftTorrent.username}
                onChange={(e) => {
                  markTorrentDraftEdited();
                  setDraftTorrent((prev) => ({ ...prev, username: e.target.value }));
                }}
                placeholder="admin"
                className="sa-search-input w-full min-h-[38px] px-3 py-1.5 text-[12.5px] text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="torrent-password-input"
                  className="block text-[11.5px] font-semibold text-slate-700 dark:text-[#c6d4df]"
                >
                  {t.torrentPasswordLabel}
                </label>
                {(torrentConfig.hasSavedPassword && !clearSavedPassword) && (
                  <button
                    type="button"
                    onClick={() => {
                      markTorrentDraftEdited();
                      setClearSavedPassword(true);
                      setDraftTorrent((prev) => ({ ...prev, password: '' }));
                    }}
                    className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {tr.deals.apiKeysClearBtn}
                  </button>
                )}
              </div>
              <input
                id="torrent-password-input"
                type="password"
                dir="ltr"
                value={draftTorrent.password}
                onChange={(e) => {
                  const val = e.target.value;
                  markTorrentDraftEdited();
                  if (val.length > 0) setClearSavedPassword(false);
                  setDraftTorrent((prev) => ({ ...prev, password: val }));
                }}
                placeholder={
                  torrentConfig.hasSavedPassword && !clearSavedPassword
                    ? t.torrentPasswordSavedPlaceholder
                    : '••••••••'
                }
                className="sa-search-input w-full min-h-[38px] px-3 py-1.5 text-[12.5px] text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="torrent-apikey-input"
                  className="block text-[11.5px] font-semibold text-slate-700 dark:text-[#c6d4df]"
                >
                  {t.torrentApiKeyLabel}
                </label>
                {(torrentConfig.hasSavedApiKey && !clearSavedApiKey) && (
                  <button
                    type="button"
                    onClick={() => {
                      markTorrentDraftEdited();
                      setClearSavedApiKey(true);
                      setDraftTorrent((prev) => ({ ...prev, apiKey: '' }));
                    }}
                    className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {tr.deals.apiKeysClearBtn}
                  </button>
                )}
              </div>
              <input
                id="torrent-apikey-input"
                type="password"
                dir="ltr"
                value={draftTorrent.apiKey || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  markTorrentDraftEdited();
                  if (val.length > 0) setClearSavedApiKey(false);
                  setDraftTorrent((prev) => ({ ...prev, apiKey: val }));
                }}
                placeholder={
                  torrentConfig.hasSavedApiKey && !clearSavedApiKey
                    ? t.torrentApiKeySavedPlaceholder
                    : t.torrentApiKeyPlaceholder
                }
                className="sa-search-input w-full min-h-[38px] px-3 py-1.5 text-[12.5px] font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {hostError ? (
            <p className="text-[12px] text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <WarningCircle className="w-4 h-4 shrink-0" />
              <span>{hostError}</span>
            </p>
          ) : (
            <p className="text-[11.5px] text-slate-500 dark:text-[#8b9bb4]">
              {t.torrentLoopbackNotice}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowTorrentGuide((prev) => !prev)}
              className="sa-link text-[12px] font-semibold cursor-pointer"
            >
              {t.torrentGuideTitle}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {isDesktopApp && onReconnectTorrent && (
                <button
                  type="button"
                  onClick={() => void onReconnectTorrent()}
                  className="sa-btn-secondary min-h-[38px] px-3 py-1.5 text-[12px]"
                >
                  <ArrowClockwise className="w-3.5 h-3.5 text-[var(--sa-accent)]" />
                  <span>{td.torrentReconnectBtn}</span>
                </button>
              )}

              <button
                type="button"
                disabled={isDetectingTorrent}
                onClick={handleAutoDetectTorrent}
                className="sa-btn-secondary min-h-[38px] px-3 py-1.5 text-[12px] disabled:opacity-60"
              >
                <MagnifyingGlass className="w-3.5 h-3.5 text-[var(--sa-accent)]" />
                <span>{isDetectingTorrent ? t.torrentDetectingBtn : t.torrentAutoDetectBtn}</span>
              </button>

              <button
                type="button"
                disabled={isTestingTorrent}
                onClick={handleTestTorrent}
                className="sa-btn-primary min-h-[38px] px-3 py-1.5 text-[12px] disabled:opacity-60"
              >
                <PlugsConnected className="w-3.5 h-3.5" />
                <span>{isTestingTorrent ? t.torrentTestingBtn : t.torrentTestBtn}</span>
              </button>

              <button
                type="button"
                disabled={isSavingTorrent}
                onClick={handleSaveTorrent}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-[var(--sa-btn-radius)] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[12px] font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <FloppyDisk className="w-3.5 h-3.5" />
                <span>{isSavingTorrent ? t.torrentSavingBtn : t.torrentSaveBtn}</span>
              </button>
            </div>
          </div>

          {showTorrentGuide && (
            <ol className="pt-2.5 border-t border-slate-200 dark:border-white/[0.08] space-y-1 text-[11.5px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
              <li>{t.torrentGuideStep1}</li>
              <li>{t.torrentGuideStep2}</li>
              <li>{t.torrentGuideStep3}</li>
              <li>{t.torrentGuideStep4}</li>
              <li>{t.torrentGuideStep5}</li>
            </ol>
          )}
        </div>
      );
    }

    if (toolId === 'aria2') {
      const aria2Comp = componentSnapshot?.components.find((c) => c.id === 'aria2') || null;
      const isUnsupported =
        aria2Comp?.status === 'Unsupported' || aria2Comp?.actionNeeded === 'unsupported';
      const supportsAutoInstall =
        typeof aria2Comp?.metadata?.supportsAutoInstall === 'boolean'
          ? aria2Comp.metadata.supportsAutoInstall
          : aria2Comp?.actionNeeded !== 'manual';
      const supportsAutoUpdate =
        typeof aria2Comp?.metadata?.supportsAutoUpdate === 'boolean'
          ? aria2Comp.metadata.supportsAutoUpdate
          : aria2Comp?.actionNeeded !== 'manual';
      const manualInstallCommand =
        typeof aria2Comp?.metadata?.manualInstallCommand === 'string'
          ? aria2Comp.metadata.manualInstallCommand
          : null;
      const isManualAction = aria2Comp?.actionNeeded === 'manual';
      const showManualCommand = Boolean(
        manualInstallCommand &&
          (isManualAction ||
            (!aria2Comp?.installed && !supportsAutoInstall) ||
            (Boolean(aria2Comp?.updateAvailable) && !supportsAutoUpdate) ||
            (Boolean(aria2Comp?.installed) && !aria2Comp?.healthy && !supportsAutoInstall))
      );

      const actionMode: 'install' | 'update' | 'repair' | null = isUnsupported
        ? null
        : aria2Comp?.installed &&
          (aria2Comp.actionNeeded === 'repair' || aria2Comp.status === 'Failed' || !aria2Comp.healthy)
        ? supportsAutoInstall
          ? 'repair'
          : null
        : aria2Comp?.installed && aria2Comp.updateAvailable
        ? supportsAutoUpdate && !isManualAction
          ? 'update'
          : null
        : !aria2Comp?.installed
        ? supportsAutoInstall && !isManualAction
          ? 'install'
          : null
        : null;

      return (
        <div className="pt-4 mt-4 border-t border-slate-200 dark:border-white/[0.08] space-y-3.5">
          {!isDesktopApp && (
            <div className="px-3.5 py-2 rounded-lg bg-sky-50 dark:bg-[#121a26] border border-sky-200 dark:border-[#1a9fff]/25 text-[12px] text-sky-900 dark:text-[#9fb0c7]">
              {`${t.modeWebPreviewBadge} · ${to.aria2Desc}`}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
              <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                {to.installedVersionLabel}
              </div>
              <div dir="ltr" className="mt-0.5 text-[13px] font-bold font-mono-tabular text-slate-900 dark:text-white">
                {aria2Comp?.installedVersion ? `v${aria2Comp.installedVersion}` : tq.notInstalledValue}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
              <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                {to.latestVersionLabel}
              </div>
              <div dir="ltr" className="mt-0.5 text-[13px] font-bold font-mono-tabular text-[#0284c7] dark:text-[#38bdf8]">
                {aria2Comp?.latestVersion ? `v${aria2Comp.latestVersion}` : thw.naValue}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06] min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                {to.locationLabel}
              </div>
              <div
                dir="ltr"
                title={aria2Comp?.executablePath || undefined}
                className="mt-0.5 text-[12px] font-mono-tabular text-slate-700 dark:text-[#cbd5e1] truncate"
              >
                {aria2Comp?.executablePath || tq.notInstalledValue}
              </div>
            </div>
          </div>

          {aria2Comp?.busy && (
            <div className="p-3 rounded-lg bg-[var(--sa-accent-soft)] border border-[var(--sa-accent-ring)] space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-slate-900 dark:text-white">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <SpinnerGap className="w-4 h-4 animate-spin text-[var(--sa-accent)] shrink-0" />
                  <span className="truncate">{aria2Comp.statusMessage || to.scanningText}</span>
                </span>
                {typeof aria2Comp.progress === 'number' && (
                  <span dir="ltr" className="font-mono-tabular">
                    {Math.round(aria2Comp.progress)}%
                  </span>
                )}
              </div>
              {typeof aria2Comp.progress === 'number' && (
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#0b0f14] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--sa-accent)] transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, aria2Comp.progress))}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {aria2Comp?.error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-500/40 text-[12px] text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <WarningCircle weight="fill" className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{aria2Comp.error}</span>
            </div>
          )}

          {aria2Comp?.statusMessage && !aria2Comp.error && !aria2Comp.busy && (
            <p className="text-[12px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
              {aria2Comp.statusMessage}
            </p>
          )}

          {showManualCommand && manualInstallCommand && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.08] space-y-1.5">
              <div className="text-[11.5px] font-semibold text-slate-700 dark:text-[#cbd5e1]">
                {to.aria2ManualPackageHint}
              </div>
              <pre
                dir="ltr"
                className="px-2.5 py-1.5 rounded bg-slate-900 text-slate-100 dark:bg-[#0b0f14] dark:text-[#e2eaf3] text-[11.5px] font-mono-tabular overflow-x-auto select-all"
              >
                {manualInstallCommand}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() =>
                onOpenComponentOfficial
                  ? onOpenComponentOfficial('aria2')
                  : onOpenExternal?.('https://github.com/aria2/aria2/releases/latest')
              }
              className="sa-link inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer"
            >
              <ArrowSquareOut className="w-3.5 h-3.5" />
              <span>{to.openOfficialBtn}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {isDesktopApp && onCheckComponent && (
                <button
                  type="button"
                  disabled={Boolean(aria2Comp?.busy || isCheckingAria2)}
                  onClick={() => void handleCheckAria2Status()}
                  className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px] disabled:opacity-55"
                >
                  <ArrowCounterClockwise
                    className={`w-3.5 h-3.5 ${aria2Comp?.busy || isCheckingAria2 ? 'motion-safe:animate-spin' : ''}`}
                  />
                  <span>{to.checkStatusBtn}</span>
                </button>
              )}

              {isDesktopApp && aria2Comp?.busy && onCancelComponent && (
                <button
                  type="button"
                  onClick={() => void onCancelComponent('aria2')}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{to.cancelActionBtn}</span>
                </button>
              )}

              {isDesktopApp && !aria2Comp?.busy && aria2Comp?.installed && onVerifyComponent && (
                <button
                  type="button"
                  onClick={() => void onVerifyComponent('aria2')}
                  className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                  <span>{to.verifyBtn}</span>
                </button>
              )}

              {isDesktopApp && !aria2Comp?.busy && actionMode && (
                <button
                  type="button"
                  onClick={() =>
                    actionMode === 'repair' && onRepairComponent
                      ? void onRepairComponent('aria2', true)
                      : void onInstallComponent?.('aria2', true, actionMode)
                  }
                  className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                >
                  <DownloadSimple className="w-3.5 h-3.5" />
                  <span>
                    {actionMode === 'repair'
                      ? to.repairNowBtn
                      : actionMode === 'update'
                      ? to.updateNowBtn
                      : to.installNowBtn}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (toolId === 'deals_api') {
      return (
        <div className="pt-4 mt-4 border-t border-slate-200 dark:border-white/[0.08] space-y-4">
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-bold uppercase tracking-wider text-emerald-700 dark:text-[#4ade80]">
              {tr.deals.apiKeysFreeLabel}
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11.5px] text-slate-700 dark:text-[#c7d7eb]">
              {FREE_ACTIVE_APIS.map((item) => (
                <li key={item} className="flex items-start gap-1.5">
                  <CheckCircle weight="fill" className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {!isElectronDeals && (
            <div className="px-3.5 py-2 rounded-lg bg-sky-50 dark:bg-[#121a26] border border-sky-200 dark:border-[#1a9fff]/25 text-[12px] text-sky-900 dark:text-[#9fb0c7]">
              {tr.deals.apiKeysSafeStorageNote} ({t.modeWebPreviewBadge})
            </div>
          )}

          {dealsFeedback && (
            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-white/[0.05] text-[12px] flex items-center gap-2">
              <WarningCircle className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
              <span>{dealsFeedback}</span>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="text-[11.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#8b9bb4]">
              {tr.deals.apiKeysOptionalLabel}
            </div>
            {OPTIONAL_PROVIDER_DOCS.map((spec) => {
              const entry = dealsCredStatus?.providers?.[spec.id];
              const configured = Boolean(entry?.configured);
              return (
                <div
                  key={spec.id}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.07] space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-bold text-slate-900 dark:text-white">
                        {spec.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                        {spec.tierNote}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                        configured
                          ? 'text-emerald-600 dark:text-[#4ade80]'
                          : 'text-slate-500 dark:text-[#8b9bb4]'
                      }`}
                    >
                      <LockKey className="w-3.5 h-3.5" />
                      {configured
                        ? `${tr.deals.apiKeysConfiguredBadge} (${entry?.maskedPreview || '••••'})`
                        : tr.deals.apiKeysNotSetBadge}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="password"
                      dir="ltr"
                      value={dealsKeyInputs[spec.id]}
                      onChange={(e) =>
                        setDealsKeyInputs((prev) => ({ ...prev, [spec.id]: e.target.value }))
                      }
                      disabled={!isElectronDeals || dealsBusyId === spec.id}
                      placeholder={spec.placeholder}
                      className="sa-search-input flex-1 min-h-[36px] px-3 text-[12px] font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={!isElectronDeals || !dealsKeyInputs[spec.id].trim() || dealsBusyId === spec.id}
                      onClick={() => void handleSaveDealsKey(spec.id)}
                      className="sa-btn-primary px-3 py-1.5 min-h-[36px] text-[12px] disabled:opacity-45"
                    >
                      {tr.deals.apiKeysSaveBtn}
                    </button>
                    {configured && (
                      <button
                        type="button"
                        disabled={!isElectronDeals || dealsBusyId === spec.id}
                        onClick={() => void handleClearDealsKey(spec.id)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-[var(--sa-btn-radius)] border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-[12px] font-semibold whitespace-nowrap cursor-pointer"
                      >
                        <Trash className="w-3.5 h-3.5" />
                        <span>{tr.deals.apiKeysClearBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                clearDealsMemoryCache();
                onNotify?.(th.dealsCacheCleared, 'info');
              }}
              className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
            >
              <Trash className="w-3.5 h-3.5" />
              <span>{th.clearDealsCacheBtn}</span>
            </button>

            {onNavigateSection && (
              <button
                type="button"
                onClick={() => onNavigateSection('deals')}
                className="sa-btn-primary min-h-[36px] px-3.5 py-1.5 text-[12px]"
              >
                <span>{th.openDealsBtn}</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    if (toolId === 'canrunit') {
      return (
        <div className="pt-4 mt-4 border-t border-slate-200 dark:border-white/[0.08] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <span
                id="hub-setting-can-run-it"
                className="block text-[13px] font-semibold text-slate-900 dark:text-white"
              >
                {t.canRunItTitle}
              </span>
              <p className="text-[12px] text-slate-600 dark:text-[#8b9bb4]">{t.canRunItDesc}</p>
            </div>
            <ToggleSwitch
              checked={enableCanRunIt}
              labelId="hub-setting-can-run-it"
              onLabel={t.activeLabel}
              offLabel={t.inactiveLabel}
              onChange={onToggleEnableCanRunIt}
            />
          </div>

          {systemSpecs && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
                <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">{tr.detail.osLabel}</div>
                <div className="mt-0.5 text-[12px] font-semibold text-slate-900 dark:text-white truncate" title={systemSpecs.osName}>
                  {systemSpecs.osName || thw.naValue}
                  {systemSpecs.osArch &&
                  !(systemSpecs.osName || '').toLowerCase().includes(systemSpecs.osArch.toLowerCase())
                    ? ` (${systemSpecs.osArch})`
                    : ''}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
                <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">{th.specsCpuLabel}</div>
                <div className="mt-0.5 text-[12px] font-semibold text-slate-900 dark:text-white truncate" title={systemSpecs.cpuName}>
                  {systemSpecs.cpuName}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
                <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">{th.specsGpuLabel}</div>
                <div className="mt-0.5 text-[12px] font-semibold text-slate-900 dark:text-white truncate" title={systemSpecs.gpuName}>
                  {systemSpecs.gpuName}
                  {systemSpecs.gpuVramGB ? ` (${systemSpecs.gpuVramGB} GB)` : ''}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
                <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">{th.specsRamLabel}</div>
                <div dir="ltr" className="mt-0.5 text-[12.5px] font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {systemSpecs.ramGB != null ? `${systemSpecs.ramGB} GB` : thw.naValue}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.06]">
                <div className="text-[11px] text-slate-500 dark:text-[#8b9bb4]">{th.specsDiskFreeLabel}</div>
                <div dir="ltr" className="mt-0.5 text-[12.5px] font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {systemSpecs.freeSpaceGB != null
                    ? `${systemSpecs.freeSpaceGB} GB${systemSpecs.spaceDrive ? ` (${systemSpecs.spaceDrive})` : ''}`
                    : thw.naValue}
                </div>
              </div>
            </div>
          )}

          {editingSpecs && systemSpecs && (
            <form
              onSubmit={handleSaveCustomSpecsForm}
              className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.08] space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9cb0c9]">
                    {th.specsCpuLabel}
                  </label>
                  <input
                    type="text"
                    value={draftCpu}
                    onChange={(e) => setDraftCpu(e.target.value)}
                    className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px]"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9cb0c9]">
                    {th.specsGpuLabel}
                  </label>
                  <input
                    type="text"
                    value={draftGpu}
                    onChange={(e) => setDraftGpu(e.target.value)}
                    className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9cb0c9]">
                    {th.specsVramLabel}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    dir="ltr"
                    value={draftVram}
                    onChange={(e) => setDraftVram(e.target.value)}
                    className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9cb0c9]">
                    {th.specsRamLabel}
                  </label>
                  <input
                    type="number"
                    min="1"
                    dir="ltr"
                    value={draftRam}
                    onChange={(e) => setDraftRam(e.target.value)}
                    className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9cb0c9]">
                    {th.specsDiskFreeLabel}
                  </label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={draftDiskFree}
                    onChange={(e) => setDraftDiskFree(e.target.value)}
                    className="sa-search-input w-full min-h-[36px] px-2.5 text-[12px] font-mono-tabular"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-[var(--sa-btn-radius)] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold cursor-pointer"
                >
                  <FloppyDisk className="w-3.5 h-3.5" />
                  <span>{th.specsSaveBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSpecs(false)}
                  className="sa-btn-secondary min-h-[34px] px-3 py-1 text-[12px]"
                >
                  {t.exitAppCancelBtn}
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {onRefreshSpecs && (
              <button
                type="button"
                disabled={isRefreshingSpecs}
                onClick={() => void onRefreshSpecs()}
                className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px] disabled:opacity-50"
              >
                <ArrowsClockwise
                  className={`w-3.5 h-3.5 ${isRefreshingSpecs ? 'motion-safe:animate-spin' : ''}`}
                />
                <span>{th.specsRescanBtn}</span>
              </button>
            )}
            {onSaveCustomSpecs && systemSpecs && (
              <button
                type="button"
                onClick={() => setEditingSpecs((prev) => !prev)}
                className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{th.specsCustomizeBtn}</span>
              </button>
            )}
            {onResetCustomSpecs && systemSpecs?.source === 'custom' && (
              <button
                type="button"
                onClick={() => void onResetCustomSpecs()}
                className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
              >
                <ArrowCounterClockwise className="w-3.5 h-3.5" />
                <span>{th.specsResetAutoBtn}</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return null;
  };

  const filterTabs: { id: ToolsHubFilter; label: string; count: number }[] = [
    { id: 'all', label: th.hubFilterAll, count: filterCounts.all },
    { id: 'hardware', label: th.hubFilterHardware, count: filterCounts.hardware },
    { id: 'downloads', label: th.hubFilterDownloads, count: filterCounts.downloads },
    { id: 'deals', label: th.hubFilterDeals, count: filterCounts.deals },
  ];

  return (
    <section
      id="tools-integrations-hub"
      className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-sm dark:shadow-lg"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.06]">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span className="sa-icon-badge w-9 h-9 flex items-center justify-center shrink-0">
            <Wrench className="w-4.5 h-4.5" />
          </span>
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-[15.5px] font-semibold text-slate-900 dark:text-white tracking-normal">
              {th.hubTitle}
            </h2>
            <p className="text-[12px] text-slate-600 dark:text-[#8b9bb4] leading-relaxed">
              {th.hubSubtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isDesktopApp && onCheckAllComponents && (
            <button
              type="button"
              disabled={isCheckingAllComponents}
              onClick={() => void onCheckAllComponents()}
              className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px] disabled:opacity-55"
            >
              <ArrowsClockwise
                className={`w-3.5 h-3.5 ${isCheckingAllComponents ? 'motion-safe:animate-spin' : ''}`}
              />
              <span>
                {isCheckingAllComponents ? th.checkingComponentsBtn : th.checkAllComponentsBtn}
              </span>
            </button>
          )}

          {onReplayOnboarding && (
            <button
              type="button"
              onClick={onReplayOnboarding}
              className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
            >
              <Sparkle className="w-3.5 h-3.5" />
              <span>{th.launchSetupWizardBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Segmented Control */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-[var(--sa-btn-radius)] bg-slate-100 dark:bg-[#10151c] border border-slate-200/70 dark:border-white/[0.06]">
        {filterTabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold cursor-pointer ${
                active
                  ? 'sa-btn-primary shadow-xs'
                  : 'rounded-[var(--sa-btn-radius)] text-slate-600 dark:text-[#8b9bb4] hover:text-slate-900 dark:hover:text-white transition-colors'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono-tabular text-[11px] opacity-75">{tab.count}</span>
            </button>
          );
        })}
      </div>

      {/* Tools Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleTools.map((tool) => {
          const Icon = tool.icon;
          const isExpanded = activeExpanded === tool.id;
          return (
            <div
              key={tool.id}
              id={`tool-card-${tool.id}`}
              className={`sa-ps5-subpanel rounded-[var(--sa-card-radius)] border p-4 transition-all flex flex-col justify-between ${
                isExpanded
                  ? 'md:col-span-2 bg-white dark:bg-[#131922] border-[var(--sa-accent-ring)]'
                  : 'sa-game-card bg-slate-50 dark:bg-[#12171f] border-slate-200 dark:border-white/[0.07]'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="sa-icon-badge w-9 h-9 flex items-center justify-center shrink-0">
                      <Icon className="w-4.5 h-4.5" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-[13.5px] font-bold text-slate-900 dark:text-white leading-snug">
                        {tool.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        <span className={`font-semibold ${statusToneStyle(tool.statusTone)}`}>
                          {tool.statusText}
                        </span>
                        <span aria-hidden="true" className="text-slate-400 dark:text-white/25">
                          ·
                        </span>
                        <span dir="ltr" className="font-mono-tabular text-slate-500 dark:text-[#8b9bb4] truncate">
                          {tool.metaLine}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-[#7f91ab]">
                    {th.hubPurposeLabel}
                  </div>
                  <p className="text-[12px] text-slate-700 dark:text-[#b4c2d4] leading-relaxed">
                    {tool.purpose}
                  </p>
                </div>
              </div>

              <div className="pt-3.5 mt-3.5 border-t border-slate-200/70 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpanded(isExpanded ? null : tool.id)}
                  className={`min-h-[36px] px-3 py-1.5 text-[12px] ${
                    isExpanded ? 'sa-btn-secondary' : 'sa-btn-primary'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{isExpanded ? th.hubHideConfigBtn : th.hubConfigureBtn}</span>
                  {isExpanded ? (
                    <CaretUp className="w-3.5 h-3.5" />
                  ) : (
                    <CaretDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {isExpanded && tool.hasInlineConfig && renderInlineToolConfig(tool.id)}
            </div>
          );
        })}
      </div>
    </section>
  );
}
