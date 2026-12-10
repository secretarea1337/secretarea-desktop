import { useState, type ReactNode } from 'react';
import {
  ArrowsClockwise,
  Check,
  Cpu,
  GraphicsCard,
  HardDrive,
  Info,
  Laptop,
  Memory,
  Monitor,
  SlidersHorizontal,
  Warning,
  X,
} from '@phosphor-icons/react';
import type { CanRunEvaluation, RequirementCheckRow } from '../services/canRunIt';
import { inferOsPlatformFromName, type SystemHardwareSpecs } from '../services/systemSpecs';
import type { AppLanguage } from '../services/launcherSettings';
import { getTranslations } from '../i18n/translations';

function getRowIcon(key: RequirementCheckRow['key']): ReactNode {
  switch (key) {
    case 'os':
      return <Monitor className="w-4 h-4" />;
    case 'gpu':
      return <GraphicsCard className="w-4 h-4" />;
    case 'cpu':
      return <Cpu className="w-4 h-4" />;
    case 'ram':
      return <Memory className="w-4 h-4" />;
    case 'space':
      return <HardDrive className="w-4 h-4" />;
  }
}

interface CanRunItHeroBadgeProps {
  evaluation: CanRunEvaluation;
  language?: AppLanguage;
  onClick?: () => void;
}

export function CanRunItHeroBadge({
  evaluation,
  language = 'en',
  onClick,
}: CanRunItHeroBadgeProps) {
  const t = getTranslations(language).detail;
  const isPass = evaluation.status === 'can-run';
  const isMinOnly = evaluation.status === 'minimum-only';
  const isFail = evaluation.status === 'cannot-run';

  return (
    <button
      type="button"
      onClick={onClick}
      title={t.requirementsAndCanRun}
      className={`sa-ps5-compat-badge p-3 sm:p-3.5 rounded-xl text-start border backdrop-blur-md hover:-translate-y-0.5 transition-all duration-200 cursor-pointer ${
        isPass
          ? 'sa-ps5-compat-pass bg-[#0f1f19]/90 hover:bg-[#132920] border-emerald-500/40'
          : isMinOnly
          ? 'sa-ps5-compat-neutral bg-[#241b0c]/90 hover:bg-[#2f230e] border-amber-500/45'
          : isFail
          ? 'sa-ps5-compat-fail bg-[#261217]/90 hover:bg-[#31161d] border-rose-500/45'
          : 'sa-ps5-compat-neutral bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.12]'
      }`}
    >
      <div className="text-[10px] uppercase tracking-[0.08em] text-[#8b9bb4] font-semibold">
        {t.yourPcCanRun}
      </div>
      <div
        className={`mt-0.5 inline-flex items-center gap-1.5 text-[12.5px] sm:text-[13px] font-bold ${
          isPass
            ? 'text-[#4ade80]'
            : isMinOnly
            ? 'text-[#fbbf24]'
            : isFail
            ? 'text-[#f87171]'
            : 'text-[#cbd5e1]'
        }`}
      >
        {isPass && <Check weight="bold" className="w-3.5 h-3.5 shrink-0" />}
        {isMinOnly && <Warning weight="bold" className="w-3.5 h-3.5 shrink-0" />}
        {isFail && <X weight="bold" className="w-3.5 h-3.5 shrink-0" />}
        {!isPass && !isMinOnly && !isFail && <Info className="w-3.5 h-3.5 shrink-0" />}
        <span className="truncate">
          {isPass
            ? t.runsWell
            : isMinOnly
            ? t.meetsMinimumOnly
            : isFail
            ? t.cantRun
            : t.insufficientData}
        </span>
      </div>
      <div className="text-[10.5px] text-[#8b9bb4] truncate">
        {(isFail || isMinOnly) && evaluation.weakLabels.length > 0
          ? isFail && evaluation.hasRecommendedTier && !evaluation.hasMinimumTier
            ? `${t.weakPrefix}: ${evaluation.weakLabels.join(', ')} · ${t.belowRecommendedHint}`
            : `${t.weakPrefix}: ${evaluation.weakLabels.join(', ')}`
          : evaluation.evaluatedTier === 'minimum'
          ? t.thisPcVsMinimum
          : evaluation.evaluatedTier === 'recommended'
          ? t.thisPcVsRecommended
          : t.insufficientData}
      </div>
    </button>
  );
}

interface CanRunItPanelProps {
  evaluation: CanRunEvaluation;
  specs: SystemHardwareSpecs;
  language?: AppLanguage;
  isRefreshingSpecs?: boolean;
  onRefreshAutoSpecs?: () => void;
  onSaveCustomSpecs?: (next: SystemHardwareSpecs) => void;
  onResetCustomSpecs?: () => void;
}

export function CanRunItPanel({
  evaluation,
  specs,
  language = 'en',
  isRefreshingSpecs = false,
  onRefreshAutoSpecs,
  onSaveCustomSpecs,
  onResetCustomSpecs,
}: CanRunItPanelProps) {
  const tr = getTranslations(language);
  const t = tr.detail;
  const ts = tr.settingsHub;
  const [showEditor, setShowEditor] = useState(false);
  const [draftOs, setDraftOs] = useState(specs.osName);
  const [draftGpu, setDraftGpu] = useState(specs.gpuName);
  const [draftVram, setDraftVram] = useState(
    specs.gpuVramGB !== null && specs.gpuVramGB !== undefined ? String(specs.gpuVramGB) : ''
  );
  const [draftCpu, setDraftCpu] = useState(specs.cpuName);
  const [draftRam, setDraftRam] = useState(specs.ramGB !== null ? String(specs.ramGB) : '');
  const [draftSpace, setDraftSpace] = useState(
    specs.freeSpaceGB !== null ? String(specs.freeSpaceGB) : ''
  );

  const openEditor = () => {
    setDraftOs(specs.osName);
    setDraftGpu(specs.gpuName);
    setDraftVram(
      specs.gpuVramGB !== null && specs.gpuVramGB !== undefined ? String(specs.gpuVramGB) : ''
    );
    setDraftCpu(specs.cpuName);
    setDraftRam(specs.ramGB !== null ? String(specs.ramGB) : '');
    setDraftSpace(specs.freeSpaceGB !== null ? String(specs.freeSpaceGB) : '');
    setShowEditor((prev) => !prev);
  };

  const handleApplyDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveCustomSpecs) return;
    const nextOsName = draftOs.trim() || specs.osName;
    const numRam = Number(draftRam);
    const parsedRam =
      draftRam.trim() !== '' && Number.isFinite(numRam) && numRam > 0
        ? Math.max(1, numRam)
        : specs.ramGB;
    const numVram = Number(draftVram);
    const parsedVram =
      draftVram.trim() === ''
        ? null
        : Number.isFinite(numVram) && numVram >= 0
        ? Number(numVram.toFixed(1))
        : specs.gpuVramGB;
    const parsedSpace =
      draftSpace.trim() === '' ? null : Math.max(0, Number(draftSpace) || 0);
    onSaveCustomSpecs({
      ...specs,
      source: 'custom',
      osName: nextOsName,
      osPlatform: inferOsPlatformFromName(nextOsName),
      gpuName: draftGpu.trim() || specs.gpuName,
      gpuVramGB: parsedVram,
      cpuName: draftCpu.trim() || specs.cpuName,
      ramGB: parsedRam,
      ramIsApprox: false,
      freeSpaceGB: parsedSpace,
      detectedAt: new Date().toISOString(),
    });
    setShowEditor(false);
  };

  const isPass = evaluation.status === 'can-run';
  const isMinOnly = evaluation.status === 'minimum-only';
  const isFail = evaluation.status === 'cannot-run';

  const tierComparisonLabel =
    evaluation.evaluatedTier === 'minimum' ? t.thisPcVsMinimum : t.thisPcVsRecommended;

  return (
    <div className="sa-ps5-panel p-4 sm:p-5 rounded-lg bg-white dark:bg-[#11161d] border border-slate-200 dark:border-white/[0.08] space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Laptop className="w-4 h-4 text-[var(--sa-accent)] shrink-0" />
          <h3 className="text-[14px] sm:text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
            {t.canRunItTitle}
          </h3>
          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-[10px] font-medium text-slate-600 dark:text-[#8b9bb4] uppercase tracking-wider">
            {specs.source === 'electron'
              ? t.thisPcAuto
              : specs.source === 'custom'
              ? t.customPc
              : t.detectedPc}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11.5px]">
          <span className="text-slate-500 dark:text-[#8b9bb4] hidden sm:inline">
            {tierComparisonLabel}
          </span>
          {onRefreshAutoSpecs && (
            <button
              type="button"
              onClick={onRefreshAutoSpecs}
              disabled={isRefreshingSpecs}
              className="sa-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
            >
              <ArrowsClockwise
                className={`w-3.5 h-3.5 ${isRefreshingSpecs ? 'animate-spin' : ''}`}
              />
              <span>{t.scan}</span>
            </button>
          )}
          {onSaveCustomSpecs && (
            <button
              type="button"
              onClick={openEditor}
              className="sa-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold text-[var(--sa-accent)] cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>{showEditor ? t.close : t.myPc}</span>
            </button>
          )}
        </div>
      </div>

      {/* Verdict Status Box */}
      {evaluation.status !== 'unknown' ? (
        <div
          className={`p-3.5 sm:p-4 rounded-md border flex items-start gap-3.5 ${
            isPass
              ? 'sa-ps5-verdict-pass bg-gradient-to-r from-emerald-50 via-emerald-50/70 to-teal-50/40 dark:from-[#0e261c] dark:via-[#0e2119] dark:to-[#11191d] border-emerald-300 dark:border-emerald-500/45'
              : isMinOnly
              ? 'sa-ps5-subpanel bg-gradient-to-r from-amber-50 via-amber-50/70 to-yellow-50/40 dark:from-[#291e0b] dark:via-[#22190c] dark:to-[#181510] border-amber-300 dark:border-amber-500/45'
              : 'sa-ps5-verdict-fail bg-gradient-to-r from-rose-50 via-rose-50/70 to-red-50/40 dark:from-[#2c1218] dark:via-[#241217] dark:to-[#181317] border-rose-300 dark:border-rose-500/50'
          }`}
        >
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
              isPass
                ? 'bg-emerald-600 text-white dark:bg-[#4ade80] dark:text-[#08130d]'
                : isMinOnly
                ? 'bg-amber-600 text-white dark:bg-[#fbbf24] dark:text-[#1c1204]'
                : 'bg-rose-600 text-white dark:bg-[#f87171] dark:text-[#1a090d]'
            }`}
          >
            {isPass ? (
              <Check weight="bold" className="w-4.5 h-4.5" />
            ) : (
              <Warning weight="bold" className="w-4.5 h-4.5" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-[14px] sm:text-[15px] font-bold ${
                  isPass
                    ? 'text-emerald-800 dark:text-[#4ade80]'
                    : isMinOnly
                    ? 'text-amber-800 dark:text-[#fbbf24]'
                    : 'text-rose-800 dark:text-[#fca5a5]'
                }`}
              >
                {evaluation.headline}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900/[0.06] dark:bg-white/[0.08] text-[10.5px] font-medium text-slate-700 dark:text-[#cbd5e1]">
                {tierComparisonLabel}
              </span>
              {(isFail || isMinOnly) && evaluation.weakLabels.length > 0 && (
                <span
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-bold ${
                    isMinOnly
                      ? 'bg-amber-500/15 dark:bg-amber-500/20 border-amber-400/50 text-amber-800 dark:text-[#fcd34d]'
                      : 'bg-rose-500/15 dark:bg-rose-500/20 border-rose-400/50 dark:border-rose-400/45 text-rose-800 dark:text-[#fda4af]'
                  }`}
                >
                  {t.weakPrefix}: {evaluation.weakLabels.join(' & ')}
                </span>
              )}
            </div>
            <p
              className={`text-[12.5px] leading-snug ${
                isPass
                  ? 'text-emerald-900/90 dark:text-[#a7f3d0]/85'
                  : isMinOnly
                  ? 'text-amber-900/90 dark:text-[#fde68a]/85'
                  : 'text-rose-900/90 dark:text-[#fecaca]'
              }`}
            >
              {evaluation.summaryText}
            </p>
          </div>
        </div>
      ) : (
        <div className="sa-ps5-subpanel p-3.5 rounded-[var(--sa-card-inner-radius)] border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#151c26] flex items-start gap-3 text-[12.5px] text-slate-700 dark:text-[#aeb9c7]">
          <Info className="w-4.5 h-4.5 text-[var(--sa-accent)] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold text-slate-900 dark:text-white">
              {evaluation.headline || t.insufficientData}
            </div>
            <div>{evaluation.summaryText}</div>
          </div>
        </div>
      )}

      {/* Helpful alert when catalog lists Recommended specs only (no Minimum tier) and PC falls short */}
      {isFail && evaluation.hasRecommendedTier && !evaluation.hasMinimumTier && (
        <div
          role="note"
          className="sa-ps5-subpanel p-3 rounded-[var(--sa-card-inner-radius)] border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/85 dark:bg-amber-950/25 flex items-start gap-2.5 text-[12px] text-amber-950 dark:text-amber-100"
        >
          <Info
            weight="fill"
            className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
          />
          <div className="min-w-0 leading-relaxed">
            <span className="font-bold">{t.recommendedOnlyNoteTitle}</span>{' '}
            <span className="text-amber-900/90 dark:text-amber-200/90">
              {t.recommendedOnlyNoteBody}
            </span>
          </div>
        </div>
      )}

      {/* Optional My PC Hardware Override Editor */}
      {showEditor && onSaveCustomSpecs && (
        <form
          onSubmit={handleApplyDraft}
          className="sa-ps5-subpanel p-3.5 rounded-[var(--sa-card-inner-radius)] bg-slate-50 dark:bg-[#161d28] border border-[var(--sa-accent-ring)] space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-accent)]">
              {t.pcSpecsHeading}
            </span>
            {specs.source === 'custom' && onResetCustomSpecs && (
              <button
                type="button"
                onClick={() => {
                  onResetCustomSpecs();
                  setShowEditor(false);
                }}
                className="sa-link text-[11px] font-semibold cursor-pointer"
              >
                {t.resetAuto}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{t.osInput}</span>
              <input
                type="text"
                dir="ltr"
                value={draftOs}
                onChange={(e) => setDraftOs(e.target.value)}
                placeholder="e.g. Windows 11 Pro 64-bit"
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{t.gpuInput}</span>
              <input
                type="text"
                dir="ltr"
                value={draftGpu}
                onChange={(e) => setDraftGpu(e.target.value)}
                placeholder="e.g. GeForce RTX 4060"
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{ts.specsVramLabel}</span>
              <input
                type="number"
                min={0}
                step="0.5"
                value={draftVram}
                onChange={(e) => setDraftVram(e.target.value)}
                placeholder="e.g. 8"
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{t.cpuInput}</span>
              <input
                type="text"
                dir="ltr"
                value={draftCpu}
                onChange={(e) => setDraftCpu(e.target.value)}
                placeholder="e.g. Core i7-13700K"
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{t.ramInput}</span>
              <input
                type="number"
                min={1}
                max={1024}
                value={draftRam}
                onChange={(e) => setDraftRam(e.target.value)}
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
            <label className="space-y-1 text-[11px] text-slate-600 dark:text-[#9fb0c7]">
              <span>{t.spaceInput}</span>
              <input
                type="number"
                min={0}
                step="0.1"
                value={draftSpace}
                onChange={(e) => setDraftSpace(e.target.value)}
                placeholder="e.g. 120"
                className="sa-search-input w-full px-2.5 py-1.5 text-[12px]"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="sa-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              className="sa-btn-primary px-3 py-1.5 text-[12px] font-semibold cursor-pointer"
            >
              {t.compareSpecs}
            </button>
          </div>
        </form>
      )}

      {/* Breakdown Comparison Rows */}
      {evaluation.rows.length > 0 && (
        <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
          {evaluation.rows.map((row) => (
            <div
              key={row.key}
              className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2 rounded shrink-0 mt-0.5 ${
                    row.status === 'pass'
                      ? 'bg-emerald-500/15 dark:bg-emerald-500/10 text-emerald-700 dark:text-[#4ade80]'
                      : row.status === 'fail'
                      ? 'bg-rose-500/15 text-rose-700 dark:text-[#f87171]'
                      : 'bg-[var(--sa-accent-soft)] text-[var(--sa-accent)]'
                  }`}
                >
                  {getRowIcon(row.key)}
                </div>

                <div className="min-w-0">
                  <div className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4] leading-snug break-words">
                    <span>{row.label}</span>
                    {row.requiredText && (
                      <span> · {t.needsPrefix} {row.requiredText}</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[13px] sm:text-[13.5px] font-semibold text-slate-900 dark:text-white truncate">
                    {row.userText}
                  </div>
                  {row.reason && row.status !== 'pass' && (
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-[#94a3b8]">
                      {row.reason}
                    </div>
                  )}
                </div>
              </div>

              <div
                className={`text-[12.5px] sm:text-[13px] font-bold font-mono-tabular whitespace-nowrap shrink-0 ${
                  row.status === 'pass'
                    ? 'text-emerald-700 dark:text-[#4ade80]'
                    : row.status === 'fail'
                    ? 'text-rose-700 dark:text-[#f87171]'
                    : 'text-slate-600 dark:text-[#94a3b8]'
                }`}
              >
                {row.statusText}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
