import type {
  DownloadEngineType,
  DownloadTask,
  QbitConnectionState,
} from '../types';

export type DownloadAlertKind = 'completed' | 'failed' | 'interrupted' | 'attention';

export interface DownloadAlertNotification {
  id: string;
  taskId: string | null;
  kind: DownloadAlertKind;
  title: string;
  subtitle: string;
  engine: DownloadEngineType | 'system';
  errorSummary?: string | null;
  hasFileAction?: boolean;
  timestamp: number;
  read: boolean;
  signature: string;
}

const ALERTS_STORAGE_KEY = 'secretarea_download_alerts_v1';
export const MAX_DOWNLOAD_ALERTS = 40;

export function scrubNotificationText(text: string): string {
  const cleaned = String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9._+/=-]+/gi, 'Bearer [redacted]')
    .replace(/(SID=)[^;\s]+/gi, '$1[redacted]')
    .replace(/(https?:\/\/)[^:/@\s]+:[^/@\s]+@/gi, '$1[redacted]@')
    .replace(
      /([?&](?:token|key|apikey|api_key|password|secret|auth|sig|signature|access_token)=)[^&\s]+/gi,
      '$1[redacted]'
    );
  // Strip raw long query strings inside embedded URLs
  return cleaned.replace(/(https?:\/\/[^\s?#]+)\?[^\s#]+/gi, '$1');
}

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

export function loadDownloadAlerts(
  storageOverride?: Pick<Storage, 'getItem'> | null
): DownloadAlertNotification[] {
  try {
    const store = storageOverride !== undefined ? storageOverride : localStorage;
    const raw = store?.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: DownloadAlertNotification[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id !== 'string' || !item.id.trim()) continue;
      if (
        item.kind !== 'completed' &&
        item.kind !== 'failed' &&
        item.kind !== 'interrupted' &&
        item.kind !== 'attention'
      ) {
        continue;
      }
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      valid.push({
        id: item.id,
        taskId: typeof item.taskId === 'string' ? item.taskId : null,
        kind: item.kind,
        title: scrubNotificationText(String(item.title || '')),
        subtitle: scrubNotificationText(String(item.subtitle || '')),
        engine: item.engine || 'primary',
        errorSummary: item.errorSummary ? scrubNotificationText(String(item.errorSummary)) : null,
        hasFileAction: Boolean(item.hasFileAction),
        timestamp: Number.isFinite(Number(item.timestamp)) ? Number(item.timestamp) : Date.now(),
        read: Boolean(item.read),
        signature: typeof item.signature === 'string' ? item.signature : item.id,
      });
      if (valid.length >= MAX_DOWNLOAD_ALERTS) break;
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveDownloadAlerts(
  alerts: DownloadAlertNotification[],
  storageOverride?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storageOverride !== undefined ? storageOverride : localStorage;
    store?.setItem(ALERTS_STORAGE_KEY, JSON.stringify(alerts.slice(0, MAX_DOWNLOAD_ALERTS)));
  } catch {
    // ignore storage quota errors
  }
}

export interface ReconcileAlertsInput {
  seeded: boolean;
  prevTasks: readonly DownloadTask[];
  nextTasks: readonly DownloadTask[];
  prevQbitState?: QbitConnectionState;
  nextQbitState?: QbitConnectionState;
  torrentEnabled?: boolean;
  existingAlerts: readonly DownloadAlertNotification[];
  notificationsEnabled: boolean;
  now?: number;
}

export interface ReconcileAlertsOutput {
  seeded: boolean;
  alerts: DownloadAlertNotification[];
  addedCount: number;
}

export function reconcileDownloadNotifications(input: ReconcileAlertsInput): ReconcileAlertsOutput {
  const {
    seeded,
    prevTasks,
    nextTasks,
    prevQbitState,
    nextQbitState,
    torrentEnabled = false,
    existingAlerts,
    notificationsEnabled,
    now = Date.now(),
  } = input;

  // Baseline first seed cleanly without flooding alerts for already-settled tasks on disk
  if (!seeded) {
    return {
      seeded: true,
      alerts: [...existingAlerts],
      addedCount: 0,
    };
  }

  if (!notificationsEnabled) {
    return {
      seeded: true,
      alerts: [...existingAlerts],
      addedCount: 0,
    };
  }

  const prevById = new Map<string, DownloadTask>();
  for (const t of prevTasks) {
    if (t && t.id) prevById.set(t.id, t);
  }

  const existingSignatures = new Set(existingAlerts.map((a) => a.signature));
  const newlyAdded: DownloadAlertNotification[] = [];

  for (const nextTask of nextTasks) {
    if (!nextTask || !nextTask.id) continue;
    const prevTask = prevById.get(nextTask.id);
    const engine = resolveTaskEngine(nextTask);
    const cleanName = scrubNotificationText(nextTask.title || nextTask.fileName || 'Download');

    // 1. Completion transition
    if (nextTask.status === 'completed' && prevTask && prevTask.status !== 'completed') {
      const stamp = nextTask.completedAt || nextTask.updatedAt || now;
      const signature = `task:${nextTask.id}:completed:${stamp}`;
      if (!existingSignatures.has(signature)) {
        existingSignatures.add(signature);
        newlyAdded.push({
          id: `dl-alert-${nextTask.id}-completed-${stamp}`,
          taskId: nextTask.id,
          kind: 'completed',
          title: cleanName,
          subtitle: 'Download completed',
          engine,
          errorSummary: null,
          hasFileAction: Boolean(nextTask.savePath),
          timestamp: now,
          read: false,
          signature,
        });
      }
      continue;
    }

    // 2. Failure / interruption transition (avoiding duplicate triggers on repeated polls)
    if (nextTask.status === 'failed' && prevTask && prevTask.status !== 'failed') {
      const errText = scrubNotificationText(nextTask.error || '').slice(0, 180);
      const isInterruption =
        /offline|interrupt|partial|connection lost|network|reset|timeout|stalled|closed/i.test(
          errText
        );
      const kind: DownloadAlertKind = isInterruption ? 'interrupted' : 'failed';
      const signature = `task:${nextTask.id}:${kind}:${nextTask.updatedAt || now}:${errText.slice(0, 40)}`;
      if (!existingSignatures.has(signature)) {
        existingSignatures.add(signature);
        newlyAdded.push({
          id: `dl-alert-${nextTask.id}-${kind}-${now}`,
          taskId: nextTask.id,
          kind,
          title: cleanName,
          subtitle: kind === 'interrupted' ? 'Download interrupted' : 'Download failed',
          engine,
          errorSummary: errText || null,
          hasFileAction: false,
          timestamp: now,
          read: false,
          signature,
        });
      }
    }
  }

  // 3. qBittorrent attention needed transition (auth required / webui disabled)
  if (
    torrentEnabled &&
    nextQbitState &&
    prevQbitState &&
    nextQbitState !== prevQbitState &&
    (nextQbitState === 'auth_required' || nextQbitState === 'webui_disabled')
  ) {
    const hasTorrentTasks = nextTasks.some((t) => t.source === 'qbittorrent');
    if (hasTorrentTasks || prevQbitState === 'connected' || prevQbitState === 'connecting' || prevQbitState === 'starting') {
      const signature = `qbit-attention:${nextQbitState}`;
      if (!existingSignatures.has(signature)) {
        existingSignatures.add(signature);
        newlyAdded.push({
          id: `dl-alert-qbit-${nextQbitState}-${now}`,
          taskId: null,
          kind: 'attention',
          title: 'qBittorrent',
          subtitle:
            nextQbitState === 'auth_required'
              ? 'qBittorrent requires authentication'
              : 'qBittorrent Web UI needs attention',
          engine: 'qbittorrent',
          errorSummary: null,
          hasFileAction: false,
          timestamp: now,
          read: false,
          signature,
        });
      }
    }
  }

  if (newlyAdded.length === 0) {
    return {
      seeded: true,
      alerts: [...existingAlerts],
      addedCount: 0,
    };
  }

  const merged = [...newlyAdded, ...existingAlerts].slice(0, MAX_DOWNLOAD_ALERTS);
  return {
    seeded: true,
    alerts: merged,
    addedCount: newlyAdded.length,
  };
}

export function getUnreadDownloadAlertsCount(
  alerts: readonly DownloadAlertNotification[]
): number {
  let count = 0;
  for (const item of alerts) {
    if (!item.read) count += 1;
  }
  return count;
}

export function markDownloadAlertRead(
  alerts: readonly DownloadAlertNotification[],
  id: string
): DownloadAlertNotification[] {
  return alerts.map((item) => (item.id === id ? { ...item, read: true } : item));
}

export function markAllDownloadAlertsRead(
  alerts: readonly DownloadAlertNotification[]
): DownloadAlertNotification[] {
  return alerts.map((item) => (item.read ? item : { ...item, read: true }));
}

export function dismissDownloadAlert(
  alerts: readonly DownloadAlertNotification[],
  id: string
): DownloadAlertNotification[] {
  return alerts.filter((item) => item.id !== id);
}
