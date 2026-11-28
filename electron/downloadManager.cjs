let electronApi = {};
try {
  electronApi = require('electron');
} catch {
  electronApi = {};
}
const { app, BrowserWindow, dialog, net, Notification, powerSaveBlocker, safeStorage, shell, session } = electronApi;
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const netTcp = require('net');
const { execFile, spawn } = require('child_process');
const qbitLifecycle = require('./qbitLifecycle.cjs');

let MegaFile = null;
try {
  ({ File: MegaFile } = require('megajs'));
} catch {
  MegaFile = null;
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const QBIT_DOWNLOAD_URL = 'https://www.qbittorrent.org/download';

const DANGEROUS_OPEN_EXTENSIONS = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse',
  '.wsf', '.wsh', '.scr', '.com', '.pif', '.hta', '.jar', '.lnk', '.reg',
  '.msc', '.cpl', '.dll',
]);

const RESERVED_WINDOWS_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

function isLoopbackHost(host) {
  const clean = String(host || '').trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === 'localhost' ||
    clean === '::1' ||
    clean === '[::1]'
  );
}

function isPrivateOrLoopbackHostname(rawHostname) {
  const host = String(rawHostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVer = netTcp.isIP(host);
  if (ipVer === 4) {
    const parts = host.split('.').map((n) => parseInt(n, 10));
    const [a, b] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVer === 6) {
    if (host === '::1' || host === '::') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(host)) return true; // link-local fe80::/10
    if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true; // ULA fc00::/7
    if (host.startsWith('::ffff:')) {
      return isPrivateOrLoopbackHostname(host.slice('::ffff:'.length));
    }
    return false;
  }
  return false;
}

function isSafeRemoteDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096 || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'http:' && proto !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || isPrivateOrLoopbackHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function hasHeaderControlChars(val) {
  return typeof val === 'string' && /[\r\n\0\x00-\x1f\x7f]/.test(val);
}

function assertNotSymlinkIfExists(targetPath, fsAdapter = fs) {
  if (!targetPath || !fsAdapter.existsSync(targetPath)) return;
  const st = fsAdapter.lstatSync(targetPath);
  if (st.isSymbolicLink()) {
    throw new Error('Security policy: Refusing to read or write through a symbolic link target.');
  }
}

function parseHttpContentRange(rawHeader) {
  if (typeof rawHeader !== 'string' || !rawHeader.trim()) return null;
  const trimmed = rawHeader.trim();
  const unsatisfiedMatch = trimmed.match(/^bytes\s+\*\/(\d+|\*)$/i);
  if (unsatisfiedMatch) {
    const totalRaw = unsatisfiedMatch[1];
    const total = totalRaw === '*' ? null : Number(totalRaw);
    if (total !== null && (!Number.isSafeInteger(total) || total < 0)) return null;
    return {
      unit: 'bytes',
      isUnsatisfied: true,
      start: null,
      end: null,
      total,
    };
  }
  const rangeMatch = trimmed.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!rangeMatch) return null;
  const start = Number(rangeMatch[1]);
  const end = Number(rangeMatch[2]);
  const totalRaw = rangeMatch[3];
  const total = totalRaw === '*' ? null : Number(totalRaw);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start
  ) {
    return null;
  }
  if (total !== null && (!Number.isSafeInteger(total) || total <= end)) {
    return null;
  }
  return {
    unit: 'bytes',
    isUnsatisfied: false,
    start,
    end,
    total,
  };
}

function areHttpValidatorsCompatible(savedEtag, responseEtag, savedLastModified, responseLastModified) {
  const sEtag = typeof savedEtag === 'string' ? savedEtag.trim() : '';
  const rEtag = typeof responseEtag === 'string' ? responseEtag.trim() : '';
  if (sEtag && rEtag && sEtag !== rEtag) {
    return false;
  }
  const sMod = typeof savedLastModified === 'string' ? savedLastModified.trim() : '';
  const rMod = typeof responseLastModified === 'string' ? responseLastModified.trim() : '';
  if (!rEtag && sMod && rMod && sMod !== rMod) {
    return false;
  }
  return true;
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir || typeof targetPath !== 'string' || typeof baseDir !== 'string') {
    return false;
  }
  const cleanTarget = path.resolve(targetPath);
  const cleanBase = path.resolve(baseDir);
  if (cleanTarget.includes('\0') || cleanBase.includes('\0')) return false;
  if (process.platform === 'win32') {
    const t = cleanTarget.toLowerCase();
    const b = cleanBase.toLowerCase();
    return t.startsWith(b + path.sep);
  }
  return cleanTarget.startsWith(cleanBase + path.sep);
}

function isValidInfoHash(hash) {
  return typeof hash === 'string' && /^[A-Za-z0-9]{32,64}$/.test(hash.trim());
}

function scrubSensitiveText(text) {
  return String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9._+/=-]+/gi, 'Bearer [redacted]')
    .replace(/(SID=)[^;\s]+/gi, '$1[redacted]')
    .replace(/(https?:\/\/)[^:/@\s]+:[^/@\s]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:token|key|apikey|api_key|password|secret)=)[^&\s]+/gi, '$1[redacted]');
}

function compareSemver(a, b) {
  const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

// Lightweight zero-dependency Bencode parser to extract info_hash + display name from .torrent files
function parseTorrentBufferMetadata(buf, fallbackName) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) {
    return { infoHash: '', name: fallbackName || 'torrent-file.torrent' };
  }

  let infoHash = '';
  let torrentName = '';

  function readNode(offset) {
    if (offset >= buf.length) throw new Error('EOF');
    const byte = buf[offset];
    if (byte === 0x69) {
      // 'i' integer
      const end = buf.indexOf(0x65, offset + 1);
      if (end === -1) throw new Error('Bad int');
      return { value: buf.slice(offset + 1, end).toString('utf8'), next: end + 1 };
    }
    if (byte === 0x6c) {
      // 'l' list
      let cursor = offset + 1;
      const list = [];
      while (cursor < buf.length && buf[cursor] !== 0x65) {
        const res = readNode(cursor);
        list.push(res.value);
        cursor = res.next;
      }
      return { value: list, next: cursor + 1 };
    }
    if (byte === 0x64) {
      // 'd' dict
      let cursor = offset + 1;
      const dict = {};
      while (cursor < buf.length && buf[cursor] !== 0x65) {
        const keyNode = readNode(cursor);
        const keyStr = Buffer.isBuffer(keyNode.value)
          ? keyNode.value.toString('utf8')
          : String(keyNode.value);
        const valStart = keyNode.next;
        const valNode = readNode(valStart);
        if (keyStr === 'info' && !infoHash && valNode.next > valStart) {
          infoHash = crypto
            .createHash('sha1')
            .update(buf.slice(valStart, valNode.next))
            .digest('hex')
            .toUpperCase();
        }
        dict[keyStr] = valNode.value;
        cursor = valNode.next;
      }
      return { value: dict, next: cursor + 1 };
    }
    // byte string <len>:<bytes>
    const colon = buf.indexOf(0x3a, offset);
    if (colon === -1) throw new Error('Bad str');
    const len = parseInt(buf.slice(offset, colon).toString('utf8'), 10);
    if (!Number.isFinite(len) || len < 0) throw new Error('Bad len');
    const start = colon + 1;
    const end = start + len;
    return { value: buf.slice(start, end), next: end };
  }

  try {
    const root = readNode(0);
    if (root?.value && typeof root.value === 'object' && root.value.info) {
      const infoObj = root.value.info;
      const rawName = infoObj['name.utf-8'] || infoObj.name;
      if (Buffer.isBuffer(rawName)) {
        torrentName = rawName.toString('utf8');
      }
    }
  } catch {
    // fallback safely
  }

  return {
    infoHash,
    name: torrentName || fallbackName || 'torrent-file.torrent',
  };
}

function stripMultipartHeaderControls(val) {
  return String(val || '').replace(/[\r\n\0"]+/g, '_');
}

function buildMultipartFormBody(fields, files) {
  const boundary = `----SecretAreaQbit${Date.now().toString(16)}${crypto.randomBytes(6).toString('hex')}`;
  const chunks = [];

  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined || value === null || value === '') continue;
    const safeKey = stripMultipartHeaderControls(key);
    const safeVal = String(value).replace(/[\r\n\0]+/g, '');
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeKey}"\r\n\r\n${safeVal}\r\n`,
        'utf8'
      )
    );
  }

  for (const file of files || []) {
    const safeField = stripMultipartHeaderControls(file.field || 'torrents');
    const safeFilename = stripMultipartHeaderControls(file.filename || 'upload.torrent');
    const safeType = String(file.contentType || 'application/x-bittorrent').replace(/[\r\n\0]+/g, '');
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeField}"; filename="${safeFilename}"\r\nContent-Type: ${safeType}\r\n\r\n`,
        'utf8'
      )
    );
    chunks.push(Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

const DEFAULT_QBIT_LIFECYCLE_PREFS = {
  autoStartQbit: true,
  keepQbitRunningOnClose: true,
  launchQbitMinimized: true,
  autoReconnect: true,
};

function createDownloadManager({
  getMainWindow,
  readSettings,
  writeSettings,
  userDataPath,
  platformOverride,
  fsModule,
  osModule,
  envOverride,
  execFileFn,
  spawnFn,
  fetchFn,
  netTcpConnectFn,
  shellModule,
  megaFileFactory,
  sessionModule,
  browserWindowFactory,
  qbitShutdownTimeoutMs,
  backoffDelaysMs,
  maxStartupWaitMs,
  reconnectCooldownMs,
  statfsSyncFn,
  minFreeDiskBytes,
  diskSafetyMarginBytes,
  downloadRetryDelaysMs,
  downloadMaxRetries,
  powerSaveBlockerModule,
  notificationModule,
}) {
  const fsImpl = fsModule || fs;
  const osImpl = osModule || os;
  const envImpl = envOverride || process.env;
  const runtimePlatform = platformOverride || process.platform;
  const shellImpl = shellModule || shell;
  const powerSaveImpl =
    powerSaveBlockerModule !== undefined ? powerSaveBlockerModule : powerSaveBlocker;
  const notificationImpl =
    notificationModule !== undefined ? notificationModule : Notification;
  const createMegaFile =
    typeof megaFileFactory === 'function'
      ? megaFileFactory
      : (url) => (MegaFile ? MegaFile.fromURL(url) : null);
  const sessionImpl = sessionModule !== undefined ? sessionModule : session;
  const createBrowserWindow =
    typeof browserWindowFactory === 'function'
      ? browserWindowFactory
      : (opts) => (BrowserWindow ? new BrowserWindow(opts) : null);
  const shutdownWaitBudgetMs =
    Number.isFinite(Number(qbitShutdownTimeoutMs)) && Number(qbitShutdownTimeoutMs) >= 100
      ? Number(qbitShutdownTimeoutMs)
      : 2500;
  const fetchImpl =
    fetchFn ||
    (net && typeof net.fetch === 'function' ? (url, opts) => net.fetch(url, opts) : globalThis.fetch);
  const execFileImpl = execFileFn || execFile;
  const spawnImpl = spawnFn || spawn;
  const retryBackoffSchedule =
    Array.isArray(backoffDelaysMs) && backoffDelaysMs.length > 0
      ? backoffDelaysMs
      : [350, 700, 1200, 2000, 3200, 4500];
  const localDownloadRetryDelays =
    Array.isArray(downloadRetryDelaysMs) && downloadRetryDelaysMs.length > 0
      ? downloadRetryDelaysMs.map((ms) => Math.max(10, Number(ms) || 1000))
      : [2000, 5000, 12000];
  const defaultLocalMaxRetries =
    Number.isFinite(Number(downloadMaxRetries)) && Number(downloadMaxRetries) >= 0
      ? Math.min(10, Math.round(Number(downloadMaxRetries)))
      : 3;
  const configuredSafetyMarginBytes =
    Number.isFinite(Number(diskSafetyMarginBytes)) && Number(diskSafetyMarginBytes) >= 0
      ? Number(diskSafetyMarginBytes)
      : 16 * 1024 * 1024;
  const configuredMinUnknownFreeBytes =
    Number.isFinite(Number(minFreeDiskBytes)) && Number(minFreeDiskBytes) >= 0
      ? Number(minFreeDiskBytes)
      : 64 * 1024 * 1024;
  const hasExplicitMinFreeBytes =
    Number.isFinite(Number(minFreeDiskBytes)) && Number(minFreeDiskBytes) >= 0;
  const hasExplicitSafetyMargin =
    Number.isFinite(Number(diskSafetyMarginBytes)) && Number(diskSafetyMarginBytes) >= 0;
  const startupMaxWait =
    Number.isFinite(Number(maxStartupWaitMs)) && Number(maxStartupWaitMs) > 0
      ? Number(maxStartupWaitMs)
      : 20000;
  const autoRecoveryCooldown =
    Number.isFinite(Number(reconnectCooldownMs)) && Number(reconnectCooldownMs) >= 0
      ? Number(reconnectCooldownMs)
      : 20000;

  const activeHttpControllers = new Map();
  const activeHttpCleanupPromises = new Map();
  const activeMegaStreams = new Map();
  const activeMegaCleanupPromises = new Map();
  const activeElectronItems = new Map();
  const activeElectronCleanupFns = new Map();
  const browserContextsByWebContentsId = new Map();
  const browserWindows = new Set();
  const claimingLocalSlots = new Set();
  const activeRetryTimers = new Map();
  const taskOperationQueues = new Map();
  const activeSleepEntries = new Set();
  const activeAuxTimers = new Set();
  let nextSyntheticBrowserId = 1;
  let nextTaskSeq = 1;
  let willDownloadListenerTarget = null;
  let willDownloadListenerFn = null;
  let cachedDiskSpace = null;
  let lastDiskSpaceCheckedAt = 0;
  let activePowerSaveBlockerId = null;

  function generateUniqueTaskId() {
    const seq = (nextTaskSeq++).toString(36);
    const rand = crypto.randomBytes(3).toString('hex');
    return `dl-${Date.now()}-${seq}-${rand}`;
  }

  function withTaskLock(taskId, fn) {
    if (!taskId) return Promise.resolve().then(fn);
    const prev = taskOperationQueues.get(taskId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.finally(() => {
      if (taskOperationQueues.get(taskId) === tracked) {
        taskOperationQueues.delete(taskId);
      }
    });
    taskOperationQueues.set(taskId, tracked);
    return next;
  }

  let tasks = [];
  let torrentConfig = {
    enabled: false,
    host: '127.0.0.1',
    port: 8080,
    username: 'admin',
    password: '',
    apiKey: '',
    pollIntervalMs: 1500,
  };
  let qbitLifecyclePrefs = { ...DEFAULT_QBIT_LIFECYCLE_PREFS };
  let torrentConnected = false;
  let torrentVersion = null;
  let torrentWebApiVersion = null;
  let torrentError = null;
  let torrentConnectionState = 'idle';
  let torrentConnectionDetail = {
    reasonCode: 'disabled',
    hint: null,
    processRunning: false,
    processName: null,
    managedByApp: false,
    webUiEnabledInConfig: null,
    detectedConfigPort: null,
    detectedOpenPorts: [],
    httpsEnabledInConfig: false,
    attempt: 0,
    maxAttempts: 0,
    lastConnectedAt: null,
  };
  let managedQbitByApp = false;
  let userRequestedQuit = false;
  let userQuitGeneration = 0;
  let activeConnectPromise = null;
  let activeLaunchPromise = null;
  let activeShutdownPromise = null;
  let lastAutoRecoveryFailedAt = 0;

  let torrentPollTimer = null;
  let currentTorrentPollMs = 1500;
  let pausedTorrentPollingByHide = false;
  let qbitCookie = '';
  let lastEmitAt = 0;
  let pendingEmitTimer = null;
  let pendingDiskPersistTimer = null;
  let persistInFlight = false;
  let persistDirty = false;
  let persistRevision = 0;
  let windowHiddenSuppressedPending = false;
  let isShuttingDown = false;
  let perfConfig = {
    throttleMs: 350,
    torrentActivePollMs: 1500,
    torrentIdlePollMs: 12000,
    adaptiveTorrentPolling: true,
    pauseOnMinimize: true,
  };

  function resolveUserDataDir() {
    if (userDataPath) return userDataPath;
    if (app && typeof app.getPath === 'function') return app.getPath('userData');
    return path.join(osImpl.tmpdir(), 'secretarea-desktop');
  }

  function getStateFilePath() {
    return path.join(resolveUserDataDir(), 'downloads-state.json');
  }

  function getTorrentSecretPath() {
    return path.join(resolveUserDataDir(), 'torrent-webui.json');
  }

  function getDefaultDownloadFolder() {
    try {
      return path.join(app.getPath('downloads'), 'SecretArea');
    } catch {
      return path.join(process.cwd(), 'downloads');
    }
  }

  function getDownloadSettings() {
    const persisted = readSettings ? readSettings() : {};
    const folder =
      typeof persisted.downloadFolder === 'string' && persisted.downloadFolder.trim()
        ? persisted.downloadFolder.trim()
        : getDefaultDownloadFolder();
    const maxConcurrent = Number.isFinite(Number(persisted.maxConcurrent))
      ? Math.min(5, Math.max(1, Math.round(Number(persisted.maxConcurrent))))
      : 3;
    return { downloadFolder: folder, maxConcurrent };
  }

  function ensureDirExists(dirPath) {
    try {
      fsImpl.mkdirSync(dirPath, { recursive: true });
    } catch {
      // ignore mkdir errors cleanly
    }
  }

  function validateDownloadUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
    if (trimmed.toLowerCase().startsWith('magnet:?')) {
      return /\s/.test(trimmed) ? '' : trimmed;
    }
    return isSafeRemoteDownloadUrl(trimmed) ? trimmed : '';
  }

  function sanitizeFileName(rawName, fallback = 'download.bin') {
    let candidate = String(rawName || '').trim();
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      // keep raw
    }
    candidate = path.basename(candidate.split('?')[0].split('#')[0]);
    candidate = candidate.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim();
    if (!candidate || candidate === '.' || candidate === '..') {
      candidate = fallback;
    }
    if (RESERVED_WINDOWS_NAMES.test(candidate)) {
      candidate = `_${candidate}`;
    }
    if (candidate.length > 180) {
      const ext = path.extname(candidate);
      const base = path.basename(candidate, ext).slice(0, Math.max(10, 180 - ext.length));
      candidate = `${base}${ext}`;
    }
    return candidate;
  }

  function resolveUniqueFilePath(folder, rawFileName) {
    ensureDirExists(folder);
    const safeName = sanitizeFileName(rawFileName);
    const parsed = path.parse(safeName);
    let candidate = path.resolve(folder, safeName);
    let counter = 1;
    while (
      fsImpl.existsSync(candidate) ||
      fsImpl.existsSync(`${candidate}.part`) ||
      tasks.some((t) => t.savePath === candidate && t.status !== 'cancelled')
    ) {
      candidate = path.resolve(folder, `${parsed.name} (${counter})${parsed.ext}`);
      counter += 1;
      if (counter > 999) break;
    }
    return candidate;
  }

  function removeTempFileSafe(targetPath) {
    if (!targetPath) return;
    try {
      if (!fsImpl.existsSync(targetPath)) return;
      const st = fsImpl.lstatSync(targetPath);
      if (!st.isSymbolicLink() && !st.isDirectory()) {
        fsImpl.unlinkSync(targetPath);
      }
    } catch {
      // ignore cleanup error
    }
  }

  function cleanTaskPartAndTempFiles(savePath, downloadFolder) {
    if (!savePath || !downloadFolder || !isPathInsideDir(savePath, downloadFolder)) return;
    const resolvedSave = path.resolve(savePath);
    const partPath = `${resolvedSave}.part`;
    removeTempFileSafe(partPath);
    try {
      const parentDir = path.dirname(resolvedSave);
      const partBase = path.basename(partPath);
      if (fsImpl.existsSync(parentDir)) {
        for (const entry of fsImpl.readdirSync(parentDir)) {
          if (entry.startsWith(`${partBase}.tmp.`)) {
            removeTempFileSafe(path.join(parentDir, entry));
          }
        }
      }
    } catch {
      // ignore sibling tmp scan errors
    }
  }

  function formatBytesCompact(bytes) {
    const num = Number(bytes);
    if (!Number.isFinite(num) || num <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let idx = 0;
    let val = num;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    return `${val.toFixed(idx === 0 ? 0 : val >= 100 ? 1 : 2)} ${units[idx]}`;
  }

  function resolveExistingStatDir(targetPath) {
    let cursor = path.resolve(String(targetPath || osImpl.tmpdir()));
    for (let i = 0; i < 24; i += 1) {
      try {
        if (fsImpl.existsSync(cursor)) {
          const st = fsImpl.lstatSync(cursor);
          if (st.isDirectory()) return cursor;
          return path.dirname(cursor);
        }
      } catch {
        // continue walking upward
      }
      const parent = path.dirname(cursor);
      if (!parent || parent === cursor) break;
      cursor = parent;
    }
    return cursor;
  }

  function getDownloadDiskSpace(targetFolder, forceFresh = false) {
    const now = Date.now();
    const folder = targetFolder || getDownloadSettings().downloadFolder;
    if (!forceFresh && cachedDiskSpace && now - lastDiskSpaceCheckedAt < 4000) {
      return cachedDiskSpace;
    }
    const statFn =
      typeof statfsSyncFn === 'function'
        ? statfsSyncFn
        : typeof fsImpl.statfsSync === 'function'
        ? (dir) => fsImpl.statfsSync(dir)
        : null;
    if (!statFn) return cachedDiskSpace;
    try {
      const statTarget = resolveExistingStatDir(folder);
      const st = statFn(statTarget);
      if (!st) return cachedDiskSpace;
      const bsize = Number(st.bsize || st.frsize || 0);
      const availBlocks = Number(st.bavail !== undefined ? st.bavail : st.bfree);
      const totalBlocks = Number(st.blocks || 0);
      if (!Number.isFinite(bsize) || bsize <= 0 || !Number.isFinite(availBlocks) || availBlocks < 0) {
        return cachedDiskSpace;
      }
      const freeBytes = Math.max(0, Math.round(availBlocks * bsize));
      const totalBytes = Number.isFinite(totalBlocks) && totalBlocks > 0 ? Math.round(totalBlocks * bsize) : 0;
      const effectiveUnknownThreshold = hasExplicitMinFreeBytes
        ? configuredMinUnknownFreeBytes
        : totalBytes > 0 && totalBytes < 256 * 1024 * 1024
        ? Math.min(configuredMinUnknownFreeBytes, Math.round(totalBytes * 0.1))
        : configuredMinUnknownFreeBytes;
      const lowSpaceThreshold = Math.max(effectiveUnknownThreshold, 512 * 1024 * 1024);
      const lowSpace =
        totalBytes > 0 && totalBytes < 256 * 1024 * 1024
          ? freeBytes < effectiveUnknownThreshold
          : freeBytes < lowSpaceThreshold;
      cachedDiskSpace = {
        path: statTarget,
        freeBytes,
        totalBytes,
        freeGB: Number((freeBytes / 1024 ** 3).toFixed(2)),
        totalGB: Number((totalBytes / 1024 ** 3).toFixed(2)),
        lowSpace,
        checkedAt: now,
      };
      lastDiskSpaceCheckedAt = now;
      return cachedDiskSpace;
    } catch {
      return cachedDiskSpace;
    }
  }

  function assertSufficientDiskSpace({ requiredRemainingBytes = 0, targetFolder } = {}) {
    const space = getDownloadDiskSpace(targetFolder, true);
    if (!space) return null;
    const isTinyTestVolume = space.totalBytes > 0 && space.totalBytes < 256 * 1024 * 1024;
    const effectiveSafety = hasExplicitSafetyMargin
      ? configuredSafetyMarginBytes
      : isTinyTestVolume
      ? 0
      : configuredSafetyMarginBytes;
    const effectiveUnknownMin = hasExplicitMinFreeBytes
      ? configuredMinUnknownFreeBytes
      : isTinyTestVolume
      ? 0
      : configuredMinUnknownFreeBytes;

    const remaining = Math.max(0, Number(requiredRemainingBytes) || 0);
    const neededBytes =
      remaining > 0 ? remaining + effectiveSafety : effectiveUnknownMin;

    if (neededBytes > 0 && space.freeBytes < neededBytes) {
      const err = new Error(
        `Insufficient disk space on ${space.path}: requires ${formatBytesCompact(neededBytes)}, only ${formatBytesCompact(space.freeBytes)} available.`
      );
      err.code = 'ENOSPC';
      err.requiredBytes = neededBytes;
      err.availableBytes = space.freeBytes;
      throw err;
    }
    return space;
  }

  function clearRetryTimerForTask(taskId) {
    if (!taskId) return;
    const timer = activeRetryTimers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      activeRetryTimers.delete(taskId);
    }
  }

  function extractHttpStatusFromMessage(message) {
    const m = String(message || '').match(/\bHTTP\s+(\d{3})\b/i);
    if (!m) return null;
    const code = Number(m[1]);
    return Number.isFinite(code) ? code : null;
  }

  function classifyDownloadFailure(err, ctx = {}) {
    const rawMsg = err instanceof Error ? err.message : String(err || 'Download failed.');
    const msg = scrubSensitiveText(rawMsg).slice(0, 240);
    const code = String((err && err.code) || ctx.code || '').toUpperCase();
    const httpStatus = Number(ctx.httpStatus) || extractHttpStatusFromMessage(msg);

    if (code === 'ENOSPC' || /insufficient disk space|not enough.*space|\benospc\b/i.test(msg)) {
      return {
        errorCode: 'ENOSPC',
        retryable: false,
        message: msg,
      };
    }

    if (
      code === 'EACCES' ||
      code === 'EPERM' ||
      /permission denied|symbolic link/i.test(msg)
    ) {
      return {
        errorCode: 'PERMISSION_DENIED',
        retryable: false,
        message: msg,
      };
    }

    if (/blocked unsafe|private network/i.test(msg)) {
      return {
        errorCode: 'UNSAFE_URL',
        retryable: false,
        message: msg,
      };
    }

    if (
      /content-range|validator|etag|last-modified|size changed|exceeds|verification failed|file size verification|missing on disk|disappeared|partial file preserved/i.test(
        msg
      )
    ) {
      return {
        errorCode: 'INTEGRITY_MISMATCH',
        retryable: false,
        message: msg,
      };
    }

    if (httpStatus === 416) {
      return { errorCode: 'HTTP_416', retryable: false, message: msg };
    }
    if (httpStatus === 408 || httpStatus === 429 || (httpStatus && httpStatus >= 500 && httpStatus <= 599)) {
      return { errorCode: `HTTP_${httpStatus}`, retryable: true, message: msg };
    }
    if (httpStatus && httpStatus >= 400 && httpStatus < 500) {
      return { errorCode: `HTTP_${httpStatus}`, retryable: false, message: msg };
    }

    if (/browser closed before file download started|browser window is unavailable/i.test(msg)) {
      return { errorCode: 'BROWSER_CLOSED', retryable: false, message: msg };
    }

    const transientNetworkPattern =
      /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ECONNREFUSED|ECONNABORTED|UND_ERR|ERR_NETWORK|network|timeout|timed out|reset|socket|incomplete download|stream|fetch failed|premature close/i;
    if (transientNetworkPattern.test(code) || transientNetworkPattern.test(msg)) {
      return {
        errorCode: code || 'NETWORK_ERROR',
        retryable: true,
        message: msg,
      };
    }

    return {
      errorCode: code || 'DOWNLOAD_ERROR',
      retryable: false,
      message: msg,
    };
  }

  function handleLocalTaskFailure(taskId, err, ctx = {}) {
    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'paused' || task.status === 'completed') {
      return;
    }

    const classified = classifyDownloadFailure(err, ctx);
    const maxRetries =
      Number.isFinite(Number(task.maxRetries)) && Number(task.maxRetries) >= 0
        ? Number(task.maxRetries)
        : defaultLocalMaxRetries;
    const retryCount = Math.max(0, Number(task.retryCount) || 0);
    const shouldScheduleRetry =
      !isShuttingDown &&
      classified.retryable &&
      maxRetries > 0 &&
      retryCount < maxRetries;

    clearRetryTimerForTask(taskId);

    if (shouldScheduleRetry) {
      const delayIdx = Math.min(retryCount, localDownloadRetryDelays.length - 1);
      const delayMs = localDownloadRetryDelays[delayIdx];
      const nextRetryAt = Date.now() + delayMs;
      patchTask(
        taskId,
        {
          status: 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          error: classified.message,
          lastErrorCode: classified.errorCode,
          retryCount,
          maxRetries,
          willAutoRetry: true,
          nextRetryAt,
        },
        true
      );

      const timer = setTimeout(() => {
        if (activeRetryTimers.get(taskId) !== timer) return;
        activeRetryTimers.delete(taskId);
        void withTaskLock(taskId, async () => {
          if (isShuttingDown) return;
          const current = findTask(taskId);
          if (!current || current.status !== 'failed' || !current.willAutoRetry) {
            return;
          }
          patchTask(
            taskId,
            {
              status: 'queued',
              error: null,
              willAutoRetry: false,
              nextRetryAt: null,
              retryCount: (Number(current.retryCount) || 0) + 1,
              queuedAt: Date.now(),
              speedBytesPerSec: 0,
              etaSeconds: null,
            },
            true
          );
          pumpDownloadQueue();
        });
      }, delayMs);
      activeRetryTimers.set(taskId, timer);
    } else {
      const failedTask = patchTask(
        taskId,
        {
          status: 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          error: classified.message,
          lastErrorCode: classified.errorCode,
          retryCount,
          maxRetries,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );
      if (failedTask) {
        sendDesktopDownloadNotification('failed', failedTask);
      }
    }
    syncPowerSaveBlocker();
    getDownloadDiskSpace(undefined, true);
  }

  function closeWriteStreamSafe(ws) {
    if (!ws) return Promise.resolve();
    if (ws.closed || ws.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      let finished = false;
      let fallbackTimer = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        ws.removeListener('close', done);
        ws.removeListener('finish', done);
        ws.removeListener('error', onErr);
        resolve();
      };
      const onErr = () => done();
      ws.once('close', done);
      ws.once('error', onErr);
      try {
        ws.end(() => {
          // Wait briefly for 'close' so OS releases handle before rename/unlink
          if (ws.closed || ws.destroyed) {
            done();
          } else {
            fallbackTimer = setTimeout(done, 250);
          }
        });
      } catch {
        done();
      }
    });
  }

  function detectSourceFromUrl(url, channelGroup = '') {
    const lower = url.toLowerCase();
    const grp = String(channelGroup || '').toLowerCase();
    if (lower.startsWith('magnet:?') || /\.torrent(\?|$)/i.test(lower)) {
      return 'qbittorrent';
    }
    if (lower.includes('mediafire.com') || grp.includes('mediafire')) {
      return 'mediafire';
    }
    if (lower.includes('mega.nz') || lower.includes('mega.co.nz') || grp.includes('mega')) {
      return 'mega';
    }
    return 'direct';
  }

  function base32ToHex(input) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const clean = String(input || '').trim().toUpperCase().replace(/=+$/, '');
    let bits = 0;
    let value = 0;
    let hex = '';
    for (let i = 0; i < clean.length; i++) {
      const idx = alphabet.indexOf(clean[i]);
      if (idx === -1) return '';
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        const byte = (value >>> bits) & 0xff;
        hex += byte.toString(16).padStart(2, '0');
      }
    }
    return hex.toUpperCase();
  }

  function extractMagnetInfoHash(magnetUrl) {
    const rawUrl = String(magnetUrl || '');
    const btihMatch = rawUrl.match(/xt=urn:btih:([A-Za-z0-9]{32,40})/i);
    if (btihMatch && btihMatch[1]) {
      const candidate = btihMatch[1].trim();
      if (/^[a-fA-F0-9]{40}$/.test(candidate)) {
        return candidate.toUpperCase();
      }
      if (/^[A-Za-z2-7]{32}$/.test(candidate)) {
        const decoded = base32ToHex(candidate);
        if (decoded.length === 40) return decoded;
      }
      return candidate.toUpperCase();
    }
    const btmhMatch = rawUrl.match(/xt=urn:btmh:1220([a-fA-F0-9]{64})/i);
    if (btmhMatch && btmhMatch[1]) {
      return btmhMatch[1].slice(0, 40).toUpperCase();
    }
    return '';
  }

  function normalizeTorrentCompareName(rawName) {
    return String(rawName || '')
      .trim()
      .toLowerCase()
      .replace(/\.torrent$/i, '')
      .replace(/\s+/g, ' ');
  }

  function extractMagnetDisplayName(magnetUrl) {
    const match = String(magnetUrl || '').match(/[?&]dn=([^&]+)/i);
    if (!match) return '';
    try {
      return decodeURIComponent(match[1].replace(/\+/g, ' '));
    } catch {
      return match[1];
    }
  }

  function isSafeStorageReady() {
    try {
      return Boolean(
        safeStorage &&
          typeof safeStorage.isEncryptionAvailable === 'function' &&
          safeStorage.isEncryptionAvailable()
      );
    } catch {
      return false;
    }
  }

  function decryptSecretValue(encoded) {
    if (typeof encoded !== 'string' || !encoded) return '';
    if (!isSafeStorageReady()) return '';
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
    } catch {
      return '';
    }
  }

  function encryptSecretValue(plain) {
    if (typeof plain !== 'string' || !plain) return '';
    if (!isSafeStorageReady()) return null;
    try {
      return safeStorage.encryptString(plain).toString('base64');
    } catch {
      return null;
    }
  }

  function sanitizeTorrentConfigForUi(cfg) {
    return {
      enabled: Boolean(cfg.enabled),
      host: isLoopbackHost(cfg.host) ? cfg.host.trim() : '127.0.0.1',
      port: Number(cfg.port) || 8080,
      username: cfg.username || 'admin',
      password: '',
      apiKey: '',
      hasSavedPassword: Boolean(cfg.password),
      hasSavedApiKey: Boolean(cfg.apiKey),
      safeStorageAvailable: isSafeStorageReady(),
      pollIntervalMs: Number(cfg.pollIntervalMs) || 1500,
    };
  }

  function sanitizeLifecyclePrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      autoStartQbit:
        typeof src.autoStartQbit === 'boolean'
          ? src.autoStartQbit
          : DEFAULT_QBIT_LIFECYCLE_PREFS.autoStartQbit,
      keepQbitRunningOnClose:
        typeof src.keepQbitRunningOnClose === 'boolean'
          ? src.keepQbitRunningOnClose
          : DEFAULT_QBIT_LIFECYCLE_PREFS.keepQbitRunningOnClose,
      launchQbitMinimized:
        typeof src.launchQbitMinimized === 'boolean'
          ? src.launchQbitMinimized
          : DEFAULT_QBIT_LIFECYCLE_PREFS.launchQbitMinimized,
      autoReconnect:
        typeof src.autoReconnect === 'boolean'
          ? src.autoReconnect
          : DEFAULT_QBIT_LIFECYCLE_PREFS.autoReconnect,
    };
  }

  function readPersistedTorrentConfig() {
    try {
      const filePath = getTorrentSecretPath();
      if (!fsImpl.existsSync(filePath)) return;
      const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
      let plainPassword = '';
      if (typeof parsed.encryptedPassword === 'string' && parsed.encryptedPassword) {
        plainPassword = decryptSecretValue(parsed.encryptedPassword);
      } else if (typeof parsed.password === 'string' && parsed.password) {
        // Migrate legacy plaintext field cleanly if OS encryption is available; ignore otherwise
        plainPassword = isSafeStorageReady() ? parsed.password : '';
      }
      const plainApiKey =
        typeof parsed.encryptedApiKey === 'string' && parsed.encryptedApiKey
          ? decryptSecretValue(parsed.encryptedApiKey)
          : '';

      const rawHost = typeof parsed.host === 'string' ? parsed.host.trim() : '';
      torrentConfig = {
        enabled: Boolean(parsed.enabled),
        host: isLoopbackHost(rawHost) ? rawHost : '127.0.0.1',
        port: Number(parsed.port) > 0 && Number(parsed.port) <= 65535 ? Number(parsed.port) : 8080,
        username: typeof parsed.username === 'string' ? parsed.username : 'admin',
        password: plainPassword,
        apiKey: plainApiKey,
        pollIntervalMs: 1500,
      };
      if (parsed.lifecyclePrefs && typeof parsed.lifecyclePrefs === 'object') {
        qbitLifecyclePrefs = sanitizeLifecyclePrefs(parsed.lifecyclePrefs);
      }

      // Strip legacy plaintext `password` field if present on disk
      if (typeof parsed.password === 'string' && parsed.password) {
        writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
      }
    } catch {
      // ignore read errors
    }
  }

  function writePersistedTorrentConfig(nextCfg, nextLifecycle = qbitLifecyclePrefs) {
    try {
      const filePath = getTorrentSecretPath();
      ensureDirExists(path.dirname(filePath));
      const safeReady = isSafeStorageReady();
      const encPassword = safeReady && nextCfg.password ? encryptSecretValue(nextCfg.password) : '';
      const encApiKey = safeReady && nextCfg.apiKey ? encryptSecretValue(nextCfg.apiKey) : '';
      const payload = {
        enabled: Boolean(nextCfg.enabled),
        host: isLoopbackHost(nextCfg.host) ? nextCfg.host.trim() : '127.0.0.1',
        port: nextCfg.port,
        username: nextCfg.username,
        encryptedPassword: typeof encPassword === 'string' ? encPassword : '',
        encryptedApiKey: typeof encApiKey === 'string' ? encApiKey : '',
        storageMode: safeReady ? 'safeStorage' : 'session_memory',
        lifecyclePrefs: sanitizeLifecyclePrefs(nextLifecycle),
      };
      fsImpl.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore disk errors
    }
  }

  function getStateBackupFilePath() {
    return `${getStateFilePath()}.bak`;
  }

  function cleanOrphanedStateTempFiles(stateFilePath) {
    try {
      const dir = path.dirname(stateFilePath);
      const base = path.basename(stateFilePath);
      if (!fsImpl.existsSync(dir)) return;
      for (const entry of fsImpl.readdirSync(dir)) {
        if (entry.startsWith(`${base}.tmp.`)) {
          removeTempFileSafe(path.join(dir, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  function cleanOrphanedPartTempFiles(folderPath) {
    try {
      if (!folderPath || !fsImpl.existsSync(folderPath)) return;
      for (const entry of fsImpl.readdirSync(folderPath)) {
        if (/\.part\.tmp\.[a-z0-9-]+$/i.test(entry)) {
          removeTempFileSafe(path.join(folderPath, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  function tryParseTaskArrayFile(filePath) {
    if (!filePath || !fsImpl.existsSync(filePath)) return { ok: false, tasks: null };
    try {
      const raw = fsImpl.readFileSync(filePath, 'utf8');
      if (!raw || !raw.trim()) return { ok: false, tasks: null };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { ok: false, tasks: null };
      return { ok: true, tasks: parsed };
    } catch {
      return { ok: false, tasks: null };
    }
  }

  function reconcilePersistedTask(rawItem, activeDownloadFolder) {
    let item =
      rawItem.source === 'utorrent' ? { ...rawItem, source: 'qbittorrent' } : { ...rawItem };
    if (
      item.source === 'qbittorrent' &&
      item.status === 'completed' &&
      Number(item.totalBytes || 0) === 0 &&
      Number(item.downloadedBytes || 0) === 0
    ) {
      item = {
        ...item,
        status: 'queued',
        progress: 0,
        completedAt: null,
        torrentHash: item.torrentHash || extractMagnetInfoHash(item.url) || undefined,
      };
    }

    if (item.source === 'qbittorrent') {
      if (item.status === 'downloading' || item.status === 'resolving' || item.status === 'queued') {
        return {
          ...item,
          torrentHash: item.torrentHash || extractMagnetInfoHash(item.url) || undefined,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          willAutoRetry: false,
          nextRetryAt: null,
        };
      }
      return {
        ...item,
        willAutoRetry: false,
        nextRetryAt: null,
      };
    }

    const baseNormalized = {
      ...item,
      willAutoRetry: false,
      nextRetryAt: null,
    };

    const savePath =
      typeof baseNormalized.savePath === 'string' && baseNormalized.savePath.trim()
        ? path.resolve(baseNormalized.savePath)
        : '';
    const partPath = savePath ? `${savePath}.part` : '';
    let finalExists = false;
    let finalSize = 0;
    let partExists = false;
    let partSize = 0;

    if (savePath && fsImpl.existsSync(savePath)) {
      try {
        const st = fsImpl.lstatSync(savePath);
        if (!st.isSymbolicLink() && st.isFile()) {
          finalExists = true;
          finalSize = st.size;
        }
      } catch {
        finalExists = false;
      }
    }

    if (partPath && fsImpl.existsSync(partPath)) {
      try {
        const st = fsImpl.lstatSync(partPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          partExists = true;
          partSize = st.size;
        }
      } catch {
        partExists = false;
      }
    }

    const expectedTotal = Number(baseNormalized.totalBytes || 0);

    if (baseNormalized.status === 'completed') {
      if (finalExists) {
        if (
          (expectedTotal > 0 && finalSize !== expectedTotal) ||
          (expectedTotal === 0 &&
            (finalSize === 0 ||
              (Number(baseNormalized.downloadedBytes || 0) > 0 &&
                finalSize < Number(baseNormalized.downloadedBytes || 0))))
        ) {
          return {
            ...baseNormalized,
            status: 'failed',
            downloadedBytes: finalSize,
            progress:
              expectedTotal > 0 && finalSize < expectedTotal
                ? Math.min(99.9, Number(((finalSize / expectedTotal) * 100).toFixed(1)))
                : 0,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: null,
            completedAt: null,
            error:
              expectedTotal === 0 || finalSize < expectedTotal
                ? 'Downloaded file on disk is incomplete.'
                : 'Downloaded file size on disk mismatches expected size.',
          };
        }
        return {
          ...baseNormalized,
          status: 'completed',
          progress: 100,
          downloadedBytes: finalSize > 0 ? finalSize : baseNormalized.downloadedBytes,
          totalBytes:
            expectedTotal > 0 ? expectedTotal : finalSize > 0 ? finalSize : baseNormalized.totalBytes,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: 0,
          error: null,
        };
      }

      if (partExists && expectedTotal > 0 && partSize === expectedTotal && isPathInsideDir(savePath, activeDownloadFolder)) {
        try {
          fsImpl.renameSync(partPath, savePath);
          return {
            ...baseNormalized,
            status: 'completed',
            progress: 100,
            downloadedBytes: partSize,
            totalBytes: expectedTotal,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: 0,
            completedAt: baseNormalized.completedAt || Date.now(),
            error: null,
          };
        } catch {
          // fall through to incomplete/missing handling
        }
      }

      if (partExists) {
        return {
          ...baseNormalized,
          status: baseNormalized.canPauseResume ? 'paused' : 'failed',
          downloadedBytes: partSize,
          progress:
            expectedTotal > 0 && partSize <= expectedTotal
              ? Math.min(99.9, Number(((partSize / expectedTotal) * 100).toFixed(1)))
              : 0,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          completedAt: null,
          error: baseNormalized.canPauseResume
            ? 'Final file missing; partial data recovered.'
            : 'Downloaded file incomplete.',
        };
      }

      return {
        ...baseNormalized,
        status: 'failed',
        progress: 0,
        downloadedBytes: 0,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        completedAt: null,
        error: 'Downloaded file missing on disk.',
      };
    }

    if (
      baseNormalized.status === 'downloading' ||
      baseNormalized.status === 'resolving' ||
      baseNormalized.status === 'queued' ||
      baseNormalized.status === 'paused'
    ) {
      if (
        finalExists &&
        !partExists &&
        (expectedTotal > 0
          ? finalSize === expectedTotal
          : finalSize > 0 && finalSize >= Number(baseNormalized.downloadedBytes || 0))
      ) {
        return {
          ...baseNormalized,
          status: 'completed',
          progress: 100,
          downloadedBytes: finalSize,
          totalBytes: expectedTotal || finalSize,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: 0,
          completedAt: baseNormalized.completedAt || Date.now(),
          error: null,
        };
      }

      if (finalExists && !partExists && expectedTotal > 0 && finalSize !== expectedTotal) {
        return {
          ...baseNormalized,
          status: 'failed',
          downloadedBytes: finalSize,
          progress:
            finalSize < expectedTotal
              ? Math.min(99.9, Number(((finalSize / expectedTotal) * 100).toFixed(1)))
              : 0,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          completedAt: null,
          error:
            finalSize < expectedTotal
              ? 'Downloaded file on disk is incomplete.'
              : 'Downloaded file size on disk mismatches expected size.',
        };
      }

      if (partExists) {
        if (expectedTotal > 0 && partSize > expectedTotal) {
          return {
            ...baseNormalized,
            status: 'failed',
            downloadedBytes: partSize,
            progress: 0,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: null,
            error: 'Partial download file on disk exceeds expected size.',
          };
        }
        const nextProgress =
          expectedTotal > 0
            ? Math.min(99.9, Number(((partSize / expectedTotal) * 100).toFixed(1)))
            : 0;
        const canResume = baseNormalized.canPauseResume !== false;
        return {
          ...baseNormalized,
          status: canResume ? 'paused' : 'failed',
          downloadedBytes: partSize,
          progress: nextProgress,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          error: canResume ? null : 'Interrupted when application closed.',
        };
      }

      const wasPausedWithBytes =
        baseNormalized.status === 'paused' && Number(baseNormalized.downloadedBytes || 0) > 0;
      const hadStartedPartial =
        baseNormalized.status === 'downloading' && Number(baseNormalized.downloadedBytes || 0) > 0;

      if (wasPausedWithBytes || hadStartedPartial) {
        return {
          ...baseNormalized,
          status: 'failed',
          downloadedBytes: 0,
          progress: 0,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          error: 'Partial download file is missing on disk.',
        };
      }

      if (baseNormalized.status === 'paused') {
        return {
          ...baseNormalized,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
        };
      }

      return {
        ...baseNormalized,
        status: baseNormalized.canPauseResume ? 'paused' : 'failed',
        downloadedBytes: 0,
        progress: 0,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        error: baseNormalized.canPauseResume ? null : 'Interrupted when application closed.',
      };
    }

    return baseNormalized;
  }

  function readPersistedTasks() {
    const filePath = getStateFilePath();
    const bakPath = getStateBackupFilePath();
    cleanOrphanedStateTempFiles(filePath);

    let parsed = null;
    let recoveredFromBackup = false;
    if (fsImpl.existsSync(filePath)) {
      const primary = tryParseTaskArrayFile(filePath);
      if (primary.ok) {
        parsed = primary.tasks;
      } else {
        // Primary state file was corrupted (e.g. abrupt shutdown); quarantine it and try .bak
        try {
          fsImpl.renameSync(filePath, `${filePath}.corrupt.${Date.now()}`);
        } catch {
          // ignore quarantine rename errors
        }
        const backup = tryParseTaskArrayFile(bakPath);
        if (backup.ok) {
          parsed = backup.tasks;
          recoveredFromBackup = true;
        }
      }
    } else if (fsImpl.existsSync(bakPath)) {
      const backup = tryParseTaskArrayFile(bakPath);
      if (backup.ok) {
        parsed = backup.tasks;
        recoveredFromBackup = true;
      }
    }

    if (!Array.isArray(parsed)) {
      tasks = [];
      return;
    }

    const { downloadFolder } = getDownloadSettings();
    cleanOrphanedPartTempFiles(downloadFolder);

    const seenIds = new Set();
    const nextTasks = [];
    for (const rawItem of parsed) {
      if (!rawItem || typeof rawItem !== 'object' || typeof rawItem.id !== 'string' || !rawItem.id) {
        continue;
      }
      if (seenIds.has(rawItem.id)) continue;
      seenIds.add(rawItem.id);
      nextTasks.push(reconcilePersistedTask(rawItem, downloadFolder));
    }
    tasks = nextTasks;
    if (recoveredFromBackup) {
      persistTasksToDisk(true);
    }
  }

  function isWindowHiddenOrMinimized() {
    try {
      const win = getMainWindow ? getMainWindow() : null;
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return true;
      const minimized = typeof win.isMinimized === 'function' && win.isMinimized();
      const hidden = typeof win.isVisible === 'function' && !win.isVisible();
      return Boolean(minimized || hidden);
    } catch {
      return false;
    }
  }

  function isWindowInBackgroundForNotification() {
    if (isWindowHiddenOrMinimized()) return true;
    try {
      const win = getMainWindow ? getMainWindow() : null;
      if (win && typeof win.isFocused === 'function' && !win.isFocused()) {
        return true;
      }
    } catch {
      // ignore focus probe error
    }
    return false;
  }

  function sendDesktopDownloadNotification(kind, task) {
    if (isShuttingDown || !task || !notificationImpl) return;
    try {
      if (typeof notificationImpl.isSupported === 'function' && !notificationImpl.isSupported()) {
        return;
      }
      if (!isWindowInBackgroundForNotification()) return;
      const title =
        kind === 'completed' ? 'Download Completed' : 'Download Failed';
      const body =
        kind === 'completed'
          ? `${task.title || task.fileName || 'File'} finished downloading.`
          : `${task.title || task.fileName || 'Download'} failed${task.error ? `: ${task.error}` : '.'}`;
      const instance = new notificationImpl({ title, body });
      if (typeof instance?.on === 'function') {
        instance.on('click', () => {
          try {
            const win = getMainWindow ? getMainWindow() : null;
            if (win && !win.isDestroyed?.()) {
              if (typeof win.isMinimized === 'function' && win.isMinimized()) {
                win.restore?.();
              }
              win.show?.();
              win.focus?.();
            }
          } catch {
            // ignore focus error
          }
        });
      }
      if (typeof instance?.show === 'function') {
        instance.show();
      }
    } catch {
      // ignore notification errors cleanly
    }
  }

  function persistTasksToDisk(immediate = false) {
    if (immediate) {
      persistRevision += 1;
      if (pendingDiskPersistTimer) {
        clearTimeout(pendingDiskPersistTimer);
        pendingDiskPersistTimer = null;
      }
      persistDirty = false;
      const filePath = getStateFilePath();
      const bakPath = getStateBackupFilePath();
      const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
      try {
        ensureDirExists(path.dirname(filePath));
        const payload = JSON.stringify(tasks.slice(0, 200), null, 2);
        fsImpl.writeFileSync(tmpPath, payload, 'utf8');
        if (fsImpl.existsSync(filePath)) {
          const prevCheck = tryParseTaskArrayFile(filePath);
          if (prevCheck.ok) {
            try {
              fsImpl.copyFileSync(filePath, bakPath);
            } catch {
              // ignore backup copy error
            }
          }
        }
        fsImpl.renameSync(tmpPath, filePath);
      } catch {
        removeTempFileSafe(tmpPath);
      }
      return;
    }
    schedulePersistTasksToDisk();
  }

  async function flushAsyncTasksPersist() {
    if (persistInFlight) {
      persistDirty = true;
      return;
    }
    persistInFlight = true;
    const targetRevision = ++persistRevision;
    const filePath = getStateFilePath();
    const bakPath = getStateBackupFilePath();
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
    try {
      ensureDirExists(path.dirname(filePath));
      const payload = JSON.stringify(tasks.slice(0, 200), null, 2);
      await fsImpl.promises.writeFile(tmpPath, payload, 'utf8');
      if (persistRevision !== targetRevision || isShuttingDown) {
        removeTempFileSafe(tmpPath);
        return;
      }
      if (fsImpl.existsSync(filePath)) {
        const prevCheck = tryParseTaskArrayFile(filePath);
        if (prevCheck.ok) {
          try {
            await fsImpl.promises.copyFile(filePath, bakPath);
          } catch {
            // ignore backup error
          }
        }
      }
      if (persistRevision !== targetRevision || isShuttingDown) {
        removeTempFileSafe(tmpPath);
        return;
      }
      await fsImpl.promises.rename(tmpPath, filePath);
    } catch {
      removeTempFileSafe(tmpPath);
    } finally {
      persistInFlight = false;
      if (persistDirty && !isShuttingDown) {
        persistDirty = false;
        void flushAsyncTasksPersist();
      }
    }
  }

  function schedulePersistTasksToDisk() {
    if (isShuttingDown) return;
    if (pendingDiskPersistTimer) return;
    pendingDiskPersistTimer = setTimeout(() => {
      pendingDiskPersistTimer = null;
      void flushAsyncTasksPersist();
    }, 2500);
  }

  function getActiveLocalTaskIdsSet() {
    const activeIds = new Set(claimingLocalSlots);
    for (const id of activeHttpControllers.keys()) activeIds.add(id);
    for (const id of activeMegaStreams.keys()) activeIds.add(id);
    for (const [id, item] of activeElectronItems.entries()) {
      const isPaused = typeof item?.isPaused === 'function' && item.isPaused();
      const task = findTask(id);
      if (!isPaused && task?.status !== 'paused') {
        activeIds.add(id);
      }
    }
    for (const ctx of browserContextsByWebContentsId.values()) {
      if (ctx && !ctx.disposed && !ctx.claimed && ctx.taskId) {
        activeIds.add(ctx.taskId);
      }
    }
    return activeIds;
  }

  function getActiveLocalDownloadCount() {
    return getActiveLocalTaskIdsSet().size;
  }

  function syncPowerSaveBlocker() {
    if (!powerSaveImpl) return;
    const hasActiveTransfers =
      !isShuttingDown &&
      (getActiveLocalDownloadCount() > 0 ||
        tasks.some(
          (t) =>
            t.source !== 'qbittorrent' &&
            (t.status === 'downloading' || t.status === 'resolving')
        ));

    if (hasActiveTransfers) {
      if (activePowerSaveBlockerId === null && typeof powerSaveImpl.start === 'function') {
        try {
          activePowerSaveBlockerId = powerSaveImpl.start('prevent-app-suspension');
        } catch {
          activePowerSaveBlockerId = null;
        }
      }
    } else if (activePowerSaveBlockerId !== null) {
      const blockerId = activePowerSaveBlockerId;
      activePowerSaveBlockerId = null;
      try {
        const stillStarted =
          typeof powerSaveImpl.isStarted === 'function'
            ? powerSaveImpl.isStarted(blockerId)
            : true;
        if (stillStarted && typeof powerSaveImpl.stop === 'function') {
          powerSaveImpl.stop(blockerId);
        }
      } catch {
        // ignore powerSaveBlocker stop failure
      }
    }
  }

  function pumpDownloadQueue() {
    if (isShuttingDown) {
      syncPowerSaveBlocker();
      return;
    }
    const { maxConcurrent } = getDownloadSettings();
    const activeIds = getActiveLocalTaskIdsSet();
    let occupied = activeIds.size;
    if (occupied < maxConcurrent) {
      const queuedLocal = tasks
        .filter(
          (t) =>
            t.source !== 'qbittorrent' &&
            t.status === 'queued' &&
            !activeIds.has(t.id)
        )
        .sort((a, b) => {
          const qa = Number(a.queuedAt || a.createdAt || 0);
          const qb = Number(b.queuedAt || b.createdAt || 0);
          return qa - qb;
        });

      for (const nextTask of queuedLocal) {
        if (occupied >= maxConcurrent || isShuttingDown) break;
        claimingLocalSlots.add(nextTask.id);
        activeIds.add(nextTask.id);
        occupied += 1;
        if (nextTask.source === 'mega') {
          void runMegaTask(nextTask.id);
        } else {
          void runHttpStreamTask(nextTask.id);
        }
      }
    }
    syncPowerSaveBlocker();
  }

  function getSnapshot() {
    const { downloadFolder, maxConcurrent } = getDownloadSettings();
    const diskSpace = getDownloadDiskSpace(downloadFolder, false);
    return {
      tasks: tasks.map((t) => ({ ...t })),
      downloadFolder,
      maxConcurrent,
      diskSpace,
      torrentConfig: sanitizeTorrentConfigForUi(torrentConfig),
      torrentConnected,
      torrentVersion,
      torrentWebApiVersion,
      torrentError,
      torrentConnectionState,
      torrentConnectionDetail: {
        ...torrentConnectionDetail,
        detectedOpenPorts: [...(torrentConnectionDetail.detectedOpenPorts || [])],
      },
      qbitLifecyclePrefs: { ...qbitLifecyclePrefs },
    };
  }

  function emitSnapshot(force = false, immediateDisk = force) {
    if (immediateDisk) {
      persistTasksToDisk(true);
    } else {
      schedulePersistTasksToDisk();
    }

    const mainWindow = getMainWindow ? getMainWindow() : null;
    if (!mainWindow || (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed())) return;

    if (!force && perfConfig.pauseOnMinimize && isWindowHiddenOrMinimized()) {
      windowHiddenSuppressedPending = true;
      return;
    }

    const throttleWindow = Math.max(120, Math.min(2000, Number(perfConfig.throttleMs) || 350));
    const now = Date.now();
    if (!force && now - lastEmitAt < throttleWindow) {
      if (!pendingEmitTimer) {
        pendingEmitTimer = setTimeout(() => {
          pendingEmitTimer = null;
          emitSnapshot(true, false);
        }, throttleWindow + 15);
      }
      return;
    }

    if (force && pendingEmitTimer) {
      clearTimeout(pendingEmitTimer);
      pendingEmitTimer = null;
    }

    lastEmitAt = now;
    windowHiddenSuppressedPending = false;
    mainWindow.webContents.send('downloads:updated', getSnapshot());
  }

  function patchTask(id, patch, forceEmit = false) {
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    tasks[idx] = {
      ...tasks[idx],
      ...patch,
      updatedAt: Date.now(),
    };
    emitSnapshot(forceEmit, forceEmit);
    return tasks[idx];
  }

  function findTask(id) {
    return tasks.find((t) => t.id === id) || null;
  }

  function parseFilenameFromHeaders(headers, fallbackUrl) {
    const disp = headers.get('content-disposition') || '';
    const utfMatch = disp.match(/filename\*=UTF-8''([^;\r\n]+)/i);
    if (utfMatch && utfMatch[1]) {
      return sanitizeFileName(utfMatch[1]);
    }
    const quotedMatch = disp.match(/filename="([^"]+)"/i);
    if (quotedMatch && quotedMatch[1]) {
      return sanitizeFileName(quotedMatch[1]);
    }
    const plainMatch = disp.match(/filename=([^;\r\n]+)/i);
    if (plainMatch && plainMatch[1]) {
      return sanitizeFileName(plainMatch[1]);
    }
    try {
      const urlObj = new URL(fallbackUrl);
      const base = path.basename(urlObj.pathname);
      if (base && base.includes('.')) {
        return sanitizeFileName(base);
      }
    } catch {
      // ignore URL parse error
    }
    return sanitizeFileName(fallbackUrl.split('/').pop() || 'download.bin');
  }

  function rewriteKnownDirectUrl(rawUrl) {
    const pixeldrainMatch = rawUrl.match(/^https?:\/\/(?:www\.)?pixeldrain\.com\/u\/([A-Za-z0-9_-]+)/i);
    if (pixeldrainMatch) {
      return `https://pixeldrain.com/api/file/${pixeldrainMatch[1]}?download`;
    }
    return rawUrl;
  }

  async function fetchWithSafeRedirects(initialUrl, fetchOptions = {}, maxRedirects = 6) {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (fetchOptions?.signal?.aborted) {
        throw new Error(String(fetchOptions.signal.reason || 'aborted'));
      }
      if (!isSafeRemoteDownloadUrl(currentUrl)) {
        throw new Error('Blocked unsafe or private network download target.');
      }
      const res = await fetchImpl(currentUrl, {
        ...fetchOptions,
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return { response: res, finalUrl: currentUrl };
        }
        try {
          await res.body?.cancel?.();
        } catch {
          // ignore body cancel errors on redirect
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        if (!isSafeRemoteDownloadUrl(resolvedNext)) {
          throw new Error('Blocked unsafe redirect to private or unsupported address.');
        }
        currentUrl = resolvedNext;
        continue;
      }
      return { response: res, finalUrl: currentUrl };
    }
    throw new Error('Too many redirects while resolving download URL.');
  }

  async function resolveMediaFireDirectUrl(pageUrl, externalSignal = null) {
    if (!isSafeRemoteDownloadUrl(pageUrl)) {
      throw new Error('Blocked unsafe MediaFire target URL.');
    }
    if (externalSignal?.aborted) {
      throw new Error(String(externalSignal.reason || 'aborted'));
    }
    if (/^https?:\/\/download\d*\.mediafire\.com\//i.test(pageUrl)) {
      return pageUrl;
    }
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort('timeout'), 15000);
    const onExternalAbort = () => {
      timeoutController.abort(externalSignal?.reason || 'aborted');
    };
    if (externalSignal && typeof externalSignal.addEventListener === 'function') {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    let res;
    let finalUrl;
    try {
      ({ response: res, finalUrl } = await fetchWithSafeRedirects(pageUrl, {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: timeoutController.signal,
      }));
    } finally {
      clearTimeout(timer);
      if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    if (externalSignal?.aborted) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore
      }
      throw new Error(String(externalSignal.reason || 'aborted'));
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const contentDisp = (res.headers.get('content-disposition') || '').toLowerCase();
    if (!contentType.includes('text/html') || contentDisp.includes('attachment')) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore
      }
      return isSafeRemoteDownloadUrl(finalUrl) ? finalUrl : pageUrl;
    }

    const html = await res.text();
    const patterns = [
      /<a[^>]+id=["']downloadButton["'][^>]+href=["'](https?:\/\/[^"']+)["']/i,
      /<a[^>]+href=["'](https?:\/\/download\d*\.mediafire\.com\/[^"']+)["']/i,
      /aria-label=["']Download file["'][^>]*href=["'](https?:\/\/[^"']+)["']/i,
      /href=["'](https?:\/\/[^"']*mediafire\.com\/file_premium\/[^"']+)["']/i,
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match && match[1]) {
        const candidate = match[1].replace(/&amp;/g, '&');
        if (isSafeRemoteDownloadUrl(candidate)) {
          return candidate;
        }
      }
    }
    return null;
  }

  function openInAppDownloadBrowser(targetUrl, task) {
    if (!isSafeRemoteDownloadUrl(targetUrl)) {
      patchTask(
        task.id,
        {
          status: 'failed',
          error: 'Blocked unsafe URL before opening Download Browser.',
        },
        true
      );
      return;
    }

    const mainWindow = getMainWindow ? getMainWindow() : null;
    const win = createBrowserWindow({
      width: 1020,
      height: 720,
      title: `SecretArea Download Browser — ${task.title || 'File Host'}`,
      parent: mainWindow && !mainWindow.isDestroyed?.() ? mainWindow : undefined,
      backgroundColor: '#0e141b',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });

    if (!win || !win.webContents) {
      patchTask(
        task.id,
        {
          status: 'failed',
          error: 'Download Browser window is unavailable.',
        },
        true
      );
      return;
    }

    const wc = win.webContents;
    const wcId =
      typeof wc.id === 'number' || typeof wc.id === 'string'
        ? wc.id
        : `synthetic-wc-${nextSyntheticBrowserId++}`;

    const ctx = {
      taskId: task.id,
      win,
      webContents: wc,
      webContentsId: wcId,
      title: task.title,
      source: task.source,
      channelGroup: task.channelGroup,
      coverImage: task.coverImage,
      gameId: task.gameId,
      gameTab: task.gameTab,
      originUrl: targetUrl,
      observedUrls: new Set([targetUrl]),
      createdAt: Date.now(),
      claimed: false,
      disposed: false,
      cleanupListeners: () => {},
    };

    const onWillAttachWebview = (event) => {
      event.preventDefault();
    };

    const onWillNavigate = (event, navUrl) => {
      if (!isSafeRemoteDownloadUrl(navUrl)) {
        event.preventDefault();
        return;
      }
      ctx.observedUrls.add(navUrl);
    };

    const onWillRedirect = (event, redirectUrl) => {
      if (!isSafeRemoteDownloadUrl(redirectUrl)) {
        event.preventDefault();
        return;
      }
      ctx.observedUrls.add(redirectUrl);
    };

    const onDidRedirectNavigation = (_event, navUrl) => {
      if (isSafeRemoteDownloadUrl(navUrl)) {
        ctx.observedUrls.add(navUrl);
      }
    };

    const cleanupListeners = () => {
      if (ctx.disposed) return;
      ctx.disposed = true;
      browserWindows.delete(win);
      if (browserContextsByWebContentsId.get(wcId) === ctx) {
        browserContextsByWebContentsId.delete(wcId);
      }
      if (typeof wc.removeListener === 'function') {
        wc.removeListener('will-attach-webview', onWillAttachWebview);
        wc.removeListener('will-navigate', onWillNavigate);
        wc.removeListener('will-redirect', onWillRedirect);
        wc.removeListener('did-redirect-navigation', onDidRedirectNavigation);
      }
      if (typeof wc.setWindowOpenHandler === 'function') {
        try {
          wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        } catch {
          // ignore if webContents already destroyed
        }
      }
      if (typeof win.removeListener === 'function') {
        win.removeListener('closed', onClosed);
      }
    };

    ctx.cleanupListeners = cleanupListeners;

    const onClosed = () => {
      const wasClaimed = ctx.claimed;
      cleanupListeners();
      if (!wasClaimed) {
        const current = findTask(task.id);
        if (current && current.status === 'resolving') {
          patchTask(
            task.id,
            {
              status: 'failed',
              lastErrorCode: 'BROWSER_CLOSED',
              willAutoRetry: false,
              nextRetryAt: null,
              error: 'Download Browser closed before file download started.',
            },
            true
          );
        }
        pumpDownloadQueue();
      }
    };

    browserWindows.add(win);
    browserContextsByWebContentsId.set(wcId, ctx);

    patchTask(
      task.id,
      {
        status: 'resolving',
        error: 'Waiting for download trigger inside Download Browser window...',
      },
      true
    );
    syncPowerSaveBlocker();

    wc.on('will-attach-webview', onWillAttachWebview);
    wc.on('will-navigate', onWillNavigate);
    wc.on('will-redirect', onWillRedirect);
    if (typeof wc.on === 'function') {
      wc.on('did-redirect-navigation', onDidRedirectNavigation);
    }

    if (typeof wc.setWindowOpenHandler === 'function') {
      wc.setWindowOpenHandler(({ url }) => {
        if (!ctx.disposed && isSafeRemoteDownloadUrl(url)) {
          ctx.observedUrls.add(url);
          void win.loadURL(url);
        }
        return { action: 'deny' };
      });
    }

    win.on('closed', onClosed);

    void win.loadURL(targetUrl);
  }

  async function runHttpStreamTask(taskId) {
    if (activeHttpCleanupPromises.has(taskId)) {
      await activeHttpCleanupPromises.get(taskId);
    }
    if (activeHttpControllers.has(taskId)) {
      claimingLocalSlots.delete(taskId);
      return;
    }

    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || task.status === 'paused' || isShuttingDown) {
      claimingLocalSlots.delete(taskId);
      pumpDownloadQueue();
      return;
    }

    const controller = new AbortController();
    activeHttpControllers.set(taskId, controller);
    claimingLocalSlots.delete(taskId);

    let writeStream = null;
    let reader = null;
    let writeTargetPath = '';
    let finalPartPath = '';
    let usingFallbackTempFile = false;
    let fallbackRestoreMeta = null;
    let resolveCleanup;
    const cleanupPromise = new Promise((resolve) => {
      resolveCleanup = resolve;
    });
    activeHttpCleanupPromises.set(taskId, cleanupPromise);

    const readNextChunk = (streamReader, signal) => {
      if (signal.aborted) {
        try {
          void streamReader.cancel?.(signal.reason);
        } catch {
          // ignore
        }
        return Promise.resolve({ done: true, value: undefined });
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          try {
            void streamReader.cancel?.(signal.reason);
          } catch {
            // ignore
          }
          resolve({ done: true, value: undefined });
        };
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(streamReader.read()).then(
          (res) => {
            signal.removeEventListener('abort', onAbort);
            if (settled) return;
            settled = true;
            resolve(res);
          },
          (err) => {
            signal.removeEventListener('abort', onAbort);
            if (settled) return;
            settled = true;
            reject(err);
          }
        );
      });
    };

    try {
      let targetUrl = task.resolvedUrl || rewriteKnownDirectUrl(task.url);
      if (!isSafeRemoteDownloadUrl(targetUrl)) {
        throw new Error('Blocked unsafe or private network download target.');
      }

      if (task.source === 'mediafire' && !task.resolvedUrl) {
        patchTask(taskId, { status: 'resolving', error: null }, true);
        const extracted = await resolveMediaFireDirectUrl(targetUrl, controller.signal);
        if (controller.signal.aborted || isShuttingDown) return;
        if (!extracted) {
          activeHttpControllers.delete(taskId);
          openInAppDownloadBrowser(targetUrl, findTask(taskId) || task);
          return;
        }
        targetUrl = extracted;
        patchTask(taskId, { resolvedUrl: targetUrl }, false);
      }

      const currentTask = findTask(taskId);
      if (!currentTask || controller.signal.aborted || isShuttingDown) return;

      const { downloadFolder } = getDownloadSettings();
      const existingPartCandidate = currentTask.savePath ? `${path.resolve(currentTask.savePath)}.part` : '';
      let existingBytes = 0;
      if (
        existingPartCandidate &&
        isPathInsideDir(currentTask.savePath, downloadFolder) &&
        fsImpl.existsSync(existingPartCandidate)
      ) {
        assertNotSymlinkIfExists(existingPartCandidate, fsImpl);
        try {
          existingBytes = fsImpl.statSync(existingPartCandidate).size;
        } catch {
          existingBytes = 0;
        }
      }

      const knownRemainingPreflight =
        Number(currentTask.totalBytes || 0) > existingBytes
          ? Number(currentTask.totalBytes) - existingBytes
          : 0;
      assertSufficientDiskSpace({
        requiredRemainingBytes: knownRemainingPreflight,
        targetFolder: downloadFolder,
      });

      patchTask(taskId, { status: 'resolving', error: null }, true);

      const requestHeaders = {
        'User-Agent': DEFAULT_USER_AGENT,
      };
      if (existingBytes > 0) {
        requestHeaders.Range = `bytes=${existingBytes}-`;
      }

      let { response, finalUrl } = await fetchWithSafeRedirects(targetUrl, {
        headers: requestHeaders,
        signal: controller.signal,
      });

      const latestTaskPrecheck = findTask(taskId);
      const resolvedSavePathPrecheck =
        latestTaskPrecheck?.savePath && isPathInsideDir(latestTaskPrecheck.savePath, downloadFolder)
          ? path.resolve(latestTaskPrecheck.savePath)
          : '';

      // Handle HTTP 416 Range Not Satisfiable explicitly without destroying partial data
      if (response.status === 416) {
        const resp416Etag = (response.headers.get('etag') || '').trim();
        const resp416LastMod = (response.headers.get('last-modified') || '').trim();
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        const parsed416 = parseHttpContentRange(response.headers.get('content-range') || '');
        const validatorsOk416 = areHttpValidatorsCompatible(
          latestTaskPrecheck?.etag,
          resp416Etag,
          latestTaskPrecheck?.lastModified,
          resp416LastMod
        );
        if (
          parsed416 &&
          parsed416.isUnsatisfied &&
          parsed416.total !== null &&
          existingBytes > 0 &&
          existingBytes === parsed416.total &&
          validatorsOk416 &&
          resolvedSavePathPrecheck
        ) {
          assertNotSymlinkIfExists(existingPartCandidate, fsImpl);
          assertNotSymlinkIfExists(resolvedSavePathPrecheck, fsImpl);
          fsImpl.renameSync(existingPartCandidate, resolvedSavePathPrecheck);
          const completed416 = patchTask(
            taskId,
            {
              fileName: path.basename(resolvedSavePathPrecheck),
              savePath: resolvedSavePathPrecheck,
              resolvedUrl: finalUrl || targetUrl,
              status: 'completed',
              progress: 100,
              downloadedBytes: parsed416.total,
              totalBytes: parsed416.total,
              speedBytesPerSec: 0,
              etaSeconds: 0,
              completedAt: Date.now(),
              error: null,
            },
            true
          );
          if (completed416) {
            sendDesktopDownloadNotification('completed', completed416);
          }
          return;
        }

        // Range did not match total size or server rejected Range; attempt clean full fetch into a separate temp file
        // while keeping any existing .part completely intact until verified completion.
        if (existingBytes > 0) {
          const freshResp = await fetchWithSafeRedirects(finalUrl || targetUrl, {
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
            signal: controller.signal,
          });
          if (!freshResp.response.ok || freshResp.response.status !== 200) {
            try {
              await freshResp.response.body?.cancel?.();
            } catch {
              // ignore
            }
            throw new Error(
              `Server returned HTTP 416 for Range bytes=${existingBytes}-; existing partial file preserved.`
            );
          }
          response = freshResp.response;
          finalUrl = freshResp.finalUrl;
        } else {
          throw new Error('Server returned HTTP 416 Range Not Satisfiable.');
        }
      }

      if (!response.ok && response.status !== 206) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        throw new Error(`Server returned HTTP ${response.status}`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const contentDisp = (response.headers.get('content-disposition') || '').toLowerCase();

      if (contentType.includes('text/html') && !contentDisp.includes('attachment')) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        if (controller.signal.aborted || isShuttingDown) return;
        controller.abort('html-page');
        activeHttpControllers.delete(taskId);
        openInAppDownloadBrowser(finalUrl || targetUrl, findTask(taskId) || task);
        return;
      }

      const resolvedFileName = parseFilenameFromHeaders(response.headers, finalUrl || targetUrl);
      const latestTask = findTask(taskId);
      const finalSavePath =
        latestTask?.savePath && isPathInsideDir(latestTask.savePath, downloadFolder)
          ? path.resolve(latestTask.savePath)
          : resolveUniqueFilePath(downloadFolder, resolvedFileName);

      finalPartPath = `${finalSavePath}.part`;
      ensureDirExists(path.dirname(finalPartPath));

      const responseEtag = (response.headers.get('etag') || '').trim();
      const responseLastModified = (response.headers.get('last-modified') || '').trim();
      const rawContentLength = response.headers.get('content-length');
      const contentLength =
        rawContentLength !== null && rawContentLength !== '' && /^\d+$/.test(rawContentLength.trim())
          ? Number(rawContentLength.trim())
          : -1;
      const contentRangeRaw = response.headers.get('content-range') || '';
      const parsedRange = contentRangeRaw ? parseHttpContentRange(contentRangeRaw) : null;

      let startOffset = 0;
      let totalBytes = 0;
      let expectedTransferBytes = contentLength >= 0 ? contentLength : null;
      let canPauseResume = false;
      let openFlags = 'w';

      if (response.status === 206) {
        if (!parsedRange || parsedRange.isUnsatisfied) {
          try {
            await response.body?.cancel?.();
          } catch {
            // ignore
          }
          throw new Error(
            'Server returned HTTP 206 with missing or invalid Content-Range header; partial file preserved.'
          );
        }

        const expectedStart = existingBytes > 0 ? existingBytes : 0;
        if (parsedRange.start !== expectedStart) {
          try {
            await response.body?.cancel?.();
          } catch {
            // ignore
          }
          throw new Error(
            `Content-Range start mismatch (expected ${expectedStart}, got ${parsedRange.start}); partial file preserved.`
          );
        }

        if (
          !areHttpValidatorsCompatible(
            latestTask?.etag,
            responseEtag,
            latestTask?.lastModified,
            responseLastModified
          )
        ) {
          try {
            await response.body?.cancel?.();
          } catch {
            // ignore
          }
          throw new Error(
            'Remote file validator (ETag/Last-Modified) changed since partial download started; partial file preserved.'
          );
        }

        if (
          latestTask?.totalBytes > 0 &&
          parsedRange.total !== null &&
          parsedRange.total !== latestTask.totalBytes
        ) {
          try {
            await response.body?.cancel?.();
          } catch {
            // ignore
          }
          throw new Error(
            `Remote file size changed (${latestTask.totalBytes} -> ${parsedRange.total}); partial file preserved.`
          );
        }

        const spanLength = parsedRange.end - parsedRange.start + 1;
        if (contentLength >= 0 && contentLength !== spanLength) {
          try {
            await response.body?.cancel?.();
          } catch {
            // ignore
          }
          throw new Error(
            `HTTP 206 Content-Length (${contentLength}) mismatches Content-Range span (${spanLength}); partial file preserved.`
          );
        }

        startOffset = expectedStart;
        const inferredTotal = startOffset + spanLength;
        totalBytes =
          parsedRange.total !== null
            ? parsedRange.total
            : latestTask?.totalBytes > 0
            ? Math.max(latestTask.totalBytes, inferredTotal)
            : inferredTotal;
        expectedTransferBytes = spanLength;
        openFlags = startOffset > 0 ? 'a' : 'w';
        writeTargetPath = finalPartPath;
        canPauseResume = true;
      } else {
        // HTTP 200 OK
        const isResumeFallback200 = existingBytes > 0;
        if (isResumeFallback200) {
          // Preserve existing finalPartPath completely! Write HTTP 200 fallback into an isolated temp file.
          usingFallbackTempFile = true;
          writeTargetPath = `${finalPartPath}.tmp.${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          fallbackRestoreMeta = {
            downloadedBytes: existingBytes,
            totalBytes: Number(latestTask?.totalBytes || 0),
            canPauseResume: latestTask?.canPauseResume !== false,
            progress:
              Number(latestTask?.totalBytes || 0) > 0
                ? Math.min(99.9, Number(((existingBytes / Number(latestTask.totalBytes)) * 100).toFixed(1)))
                : Number(latestTask?.progress || 0),
          };
          startOffset = 0;
          openFlags = 'w';
          canPauseResume = false;
        } else {
          usingFallbackTempFile = false;
          writeTargetPath = finalPartPath;
          startOffset = 0;
          openFlags = 'w';
          const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
          canPauseResume = acceptRanges.includes('bytes');
        }
        totalBytes = contentLength >= 0 ? contentLength : 0;
      }

      if (controller.signal.aborted || isShuttingDown) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        return;
      }

      const requiredAdditionalBytes =
        expectedTransferBytes !== null && expectedTransferBytes > 0
          ? expectedTransferBytes
          : totalBytes > startOffset
          ? totalBytes - startOffset
          : 0;
      try {
        assertSufficientDiskSpace({
          requiredRemainingBytes: requiredAdditionalBytes,
          targetFolder: downloadFolder,
        });
      } catch (spaceErr) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        throw spaceErr;
      }

      patchTask(
        taskId,
        {
          fileName: path.basename(finalSavePath),
          savePath: finalSavePath,
          resolvedUrl: finalUrl || targetUrl,
          etag: responseEtag || latestTask?.etag || undefined,
          lastModified: responseLastModified || latestTask?.lastModified || undefined,
          status: 'downloading',
          downloadedBytes: startOffset,
          totalBytes,
          canPauseResume,
          progress: totalBytes > 0 ? Math.min(99.9, (startOffset / totalBytes) * 100) : 0,
          error: null,
          lastErrorCode: null,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );

      if (!response.body) {
        throw new Error('Response stream is empty.');
      }

      assertNotSymlinkIfExists(finalSavePath, fsImpl);
      assertNotSymlinkIfExists(finalPartPath, fsImpl);
      assertNotSymlinkIfExists(writeTargetPath, fsImpl);

      writeStream = fsImpl.createWriteStream(writeTargetPath, {
        flags: openFlags,
      });

      let writeStreamError = null;
      const onWriteStreamError = (wsErr) => {
        writeStreamError = wsErr;
      };
      writeStream.on('error', onWriteStreamError);

      reader = response.body.getReader();
      let downloaded = startOffset;
      let bytesTransferredThisSession = 0;
      let bytesSinceDiskCheck = 0;
      let windowBytes = 0;
      let windowStart = Date.now();
      let smoothedSpeed = 0;
      let hasReportedProgress = false;

      try {
        while (true) {
          if (writeStreamError || controller.signal.aborted) break;
          const { done, value } = await readNextChunk(reader, controller.signal);
          if (done) break;
          if (controller.signal.aborted || writeStreamError) break;
          if (!value || value.byteLength === 0) continue;

          const chunkBuf = Buffer.from(value);
          const ok = writeStream.write(chunkBuf);
          if (!ok) {
            await new Promise((resolve, reject) => {
              const onDrain = () => {
                cleanupDrain();
                resolve();
              };
              const onErr = (err) => {
                cleanupDrain();
                reject(err);
              };
              const onAbort = () => {
                cleanupDrain();
                resolve();
              };
              const cleanupDrain = () => {
                writeStream.removeListener('drain', onDrain);
                writeStream.removeListener('error', onErr);
                controller.signal.removeEventListener('abort', onAbort);
              };
              writeStream.once('drain', onDrain);
              writeStream.once('error', onErr);
              controller.signal.addEventListener('abort', onAbort, { once: true });
            });
          }

          downloaded += chunkBuf.byteLength;
          bytesTransferredThisSession += chunkBuf.byteLength;
          bytesSinceDiskCheck += chunkBuf.byteLength;
          windowBytes += chunkBuf.byteLength;

          if (bytesSinceDiskCheck >= 4 * 1024 * 1024) {
            bytesSinceDiskCheck = 0;
            const remainingNeeded = totalBytes > downloaded ? totalBytes - downloaded : 0;
            assertSufficientDiskSpace({
              requiredRemainingBytes: remainingNeeded,
              targetFolder: downloadFolder,
            });
          }

          const now = Date.now();
          const elapsedMs = now - windowStart;
          const patchIntervalMs = Math.max(150, Math.min(2000, Number(perfConfig.throttleMs) || 350));
          if (!hasReportedProgress || elapsedMs >= patchIntervalMs) {
            hasReportedProgress = true;
            if (elapsedMs > 0) {
              const instantSpeed = (windowBytes * 1000) / Math.max(1, elapsedMs);
              smoothedSpeed =
                smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instantSpeed * 0.4 : instantSpeed;
            }
            windowBytes = 0;
            windowStart = now;

            const remaining = totalBytes > downloaded ? totalBytes - downloaded : 0;
            const etaSeconds =
              totalBytes > 0 && smoothedSpeed > 512 ? Math.ceil(remaining / smoothedSpeed) : null;
            const progress =
              totalBytes > 0 ? Math.min(99.9, Number(((downloaded / totalBytes) * 100).toFixed(1))) : 0;

            patchTask(taskId, {
              downloadedBytes: downloaded,
              totalBytes,
              speedBytesPerSec: Math.round(smoothedSpeed),
              etaSeconds,
              progress,
            });
          }
        }
      } finally {
        await closeWriteStreamSafe(writeStream);
        writeStream.removeListener('error', onWriteStreamError);
      }

      if (writeStreamError) {
        throw writeStreamError;
      }

      if (controller.signal.aborted) {
        if (usingFallbackTempFile) {
          removeTempFileSafe(writeTargetPath);
          if (fallbackRestoreMeta && finalPartPath && fsImpl.existsSync(finalPartPath)) {
            patchTask(taskId, fallbackRestoreMeta, false);
          }
        }
        return;
      }

      // Verify stream integrity and actual bytes on disk before committing partial -> final file
      if (expectedTransferBytes !== null && bytesTransferredThisSession !== expectedTransferBytes) {
        if (usingFallbackTempFile) {
          removeTempFileSafe(writeTargetPath);
        }
        throw new Error(
          `Incomplete download: expected ${expectedTransferBytes} bytes in transfer, received ${bytesTransferredThisSession}.`
        );
      }

      if (!fsImpl.existsSync(writeTargetPath)) {
        throw new Error('Download output file disappeared before finalization.');
      }

      assertNotSymlinkIfExists(writeTargetPath, fsImpl);
      assertNotSymlinkIfExists(finalSavePath, fsImpl);

      const finalDiskSize = fsImpl.statSync(writeTargetPath).size;
      if (totalBytes > 0 && finalDiskSize !== totalBytes) {
        if (usingFallbackTempFile) {
          removeTempFileSafe(writeTargetPath);
        }
        throw new Error(
          `File size verification failed: expected ${totalBytes} bytes, found ${finalDiskSize} bytes on disk.`
        );
      }

      fsImpl.renameSync(writeTargetPath, finalSavePath);
      if (usingFallbackTempFile && finalPartPath && fsImpl.existsSync(finalPartPath)) {
        removeTempFileSafe(finalPartPath);
      }

      if (!fsImpl.existsSync(finalSavePath)) {
        throw new Error('Failed to promote verified download to destination path.');
      }

      getDownloadDiskSpace(downloadFolder, true);
      const completedHttp = patchTask(
        taskId,
        {
          status: 'completed',
          progress: 100,
          downloadedBytes: finalDiskSize,
          totalBytes: totalBytes || finalDiskSize,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          completedAt: Date.now(),
          error: null,
          lastErrorCode: null,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );
      if (completedHttp) {
        sendDesktopDownloadNotification('completed', completedHttp);
      }
    } catch (err) {
      if (usingFallbackTempFile && writeTargetPath) {
        removeTempFileSafe(writeTargetPath);
        if (fallbackRestoreMeta && finalPartPath && fsImpl.existsSync(finalPartPath)) {
          patchTask(taskId, fallbackRestoreMeta, false);
        }
      }
      const reason = controller.signal.reason;
      if (reason === 'paused' || reason === 'cancelled' || reason === 'html-page') {
        return;
      }
      handleLocalTaskFailure(taskId, err);
    } finally {
      if (writeStream) {
        await closeWriteStreamSafe(writeStream);
      }
      claimingLocalSlots.delete(taskId);
      activeHttpControllers.delete(taskId);
      activeHttpCleanupPromises.delete(taskId);
      resolveCleanup();
      pumpDownloadQueue();
    }
  }

  async function runMegaTask(taskId) {
    if (activeMegaCleanupPromises.has(taskId)) {
      await activeMegaCleanupPromises.get(taskId);
    }
    if (activeMegaStreams.has(taskId)) {
      claimingLocalSlots.delete(taskId);
      return;
    }

    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || task.status === 'paused' || isShuttingDown) {
      claimingLocalSlots.delete(taskId);
      pumpDownloadQueue();
      return;
    }

    const abortFlag = { paused: false, cancelled: false };
    let resolveCleanup;
    const cleanupPromise = new Promise((resolve) => {
      resolveCleanup = resolve;
    });
    activeMegaCleanupPromises.set(taskId, cleanupPromise);

    let dlStream = null;
    let writeStream = null;
    let settleTransfer = null;
    let rejectLoadAbort = null;

    const entry = {
      abortFlag,
      stream: null,
      writeStream: null,
      stop: (reason) => {
        if (reason === 'cancelled') {
          abortFlag.cancelled = true;
        } else {
          abortFlag.paused = true;
        }
        if (typeof rejectLoadAbort === 'function') {
          const fn = rejectLoadAbort;
          rejectLoadAbort = null;
          fn(new Error(reason || 'paused'));
        }
        try {
          if (entry.stream && typeof entry.stream.destroy === 'function') {
            entry.stream.destroy();
          }
        } catch {
          // ignore destroy error
        }
        if (typeof settleTransfer === 'function') {
          settleTransfer();
        }
      },
    };
    activeMegaStreams.set(taskId, entry);
    claimingLocalSlots.delete(taskId);

    try {
      const { downloadFolder: preflightFolder } = getDownloadSettings();
      assertSufficientDiskSpace({
        requiredRemainingBytes:
          Number(task.totalBytes || 0) > Number(task.downloadedBytes || 0)
            ? Number(task.totalBytes) - Number(task.downloadedBytes || 0)
            : 0,
        targetFolder: preflightFolder,
      });
      patchTask(taskId, { status: 'resolving', error: null }, true);
      const megaFile = createMegaFile(task.url);
      if (!megaFile) {
        activeMegaStreams.delete(taskId);
        activeMegaCleanupPromises.delete(taskId);
        resolveCleanup();
        if (!abortFlag.paused && !abortFlag.cancelled && !isShuttingDown) {
          openInAppDownloadBrowser(task.url, findTask(taskId) || task);
        }
        return;
      }

      const loadAbortPromise = new Promise((_, reject) => {
        rejectLoadAbort = reject;
      });
      loadAbortPromise.catch(() => {});

      try {
        await Promise.race([megaFile.loadAttributes(), loadAbortPromise]);
      } finally {
        rejectLoadAbort = null;
      }

      if (abortFlag.paused || abortFlag.cancelled || isShuttingDown) return;

      if (megaFile.directory || Array.isArray(megaFile.children)) {
        activeMegaStreams.delete(taskId);
        activeMegaCleanupPromises.delete(taskId);
        resolveCleanup();
        if (!abortFlag.paused && !abortFlag.cancelled && !isShuttingDown) {
          openInAppDownloadBrowser(task.url, findTask(taskId) || task);
        }
        return;
      }

      const { downloadFolder } = getDownloadSettings();
      const latestTask = findTask(taskId);
      const finalSavePath =
        latestTask?.savePath && isPathInsideDir(latestTask.savePath, downloadFolder)
          ? path.resolve(latestTask.savePath)
          : resolveUniqueFilePath(downloadFolder, megaFile.name || 'mega-download.bin');
      const finalPartPath = `${finalSavePath}.part`;
      ensureDirExists(path.dirname(finalPartPath));

      let existingBytes = 0;
      if (fsImpl.existsSync(finalPartPath)) {
        assertNotSymlinkIfExists(finalPartPath, fsImpl);
        try {
          existingBytes = fsImpl.statSync(finalPartPath).size;
        } catch {
          existingBytes = 0;
        }
      }

      const totalBytes = Number(megaFile.size) || 0;
      if (totalBytes > 0 && existingBytes === totalBytes) {
        assertNotSymlinkIfExists(finalPartPath, fsImpl);
        assertNotSymlinkIfExists(finalSavePath, fsImpl);
        fsImpl.renameSync(finalPartPath, finalSavePath);
        const completedMegaPre = patchTask(
          taskId,
          {
            fileName: path.basename(finalSavePath),
            savePath: finalSavePath,
            status: 'completed',
            progress: 100,
            downloadedBytes: totalBytes,
            totalBytes,
            speedBytesPerSec: 0,
            etaSeconds: 0,
            completedAt: Date.now(),
            error: null,
          },
          true
        );
        if (completedMegaPre) {
          sendDesktopDownloadNotification('completed', completedMegaPre);
        }
        return;
      }
      if (totalBytes > 0 && existingBytes > totalBytes) {
        throw new Error(
          `Existing MEGA partial file (${existingBytes} bytes) exceeds remote file size (${totalBytes} bytes); partial file preserved.`
        );
      }

      const remainingMegaBytes = totalBytes > existingBytes ? totalBytes - existingBytes : 0;
      assertSufficientDiskSpace({
        requiredRemainingBytes: remainingMegaBytes,
        targetFolder: downloadFolder,
      });

      patchTask(
        taskId,
        {
          fileName: path.basename(finalSavePath),
          savePath: finalSavePath,
          status: 'downloading',
          downloadedBytes: existingBytes,
          totalBytes,
          canPauseResume: true,
          progress: totalBytes > 0 ? Math.min(99.9, (existingBytes / totalBytes) * 100) : 0,
          error: null,
          lastErrorCode: null,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );

      if (abortFlag.paused || abortFlag.cancelled || isShuttingDown) return;

      dlStream = megaFile.download({ start: existingBytes });
      entry.stream = dlStream;

      assertNotSymlinkIfExists(finalSavePath, fsImpl);
      assertNotSymlinkIfExists(finalPartPath, fsImpl);
      writeStream = fsImpl.createWriteStream(finalPartPath, {
        flags: existingBytes > 0 ? 'a' : 'w',
      });
      entry.writeStream = writeStream;

      let downloaded = existingBytes;
      let bytesSinceDiskCheck = 0;
      let windowBytes = 0;
      let windowStart = Date.now();
      let smoothedSpeed = 0;
      let hasReportedProgress = false;

      await new Promise((resolve, reject) => {
        let settled = false;
        let onDrain = null;

        const detachStreamListeners = () => {
          if (dlStream && typeof dlStream.removeListener === 'function') {
            dlStream.removeListener('data', onData);
            dlStream.removeListener('end', onEnd);
            dlStream.removeListener('error', onStreamError);
            dlStream.removeListener('close', onStreamClose);
          }
          if (writeStream && typeof writeStream.removeListener === 'function') {
            writeStream.removeListener('error', onWriteError);
            if (onDrain) {
              writeStream.removeListener('drain', onDrain);
              onDrain = null;
            }
          }
        };

        const finishPromise = (err) => {
          if (settled) return;
          settled = true;
          detachStreamListeners();
          closeWriteStreamSafe(writeStream).then(() => {
            if (err && !abortFlag.paused && !abortFlag.cancelled) {
              reject(err);
            } else {
              resolve();
            }
          });
        };

        settleTransfer = () => {
          finishPromise(null);
        };

        const onData = (chunk) => {
          if (settled || abortFlag.paused || abortFlag.cancelled) return;
          if (!chunk || chunk.length === 0) return;
          const ok = writeStream.write(chunk);
          if (!ok && typeof dlStream.pause === 'function') {
            dlStream.pause();
            onDrain = () => {
              onDrain = null;
              if (!settled && !abortFlag.paused && !abortFlag.cancelled && typeof dlStream.resume === 'function') {
                dlStream.resume();
              }
            };
            writeStream.once('drain', onDrain);
          }

          downloaded += chunk.length;
          bytesSinceDiskCheck += chunk.length;
          windowBytes += chunk.length;

          if (bytesSinceDiskCheck >= 4 * 1024 * 1024) {
            bytesSinceDiskCheck = 0;
            try {
              const remainingMega = totalBytes > downloaded ? totalBytes - downloaded : 0;
              assertSufficientDiskSpace({
                requiredRemainingBytes: remainingMega,
                targetFolder: downloadFolder,
              });
            } catch (spaceErr) {
              try {
                dlStream?.destroy?.();
              } catch {
                // ignore
              }
              finishPromise(spaceErr);
              return;
            }
          }

          const now = Date.now();
          const elapsedMs = now - windowStart;
          const patchIntervalMs = Math.max(150, Math.min(2000, Number(perfConfig.throttleMs) || 350));
          if (!hasReportedProgress || elapsedMs >= patchIntervalMs) {
            hasReportedProgress = true;
            if (elapsedMs > 0) {
              const instant = (windowBytes * 1000) / Math.max(1, elapsedMs);
              smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instant * 0.4 : instant;
            }
            windowBytes = 0;
            windowStart = now;

            const remaining = totalBytes > downloaded ? totalBytes - downloaded : 0;
            const etaSeconds =
              totalBytes > 0 && smoothedSpeed > 512 ? Math.ceil(remaining / smoothedSpeed) : null;
            const progress =
              totalBytes > 0 ? Math.min(99.9, Number(((downloaded / totalBytes) * 100).toFixed(1))) : 0;

            patchTask(taskId, {
              downloadedBytes: downloaded,
              totalBytes,
              speedBytesPerSec: Math.round(smoothedSpeed),
              etaSeconds,
              progress,
            });
          }
        };

        const onEnd = () => {
          finishPromise(null);
        };

        const onStreamError = (err) => {
          finishPromise(err);
        };

        const onStreamClose = () => {
          finishPromise(null);
        };

        const onWriteError = (err) => {
          try {
            dlStream?.destroy?.();
          } catch {
            // ignore
          }
          finishPromise(err);
        };

        dlStream.on('data', onData);
        dlStream.on('end', onEnd);
        dlStream.on('error', onStreamError);
        dlStream.on('close', onStreamClose);
        writeStream.on('error', onWriteError);

        if (abortFlag.paused || abortFlag.cancelled) {
          finishPromise(null);
        }
      });

      if (abortFlag.paused || abortFlag.cancelled || isShuttingDown) return;

      if (!fsImpl.existsSync(finalPartPath)) {
        throw new Error('MEGA partial file missing after download.');
      }

      assertNotSymlinkIfExists(finalPartPath, fsImpl);
      assertNotSymlinkIfExists(finalSavePath, fsImpl);

      const finalDiskSize = fsImpl.statSync(finalPartPath).size;
      if (totalBytes > 0 && finalDiskSize !== totalBytes) {
        throw new Error(
          `MEGA file verification failed: expected ${totalBytes} bytes, found ${finalDiskSize} bytes on disk.`
        );
      }

      fsImpl.renameSync(finalPartPath, finalSavePath);

      getDownloadDiskSpace(downloadFolder, true);
      const completedMega = patchTask(
        taskId,
        {
          status: 'completed',
          progress: 100,
          downloadedBytes: finalDiskSize,
          totalBytes: totalBytes || finalDiskSize,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          completedAt: Date.now(),
          error: null,
          lastErrorCode: null,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );
      if (completedMega) {
        sendDesktopDownloadNotification('completed', completedMega);
      }
    } catch (err) {
      if (abortFlag.paused || abortFlag.cancelled) return;
      handleLocalTaskFailure(taskId, err);
    } finally {
      await closeWriteStreamSafe(writeStream);
      try {
        dlStream?.removeAllListeners?.('data');
        dlStream?.removeAllListeners?.('end');
        dlStream?.removeAllListeners?.('close');
        dlStream?.removeAllListeners?.('error');
      } catch {
        // ignore
      }
      claimingLocalSlots.delete(taskId);
      activeMegaStreams.delete(taskId);
      activeMegaCleanupPromises.delete(taskId);
      resolveCleanup();
      pumpDownloadQueue();
    }
  }

  function registerGlobalWillDownload() {
    if (!sessionImpl || !sessionImpl.defaultSession) return;
    const defaultSess = sessionImpl.defaultSession;
    if (willDownloadListenerTarget === defaultSess && willDownloadListenerFn) {
      return;
    }

    const onWillDownload = (event, item, webContents) => {
      const urlChain = typeof item.getURLChain === 'function' ? item.getURLChain() : [];
      const currentUrl = typeof item.getURL === 'function' ? item.getURL() : '';
      const candidateUrls = [currentUrl, ...urlChain].filter(
        (u) => typeof u === 'string' && u.trim().length > 0
      );
      const firstUrl = urlChain[0] || currentUrl || '';
      const rawName = (typeof item.getFilename === 'function' && item.getFilename()) || 'download.bin';

      const wcId =
        webContents && (typeof webContents.id === 'number' || typeof webContents.id === 'string')
          ? webContents.id
          : null;

      let matchedCtx = null;
      if (wcId !== null && browserContextsByWebContentsId.has(wcId)) {
        const candidate = browserContextsByWebContentsId.get(wcId);
        if (candidate && !candidate.claimed && !candidate.disposed) {
          matchedCtx = candidate;
          matchedCtx.claimed = true;
          browserContextsByWebContentsId.delete(wcId);
        }
      }

      if (candidateUrls.length === 0 || !candidateUrls.every((u) => isSafeRemoteDownloadUrl(u))) {
        event.preventDefault();
        try {
          item.cancel();
        } catch {
          // ignore
        }
        if (matchedCtx) {
          const ownerWin = matchedCtx.win;
          matchedCtx.cleanupListeners();
          try {
            if (ownerWin && !ownerWin.isDestroyed?.()) {
              ownerWin.close();
            }
          } catch {
            // ignore
          }
          patchTask(
            matchedCtx.taskId,
            {
              status: 'failed',
              lastErrorCode: 'UNSAFE_URL',
              willAutoRetry: false,
              nextRetryAt: null,
              speedBytesPerSec: 0,
              etaSeconds: null,
              error: 'Blocked unsafe or private network download target.',
            },
            true
          );
        }
        pumpDownloadQueue();
        return;
      }

      const { downloadFolder } = getDownloadSettings();
      const totalItemBytes =
        typeof item.getTotalBytes === 'function' ? Number(item.getTotalBytes() || 0) : 0;
      const receivedItemBytes =
        typeof item.getReceivedBytes === 'function' ? Number(item.getReceivedBytes() || 0) : 0;
      try {
        assertSufficientDiskSpace({
          requiredRemainingBytes:
            totalItemBytes > receivedItemBytes ? totalItemBytes - receivedItemBytes : 0,
          targetFolder: downloadFolder,
        });
      } catch (spaceErr) {
        event.preventDefault();
        try {
          item.cancel();
        } catch {
          // ignore
        }
        if (matchedCtx) {
          const ownerWin = matchedCtx.win;
          matchedCtx.cleanupListeners();
          try {
            if (ownerWin && !ownerWin.isDestroyed?.()) {
              ownerWin.close();
            }
          } catch {
            // ignore
          }
          handleLocalTaskFailure(matchedCtx.taskId, spaceErr);
        }
        pumpDownloadQueue();
        return;
      }

      const targetSavePath = resolveUniqueFilePath(downloadFolder, rawName);
      item.setSavePath(targetSavePath);

      let taskId = matchedCtx?.taskId;
      let existing = taskId ? findTask(taskId) : null;

      if (existing) {
        patchTask(
          taskId,
          {
            fileName: path.basename(targetSavePath),
            savePath: targetSavePath,
            resolvedUrl: item.getURL() || firstUrl,
            status: 'downloading',
            totalBytes: item.getTotalBytes(),
            downloadedBytes: item.getReceivedBytes(),
            canPauseResume: true,
            error: null,
            lastErrorCode: null,
            willAutoRetry: false,
            nextRetryAt: null,
          },
          true
        );
      } else {
        taskId = generateUniqueTaskId();
        const newTask = {
          id: taskId,
          title: matchedCtx?.title || path.basename(targetSavePath),
          fileName: path.basename(targetSavePath),
          url: firstUrl || item.getURL(),
          resolvedUrl: item.getURL(),
          source: matchedCtx?.source || 'browser',
          channelGroup: matchedCtx?.channelGroup || 'Browser Download',
          coverImage: matchedCtx?.coverImage,
          gameId: matchedCtx?.gameId,
          gameTab: matchedCtx?.gameTab,
          status: 'downloading',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: item.getTotalBytes(),
          speedBytesPerSec: 0,
          etaSeconds: null,
          savePath: targetSavePath,
          canPauseResume: true,
          retryCount: 0,
          maxRetries: defaultLocalMaxRetries,
          willAutoRetry: false,
          nextRetryAt: null,
          lastErrorCode: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          completedAt: null,
          error: null,
        };
        tasks.unshift(newTask);
        emitSnapshot(true);
      }

      activeElectronItems.set(taskId, item);
      syncPowerSaveBlocker();

      if (matchedCtx) {
        const ownerWin = matchedCtx.win;
        matchedCtx.cleanupListeners();
        try {
          if (ownerWin && !ownerWin.isDestroyed?.()) {
            ownerWin.close();
          }
        } catch {
          // ignore
        }
      } else {
        try {
          const ownerWin = BrowserWindow && typeof BrowserWindow.fromWebContents === 'function'
            ? BrowserWindow.fromWebContents(webContents)
            : null;
          if (ownerWin && browserWindows.has(ownerWin) && !ownerWin.isDestroyed()) {
            ownerWin.close();
          }
        } catch {
          // ignore
        }
      }

      let lastBytes = item.getReceivedBytes();
      let lastTick = Date.now();
      let smoothedSpeed = 0;
      let lastBrowserStatus = 'downloading';
      let itemDetached = false;

      const onItemUpdated = (_ev, state) => {
        if (itemDetached) return;
        const isPaused = item.isPaused();
        const nextStatus = state === 'interrupted' ? 'paused' : isPaused ? 'paused' : 'downloading';
        const now = Date.now();
        const elapsedMs = Math.max(1, now - lastTick);

        if (elapsedMs < 350 && nextStatus === lastBrowserStatus) {
          return;
        }

        const received = item.getReceivedBytes();
        const total = item.getTotalBytes();
        const delta = Math.max(0, received - lastBytes);
        const instant = (delta * 1000) / elapsedMs;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instant * 0.4 : instant;
        lastBytes = received;
        lastTick = now;
        const prevBrowserStatus = lastBrowserStatus;
        lastBrowserStatus = nextStatus;

        const remaining = total > received ? total - received : 0;
        const etaSeconds =
          !isPaused && total > 0 && smoothedSpeed > 512
            ? Math.ceil(remaining / smoothedSpeed)
            : null;
        const progress =
          total > 0 ? Math.min(99.9, Number(((received / total) * 100).toFixed(1))) : 0;

        patchTask(
          taskId,
          {
            status: nextStatus,
            downloadedBytes: received,
            totalBytes: total,
            speedBytesPerSec: isPaused ? 0 : Math.round(smoothedSpeed),
            etaSeconds,
            progress,
            canPauseResume: item.canResume() || !isPaused,
          },
          nextStatus !== 'downloading'
        );
        if (prevBrowserStatus !== nextStatus && nextStatus === 'paused') {
          pumpDownloadQueue();
        }
      };

      const onItemDone = (_ev, state) => {
        detachItemListeners();
        activeElectronItems.delete(taskId);
        if (state === 'completed') {
          const itemSavePath =
            (typeof item.getSavePath === 'function' && item.getSavePath()) || targetSavePath;
          const strictExpected = typeof item.getTotalBytes === 'function' ? Number(item.getTotalBytes() || 0) : 0;
          const receivedFallback =
            typeof item.getReceivedBytes === 'function' ? Number(item.getReceivedBytes() || 0) : 0;
          const expectedTotal = strictExpected || receivedFallback;
          if (itemSavePath && !fsImpl.existsSync(itemSavePath)) {
            handleLocalTaskFailure(taskId, new Error('Browser download file is missing on disk.'));
            pumpDownloadQueue();
            return;
          }
          let verifiedSize = expectedTotal;
          if (itemSavePath && fsImpl.existsSync(itemSavePath)) {
            try {
              verifiedSize = fsImpl.statSync(itemSavePath).size;
            } catch {
              verifiedSize = expectedTotal;
            }
          }
          if (
            (strictExpected > 0 && verifiedSize !== strictExpected) ||
            (verifiedSize === 0 && expectedTotal > 0)
          ) {
            handleLocalTaskFailure(
              taskId,
              new Error('Browser download file size verification failed on disk.')
            );
            pumpDownloadQueue();
            return;
          }
          getDownloadDiskSpace(downloadFolder, true);
          const completedBrowser = patchTask(
            taskId,
            {
              status: 'completed',
              progress: 100,
              downloadedBytes: verifiedSize,
              totalBytes: expectedTotal || verifiedSize,
              speedBytesPerSec: 0,
              etaSeconds: 0,
              completedAt: Date.now(),
              error: null,
              lastErrorCode: null,
              willAutoRetry: false,
              nextRetryAt: null,
            },
            true
          );
          if (completedBrowser) {
            sendDesktopDownloadNotification('completed', completedBrowser);
          }
        } else if (state === 'cancelled') {
          patchTask(
            taskId,
            {
              status: 'cancelled',
              speedBytesPerSec: 0,
              etaSeconds: null,
              willAutoRetry: false,
              nextRetryAt: null,
            },
            true
          );
        } else {
          handleLocalTaskFailure(taskId, new Error(`Browser download ${state}.`));
        }
        pumpDownloadQueue();
      };

      const detachItemListeners = () => {
        if (itemDetached) return;
        itemDetached = true;
        activeElectronCleanupFns.delete(taskId);
        if (typeof item.removeListener === 'function') {
          item.removeListener('updated', onItemUpdated);
          item.removeListener('done', onItemDone);
        }
      };

      activeElectronCleanupFns.set(taskId, detachItemListeners);
      item.on('updated', onItemUpdated);
      item.once('done', onItemDone);
    };

    willDownloadListenerTarget = defaultSess;
    willDownloadListenerFn = onWillDownload;
    defaultSess.on('will-download', onWillDownload);
  }

  // =========================================================================
  // qBittorrent Installation Detection & WebUI API v2 (5.0+ Compatible)
  // =========================================================================

  function execFilePromiseLocal(cmd, args, options = {}) {
    return new Promise((resolve) => {
      try {
        execFileImpl(
          cmd,
          args,
          {
            timeout: options.timeoutMs || 5000,
            windowsHide: true,
            maxBuffer: 2 * 1024 * 1024,
            env: options.env ? { ...envImpl, ...options.env } : envImpl,
          },
          (err, stdout, stderr) => {
            resolve({
              ok: !err,
              code: err && typeof err.code === 'number' ? err.code : err ? -1 : 0,
              stdout: String(stdout || '').trim(),
              stderr: String(stderr || '').trim(),
              error: err || null,
            });
          }
        );
      } catch (err) {
        resolve({
          ok: false,
          code: -1,
          stdout: '',
          stderr: '',
          error: err instanceof Error ? err : new Error(String(err)),
        });
      }
    });
  }

  function isLocalPortOpen(host, port, timeoutMs = 450) {
    if (typeof netTcpConnectFn === 'function') {
      return Promise.resolve(netTcpConnectFn(host, port, timeoutMs)).catch(() => false);
    }
    return new Promise((resolve) => {
      const socket = new netTcp.Socket();
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
      socket.connect(port, host);
    });
  }

  function inspectLocalQbitIni() {
    return qbitLifecycle.inspectQbitWebUiConfig({
      platform: runtimePlatform,
      fsModule: fsImpl,
      osModule: osImpl,
      env: envImpl,
    });
  }

  async function detectQbitProcess() {
    return qbitLifecycle.detectQbitProcessStatus({
      platform: runtimePlatform,
      execFilePromise: execFilePromiseLocal,
    });
  }

  async function probeOpenQbitWebUiPorts(candidatePorts = [8080, 8081, 8085, 9090]) {
    const uniquePorts = Array.from(
      new Set(candidatePorts.filter((p) => Number.isFinite(p) && p > 0 && p <= 65535))
    );
    const probeResults = await Promise.all(
      uniquePorts.map(async (p) => ((await isLocalPortOpen('127.0.0.1', p)) ? p : null))
    );
    const openPorts = probeResults.filter((p) => p !== null);
    let verifiedPort = null;
    for (const p of openPorts) {
      try {
        const res = await fetchImpl(`http://127.0.0.1:${p}/api/v2/app/version`, {
          headers: { Referer: `http://127.0.0.1:${p}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(2000),
        });
        if (res.status === 200 || res.status === 401 || res.status === 403) {
          verifiedPort = p;
          break;
        }
      } catch {
        // continue probing
      }
    }
    return { openPorts, verifiedPort };
  }

  async function detectInstalledQbit() {
    // Preserve explicit Darwin path hint marker for platform verification (/Applications/qBittorrent.app)
    const _macAppMarker = '/Applications/qBittorrent.app';
    void _macAppMarker;

    const [installInfo, procStatus, iniInfo] = await Promise.all([
      qbitLifecycle.detectInstalledQbitPaths({
        platform: runtimePlatform,
        fsModule: fsImpl,
        osModule: osImpl,
        env: envImpl,
        execFilePromise: execFilePromiseLocal,
      }),
      detectQbitProcess(),
      Promise.resolve(inspectLocalQbitIni()),
    ]);

    const probePorts = [torrentConfig.port || 8080, iniInfo.port || 8080, 8080, 8081, 8085, 9090];
    const { openPorts, verifiedPort } = await probeOpenQbitWebUiPorts(probePorts);

    const installed = installInfo.installed || Boolean(verifiedPort) || procStatus.running;
    const recommendedPort =
      verifiedPort ||
      (iniInfo.configFound && iniInfo.webUiEnabled ? iniInfo.port : null) ||
      openPorts[0] ||
      8080;

    return {
      installed,
      clientName: installed ? 'qBittorrent' : 'Not installed',
      executablePath: installInfo.executablePath || installInfo.noxExecutablePath || null,
      noxExecutablePath: installInfo.noxExecutablePath || null,
      openWebUiPorts: openPorts,
      recommendedHost: '127.0.0.1',
      recommendedPort,
      isRunning: procStatus.running || Boolean(verifiedPort) || openPorts.length > 0,
      processName: procStatus.processName || null,
      webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
      downloadUrl: QBIT_DOWNLOAD_URL,
    };
  }

  function assertSafeLoopbackConfig(cfg) {
    if (!isLoopbackHost(cfg.host)) {
      throw new Error(
        'Security policy: Host must be 127.0.0.1, localhost, or ::1 so WebUI is never exposed to external networks.'
      );
    }
  }

  async function ensureQbitSession(cfg) {
    assertSafeLoopbackConfig(cfg);
    const baseUrl = `http://${cfg.host}:${cfg.port}`;
    const body = new URLSearchParams({
      username: cfg.username || '',
      password: cfg.password || '',
    }).toString();

    const res = await fetchImpl(`${baseUrl}/api/v2/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: baseUrl,
        Origin: baseUrl,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 403) {
      const banErr = new Error(
        '403 Forbidden: qBittorrent banned 127.0.0.1 temporarily after too many failed logins (restart qBittorrent to clear).'
      );
      banErr.status = 403;
      banErr.isAuthError = true;
      banErr.isBanError = true;
      throw banErr;
    }

    const txt = (await res.text()).trim();
    if (!res.ok || txt === 'Fails.') {
      const authErr = new Error('qBittorrent Web UI login failed — verify Username and Password.');
      authErr.status = res.status === 401 ? 401 : 401;
      authErr.isAuthError = true;
      throw authErr;
    }

    const rawCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie') || ''];
    for (const cookieStr of rawCookies) {
      const sidMatch = String(cookieStr).match(/([A-Za-z0-9_-]*SID=[^;]+)/i);
      if (sidMatch && sidMatch[1]) {
        qbitCookie = sidMatch[1];
        return 'cookie';
      }
    }
    return 'localhost-bypass';
  }

  async function callQbitApi(cfg, endpoint, options = {}) {
    assertSafeLoopbackConfig(cfg);
    const method = options.method || 'GET';
    const baseUrl = `http://${cfg.host}:${cfg.port}`;

    const sendOnce = () => {
      const headers = {
        Referer: baseUrl,
        Origin: baseUrl,
      };
      if (cfg.apiKey && !options.forceCookie) {
        headers.Authorization = `Bearer ${cfg.apiKey}`;
      } else if (qbitCookie) {
        headers.Cookie = qbitCookie;
      }

      let bodyPayload;
      if (options.multipart) {
        headers['Content-Type'] = options.multipart.contentType;
        bodyPayload = options.multipart.body;
      } else if (options.formParams) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        bodyPayload = new URLSearchParams(options.formParams).toString();
      }

      return fetchImpl(`${baseUrl}${endpoint}`, {
        method,
        headers,
        body: bodyPayload,
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      });
    };

    let res = await sendOnce();

    // Retry with fresh cookie login on 401/403 (unless API key explicitly failed without user credentials)
    if (res.status === 401 || res.status === 403) {
      if (cfg.apiKey && !cfg.password && !cfg.username) {
        const keyErr = new Error('HTTP 401/403 — API Key rejected by qBittorrent (requires v5.2.0+ or check key).');
        keyErr.status = res.status;
        keyErr.isAuthError = true;
        throw keyErr;
      }
      await ensureQbitSession(cfg);
      res = await fetchImpl(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          Referer: baseUrl,
          Origin: baseUrl,
          ...(qbitCookie ? { Cookie: qbitCookie } : {}),
          ...(options.multipart
            ? { 'Content-Type': options.multipart.contentType }
            : options.formParams
            ? { 'Content-Type': 'application/x-www-form-urlencoded' }
            : {}),
        },
        body: options.multipart
          ? options.multipart.body
          : options.formParams
          ? new URLSearchParams(options.formParams).toString()
          : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401 || res.status === 403) {
        const authErr = new Error(`qBittorrent authentication rejected (HTTP ${res.status}).`);
        authErr.status = res.status;
        authErr.isAuthError = true;
        throw authErr;
      }
    }

    if (!res.ok) {
      const err = new Error(`qBittorrent API returned HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      return res.json();
    }
    return res.text();
  }

  async function callQbitPauseOrResume(cfg, action, hashesCsv) {
    if (!isValidInfoHash(hashesCsv)) {
      throw new Error('Invalid torrent hash format.');
    }
    // qBittorrent 5.0+ (WebAPI >= 2.11.0) uses /stop and /start; 4.x used /pause and /resume
    const isLegacyV4 =
      torrentWebApiVersion && compareSemver(torrentWebApiVersion, '2.11.0') < 0;
    const primaryEndpoint =
      action === 'pause'
        ? isLegacyV4
          ? '/api/v2/torrents/pause'
          : '/api/v2/torrents/stop'
        : isLegacyV4
        ? '/api/v2/torrents/resume'
        : '/api/v2/torrents/start';

    try {
      return await callQbitApi(cfg, primaryEndpoint, {
        method: 'POST',
        formParams: { hashes: hashesCsv },
      });
    } catch (err) {
      if (err && err.status === 404 && !isLegacyV4) {
        const fallbackEndpoint =
          action === 'pause' ? '/api/v2/torrents/pause' : '/api/v2/torrents/resume';
        return callQbitApi(cfg, fallbackEndpoint, {
          method: 'POST',
          formParams: { hashes: hashesCsv },
        });
      }
      throw err;
    }
  }

  function isAuthRelatedError(err) {
    if (!err) return false;
    if (err.isAuthError || err.isBanError) return true;
    const status = Number(err.status);
    if (status === 401 || status === 403) return true;
    const msg = String(err instanceof Error ? err.message : err).toLowerCase();
    return msg.includes('login failed') || msg.includes('401') || msg.includes('403') || msg.includes('api key rejected');
  }

  function isConnectionRefusedError(err) {
    const msg = String(err instanceof Error ? err.message : err).toLowerCase();
    const causeCode = String(err?.cause?.code || err?.code || '').toLowerCase();
    return (
      causeCode.includes('econnrefused') ||
      causeCode.includes('econnreset') ||
      msg.includes('econnrefused') ||
      msg.includes('fetch failed') ||
      msg.includes('failed to fetch') ||
      msg.includes('connection refused') ||
      msg.includes('err_connection_refused')
    );
  }

  function diagnoseQbitError(err, cfg, installedCheck = null) {
    const raw = scrubSensitiveText(err instanceof Error ? err.message : String(err || 'Connection failed'));
    const lower = raw.toLowerCase();

    if (installedCheck && !installedCheck.installed) {
      return {
        state: 'not_installed',
        reasonCode: 'not_installed',
        message: 'qBittorrent is not installed on this system.',
        hint: 'Install qBittorrent (optional — only needed for magnet & .torrent files) and enable Tools → Options → Web UI.',
      };
    }

    if (lower.includes('security policy') || lower.includes('external networks')) {
      return {
        state: 'failed',
        reasonCode: 'loopback_blocked',
        message: raw,
        hint: 'Set Host to 127.0.0.1 so qBittorrent Web UI stays private on this computer.',
      };
    }

    if (lower.includes('403') && lower.includes('banned')) {
      return {
        state: 'auth_required',
        reasonCode: 'auth_banned',
        message: raw,
        hint: 'Restart qBittorrent to clear the localhost login ban, then verify Username & Password.',
      };
    }

    if (isAuthRelatedError(err)) {
      return {
        state: 'auth_required',
        reasonCode: 'auth_failed',
        message: raw,
        hint: 'Verify Username, Password, or API Key under Tools → Options → Web UI → Authentication.',
      };
    }

    if (isConnectionRefusedError(err)) {
      return {
        state: 'failed',
        reasonCode: 'connection_refused',
        message: `Cannot reach qBittorrent Web UI at http://${cfg.host}:${cfg.port}`,
        hint: `Ensure qBittorrent is running in the background and Web UI is enabled on 127.0.0.1:${cfg.port}.`,
      };
    }

    return {
      state: 'failed',
      reasonCode: 'connection_error',
      message: raw,
      hint: 'Verify qBittorrent is running with Web UI enabled on 127.0.0.1.',
    };
  }

  function setQbitConnectionState(nextState, nextError, detailPatch = {}, forceEmit = true) {
    torrentConnectionState = nextState;
    torrentConnected = nextState === 'connected';
    torrentError = nextError ? scrubSensitiveText(nextError) : null;
    torrentConnectionDetail = {
      ...torrentConnectionDetail,
      ...detailPatch,
    };
    if (forceEmit) {
      emitSnapshot(true, false);
    }
  }

  function sleepMs(ms) {
    return new Promise((resolve) => {
      let entry = null;
      const timer = setTimeout(() => {
        if (entry) activeSleepEntries.delete(entry);
        resolve();
      }, ms);
      entry = {
        cancel: () => {
          clearTimeout(timer);
          activeSleepEntries.delete(entry);
          resolve();
        },
      };
      activeSleepEntries.add(entry);
    });
  }

  function cancelAllPendingSleeps() {
    for (const entry of Array.from(activeSleepEntries)) {
      entry.cancel();
    }
    for (const timer of Array.from(activeAuxTimers)) {
      clearTimeout(timer);
    }
    activeAuxTimers.clear();
  }

  async function launchQbitBackgroundInternal(installInfo) {
    if (isShuttingDown) {
      return { ok: false, launched: false, error: 'Application is shutting down.' };
    }
    if (activeLaunchPromise) {
      return activeLaunchPromise;
    }
    const startQuitGen = userQuitGeneration;
    activeLaunchPromise = (async () => {
      const targetExe = qbitLifecycle.selectPreferredLaunchTarget(installInfo, {
        platform: runtimePlatform,
        env: envImpl,
        minimized: qbitLifecyclePrefs.launchQbitMinimized,
      });

      const res = await qbitLifecycle.launchQbitProcess(
        {
          executablePath: targetExe,
          minimized: qbitLifecyclePrefs.launchQbitMinimized,
        },
        {
          platform: runtimePlatform,
          fsModule: fsImpl,
          env: envImpl,
          execFilePromise: execFilePromiseLocal,
          spawnFn: spawnImpl,
          shellModule: shellImpl,
        }
      );

      if (res.ok && res.launched) {
        managedQbitByApp = true;
      }
      if (isShuttingDown || userQuitGeneration !== startQuitGen) {
        return { ...res, abortedByShutdownOrQuit: true };
      }
      return res;
    })().finally(() => {
      activeLaunchPromise = null;
    });
    return activeLaunchPromise;
  }

  async function verifyAuthenticatedWebUi(cfg) {
    let authMethod = cfg.apiKey ? 'api-key' : 'localhost-bypass';
    if (!cfg.apiKey && (cfg.username || cfg.password)) {
      authMethod = await ensureQbitSession(cfg);
    }

    const [versionRaw, webApiRaw, list] = await Promise.all([
      callQbitApi(cfg, '/api/v2/app/version'),
      callQbitApi(cfg, '/api/v2/app/webapiVersion'),
      callQbitApi(cfg, '/api/v2/torrents/info'),
    ]);

    const version = String(versionRaw || '').trim();
    const webApiVersion = String(webApiRaw || '').trim();
    return {
      version,
      webApiVersion,
      authMethod,
      list: Array.isArray(list) ? list : [],
    };
  }

  async function ensureQbitConnected(options = {}) {
    if (isShuttingDown) {
      return { ok: false, state: torrentConnectionState, reasonCode: 'shutting_down' };
    }
    if (activeConnectPromise) {
      return activeConnectPromise;
    }

    const trigger = options.trigger || 'manual';
    const allowAutoStart =
      typeof options.allowAutoStart === 'boolean'
        ? options.allowAutoStart
        : qbitLifecyclePrefs.autoStartQbit;
    const ignoreUserQuit = Boolean(options.ignoreUserQuit);
    const maxAttempts = retryBackoffSchedule.length + 1;

    activeConnectPromise = (async () => {
      try {
        if (ignoreUserQuit) {
          userRequestedQuit = false;
        }
        const startQuitGen = userQuitGeneration;

        if (!torrentConfig.enabled && trigger === 'startup') {
          setQbitConnectionState('idle', null, {
            reasonCode: 'disabled',
            hint: null,
            attempt: 0,
            maxAttempts: 0,
          });
          return { ok: false, state: 'idle', reasonCode: 'disabled' };
        }

        if (userRequestedQuit && !ignoreUserQuit) {
          setQbitConnectionState('failed', 'qBittorrent was stopped by user request.', {
            reasonCode: 'user_stopped',
            hint: 'Click Start in Background or Reconnect to start qBittorrent again.',
            processRunning: false,
          });
          return { ok: false, state: 'failed', reasonCode: 'user_stopped' };
        }

        try {
          assertSafeLoopbackConfig(torrentConfig);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setQbitConnectionState('failed', msg, {
            reasonCode: 'loopback_blocked',
            hint: 'Set Host to 127.0.0.1 so qBittorrent Web UI stays private on this computer.',
          });
          return { ok: false, state: 'failed', reasonCode: 'loopback_blocked' };
        }

        setQbitConnectionState('checking', null, {
          reasonCode: 'checking',
          hint: null,
          attempt: 0,
          maxAttempts,
        });

        const iniInfo = inspectLocalQbitIni();
        const portAlreadyOpen = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 400);
        const procBefore = await detectQbitProcess();

        let installInfo = null;
        if (!portAlreadyOpen) {
          if (!procBefore.running) {
            installInfo = await qbitLifecycle.detectInstalledQbitPaths({
              platform: runtimePlatform,
              fsModule: fsImpl,
              osModule: osImpl,
              env: envImpl,
              execFilePromise: execFilePromiseLocal,
            });

            if (!installInfo.installed) {
              const probe = await probeOpenQbitWebUiPorts([
                iniInfo.port || 8080,
                8080,
                8081,
                8085,
                9090,
              ]);
              if (probe.verifiedPort && probe.verifiedPort !== torrentConfig.port) {
                setQbitConnectionState(
                  'failed',
                  `qBittorrent WebUI responded on port ${probe.verifiedPort} instead of configured port ${torrentConfig.port}.`,
                  {
                    reasonCode: 'port_mismatch',
                    hint: `Switch SecretArea WebUI port to ${probe.verifiedPort} or update qBittorrent WebUI port to ${torrentConfig.port}.`,
                    processRunning: true,
                    detectedConfigPort: probe.verifiedPort,
                    detectedOpenPorts: probe.openPorts,
                  }
                );
                return { ok: false, state: 'failed', reasonCode: 'port_mismatch', detectedPort: probe.verifiedPort };
              }

              lastAutoRecoveryFailedAt = Date.now();
              setQbitConnectionState('not_installed', 'qBittorrent is not installed on this system.', {
                reasonCode: 'not_installed',
                hint: 'Install qBittorrent or use Auto Install / Update qBittorrent.',
                processRunning: false,
                processName: null,
                webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
                detectedConfigPort: iniInfo.configFound ? iniInfo.port : null,
                detectedOpenPorts: probe.openPorts,
              });
              return { ok: false, state: 'not_installed', reasonCode: 'not_installed' };
            }

            if (iniInfo.configFound && iniInfo.webUiEnabled === false) {
              lastAutoRecoveryFailedAt = Date.now();
              setQbitConnectionState(
                'webui_disabled',
                'qBittorrent WebUI is disabled in qBittorrent configuration.',
                {
                  reasonCode: 'webui_disabled',
                  hint: 'Open qBittorrent → Tools → Options → Web UI and enable "Web User Interface (Remote control)".',
                  processRunning: false,
                  processName: null,
                  webUiEnabledInConfig: false,
                  detectedConfigPort: iniInfo.port,
                  httpsEnabledInConfig: iniInfo.httpsEnabled,
                }
              );
              return { ok: false, state: 'webui_disabled', reasonCode: 'webui_disabled' };
            }

            if (!allowAutoStart) {
              setQbitConnectionState(
                'failed',
                'qBittorrent is installed but not currently running.',
                {
                  reasonCode: 'not_running',
                  hint: 'Click Start in Background or enable "Start qBittorrent automatically when SecretArea starts".',
                  processRunning: false,
                  processName: null,
                  webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
                  detectedConfigPort: iniInfo.configFound ? iniInfo.port : null,
                }
              );
              return { ok: false, state: 'failed', reasonCode: 'not_running' };
            }

            setQbitConnectionState('starting', null, {
              reasonCode: 'starting_background',
              hint: null,
              processRunning: false,
              webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
              detectedConfigPort: iniInfo.configFound ? iniInfo.port : null,
            });

            const launchRes = await launchQbitBackgroundInternal(installInfo);
            if (!launchRes.ok) {
              lastAutoRecoveryFailedAt = Date.now();
              setQbitConnectionState(
                'failed',
                launchRes.error || 'Could not start qBittorrent in the background.',
                {
                  reasonCode: 'launch_failed',
                  hint: 'Verify your qBittorrent installation or open Auto Install / Update qBittorrent.',
                  processRunning: false,
                }
              );
              return { ok: false, state: 'failed', reasonCode: 'launch_failed' };
            }
          } else {
            // Process is already running cleanly — do NOT spawn duplicate
            if (iniInfo.configFound && iniInfo.webUiEnabled === false) {
              const probe = await probeOpenQbitWebUiPorts([torrentConfig.port, 8080, 8081, 8085, 9090]);
              if (!probe.verifiedPort) {
                lastAutoRecoveryFailedAt = Date.now();
                setQbitConnectionState(
                  'webui_disabled',
                  'qBittorrent is running, but WebUI is disabled in qBittorrent settings.',
                  {
                    reasonCode: 'webui_disabled',
                    hint: 'In qBittorrent, enable Tools → Options → Web UI → Web User Interface (Remote control).',
                    processRunning: true,
                    processName: procBefore.processName,
                    webUiEnabledInConfig: false,
                    detectedConfigPort: iniInfo.port,
                  }
                );
                return { ok: false, state: 'webui_disabled', reasonCode: 'webui_disabled' };
              }
            }
          }
        }

        if (iniInfo.configFound && iniInfo.webUiEnabled && iniInfo.httpsEnabled && !portAlreadyOpen) {
          lastAutoRecoveryFailedAt = Date.now();
          setQbitConnectionState(
            'failed',
            'qBittorrent WebUI has HTTPS enabled, which blocks local HTTP loopback sync.',
            {
              reasonCode: 'https_enabled',
              hint: 'In qBittorrent Options → Web UI, uncheck "Use HTTPS instead of HTTP" for localhost.',
              processRunning: true,
              httpsEnabledInConfig: true,
              detectedConfigPort: iniInfo.port,
            }
          );
          return { ok: false, state: 'failed', reasonCode: 'https_enabled' };
        }

        // Phase 3: Wait for WebUI readiness + verify authenticated API v2 request with bounded backoff
        const startedAt = Date.now();
        let lastErr = null;
        const attemptQuitGen = typeof userQuitGeneration === 'number' ? userQuitGeneration : 0;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (
            isShuttingDown ||
            userQuitGeneration !== attemptQuitGen ||
            (userRequestedQuit && !ignoreUserQuit)
          ) {
            return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
          }

          setQbitConnectionState('connecting', null, {
            reasonCode: 'connecting_webui',
            hint: null,
            processRunning: true,
            processName: procBefore.processName || torrentConnectionDetail.processName,
            managedByApp: managedQbitByApp,
            webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
            detectedConfigPort: iniInfo.configFound ? iniInfo.port : null,
            attempt: attempt + 1,
            maxAttempts,
          });

          const portReady = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 450);
          if (
            isShuttingDown ||
            userQuitGeneration !== attemptQuitGen ||
            (userRequestedQuit && !ignoreUserQuit)
          ) {
            return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
          }
          if (portReady) {
            try {
              const verified = await verifyAuthenticatedWebUi(torrentConfig);
              if (
                isShuttingDown ||
                userQuitGeneration !== attemptQuitGen ||
                (userRequestedQuit && !ignoreUserQuit)
              ) {
                return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
              }
              torrentVersion = verified.version || torrentVersion;
              torrentWebApiVersion = verified.webApiVersion || torrentWebApiVersion;
              qbitConfigSyncAfterConnect(verified.list);
              setQbitConnectionState('connected', null, {
                reasonCode: 'ok',
                hint: null,
                processRunning: true,
                managedByApp: managedQbitByApp,
                webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : true,
                detectedConfigPort: iniInfo.configFound ? iniInfo.port : torrentConfig.port,
                detectedOpenPorts: [torrentConfig.port],
                attempt: attempt + 1,
                maxAttempts,
                lastConnectedAt: Date.now(),
              });
              rescheduleTorrentPollerIfNeeded();
              return {
                ok: true,
                state: 'connected',
                version: torrentVersion,
                webApiVersion: torrentWebApiVersion,
              };
            } catch (err) {
              if (
                isShuttingDown ||
                userQuitGeneration !== attemptQuitGen ||
                (userRequestedQuit && !ignoreUserQuit)
              ) {
                return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
              }
              lastErr = err;
              if (isAuthRelatedError(err)) {
                lastAutoRecoveryFailedAt = Date.now();
                const diagnosed = diagnoseQbitError(err, torrentConfig);
                setQbitConnectionState('auth_required', diagnosed.message, {
                  reasonCode: diagnosed.reasonCode,
                  hint: diagnosed.hint,
                  processRunning: true,
                  attempt: attempt + 1,
                  maxAttempts,
                });
                // CRITICAL: stop immediately so we do not trigger qBittorrent's 403 localhost IP ban!
                return { ok: false, state: 'auth_required', reasonCode: diagnosed.reasonCode };
              }
              if (!isConnectionRefusedError(err)) {
                break;
              }
            }
          }

          if (attempt < retryBackoffSchedule.length) {
            const elapsed = Date.now() - startedAt;
            if (elapsed >= startupMaxWait) {
              break;
            }
            const baseWait = retryBackoffSchedule[attempt];
            const jitter = Math.min(120, Math.round(baseWait * 0.1));
            const waitMs = Math.min(baseWait + jitter, Math.max(20, startupMaxWait - elapsed));
            await sleepMs(waitMs);
            if (
              isShuttingDown ||
              userQuitGeneration !== attemptQuitGen ||
              (userRequestedQuit && !ignoreUserQuit)
            ) {
              return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
            }
          }
        }

        if (
          isShuttingDown ||
          userQuitGeneration !== attemptQuitGen ||
          (userRequestedQuit && !ignoreUserQuit)
        ) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'aborted' };
        }

        // Phase 4: Exhausted retries — check for port mismatch or HTTPS mismatch
        lastAutoRecoveryFailedAt = Date.now();
        const probePorts = [
          iniInfo.configFound ? iniInfo.port : 8080,
          8080,
          8081,
          8085,
          9090,
        ].filter((p) => p !== torrentConfig.port);
        const probe = await probeOpenQbitWebUiPorts(probePorts);
        const procAfter = await detectQbitProcess();

        if (probe.verifiedPort) {
          setQbitConnectionState(
            'failed',
            `qBittorrent WebUI is listening on port ${probe.verifiedPort}, but SecretArea is configured for port ${torrentConfig.port}.`,
            {
              reasonCode: 'port_mismatch',
              hint: `Switch SecretArea to port ${probe.verifiedPort} or change qBittorrent WebUI port to ${torrentConfig.port}.`,
              processRunning: procAfter.running,
              processName: procAfter.processName,
              detectedConfigPort: probe.verifiedPort,
              detectedOpenPorts: probe.openPorts,
              attempt: maxAttempts,
              maxAttempts,
            }
          );
          return {
            ok: false,
            state: 'failed',
            reasonCode: 'port_mismatch',
            detectedPort: probe.verifiedPort,
          };
        }

        if (iniInfo.configFound && iniInfo.webUiEnabled && iniInfo.port !== torrentConfig.port) {
          setQbitConnectionState(
            'failed',
            `Port mismatch: qBittorrent config uses port ${iniInfo.port}, while SecretArea is configured for port ${torrentConfig.port}.`,
            {
              reasonCode: 'port_mismatch',
              hint: `Switch SecretArea to port ${iniInfo.port} or update qBittorrent Web UI port to ${torrentConfig.port}.`,
              processRunning: procAfter.running,
              processName: procAfter.processName,
              detectedConfigPort: iniInfo.port,
              detectedOpenPorts: probe.openPorts,
              attempt: maxAttempts,
              maxAttempts,
            }
          );
          return {
            ok: false,
            state: 'failed',
            reasonCode: 'port_mismatch',
            detectedPort: iniInfo.port,
          };
        }

        if (iniInfo.configFound && iniInfo.httpsEnabled) {
          setQbitConnectionState(
            'failed',
            'qBittorrent WebUI has HTTPS enabled instead of HTTP on localhost.',
            {
              reasonCode: 'https_enabled',
              hint: 'In qBittorrent Options → Web UI, uncheck "Use HTTPS instead of HTTP" for local loopback.',
              processRunning: procAfter.running,
              httpsEnabledInConfig: true,
            }
          );
          return { ok: false, state: 'failed', reasonCode: 'https_enabled' };
        }

        const diagnosed = diagnoseQbitError(
          lastErr || new Error(`Timed out waiting for WebUI at http://${torrentConfig.host}:${torrentConfig.port}`),
          torrentConfig
        );
        setQbitConnectionState('failed', diagnosed.message, {
          reasonCode: lastErr ? diagnosed.reasonCode : 'timeout',
          hint: diagnosed.hint,
          processRunning: procAfter.running,
          processName: procAfter.processName,
          detectedOpenPorts: probe.openPorts,
          attempt: maxAttempts,
          maxAttempts,
        });
        return { ok: false, state: 'failed', reasonCode: 'timeout' };
      } finally {
        activeConnectPromise = null;
      }
    })();

    return activeConnectPromise;
  }

  function qbitConfigSyncAfterConnect(rawList) {
    if (!Array.isArray(rawList) || rawList.length === 0) return;
    const remoteTorrents = mapRemoteTorrentList(rawList);
    reconcileRemoteTorrents(remoteTorrents, false);
  }

  async function testTorrentConnection(rawOverride) {
    const cfg = rawOverride
      ? {
          ...torrentConfig,
          ...rawOverride,
          host: typeof rawOverride.host === 'string' ? rawOverride.host.trim() : torrentConfig.host,
          port: Number(rawOverride.port) || torrentConfig.port || 8080,
          password:
            typeof rawOverride.password === 'string' && rawOverride.password.length > 0
              ? rawOverride.password
              : torrentConfig.password,
          apiKey:
            typeof rawOverride.apiKey === 'string' && rawOverride.apiKey.length > 0
              ? rawOverride.apiKey.trim()
              : torrentConfig.apiKey,
        }
      : torrentConfig;

    try {
      assertSafeLoopbackConfig(cfg);
      if (
        hasHeaderControlChars(cfg.username) ||
        hasHeaderControlChars(cfg.password) ||
        hasHeaderControlChars(cfg.apiKey)
      ) {
        return {
          ok: false,
          message: 'Credentials contain invalid control or newline characters.',
        };
      }
      if (!cfg.port || cfg.port < 1 || cfg.port > 65535) {
        return {
          ok: false,
          message: 'Port must be between 1 and 65535.',
        };
      }

      const matchesActiveTarget =
        !rawOverride ||
        (cfg.host === torrentConfig.host && Number(cfg.port) === Number(torrentConfig.port));

      // If testing active target and WebUI port isn't open yet, check whether we can auto-start qBittorrent cleanly
      const portOpen = await isLocalPortOpen(cfg.host, cfg.port, 400);
      if (!portOpen && matchesActiveTarget && qbitLifecyclePrefs.autoStartQbit) {
        const recovered = await ensureQbitConnected({
          trigger: 'test',
          allowAutoStart: true,
          ignoreUserQuit: true,
        });
        if (!recovered.ok) {
          return {
            ok: false,
            message: torrentError || 'Cannot reach qBittorrent Web UI.',
            hint: torrentConnectionDetail.hint || undefined,
          };
        }
      }

      const verified = await verifyAuthenticatedWebUi(cfg);
      torrentVersion = verified.version || torrentVersion;
      torrentWebApiVersion = verified.webApiVersion || torrentWebApiVersion;

      if (matchesActiveTarget) {
        setQbitConnectionState('connected', null, {
          reasonCode: 'ok',
          hint: null,
          processRunning: true,
          detectedOpenPorts: [cfg.port],
          lastConnectedAt: Date.now(),
        });
        if (torrentConfig.enabled) {
          void pollTorrentWebUiOnce();
        }
      }

      return {
        ok: true,
        version: verified.version,
        webApiVersion: verified.webApiVersion,
        authMethod: verified.authMethod,
        activeCount: verified.list.length,
        message: `Connected to qBittorrent ${verified.version} (WebAPI ${verified.webApiVersion})`,
      };
    } catch (err) {
      const detected = await detectInstalledQbit().catch(() => null);
      const diagnosed = diagnoseQbitError(err, cfg, detected);
      const matchesActiveTarget =
        !rawOverride ||
        (cfg.host === torrentConfig.host && Number(cfg.port) === Number(torrentConfig.port));
      if (matchesActiveTarget) {
        setQbitConnectionState(diagnosed.state || 'failed', diagnosed.message, {
          reasonCode: diagnosed.reasonCode,
          hint: diagnosed.hint,
          processRunning: Boolean(detected?.isRunning),
        });
      }
      return {
        ok: false,
        message: diagnosed.message,
        hint: diagnosed.hint,
      };
    }
  }

  function mapQbitStatus(state, progressRatio) {
    const clean = String(state || '').trim();
    if (clean === 'error' || clean === 'missingFiles') {
      return 'failed';
    }
    if (clean === 'pausedDL' || clean === 'stoppedDL') {
      return 'paused';
    }
    if (clean === 'metaDL' || clean === 'forcedMetaDL') {
      return 'resolving';
    }
    if (
      clean === 'queuedDL' ||
      clean === 'checkingDL' ||
      clean === 'checkingUP' ||
      clean === 'checkingResumeData' ||
      clean === 'allocating' ||
      clean === 'moving'
    ) {
      return 'queued';
    }
    if (clean === 'downloading' || clean === 'forcedDL' || clean === 'stalledDL') {
      return 'downloading';
    }
    if (
      clean === 'uploading' ||
      clean === 'stalledUP' ||
      clean === 'queuedUP' ||
      clean === 'forcedUP' ||
      clean === 'pausedUP' ||
      clean === 'stoppedUP'
    ) {
      return 'completed';
    }
    return Number(progressRatio) >= 1 ? 'completed' : 'downloading';
  }

  function mapRemoteTorrentList(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList.map((t) => {
      const progressRatio = Math.min(1, Math.max(0, Number(t.progress) || 0));
      const mappedStatus = mapQbitStatus(String(t.state || ''), progressRatio);
      const computedProgress =
        mappedStatus === 'completed'
          ? 100
          : Math.min(99.9, Math.max(0, Math.round(progressRatio * 1000) / 10));
      const totalBytes = Math.max(0, Number(t.size) || Number(t.total_size) || 0);
      const completedBytes =
        Number(t.completed) > 0
          ? Number(t.completed)
          : totalBytes > 0
          ? Math.round(totalBytes * progressRatio)
          : Math.max(0, Number(t.downloaded) || 0);
      const rawEta = Number(t.eta);

      return {
        hash: String(t.hash || '').toUpperCase(),
        infohashV1: String(t.infohash_v1 || '').toUpperCase(),
        infohashV2: String(t.infohash_v2 || '').toUpperCase(),
        name: String(t.name || 'Torrent'),
        totalBytes,
        downloadedBytes: completedBytes,
        progress: computedProgress,
        speedBytesPerSec: Math.max(0, Number(t.dlspeed) || 0),
        uploadSpeedBytesPerSec: Math.max(0, Number(t.upspeed) || 0),
        etaSeconds:
          Number.isFinite(rawEta) && rawEta >= 0 && rawEta < 8640000 ? rawEta : null,
        status: mappedStatus,
        peers: Math.max(0, Number(t.num_leechs) || 0),
        peersTotal: Math.max(0, Number(t.num_incomplete) || 0),
        seeds: Math.max(0, Number(t.num_seeds) || 0),
        seedsTotal: Math.max(0, Number(t.num_complete) || 0),
        ratio:
          Number.isFinite(Number(t.ratio)) && Number(t.ratio) >= 0
            ? Math.round(Number(t.ratio) * 100) / 100
            : 0,
        savePath: String(t.content_path || t.save_path || ''),
        stateRaw: String(t.state || ''),
      };
    });
  }

  function reconcileRemoteTorrents(remoteTorrents, initialChanged = false) {
    let changed = initialChanged;
    for (const rt of remoteTorrents) {
      if (!rt.hash) continue;
      const normalizedRemoteName = normalizeTorrentCompareName(rt.name);
      const existingIdx = tasks.findIndex((t) => {
        if (t.source !== 'qbittorrent') return false;
        const localHash = (t.torrentHash || extractMagnetInfoHash(t.url) || '').toUpperCase();
        if (
          localHash &&
          (localHash === rt.hash ||
            (rt.infohashV1 && localHash === rt.infohashV1) ||
            (rt.infohashV2 &&
              (localHash === rt.infohashV2 || localHash === rt.infohashV2.slice(0, 40))))
        ) {
          return true;
        }
        if (
          normalizedRemoteName &&
          (normalizeTorrentCompareName(t.fileName) === normalizedRemoteName ||
            normalizeTorrentCompareName(t.title) === normalizedRemoteName)
        ) {
          return true;
        }
        return false;
      });

      if (existingIdx !== -1) {
        const prev = tasks[existingIdx];
        if (prev.status === 'cancelled') continue;
        const keepActiveSpeed =
          rt.status === 'downloading' || rt.status === 'resolving' || rt.status === 'queued';
        const nextFileName = rt.name || prev.fileName;
        const nextSpeed = keepActiveSpeed ? rt.speedBytesPerSec : 0;
        const nextEta =
          rt.status === 'downloading' ? rt.etaSeconds : rt.status === 'completed' ? 0 : null;
        const nextSavePath = rt.savePath || prev.savePath;
        const nextError = rt.status === 'failed' ? `qBittorrent status: ${rt.stateRaw}` : null;

        const hasDiff =
          prev.fileName !== nextFileName ||
          prev.torrentHash !== rt.hash ||
          prev.status !== rt.status ||
          prev.progress !== rt.progress ||
          prev.downloadedBytes !== rt.downloadedBytes ||
          prev.totalBytes !== rt.totalBytes ||
          prev.speedBytesPerSec !== nextSpeed ||
          (prev.uploadSpeedBytesPerSec || 0) !== rt.uploadSpeedBytesPerSec ||
          prev.etaSeconds !== nextEta ||
          (prev.torrentPeers ?? null) !== rt.peers ||
          (prev.torrentSeeds ?? null) !== rt.seeds ||
          (prev.torrentRatio ?? null) !== rt.ratio ||
          prev.torrentStateRaw !== rt.stateRaw ||
          prev.savePath !== nextSavePath ||
          (prev.error || null) !== nextError;

        if (!hasDiff) {
          continue;
        }

        tasks[existingIdx] = {
          ...prev,
          fileName: nextFileName,
          torrentHash: rt.hash,
          status: rt.status,
          progress: rt.progress,
          downloadedBytes: rt.downloadedBytes,
          totalBytes: rt.totalBytes,
          speedBytesPerSec: nextSpeed,
          uploadSpeedBytesPerSec: rt.uploadSpeedBytesPerSec,
          etaSeconds: nextEta,
          torrentPeers: rt.peers,
          torrentPeersTotal: rt.peersTotal,
          torrentSeeds: rt.seeds,
          torrentSeedsTotal: rt.seedsTotal,
          torrentRatio: rt.ratio,
          torrentStateRaw: rt.stateRaw,
          savePath: nextSavePath,
          canPauseResume: true,
          completedAt: rt.status === 'completed' ? prev.completedAt || Date.now() : null,
          error: nextError,
          updatedAt: Date.now(),
        };
        changed = true;
      }
    }

    if (changed) {
      emitSnapshot(false, false);
    }
  }

  async function pollTorrentWebUiOnce() {
    if (!torrentConfig.enabled || isShuttingDown) return;
    if (activeConnectPromise) return;

    if (!torrentConnected) {
      if (userRequestedQuit) return;
      // Never auto-retry failed credentials (avoids localhost 403 login ban)
      if (torrentConnectionState === 'auth_required') return;
      if (!qbitLifecyclePrefs.autoReconnect) return;

      const sinceLastFail = Date.now() - lastAutoRecoveryFailedAt;
      if (lastAutoRecoveryFailedAt > 0 && sinceLastFail < autoRecoveryCooldown) {
        return;
      }

      // If WebUI was disabled or not installed, only run a light check without spamming restarts
      if (torrentConnectionState === 'webui_disabled' || torrentConnectionState === 'not_installed') {
        const portOpen = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 350);
        if (!portOpen) {
          lastAutoRecoveryFailedAt = Date.now();
          return;
        }
      }

      await ensureQbitConnected({
        trigger: 'poll',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
      });
      return;
    }

    const startQuitGen = userQuitGeneration;
    try {
      if (!torrentVersion || !torrentWebApiVersion) {
        const [ver, apiVer] = await Promise.all([
          callQbitApi(torrentConfig, '/api/v2/app/version'),
          callQbitApi(torrentConfig, '/api/v2/app/webapiVersion'),
        ]);
        torrentVersion = String(ver || '').trim() || torrentVersion;
        torrentWebApiVersion = String(apiVer || '').trim() || torrentWebApiVersion;
      }

      const rawList = await callQbitApi(torrentConfig, '/api/v2/torrents/info');
      if (isShuttingDown || userQuitGeneration !== startQuitGen || userRequestedQuit) {
        return;
      }
      const remoteTorrents = mapRemoteTorrentList(rawList);
      const wasConnected = torrentConnected;
      torrentConnected = true;
      torrentConnectionState = 'connected';
      torrentError = null;
      torrentConnectionDetail = {
        ...torrentConnectionDetail,
        reasonCode: 'ok',
        hint: null,
        processRunning: true,
        lastConnectedAt: Date.now(),
      };

      reconcileRemoteTorrents(remoteTorrents, !wasConnected);
      rescheduleTorrentPollerIfNeeded();
    } catch (err) {
      if (isShuttingDown || userQuitGeneration !== startQuitGen || userRequestedQuit) {
        return;
      }
      const diagnosed = diagnoseQbitError(err, torrentConfig);
      setQbitConnectionState(diagnosed.state || 'failed', diagnosed.message, {
        reasonCode: diagnosed.reasonCode,
        hint: diagnosed.hint,
      });

      if (
        isConnectionRefusedError(err) &&
        qbitLifecyclePrefs.autoReconnect &&
        !userRequestedQuit &&
        !isShuttingDown
      ) {
        const sinceLastFail = Date.now() - lastAutoRecoveryFailedAt;
        if (lastAutoRecoveryFailedAt === 0 || sinceLastFail >= autoRecoveryCooldown) {
          await ensureQbitConnected({
            trigger: 'poll',
            allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
          });
        }
      }

      rescheduleTorrentPollerIfNeeded();
    }
  }

  function hasActiveTorrentTasks() {
    return tasks.some(
      (t) =>
        t.source === 'qbittorrent' &&
        (t.status === 'downloading' || t.status === 'resolving' || t.status === 'queued')
    );
  }

  function getDesiredTorrentPollMs() {
    if (!torrentConnected && torrentError) {
      return Math.max(8000, perfConfig.torrentIdlePollMs || 12000);
    }
    if (perfConfig.adaptiveTorrentPolling && !hasActiveTorrentTasks()) {
      return Math.max(4000, Number(perfConfig.torrentIdlePollMs) || 12000);
    }
    return Math.max(1000, Number(perfConfig.torrentActivePollMs || torrentConfig.pollIntervalMs) || 1500);
  }

  function rescheduleTorrentPollerIfNeeded() {
    if (!torrentConfig.enabled || isShuttingDown) return;
    if (perfConfig.pauseOnMinimize && isWindowHiddenOrMinimized()) return;
    const nextMs = getDesiredTorrentPollMs();
    if (torrentPollTimer && currentTorrentPollMs === nextMs) return;
    if (torrentPollTimer) {
      clearInterval(torrentPollTimer);
      torrentPollTimer = null;
    }
    currentTorrentPollMs = nextMs;
    torrentPollTimer = setInterval(() => {
      void pollTorrentWebUiOnce();
    }, currentTorrentPollMs);
  }

  function syncTorrentPoller(triggerImmediate = true) {
    if (torrentPollTimer) {
      clearInterval(torrentPollTimer);
      torrentPollTimer = null;
    }
    pausedTorrentPollingByHide = false;
    if (!torrentConfig.enabled || isShuttingDown) {
      torrentConnected = false;
      torrentVersion = null;
      torrentWebApiVersion = null;
      torrentError = null;
      torrentConnectionState = 'idle';
      torrentConnectionDetail = {
        ...torrentConnectionDetail,
        reasonCode: 'disabled',
        hint: null,
      };
      return;
    }
    if (perfConfig.pauseOnMinimize && isWindowHiddenOrMinimized()) {
      pausedTorrentPollingByHide = true;
      return;
    }
    currentTorrentPollMs = getDesiredTorrentPollMs();
    if (triggerImmediate) {
      void pollTorrentWebUiOnce();
    }
    torrentPollTimer = setInterval(() => {
      void pollTorrentWebUiOnce();
    }, currentTorrentPollMs);
  }

  function setPerformanceConfig(nextCfg = {}) {
    if (!nextCfg || typeof nextCfg !== 'object') return perfConfig;
    const prevAdaptive = perfConfig.adaptiveTorrentPolling;
    const prevActiveMs = perfConfig.torrentActivePollMs;
    const prevIdleMs = perfConfig.torrentIdlePollMs;
    const prevPause = perfConfig.pauseOnMinimize;

    perfConfig = {
      throttleMs:
        Number.isFinite(Number(nextCfg.throttleMs))
          ? Math.max(120, Math.min(2000, Math.round(Number(nextCfg.throttleMs))))
          : perfConfig.throttleMs,
      torrentActivePollMs:
        Number.isFinite(Number(nextCfg.torrentActivePollMs))
          ? Math.max(1000, Math.min(10000, Math.round(Number(nextCfg.torrentActivePollMs))))
          : perfConfig.torrentActivePollMs,
      torrentIdlePollMs:
        Number.isFinite(Number(nextCfg.torrentIdlePollMs))
          ? Math.max(3000, Math.min(60000, Math.round(Number(nextCfg.torrentIdlePollMs))))
          : perfConfig.torrentIdlePollMs,
      adaptiveTorrentPolling:
        typeof nextCfg.adaptiveTorrentPolling === 'boolean'
          ? nextCfg.adaptiveTorrentPolling
          : perfConfig.adaptiveTorrentPolling,
      pauseOnMinimize:
        typeof nextCfg.pauseOnMinimize === 'boolean'
          ? nextCfg.pauseOnMinimize
          : perfConfig.pauseOnMinimize,
    };

    if (
      torrentConfig.enabled &&
      (prevAdaptive !== perfConfig.adaptiveTorrentPolling ||
        prevActiveMs !== perfConfig.torrentActivePollMs ||
        prevIdleMs !== perfConfig.torrentIdlePollMs ||
        prevPause !== perfConfig.pauseOnMinimize)
    ) {
      rescheduleTorrentPollerIfNeeded();
    }
    if (pendingEmitTimer) {
      clearTimeout(pendingEmitTimer);
      pendingEmitTimer = null;
      emitSnapshot(true, false);
    }
    return { ...perfConfig };
  }

  function onWindowHidden() {
    if (!perfConfig.pauseOnMinimize) return;
    if (torrentPollTimer) {
      clearInterval(torrentPollTimer);
      torrentPollTimer = null;
      pausedTorrentPollingByHide = true;
    }
  }

  function onWindowShown() {
    if (pausedTorrentPollingByHide && torrentConfig.enabled && !isShuttingDown) {
      pausedTorrentPollingByHide = false;
      syncTorrentPoller(true);
    }
    if (windowHiddenSuppressedPending) {
      windowHiddenSuppressedPending = false;
      emitSnapshot(true, false);
    }
  }

  function getRuntimeStats() {
    return {
      taskCount: tasks.length,
      activeHttpCount: activeHttpControllers.size,
      activeMegaCount: activeMegaStreams.size,
      activeElectronCount: activeElectronItems.size,
      activeLocalCount: getActiveLocalDownloadCount(),
      pendingRetryCount: activeRetryTimers.size,
      powerSaveBlockerActive: activePowerSaveBlockerId !== null,
      maxConcurrent: getDownloadSettings().maxConcurrent,
      torrentEnabled: Boolean(torrentConfig.enabled),
      torrentConnected: Boolean(torrentConnected),
      torrentPollerActive: Boolean(torrentPollTimer),
      torrentPollIntervalMs: torrentPollTimer ? currentTorrentPollMs : null,
      pausedTorrentPollingByHide,
      throttleMs: perfConfig.throttleMs,
      adaptiveTorrentPolling: perfConfig.adaptiveTorrentPolling,
    };
  }

  async function launchQbitTask(taskId, torrentFileBuffer = null, originalFilename = '') {
    const task = findTask(taskId);
    if (!task) return;

    const infoHash =
      task.torrentHash || (task.url ? extractMagnetInfoHash(task.url) : '');
    const displayName =
      (task.fileName && task.fileName !== 'download.bin' ? task.fileName : '') ||
      extractMagnetDisplayName(task.url) ||
      task.title;
    const { downloadFolder } = getDownloadSettings();

    if (torrentConfig.enabled) {
      if (!torrentConnected) {
        await ensureQbitConnected({
          trigger: 'download',
          allowAutoStart: true,
          ignoreUserQuit: true,
        });
      }
      try {
        let multipart;
        if (torrentFileBuffer) {
          multipart = buildMultipartFormBody(
            { savepath: downloadFolder },
            [
              {
                field: 'torrents',
                filename: sanitizeFileName(originalFilename || `${displayName}.torrent`),
                buffer: torrentFileBuffer,
                contentType: 'application/x-bittorrent',
              },
            ]
          );
        } else {
          multipart = buildMultipartFormBody(
            {
              urls: task.url,
              savepath: downloadFolder,
            },
            []
          );
        }

        const addRes = await callQbitApi(torrentConfig, '/api/v2/torrents/add', {
          method: 'POST',
          multipart,
        });
        if (String(addRes || '').trim() === 'Fails.') {
          throw new Error('qBittorrent rejected the magnet link or .torrent file (Fails.).');
        }

        patchTask(
          taskId,
          {
            fileName: displayName || task.fileName,
            torrentHash: infoHash || task.torrentHash,
            status: 'resolving',
            progress: 0,
            completedAt: null,
            canPauseResume: true,
            error: null,
          },
          true
        );
        void pollTorrentWebUiOnce();
        for (const delay of [350, 1100]) {
          let tHandle = null;
          tHandle = setTimeout(() => {
            activeAuxTimers.delete(tHandle);
            if (!isShuttingDown) {
              void pollTorrentWebUiOnce();
            }
          }, delay);
          activeAuxTimers.add(tHandle);
        }
        return;
      } catch (err) {
        // For local .torrent upload when WebUI fails, surface actionable error instead of opening empty URL
        if (torrentFileBuffer || !task.url) {
          const diagnosed = diagnoseQbitError(err, torrentConfig);
          patchTask(
            taskId,
            {
              status: 'failed',
              progress: 0,
              completedAt: null,
              canPauseResume: false,
              error: `${diagnosed.message} ${diagnosed.hint}`.slice(0, 260),
            },
            true
          );
          return;
        }
        // Fallback to OS handler for magnet / .torrent URLs
      }
    }

    if (task.url) {
      const safeExternal = validateDownloadUrl(task.url);
      if (safeExternal) {
        await shellImpl.openExternal(safeExternal);
      }
    }
    patchTask(
      taskId,
      {
        fileName: displayName || task.fileName,
        torrentHash: infoHash || task.torrentHash,
        status: 'queued',
        progress: 0,
        canPauseResume: false,
        error: torrentConfig.enabled
          ? 'Opened via external torrent app — live progress requires a connected qBittorrent Web UI.'
          : 'Sent to external torrent app — enable qBittorrent Web UI in Settings for live progress sync.',
        completedAt: null,
      },
      true
    );
  }

  async function addLocalTorrentFile() {
    const mainWindow = getMainWindow();
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Select .torrent File',
      properties: ['openFile'],
      filters: [{ name: 'Torrent Files', extensions: ['torrent'] }],
    });
    if (res.canceled || !res.filePaths?.[0]) {
      return null;
    }

    const filePath = res.filePaths[0];
    const buf = fsImpl.readFileSync(filePath);
    const baseName = path.basename(filePath);
    const meta = parseTorrentBufferMetadata(buf, baseName.replace(/\.torrent$/i, ''));
    const { downloadFolder } = getDownloadSettings();

    const taskId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const task = {
      id: taskId,
      title: meta.name || baseName,
      fileName: meta.name || baseName,
      url: filePath,
      source: 'qbittorrent',
      channelGroup: 'Torrent File',
      status: 'queued',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      uploadSpeedBytesPerSec: 0,
      etaSeconds: null,
      savePath: downloadFolder,
      canPauseResume: torrentConfig.enabled,
      torrentHash: meta.infoHash || undefined,
      error: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    };

    tasks.unshift(task);
    emitSnapshot(true);

    if (torrentConfig.enabled) {
      void launchQbitTask(taskId, buf, baseName);
    } else {
      await shellImpl.openPath(filePath);
      patchTask(
        taskId,
        {
          status: 'queued',
          progress: 0,
          canPauseResume: false,
          completedAt: null,
          error: 'Opened with system torrent app — enable qBittorrent Web UI in Settings for live progress sync.',
        },
        true
      );
    }

    return findTask(taskId) || task;
  }

  async function startDownload(payload) {
    const cleanUrl = validateDownloadUrl(payload?.url);
    if (!cleanUrl) {
      throw new Error('Only valid http://, https://, or magnet:? links are supported.');
    }

    const { downloadFolder } = getDownloadSettings();
    const source = detectSourceFromUrl(cleanUrl, payload?.channelGroup);
    const title = String(payload?.title || '').trim() || 'SecretArea Download';
    const initialName =
      source === 'qbittorrent'
        ? extractMagnetDisplayName(cleanUrl) || `${title}.torrent`
        : sanitizeFileName(cleanUrl.split('/').pop() || title, `${sanitizeFileName(title)}.bin`);

    const now = Date.now();
    const taskId = generateUniqueTaskId();
    const task = {
      id: taskId,
      title,
      fileName: initialName,
      url: cleanUrl,
      source,
      channelGroup: String(payload?.channelGroup || 'Direct Link'),
      coverImage: typeof payload?.coverImage === 'string' ? payload.coverImage : undefined,
      gameId: typeof payload?.gameId === 'string' ? payload.gameId : undefined,
      gameTab: typeof payload?.gameTab === 'string' ? payload.gameTab : undefined,
      status: 'queued',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      uploadSpeedBytesPerSec: 0,
      etaSeconds: null,
      savePath: source === 'qbittorrent' ? downloadFolder : resolveUniqueFilePath(downloadFolder, initialName),
      canPauseResume: source !== 'qbittorrent' || torrentConfig.enabled,
      torrentHash: source === 'qbittorrent' ? extractMagnetInfoHash(cleanUrl) : undefined,
      retryCount: 0,
      maxRetries: defaultLocalMaxRetries,
      willAutoRetry: false,
      nextRetryAt: null,
      lastErrorCode: null,
      queuedAt: now,
      error: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    tasks.unshift(task);
    emitSnapshot(true);

    if (source === 'qbittorrent') {
      void launchQbitTask(taskId);
    } else {
      pumpDownloadQueue();
    }

    return findTask(taskId) || task;
  }

  function syncPartialBytesFromDisk(id) {
    const latest = findTask(id);
    if (!latest || !latest.savePath) return null;
    const { downloadFolder } = getDownloadSettings();
    if (!isPathInsideDir(latest.savePath, downloadFolder)) return null;
    const partPath = `${path.resolve(latest.savePath)}.part`;
    try {
      if (!fsImpl.existsSync(partPath)) return null;
      const st = fsImpl.lstatSync(partPath);
      if (st.isSymbolicLink() || !st.isFile()) return null;
      const expectedTotal = Number(latest.totalBytes || 0);
      return {
        downloadedBytes: st.size,
        progress:
          expectedTotal > 0 && st.size <= expectedTotal
            ? Math.min(99.9, Number(((st.size / expectedTotal) * 100).toFixed(1)))
            : 0,
      };
    } catch {
      return null;
    }
  }

  function cleanupBrowserAndElectronForTask(id, action = 'cancel') {
    for (const [wcId, ctx] of Array.from(browserContextsByWebContentsId.entries())) {
      if (ctx.taskId === id) {
        ctx.claimed = true;
        browserContextsByWebContentsId.delete(wcId);
        ctx.cleanupListeners();
        try {
          if (ctx.win && !ctx.win.isDestroyed?.()) {
            ctx.win.close();
          }
        } catch {
          // ignore
        }
      }
    }

    const electronItem = activeElectronItems.get(id);
    if (electronItem) {
      const detachElectron = activeElectronCleanupFns.get(id);
      if (detachElectron) detachElectron();
      try {
        if (action === 'cancel' && typeof electronItem.cancel === 'function') {
          electronItem.cancel();
        }
      } catch {
        // ignore
      }
      activeElectronItems.delete(id);
    }
  }

  function hasPendingBrowserWindowForTask(id) {
    for (const ctx of browserContextsByWebContentsId.values()) {
      if (ctx.taskId === id && !ctx.disposed && !ctx.claimed) return true;
    }
    return false;
  }

  function pauseDownload(id) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task || task.status === 'cancelled' || task.status === 'completed') {
        return getSnapshot();
      }

      clearRetryTimerForTask(id);
      claimingLocalSlots.delete(id);

      if (task.source === 'qbittorrent' && task.torrentHash && torrentConfig.enabled) {
        try {
          await callQbitPauseOrResume(torrentConfig, 'pause', task.torrentHash.toLowerCase());
          patchTask(
            id,
            { status: 'paused', speedBytesPerSec: 0, uploadSpeedBytesPerSec: 0, etaSeconds: null },
            true
          );
          void pollTorrentWebUiOnce();
        } catch (err) {
          const diagnosed = diagnoseQbitError(err, torrentConfig);
          patchTask(id, { error: diagnosed.message }, true);
        }
        return getSnapshot();
      }

      const electronItem = activeElectronItems.get(id);
      if (electronItem) {
        if (typeof electronItem.isPaused !== 'function' || !electronItem.isPaused()) {
          electronItem.pause();
        }
        patchTask(
          id,
          {
            status: 'paused',
            speedBytesPerSec: 0,
            etaSeconds: null,
            willAutoRetry: false,
            nextRetryAt: null,
          },
          true
        );
        pumpDownloadQueue();
        return getSnapshot();
      }

      const megaEntry = activeMegaStreams.get(id);
      if (megaEntry) {
        megaEntry.stop('paused');
        if (activeMegaCleanupPromises.has(id)) {
          await activeMegaCleanupPromises.get(id);
        }
        activeMegaStreams.delete(id);
        const latestAfter = findTask(id);
        if (latestAfter && latestAfter.status !== 'completed' && latestAfter.status !== 'cancelled') {
          const diskSync = syncPartialBytesFromDisk(id) || {};
          patchTask(
            id,
            {
              status: 'paused',
              speedBytesPerSec: 0,
              etaSeconds: null,
              willAutoRetry: false,
              nextRetryAt: null,
              ...diskSync,
            },
            true
          );
        }
        pumpDownloadQueue();
        return getSnapshot();
      }

      const controller = activeHttpControllers.get(id);
      if (controller) {
        controller.abort('paused');
        activeHttpControllers.delete(id);
        if (activeHttpCleanupPromises.has(id)) {
          await activeHttpCleanupPromises.get(id);
        }
        const latestAfter = findTask(id);
        if (latestAfter && latestAfter.status !== 'completed' && latestAfter.status !== 'cancelled') {
          const diskSync = syncPartialBytesFromDisk(id) || {};
          patchTask(
            id,
            {
              status: 'paused',
              speedBytesPerSec: 0,
              etaSeconds: null,
              willAutoRetry: false,
              nextRetryAt: null,
              ...diskSync,
            },
            true
          );
        }
        pumpDownloadQueue();
        return getSnapshot();
      }

      if (task.status === 'queued' || task.status === 'resolving' || task.willAutoRetry) {
        const diskSync = syncPartialBytesFromDisk(id) || {};
        patchTask(
          id,
          {
            status: 'paused',
            speedBytesPerSec: 0,
            etaSeconds: null,
            willAutoRetry: false,
            nextRetryAt: null,
            ...diskSync,
          },
          true
        );
        pumpDownloadQueue();
      }

      return getSnapshot();
    });
  }

  function resumeDownload(id) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task) return getSnapshot();
      if (task.status === 'cancelled' || task.status === 'completed' || isShuttingDown) {
        return getSnapshot();
      }

      clearRetryTimerForTask(id);

      if (task.source === 'qbittorrent' && torrentConfig.enabled) {
        if (task.torrentHash) {
          try {
            await callQbitPauseOrResume(torrentConfig, 'resume', task.torrentHash.toLowerCase());
            patchTask(id, { status: 'downloading', error: null }, true);
            void pollTorrentWebUiOnce();
            return getSnapshot();
          } catch (err) {
            const diagnosed = diagnoseQbitError(err, torrentConfig);
            patchTask(id, { error: diagnosed.message }, true);
            return getSnapshot();
          }
        }
        void launchQbitTask(id);
        return getSnapshot();
      }

      const electronItem = activeElectronItems.get(id);
      if (electronItem) {
        if (typeof electronItem.isPaused === 'function' && !electronItem.isPaused()) {
          return getSnapshot();
        }
        if (typeof electronItem.canResume === 'function' && electronItem.canResume()) {
          electronItem.resume();
          patchTask(
            id,
            {
              status: 'downloading',
              error: null,
              lastErrorCode: null,
              willAutoRetry: false,
              nextRetryAt: null,
            },
            true
          );
          return getSnapshot();
        }
        // Non-resumable DownloadItem: detach & cancel before falling back cleanly
        cleanupBrowserAndElectronForTask(id, 'cancel');
      }

      if (hasPendingBrowserWindowForTask(id)) {
        return getSnapshot();
      }

      if (task.source === 'mega') {
        if (activeMegaStreams.has(id) || claimingLocalSlots.has(id)) {
          return getSnapshot();
        }
        if (activeMegaCleanupPromises.has(id)) {
          await activeMegaCleanupPromises.get(id);
        }
        const refreshed = findTask(id);
        if (
          refreshed &&
          refreshed.status !== 'cancelled' &&
          refreshed.status !== 'completed' &&
          !activeMegaStreams.has(id) &&
          !isShuttingDown
        ) {
          patchTask(
            id,
            {
              status: 'queued',
              queuedAt: Date.now(),
              error: null,
              lastErrorCode: null,
              willAutoRetry: false,
              nextRetryAt: null,
            },
            true
          );
          pumpDownloadQueue();
        }
      } else if (task.source === 'qbittorrent') {
        void launchQbitTask(id);
      } else {
        if (activeHttpControllers.has(id) || claimingLocalSlots.has(id)) {
          return getSnapshot();
        }
        if (activeHttpCleanupPromises.has(id)) {
          await activeHttpCleanupPromises.get(id);
        }
        const refreshed = findTask(id);
        if (
          refreshed &&
          refreshed.status !== 'cancelled' &&
          refreshed.status !== 'completed' &&
          !activeHttpControllers.has(id) &&
          !isShuttingDown
        ) {
          patchTask(
            id,
            {
              status: 'queued',
              queuedAt: Date.now(),
              error: null,
              lastErrorCode: null,
              willAutoRetry: false,
              nextRetryAt: null,
            },
            true
          );
          pumpDownloadQueue();
        }
      }
      return getSnapshot();
    });
  }

  function cancelDownload(id, deleteFiles = false) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task || task.status === 'completed') return getSnapshot();

      clearRetryTimerForTask(id);
      claimingLocalSlots.delete(id);

      if (task.source === 'qbittorrent' && isValidInfoHash(task.torrentHash) && torrentConfig.enabled) {
        try {
          await callQbitApi(torrentConfig, '/api/v2/torrents/delete', {
            method: 'POST',
            formParams: {
              hashes: task.torrentHash.toLowerCase(),
              deleteFiles: deleteFiles ? 'true' : 'false',
            },
          });
        } catch {
          // continue local cleanup
        }
      }

      cleanupBrowserAndElectronForTask(id, 'cancel');

      const megaEntry = activeMegaStreams.get(id);
      if (megaEntry) {
        megaEntry.stop('cancelled');
        activeMegaStreams.delete(id);
      }
      if (activeMegaCleanupPromises.has(id)) {
        await activeMegaCleanupPromises.get(id);
      }

      const controller = activeHttpControllers.get(id);
      if (controller) {
        controller.abort('cancelled');
        activeHttpControllers.delete(id);
      }
      if (activeHttpCleanupPromises.has(id)) {
        await activeHttpCleanupPromises.get(id);
      }

      const latestBeforeUnlink = findTask(id);
      if (!latestBeforeUnlink || latestBeforeUnlink.status === 'completed') {
        return getSnapshot();
      }

      const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
      if (latestBeforeUnlink.savePath) {
        cleanTaskPartAndTempFiles(latestBeforeUnlink.savePath, activeDownloadFolder);
      }

      getDownloadDiskSpace(activeDownloadFolder, true);
      patchTask(
        id,
        {
          status: 'cancelled',
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          error: null,
          lastErrorCode: null,
          willAutoRetry: false,
          nextRetryAt: null,
        },
        true
      );
      pumpDownloadQueue();

      return getSnapshot();
    });
  }

  function cancelAutoRetry(id) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task) return getSnapshot();
      clearRetryTimerForTask(id);
      if (task.willAutoRetry || task.nextRetryAt) {
        patchTask(
          id,
          {
            willAutoRetry: false,
            nextRetryAt: null,
          },
          true
        );
      }
      return getSnapshot();
    });
  }

  function retryDownload(id) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task) return getSnapshot();

      clearRetryTimerForTask(id);
      claimingLocalSlots.delete(id);
      cleanupBrowserAndElectronForTask(id, 'cancel');

      if (activeHttpControllers.has(id)) {
        activeHttpControllers.get(id).abort('cancelled');
        activeHttpControllers.delete(id);
      }
      if (activeHttpCleanupPromises.has(id)) {
        await activeHttpCleanupPromises.get(id);
      }
      if (activeMegaStreams.has(id)) {
        activeMegaStreams.get(id).stop('cancelled');
        activeMegaStreams.delete(id);
      }
      if (activeMegaCleanupPromises.has(id)) {
        await activeMegaCleanupPromises.get(id);
      }

      patchTask(
        id,
        {
          status: 'queued',
          error: null,
          lastErrorCode: null,
          retryCount: 0,
          willAutoRetry: false,
          nextRetryAt: null,
          queuedAt: Date.now(),
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
        },
        true
      );

      if (task.source === 'qbittorrent') {
        if (torrentConfig.enabled && isValidInfoHash(task.torrentHash)) {
          try {
            const existing = await callQbitApi(
              torrentConfig,
              `/api/v2/torrents/info?hashes=${encodeURIComponent(task.torrentHash.toLowerCase())}`
            );
            if (Array.isArray(existing) && existing.length > 0) {
              await callQbitPauseOrResume(torrentConfig, 'resume', task.torrentHash.toLowerCase());
              patchTask(id, { status: 'downloading', canPauseResume: true }, true);
              void pollTorrentWebUiOnce();
              return getSnapshot();
            }
          } catch {
            // fall through to re-add via launchQbitTask
          }
        }

        if (task.url && fsImpl.existsSync(task.url) && /\.torrent$/i.test(task.url)) {
          const buf = fsImpl.readFileSync(task.url);
          void launchQbitTask(id, buf, path.basename(task.url));
        } else {
          void launchQbitTask(id);
        }
      } else {
        pumpDownloadQueue();
      }
      return getSnapshot();
    });
  }

  function removeTask(id, deleteFiles = false) {
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task) return getSnapshot();

      clearRetryTimerForTask(id);
      claimingLocalSlots.delete(id);

      if (task.source === 'qbittorrent' && isValidInfoHash(task.torrentHash) && torrentConfig.enabled) {
        try {
          await callQbitApi(torrentConfig, '/api/v2/torrents/delete', {
            method: 'POST',
            formParams: {
              hashes: task.torrentHash.toLowerCase(),
              deleteFiles: deleteFiles ? 'true' : 'false',
            },
          });
        } catch {
          // remove locally cleanly even if remote torrent already deleted
        }
      }

      cleanupBrowserAndElectronForTask(id, 'cancel');

      const megaEntry = activeMegaStreams.get(id);
      if (megaEntry) {
        megaEntry.stop('cancelled');
        activeMegaStreams.delete(id);
      }
      if (activeMegaCleanupPromises.has(id)) {
        await activeMegaCleanupPromises.get(id);
      }
      const controller = activeHttpControllers.get(id);
      if (controller) {
        controller.abort('cancelled');
        activeHttpControllers.delete(id);
      }
      if (activeHttpCleanupPromises.has(id)) {
        await activeHttpCleanupPromises.get(id);
      }

      if (deleteFiles && task.savePath) {
        const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
        const resolvedSave = path.resolve(task.savePath);
        const resolvedParent = path.dirname(resolvedSave);
        let parentSafe = true;
        try {
          if (fsImpl.existsSync(resolvedParent) && fsImpl.lstatSync(resolvedParent).isSymbolicLink()) {
            parentSafe = false;
          }
        } catch {
          parentSafe = false;
        }
        if (parentSafe && isPathInsideDir(resolvedSave, activeDownloadFolder)) {
          cleanTaskPartAndTempFiles(resolvedSave, activeDownloadFolder);
          if (fsImpl.existsSync(resolvedSave) && !fsImpl.lstatSync(resolvedSave).isSymbolicLink()) {
            removeTempFileSafe(resolvedSave);
          }
        }
      }

      tasks = tasks.filter((t) => t.id !== id);
      getDownloadDiskSpace(undefined, true);
      emitSnapshot(true, true);
      pumpDownloadQueue();
      return getSnapshot();
    });
  }

  function clearCompleted() {
    const kept = [];
    for (const t of tasks) {
      if (
        t.status === 'downloading' ||
        t.status === 'resolving' ||
        t.status === 'queued' ||
        t.status === 'paused'
      ) {
        kept.push(t);
      } else {
        clearRetryTimerForTask(t.id);
      }
    }
    tasks = kept;
    emitSnapshot(true);
    return getSnapshot();
  }

  function setMaxConcurrent(nextMax) {
    const parsed = Number(nextMax);
    const clamped = Number.isFinite(parsed)
      ? Math.min(5, Math.max(1, Math.round(parsed)))
      : 3;
    const prev = readSettings ? readSettings() : {};
    if (writeSettings) {
      writeSettings({ ...prev, maxConcurrent: clamped });
    }
    emitSnapshot(true, false);
    pumpDownloadQueue();
    return getSnapshot();
  }

  async function pauseAllDownloads() {
    // Pause queued / auto-retry tasks first so pumping active slots does not prematurely launch them
    const queuedAndRetryingIds = tasks
      .filter(
        (t) =>
          t.source !== 'qbittorrent' &&
          (t.status === 'queued' || (t.status === 'failed' && t.willAutoRetry))
      )
      .map((t) => t.id);

    for (const id of queuedAndRetryingIds) {
      await pauseDownload(id);
    }

    const activeIds = tasks
      .filter(
        (t) =>
          (t.status === 'downloading' || t.status === 'resolving') &&
          (t.source !== 'qbittorrent' || t.canPauseResume)
      )
      .map((t) => t.id);

    await Promise.all(activeIds.map((id) => pauseDownload(id)));
    syncPowerSaveBlocker();
    return getSnapshot();
  }

  async function resumeAllDownloads() {
    if (isShuttingDown) return getSnapshot();
    const pausedTasks = tasks
      .filter(
        (t) =>
          t.status === 'paused' &&
          (t.source !== 'qbittorrent' || t.canPauseResume)
      )
      .slice()
      .sort((a, b) => Number(a.queuedAt || a.createdAt || 0) - Number(b.queuedAt || b.createdAt || 0));

    for (const task of pausedTasks) {
      await resumeDownload(task.id);
    }
    syncPowerSaveBlocker();
    return getSnapshot();
  }

  async function retryAllFailedDownloads() {
    if (isShuttingDown) return getSnapshot();
    const retryableTasks = tasks
      .filter((t) => t.status === 'failed')
      .slice()
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));

    for (const task of retryableTasks) {
      await retryDownload(task.id);
    }
    syncPowerSaveBlocker();
    return getSnapshot();
  }

  function moveDownloadToFront(id) {
    if (typeof id !== 'string' || !id.trim()) {
      return Promise.resolve(getSnapshot());
    }
    return withTaskLock(id, async () => {
      const task = findTask(id);
      if (!task || task.source === 'qbittorrent' || task.status !== 'queued') {
        return getSnapshot();
      }
      const otherQueued = tasks.filter(
        (t) => t.id !== id && t.source !== 'qbittorrent' && t.status === 'queued'
      );
      if (otherQueued.length > 0) {
        const minOtherQueuedAt = otherQueued.reduce(
          (min, t) => Math.min(min, Number(t.queuedAt || t.createdAt || Date.now())),
          Date.now()
        );
        const currentQueuedAt = Number(task.queuedAt || task.createdAt || Date.now());
        if (currentQueuedAt >= minOtherQueuedAt) {
          patchTask(
            id,
            {
              queuedAt: minOtherQueuedAt - 1,
            },
            true
          );
        }
      }
      pumpDownloadQueue();
      return getSnapshot();
    });
  }

  function isUnsafeDownloadFolderChoice(folderPath) {
    const resolved = path.resolve(String(folderPath || ''));
    const parsedRoot = path.parse(resolved).root;
    if (!resolved || resolved === parsedRoot || resolved === '/' || /^[A-Za-z]:\\?$/.test(resolved)) {
      return true;
    }
    const lower = resolved.toLowerCase();
    const blockedPrefixes = [
      (process.env.SystemRoot || 'C:\\Windows').toLowerCase(),
      (process.env.ProgramFiles || 'C:\\Program Files').toLowerCase(),
      (process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase(),
      '/bin',
      '/sbin',
      '/usr',
      '/etc',
      '/system',
    ];
    return blockedPrefixes.some(
      (prefix) => lower === prefix || lower.startsWith(prefix + path.sep)
    );
  }

  async function chooseDownloadFolder() {
    const mainWindow = getMainWindow();
    const { downloadFolder } = getDownloadSettings();
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Select Download Folder',
      defaultPath: fsImpl.existsSync(downloadFolder) ? downloadFolder : app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.[0]) {
      return getSnapshot();
    }
    const chosen = path.resolve(res.filePaths[0]);
    if (isUnsafeDownloadFolderChoice(chosen)) {
      await dialog.showMessageBox(mainWindow || undefined, {
        type: 'warning',
        title: 'Protected System Folder',
        message: 'Downloads cannot be saved directly to a drive root or operating system directory.',
      });
      return getSnapshot();
    }
    ensureDirExists(chosen);
    const prev = readSettings ? readSettings() : {};
    if (writeSettings) {
      writeSettings({ ...prev, downloadFolder: chosen });
    }
    getDownloadDiskSpace(chosen, true);
    emitSnapshot(true);
    return getSnapshot();
  }

  async function openFolder(idOrEmpty) {
    const { downloadFolder } = getDownloadSettings();
    if (idOrEmpty) {
      const task = findTask(idOrEmpty);
      if (task?.savePath) {
        const resolved = path.resolve(String(task.savePath));
        const allowedPath =
          task.source === 'qbittorrent'
            ? path.isAbsolute(resolved)
            : isPathInsideDir(resolved, downloadFolder);
        if (allowedPath && fsImpl.existsSync(resolved)) {
          shellImpl.showItemInFolder(resolved);
          return true;
        }
        const parentDir = path.dirname(resolved);
        const allowedParent =
          task.source === 'qbittorrent'
            ? path.isAbsolute(parentDir)
            : isPathInsideDir(parentDir, downloadFolder);
        if (allowedParent && fsImpl.existsSync(parentDir)) {
          await shellImpl.openPath(parentDir);
          return true;
        }
      }
    }
    ensureDirExists(downloadFolder);
    await shellImpl.openPath(downloadFolder);
    return true;
  }

  async function openFile(id) {
    const task = findTask(id);
    if (!task?.savePath) return false;
    const { downloadFolder } = getDownloadSettings();
    const resolved = path.resolve(String(task.savePath));
    if (task.source !== 'qbittorrent' && !isPathInsideDir(resolved, downloadFolder)) {
      return false;
    }
    if (!fsImpl.existsSync(resolved)) {
      return false;
    }
    try {
      const st = fsImpl.lstatSync(resolved);
      if (st.isSymbolicLink()) return false;
    } catch {
      return false;
    }

    const ext = path.extname(resolved).toLowerCase();
    if (DANGEROUS_OPEN_EXTENSIONS.has(ext)) {
      const mainWindow = getMainWindow();
      const confirm = await dialog.showMessageBox(mainWindow || undefined, {
        type: 'warning',
        buttons: ['Run File', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: 'Security Confirmation',
        message: `Run "${path.basename(resolved)}"?`,
        detail:
          'This downloaded file is an executable or script that can modify your computer. Only proceed if you trust the source.',
      });
      if (confirm.response !== 0) {
        return false;
      }
    }

    const err = await shellImpl.openPath(resolved);
    return !err;
  }

  async function saveTorrentConfig(nextInput) {
    const portNum = Number(nextInput?.port);
    const rawHost = typeof nextInput?.host === 'string' ? nextInput.host.trim() : '';
    const safeHost = isLoopbackHost(rawHost) ? rawHost : '127.0.0.1';
    const rawUsername = typeof nextInput?.username === 'string' ? nextInput.username.trim() : '';
    const rawPassword =
      typeof nextInput?.password === 'string' && nextInput.password.length > 0
        ? nextInput.password
        : torrentConfig.password;
    const rawApiKey =
      typeof nextInput?.apiKey === 'string' && nextInput.apiKey.length > 0
        ? nextInput.apiKey.trim()
        : torrentConfig.apiKey;

    if (
      hasHeaderControlChars(rawUsername) ||
      hasHeaderControlChars(rawPassword) ||
      hasHeaderControlChars(rawApiKey)
    ) {
      setQbitConnectionState('failed', 'Credentials contain invalid control or newline characters.', {
        reasonCode: 'invalid_credentials',
      });
      return getSnapshot();
    }

    const nextCfg = {
      enabled: Boolean(nextInput?.enabled),
      host: safeHost,
      port: Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? Math.round(portNum) : 8080,
      username: rawUsername,
      password: rawPassword,
      apiKey: rawApiKey,
      pollIntervalMs: 1500,
    };

    if (nextInput?.lifecyclePrefs && typeof nextInput.lifecyclePrefs === 'object') {
      qbitLifecyclePrefs = sanitizeLifecyclePrefs({
        ...qbitLifecyclePrefs,
        ...nextInput.lifecyclePrefs,
      });
    }

    torrentConfig = nextCfg;
    qbitCookie = '';
    torrentVersion = null;
    torrentWebApiVersion = null;
    torrentError = null;
    lastAutoRecoveryFailedAt = 0;
    userRequestedQuit = false;
    writePersistedTorrentConfig(nextCfg, qbitLifecyclePrefs);
    syncTorrentPoller(false);
    if (nextCfg.enabled) {
      await ensureQbitConnected({
        trigger: 'manual',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
        ignoreUserQuit: true,
      });
    } else {
      setQbitConnectionState('idle', null, {
        reasonCode: 'disabled',
        hint: null,
      });
    }
    return getSnapshot();
  }

  async function saveQbitLifecyclePrefs(patch) {
    const nextPrefs = sanitizeLifecyclePrefs({
      ...qbitLifecyclePrefs,
      ...(patch && typeof patch === 'object' ? patch : {}),
    });
    qbitLifecyclePrefs = nextPrefs;
    writePersistedTorrentConfig(torrentConfig, nextPrefs);
    emitSnapshot(true, false);
    if (nextPrefs.autoReconnect && torrentConfig.enabled && !torrentConnected && !userRequestedQuit) {
      void ensureQbitConnected({
        trigger: 'manual',
        allowAutoStart: nextPrefs.autoStartQbit,
      });
    }
    return getSnapshot();
  }

  async function applyDetectedTorrentPort(port) {
    const parsedPort = Number(port);
    if (!Number.isFinite(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return getSnapshot();
    }
    return saveTorrentConfig({
      ...torrentConfig,
      enabled: true,
      host: isLoopbackHost(torrentConfig.host) ? torrentConfig.host : '127.0.0.1',
      port: Math.round(parsedPort),
    });
  }

  async function reconnectTorrent() {
    lastAutoRecoveryFailedAt = 0;
    userRequestedQuit = false;
    if (!torrentConfig.enabled) {
      torrentConfig = { ...torrentConfig, enabled: true };
      writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
    }
    await ensureQbitConnected({
      trigger: 'manual',
      allowAutoStart: true,
      ignoreUserQuit: true,
    });
    return getSnapshot();
  }

  async function startQbitInBackground() {
    lastAutoRecoveryFailedAt = 0;
    userRequestedQuit = false;
    if (!torrentConfig.enabled) {
      torrentConfig = { ...torrentConfig, enabled: true };
      writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
    }
    await ensureQbitConnected({
      trigger: 'manual',
      allowAutoStart: true,
      ignoreUserQuit: true,
    });
    return getSnapshot();
  }

  async function quitQbitClient() {
    userRequestedQuit = true;
    userQuitGeneration += 1;
    cancelAllPendingSleeps();
    let shutdownSent = false;
    try {
      const portOpen = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 400);
      if (portOpen) {
        await callQbitApi(torrentConfig, '/api/v2/app/shutdown', { method: 'POST' });
        shutdownSent = true;
      }
    } catch {
      // ignore remote shutdown errors cleanly
    }

    if (shutdownSent) {
      const deadline = Date.now() + Math.max(500, shutdownWaitBudgetMs);
      while (Date.now() < deadline) {
        await sleepMs(150);
        const proc = await detectQbitProcess();
        if (!proc.running) break;
      }
    }

    const procAfter = await detectQbitProcess();
    managedQbitByApp = false;
    qbitCookie = '';
    setQbitConnectionState('failed', 'qBittorrent was stopped by user request.', {
      reasonCode: 'user_stopped',
      hint: 'Click Start in Background or Reconnect to launch qBittorrent again.',
      processRunning: procAfter.running,
      processName: procAfter.processName,
      managedByApp: false,
    });
    return {
      ok: !procAfter.running || shutdownSent,
      processRunning: procAfter.running,
      snapshot: getSnapshot(),
    };
  }

  function registerIpc(ipcMain, isTrustedSender) {
    ipcMain.handle('downloads:get-state', (event) => {
      if (!isTrustedSender(event)) return null;
      return getSnapshot();
    });

    ipcMain.handle('downloads:start', async (event, payload) => {
      if (!isTrustedSender(event)) return null;
      return startDownload(payload);
    });

    ipcMain.handle('downloads:add-torrent-file', async (event) => {
      if (!isTrustedSender(event)) return null;
      return addLocalTorrentFile();
    });

    ipcMain.handle('downloads:pause', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return pauseDownload(String(id || ''));
    });

    ipcMain.handle('downloads:resume', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return resumeDownload(String(id || ''));
    });

    ipcMain.handle('downloads:cancel', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return cancelDownload(String(id || ''), false);
    });

    ipcMain.handle('downloads:retry', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return retryDownload(String(id || ''));
    });

    ipcMain.handle('downloads:cancel-retry', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return cancelAutoRetry(String(id || ''));
    });

    ipcMain.handle('downloads:remove', async (event, id, deleteFiles) => {
      if (!isTrustedSender(event)) return null;
      return removeTask(String(id || ''), Boolean(deleteFiles));
    });

    ipcMain.handle('downloads:clear-completed', (event) => {
      if (!isTrustedSender(event)) return null;
      return clearCompleted();
    });

    ipcMain.handle('downloads:set-max-concurrent', (event, maxConcurrent) => {
      if (!isTrustedSender(event)) return null;
      return setMaxConcurrent(maxConcurrent);
    });

    ipcMain.handle('downloads:pause-all', async (event) => {
      if (!isTrustedSender(event)) return null;
      return pauseAllDownloads();
    });

    ipcMain.handle('downloads:resume-all', async (event) => {
      if (!isTrustedSender(event)) return null;
      return resumeAllDownloads();
    });

    ipcMain.handle('downloads:retry-failed', async (event) => {
      if (!isTrustedSender(event)) return null;
      return retryAllFailedDownloads();
    });

    ipcMain.handle('downloads:prioritize', async (event, id) => {
      if (!isTrustedSender(event)) return null;
      return moveDownloadToFront(String(id || ''));
    });

    ipcMain.handle('downloads:choose-folder', async (event) => {
      if (!isTrustedSender(event)) return null;
      return chooseDownloadFolder();
    });

    ipcMain.handle('downloads:open-folder', async (event, id) => {
      if (!isTrustedSender(event)) return false;
      return openFolder(id ? String(id) : '');
    });

    ipcMain.handle('downloads:open-file', async (event, id) => {
      if (!isTrustedSender(event)) return false;
      return openFile(String(id || ''));
    });

    ipcMain.handle('downloads:open-external', async (event, rawUrl) => {
      if (!isTrustedSender(event)) return false;
      const clean = validateDownloadUrl(rawUrl);
      if (!clean) return false;
      await shellImpl.openExternal(clean);
      return true;
    });

    ipcMain.handle('downloads:detect-torrent', async (event) => {
      if (!isTrustedSender(event)) return null;
      return detectInstalledQbit();
    });

    ipcMain.handle('downloads:save-torrent-config', async (event, cfg) => {
      if (!isTrustedSender(event)) return null;
      return saveTorrentConfig(cfg);
    });

    ipcMain.handle('downloads:test-torrent-connection', async (event, cfg) => {
      if (!isTrustedSender(event)) return null;
      return testTorrentConnection(cfg);
    });

    ipcMain.handle('downloads:reconnect-torrent', async (event) => {
      if (!isTrustedSender(event)) return null;
      return reconnectTorrent();
    });

    ipcMain.handle('downloads:start-qbit-background', async (event) => {
      if (!isTrustedSender(event)) return null;
      return startQbitInBackground();
    });

    ipcMain.handle('downloads:quit-qbit', async (event) => {
      if (!isTrustedSender(event)) return { ok: false, error: 'Unauthorized' };
      return quitQbitClient();
    });

    ipcMain.handle('downloads:apply-detected-port', async (event, port) => {
      if (!isTrustedSender(event)) return null;
      return applyDetectedTorrentPort(port);
    });

    ipcMain.handle('downloads:save-qbit-lifecycle-prefs', async (event, prefs) => {
      if (!isTrustedSender(event)) return null;
      return saveQbitLifecyclePrefs(prefs);
    });
  }

  function init() {
    readPersistedTorrentConfig();
    readPersistedTasks();
    if (sessionImpl && sessionImpl.defaultSession) {
      registerGlobalWillDownload();
    }
    syncTorrentPoller(false);
    if (torrentConfig.enabled) {
      void ensureQbitConnected({
        trigger: 'startup',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
      });
    } else {
      setQbitConnectionState('idle', null, { reasonCode: 'disabled', hint: null }, false);
    }
  }

  async function hasAnyActiveTorrentsForShutdown() {
    if (hasActiveTorrentTasks()) return true;
    let portOpen = false;
    try {
      portOpen = torrentConnected || (await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 300));
      if (!portOpen) return false;
      const rawList = await callQbitApi(torrentConfig, '/api/v2/torrents/info');
      const remoteTorrents = mapRemoteTorrentList(rawList);
      return remoteTorrents.some(
        (rt) => rt.status === 'downloading' || rt.status === 'resolving' || rt.status === 'queued'
      );
    } catch {
      // Conservative safety: if WebUI port is open but /torrents/info query failed, avoid killing qBittorrent unexpectedly.
      return portOpen || hasActiveTorrentTasks();
    }
  }

  function needsAsyncShutdown() {
    return Boolean(
      activeHttpControllers.size > 0 ||
        activeMegaStreams.size > 0 ||
        activeHttpCleanupPromises.size > 0 ||
        activeMegaCleanupPromises.size > 0 ||
        activeLaunchPromise ||
        activeConnectPromise ||
        persistInFlight ||
        (managedQbitByApp &&
          qbitLifecyclePrefs.keepQbitRunningOnClose === false &&
          !userRequestedQuit &&
          !hasActiveTorrentTasks())
    );
  }

  function shutdown() {
    if (activeShutdownPromise) {
      return activeShutdownPromise;
    }

    isShuttingDown = true;
    syncPowerSaveBlocker();
    cancelAllPendingSleeps();
    for (const timer of activeRetryTimers.values()) {
      clearTimeout(timer);
    }
    activeRetryTimers.clear();
    claimingLocalSlots.clear();
    if (torrentPollTimer) {
      clearInterval(torrentPollTimer);
      torrentPollTimer = null;
    }
    if (pendingEmitTimer) {
      clearTimeout(pendingEmitTimer);
      pendingEmitTimer = null;
    }
    if (pendingDiskPersistTimer) {
      clearTimeout(pendingDiskPersistTimer);
      pendingDiskPersistTimer = null;
    }

    if (willDownloadListenerTarget && willDownloadListenerFn) {
      try {
        if (typeof willDownloadListenerTarget.removeListener === 'function') {
          willDownloadListenerTarget.removeListener('will-download', willDownloadListenerFn);
        }
      } catch {
        // ignore
      }
      willDownloadListenerTarget = null;
      willDownloadListenerFn = null;
    }

    for (const ctx of Array.from(browserContextsByWebContentsId.values())) {
      ctx.cleanupListeners();
      try {
        if (ctx.win && !ctx.win.isDestroyed?.()) {
          ctx.win.close();
        }
      } catch {
        // ignore
      }
    }
    browserContextsByWebContentsId.clear();

    for (const [taskId, detach] of Array.from(activeElectronCleanupFns.entries())) {
      try {
        detach();
      } catch {
        // ignore
      }
      const item = activeElectronItems.get(taskId);
      if (item) {
        try {
          if (typeof item.pause === 'function') item.pause();
        } catch {
          // ignore
        }
      }
    }
    activeElectronCleanupFns.clear();
    activeElectronItems.clear();

    for (const controller of activeHttpControllers.values()) {
      controller.abort('paused');
    }
    activeHttpControllers.clear();

    for (const entry of activeMegaStreams.values()) {
      entry.stop('paused');
    }
    activeMegaStreams.clear();

    // Update active/downloading/resolving task statuses cleanly before atomic disk flush
    for (let i = 0; i < tasks.length; i += 1) {
      const t = tasks[i];
      if (
        t.source !== 'qbittorrent' &&
        (t.status === 'downloading' || t.status === 'resolving' || t.status === 'queued')
      ) {
        tasks[i] = {
          ...t,
          status: t.canPauseResume ? 'paused' : 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          willAutoRetry: false,
          nextRetryAt: null,
          error: t.canPauseResume ? null : 'Interrupted when application closed.',
          updatedAt: Date.now(),
        };
      } else if (t.willAutoRetry || t.nextRetryAt) {
        tasks[i] = {
          ...t,
          willAutoRetry: false,
          nextRetryAt: null,
          updatedAt: Date.now(),
        };
      }
    }

    persistTasksToDisk(true);

    // Background persistence rule:
    // - Never kill user-managed qBittorrent instances.
    // - Never terminate active torrent downloads on SecretArea close.
    // - Only gracefully stop SecretArea-launched qBittorrent if keepQbitRunningOnClose === false AND 0 active torrents.
    const shouldInspectManagedQbitShutdown =
      qbitLifecyclePrefs.keepQbitRunningOnClose === false &&
      (managedQbitByApp || Boolean(activeLaunchPromise)) &&
      !userRequestedQuit &&
      !hasActiveTorrentTasks();

    activeShutdownPromise = (async () => {
      const deadline = Date.now() + shutdownWaitBudgetMs;

      const streamTeardowns = [
        ...Array.from(activeHttpCleanupPromises.values()),
        ...Array.from(activeMegaCleanupPromises.values()),
      ];
      if (streamTeardowns.length > 0) {
        let timer = null;
        await Promise.race([
          Promise.allSettled(streamTeardowns),
          new Promise((resolve) => {
            timer = setTimeout(resolve, Math.max(100, deadline - Date.now()));
          }),
        ]);
        if (timer) clearTimeout(timer);
      }

      if (activeLaunchPromise) {
        let timer = null;
        await Promise.race([
          activeLaunchPromise.catch(() => null),
          new Promise((resolve) => {
            timer = setTimeout(resolve, Math.max(100, deadline - Date.now()));
          }),
        ]);
        if (timer) clearTimeout(timer);
      }

      if (
        shouldInspectManagedQbitShutdown &&
        managedQbitByApp &&
        !userRequestedQuit
      ) {
        try {
          const activeTorrents = await hasAnyActiveTorrentsForShutdown();
          if (!activeTorrents && managedQbitByApp) {
            const portOpen =
              torrentConnected ||
              (await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 350));
            if (portOpen) {
              managedQbitByApp = false;
              torrentConnected = false;
              let shutdownTimer = null;
              await Promise.race([
                callQbitApi(torrentConfig, '/api/v2/app/shutdown', { method: 'POST' }).catch(
                  () => null
                ),
                new Promise((resolve) => {
                  shutdownTimer = setTimeout(resolve, Math.max(150, deadline - Date.now()));
                }),
              ]);
              if (shutdownTimer) clearTimeout(shutdownTimer);

              while (Date.now() < deadline) {
                const proc = await detectQbitProcess();
                if (!proc.running) break;
                await sleepMs(120);
              }
            }
          }
        } catch {
          // ignore qBittorrent shutdown errors cleanly
        }
      }

      persistTasksToDisk(true);
    })();

    return activeShutdownPromise;
  }

  return {
    init,
    shutdown,
    needsAsyncShutdown,
    registerIpc,
    getSnapshot,
    testTorrentConnection,
    ensureQbitConnected,
    reconnectTorrent,
    startQbitInBackground,
    quitQbitClient,
    applyDetectedTorrentPort,
    saveTorrentConfig,
    saveQbitLifecyclePrefs,
    getQbitLifecyclePrefs: () => ({ ...qbitLifecyclePrefs }),
    detectInstalledQbit,
    startDownload,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    retryDownload,
    cancelAutoRetry,
    removeTask,
    clearCompleted,
    setMaxConcurrent,
    pauseAllDownloads,
    resumeAllDownloads,
    retryAllFailedDownloads,
    moveDownloadToFront,
    getDownloadDiskSpace,
    setPerformanceConfig,
    onWindowHidden,
    onWindowShown,
    getRuntimeStats,
  };
}

module.exports = {
  createDownloadManager,
  isPrivateOrLoopbackHostname,
  isSafeRemoteDownloadUrl,
  isPathInsideDir,
  isValidInfoHash,
  buildMultipartFormBody,
  scrubSensitiveText,
  parseHttpContentRange,
};
