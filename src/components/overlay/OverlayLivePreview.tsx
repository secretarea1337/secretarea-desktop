import { memo, useMemo, useRef, useState } from 'react';
import { ArrowsOutCardinal, Desktop, GameController, LockSimple, LockSimpleOpen } from '@phosphor-icons/react';
import type {
  HardwareMonitorSnapshot,
  OverlayDisplayInfo,
  OverlayFpsStatus,
  OverlayMetricId,
  OverlayMetricStatusInfo,
  OverlayPositionConfig,
  OverlayProfile,
} from '../../types';
import type { AppLanguage } from '../../services/launcherSettings';
import { getTranslations } from '../../i18n/translations';
import {
  evaluateOverlayMetricSeverity,
  formatOverlayMetricValue,
} from '../../services/overlayService';

interface OverlayLivePreviewProps {
  profile: OverlayProfile;
  language: AppLanguage;
  hardwareSnapshot: HardwareMonitorSnapshot | null;
  fpsStatus: OverlayFpsStatus | null;
  metricStates?: Partial<Record<OverlayMetricId, OverlayMetricStatusInfo>>;
  activeDisplay: OverlayDisplayInfo;
  monitoringPaused: boolean;
  activeGameTitle?: string | null;
  onUpdatePosition: (patch: Partial<OverlayPositionConfig>) => void;
}

const FONT_FAMILY_MAP: Record<OverlayProfile['visual']['fontFamily'], string> = {
  mono: '"JetBrains Mono", "IBM Plex Mono", "Consolas", monospace',
  system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  display: '"Plus Jakarta Sans", "Outfit", system-ui, sans-serif',
  inter: '"DM Sans", "Manrope", system-ui, sans-serif',
};

const FONT_WEIGHT_MAP: Record<OverlayProfile['visual']['fontWeight'], number> = {
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
};

const SHADOW_MAP: Record<OverlayProfile['visual']['shadowIntensity'], string> = {
  none: 'none',
  subtle: '0 4px 12px rgba(0, 0, 0, 0.24)',
  medium: '0 10px 26px rgba(0, 0, 0, 0.42)',
  strong: '0 16px 40px rgba(0, 0, 0, 0.65)',
};

export const OverlayLivePreview = memo(function OverlayLivePreview({
  profile,
  language,
  hardwareSnapshot,
  fpsStatus,
  metricStates,
  activeDisplay,
  monitoringPaused,
  activeGameTitle,
  onUpdatePosition,
}: OverlayLivePreviewProps) {
  const t = getTranslations(language).overlay;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const [surfaceMode, setSurfaceMode] = useState<'game' | 'desktop'>('game');
  const [useSampleData, setUseSampleData] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPxX: number;
    startPxY: number;
    stageW: number;
    stageH: number;
    boxW: number;
    boxH: number;
  } | null>(null);

  const areaW = Math.max(800, activeDisplay.workArea?.width || activeDisplay.bounds?.width || 1920);
  const areaH = Math.max(600, activeDisplay.workArea?.height || activeDisplay.bounds?.height || 1080);

  const visibleMetrics = useMemo(() => {
    const enabled = [...profile.metrics]
      .filter((m) => m.enabled)
      .sort((a, b) => a.order - b.order);

    return enabled
      .map((metric) => {
        const formatted = formatOverlayMetricValue(metric.id, hardwareSnapshot, fpsStatus, {
          usePreviewSamples: useSampleData,
          metricStates,
        });
        return { metric, formatted };
      })
      .filter((entry) => !(profile.visual.hideUnavailableMetrics && !entry.formatted.available));
  }, [
    profile.metrics,
    profile.visual.hideUnavailableMetrics,
    hardwareSnapshot,
    fpsStatus,
    metricStates,
    useSampleData,
  ]);

  const anchorPositionStyle = useMemo(() => {
    const pos = profile.position;
    if (pos.anchor === 'custom') {
      const pctX = Math.max(0, Math.min(88, (pos.x / areaW) * 100));
      const pctY = Math.max(0, Math.min(88, (pos.y / areaH) * 100));
      return {
        left: `${pctX.toFixed(2)}%`,
        top: `${pctY.toFixed(2)}%`,
      };
    }

    switch (pos.anchor) {
      case 'top-right':
        return { right: '14px', top: '14px' };
      case 'bottom-left':
        return { left: '14px', bottom: '14px' };
      case 'bottom-right':
        return { right: '14px', bottom: '14px' };
      case 'top-center':
        return { left: '50%', top: '14px', transform: 'translateX(-50%)' };
      case 'bottom-center':
        return { left: '50%', bottom: '14px', transform: 'translateX(-50%)' };
      case 'top-left':
      default:
        return { left: '14px', top: '14px' };
    }
  }, [profile.position, areaW, areaH]);

  const resolvedCols = useMemo(() => {
    const c = profile.visual.columns;
    if (c === 1 || c === 2 || c === 3) return c;
    if (profile.visual.layoutMode === 'compact') {
      return Math.min(4, Math.max(2, visibleMetrics.length || 2));
    }
    return 1;
  }, [profile.visual.columns, profile.visual.layoutMode, visibleMetrics.length]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const stageEl = stageRef.current;
    const boxEl = overlayRef.current;
    if (!stageEl || !boxEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const boxRect = boxEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    e.preventDefault();
    boxEl.setPointerCapture(e.pointerId);
    setIsDragging(true);

    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPxX: boxRect.left - stageRect.left,
      startPxY: boxRect.top - stageRect.top,
      stageW: stageRect.width,
      stageH: stageRect.height,
      boxW: boxRect.width,
      boxH: boxRect.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;

    const nextStageX = Math.max(
      4,
      Math.min(drag.stageW - drag.boxW - 4, drag.startPxX + (e.clientX - drag.startClientX))
    );
    const nextStageY = Math.max(
      4,
      Math.min(drag.stageH - drag.boxH - 4, drag.startPxY + (e.clientY - drag.startClientY))
    );

    const mappedX = Math.round((nextStageX / drag.stageW) * areaW);
    const mappedY = Math.round((nextStageY / drag.stageH) * areaH);
    onUpdatePosition({
      anchor: 'custom',
      x: Math.max(0, mappedX),
      y: Math.max(0, mappedY),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    try {
      overlayRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  const previewScale = Math.max(0.65, Math.min(1.1, profile.position.uiScale * 0.85));

  return (
    <section className="sa-ps5-panel rounded-xl bg-white dark:bg-[#171d25] border border-slate-200 dark:border-white/[0.08] p-4 space-y-3 shadow-xs dark:shadow-md">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="text-[14px] font-bold text-slate-900 dark:text-white">
            {t.livePreviewTitle}
          </h2>
          <p className="text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
            {t.livePreviewSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Surface Toggle */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#11161d] border border-slate-200 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setSurfaceMode('game')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-semibold transition-colors cursor-pointer ${
                surfaceMode === 'game'
                  ? 'bg-white dark:bg-[#1e2633] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#8b9bb4] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <GameController className="w-3.5 h-3.5" />
              <span>{t.previewBgGame}</span>
            </button>
            <button
              type="button"
              onClick={() => setSurfaceMode('desktop')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-semibold transition-colors cursor-pointer ${
                surfaceMode === 'desktop'
                  ? 'bg-white dark:bg-[#1e2633] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#8b9bb4] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Desktop className="w-3.5 h-3.5" />
              <span>{t.previewBgDesktop}</span>
            </button>
          </div>

          {/* Sample Data Preview Toggle */}
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#11161d] text-[11.5px] font-medium text-slate-700 dark:text-[#cbd5e1] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={useSampleData}
              onChange={(e) => setUseSampleData(e.target.checked)}
              className="w-3.5 h-3.5 accent-[#0284c7] dark:accent-[#38bdf8] cursor-pointer"
            />
            <span>{t.previewSampleToggle}</span>
          </label>
        </div>
      </div>

      {/* Interactive 16:9 Stage */}
      <div
        ref={stageRef}
        dir="ltr"
        className="relative w-full aspect-video rounded-lg overflow-hidden border border-slate-300 dark:border-white/[0.12] select-none"
        style={
          surfaceMode === 'game'
            ? {
                background:
                  'radial-gradient(circle at 72% 24%, rgba(56, 189, 248, 0.22), transparent 44%), radial-gradient(circle at 22% 76%, rgba(245, 158, 11, 0.16), transparent 48%), linear-gradient(155deg, #0b111c 0%, #152132 52%, #0c131d 100%)',
              }
            : {
                background:
                  'radial-gradient(circle at 25% 20%, rgba(14, 165, 233, 0.2), transparent 50%), linear-gradient(145deg, #1b2432 0%, #0f172a 100%)',
              }
        }
      >
        {/* Subtle viewport grid & horizon cues */}
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        />

        {surfaceMode === 'desktop' && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-8 bg-slate-950/70 border-t border-white/10 flex items-center justify-between px-3 text-[10px] font-mono-tabular text-slate-400 pointer-events-none"
          >
            <span>{activeDisplay.label}</span>
            <span>
              {areaW}×{areaH} · {(activeDisplay.scaleFactor * 100).toFixed(0)}%
            </span>
          </div>
        )}

        {/* Draggable Styled Overlay Widget */}
        <div
          ref={overlayRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            ...anchorPositionStyle,
            position: 'absolute',
            zIndex: 10,
            cursor: isDragging ? 'grabbing' : 'grab',
            transform: anchorPositionStyle.transform
              ? `${anchorPositionStyle.transform} scale(${previewScale})`
              : `scale(${previewScale})`,
            transformOrigin: 'top left',
            opacity: Math.max(0.15, Math.min(1, profile.visual.opacity / 100)),
            backgroundColor: profile.visual.backgroundColor,
            color: profile.visual.textColor,
            borderColor: profile.visual.borderColor,
            borderWidth: `${profile.visual.borderWidth}px`,
            borderStyle: 'solid',
            borderRadius: `${profile.visual.borderRadius}px`,
            padding: `${profile.visual.padding}px`,
            fontFamily: FONT_FAMILY_MAP[profile.visual.fontFamily],
            fontSize: `${profile.visual.fontSize}px`,
            fontWeight: FONT_WEIGHT_MAP[profile.visual.fontWeight],
            boxShadow: SHADOW_MAP[profile.visual.shadowIntensity],
            backdropFilter:
              profile.visual.blurIntensity > 0
                ? `blur(${profile.visual.blurIntensity}px)`
                : undefined,
            minWidth: profile.visual.layoutMode === 'compact' ? '200px' : '186px',
            maxWidth: '92%',
            fontVariantNumeric: 'tabular-nums',
          }}
          className="transition-[box-shadow] duration-150"
        >
          {profile.visual.showHeader && (
            <div
              style={{
                borderBottom: `1px solid ${profile.visual.borderColor}`,
                color: profile.visual.mutedColor,
              }}
              className="flex items-center justify-between gap-2 pb-1.5 mb-2 text-[10px] uppercase tracking-wider"
            >
              <span className="inline-flex items-center gap-1.5 font-bold">
                <ArrowsOutCardinal className="w-3 h-3" style={{ color: profile.visual.accentColor }} />
                <span>{activeGameTitle || profile.name}</span>
              </span>
              <span style={{ color: monitoringPaused ? profile.visual.warningColor : profile.visual.accentColor }}>
                {monitoringPaused ? 'PAUSED' : 'LIVE'}
              </span>
            </div>
          )}

          {visibleMetrics.length === 0 ? (
            <p style={{ color: profile.visual.mutedColor }} className="text-[11px] max-w-[200px]">
              {t.previewNoMetricsWarning}
            </p>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${resolvedCols}, minmax(0, 1fr))`,
                gap: `${profile.visual.rowGap}px 12px`,
              }}
            >
              {visibleMetrics.map(({ metric, formatted }) => {
                const severity = evaluateOverlayMetricSeverity(
                  formatted.numericForThreshold,
                  metric.warningThreshold
                );
                const activeColor = !formatted.available
                  ? formatted.state === 'permission_required'
                    ? profile.visual.warningColor
                    : formatted.state === 'error'
                    ? profile.visual.criticalColor
                    : profile.visual.mutedColor
                  : severity === 'critical'
                  ? profile.visual.criticalColor
                  : severity === 'warning'
                  ? profile.visual.warningColor
                  : metric.colorOverride || profile.visual.textColor;

                const isCompactBar =
                  profile.visual.layoutMode === 'compact' && resolvedCols >= 2;

                return (
                  <div key={metric.id} className="min-w-0 flex flex-col gap-0.5">
                    <div
                      className={`flex items-baseline gap-2 ${
                        isCompactBar ? 'justify-start' : 'justify-between'
                      }`}
                    >
                      {profile.visual.showMetricLabels && (
                        <span
                          style={{ color: profile.visual.mutedColor }}
                          className="text-[0.82em] uppercase tracking-wide truncate"
                        >
                          {t.metricLabels[metric.id]}
                        </span>
                      )}
                      <span
                        title={formatted.reason || undefined}
                        style={{ color: activeColor }}
                        className={`font-mono-tabular whitespace-nowrap ${
                          formatted.available ? 'font-bold' : 'font-medium text-[0.88em]'
                        }`}
                      >
                        {formatted.text}
                      </span>
                    </div>

                    {profile.visual.showGraphs &&
                      metric.showGraph &&
                      !isCompactBar && (
                        <div className="h-1.5 w-full rounded-xs bg-white/10 overflow-hidden">
                          <div
                            style={{
                              width: `${
                                formatted.graphRatio !== null
                                  ? Math.max(6, Math.round(formatted.graphRatio * 100))
                                  : 0
                              }%`,
                              backgroundColor:
                                severity === 'critical'
                                  ? profile.visual.criticalColor
                                  : severity === 'warning'
                                  ? profile.visual.warningColor
                                  : metric.colorOverride || profile.visual.graphColor,
                            }}
                            className="h-full transition-[width] duration-200"
                          />
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Interactive Footer Metadata */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-600 dark:text-[#8b9bb4]">
        <span className="inline-flex items-center gap-1.5">
          {profile.position.clickThrough ? (
            <LockSimple className="w-3.5 h-3.5 text-amber-500 dark:text-[#fbbf24] shrink-0" />
          ) : (
            <LockSimpleOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34d399] shrink-0" />
          )}
          <span>
            {profile.position.clickThrough ? t.previewLockedHint : t.previewDragHint}
          </span>
        </span>

        <span dir="ltr" className="font-mono-tabular font-semibold text-slate-700 dark:text-[#cbd5e1]">
          X: {profile.position.x}px · Y: {profile.position.y}px · {profile.position.anchor}
        </span>
      </div>
    </section>
  );
});
