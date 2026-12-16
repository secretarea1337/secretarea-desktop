import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  Info,
  Lightning,
  Sparkle,
  SpinnerGap,
  WarningCircle,
  Wrench,
  X,
} from '@phosphor-icons/react';
import {
  formatByteSize,
  formatTransferSpeed,
  type DesktopReleaseNotesPayload,
  type DesktopUpdateState,
} from '../services/desktopUpdater';
import {
  getAppVersionString,
  type AppLanguage,
  type AppThemeMode,
} from '../services/launcherSettings';
import { parseGithubReleaseNotes } from '../data/releaseChangelog';
import { getTranslations } from '../i18n/translations';

interface DesktopUpdaterUIProps {
  isOpen: boolean;
  isDesktopApp?: boolean;
  activeTheme?: AppThemeMode;
  language?: AppLanguage;
  state: DesktopUpdateState | null;
  fetchedReleaseNotes?: DesktopReleaseNotesPayload | null;
  onClose: () => void;
  onCheckForUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallAndRestart: () => void;
  onPostponeUpdate: () => void;
  onOpenModal: () => void;
  onOpenUpdateHistory?: () => void;
}

export function DesktopUpdaterModal({
  isOpen,
  isDesktopApp = true,
  activeTheme = 'default',
  language = 'en',
  state,
  fetchedReleaseNotes = null,
  onClose,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallAndRestart,
  onPostponeUpdate,
  onOpenModal,
  onOpenUpdateHistory,
}: DesktopUpdaterUIProps) {
  const effectiveState: DesktopUpdateState = state || {
    status: 'idle',
    currentVersion: getAppVersionString(),
    availableVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseDate: null,
    progress: null,
    error: null,
    isManualCheck: false,
    postponed: false,
    lastCheckedAt: null,
    autoUpdateSupported: isDesktopApp,
    manualDownloadUrl: 'https://github.com/secretarea1337/secretarea-desktop/releases/latest',
  };
  const fullTranslations = getTranslations(language);
  const t = fullTranslations.updater;
  const isPs5Theme = activeTheme === 'ps5';
  const isXboxTheme = activeTheme === 'xbox';

  const isChecking = effectiveState.status === 'checking';
  const isDownloading = effectiveState.status === 'downloading';
  const isAvailable = effectiveState.status === 'available';
  const isDownloaded = effectiveState.status === 'downloaded';
  const isUpToDate = effectiveState.status === 'not-available';
  const isError = effectiveState.status === 'error';
  const isIdle = effectiveState.status === 'idle';

  const currentVersion = effectiveState.currentVersion || getAppVersionString();
  const targetVersion = effectiveState.availableVersion || currentVersion;

  const rawNotes =
    effectiveState.releaseNotes ||
    (fetchedReleaseNotes &&
    fetchedReleaseNotes.version.replace(/^v/i, '') === targetVersion.replace(/^v/i, '')
      ? fetchedReleaseNotes.notes
      : null);

  const rawReleaseName =
    effectiveState.releaseName ||
    (fetchedReleaseNotes &&
    fetchedReleaseNotes.version.replace(/^v/i, '') === targetVersion.replace(/^v/i, '')
      ? fetchedReleaseNotes.releaseName
      : null);

  const changelog =
    isAvailable || isDownloaded || isDownloading
      ? parseGithubReleaseNotes(targetVersion, language, rawReleaseName, rawNotes)
      : null;

  const progressPercent = Math.round(effectiveState.progress?.percent || 0);
  const transferredText = effectiveState.progress ? formatByteSize(effectiveState.progress.transferred) : '';
  const totalText = effectiveState.progress ? formatByteSize(effectiveState.progress.total) : '';
  const speedText = effectiveState.progress ? formatTransferSpeed(effectiveState.progress.bytesPerSecond) : '';

  const showFloatingNotification =
    !isOpen &&
    !effectiveState.postponed &&
    (isAvailable || isDownloading || isDownloaded);

  const renderWhatsNewBox = () => {
    if (!changelog || changelog.items.length === 0) return null;
    return (
      <div
        className={`rounded-lg border p-3 space-y-2.5 ${
          isPs5Theme || isXboxTheme
            ? 'bg-black/30 border-white/[0.08]'
            : 'bg-white border-slate-200 dark:bg-black/30 dark:border-white/[0.08]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-white/[0.07]">
          <div className="min-w-0">
            <div
              className={`text-[12px] font-bold flex items-center gap-1.5 ${
                isPs5Theme || isXboxTheme ? 'text-white' : 'text-slate-900 dark:text-white'
              }`}
            >
              <Sparkle weight="fill" className="w-3.5 h-3.5 text-[var(--sa-accent)] shrink-0" />
              <span className="truncate">{t.whatsNewTitle}</span>
            </div>
            {changelog.releaseTitle && (
              <p
                className={`text-[11px] truncate mt-0.5 ${
                  isPs5Theme || isXboxTheme ? 'text-[#9fb0c7]' : 'text-slate-500 dark:text-[#9fb0c7]'
                }`}
              >
                {changelog.releaseTitle}
              </p>
            )}
          </div>
          <span
            dir="ltr"
            className="text-[11px] font-mono-tabular font-semibold text-[var(--sa-accent)] shrink-0"
          >
            v{changelog.version} · {changelog.items.length} {t.whatsNewCountSuffix}
          </span>
        </div>

        <ul className="max-h-44 overflow-y-auto space-y-2 pe-1">
          {changelog.items.map((item, idx) => {
            const CategoryIcon =
              item.category === 'fix'
                ? Wrench
                : item.category === 'improvement'
                ? Lightning
                : Sparkle;
            const categoryLabel =
              item.category === 'fix'
                ? t.categoryFix
                : item.category === 'improvement'
                ? t.categoryImprovement
                : t.categoryFeature;
            const categoryColor =
              item.category === 'fix'
                ? 'text-amber-700 dark:text-amber-300'
                : item.category === 'improvement'
                ? 'text-emerald-700 dark:text-[#4ade80]'
                : 'text-[var(--sa-accent)]';

            return (
              <li
                key={`${item.title}-${idx}`}
                className="flex items-start gap-2 pb-2 last:pb-0 border-b last:border-b-0 border-slate-200/70 dark:border-white/[0.06]"
              >
                <CategoryIcon
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${categoryColor}`}
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${categoryColor}`}>
                      {categoryLabel}
                    </span>
                    <span
                      className={`text-[12px] font-semibold ${
                        isPs5Theme || isXboxTheme ? 'text-white' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {item.title}
                    </span>
                  </div>
                  {item.description && item.description !== item.title && (
                    <p
                      className={`text-[11px] leading-relaxed ${
                        isPs5Theme || isXboxTheme ? 'text-[#b8c7dc]' : 'text-slate-600 dark:text-[#9cb0c9]'
                      }`}
                    >
                      {item.description}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <>
      {/* Non-blocking Floating Update Notification */}
      {showFloatingNotification && (
        <div
          role="dialog"
          aria-label="Desktop update notification"
          className={`fixed bottom-4 end-4 z-[96] w-[360px] max-w-[calc(100vw-2rem)] rounded-[var(--sa-card-radius)] border shadow-[0_18px_48px_rgba(0,0,0,0.22)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.65)] backdrop-blur-[var(--sa-panel-blur)] p-4 transition-all ${
            isPs5Theme
              ? 'bg-[#04183d]/92 border-white/[0.18] text-white'
              : isXboxTheme
              ? 'bg-[#091f0d]/94 border-[#52e042]/35 text-[#ecfdf0]'
              : 'bg-[var(--sa-bg-surface-glass)] border-[var(--sa-border-strong)] text-[var(--sa-text-primary)]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-[var(--sa-btn-radius)] flex items-center justify-center shrink-0 ${
                  isDownloaded
                    ? 'bg-emerald-500/15 text-emerald-600 dark:bg-[#10b981]/20 dark:text-[#34d399]'
                    : 'bg-[var(--sa-accent-soft)] text-[var(--sa-accent)]'
                }`}
              >
                {isDownloading ? (
                  <SpinnerGap className="w-4 h-4 animate-spin" />
                ) : isDownloaded ? (
                  <CheckCircle className="w-4 h-4" />
                ) : (
                  <Sparkle className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <div
                  className={`text-[13px] font-bold leading-tight truncate ${
                    isPs5Theme || isXboxTheme
                      ? 'text-white'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {isDownloaded
                    ? `${t.toastUpdateReady} · v${effectiveState.availableVersion}`
                    : isDownloading
                    ? `${t.toastDownloading} v${effectiveState.availableVersion}`
                    : `${t.toastUpdateAvailable} · v${effectiveState.availableVersion}`}
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    isPs5Theme || isXboxTheme
                      ? 'text-[#9fb0c7]'
                      : 'text-slate-500 dark:text-[#9fb0c7]'
                  }`}
                >
                  {isDownloaded
                    ? t.restartHint
                    : isDownloading
                    ? `${progressPercent}%${speedText ? ` · ${speedText}` : ''}`
                    : `${t.installedVersionLabel}: v${currentVersion}`}
                </div>
              </div>
            </div>

            {!isDownloading && (
              <button
                type="button"
                onClick={onPostponeUpdate}
                aria-label="Postpone update notification"
                title={t.laterBtn}
                className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                  isPs5Theme || isXboxTheme
                    ? 'text-[#8b9bb4] hover:text-white hover:bg-white/[0.08]'
                    : 'text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:text-[#8b9bb4] dark:hover:text-white dark:hover:bg-white/[0.08]'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!isDownloading && changelog && changelog.items.length > 0 && (
            <div
              className={`mt-2.5 rounded-md border px-2.5 py-2 text-[11px] space-y-1 ${
                isPs5Theme || isXboxTheme
                  ? 'bg-black/25 border-white/[0.08] text-[#c7d5e8]'
                  : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-black/25 dark:border-white/[0.08] dark:text-[#b8c7dc]'
              }`}
            >
              <div className="font-semibold text-[var(--sa-accent)]">
                {t.whatsNewTitle} ({changelog.items.length})
              </div>
              <div className="truncate">
                • {changelog.items[0]?.title}
              </div>
            </div>
          )}

          {isDownloading && (
            <div className="mt-3 space-y-1.5">
              <div
                className={`w-full h-2 rounded-full overflow-hidden border ${
                  isPs5Theme || isXboxTheme
                    ? 'bg-black/40 border-white/[0.08]'
                    : 'bg-slate-200 border-slate-300 dark:bg-black/40 dark:border-white/[0.08]'
                }`}
              >
                <div
                  className="h-full bg-gradient-to-r from-[var(--sa-accent)] to-[var(--sa-secondary)] transition-all duration-150"
                  style={{ width: `${Math.max(4, progressPercent)}%` }}
                />
              </div>
              {effectiveState.progress && effectiveState.progress.total > 0 && (
                <div
                  dir="ltr"
                  className={`flex items-center justify-between text-[10.5px] font-mono-tabular ${
                    isPs5Theme || isXboxTheme
                      ? 'text-[#8b9bb4]'
                      : 'text-slate-500 dark:text-[#8b9bb4]'
                  }`}
                >
                  <span>
                    {transferredText} / {totalText}
                  </span>
                  <span>{progressPercent}%</span>
                </div>
              )}
            </div>
          )}

          {!isDownloading && (
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onOpenModal}
                className={`px-2.5 py-1.5 rounded-[var(--sa-btn-radius)] text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isPs5Theme || isXboxTheme
                    ? 'text-[#9fb0c7] hover:text-white hover:bg-white/[0.06]'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-white/[0.06]'
                }`}
              >
                {t.detailsBtn}
              </button>
              <button
                type="button"
                onClick={onPostponeUpdate}
                className={`px-2.5 py-1.5 rounded-[var(--sa-btn-radius)] text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isPs5Theme || isXboxTheme
                    ? 'text-[#b8c7dc] bg-white/[0.06] hover:bg-white/[0.12]'
                    : 'text-slate-700 bg-slate-100 hover:bg-slate-200 dark:text-[#b8c7dc] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]'
                }`}
              >
                {t.laterBtn}
              </button>
              {isAvailable && (
                <button
                  type="button"
                  onClick={onDownloadUpdate}
                  className="sa-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <DownloadSimple className="w-3.5 h-3.5" />
                  <span>{t.downloadUpdateBtn}</span>
                </button>
              )}
              {isDownloaded && (
                <button
                  type="button"
                  onClick={onInstallAndRestart}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#10b981] hover:bg-[#34d399] text-[#052e1e] text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ArrowCounterClockwise className="w-3.5 h-3.5" />
                  <span>{t.installRestartBtn}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* About & Software Updates Modal */}
      {isOpen && (
        <div
          className="fixed inset-0 z-[98] bg-slate-900/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="About SecretArea and Software Updates"
        >
          <div
            className={`sa-ps5-panel w-full max-w-lg max-h-[90dvh] flex flex-col rounded-[var(--sa-card-radius)] border shadow-2xl overflow-hidden ${
              isPs5Theme
                ? 'bg-[#031333]/95 border-white/[0.18] text-white'
                : isXboxTheme
                ? 'bg-[#081b0c]/96 border-[#52e042]/35 text-[#ecfdf0]'
                : 'bg-[var(--sa-bg-surface-solid)] border-[var(--sa-border-strong)] text-[var(--sa-text-primary)]'
            }`}
          >
            {/* Header */}
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
                isPs5Theme || isXboxTheme
                  ? 'border-white/[0.08] bg-white/[0.03]'
                  : 'bg-slate-50 border-slate-200 dark:bg-[#11161e] dark:border-white/[0.08]'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="sa-icon-badge w-9 h-9">
                  <Info className="w-[18px] h-[18px]" />
                </div>
                <div>
                  <h2
                    className={`text-[15.5px] font-semibold tracking-normal leading-snug ${
                      isPs5Theme || isXboxTheme
                        ? 'text-white'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {t.title}
                  </h2>
                  <p
                    className={`text-[11.5px] ${
                      isPs5Theme || isXboxTheme
                        ? 'text-[#8b9bb4]'
                        : 'text-slate-500 dark:text-[#8b9bb4]'
                    }`}
                  >
                    {t.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close updates dialog"
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  isPs5Theme || isXboxTheme
                    ? 'text-[#8b9bb4] hover:text-white hover:bg-white/[0.08]'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200 dark:text-[#8b9bb4] dark:hover:text-white dark:hover:bg-white/[0.08]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Installed Version Row */}
              <div
                className={`rounded-lg border px-4 py-3 flex items-center justify-between gap-3 ${
                  isPs5Theme || isXboxTheme
                    ? 'bg-black/25 border-white/[0.07]'
                    : 'bg-slate-50 border-slate-200 dark:bg-black/25 dark:border-white/[0.07]'
                }`}
              >
                <div>
                  <div
                    className={`text-[11px] uppercase tracking-wider font-semibold ${
                      isPs5Theme || isXboxTheme
                        ? 'text-[#8b9bb4]'
                        : 'text-slate-500 dark:text-[#8b9bb4]'
                    }`}
                  >
                    {t.currentVersionLabel}
                  </div>
                  <div
                    dir="ltr"
                    className={`text-[16px] font-bold font-mono-tabular mt-0.5 ${
                      isPs5Theme || isXboxTheme
                        ? 'text-white'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    v{currentVersion}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onOpenUpdateHistory && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUpdateHistory();
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                        isPs5Theme || isXboxTheme
                          ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#dce4ee] border-white/[0.1]'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:text-[#dce4ee] dark:border-white/[0.1]'
                      }`}
                    >
                      <ClockCounterClockwise className="w-3.5 h-3.5" />
                      <span>{fullTranslations.updateHistory.openHistoryBtn}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onCheckForUpdates}
                    disabled={isChecking || isDownloading}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md disabled:opacity-50 disabled:cursor-not-allowed text-[12px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                      isPs5Theme || isXboxTheme
                        ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white border-white/[0.1]'
                        : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white dark:border-white/[0.1]'
                    }`}
                  >
                    <ArrowsClockwise className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                    <span>{isChecking ? t.checkingBtn : t.checkBtn}</span>
                  </button>
                </div>
              </div>

              {!isDesktopApp && (
                <div className="rounded-[var(--sa-card-inner-radius)] border px-4 py-3 flex items-start gap-2.5 text-[12px] bg-[var(--sa-accent-soft)] border-[var(--sa-accent-ring)] text-[var(--sa-text-primary)]">
                  <Info className="w-4 h-4 text-[var(--sa-accent)] shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{t.webPreviewNote}</span>
                </div>
              )}

              {isIdle && (
                <div
                  className={`rounded-lg border px-4 py-3 flex items-center gap-2.5 text-[13px] ${
                    isPs5Theme || isXboxTheme
                      ? 'bg-black/25 border-white/[0.1] text-[#cbd5e1]'
                      : 'bg-slate-50 border-slate-200 text-slate-700 dark:bg-black/25 dark:border-white/[0.1] dark:text-[#cbd5e1]'
                  }`}
                >
                  <Info className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
                  <span>{t.readyToCheckMsg}</span>
                </div>
              )}

              {/* Status Feedback */}
              {isUpToDate && (
                <div
                  className={`rounded-lg border px-4 py-3 flex items-center gap-2.5 text-[13px] ${
                    isPs5Theme || isXboxTheme
                      ? 'bg-[#064e3b]/35 border-[#10b981]/35 text-[#a7f3d0]'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-[#064e3b]/35 dark:border-[#10b981]/35 dark:text-[#a7f3d0]'
                  }`}
                >
                  <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-[#34d399] shrink-0" />
                  <span>{t.upToDateMsg}</span>
                </div>
              )}

              {isChecking && (
                <div className="rounded-[var(--sa-card-inner-radius)] border px-4 py-3 flex items-center gap-2.5 text-[13px] bg-[var(--sa-accent-soft)] border-[var(--sa-accent-ring)] text-[var(--sa-text-primary)]">
                  <SpinnerGap className="w-4 h-4 text-[var(--sa-accent)] animate-spin shrink-0" />
                  <span>{t.checkingMsg}</span>
                </div>
              )}

              {isAvailable && (
                <div className="rounded-[var(--sa-card-inner-radius)] border p-4 space-y-3 bg-[var(--sa-accent-soft)] border-[var(--sa-accent-ring)]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkle className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
                      <span
                        className={`text-[13.5px] font-bold ${
                          isPs5Theme || isXboxTheme
                            ? 'text-white'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {t.newVersionAvailable}:{' '}
                        <span dir="ltr" className="font-mono-tabular">
                          v{effectiveState.availableVersion}
                        </span>
                      </span>
                    </div>
                  </div>

                  {renderWhatsNewBox()}

                  {effectiveState.autoUpdateSupported === false && (
                    <p
                      className={`text-[11.5px] leading-relaxed rounded-md px-3 py-2 border ${
                        isPs5Theme || isXboxTheme
                          ? 'bg-black/25 border-white/[0.08] text-[#b8c7dc]'
                          : 'bg-white/75 border-slate-200 text-slate-600 dark:bg-black/25 dark:border-white/[0.08] dark:text-[#b8c7dc]'
                      }`}
                    >
                      {effectiveState.linuxPackageType === 'deb'
                        ? 'Automatic in-place updates are only supported on Windows, signed macOS, and Linux AppImage builds. Clicking download will open the GitHub Release page to download the latest .deb package manually.'
                        : t.macManualUpdateNote}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onPostponeUpdate();
                        onClose();
                      }}
                      className={`px-3 py-1.5 rounded-[var(--sa-btn-radius)] text-[12px] font-medium transition-colors cursor-pointer ${
                        isPs5Theme || isXboxTheme
                          ? 'text-[#b8c7dc] bg-white/[0.06] hover:bg-white/[0.12]'
                          : 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 dark:border-transparent dark:text-[#b8c7dc] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]'
                      }`}
                    >
                      {t.laterBtn}
                    </button>
                    {!isDesktopApp ? (
                      <a
                        href={
                          effectiveState.manualDownloadUrl ||
                          'https://github.com/secretarea1337/secretarea-desktop/releases/latest'
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="sa-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                      >
                        <DownloadSimple className="w-3.5 h-3.5" />
                        <span>{t.downloadUpdateBtn}</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={onDownloadUpdate}
                        className="sa-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                      >
                        <DownloadSimple className="w-3.5 h-3.5" />
                        <span>{t.downloadUpdateBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {isDownloading && (
                <div className="rounded-[var(--sa-card-inner-radius)] border p-4 space-y-2.5 bg-[var(--sa-accent-soft)] border-[var(--sa-accent-ring)]">
                  <div
                    className={`flex items-center justify-between gap-2 text-[13px] font-semibold ${
                      isPs5Theme || isXboxTheme
                        ? 'text-white'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <SpinnerGap className="w-4 h-4 text-[var(--sa-accent)] animate-spin" />
                      <span>
                        {t.downloadingPrefix}{' '}
                        <span dir="ltr" className="font-mono-tabular">
                          v{effectiveState.availableVersion}
                        </span>
                        ...
                      </span>
                    </span>
                    <span className="font-mono-tabular">{progressPercent}%</span>
                  </div>
                  <div
                    className={`w-full h-2.5 rounded-full overflow-hidden border ${
                      isPs5Theme || isXboxTheme
                        ? 'bg-black/40 border-white/[0.08]'
                        : 'bg-slate-200 border-slate-300 dark:bg-black/40 dark:border-white/[0.08]'
                    }`}
                  >
                    <div
                      className="h-full bg-gradient-to-r from-[var(--sa-accent)] to-[var(--sa-secondary)] transition-all duration-150"
                      style={{ width: `${Math.max(4, progressPercent)}%` }}
                    />
                  </div>
                  <div
                    dir="ltr"
                    className={`flex items-center justify-between text-[11px] font-mono-tabular ${
                      isPs5Theme || isXboxTheme
                        ? 'text-[#9fb0c7]'
                        : 'text-slate-600 dark:text-[#9fb0c7]'
                    }`}
                  >
                    <span>
                      {effectiveState.progress && effectiveState.progress.total > 0
                        ? `${transferredText} / ${totalText}`
                        : t.preparingDownload}
                    </span>
                    <span>{speedText}</span>
                  </div>
                </div>
              )}

              {isDownloaded && (
                <div
                  className={`rounded-lg border p-4 space-y-3 ${
                    isPs5Theme || isXboxTheme
                      ? 'bg-[#064e3b]/40 border-[#10b981]/45'
                      : 'bg-emerald-50 border-emerald-300 dark:bg-[#064e3b]/40 dark:border-[#10b981]/45'
                  }`}
                >
                  <div
                    className={`flex items-center gap-2 text-[13.5px] font-bold ${
                      isPs5Theme || isXboxTheme
                        ? 'text-[#a7f3d0]'
                        : 'text-emerald-800 dark:text-[#a7f3d0]'
                    }`}
                  >
                    <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-[#34d399] shrink-0" />
                    <span>
                      <span dir="ltr" className="font-mono-tabular">
                        v{effectiveState.availableVersion}
                      </span>{' '}
                      {t.readyToInstall}
                    </span>
                  </div>
                  <p
                    className={`text-[12px] leading-relaxed ${
                      isPs5Theme || isXboxTheme
                        ? 'text-[#c7d5e8]'
                        : 'text-slate-700 dark:text-[#c7d5e8]'
                    }`}
                  >
                    {t.readyToInstallDesc}
                  </p>

                  {renderWhatsNewBox()}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onPostponeUpdate();
                        onClose();
                      }}
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                        isPs5Theme || isXboxTheme
                          ? 'text-[#c7d5e8] bg-white/[0.08] hover:bg-white/[0.14]'
                          : 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 dark:border-transparent dark:text-[#c7d5e8] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]'
                      }`}
                    >
                      {t.postponeBtn}
                    </button>
                    <button
                      type="button"
                      onClick={onInstallAndRestart}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#10b981] hover:bg-[#34d399] text-[#052e1e] text-[12px] font-bold transition-colors cursor-pointer"
                    >
                      <ArrowCounterClockwise className="w-3.5 h-3.5" />
                      <span>{t.installRestartBtn}</span>
                    </button>
                  </div>
                </div>
              )}

              {isError && (
                <div
                  className={`rounded-lg border px-4 py-3 flex items-start gap-2.5 text-[12.5px] ${
                    isPs5Theme || isXboxTheme
                      ? 'bg-[#7f1d1d]/35 border-[#ef4444]/40 text-[#fecaca]'
                      : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-[#7f1d1d]/35 dark:border-[#ef4444]/40 dark:text-[#fecaca]'
                  }`}
                >
                  <WarningCircle className="w-4 h-4 text-rose-600 dark:text-[#f87171] shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    {effectiveState.error || t.errorFallback}
                  </span>
                </div>
              )}

              {effectiveState.lastCheckedAt && (
                <div
                  className={`text-[11px] text-center ${
                    isPs5Theme || isXboxTheme
                      ? 'text-[#7f8ea3]'
                      : 'text-slate-500 dark:text-[#7f8ea3]'
                  }`}
                >
                  {t.lastCheckedLabel}: {new Date(effectiveState.lastCheckedAt).toLocaleString()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
