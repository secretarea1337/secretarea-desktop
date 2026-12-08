import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ArrowClockwise,
  ArrowSquareOut,
  CaretLeft,
  CaretRight,
  ChartBar,
  CheckCircle,
  ClockCounterClockwise,
  CloudArrowDown,
  Desktop,
  DownloadSimple,
  FileArrowDown,
  FilePlus,
  FolderOpen,
  Gear,
  Globe,
  HardDrive,
  Lightning,
  LinkSimple,
  Magnet,
  MagnifyingGlass,
  Pause,
  Play,
  PlugsConnected,
  Plus,
  Power,
  Prohibit,
  SpinnerGap,
  Trash,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type {
  DiskDriveSpaceInfo,
  DownloadEngineType,
  DownloadHistoryRecord,
  DownloadHistoryStatus,
  DownloadManagerSnapshot,
  DownloadSourceType,
  DownloadStatus,
  DownloadTask,
} from '../types';
import {
  formatBytes,
  formatDownloadSpeed,
  formatEta,
  isSafeExternalBrowserUrl,
  isValidDownloadInputUrl,
  type StartDownloadPayload,
} from '../services/downloadManager';
import { computeActiveTransferSpeeds } from '../services/downloadSpeedActivity';
import {
  computeDownloadStatistics,
  filterDownloadHistory,
  formatDurationMs,
  paginateDownloadHistory,
} from '../services/downloadHistory';
import type { AppLanguage } from '../services/launcherSettings';
import { getTranslations } from '../i18n/translations';
import { GameCover } from './GameCover';
import { TorrentSpeedGraph } from './TorrentSpeedGraph';

type DownloadFilterTab = 'all' | 'active' | 'paused' | 'completed' | 'failed';
type DownloadsSubView = 'queue' | 'history' | 'statistics';

function resolveEngineLabel(
  engine: DownloadEngineType,
  t: ReturnType<typeof getTranslations>['downloads']
): string {
  switch (engine) {
    case 'aria2':
      return t.engineAria2;
    case 'qbittorrent':
      return t.engineQbittorrent;
    case 'mega':
      return t.engineMega;
    case 'browser':
      return t.engineBrowser;
    default:
      return t.enginePrimary;
  }
}

interface DownloadsViewProps {
  snapshot: DownloadManagerSnapshot;
  historyRecords?: DownloadHistoryRecord[];
  isDesktopApp: boolean;
  freeSpaceGB?: number | null;
  totalSpaceGB?: number | null;
  spaceDrive?: string | null;
  diskDrives?: DiskDriveSpaceInfo[];
  language?: AppLanguage;
  reduceVisualEffects?: boolean;
  onStartDownload: (payload: StartDownloadPayload) => Promise<void> | void;
  onAddTorrentFile?: () => Promise<void> | void;
  onPauseDownload: (id: string) => void;
  onResumeDownload: (id: string) => void;
  onCancelDownload: (id: string) => void;
  onRetryDownload: (id: string) => void;
  onRemoveDownload: (id: string, deleteFiles?: boolean, confirmed?: boolean) => void;
  onClearCompleted: () => void;
  onRemoveHistoryItems?: (ids: string[]) => Promise<void> | void;
  onClearHistory?: () => Promise<void> | void;
  onOpenHistoryFile?: (historyId: string) => void;
  onOpenHistoryFolder?: (historyId: string) => void;
  onChooseFolder: () => void;
  onOpenFolder: (id?: string) => void;
  onOpenFile: (id: string) => void;
  onOpenExternal: (url: string) => void;
  onOpenTorrentSettings: () => void;
  onOpenQbitSetupWizard?: () => void;
  onReconnectTorrent?: () => Promise<void> | void;
  onStartQbitBackground?: () => Promise<void> | void;
  onQuitQbit?: () => Promise<void> | void;
  onApplyDetectedPort?: (port: number) => Promise<void> | void;
  onEnsureTorrentConnected?: () => Promise<void> | void;
}

function getSourceIcon(source: DownloadSourceType) {
  switch (source) {
    case 'qbittorrent':
      return Magnet;
    case 'ftp':
      return FileArrowDown;
    case 'mediafire':
      return Lightning;
    case 'mega':
      return Archive;
    case 'browser':
      return Globe;
    default:
      return CloudArrowDown;
  }
}

function resolveSourceLabel(source: DownloadSourceType, t: ReturnType<typeof getTranslations>['downloads']): string {
  switch (source) {
    case 'qbittorrent':
      return t.sourceQbittorrent;
    case 'ftp':
      return t.sourceFtp;
    case 'mediafire':
      return t.sourceMediafire;
    case 'mega':
      return t.sourceMega;
    case 'browser':
      return t.sourceBrowser;
    default:
      return t.sourceDirect;
  }
}

function resolveStatusMeta(status: DownloadStatus, t: ReturnType<typeof getTranslations>['downloads']) {
  switch (status) {
    case 'downloading':
      return {
        label: t.statusDownloading,
        textClass: 'text-[var(--sa-accent)]',
        barClass: 'bg-gradient-to-r from-[var(--sa-accent)] to-[var(--sa-secondary)]',
      };
    case 'resolving':
      return {
        label: t.statusResolving,
        textClass: 'text-sky-600 dark:text-sky-400',
        barClass: 'bg-sky-500',
      };
    case 'queued':
      return {
        label: t.statusQueued,
        textClass: 'text-slate-600 dark:text-[#9cb0c9]',
        barClass: 'bg-slate-400 dark:bg-slate-500',
      };
    case 'paused':
      return {
        label: t.statusPaused,
        textClass: 'text-amber-700 dark:text-amber-400',
        barClass: 'bg-amber-500',
      };
    case 'completed':
      return {
        label: t.statusCompleted,
        textClass: 'text-emerald-700 dark:text-[#4ade80]',
        barClass: 'bg-emerald-500',
      };
    case 'cancelled':
      return {
        label: t.statusCancelled,
        textClass: 'text-slate-500 dark:text-[#8b9bb4]',
        barClass: 'bg-slate-400 dark:bg-slate-600',
      };
    case 'failed':
      return {
        label: t.statusFailed,
        textClass: 'text-rose-600 dark:text-rose-400',
        barClass: 'bg-rose-500',
      };
  }
}

interface DownloadTaskCardProps {
  task: DownloadTask;
  isDesktopApp: boolean;
  language: AppLanguage;
  onPauseDownload: (id: string) => void;
  onResumeDownload: (id: string) => void;
  onCancelDownload: (id: string) => void;
  onRetryDownload: (id: string) => void;
  onRemoveDownload: (id: string, deleteFiles?: boolean, confirmed?: boolean) => void;
  onOpenFolder: (id?: string) => void;
  onOpenFile: (id: string) => void;
  onOpenExternal: (url: string) => void;
}

const DownloadTaskCard = memo(function DownloadTaskCard({
  task,
  isDesktopApp,
  language,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onRetryDownload,
  onRemoveDownload,
  onOpenFolder,
  onOpenFile,
  onOpenExternal,
}: DownloadTaskCardProps) {
  const t = getTranslations(language).downloads;
  const SourceIcon = getSourceIcon(task.source);
  const statusMeta = resolveStatusMeta(task.status, t);
  const isActive =
    task.status === 'downloading' ||
    task.status === 'resolving' ||
    task.status === 'queued';
  const isPaused = task.status === 'paused';
  const isCompleted = task.status === 'completed';
  const isFailedOrCancelled = task.status === 'failed' || task.status === 'cancelled';

  const isTorrentTask = task.source === 'qbittorrent';
  const pct = Math.max(0, Math.min(100, task.progress || 0));
  const formattedPct = `${pct.toFixed(pct >= 100 ? 0 : isTorrentTask || pct > 0 ? 1 : 0)}%`;
  const sizeSummary =
    task.totalBytes > 0
      ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
      : task.downloadedBytes > 0
      ? `${formatBytes(task.downloadedBytes)} / ${t.unknownSize}`
      : isCompleted
      ? t.statusCompleted
      : t.unknownSize;

  const torrentSizeCell =
    task.totalBytes > 0
      ? task.downloadedBytes > 0 && task.downloadedBytes < task.totalBytes
        ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
        : formatBytes(task.totalBytes)
      : task.downloadedBytes > 0
      ? formatBytes(task.downloadedBytes)
      : t.unknownSize;

  const seedsDisplay =
    typeof task.torrentSeeds === 'number'
      ? task.torrentSeedsTotal && task.torrentSeedsTotal > 0
        ? `${task.torrentSeeds} (${task.torrentSeedsTotal})`
        : `${task.torrentSeeds}`
      : '0';

  const peersDisplay =
    typeof task.torrentPeers === 'number'
      ? task.torrentPeersTotal && task.torrentPeersTotal > 0
        ? `${task.torrentPeers} (${task.torrentPeersTotal})`
        : `${task.torrentPeers}`
      : '0';

  const etaDisplay = isCompleted
    ? '0s'
    : isPaused || isFailedOrCancelled
    ? '—'
    : task.etaSeconds !== null && task.etaSeconds !== undefined
    ? formatEta(task.etaSeconds)
    : task.status === 'downloading'
    ? '∞'
    : t.etaCalculating;

  const ratioDisplay =
    typeof task.torrentRatio === 'number' && Number.isFinite(task.torrentRatio)
      ? task.torrentRatio.toFixed(2)
      : '0.00';

  return (
    <article className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 sm:p-4.5 shadow-xs dark:shadow-md transition-colors space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center gap-4">
        <div className="flex items-start gap-3.5 flex-1 min-w-0">
          <div className="w-12 h-16 sm:w-14 sm:h-[72px] rounded-lg overflow-hidden bg-slate-100 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.08] shrink-0 flex items-center justify-center">
            {task.coverImage ? (
              <GameCover
                src={task.coverImage}
                alt={task.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <SourceIcon className="w-6 h-6 text-[var(--sa-accent)]" />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-[14px] sm:text-[14.5px] font-bold text-slate-900 dark:text-white truncate">
                  {task.title}
                </h3>
                <p className="text-[12px] text-slate-500 dark:text-[#8b9bb4] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-[#c7d4e5]">
                    <SourceIcon className="w-3.5 h-3.5 text-[var(--sa-accent)]" />
                    <span>{resolveSourceLabel(task.source, t)}</span>
                  </span>
                  {task.engine === 'aria2' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500 dark:text-[#8b9bb4]">
                        aria2
                      </span>
                    </>
                  )}
                  {task.channelGroup && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{task.channelGroup}</span>
                    </>
                  )}
                  {task.fileName && task.fileName !== task.title && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-tabular truncate max-w-[260px]">
                        {task.fileName}
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className={`inline-flex items-center gap-1.5 text-[12px] font-semibold ${statusMeta.textClass}`}>
                  {isCompleted ? (
                    <CheckCircle weight="fill" className="w-4 h-4 shrink-0" />
                  ) : isFailedOrCancelled ? (
                    <WarningCircle weight="fill" className="w-4 h-4 shrink-0" />
                  ) : isPaused ? (
                    <Pause weight="fill" className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <DownloadSimple className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{statusMeta.label}</span>
                </span>
                <span className="text-[12.5px] font-bold font-mono-tabular text-slate-800 dark:text-white">
                  {formattedPct}
                </span>
              </div>
            </div>

            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#0e131a] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${statusMeta.barClass}`}
                style={{ width: `${pct}%` }}
              />
            </div>

            {!isTorrentTask ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-600 dark:text-[#9cb0c9]">
                <div dir="ltr" className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular">
                  <span>{sizeSummary}</span>
                  {task.status === 'downloading' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[var(--sa-accent)]">
                        ↓ {formatDownloadSpeed(task.speedBytesPerSec)}
                      </span>
                      {(task.uploadSpeedBytesPerSec || 0) > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-emerald-700 dark:text-[#4ade80]">
                            ↑ {formatDownloadSpeed(task.uploadSpeedBytesPerSec || 0)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        ETA{' '}
                        {task.etaSeconds !== null && task.etaSeconds !== undefined
                          ? formatEta(task.etaSeconds)
                          : t.etaCalculating}
                      </span>
                    </>
                  )}
                </div>

                {task.error && (
                  <span
                    title={task.error}
                    className="text-[11.5px] text-amber-700 dark:text-amber-300 truncate max-w-full sm:max-w-lg"
                  >
                    {task.error}
                  </span>
                )}
              </div>
            ) : task.error ? (
              <p
                title={task.error}
                className="text-[11.5px] text-amber-700 dark:text-amber-300 truncate"
              >
                {task.error}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:justify-end shrink-0">
          {isDesktopApp && isActive && task.canPauseResume && (
            <button
              type="button"
              onClick={() => onPauseDownload(task.id)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-300/70 dark:border-amber-500/35 text-[12px] font-semibold text-amber-800 dark:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Pause weight="fill" className="w-3.5 h-3.5" />
              <span>{t.actionPause}</span>
            </button>
          )}

          {isDesktopApp && isPaused && task.canPauseResume && (
            <button
              type="button"
              onClick={() => onResumeDownload(task.id)}
              className="sa-btn-primary min-h-[40px] px-3 py-2 text-[12px]"
            >
              <Play weight="fill" className="w-3.5 h-3.5" />
              <span>{t.actionResume}</span>
            </button>
          )}

          {isDesktopApp && isPaused && !task.canPauseResume && (
            <button
              type="button"
              onClick={() => onRetryDownload(task.id)}
              className="sa-btn-primary min-h-[40px] px-3 py-2 text-[12px]"
            >
              <ArrowClockwise className="w-3.5 h-3.5" />
              <span>{t.actionRetry}</span>
            </button>
          )}

          {isDesktopApp && (isActive || isPaused) && (
            <button
              type="button"
              onClick={() => onCancelDownload(task.id)}
              className="sa-btn-secondary min-h-[40px] px-3 py-2 text-[12px] hover:!border-rose-400 hover:!text-rose-600 dark:hover:!text-rose-300"
            >
              <Prohibit className="w-3.5 h-3.5" />
              <span>{t.actionCancel}</span>
            </button>
          )}

          {isDesktopApp && isFailedOrCancelled && (
            <button
              type="button"
              onClick={() => onRetryDownload(task.id)}
              className="sa-btn-primary min-h-[40px] px-3 py-2 text-[12px]"
            >
              <ArrowClockwise className="w-3.5 h-3.5" />
              <span>{t.actionRetry}</span>
            </button>
          )}

          {isDesktopApp && isCompleted && task.savePath && (
            <button
              type="button"
              onClick={() => onOpenFile(task.id)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-[var(--sa-btn-radius)] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileArrowDown className="w-3.5 h-3.5" />
              <span>{t.actionOpenFile}</span>
            </button>
          )}

          {isDesktopApp && (
            <button
              type="button"
              onClick={() => onOpenFolder(task.id)}
              title={t.actionOpenFolder}
              className="sa-btn-secondary min-h-[40px] px-3 py-2 text-[12px]"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{t.actionOpenFolder}</span>
            </button>
          )}

          {isSafeExternalBrowserUrl(task.url) && (
            <button
              type="button"
              onClick={() => onOpenExternal(task.url)}
              title={t.actionOpenExternal}
              className="sa-btn-secondary min-h-[40px] w-10 px-0 justify-center"
            >
              <ArrowSquareOut className="w-4 h-4" />
            </button>
          )}

          {!isActive && (
            <button
              type="button"
              onClick={() => onRemoveDownload(task.id, false, false)}
              title={task.source === 'qbittorrent' ? t.actionDelete : t.actionRemove}
              aria-label={task.source === 'qbittorrent' ? t.actionDelete : t.actionRemove}
              className="inline-flex items-center justify-center min-h-[40px] w-10 rounded-lg bg-slate-100 hover:bg-rose-50 dark:bg-white/[0.06] dark:hover:bg-rose-500/20 border border-slate-200 hover:border-rose-300 dark:border-white/[0.1] dark:hover:border-rose-500/40 text-slate-500 hover:text-rose-700 dark:text-[#9cb0c9] dark:hover:text-rose-300 transition-colors shrink-0 cursor-pointer"
            >
              <Trash className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {isTorrentTask && (
        <dl className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-9 gap-x-3 gap-y-2.5 pt-3 border-t border-slate-200/80 dark:border-white/[0.07]">
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.sizeLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-800 dark:text-[#e5e9f0] truncate">
              <span dir="ltr">{torrentSizeCell}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.progressLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-900 dark:text-white truncate">
              <span dir="ltr">{formattedPct}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.statusLabel}</dt>
            <dd className={`mt-0.5 text-[12.5px] font-semibold truncate ${statusMeta.textClass}`}>
              {statusMeta.label}
              {task.torrentStateRaw ? (
                <span dir="ltr" className="ms-1 text-[11px] font-normal font-mono-tabular text-slate-500 dark:text-[#7f91a8]">
                  ({task.torrentStateRaw})
                </span>
              ) : null}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.seedsLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-800 dark:text-[#e5e9f0] truncate">
              <span dir="ltr">{seedsDisplay}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.peersLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-800 dark:text-[#e5e9f0] truncate">
              <span dir="ltr">{peersDisplay}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.downSpeedLabel}</dt>
            <dd className={`mt-0.5 text-[12.5px] font-semibold font-mono-tabular truncate ${(task.speedBytesPerSec || 0) > 0 ? 'text-emerald-700 dark:text-[#7dd934]' : 'text-slate-600 dark:text-[#9cb0c9]'}`}>
              <span dir="ltr">↓ {formatDownloadSpeed(task.speedBytesPerSec || 0)}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.upSpeedLabel}</dt>
            <dd className={`mt-0.5 text-[12.5px] font-semibold font-mono-tabular truncate ${(task.uploadSpeedBytesPerSec || 0) > 0 ? 'text-[#0284c7] dark:text-[#38bdf8]' : 'text-slate-600 dark:text-[#9cb0c9]'}`}>
              <span dir="ltr">↑ {formatDownloadSpeed(task.uploadSpeedBytesPerSec || 0)}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.etaLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-800 dark:text-[#e5e9f0] truncate">
              <span dir="ltr">{etaDisplay}</span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-[#7f91a8] truncate">{t.ratioLabel}</dt>
            <dd className="mt-0.5 text-[12.5px] font-semibold font-mono-tabular text-slate-800 dark:text-[#e5e9f0] truncate">
              <span dir="ltr">{ratioDisplay}</span>
            </dd>
          </div>
        </dl>
      )}
    </article>
  );
});

export function DownloadsView({
  snapshot,
  historyRecords = [],
  isDesktopApp,
  freeSpaceGB = null,
  totalSpaceGB = null,
  spaceDrive = null,
  diskDrives = [],
  language = 'en',
  reduceVisualEffects = false,
  onStartDownload,
  onAddTorrentFile,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onRetryDownload,
  onRemoveDownload,
  onClearCompleted,
  onRemoveHistoryItems,
  onClearHistory,
  onOpenHistoryFile,
  onOpenHistoryFolder,
  onChooseFolder,
  onOpenFolder,
  onOpenFile,
  onOpenExternal,
  onOpenTorrentSettings,
  onOpenQbitSetupWizard,
  onReconnectTorrent,
  onStartQbitBackground,
  onQuitQbit,
  onApplyDetectedPort,
  onEnsureTorrentConnected,
}: DownloadsViewProps) {
  const tr = getTranslations(language);
  const t = tr.downloads;

  const [subView, setSubView] = useState<DownloadsSubView>('queue');
  const [quickUrl, setQuickUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isAddingTorrentFile, setIsAddingTorrentFile] = useState(false);
  const [activeTab, setActiveTab] = useState<DownloadFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingDeleteTask, setPendingDeleteTask] = useState<DownloadTask | null>(null);
  const hasTriggeredMountEnsureRef = useRef(false);

  // History sub-view state
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | DownloadHistoryStatus>('all');
  const [historyEngineFilter, setHistoryEngineFilter] = useState<'all' | DownloadEngineType>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<string>>(() => new Set());
  const [confirmClearHistoryMode, setConfirmClearHistoryMode] = useState<'selected' | 'all' | null>(
    null
  );

  const normalizedDrives = useMemo<DiskDriveSpaceInfo[]>(() => {
    if (Array.isArray(diskDrives) && diskDrives.length > 0) {
      return diskDrives.filter((d) => d && typeof d.freeSpaceGB === 'number' && Number.isFinite(d.freeSpaceGB));
    }
    if (freeSpaceGB !== null && Number.isFinite(freeSpaceGB)) {
      const label = spaceDrive || '';
      return [
        {
          id: label || 'default',
          label,
          mount: label,
          freeSpaceGB,
          totalSpaceGB: totalSpaceGB && Number.isFinite(totalSpaceGB) ? totalSpaceGB : 0,
          isDownloadDrive: true,
        },
      ];
    }
    return [];
  }, [diskDrives, freeSpaceGB, totalSpaceGB, spaceDrive]);

  const defaultDriveId = useMemo(() => {
    if (normalizedDrives.length === 0) return '';
    const marked = normalizedDrives.find((d) => d.isDownloadDrive);
    if (marked) return marked.id;
    if (spaceDrive) {
      const byName = normalizedDrives.find(
        (d) => d.label.toUpperCase() === spaceDrive.toUpperCase()
      );
      if (byName) return byName.id;
    }
    return normalizedDrives[0].id;
  }, [normalizedDrives, spaceDrive]);

  const [selectedDriveId, setSelectedDriveId] = useState<string>(defaultDriveId);

  useEffect(() => {
    setSelectedDriveId(defaultDriveId);
  }, [snapshot.downloadFolder, defaultDriveId]);

  const activeDrive = useMemo(() => {
    if (normalizedDrives.length === 0) return null;
    return (
      normalizedDrives.find((d) => d.id === selectedDriveId) ||
      normalizedDrives.find((d) => d.id === defaultDriveId) ||
      normalizedDrives[0]
    );
  }, [normalizedDrives, selectedDriveId, defaultDriveId]);

  const handleRequestRemove = (id: string, deleteFiles = false, confirmed = false) => {
    if (deleteFiles && confirmed) {
      onRemoveDownload(id, true, true);
      return;
    }
    const target = snapshot.tasks.find((item) => item.id === id);
    if (!target) {
      onRemoveDownload(id, false, false);
      return;
    }
    const hasPartialOrTorrentData =
      target.status !== 'completed' &&
      (target.downloadedBytes > 0 || target.source === 'qbittorrent' || target.status === 'cancelled');
    if (isDesktopApp && hasPartialOrTorrentData) {
      setPendingDeleteTask(target);
      return;
    }
    onRemoveDownload(id, false, false);
  };

  useEffect(() => {
    if (!isDesktopApp || !onEnsureTorrentConnected || hasTriggeredMountEnsureRef.current) return;
    const state = snapshot.torrentConnectionState;
    if (
      !snapshot.torrentConnected &&
      state !== 'checking' &&
      state !== 'starting' &&
      state !== 'connecting' &&
      state !== 'auth_required' &&
      snapshot.qbitLifecyclePrefs?.autoReconnect !== false
    ) {
      hasTriggeredMountEnsureRef.current = true;
      void onEnsureTorrentConnected();
    }
  }, [
    isDesktopApp,
    onEnsureTorrentConnected,
    snapshot.torrentConnected,
    snapshot.torrentConnectionState,
    snapshot.qbitLifecyclePrefs?.autoReconnect,
  ]);

  const counts = useMemo(() => {
    let active = 0;
    let running = 0;
    let queued = 0;
    let paused = 0;
    let completed = 0;
    let failed = 0;

    for (const task of snapshot.tasks) {
      if (
        task.status === 'downloading' ||
        task.status === 'resolving' ||
        task.status === 'queued'
      ) {
        active += 1;
        if (task.status === 'queued') {
          queued += 1;
        } else {
          running += 1;
        }
      } else if (task.status === 'paused') {
        paused += 1;
      } else if (task.status === 'completed') {
        completed += 1;
      } else if (task.status === 'failed' || task.status === 'cancelled') {
        failed += 1;
      }
    }

    // Strict active transfer speed sum: excludes resolving, queued, paused, failed, cancelled
    const { downloadSpeed, uploadSpeed } = computeActiveTransferSpeeds(snapshot.tasks);

    return {
      all: snapshot.tasks.length,
      active,
      running,
      queued,
      paused,
      completed,
      failed,
      totalSpeed: downloadSpeed,
      totalUploadSpeed: uploadSpeed,
    };
  }, [snapshot.tasks]);

  const filteredHistory = useMemo(
    () =>
      filterDownloadHistory(historyRecords, {
        search: historySearch,
        status: historyStatusFilter,
        engine: historyEngineFilter,
      }),
    [historyRecords, historySearch, historyStatusFilter, historyEngineFilter]
  );

  const pagedHistory = useMemo(
    () => paginateDownloadHistory(filteredHistory, historyPage, 25),
    [filteredHistory, historyPage]
  );

  useEffect(() => {
    if (pagedHistory.page !== historyPage) {
      setHistoryPage(pagedHistory.page);
    }
  }, [pagedHistory.page, historyPage]);

  useEffect(() => {
    setSelectedHistoryIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(historyRecords.map((r) => r.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [historyRecords]);

  const downloadStats = useMemo(
    () => computeDownloadStatistics(historyRecords, Date.now(), tr.locale),
    [historyRecords, tr.locale]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.tasks.filter((task) => {
      if (activeTab === 'active') {
        if (
          task.status !== 'downloading' &&
          task.status !== 'resolving' &&
          task.status !== 'queued'
        ) {
          return false;
        }
      } else if (activeTab === 'paused') {
        if (task.status !== 'paused') return false;
      } else if (activeTab === 'completed') {
        if (task.status !== 'completed') return false;
      } else if (activeTab === 'failed') {
        if (task.status !== 'failed' && task.status !== 'cancelled') return false;
      }

      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        task.fileName.toLowerCase().includes(q) ||
        task.channelGroup.toLowerCase().includes(q) ||
        task.source.toLowerCase().includes(q)
      );
    });
  }, [snapshot.tasks, activeTab, searchQuery]);

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = quickUrl.trim();
    if (!isValidDownloadInputUrl(cleaned)) {
      setUrlError(t.quickAddInvalid);
      return;
    }
    setUrlError(null);
    setIsAdding(true);
    try {
      await onStartDownload({
        url: cleaned,
      });
      setQuickUrl('');
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddTorrentFileClick = async () => {
    if (!onAddTorrentFile) return;
    setIsAddingTorrentFile(true);
    try {
      await onAddTorrentFile();
    } finally {
      setIsAddingTorrentFile(false);
    }
  };

  const getSourceLabel = (source: DownloadSourceType): string => {
    switch (source) {
      case 'qbittorrent':
        return t.sourceQbittorrent;
      case 'ftp':
        return t.sourceFtp;
      case 'mediafire':
        return t.sourceMediafire;
      case 'mega':
        return t.sourceMega;
      case 'browser':
        return t.sourceBrowser;
      default:
        return t.sourceDirect;
    }
  };

  const getStatusMeta = (status: DownloadStatus) => {
    switch (status) {
      case 'downloading':
        return {
          label: t.statusDownloading,
          textClass: 'text-[#0284c7] dark:text-[#38bdf8]',
          barClass: 'bg-gradient-to-r from-[#0284c7] to-[#38bdf8]',
        };
      case 'resolving':
        return {
          label: t.statusResolving,
          textClass: 'text-sky-600 dark:text-sky-400',
          barClass: 'bg-sky-500',
        };
      case 'queued':
        return {
          label: t.statusQueued,
          textClass: 'text-slate-600 dark:text-[#9cb0c9]',
          barClass: 'bg-slate-400 dark:bg-slate-500',
        };
      case 'paused':
        return {
          label: t.statusPaused,
          textClass: 'text-amber-700 dark:text-amber-400',
          barClass: 'bg-amber-500',
        };
      case 'completed':
        return {
          label: t.statusCompleted,
          textClass: 'text-emerald-700 dark:text-[#4ade80]',
          barClass: 'bg-emerald-500',
        };
      case 'cancelled':
        return {
          label: t.statusCancelled,
          textClass: 'text-slate-500 dark:text-[#8b9bb4]',
          barClass: 'bg-slate-400 dark:bg-slate-600',
        };
      case 'failed':
      default:
        return {
          label: t.statusFailed,
          textClass: 'text-rose-600 dark:text-rose-400',
          barClass: 'bg-rose-500',
        };
    }
  };

  const filterTabs: { id: DownloadFilterTab; label: string; count: number }[] = [
    { id: 'all', label: t.tabAll, count: counts.all },
    { id: 'active', label: t.tabActive, count: counts.active },
    { id: 'paused', label: t.tabPaused, count: counts.paused },
    { id: 'completed', label: t.tabCompleted, count: counts.completed },
    { id: 'failed', label: t.tabFailed, count: counts.failed },
  ];

  const hasFinishedToClear = counts.completed > 0 || counts.failed > 0;

  return (
    <div className="flex-1 min-w-0 h-full overflow-y-auto bg-gradient-to-b from-slate-50 via-[#f4f6f9] to-slate-100 dark:from-[#1d2633] dark:via-[#171d26] dark:to-[#12161d]">
      <div className="max-w-[1600px] mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-5">
        {/* Page Header + Folder Controls */}
        <div className="sa-section-header flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-white/[0.08]">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="sa-icon-badge w-9 h-9">
                <DownloadSimple className="w-[18px] h-[18px]" />
              </span>
              <h1 className="font-display text-lg sm:text-xl font-semibold tracking-normal text-slate-900 dark:text-white">
                {t.pageTitle}
              </h1>
            </div>
            <p className="text-[12.5px] text-slate-600 dark:text-[#8b9bb4]">
              {t.pageSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isDesktopApp && snapshot.downloadFolder && (
              <div
                title={snapshot.downloadFolder}
                className="inline-flex items-center gap-2 min-h-[40px] max-w-full sm:max-w-[300px] px-3 py-1.5 rounded-[var(--sa-btn-radius)] bg-white dark:bg-[#141b25] border border-slate-200 dark:border-white/[0.08] text-[12px] text-slate-600 dark:text-[#9cb0c9]"
              >
                <FolderOpen className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
                <span className="truncate font-mono-tabular" dir="ltr">
                  {snapshot.downloadFolder}
                </span>
              </div>
            )}

            {isDesktopApp && (
              <>
                <button
                  type="button"
                  onClick={onChooseFolder}
                  className="sa-btn-secondary min-h-[40px] px-3.5 py-2 text-[12.5px]"
                >
                  <FolderOpen className="w-4 h-4 text-[var(--sa-accent)]" />
                  <span>{t.chooseFolder}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenFolder()}
                  className="sa-btn-secondary min-h-[40px] px-3.5 py-2 text-[12.5px]"
                >
                  <ArrowSquareOut className="w-4 h-4" />
                  <span>{t.openFolder}</span>
                </button>
              </>
            )}

            {hasFinishedToClear && subView === 'queue' && (
              <button
                type="button"
                onClick={onClearCompleted}
                className="sa-btn-secondary min-h-[40px] px-3.5 py-2 text-[12.5px]"
              >
                <Trash className="w-4 h-4" />
                <span>{t.clearFinished}</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-view Switcher: Queue | History | Statistics */}
        <div
          role="tablist"
          aria-label={t.pageTitle}
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'queue'}
            onClick={() => setSubView('queue')}
            className={`min-h-[38px] px-3.5 py-1.5 text-[12.5px] ${
              subView === 'queue' ? 'sa-btn-primary shadow-sm' : 'sa-btn-secondary'
            }`}
          >
            <DownloadSimple className="w-4 h-4 shrink-0" />
            <span>{t.sectionQueue}</span>
            <span
              className={`font-mono-tabular text-[11px] ${
                subView === 'queue' ? 'opacity-85' : 'text-slate-500 dark:text-[#7f91a8]'
              }`}
            >
              {counts.all}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subView === 'history'}
            onClick={() => setSubView('history')}
            className={`min-h-[38px] px-3.5 py-1.5 text-[12.5px] ${
              subView === 'history' ? 'sa-btn-primary shadow-sm' : 'sa-btn-secondary'
            }`}
          >
            <ClockCounterClockwise className="w-4 h-4 shrink-0" />
            <span>{t.sectionHistory}</span>
            <span
              className={`font-mono-tabular text-[11px] ${
                subView === 'history' ? 'opacity-85' : 'text-slate-500 dark:text-[#7f91a8]'
              }`}
            >
              {historyRecords.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subView === 'statistics'}
            onClick={() => setSubView('statistics')}
            className={`min-h-[38px] px-3.5 py-1.5 text-[12.5px] ${
              subView === 'statistics' ? 'sa-btn-primary shadow-sm' : 'sa-btn-secondary'
            }`}
          >
            <ChartBar className="w-4 h-4 shrink-0" />
            <span>{t.sectionStatistics}</span>
          </button>
        </div>

        {subView === 'queue' && (
          <>

        {/* Web Preview Notice */}
        {!isDesktopApp && (
          <div className="sa-ps5-subpanel rounded-xl p-4 bg-sky-50/90 dark:bg-[#121e2e] border border-sky-200 dark:border-[#1a9fff]/30 flex items-start gap-3">
            <Desktop className="w-5 h-5 text-[#0284c7] dark:text-[#66c0f4] shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="text-[13px] font-bold text-slate-900 dark:text-white">
                {t.webNoticeTitle}
              </div>
              <p className="text-[12px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
                {t.webNoticeBody}
              </p>
            </div>
          </div>
        )}

        {/* Always-Visible qBittorrent Connection & Lifecycle Indicator */}
        {(() => {
          const detail = snapshot.torrentConnectionDetail;
          const qbitState = !isDesktopApp
            ? 'idle'
            : snapshot.torrentConnectionState ||
              (snapshot.torrentConnected ? 'connected' : 'failed');
          const isConnectingPhase =
            qbitState === 'checking' ||
            qbitState === 'starting' ||
            qbitState === 'connecting';

          let statusLabel = t.torrentDisconnected;
          let dotClass = 'bg-amber-500 dark:bg-amber-400';
          let iconClass = 'text-amber-600 dark:text-amber-400';
          let textClass = 'text-slate-800 dark:text-[#e5e9f0]';
          let cardClass =
            'bg-white dark:bg-[#171d25] border-slate-200 dark:border-white/[0.08]';

          if (!isDesktopApp) {
            statusLabel = t.torrentDisconnected;
          } else if (qbitState === 'connected') {
            statusLabel = t.torrentConnected;
            dotClass = 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]';
            iconClass = 'text-emerald-600 dark:text-emerald-400';
            textClass = 'text-emerald-800 dark:text-emerald-300';
            cardClass =
              'bg-emerald-50/75 dark:bg-emerald-950/25 border-emerald-300/70 dark:border-emerald-500/30';
          } else if (qbitState === 'checking') {
            statusLabel = t.torrentChecking;
            dotClass = 'bg-sky-500 animate-pulse';
            iconClass = 'text-sky-600 dark:text-sky-400';
            textClass = 'text-sky-800 dark:text-sky-300';
          } else if (qbitState === 'starting') {
            statusLabel = t.torrentStarting;
            dotClass = 'bg-sky-500 animate-pulse';
            iconClass = 'text-sky-600 dark:text-sky-400';
            textClass = 'text-sky-800 dark:text-sky-300';
          } else if (qbitState === 'connecting') {
            statusLabel = t.torrentConnecting;
            dotClass = 'bg-sky-500 animate-pulse';
            iconClass = 'text-sky-600 dark:text-sky-400';
            textClass = 'text-sky-800 dark:text-sky-300';
          } else if (qbitState === 'auth_required') {
            statusLabel = t.torrentAuthRequired;
            dotClass = 'bg-amber-500';
            iconClass = 'text-amber-600 dark:text-amber-400';
            textClass = 'text-amber-800 dark:text-amber-300';
          } else if (qbitState === 'not_installed') {
            statusLabel = t.torrentNotInstalled;
            dotClass = 'bg-slate-400 dark:bg-slate-500';
            iconClass = 'text-slate-500 dark:text-[#8b9bb4]';
            textClass = 'text-slate-700 dark:text-[#cbd5e1]';
          } else if (qbitState === 'webui_disabled') {
            statusLabel = t.torrentWebUiDisabled;
            dotClass = 'bg-amber-500';
            iconClass = 'text-amber-600 dark:text-amber-400';
            textClass = 'text-amber-800 dark:text-amber-300';
          } else if (qbitState === 'failed') {
            statusLabel = t.torrentFailed;
            dotClass = 'bg-rose-500';
            iconClass = 'text-rose-600 dark:text-rose-400';
            textClass = 'text-rose-700 dark:text-rose-300';
          }

          const showPortMismatchFix =
            isDesktopApp &&
            detail?.reasonCode === 'port_mismatch' &&
            typeof detail?.detectedConfigPort === 'number' &&
            detail.detectedConfigPort > 0 &&
            Boolean(onApplyDetectedPort);

          const showStartBackgroundBtn =
            isDesktopApp &&
            qbitState !== 'connected' &&
            qbitState !== 'not_installed' &&
            !isConnectingPhase &&
            (!detail?.processRunning || qbitState === 'webui_disabled') &&
            Boolean(onStartQbitBackground);

          const showReconnectBtn =
            isDesktopApp &&
            qbitState !== 'connected' &&
            qbitState !== 'not_installed' &&
            !isConnectingPhase &&
            Boolean(onReconnectTorrent) &&
            (!showStartBackgroundBtn ||
              (qbitState === 'webui_disabled' && Boolean(detail?.processRunning)));

          const showQuitQbitBtn =
            isDesktopApp &&
            (qbitState === 'connected' || Boolean(detail?.processRunning)) &&
            Boolean(onQuitQbit);

          return (
            <div
              role="status"
              aria-live="polite"
              className={`sa-ps5-subpanel rounded-xl px-4 py-3 border flex flex-wrap items-center justify-between gap-3 ${cardClass}`}
            >
              <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                {isConnectingPhase ? (
                  <SpinnerGap className={`w-4.5 h-4.5 shrink-0 animate-spin ${iconClass}`} />
                ) : (
                  <Magnet className={`w-4.5 h-4.5 shrink-0 ${iconClass}`} />
                )}
                <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 mt-1.5 sm:mt-0 ${dotClass}`} />
                <div className="min-w-0 space-y-0.5 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]">
                    <span className={`font-semibold ${textClass}`}>{statusLabel}</span>
                    {isDesktopApp && qbitState === 'connected' && snapshot.torrentVersion && (
                      <span dir="ltr" className="font-mono-tabular text-slate-600 dark:text-[#9cb0c9]">
                        · {snapshot.torrentVersion}
                        {snapshot.torrentWebApiVersion ? ` (API ${snapshot.torrentWebApiVersion})` : ''}
                      </span>
                    )}
                    {isDesktopApp &&
                      qbitState === 'connecting' &&
                      detail?.maxAttempts &&
                      detail.maxAttempts > 1 &&
                      detail.attempt ? (
                        <span dir="ltr" className="font-mono-tabular text-[11.5px] text-slate-500 dark:text-[#8b9bb4]">
                          ({detail.attempt}/{detail.maxAttempts})
                        </span>
                      ) : null}
                    {!isDesktopApp ? (
                      <span className="text-[12px] text-slate-500 dark:text-[#8b9bb4]">
                        · {t.torrentWebPreviewStatus}
                      </span>
                    ) : qbitState !== 'connected' && snapshot.torrentError ? (
                      <span className="text-[12px] text-slate-600 dark:text-[#9cb0c9] truncate max-w-full sm:max-w-xl">
                        · {snapshot.torrentError}
                      </span>
                    ) : null}
                  </div>
                  {isDesktopApp && qbitState !== 'connected' && detail?.hint && (
                    <p className="text-[11.5px] text-slate-500 dark:text-[#8b9bb4] leading-snug">
                      {detail.hint}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {showPortMismatchFix && detail?.detectedConfigPort && (
                  <button
                    type="button"
                    onClick={() => void onApplyDetectedPort?.(detail.detectedConfigPort!)}
                    className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <PlugsConnected className="w-3.5 h-3.5" />
                    <span>
                      {t.torrentSwitchPortBtn}{' '}
                      <span dir="ltr" className="font-mono-tabular">
                        {detail.detectedConfigPort}
                      </span>
                    </span>
                  </button>
                )}

                {showStartBackgroundBtn && (
                  <button
                    type="button"
                    onClick={() => void onStartQbitBackground?.()}
                    className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <Play weight="fill" className="w-3.5 h-3.5" />
                    <span>
                      {qbitState === 'webui_disabled'
                        ? detail?.processRunning
                          ? t.torrentEnableAndRestartBtn
                          : t.torrentEnableAndStartBtn
                        : t.torrentStartBackgroundBtn}
                    </span>
                  </button>
                )}

                {showReconnectBtn && (
                  <button
                    type="button"
                    onClick={() => void onReconnectTorrent?.()}
                    className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <ArrowClockwise className="w-3.5 h-3.5" />
                    <span>{t.torrentReconnectBtn}</span>
                  </button>
                )}

                {qbitState === 'auth_required' && (
                  <button
                    type="button"
                    onClick={onOpenTorrentSettings}
                    className="sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <Gear className="w-3.5 h-3.5" />
                    <span>{t.torrentFixAuthBtn}</span>
                  </button>
                )}

                {showQuitQbitBtn && (
                  <button
                    type="button"
                    onClick={() => void onQuitQbit?.()}
                    className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                  >
                    <Power className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                    <span>{t.torrentQuitQbitBtn}</span>
                  </button>
                )}

                {onOpenQbitSetupWizard && (
                  <button
                    type="button"
                    onClick={onOpenQbitSetupWizard}
                    className={
                      qbitState === 'not_installed'
                        ? 'sa-btn-primary min-h-[36px] px-3 py-1.5 text-[12px]'
                        : 'sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]'
                    }
                  >
                    <DownloadSimple className="w-3.5 h-3.5" />
                    <span>{tr.settings.torrentManageSetupBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenTorrentSettings}
                  className="sa-btn-secondary min-h-[36px] px-3 py-1.5 text-[12px]"
                >
                  <Gear className="w-3.5 h-3.5" />
                  <span>{t.configureTorrentBtn}</span>
                </button>
              </div>
            </div>
          );
        })()}

        {/* Quick-Add URL / Magnet / .torrent Bar */}
        <form
          onSubmit={handleQuickAdd}
          className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4 shadow-sm dark:shadow-lg space-y-2"
        >
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="sa-search-bar relative flex-1 min-w-0">
              <LinkSimple className="w-4 h-4 text-slate-400 dark:text-[#7f91a8] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                dir="ltr"
                value={quickUrl}
                onChange={(e) => {
                  setQuickUrl(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder={t.quickAddPlaceholder}
                className="sa-search-input w-full min-h-[42px] ps-10 pe-3.5 py-2 text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#6f829a]"
              />
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={isAdding || !quickUrl.trim()}
                className="sa-btn-primary flex-1 sm:flex-initial justify-center min-h-[42px] px-5 py-2 text-[13px] disabled:opacity-50"
              >
                <Plus weight="bold" className="w-4 h-4 shrink-0" />
                <span>{t.quickAddBtn}</span>
              </button>

              {isDesktopApp && onAddTorrentFile && (
                <button
                  type="button"
                  disabled={isAddingTorrentFile}
                  onClick={handleAddTorrentFileClick}
                  className="sa-btn-secondary justify-center min-h-[42px] px-4 py-2 text-[13px] disabled:opacity-50"
                >
                  <FilePlus className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
                  <span>{t.addTorrentFileBtn}</span>
                </button>
              )}
            </div>
          </div>

          {urlError && (
            <p className="text-[12px] text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
              <WarningCircle className="w-4 h-4 shrink-0" />
              <span>{urlError}</span>
            </p>
          )}
        </form>

        {/* 4-Metric Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4">
            <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
              {t.metricActive}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                {snapshot.queueStats?.activeTotal ?? counts.running}
              </span>
              {(snapshot.queueStats?.queuedTotal ?? counts.queued) > 0 && (
                <span className="text-[12px] font-medium font-mono-tabular text-slate-500 dark:text-[#8b9bb4]">
                  · {snapshot.queueStats?.queuedTotal ?? counts.queued} {t.metricQueuedSuffix}
                </span>
              )}
            </div>
          </div>

          <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4">
            <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
              {t.metricSpeed}
            </div>
            <div
              dir="ltr"
              className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-start"
            >
              <span className="text-xl font-bold font-mono-tabular text-[#0284c7] dark:text-[#38bdf8]">
                {formatDownloadSpeed(counts.totalSpeed)}
              </span>
              {counts.totalUploadSpeed > 0 && (
                <span className="text-[12px] font-semibold font-mono-tabular text-emerald-700 dark:text-[#4ade80]">
                  ↑ {formatDownloadSpeed(counts.totalUploadSpeed)}
                </span>
              )}
            </div>
          </div>

          <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4">
            <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
              {t.metricCompleted}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-emerald-700 dark:text-[#4ade80]">
              {counts.completed}
            </div>
          </div>

          <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4 min-w-0">
            <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <HardDrive className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.metricFreeDisk}</span>
              </span>
              {normalizedDrives.length > 1 ? (
                <select
                  aria-label={t.metricFreeDisk}
                  dir="ltr"
                  value={activeDrive?.id || ''}
                  onChange={(e) => setSelectedDriveId(e.target.value)}
                  className="text-[11px] font-mono-tabular font-semibold bg-slate-100 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.1] rounded-md px-1.5 py-0.5 text-slate-700 dark:text-[#cbd5e1] cursor-pointer focus:outline-none focus:border-[var(--sa-accent)] max-w-[118px] truncate shrink-0"
                >
                  {normalizedDrives.map((drive) => (
                    <option key={drive.id} value={drive.id}>
                      {drive.label ? `${drive.label} · ${drive.freeSpaceGB.toFixed(1)} GB` : `${drive.freeSpaceGB.toFixed(1)} GB`}
                    </option>
                  ))}
                </select>
              ) : activeDrive?.label ? (
                <span dir="ltr" className="text-[11px] font-mono-tabular text-slate-500 dark:text-[#7f91a8] shrink-0">
                  {activeDrive.label}
                </span>
              ) : null}
            </div>
            <div
              dir="ltr"
              className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-start"
            >
              <span className="text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                {activeDrive ? `${activeDrive.freeSpaceGB.toFixed(1)} GB` : '—'}
              </span>
              {activeDrive && activeDrive.totalSpaceGB > 0 && (
                <span className="text-[11.5px] font-mono-tabular text-slate-500 dark:text-[#8b9bb4]">
                  / {activeDrive.totalSpaceGB} GB
                </span>
              )}
            </div>
            {normalizedDrives.length > 1 && (
              <div
                dir="ltr"
                title={normalizedDrives
                  .map((d) => `${d.label || d.mount} ${d.freeSpaceGB.toFixed(1)} GB`)
                  .join(' · ')}
                className="mt-1 text-[11px] font-mono-tabular text-slate-500 dark:text-[#7f91a8] truncate text-start"
              >
                {normalizedDrives
                  .map((d) => `${d.label || d.mount} ${d.freeSpaceGB.toFixed(1)} GB`)
                  .join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Live Animated Download & Upload Speed Graph */}
        <TorrentSpeedGraph
          downloadBytesPerSec={counts.totalSpeed}
          uploadBytesPerSec={counts.totalUploadSpeed}
          hasActiveTransfers={
            counts.active > 0 || counts.totalSpeed > 0 || counts.totalUploadSpeed > 0
          }
          language={language}
          reduceVisualEffects={reduceVisualEffects}
        />

        {/* Filter Tabs + Search Input */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label={t.pageTitle}
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0"
          >
            {filterTabs.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[40px] px-3.5 py-2 text-[12.5px] ${
                    isSelected ? 'sa-btn-primary shadow-sm' : 'sa-btn-secondary'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      isSelected ? 'opacity-85' : 'text-slate-500 dark:text-[#7f91a8]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="sa-search-bar relative w-full md:w-72 shrink-0">
            <MagnifyingGlass className="w-4 h-4 text-slate-400 dark:text-[#7f91a8] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="sa-search-input w-full min-h-[40px] ps-9 pe-8 py-2 text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#6f829a]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={tr.library.clear}
                onClick={() => setSearchQuery('')}
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Downloads List / Empty State */}
        {filteredTasks.length === 0 ? (
          <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] py-14 px-6 text-center space-y-2.5">
            <div className="sa-icon-badge w-12 h-12 mx-auto">
              <FileArrowDown className="w-6 h-6" />
            </div>
            <h2 className="text-[15.5px] font-semibold text-slate-900 dark:text-white">
              {t.emptyTitle}
            </h2>
            <p className="text-[12.5px] text-slate-500 dark:text-[#8b9bb4] max-w-md mx-auto leading-relaxed">
              {t.emptySubtitle}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredTasks.map((task: DownloadTask) => (
              <DownloadTaskCard
                key={task.id}
                task={task}
                isDesktopApp={isDesktopApp}
                language={language}
                onPauseDownload={onPauseDownload}
                onResumeDownload={onResumeDownload}
                onCancelDownload={onCancelDownload}
                onRetryDownload={onRetryDownload}
                onRemoveDownload={handleRequestRemove}
                onOpenFolder={onOpenFolder}
                onOpenFile={onOpenFile}
                onOpenExternal={onOpenExternal}
              />
            ))}
          </div>
        )}
          </>
        )}

        {subView === 'history' && (
          <section className="space-y-4">
            {/* History Filter & Action Bar */}
            <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
                <div className="sa-search-bar relative flex-1 min-w-0 sm:max-w-xs">
                  <MagnifyingGlass className="w-4 h-4 text-slate-400 dark:text-[#7f91a8] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => {
                      setHistorySearch(e.target.value);
                      setHistoryPage(1);
                    }}
                    placeholder={t.historySearchPlaceholder}
                    className="sa-search-input w-full min-h-[38px] ps-9 pe-8 py-1.5 text-[12.5px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#6f829a]"
                  />
                  {historySearch && (
                    <button
                      type="button"
                      aria-label={tr.library.clear}
                      onClick={() => {
                        setHistorySearch('');
                        setHistoryPage(1);
                      }}
                      className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  aria-label={t.historyColStatus}
                  value={historyStatusFilter}
                  onChange={(e) => {
                    setHistoryStatusFilter(e.target.value as 'all' | DownloadHistoryStatus);
                    setHistoryPage(1);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-[var(--sa-btn-radius)] bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.1] text-[12.5px] text-slate-800 dark:text-[#e5e9f0]"
                >
                  <option value="all">{t.historyFilterStatusAll}</option>
                  <option value="completed">{t.statusCompleted}</option>
                  <option value="failed">{t.statusFailed}</option>
                  <option value="cancelled">{t.statusCancelled}</option>
                </select>

                <select
                  aria-label={t.historyColEngine}
                  value={historyEngineFilter}
                  onChange={(e) => {
                    setHistoryEngineFilter(e.target.value as 'all' | DownloadEngineType);
                    setHistoryPage(1);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-[var(--sa-btn-radius)] bg-slate-50 dark:bg-[#10151c] border border-slate-200 dark:border-white/[0.1] text-[12.5px] text-slate-800 dark:text-[#e5e9f0]"
                >
                  <option value="all">{t.historyFilterEngineAll}</option>
                  <option value="primary">{t.enginePrimary}</option>
                  <option value="aria2">{t.engineAria2}</option>
                  <option value="qbittorrent">{t.engineQbittorrent}</option>
                  <option value="mega">{t.engineMega}</option>
                  <option value="browser">{t.engineBrowser}</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {pagedHistory.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const pageIds = pagedHistory.items.map((item) => item.id);
                      const allSelected = pageIds.every((id) => selectedHistoryIds.has(id));
                      setSelectedHistoryIds((prev) => {
                        const next = new Set(prev);
                        if (allSelected) {
                          for (const id of pageIds) next.delete(id);
                        } else {
                          for (const id of pageIds) next.add(id);
                        }
                        return next;
                      });
                    }}
                    className="sa-btn-secondary min-h-[38px] px-3 py-1.5 text-[12px]"
                  >
                    <span>{t.historySelectAll}</span>
                  </button>
                )}

                {selectedHistoryIds.size > 0 && onRemoveHistoryItems && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistoryMode('selected')}
                    className="sa-btn-secondary min-h-[38px] px-3 py-1.5 text-[12px] hover:!border-rose-400 hover:!text-rose-600 dark:hover:!text-rose-300"
                  >
                    <Trash className="w-3.5 h-3.5" />
                    <span>
                      {t.historyClearSelected} ({selectedHistoryIds.size} {t.historySelectedSuffix})
                    </span>
                  </button>
                )}

                {historyRecords.length > 0 && onClearHistory && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistoryMode('all')}
                    className="sa-btn-secondary min-h-[38px] px-3 py-1.5 text-[12px] hover:!border-rose-400 hover:!text-rose-600 dark:hover:!text-rose-300"
                  >
                    <Trash className="w-3.5 h-3.5" />
                    <span>{t.historyClearAll}</span>
                  </button>
                )}
              </div>
            </div>

            {pagedHistory.items.length === 0 ? (
              <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] py-14 px-6 text-center space-y-2.5">
                <div className="sa-icon-badge w-12 h-12 mx-auto">
                  <ClockCounterClockwise className="w-6 h-6" />
                </div>
                <h2 className="text-[15.5px] font-semibold text-slate-900 dark:text-white">
                  {t.historyEmptyTitle}
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-[#8b9bb4] max-w-md mx-auto leading-relaxed">
                  {t.historyEmptyDesc}
                </p>
              </div>
            ) : (
              <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-start border-collapse min-w-[780px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#8b9bb4]">
                        <th className="py-2.5 px-3 w-10 text-center">
                          <span className="sr-only">{t.historySelectAll}</span>
                        </th>
                        <th className="py-2.5 px-3 text-start">{t.historyColFile}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColEngine}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColStatus}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColSize}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColAvgSpeed}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColDuration}</th>
                        <th className="py-2.5 px-3 text-start">{t.historyColDate}</th>
                        <th className="py-2.5 px-3 text-end">{t.historyColActions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06] text-[12.5px]">
                      {pagedHistory.items.map((rec) => {
                        const checked = selectedHistoryIds.has(rec.id);
                        const statusMeta = resolveStatusMeta(rec.status, t);
                        const bytesVal =
                          rec.status === 'completed'
                            ? rec.totalBytes || rec.downloadedBytes
                            : rec.downloadedBytes || rec.totalBytes;
                        const sizeDisplay =
                          bytesVal > 0 ? formatBytes(bytesVal) : t.notAvailable;
                        const avgDisplay =
                          rec.averageSpeedBytesPerSec && rec.averageSpeedBytesPerSec > 0
                            ? formatDownloadSpeed(rec.averageSpeedBytesPerSec)
                            : t.notAvailable;
                        const durationDisplay = formatDurationMs(rec.durationMs, t.notAvailable);
                        let dateDisplay = t.notAvailable;
                        try {
                          dateDisplay = new Intl.DateTimeFormat(tr.locale, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }).format(new Date(rec.completedAt || rec.createdAt));
                        } catch {
                          dateDisplay = new Date(rec.completedAt || rec.createdAt).toLocaleDateString();
                        }

                        return (
                          <tr
                            key={rec.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-white/[0.025] transition-colors"
                          >
                            <td className="py-3 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={rec.title}
                                onChange={(e) => {
                                  const isChecked = e.target.checked;
                                  setSelectedHistoryIds((prev) => {
                                    const next = new Set(prev);
                                    if (isChecked) next.add(rec.id);
                                    else next.delete(rec.id);
                                    return next;
                                  });
                                }}
                                className="w-4 h-4 rounded accent-[var(--sa-accent)] cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-3 max-w-[260px]">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                {rec.title}
                              </div>
                              {rec.fileName && rec.fileName !== rec.title && (
                                <div
                                  dir="ltr"
                                  className="text-[11px] font-mono-tabular text-slate-500 dark:text-[#8b9bb4] truncate text-start"
                                >
                                  {rec.fileName}
                                </div>
                              )}
                              {rec.errorSummary && (
                                <div
                                  title={rec.errorSummary}
                                  className="text-[11px] text-rose-600 dark:text-rose-400 truncate"
                                >
                                  {rec.errorSummary}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-[#cbd5e1] whitespace-nowrap">
                              {resolveEngineLabel(rec.engine, t)}
                            </td>
                            <td className={`py-3 px-3 font-semibold whitespace-nowrap ${statusMeta.textClass}`}>
                              {statusMeta.label}
                            </td>
                            <td dir="ltr" className="py-3 px-3 font-mono-tabular text-slate-700 dark:text-[#cbd5e1] whitespace-nowrap text-start">
                              {sizeDisplay}
                            </td>
                            <td dir="ltr" className="py-3 px-3 font-mono-tabular text-slate-700 dark:text-[#cbd5e1] whitespace-nowrap text-start">
                              {avgDisplay}
                            </td>
                            <td dir="ltr" className="py-3 px-3 font-mono-tabular text-slate-700 dark:text-[#cbd5e1] whitespace-nowrap text-start">
                              {durationDisplay}
                            </td>
                            <td className="py-3 px-3 text-[11.5px] text-slate-500 dark:text-[#8b9bb4] whitespace-nowrap">
                              {dateDisplay}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center justify-end gap-1.5">
                                {isDesktopApp &&
                                  rec.status === 'completed' &&
                                  rec.fileAvailable &&
                                  onOpenHistoryFile && (
                                    <button
                                      type="button"
                                      title={t.actionOpenFile}
                                      onClick={() => onOpenHistoryFile(rec.id)}
                                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-[var(--sa-btn-radius)] bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                    >
                                      <FileArrowDown className="w-3.5 h-3.5" />
                                      <span>{t.actionOpenFile}</span>
                                    </button>
                                  )}
                                {isDesktopApp && rec.savePath && onOpenHistoryFolder && (
                                  <button
                                    type="button"
                                    title={t.actionOpenFolder}
                                    onClick={() => onOpenHistoryFolder(rec.id)}
                                    className="sa-btn-secondary min-h-[30px] px-2.5 py-1 text-[11px]"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {onRemoveHistoryItems && (
                                  <button
                                    type="button"
                                    title={t.actionRemove}
                                    aria-label={t.actionRemove}
                                    onClick={() => void onRemoveHistoryItems([rec.id])}
                                    className="inline-flex items-center justify-center min-h-[30px] w-[30px] rounded-[var(--sa-btn-radius)] border border-slate-200 dark:border-white/[0.1] text-slate-500 hover:text-rose-600 dark:text-[#8b9bb4] dark:hover:text-rose-300 hover:border-rose-300 dark:hover:border-rose-500/40 transition-colors cursor-pointer"
                                  >
                                    <Trash className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {pagedHistory.totalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 dark:border-white/[0.08] text-[12px] text-slate-600 dark:text-[#8b9bb4]">
                    <span className="font-mono-tabular">
                      {t.historyPageLabel} {pagedHistory.page} / {pagedHistory.totalPages} ({pagedHistory.totalItems})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={pagedHistory.page <= 1}
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        className="sa-btn-secondary min-h-[32px] w-8 px-0 justify-center disabled:opacity-40"
                      >
                        <CaretLeft className="w-4 h-4 rtl:rotate-180" />
                      </button>
                      <button
                        type="button"
                        disabled={pagedHistory.page >= pagedHistory.totalPages}
                        onClick={() =>
                          setHistoryPage((p) => Math.min(pagedHistory.totalPages, p + 1))
                        }
                        className="sa-btn-secondary min-h-[32px] w-8 px-0 justify-center disabled:opacity-40"
                      >
                        <CaretRight className="w-4 h-4 rtl:rotate-180" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {subView === 'statistics' && (
          <section className="space-y-4">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
                  {t.statsTotalDownloads}
                </div>
                <div className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {downloadStats.totalDownloads}
                </div>
              </div>

              <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
                  {t.statsCompleted}
                </div>
                <div className="mt-1 text-xl font-bold font-mono-tabular text-emerald-700 dark:text-[#4ade80]">
                  {downloadStats.completedCount}
                </div>
              </div>

              <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
                  {t.statsFailedOrCancelled}
                </div>
                <div className="mt-1 text-xl font-bold font-mono-tabular text-rose-600 dark:text-rose-400">
                  {downloadStats.failedCount + downloadStats.cancelledCount}
                </div>
              </div>

              <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
                  {t.statsTotalData}
                </div>
                <div
                  dir="ltr"
                  className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white text-start"
                >
                  {downloadStats.totalCompletedBytes > 0
                    ? formatBytes(downloadStats.totalCompletedBytes)
                    : '0 B'}
                </div>
              </div>

              <div className="sa-ps5-subpanel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 col-span-2 md:col-span-1">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-[#8b9bb4]">
                  {t.statsAvgSpeed}
                </div>
                <div
                  dir="ltr"
                  className="mt-1 text-xl font-bold font-mono-tabular text-[#0284c7] dark:text-[#38bdf8] text-start"
                >
                  {downloadStats.overallAverageSpeedBytesPerSec !== null
                    ? formatDownloadSpeed(downloadStats.overallAverageSpeedBytesPerSec)
                    : t.notAvailable}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* By Download Engine */}
              <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-3">
                <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                  {t.statsEngineBreakdown}
                </h2>
                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                  {downloadStats.byEngine.map((row) => (
                    <div
                      key={row.engine}
                      className="py-2.5 flex items-center justify-between gap-3 text-[12.5px]"
                    >
                      <span className="font-medium text-slate-800 dark:text-[#e5e9f0]">
                        {resolveEngineLabel(row.engine, t)}
                      </span>
                      <div className="flex items-center gap-4 font-mono-tabular text-[12px]">
                        <span className="text-emerald-700 dark:text-[#4ade80]">
                          {row.completedCount} {t.statusCompleted}
                        </span>
                        <span className="text-rose-600 dark:text-rose-400">
                          {row.failedCount + row.cancelledCount} {t.tabFailed}
                        </span>
                        <span
                          dir="ltr"
                          className="min-w-[74px] text-end font-semibold text-slate-900 dark:text-white"
                        >
                          {row.totalCompletedBytes > 0
                            ? formatBytes(row.totalCompletedBytes)
                            : '0 B'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Last 7 Days Activity */}
              <div className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-3">
                <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                  {t.statsActivity7Days}
                </h2>
                {downloadStats.recentDailyActivity.every((d) => d.completedCount === 0) ? (
                  <p className="py-8 text-center text-[12.5px] text-slate-500 dark:text-[#8b9bb4]">
                    {t.statsNoActivity}
                  </p>
                ) : (
                  (() => {
                    const maxBytes = Math.max(
                      1,
                      ...downloadStats.recentDailyActivity.map((d) => d.totalBytes || 0)
                    );
                    const maxCount = Math.max(
                      1,
                      ...downloadStats.recentDailyActivity.map((d) => d.completedCount || 0)
                    );
                    return (
                      <div className="space-y-2.5">
                        {downloadStats.recentDailyActivity.map((day) => {
                          const pct =
                            day.totalBytes > 0
                              ? Math.max(6, Math.round((day.totalBytes / maxBytes) * 100))
                              : day.completedCount > 0
                              ? Math.max(6, Math.round((day.completedCount / maxCount) * 100))
                              : 0;
                          return (
                            <div key={day.dateKey} className="space-y-1">
                              <div className="flex items-center justify-between text-[12px]">
                                <span className="font-medium text-slate-700 dark:text-[#cbd5e1]">
                                  {day.label}
                                </span>
                                <span className="font-mono-tabular text-slate-500 dark:text-[#8b9bb4]">
                                  {day.completedCount} {t.statsDownloadsUnit}
                                  {day.totalBytes > 0 ? ` · ${formatBytes(day.totalBytes)}` : ''}
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#0e131a] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[var(--sa-accent)] transition-all duration-300"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>
            </div>
          </section>
        )}
      </div>

      {confirmClearHistoryMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sa-confirm-clear-history-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.12] p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
                <WarningCircle className="w-5 h-5" weight="fill" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3
                  id="sa-confirm-clear-history-title"
                  className="text-[15px] font-bold text-slate-900 dark:text-white"
                >
                  {t.historyClearConfirmTitle}
                </h3>
                <p className="text-[12.5px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed">
                  {t.historyClearConfirmDesc}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearHistoryMode(null)}
                className="sa-btn-secondary min-h-[38px] px-3.5 py-1.5 text-[12.5px]"
              >
                {t.historyCancelBtn}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const mode = confirmClearHistoryMode;
                  setConfirmClearHistoryMode(null);
                  if (mode === 'all') {
                    setSelectedHistoryIds(new Set());
                    await onClearHistory?.();
                  } else if (mode === 'selected') {
                    const ids = Array.from(selectedHistoryIds);
                    setSelectedHistoryIds(new Set());
                    if (ids.length > 0) {
                      await onRemoveHistoryItems?.(ids);
                    }
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-[var(--sa-btn-radius)] bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-semibold transition-colors cursor-pointer"
              >
                <Trash className="w-4 h-4" />
                <span>{t.historyConfirmClearBtn}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sa-confirm-delete-download-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.12] p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
                <WarningCircle className="w-5 h-5" weight="fill" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3
                  id="sa-confirm-delete-download-title"
                  className="text-[15px] font-bold text-slate-900 dark:text-white"
                >
                  Preserve or Delete Partial Download?
                </h3>
                <p className="text-[12.5px] text-slate-600 dark:text-[#9cb0c9] leading-relaxed break-words">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {pendingDeleteTask.fileName || pendingDeleteTask.title}
                  </span>{' '}
                  {pendingDeleteTask.downloadedBytes > 0
                    ? `has ${formatBytes(pendingDeleteTask.downloadedBytes)} saved on disk.`
                    : 'may have saved partial pieces or resume data on disk.'}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const targetId = pendingDeleteTask.id;
                  setPendingDeleteTask(null);
                  onRemoveDownload(targetId, false, false);
                }}
                className="sa-btn-secondary w-full justify-center min-h-[40px] px-3 py-2 text-[12.5px]"
              >
                Remove from List (Keep Partial File on Disk)
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = pendingDeleteTask.id;
                  setPendingDeleteTask(null);
                  onRemoveDownload(targetId, true, true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-[var(--sa-btn-radius)] bg-rose-600 hover:bg-rose-700 text-white text-[12.5px] font-semibold transition-colors cursor-pointer"
              >
                <Trash className="w-4 h-4" />
                <span>Delete Download &amp; Partial Files Permanently</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingDeleteTask(null)}
                className="w-full inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-lg text-[12px] font-medium text-slate-500 hover:text-slate-800 dark:text-[#8b9bb4] dark:hover:text-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
