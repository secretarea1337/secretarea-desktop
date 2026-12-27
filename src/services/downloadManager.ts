import type {
  DownloadHistoryRecord,
  DownloadLimitsConfig,
  DownloadManagerSnapshot,
  DownloadQueueStats,
  DownloadSourceType,
  DownloadTask,
  GameItem,
  MirrorLink,
  QbitLifecyclePreferences,
  SheetTabKey,
  TorrentConnectionTestResult,
  TorrentDetectionResult,
  TorrentIntegrationConfig,
} from '../types';

export interface StartDownloadPayload {
  url: string;
  title?: string;
  channelGroup?: string;
  coverImage?: string;
  gameId?: string;
  gameTab?: SheetTabKey;
}

export interface SecretAreaDownloadsBridge {
  getState: () => Promise<DownloadManagerSnapshot | null>;
  start: (payload: StartDownloadPayload) => Promise<DownloadTask>;
  addTorrentFile: () => Promise<DownloadTask | null>;
  pause: (id: string) => Promise<DownloadManagerSnapshot | null>;
  resume: (id: string) => Promise<DownloadManagerSnapshot | null>;
  cancel: (id: string) => Promise<DownloadManagerSnapshot | null>;
  retry: (id: string) => Promise<DownloadManagerSnapshot | null>;
  remove: (id: string, deleteFiles?: boolean, confirmed?: boolean) => Promise<DownloadManagerSnapshot | null>;
  clearCompleted: () => Promise<DownloadManagerSnapshot | null>;
  chooseFolder: () => Promise<DownloadManagerSnapshot | null>;
  openFolder: (id?: string) => Promise<boolean>;
  openFile: (id: string) => Promise<boolean>;
  openExternal: (url: string) => Promise<boolean>;
  detectTorrentClient: () => Promise<TorrentDetectionResult | null>;
  saveTorrentConfig: (
    cfg: Partial<TorrentIntegrationConfig>
  ) => Promise<DownloadManagerSnapshot | null>;
  testTorrentConnection: (
    cfg?: Partial<TorrentIntegrationConfig>
  ) => Promise<TorrentConnectionTestResult | null>;
  reconnectTorrent: () => Promise<DownloadManagerSnapshot | null>;
  startQbitBackground: () => Promise<DownloadManagerSnapshot | null>;
  quitQbit: () => Promise<{ ok: boolean; processRunning?: boolean; snapshot?: DownloadManagerSnapshot } | null>;
  applyDetectedPort: (port: number) => Promise<DownloadManagerSnapshot | null>;
  saveQbitLifecyclePrefs: (
    prefs: Partial<QbitLifecyclePreferences>
  ) => Promise<DownloadManagerSnapshot | null>;
  getLimits?: () => Promise<DownloadLimitsConfig | null>;
  saveLimits?: (limits: Partial<DownloadLimitsConfig>) => Promise<DownloadManagerSnapshot | null>;
  restoreDefaultLimits?: () => Promise<DownloadManagerSnapshot | null>;
  ensureConnected?: () => Promise<DownloadManagerSnapshot | null>;
  notifyNetworkOnline?: () => Promise<DownloadManagerSnapshot | null>;
  getHistory?: () => Promise<DownloadHistoryRecord[]>;
  removeHistoryItems?: (ids: string[]) => Promise<DownloadHistoryRecord[]>;
  clearHistory?: () => Promise<DownloadHistoryRecord[]>;
  openHistoryFile?: (historyId: string) => Promise<boolean>;
  openHistoryFolder?: (historyId: string) => Promise<boolean>;
  onHistoryUpdated?: (callback: (records: DownloadHistoryRecord[]) => void) => () => void;
  onUpdated: (callback: (snapshot: DownloadManagerSnapshot) => void) => () => void;
}

interface SecretAreaDesktopWithDownloads {
  isDesktop?: boolean;
  downloads?: SecretAreaDownloadsBridge;
}

export function getDesktopDownloadsBridge(): SecretAreaDownloadsBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    secretAreaDesktop?: SecretAreaDesktopWithDownloads;
  };
  if (!win.secretAreaDesktop?.isDesktop || !win.secretAreaDesktop?.downloads) {
    return null;
  }
  return win.secretAreaDesktop.downloads;
}

export const DEFAULT_TORRENT_CONFIG: TorrentIntegrationConfig = {
  enabled: false,
  host: '127.0.0.1',
  port: 8080,
  username: 'admin',
  password: '',
  apiKey: '',
  hasSavedPassword: false,
  hasSavedApiKey: false,
  pollIntervalMs: 1500,
};

export const DEFAULT_QBIT_LIFECYCLE_PREFS: QbitLifecyclePreferences = {
  autoStartQbit: true,
  keepQbitRunningOnClose: true,
  launchQbitMinimized: true,
  autoReconnect: true,
};

export const DOWNLOAD_LIMIT_BOUNDS = {
  maxGlobalConcurrent: { min: 1, max: 20, default: 6 },
  engineLimit: { min: 1, max: 10 },
  aria2ConnectionsPerDownload: { min: 1, max: 16, default: 8 },
} as const;

export const DEFAULT_DOWNLOAD_LIMITS: DownloadLimitsConfig = {
  maxGlobalConcurrent: 6,
  engineLimits: {
    primary: 3,
    aria2: 2,
    mediafire: 3,
    mega: 2,
    qbittorrent: 2,
  },
  aria2ConnectionsPerDownload: 8,
};

export const EMPTY_DOWNLOAD_QUEUE_STATS: DownloadQueueStats = {
  activeTotal: 0,
  queuedTotal: 0,
  effectiveLimits: { ...DEFAULT_DOWNLOAD_LIMITS.engineLimits },
  activeByBucket: { primary: 0, aria2: 0, mediafire: 0, mega: 0, qbittorrent: 0 },
  queuedByBucket: { primary: 0, aria2: 0, mediafire: 0, mega: 0, qbittorrent: 0 },
  externalActiveRemoteTorrents: 0,
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function clampDownloadLimits(
  raw?: Partial<DownloadLimitsConfig> | null,
  fallback: DownloadLimitsConfig = DEFAULT_DOWNLOAD_LIMITS
): DownloadLimitsConfig {
  const base = fallback || DEFAULT_DOWNLOAD_LIMITS;
  const rawEngines = raw?.engineLimits || ({} as Partial<DownloadLimitsConfig['engineLimits']>);
  const baseEngines = base.engineLimits || DEFAULT_DOWNLOAD_LIMITS.engineLimits;
  return {
    maxGlobalConcurrent: clampInt(
      raw?.maxGlobalConcurrent,
      DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.min,
      DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.max,
      base.maxGlobalConcurrent
    ),
    engineLimits: {
      primary: clampInt(rawEngines.primary, 1, 10, baseEngines.primary),
      aria2: clampInt(rawEngines.aria2, 1, 10, baseEngines.aria2),
      mediafire: clampInt(rawEngines.mediafire, 1, 10, baseEngines.mediafire),
      mega: clampInt(rawEngines.mega, 1, 10, baseEngines.mega),
      qbittorrent: clampInt(rawEngines.qbittorrent, 1, 10, baseEngines.qbittorrent),
    },
    aria2ConnectionsPerDownload: clampInt(
      raw?.aria2ConnectionsPerDownload,
      DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.min,
      DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.max,
      base.aria2ConnectionsPerDownload
    ),
  };
}

export const EMPTY_DOWNLOAD_SNAPSHOT: DownloadManagerSnapshot = {
  tasks: [],
  downloadFolder: '',
  maxConcurrent: DEFAULT_DOWNLOAD_LIMITS.maxGlobalConcurrent,
  downloadLimits: {
    ...DEFAULT_DOWNLOAD_LIMITS,
    engineLimits: { ...DEFAULT_DOWNLOAD_LIMITS.engineLimits },
  },
  queueStats: {
    ...EMPTY_DOWNLOAD_QUEUE_STATS,
    effectiveLimits: { ...DEFAULT_DOWNLOAD_LIMITS.engineLimits },
    activeByBucket: { primary: 0, aria2: 0, mediafire: 0, mega: 0, qbittorrent: 0 },
    queuedByBucket: { primary: 0, aria2: 0, mediafire: 0, mega: 0, qbittorrent: 0 },
  },
  torrentConfig: DEFAULT_TORRENT_CONFIG,
  torrentConnected: false,
  torrentVersion: null,
  torrentWebApiVersion: null,
  torrentError: null,
  torrentConnectionState: 'idle',
  torrentConnectionDetail: {
    reasonCode: 'disabled',
    hint: null,
    processRunning: false,
    processName: null,
    managedByApp: false,
    webUiEnabledInConfig: null,
    detectedConfigPort: null,
    detectedOpenPorts: [],
    httpsEnabledInConfig: false,
    attempt: 0,
    maxAttempts: 0,
    lastConnectedAt: null,
  },
  qbitLifecyclePrefs: DEFAULT_QBIT_LIFECYCLE_PREFS,
  aria2Available: false,
  aria2RpcReady: false,
  aria2Version: null,
};

const WEB_DOWNLOADS_STORAGE_KEY = 'secretarea_web_downloads_v1';
const WEB_TORRENT_CFG_STORAGE_KEY = 'secretarea_web_qbit_cfg_v1';
const WEB_DOWNLOAD_LIMITS_STORAGE_KEY = 'secretarea_web_download_limits_v1';

export function loadWebFallbackDownloadLimits(): DownloadLimitsConfig {
  if (typeof window === 'undefined') return DEFAULT_DOWNLOAD_LIMITS;
  try {
    const raw = window.localStorage.getItem(WEB_DOWNLOAD_LIMITS_STORAGE_KEY);
    if (!raw) return DEFAULT_DOWNLOAD_LIMITS;
    return clampDownloadLimits(JSON.parse(raw) as Partial<DownloadLimitsConfig>);
  } catch {
    return DEFAULT_DOWNLOAD_LIMITS;
  }
}

export function saveWebFallbackDownloadLimits(limits: DownloadLimitsConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      WEB_DOWNLOAD_LIMITS_STORAGE_KEY,
      JSON.stringify(clampDownloadLimits(limits))
    );
  } catch {
    // ignore storage quota errors
  }
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === 'localhost' ||
    clean === '::1' ||
    clean === '[::1]'
  );
}

export function detectDownloadSourceFromUrl(
  rawUrl: string,
  channelGroup?: string
): DownloadSourceType {
  const lower = rawUrl.trim().toLowerCase();
  const groupLower = (channelGroup || '').toLowerCase();
  if (
    lower.startsWith('magnet:') ||
    /\.torrent(\?|$)/i.test(lower)
  ) {
    return 'qbittorrent';
  }
  if (lower.startsWith('ftp://')) {
    return 'ftp';
  }
  if (lower.includes('mediafire.com') || groupLower.includes('mediafire')) {
    return 'mediafire';
  }
  if (lower.includes('mega.nz') || lower.includes('mega.co.nz') || groupLower.includes('mega')) {
    return 'mega';
  }
  if (
    groupLower.includes('magnet') ||
    groupLower.includes('torrent') ||
    groupLower.includes('utorrent')
  ) {
    return 'qbittorrent';
  }
  return 'direct';
}

export function isValidDownloadInputUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  if (/^magnet:\?/i.test(trimmed)) return !/\s/.test(trimmed);
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'ftp:'
    );
  } catch {
    return false;
  }
}

export function isSafeExternalBrowserUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeCoverImageSrc(rawUrl?: string | null): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return undefined;
  }
  if (/^(?:\/assets\/|\.\/assets\/|assets\/|img\/)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if ((proto === 'http:' || proto === 'https:') && !parsed.username && !parsed.password) {
      return trimmed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function buildMirrorDownloadPayload(
  mirror: MirrorLink,
  game: GameItem
): StartDownloadPayload {
  const sameLabel =
    mirror.label.trim().toLowerCase() === game.name.trim().toLowerCase();
  const title = sameLabel ? game.name : `${game.name} — ${mirror.label}`;
  return {
    url: mirror.url,
    title,
    channelGroup: mirror.group,
    coverImage: game.coverImage || undefined,
    gameId: game.id,
    gameTab: game.tab,
  };
}

function extractWebMagnetDisplayName(magnetUrl: string): string {
  const match = magnetUrl.match(/[?&]dn=([^&]+)/i);
  if (!match || !match[1]) return '';
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' ')).trim();
  } catch {
    return match[1].trim();
  }
}

export function loadWebFallbackSnapshot(): DownloadManagerSnapshot {
  if (typeof window === 'undefined') return EMPTY_DOWNLOAD_SNAPSHOT;
  let tasks: DownloadTask[] = [];
  let torrentConfig: TorrentIntegrationConfig = { ...DEFAULT_TORRENT_CONFIG };
  try {
    const rawTasks = window.localStorage.getItem(WEB_DOWNLOADS_STORAGE_KEY);
    if (rawTasks) {
      const parsed = JSON.parse(rawTasks);
      if (Array.isArray(parsed)) {
        tasks = parsed.map((rawItem) => {
          if (!rawItem || typeof rawItem !== 'object') return rawItem;
          const item: DownloadTask = {
            ...(rawItem.source === 'utorrent'
              ? { ...rawItem, source: 'qbittorrent' as const }
              : rawItem),
            coverImage: sanitizeCoverImageSrc(rawItem.coverImage),
          };
          if (
            item.status === 'completed' &&
            Number(item.totalBytes || 0) === 0 &&
            Number(item.downloadedBytes || 0) === 0
          ) {
            return {
              ...item,
              status: 'queued',
              progress: 0,
              etaSeconds: null,
              completedAt: null,
              fileName:
                item.fileName === 'magnet:' && item.url
                  ? extractWebMagnetDisplayName(item.url) || item.title
                  : item.fileName,
              error:
                item.error ||
                (item.source === 'qbittorrent'
                  ? 'Handed off in Web Preview — live qBittorrent progress requires SecretArea.exe Desktop App.'
                  : 'Opened externally in Web Preview — live tracking requires SecretArea.exe Desktop App.'),
            };
          }
          return item;
        });
      }
    }
  } catch {
    // ignore
  }
  try {
    const rawCfg = window.localStorage.getItem(WEB_TORRENT_CFG_STORAGE_KEY);
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg) as Partial<TorrentIntegrationConfig>;
      torrentConfig = {
        ...DEFAULT_TORRENT_CONFIG,
        ...parsed,
        host:
          typeof parsed.host === 'string' && isLoopbackHost(parsed.host)
            ? parsed.host.trim()
            : '127.0.0.1',
        password: '',
        apiKey: '',
      };
    }
  } catch {
    // ignore
  }
  const webLimits = loadWebFallbackDownloadLimits();
  return {
    tasks,
    downloadFolder: 'Browser Downloads',
    maxConcurrent: webLimits.maxGlobalConcurrent,
    downloadLimits: webLimits,
    queueStats: {
      ...EMPTY_DOWNLOAD_QUEUE_STATS,
      effectiveLimits: {
        primary: Math.min(webLimits.engineLimits.primary, webLimits.maxGlobalConcurrent),
        aria2: Math.min(webLimits.engineLimits.aria2, webLimits.maxGlobalConcurrent),
        mediafire: Math.min(webLimits.engineLimits.mediafire, webLimits.maxGlobalConcurrent),
        mega: Math.min(webLimits.engineLimits.mega, webLimits.maxGlobalConcurrent),
        qbittorrent: Math.min(webLimits.engineLimits.qbittorrent, webLimits.maxGlobalConcurrent),
      },
    },
    torrentConfig,
    torrentConnected: false,
    torrentVersion: null,
    torrentWebApiVersion: null,
    torrentError: null,
    torrentConnectionState: 'idle',
    torrentConnectionDetail: {
      reasonCode: 'web_preview',
      hint: null,
      processRunning: false,
      processName: null,
      managedByApp: false,
      webUiEnabledInConfig: null,
      detectedConfigPort: null,
      detectedOpenPorts: [],
      httpsEnabledInConfig: false,
      attempt: 0,
      maxAttempts: 0,
      lastConnectedAt: null,
    },
    qbitLifecyclePrefs: DEFAULT_QBIT_LIFECYCLE_PREFS,
    aria2Available: false,
    aria2RpcReady: false,
    aria2Version: null,
  };
}

export function saveWebFallbackTasks(tasks: DownloadTask[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WEB_DOWNLOADS_STORAGE_KEY, JSON.stringify(tasks.slice(0, 60)));
  } catch {
    // ignore quota error
  }
}

export function saveWebFallbackTorrentConfig(cfg: Partial<TorrentIntegrationConfig>): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized: TorrentIntegrationConfig = {
      ...DEFAULT_TORRENT_CONFIG,
      ...cfg,
      host:
        typeof cfg.host === 'string' && isLoopbackHost(cfg.host)
          ? cfg.host.trim()
          : '127.0.0.1',
      password: '',
      apiKey: '',
    };
    window.localStorage.setItem(WEB_TORRENT_CFG_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore
  }
}

export function createWebFallbackTask(payload: StartDownloadPayload): DownloadTask {
  const cleanUrl = payload.url.trim();
  const source = detectDownloadSourceFromUrl(cleanUrl, payload.channelGroup);
  const magnetName = source === 'qbittorrent' ? extractWebMagnetDisplayName(cleanUrl) : '';
  const urlTail = cleanUrl.startsWith('magnet:')
    ? ''
    : cleanUrl.split('/').filter(Boolean).pop()?.split('?')[0] || '';
  const fileName =
    magnetName || (source === 'mega' ? payload.title || 'MEGA Download' : urlTail) || payload.title || 'SecretArea-Download';
  const now = Date.now();
  return {
    id: `web-${now}-${Math.random().toString(36).slice(2, 6)}`,
    title: payload.title || fileName,
    fileName,
    url: cleanUrl,
    source,
    channelGroup: payload.channelGroup || 'Direct Link',
    coverImage: sanitizeCoverImageSrc(payload.coverImage),
    gameId: payload.gameId,
    gameTab: payload.gameTab,
    status: 'queued',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    uploadSpeedBytesPerSec: 0,
    etaSeconds: null,
    savePath: '',
    canPauseResume: false,
    error:
      source === 'qbittorrent'
        ? 'Handed off to external torrent app (Web Preview cannot sync live qBittorrent progress — use SecretArea.exe Desktop App).'
        : 'Opened externally in Web Preview — live speed & progress tracking run in SecretArea.exe Desktop App.',
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 ? 0 : idx === 1 ? 0 : value >= 100 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatDownloadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  const kb = bytesPerSec / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(2)} MB/s`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  if (seconds === 0) return '0s';
  const total = Math.ceil(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}
