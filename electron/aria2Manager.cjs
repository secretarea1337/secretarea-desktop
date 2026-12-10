const fs = require('fs');
const os = require('os');
const path = require('path');
const netTcp = require('net');
const http = require('http');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const zlib = require('zlib');
let electronApi = {};
try {
  electronApi = require('electron');
} catch {
  electronApi = {};
}
const { app, net, shell } = electronApi;

const MAX_ZIP_ENTRY_BYTES = 250 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 4096;

function findZipEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - (22 + 65535));
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  return -1;
}

function getSafeZipEntryPath(rawName, resolvedDestRoot) {
  if (typeof rawName !== 'string' || !rawName || rawName.includes('\0')) {
    return null;
  }
  const normalized = rawName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return null;
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || seg === '.')) {
    return null;
  }
  const targetPath = path.resolve(resolvedDestRoot, ...segments);
  const rootPrefix = resolvedDestRoot.endsWith(path.sep)
    ? resolvedDestRoot
    : resolvedDestRoot + path.sep;
  if (targetPath !== resolvedDestRoot && !targetPath.startsWith(rootPrefix)) {
    return null;
  }
  return { targetPath, isDirectory: normalized.endsWith('/') };
}

async function extractZipArchiveSafely(zipPath, destDir, fsOverride = fs) {
  const zipBuf = await fsOverride.promises.readFile(zipPath);
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    throw new Error('Downloaded file is not a valid ZIP archive.');
  }
  const eocdOffset = findZipEocdOffset(zipBuf);
  if (eocdOffset < 0) {
    throw new Error('ZIP End-of-Central-Directory record was not found.');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error('ZIP archive exceeds maximum entry count.');
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('ZIP central directory bounds are corrupted.');
  }

  const resolvedDestRoot = path.resolve(destDir);
  await fsOverride.promises.mkdir(resolvedDestRoot, { recursive: true });

  let cursor = centralDirOffset;
  let totalExtractedBytes = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > centralDirOffset + centralDirSize) {
      throw new Error('Truncated ZIP central directory header.');
    }
    if (zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory signature.');
    }

    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuf.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const headerEnd = cursor + 46 + fileNameLen + extraLen + commentLen;
    if (headerEnd > centralDirOffset + centralDirSize) {
      throw new Error('Corrupted ZIP entry metadata bounds.');
    }

    const entryName = zipBuf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8');
    cursor = headerEnd;

    // Ignore symlinks stored via POSIX mode bits (S_IFLNK = 0o120000)
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      continue;
    }

    const safeEntry = getSafeZipEntryPath(entryName, resolvedDestRoot);
    if (!safeEntry) {
      // Strictly skip Zip-Slip traversal or absolute-path entries
      continue;
    }
    const { targetPath, isDirectory } = safeEntry;
    if (isDirectory) {
      await fsOverride.promises.mkdir(targetPath, { recursive: true });
      continue;
    }

    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES || totalExtractedBytes + uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error('ZIP archive uncompressed size exceeds safety limit.');
    }

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for ${entryName}`);
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuf.length) {
      throw new Error(`Truncated compressed payload for ${entryName}`);
    }

    const compressedSlice = zipBuf.subarray(dataStart, dataEnd);
    let extractedData;
    if (compressionMethod === 0) {
      extractedData = compressedSlice;
    } else if (compressionMethod === 8) {
      extractedData = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${entryName}`);
    }

    if (extractedData.length !== uncompressedSize) {
      throw new Error(`ZIP size mismatch for ${entryName}`);
    }
    totalExtractedBytes += extractedData.length;

    await fsOverride.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fsOverride.promises.writeFile(targetPath, extractedData);
  }
}

const GITHUB_ARIA2_API_LATEST = 'https://api.github.com/repos/aria2/aria2/releases/latest';
const OFFICIAL_ARIA2_RELEASES_URL = 'https://github.com/aria2/aria2/releases/latest';
const OFFICIAL_ARIA2_DOCS_URL = 'https://aria2.github.io/';
const ARIA2_LICENSE_ID = 'GPL-2.0-or-later';
const MIN_ARIA2_BIN_BYTES = 256 * 1024;
const AUTO_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;

const ALLOWED_ARIA2_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'github-releases.githubusercontent.com',
]);

function isAllowedAria2Url(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_ARIA2_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeVersionString(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^v/i, '')
    .replace(/^release-/i, '');
  const match = cleaned.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/);
  return match ? match[1] : null;
}

function parseAria2CliVersion(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const match = stdout.match(/aria2\s+version\s+([0-9]+\.[0-9]+\.[0-9]+(?:\.[0-9]+)?)/i);
  if (match) return normalizeVersionString(match[1]);
  return normalizeVersionString(stdout.split(/\r?\n/)[0] || '');
}

function compareSemver(a, b) {
  const va = String(a || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const vb = String(b || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(va.length, vb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const na = va[i] || 0;
    const nb = vb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function parseDigestString(rawDigest) {
  if (typeof rawDigest !== 'string') return null;
  const match = rawDigest.trim().match(/^sha256:([a-fA-F0-9]{64})$/);
  return match ? match[1].toLowerCase() : null;
}

function parseSha256ForFile(checksumText, fileName) {
  if (typeof checksumText !== 'string' || !checksumText.trim() || !fileName) return null;
  const lowerTarget = String(fileName).toLowerCase();
  const baseTarget = path.basename(lowerTarget);
  const lines = checksumText.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const stdMatch = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (stdMatch) {
      const hash = stdMatch[1].toLowerCase();
      const candidate = stdMatch[2].trim().toLowerCase().replace(/^[*./\\]+/, '');
      if (candidate === lowerTarget || path.basename(candidate) === baseTarget) {
        return hash;
      }
    }
    if (trimmed.toLowerCase().includes(baseTarget)) {
      const anyHash = trimmed.match(/\b([a-fA-F0-9]{64})\b/);
      if (anyHash) return anyHash[1].toLowerCase();
    }
  }
  return null;
}

function verifyPeHeaderSync(filePath, fsAdapter = fs) {
  try {
    const fd = fsAdapter.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(2);
      const readBytes = fsAdapter.readSync(fd, buf, 0, 2, 0);
      return readBytes === 2 && buf[0] === 0x4d && buf[1] === 0x5a;
    } finally {
      fsAdapter.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function validateBinarySignatureDetailed(filePath, platform, fsAdapter = fs, options = {}) {
  const allowSymlink = Boolean(options?.allowSymlink);
  const defaultMinBytes = allowSymlink && platform !== 'win32' ? 4096 : MIN_ARIA2_BIN_BYTES;
  const minBytes = Number.isFinite(Number(options?.minBytes))
    ? Math.max(4, Number(options.minBytes))
    : defaultMinBytes;
  try {
    const lstat = typeof fsAdapter.lstatSync === 'function' ? fsAdapter.lstatSync(filePath) : null;
    if (!allowSymlink && lstat && lstat.isSymbolicLink()) {
      return { valid: false, reason: 'Binary path must not be a symbolic link.' };
    }
    const st = allowSymlink && typeof fsAdapter.statSync === 'function'
      ? fsAdapter.statSync(filePath)
      : lstat || fsAdapter.statSync(filePath);
    if (!st || !st.isFile()) {
      return { valid: false, reason: 'Target path is not a regular file.' };
    }
    if (st.size < minBytes) {
      return {
        valid: false,
        reason: `Executable file is unexpectedly small (${st.size} bytes; minimum ${minBytes} bytes).`,
      };
    }
    if (platform === 'win32') {
      return verifyPeHeaderSync(filePath, fsAdapter)
        ? { valid: true, reason: null }
        : { valid: false, reason: 'Executable failed Windows PE (MZ) header check.' };
    }
    const fd = fsAdapter.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(4);
      const readBytes = fsAdapter.readSync(fd, buf, 0, 4, 0);
      if (readBytes < 4) {
        return { valid: false, reason: 'Executable header is truncated (< 4 bytes).' };
      }
      // ELF on Linux, Mach-O / FAT binary on macOS, or shell wrapper in tests
      if (platform === 'linux') {
        const validLinux =
          (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) ||
          (buf[0] === 0x23 && buf[1] === 0x21);
        return validLinux
          ? { valid: true, reason: null }
          : { valid: false, reason: 'Executable failed Linux ELF / shebang binary header check.' };
      }
      if (platform === 'darwin') {
        const magic = buf.readUInt32BE(0);
        const magicLE = buf.readUInt32LE(0);
        const validMac =
          magic === 0xcafebabe ||
          magic === 0xfeedface ||
          magic === 0xfeedfacf ||
          magicLE === 0xfeedface ||
          magicLE === 0xfeedfacf ||
          (buf[0] === 0x23 && buf[1] === 0x21);
        return validMac
          ? { valid: true, reason: null }
          : { valid: false, reason: 'Executable failed macOS Mach-O binary header check.' };
      }
      return { valid: true, reason: null };
    } finally {
      fsAdapter.closeSync(fd);
    }
  } catch (err) {
    return {
      valid: false,
      reason: `Unable to inspect executable (${err?.code || err?.message || 'unknown error'}).`,
    };
  }
}

function isBinarySignatureValidSync(filePath, platform, fsAdapter = fs, options = {}) {
  return validateBinarySignatureDetailed(filePath, platform, fsAdapter, options).valid;
}

function selectBestAria2ReleaseAsset(releaseJson, platform = process.platform, arch = process.arch) {
  if (!releaseJson || typeof releaseJson !== 'object') return null;
  const tagName = String(releaseJson.tag_name || releaseJson.name || '').trim();
  const version = normalizeVersionString(tagName);
  if (!version) return null;

  const assets = Array.isArray(releaseJson.assets) ? releaseJson.assets : [];
  if (platform === 'win32') {
    const want64 = arch === 'x64' || arch === 'arm64';
    const zipCandidates = assets.filter((a) => {
      const name = String(a?.name || '').toLowerCase();
      return (
        name.endsWith('.zip') &&
        name.includes('aria2') &&
        name.includes('win') &&
        !name.includes('src') &&
        isAllowedAria2Url(a?.browser_download_url)
      );
    });

    if (zipCandidates.length === 0) return null;

    const scoreWin = (asset) => {
      const n = String(asset.name || '').toLowerCase();
      let score = 0;
      if (want64 && n.includes('64bit')) score += 20;
      if (!want64 && n.includes('32bit')) score += 20;
      if (want64 && n.includes('win-64bit-build')) score += 10;
      if (!want64 && n.includes('win-32bit-build')) score += 10;
      return score;
    };

    zipCandidates.sort((a, b) => scoreWin(b) - scoreWin(a));
    const chosen = zipCandidates[0];
    if (!chosen) return null;

    const checksumAsset = assets.find((a) => {
      const n = String(a?.name || '').toLowerCase();
      return (
        (n === `${String(chosen.name || '').toLowerCase()}.sha256` ||
          n.includes('sha256') ||
          n.includes('checksum')) &&
        isAllowedAria2Url(a?.browser_download_url)
      );
    });

    const digestFromAsset = parseDigestString(chosen.digest);
    const digestFromBody = parseSha256ForFile(String(releaseJson.body || ''), chosen.name);

    return {
      version,
      tagName: tagName || `release-${version}`,
      assetName: chosen.name,
      downloadUrl: chosen.browser_download_url,
      size: Number(chosen.size || 0),
      checksumUrl: checksumAsset?.browser_download_url || null,
      expectedSha256: digestFromAsset || digestFromBody || null,
      publishedAt: releaseJson.published_at || null,
      releaseUrl: isAllowedAria2Url(releaseJson.html_url)
        ? releaseJson.html_url
        : OFFICIAL_ARIA2_RELEASES_URL,
      packageKind: 'zip',
      platformSupportedAsset: true,
    };
  }

  // Official aria2 GitHub releases provide source tarballs (.tar.xz / .tar.bz2) on Linux/macOS rather than precompiled binaries.
  return {
    version,
    tagName: tagName || `release-${version}`,
    assetName: null,
    downloadUrl: null,
    size: 0,
    checksumUrl: null,
    expectedSha256: null,
    publishedAt: releaseJson.published_at || null,
    releaseUrl: isAllowedAria2Url(releaseJson.html_url)
      ? releaseJson.html_url
      : OFFICIAL_ARIA2_RELEASES_URL,
    packageKind: 'package_manager',
    platformSupportedAsset: false,
  };
}

function evaluateAria2VersionAction({ installed, healthy, installedVersion, latestVersion }) {
  if (!installed) {
    return { actionNeeded: 'install_required', updateAvailable: false, newerInstalled: false };
  }
  if (!healthy) {
    return { actionNeeded: 'repair_required', updateAvailable: false, newerInstalled: false };
  }
  if (!latestVersion || !installedVersion) {
    return { actionNeeded: 'up_to_date', updateAvailable: false, newerInstalled: false };
  }
  const cmp = compareSemver(installedVersion, latestVersion);
  if (cmp === 0) {
    return { actionNeeded: 'up_to_date', updateAvailable: false, newerInstalled: false };
  }
  if (cmp > 0) {
    return { actionNeeded: 'newer_installed', updateAvailable: false, newerInstalled: true };
  }
  return { actionNeeded: 'update_available', updateAvailable: true, newerInstalled: false };
}

function findAria2BinaryInExtractedDir(rootDir, binaryName, fsAdapter = fs, depth = 0) {
  if (!rootDir || !fsAdapter.existsSync(rootDir) || depth > 4) return null;
  const entries = fsAdapter.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isFile() && entry.name.toLowerCase() === binaryName.toLowerCase()) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const found = findAria2BinaryInExtractedDir(path.join(rootDir, entry.name), binaryName, fsAdapter, depth + 1);
    if (found) return found;
  }
  return null;
}

function scrubAria2Secrets(text, secret) {
  let out = String(text || '');
  if (secret) {
    out = out.split(secret).join('[redacted]');
  }
  return out
    .replace(/(--rpc-secret=)[^\s]+/gi, '$1[redacted]')
    .replace(/(token:)[^\s"',]+/gi, '$1[redacted]');
}

function detectManualAria2Command(platform, fsAdapter = fs) {
  if (platform === 'darwin') {
    return 'brew install aria2';
  }
  if (platform !== 'linux') {
    return null;
  }
  try {
    if (fsAdapter.existsSync('/etc/os-release')) {
      const content = String(fsAdapter.readFileSync('/etc/os-release', 'utf8')).toLowerCase();
      if (/\b(fedora|rhel|centos|rocky|almalinux)\b/.test(content)) {
        return 'sudo dnf install -y aria2';
      }
      if (/\b(arch|manjaro|endeavouros|cachyos)\b/.test(content)) {
        return 'sudo pacman -S --needed aria2';
      }
      if (/\b(opensuse|suse|sles)\b/.test(content)) {
        return 'sudo zypper install -y aria2';
      }
      if (/\balpine\b/.test(content)) {
        return 'sudo apk add aria2';
      }
    }
  } catch {
    // Fallback cleanly to apt command
  }
  return 'sudo apt update && sudo apt install -y aria2';
}

function createAria2Manager({
  getMainWindow,
  getUserDataPath,
  readSettings,
  writeSettings,
  platformOverride,
  archOverride,
  fsModule,
  osModule,
  envOverride,
  disableSystemCandidates = false,
  execFileFn,
  spawnFn,
  fetchFn,
  portFinderFn,
  httpRequestFn,
  systemPackageInstallFn,
  onStateChange,
} = {}) {
  const fsImpl = fsModule || fs;
  const osImpl = osModule || os;
  const envImpl = envOverride || process.env;
  const effectivePlatform = platformOverride || process.platform;
  const effectiveArch = archOverride || process.arch;
  const execFileImpl = execFileFn || execFile;
  const spawnImpl = spawnFn || spawn;
  const fetchImpl =
    fetchFn ||
    (net && typeof net.fetch === 'function' ? (url, opts) => net.fetch(url, opts) : globalThis.fetch);

  const binaryFilename = effectivePlatform === 'win32' ? 'aria2c.exe' : 'aria2c';

  let state = {
    stage: 'idle',
    installed: false,
    healthy: false,
    verified: false,
    executablePath: null,
    installSource: null, // 'managed' | 'system' | null
    installedVersion: null,
    latestRelease: null,
    actionNeeded: 'unknown', // 'up_to_date' | 'newer_installed' | 'update_available' | 'manual_update' | 'install_required' | 'repair_required' | 'manual_required' | 'unknown'
    updateAvailable: false,
    newerInstalled: false,
    supportsAutoInstall: effectivePlatform === 'win32' || hasHomebrewAvailableSync(),
    supportsAutoUpdate: effectivePlatform === 'win32' || hasHomebrewAvailableSync(),
    manualInstallCommand: detectManualAria2Command(effectivePlatform, fsImpl),
    platform: effectivePlatform,
    arch: effectiveArch,
    licenseId: ARIA2_LICENSE_ID,
    officialReleasesUrl: OFFICIAL_ARIA2_RELEASES_URL,
    officialDocsUrl: OFFICIAL_ARIA2_DOCS_URL,
    progressPercent: null,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    statusMessage: null,
    error: null,
    lastCheckedAt: null,
    lastVerifiedAt: null,
    rpcReady: false,
    rpcState: 'not_installed',
    processRunning: false,
    recentlyInstalled: false,
    recentlyUpdated: false,
    checksumVerified: false,
    sha256Actual: null,
    backupAvailable: false,
    platformNote:
      effectivePlatform === 'win32'
        ? null
        : 'Official aria2 GitHub releases ship Windows binaries and source archives; on macOS/Linux SecretArea uses a system-installed aria2c (or Homebrew where available).',
  };

  let activeAbortController = null;
  let activeInstallPromise = null;
  let activeCheckPromise = null;
  let activeDaemonStartPromise = null;
  let daemonProcess = null;
  let rpcPort = null;
  let rpcSecret = null;
  let rpcIdCounter = 1;
  let isShuttingDown = false;
  let lastDesiredDir = null;

  function resolveUserDataDir() {
    if (typeof getUserDataPath === 'function') return getUserDataPath();
    if (app && typeof app.getPath === 'function') return app.getPath('userData');
    return path.join(osImpl.tmpdir(), 'secretarea-desktop');
  }

  function getAria2RootDir() {
    return path.join(resolveUserDataDir(), 'tools', 'aria2');
  }

  function getCurrentDir() {
    return path.join(getAria2RootDir(), 'current');
  }

  function getBackupDir() {
    return path.join(getAria2RootDir(), 'backup');
  }

  function getStagingDir() {
    return path.join(getAria2RootDir(), 'staging');
  }

  function getManagedBinaryPath() {
    return path.join(getCurrentDir(), binaryFilename);
  }

  function getManifestPath() {
    return path.join(getCurrentDir(), 'aria2-manifest.json');
  }

  function getDefaultDownloadsDir() {
    const settings = typeof readSettings === 'function' ? readSettings() : {};
    if (typeof settings?.downloadFolder === 'string' && settings.downloadFolder.trim()) {
      return settings.downloadFolder.trim();
    }
    try {
      if (app && typeof app.getPath === 'function') {
        return path.join(app.getPath('downloads'), 'SecretArea');
      }
    } catch {
      // ignore
    }
    return path.join(osImpl.homedir(), 'Downloads', 'SecretArea');
  }

  function emitState() {
    const snap = getState();
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (win && !win.isDestroyed?.() && win.webContents) {
      win.webContents.send('aria2-setup:status', snap);
    }
    if (typeof onStateChange === 'function') {
      try {
        onStateChange(snap);
      } catch {
        // ignore observer error
      }
    }
  }

  function patchState(patch, broadcast = true) {
    state = {
      ...state,
      ...patch,
      error: patch.error !== undefined ? scrubAria2Secrets(patch.error, rpcSecret) : state.error,
    };
    if (patch.error === null) {
      state.error = null;
    }
    if (broadcast) emitState();
    return getState();
  }

  function getState() {
    // SECURITY: NEVER include rpcSecret or internal rpcPort in any returned state object.
    return {
      ...state,
      latestRelease: state.latestRelease ? { ...state.latestRelease } : null,
      backupAvailable: fsImpl.existsSync(path.join(getBackupDir(), binaryFilename)),
    };
  }

  function readManifest() {
    try {
      const mPath = getManifestPath();
      if (!fsImpl.existsSync(mPath)) return null;
      return JSON.parse(fsImpl.readFileSync(mPath, 'utf8'));
    } catch {
      return null;
    }
  }

  function writeManifest(data) {
    try {
      const mPath = getManifestPath();
      fsImpl.mkdirSync(path.dirname(mPath), { recursive: true });
      fsImpl.writeFileSync(mPath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // ignore
    }
  }

  const ALLOWED_SETUP_MODES = new Set(['auto', 'install', 'update', 'repair', 'reinstall']);

  function normalizeSetupMode(rawMode) {
    const clean = String(rawMode || 'auto').trim().toLowerCase();
    return ALLOWED_SETUP_MODES.has(clean) ? clean : 'auto';
  }

  function getPidFilePath() {
    return path.join(getAria2RootDir(), 'aria2-daemon.pid');
  }

  function writePidFileSafe(pid, executablePath) {
    if (!Number.isSafeInteger(pid) || pid <= 1) return;
    try {
      const pFile = getPidFilePath();
      fsImpl.mkdirSync(path.dirname(pFile), { recursive: true });
      fsImpl.writeFileSync(
        pFile,
        JSON.stringify({
          pid,
          executablePath: String(executablePath || ''),
          startedAt: Date.now(),
        }),
        'utf8'
      );
    } catch {
      // ignore pid file write errors
    }
  }

  function removePidFileSafe() {
    try {
      const pFile = getPidFilePath();
      if (fsImpl.existsSync(pFile)) {
        fsImpl.rmSync(pFile, { force: true });
      }
    } catch {
      // ignore pid file cleanup errors
    }
  }

  async function cleanupOrphanedInstallArtifacts() {
    if (!activeInstallPromise) {
      const rootDir = getAria2RootDir();
      for (const staleDir of [getStagingDir(), path.join(rootDir, 'install-staging')]) {
        try {
          if (fsImpl.existsSync(staleDir)) {
            fsImpl.rmSync(staleDir, { recursive: true, force: true });
          }
        } catch {
          // ignore stale dir removal failure
        }
      }
    }

    if (daemonProcess) return;
    const pidPath = getPidFilePath();
    if (!fsImpl.existsSync(pidPath)) return;

    try {
      const raw = JSON.parse(fsImpl.readFileSync(pidPath, 'utf8'));
      const pid = Number(raw?.pid);
      if (Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid) {
        let confirmedAria2Process = false;
        if (effectivePlatform === 'win32') {
          const check = await runExecFileAsync(
            'tasklist.exe',
            ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
            2500
          );
          confirmedAria2Process = check.ok && /aria2c\.exe/i.test(check.stdout);
        } else {
          const check = await runExecFileAsync('ps', ['-p', String(pid), '-o', 'comm='], 2500);
          confirmedAria2Process = check.ok && /(?:^|\/)aria2c\b/i.test(check.stdout.trim());
        }
        if (confirmedAria2Process) {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {
            // ignore if process already exited
          }
        }
      }
    } catch {
      // ignore invalid pid file
    } finally {
      removePidFileSafe();
    }
  }

  function logAria2(level, stage, message, meta = null) {
    try {
      const cleanMsg = scrubAria2Secrets(String(message || ''), rpcSecret);
      const prefix = `[aria2][${stage}] ${cleanMsg}`;
      if (meta && typeof meta === 'object') {
        const safeMeta = JSON.parse(
          scrubAria2Secrets(JSON.stringify(meta), rpcSecret)
        );
        console[level](prefix, safeMeta);
      } else {
        console[level](prefix);
      }
    } catch {
      // ignore logger serialization errors
    }
  }

  function buildChildEnv() {
    const cleanEnv = { ...(envImpl || {}) };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    if (effectivePlatform !== 'win32' && !disableSystemCandidates) {
      const currentPath = String(cleanEnv.PATH || cleanEnv.Path || '');
      const segments = currentPath.split(':').filter(Boolean);
      for (const fallbackDir of ['/usr/local/bin', '/usr/bin', '/bin']) {
        if (!segments.includes(fallbackDir)) {
          segments.push(fallbackDir);
        }
      }
      cleanEnv.PATH = segments.join(':');
    }
    if (effectivePlatform === 'linux' && cleanEnv.APPIMAGE && cleanEnv.LD_LIBRARY_PATH) {
      const filteredLd = String(cleanEnv.LD_LIBRARY_PATH)
        .split(':')
        .filter((entry) => entry && !entry.includes('.mount_'))
        .join(':');
      if (filteredLd) {
        cleanEnv.LD_LIBRARY_PATH = filteredLd;
      } else {
        delete cleanEnv.LD_LIBRARY_PATH;
      }
    }
    return cleanEnv;
  }

  function resolveDaemonCwd(preferredDir) {
    const candidates = [preferredDir, resolveUserDataDir(), osImpl.homedir()];
    for (const dir of candidates) {
      if (dir && typeof dir === 'string') {
        try {
          if (fsImpl.existsSync(dir)) return dir;
        } catch {
          // ignore
        }
      }
    }
    return null;
  }

  function runExecFileAsync(cmd, args, timeoutMs = 4500) {
    return new Promise((resolve) => {
      execFileImpl(
        cmd,
        args,
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 1024 * 1024,
          env: buildChildEnv(),
        },
        (err, stdout, stderr) => {
          resolve({
            ok: !err,
            code: err?.code ?? 0,
            errorMessage: err?.message ? String(err.message) : '',
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
          });
        }
      );
    });
  }

  async function probeExecutable(binPath, { allowSymlink = false } = {}) {
    if (!binPath || !fsImpl.existsSync(binPath)) {
      return { exists: false, healthy: false, version: null, issue: 'Binary not found.' };
    }
    const sigCheck = validateBinarySignatureDetailed(binPath, effectivePlatform, fsImpl, {
      allowSymlink,
    });
    if (!sigCheck.valid) {
      logAria2('warn', 'discover', 'Candidate binary failed signature/size check', {
        path: binPath,
        allowSymlink,
        reason: sigCheck.reason,
      });
      return {
        exists: true,
        healthy: false,
        version: null,
        issue: sigCheck.reason || 'Executable failed size or binary format check.',
      };
    }
    const res = await runExecFileAsync(binPath, ['--version'], 4000);
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const version = parseAria2CliVersion(combined);
    if (!res.ok && !version) {
      const detail = scrubAria2Secrets(
        (res.stderr || res.errorMessage || 'execution failed').trim(),
        rpcSecret
      );
      const issue =
        res.code === 'EACCES'
          ? `aria2c binary is not executable (EACCES): ${binPath}`
          : `aria2c --version failed (${res.code || 'error'}): ${detail}`;
      logAria2('warn', 'discover', 'Candidate binary failed --version probe', {
        path: binPath,
        code: res.code,
        issue,
      });
      return {
        exists: true,
        healthy: false,
        version: null,
        issue,
      };
    }
    return {
      exists: true,
      healthy: true,
      version: version || null,
      issue: null,
    };
  }

  function findSystemAria2Candidates() {
    const candidates = [];
    const seen = new Set();
    const push = (p) => {
      if (!p) return;
      const resolved = path.resolve(p);
      const dedupeKey = effectivePlatform === 'win32' ? resolved.toLowerCase() : resolved;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        candidates.push(resolved);
      }
    };

    const rawPathVal = envImpl.PATH ?? envImpl.Path ?? '';
    const entries = [];
    if (Array.isArray(rawPathVal)) {
      for (const item of rawPathVal) {
        entries.push(String(item || ''));
      }
    } else {
      const pathVal = String(rawPathVal);
      if (effectivePlatform === 'win32') {
        entries.push(...pathVal.split(';'));
      } else {
        let current = '';
        for (let i = 0; i < pathVal.length; i += 1) {
          const ch = pathVal[i];
          if (
            ch === ':' &&
            !(
              current.length === 1 &&
              /[A-Za-z]/.test(current[0]) &&
              (pathVal[i + 1] === '\\' || pathVal[i + 1] === '/')
            )
          ) {
            entries.push(current);
            current = '';
          } else {
            current += ch;
          }
        }
        if (current) entries.push(current);
      }
    }
    for (const entry of entries) {
      const clean = entry.trim().replace(/^"|"$/g, '');
      if (!clean) continue;
      push(path.join(clean, binaryFilename));
    }

    if (!disableSystemCandidates) {
      if (effectivePlatform === 'darwin') {
        push('/opt/homebrew/bin/aria2c');
        push('/usr/local/bin/aria2c');
        push('/opt/local/bin/aria2c');
      } else if (effectivePlatform === 'linux') {
        push('/usr/bin/aria2c');
        push('/usr/local/bin/aria2c');
        push('/bin/aria2c');
        push('/snap/bin/aria2c');
        push('/home/linuxbrew/.linuxbrew/bin/aria2c');
        push(path.join(osImpl.homedir(), '.local', 'bin', 'aria2c'));
      } else if (effectivePlatform === 'win32') {
        const localAppData = envImpl.LOCALAPPDATA || path.join(osImpl.homedir(), 'AppData', 'Local');
        const programFiles = envImpl.ProgramFiles || 'C:\\Program Files';
        push(path.join(programFiles, 'aria2', 'aria2c.exe'));
        push(path.join(localAppData, 'Programs', 'aria2', 'aria2c.exe'));
        push(path.join(osImpl.homedir(), 'scoop', 'apps', 'aria2', 'current', 'aria2c.exe'));
        push('C:\\ProgramData\\chocolatey\\bin\\aria2c.exe');
      }
    }

    return candidates;
  }

  async function detectInstalledAria2() {
    const managedPath = getManagedBinaryPath();
    const manifest = readManifest();
    if (fsImpl.existsSync(managedPath)) {
      const probe = await probeExecutable(managedPath, { allowSymlink: false });
      logAria2('info', 'discover', 'Evaluated managed aria2 binary', {
        path: managedPath,
        healthy: probe.healthy,
        version: probe.version,
        issue: probe.issue,
      });
      return {
        installed: true,
        healthy: probe.healthy,
        executablePath: managedPath,
        installSource: 'managed',
        installedVersion: probe.version || manifest?.version || null,
        checksumVerified: Boolean(manifest?.checksumVerified),
        sha256Actual: manifest?.sha256Actual || null,
        issue: probe.issue,
      };
    }

    const candidates = findSystemAria2Candidates();
    let firstUnhealthy = null;
    for (const candidate of candidates) {
      if (!fsImpl.existsSync(candidate)) continue;
      const probe = await probeExecutable(candidate, { allowSymlink: true });
      const dto = {
        installed: true,
        healthy: probe.healthy,
        executablePath: candidate,
        installSource: 'system',
        installedVersion: probe.version || null,
        checksumVerified: false,
        sha256Actual: null,
        issue: probe.issue,
      };
      if (probe.healthy) {
        logAria2('info', 'discover', 'Found healthy system aria2 executable', {
          path: candidate,
          version: dto.installedVersion,
          platform: effectivePlatform,
        });
        return dto;
      }
      if (!firstUnhealthy) {
        firstUnhealthy = dto;
      }
    }
    if (firstUnhealthy) {
      logAria2('warn', 'discover', 'Only unhealthy system aria2 executable found', {
        path: firstUnhealthy.executablePath,
        issue: firstUnhealthy.issue,
      });
      return firstUnhealthy;
    }

    logAria2('info', 'discover', 'No aria2 executable detected on system', {
      platform: effectivePlatform,
      checkedCount: candidates.length,
    });
    return {
      installed: false,
      healthy: false,
      executablePath: null,
      installSource: null,
      installedVersion: null,
      checksumVerified: false,
      sha256Actual: null,
      issue: null,
    };
  }

  async function fetchJsonWithCheck(url, signal) {
    if (!isAllowedAria2Url(url)) {
      throw new Error('Blocked untrusted URL while querying aria2 release metadata.');
    }
    const res = await fetchImpl(url, {
      signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'SecretArea-Desktop/aria2-manager',
        Accept: 'application/vnd.github+json',
      },
    });
    if (res.url && !isAllowedAria2Url(res.url)) {
      throw new Error('Blocked untrusted redirect destination while querying aria2 release metadata.');
    }
    if (!res.ok) {
      throw new Error(`Official aria2 release lookup returned HTTP ${res.status}`);
    }
    return res.json();
  }

  async function fetchTextWithCheck(url, signal) {
    if (!isAllowedAria2Url(url)) {
      throw new Error('Blocked untrusted checksum URL.');
    }
    const res = await fetchImpl(url, {
      signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'SecretArea-Desktop/aria2-manager' },
    });
    if (res.url && !isAllowedAria2Url(res.url)) {
      throw new Error('Blocked untrusted redirect destination for checksum URL.');
    }
    if (!res.ok) return null;
    return res.text();
  }

  async function fetchLatestRelease(signal) {
    const releaseJson = await fetchJsonWithCheck(GITHUB_ARIA2_API_LATEST, signal);
    const selected = selectBestAria2ReleaseAsset(releaseJson, effectivePlatform, effectiveArch);
    if (!selected) {
      throw new Error('Could not parse latest aria2 release metadata.');
    }
    if (!selected.expectedSha256 && selected.checksumUrl) {
      try {
        const text = await fetchTextWithCheck(selected.checksumUrl, signal);
        if (text && selected.assetName) {
          selected.expectedSha256 = parseSha256ForFile(text, selected.assetName);
        }
      } catch {
        // non-fatal if companion checksum fetch fails
      }
    }
    return selected;
  }

  function readMatchingVerifiedMeta(detected) {
    if (!detected?.installed || !detected?.healthy || !detected?.executablePath) {
      return null;
    }
    const settings = typeof readSettings === 'function' ? readSettings() : {};
    const meta = settings?.aria2Manager?.verifiedBinaryMeta;
    if (!meta || typeof meta !== 'object') return null;
    if (String(meta.executablePath || '') !== String(detected.executablePath)) {
      return null;
    }
    if (
      detected.installedVersion &&
      meta.version &&
      String(meta.version) !== String(detected.installedVersion)
    ) {
      return null;
    }
    const verifiedAt = Number(meta.verifiedAt);
    return Number.isFinite(verifiedAt) && verifiedAt > 0
      ? { executablePath: meta.executablePath, version: meta.version || detected.installedVersion || null, verifiedAt }
      : null;
  }

  function persistVerifiedMeta(executablePath, version, verifiedAt = Date.now()) {
    if (typeof writeSettings !== 'function' || !executablePath) return;
    try {
      const settings = typeof readSettings === 'function' ? readSettings() : {};
      const lastMeta = settings?.aria2Manager || {};
      writeSettings({
        aria2Manager: {
          ...lastMeta,
          installedVersion: version || lastMeta.installedVersion || null,
          verifiedBinaryMeta: {
            executablePath: String(executablePath),
            version: version ? String(version) : null,
            verifiedAt,
          },
        },
      });
    } catch {
      // ignore settings write error
    }
  }

  function classifyRpcFailureState(err) {
    const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
    if (/timed out|timeout/.test(msg)) return 'startup_timeout';
    if (/exited|terminated unexpectedly|enoent|eacces/.test(msg)) return 'daemon_crashed';
    return 'rpc_unreachable';
  }

  async function checkStatus({ force = false, verifyRpc = false } = {}) {
    if (activeCheckPromise) {
      logAria2('info', 'check', 'Joining in-flight aria2 checkStatus request', {
        force,
        verifyRpc,
      });
      return activeCheckPromise;
    }

    activeCheckPromise = (async () => {
      logAria2('info', 'check', 'Starting aria2 status check', {
        force,
        verifyRpc,
        platform: effectivePlatform,
      });
      patchState({
        stage: 'checking',
        error: null,
        statusMessage: 'Checking aria2 binary and release status...',
      });

      const settings = typeof readSettings === 'function' ? readSettings() : {};
      const lastMeta = settings?.aria2Manager || {};
      let latestRelease = state.latestRelease;
      const recentlyChecked =
        !force &&
        latestRelease &&
        lastMeta.lastCheckedAt &&
        Date.now() - Number(lastMeta.lastCheckedAt) < AUTO_CHECK_COOLDOWN_MS;

      const releasePromise = (async () => {
        if (recentlyChecked) {
          return { release: latestRelease, error: null };
        }
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort('timeout'), 4500);
          try {
            const rel = await fetchLatestRelease(ctrl.signal);
            return { release: rel, error: null };
          } finally {
            clearTimeout(timer);
          }
        } catch (err) {
          return {
            release: latestRelease,
            error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
          };
        }
      })();

      const [detected, releaseResult] = await Promise.all([
        detectInstalledAria2(),
        releasePromise,
      ]);
      latestRelease = releaseResult.release;
      const lookupError = releaseResult.error;

      const evalRes = evaluateAria2VersionAction({
        installed: detected.installed,
        healthy: detected.healthy,
        installedVersion: detected.installedVersion,
        latestVersion: latestRelease?.version || null,
      });

      const now = Date.now();
      const canAutoInstall = effectivePlatform === 'win32' || hasHomebrewAvailableSync() || typeof systemPackageInstallFn === 'function';
      const canAutoUpdate = effectivePlatform === 'win32' || hasHomebrewAvailableSync() || typeof systemPackageInstallFn === 'function';
      const manualCmd = detectManualAria2Command(effectivePlatform, fsImpl);
      const matchedVerifiedMeta = readMatchingVerifiedMeta(detected);

      let finalAction = evalRes.actionNeeded;
      if (finalAction === 'install_required' && !canAutoInstall) {
        finalAction = 'manual_required';
      } else if (finalAction === 'update_available' && !canAutoUpdate) {
        finalAction = 'manual_update';
      }

      if (verifyRpc && detected.installed && detected.healthy && !isShuttingDown) {
        patchState({
          stage: 'verifying',
          installed: true,
          healthy: true,
          executablePath: detected.executablePath,
          installSource: detected.installSource,
          installedVersion: detected.installedVersion,
          latestRelease,
          actionNeeded: finalAction,
          updateAvailable: evalRes.updateAvailable,
          newerInstalled: evalRes.newerInstalled,
          supportsAutoInstall: canAutoInstall,
          supportsAutoUpdate: canAutoUpdate,
          manualInstallCommand: manualCmd,
          checksumVerified: detected.checksumVerified,
          sha256Actual: detected.sha256Actual,
          lastCheckedAt: now,
          error: null,
          statusMessage: 'Starting aria2 and verifying local JSON-RPC...',
        });

        const verifyRes = await verifyInstallation();
        const verifiedState = getState();
        logAria2('info', 'check', 'Completed aria2 checkStatus with RPC verification', {
          installed: verifiedState.installed,
          healthy: verifiedState.healthy,
          verified: verifiedState.verified,
          rpcReady: verifiedState.rpcReady,
          rpcState: verifiedState.rpcState,
          executablePath: verifiedState.executablePath,
          ok: verifyRes.ok,
          error: verifiedState.error,
        });
        return verifiedState;
      }

      const rpcAlive = detected.installed && detected.healthy ? await pingDaemonSafe() : false;

      if (typeof writeSettings === 'function') {
        try {
          writeSettings({
            aria2Manager: {
              ...lastMeta,
              lastCheckedAt: now,
              installedVersion: detected.installedVersion || null,
              verifiedBinaryMeta: rpcAlive
                ? {
                    executablePath: detected.executablePath,
                    version: detected.installedVersion || null,
                    verifiedAt: state.lastVerifiedAt || now,
                  }
                : matchedVerifiedMeta || null,
            },
          });
        } catch {
          // ignore
        }
      }

      let rpcState = 'not_installed';
      if (!detected.installed) {
        rpcState = 'not_installed';
      } else if (!detected.healthy) {
        rpcState = 'binary_unhealthy';
      } else if (rpcAlive) {
        rpcState = 'rpc_verified';
      } else if (
        state.executablePath === detected.executablePath &&
        (state.rpcState === 'rpc_unreachable' ||
          state.rpcState === 'startup_timeout' ||
          state.rpcState === 'daemon_crashed')
      ) {
        rpcState = state.rpcState;
      } else {
        rpcState = 'daemon_stopped';
      }

      const lastVerifiedAt = rpcAlive
        ? state.lastVerifiedAt || now
        : matchedVerifiedMeta?.verifiedAt || null;

      const installedVerLabel = detected.installedVersion ? `v${detected.installedVersion}` : 'detected';
      let statusMessage;
      if (!detected.installed) {
        statusMessage =
          lookupError ||
          (finalAction === 'manual_required'
            ? `aria2 is not installed. Install via your package manager (${manualCmd || 'apt install aria2'}) and click Check Status.`
            : 'aria2 is not installed yet.');
      } else if (!detected.healthy) {
        statusMessage = detected.issue || 'aria2 binary failed verification and needs repair.';
      } else if (rpcAlive) {
        if (evalRes.updateAvailable) {
          statusMessage = canAutoUpdate
            ? `aria2 ${installedVerLabel} RPC verified; update v${latestRelease?.version} available.`
            : `aria2 ${installedVerLabel} RPC verified (release v${latestRelease?.version} available via system package manager: ${manualCmd}).`;
        } else if (evalRes.newerInstalled) {
          statusMessage = `aria2 ${installedVerLabel} installed and live JSON-RPC verified (newer than release v${latestRelease?.version}).`;
        } else {
          statusMessage = `aria2 ${installedVerLabel} is installed and live JSON-RPC is verified.`;
        }
      } else if (evalRes.updateAvailable && !canAutoUpdate) {
        statusMessage = `aria2 ${installedVerLabel} is installed (daemon stopped${matchedVerifiedMeta ? '; previously verified' : ''}; release v${latestRelease?.version} available via ${manualCmd}).`;
      } else if (evalRes.updateAvailable) {
        statusMessage = `aria2 v${latestRelease?.version} update is available (installed ${installedVerLabel}; daemon stopped${matchedVerifiedMeta ? '; previously verified' : ''}).`;
      } else if (matchedVerifiedMeta) {
        statusMessage = `aria2 ${installedVerLabel} is installed (daemon stopped; previously verified). Click Verify to probe local JSON-RPC.`;
      } else {
        statusMessage = `aria2 ${installedVerLabel} is installed (daemon stopped; RPC not started yet).`;
      }

      const finalError =
        detected.installed && !detected.healthy
          ? detected.issue || 'aria2 binary failed verification and needs repair.'
          : lookupError && !detected.installed
          ? lookupError
          : null;

      const finalState = patchState({
        stage: 'ready',
        installed: detected.installed,
        healthy: detected.healthy,
        verified: Boolean(detected.installed && detected.healthy && rpcAlive),
        executablePath: detected.executablePath,
        installSource: detected.installSource,
        installedVersion: detected.installedVersion,
        latestRelease,
        actionNeeded: finalAction,
        updateAvailable: evalRes.updateAvailable,
        newerInstalled: evalRes.newerInstalled,
        supportsAutoInstall: canAutoInstall,
        supportsAutoUpdate: canAutoUpdate,
        manualInstallCommand: manualCmd,
        checksumVerified: detected.checksumVerified,
        sha256Actual: detected.sha256Actual,
        rpcReady: rpcAlive,
        rpcState,
        processRunning: Boolean(daemonProcess && !daemonProcess.killed) || rpcAlive,
        lastCheckedAt: now,
        lastVerifiedAt,
        error: finalError,
        statusMessage,
      });

      logAria2('info', 'check', 'Completed aria2 status check', {
        installed: finalState.installed,
        healthy: finalState.healthy,
        verified: finalState.verified,
        rpcReady: finalState.rpcReady,
        rpcState: finalState.rpcState,
        executablePath: finalState.executablePath,
        error: finalState.error,
      });
      return finalState;
    })();

    try {
      return await activeCheckPromise;
    } finally {
      activeCheckPromise = null;
    }
  }

  function hasHomebrewAvailableSync() {
    if (effectivePlatform !== 'darwin') return false;
    return fsImpl.existsSync('/opt/homebrew/bin/brew') || fsImpl.existsSync('/usr/local/bin/brew');
  }

  async function findFreeLoopbackPort() {
    if (typeof portFinderFn === 'function') {
      return portFinderFn();
    }
    return new Promise((resolve, reject) => {
      const server = netTcp.createServer();
      server.unref();
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        server.close((closeErr) => {
          if (closeErr || !port) {
            reject(closeErr || new Error('Failed to acquire local loopback port for aria2 RPC.'));
          } else {
            resolve(port);
          }
        });
      });
    });
  }

  function callRpcHttp(method, params = [], timeoutMs = 4500) {
    if (!rpcPort || !rpcSecret) {
      return Promise.reject(new Error('aria2 RPC daemon is not initialized.'));
    }
    if (typeof httpRequestFn === 'function') {
      return httpRequestFn({
        port: rpcPort,
        host: '127.0.0.1',
        secret: rpcSecret,
        method,
        params,
      });
    }

    return new Promise((resolve, reject) => {
      const reqId = `sa-${rpcIdCounter++}`;
      const bodyStr = JSON.stringify({
        jsonrpc: '2.0',
        id: reqId,
        method,
        params: [`token:${rpcSecret}`, ...params],
      });

      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: rpcPort,
          path: '/jsonrpc',
          method: 'POST',
          timeout: timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (data.length < 2 * 1024 * 1024) data += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data || '{}');
              if (parsed.error) {
                const msg = scrubAria2Secrets(
                  parsed.error.message || `aria2 RPC error (${parsed.error.code})`,
                  rpcSecret
                );
                reject(new Error(msg));
                return;
              }
              resolve(parsed.result);
            } catch (parseErr) {
              reject(new Error(`Invalid aria2 JSON-RPC response: ${parseErr.message}`));
            }
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('aria2 JSON-RPC request timed out.'));
      });
      req.on('error', (err) => {
        reject(new Error(scrubAria2Secrets(err?.message || 'aria2 RPC socket error.', rpcSecret)));
      });

      req.write(bodyStr);
      req.end();
    });
  }

  async function pingDaemonSafe() {
    if (!rpcPort || !rpcSecret) return false;
    try {
      const res = await callRpcHttp('aria2.getVersion', [], 1500);
      return Boolean(res && res.version);
    } catch {
      return false;
    }
  }

  async function ensureRunning({ downloadFolder } = {}) {
    if (isShuttingDown) {
      throw new Error('aria2 daemon cannot start while application is shutting down.');
    }
    if (activeDaemonStartPromise) {
      return activeDaemonStartPromise;
    }
    if (daemonProcess && !daemonProcess.killed && (await pingDaemonSafe())) {
      patchState(
        {
          verified: true,
          rpcReady: true,
          rpcState: 'rpc_verified',
          processRunning: true,
          error: null,
        },
        false
      );
      return { ok: true, version: state.installedVersion };
    }

    activeDaemonStartPromise = (async () => {
      patchState({
        rpcState: 'daemon_starting',
        error: null,
      });
      const detected = await detectInstalledAria2();
      if (!detected.installed || !detected.healthy || !detected.executablePath) {
        patchState({
          installed: detected.installed,
          healthy: detected.healthy,
          verified: false,
          executablePath: detected.executablePath,
          rpcReady: false,
          rpcState: detected.installed ? 'binary_unhealthy' : 'not_installed',
          processRunning: false,
        });
        throw new Error(
          detected.issue || 'aria2 binary is not installed or failed verification.'
        );
      }

      const binPath = detected.executablePath;
      const targetDir = downloadFolder || lastDesiredDir || getDefaultDownloadsDir();
      lastDesiredDir = targetDir;
      try {
        fsImpl.mkdirSync(targetDir, { recursive: true });
      } catch {
        // ignore mkdir error
      }

      await stopDaemonInternal();

      const port = await findFreeLoopbackPort();
      const secret = crypto.randomBytes(32).toString('hex');
      rpcPort = port;
      rpcSecret = secret;

      const args = [
        '--no-conf=true',
        '--enable-rpc=true',
        '--rpc-listen-all=false',
        `--rpc-listen-port=${port}`,
        `--rpc-secret=${secret}`,
        '--rpc-allow-origin-all=false',
        '--enable-dht=false',
        '--enable-dht6=false',
        '--bt-enable-lpd=false',
        '--enable-peer-exchange=false',
        '--follow-torrent=false',
        '--follow-metalink=false',
        '--seed-time=0',
        '--max-concurrent-downloads=20',
        '--max-connection-per-server=8',
        '--split=8',
        '--min-split-size=4M',
        '--max-tries=5',
        '--retry-wait=2',
        '--connect-timeout=15',
        '--timeout=30',
        '--continue=true',
        '--auto-file-renaming=false',
        '--allow-overwrite=false',
        '--file-allocation=none',
        '--console-log-level=warn',
        '--summary-interval=0',
        `--dir=${targetDir}`,
      ];

      const spawnCwd = resolveDaemonCwd(targetDir);
      const spawnOpts = {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: buildChildEnv(),
      };
      if (spawnCwd) {
        spawnOpts.cwd = spawnCwd;
      }

      logAria2('info', 'spawn', 'Spawning aria2c JSON-RPC daemon', {
        executablePath: binPath,
        port,
        cwd: spawnCwd || '<inherited>',
        argsCount: args.length,
      });

      let earlyExitErr = null;
      const child = spawnImpl(binPath, args, spawnOpts);
      daemonProcess = child;
      if (child && Number.isSafeInteger(child.pid)) {
        writePidFileSafe(child.pid, binPath);
      }

      let stdoutTail = '';
      let stderrTail = '';
      if (child.stdout && typeof child.stdout.on === 'function') {
        child.stdout.on('data', (chunk) => {
          stdoutTail = (stdoutTail + String(chunk || '')).slice(-600);
        });
      }
      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', (chunk) => {
          stderrTail = (stderrTail + String(chunk || '')).slice(-600);
        });
      }

      child.once('error', (err) => {
        const msg = scrubAria2Secrets(
          `Failed to spawn aria2c (${err?.code || 'error'}): ${err?.message || 'spawn error'}`,
          secret
        );
        earlyExitErr = new Error(msg);
        logAria2('error', 'spawn', 'aria2c spawn error event', {
          code: err?.code || null,
          message: msg,
        });
      });
      child.once('exit', (code, signal) => {
        const wasActiveDaemon = daemonProcess === child;
        if (wasActiveDaemon) {
          daemonProcess = null;
          rpcPort = null;
          rpcSecret = null;
          removePidFileSafe();
          patchState({
            verified: false,
            rpcReady: false,
            rpcState: code && code !== 0 ? 'daemon_crashed' : 'daemon_stopped',
            processRunning: false,
          });
        }
        const tail = `${stderrTail} ${stdoutTail}`.trim();
        if (!earlyExitErr && (code !== 0 || signal || wasActiveDaemon)) {
          earlyExitErr = new Error(
            scrubAria2Secrets(
              `aria2c exited (${code ?? 'null'}${signal ? ` / ${signal}` : ''})${tail ? `: ${tail}` : ''}`,
              secret
            )
          );
          logAria2('warn', 'spawn', 'aria2c exited', {
            code: code ?? null,
            signal: signal || null,
            detail: tail || null,
          });
        }
      });

      const deadline = Date.now() + 7000;
      let lastVersionRes = null;
      while (Date.now() < deadline) {
        if (earlyExitErr) break;
        if (!daemonProcess || daemonProcess.killed) {
          const exitErr =
            earlyExitErr || new Error('aria2c daemon terminated unexpectedly during startup.');
          patchState({
            verified: false,
            rpcReady: false,
            rpcState: 'daemon_crashed',
            processRunning: false,
          });
          throw exitErr;
        }
        try {
          const ver = await callRpcHttp('aria2.getVersion', [], 900);
          if (ver && ver.version) {
            lastVersionRes = ver;
            break;
          }
        } catch {
          // retry until deadline
        }
        await new Promise((r) => setTimeout(r, 120));
      }

      if (!lastVersionRes) {
        await stopDaemonInternal();
        const timeoutOrCrashErr =
          earlyExitErr || new Error('Timed out waiting for aria2 local JSON-RPC server.');
        patchState({
          verified: false,
          rpcReady: false,
          rpcState: earlyExitErr ? 'daemon_crashed' : 'startup_timeout',
          processRunning: false,
        });
        logAria2('error', 'rpc', 'aria2c JSON-RPC readiness failed', {
          reason: timeoutOrCrashErr.message,
          rpcState: earlyExitErr ? 'daemon_crashed' : 'startup_timeout',
        });
        throw timeoutOrCrashErr;
      }

      const verifiedVersion = normalizeVersionString(lastVersionRes.version) || detected.installedVersion;
      const now = Date.now();
      persistVerifiedMeta(binPath, verifiedVersion, now);
      patchState({
        installed: true,
        healthy: true,
        verified: true,
        executablePath: binPath,
        installSource: detected.installSource,
        installedVersion: verifiedVersion,
        rpcReady: true,
        rpcState: 'rpc_verified',
        processRunning: true,
        lastVerifiedAt: now,
        error: null,
      });

      logAria2('info', 'rpc', 'aria2c JSON-RPC daemon ready', {
        pid: child?.pid || null,
        port,
        version: verifiedVersion,
        features: Array.isArray(lastVersionRes.enabledFeatures)
          ? lastVersionRes.enabledFeatures
          : undefined,
      });

      return { ok: true, version: verifiedVersion };
    })();

    try {
      return await activeDaemonStartPromise;
    } finally {
      activeDaemonStartPromise = null;
    }
  }

  async function verifyInstallation({ downloadFolder } = {}) {
    const canAutoInstall = effectivePlatform === 'win32' || hasHomebrewAvailableSync() || typeof systemPackageInstallFn === 'function';
    const manualCmd = detectManualAria2Command(effectivePlatform, fsImpl);
    logAria2('info', 'rpc', 'Starting aria2 installation & JSON-RPC verification');
    patchState({
      stage: 'verifying',
      error: null,
      statusMessage: 'Probing aria2 binary and local JSON-RPC endpoint...',
    });
    const detected = await detectInstalledAria2();
    if (!detected.installed || !detected.healthy) {
      const nextAction = !detected.installed
        ? canAutoInstall
          ? 'install_required'
          : 'manual_required'
        : 'repair_required';
      const nextRpcState = detected.installed ? 'binary_unhealthy' : 'not_installed';
      const errMsg =
        detected.issue ||
        (!detected.installed && !canAutoInstall
          ? `aria2 is not installed. Install via your package manager (${manualCmd}).`
          : 'aria2 binary is missing or failed integrity check.');
      patchState({
        stage: 'ready',
        installed: detected.installed,
        healthy: detected.healthy,
        verified: false,
        executablePath: detected.executablePath,
        installedVersion: detected.installedVersion,
        rpcReady: false,
        rpcState: nextRpcState,
        processRunning: false,
        actionNeeded: nextAction,
        supportsAutoInstall: canAutoInstall,
        supportsAutoUpdate: canAutoInstall,
        manualInstallCommand: manualCmd,
        error: errMsg,
        statusMessage: errMsg,
      });
      logAria2('warn', 'rpc', 'Verification stopped before spawn due to missing/unhealthy binary', {
        installed: detected.installed,
        healthy: detected.healthy,
        error: errMsg,
      });
      return { ok: false, error: errMsg, state: getState() };
    }

    try {
      const startRes = await ensureRunning({ downloadFolder });
      // Explicitly confirm live RPC responsiveness via aria2.getVersion without spawning a duplicate daemon
      const liveVer = await callRpcHttp('aria2.getVersion', [], 2500);
      if (!liveVer || !liveVer.version) {
        throw new Error('aria2 JSON-RPC returned an incomplete version response.');
      }
      const verifiedVersion =
        normalizeVersionString(liveVer.version) || startRes.version || detected.installedVersion;
      const now = Date.now();
      persistVerifiedMeta(detected.executablePath, verifiedVersion, now);
      patchState({
        stage: 'ready',
        installed: true,
        healthy: true,
        verified: true,
        executablePath: detected.executablePath,
        installSource: detected.installSource,
        installedVersion: verifiedVersion,
        rpcReady: true,
        rpcState: 'rpc_verified',
        processRunning: true,
        lastVerifiedAt: now,
        error: null,
        statusMessage: `aria2 v${verifiedVersion} is installed and live JSON-RPC is verified.`,
      });
      logAria2('info', 'rpc', 'aria2 JSON-RPC verified successfully', {
        executablePath: detected.executablePath,
        version: verifiedVersion,
      });
      return { ok: true, version: verifiedVersion, state: getState() };
    } catch (err) {
      const msg = scrubAria2Secrets(err?.message || 'aria2 RPC health verification failed.', rpcSecret);
      const failureRpcState = classifyRpcFailureState(err);
      patchState({
        stage: 'ready',
        verified: false,
        rpcReady: false,
        rpcState: failureRpcState,
        processRunning: false,
        error: msg,
        statusMessage: msg,
      });
      logAria2('error', 'rpc', 'aria2 JSON-RPC verification failed', {
        rpcState: failureRpcState,
        error: msg,
      });
      return { ok: false, error: msg, state: getState() };
    }
  }

  async function downloadVerifiedArchiveToTemp(asset, signal) {
    if (!isAllowedAria2Url(asset.downloadUrl)) {
      throw new Error('Blocked untrusted download URL for aria2.');
    }
    const stagingDir = getStagingDir();
    fsImpl.rmSync(stagingDir, { recursive: true, force: true });
    fsImpl.mkdirSync(stagingDir, { recursive: true });

    const archivePath = path.join(stagingDir, path.basename(asset.assetName || 'aria2-release.zip'));
    const res = await fetchImpl(asset.downloadUrl, {
      signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'SecretArea-Desktop/aria2-manager' },
    });
    if (res.url && !isAllowedAria2Url(res.url)) {
      throw new Error('Blocked untrusted redirect destination while downloading aria2 archive.');
    }
    if (!res.ok || !res.body) {
      throw new Error(`Failed downloading aria2 archive (HTTP ${res.status}).`);
    }

    const totalHeader = Number(res.headers.get('content-length') || asset.size || 0);
    const hasher = crypto.createHash('sha256');
    const ws = fsImpl.createWriteStream(archivePath);
    const reader = res.body.getReader();

    let downloaded = 0;
    let windowBytes = 0;
    let windowStart = Date.now();
    let lastEmit = 0;

    try {
      while (true) {
        if (signal?.aborted) {
          throw new Error('Download cancelled by user.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = Buffer.from(value);
        hasher.update(buf);
        if (!ws.write(buf)) {
          await new Promise((resolve, reject) => {
            ws.once('drain', resolve);
            ws.once('error', reject);
          });
        }
        downloaded += buf.byteLength;
        windowBytes += buf.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 200) {
          const elapsed = Math.max(1, now - windowStart);
          const speed = Math.round((windowBytes * 1000) / elapsed);
          windowBytes = 0;
          windowStart = now;
          lastEmit = now;
          patchState({
            stage: 'downloading',
            downloadedBytes: downloaded,
            totalBytes: totalHeader,
            speedBytesPerSec: speed,
            progressPercent:
              totalHeader > 0 ? Math.min(99, Math.round((downloaded / totalHeader) * 100)) : null,
            statusMessage: `Downloading official aria2 v${asset.version}...`,
          });
        }
      }
    } finally {
      await new Promise((resolve) => ws.end(resolve));
    }

    patchState({
      stage: 'verifying',
      progressPercent: 100,
      speedBytesPerSec: 0,
      statusMessage: 'Verifying SHA-256 checksum & archive integrity...',
    });

    const sha256Actual = hasher.digest('hex').toLowerCase();
    if (asset.expectedSha256 && sha256Actual !== asset.expectedSha256.toLowerCase()) {
      throw new Error(
        `SHA-256 verification failed for ${asset.assetName}: expected ${asset.expectedSha256}, got ${sha256Actual}.`
      );
    }

    return {
      stagingDir,
      archivePath,
      sha256Actual,
      checksumVerified: Boolean(asset.expectedSha256),
    };
  }

  async function installOrUpdate({ userConfirmed = false, mode = 'auto' } = {}) {
    const normalizedMode = normalizeSetupMode(mode);
    if (!userConfirmed) {
      return {
        ok: false,
        error: 'Explicit user confirmation is required before installing or updating aria2.',
        state: getState(),
      };
    }
    if (activeInstallPromise) {
      return activeInstallPromise;
    }

    activeInstallPromise = (async () => {
      activeAbortController = new AbortController();
      const signal = activeAbortController.signal;
      const beforeDetected = await detectInstalledAria2();
      const wasInstalled = beforeDetected.installed;

      try {
        patchState({
          stage: 'checking',
          error: null,
          progressPercent: null,
          downloadedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
          statusMessage: 'Checking latest official aria2 release...',
        });

        let release = state.latestRelease;
        if (!release || normalizedMode === 'update' || forceRefreshNeeded(release, effectivePlatform)) {
          release = await fetchLatestRelease(signal);
          patchState({ latestRelease: release });
        }

        // Prevent unnecessary reinstall or version downgrade unless repair/reinstall is explicitly requested
        const evalRes = evaluateAria2VersionAction({
          installed: beforeDetected.installed,
          healthy: beforeDetected.healthy,
          installedVersion: beforeDetected.installedVersion,
          latestVersion: release.version,
        });

        if (
          normalizedMode !== 'repair' &&
          normalizedMode !== 'reinstall' &&
          beforeDetected.installed &&
          beforeDetected.healthy &&
          (evalRes.actionNeeded === 'up_to_date' || evalRes.actionNeeded === 'newer_installed')
        ) {
          const verifyRes = await verifyInstallation();
          return {
            ok: verifyRes.ok,
            skippedReinstall: true,
            state: getState(),
          };
        }

        if (effectivePlatform !== 'win32') {
          if (typeof systemPackageInstallFn === 'function' || hasHomebrewAvailableSync()) {
            patchState({
              stage: 'installing',
              statusMessage: 'Installing official aria2 package via Homebrew...',
            });
            if (typeof systemPackageInstallFn === 'function') {
              await systemPackageInstallFn({ platform: effectivePlatform, arch: effectiveArch, signal });
            } else {
              const brewCmd = fsImpl.existsSync('/opt/homebrew/bin/brew')
                ? '/opt/homebrew/bin/brew'
                : '/usr/local/bin/brew';
              const brewRes = await runExecFileAsync(brewCmd, ['install', 'aria2'], 180000);
              if (!brewRes.ok) {
                throw new Error(brewRes.stderr || 'Homebrew aria2 installation failed.');
              }
            }
            const verified = await verifyInstallation();
            if (!verified.ok) {
              throw new Error(verified.error || 'aria2 verification failed after install.');
            }
            return { ok: true, state: getState() };
          }
          const manualCmd = detectManualAria2Command(effectivePlatform, fsImpl);
          const guidanceMsg = beforeDetected.installed
            ? `aria2 v${beforeDetected.installedVersion || '?'} uses your system package manager on Linux. Update with: ${manualCmd}`
            : `Automatic aria2 installation is only shipped for Windows/Homebrew. Install using your package manager (${manualCmd}) and click Check Status.`;
          return {
            ok: false,
            manualRequired: true,
            error: guidanceMsg,
            state: patchState({
              stage: 'ready',
              actionNeeded: beforeDetected.installed ? 'manual_update' : 'manual_required',
              supportsAutoInstall: false,
              supportsAutoUpdate: false,
              manualInstallCommand: manualCmd,
              error: null,
              statusMessage: guidanceMsg,
            }),
          };
        }

        if (!release.downloadUrl) {
          throw new Error('No compatible official Windows release asset was found for aria2.');
        }

        const { stagingDir, archivePath, sha256Actual, checksumVerified } =
          await downloadVerifiedArchiveToTemp(release, signal);

        patchState({
          stage: 'installing',
          statusMessage: 'Extracting verified aria2 binary cleanly...',
        });

        const extractDir = path.join(stagingDir, 'extracted');
        await extractZipArchiveSafely(archivePath, extractDir);
        const extractedBin = findAria2BinaryInExtractedDir(extractDir, binaryFilename, fsImpl);
        if (!extractedBin) {
          throw new Error(`Extracted archive did not contain ${binaryFilename}.`);
        }

        const probe = await probeExecutable(extractedBin);
        if (!probe.healthy) {
          throw new Error(probe.issue || 'Extracted aria2c executable failed integrity validation.');
        }

        // Stop active daemon cleanly before swapping files on disk
        await stopDaemonInternal();

        const currentDir = getCurrentDir();
        const backupDir = getBackupDir();
        const swapDir = path.join(getAria2RootDir(), 'install-staging');
        fsImpl.rmSync(swapDir, { recursive: true, force: true });
        fsImpl.mkdirSync(swapDir, { recursive: true });
        fsImpl.copyFileSync(extractedBin, path.join(swapDir, binaryFilename));

        const extractedRoot = path.dirname(extractedBin);
        for (const docName of ['COPYING', 'LICENSE', 'README.md', 'README', 'AUTHORS']) {
          const docSrc = path.join(extractedRoot, docName);
          if (fsImpl.existsSync(docSrc) && !fsImpl.lstatSync(docSrc).isSymbolicLink()) {
            try {
              fsImpl.copyFileSync(docSrc, path.join(swapDir, docName));
            } catch {
              // ignore non-critical doc copy errors
            }
          }
        }

        let movedToBackup = false;
        try {
          if (fsImpl.existsSync(currentDir)) {
            fsImpl.rmSync(backupDir, { recursive: true, force: true });
            fsImpl.mkdirSync(path.dirname(backupDir), { recursive: true });
            fsImpl.renameSync(currentDir, backupDir);
            movedToBackup = true;
          }
          fsImpl.mkdirSync(path.dirname(currentDir), { recursive: true });
          fsImpl.renameSync(swapDir, currentDir);

          writeManifest({
            version: probe.version || release.version,
            tagName: release.tagName,
            assetName: release.assetName,
            downloadUrl: release.downloadUrl,
            sha256Actual,
            checksumVerified,
            installedAt: new Date().toISOString(),
          });

          const verified = await verifyInstallation();
          if (!verified.ok) {
            throw new Error(verified.error || 'aria2 RPC health check failed after install.');
          }
        } catch (swapErr) {
          // Automatic rollback if replacement or post-install verification fails
          if (movedToBackup && fsImpl.existsSync(backupDir)) {
            try {
              fsImpl.rmSync(currentDir, { recursive: true, force: true });
              fsImpl.renameSync(backupDir, currentDir);
            } catch {
              // ignore rollback recovery failure
            }
          }
          throw swapErr;
        } finally {
          fsImpl.rmSync(stagingDir, { recursive: true, force: true });
          fsImpl.rmSync(swapDir, { recursive: true, force: true });
        }

        const now = Date.now();
        return {
          ok: true,
          state: patchState({
            stage: 'ready',
            installed: true,
            healthy: true,
            verified: true,
            actionNeeded: 'up_to_date',
            updateAvailable: false,
            newerInstalled: false,
            checksumVerified: Boolean(checksumVerified),
            sha256Actual,
            recentlyInstalled: !wasInstalled,
            recentlyUpdated: wasInstalled,
            lastVerifiedAt: now,
            progressPercent: 100,
            error: null,
            statusMessage: `aria2 v${state.installedVersion} installed, verified, and RPC healthy.`,
          }),
        };
      } catch (err) {
        const msg = scrubAria2Secrets(err?.message || 'aria2 installation failed.', rpcSecret);
        const stage = signal.aborted && String(err?.message || '').includes('cancelled') ? 'cancelled' : 'error';
        patchState({
          stage,
          error: msg,
          progressPercent: null,
          speedBytesPerSec: 0,
          statusMessage: msg,
        });
        return { ok: false, error: msg, state: getState() };
      } finally {
        activeAbortController = null;
        activeInstallPromise = null;
      }
    })();

    return activeInstallPromise;
  }

  function forceRefreshNeeded(rel, plat) {
    if (!rel) return true;
    if (plat === 'win32' && !rel.downloadUrl) return true;
    return false;
  }

  function cancelOperation() {
    if (activeAbortController) {
      activeAbortController.abort('cancelled');
      activeAbortController = null;
    }
    return patchState({
      stage: state.installed ? 'ready' : 'idle',
      progressPercent: null,
      speedBytesPerSec: 0,
      statusMessage: 'aria2 setup cancelled.',
    });
  }

  async function stopDaemonInternal() {
    const proc = daemonProcess;
    const hadRpc = Boolean(rpcPort && rpcSecret);
    if (hadRpc && proc && !proc.killed) {
      try {
        await Promise.race([
          callRpcHttp('aria2.shutdown', [], 900).catch(() => null),
          new Promise((r) => setTimeout(r, 1000)),
        ]);
      } catch {
        // ignore RPC shutdown failure
      }
    }

    if (proc && !proc.killed) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        proc.once('exit', finish);
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        const killTimer = setTimeout(() => {
          try {
            if (!proc.killed) proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          finish();
        }, 1200);
        if (typeof killTimer.unref === 'function') killTimer.unref();
      });
    }

    daemonProcess = null;
    rpcPort = null;
    rpcSecret = null;
    removePidFileSafe();
    patchState(
      {
        verified: false,
        rpcReady: false,
        rpcState: state.installed ? (state.healthy ? 'daemon_stopped' : 'binary_unhealthy') : 'not_installed',
        processRunning: false,
      },
      false
    );
  }

  async function shutdown() {
    isShuttingDown = true;
    cancelOperation();
    await stopDaemonInternal();
    const stagingDir = getStagingDir();
    if (fsImpl.existsSync(stagingDir)) {
      try {
        fsImpl.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  // --- Controlled Download RPC API for downloadManager.cjs ONLY (never exposed to renderer) ---
  async function addUri(urls, options = {}) {
    await ensureRunning({ downloadFolder: options.dir });
    const urlList = Array.isArray(urls) ? urls : [urls];
    const ariaOptions = {};
    if (options.dir) ariaOptions.dir = String(options.dir);
    if (options.out) ariaOptions.out = String(options.out);
    if (options.continueDownload !== undefined) {
      ariaOptions.continue = options.continueDownload ? 'true' : 'false';
    }
    if (options.allowOverwrite !== undefined) {
      ariaOptions['allow-overwrite'] = options.allowOverwrite ? 'true' : 'false';
    }
    if (options.maxConnectionPerServer !== undefined && options.maxConnectionPerServer !== null) {
      ariaOptions['max-connection-per-server'] = String(
        clampAria2Connections(options.maxConnectionPerServer, 8)
      );
    }
    if (options.split !== undefined && options.split !== null) {
      ariaOptions.split = String(clampAria2Connections(options.split, 8));
    }
    if (options.header && Array.isArray(options.header) && options.header.length > 0) {
      ariaOptions.header = options.header;
    }
    const gid = await callRpcHttp('aria2.addUri', [urlList, ariaOptions]);
    return String(gid || '');
  }

  async function tellStatus(gid) {
    return callRpcHttp('aria2.tellStatus', [
      String(gid),
      [
        'gid',
        'status',
        'totalLength',
        'completedLength',
        'downloadSpeed',
        'errorCode',
        'errorMessage',
        'files',
        'dir',
      ],
    ]);
  }

  async function pauseGid(gid) {
    try {
      return await callRpcHttp('aria2.forcePause', [String(gid)]);
    } catch {
      return callRpcHttp('aria2.pause', [String(gid)]);
    }
  }

  async function unpauseGid(gid) {
    return callRpcHttp('aria2.unpause', [String(gid)]);
  }

  async function removeGid(gid) {
    try {
      await callRpcHttp('aria2.forceRemove', [String(gid)]);
    } catch {
      // ignore if already stopped
    }
    try {
      await callRpcHttp('aria2.removeDownloadResult', [String(gid)]);
    } catch {
      // ignore
    }
    return true;
  }

  function registerIpc(ipcMain, isTrustedSender) {
    ipcMain.handle('aria2-setup:get-state', (event) => {
      if (!isTrustedSender(event)) {
        logAria2('warn', 'ipc', 'Blocked untrusted IPC caller for aria2-setup:get-state');
        return null;
      }
      return getState();
    });
    ipcMain.handle('aria2-setup:check', async (event, opts) => {
      if (!isTrustedSender(event)) {
        logAria2('warn', 'ipc', 'Blocked untrusted IPC caller for aria2-setup:check');
        return null;
      }
      logAria2('info', 'ipc', 'Received aria2-setup:check request', {
        force: Boolean(opts?.force ?? true),
        verifyRpc: Boolean(opts?.verifyRpc ?? true),
      });
      try {
        return await checkStatus({
          force: Boolean(opts?.force ?? true),
          verifyRpc: Boolean(opts?.verifyRpc ?? true),
        });
      } catch (err) {
        const msg = scrubAria2Secrets(
          err instanceof Error ? err.message : 'aria2 status check failed.',
          rpcSecret
        );
        logAria2('error', 'ipc', 'aria2-setup:check threw unexpected error', { error: msg });
        return patchState({
          stage: 'error',
          error: msg,
          statusMessage: msg,
        });
      }
    });
    ipcMain.handle('aria2-setup:install', async (event, opts) => {
      if (!isTrustedSender(event)) return { ok: false, error: 'Unauthorized' };
      logAria2('info', 'ipc', 'Received aria2-setup:install request', {
        mode: normalizeSetupMode(opts?.mode),
      });
      return installOrUpdate({
        userConfirmed: Boolean(opts?.userConfirmed),
        mode: normalizeSetupMode(opts?.mode),
      });
    });
    ipcMain.handle('aria2-setup:verify', async (event) => {
      if (!isTrustedSender(event)) {
        logAria2('warn', 'ipc', 'Blocked untrusted IPC caller for aria2-setup:verify');
        return { ok: false, error: 'Unauthorized' };
      }
      logAria2('info', 'ipc', 'Received aria2-setup:verify request');
      try {
        return await verifyInstallation();
      } catch (err) {
        const msg = scrubAria2Secrets(
          err instanceof Error ? err.message : 'aria2 verification failed.',
          rpcSecret
        );
        logAria2('error', 'ipc', 'aria2-setup:verify threw unexpected error', { error: msg });
        return {
          ok: false,
          error: msg,
          state: patchState({ stage: 'ready', error: msg, statusMessage: msg }),
        };
      }
    });
    ipcMain.handle('aria2-setup:cancel', (event) => {
      if (!isTrustedSender(event)) return null;
      return cancelOperation();
    });
    ipcMain.handle('aria2-setup:open-official', (event) => {
      if (!isTrustedSender(event)) return false;
      if (shell && typeof shell.openExternal === 'function') {
        void shell.openExternal(OFFICIAL_ARIA2_RELEASES_URL);
        return true;
      }
      return false;
    });
  }

  function initStartupCheck() {
    void cleanupOrphanedInstallArtifacts();
    setTimeout(() => {
      if (!isShuttingDown) {
        void checkStatus({ force: false });
      }
    }, 1500);
  }

  return {
    getState,
    detectInstalledAria2,
    checkStatus,
    installOrUpdate,
    verifyInstallation,
    cancelOperation,
    ensureRunning,
    isRpcReady: () => Boolean(daemonProcess && !daemonProcess.killed && rpcPort && rpcSecret),
    addUri,
    tellStatus,
    pauseGid,
    unpauseGid,
    removeGid,
    callRpc: callRpcHttp,
    registerIpc,
    initStartupCheck,
    shutdown,
  };
}

function clampAria2Connections(value, fallback = 8) {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(16, Math.max(1, num));
}

module.exports = {
  createAria2Manager,
  isAllowedAria2Url,
  normalizeVersionString,
  parseAria2CliVersion,
  compareSemver,
  parseDigestString,
  parseSha256ForFile,
  selectBestAria2ReleaseAsset,
  evaluateAria2VersionAction,
  verifyPeHeaderSync,
  validateBinarySignatureDetailed,
  isBinarySignatureValidSync,
  scrubAria2Secrets,
  clampAria2Connections,
  extractZipArchiveSafely,
  detectManualAria2Command,
  GITHUB_ARIA2_API_LATEST,
  OFFICIAL_ARIA2_RELEASES_URL,
};
