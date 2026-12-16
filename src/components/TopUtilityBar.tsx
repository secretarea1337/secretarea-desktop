import { memo, useState, type ComponentType, type MouseEvent } from 'react';
import {
  ArrowSquareOut,
  ArrowsIn,
  Bell,
  CopySimple,
  CornersOut,
  Cpu,
  DownloadSimple,
  Gauge,
  Gear,
  GraphicsCard,
  Memory,
  Minus,
  Shield,
  SpeakerHigh,
  SpeakerSlash,
  SpinnerGap,
  Square,
  Thermometer,
  WifiHigh,
  X,
} from '@phosphor-icons/react';
import type { HardwareMonitorSnapshot, PrimarySection } from '../types';
import type { AppLanguage, AppThemeMode, ResolvedOsTheme } from '../services/launcherSettings';
import {
  formatStorageBytes,
  formatVramMB,
  isValidMetric,
  selectPrimaryGpu,
} from '../services/hardwareMonitor';
import { getTranslations } from '../i18n/translations';

interface TopUtilityBarProps {
  activeTheme: AppThemeMode;
  activeOsTheme?: ResolvedOsTheme;
  customThemeEnabled?: boolean;
  activeSection: PrimarySection;
  onSelectSection: (section: PrimarySection) => void;
  activeDownloadsCount?: number;
  soundEnabled: boolean;
  isFullscreen: boolean;
  onToggleSound: () => void;
  onToggleFullscreen: () => void;
  desktopVersion?: string | null;
  updateBadgeStatus?: 'none' | 'checking' | 'available' | 'downloading' | 'downloaded';
  onOpenUpdates?: () => void;
  onOpenUpdateHistory?: () => void;
  unreadNotificationsCount?: number;
  isNotificationCenterOpen?: boolean;
  onOpenNotifications?: () => void;
  hardwareSnapshot?: HardwareMonitorSnapshot | null;
  language?: AppLanguage;
  showOverlayNav?: boolean;
  isDesktopApp?: boolean;
  runtimePlatform?: string;
  isMaximized?: boolean;
  onMinimizeWindow?: () => void;
  onToggleMaximizeWindow?: () => void;
  onCloseWindow?: () => void;
}

function formatCompactPercent(value: number | null | undefined): string {
  if (!isValidMetric(value)) return '--';
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return `${clamped}%`;
}

function formatCompactNetSpeed(bytesPerSec: number | null | undefined): string {
  if (!isValidMetric(bytesPerSec) || bytesPerSec < 0) return '--';
  if (bytesPerSec === 0) return '0 KB/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  const gb = bytesPerSec / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(2)} GB/s`;
  }
  const mb = bytesPerSec / (1024 * 1024);
  if (mb >= 1) {
    return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB/s`;
  }
  const kb = bytesPerSec / 1024;
  return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB/s`;
}

function formatCompactTemp(celsius: number | null | undefined): string {
  if (!isValidMetric(celsius) || celsius <= 0) return 'N/A';
  return `${Math.round(celsius)}°C`;
}

const TopHardwareTelemetryStrip = memo(function TopHardwareTelemetryStrip({
  activeTheme,
  activeOsTheme = 'windows',
  customThemeEnabled = false,
  onSelectSection,
  hasConsoleAudio,
  externalSnapshot,
  label,
}: {
  activeTheme: AppThemeMode;
  activeOsTheme?: ResolvedOsTheme;
  customThemeEnabled?: boolean;
  onSelectSection: (section: PrimarySection) => void;
  hasConsoleAudio: boolean;
  externalSnapshot?: HardwareMonitorSnapshot | null;
  label: string;
}) {
  const hardwareSnapshot = externalSnapshot ?? null;
  const isPs5Theme = activeTheme === 'ps5';
  const isXboxTheme = activeTheme === 'xbox';
  const isLinuxDefault = !isPs5Theme && !isXboxTheme && activeOsTheme === 'linux';
  const isMacDefault = !isPs5Theme && !isXboxTheme && activeOsTheme === 'macos';
  const isWindowsDefault = !isPs5Theme && !isXboxTheme && activeOsTheme === 'windows';

  const primaryGpu = selectPrimaryGpu(hardwareSnapshot?.gpus);
  const gpuUtil = primaryGpu?.utilizationPercent ?? null;
  const cpuUtil = hardwareSnapshot?.cpu?.usagePercent ?? null;
  const ramUtil = hardwareSnapshot?.ram?.usagePercent ?? null;
  const netDownBytes =
    hardwareSnapshot?.network?.totalDownloadBytesPerSec ??
    hardwareSnapshot?.network?.activeInterface?.downloadBytesPerSec ??
    null;
  const netUpBytes =
    hardwareSnapshot?.network?.totalUploadBytesPerSec ??
    hardwareSnapshot?.network?.activeInterface?.uploadBytesPerSec ??
    null;
  const cpuTemp = hardwareSnapshot?.cpu?.temperatureCelsius ?? null;
  const gpuTemps = (hardwareSnapshot?.gpus || [])
    .map((g) => g?.temperatureCelsius)
    .filter((temp): temp is number => isValidMetric(temp) && temp > 0);
  const gpuTemp =
    isValidMetric(primaryGpu?.temperatureCelsius) && primaryGpu.temperatureCelsius > 0
      ? primaryGpu.temperatureCelsius
      : gpuTemps.length > 0
      ? Math.max(...gpuTemps)
      : null;
  const pcTemp =
    isValidMetric(cpuTemp) && cpuTemp > 0
      ? cpuTemp
      : isValidMetric(gpuTemp) && gpuTemp > 0
      ? gpuTemp
      : null;

  const getLoadColorClass = (pct: number | null | undefined) => {
    if (!isValidMetric(pct)) {
      return isPs5Theme
        ? 'text-white/78'
        : isXboxTheme
        ? 'text-[#b7dab9]/85'
        : 'text-slate-600 dark:text-[#94a3b8]';
    }
    if (pct >= 88) return 'text-rose-500 dark:text-[#fb7185]';
    if (pct >= 70) return 'text-amber-500 dark:text-[#fbbf24]';
    return isPs5Theme
      ? 'text-[#7cc4ff]'
      : isXboxTheme
      ? 'text-[#6ee755]'
      : isLinuxDefault
      ? 'text-[#4c6f9c] dark:text-[#88c0d0]'
      : isMacDefault
      ? 'text-[#0066cc] dark:text-[#38bdf8]'
      : isWindowsDefault
      ? 'text-[#0284c7] dark:text-[#38bdf8]'
      : 'text-[#0284c7] dark:text-[#38bdf8]';
  };

  const getTempColorClass = (temp: number | null | undefined) => {
    if (!isValidMetric(temp) || temp <= 0) {
      return isPs5Theme
        ? 'text-white/78'
        : isXboxTheme
        ? 'text-[#b7dab9]/85'
        : 'text-slate-600 dark:text-[#94a3b8]';
    }
    if (temp >= 85) return 'text-rose-500 dark:text-[#fb7185]';
    if (temp >= 72) return 'text-amber-500 dark:text-[#fbbf24]';
    return isXboxTheme ? 'text-[#6ee755]' : 'text-emerald-600 dark:text-[#34d399]';
  };

  const gpuTooltipParts = [
    primaryGpu?.model ? `GPU (${primaryGpu.model}): ${formatCompactPercent(gpuUtil)}` : `GPU: ${formatCompactPercent(gpuUtil)}`,
    isValidMetric(primaryGpu?.temperatureCelsius) && (primaryGpu?.temperatureCelsius ?? 0) > 0
      ? `${Math.round(primaryGpu!.temperatureCelsius!)}°C`
      : null,
    isValidMetric(primaryGpu?.vramUsedMB) && isValidMetric(primaryGpu?.vramTotalMB)
      ? `VRAM ${formatVramMB(primaryGpu?.vramUsedMB)} / ${formatVramMB(primaryGpu?.vramTotalMB)}`
      : isValidMetric(primaryGpu?.vramTotalMB)
      ? `VRAM ${formatVramMB(primaryGpu?.vramTotalMB)}`
      : null,
  ].filter(Boolean);
  const gpuTooltip = gpuTooltipParts.join(' · ');

  const cpuTooltipParts = [
    hardwareSnapshot?.cpu?.model
      ? `CPU (${hardwareSnapshot.cpu.model}): ${formatCompactPercent(cpuUtil)}`
      : `CPU: ${formatCompactPercent(cpuUtil)}`,
    isValidMetric(hardwareSnapshot?.cpu?.clockSpeedGhz) && (hardwareSnapshot?.cpu?.clockSpeedGhz ?? 0) > 0
      ? `${hardwareSnapshot!.cpu.clockSpeedGhz!.toFixed(2)} GHz`
      : null,
    isValidMetric(cpuTemp) && cpuTemp > 0 ? `${Math.round(cpuTemp)}°C` : null,
  ].filter(Boolean);
  const cpuTooltip = cpuTooltipParts.join(' · ');

  const ramTooltip =
    isValidMetric(hardwareSnapshot?.ram?.usedBytes) &&
    isValidMetric(hardwareSnapshot?.ram?.totalBytes)
      ? `RAM: ${formatStorageBytes(hardwareSnapshot.ram.usedBytes)} / ${formatStorageBytes(
          hardwareSnapshot.ram.totalBytes
        )} (${formatCompactPercent(ramUtil)})`
      : `RAM: ${formatCompactPercent(ramUtil)}`;

  const activeIface = hardwareSnapshot?.network?.activeInterface;
  const networkScope = hardwareSnapshot?.network?.scope;
  const countedIfaceCount = hardwareSnapshot?.network?.countedInterfaceCount ?? 0;
  const wifiTooltip =
    networkScope === 'disconnected'
      ? 'Network: Disconnected'
      : networkScope === 'multi_physical' && countedIfaceCount > 1
      ? `Network (${countedIfaceCount} active adapters): ↓ ${formatCompactNetSpeed(netDownBytes)} · ↑ ${formatCompactNetSpeed(netUpBytes)}`
      : activeIface
      ? `${activeIface.displayName}${
          networkScope === 'virtual_fallback' ? ' (Virtual)' : ''
        }: ↓ ${formatCompactNetSpeed(netDownBytes)} · ↑ ${formatCompactNetSpeed(netUpBytes)}${
          isValidMetric(activeIface.speedMbps) ? ` (${activeIface.speedMbps} Mbps)` : ''
        }`
      : netDownBytes === null && netUpBytes === null
      ? 'Network: Unavailable'
      : `Network: ↓ ${formatCompactNetSpeed(netDownBytes)} · ↑ ${formatCompactNetSpeed(netUpBytes)}`;

  const tempAvailabilityReason = hardwareSnapshot?.metricAvailability?.cpuTemp?.reason;
  const tempTooltipParts = [
    isValidMetric(cpuTemp) && cpuTemp > 0 ? `CPU: ${Math.round(cpuTemp)}°C` : null,
    isValidMetric(gpuTemp) && gpuTemp > 0 ? `GPU: ${Math.round(gpuTemp)}°C` : null,
  ].filter(Boolean);
  const tempTooltip =
    tempTooltipParts.length > 0
      ? tempTooltipParts.join(' · ')
      : tempAvailabilityReason
      ? `Temperature: N/A (${tempAvailabilityReason})`
      : 'Temperature: N/A (No OS thermal sensor exposed without elevated drivers)';

  const valueTextClass = `font-semibold transition-colors duration-200 ${
    hasConsoleAudio
      ? 'text-white/95'
      : customThemeEnabled
      ? 'text-[var(--sa-text-primary)]'
      : 'text-slate-800 dark:text-[#e2e8f0]'
  }`;
  const customNormalAccentStyle = (pct: number | null | undefined) =>
    customThemeEnabled && !hasConsoleAudio && isValidMetric(pct) && pct < 70
      ? { color: 'var(--sa-accent)' }
      : undefined;

  return (
    <div dir="ltr" className="flex items-center min-w-0 flex-1 overflow-x-auto no-scrollbar">
      <button
        type="button"
        onClick={() => onSelectSection('hardware')}
        title={label}
        aria-label={label}
        className="sa-titlebar-nodrag inline-flex items-center gap-1.5 sm:gap-2 xl:gap-2.5 w-fit max-w-full shrink-0 font-mono-tabular text-start cursor-pointer hover:opacity-90 transition-opacity"
      >
        {/* 1. GPU Usage */}
        <span
          title={gpuTooltip}
          className="hidden sm:inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <GraphicsCard
            style={customNormalAccentStyle(gpuUtil)}
            className={`w-3.5 h-3.5 shrink-0 ${getLoadColorClass(gpuUtil)}`}
          />
          <span className={valueTextClass}>{formatCompactPercent(gpuUtil)}</span>
        </span>

        {/* 2. CPU Usage */}
        <span
          title={cpuTooltip}
          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Cpu
            style={customNormalAccentStyle(cpuUtil)}
            className={`w-3.5 h-3.5 shrink-0 ${getLoadColorClass(cpuUtil)}`}
          />
          <span className={valueTextClass}>{formatCompactPercent(cpuUtil)}</span>
        </span>

        {/* 3. RAM Usage */}
        <span
          title={ramTooltip}
          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Memory
            style={customNormalAccentStyle(ramUtil)}
            className={`w-3.5 h-3.5 shrink-0 ${getLoadColorClass(ramUtil)}`}
          />
          <span className={valueTextClass}>{formatCompactPercent(ramUtil)}</span>
        </span>

        {/* 4. Wi-Fi / Network Speed (Download RX ↓ & Upload TX ↑) */}
        <span
          title={wifiTooltip}
          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <WifiHigh
            style={customThemeEnabled && !hasConsoleAudio ? { color: 'var(--sa-accent)' } : undefined}
            className={`w-3.5 h-3.5 shrink-0 ${
              isPs5Theme
                ? 'text-[#7cc4ff]'
                : isXboxTheme
                ? 'text-[#6ee755]'
                : isLinuxDefault
                ? 'text-[#4c6f9c] dark:text-[#88c0d0]'
                : isMacDefault
                ? 'text-[#0066cc] dark:text-[#38bdf8]'
                : 'text-[#0284c7] dark:text-[#38bdf8]'
            }`}
          />
          <span className={`${valueTextClass} inline-flex items-center gap-1`}>
            <span>↓{formatCompactNetSpeed(netDownBytes)}</span>
            <span className="hidden xl:inline opacity-80">↑{formatCompactNetSpeed(netUpBytes)}</span>
          </span>
        </span>

        {/* 5. Temperature */}
        <span
          title={tempTooltip}
          className="hidden min-[480px]:inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Thermometer className={`w-3.5 h-3.5 shrink-0 ${getTempColorClass(pcTemp)}`} />
          <span
            className={
              pcTemp === null
                ? `font-medium ${
                    hasConsoleAudio ? 'text-white/80' : 'text-slate-600 dark:text-[#94a3b8]'
                  }`
                : valueTextClass
            }
          >
            {formatCompactTemp(pcTemp)}
          </span>
        </span>
      </button>
    </div>
  );
});

export const TopUtilityBar = memo(function TopUtilityBar({
  activeTheme,
  activeOsTheme = 'windows',
  customThemeEnabled = false,
  activeSection,
  onSelectSection,
  activeDownloadsCount = 0,
  soundEnabled,
  isFullscreen,
  onToggleSound,
  onToggleFullscreen,
  desktopVersion = null,
  updateBadgeStatus = 'none',
  onOpenUpdates,
  onOpenUpdateHistory,
  unreadNotificationsCount = 0,
  isNotificationCenterOpen = false,
  onOpenNotifications,
  hardwareSnapshot = null,
  language = 'en',
  showOverlayNav = true,
  isDesktopApp = false,
  runtimePlatform = 'win32',
  isMaximized = false,
  onMinimizeWindow,
  onToggleMaximizeWindow,
  onCloseWindow,
}: TopUtilityBarProps) {
  const t = getTranslations(language);
  const [brandLogoFailed, setBrandLogoFailed] = useState(false);

  const isPs5Theme = activeTheme === 'ps5';
  const isXboxTheme = activeTheme === 'xbox';
  const hasConsoleAudio = isPs5Theme || isXboxTheme;
  const isWindowsDefault = !hasConsoleAudio && activeOsTheme === 'windows';
  const isLinuxDefault = !hasConsoleAudio && activeOsTheme === 'linux';
  const isMacDefault = !hasConsoleAudio && activeOsTheme === 'macos';
  const customActiveUtilStyle = customThemeEnabled
    ? {
        backgroundColor: 'var(--sa-accent)',
        borderColor: 'var(--sa-secondary)',
        color: 'var(--sa-accent-fg)',
        borderRadius: 'var(--sa-btn-radius, 8px)',
        boxShadow: '0 0 12px var(--sa-accent-ring)',
      }
    : undefined;

  const utilityNavItems: {
    id: PrimarySection;
    label: string;
    icon: ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    {
      id: 'downloads',
      label: t.nav.downloads,
      icon: DownloadSimple,
      count: activeDownloadsCount > 0 ? activeDownloadsCount : undefined,
    },
    { id: 'hardware', label: t.nav.hardwareMonitor, icon: Cpu },
    ...(showOverlayNav ? [{ id: 'overlay' as const, label: t.nav.overlay, icon: Gauge }] : []),
    { id: 'settings', label: t.nav.settings, icon: Gear },
  ];

  const hasDesktopWinControls = isDesktopApp && runtimePlatform !== 'darwin';
  const hasMacTrafficInset = isDesktopApp && runtimePlatform === 'darwin' && !isFullscreen;

  const handleHeaderDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!isDesktopApp || !onToggleMaximizeWindow) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [role="button"]')) {
      return;
    }
    onToggleMaximizeWindow();
  };

  return (
    <div
      onDoubleClick={handleHeaderDoubleClick}
      className={`sa-topbar ${isDesktopApp ? 'sa-titlebar-drag' : ''} relative z-30 h-10 shrink-0 select-none border-b transition-colors duration-200 ${
        isPs5Theme
          ? 'bg-[#020f2b]/95 border-white/[0.14] text-white/95 backdrop-blur-md shadow-[0_4px_20px_rgba(0,6,20,0.45)]'
          : isXboxTheme
          ? 'bg-[#071509]/95 border-[#52e042]/24 text-[#e8f8ea] backdrop-blur-md shadow-[0_4px_20px_rgba(2,14,4,0.5)]'
          : isLinuxDefault
          ? 'bg-[#dfe5ef] border-slate-300/80 text-slate-700 dark:bg-[#191d24] dark:border-[#d8dee9]/12 dark:text-[#d8dee9]'
          : isMacDefault
          ? 'bg-[#f8faff]/92 border-slate-900/[0.09] text-slate-700 dark:bg-[#0d102c]/90 dark:border-white/[0.14] dark:text-[#cbd5e1] backdrop-blur-2xl'
          : isWindowsDefault
          ? 'bg-[#f1f5fb]/94 border-slate-200/85 text-slate-700 dark:bg-[#0b1017]/92 dark:border-white/[0.08] dark:text-[#b8c6d8] backdrop-blur-xl'
          : 'bg-slate-50/95 border-slate-200/80 text-slate-600 dark:bg-[#0b0f16]/95 dark:border-white/[0.06] dark:text-[#9fb0c7]'
      }`}
    >
      <div
        className={`w-full h-full ${
          hasMacTrafficInset ? 'ps-[76px] pe-3' : 'px-2.5 sm:px-3.5 lg:px-4'
        } flex items-center justify-between gap-2 sm:gap-3 lg:gap-4 text-[11.5px] overflow-hidden`}
      >
        {/* Left Zone: Integrated Desktop Brand Mark + Live Hardware Telemetry */}
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          {isDesktopApp && (
            <button
              type="button"
              onClick={() => onSelectSection('store')}
              title="SecretArea"
              className="sa-titlebar-nodrag inline-flex items-center gap-1.5 shrink-0 rounded-md px-1 py-0.5 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              {!brandLogoFailed ? (
                <img
                  src="./img/logo01.png"
                  alt="SecretArea"
                  decoding="async"
                  onError={() => setBrandLogoFailed(true)}
                  className="w-4 h-4 object-contain shrink-0"
                />
              ) : (
                <Shield className="w-3.5 h-3.5 text-[var(--sa-accent)] shrink-0" />
              )}
              <span className="hidden xl:inline font-display font-bold text-[12px] tracking-tight text-slate-900 dark:text-white">
                SecretArea
              </span>
              <span
                aria-hidden="true"
                className={`h-3.5 w-px ms-1 ${
                  hasConsoleAudio ? 'bg-white/15' : 'bg-slate-300/80 dark:bg-white/[0.1]'
                }`}
              />
            </button>
          )}

          <TopHardwareTelemetryStrip
            activeTheme={activeTheme}
            activeOsTheme={activeOsTheme}
            customThemeEnabled={customThemeEnabled}
            onSelectSection={onSelectSection}
            hasConsoleAudio={hasConsoleAudio}
            externalSnapshot={hardwareSnapshot}
            label={t.nav.hardwareMonitor}
          />
        </div>

      {/* Center Zone: Clickable SecretArea Web Version Link */}
      <div className="hidden sm:flex items-center justify-center min-w-0 shrink px-1.5 lg:px-2.5">
        <a
          href="https://www.secretarea.site"
          target="_blank"
          rel="noopener noreferrer"
          title="Open https://www.secretarea.site"
          aria-label={t.topbar.webVersion}
          className={`sa-titlebar-nodrag sa-link inline-flex items-center gap-1.5 max-w-full min-w-0 font-semibold tracking-[0.02em] whitespace-nowrap transition-colors ${
            isPs5Theme
              ? 'text-white/90 hover:text-white drop-shadow-[0_1px_6px_rgba(0,118,255,0.45)]'
              : isXboxTheme
              ? 'text-[#dcfce0] hover:text-[#6ee755] drop-shadow-[0_1px_6px_rgba(82,224,66,0.35)]'
              : isLinuxDefault
              ? 'text-[#2e3440] hover:text-[#4c6f9c] dark:text-[#d8dee9] dark:hover:text-[#88c0d0]'
              : isMacDefault
              ? 'text-slate-800 hover:text-[#0066cc] dark:text-[#e2e8f0] dark:hover:text-[#38bdf8]'
              : 'text-slate-800 hover:text-[#0284c7] dark:text-[#d4e2f4] dark:hover:text-[#38bdf8]'
          }`}
        >
          <span className="hidden min-[960px]:inline truncate">{t.topbar.webVersion}</span>
          <ArrowSquareOut className="w-3.5 h-3.5 opacity-80 shrink-0" />
        </a>
      </div>

      {/* Right Zone: Desktop Version / Updates + Sound + Utility Nav (Downloads, Hardware Monitor, Settings) + Fullscreen + Window Controls */}
      <div className="sa-titlebar-nodrag flex items-center justify-end gap-1 sm:gap-1.5 shrink-0">
        {desktopVersion && onOpenUpdates ? (
          <button
            type="button"
            onClick={onOpenUpdates}
            title={t.topbar.updatesTitle}
            aria-label={t.topbar.updatesTitle}
            style={customThemeEnabled ? { borderRadius: 'var(--sa-btn-radius, 8px)' } : undefined}
            className={`relative inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-semibold font-mono-tabular transition-colors cursor-pointer shrink-0 ${
              isPs5Theme
                ? 'rounded-full bg-white/[0.1] hover:bg-white/[0.2] text-white/90 border border-white/[0.16]'
                : isXboxTheme
                ? 'rounded-md bg-[#122b15] hover:bg-[#183b1c] text-[#e7fce9] border border-[#52e042]/30 hover:border-[#6ee755]/75'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-300 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:text-[#c7d5e8] dark:hover:text-white dark:border-white/[0.08]'
            }`}
          >
            {updateBadgeStatus === 'checking' || updateBadgeStatus === 'downloading' ? (
              <SpinnerGap
                className={`w-3.5 h-3.5 animate-spin shrink-0 ${
                  isXboxTheme ? 'text-[#6ee755]' : 'text-[#66c0f4]'
                }`}
              />
            ) : updateBadgeStatus === 'available' || updateBadgeStatus === 'downloaded' ? (
              <DownloadSimple
                className={`w-3.5 h-3.5 shrink-0 ${
                  updateBadgeStatus === 'downloaded'
                    ? 'text-[#34d399]'
                    : isXboxTheme
                    ? 'text-[#6ee755]'
                    : 'text-[#66c0f4]'
                }`}
              />
            ) : null}
            <span dir="ltr">v{desktopVersion}</span>
            {(updateBadgeStatus === 'available' || updateBadgeStatus === 'downloaded') && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  updateBadgeStatus === 'downloaded'
                    ? 'bg-[#34d399]'
                    : isXboxTheme
                    ? 'bg-[#6ee755]'
                    : 'bg-[#1a9fff]'
                }`}
              />
            )}
          </button>
        ) : desktopVersion && onOpenUpdateHistory ? (
          <button
            type="button"
            onClick={onOpenUpdateHistory}
            title={t.updateHistory.title}
            aria-label={t.updateHistory.title}
            style={customThemeEnabled ? { borderRadius: 'var(--sa-btn-radius, 8px)' } : undefined}
            className={`inline-flex items-center px-2 py-1 rounded text-[11px] font-semibold font-mono-tabular transition-colors cursor-pointer shrink-0 ${
              isPs5Theme
                ? 'rounded-full bg-white/[0.1] hover:bg-white/[0.2] text-white/90 border border-white/[0.16]'
                : isXboxTheme
                ? 'rounded-md bg-[#122b15] hover:bg-[#183b1c] text-[#e7fce9] border border-[#52e042]/30 hover:border-[#6ee755]/75'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-300 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:text-[#c7d5e8] dark:hover:text-white dark:border-white/[0.08]'
            }`}
          >
            <span dir="ltr">v{desktopVersion}</span>
          </button>
        ) : desktopVersion ? (
          <span
            dir="ltr"
            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold font-mono-tabular shrink-0 ${
              isPs5Theme
                ? 'rounded-full bg-white/[0.08] text-white/85 border border-white/[0.14]'
                : isXboxTheme
                ? 'rounded-md bg-[#122b15] text-[#d5f8d9] border border-[#52e042]/25'
                : 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-[#1a222d] dark:text-[#9cb0c9] dark:border-white/[0.08]'
            }`}
          >
            v{desktopVersion}
          </span>
        ) : null}

        <button
          type="button"
          onClick={onToggleSound}
          style={customThemeEnabled ? { borderRadius: 'var(--sa-btn-radius, 8px)' } : undefined}
          title={
            isXboxTheme
              ? soundEnabled
                ? t.topbar.muteXboxSounds
                : t.topbar.enableXboxSounds
              : soundEnabled
              ? t.topbar.muteSounds
              : t.topbar.enableSounds
          }
          aria-label={
            isXboxTheme
              ? soundEnabled
                ? t.topbar.muteXboxSounds
                : t.topbar.enableXboxSounds
              : soundEnabled
              ? t.topbar.muteSounds
              : t.topbar.enableSounds
          }
          className={`inline-flex items-center gap-1.5 px-2 py-1 transition-colors cursor-pointer shrink-0 border ${
            isXboxTheme
              ? 'rounded-md bg-[#112914] hover:bg-[#193d1d] text-[#e8fcef] border-[#52e042]/35 hover:border-[#6ee755]/80'
              : isPs5Theme
              ? 'rounded-full bg-white/[0.1] hover:bg-white/[0.2] text-white/90 hover:text-white border-white/[0.18]'
              : isLinuxDefault
              ? 'rounded-md bg-[#eceff4] hover:bg-[#e2e8f0] border-slate-300/80 text-slate-700 hover:text-slate-900 dark:bg-[#272d38] dark:hover:bg-[#3b4252] dark:border-[#d8dee9]/12 dark:text-[#d8dee9] dark:hover:text-white'
              : isMacDefault
              ? 'rounded-xl bg-white/82 hover:bg-white/98 border-slate-900/12 text-slate-700 hover:text-slate-950 dark:bg-white/[0.11] dark:hover:bg-white/[0.18] dark:border-white/[0.16] dark:text-[#e2e8f0] dark:hover:text-white'
              : 'rounded bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-300 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:text-[#c7d5e8] dark:hover:text-white dark:border-white/[0.08]'
          }`}
        >
          {soundEnabled ? (
            <>
              <SpeakerHigh
                style={customThemeEnabled ? { color: 'var(--sa-accent)' } : undefined}
                className={`w-3.5 h-3.5 ${
                  isXboxTheme
                    ? 'text-[#6ee755]'
                    : isPs5Theme
                    ? 'text-[#7cc4ff]'
                    : isLinuxDefault
                    ? 'text-[#4c6f9c] dark:text-[#88c0d0]'
                    : isMacDefault
                    ? 'text-[#0066cc] dark:text-[#38bdf8]'
                    : 'text-[#0284c7] dark:text-[#38bdf8]'
                }`}
              />
              {hasConsoleAudio && (
                <span className="inline-flex items-end gap-[2px] h-2.5" aria-hidden="true">
                  <span
                    className={`w-[2px] h-full rounded-full sa-ps5-eq-bar-1 ${
                      isXboxTheme ? 'bg-[#6ee755]' : 'bg-[#7cc4ff]'
                    }`}
                  />
                  <span className="w-[2px] h-full rounded-full bg-white sa-ps5-eq-bar-2" />
                  <span
                    className={`w-[2px] h-full rounded-full sa-ps5-eq-bar-3 ${
                      isXboxTheme ? 'bg-[#6ee755]' : 'bg-[#7cc4ff]'
                    }`}
                  />
                </span>
              )}
            </>
          ) : (
            <SpeakerSlash className="w-3.5 h-3.5 opacity-65" />
          )}
        </button>

        {/* Quick Utility Navigation (Downloads, Hardware Monitor, Settings) next to Fullscreen */}
        <nav
          aria-label="Utility navigation"
          className="hidden md:inline-flex items-center gap-1 shrink-0"
        >
          <span
            aria-hidden="true"
            className={`h-4 w-px mx-0.5 ${
              hasConsoleAudio ? 'bg-white/15' : 'bg-slate-200 dark:bg-white/[0.08]'
            }`}
          />
          {utilityNavItems.map((item) => {
            const isActive = activeSection === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                title={item.label}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                style={isActive ? customActiveUtilStyle : undefined}
                className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                  isPs5Theme
                    ? isActive
                      ? 'rounded-full bg-white/[0.22] border-white/[0.4] text-white font-semibold shadow-[0_0_12px_rgba(96,178,255,0.35)]'
                      : 'rounded-full bg-white/[0.08] hover:bg-white/[0.18] border-white/[0.14] text-white/80 hover:text-white font-medium'
                    : isXboxTheme
                    ? isActive
                      ? 'rounded-md bg-[#107C10]/85 border-[#6ee755]/85 text-white font-semibold shadow-[0_0_12px_rgba(82,224,66,0.3)]'
                      : 'rounded-md bg-[#122b15] hover:bg-[#193b1c] border-[#52e042]/28 hover:border-[#6ee755]/70 text-[#ccecd0] hover:text-white font-medium'
                    : isLinuxDefault
                    ? isActive
                      ? 'rounded-md bg-[#5e81ac]/20 border-[#4c6f9c]/45 text-[#2e3440] dark:bg-[#3b4252] dark:border-[#88c0d0]/55 dark:text-[#eceff4] font-semibold'
                      : 'rounded-md bg-[#eceff4] hover:bg-[#e2e8f0] border-slate-300/80 text-slate-700 hover:text-slate-900 dark:bg-[#272d38] dark:hover:bg-[#3b4252] dark:border-[#d8dee9]/12 dark:text-[#d8dee9] dark:hover:text-white font-medium'
                    : isMacDefault
                    ? isActive
                      ? 'rounded-xl bg-[#0066cc]/15 border-[#0066cc]/40 text-[#0066cc] dark:bg-[#2563eb]/35 dark:border-[#60a5fa]/55 dark:text-white font-semibold shadow-[0_2px_10px_rgba(37,99,235,0.28)]'
                      : 'rounded-xl bg-white/82 hover:bg-white/98 border-slate-900/12 text-slate-700 hover:text-slate-950 dark:bg-white/[0.11] dark:hover:bg-white/[0.18] dark:border-white/[0.16] dark:text-[#e2e8f0] dark:hover:text-white font-medium'
                    : isActive
                    ? 'rounded bg-sky-500/[0.14] border-sky-500/35 text-[#0284c7] dark:bg-[#1a9fff]/20 dark:border-[#38bdf8]/40 dark:text-[#38bdf8] font-semibold'
                    : 'rounded bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700 hover:text-slate-900 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:border-white/[0.08] dark:text-[#c7d5e8] dark:hover:text-white font-medium'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">{item.label}</span>
                {typeof item.count === 'number' && (
                  <span
                    className={`font-mono-tabular text-[10.5px] font-bold ${
                      isActive && customThemeEnabled
                        ? 'opacity-95'
                        : isPs5Theme
                        ? 'text-white'
                        : isXboxTheme
                        ? 'text-[#6ee755]'
                        : isLinuxDefault
                        ? 'text-[#4c6f9c] dark:text-[#88c0d0]'
                        : isMacDefault
                        ? 'text-[#0066cc] dark:text-[#38bdf8]'
                        : 'text-[#0284c7] dark:text-[#38bdf8]'
                    }`}
                  >
                    ({item.count})
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {onOpenNotifications && (
          <button
            type="button"
            onClick={onOpenNotifications}
            title={t.notificationCenter.buttonLabel}
            aria-label={t.notificationCenter.buttonLabel}
            aria-expanded={isNotificationCenterOpen}
            style={isNotificationCenterOpen ? customActiveUtilStyle : undefined}
            className={`relative inline-flex items-center gap-1 p-1.5 rounded transition-colors cursor-pointer shrink-0 border ${
              isPs5Theme
                ? isNotificationCenterOpen
                  ? 'rounded-full bg-white/[0.24] border-white/[0.45] text-white shadow-[0_0_14px_rgba(96,178,255,0.4)]'
                  : 'rounded-full bg-white/[0.1] hover:bg-white/[0.2] border-white/[0.16] text-white/85 hover:text-white'
                : isXboxTheme
                ? isNotificationCenterOpen
                  ? 'rounded-md bg-[#107C10]/85 border-[#6ee755]/85 text-white shadow-[0_0_12px_rgba(82,224,66,0.3)]'
                  : 'rounded-md bg-[#122b15] hover:bg-[#183c1d] border-[#52e042]/35 hover:border-[#6ee755] text-[#e7fce9]'
                : isNotificationCenterOpen
                ? 'rounded bg-sky-500/[0.14] border-sky-500/35 text-[#0284c7] dark:bg-[#1a9fff]/20 dark:border-[#38bdf8]/40 dark:text-[#38bdf8]'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border-slate-300 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:text-[#c7d5e8] dark:hover:text-white dark:border-white/[0.08]'
            }`}
          >
            <Bell className="w-3.5 h-3.5 shrink-0" />
            {unreadNotificationsCount > 0 && (
              <span
                dir="ltr"
                style={
                  customThemeEnabled && !isNotificationCenterOpen
                    ? { color: 'var(--sa-accent)' }
                    : undefined
                }
                className={`font-mono-tabular text-[10px] font-bold leading-none ${
                  isPs5Theme
                    ? 'text-[#7cc4ff]'
                    : isXboxTheme
                    ? 'text-[#6ee755]'
                    : 'text-[#0284c7] dark:text-[#38bdf8]'
                }`}
              >
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? t.topbar.exitFullscreen : t.topbar.enterFullscreen}
          aria-label={isFullscreen ? t.topbar.exitFullscreen : t.topbar.enterFullscreen}
          style={customThemeEnabled ? { borderRadius: 'var(--sa-btn-radius, 8px)' } : undefined}
          className={`p-1.5 rounded transition-colors cursor-pointer shrink-0 ${
            isPs5Theme
              ? 'rounded-full bg-white/[0.12] hover:bg-white/[0.24] text-white ring-1 ring-white/40 hover:ring-white/80 shadow-[0_0_14px_rgba(0,118,255,0.4)]'
              : isXboxTheme
              ? 'rounded-md bg-[#122b15] hover:bg-[#183c1d] text-[#e7fce9] border border-[#52e042]/40 hover:border-[#6ee755] shadow-[0_0_12px_rgba(82,224,66,0.22)]'
              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-300 dark:bg-[#1a222d] dark:hover:bg-[#243040] dark:text-[#c7d5e8] dark:hover:text-white dark:border-white/[0.08]'
          }`}
        >
          {isFullscreen ? (
            <ArrowsIn className="w-3.5 h-3.5" />
          ) : (
            <CornersOut className="w-3.5 h-3.5" />
          )}
        </button>

        {hasDesktopWinControls && (
          <div
            className={`sa-titlebar-nodrag flex items-center gap-0.5 ps-1.5 ms-0.5 border-s shrink-0 ${
              hasConsoleAudio ? 'border-white/15' : 'border-slate-300/80 dark:border-white/[0.1]'
            }`}
          >
            {onMinimizeWindow && (
              <button
                type="button"
                onClick={onMinimizeWindow}
                title={t.topbar.minimizeWindow}
                aria-label={t.topbar.minimizeWindow}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  hasConsoleAudio
                    ? 'text-white/80 hover:text-white hover:bg-white/[0.12]'
                    : 'text-slate-600 hover:text-slate-950 hover:bg-slate-200/80 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-white/[0.1]'
                }`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
            )}
            {onToggleMaximizeWindow && (
              <button
                type="button"
                onClick={onToggleMaximizeWindow}
                title={isMaximized ? t.topbar.restoreWindow : t.topbar.maximizeWindow}
                aria-label={isMaximized ? t.topbar.restoreWindow : t.topbar.maximizeWindow}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  hasConsoleAudio
                    ? 'text-white/80 hover:text-white hover:bg-white/[0.12]'
                    : 'text-slate-600 hover:text-slate-950 hover:bg-slate-200/80 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-white/[0.1]'
                }`}
              >
                {isMaximized ? (
                  <CopySimple className="w-3.5 h-3.5" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {onCloseWindow && (
              <button
                type="button"
                onClick={onCloseWindow}
                title={t.topbar.closeWindow}
                aria-label={t.topbar.closeWindow}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  hasConsoleAudio
                    ? 'text-white/80 hover:text-white hover:bg-rose-500/90'
                    : 'text-slate-600 hover:text-white hover:bg-rose-500 dark:text-[#9fb0c7] dark:hover:text-white dark:hover:bg-rose-500/90'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );
});
