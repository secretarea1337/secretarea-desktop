import { memo, useEffect, useMemo, useRef, useState } from 'react';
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
import { selectPrimaryGpu } from '../../services/hardwareMonitor';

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

const SAMPLE_CPU_HIST = [14, 15, 16, 15, 14, 14, 15, 16, 15, 15, 14, 15, 16, 15, 15, 14, 15, 15];
const SAMPLE_GPU_HIST = [92, 94, 95, 97, 98, 99, 98, 97, 96, 98, 99, 98, 97, 98, 99, 98, 97, 98];
const SAMPLE_FT_WAVE = [8.2, 8.5, 8.1, 9.4, 8.3, 8.4, 11.2, 8.6, 8.2, 8.3, 8.5, 8.1, 10.6, 8.4, 8.3, 8.2, 8.7, 8.5];

function formatClockLabel(date: Date): string {
  const datePart = date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: '2-digit',
  });
  const timePart = date.toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

function shortModelName(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/nvidia\s+geforce\s+/i, '')
    .replace(/amd\s+radeon\(tm\)\s+/i, '')
    .replace(/amd\s+radeon\s+/i, '')
    .replace(/intel\(r\)\s+core\(tm\)\s+/i, '')
    .replace(/\s+processor$/i, '')
    .trim();
  return (cleaned || raw).slice(0, 14);
}

function deriveCpuVendorLabel(hardwareSnapshot: HardwareMonitorSnapshot | null, sampleMode: boolean): string {
  const raw = `${hardwareSnapshot?.cpu?.manufacturer || ''} ${hardwareSnapshot?.cpu?.model || ''}`.toLowerCase();
  if (raw.includes('ryzen') || raw.includes('amd') || raw.includes('epyc')) return 'AMD RYZEN';
  if (raw.includes('intel') || raw.includes('core') || raw.includes('xeon')) return 'INTEL CORE';
  if (hardwareSnapshot?.cpu?.manufacturer) return hardwareSnapshot.cpu.manufacturer.toUpperCase().slice(0, 12);
  return sampleMode ? 'AMD RYZEN' : 'CPU';
}

function deriveGpuVendorLabel(hardwareSnapshot: HardwareMonitorSnapshot | null, sampleMode: boolean): string {
  const gpu = selectPrimaryGpu(hardwareSnapshot?.gpus);
  const raw = `${gpu?.manufacturer || ''} ${gpu?.model || ''}`.toLowerCase();
  if (raw.includes('nvidia') || raw.includes('geforce') || raw.includes('rtx') || raw.includes('gtx')) return 'NVIDIA';
  if (raw.includes('amd') || raw.includes('radeon') || raw.includes('ati')) return 'AMD';
  if (raw.includes('intel') || raw.includes('arc')) return 'INTEL';
  if (gpu?.manufacturer) return gpu.manufacturer.toUpperCase().slice(0, 12);
  return sampleMode ? 'AMD' : 'GPU';
}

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
  const [liveClockText, setLiveClockText] = useState(() => formatClockLabel(new Date()));
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [ftHistory, setFtHistory] = useState<number[]>([]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveClockText(formatClockLabel(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const gpu = selectPrimaryGpu(hardwareSnapshot?.gpus);
    const cpuU = hardwareSnapshot?.cpu?.usagePercent;
    const gpuU = gpu?.utilizationPercent;
    if (typeof cpuU === 'number' && Number.isFinite(cpuU)) {
      setCpuHistory((prev) => [...prev.slice(-17), cpuU]);
    }
    if (typeof gpuU === 'number' && Number.isFinite(gpuU)) {
      setGpuHistory((prev) => [...prev.slice(-17), gpuU]);
    }
  }, [hardwareSnapshot]);

  useEffect(() => {
    if (fpsStatus?.available && Array.isArray(fpsStatus.frametimes) && fpsStatus.frametimes.length > 0) {
      setFtHistory(fpsStatus.frametimes.slice(-36));
      return;
    }
    if (fpsStatus?.available && typeof fpsStatus.frametimeMs === 'number' && Number.isFinite(fpsStatus.frametimeMs)) {
      const nextFt = fpsStatus.frametimeMs;
      setFtHistory((prev) => [...prev.slice(-35), nextFt]);
    }
  }, [fpsStatus]);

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

  const previewScale = Math.max(0.65, Math.min(1.05, profile.position.uiScale * 0.85));
  const themeId = profile.visual.theme;
  const primaryGpu = selectPrimaryGpu(hardwareSnapshot?.gpus);

  // Real or explicit preview-only data extraction for specialized themes
  const fpsVal =
    fpsStatus?.available && typeof fpsStatus.fps === 'number'
      ? Math.round(fpsStatus.fps)
      : useSampleData
      ? 263
      : null;
  const ftVal =
    fpsStatus?.available && typeof fpsStatus.frametimeMs === 'number'
      ? fpsStatus.frametimeMs
      : useSampleData
      ? 3.4
      : null;
  const avgVal =
    fpsStatus?.available && typeof fpsStatus.fpsAvg === 'number'
      ? Math.round(fpsStatus.fpsAvg)
      : useSampleData
      ? 238
      : null;
  const maxVal =
    fpsStatus?.available && typeof fpsStatus.fpsMax === 'number'
      ? Math.round(fpsStatus.fpsMax)
      : useSampleData
      ? 927
      : null;
  const minVal =
    fpsStatus?.available && typeof fpsStatus.fpsMin === 'number'
      ? Math.round(fpsStatus.fpsMin)
      : useSampleData
      ? 41
      : null;
  const p1Val =
    fpsStatus?.available && typeof fpsStatus.fps1Low === 'number'
      ? Math.round(fpsStatus.fps1Low)
      : useSampleData
      ? 50
      : null;
  const p01Val =
    fpsStatus?.available && typeof fpsStatus.fps01Low === 'number'
      ? Math.round(fpsStatus.fps01Low)
      : useSampleData
      ? 50
      : null;

  const ramUsedB = hardwareSnapshot?.ram?.usedBytes ?? null;
  const ramTotalB = hardwareSnapshot?.ram?.totalBytes ?? null;
  const ramUsedGb =
    ramUsedB !== null && ramUsedB > 0
      ? ramUsedB / 1024 ** 3
      : useSampleData
      ? 27.6
      : null;
  const ramTotalGb =
    ramTotalB !== null && ramTotalB > 0
      ? Math.round(ramTotalB / 1024 ** 3)
      : useSampleData
      ? 64
      : null;
  const ramRatio =
    ramUsedGb !== null && ramTotalGb && ramTotalGb > 0
      ? Math.max(0, Math.min(100, (ramUsedGb / ramTotalGb) * 100))
      : 0;

  const cpuUsageVal =
    typeof hardwareSnapshot?.cpu?.usagePercent === 'number'
      ? Math.round(hardwareSnapshot.cpu.usagePercent)
      : useSampleData
      ? 15
      : null;
  const cpuTempVal =
    typeof hardwareSnapshot?.cpu?.temperatureCelsius === 'number' &&
    hardwareSnapshot.cpu.temperatureCelsius > 0
      ? Math.round(hardwareSnapshot.cpu.temperatureCelsius)
      : useSampleData
      ? 69
      : null;
  const cpuClockMhz =
    typeof hardwareSnapshot?.cpu?.clockSpeedGhz === 'number' &&
    hardwareSnapshot.cpu.clockSpeedGhz > 0
      ? Math.round(hardwareSnapshot.cpu.clockSpeedGhz * 1000)
      : useSampleData
      ? 5586
      : null;
  const cpuPowerVal =
    typeof hardwareSnapshot?.cpu?.powerWatts === 'number' && hardwareSnapshot.cpu.powerWatts >= 0
      ? Math.round(hardwareSnapshot.cpu.powerWatts)
      : useSampleData
      ? 116
      : null;

  const gpuUsageVal =
    typeof primaryGpu?.utilizationPercent === 'number'
      ? Math.round(primaryGpu.utilizationPercent)
      : useSampleData
      ? 98
      : null;
  const gpuTempVal =
    typeof primaryGpu?.temperatureCelsius === 'number' && primaryGpu.temperatureCelsius > 0
      ? Math.round(primaryGpu.temperatureCelsius)
      : useSampleData
      ? 55
      : null;
  const gpuClockVal =
    typeof primaryGpu?.clockSpeedMhz === 'number' && primaryGpu.clockSpeedMhz > 0
      ? Math.round(primaryGpu.clockSpeedMhz)
      : useSampleData
      ? 2850
      : null;
  const gpuMemClockVal =
    typeof primaryGpu?.memoryClockMhz === 'number' && primaryGpu.memoryClockMhz > 0
      ? Math.round(primaryGpu.memoryClockMhz)
      : useSampleData
      ? 11202
      : null;
  const gpuPowerVal =
    typeof primaryGpu?.powerWatts === 'number' && primaryGpu.powerWatts >= 0
      ? primaryGpu.powerWatts
      : useSampleData
      ? 263.0
      : null;
  const vramUsedVal =
    typeof primaryGpu?.vramUsedMB === 'number' && primaryGpu.vramUsedMB >= 0
      ? Math.round(primaryGpu.vramUsedMB)
      : useSampleData
      ? 11496
      : null;
  const gpuFanPctVal =
    typeof primaryGpu?.fanSpeedPercent === 'number' && primaryGpu.fanSpeedPercent >= 0
      ? Math.round(primaryGpu.fanSpeedPercent)
      : useSampleData
      ? 64
      : null;
  const gpuFanRpmVal =
    typeof primaryGpu?.fanSpeedRpm === 'number' && primaryGpu.fanSpeedRpm >= 0
      ? Math.round(primaryGpu.fanSpeedRpm)
      : useSampleData
      ? 1470
      : null;

  const activeCpuHist = cpuHistory.length > 0 ? cpuHistory : useSampleData ? SAMPLE_CPU_HIST : [];
  const activeGpuHist = gpuHistory.length > 0 ? gpuHistory : useSampleData ? SAMPLE_GPU_HIST : [];
  const activeFtWave = ftHistory.length >= 2 ? ftHistory : useSampleData ? SAMPLE_FT_WAVE : [];

  const wavePointsAttr = useMemo(() => {
    if (activeFtWave.length < 2) return '0,16 200,16';
    const min = Math.min(...activeFtWave);
    const max = Math.max(...activeFtWave);
    const span = Math.max(2, max - min);
    return activeFtWave
      .map((v, idx) => {
        const x = (idx / Math.max(1, activeFtWave.length - 1)) * 200;
        const y = 17 - ((v - min) / span) * 14;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [activeFtWave]);

  const fpsScaleCap = Math.max(maxVal || 0, fpsVal || 0, avgVal || 0, 120);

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
            backgroundColor:
              themeId === 'telemetry_card'
                ? 'rgba(20, 21, 23, 0.95)'
                : themeId === 'classic_osd'
                ? 'rgba(15, 20, 28, 0.72)'
                : profile.visual.backgroundColor,
            color: profile.visual.textColor,
            borderColor: profile.visual.borderColor,
            borderWidth: `${profile.visual.borderWidth}px`,
            borderStyle: 'solid',
            borderRadius:
              themeId === 'telemetry_card'
                ? '14px'
                : themeId === 'classic_osd'
                ? '4px'
                : `${profile.visual.borderRadius}px`,
            padding:
              themeId === 'telemetry_card'
                ? '11px 12px'
                : themeId === 'classic_osd'
                ? '7px 9px'
                : `${profile.visual.padding}px`,
            fontFamily:
              themeId === 'classic_osd'
                ? FONT_FAMILY_MAP.mono
                : themeId === 'telemetry_card'
                ? FONT_FAMILY_MAP.system
                : FONT_FAMILY_MAP[profile.visual.fontFamily],
            fontSize: `${profile.visual.fontSize}px`,
            fontWeight: FONT_WEIGHT_MAP[profile.visual.fontWeight],
            boxShadow: SHADOW_MAP[profile.visual.shadowIntensity],
            backdropFilter:
              profile.visual.blurIntensity > 0
                ? `blur(${profile.visual.blurIntensity}px)`
                : undefined,
            minWidth:
              themeId === 'telemetry_card' || themeId === 'classic_osd'
                ? '262px'
                : profile.visual.layoutMode === 'compact'
                ? '200px'
                : '186px',
            maxWidth: '94%',
            fontVariantNumeric: 'tabular-nums',
          }}
          className="transition-[box-shadow] duration-150"
        >
          {themeId === 'telemetry_card' ? (
            /* Screenshot-matched Telemetry Card Preview */
            <div className="w-[248px] space-y-2 text-white">
              {profile.visual.showDateTime !== false && (
                <div className="flex items-center justify-between gap-2 text-[9.5px] font-semibold text-slate-400 border-b border-white/10 pb-1">
                  <span>{liveClockText}</span>
                  <span className={monitoringPaused ? 'text-amber-400 font-bold' : 'text-[#9ef075] font-bold'}>
                    {monitoringPaused ? 'PAUSED' : activeGameTitle ? 'LIVE' : 'IDLE'}
                  </span>
                </div>
              )}

              {/* FPS + Bars */}
              <div className="grid grid-cols-[84px_minmax(0,1fr)] gap-2.5 items-center">
                <div className="flex flex-col items-center text-center">
                  <div className={`font-extrabold leading-none ${fpsVal !== null ? 'text-[30px]' : 'text-[17px] text-slate-400'}`}>
                    {fpsVal !== null ? fpsVal : 'N/A'}
                  </div>
                  <div className="w-4/5 h-[2.5px] rounded-full bg-white my-1" />
                  <div className={`font-extrabold leading-none ${ftVal !== null ? 'text-[23px]' : 'text-[14px] text-slate-400'}`}>
                    {ftVal !== null ? ftVal.toFixed(1) : '--'}
                  </div>
                  <div className="text-[7.5px] font-bold tracking-wider text-slate-300 mt-0.5">
                    FRAME TIME
                  </div>
                </div>

                <div className="space-y-1">
                  {[
                    { lbl: 'AVG', val: avgVal, fill: '#7c5dfa', text: '#ffffff' },
                    { lbl: 'MAX', val: maxVal, fill: '#9ef075', text: '#ffffff' },
                    { lbl: 'MIN', val: minVal, fill: '#58b4e8', text: '#fb923c' },
                    { lbl: '1%', val: p1Val, fill: '#ffffff', text: '#eab308' },
                    { lbl: '0.1%', val: p01Val, fill: '#525866', text: '#eab308' },
                  ].map((row) => (
                    <div key={row.lbl} className="grid grid-cols-[26px_minmax(0,1fr)_28px] items-center gap-1.5 text-[10.5px] font-bold">
                      <span className="text-slate-200">{row.lbl}</span>
                      <div className="h-2.5 bg-[#d1d5db] rounded-[1px] overflow-hidden">
                        <div
                          style={{
                            width:
                              row.val !== null
                                ? `${Math.max(5, Math.min(100, Math.round((row.val / fpsScaleCap) * 100)))}%`
                                : '0%',
                            backgroundColor: row.fill,
                          }}
                          className="h-full"
                        />
                      </div>
                      <span style={{ color: row.text }} className="text-right">
                        {row.val !== null ? row.val : 'N/A'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Copper RAM Bar */}
              <div className="relative h-6 rounded-[3px] bg-[#5c3b21] overflow-hidden flex items-center justify-between px-2 text-[12.5px] font-extrabold text-white">
                <div style={{ width: `${ramRatio}%` }} className="absolute inset-y-0 left-0 bg-[#d98a4a]" />
                <span className="relative z-10">{ramTotalGb !== null ? `RAM ${ramTotalGb}GB` : 'RAM N/A'}</span>
                <span className="relative z-10">{ramUsedGb !== null ? `${ramUsedGb.toFixed(1)}GB` : 'N/A'}</span>
              </div>

              {/* CPU Row */}
              <div className="grid grid-cols-[82px_minmax(0,1fr)] gap-2.5 items-end">
                <div>
                  <div className="text-[10.5px] font-extrabold text-[#ef3340] truncate">
                    {deriveCpuVendorLabel(hardwareSnapshot, useSampleData)}
                  </div>
                  <div className="text-[22px] font-extrabold leading-tight text-[#eab308]">
                    {cpuTempVal !== null ? `${cpuTempVal}°C` : 'N/A'}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between text-[11.5px] font-extrabold">
                    <span className="text-slate-100">CPU LOAD</span>
                    <span>{cpuUsageVal !== null ? `${cpuUsageVal}%` : 'N/A'}</span>
                  </div>
                  <svg viewBox="0 0 180 24" className="w-full h-5 block border-b border-white/10">
                    {activeCpuHist.map((val, idx) => {
                      const slotW = 180 / 18;
                      const h = Math.max(1.5, (Math.max(0, Math.min(100, val)) / 100) * 22);
                      const x = (18 - activeCpuHist.length + idx) * slotW;
                      return (
                        <rect key={idx} x={x} y={24 - h} width={slotW + 0.4} height={h} fill="#ef3340" />
                      );
                    })}
                  </svg>
                </div>
              </div>

              {/* GPU Row */}
              <div className="grid grid-cols-[82px_minmax(0,1fr)] gap-2.5 items-end">
                <div>
                  <div className="text-[10.5px] font-extrabold text-[#9ef075] truncate">
                    {deriveGpuVendorLabel(hardwareSnapshot, useSampleData)}
                  </div>
                  <div className="text-[22px] font-extrabold leading-tight text-white">
                    {gpuTempVal !== null ? `${gpuTempVal}°C` : 'N/A'}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between text-[11.5px] font-extrabold">
                    <span className="text-slate-100">GPU LOAD</span>
                    <span>{gpuUsageVal !== null ? `${gpuUsageVal}%` : 'N/A'}</span>
                  </div>
                  <svg viewBox="0 0 180 24" className="w-full h-5 block border-b border-white/10">
                    {activeGpuHist.map((val, idx) => {
                      const slotW = 180 / 18;
                      const h = Math.max(1.5, (Math.max(0, Math.min(100, val)) / 100) * 22);
                      const x = (18 - activeGpuHist.length + idx) * slotW;
                      return (
                        <rect key={idx} x={x} y={24 - h} width={slotW + 0.4} height={h} fill="#9ef075" />
                      );
                    })}
                  </svg>
                </div>
              </div>
            </div>
          ) : themeId === 'classic_osd' ? (
            /* Screenshot-matched Classic OSD Preview */
            <div className="w-[248px] space-y-1.5 text-[11.5px] font-bold leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
              {profile.visual.showDateTime !== false && (
                <div className="flex items-center justify-between gap-2 text-[9.5px] text-slate-300 border-b border-white/10 pb-1">
                  <span>{liveClockText}</span>
                  <span className={monitoringPaused ? 'text-amber-400' : 'text-[#22c55e]'}>
                    {monitoringPaused ? 'PAUSED' : activeGameTitle ? 'LIVE' : 'IDLE'}
                  </span>
                </div>
              )}

              {/* GPU Lines */}
              <div className="space-y-0.5">
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e] truncate">
                    {shortModelName(primaryGpu?.model, useSampleData ? 'RTX 4080' : 'GPU')}
                  </span>
                  <span className="text-[#facc15] text-right">
                    {gpuUsageVal !== null ? <>{gpuUsageVal}<sup className="text-[8px]">%</sup></> : 'N/A'}
                  </span>
                  <span className="text-[#facc15] text-right">
                    {gpuTempVal !== null ? <>{gpuTempVal}<sup className="text-[8px]">°C</sup></> : ''}
                  </span>
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e]">power</span>
                  <span className="text-[#facc15] text-right">
                    {gpuPowerVal !== null ? <>{gpuPowerVal.toFixed(1)}<sup className="text-[8px]">W</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e]">C-clock</span>
                  <span className="text-[#facc15] text-right">
                    {gpuClockVal !== null ? <>{gpuClockVal}<sup className="text-[8px]">MHz</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e]">VRAM</span>
                  <span className="text-[#facc15] text-right">
                    {vramUsedVal !== null ? <>{vramUsedVal}<sup className="text-[8px]">MB</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e]">M-clock</span>
                  <span className="text-[#facc15] text-right">
                    {gpuMemClockVal !== null ? <>{gpuMemClockVal}<sup className="text-[8px]">MHz</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#22c55e]">Fanspeed</span>
                  <span className="text-[#facc15] text-right">
                    {gpuFanPctVal !== null ? <>{gpuFanPctVal}<sup className="text-[8px]">%</sup></> : 'N/A'}
                  </span>
                  <span className="text-[#facc15] text-right">
                    {gpuFanRpmVal !== null ? <>{gpuFanRpmVal}<sup className="text-[8px]">RPM</sup></> : ''}
                  </span>
                </div>
              </div>

              {/* CPU & RAM Lines */}
              <div className="space-y-0.5 pt-1">
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#38bdf8] truncate">
                    {shortModelName(hardwareSnapshot?.cpu?.model, useSampleData ? 'i9 13900k' : 'CPU')}
                  </span>
                  <span className="text-[#facc15] text-right">
                    {cpuUsageVal !== null ? <>{cpuUsageVal}<sup className="text-[8px]">%</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#38bdf8]">Clock</span>
                  <span className="text-[#facc15] text-right">
                    {cpuClockMhz !== null ? <>{cpuClockMhz}<sup className="text-[8px]">MHz</sup></> : 'N/A'}
                  </span>
                  <span className="text-[#facc15] text-right">
                    {cpuTempVal !== null ? <>{cpuTempVal}<sup className="text-[8px]">°C</sup></> : ''}
                  </span>
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#38bdf8]">power</span>
                  <span className="text-[#facc15] text-right">
                    {cpuPowerVal !== null ? <>{cpuPowerVal}<sup className="text-[8px]">W</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#38bdf8]">RAM</span>
                  <span className="text-[#facc15] text-right">
                    {ramUsedGb !== null ? <>{Math.round(ramUsedGb * 1024)}<sup className="text-[8px]">MB</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
              </div>

              {/* FPS & Frametime Wave */}
              <div className="space-y-0.5 pt-1">
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#f87171]">Low 1%</span>
                  <span className="text-white text-right">
                    {p1Val !== null ? <>{p1Val}<sup className="text-[7.5px] text-[#22c55e] ml-0.5">FPS</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#f87171]">AVG.</span>
                  <span className="text-white text-right">
                    {avgVal !== null ? <>{avgVal}<sup className="text-[7.5px] text-[#22c55e] ml-0.5">FPS</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="grid grid-cols-[84px_70px_minmax(0,1fr)] gap-1">
                  <span className="text-[#f87171]">FPS</span>
                  <span className="text-white text-right">
                    {fpsVal !== null ? <>{fpsVal}<sup className="text-[7.5px] text-[#22c55e] ml-0.5">FPS</sup></> : 'N/A'}
                  </span>
                  <span />
                </div>
                <div className="flex items-baseline justify-between text-[9.5px] text-[#f87171] pt-0.5">
                  <span>Frametime</span>
                  <span>{ftVal !== null ? `${ftVal.toFixed(1)} ms` : 'N/A'}</span>
                </div>
                <svg viewBox="0 0 200 20" className="w-full h-4 block">
                  <polyline
                    fill="none"
                    stroke="#f87171"
                    strokeWidth="1.3"
                    points={wavePointsAttr}
                  />
                </svg>
              </div>
            </div>
          ) : (
            /* Standard Customizable Grid */
            <>
              {profile.visual.showHeader && (
                <div
                  style={{
                    borderBottom: `1px solid ${profile.visual.borderColor}`,
                    color: profile.visual.mutedColor,
                  }}
                  className="flex items-center justify-between gap-2 pb-1.5 mb-2 text-[10px] uppercase tracking-wider"
                >
                  <span className="inline-flex items-center gap-1.5 font-bold truncate">
                    <ArrowsOutCardinal className="w-3 h-3 shrink-0" style={{ color: profile.visual.accentColor }} />
                    <span className="truncate">{activeGameTitle || profile.name}</span>
                  </span>
                  {profile.visual.showDateTime !== false && (
                    <span className="font-mono-tabular text-[9px] shrink-0" style={{ color: profile.visual.mutedColor }}>
                      {liveClockText}
                    </span>
                  )}
                  <span className="shrink-0" style={{ color: monitoringPaused ? profile.visual.warningColor : profile.visual.accentColor }}>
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
            </>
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
