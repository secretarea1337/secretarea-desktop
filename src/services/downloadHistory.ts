import type {
  DownloadDailyActivityPoint,
  DownloadEngineType,
  DownloadHistoryFilter,
  DownloadHistoryRecord,
  DownloadStatisticsEngineBreakdown,
  DownloadStatisticsSummary,
  DownloadTask,
} from '../types';
import { scrubNotificationText } from './downloadNotifications';

const WEB_HISTORY_STORAGE_KEY = 'secretarea_download_history_v1';
const MAX_WEB_HISTORY_RECORDS = 500;
const ENGINES_ORDER: DownloadEngineType[] = [
  'primary',
  'aria2',
  'qbittorrent',
  'mega',
  'browser',
];

function resolveTaskEngine(task: DownloadTask): DownloadEngineType {
  if (
    task.engine === 'primary' ||
    task.engine === 'aria2' ||
    task.engine === 'qbittorrent' ||
    task.engine === 'mega' ||
    task.engine === 'browser'
  ) {
    return task.engine;
  }
  if (task.source === 'qbittorrent') return 'qbittorrent';
  if (task.source === 'mega') return 'mega';
  if (task.source === 'browser') return 'browser';
  if (task.source === 'ftp') return 'aria2';
  return 'primary';
}

export function loadWebFallbackHistory(
  storageOverride?: Pick<Storage, 'getItem'> | null
): DownloadHistoryRecord[] {
  try {
    const store = storageOverride !== undefined ? storageOverride : localStorage;
    const raw = store?.getItem(WEB_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r): r is DownloadHistoryRecord =>
          Boolean(r) &&
          typeof r.id === 'string' &&
          (r.status === 'completed' || r.status === 'failed' || r.status === 'cancelled')
      )
      .slice(0, MAX_WEB_HISTORY_RECORDS);
  } catch {
    return [];
  }
}

export function saveWebFallbackHistory(
  records: DownloadHistoryRecord[],
  storageOverride?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storageOverride !== undefined ? storageOverride : localStorage;
    store?.setItem(
      WEB_HISTORY_STORAGE_KEY,
      JSON.stringify(records.slice(0, MAX_WEB_HISTORY_RECORDS))
    );
  } catch {
    // ignore storage errors
  }
}

export function syncWebFallbackHistoryFromTasks(
  tasks: readonly DownloadTask[],
  existingHistory: readonly DownloadHistoryRecord[]
): DownloadHistoryRecord[] {
  const seenIds = new Set(existingHistory.map((r) => r.id));
  const next = [...existingHistory];
  let changed = false;

  for (const task of tasks) {
    if (
      task.status !== 'completed' &&
      task.status !== 'failed' &&
      task.status !== 'cancelled'
    ) {
      continue;
    }
    const id = `hist-${task.id}-${task.status}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const completedAt = task.completedAt || task.updatedAt || Date.now();
    const durationMs =
      typeof task.activeTransferMs === 'number' && task.activeTransferMs > 0
        ? Math.round(task.activeTransferMs)
        : null;
    const totalBytes = Math.max(0, Number(task.totalBytes || 0));
    const downloadedBytes = Math.max(0, Number(task.downloadedBytes || 0));
    const measuredBytes =
      task.status === 'completed' ? totalBytes || downloadedBytes : downloadedBytes;
    const averageSpeedBytesPerSec =
      durationMs !== null && durationMs >= 500 && measuredBytes > 0
        ? Math.round(measuredBytes / (durationMs / 1000))
        : null;

    next.unshift({
      id,
      taskId: task.id,
      title: scrubNotificationText(task.title || task.fileName || 'Download'),
      fileName: scrubNotificationText(task.fileName || task.title || 'Download'),
      source: task.source,
      engine: resolveTaskEngine(task),
      channelGroup: scrubNotificationText(task.channelGroup || 'Direct Link'),
      status: task.status,
      totalBytes,
      downloadedBytes,
      averageSpeedBytesPerSec,
      durationMs,
      destinationFolder: null,
      savePath: null,
      fileAvailable: false,
      errorSummary:
        task.status === 'failed' && task.error
          ? scrubNotificationText(task.error).slice(0, 240)
          : null,
      startedAt: task.createdAt || completedAt,
      completedAt,
      createdAt: completedAt,
    });
    changed = true;
  }

  return changed ? next.slice(0, MAX_WEB_HISTORY_RECORDS) : [...existingHistory];
}

export function filterDownloadHistory(
  records: readonly DownloadHistoryRecord[],
  filter: DownloadHistoryFilter
): DownloadHistoryRecord[] {
  const query = String(filter.search || '').trim().toLowerCase();
  const status = filter.status || 'all';
  const engine = filter.engine || 'all';

  return records.filter((rec) => {
    if (status !== 'all' && rec.status !== status) return false;
    if (engine !== 'all' && rec.engine !== engine) return false;
    if (query) {
      const hay = `${rec.title} ${rec.fileName} ${rec.channelGroup} ${rec.engine}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function paginateDownloadHistory(
  records: readonly DownloadHistoryRecord[],
  page: number,
  pageSize = 25
): {
  items: DownloadHistoryRecord[];
  page: number;
  totalPages: number;
  totalItems: number;
} {
  const safeSize = Math.max(1, pageSize);
  const totalItems = records.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(page)));
  const start = (safePage - 1) * safeSize;
  return {
    items: records.slice(start, start + safeSize),
    page: safePage,
    totalPages,
    totalItems,
  };
}

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeDownloadStatistics(
  records: readonly DownloadHistoryRecord[],
  now = Date.now(),
  locale = 'en'
): DownloadStatisticsSummary {
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let totalCompletedBytes = 0;
  let totalRecordedBytes = 0;
  let speedBytesAcc = 0;
  let speedDurationMsAcc = 0;

  const byEngineMap = new Map<DownloadEngineType, DownloadStatisticsEngineBreakdown>();
  for (const engine of ENGINES_ORDER) {
    byEngineMap.set(engine, {
      engine,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      totalCompletedBytes: 0,
    });
  }

  // Prepare last 7 local calendar days ending today
  const dailyMap = new Map<string, DownloadDailyActivityPoint>();
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(today.getTime() - offset * 86400_000);
    const key = toLocalDateKey(dt.getTime());
    let label = key.slice(5);
    try {
      label = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(dt);
    } catch {
      label = key.slice(5);
    }
    dailyMap.set(key, {
      dateKey: key,
      label,
      completedCount: 0,
      totalBytes: 0,
    });
  }

  for (const rec of records) {
    if (!rec) continue;
    const engineBucket = byEngineMap.get(rec.engine) || byEngineMap.get('primary')!;
    const completedBytes =
      rec.status === 'completed'
        ? Math.max(0, Number(rec.totalBytes || 0) || Number(rec.downloadedBytes || 0))
        : 0;
    const anyBytes =
      rec.status === 'completed'
        ? completedBytes
        : Math.max(0, Number(rec.downloadedBytes || 0));

    totalRecordedBytes += anyBytes;

    if (rec.status === 'completed') {
      completedCount += 1;
      totalCompletedBytes += completedBytes;
      engineBucket.completedCount += 1;
      engineBucket.totalCompletedBytes += completedBytes;

      if (rec.durationMs !== null && rec.durationMs >= 500 && completedBytes > 0) {
        speedBytesAcc += completedBytes;
        speedDurationMsAcc += rec.durationMs;
      }

      const dKey = toLocalDateKey(rec.completedAt || rec.createdAt || now);
      const dayBucket = dailyMap.get(dKey);
      if (dayBucket) {
        dayBucket.completedCount += 1;
        dayBucket.totalBytes += completedBytes;
      }
    } else if (rec.status === 'failed') {
      failedCount += 1;
      engineBucket.failedCount += 1;
    } else if (rec.status === 'cancelled') {
      cancelledCount += 1;
      engineBucket.cancelledCount += 1;
    }
  }

  const overallAverageSpeedBytesPerSec =
    speedBytesAcc > 0 && speedDurationMsAcc >= 500
      ? Math.round(speedBytesAcc / (speedDurationMsAcc / 1000))
      : null;

  return {
    totalDownloads: completedCount + failedCount + cancelledCount,
    completedCount,
    failedCount,
    cancelledCount,
    totalCompletedBytes,
    totalRecordedBytes,
    overallAverageSpeedBytesPerSec,
    byEngine: Array.from(byEngineMap.values()),
    recentDailyActivity: Array.from(dailyMap.values()),
  };
}

export function formatDurationMs(
  ms: number | null | undefined,
  naLabel = 'N/A'
): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
    return naLabel;
  }
  if (ms < 1000) return '<1s';
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}
