import { useSyncExternalStore } from 'react';
import type { DownloadTask } from '../types';

export type SpeedPeriodKey = '1m' | '5m' | '30m' | '1h';

export interface SpeedSample {
  timestamp: number;
  downloadSpeed: number;
  uploadSpeed: number;
}

export interface DownloadSpeedActivityState {
  samples: SpeedSample[];
  period: SpeedPeriodKey;
  isCollapsed: boolean;
  showDownloadLine: boolean;
  showUploadLine: boolean;
  lastSampleAt: number;
}

export const MAX_HISTORY_SAMPLES = 3600;
const GRAPH_PREFS_STORAGE_KEY = 'secretarea_download_graph_prefs_v1';

interface StoredGraphPrefs {
  period?: SpeedPeriodKey;
  isCollapsed?: boolean;
  showDownloadLine?: boolean;
  showUploadLine?: boolean;
}

function isValidPeriod(val: unknown): val is SpeedPeriodKey {
  return val === '1m' || val === '5m' || val === '30m' || val === '1h';
}

function loadGraphPrefs(): Required<StoredGraphPrefs> {
  const defaults: Required<StoredGraphPrefs> = {
    period: '5m',
    isCollapsed: false,
    showDownloadLine: true,
    showUploadLine: true,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(GRAPH_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as StoredGraphPrefs;
    return {
      period: isValidPeriod(parsed.period) ? parsed.period : defaults.period,
      isCollapsed:
        typeof parsed.isCollapsed === 'boolean' ? parsed.isCollapsed : defaults.isCollapsed,
      showDownloadLine:
        typeof parsed.showDownloadLine === 'boolean'
          ? parsed.showDownloadLine
          : defaults.showDownloadLine,
      showUploadLine:
        typeof parsed.showUploadLine === 'boolean'
          ? parsed.showUploadLine
          : defaults.showUploadLine,
    };
  } catch {
    return defaults;
  }
}

function saveGraphPrefs(state: DownloadSpeedActivityState): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoredGraphPrefs = {
      period: state.period,
      isCollapsed: state.isCollapsed,
      showDownloadLine: state.showDownloadLine,
      showUploadLine: state.showUploadLine,
    };
    window.localStorage.setItem(GRAPH_PREFS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

const initialPrefs = loadGraphPrefs();
let activityState: DownloadSpeedActivityState = {
  samples: [],
  period: initialPrefs.period,
  isCollapsed: initialPrefs.isCollapsed,
  showDownloadLine: initialPrefs.showDownloadLine,
  showUploadLine: initialPrefs.showUploadLine,
  lastSampleAt: 0,
};

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Pure SecretArea-only active transfer speed aggregation across engines:
 * - Download speed sums ONLY tasks currently in `status === 'downloading'`
 *   (excludes resolving, queued, paused, failed, cancelled, or general OS network traffic).
 * - Upload speed sums ONLY active qBittorrent tasks that are not paused/stopped/failed/cancelled.
 */
export function computeActiveTransferSpeeds(tasks: readonly DownloadTask[] | null | undefined): {
  downloadSpeed: number;
  uploadSpeed: number;
  activeTransfersCount: number;
} {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return { downloadSpeed: 0, uploadSpeed: 0, activeTransfersCount: 0 };
  }

  let downloadSpeed = 0;
  let uploadSpeed = 0;
  let activeTransfersCount = 0;

  for (const task of tasks) {
    if (!task) continue;
    if (task.status === 'downloading') {
      activeTransfersCount += 1;
      const dl = Number(task.speedBytesPerSec);
      if (Number.isFinite(dl) && dl > 0) {
        downloadSpeed += dl;
      }
    }

    if (
      task.source === 'qbittorrent' &&
      task.status !== 'paused' &&
      task.status !== 'failed' &&
      task.status !== 'cancelled' &&
      task.torrentStateRaw !== 'pausedUP' &&
      task.torrentStateRaw !== 'stoppedUP'
    ) {
      const ul = Number(task.uploadSpeedBytesPerSec);
      if (Number.isFinite(ul) && ul > 0) {
        uploadSpeed += ul;
      }
    }
  }

  return {
    downloadSpeed,
    uploadSpeed,
    activeTransfersCount,
  };
}

/**
 * Records a timestamped sample into the persistent in-memory Speed Activity store.
 * Kept strictly in memory (zero disk I/O for speed telemetry) and bounded at MAX_HISTORY_SAMPLES.
 */
export function recordSpeedActivitySample(
  tasks: readonly DownloadTask[] | null | undefined,
  timestamp = Date.now()
): DownloadSpeedActivityState {
  const { downloadSpeed, uploadSpeed } = computeActiveTransferSpeeds(tasks);
  const prevSamples = activityState.samples;
  const last = prevSamples[prevSamples.length - 1];
  const prev = prevSamples[prevSamples.length - 2];

  // Collapse steady 0/0 tail endpoints while keeping smooth timeline continuity
  let nextSamples: SpeedSample[];
  if (
    downloadSpeed === 0 &&
    uploadSpeed === 0 &&
    last &&
    last.downloadSpeed === 0 &&
    last.uploadSpeed === 0 &&
    prev &&
    prev.downloadSpeed === 0 &&
    prev.uploadSpeed === 0 &&
    timestamp >= last.timestamp &&
    timestamp - last.timestamp <= 15000
  ) {
    nextSamples = [
      ...prevSamples.slice(0, prevSamples.length - 1),
      { timestamp, downloadSpeed: 0, uploadSpeed: 0 },
    ];
  } else {
    const sampleTimestamp =
      last && timestamp <= last.timestamp ? last.timestamp + 1 : timestamp;
    nextSamples = [...prevSamples, { timestamp: sampleTimestamp, downloadSpeed, uploadSpeed }];
    if (nextSamples.length > MAX_HISTORY_SAMPLES) {
      nextSamples = nextSamples.slice(nextSamples.length - MAX_HISTORY_SAMPLES);
    }
  }

  activityState = {
    ...activityState,
    samples: nextSamples,
    lastSampleAt: timestamp,
  };
  notifyListeners();
  return activityState;
}

export function setSpeedActivityPeriod(period: SpeedPeriodKey): void {
  if (!isValidPeriod(period) || activityState.period === period) return;
  activityState = {
    ...activityState,
    period,
  };
  saveGraphPrefs(activityState);
  notifyListeners();
}

export function setSpeedActivityCollapsed(isCollapsed: boolean): void {
  const next = Boolean(isCollapsed);
  if (activityState.isCollapsed === next) return;
  activityState = {
    ...activityState,
    isCollapsed: next,
  };
  saveGraphPrefs(activityState);
  notifyListeners();
}

export function setSpeedActivityLines(patch: {
  showDownloadLine?: boolean;
  showUploadLine?: boolean;
}): void {
  const nextDownload =
    typeof patch.showDownloadLine === 'boolean'
      ? patch.showDownloadLine
      : activityState.showDownloadLine;
  const nextUpload =
    typeof patch.showUploadLine === 'boolean'
      ? patch.showUploadLine
      : activityState.showUploadLine;
  if (
    nextDownload === activityState.showDownloadLine &&
    nextUpload === activityState.showUploadLine
  ) {
    return;
  }
  activityState = {
    ...activityState,
    showDownloadLine: nextDownload,
    showUploadLine: nextUpload,
  };
  saveGraphPrefs(activityState);
  notifyListeners();
}

export function getDownloadSpeedActivitySnapshot(): DownloadSpeedActivityState {
  return activityState;
}

export function subscribeDownloadSpeedActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDownloadSpeedActivity(): DownloadSpeedActivityState {
  return useSyncExternalStore(
    subscribeDownloadSpeedActivity,
    getDownloadSpeedActivitySnapshot,
    getDownloadSpeedActivitySnapshot
  );
}

export function resetDownloadSpeedActivityForTest(): void {
  activityState = {
    samples: [],
    period: '5m',
    isCollapsed: false,
    showDownloadLine: true,
    showUploadLine: true,
    lastSampleAt: 0,
  };
  notifyListeners();
}
