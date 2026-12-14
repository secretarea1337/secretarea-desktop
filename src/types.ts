export type SheetTabKey =
  | 'game'
  | 'hypervisor'
  | 'steamtools'
  | 'architect'
  | 'extra'
  | 'upcoming'
  | 'steamaccounts'
  | 'mastergift'
  | 'profil'
  | 'topgames'
  | 'upcominglist'
  | 'popularrepacks'
  | 'bestgameseries'
  | 'maintenance'
  | 'upcomingtrailers'
  | 'ps5'
  | 'onlinegames';

export interface RawSheetRow {
  id?: string | number;
  category?: string;
  name?: string;
  title?: string;
  version?: string;
  repackSize?: string;
  originalSize?: string;
  genres?: string;
  languages?: string;
  repackBy?: string;
  coverImage?: string;
  image?: string;
  gallery?: string;
  description?: string;
  requirements?: string;
  steps?: string;
  part1?: string;
  mirror1?: string;
  part2?: string;
  mirror2?: string;
  full?: string;
  trailer?: string;
  pinned?: string | boolean;
  tools?: string;
  Free?: string | boolean;
  free?: string | boolean;
  Date?: string;
  date?: string;
  'dodi 1'?: string;
  'dodi 2'?: string;
  'dodi 3'?: string;
  'skidrow 1'?: string;
  'skidrow 2'?: string;
  'skidrow 3'?: string;
  'steamrip 1'?: string;
  'steamrip 2'?: string;
  anker1?: string;
  anker2?: string;
  'unlock 01'?: string;
  'unlock 02'?: string;
  'unlock 03'?: string;
  secretarea01?: string;
  secretarea02?: string;
  secretarea03?: string;
  'DLC 1'?: string;
  'DLC 2'?: string;
  'DLC 3'?: string;
  'DLC 4'?: string;
  [key: string]: unknown;
}

export interface RequirementTier {
  os?: string;
  ram?: string;
  cpu?: string;
  gpu?: string;
  vram?: string;
  storage?: string;
  directX?: string;
}

export interface ParsedRequirements {
  os?: string;
  ram?: string;
  cpu?: string;
  gpu?: string;
  vram?: string;
  storage?: string;
  directX?: string;
  minimum?: RequirementTier;
  recommended?: RequirementTier;
  /** True when the source string explicitly only describes Minimum specs (no Recommended target). */
  isExplicitMinimumOnly?: boolean;
  raw: string;
}

export interface ToolLink {
  name: string;
  url: string;
}

export interface MirrorLink {
  label: string;
  group:
    | 'Magnet Link'
    | 'Full Download'
    | 'MediaFire (Direct Link)'
    | 'Mega (Backup)'
    | 'SecretArea'
    | 'FitGirl-Repacks'
    | 'DoDI-Repack'
    | 'Skidrow'
    | 'SteamRIP'
    | 'Direct Mirrors'
    | 'Anker'
    | 'Unlockers'
    | 'Resources'
    | 'Arabic DLC';
  url: string;
  isMagnet: boolean;
  note?: string;
}

export type ArabicDlcPlatform = 'steam' | 'xbox' | 'playstation' | 'secretarea';

export interface ArabicDlcItem {
  id: string;
  label: string;
  dlcNumber: number;
  platform: ArabicDlcPlatform;
  url: string;
  isMagnet: boolean;
  note?: string;
}

export interface GameItem {
  id: string;
  tab: SheetTabKey;
  category: string;
  name: string;
  version: string;
  repackSize: string;
  repackSizeMB: number;
  originalSize: string;
  genreList: string[];
  genresRaw: string;
  languages: string;
  repackBy: string;
  coverImage: string;
  galleryImages: string[];
  galleryVideos: string[];
  description: string;
  parsedRequirements: ParsedRequirements;
  parsedSteps: string[];
  mirrors: MirrorLink[];
  arabicDlcs?: ArabicDlcItem[];
  primaryMagnet: string | null;
  trailerUrl: string;
  embedTrailerUrl: string | null;
  isPinned: boolean;
  isFree: boolean;
  isNew: boolean;
  parsedTools: ToolLink[];
  dateAdded: string;
  dateTimestamp: number;
  rawFields: Record<string, string>;
}

export type SheetCatalogData = Record<SheetTabKey, GameItem[]>;

export interface ReplyItem {
  id: string;
  author: string;
  text: string;
  timestamp: string;
  reactions: {
    like: number;
    dislike: number;
    love: number;
  };
}

export interface CommentItem {
  id: string;
  itemId: string;
  author: string;
  text: string;
  tags: string[];
  reactions: {
    like: number;
    dislike: number;
    love: number;
  };
  timestamp: string;
  replies: ReplyItem[];
}

export interface ItemRequestPayload {
  id?: string;
  title: string;
  category: string;
  image?: string;
  message: string;
  timestamp?: string;
  status?: string;
  syncedToSheet?: boolean;
}

export type PrimarySection =
  | 'store'
  | 'library'
  | 'deals'
  | 'extras'
  | 'downloads'
  | 'requests'
  | 'studios'
  | 'hardware'
  | 'overlay'
  | 'settings';

export type LibrarySectionTab =
  | 'game'
  | 'hypervisor'
  | 'steamtools'
  | 'ps5'
  | 'architect'
  | 'extra';

export type SortOption =
  | 'smart'
  | 'latest'
  | 'alphabetical'
  | 'alphabetical-desc'
  | 'favorites'
  | 'size-asc'
  | 'size-desc'
  | 'mirrors';

export type DownloadSourceType = 'direct' | 'ftp' | 'mediafire' | 'mega' | 'qbittorrent' | 'browser';

export type DownloadEngineType = 'primary' | 'aria2' | 'qbittorrent' | 'mega' | 'browser';

export type DownloadStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadTask {
  id: string;
  title: string;
  fileName: string;
  url: string;
  resolvedUrl?: string;
  source: DownloadSourceType;
  engine?: DownloadEngineType;
  channelGroup: string;
  coverImage?: string;
  gameId?: string;
  gameTab?: SheetTabKey;
  status: DownloadStatus;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  uploadSpeedBytesPerSec?: number;
  etaSeconds: number | null;
  savePath: string;
  canPauseResume: boolean;
  torrentHash?: string;
  torrentPeers?: number;
  torrentPeersTotal?: number;
  torrentSeeds?: number;
  torrentSeedsTotal?: number;
  torrentRatio?: number;
  torrentStateRaw?: string;
  error?: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt?: number | null;
  activeTransferMs?: number;
}

export interface TorrentIntegrationConfig {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  apiKey?: string;
  hasSavedPassword?: boolean;
  hasSavedApiKey?: boolean;
  clearPassword?: boolean;
  clearApiKey?: boolean;
  pollIntervalMs?: number;
}

export interface TorrentDetectionResult {
  installed: boolean;
  clientName: string;
  executablePath: string | null;
  openWebUiPorts: number[];
  recommendedHost: string;
  recommendedPort: number;
  isRunning: boolean;
  downloadUrl: string;
}

export interface TorrentConnectionTestResult {
  ok: boolean;
  version?: string;
  webApiVersion?: string;
  activeCount?: number;
  authMethod?: 'cookie' | 'api-key' | 'localhost-bypass';
  message: string;
  hint?: string;
}

export type QbitConnectionState =
  | 'idle'
  | 'checking'
  | 'starting'
  | 'connecting'
  | 'connected'
  | 'auth_required'
  | 'not_installed'
  | 'webui_disabled'
  | 'failed';

export interface QbitConnectionDetail {
  reasonCode: string;
  hint?: string | null;
  processRunning: boolean;
  processName?: string | null;
  managedByApp?: boolean;
  webUiEnabledInConfig?: boolean | null;
  detectedConfigPort?: number | null;
  detectedOpenPorts?: number[];
  httpsEnabledInConfig?: boolean;
  attempt?: number;
  maxAttempts?: number;
  lastConnectedAt?: number | null;
}

export interface QbitLifecyclePreferences {
  autoStartQbit: boolean;
  keepQbitRunningOnClose: boolean;
  launchQbitMinimized: boolean;
  autoReconnect: boolean;
}

export type DownloadEngineBucket =
  | 'primary'
  | 'aria2'
  | 'mediafire'
  | 'mega'
  | 'qbittorrent';

export interface DownloadEngineLimits {
  primary: number;
  aria2: number;
  mediafire: number;
  mega: number;
  qbittorrent: number;
}

export interface DownloadLimitsConfig {
  maxGlobalConcurrent: number;
  engineLimits: DownloadEngineLimits;
  aria2ConnectionsPerDownload: number;
}

export interface DownloadQueueStats {
  activeTotal: number;
  queuedTotal: number;
  effectiveLimits: DownloadEngineLimits;
  activeByBucket: DownloadEngineLimits;
  queuedByBucket: DownloadEngineLimits;
  externalActiveRemoteTorrents: number;
}

export interface DownloadManagerSnapshot {
  tasks: DownloadTask[];
  downloadFolder: string;
  maxConcurrent: number;
  downloadLimits?: DownloadLimitsConfig;
  queueStats?: DownloadQueueStats;
  torrentConfig: TorrentIntegrationConfig;
  torrentConnected: boolean;
  torrentVersion?: string | null;
  torrentWebApiVersion?: string | null;
  torrentError?: string | null;
  torrentConnectionState?: QbitConnectionState;
  torrentConnectionDetail?: QbitConnectionDetail;
  qbitLifecyclePrefs?: QbitLifecyclePreferences;
  aria2Available?: boolean;
  aria2RpcReady?: boolean;
  aria2Version?: string | null;
  historyCount?: number;
}

export type DownloadHistoryStatus = 'completed' | 'failed' | 'cancelled';

export interface DownloadHistoryRecord {
  id: string;
  taskId: string;
  title: string;
  fileName: string;
  source: DownloadSourceType;
  engine: DownloadEngineType;
  channelGroup: string;
  status: DownloadHistoryStatus;
  totalBytes: number;
  downloadedBytes: number;
  averageSpeedBytesPerSec: number | null;
  durationMs: number | null;
  destinationFolder?: string | null;
  savePath?: string | null;
  fileAvailable?: boolean;
  errorSummary?: string | null;
  startedAt: number | null;
  completedAt: number;
  createdAt: number;
}

export interface DownloadHistoryFilter {
  search?: string;
  status?: 'all' | DownloadHistoryStatus;
  engine?: 'all' | DownloadEngineType;
}

export interface DownloadStatisticsEngineBreakdown {
  engine: DownloadEngineType;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  totalCompletedBytes: number;
}

export interface DownloadDailyActivityPoint {
  dateKey: string;
  label: string;
  completedCount: number;
  totalBytes: number;
}

export interface DownloadStatisticsSummary {
  totalDownloads: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  totalCompletedBytes: number;
  totalRecordedBytes: number;
  overallAverageSpeedBytesPerSec: number | null;
  byEngine: DownloadStatisticsEngineBreakdown[];
  recentDailyActivity: DownloadDailyActivityPoint[];
}

export type QbitSetupStage =
  | 'idle'
  | 'checking_dependencies'
  | 'detecting_qbit'
  | 'fetching_release'
  | 'ready'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'configuring'
  | 'waiting_for_close'
  | 'completed'
  | 'error';

export type QbitSetupActionNeeded =
  | 'install_required'
  | 'update_available'
  | 'up_to_date'
  | 'newer_installed'
  | 'close_required_for_update'
  | 'unknown_latest';

export interface QbitReleaseInfo {
  version: string;
  tagName: string;
  publishedAt: string | null;
  releaseUrl: string;
  assetName: string;
  assetUrl: string;
  assetSizeBytes: number;
  expectedSha256: string | null;
  source: 'github_api' | 'official_website' | 'unavailable';
}

export interface QbitVerificationInfo {
  sha256Actual: string | null;
  sha256Expected: string | null;
  sha256Verified: boolean;
  signatureStatus: string;
  publisher: string | null;
  signatureVerified: boolean;
}

export interface QbitWebUiConfigInfo {
  iniPath: string | null;
  configFound: boolean;
  webUiEnabled: boolean;
  address: string;
  port: number;
  username: string;
  isLoopbackOnly: boolean;
}

export interface QbitSetupState {
  stage: QbitSetupStage;
  actionNeeded: QbitSetupActionNeeded | null;
  platformSupported: boolean;
  installed: boolean;
  installedVersion: string | null;
  executablePath: string | null;
  isRunning: boolean;
  latestRelease: QbitReleaseInfo | null;
  releaseError: string | null;
  releaseErrorCode: 'offline' | 'rate_limited' | 'asset_missing' | 'http_error' | null;
  downloadProgress: {
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    speedBytesPerSec: number;
    etaSeconds: number | null;
  } | null;
  verification: QbitVerificationInfo | null;
  webUiConfig: QbitWebUiConfigInfo;
  webUiVerifiedConnected: boolean;
  error: string | null;
  statusMessage: string;
  officialDownloadUrl: string;
  shouldPromptOnFirstLaunch: boolean;
  firstLaunchDismissed: boolean;
  lastCheckedAt: number | null;
}

export type CloseBehaviorMode = 'minimize-to-tray' | 'exit';

export type HardwareTechStatus =
  | 'supported'
  | 'detected'
  | 'active'
  | 'unsupported'
  | 'unavailable'
  | 'requires_game_integration'
  | 'requires_driver_or_sdk';

export interface GpuTechnologyFeature {
  id: string;
  name: string;
  vendor: 'NVIDIA' | 'AMD' | 'Intel' | string;
  status: HardwareTechStatus;
  hardwareSupported: boolean;
  activeState: boolean | null;
  detail: string;
}

export interface GpuCapabilitiesProfile {
  gpuId: string;
  model: string | null;
  vendor: string;
  architecture: string | null;
  driverVersion: string | null;
  resizableBarActive: boolean | null;
  isIntegrated: boolean;
  features: GpuTechnologyFeature[];
}

export interface DisplayMonitorInfo {
  id: string;
  model: string;
  isPrimary: boolean;
  width: number | null;
  height: number | null;
  resolutionText: string | null;
  refreshRateHz: number | null;
  connectionType: string | null;
  builtin: boolean;
}

export interface DisplayCapabilitiesProfile {
  monitors: DisplayMonitorInfo[];
  primaryMonitor: DisplayMonitorInfo | null;
  activeRenderingGpu: string | null;
  directXVersion: string | null;
  hagsStatus: string | null;
  windowsGameMode: string | null;
  hdrSupported: boolean | null;
  hdrActive: boolean | null;
  vrrSupported: boolean | null;
  vrrActive: boolean | null;
}

export interface LaptopCapabilitiesProfile {
  isLaptopOrBatteryDevice: boolean;
  batteryPercent: number | null;
  acConnected: boolean | null;
  isCharging: boolean | null;
  batteryHealthPercent: number | null;
  powerPlan: string | null;
  hybridGpuMode: string | null;
}

export interface HardwareCpuMetrics {
  model: string | null;
  manufacturer: string | null;
  series?: string | null;
  generation?: string | null;
  usagePercent: number | null;
  temperatureCelsius: number | null;
  clockSpeedGhz: number | null;
  physicalCores: number | null;
  logicalThreads: number | null;
  powerWatts: number | null;
  voltageVolts?: number | null;
  coreLoads: number[];
}

export interface HardwareGpuMetrics {
  id: string;
  model: string | null;
  manufacturer: string | null;
  utilizationPercent: number | null;
  temperatureCelsius: number | null;
  hotspotTempCelsius?: number | null;
  vramUsedMB: number | null;
  vramTotalMB: number | null;
  clockSpeedMhz: number | null;
  memoryClockMhz?: number | null;
  fanSpeedPercent: number | null;
  fanSpeedRpm: number | null;
  powerWatts: number | null;
}

export interface HardwareRamMetrics {
  totalBytes: number | null;
  usedBytes: number | null;
  availableBytes: number | null;
  usagePercent: number | null;
  memoryType: string | null;
  speedMhz: number | null;
  populatedSlots?: number | null;
  channelMode?: string | null;
}

export interface HardwareStorageDriveMetrics {
  id: string;
  name: string;
  model: string | null;
  mount: string | null;
  volumeLabel?: string | null;
  fileSystem?: string | null;
  physicalDiskId?: string | null;
  physicalDiskModel?: string | null;
  isExternal?: boolean | null;
  driveType: string | null;
  totalBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
  usagePercent: number | null;
  readBytesPerSec: number | null;
  writeBytesPerSec: number | null;
  temperatureCelsius: number | null;
}

export interface HardwarePhysicalDiskInfo {
  id: string;
  diskNumber?: string;
  device: string | null;
  model: string;
  driveType: string;
  interfaceType: string | null;
  isExternal: boolean | null;
  totalBytes: number | null;
  totalGB: number | null;
  partitionIds: string[];
  partitionCount: number;
  temperatureCelsius?: number | null;
  readBytesPerSec?: number | null;
  writeBytesPerSec?: number | null;
}

export interface HardwareOsMetadata {
  osName: string;
  osPlatform: string;
  osDistro: string | null;
  osEdition: string | null;
  osVersion: string | null;
  osBuild: string | null;
  osRelease: string | null;
  osArch: string | null;
}

export interface HardwareNetworkInterfaceMetrics {
  iface: string;
  displayName: string;
  type: string | null;
  operstate: string | null;
  downloadBytesPerSec: number | null;
  uploadBytesPerSec: number | null;
  totalRxBytes: number | null;
  totalTxBytes: number | null;
  speedMbps: number | null;
  isActive: boolean;
}

export interface LiveFanTelemetryItem {
  id: string;
  name: string;
  rpm: number | null;
  percent: number | null;
  source: string;
}

export interface LiveExtraTempItem {
  id: string;
  name: string;
  category: 'motherboard' | 'chipset' | 'storage' | 'vrm' | 'gpu_hotspot' | 'vram' | 'other';
  celsius: number;
  source: string;
}

export type MetricAvailabilityState =
  | 'available'
  | 'unsupported'
  | 'permission_required'
  | 'temporarily_unavailable'
  | 'detection_failed';

export interface MetricAvailabilityItem {
  state: MetricAvailabilityState;
  reason: string;
  source: string | null;
}

export interface HardwareMonitorSnapshot {
  timestamp: number;
  platform: string;
  os?: HardwareOsMetadata | null;
  hostname: string | null;
  uptimeSeconds: number | null;
  isMonitoring: boolean;
  intervalMs: number;
  cpu: HardwareCpuMetrics;
  gpus: HardwareGpuMetrics[];
  ram: HardwareRamMetrics;
  physicalDisks?: HardwarePhysicalDiskInfo[];
  storage: HardwareStorageDriveMetrics[];
  storageTotals: {
    physicalDriveCount?: number | null;
    partitionCount?: number | null;
    totalBytes: number | null;
    usedBytes: number | null;
    freeBytes: number | null;
    usagePercent: number | null;
    readBytesPerSec: number | null;
    writeBytesPerSec: number | null;
  };
  network: {
    activeInterface: HardwareNetworkInterfaceMetrics | null;
    interfaces: HardwareNetworkInterfaceMetrics[];
    totalDownloadBytesPerSec: number | null;
    totalUploadBytesPerSec: number | null;
    scope?: 'single' | 'multi_physical' | 'virtual_fallback' | 'disconnected';
    countedInterfaceCount?: number;
  };
  liveSensors?: {
    fans: LiveFanTelemetryItem[];
    extraTemps: LiveExtraTempItem[];
    source: string | null;
  } | null;
  capabilities?: {
    gpuTechnologies: GpuCapabilitiesProfile[];
    display: DisplayCapabilitiesProfile | null;
    laptop: LaptopCapabilitiesProfile | null;
  } | null;
  metricAvailability?: Record<string, MetricAvailabilityItem> | null;
}

export type PerformanceMode = 'eco' | 'balanced' | 'performance';

export interface PerformanceAdvancedSettings {
  pauseBackgroundWhenMinimized: boolean;
  reduceVisualEffects: boolean;
  hardwareMonitorIntervalMs: 'auto' | 1000 | 1500 | 2000 | 3000 | 5000;
  downloadUiThrottleMs: 'auto' | 200 | 350 | 750;
  adaptiveTorrentPolling: boolean;
  deferBackgroundChecks: boolean;
}

export interface EffectivePerformanceConfig {
  mode: PerformanceMode;
  pauseBackgroundWhenMinimized: boolean;
  reduceVisualEffects: boolean;
  hardwarePollIntervalMs: number;
  topBarTelemetryIntervalMs: number;
  downloadUiThrottleMs: number;
  torrentActivePollMs: number;
  torrentIdlePollMs: number;
  adaptiveTorrentPolling: boolean;
  deferBackgroundChecks: boolean;
  disableHeavyAnimations: boolean;
  maxImageCacheEntries: number;
}

export interface InternalPerfProcessMetric {
  pid: number;
  type: string;
  name: string;
  cpuPercent: number;
  rssMB: number;
}

export interface InternalPerfMetricsSnapshot {
  sampledAt: number;
  mainCpuPercent: number;
  rendererCpuPercent?: number | null;
  gpuCpuPercent?: number | null;
  mainProcessRssMB: number;
  mainHeapUsedMB: number;
  rendererRssMB: number;
  gpuProcessRssMB: number;
  totalAppRssMB: number;
  processCount: number;
  processes: InternalPerfProcessMetric[];
  windowHidden: boolean;
  pollers: {
    hardwareMonitorActive: boolean;
    hardwarePausedByHide: boolean;
    hardwareIntervalMs: number | null;
    lastHardwareSampleMs: number | null;
    torrentPollerActive: boolean;
    torrentPollIntervalMs: number | null;
    activeDownloadsCount: number;
    gamingSessionActive?: boolean;
  };
}

export type Aria2SetupStage =
  | 'idle'
  | 'checking'
  | 'ready'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'configuring'
  | 'cancelled'
  | 'error';

export type Aria2ActionNeeded =
  | 'up_to_date'
  | 'newer_installed'
  | 'update_available'
  | 'manual_update'
  | 'install_required'
  | 'repair_required'
  | 'manual_required'
  | 'unknown';

export type Aria2RpcState =
  | 'not_installed'
  | 'binary_unhealthy'
  | 'daemon_stopped'
  | 'daemon_starting'
  | 'rpc_verified'
  | 'rpc_unreachable'
  | 'startup_timeout'
  | 'daemon_crashed';

export interface Aria2ReleaseInfo {
  version: string;
  tagName: string;
  assetName: string | null;
  downloadUrl: string | null;
  size: number;
  checksumUrl: string | null;
  expectedSha256: string | null;
  publishedAt: string | null;
  releaseUrl: string;
  packageKind: 'zip' | 'package_manager';
  platformSupportedAsset: boolean;
}

export interface Aria2SetupState {
  stage: Aria2SetupStage;
  installed: boolean;
  healthy: boolean;
  verified: boolean;
  executablePath: string | null;
  installSource: 'managed' | 'system' | null;
  installedVersion: string | null;
  latestRelease: Aria2ReleaseInfo | null;
  actionNeeded: Aria2ActionNeeded;
  updateAvailable: boolean;
  newerInstalled: boolean;
  supportsAutoInstall?: boolean;
  supportsAutoUpdate?: boolean;
  manualInstallCommand?: string | null;
  platform: string;
  arch: string;
  licenseId: string;
  officialReleasesUrl: string;
  officialDocsUrl: string;
  progressPercent: number | null;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  statusMessage: string | null;
  error: string | null;
  lastCheckedAt: number | null;
  lastVerifiedAt: number | null;
  rpcReady: boolean;
  rpcState?: Aria2RpcState;
  processRunning: boolean;
  recentlyInstalled: boolean;
  recentlyUpdated: boolean;
  checksumVerified: boolean;
  sha256Actual: string | null;
  backupAvailable: boolean;
  platformNote: string | null;
}

export type ComponentId = 'qbittorrent' | 'aria2';

export type ComponentStatusBadge =
  | 'Ready'
  | 'Installed'
  | 'Updated'
  | 'Optional'
  | 'Limited'
  | 'Unsupported'
  | 'Failed';

export type ComponentActionNeeded =
  | 'none'
  | 'install'
  | 'update'
  | 'repair'
  | 'verify'
  | 'configure'
  | 'manual'
  | 'unsupported';

export interface ManagedComponentInfo {
  id: ComponentId;
  name: string;
  category: 'download_engine';
  required: boolean;
  optional: boolean;
  skipped: boolean;
  status: ComponentStatusBadge;
  rawStage: string;
  installed: boolean;
  healthy: boolean;
  verified: boolean;
  executablePath: string | null;
  installedVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  newerInstalled: boolean;
  actionNeeded: ComponentActionNeeded;
  busy: boolean;
  progress: number | null;
  error: string | null;
  statusMessage: string | null;
  limitations: string[];
  privilegesNote: string | null;
  licenseId: string;
  officialUrl: string;
  lastCheckedAt: number | null;
  verifiedAt: number | null;
  metadata?: Record<string, unknown>;
}

export interface ComponentMigrationState {
  onboardingCompleted: boolean;
  setupSchemaVersion: number;
  targetSchemaVersion: number;
  isExistingUserUpgrade: boolean;
  shouldShowBanner: boolean;
  pendingComponentIds: ComponentId[];
}

export interface ComponentManagerSnapshot {
  schemaVersion: number;
  platform: string;
  components: ManagedComponentInfo[];
  summary: {
    total: number;
    readyCount: number;
    limitedCount: number;
    optionalCount: number;
    failedCount: number;
    unsupportedCount: number;
    updatesAvailableCount: number;
  };
  migration: ComponentMigrationState;
}

export interface DiskDriveSpaceInfo {
  id: string;
  label: string;
  mount: string;
  volumeLabel?: string | null;
  fileSystem?: string | null;
  physicalDiskId?: string | null;
  physicalDiskNumber?: string | null;
  physicalDiskModel?: string | null;
  driveType?: string | null;
  isExternal?: boolean | null;
  totalBytes?: number | null;
  usedBytes?: number | null;
  freeBytes?: number | null;
  usedSpaceGB?: number | null;
  freeSpaceGB: number;
  totalSpaceGB: number;
  usagePercent?: number | null;
  isDownloadDrive?: boolean;
}

export type OverlayMetricId =
  | 'fps'
  | 'frametime'
  | 'fps_avg'
  | 'fps_1_low'
  | 'cpu_usage'
  | 'cpu_temp'
  | 'cpu_freq'
  | 'gpu_usage'
  | 'gpu_temp'
  | 'gpu_freq'
  | 'gpu_power'
  | 'vram_usage'
  | 'ram_usage'
  | 'net_down'
  | 'net_up';

export type OverlayMetricGroup = 'performance' | 'cpu' | 'gpu' | 'memory' | 'network';

export interface OverlayMetricConfig {
  id: OverlayMetricId;
  enabled: boolean;
  order: number;
  group: OverlayMetricGroup;
  showGraph: boolean;
  warningThreshold: number | null;
  colorOverride: string | null;
}

export type OverlayThemeId = 'glass' | 'dark' | 'pure_black' | 'light' | 'custom';
export type OverlayFontFamily = 'mono' | 'system' | 'display' | 'inter';
export type OverlayFontWeight = 'normal' | 'medium' | 'semibold' | 'bold';
export type OverlayShadowIntensity = 'none' | 'subtle' | 'medium' | 'strong';
export type OverlayLayoutMode = 'compact' | 'detailed' | 'custom';
export type OverlayColumnsMode = 1 | 2 | 3 | 'auto';
export type OverlayAnchor =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center'
  | 'bottom-center'
  | 'custom';

export interface OverlayVisualConfig {
  theme: OverlayThemeId;
  backgroundColor: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  graphColor: string;
  warningColor: string;
  criticalColor: string;
  borderColor: string;
  opacity: number;
  blurIntensity: number;
  fontFamily: OverlayFontFamily;
  fontSize: number;
  fontWeight: OverlayFontWeight;
  borderRadius: number;
  borderWidth: number;
  padding: number;
  rowGap: number;
  shadowIntensity: OverlayShadowIntensity;
  layoutMode: OverlayLayoutMode;
  columns: OverlayColumnsMode;
  showMetricLabels: boolean;
  showGraphs: boolean;
  showHeader: boolean;
  hideUnavailableMetrics: boolean;
}

export interface OverlayPositionConfig {
  anchor: OverlayAnchor;
  x: number;
  y: number;
  width: number;
  height: number;
  displayId: string;
  uiScale: number;
  respectDpiScaling: boolean;
  alwaysOnTop: boolean;
  clickThrough: boolean;
}

export interface OverlayPerGameRule {
  id: string;
  processName: string;
  gameTitle: string;
  action: 'show' | 'hide' | 'use-profile';
  profileId: string | null;
  enabled: boolean;
}

export type OverlayOperationMode = 'in-game' | 'desktop' | 'both';
export type OverlayFpsSourceMode = 'auto' | 'custom_file' | 'disabled';

export interface OverlayHotkeysConfig {
  toggleVisibility: string;
  togglePauseMonitoring: string;
  toggleClickThrough: string;
}

export interface OverlayBehaviorConfig {
  mode: OverlayOperationMode;
  startWithOs: boolean;
  startMonitoringOnLaunch: boolean;
  showOnlyWhenGameRunning: boolean;
  showOnDesktopWithoutGames: boolean;
  destroyWindowWhenHidden: boolean;
  updateIntervalMs: number;
  gameWatchIntervalMs: number;
  fpsSourceMode: OverlayFpsSourceMode;
  fpsTelemetryPath: string;
  autoHideApps: string[];
  perGameRules: OverlayPerGameRule[];
  hotkeys: OverlayHotkeysConfig;
}

export interface OverlayProfile {
  id: string;
  name: string;
  isDefault: boolean;
  metrics: OverlayMetricConfig[];
  visual: OverlayVisualConfig;
  position: OverlayPositionConfig;
}

export interface OverlayConfig {
  schemaVersion: number;
  enabled: boolean;
  visible: boolean;
  monitoringPaused: boolean;
  activeProfileId: string;
  profiles: OverlayProfile[];
  behavior: OverlayBehaviorConfig;
}

export interface OverlayDisplayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayDisplayInfo {
  id: string;
  label: string;
  isPrimary: boolean;
  scaleFactor: number;
  bounds: OverlayDisplayBounds;
  workArea: OverlayDisplayBounds;
}

export interface OverlayPlatformCompatibility {
  platform: string;
  displayServer: string;
  supportsDesktopOverlay: boolean;
  supportsInGameBorderless: boolean;
  supportsInGameExclusiveFullscreen: boolean;
  supportsClickThrough: boolean;
  supportsTransparency: boolean;
  supportsBlur: boolean;
  supportsGlobalHotkeys: boolean;
  supportsPositioning: boolean;
  fpsMethod: 'external_only' | 'unavailable';
  notes: string[];
}

export type OverlayMetricState =
  | 'live'
  | 'unavailable'
  | 'unsupported'
  | 'permission_required'
  | 'error';

export interface OverlayMetricStatusInfo {
  state: OverlayMetricState;
  reason: string;
}

export interface TelemetryProviderConsentInfo {
  providerId: string;
  name: string;
  license: string;
  sourceUrl: string;
  downloadSizeApprox: string;
  permissionsRequired: string;
  compatibility: string;
  resourceImpact: string;
  installMethod: string;
}

export interface TelemetryProviderState {
  platform: string;
  providerId: 'presentmon' | 'mangohud' | 'macos_native' | string;
  providerName: string;
  installed: boolean;
  version: string | null;
  executablePath: string | null;
  permissionState: OverlayMetricState;
  permissionReason: string | null;
  isAdmin?: boolean | null;
  isPerfLogUser?: boolean | null;
  mangohudLogDir: string | null;
  confPath?: string | null;
  installInProgress: boolean;
  lastInstallError: string | null;
  sessionActive: boolean;
  sessionPid: number | null;
  sessionError: string | null;
  lastCheckedAt: number | null;
  consentInfo: TelemetryProviderConsentInfo;
}

export interface TelemetryProviderActionResult {
  ok: boolean;
  status?: string;
  error?: string;
  executablePath?: string;
  version?: string | null;
  confPath?: string;
  logDir?: string;
  relogonRequired?: boolean;
  account?: string;
  consentInfo?: TelemetryProviderConsentInfo;
  runtimeState?: OverlayRuntimeState;
}

export interface OverlayFpsStatus {
  available: boolean;
  state?: OverlayMetricState;
  fps: number | null;
  frametimeMs: number | null;
  fpsAvg: number | null;
  fps1Low: number | null;
  source: string | null;
  reason: string | null;
}

export interface OverlayResourceStats {
  overlayRssMB: number | null;
  overlayCpuPercent: number | null;
  mainCpuPercent?: number | null;
  mainRssMB: number | null;
  totalAppRssMB: number | null;
  activeTimers: number;
  activeWatchers?: number;
  providerSessionActive?: boolean;
  providerPid?: number | null;
  lastPayloadBytes: number;
  windowCreated: boolean;
}

export interface OverlayMatchedGameInfo {
  pid?: number;
  processName: string;
  gameTitle: string;
  action: 'show' | 'hide' | 'use-profile';
  profileId: string | null;
  matchedBy?: string;
}

export interface OverlayRuntimeState {
  config: OverlayConfig;
  effectiveProfileId: string;
  shouldDisplay: boolean;
  windowCreated: boolean;
  windowVisible: boolean;
  backgroundActive: boolean;
  monitoringActive: boolean;
  monitoringPaused: boolean;
  activeGame: OverlayMatchedGameInfo | null;
  autoHideApp: string | null;
  activeProcessCount: number;
  compatibility: OverlayPlatformCompatibility;
  displays: OverlayDisplayInfo[];
  providerState?: TelemetryProviderState;
  metricStates?: Record<OverlayMetricId, OverlayMetricStatusInfo>;
  fpsStatus: OverlayFpsStatus;
  lastError: string | null;
  resourceStats: OverlayResourceStats;
}

