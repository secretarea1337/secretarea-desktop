const os = require('node:os');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isRealUserMount } = require('./platformTelemetry.cjs');

function sanitizeText(val) {
  if (typeof val !== 'string') return null;
  const cleaned = val.replace(/\s+/g, ' ').trim();
  return cleaned || null;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toBoolOrNull(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1 ? true : val === 0 ? false : null;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'yes') return true;
    if (s === '0' || s === 'false' || s === 'no') return false;
  }
  return null;
}

function bytesToGB(bytes, decimals = 1) {
  const n = toFiniteNumber(bytes);
  if (n === null || n < 0) return null;
  if (n === 0) return 0;
  const val = n / (1024 ** 3);
  return decimals === 0 ? Math.max(1, Math.round(val)) : Number(val.toFixed(decimals));
}

function execFileRaw(cmd, args = [], timeoutMs = 4500) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        resolve(typeof stdout === 'string' ? stdout.trim() : '');
      }
    );
  });
}

// ============================================================================
// 1. Real Operating System & Architecture Metadata
// ============================================================================

function parseWindowsOsInfo({ caption, version, buildNumber, arch, displayVersion, releaseId } = {}) {
  const rawArch = sanitizeText(arch) || os.arch();
  const normalizedArch = /arm64|aarch64/i.test(rawArch)
    ? 'arm64'
    : /64/i.test(rawArch)
    ? 'x64'
    : /32|x86/i.test(rawArch)
    ? 'x86'
    : os.arch();

  const verStr = sanitizeText(version) || os.release() || '';
  const buildFromVer = verStr.split('.')[2] || '';
  const buildStr = sanitizeText(buildNumber !== undefined && buildNumber !== null ? String(buildNumber) : '') || buildFromVer;
  const buildNum = Number.parseInt(buildStr, 10);
  const majorParts = verStr.split('.').map((p) => Number.parseInt(p, 10));
  const majorNum = Number.isFinite(majorParts[0]) ? majorParts[0] : 10;

  let baseWindowsVersion = 'Windows';
  let majorVersion = null;
  if (majorNum >= 10 && Number.isFinite(buildNum) && buildNum >= 22000) {
    baseWindowsVersion = 'Windows 11';
    majorVersion = '11';
  } else if (majorNum >= 10) {
    baseWindowsVersion = 'Windows 10';
    majorVersion = '10';
  } else if (majorNum === 6 && majorParts[1] === 3) {
    baseWindowsVersion = 'Windows 8.1';
    majorVersion = '8.1';
  } else if (majorNum === 6 && majorParts[1] === 2) {
    baseWindowsVersion = 'Windows 8';
    majorVersion = '8';
  } else if (majorNum === 6 && majorParts[1] === 1) {
    baseWindowsVersion = 'Windows 7';
    majorVersion = '7';
  } else if (verStr) {
    baseWindowsVersion = `Windows ${verStr}`;
  }

  let edition = '';
  const cleanCaption = sanitizeText(caption);
  if (cleanCaption) {
    const stripped = cleanCaption
      .replace(/^Microsoft\s+/i, '')
      .replace(/^Windows\s+(?:10|11|8\.1|8|7)\s*/i, '')
      .trim();
    if (stripped) edition = stripped;
  }

  const releaseLabel = sanitizeText(displayVersion) || sanitizeText(releaseId);
  const labelParts = [baseWindowsVersion, edition, releaseLabel].filter(Boolean);
  const osName = `${labelParts.join(' ')} (${normalizedArch})`;

  return {
    osName,
    osPlatform: 'win32',
    osDistro: baseWindowsVersion,
    osEdition: edition || null,
    osVersion: majorVersion || verStr || null,
    osBuild: buildStr || null,
    osRelease: releaseLabel || null,
    osArch: normalizedArch,
  };
}

function parseLinuxOsRelease(rawOsRelease, kernelRelease = os.release(), arch = os.arch()) {
  const fields = {};
  if (typeof rawOsRelease === 'string') {
    for (const line of rawOsRelease.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (!m) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      fields[m[1]] = val;
    }
  }

  const pretty = sanitizeText(fields.PRETTY_NAME);
  const name = sanitizeText(fields.NAME) || 'Linux';
  const versionId = sanitizeText(fields.VERSION_ID) || sanitizeText(fields.VERSION) || null;
  const displayBase = pretty || [name, versionId].filter(Boolean).join(' ');
  const normArch = sanitizeText(arch) || 'x64';
  const kernel = sanitizeText(kernelRelease) || null;

  return {
    osName: `${displayBase} (${normArch})`,
    osPlatform: 'linux',
    osDistro: name,
    osEdition: sanitizeText(fields.VARIANT) || null,
    osVersion: versionId,
    osBuild: kernel,
    osRelease: sanitizeText(fields.VERSION_CODENAME) || null,
    osArch: normArch,
  };
}

function parseMacOsInfo({ productName, productVersion, buildVersion, arch } = {}) {
  const name = sanitizeText(productName) || 'macOS';
  const ver = sanitizeText(productVersion) || null;
  const build = sanitizeText(buildVersion) || null;
  const normArch = sanitizeText(arch) || os.arch();
  const base = [name, ver].filter(Boolean).join(' ');
  return {
    osName: `${base} (${normArch})`,
    osPlatform: 'darwin',
    osDistro: name,
    osEdition: normArch === 'arm64' ? 'Apple Silicon' : 'Intel',
    osVersion: ver,
    osBuild: build,
    osRelease: null,
    osArch: normArch,
  };
}

async function detectOsMetadata(winPsRunner = null) {
  const platform = process.platform;
  if (platform === 'win32') {
    const script = [
      '$ErrorActionPreference = "SilentlyContinue";',
      '$os = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1 Caption,Version,BuildNumber,OSArchitecture;',
      '$reg = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion" | Select-Object DisplayVersion,ReleaseId,CurrentBuild,UBR;',
      '@{ Caption = $os.Caption; Version = $os.Version; BuildNumber = $os.BuildNumber; OSArchitecture = $os.OSArchitecture; DisplayVersion = $reg.DisplayVersion; ReleaseId = $reg.ReleaseId } | ConvertTo-Json -Compress',
    ].join(' ');
    const raw =
      (winPsRunner ? await winPsRunner(script, 4500).catch(() => null) : null) ||
      (await execFileRaw(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        4500
      ));
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return parseWindowsOsInfo({
          caption: parsed?.Caption,
          version: parsed?.Version,
          buildNumber: parsed?.BuildNumber,
          arch: parsed?.OSArchitecture,
          displayVersion: parsed?.DisplayVersion,
          releaseId: parsed?.ReleaseId,
        });
      } catch {
        // fallback below
      }
    }
    return parseWindowsOsInfo({ version: os.release(), arch: os.arch() });
  }

  if (platform === 'darwin') {
    const [productName, productVersion, buildVersion] = await Promise.all([
      execFileRaw('sw_vers', ['-productName'], 2000),
      execFileRaw('sw_vers', ['-productVersion'], 2000),
      execFileRaw('sw_vers', ['-buildVersion'], 2000),
    ]);
    return parseMacOsInfo({ productName, productVersion, buildVersion, arch: os.arch() });
  }

  if (platform === 'linux') {
    let rawRelease = '';
    try {
      rawRelease = await fsp.readFile('/etc/os-release', 'utf8');
    } catch {
      try {
        rawRelease = await fsp.readFile('/usr/lib/os-release', 'utf8');
      } catch {
        rawRelease = '';
      }
    }
    return parseLinuxOsRelease(rawRelease, os.release(), os.arch());
  }

  return {
    osName: `${os.type()} ${os.release()} (${os.arch()})`,
    osPlatform: platform,
    osDistro: os.type(),
    osEdition: null,
    osVersion: os.release(),
    osBuild: null,
    osRelease: null,
    osArch: os.arch(),
  };
}

// ============================================================================
// 2. 64-bit Windows / Linux GPU VRAM Resolution
// ============================================================================

function resolveGpuVramBytes({ wmiAdapterRam, regQwMemorySize, dxDedicatedBytes, nvidiaSmiMB } = {}) {
  const MAX_SANE_VRAM = 512 * 1024 * 1024 * 1024; // 512 GB sanity upper bound
  const smiMB = toFiniteNumber(nvidiaSmiMB);
  if (smiMB !== null && smiMB > 0) {
    const b = Math.round(smiMB * 1024 * 1024);
    if (b <= MAX_SANE_VRAM) return b;
  }

  const dxBytes = toFiniteNumber(dxDedicatedBytes);
  if (dxBytes !== null && dxBytes > 0 && dxBytes <= MAX_SANE_VRAM) {
    return Math.round(dxBytes);
  }

  const regBytes = toFiniteNumber(regQwMemorySize);
  if (regBytes !== null && regBytes > 0 && regBytes <= MAX_SANE_VRAM) {
    return Math.round(regBytes);
  }

  const wmiBytes = toFiniteNumber(wmiAdapterRam);
  if (wmiBytes !== null && wmiBytes > 0 && wmiBytes <= MAX_SANE_VRAM) {
    return Math.round(wmiBytes);
  }

  return null;
}

function normalizeGpuNameKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\(r\)|\(tm\)|nvidia|amd|intel|corporation|laptop gpu/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mergeWindowsGpuVram({ wmiGpus = [], regAdapters = [], dxAdapters = [], smiGpus = [] } = {}) {
  const list = Array.isArray(wmiGpus) ? wmiGpus : wmiGpus ? [wmiGpus] : [];
  const regs = Array.isArray(regAdapters) ? regAdapters : regAdapters ? [regAdapters] : [];
  const dxs = Array.isArray(dxAdapters) ? dxAdapters : dxAdapters ? [dxAdapters] : [];
  const smis = Array.isArray(smiGpus) ? smiGpus : smiGpus ? [smiGpus] : [];

  return list
    .map((ctrl) => {
      const name = sanitizeText(ctrl?.Name || ctrl?.name);
      if (!name) return null;
      const pnp = sanitizeText(ctrl?.PNPDeviceID || ctrl?.pnpDeviceId) || '';
      const nameKey = normalizeGpuNameKey(name);

      const regMatch =
        regs.find((r) => {
          const rMatchId = sanitizeText(r?.MatchingDeviceId);
          if (rMatchId && pnp && pnp.toLowerCase().includes(rMatchId.toLowerCase())) return true;
          const rDesc = normalizeGpuNameKey(r?.DriverDesc);
          return rDesc && nameKey && (rDesc === nameKey || rDesc.includes(nameKey) || nameKey.includes(rDesc));
        }) || null;

      const dxMatch =
        dxs.find((d) => {
          const dDesc = normalizeGpuNameKey(d?.Description);
          return dDesc && nameKey && (dDesc === nameKey || dDesc.includes(nameKey) || nameKey.includes(dDesc));
        }) || null;

      const smiMatch =
        smis.find((s) => {
          const sKey = normalizeGpuNameKey(s?.model || s?.name);
          return sKey && nameKey && (sKey === nameKey || sKey.includes(nameKey) || nameKey.includes(sKey));
        }) || null;

      const vramBytes = resolveGpuVramBytes({
        wmiAdapterRam: ctrl?.AdapterRAM,
        regQwMemorySize: regMatch?.QwMemorySize ?? regMatch?.MemorySize,
        dxDedicatedBytes: dxMatch?.DedicatedVideoMemory ?? (dxMatch?.DedicatedMB ? dxMatch.DedicatedMB * 1024 * 1024 : null),
        nvidiaSmiMB: smiMatch?.vramTotalMB ?? smiMatch?.memoryTotalMB,
      });

      return {
        name,
        pnpDeviceId: pnp || null,
        vramBytes,
        vramGB: vramBytes !== null ? Number((vramBytes / (1024 ** 3)).toFixed(1)) : null,
      };
    })
    .filter(Boolean);
}

// ============================================================================
// 3. Drive Type Classification & Physical Disk vs Partition Correlation
// ============================================================================

function classifyPhysicalDriveType({
  busType = '',
  mediaType = '',
  interfaceType = '',
  model = '',
  device = '',
  rotational = null,
} = {}) {
  const bus = String(busType || '').trim().toUpperCase();
  const media = String(mediaType || '').trim().toUpperCase();
  const iface = String(interfaceType || '').trim().toUpperCase();
  const modelU = String(model || '').trim().toUpperCase();
  const devU = String(device || '').trim().toUpperCase();

  if (
    bus === 'NVME' ||
    iface.includes('NVME') ||
    devU.includes('NVME') ||
    modelU.includes('NVME')
  ) {
    return 'NVMe SSD';
  }

  if (
    bus === 'MMC' ||
    devU.includes('MMCBLK') ||
    modelU.includes('EMMC')
  ) {
    return 'eMMC';
  }

  if (bus === 'SD' || modelU.includes('SDXC') || modelU.includes('SD CARD')) {
    return 'SD Card';
  }

  const isRotationalZero = rotational === false || rotational === 0;
  const isRotationalOne = rotational === true || rotational === 1;

  if (
    media.includes('SSD') ||
    media.includes('SOLID STATE') ||
    isRotationalZero ||
    modelU.includes(' SSD') ||
    modelU.endsWith('SSD')
  ) {
    if (bus === 'SATA' || bus === 'ATA' || iface.includes('SATA') || iface.includes('AHCI')) {
      return 'SATA SSD';
    }
    if (bus === 'USB' || iface.includes('USB')) {
      return 'SSD';
    }
    if (bus === 'PCI' || bus === 'PCIE' || bus === 'APPLE' || bus === 'FABRIC') {
      return 'NVMe SSD';
    }
    return 'SSD';
  }

  if (
    media.includes('HDD') ||
    media.includes('HARD DISK') ||
    media.includes('FIXED') ||
    isRotationalOne ||
    /\b(BARRACUDA|IRONWOLF|CAVIAR|WD\s?\d+EZ|ST\d{4,}DM)\b/i.test(modelU)
  ) {
    // Only treat generic FIXED/HARD DISK as HDD when not explicitly SSD/NVMe
    if (!media.includes('SSD') && !modelU.includes('SSD')) {
      return 'HDD';
    }
  }

  if (bus === 'USB' && media.includes('REMOVABLE')) {
    return 'USB Flash';
  }

  return 'Unknown';
}

function detectIsExternalDrive({ busType = '', mediaType = '', interfaceType = '', removable = null, hotplug = null, winDriveType = null } = {}) {
  const bus = String(busType || '').trim().toUpperCase();
  const media = String(mediaType || '').trim().toUpperCase();
  const iface = String(interfaceType || '').trim().toUpperCase();

  if (bus === 'USB' || bus === '1394' || bus === 'IEEE 1394' || bus === 'SD' || iface.includes('USB')) {
    return true;
  }
  if (media.includes('EXTERNAL') || media.includes('REMOVABLE')) {
    return true;
  }
  if (winDriveType !== null && Number(winDriveType) === 2) {
    return true;
  }
  if (toBoolOrNull(removable) === true || toBoolOrNull(hotplug) === true) {
    return true;
  }
  if (
    bus === 'NVME' ||
    bus === 'SATA' ||
    bus === 'ATA' ||
    bus === 'RAID' ||
    bus === 'SAS' ||
    bus === 'PCI' ||
    bus === 'PCIE' ||
    bus === 'VIRTIO' ||
    bus === 'SCSI' ||
    iface.includes('NVME') ||
    iface.includes('SATA')
  ) {
    return false;
  }
  if (toBoolOrNull(removable) === false && toBoolOrNull(hotplug) === false) {
    return false;
  }
  return null;
}

function correlateWindowsStorage({ physicalDisks = [], diskDrives = [], partitions = [], logicalDisks = [] } = {}) {
  const physArr = Array.isArray(physicalDisks) ? physicalDisks : physicalDisks ? [physicalDisks] : [];
  const win32DiskArr = Array.isArray(diskDrives) ? diskDrives : diskDrives ? [diskDrives] : [];
  const partArr = Array.isArray(partitions) ? partitions : partitions ? [partitions] : [];
  const logArr = Array.isArray(logicalDisks) ? logicalDisks : logicalDisks ? [logicalDisks] : [];

  const physMap = new Map();

  for (const pd of physArr) {
    const devNum = pd?.DeviceId !== undefined && pd?.DeviceId !== null ? String(pd.DeviceId).trim() : null;
    if (!devNum) continue;
    const diskId = `disk-${devNum}`;
    const model = sanitizeText(pd?.FriendlyName) || sanitizeText(pd?.Model) || `Physical Drive ${devNum}`;
    const bus = sanitizeText(pd?.BusType) || null;
    const media = sanitizeText(pd?.MediaType) || null;
    const totalBytes = toFiniteNumber(pd?.Size);
    const matchingWmi = win32DiskArr.find((w) => String(w?.Index ?? '') === devNum) || null;
    const interfaceType = bus || sanitizeText(matchingWmi?.InterfaceType) || null;
    const driveType = classifyPhysicalDriveType({
      busType: interfaceType || '',
      mediaType: media || matchingWmi?.MediaType || '',
      interfaceType: matchingWmi?.InterfaceType || '',
      model,
    });
    const isExternal = detectIsExternalDrive({
      busType: interfaceType || '',
      mediaType: media || matchingWmi?.MediaType || '',
      interfaceType: matchingWmi?.InterfaceType || '',
    });

    physMap.set(devNum, {
      id: diskId,
      diskNumber: devNum,
      device: matchingWmi?.DeviceID ? String(matchingWmi.DeviceID) : `\\\\.\\PHYSICALDRIVE${devNum}`,
      model,
      driveType,
      interfaceType,
      isExternal,
      totalBytes: totalBytes && totalBytes > 0 ? totalBytes : toFiniteNumber(matchingWmi?.Size),
      totalGB: bytesToGB(totalBytes && totalBytes > 0 ? totalBytes : toFiniteNumber(matchingWmi?.Size), 0),
      partitionIds: [],
      partitionCount: 0,
      temperatureCelsius: null,
    });
  }

  // Fallback to Win32_DiskDrive if Get-PhysicalDisk returned nothing
  if (physMap.size === 0) {
    for (const w of win32DiskArr) {
      const devNum = w?.Index !== undefined && w?.Index !== null ? String(w.Index).trim() : null;
      if (!devNum) continue;
      const diskId = `disk-${devNum}`;
      const model = sanitizeText(w?.Model) || sanitizeText(w?.Caption) || `Physical Drive ${devNum}`;
      const interfaceType = sanitizeText(w?.InterfaceType) || null;
      const media = sanitizeText(w?.MediaType) || '';
      const totalBytes = toFiniteNumber(w?.Size);
      const driveType = classifyPhysicalDriveType({
        busType: interfaceType || '',
        mediaType: media,
        interfaceType: interfaceType || '',
        model,
        device: w?.PNPDeviceID || '',
      });
      const isExternal = detectIsExternalDrive({
        busType: interfaceType || '',
        mediaType: media,
        interfaceType: interfaceType || '',
      });
      physMap.set(devNum, {
        id: diskId,
        diskNumber: devNum,
        device: sanitizeText(w?.DeviceID) || `\\\\.\\PHYSICALDRIVE${devNum}`,
        model,
        driveType,
        interfaceType,
        isExternal,
        totalBytes: totalBytes && totalBytes > 0 ? totalBytes : null,
        totalGB: bytesToGB(totalBytes, 0),
        partitionIds: [],
        partitionCount: 0,
        temperatureCelsius: null,
      });
    }
  }

  const letterToDiskNum = new Map();
  for (const p of partArr) {
    const rawLetter = p?.DriveLetter ? String(p.DriveLetter).trim().replace(/[:\\]+$/, '').toUpperCase() : '';
    const diskNum = p?.DiskNumber !== undefined && p?.DiskNumber !== null ? String(p.DiskNumber).trim() : null;
    if (rawLetter && diskNum) {
      letterToDiskNum.set(`${rawLetter}:`, diskNum);
    }
  }

  const partitionItems = [];
  for (const ld of logArr) {
    const rawDev = sanitizeText(ld?.DeviceID);
    if (!rawDev) continue;
    const driveTypeNum = toFiniteNumber(ld?.DriveType);
    // DriveType: 2=Removable, 3=Local Fixed, 4=Network (exclude optical=5, ramdisk=6, network=4 if virtual unless requested)
    if (driveTypeNum === 5 || driveTypeNum === 6 || driveTypeNum === 4) continue;
    const letter = rawDev.replace(/[\\]+$/, '').toUpperCase();
    const mount = `${letter}\\`;
    const totalBytes = toFiniteNumber(ld?.Size);
    const freeBytes = toFiniteNumber(ld?.FreeSpace);
    if (totalBytes === null || totalBytes <= 0) continue;
    const usedBytes = freeBytes !== null ? Math.max(0, totalBytes - freeBytes) : null;
    const usagePercent = usedBytes !== null ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : null;

    const diskNum = letterToDiskNum.get(letter) || null;
    const phys = diskNum ? physMap.get(diskNum) || null : null;
    if (phys && !phys.partitionIds.includes(letter)) {
      phys.partitionIds.push(letter);
      phys.partitionCount = phys.partitionIds.length;
    }
    const isExt =
      phys?.isExternal !== null && phys?.isExternal !== undefined
        ? phys.isExternal
        : driveTypeNum === 2
        ? true
        : null;

    partitionItems.push({
      id: letter,
      label: letter,
      mount,
      volumeLabel: sanitizeText(ld?.VolumeName),
      fileSystem: sanitizeText(ld?.FileSystem) || null,
      physicalDiskId: phys?.id || null,
      physicalDiskNumber: diskNum,
      physicalDiskModel: phys?.model || null,
      driveType: phys?.driveType || (driveTypeNum === 2 ? 'USB Flash' : 'Unknown'),
      isExternal: isExt,
      totalBytes,
      usedBytes,
      freeBytes,
      totalSpaceGB: bytesToGB(totalBytes, 0),
      usedSpaceGB: bytesToGB(usedBytes, 1),
      freeSpaceGB: bytesToGB(freeBytes, 1),
      usagePercent,
      isDownloadDrive: false,
    });
  }

  const physicalList = Array.from(physMap.values())
    .filter((d) => !d.totalBytes || d.totalBytes > 0)
    .sort((a, b) => Number(a.diskNumber || 0) - Number(b.diskNumber || 0));

  partitionItems.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  return {
    physicalDisks: physicalList,
    partitions: partitionItems,
  };
}

function parseLinuxLsblkStorage(lsblkJsonRaw, fsSizeList = []) {
  let blockdevices = [];
  if (typeof lsblkJsonRaw === 'string' && lsblkJsonRaw.trim()) {
    try {
      const parsed = JSON.parse(lsblkJsonRaw);
      blockdevices = Array.isArray(parsed?.blockdevices) ? parsed.blockdevices : [];
    } catch {
      blockdevices = [];
    }
  } else if (lsblkJsonRaw && Array.isArray(lsblkJsonRaw.blockdevices)) {
    blockdevices = lsblkJsonRaw.blockdevices;
  }

  const physMap = new Map();
  const mountToPhys = new Map();
  const devToPhys = new Map();

  const walkNode = (node, rootPhys) => {
    if (!node || typeof node !== 'object') return;
    const type = String(node.type || '').toLowerCase();
    const name = sanitizeText(node.name) || '';
    const kname = sanitizeText(node.kname) || name;
    if (/^(loop|ram|zram|sr\d|fd\d)/i.test(name)) return;

    let currentRoot = rootPhys;
    if (type === 'disk' && !currentRoot) {
      const sizeBytes = toFiniteNumber(node.size);
      if (sizeBytes !== null && sizeBytes <= 0) return;
      const model = sanitizeText(node.model) || `Disk ${name}`;
      const tran = sanitizeText(node.tran) || null;
      const rota = toBoolOrNull(node.rota);
      const rm = toBoolOrNull(node.rm);
      const hotplug = toBoolOrNull(node.hotplug);
      const driveType = classifyPhysicalDriveType({
        busType: tran || '',
        rotational: rota,
        model,
        device: `/dev/${name}`,
      });
      const isExternal = detectIsExternalDrive({
        busType: tran || '',
        removable: rm,
        hotplug,
      });

      currentRoot = {
        id: name,
        device: `/dev/${name}`,
        model,
        driveType,
        interfaceType: tran ? tran.toUpperCase() : name.startsWith('nvme') ? 'NVMe' : null,
        isExternal,
        totalBytes: sizeBytes,
        totalGB: bytesToGB(sizeBytes, 0),
        partitionIds: [],
        partitionCount: 0,
        temperatureCelsius: null,
      };
      physMap.set(name, currentRoot);
    }

    if (currentRoot) {
      if (name) {
        devToPhys.set(`/dev/${name}`, currentRoot);
        devToPhys.set(name, currentRoot);
      }
      if (kname) {
        devToPhys.set(`/dev/${kname}`, currentRoot);
        devToPhys.set(kname, currentRoot);
      }
      const mp = sanitizeText(node.mountpoint);
      if (mp && isRealUserMount({ mount: mp, type: node.fstype || '', size: node.size || 0 }, 'linux')) {
        mountToPhys.set(mp, {
          phys: currentRoot,
          fileSystem: sanitizeText(node.fstype) || null,
          volumeLabel: sanitizeText(node.label) || null,
        });
      }
      if (Array.isArray(node.mountpoints)) {
        for (const m of node.mountpoints) {
          const cleanM = sanitizeText(m);
          if (cleanM && isRealUserMount({ mount: cleanM, type: node.fstype || '', size: node.size || 0 }, 'linux')) {
            mountToPhys.set(cleanM, {
              phys: currentRoot,
              fileSystem: sanitizeText(node.fstype) || null,
              volumeLabel: sanitizeText(node.label) || null,
            });
          }
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        walkNode(child, currentRoot);
      }
    }
  };

  for (const root of blockdevices) {
    walkNode(root, null);
  }

  const partitions = [];
  const seenMounts = new Set();
  for (const vol of Array.isArray(fsSizeList) ? fsSizeList : []) {
    if (!isRealUserMount(vol, 'linux')) continue;
    const mount = sanitizeText(vol?.mount);
    if (!mount || seenMounts.has(mount)) continue;
    const totalBytes = toFiniteNumber(vol?.size);
    if (totalBytes === null || totalBytes <= 0) continue;
    seenMounts.add(mount);

    const usedBytes = toFiniteNumber(vol?.used);
    const freeBytes =
      toFiniteNumber(vol?.available) ??
      (usedBytes !== null ? Math.max(0, totalBytes - usedBytes) : null);
    const usagePercent =
      usedBytes !== null ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : toFiniteNumber(vol?.use);

    const fsDev = sanitizeText(vol?.fs);
    const matched =
      mountToPhys.get(mount) ||
      (fsDev && devToPhys.get(fsDev)
        ? { phys: devToPhys.get(fsDev), fileSystem: sanitizeText(vol?.type), volumeLabel: null }
        : null);
    const phys = matched?.phys || null;
    if (phys && !phys.partitionIds.includes(mount)) {
      phys.partitionIds.push(mount);
      phys.partitionCount = phys.partitionIds.length;
    }

    partitions.push({
      id: mount,
      label: mount,
      mount,
      volumeLabel: matched?.volumeLabel || null,
      fileSystem: matched?.fileSystem || sanitizeText(vol?.type) || null,
      physicalDiskId: phys?.id || null,
      physicalDiskModel: phys?.model || null,
      driveType: phys?.driveType || 'Unknown',
      isExternal: phys?.isExternal ?? null,
      totalBytes,
      usedBytes,
      freeBytes,
      totalSpaceGB: bytesToGB(totalBytes, 0),
      usedSpaceGB: bytesToGB(usedBytes, 1),
      freeSpaceGB: bytesToGB(freeBytes, 1),
      usagePercent,
      isDownloadDrive: false,
    });
  }

  partitions.sort((a, b) => {
    if (a.mount === '/' && b.mount !== '/') return -1;
    if (b.mount === '/' && a.mount !== '/') return 1;
    return a.mount.localeCompare(b.mount);
  });

  return {
    physicalDisks: Array.from(physMap.values()),
    partitions,
  };
}

function parseMacDiskLayoutStorage(diskLayout = [], fsSizeList = [], diskutilText = '') {
  const layoutArr = Array.isArray(diskLayout) ? diskLayout : [];
  const physMap = new Map();

  // Parse diskutil list flags like "/dev/disk0 (internal, physical):" vs "(synthesized):"
  const diskFlags = new Map();
  if (typeof diskutilText === 'string' && diskutilText.trim()) {
    const headerRegex = /^\/dev\/(disk\d+)\s*\(([^)]+)\):/gm;
    let match;
    while ((match = headerRegex.exec(diskutilText)) !== null) {
      const devName = match[1];
      const flagsStr = match[2].toLowerCase();
      diskFlags.set(devName, {
        isSynthesized: flagsStr.includes('synthesized') || flagsStr.includes('virtual') || flagsStr.includes('disk image'),
        isExternal: flagsStr.includes('external') ? true : flagsStr.includes('internal') ? false : null,
      });
    }
  }

  layoutArr.forEach((d, idx) => {
    const rawDev = sanitizeText(d?.device) || `disk${idx}`;
    const shortDev = rawDev.replace(/^\/dev\//, '');
    const flags = diskFlags.get(shortDev);
    if (flags?.isSynthesized) return;
    if (/virtual|synthesized|disk image/i.test(`${d?.name || ''} ${d?.type || ''}`)) return;

    const totalBytes = toFiniteNumber(d?.size);
    if (totalBytes !== null && totalBytes <= 0) return;

    const model = sanitizeText(d?.name) || `Drive ${shortDev}`;
    const iface = sanitizeText(d?.interfaceType) || null;
    const driveType = classifyPhysicalDriveType({
      busType: iface || '',
      mediaType: d?.type || '',
      interfaceType: iface || '',
      model,
      device: rawDev,
    });
    const isExternal =
      flags?.isExternal !== undefined && flags?.isExternal !== null
        ? flags.isExternal
        : detectIsExternalDrive({ interfaceType: iface || '', mediaType: d?.type || '' });

    physMap.set(shortDev, {
      id: shortDev,
      device: rawDev.startsWith('/dev/') ? rawDev : `/dev/${rawDev}`,
      model,
      driveType,
      interfaceType: iface,
      isExternal,
      totalBytes,
      totalGB: bytesToGB(totalBytes, 0),
      partitionIds: [],
      partitionCount: 0,
      temperatureCelsius: toFiniteNumber(d?.temperature),
    });
  });

  const physList = Array.from(physMap.values());
  const partitions = [];
  const seenMounts = new Set();

  for (const vol of Array.isArray(fsSizeList) ? fsSizeList : []) {
    if (!isRealUserMount(vol, 'darwin')) continue;
    const mount = sanitizeText(vol?.mount);
    if (!mount || seenMounts.has(mount)) continue;
    const totalBytes = toFiniteNumber(vol?.size);
    if (totalBytes === null || totalBytes <= 0) continue;
    seenMounts.add(mount);

    const usedBytes = toFiniteNumber(vol?.used);
    const freeBytes =
      toFiniteNumber(vol?.available) ??
      (usedBytes !== null ? Math.max(0, totalBytes - usedBytes) : null);
    const usagePercent =
      usedBytes !== null ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : toFiniteNumber(vol?.use);

    const isExternalMount = mount.startsWith('/Volumes/');
    let phys = null;
    if (physList.length === 1) {
      phys = physList[0];
    } else if (!isExternalMount) {
      phys = physList.find((p) => p.isExternal === false) || physList[0] || null;
    } else {
      phys = physList.find((p) => p.isExternal === true) || null;
    }
    if (phys && !phys.partitionIds.includes(mount)) {
      phys.partitionIds.push(mount);
      phys.partitionCount = phys.partitionIds.length;
    }

    partitions.push({
      id: mount,
      label: mount,
      mount,
      volumeLabel: mount === '/' ? 'Macintosh HD' : path.basename(mount),
      fileSystem: sanitizeText(vol?.type) || null,
      physicalDiskId: phys?.id || null,
      physicalDiskModel: phys?.model || null,
      driveType: phys?.driveType || 'Unknown',
      isExternal: isExternalMount ? true : phys?.isExternal ?? false,
      totalBytes,
      usedBytes,
      freeBytes,
      totalSpaceGB: bytesToGB(totalBytes, 0),
      usedSpaceGB: bytesToGB(usedBytes, 1),
      freeSpaceGB: bytesToGB(freeBytes, 1),
      usagePercent,
      isDownloadDrive: false,
    });
  }

  return {
    physicalDisks: physList,
    partitions,
  };
}

async function detectStorageInventory({ siLib = null, winPsRunner = null, fsSizeList = null } = {}) {
  const platform = process.platform;
  const effectiveFs =
    Array.isArray(fsSizeList)
      ? fsSizeList
      : siLib && typeof siLib.fsSize === 'function'
      ? await siLib.fsSize().catch(() => [])
      : [];

  if (platform === 'win32') {
    const script = [
      '$ErrorActionPreference = "SilentlyContinue";',
      '$pd = @(Get-PhysicalDisk | Select-Object DeviceId,FriendlyName,MediaType,BusType,Size,Model);',
      '$dd = @(Get-CimInstance Win32_DiskDrive | Select-Object Index,DeviceID,Model,Caption,InterfaceType,MediaType,Size,PNPDeviceID);',
      '$pt = @(Get-Partition | Where-Object { $_.DriveLetter } | Select-Object DiskNumber,DriveLetter,Size);',
      '$ld = @(Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,FileSystem,Size,FreeSpace,DriveType);',
      '@{ physicalDisks = $pd; diskDrives = $dd; partitions = $pt; logicalDisks = $ld } | ConvertTo-Json -Depth 4 -Compress',
    ].join(' ');
    const raw =
      (winPsRunner ? await winPsRunner(script, 5500).catch(() => null) : null) ||
      (await execFileRaw(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        5500
      ));
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return correlateWindowsStorage(parsed);
      } catch {
        // fallback below
      }
    }
    const diskLayout = siLib && typeof siLib.diskLayout === 'function' ? await siLib.diskLayout().catch(() => []) : [];
    return correlateWindowsStorage({
      diskDrives: (diskLayout || []).map((d, idx) => ({
        Index: idx,
        Model: d?.name,
        InterfaceType: d?.interfaceType,
        MediaType: d?.type,
        Size: d?.size,
      })),
      logicalDisks: effectiveFs.map((v) => ({
        DeviceID: String(v?.mount || v?.fs || '').replace(/[\\]+$/, ''),
        FileSystem: v?.type,
        Size: v?.size,
        FreeSpace: v?.available ?? (v?.size && v?.used ? Math.max(0, v.size - v.used) : null),
        DriveType: 3,
      })),
    });
  }

  if (platform === 'linux') {
    const lsblkRaw = await execFileRaw(
      'lsblk',
      ['-J', '-b', '-o', 'NAME,KNAME,PKNAME,TYPE,SIZE,MODEL,TRAN,ROTA,RM,HOTPLUG,MOUNTPOINT,FSTYPE,LABEL'],
      3500
    );
    return parseLinuxLsblkStorage(lsblkRaw, effectiveFs);
  }

  if (platform === 'darwin') {
    const [diskLayout, diskutilText] = await Promise.all([
      siLib && typeof siLib.diskLayout === 'function' ? siLib.diskLayout().catch(() => []) : Promise.resolve([]),
      execFileRaw('diskutil', ['list'], 3500),
    ]);
    return parseMacDiskLayoutStorage(diskLayout, effectiveFs, diskutilText || '');
  }

  return { physicalDisks: [], partitions: [] };
}

module.exports = {
  parseWindowsOsInfo,
  parseLinuxOsRelease,
  parseMacOsInfo,
  detectOsMetadata,
  resolveGpuVramBytes,
  mergeWindowsGpuVram,
  classifyPhysicalDriveType,
  detectIsExternalDrive,
  correlateWindowsStorage,
  parseLinuxLsblkStorage,
  parseMacDiskLayoutStorage,
  detectStorageInventory,
};
