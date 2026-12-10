import type {
  DiskDriveSpaceInfo,
  HardwareMonitorSnapshot,
  HardwarePhysicalDiskInfo,
} from '../types';
import { getDesktopSystemBridge } from './desktopUpdater';
import { selectPrimaryGpu } from './hardwareMonitor';

export type { DiskDriveSpaceInfo, HardwarePhysicalDiskInfo };

export interface SystemHardwareSpecs {
  source: 'electron' | 'browser' | 'custom';
  osName: string;
  osPlatform?: 'win32' | 'linux' | 'darwin' | 'browser' | string;
  osDistro?: string | null;
  osEdition?: string | null;
  osVersion?: string | null;
  osBuild?: string | null;
  osRelease?: string | null;
  osArch?: string | null;
  cpuName: string;
  cpuPhysicalCores?: number | null;
  cpuCores: number | null;
  cpuSpeedGhz: number | null;
  gpuName: string;
  gpuVramGB: number | null;
  allGpus?: string[];
  ramGB: number | null;
  ramAvailableGB?: number | null;
  ramIsApprox?: boolean;
  freeSpaceGB: number | null;
  totalSpaceGB: number | null;
  spaceDrive: string | null;
  diskDrives?: DiskDriveSpaceInfo[];
  physicalDisks?: HardwarePhysicalDiskInfo[];
  detectedAt: string;
}

const CUSTOM_SPECS_STORAGE_KEY = 'sa_custom_pc_specs_v1';

function cleanWebGlRenderer(rawRenderer: string): string {
  if (!rawRenderer) return '';
  let text = rawRenderer.trim();

  // Unwrap Chromium ANGLE wrapper e.g. "ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1) Direct3D11 ...)"
  const angleMatch = text.match(/^ANGLE\s*\((.+)\)$/i);
  if (angleMatch) {
    const inner = angleMatch[1];
    const parts = inner.split(',').map((p) => p.trim());
    const modelPart = parts.length >= 2 ? parts.slice(1).join(' ') : parts[0];
    text = modelPart
      .replace(/Direct3D\d*[^)]*/gi, '')
      .replace(/vs_\d+_\d+[^)]*/gi, '')
      .replace(/ps_\d+_\d+[^)]*/gi, '')
      .replace(/OpenGL[^)]*/gi, '')
      .replace(/Vulkan[^)]*/gi, '')
      .replace(/\(0x[0-9a-f]+\)/gi, '')
      .replace(/,\s*$/, '')
      .trim();
  }

  return text
    .replace(/\(R\)/gi, '')
    .replace(/\(TM\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectBrowserGpuName(): string {
  if (typeof document === 'undefined') return 'Unknown GPU';
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGLRenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) return 'Unknown GPU';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof unmasked === 'string' && unmasked.trim()) {
        return cleanWebGlRenderer(unmasked) || 'Unknown GPU';
      }
    }
    const renderer = gl.getParameter(gl.RENDERER);
    if (typeof renderer === 'string' && renderer.trim()) {
      const cleaned = cleanWebGlRenderer(renderer);
      if (cleaned && !/^webkit\s+webgl$/i.test(cleaned)) {
        return cleaned;
      }
    }
  } catch {
    // ignore WebGL detection failure
  }
  return 'Unknown GPU';
}

function detectBrowserOsInfo(): {
  osName: string;
  osPlatform: string;
  osDistro: string | null;
  osArch: string | null;
} {
  if (typeof navigator === 'undefined') {
    return { osName: 'Unknown OS', osPlatform: 'browser', osDistro: null, osArch: null };
  }
  const ua = navigator.userAgent || '';
  const platformRaw =
    ((navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      '').toLowerCase();
  const arch = /arm64|aarch64/i.test(ua) || /arm/i.test(platformRaw)
    ? 'arm64'
    : /win64|wow64|x86_64|amd64|x64/i.test(ua)
    ? 'x64'
    : null;

  if (/windows/i.test(platformRaw) || /Windows NT/i.test(ua)) {
    return {
      osName: /Windows NT 10\.0/i.test(ua) ? 'Windows 10 / 11' : 'Windows',
      osPlatform: 'win32',
      osDistro: 'Windows',
      osArch: arch,
    };
  }
  if (/mac/i.test(platformRaw) || /Mac OS X|Macintosh/i.test(ua)) {
    return {
      osName: 'macOS',
      osPlatform: 'darwin',
      osDistro: 'macOS',
      osArch: arch,
    };
  }
  if (/linux|x11/i.test(platformRaw) || /Linux/i.test(ua)) {
    return {
      osName: 'Linux',
      osPlatform: 'linux',
      osDistro: 'Linux',
      osArch: arch,
    };
  }
  return { osName: 'Unknown OS', osPlatform: 'browser', osDistro: null, osArch: arch };
}

export function detectBrowserSystemSpecs(): SystemHardwareSpecs {
  const threads =
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : null;
  const navMem =
    typeof navigator !== 'undefined' &&
    typeof (navigator as unknown as { deviceMemory?: number }).deviceMemory === 'number' &&
    (navigator as unknown as { deviceMemory: number }).deviceMemory > 0
      ? (navigator as unknown as { deviceMemory: number }).deviceMemory
      : null;

  const osInfo = detectBrowserOsInfo();

  return {
    source: 'browser',
    osName: osInfo.osName,
    osPlatform: osInfo.osPlatform,
    osDistro: osInfo.osDistro,
    osArch: osInfo.osArch,
    cpuName: threads ? `${threads}-Thread Processor` : 'Unknown CPU',
    cpuPhysicalCores: null,
    cpuCores: threads,
    cpuSpeedGhz: null,
    gpuName: detectBrowserGpuName(),
    gpuVramGB: null,
    ramGB: navMem,
    ramAvailableGB: null,
    ramIsApprox: navMem !== null && navMem >= 8,
    freeSpaceGB: null,
    totalSpaceGB: null,
    spaceDrive: null,
    diskDrives: [],
    physicalDisks: [],
    detectedAt: new Date().toISOString(),
  };
}

export function inferOsPlatformFromName(osName: string | undefined | null): string {
  const lower = String(osName || '').toLowerCase();
  if (/\bwin(?:dows)?\b/i.test(lower)) return 'win32';
  if (/\b(?:mac\s?os|osx|darwin)\b/i.test(lower)) return 'darwin';
  if (/\b(?:linux|ubuntu|debian|fedora|arch|manjaro|pop!_os|mint|steamos)\b/i.test(lower)) return 'linux';
  return 'unknown';
}

export function mergeSpecsWithHardwareSnapshot(
  specs: SystemHardwareSpecs,
  snapshot: HardwareMonitorSnapshot | null
): SystemHardwareSpecs;
export function mergeSpecsWithHardwareSnapshot(
  specs: SystemHardwareSpecs | null,
  snapshot: HardwareMonitorSnapshot | null
): SystemHardwareSpecs | null;
export function mergeSpecsWithHardwareSnapshot(
  specs: SystemHardwareSpecs | null,
  snapshot: HardwareMonitorSnapshot | null
): SystemHardwareSpecs | null {
  if (!specs) return null;
  if (specs.source === 'custom' || !snapshot || snapshot.platform === 'web') {
    return specs;
  }

  const primaryGpu = selectPrimaryGpu(snapshot.gpus);
  const availBytes = snapshot.ram?.availableBytes;
  const ramAvailableGB =
    typeof availBytes === 'number' && availBytes > 0
      ? Number((availBytes / (1024 ** 3)).toFixed(1))
      : specs.ramAvailableGB ?? null;

  const totalBytes = snapshot.ram?.totalBytes;
  const ramGB =
    typeof totalBytes === 'number' && totalBytes > 0
      ? Math.max(1, Math.round(totalBytes / (1024 ** 3)))
      : specs.ramGB;

  const snapPhysical =
    Array.isArray(snapshot.physicalDisks) && snapshot.physicalDisks.length > 0
      ? snapshot.physicalDisks
      : specs.physicalDisks;

  const snapVramGB =
    primaryGpu?.vramTotalMB && primaryGpu.vramTotalMB > 0
      ? Number((primaryGpu.vramTotalMB / 1024).toFixed(1))
      : specs.gpuVramGB;

  // Match live storage drive free/total space in realtime when hardware monitor polls
  const snapStorageList = Array.isArray(snapshot.storage) ? snapshot.storage : [];
  let liveFreeSpaceGB = specs.freeSpaceGB;
  let liveTotalSpaceGB = specs.totalSpaceGB;
  let liveSpaceDrive = specs.spaceDrive;

  if (snapStorageList.length > 0) {
    const targetKey = (specs.spaceDrive || '').trim().toLowerCase();
    const matchedDrive =
      (targetKey &&
        snapStorageList.find((d) => {
          const id = (d.id || '').toLowerCase();
          const mount = (d.mount || '').toLowerCase();
          const name = (d.name || '').toLowerCase();
          return id === targetKey || mount === targetKey || name === targetKey;
        })) ||
      snapStorageList.find((d) => d.mount === '/' || /^c:/i.test(d.mount || d.id || '')) ||
      snapStorageList[0];

    if (matchedDrive) {
      if (typeof matchedDrive.freeBytes === 'number' && matchedDrive.freeBytes >= 0) {
        liveFreeSpaceGB = Number((matchedDrive.freeBytes / (1024 ** 3)).toFixed(1));
      }
      if (typeof matchedDrive.totalBytes === 'number' && matchedDrive.totalBytes > 0) {
        liveTotalSpaceGB = Math.max(1, Math.round(matchedDrive.totalBytes / (1024 ** 3)));
      }
      if (!liveSpaceDrive) {
        liveSpaceDrive = matchedDrive.mount || matchedDrive.id || null;
      }
    }
  }

  return {
    ...specs,
    source: 'electron',
    osName: snapshot.os?.osName || specs.osName,
    osPlatform: snapshot.os?.osPlatform || specs.osPlatform,
    osDistro: snapshot.os?.osDistro ?? specs.osDistro,
    osEdition: snapshot.os?.osEdition ?? specs.osEdition,
    osVersion: snapshot.os?.osVersion ?? specs.osVersion,
    osBuild: snapshot.os?.osBuild ?? specs.osBuild,
    osRelease: snapshot.os?.osRelease ?? specs.osRelease,
    osArch: snapshot.os?.osArch ?? specs.osArch,
    cpuName: snapshot.cpu?.model || specs.cpuName,
    cpuPhysicalCores: snapshot.cpu?.physicalCores ?? specs.cpuPhysicalCores ?? null,
    cpuCores: snapshot.cpu?.logicalThreads ?? specs.cpuCores,
    cpuSpeedGhz:
      typeof snapshot.cpu?.clockSpeedGhz === 'number' && snapshot.cpu.clockSpeedGhz > 0
        ? Number(snapshot.cpu.clockSpeedGhz.toFixed(2))
        : specs.cpuSpeedGhz,
    gpuName: primaryGpu?.model || specs.gpuName,
    gpuVramGB: snapVramGB,
    allGpus:
      snapshot.gpus.length > 0
        ? snapshot.gpus.map((g) => g.model).filter((m): m is string => Boolean(m))
        : specs.allGpus,
    ramGB,
    ramAvailableGB,
    ramIsApprox: false,
    freeSpaceGB: liveFreeSpaceGB,
    totalSpaceGB: liveTotalSpaceGB,
    spaceDrive: liveSpaceDrive,
    physicalDisks: snapPhysical,
  };
}

export function loadSavedCustomSystemSpecs(): SystemHardwareSpecs | null {
  try {
    const raw = localStorage.getItem(CUSTOM_SPECS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SystemHardwareSpecs>;
    if (!parsed || typeof parsed !== 'object') return null;
    const osName = typeof parsed.osName === 'string' && parsed.osName ? parsed.osName : 'Unknown OS';
    return {
      source: 'custom',
      osName,
      osPlatform: typeof parsed.osPlatform === 'string' ? parsed.osPlatform : inferOsPlatformFromName(osName),
      osArch: typeof parsed.osArch === 'string' ? parsed.osArch : null,
      cpuName: typeof parsed.cpuName === 'string' && parsed.cpuName ? parsed.cpuName : 'Unknown CPU',
      cpuPhysicalCores:
        typeof parsed.cpuPhysicalCores === 'number' && parsed.cpuPhysicalCores > 0
          ? parsed.cpuPhysicalCores
          : null,
      cpuCores: typeof parsed.cpuCores === 'number' && parsed.cpuCores > 0 ? parsed.cpuCores : null,
      cpuSpeedGhz: typeof parsed.cpuSpeedGhz === 'number' && parsed.cpuSpeedGhz > 0 ? parsed.cpuSpeedGhz : null,
      gpuName: typeof parsed.gpuName === 'string' && parsed.gpuName ? parsed.gpuName : 'Unknown GPU',
      gpuVramGB: typeof parsed.gpuVramGB === 'number' && parsed.gpuVramGB > 0 ? parsed.gpuVramGB : null,
      ramGB: typeof parsed.ramGB === 'number' && parsed.ramGB > 0 ? parsed.ramGB : null,
      ramAvailableGB:
        typeof parsed.ramAvailableGB === 'number' && parsed.ramAvailableGB >= 0
          ? parsed.ramAvailableGB
          : null,
      ramIsApprox: false,
      freeSpaceGB: typeof parsed.freeSpaceGB === 'number' && parsed.freeSpaceGB >= 0 ? parsed.freeSpaceGB : null,
      totalSpaceGB: typeof parsed.totalSpaceGB === 'number' && parsed.totalSpaceGB > 0 ? parsed.totalSpaceGB : null,
      spaceDrive: typeof parsed.spaceDrive === 'string' && parsed.spaceDrive ? parsed.spaceDrive : null,
      diskDrives: Array.isArray(parsed.diskDrives) ? parsed.diskDrives : undefined,
      physicalDisks: Array.isArray(parsed.physicalDisks) ? parsed.physicalDisks : undefined,
      detectedAt: parsed.detectedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveCustomSystemSpecs(specs: SystemHardwareSpecs | null): void {
  try {
    if (!specs) {
      localStorage.removeItem(CUSTOM_SPECS_STORAGE_KEY);
    } else {
      localStorage.setItem(
        CUSTOM_SPECS_STORAGE_KEY,
        JSON.stringify({
          ...specs,
          source: 'custom',
          osPlatform: specs.osPlatform || inferOsPlatformFromName(specs.osName),
          ramIsApprox: false,
        })
      );
    }
  } catch {
    // ignore storage errors
  }
}

export async function detectAutoSystemSpecs(
  forceRefresh = false
): Promise<SystemHardwareSpecs> {
  const bridge = getDesktopSystemBridge();
  if (bridge) {
    try {
      const desktopSpecs = await bridge.getSpecs(forceRefresh);
      if (desktopSpecs) {
        return desktopSpecs;
      }
    } catch {
      // fall through cleanly to browser detection
    }
  }
  return detectBrowserSystemSpecs();
}
