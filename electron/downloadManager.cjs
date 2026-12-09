let electronApi = {};
try {
  electronApi = require('electron');
} catch {
  electronApi = {};
}
const { app, BrowserWindow, dialog, net, safeStorage, shell, session } = electronApi;
const crypto = require('crypto');
const dns = require('dns');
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

const MAX_TORRENT_FILE_BYTES = 16 * 1024 * 1024;
const ALLOWED_TASK_SOURCES = new Set(['direct', 'ftp', 'mediafire', 'mega', 'qbittorrent', 'browser']);
const DEFAULT_ARIA2_ROUTE_THRESHOLD_BYTES = 25 * 1024 * 1024;
const DOWNLOAD_BROWSER_PARTITION = 'secretarea-download-browser';

const DOWNLOAD_BUCKET_ORDER = ['primary', 'aria2', 'mediafire', 'mega', 'qbittorrent'];
const DOWNLOAD_LIMIT_BOUNDS = {
  maxGlobalConcurrent: { min: 1, max: 20, default: 6 },
  engineLimit: { min: 1, max: 10 },
  aria2ConnectionsPerDownload: { min: 1, max: 16, default: 8 },
};

const DEFAULT_DOWNLOAD_LIMITS = {
  maxGlobalConcurrent: 6,
  engineLimits: {
    primary: 3,
    aria2: 2,
    mediafire: 3,
    mega: 2,
    qbittorrent: 2,
  },
  aria2ConnectionsPerDownload: 8,
};

function clampLimitInt(value, min, max, fallback) {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function getTaskLimitBucket(task) {
  if (!task || typeof task !== 'object') return 'primary';
  if (task.source === 'qbittorrent' || task.engine === 'qbittorrent') return 'qbittorrent';
  if (task.source === 'mega' || task.engine === 'mega') return 'mega';
  if (task.source === 'mediafire') return 'mediafire';
  if (task.source === 'ftp' || task.engine === 'aria2') return 'aria2';
  return 'primary';
}

function sanitizeDownloadLimits(raw, fallback = DEFAULT_DOWNLOAD_LIMITS) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_DOWNLOAD_LIMITS;
  const baseEngines = base.engineLimits || DEFAULT_DOWNLOAD_LIMITS.engineLimits;
  const src = raw && typeof raw === 'object' ? raw : {};
  const srcEngines = src.engineLimits && typeof src.engineLimits === 'object' ? src.engineLimits : {};

  return {
    maxGlobalConcurrent: clampLimitInt(
      src.maxGlobalConcurrent,
      DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.min,
      DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.max,
      clampLimitInt(
        base.maxGlobalConcurrent,
        DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.min,
        DOWNLOAD_LIMIT_BOUNDS.maxGlobalConcurrent.max,
        DEFAULT_DOWNLOAD_LIMITS.maxGlobalConcurrent
      )
    ),
    engineLimits: {
      primary: clampLimitInt(
        srcEngines.primary,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.min,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.max,
        clampLimitInt(baseEngines.primary, 1, 10, DEFAULT_DOWNLOAD_LIMITS.engineLimits.primary)
      ),
      aria2: clampLimitInt(
        srcEngines.aria2,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.min,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.max,
        clampLimitInt(baseEngines.aria2, 1, 10, DEFAULT_DOWNLOAD_LIMITS.engineLimits.aria2)
      ),
      mediafire: clampLimitInt(
        srcEngines.mediafire,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.min,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.max,
        clampLimitInt(baseEngines.mediafire, 1, 10, DEFAULT_DOWNLOAD_LIMITS.engineLimits.mediafire)
      ),
      mega: clampLimitInt(
        srcEngines.mega,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.min,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.max,
        clampLimitInt(baseEngines.mega, 1, 10, DEFAULT_DOWNLOAD_LIMITS.engineLimits.mega)
      ),
      qbittorrent: clampLimitInt(
        srcEngines.qbittorrent,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.min,
        DOWNLOAD_LIMIT_BOUNDS.engineLimit.max,
        clampLimitInt(baseEngines.qbittorrent, 1, 10, DEFAULT_DOWNLOAD_LIMITS.engineLimits.qbittorrent)
      ),
    },
    aria2ConnectionsPerDownload: clampLimitInt(
      src.aria2ConnectionsPerDownload,
      DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.min,
      DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.max,
      clampLimitInt(
        base.aria2ConnectionsPerDownload,
        DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.min,
        DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.max,
        DEFAULT_DOWNLOAD_LIMITS.aria2ConnectionsPerDownload
      )
    ),
  };
}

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

  // Block integer, hex, octal, and short IPv4 literal forms (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    (/^(?:0[0-7]+|0x[0-9a-f]+|\d+)(?:\.(?:0[0-7]+|0x[0-9a-f]+|\d+)){1,3}$/i.test(host) &&
      netTcp.isIP(host) === 0)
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
    if (/^fe[89ab][0-9a-f]?:/i.test(host)) return true; // link-local fe80::/10
    if (/^f[cd][0-9a-f]{0,2}:/i.test(host)) return true; // ULA fc00::/7
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (netTcp.isIP(mapped) === 4) {
        return isPrivateOrLoopbackHostname(mapped);
      }
      const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        return isPrivateOrLoopbackHostname(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
      }
      return true;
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

function isSafeRemoteFtpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096 || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol.toLowerCase() !== 'ftp:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || isPrivateOrLoopbackHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function sanitizeCoverImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096 || /[\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  if (/^(?:\/assets\/|\.\/assets\/|assets\/|img\/)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if ((proto === 'http:' || proto === 'https:') && !parsed.username && !parsed.password) {
      if (isPrivateOrLoopbackHostname(parsed.hostname)) return undefined;
      return trimmed;
    }
  } catch {
    return undefined;
  }
  return undefined;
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
    .replace(/([?&](?:token|key|apikey|api_key|password|secret|auth|sig|signature|access_token)=)[^&\s]+/gi, '$1[redacted]');
}

const VALID_HISTORY_STATUSES = new Set(['completed', 'failed', 'cancelled']);
const VALID_HISTORY_ENGINES = new Set(['primary', 'aria2', 'qbittorrent', 'mega', 'browser']);

function resolveTaskEngineName(task) {
  if (!task || typeof task !== 'object') return 'primary';
  if (typeof task.engine === 'string' && VALID_HISTORY_ENGINES.has(task.engine)) {
    return task.engine;
  }
  if (task.source === 'qbittorrent') return 'qbittorrent';
  if (task.source === 'mega') return 'mega';
  if (task.source === 'browser') return 'browser';
  if (task.source === 'ftp') return 'aria2';
  return 'primary';
}

function applyActiveDurationAccounting(prevTask, nextFields, nowTs = Date.now()) {
  const prevStatus = prevTask?.status || 'queued';
  const nextStatus = nextFields?.status !== undefined ? nextFields.status : prevStatus;
  let accumMs =
    nextFields?.activeTransferMs !== undefined
      ? Math.max(0, Number(nextFields.activeTransferMs) || 0)
      : Math.max(0, Number(prevTask?.activeTransferMs) || 0);
  let segStart =
    nextFields?._activeSegmentStartedAt !== undefined
      ? Number(nextFields._activeSegmentStartedAt) || null
      : Number(prevTask?._activeSegmentStartedAt) || null;

  if (prevStatus !== 'downloading' && nextStatus === 'downloading') {
    segStart = nowTs;
  } else if (prevStatus === 'downloading' && nextStatus !== 'downloading') {
    if (segStart !== null && segStart > 0 && nowTs >= segStart) {
      accumMs += nowTs - segStart;
    }
    segStart = null;
  }

  return {
    activeTransferMs: Math.round(accumMs),
    _activeSegmentStartedAt: segStart,
  };
}

function buildDownloadHistoryRecordFromTask(task, nowTs = Date.now(), resolveSafePathFn = null) {
  if (!task || typeof task !== 'object' || !VALID_HISTORY_STATUSES.has(task.status)) {
    return null;
  }
  const status = task.status;
  const completedAt = Number.isFinite(Number(task.completedAt)) && Number(task.completedAt) > 0
    ? Number(task.completedAt)
    : nowTs;
  const createdAt = Number.isFinite(Number(task.createdAt)) && Number(task.createdAt) > 0
    ? Number(task.createdAt)
    : completedAt;
  const activeMsRaw = Number(task.activeTransferMs);
  const durationMs =
    Number.isFinite(activeMsRaw) && activeMsRaw > 0 ? Math.round(activeMsRaw) : null;
  const totalBytes = Math.max(0, Number(task.totalBytes || 0));
  const downloadedBytes = Math.max(0, Number(task.downloadedBytes || 0));
  const measuredBytes =
    status === 'completed'
      ? totalBytes > 0
        ? totalBytes
        : downloadedBytes
      : downloadedBytes;
  const averageSpeedBytesPerSec =
    durationMs !== null && durationMs >= 500 && measuredBytes > 0
      ? Math.round(measuredBytes / (durationMs / 1000))
      : null;

  const safePathCandidate =
    typeof resolveSafePathFn === 'function'
      ? resolveSafePathFn(task)
      : typeof task.savePath === 'string' && task.savePath.trim()
      ? task.savePath.trim()
      : null;
  const savePath = safePathCandidate ? String(safePathCandidate) : null;
  const destinationFolder = savePath ? path.dirname(savePath) : null;

  const cleanFileName = scrubSensitiveText(task.fileName || task.title || 'Download').trim() || 'Download';
  const cleanTitle = scrubSensitiveText(task.title || cleanFileName).trim() || cleanFileName;
  const cleanError =
    status === 'failed' && task.error
      ? scrubSensitiveText(String(task.error)).slice(0, 240)
      : null;
  const cycleSuffix = Number(task.historyCycle || 0) > 0 ? `-c${Number(task.historyCycle)}` : '';

  return {
    id: `hist-${String(task.id || 'task')}${cycleSuffix}-${status}`,
    taskId: String(task.id || ''),
    title: cleanTitle,
    fileName: cleanFileName,
    source: String(task.source || 'direct'),
    engine: resolveTaskEngineName(task),
    channelGroup: scrubSensitiveText(task.channelGroup || 'Direct Link'),
    status,
    totalBytes,
    downloadedBytes,
    averageSpeedBytesPerSec,
    durationMs,
    destinationFolder,
    savePath,
    errorSummary: cleanError,
    startedAt: createdAt,
    completedAt,
    createdAt: completedAt,
  };
}

function sanitizeDownloadHistoryRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (!VALID_HISTORY_STATUSES.has(raw.status)) return null;
  const engine = VALID_HISTORY_ENGINES.has(raw.engine) ? raw.engine : 'primary';
  const totalBytes = Math.max(0, Number(raw.totalBytes) || 0);
  const downloadedBytes = Math.max(0, Number(raw.downloadedBytes) || 0);
  const durationMs =
    raw.durationMs !== null && raw.durationMs !== undefined && Number.isFinite(Number(raw.durationMs)) && Number(raw.durationMs) > 0
      ? Math.round(Number(raw.durationMs))
      : null;
  const averageSpeedBytesPerSec =
    raw.averageSpeedBytesPerSec !== null &&
    raw.averageSpeedBytesPerSec !== undefined &&
    Number.isFinite(Number(raw.averageSpeedBytesPerSec)) &&
    Number(raw.averageSpeedBytesPerSec) > 0
      ? Math.round(Number(raw.averageSpeedBytesPerSec))
      : null;
  const savePath = typeof raw.savePath === 'string' && raw.savePath.trim() ? raw.savePath.trim() : null;
  const destinationFolder =
    typeof raw.destinationFolder === 'string' && raw.destinationFolder.trim()
      ? raw.destinationFolder.trim()
      : savePath
      ? path.dirname(savePath)
      : null;
  const completedAt = Number.isFinite(Number(raw.completedAt)) && Number(raw.completedAt) > 0
    ? Number(raw.completedAt)
    : Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0
    ? Number(raw.createdAt)
    : completedAt;

  return {
    id: raw.id.trim(),
    taskId: typeof raw.taskId === 'string' ? raw.taskId : raw.id.trim(),
    title: scrubSensitiveText(raw.title || raw.fileName || 'Download').trim() || 'Download',
    fileName: scrubSensitiveText(raw.fileName || raw.title || 'Download').trim() || 'Download',
    source: typeof raw.source === 'string' ? raw.source : 'direct',
    engine,
    channelGroup: scrubSensitiveText(raw.channelGroup || 'Direct Link'),
    status: raw.status,
    totalBytes,
    downloadedBytes,
    averageSpeedBytesPerSec,
    durationMs,
    destinationFolder,
    savePath,
    errorSummary: raw.errorSummary ? scrubSensitiveText(String(raw.errorSummary)).slice(0, 240) : null,
    startedAt:
      raw.startedAt !== null && raw.startedAt !== undefined && Number.isFinite(Number(raw.startedAt))
        ? Number(raw.startedAt)
        : null,
    completedAt,
    createdAt,
  };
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
  dnsLookupFn,
  netTcpConnectFn,
  shellModule,
  megaFileFactory,
  sessionModule,
  browserWindowFactory,
  qbitShutdownTimeoutMs,
  backoffDelaysMs,
  maxStartupWaitMs,
  reconnectCooldownMs,
  transientRetryDelaysMs,
  networkRecoveryIntervalMs,
  startupResumeDelayMs,
  streamStallTimeoutMs,
  isNetworkOnlineFn,
  aria2Manager,
  aria2RouteThresholdBytes,
}) {
  const fsImpl = fsModule || fs;
  const osImpl = osModule || os;
  const envImpl = envOverride || process.env;
  const runtimePlatform = platformOverride || process.platform;
  const shellImpl = shellModule || shell;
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
  const hasCustomFetchMock = typeof fetchFn === 'function';
  const hasCustomDnsLookup = typeof dnsLookupFn === 'function';
  const dnsLookupImpl = hasCustomDnsLookup
    ? dnsLookupFn
    : (hostname) => dns.promises.lookup(hostname, { all: true, verbatim: false });
  const execFileImpl = execFileFn || execFile;
  const spawnImpl = spawnFn || spawn;
  const retryBackoffSchedule =
    Array.isArray(backoffDelaysMs) && backoffDelaysMs.length > 0
      ? backoffDelaysMs
      : [400, 800, 1400, 2200, 3200, 4200, 5000, 5000, 5000];
  const startupMaxWait =
    Number.isFinite(Number(maxStartupWaitMs)) && Number(maxStartupWaitMs) > 0
      ? Number(maxStartupWaitMs)
      : 35000;
  const autoRecoveryCooldown =
    Number.isFinite(Number(reconnectCooldownMs)) && Number(reconnectCooldownMs) >= 0
      ? Number(reconnectCooldownMs)
      : 20000;
  const transientRetrySchedule =
    Array.isArray(transientRetryDelaysMs)
      ? transientRetryDelaysMs.filter((n) => Number.isFinite(Number(n)) && Number(n) >= 0).map(Number)
      : [800, 2000, 5000];
  const networkRecoveryPollMs =
    Number.isFinite(Number(networkRecoveryIntervalMs)) && Number(networkRecoveryIntervalMs) >= 20
      ? Number(networkRecoveryIntervalMs)
      : 8000;
  const startupResumeDelay =
    Number.isFinite(Number(startupResumeDelayMs)) && Number(startupResumeDelayMs) >= 0
      ? Number(startupResumeDelayMs)
      : 1200;
  const transferStallTimeoutMs =
    Number.isFinite(Number(streamStallTimeoutMs)) && Number(streamStallTimeoutMs) >= 30
      ? Number(streamStallTimeoutMs)
      : 30000;
  const aria2LargeFileThreshold =
    Number.isFinite(Number(aria2RouteThresholdBytes)) && Number(aria2RouteThresholdBytes) > 0
      ? Number(aria2RouteThresholdBytes)
      : DEFAULT_ARIA2_ROUTE_THRESHOLD_BYTES;

  const activeHttpControllers = new Map();
  const activeHttpCleanupPromises = new Map();
  const activeAria2Tasks = new Map();
  const activeMegaStreams = new Map();
  const activeMegaCleanupPromises = new Map();
  const activeElectronItems = new Map();
  const activeElectronCleanupFns = new Map();
  const pendingInterruptedBrowserResumes = new Map();
  const explicitRestartFallbackTaskIds = new Set();
  const transientRetryTimers = new Map();
  const activeQbitSubmissions = new Set();
  const pendingSlotDispatches = new Set();
  const pendingTorrentBuffers = new Map();
  const browserContextsByWebContentsId = new Map();
  const browserWindows = new Set();
  const lockedDownloadBrowserSessions = new Set();
  const willDownloadBindings = [];
  let nextSyntheticBrowserId = 1;
  let lastRemoteTorrents = [];
  let schedulerDispatchSeq = 0;
  let nextQueueSeq = 0;
  let bucketLastDispatchSeq = {
    primary: 0,
    aria2: 0,
    mediafire: 0,
    mega: 0,
    qbittorrent: 0,
  };
  let isSchedulingPending = false;
  let schedulePendingRequested = false;

  let tasks = [];
  let historyRecords = [];
  const MAX_HISTORY_RECORDS = 1000;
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
  let hasLoadedPersistedTorrentConfig = false;
  let hasExplicitSavedTorrentConfig = false;
  let knownQbitSaveRootDir = '';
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
  let connectGeneration = 0;
  let activeConnectPromise = null;
  let activeLaunchPromise = null;
  let activeShutdownPromise = null;
  let lastAutoRecoveryFailedAt = 0;

  let torrentPollTimer = null;
  let aria2PollTimer = null;
  let currentTorrentPollMs = 1500;
  let pausedTorrentPollingByHide = false;
  let startupResumeTimer = null;
  let networkRecoveryTimer = null;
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

  function getHistoryFilePath() {
    return path.join(resolveUserDataDir(), 'download-history.json');
  }

  function getHistoryBackupFilePath() {
    return `${getHistoryFilePath()}.bak`;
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

  function getDownloadLimits() {
    const persisted = readSettings ? readSettings() : {};
    if (persisted && typeof persisted.downloadLimits === 'object' && persisted.downloadLimits !== null) {
      return sanitizeDownloadLimits(persisted.downloadLimits, DEFAULT_DOWNLOAD_LIMITS);
    }
    if (persisted && Number.isFinite(Number(persisted.maxConcurrent))) {
      return sanitizeDownloadLimits(
        {
          ...DEFAULT_DOWNLOAD_LIMITS,
          maxGlobalConcurrent: Number(persisted.maxConcurrent),
        },
        DEFAULT_DOWNLOAD_LIMITS
      );
    }
    return sanitizeDownloadLimits(DEFAULT_DOWNLOAD_LIMITS, DEFAULT_DOWNLOAD_LIMITS);
  }

  function getDownloadSettings() {
    const persisted = readSettings ? readSettings() : {};
    const folder =
      typeof persisted.downloadFolder === 'string' && persisted.downloadFolder.trim()
        ? persisted.downloadFolder.trim()
        : getDefaultDownloadFolder();
    const downloadLimits = getDownloadLimits();
    return {
      downloadFolder: folder,
      maxConcurrent: downloadLimits.maxGlobalConcurrent,
      downloadLimits,
    };
  }

  function isTaskMatchingRemoteTorrent(t, rt) {
    if (!t || !rt || t.source !== 'qbittorrent') return false;
    const localHash = (t.torrentHash || extractMagnetInfoHash(t.url) || '').toUpperCase();
    if (
      localHash &&
      (localHash === rt.hash ||
        (rt.infohashV1 && localHash === rt.infohashV1) ||
        (rt.infohashV2 && (localHash === rt.infohashV2 || localHash === rt.infohashV2.slice(0, 40))))
    ) {
      return true;
    }
    const normalizedRemoteName = normalizeTorrentCompareName(rt.name);
    if (
      normalizedRemoteName &&
      (normalizeTorrentCompareName(t.fileName) === normalizedRemoteName ||
        normalizeTorrentCompareName(t.title) === normalizedRemoteName)
    ) {
      return true;
    }
    return false;
  }

  function isTaskHoldingSlot(t) {
    if (!t) return false;
    if (pendingSlotDispatches.has(t.id)) return true;
    if (activeHttpControllers.has(t.id)) return true;
    if (activeAria2Tasks.has(t.id)) return true;
    if (activeMegaStreams.has(t.id)) return true;
    if (activeQbitSubmissions.has(t.id)) return true;
    if (activeElectronItems.has(t.id) && (t.status === 'downloading' || t.status === 'resolving')) {
      return true;
    }
    for (const ctx of browserContextsByWebContentsId.values()) {
      if (ctx && !ctx.disposed && ctx.taskId === t.id) return true;
    }
    return t.status === 'downloading' || t.status === 'resolving';
  }

  function computeQueueStats(limitsOverride = null) {
    const limits = limitsOverride || getDownloadLimits();
    const activeByBucket = {
      primary: 0,
      aria2: 0,
      mediafire: 0,
      mega: 0,
      qbittorrent: 0,
    };
    const queuedByBucket = {
      primary: 0,
      aria2: 0,
      mediafire: 0,
      mega: 0,
      qbittorrent: 0,
    };
    let activeTotal = 0;
    let queuedTotal = 0;

    for (const t of tasks) {
      if (!t) continue;
      const bucket = getTaskLimitBucket(t);
      if (isTaskHoldingSlot(t)) {
        activeByBucket[bucket] += 1;
        activeTotal += 1;
      } else if (t.status === 'queued') {
        queuedByBucket[bucket] += 1;
        queuedTotal += 1;
      }
    }

    let externalActiveRemoteTorrents = 0;
    if (torrentConfig.enabled && torrentConnected && Array.isArray(lastRemoteTorrents) && lastRemoteTorrents.length > 0) {
      for (const rt of lastRemoteTorrents) {
        if (!rt || (rt.status !== 'downloading' && rt.status !== 'resolving')) continue;
        if (!tasks.some((t) => isTaskMatchingRemoteTorrent(t, rt))) {
          externalActiveRemoteTorrents += 1;
        }
      }
      if (externalActiveRemoteTorrents > 0) {
        activeByBucket.qbittorrent += externalActiveRemoteTorrents;
        activeTotal += externalActiveRemoteTorrents;
      }
    }

    const effectiveLimits = {
      primary: Math.min(limits.engineLimits.primary, limits.maxGlobalConcurrent),
      aria2: Math.min(limits.engineLimits.aria2, limits.maxGlobalConcurrent),
      mediafire: Math.min(limits.engineLimits.mediafire, limits.maxGlobalConcurrent),
      mega: Math.min(limits.engineLimits.mega, limits.maxGlobalConcurrent),
      qbittorrent: Math.min(limits.engineLimits.qbittorrent, limits.maxGlobalConcurrent),
    };

    return {
      activeTotal,
      queuedTotal,
      effectiveLimits,
      activeByBucket,
      queuedByBucket,
      externalActiveRemoteTorrents,
    };
  }

  function saveDownloadLimits(nextLimitsPayload) {
    const current = getDownloadLimits();
    const sanitized = sanitizeDownloadLimits(nextLimitsPayload, current);
    if (typeof writeSettings === 'function') {
      writeSettings({
        downloadLimits: sanitized,
        maxConcurrent: sanitized.maxGlobalConcurrent,
      });
    }
    emitSnapshot(true, false);
    schedulePendingDownloads();
    return getSnapshot();
  }

  function restoreDefaultDownloadLimits() {
    const sanitized = sanitizeDownloadLimits(DEFAULT_DOWNLOAD_LIMITS, DEFAULT_DOWNLOAD_LIMITS);
    if (typeof writeSettings === 'function') {
      writeSettings({
        downloadLimits: sanitized,
        maxConcurrent: sanitized.maxGlobalConcurrent,
      });
    }
    emitSnapshot(true, false);
    schedulePendingDownloads();
    return getSnapshot();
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
    if (isSafeRemoteDownloadUrl(trimmed) || isSafeRemoteFtpUrl(trimmed)) {
      return trimmed;
    }
    return '';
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

  function resolveUniqueFilePath(folder, rawFileName, ignoreTaskId = null) {
    ensureDirExists(folder);
    const safeName = sanitizeFileName(rawFileName);
    const parsed = path.parse(safeName);
    let candidate = path.resolve(folder, safeName);
    let counter = 1;
    while (
      fsImpl.existsSync(candidate) ||
      fsImpl.existsSync(`${candidate}.part`) ||
      tasks.some((t) => t.id !== ignoreTaskId && t.savePath === candidate && t.status !== 'cancelled')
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

  function closeWriteStreamSafe(ws) {
    if (!ws) return Promise.resolve();
    if (ws.closed || ws.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      let finished = false;
      let fallbackTimer = null;
      let postEndTimer = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (postEndTimer) {
          clearTimeout(postEndTimer);
          postEndTimer = null;
        }
        ws.removeListener('close', done);
        ws.removeListener('finish', done);
        ws.removeListener('error', onErr);
        resolve();
      };
      const onErr = () => done();
      fallbackTimer = setTimeout(() => {
        try {
          if (typeof ws.destroy === 'function') ws.destroy();
        } catch {
          // ignore destroy error
        }
        done();
      }, 900);
      if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref();

      ws.once('close', done);
      ws.once('error', onErr);
      try {
        ws.end(() => {
          // Wait briefly for 'close' so OS releases handle before unlink/rename
          if (ws.closed || ws.destroyed) {
            done();
          } else {
            postEndTimer = setTimeout(done, 40);
            if (typeof postEndTimer.unref === 'function') postEndTimer.unref();
          }
        });
      } catch {
        done();
      }
    });
  }

  async function promoteFileSafeAsync(srcPath, destPath) {
    const transientCodes = new Set(['EBUSY', 'EPERM', 'EACCES']);
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        fsImpl.renameSync(srcPath, destPath);
        return;
      } catch (err) {
        lastErr = err;
        if (!err || !transientCodes.has(err.code) || attempt === 5) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
  }

  function detectSourceFromUrl(url, channelGroup = '') {
    const lower = url.toLowerCase();
    const grp = String(channelGroup || '').toLowerCase();
    if (lower.startsWith('magnet:?') || /\.torrent(\?|$)/i.test(lower)) {
      return 'qbittorrent';
    }
    if (lower.startsWith('ftp://')) {
      return 'ftp';
    }
    if (lower.includes('mediafire.com') || grp.includes('mediafire')) {
      return 'mediafire';
    }
    if (lower.includes('mega.nz') || lower.includes('mega.co.nz') || grp.includes('mega')) {
      return 'mega';
    }
    if (grp.includes('torrent') || grp.includes('utorrent')) {
      return 'qbittorrent';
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
    hasLoadedPersistedTorrentConfig = true;
    try {
      const filePath = getTorrentSecretPath();
      if (!fsImpl.existsSync(filePath)) {
        hasExplicitSavedTorrentConfig = false;
        return;
      }
      assertNotSymlinkIfExists(filePath, fsImpl);
      hasExplicitSavedTorrentConfig = true;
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
    hasLoadedPersistedTorrentConfig = true;
    hasExplicitSavedTorrentConfig = true;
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
        if (entry.startsWith(`${base}.tmp.`) || entry.startsWith(`${base}.bak.tmp.`)) {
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
        const match = entry.match(/^(.+\.part)\.tmp\.[a-z0-9-]+$/i);
        if (!match) continue;
        const fullTmpPath = path.join(folderPath, entry);
        const basePartPath = path.join(folderPath, match[1]);
        const finalSavePath = basePartPath.replace(/\.part$/i, '');
        try {
          const tmpStat = fsImpl.lstatSync(fullTmpPath);
          if (tmpStat.isSymbolicLink() || tmpStat.isDirectory()) continue;
          // Never discard non-empty partial fallback bytes if no .part or final file exists yet!
          if (tmpStat.size > 0 && !fsImpl.existsSync(basePartPath) && !fsImpl.existsSync(finalSavePath)) {
            fsImpl.renameSync(fullTmpPath, basePartPath);
          } else {
            removeTempFileSafe(fullTmpPath);
          }
        } catch {
          // keep file untouched if stat/rename fails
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

  function writeFileDurableSync(filePath, content) {
    if (
      typeof fsImpl.openSync === 'function' &&
      typeof fsImpl.writeSync === 'function' &&
      typeof fsImpl.fsyncSync === 'function' &&
      typeof fsImpl.closeSync === 'function'
    ) {
      const fd = fsImpl.openSync(filePath, 'w');
      try {
        const buf = Buffer.from(content, 'utf8');
        let offset = 0;
        while (offset < buf.length) {
          offset += fsImpl.writeSync(fd, buf, offset, buf.length - offset, null);
        }
        try {
          fsImpl.fsyncSync(fd);
        } catch {
          // ignore filesystems that disallow fsync on tmpfs/virtual FS
        }
      } finally {
        fsImpl.closeSync(fd);
      }
      return;
    }
    fsImpl.writeFileSync(filePath, content, 'utf8');
  }

  async function writeFileDurableAsync(filePath, content) {
    if (fsImpl.promises && typeof fsImpl.promises.open === 'function') {
      const fh = await fsImpl.promises.open(filePath, 'w');
      try {
        await fh.writeFile(content, 'utf8');
        if (typeof fh.sync === 'function') {
          try {
            await fh.sync();
          } catch {
            // ignore filesystems that disallow sync on virtual FS
          }
        }
      } finally {
        await fh.close();
      }
      return;
    }
    await fsImpl.promises.writeFile(filePath, content, 'utf8');
  }

  function getDiskPartSizeSync(savePath, downloadFolder) {
    if (!savePath || !isPathInsideDir(savePath, downloadFolder)) return null;
    const partPath = `${path.resolve(savePath)}.part`;
    try {
      if (!fsImpl.existsSync(partPath)) return null;
      const st = fsImpl.lstatSync(partPath);
      if (st.isSymbolicLink() || !st.isFile()) return null;
      return st.size;
    } catch {
      return null;
    }
  }

  function sanitizeElectronResumeMeta(rawMeta) {
    if (!rawMeta || typeof rawMeta !== 'object') return undefined;
    const urlChain = Array.isArray(rawMeta.urlChain)
      ? rawMeta.urlChain.filter((u) => typeof u === 'string' && isSafeRemoteDownloadUrl(u)).slice(0, 12)
      : [];
    const eTag = typeof rawMeta.eTag === 'string' ? rawMeta.eTag.slice(0, 256) : '';
    const lastModified = typeof rawMeta.lastModified === 'string' ? rawMeta.lastModified.slice(0, 128) : '';
    const mimeType = typeof rawMeta.mimeType === 'string' ? rawMeta.mimeType.slice(0, 128) : '';
    const startTime = Number.isFinite(Number(rawMeta.startTime)) ? Number(rawMeta.startTime) : 0;
    if (urlChain.length === 0 && !eTag && !lastModified) return undefined;
    return { urlChain, eTag, lastModified, mimeType, startTime };
  }

  function sanitizePersistedTaskFields(rawItem) {
    const rawSource = String(rawItem.source || '').trim().toLowerCase();
    const source = rawSource === 'utorrent'
      ? 'qbittorrent'
      : ALLOWED_TASK_SOURCES.has(rawSource)
      ? rawSource
      : 'direct';
    const rawUrl = typeof rawItem.url === 'string' ? rawItem.url.trim() : '';
    const isLocalTorrentPath =
      source === 'qbittorrent' &&
      rawUrl &&
      !/[\x00-\x1f\x7f]/.test(rawUrl) &&
      path.isAbsolute(rawUrl) &&
      /\.torrent$/i.test(rawUrl);
    const safeUrl = isLocalTorrentPath ? rawUrl : validateDownloadUrl(rawUrl);
    const safeResolved =
      typeof rawItem.resolvedUrl === 'string' && isSafeRemoteDownloadUrl(rawItem.resolvedUrl)
        ? rawItem.resolvedUrl.trim()
        : undefined;
    const safeSavePath =
      typeof rawItem.savePath === 'string' && rawItem.savePath.trim() && !/[\x00-\x1f\x7f]/.test(rawItem.savePath)
        ? path.resolve(rawItem.savePath.trim())
        : '';

    const safeEngine =
      rawItem.engine === 'aria2' ||
      rawItem.engine === 'primary' ||
      rawItem.engine === 'qbittorrent' ||
      rawItem.engine === 'mega' ||
      rawItem.engine === 'browser'
        ? rawItem.engine
        : source === 'ftp'
        ? 'aria2'
        : source === 'qbittorrent'
        ? 'qbittorrent'
        : source === 'mega'
        ? 'mega'
        : source === 'browser'
        ? 'browser'
        : 'primary';

    return {
      ...rawItem,
      source,
      engine: safeEngine,
      aria2Gid: typeof rawItem.aria2Gid === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(rawItem.aria2Gid)
        ? rawItem.aria2Gid
        : undefined,
      title: String(rawItem.title || 'SecretArea Download').slice(0, 300),
      fileName: String(rawItem.fileName || rawItem.title || 'download.bin').slice(0, 260),
      url: safeUrl,
      resolvedUrl: safeResolved,
      coverImage: sanitizeCoverImageUrl(rawItem.coverImage),
      savePath: safeSavePath,
      electronResumeMeta: sanitizeElectronResumeMeta(rawItem.electronResumeMeta),
    };
  }

  function reconcilePersistedTask(rawItem, activeDownloadFolder) {
    let item = sanitizePersistedTaskFields(rawItem);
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
      if (item.savePath && !isSafeTaskStoragePath(item.savePath, activeDownloadFolder, true)) {
        item = { ...item, savePath: '' };
      }
      if (
        item.status === 'downloading' ||
        item.status === 'resolving' ||
        item.status === 'queued' ||
        (item.status === 'failed' && item.autoResumeOnReconnect)
      ) {
        return {
          ...item,
          torrentHash: item.torrentHash || extractMagnetInfoHash(item.url) || undefined,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
        };
      }
      return item;
    }

    const savePath = item.savePath && isPathInsideDir(item.savePath, activeDownloadFolder)
      ? item.savePath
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

    const expectedTotal = Number(item.totalBytes || 0);

    if (item.status === 'completed') {
      if (finalExists) {
        if (expectedTotal > 0 && finalSize !== expectedTotal) {
          return {
            ...item,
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
            autoResumePending: false,
            error:
              finalSize < expectedTotal
                ? 'Downloaded file on disk is incomplete.'
                : 'Downloaded file size on disk mismatches expected size.',
          };
        }
        return {
          ...item,
          status: 'completed',
          progress: 100,
          downloadedBytes: finalSize > 0 ? finalSize : item.downloadedBytes,
          totalBytes: expectedTotal > 0 ? expectedTotal : finalSize > 0 ? finalSize : item.totalBytes,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: 0,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          error: null,
        };
      }

      if (partExists && expectedTotal > 0 && partSize === expectedTotal && isPathInsideDir(savePath, activeDownloadFolder)) {
        try {
          fsImpl.renameSync(partPath, savePath);
          return {
            ...item,
            status: 'completed',
            progress: 100,
            downloadedBytes: partSize,
            totalBytes: expectedTotal,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: 0,
            completedAt: item.completedAt || Date.now(),
            autoResumePending: false,
            autoResumeOnReconnect: false,
            error: null,
          };
        } catch {
          // fall through to incomplete/missing handling
        }
      }

      if (partExists) {
        return {
          ...item,
          status: item.canPauseResume ? 'paused' : 'failed',
          downloadedBytes: partSize,
          progress:
            expectedTotal > 0 ? Math.min(99.9, Number(((partSize / expectedTotal) * 100).toFixed(1))) : 0,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          completedAt: null,
          autoResumePending: false,
          error: item.canPauseResume ? 'Final file missing; partial data recovered.' : 'Downloaded file incomplete.',
        };
      }

      return {
        ...item,
        status: 'failed',
        progress: 0,
        downloadedBytes: 0,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        completedAt: null,
        autoResumePending: false,
        error: 'Downloaded file missing on disk.',
      };
    }

    if (
      item.status === 'downloading' ||
      item.status === 'resolving' ||
      item.status === 'queued' ||
      item.status === 'paused' ||
      item.status === 'failed'
    ) {
      // Only promote an already-existing final file if it strictly matches known non-zero expectedTotal!
      if (finalExists && !partExists && expectedTotal > 0 && finalSize === expectedTotal) {
        return {
          ...item,
          status: 'completed',
          progress: 100,
          downloadedBytes: finalSize,
          totalBytes: expectedTotal,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: 0,
          completedAt: item.completedAt || Date.now(),
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          error: null,
        };
      }

      // Normalize partial file left at savePath (e.g., Electron browser download killed before completion) into .part
      if (
        finalExists &&
        !partExists &&
        partPath &&
        (expectedTotal === 0 || finalSize < expectedTotal) &&
        isPathInsideDir(savePath, activeDownloadFolder)
      ) {
        if (finalSize > 0) {
          try {
            fsImpl.renameSync(savePath, partPath);
            partExists = true;
            partSize = finalSize;
            finalExists = false;
          } catch {
            // keep best-effort size tracking if rename fails
          }
        } else {
          finalExists = false;
        }
      }

      if (partExists && expectedTotal > 0 && partSize === expectedTotal && isPathInsideDir(savePath, activeDownloadFolder)) {
        try {
          fsImpl.renameSync(partPath, savePath);
          return {
            ...item,
            status: 'completed',
            progress: 100,
            downloadedBytes: partSize,
            totalBytes: expectedTotal,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: 0,
            completedAt: item.completedAt || Date.now(),
            autoResumePending: false,
            autoResumeOnReconnect: false,
            interruptedByShutdown: false,
            error: null,
          };
        } catch {
          // fall through
        }
      }

      const wasActiveBeforeClose =
        item.status === 'downloading' ||
        item.status === 'resolving' ||
        item.status === 'queued' ||
        item.interruptedByShutdown === true;

      if (partExists) {
        const nextProgress =
          expectedTotal > 0
            ? Math.min(99.9, Number(((partSize / expectedTotal) * 100).toFixed(1)))
            : 0;
        const canResume = item.canPauseResume !== false;
        const shouldAutoResume =
          item.status === 'failed'
            ? Boolean(item.autoResumeOnReconnect && canResume && item.url && !item.pausedByUser)
            : Boolean(wasActiveBeforeClose && canResume && item.url && !item.pausedByUser && !item.nonResumableServer);
        return {
          ...item,
          status: item.status === 'failed' ? 'failed' : canResume ? 'paused' : 'failed',
          downloadedBytes: partSize,
          progress: nextProgress,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          retryCount: 0,
          interruptedByShutdown: false,
          autoResumePending: shouldAutoResume,
          error:
            item.status === 'failed'
              ? item.error || null
              : canResume
              ? null
              : 'Interrupted when application closed.',
        };
      }

      if (item.status === 'failed') {
        const shouldAutoRetryFromZero = Boolean(
          item.autoResumeOnReconnect && item.canPauseResume !== false && item.url && !item.pausedByUser
        );
        return {
          ...item,
          downloadedBytes: Number(item.downloadedBytes || 0) > 0 ? 0 : Number(item.downloadedBytes || 0),
          progress: Number(item.downloadedBytes || 0) > 0 ? 0 : Number(item.progress || 0),
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          retryCount: 0,
          interruptedByShutdown: false,
          autoResumePending: shouldAutoRetryFromZero,
        };
      }

      const wasPausedWithBytes =
        item.status === 'paused' && Number(item.downloadedBytes || 0) > 0;
      const hadStartedPartial =
        item.status === 'downloading' && Number(item.downloadedBytes || 0) > 0;

      if (wasPausedWithBytes || hadStartedPartial) {
        return {
          ...item,
          status: 'failed',
          downloadedBytes: 0,
          progress: 0,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          autoResumePending: false,
          interruptedByShutdown: false,
          error: 'Partial download file is missing on disk.',
        };
      }

      if (item.status === 'paused') {
        return {
          ...item,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          autoResumePending: Boolean(
            item.interruptedByShutdown && item.canPauseResume !== false && item.url && !item.pausedByUser && !item.nonResumableServer
          ),
          interruptedByShutdown: false,
        };
      }

      const canResume = item.canPauseResume !== false;
      const shouldAutoResume = Boolean(
        wasActiveBeforeClose && canResume && item.url && !item.pausedByUser && !item.nonResumableServer
      );
      return {
        ...item,
        status: canResume ? 'paused' : 'failed',
        downloadedBytes: 0,
        progress: 0,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        retryCount: 0,
        interruptedByShutdown: false,
        autoResumePending: shouldAutoResume,
        error: canResume ? null : 'Interrupted when application closed.',
      };
    }

    if (item.status === 'cancelled') {
      if (partExists) {
        const nextProgress =
          expectedTotal > 0 ? Math.min(99.9, Number(((partSize / expectedTotal) * 100).toFixed(1))) : 0;
        return {
          ...item,
          downloadedBytes: partSize,
          progress: nextProgress,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          autoResumePending: false,
          interruptedByShutdown: false,
        };
      }
      return item;
    }

    return item;
  }

  function readPersistedTasks() {
    const filePath = getStateFilePath();
    const bakPath = getStateBackupFilePath();
    cleanOrphanedStateTempFiles(filePath);
    const { downloadFolder } = getDownloadSettings();
    cleanOrphanedPartTempFiles(downloadFolder);

    let parsed = null;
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
        }
      }
    } else if (fsImpl.existsSync(bakPath)) {
      const backup = tryParseTaskArrayFile(bakPath);
      if (backup.ok) {
        parsed = backup.tasks;
      }
    }

    if (!Array.isArray(parsed)) {
      tasks = [];
      return;
    }

    const seenIds = new Set();
    const nextTasks = [];
    for (const rawItem of parsed) {
      if (!rawItem || typeof rawItem !== 'object' || typeof rawItem.id !== 'string' || !rawItem.id) {
        continue;
      }
      if (seenIds.has(rawItem.id)) continue;
      seenIds.add(rawItem.id);
      const reconciled = reconcilePersistedTask(rawItem, downloadFolder);
      if (VALID_HISTORY_STATUSES.has(reconciled.status) && !reconciled.historyRecordedKey) {
        const key = `${reconciled.id}::${reconciled.status}::${Number(reconciled.historyCycle || 0)}`;
        const alreadyInHistory = historyRecords.some(
          (rec) => rec.taskId === reconciled.id && rec.status === reconciled.status
        );
        if (!alreadyInHistory) {
          recordTerminalTaskToHistory(reconciled, false);
        }
        reconciled.historyRecordedKey = key;
      }
      nextTasks.push(reconciled);
    }
    tasks = nextTasks;
  }

  function readPersistedHistory() {
    const filePath = getHistoryFilePath();
    const bakPath = getHistoryBackupFilePath();
    cleanOrphanedStateTempFiles(filePath);

    let parsed = null;
    if (fsImpl.existsSync(filePath)) {
      const primary = tryParseTaskArrayFile(filePath);
      if (primary.ok) {
        parsed = primary.tasks;
      } else {
        try {
          fsImpl.renameSync(filePath, `${filePath}.corrupt.${Date.now()}`);
        } catch {
          // ignore quarantine rename errors
        }
        const backup = tryParseTaskArrayFile(bakPath);
        if (backup.ok) {
          parsed = backup.tasks;
        }
      }
    } else if (fsImpl.existsSync(bakPath)) {
      const backup = tryParseTaskArrayFile(bakPath);
      if (backup.ok) {
        parsed = backup.tasks;
      }
    }

    if (!Array.isArray(parsed)) {
      historyRecords = [];
      return;
    }

    const seenIds = new Set();
    const nextHistory = [];
    for (const rawRec of parsed) {
      const sanitized = sanitizeDownloadHistoryRecord(rawRec);
      if (!sanitized || seenIds.has(sanitized.id)) continue;
      seenIds.add(sanitized.id);
      nextHistory.push(sanitized);
      if (nextHistory.length >= MAX_HISTORY_RECORDS) break;
    }
    historyRecords = nextHistory;
  }

  function persistHistoryToDiskSync() {
    const filePath = getHistoryFilePath();
    const bakPath = getHistoryBackupFilePath();
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
    const tmpPath = `${filePath}.tmp.${suffix}`;
    const bakTmpPath = `${bakPath}.tmp.${suffix}`;
    try {
      ensureDirExists(path.dirname(filePath));
      const payload = JSON.stringify(historyRecords.slice(0, MAX_HISTORY_RECORDS), null, 2);
      writeFileDurableSync(tmpPath, payload);
      if (fsImpl.existsSync(filePath)) {
        const prevCheck = tryParseTaskArrayFile(filePath);
        if (prevCheck.ok) {
          try {
            writeFileDurableSync(bakTmpPath, fsImpl.readFileSync(filePath, 'utf8'));
            fsImpl.renameSync(bakTmpPath, bakPath);
          } catch {
            removeTempFileSafe(bakTmpPath);
          }
        }
      }
      fsImpl.renameSync(tmpPath, filePath);
    } catch {
      removeTempFileSafe(tmpPath);
      removeTempFileSafe(bakTmpPath);
    }
  }

  function resolveSafeHistorySavePath(task) {
    if (!task?.savePath) return null;
    const { downloadFolder } = getDownloadSettings();
    const resolved = path.resolve(String(task.savePath));
    const isTorrent = task.source === 'qbittorrent';
    return isSafeTaskStoragePath(resolved, downloadFolder, isTorrent) ? resolved : null;
  }

  function enrichHistoryRecordForUi(rec) {
    if (!rec) return null;
    let fileAvailable = false;
    if (rec.status === 'completed' && rec.savePath) {
      try {
        const { downloadFolder } = getDownloadSettings();
        const isTorrent = rec.source === 'qbittorrent';
        const resolved = path.resolve(String(rec.savePath));
        if (
          isSafeTaskStoragePath(resolved, downloadFolder, isTorrent) &&
          fsImpl.existsSync(resolved)
        ) {
          const st = fsImpl.lstatSync(resolved);
          if (!st.isSymbolicLink()) {
            const realResolved =
              typeof fsImpl.realpathSync === 'function' ? fsImpl.realpathSync(resolved) : resolved;
            fileAvailable = isRealPathWithinRoots(realResolved, downloadFolder, isTorrent);
          }
        }
      } catch {
        fileAvailable = false;
      }
    }
    return {
      ...rec,
      fileAvailable,
    };
  }

  function getHistory() {
    return historyRecords.map(enrichHistoryRecordForUi);
  }

  function emitHistoryUpdated() {
    const mainWindow = getMainWindow ? getMainWindow() : null;
    if (!mainWindow || (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed())) return;
    mainWindow.webContents.send('downloads:history-updated', getHistory());
  }

  function recordTerminalTaskToHistory(task, emitEvents = true) {
    if (!task || !VALID_HISTORY_STATUSES.has(task.status)) return false;
    const cycleKey = `${task.id}::${task.status}::${Number(task.historyCycle || 0)}`;
    if (task.historyRecordedKey === cycleKey) return false;

    const record = buildDownloadHistoryRecordFromTask(
      task,
      Date.now(),
      resolveSafeHistorySavePath
    );
    if (!record) return false;

    const existingIdx = historyRecords.findIndex((r) => r.id === record.id);
    if (existingIdx !== -1) {
      return false;
    }

    historyRecords = [record, ...historyRecords].slice(0, MAX_HISTORY_RECORDS);
    task.historyRecordedKey = cycleKey;
    persistHistoryToDiskSync();
    if (emitEvents) {
      emitHistoryUpdated();
    }
    return true;
  }

  function removeHistoryItems(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids.map((x) => String(x || '')) : []);
    if (idSet.size === 0) return getHistory();
    const next = historyRecords.filter((rec) => !idSet.has(rec.id));
    if (next.length !== historyRecords.length) {
      historyRecords = next;
      persistHistoryToDiskSync();
      emitHistoryUpdated();
      emitSnapshot(true, false);
    }
    return getHistory();
  }

  function clearHistory() {
    if (historyRecords.length > 0) {
      historyRecords = [];
      persistHistoryToDiskSync();
      emitHistoryUpdated();
      emitSnapshot(true, false);
    }
    return [];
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
      const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
      const tmpPath = `${filePath}.tmp.${suffix}`;
      const bakTmpPath = `${bakPath}.tmp.${suffix}`;
      try {
        ensureDirExists(path.dirname(filePath));
        const payload = JSON.stringify(tasks.slice(0, 200), null, 2);
        writeFileDurableSync(tmpPath, payload);
        if (fsImpl.existsSync(filePath)) {
          const prevCheck = tryParseTaskArrayFile(filePath);
          if (prevCheck.ok) {
            try {
              writeFileDurableSync(bakTmpPath, fsImpl.readFileSync(filePath, 'utf8'));
              fsImpl.renameSync(bakTmpPath, bakPath);
            } catch {
              removeTempFileSafe(bakTmpPath);
            }
          }
        }
        fsImpl.renameSync(tmpPath, filePath);
      } catch {
        removeTempFileSafe(tmpPath);
        removeTempFileSafe(bakTmpPath);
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
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
    const tmpPath = `${filePath}.tmp.${suffix}`;
    const bakTmpPath = `${bakPath}.tmp.${suffix}`;
    try {
      ensureDirExists(path.dirname(filePath));
      const payload = JSON.stringify(tasks.slice(0, 200), null, 2);
      await writeFileDurableAsync(tmpPath, payload);
      if (persistRevision !== targetRevision || isShuttingDown) {
        removeTempFileSafe(tmpPath);
        return;
      }
      if (fsImpl.existsSync(filePath)) {
        const prevCheck = tryParseTaskArrayFile(filePath);
        if (prevCheck.ok) {
          try {
            const prevRaw = await fsImpl.promises.readFile(filePath, 'utf8');
            await writeFileDurableAsync(bakTmpPath, prevRaw);
            await fsImpl.promises.rename(bakTmpPath, bakPath);
          } catch {
            removeTempFileSafe(bakTmpPath);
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
      removeTempFileSafe(bakTmpPath);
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

  function isAria2Available() {
    if (!aria2Manager || typeof aria2Manager.getState !== 'function') return false;
    const st = aria2Manager.getState();
    return Boolean(st?.installed && st?.healthy);
  }

  function getSnapshot() {
    const { downloadFolder, maxConcurrent, downloadLimits } = getDownloadSettings();
    const queueStats = computeQueueStats(downloadLimits);
    const aria2State = aria2Manager && typeof aria2Manager.getState === 'function' ? aria2Manager.getState() : null;
    return {
      tasks: tasks.map((t) => {
        const copy = { ...t };
        delete copy._activeSegmentStartedAt;
        return copy;
      }),
      downloadFolder,
      maxConcurrent,
      downloadLimits,
      queueStats,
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
      aria2Available: Boolean(aria2State?.installed && aria2State?.healthy),
      aria2RpcReady: Boolean(aria2State?.rpcReady),
      aria2Version: aria2State?.installedVersion || null,
      historyCount: historyRecords.length,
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
    const prev = tasks[idx];
    const nowTs = Date.now();
    const nextStatus = patch.status !== undefined ? patch.status : prev.status;
    const durationFields = applyActiveDurationAccounting(prev, patch, nowTs);
    const normalizedPatch = { ...patch };

    if (nextStatus !== 'downloading') {
      normalizedPatch.speedBytesPerSec = 0;
      if (nextStatus !== 'completed') {
        normalizedPatch.uploadSpeedBytesPerSec = 0;
        if (nextStatus !== 'completed') {
          normalizedPatch.etaSeconds = null;
        }
      } else {
        normalizedPatch.etaSeconds = 0;
      }
    }

    const updatedTask = {
      ...prev,
      ...normalizedPatch,
      ...durationFields,
      updatedAt: nowTs,
    };
    tasks[idx] = updatedTask;

    const becameTerminal =
      VALID_HISTORY_STATUSES.has(nextStatus) &&
      (prev.status !== nextStatus || !updatedTask.historyRecordedKey);
    const recordedHistory = becameTerminal ? recordTerminalTaskToHistory(updatedTask, true) : false;

    emitSnapshot(forceEmit || recordedHistory, forceEmit || recordedHistory);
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

  async function resolveAndVerifyPublicHostname(rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Blocked invalid download URL.');
    }
    const host = String(parsed.hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (isPrivateOrLoopbackHostname(host)) {
      throw new Error('Blocked unsafe or private network download target.');
    }
    if (netTcp.isIP(host) !== 0) {
      return;
    }
    // Allow mocked fetchFn unit tests in CI/offline containers without hitting real OS DNS unless custom dnsLookupFn is injected
    if (hasCustomFetchMock && !hasCustomDnsLookup) {
      return;
    }
    try {
      const records = await dnsLookupImpl(host);
      const list = Array.isArray(records) ? records : records ? [records] : [];
      for (const rec of list) {
        const addr = typeof rec === 'string' ? rec : rec?.address;
        if (!addr || isPrivateOrLoopbackHostname(addr)) {
          throw new Error('Blocked unsafe download target resolving to private or loopback address.');
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Blocked ')) {
        throw err;
      }
      if (err && (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN')) {
        return;
      }
    }
  }

  async function fetchWithSafeRedirects(initialUrl, fetchOptions = {}, maxRedirects = 6) {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (!isSafeRemoteDownloadUrl(currentUrl)) {
        throw new Error('Blocked unsafe or private network download target.');
      }
      await resolveAndVerifyPublicHostname(currentUrl);
      const res = await fetchImpl(currentUrl, {
        ...fetchOptions,
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return { response: res, finalUrl: currentUrl };
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        if (!isSafeRemoteDownloadUrl(resolvedNext)) {
          throw new Error('Blocked unsafe redirect to private or unsupported address.');
        }
        await resolveAndVerifyPublicHostname(resolvedNext);
        currentUrl = resolvedNext;
        continue;
      }
      return { response: res, finalUrl: currentUrl };
    }
    throw new Error('Too many redirects while resolving download URL.');
  }

  async function resolveMediaFireDirectUrl(pageUrl) {
    if (!isSafeRemoteDownloadUrl(pageUrl)) {
      throw new Error('Blocked unsafe MediaFire target URL.');
    }
    if (/^https?:\/\/download\d*\.mediafire\.com\//i.test(pageUrl)) {
      return pageUrl;
    }
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort('timeout'), 15000);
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
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const contentDisp = (res.headers.get('content-disposition') || '').toLowerCase();
    if (!contentType.includes('text/html') || contentDisp.includes('attachment')) {
      return isSafeRemoteDownloadUrl(finalUrl) ? finalUrl : pageUrl;
    }

    const html = await res.text();

    // 1) Attribute-order-agnostic scan of <a> tags matching downloadButton / aria-label="Download file"
    const anchorMatches = html.match(/<a\b[^>]*>/gi) || [];
    for (const tag of anchorMatches) {
      const isDownloadTrigger =
        /\bid=["']downloadButton["']/i.test(tag) ||
        /\baria-label=["']Download file["']/i.test(tag);
      if (!isDownloadTrigger) continue;

      const scrambledMatch = tag.match(/\bdata-scrambled-url=["']([A-Za-z0-9+/=]+)["']/i);
      if (scrambledMatch && scrambledMatch[1]) {
        try {
          const decoded = Buffer.from(scrambledMatch[1], 'base64').toString('utf8').trim();
          const candidate = decoded.replace(/&amp;/g, '&');
          if (isSafeRemoteDownloadUrl(candidate)) {
            return candidate;
          }
        } catch {
          // ignore malformed base64
        }
      }

      const hrefMatch = tag.match(/\bhref=["'](https?:\/\/[^"']+)["']/i);
      if (hrefMatch && hrefMatch[1]) {
        const candidate = hrefMatch[1].replace(/&amp;/g, '&');
        if (isSafeRemoteDownloadUrl(candidate)) {
          return candidate;
        }
      }
    }

    // 2) Fallback direct-host regexes
    const patterns = [
      /<a[^>]+href=["'](https?:\/\/download\d*\.mediafire\.com\/[^"']+)["']/i,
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

  function ensureIsolatedDownloadBrowserSession() {
    if (!sessionImpl || typeof sessionImpl.fromPartition !== 'function') {
      return sessionImpl?.defaultSession || null;
    }
    const isolated = sessionImpl.fromPartition(DOWNLOAD_BROWSER_PARTITION, { cache: false });
    if (isolated && !lockedDownloadBrowserSessions.has(isolated)) {
      lockedDownloadBrowserSessions.add(isolated);
      if (typeof isolated.setPermissionRequestHandler === 'function') {
        isolated.setPermissionRequestHandler((_wc, _permission, callback) => {
          callback(false);
        });
      }
      if (typeof isolated.setPermissionCheckHandler === 'function') {
        isolated.setPermissionCheckHandler(() => false);
      }
      registerWillDownloadForSession(isolated);
    }
    return isolated;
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

    const isolatedSession = ensureIsolatedDownloadBrowserSession();
    const mainWindow = getMainWindow ? getMainWindow() : null;
    const win = createBrowserWindow({
      width: 1020,
      height: 720,
      title: `SecretArea Download Browser — ${task.title || 'File Host'}`,
      parent: mainWindow && !mainWindow.isDestroyed?.() ? mainWindow : undefined,
      backgroundColor: '#0e141b',
      autoHideMenuBar: true,
      webPreferences: {
        partition: DOWNLOAD_BROWSER_PARTITION,
        session: isolatedSession || undefined,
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
              error: 'Download Browser closed before file download started.',
            },
            true
          );
          schedulePendingDownloads();
        }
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

  function clearTransientRetryTimer(taskId) {
    const existingTimer = transientRetryTimers.get(taskId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      transientRetryTimers.delete(taskId);
    }
  }

  function clearAllRecoveryTimers() {
    if (startupResumeTimer) {
      clearTimeout(startupResumeTimer);
      startupResumeTimer = null;
    }
    if (networkRecoveryTimer) {
      clearTimeout(networkRecoveryTimer);
      networkRecoveryTimer = null;
    }
    for (const timer of transientRetryTimers.values()) {
      clearTimeout(timer);
    }
    transientRetryTimers.clear();
  }

  function classifyDownloadError(err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const lower = msg.toLowerCase();
    const code = String(err?.cause?.code || err?.code || '').toUpperCase();

    // Policy, SSRF, integrity, range/validator mismatch, and filesystem errors are NEVER auto-retried
    const diskNonRetryable = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'ENAMETOOLONG', 'EISDIR']);
    if (diskNonRetryable.has(code)) {
      return { retryable: false, message: msg };
    }
    if (
      msg.startsWith('Blocked ') ||
      msg.startsWith('Security policy:') ||
      lower.includes('validator') ||
      lower.includes('etag') ||
      lower.includes('last-modified') ||
      lower.includes('remote file size changed') ||
      lower.includes('remote mega file size changed') ||
      lower.includes('content-range start mismatch') ||
      lower.includes('missing or invalid content-range') ||
      lower.includes('mismatches content-range span') ||
      lower.includes('file size verification failed') ||
      lower.includes('exceeds remote file size') ||
      lower.includes('exceeds maximum allowed size') ||
      lower.includes('refusing to overwrite') ||
      lower.includes('does not support resuming') ||
      lower.includes('http 416 range not satisfiable') ||
      /server returned http 4(?:00|01|03|04|05|10|14|16|51)\b/i.test(lower)
    ) {
      return { retryable: false, message: msg };
    }

    const transientCodes = new Set([
      'EBUSY',
      'ECONNRESET',
      'ECONNREFUSED',
      'ECONNABORTED',
      'ETIMEDOUT',
      'ESOCKETTIMEDOUT',
      'ENETDOWN',
      'ENETUNREACH',
      'EHOSTUNREACH',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EPIPE',
      'ERR_NETWORK',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
      'UND_ERR_SOCKET',
    ]);
    if (
      transientCodes.has(code) ||
      lower.includes('temporarily locked') ||
      lower.includes('stalled') ||
      lower.includes('timed out') ||
      lower.includes('timeout') ||
      lower.includes('econnreset') ||
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('enetunreach') ||
      lower.includes('ehostunreach') ||
      lower.includes('eai_again') ||
      lower.includes('fetch failed') ||
      lower.includes('failed to fetch') ||
      lower.includes('network') ||
      lower.includes('socket') ||
      lower.includes('incomplete download') ||
      lower.includes('closed unexpectedly') ||
      lower.includes('premature close') ||
      lower.includes('connection reset') ||
      lower.includes('browser download interrupted') ||
      /server returned http (?:408|429|5\d\d)\b/i.test(lower)
    ) {
      return { retryable: true, message: msg };
    }

    return { retryable: false, message: msg };
  }

  async function checkIsNetworkOnline() {
    if (typeof isNetworkOnlineFn === 'function') {
      try {
        return Boolean(await Promise.resolve(isNetworkOnlineFn()));
      } catch {
        return false;
      }
    }
    try {
      if (net && typeof net.isOnline === 'function') {
        return Boolean(net.isOnline());
      }
    } catch {
      // ignore
    }
    return true;
  }

  function hasPendingNetworkRecoveries() {
    return tasks.some(
      (t) =>
        t.autoResumeOnReconnect === true &&
        !t.pausedByUser &&
        t.status !== 'completed' &&
        t.status !== 'cancelled' &&
        (t.source !== 'qbittorrent' || (torrentConfig.enabled && qbitLifecyclePrefs.autoReconnect !== false))
    );
  }

  function resumeAutoReconnectTasks() {
    if (isShuttingDown) return;
    let enqueuedAny = false;
    for (const t of tasks.slice()) {
      if (t.status === 'cancelled' || t.status === 'completed' || t.pausedByUser) continue;
      if (!t.autoResumeOnReconnect && !t.autoResumePending) continue;
      if (t.source === 'qbittorrent') {
        if (torrentConnected && !activeQbitSubmissions.has(t.id) && (t.status === 'queued' || t.status === 'failed')) {
          clearTransientRetryTimer(t.id);
          const idx = tasks.findIndex((item) => item.id === t.id);
          if (idx !== -1) {
            tasks[idx] = {
              ...tasks[idx],
              status: 'queued',
              queuedAt: tasks[idx].queuedAt || tasks[idx].createdAt || Date.now(),
              updatedAt: Date.now(),
            };
            enqueuedAny = true;
          }
        }
        continue;
      }
      if (isTaskHoldingSlot(t)) {
        continue;
      }
      clearTransientRetryTimer(t.id);
      const idx = tasks.findIndex((item) => item.id === t.id);
      if (idx !== -1) {
        tasks[idx] = {
          ...tasks[idx],
          status: 'queued',
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          pausedByUser: false,
          retryCount: 0,
          queuedAt: tasks[idx].queuedAt || tasks[idx].createdAt || Date.now(),
          updatedAt: Date.now(),
        };
        enqueuedAny = true;
      }
    }
    if (enqueuedAny) {
      emitSnapshot(true, false);
      schedulePendingDownloads();
    }
  }

  function scheduleNetworkRecoveryCheck() {
    if (isShuttingDown || networkRecoveryTimer || !hasPendingNetworkRecoveries()) return;
    networkRecoveryTimer = setTimeout(async () => {
      networkRecoveryTimer = null;
      if (isShuttingDown) return;
      const online = await checkIsNetworkOnline();
      if (isShuttingDown) return;
      if (online) {
        resumeAutoReconnectTasks();
      }
      if (hasPendingNetworkRecoveries()) {
        scheduleNetworkRecoveryCheck();
      }
    }, networkRecoveryPollMs);
    if (typeof networkRecoveryTimer.unref === 'function') {
      networkRecoveryTimer.unref();
    }
  }

  function notifyNetworkOnline() {
    if (isShuttingDown) return getSnapshot();
    resumeAutoReconnectTasks();
    if (
      torrentConfig.enabled &&
      !torrentConnected &&
      !userRequestedQuit &&
      qbitLifecyclePrefs.autoReconnect !== false &&
      torrentConnectionState !== 'auth_required' &&
      (torrentConnectionState !== 'webui_disabled' || qbitLifecyclePrefs.autoStartQbit) &&
      torrentConnectionState !== 'not_installed' &&
      !activeConnectPromise
    ) {
      lastAutoRecoveryFailedAt = 0;
      void ensureQbitConnected({
        trigger: 'network_online',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
        autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
      });
    }
    return getSnapshot();
  }

  function handleTaskFailureWithRetry(taskId, err, options = {}) {
    const latest = findTask(taskId);
    if (!latest || latest.status === 'cancelled' || latest.status === 'completed' || isShuttingDown) {
      return;
    }

    const { downloadFolder } = getDownloadSettings();
    const diskBytes =
      latest.savePath && isPathInsideDir(latest.savePath, downloadFolder)
        ? getDiskPartSizeSync(latest.savePath, downloadFolder)
        : null;
    const effectiveBytes =
      options.usingFallbackTempFile && Number.isFinite(Number(options.preservedBytes))
        ? Number(options.preservedBytes)
        : diskBytes !== null
        ? diskBytes
        : Number(latest.downloadedBytes || 0);
    const total = Number(latest.totalBytes || 0);
    const effectiveProgress =
      total > 0
        ? Math.min(99.9, Number(((effectiveBytes / total) * 100).toFixed(1)))
        : 0;

    const rawMsg = err instanceof Error ? err.message : String(err || 'Download failed.');

      if (options.usingFallbackTempFile) {
      const preservedNote =
        effectiveBytes > 0
          ? `Server does not support resuming (ignored Range); interrupted mid-transfer. Existing ${effectiveBytes} partial bytes preserved.`
          : `Server does not support resuming (HTTP 200 only); interrupted: ${rawMsg}`;
      patchTask(
        taskId,
        {
          status: 'failed',
          downloadedBytes: effectiveBytes,
          progress: effectiveProgress,
          canPauseResume: false,
          speedBytesPerSec: 0,
          etaSeconds: null,
          retryCount: 0,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          nonResumableServer: true,
          error: preservedNote.slice(0, 240),
        },
        true
      );
      schedulePendingDownloads();
      return;
    }

    const { retryable, message } = classifyDownloadError(err);
    const retryAttempt = Number(latest.retryCount || 0);
    if (retryable && !latest.pausedByUser && retryAttempt < transientRetrySchedule.length) {
      const delayMs = transientRetrySchedule[retryAttempt];
      const nextAttempt = retryAttempt + 1;
      patchTask(
        taskId,
        {
          status: 'queued',
          downloadedBytes: effectiveBytes,
          progress: effectiveProgress,
          speedBytesPerSec: 0,
          etaSeconds: null,
          retryCount: nextAttempt,
          autoResumeOnReconnect: true,
          autoResumePending: false,
          error: `${message.slice(0, 150)} — Retrying automatically (${nextAttempt}/${transientRetrySchedule.length})...`.slice(0, 240),
        },
        true
      );
      clearTransientRetryTimer(taskId);
      const timer = setTimeout(() => {
        transientRetryTimers.delete(taskId);
        const curr = findTask(taskId);
        if (!curr || curr.status === 'cancelled' || curr.status === 'completed' || curr.pausedByUser || isShuttingDown) {
          return;
        }
        void resumeDownload(taskId, { isAutoRetry: true });
      }, delayMs);
      if (typeof timer.unref === 'function') timer.unref();
      transientRetryTimers.set(taskId, timer);
      schedulePendingDownloads();
      return;
    }

    const autoReconnect = Boolean(retryable && !latest.pausedByUser && latest.canPauseResume !== false);
    const finalError = autoReconnect
      ? `${message.slice(0, 150)} — Partial data preserved (${effectiveBytes} bytes). Will resume automatically when connection returns.`.slice(0, 240)
      : message.slice(0, 240);

    patchTask(
      taskId,
      {
        status: 'failed',
        downloadedBytes: effectiveBytes,
        progress: effectiveProgress,
        speedBytesPerSec: 0,
        etaSeconds: null,
        retryCount: 0,
        autoResumePending: false,
        autoResumeOnReconnect: autoReconnect,
        error: finalError,
      },
      true
    );

    if (autoReconnect) {
      scheduleNetworkRecoveryCheck();
    }
    schedulePendingDownloads();
  }

  function syncAria2Poller() {
    if (activeAria2Tasks.size === 0 || isShuttingDown) {
      if (aria2PollTimer) {
        clearInterval(aria2PollTimer);
        aria2PollTimer = null;
      }
      return;
    }
    if (!aria2PollTimer) {
      const intervalMs = Math.max(250, Math.min(1200, Number(perfConfig.throttleMs) || 400));
      aria2PollTimer = setInterval(() => {
        void pollAria2TasksOnce();
      }, intervalMs);
      if (typeof aria2PollTimer.unref === 'function') {
        aria2PollTimer.unref();
      }
    }
  }

  async function finalizeAria2CompletedTask(taskId, ariaStatus) {
    const task = findTask(taskId);
    if (!task) return;
    const finalSavePath = path.resolve(task.savePath);
    const finalPartPath = `${finalSavePath}.part`;
    const controlPath = `${finalPartPath}.aria2`;
    const altControlPath = `${finalSavePath}.aria2`;

    assertNotSymlinkIfExists(finalPartPath, fsImpl);
    assertNotSymlinkIfExists(finalSavePath, fsImpl);

    let sourceArtifact = null;
    if (fsImpl.existsSync(finalPartPath)) {
      sourceArtifact = finalPartPath;
    } else if (fsImpl.existsSync(finalSavePath)) {
      sourceArtifact = finalSavePath;
    }

    if (!sourceArtifact) {
      throw new Error('aria2 completed transfer but output file could not be verified on disk.');
    }

    const diskSize = fsImpl.statSync(sourceArtifact).size;
    const expectedTotal = Number(ariaStatus?.totalLength || task.totalBytes || 0);
    if (expectedTotal > 0 && diskSize !== expectedTotal) {
      throw new Error(
        `aria2 file size verification failed: expected ${expectedTotal} bytes, found ${diskSize} bytes on disk.`
      );
    }

    if (sourceArtifact !== finalSavePath) {
      await promoteFileSafeAsync(sourceArtifact, finalSavePath);
    }
    removeTempFileSafe(controlPath);
    removeTempFileSafe(altControlPath);

    if (task.aria2Gid && aria2Manager && typeof aria2Manager.removeGid === 'function') {
      void aria2Manager.removeGid(task.aria2Gid).catch(() => null);
    }

    patchTask(
      taskId,
      {
        status: 'completed',
        engine: 'aria2',
        progress: 100,
        downloadedBytes: diskSize,
        totalBytes: expectedTotal || diskSize,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        retryCount: 0,
        autoResumeOnReconnect: false,
        autoResumePending: false,
        pausedByUser: false,
        aria2Gid: undefined,
        completedAt: Date.now(),
        error: null,
      },
      true
    );
  }

  async function pollAria2TasksOnce() {
    if (!aria2Manager || activeAria2Tasks.size === 0 || isShuttingDown) {
      syncAria2Poller();
      return;
    }

    let shouldReschedule = false;
    const { downloadFolder, downloadLimits } = getDownloadSettings();

    for (const [taskId, entry] of Array.from(activeAria2Tasks.entries())) {
      const task = findTask(taskId);
      if (!task || task.status === 'cancelled' || task.status === 'completed' || task.status === 'paused') {
        activeAria2Tasks.delete(taskId);
        shouldReschedule = true;
        continue;
      }

      if (typeof aria2Manager.isRpcReady === 'function' && !aria2Manager.isRpcReady()) {
        activeAria2Tasks.delete(taskId);
        shouldReschedule = true;
        handleTaskFailureWithRetry(
          taskId,
          new Error('aria2 daemon disconnected unexpectedly; partial file preserved.')
        );
        continue;
      }

      let statusRes;
      try {
        statusRes = await aria2Manager.tellStatus(entry.gid);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'aria2 status query failed.';
        const rpcDead = typeof aria2Manager.isRpcReady === 'function' && !aria2Manager.isRpcReady();
        if (
          rpcDead ||
          /not found|gid .* is not found|not initialized|rpc daemon|econnrefused|econnreset|socket hang up/i.test(
            msg
          )
        ) {
          activeAria2Tasks.delete(taskId);
          shouldReschedule = true;
          handleTaskFailureWithRetry(
            taskId,
            new Error('aria2 download session ended unexpectedly; partial file preserved.')
          );
        }
        continue;
      }

      if (!statusRes) continue;
      const ariaState = String(statusRes.status || '').toLowerCase();
      const completedBytes = Number(statusRes.completedLength || 0);
      const totalBytes = Number(statusRes.totalLength || task.totalBytes || 0);
      const speedBytes = Number(statusRes.downloadSpeed || 0);

      if (ariaState === 'complete') {
        activeAria2Tasks.delete(taskId);
        shouldReschedule = true;
        try {
          await finalizeAria2CompletedTask(taskId, statusRes);
        } catch (finalErr) {
          handleTaskFailureWithRetry(taskId, finalErr);
        }
        continue;
      }

      if (ariaState === 'error' || ariaState === 'removed') {
        activeAria2Tasks.delete(taskId);
        shouldReschedule = true;
        const errMsg =
          statusRes.errorMessage ||
          `aria2 transfer failed (code ${statusRes.errorCode || 'unknown'}).`;
        const isFtp = task.source === 'ftp' || String(task.resolvedUrl || task.url || '').toLowerCase().startsWith('ftp://');
        const configuredConnections = Math.max(
          1,
          Number(downloadLimits.aria2ConnectionsPerDownload || 8)
        );
        const diskBytesNow = task.savePath ? getDiskPartSizeSync(task.savePath, downloadFolder) || 0 : 0;
        const canFallbackSingleConnection =
          !isFtp &&
          ariaState === 'error' &&
          !task.aria2ForceSingleConnection &&
          configuredConnections > 1 &&
          /429|503|403|too many|connection|range|split|max-connection/i.test(errMsg);

        if (canFallbackSingleConnection) {
          if (entry.gid && typeof aria2Manager.removeGid === 'function') {
            await aria2Manager.removeGid(entry.gid).catch(() => null);
          }
          if (diskBytesNow === 0 && task.savePath) {
            removeTempFileSafe(`${path.resolve(task.savePath)}.part`);
            removeTempFileSafe(`${path.resolve(task.savePath)}.part.aria2`);
          }
          patchTask(
            taskId,
            {
              status: 'queued',
              aria2Gid: undefined,
              aria2ForceSingleConnection: true,
              speedBytesPerSec: 0,
              etaSeconds: null,
              queuedAt: Date.now(),
              error: null,
            },
            true
          );
          continue;
        }

        handleTaskFailureWithRetry(taskId, new Error(errMsg));
        continue;
      }

      if (ariaState === 'paused') {
        activeAria2Tasks.delete(taskId);
        shouldReschedule = true;
        const diskBytes = task.savePath ? getDiskPartSizeSync(task.savePath, downloadFolder) : null;
        const effectiveBytes = Math.max(completedBytes, diskBytes || 0);
        patchTask(
          taskId,
          {
            status: 'paused',
            downloadedBytes: effectiveBytes,
            totalBytes: totalBytes || task.totalBytes,
            progress:
              totalBytes > 0
                ? Math.min(99.9, Number(((effectiveBytes / totalBytes) * 100).toFixed(1)))
                : task.progress,
            speedBytesPerSec: 0,
            etaSeconds: null,
          },
          true
        );
        continue;
      }

      const remaining = totalBytes > completedBytes ? totalBytes - completedBytes : 0;
      const etaSeconds =
        totalBytes > 0 && speedBytes > 512 ? Math.ceil(remaining / speedBytes) : null;
      const progress =
        totalBytes > 0
          ? Math.min(99.9, Number(((completedBytes / totalBytes) * 100).toFixed(1)))
          : 0;

      patchTask(taskId, {
        status: ariaState === 'waiting' ? 'queued' : 'downloading',
        engine: 'aria2',
        downloadedBytes: completedBytes,
        totalBytes: totalBytes || task.totalBytes,
        speedBytesPerSec: speedBytes,
        etaSeconds,
        progress,
        canPauseResume: true,
        retryCount: 0,
        autoResumeOnReconnect: false,
        error: null,
      });
    }

    syncAria2Poller();
    if (shouldReschedule) {
      schedulePendingDownloads();
    }
  }

  async function probeRemotePartialCompatibility(
    task,
    targetUrl,
    existingBytes,
    { requireValidatorPresence = false } = {}
  ) {
    if (!isAria2Available()) return { ok: false, reason: 'aria2_unavailable', retryable: false };
    if (!task || (task.source !== 'direct' && task.source !== 'ftp')) {
      return { ok: false, reason: 'source_ineligible', retryable: false };
    }
    if (task.electronResumeMeta) return { ok: false, reason: 'browser_session_required', retryable: false };
    if (existingBytes <= 0) {
      return { ok: true };
    }
    if (task.source === 'ftp' || targetUrl.toLowerCase().startsWith('ftp://')) {
      return { ok: true };
    }
    if (!isSafeRemoteDownloadUrl(targetUrl)) {
      return { ok: false, reason: 'unsafe_url', retryable: false };
    }

    try {
      let { response } = await fetchWithSafeRedirects(targetUrl, {
        method: 'HEAD',
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
      });

      let usedRangeGetProbe = false;
      if (response.status === 405 || response.status === 501) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore cancel error
        }
        usedRangeGetProbe = true;
        ({ response } = await fetchWithSafeRedirects(targetUrl, {
          method: 'GET',
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Range: `bytes=${existingBytes}-${existingBytes}`,
          },
        }));
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore cancel error
        }
      }

      if (!response.ok) {
        return {
          ok: false,
          reason: `probe_http_${response.status}`,
          retryable: response.status === 408 || response.status === 429 || response.status >= 500,
        };
      }

      let headTotal = 0;
      if (usedRangeGetProbe) {
        if (response.status !== 206) {
          return { ok: false, reason: 'no_byte_ranges', retryable: false };
        }
        const parsedRange = parseHttpContentRange(response.headers.get('content-range') || '');
        if (!parsedRange || parsedRange.isUnsatisfied || parsedRange.start !== existingBytes) {
          return { ok: false, reason: 'no_byte_ranges', retryable: false };
        }
        headTotal = parsedRange.total || 0;
      } else {
        const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
        if (!acceptRanges.includes('bytes')) {
          return { ok: false, reason: 'no_byte_ranges', retryable: false };
        }
        const rawLen = response.headers.get('content-length');
        headTotal =
          rawLen !== null && rawLen !== '' && /^\d+$/.test(rawLen.trim()) ? Number(rawLen.trim()) : 0;
      }

      const headEtag = (response.headers.get('etag') || '').trim();
      const headLastMod = (response.headers.get('last-modified') || '').trim();
      const savedEtag = typeof task.etag === 'string' ? task.etag.trim() : '';
      const savedLastMod = typeof task.lastModified === 'string' ? task.lastModified.trim() : '';

      if (requireValidatorPresence && !headEtag && !headLastMod) {
        return { ok: false, reason: 'missing_validator', retryable: false };
      }
      if (savedEtag) {
        if (!headEtag || headEtag !== savedEtag) {
          return { ok: false, reason: 'validator_changed', retryable: false };
        }
      } else if (savedLastMod) {
        if (!headLastMod || headLastMod !== savedLastMod) {
          return { ok: false, reason: 'validator_changed', retryable: false };
        }
      }

      if (!areHttpValidatorsCompatible(task.etag, headEtag, task.lastModified, headLastMod)) {
        return { ok: false, reason: 'validator_changed', retryable: false };
      }

      if (task.totalBytes > 0 && headTotal > 0 && headTotal !== task.totalBytes) {
        return { ok: false, reason: 'size_changed', retryable: false };
      }
      if (headTotal > 0 && existingBytes > headTotal) {
        return { ok: false, reason: 'size_changed', retryable: false };
      }

      return {
        ok: true,
        etag: headEtag || undefined,
        lastModified: headLastMod || undefined,
        totalBytes: headTotal || undefined,
      };
    } catch {
      return { ok: false, reason: 'head_probe_failed', retryable: true };
    }
  }

  async function canSafelyHandOffPartialToAria2(task, targetUrl, existingBytes) {
    return probeRemotePartialCompatibility(task, targetUrl, existingBytes, {
      requireValidatorPresence: true,
    });
  }

  function isTaskPausedOrCancelledOrStopped(taskId) {
    if (isShuttingDown) return true;
    const t = findTask(taskId);
    if (!t) return true;
    return Boolean(t.pausedByUser || t.status === 'cancelled' || t.status === 'paused' || t.status === 'completed');
  }

  async function runAria2Task(taskId) {
    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || task.pausedByUser || isShuttingDown) {
      return;
    }
    if (activeAria2Tasks.has(taskId)) {
      return;
    }
    if (!aria2Manager) {
      patchTask(
        taskId,
        {
          status: 'failed',
          error: 'aria2 secondary download engine is not available in this runtime.',
        },
        true
      );
      return;
    }

    clearTransientRetryTimer(taskId);

    const targetUrl = String(task.resolvedUrl || task.url || '').trim();
    const isFtp = task.source === 'ftp' || targetUrl.toLowerCase().startsWith('ftp://');
    if (isFtp) {
      if (!isSafeRemoteFtpUrl(targetUrl)) {
        patchTask(
          taskId,
          { status: 'failed', error: 'Blocked unsafe or private network FTP download target.' },
          true
        );
        return;
      }
    } else if (!isSafeRemoteDownloadUrl(targetUrl)) {
      patchTask(
        taskId,
        { status: 'failed', error: 'Blocked unsafe or private network download target.' },
        true
      );
      return;
    }

    const { downloadFolder, downloadLimits } = getDownloadSettings();
    const configuredConnections = task.aria2ForceSingleConnection
      ? 1
      : clampLimitInt(
          downloadLimits.aria2ConnectionsPerDownload,
          DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.min,
          DOWNLOAD_LIMIT_BOUNDS.aria2ConnectionsPerDownload.max,
          DEFAULT_DOWNLOAD_LIMITS.aria2ConnectionsPerDownload
        );
    const finalSavePath =
      task.savePath && isPathInsideDir(task.savePath, downloadFolder)
        ? path.resolve(task.savePath)
        : resolveUniqueFilePath(downloadFolder, task.fileName || 'download.bin', taskId);
    const finalPartPath = `${finalSavePath}.part`;

    ensureDirExists(path.dirname(finalPartPath));
    assertNotSymlinkIfExists(finalSavePath, fsImpl);
    assertNotSymlinkIfExists(finalPartPath, fsImpl);

    let existingBytes = 0;
    if (fsImpl.existsSync(finalPartPath)) {
      try {
        existingBytes = fsImpl.statSync(finalPartPath).size;
      } catch {
        existingBytes = 0;
      }
    }

    try {
      await resolveAndVerifyPublicHostname(targetUrl);
      if (isTaskPausedOrCancelledOrStopped(taskId)) return;

      patchTask(
        taskId,
        {
          status: 'resolving',
          engine: 'aria2',
          savePath: finalSavePath,
          fileName: path.basename(finalSavePath),
          error: null,
        },
        true
      );

      await aria2Manager.ensureRunning({ downloadFolder: path.dirname(finalPartPath) });
      if (isTaskPausedOrCancelledOrStopped(taskId)) return;

      const latestBeforeGid = findTask(taskId) || task;
      if (latestBeforeGid.aria2Gid) {
        try {
          const st = await aria2Manager.tellStatus(latestBeforeGid.aria2Gid);
          if (isTaskPausedOrCancelledOrStopped(taskId)) return;
          if (st && (st.status === 'paused' || st.status === 'waiting' || st.status === 'active')) {
            if (st.status === 'paused') {
              await aria2Manager.unpauseGid(latestBeforeGid.aria2Gid);
            }
            if (isTaskPausedOrCancelledOrStopped(taskId)) {
              const currNow = findTask(taskId);
              if (currNow?.status === 'cancelled' && typeof aria2Manager.removeGid === 'function') {
                await aria2Manager.removeGid(latestBeforeGid.aria2Gid).catch(() => null);
              } else if (typeof aria2Manager.pauseGid === 'function') {
                await aria2Manager.pauseGid(latestBeforeGid.aria2Gid).catch(() => null);
              }
              return;
            }
            activeAria2Tasks.set(taskId, { gid: latestBeforeGid.aria2Gid });
            patchTask(taskId, { status: 'downloading', engine: 'aria2', error: null }, true);
            syncAria2Poller();
            return;
          }
        } catch {
          // GID from previous process or purged; verify remote compatibility before re-enqueuing
        }
      }

      if (existingBytes > 0 && !isFtp) {
        const currentForCompat = findTask(taskId) || task;
        const isCrossEngineHandoff = currentForCompat.engine !== 'aria2';
        const compat = await probeRemotePartialCompatibility(
          currentForCompat,
          targetUrl,
          existingBytes,
          { requireValidatorPresence: isCrossEngineHandoff }
        );
        if (isTaskPausedOrCancelledOrStopped(taskId)) return;
        if (!compat.ok) {
          if (compat.retryable) {
            throw new Error(
              `Temporary network probe failure (${compat.reason}) while validating partial download.`
            );
          }
          const isRangeUnsupported = compat.reason === 'no_byte_ranges';
          patchTask(
            taskId,
            {
              status: 'failed',
              downloadedBytes: existingBytes,
              canPauseResume: !isRangeUnsupported,
              nonResumableServer: isRangeUnsupported ? true : undefined,
              autoResumePending: false,
              autoResumeOnReconnect: false,
              speedBytesPerSec: 0,
              etaSeconds: null,
              error: isCrossEngineHandoff
                ? `Cannot safely hand off partial bytes to aria2 (${compat.reason}); existing partial file preserved.`
                : `Cannot safely resume aria2 partial file (${compat.reason}); existing ${existingBytes} partial bytes preserved.`,
            },
            true
          );
          return;
        }
      }

      let usedConnections = configuredConnections;
      let gid;
      try {
        gid = await aria2Manager.addUri([targetUrl], {
          dir: path.dirname(finalPartPath),
          out: path.basename(finalPartPath),
          continueDownload: true,
          allowOverwrite: false,
          maxConnectionPerServer: usedConnections,
          split: usedConnections,
          header: isFtp ? [] : [`User-Agent: ${DEFAULT_USER_AGENT}`],
        });
      } catch (addErr) {
        const errText = addErr instanceof Error ? addErr.message : String(addErr || '');
        if (
          !isFtp &&
          usedConnections > 1 &&
          /429|503|403|too many|connection|range|split|max-connection/i.test(errText) &&
          !isTaskPausedOrCancelledOrStopped(taskId)
        ) {
          usedConnections = 1;
          patchTask(taskId, { aria2ForceSingleConnection: true }, false);
          gid = await aria2Manager.addUri([targetUrl], {
            dir: path.dirname(finalPartPath),
            out: path.basename(finalPartPath),
            continueDownload: true,
            allowOverwrite: false,
            maxConnectionPerServer: 1,
            split: 1,
            header: [`User-Agent: ${DEFAULT_USER_AGENT}`],
          });
        } else {
          throw addErr;
        }
      }

      if (isTaskPausedOrCancelledOrStopped(taskId)) {
        const latestAfter = findTask(taskId);
        if (gid) {
          if (latestAfter?.status === 'cancelled' && typeof aria2Manager.removeGid === 'function') {
            await aria2Manager.removeGid(gid).catch(() => null);
          } else if (typeof aria2Manager.pauseGid === 'function') {
            await aria2Manager.pauseGid(gid).catch(() => null);
          }
        }
        return;
      }

      activeAria2Tasks.set(taskId, { gid });
      patchTask(
        taskId,
        {
          status: 'downloading',
          engine: 'aria2',
          aria2Gid: gid,
          canPauseResume: true,
          pausedByUser: false,
          autoResumePending: false,
          error: null,
        },
        true
      );
      syncAria2Poller();
    } catch (err) {
      activeAria2Tasks.delete(taskId);
      if (!isTaskPausedOrCancelledOrStopped(taskId)) {
        handleTaskFailureWithRetry(taskId, err);
      }
    }
  }

  async function handOffHttpTaskToAria2(taskId, patchFields, resolveCleanup) {
    patchTask(
      taskId,
      {
        ...patchFields,
        engine: 'aria2',
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
      },
      false
    );
    activeHttpControllers.delete(taskId);
    activeHttpCleanupPromises.delete(taskId);
    resolveCleanup();

    const stats = computeQueueStats();
    const aria2Active = stats.activeByBucket.aria2;
    const aria2Limit = stats.effectiveLimits.aria2;
    const currentlyHolding = pendingSlotDispatches.has(taskId) || isTaskHoldingSlot(findTask(taskId));
    // When patchTask set engine: 'aria2' while pendingSlotDispatches still holds taskId, aria2Active ALREADY includes this task!
    const projectedAria2Active = currentlyHolding ? aria2Active : aria2Active + 1;
    const projectedTotal = currentlyHolding ? stats.activeTotal : stats.activeTotal + 1;
    const limits = getDownloadLimits();

    if (projectedAria2Active <= aria2Limit && projectedTotal <= limits.maxGlobalConcurrent) {
      schedulePendingDownloads();
      await runAria2Task(taskId);
      return;
    }

    // aria2 bucket is full: release slot cleanly and queue for aria2 dispatch while freeing primary slot
    patchTask(
      taskId,
      {
        engine: 'aria2',
        status: 'queued',
        queuedAt: Date.now(),
        speedBytesPerSec: 0,
        etaSeconds: null,
        retryCount: 0,
        error: null,
      },
      true
    );
  }

  async function runHttpStreamTask(taskId) {
    if (activeHttpCleanupPromises.has(taskId)) {
      await activeHttpCleanupPromises.get(taskId);
    }
    if (activeHttpControllers.has(taskId)) {
      return;
    }

    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || isShuttingDown) {
      return;
    }
    if (task.source === 'ftp' || task.engine === 'aria2') {
      await runAria2Task(taskId);
      return;
    }

    clearTransientRetryTimer(taskId);

    const controller = new AbortController();
    activeHttpControllers.set(taskId, controller);

    let writeStream = null;
    let reader = null;
    let writeTargetPath = '';
    let finalPartPath = '';
    let usingFallbackTempFile = false;
    let preservedBytesBeforeFallback = 0;
    let stalledReason = null;
    let activeStallTimer = null;

    const armStallTimer = (reasonLabel) => {
      if (activeStallTimer) clearTimeout(activeStallTimer);
      activeStallTimer = setTimeout(() => {
        stalledReason = new Error(reasonLabel);
        controller.abort('stall');
      }, transferStallTimeoutMs);
      if (typeof activeStallTimer.unref === 'function') activeStallTimer.unref();
    };
    const clearStallTimer = () => {
      if (activeStallTimer) {
        clearTimeout(activeStallTimer);
        activeStallTimer = null;
      }
    };

    let resolveCleanup;
    const cleanupPromise = new Promise((resolve) => {
      resolveCleanup = resolve;
    });
    activeHttpCleanupPromises.set(taskId, cleanupPromise);

    try {
      const originTargetUrl = rewriteKnownDirectUrl(task.url);
      let usedCachedResolvedUrl = Boolean(task.resolvedUrl);
      let targetUrl = task.resolvedUrl || originTargetUrl;
      if (!isSafeRemoteDownloadUrl(targetUrl)) {
        throw new Error('Blocked unsafe or private network download target.');
      }

      if (task.source === 'mediafire' && !task.resolvedUrl) {
        patchTask(taskId, { status: 'resolving', error: null }, true);
        const extracted = await resolveMediaFireDirectUrl(targetUrl);
        if (!extracted) {
          activeHttpControllers.delete(taskId);
          openInAppDownloadBrowser(targetUrl, findTask(taskId) || task);
          return;
        }
        targetUrl = extracted;
        usedCachedResolvedUrl = false;
        patchTask(taskId, { resolvedUrl: targetUrl }, false);
      }

      const currentTask = findTask(taskId);
      if (!currentTask || controller.signal.aborted || isShuttingDown) return;

      const { downloadFolder } = getDownloadSettings();
      const allowRestartFallback = explicitRestartFallbackTaskIds.delete(taskId);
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
        } catch (statErr) {
          throw new Error(
            `Partial file handle temporarily locked (${statErr?.message || 'stat failed'}); partial file preserved.`
          );
        }
      }
      preservedBytesBeforeFallback = existingBytes;

      patchTask(taskId, { status: 'resolving', error: null }, true);

      const requestHeaders = {
        'User-Agent': DEFAULT_USER_AGENT,
      };
      if (existingBytes > 0) {
        requestHeaders.Range = `bytes=${existingBytes}-`;
      }

      armStallTimer('Request timed out waiting for server response.');
      let response;
      let finalUrl;
      try {
        ({ response, finalUrl } = await fetchWithSafeRedirects(targetUrl, {
          headers: requestHeaders,
          signal: controller.signal,
        }));
      } finally {
        clearStallTimer();
      }

      // If a previously cached CDN/MediaFire link expired (401/403/404/410 or HTML landing page),
      // re-resolve cleanly from the original URL while preserving all existingBytes on disk.
      const preCt = (response.headers.get('content-type') || '').toLowerCase();
      const preCd = (response.headers.get('content-disposition') || '').toLowerCase();
      const isExpiredResolvedLink =
        usedCachedResolvedUrl &&
        originTargetUrl &&
        (response.status === 401 ||
          response.status === 403 ||
          response.status === 404 ||
          response.status === 410 ||
          (preCt.includes('text/html') && !preCd.includes('attachment')));

      if (isExpiredResolvedLink) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        patchTask(taskId, { resolvedUrl: undefined }, false);
        let refreshedUrl = originTargetUrl;
        if (task.source === 'mediafire') {
          const reExtracted = await resolveMediaFireDirectUrl(originTargetUrl);
          if (!reExtracted) {
            activeHttpControllers.delete(taskId);
            openInAppDownloadBrowser(originTargetUrl, findTask(taskId) || task);
            return;
          }
          refreshedUrl = reExtracted;
          patchTask(taskId, { resolvedUrl: refreshedUrl }, false);
        }
        targetUrl = refreshedUrl;
        armStallTimer('Request timed out after refreshing expired download link.');
        try {
          ({ response, finalUrl } = await fetchWithSafeRedirects(targetUrl, {
            headers: requestHeaders,
            signal: controller.signal,
          }));
        } finally {
          clearStallTimer();
        }
      }

      const latestTaskPrecheck = findTask(taskId);
      const resolvedSavePathPrecheck =
        latestTaskPrecheck?.savePath && isPathInsideDir(latestTaskPrecheck.savePath, downloadFolder)
          ? path.resolve(latestTaskPrecheck.savePath)
          : '';

      // Handle HTTP 416 Range Not Satisfiable explicitly without destroying partial data
      if (response.status === 416) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore
        }
        const parsed416 = parseHttpContentRange(response.headers.get('content-range') || '');
        const matches416HeaderTotal =
          parsed416 &&
          parsed416.isUnsatisfied &&
          parsed416.total !== null &&
          existingBytes > 0 &&
          existingBytes === parsed416.total;
        const matchesKnownSavedTotal =
          !parsed416 &&
          existingBytes > 0 &&
          latestTaskPrecheck?.totalBytes > 0 &&
          existingBytes === latestTaskPrecheck.totalBytes;

        if ((matches416HeaderTotal || matchesKnownSavedTotal) && resolvedSavePathPrecheck) {
          assertNotSymlinkIfExists(existingPartCandidate, fsImpl);
          assertNotSymlinkIfExists(resolvedSavePathPrecheck, fsImpl);
          const verifiedTotal = matches416HeaderTotal ? parsed416.total : existingBytes;
          await promoteFileSafeAsync(existingPartCandidate, resolvedSavePathPrecheck);
          patchTask(
            taskId,
            {
              fileName: path.basename(resolvedSavePathPrecheck),
              savePath: resolvedSavePathPrecheck,
              resolvedUrl: finalUrl || targetUrl,
              status: 'completed',
              progress: 100,
              downloadedBytes: verifiedTotal,
              totalBytes: verifiedTotal,
              speedBytesPerSec: 0,
              etaSeconds: 0,
              retryCount: 0,
              autoResumeOnReconnect: false,
              autoResumePending: false,
              completedAt: Date.now(),
              error: null,
            },
            true
          );
          return;
        }

        // Range did not match total size or server rejected Range; attempt clean full fetch into a separate temp file
        // while keeping any existing .part completely intact until verified completion.
        if (existingBytes > 0) {
          armStallTimer('Request timed out waiting for HTTP 200 fallback response.');
          let freshResp;
          try {
            freshResp = await fetchWithSafeRedirects(finalUrl || targetUrl, {
              headers: { 'User-Agent': DEFAULT_USER_AGENT },
              signal: controller.signal,
            });
          } finally {
            clearStallTimer();
          }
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
        controller.abort('html-page');
        activeHttpControllers.delete(taskId);
        openInAppDownloadBrowser(finalUrl || targetUrl, findTask(taskId) || task);
        return;
      }

      const resolvedFileName = parseFilenameFromHeaders(response.headers, finalUrl || targetUrl);
      const latestTask = findTask(taskId);
      const canUseResolvedFilename =
        existingBytes === 0 &&
        resolvedFileName &&
        resolvedFileName !== 'download.bin' &&
        (!latestTask?.savePath ||
          !isPathInsideDir(latestTask.savePath, downloadFolder) ||
          !fsImpl.existsSync(`${path.resolve(latestTask.savePath)}.part`));
      const finalSavePath = canUseResolvedFilename
        ? resolveUniqueFilePath(downloadFolder, resolvedFileName, taskId)
        : latestTask?.savePath && isPathInsideDir(latestTask.savePath, downloadFolder)
        ? path.resolve(latestTask.savePath)
        : resolveUniqueFilePath(downloadFolder, resolvedFileName, taskId);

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
        totalBytes = parsedRange.total !== null ? parsedRange.total : startOffset + spanLength;
        expectedTransferBytes = spanLength;
        openFlags = startOffset > 0 ? 'a' : 'w';
        writeTargetPath = finalPartPath;
        canPauseResume = true;
      } else {
        // HTTP 200 OK
        const isResumeFallback200 = existingBytes > 0;
        if (isResumeFallback200) {
          // Validate remote metadata before deciding how to proceed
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
              'Remote file validator (ETag/Last-Modified) changed on non-resumable retry; existing partial file preserved.'
            );
          }
          if (!allowRestartFallback) {
            try {
              await response.body?.cancel?.();
            } catch {
              // ignore
            }
            const errMsg = `Server does not support resuming (returned HTTP 200 instead of 206); existing ${existingBytes} partial bytes preserved. Click Retry to download fresh.`;
            patchTask(
              taskId,
              {
                status: 'failed',
                downloadedBytes: existingBytes,
                canPauseResume: false,
                nonResumableServer: true,
                autoResumePending: false,
                autoResumeOnReconnect: false,
                speedBytesPerSec: 0,
                etaSeconds: null,
                error: errMsg.slice(0, 240),
              },
              true
            );
            return;
          }
          // Explicit user Retry: preserve existing finalPartPath completely! Write HTTP 200 fallback into an isolated temp file.
          usingFallbackTempFile = true;
          writeTargetPath = `${finalPartPath}.tmp.${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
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

      // Intelligent routing: hand off fresh, cookie-free, large Range-capable HTTP/HTTPS transfers to aria2
      const hasSetCookie = Boolean(response.headers.get('set-cookie'));
      const acceptRangesHeader = (response.headers.get('accept-ranges') || '').toLowerCase();
      if (
        existingBytes === 0 &&
        !usingFallbackTempFile &&
        currentTask.source === 'direct' &&
        !currentTask.electronResumeMeta &&
        !hasSetCookie &&
        response.status === 200 &&
        totalBytes >= aria2LargeFileThreshold &&
        acceptRangesHeader.includes('bytes') &&
        isAria2Available()
      ) {
        try {
          await response.body?.cancel?.();
        } catch {
          // ignore cancel error
        }
        await handOffHttpTaskToAria2(
          taskId,
          {
            fileName: path.basename(finalSavePath),
            savePath: finalSavePath,
            resolvedUrl: finalUrl || targetUrl,
            etag: responseEtag || latestTask?.etag || undefined,
            lastModified: responseLastModified || latestTask?.lastModified || undefined,
            totalBytes,
            canPauseResume: true,
          },
          resolveCleanup
        );
        return;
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
          downloadedBytes: usingFallbackTempFile ? preservedBytesBeforeFallback : startOffset,
          totalBytes,
          canPauseResume,
          nonResumableServer: usingFallbackTempFile ? true : undefined,
          pausedByUser: false,
          autoResumePending: false,
          progress: totalBytes > 0
            ? Math.min(99.9, ((usingFallbackTempFile ? preservedBytesBeforeFallback : startOffset) / totalBytes) * 100)
            : 0,
          error: null,
        },
        true
      );

      if (!response.body) {
        throw new Error('Response stream is empty.');
      }

      assertNotSymlinkIfExists(finalSavePath, fsImpl);
      assertNotSymlinkIfExists(finalPartPath, fsImpl);
      assertNotSymlinkIfExists(writeTargetPath, fsImpl);

      if (
        openFlags === 'w' &&
        writeTargetPath === finalPartPath &&
        fsImpl.existsSync(finalPartPath) &&
        fsImpl.statSync(finalPartPath).size > 0
      ) {
        throw new Error('Refusing to overwrite non-empty partial file on disk.');
      }

      writeStream = fsImpl.createWriteStream(writeTargetPath, {
        flags: openFlags,
      });

      let writeStreamError = null;
      const onWriteStreamError = (wsErr) => {
        writeStreamError = wsErr;
      };
      writeStream.on('error', onWriteStreamError);

      reader = response.body.getReader();
      let onReaderAbort = null;
      const readerAbortPromise = new Promise((resolve) => {
        if (controller.signal.aborted) {
          resolve({ done: true, value: undefined });
          return;
        }
        onReaderAbort = () => {
          try {
            if (typeof reader.cancel === 'function') {
              void reader.cancel(controller.signal.reason).catch(() => {});
            }
          } catch {
            // ignore reader cancel error
          }
          resolve({ done: true, value: undefined });
        };
        controller.signal.addEventListener('abort', onReaderAbort, { once: true });
      });

      let downloaded = startOffset;
      let bytesTransferredThisSession = 0;
      let windowBytes = 0;
      let windowStart = Date.now();
      let smoothedSpeed = 0;
      let hasPatchedFirstChunk = false;

      try {
        while (true) {
          if (writeStreamError || controller.signal.aborted) break;
          armStallTimer('Download stalled due to network inactivity.');
          let readRes;
          try {
            readRes = await Promise.race([reader.read(), readerAbortPromise]);
          } finally {
            clearStallTimer();
          }
          const { done, value } = readRes;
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
          windowBytes += chunkBuf.byteLength;

          const now = Date.now();
          const elapsedMs = now - windowStart;
          const patchIntervalMs = Math.max(150, Math.min(2000, Number(perfConfig.throttleMs) || 350));
          if (!hasPatchedFirstChunk || elapsedMs >= patchIntervalMs) {
            hasPatchedFirstChunk = true;
            const effectiveElapsedMs = Math.max(1, elapsedMs);
            const instantSpeed = (windowBytes * 1000) / effectiveElapsedMs;
            smoothedSpeed =
              smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instantSpeed * 0.4 : instantSpeed;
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
              retryCount: 0,
              autoResumeOnReconnect: false,
            });
          }
        }
      } finally {
        clearStallTimer();
        if (onReaderAbort) {
          controller.signal.removeEventListener('abort', onReaderAbort);
        }
        await closeWriteStreamSafe(writeStream);
        writeStream.removeListener('error', onWriteStreamError);
      }

      if (writeStreamError) {
        throw writeStreamError;
      }

      if (controller.signal.aborted) {
        if (controller.signal.reason === 'stall' && stalledReason) {
          if (usingFallbackTempFile) {
            removeTempFileSafe(writeTargetPath);
          }
          throw stalledReason;
        }
        if (usingFallbackTempFile) {
          removeTempFileSafe(writeTargetPath);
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

      await promoteFileSafeAsync(writeTargetPath, finalSavePath);
      if (usingFallbackTempFile && finalPartPath && fsImpl.existsSync(finalPartPath)) {
        removeTempFileSafe(finalPartPath);
      }

      if (!fsImpl.existsSync(finalSavePath)) {
        throw new Error('Failed to promote verified download to destination path.');
      }

      patchTask(
        taskId,
        {
          status: 'completed',
          progress: 100,
          downloadedBytes: finalDiskSize,
          totalBytes: totalBytes || finalDiskSize,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          retryCount: 0,
          autoResumeOnReconnect: false,
          autoResumePending: false,
          pausedByUser: false,
          nonResumableServer: undefined,
          completedAt: Date.now(),
          error: null,
        },
        true
      );
    } catch (err) {
      clearStallTimer();
      if (usingFallbackTempFile && writeTargetPath) {
        removeTempFileSafe(writeTargetPath);
      }
      const reason = controller.signal.reason;
      if (reason === 'paused' || reason === 'cancelled' || reason === 'html-page' || reason === 'shutdown') {
        return;
      }
      const effectiveErr = reason === 'stall' && stalledReason ? stalledReason : err;
      const latestForFallback = findTask(taskId);
      const { retryable: isRetryableErr } = classifyDownloadError(effectiveErr);
      const fallbackUrl = String(latestForFallback?.resolvedUrl || latestForFallback?.url || '');
      if (
        !usingFallbackTempFile &&
        isRetryableErr &&
        latestForFallback &&
        latestForFallback.source === 'direct' &&
        !latestForFallback.pausedByUser &&
        isSafeRemoteDownloadUrl(fallbackUrl) &&
        isAria2Available()
      ) {
        const { downloadFolder } = getDownloadSettings();
        const diskPartNow = latestForFallback.savePath
          ? getDiskPartSizeSync(latestForFallback.savePath, downloadFolder) || 0
          : 0;
        const canHandoff = await canSafelyHandOffPartialToAria2(
          latestForFallback,
          fallbackUrl,
          diskPartNow
        );
        if (canHandoff.ok) {
          await handOffHttpTaskToAria2(
            taskId,
            { retryCount: 0, error: null },
            resolveCleanup
          );
          return;
        }
      }

      handleTaskFailureWithRetry(taskId, effectiveErr, {
        usingFallbackTempFile,
        preservedBytes: preservedBytesBeforeFallback,
      });
    } finally {
      clearStallTimer();
      if (writeStream) {
        await closeWriteStreamSafe(writeStream);
      }
      activeHttpControllers.delete(taskId);
      activeHttpCleanupPromises.delete(taskId);
      resolveCleanup();
    }
  }

  async function runMegaTask(taskId) {
    if (activeMegaCleanupPromises.has(taskId)) {
      await activeMegaCleanupPromises.get(taskId);
    }
    if (activeMegaStreams.has(taskId)) {
      return;
    }

    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || isShuttingDown) {
      return;
    }

    clearTransientRetryTimer(taskId);

    const abortFlag = { paused: false, cancelled: false, shutdown: false, stalled: false };
    let resolveCleanup;
    const cleanupPromise = new Promise((resolve) => {
      resolveCleanup = resolve;
    });
    activeMegaCleanupPromises.set(taskId, cleanupPromise);

    let dlStream = null;
    let writeStream = null;
    let settleTransfer = null;

    const entry = {
      abortFlag,
      stream: null,
      writeStream: null,
      stop: (reason) => {
        if (reason === 'cancelled') {
          abortFlag.cancelled = true;
        } else if (reason === 'shutdown') {
          abortFlag.shutdown = true;
        } else {
          abortFlag.paused = true;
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

    try {
      patchTask(taskId, { status: 'resolving', error: null }, true);
      const megaFile = createMegaFile(task.url);
      if (!megaFile) {
        activeMegaStreams.delete(taskId);
        activeMegaCleanupPromises.delete(taskId);
        resolveCleanup();
        if (!abortFlag.paused && !abortFlag.cancelled && !abortFlag.shutdown) {
          openInAppDownloadBrowser(task.url, findTask(taskId) || task);
        }
        return;
      }

      let attrTimer = null;
      try {
        await Promise.race([
          megaFile.loadAttributes(),
          new Promise((_resolve, reject) => {
            attrTimer = setTimeout(() => {
              reject(new Error('MEGA attribute lookup timed out.'));
            }, transferStallTimeoutMs);
            if (typeof attrTimer.unref === 'function') attrTimer.unref();
          }),
        ]);
      } finally {
        if (attrTimer) clearTimeout(attrTimer);
      }

      if (abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown || isShuttingDown) return;

      if (megaFile.directory || Array.isArray(megaFile.children)) {
        activeMegaStreams.delete(taskId);
        activeMegaCleanupPromises.delete(taskId);
        resolveCleanup();
        openInAppDownloadBrowser(task.url, findTask(taskId) || task);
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
        } catch (statErr) {
          throw new Error(
            `MEGA partial file handle temporarily locked (${statErr?.message || 'stat failed'}); partial file preserved.`
          );
        }
      }

      const totalBytes = Number(megaFile.size) || 0;
      if (latestTask?.totalBytes > 0 && totalBytes > 0 && totalBytes !== latestTask.totalBytes) {
        throw new Error(
          `Remote MEGA file size changed (${latestTask.totalBytes} -> ${totalBytes}); partial file preserved.`
        );
      }
      if (totalBytes > 0 && existingBytes === totalBytes) {
        assertNotSymlinkIfExists(finalPartPath, fsImpl);
        assertNotSymlinkIfExists(finalSavePath, fsImpl);
        await promoteFileSafeAsync(finalPartPath, finalSavePath);
        patchTask(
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
            retryCount: 0,
            autoResumeOnReconnect: false,
            autoResumePending: false,
            pausedByUser: false,
            completedAt: Date.now(),
            error: null,
          },
          true
        );
        return;
      }
      if (totalBytes > 0 && existingBytes > totalBytes) {
        throw new Error(
          `Existing MEGA partial file (${existingBytes} bytes) exceeds remote file size (${totalBytes} bytes); partial file preserved.`
        );
      }

      patchTask(
        taskId,
        {
          fileName: path.basename(finalSavePath),
          savePath: finalSavePath,
          status: 'downloading',
          downloadedBytes: existingBytes,
          totalBytes,
          canPauseResume: true,
          pausedByUser: false,
          autoResumePending: false,
          progress: totalBytes > 0 ? Math.min(99.9, (existingBytes / totalBytes) * 100) : 0,
          error: null,
        },
        true
      );

      if (abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown || isShuttingDown) return;

      dlStream = megaFile.download({ start: existingBytes });
      entry.stream = dlStream;

      assertNotSymlinkIfExists(finalSavePath, fsImpl);
      assertNotSymlinkIfExists(finalPartPath, fsImpl);
      if (
        existingBytes === 0 &&
        fsImpl.existsSync(finalPartPath) &&
        fsImpl.statSync(finalPartPath).size > 0
      ) {
        throw new Error('Refusing to overwrite non-empty MEGA partial file on disk.');
      }
      writeStream = fsImpl.createWriteStream(finalPartPath, {
        flags: existingBytes > 0 ? 'a' : 'w',
      });
      entry.writeStream = writeStream;

      let downloaded = existingBytes;
      let windowBytes = 0;
      let windowStart = Date.now();
      let smoothedSpeed = 0;
      let hasPatchedFirstChunk = false;
      let endedCleanly = false;

      await new Promise((resolve, reject) => {
        let settled = false;
        let onDrain = null;
        let stallTimer = null;

        const clearMegaStall = () => {
          if (stallTimer) {
            clearTimeout(stallTimer);
            stallTimer = null;
          }
        };

        const armMegaStall = () => {
          clearMegaStall();
          stallTimer = setTimeout(() => {
            if (settled || abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown) return;
            abortFlag.stalled = true;
            try {
              dlStream?.destroy?.();
            } catch {
              // ignore destroy error
            }
            finishPromise(new Error('MEGA download stalled due to network inactivity.'));
          }, transferStallTimeoutMs);
          if (typeof stallTimer.unref === 'function') stallTimer.unref();
        };

        const detachStreamListeners = () => {
          clearMegaStall();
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
            if (err && !abortFlag.paused && !abortFlag.cancelled && !abortFlag.shutdown) {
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
          if (settled || abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown) return;
          armMegaStall();
          const ok = writeStream.write(chunk);
          if (!ok && typeof dlStream.pause === 'function') {
            dlStream.pause();
            onDrain = () => {
              onDrain = null;
              if (
                !settled &&
                !abortFlag.paused &&
                !abortFlag.cancelled &&
                !abortFlag.shutdown &&
                typeof dlStream.resume === 'function'
              ) {
                dlStream.resume();
              }
            };
            writeStream.once('drain', onDrain);
          }

          downloaded += chunk.length;
          windowBytes += chunk.length;
          const now = Date.now();
          const elapsedMs = now - windowStart;
          const patchIntervalMs = Math.max(150, Math.min(2000, Number(perfConfig.throttleMs) || 350));
          if (!hasPatchedFirstChunk || elapsedMs >= patchIntervalMs) {
            hasPatchedFirstChunk = true;
            const effectiveElapsedMs = Math.max(1, elapsedMs);
            const instant = (windowBytes * 1000) / effectiveElapsedMs;
            smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + instant * 0.4 : instant;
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
              retryCount: 0,
              autoResumeOnReconnect: false,
            });
          }
        };

        const onEnd = () => {
          endedCleanly = true;
          finishPromise(null);
        };

        const onStreamError = (err) => {
          finishPromise(err);
        };

        const onStreamClose = () => {
          if (abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown || endedCleanly) {
            finishPromise(null);
            return;
          }
          finishPromise(new Error('MEGA transfer stream closed unexpectedly before completion.'));
        };

        const onWriteError = (err) => {
          try {
            dlStream?.destroy?.();
          } catch {
            // ignore
          }
          finishPromise(err);
        };

        armMegaStall();
        dlStream.on('data', onData);
        dlStream.on('end', onEnd);
        dlStream.on('error', onStreamError);
        dlStream.on('close', onStreamClose);
        writeStream.on('error', onWriteError);
      });

      if (abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown || isShuttingDown) return;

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

      await promoteFileSafeAsync(finalPartPath, finalSavePath);

      patchTask(
        taskId,
        {
          status: 'completed',
          progress: 100,
          downloadedBytes: finalDiskSize,
          totalBytes: totalBytes || finalDiskSize,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          retryCount: 0,
          autoResumeOnReconnect: false,
          autoResumePending: false,
          pausedByUser: false,
          completedAt: Date.now(),
          error: null,
        },
        true
      );
    } catch (err) {
      if (abortFlag.paused || abortFlag.cancelled || abortFlag.shutdown) return;
      handleTaskFailureWithRetry(taskId, err);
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
      activeMegaStreams.delete(taskId);
      activeMegaCleanupPromises.delete(taskId);
      resolveCleanup();
    }
  }

  function extractElectronResumeMeta(item, candidateUrls) {
    const urlChain = typeof item.getURLChain === 'function' ? item.getURLChain() : [];
    const safeChain = (urlChain.length > 0 ? urlChain : candidateUrls).filter(
      (u) => typeof u === 'string' && isSafeRemoteDownloadUrl(u)
    );
    return sanitizeElectronResumeMeta({
      urlChain: safeChain,
      mimeType: typeof item.getMimeType === 'function' ? item.getMimeType() : '',
      eTag: typeof item.getETag === 'function' ? item.getETag() : '',
      lastModified: typeof item.getLastModifiedTime === 'function' ? item.getLastModifiedTime() : '',
      startTime: typeof item.getStartTime === 'function' ? item.getStartTime() : 0,
    });
  }

  function registerWillDownloadForSession(targetSess) {
    if (!targetSess) return;
    if (willDownloadBindings.some((b) => b.target === targetSess)) {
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

      let matchedInterruptedId = null;
      if (!matchedCtx) {
        const itemCurrPath = typeof item.getSavePath === 'function' && item.getSavePath()
          ? path.resolve(item.getSavePath())
          : '';
        if (itemCurrPath && pendingInterruptedBrowserResumes.has(itemCurrPath)) {
          matchedInterruptedId = pendingInterruptedBrowserResumes.get(itemCurrPath);
          pendingInterruptedBrowserResumes.delete(itemCurrPath);
        } else {
          for (const u of candidateUrls) {
            if (pendingInterruptedBrowserResumes.has(u)) {
              matchedInterruptedId = pendingInterruptedBrowserResumes.get(u);
              pendingInterruptedBrowserResumes.delete(u);
              break;
            }
          }
        }
      }

      if (candidateUrls.length === 0 || !candidateUrls.every((u) => isSafeRemoteDownloadUrl(u))) {
        event.preventDefault();
        try {
          item.cancel();
        } catch {
          // ignore
        }
        const failTaskId = matchedCtx?.taskId || matchedInterruptedId;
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
        }
        if (failTaskId) {
          patchTask(
            failTaskId,
            {
              status: 'failed',
              speedBytesPerSec: 0,
              etaSeconds: null,
              error: 'Blocked unsafe or private network download target.',
            },
            true
          );
          schedulePendingDownloads();
        }
        return;
      }

      const { downloadFolder } = getDownloadSettings();
      const interruptedTask = matchedInterruptedId ? findTask(matchedInterruptedId) : null;
      const ctxExistingTask = matchedCtx?.taskId ? findTask(matchedCtx.taskId) : null;
      const reusablePartialPath =
        ctxExistingTask?.savePath &&
        isPathInsideDir(ctxExistingTask.savePath, downloadFolder) &&
        fsImpl.existsSync(`${path.resolve(ctxExistingTask.savePath)}.part`)
          ? path.resolve(ctxExistingTask.savePath)
          : '';
      const targetSavePath =
        interruptedTask?.savePath && isPathInsideDir(interruptedTask.savePath, downloadFolder)
          ? path.resolve(interruptedTask.savePath)
          : reusablePartialPath || resolveUniqueFilePath(downloadFolder, rawName);
      item.setSavePath(targetSavePath);

      let taskId = matchedCtx?.taskId || interruptedTask?.id;
      let existing = taskId ? findTask(taskId) : null;
      const resumeMeta = extractElectronResumeMeta(item, candidateUrls);

      if (existing) {
        patchTask(
          taskId,
          {
            fileName: path.basename(targetSavePath),
            savePath: targetSavePath,
            resolvedUrl: item.getURL() || firstUrl,
            etag: resumeMeta?.eTag || existing.etag,
            lastModified: resumeMeta?.lastModified || existing.lastModified,
            electronResumeMeta: resumeMeta || existing.electronResumeMeta,
            status: 'downloading',
            totalBytes: item.getTotalBytes() || existing.totalBytes,
            downloadedBytes: item.getReceivedBytes(),
            canPauseResume: true,
            pausedByUser: false,
            autoResumePending: false,
            error: null,
          },
          true
        );
      } else {
        taskId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newTask = {
          id: taskId,
          title: matchedCtx?.title || path.basename(targetSavePath),
          fileName: path.basename(targetSavePath),
          url: firstUrl || item.getURL(),
          resolvedUrl: item.getURL(),
          source: matchedCtx?.source || 'browser',
          channelGroup: matchedCtx?.channelGroup || 'Browser Download',
          coverImage: sanitizeCoverImageUrl(matchedCtx?.coverImage),
          gameId: matchedCtx?.gameId,
          gameTab: matchedCtx?.gameTab,
          etag: resumeMeta?.eTag || undefined,
          lastModified: resumeMeta?.lastModified || undefined,
          electronResumeMeta: resumeMeta,
          status: 'downloading',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: item.getTotalBytes(),
          speedBytesPerSec: 0,
          etaSeconds: null,
          savePath: targetSavePath,
          canPauseResume: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          completedAt: null,
          error: null,
        };
        tasks.unshift(newTask);
        emitSnapshot(true);
      }

      activeElectronItems.set(taskId, item);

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
          const ownerWin =
            BrowserWindow && typeof BrowserWindow.fromWebContents === 'function'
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
        lastBrowserStatus = nextStatus;

        const remaining = total > received ? total - received : 0;
        const etaSeconds =
          !isPaused && total > 0 && smoothedSpeed > 512
            ? Math.ceil(remaining / smoothedSpeed)
            : null;
        const progress =
          total > 0 ? Math.min(99.9, Number(((received / total) * 100).toFixed(1))) : 0;
        const latestMeta = extractElectronResumeMeta(item, candidateUrls);

        patchTask(
          taskId,
          {
            status: nextStatus,
            downloadedBytes: received,
            totalBytes: total,
            speedBytesPerSec: isPaused ? 0 : Math.round(smoothedSpeed),
            etaSeconds,
            progress,
            etag: latestMeta?.eTag || undefined,
            lastModified: latestMeta?.lastModified || undefined,
            electronResumeMeta: latestMeta,
            canPauseResume: item.canResume() || !isPaused,
            retryCount: state === 'progressing' && !isPaused && delta > 0 ? 0 : undefined,
          },
          nextStatus !== 'downloading'
        );
      };

      const onItemDone = (_ev, state) => {
        detachItemListeners();
        activeElectronItems.delete(taskId);
        const itemSavePath =
          (typeof item.getSavePath === 'function' && item.getSavePath()) || targetSavePath;
        const expectedTotal = item.getTotalBytes() || item.getReceivedBytes();

        if (state === 'completed') {
          if (itemSavePath && !fsImpl.existsSync(itemSavePath)) {
            patchTask(
              taskId,
              {
                status: 'failed',
                progress: 0,
                speedBytesPerSec: 0,
                etaSeconds: null,
                completedAt: null,
                error: 'Browser download file is missing on disk.',
              },
              true
            );
            return;
          }
          let verifiedSize = expectedTotal;
          if (itemSavePath && fsImpl.existsSync(itemSavePath)) {
            try {
              assertNotSymlinkIfExists(itemSavePath, fsImpl);
              verifiedSize = fsImpl.statSync(itemSavePath).size;
            } catch {
              verifiedSize = expectedTotal;
            }
          }
          if (item.getTotalBytes() > 0 && verifiedSize !== item.getTotalBytes()) {
            const partialPath = `${itemSavePath}.part`;
            try {
              if (verifiedSize > 0 && isPathInsideDir(itemSavePath, downloadFolder)) {
                fsImpl.renameSync(itemSavePath, partialPath);
              }
            } catch {
              // ignore
            }
            patchTask(
              taskId,
              {
                status: 'failed',
                downloadedBytes: verifiedSize,
                totalBytes: item.getTotalBytes(),
                progress: Math.min(99.9, Number(((verifiedSize / item.getTotalBytes()) * 100).toFixed(1))),
                speedBytesPerSec: 0,
                etaSeconds: null,
                completedAt: null,
                error: `Browser download incomplete: expected ${item.getTotalBytes()} bytes, found ${verifiedSize}. Partial data preserved.`,
              },
              true
            );
            return;
          }
          patchTask(
            taskId,
            {
              status: 'completed',
              progress: 100,
              downloadedBytes: verifiedSize,
              totalBytes: expectedTotal || verifiedSize,
              speedBytesPerSec: 0,
              etaSeconds: 0,
              retryCount: 0,
              autoResumeOnReconnect: false,
              autoResumePending: false,
              pausedByUser: false,
              completedAt: Date.now(),
              error: null,
            },
            true
          );
        } else if (state === 'cancelled') {
          patchTask(
            taskId,
            {
              status: 'cancelled',
              speedBytesPerSec: 0,
              etaSeconds: null,
              autoResumeOnReconnect: false,
              autoResumePending: false,
            },
            true
          );
        } else {
          // 'interrupted' or other failure: preserve partial bytes in .part and trigger recovery
          const partPath = itemSavePath ? `${path.resolve(itemSavePath)}.part` : '';
          let preservedSize = item.getReceivedBytes();
          if (itemSavePath && fsImpl.existsSync(itemSavePath) && partPath && isPathInsideDir(itemSavePath, downloadFolder)) {
            try {
              const st = fsImpl.lstatSync(itemSavePath);
              if (!st.isSymbolicLink() && st.isFile()) {
                if (st.size > 0 && !fsImpl.existsSync(partPath)) {
                  fsImpl.renameSync(itemSavePath, partPath);
                  preservedSize = st.size;
                } else if (st.size === 0) {
                  removeTempFileSafe(itemSavePath);
                }
              }
            } catch {
              // keep preservedSize best-effort
            }
          } else if (partPath && fsImpl.existsSync(partPath)) {
            try {
              preservedSize = fsImpl.statSync(partPath).size;
            } catch {
              // ignore
            }
          }

          const latestMeta = extractElectronResumeMeta(item, candidateUrls);
          const knownTotal = item.getTotalBytes() || 0;
          patchTask(
            taskId,
            {
              downloadedBytes: preservedSize,
              totalBytes: knownTotal,
              progress:
                knownTotal > 0 ? Math.min(99.9, Number(((preservedSize / knownTotal) * 100).toFixed(1))) : 0,
              canPauseResume: true,
              etag: latestMeta?.eTag || undefined,
              lastModified: latestMeta?.lastModified || undefined,
              electronResumeMeta: latestMeta,
            },
            false
          );
          if (!isShuttingDown) {
            handleTaskFailureWithRetry(
              taskId,
              new Error(`Browser download interrupted (${state}).`)
            );
          }
        }
        schedulePendingDownloads();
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

    willDownloadBindings.push({ target: targetSess, fn: onWillDownload });
    targetSess.on('will-download', onWillDownload);
  }

  function registerGlobalWillDownload() {
    if (!sessionImpl || !sessionImpl.defaultSession) return;
    registerWillDownloadForSession(sessionImpl.defaultSession);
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

  function resolveQbitCandidateHosts(rawHost) {
    const clean = String(rawHost || '127.0.0.1').trim();
    if (clean.toLowerCase() === 'localhost') {
      return ['localhost', '127.0.0.1'];
    }
    return [clean || '127.0.0.1'];
  }

  function probeLocalPortOnce(host, port, timeoutMs = 450) {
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

  async function isLocalPortOpen(host, port, timeoutMs = 450) {
    const candidates = resolveQbitCandidateHosts(host);
    for (const candidateHost of candidates) {
      if (await probeLocalPortOnce(candidateHost, port, timeoutMs)) {
        return true;
      }
    }
    return false;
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

  async function isQbitVersionResponse(res) {
    if (!res) return false;
    if (res.status === 401 || res.status === 403) {
      const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) return false;
      return true;
    }
    if (res.status === 200) {
      try {
        const txt = String((await res.text()) || '').trim();
        return txt.length > 0 && txt.length <= 64 && !txt.includes('<') && /^v?\d+\.\d+/i.test(txt);
      } catch {
        return false;
      }
    }
    return false;
  }

  async function isQbitWebUiListening(host, port, timeoutMs = 450, skipPortCheck = false) {
    if (!skipPortCheck && !(await isLocalPortOpen(host, port, timeoutMs))) {
      return false;
    }
    try {
      const fetchTimeoutMs = Math.max(1800, Number(timeoutMs || 450) * 2);
      const res = await fetchQbitWithHostFallback(
        { host: isLoopbackHost(host) ? host : '127.0.0.1', port },
        '/api/v2/app/version',
        (baseUrl) => ({
          headers: { Referer: baseUrl },
          redirect: 'manual',
          signal: AbortSignal.timeout(fetchTimeoutMs),
        })
      );
      return await isQbitVersionResponse(res);
    } catch {
      return false;
    }
  }

  async function findFreeLocalPort(
    preferredPorts = [8080, 8081, 8085, 8090, 9090, 18080, 28080, 38080],
    excludePorts = []
  ) {
    const excluded = new Set(
      (Array.isArray(excludePorts) ? excludePorts : [excludePorts])
        .map((p) => Number(p))
        .filter((p) => Number.isFinite(p) && p > 0 && p <= 65535)
    );
    const candidates = Array.from(
      new Set(
        preferredPorts
          .map((p) => Number(p))
          .filter((p) => Number.isFinite(p) && p > 0 && p <= 65535 && !excluded.has(p))
      )
    );

    const canBindLocalPort = (portToTest) =>
      new Promise((resolve) => {
        try {
          const srv = netTcp.createServer();
          srv.unref();
          srv.once('error', () => resolve(false));
          srv.listen(portToTest, '127.0.0.1', () => {
            srv.close(() => resolve(true));
          });
        } catch {
          resolve(false);
        }
      });

    for (const p of candidates) {
      const open = await isLocalPortOpen('127.0.0.1', p, 250);
      if (open) continue;
      if (typeof netTcpConnectFn === 'function') {
        return p;
      }
      if (await canBindLocalPort(p)) {
        return p;
      }
    }

    if (typeof netTcpConnectFn !== 'function') {
      const ephemeral = await new Promise((resolve) => {
        try {
          const srv = netTcp.createServer();
          srv.unref();
          srv.once('error', () => resolve(null));
          srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            const picked = addr && typeof addr === 'object' ? addr.port : null;
            srv.close(() => resolve(picked));
          });
        } catch {
          resolve(null);
        }
      });
      if (ephemeral && !excluded.has(ephemeral)) {
        return ephemeral;
      }
    }

    return excluded.has(18080) ? 18081 : 18080;
  }

  async function probeOpenQbitWebUiPorts(
    candidatePorts = [8080, 8081, 8085, 9090],
    portProbeTimeoutMs = 300,
    fetchTimeoutMs = 2000
  ) {
    const uniquePorts = Array.from(
      new Set(candidatePorts.filter((p) => Number.isFinite(p) && p > 0 && p <= 65535))
    );
    const probeResults = await Promise.all(
      uniquePorts.map(async (p) => ((await isLocalPortOpen('127.0.0.1', p, portProbeTimeoutMs)) ? p : null))
    );
    const openPorts = probeResults.filter((p) => p !== null);
    let verifiedPort = null;
    for (const p of openPorts) {
      try {
        const res = await fetchImpl(`http://127.0.0.1:${p}/api/v2/app/version`, {
          headers: { Referer: `http://127.0.0.1:${p}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(fetchTimeoutMs),
        });
        if (await isQbitVersionResponse(res)) {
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

  async function fetchQbitWithHostFallback(cfg, endpoint, buildInit) {
    const candidates = resolveQbitCandidateHosts(cfg.host);
    let lastErr = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidateHost = candidates[i];
      const baseUrl = `http://${candidateHost}:${cfg.port}`;
      try {
        return await fetchImpl(`${baseUrl}${endpoint}`, buildInit(baseUrl));
      } catch (err) {
        lastErr = err;
        if (i < candidates.length - 1 && isConnectionRefusedError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('Connection refused');
  }

  async function ensureQbitSession(cfg) {
    assertSafeLoopbackConfig(cfg);
    const body = new URLSearchParams({
      username: cfg.username || '',
      password: cfg.password || '',
    }).toString();

    const res = await fetchQbitWithHostFallback(cfg, '/api/v2/auth/login', (baseUrl) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: baseUrl,
        Origin: baseUrl,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    }));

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
      authErr.status = 401;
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

    const sendOnce = () =>
      fetchQbitWithHostFallback(cfg, endpoint, (baseUrl) => {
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

        return {
          method,
          headers,
          body: bodyPayload,
          redirect: 'manual',
          signal: AbortSignal.timeout(10000),
        };
      });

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
      res = await fetchQbitWithHostFallback(cfg, endpoint, (baseUrl) => ({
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
      }));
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
    const name = String(err?.name || '').toLowerCase();
    return (
      causeCode.includes('econnrefused') ||
      causeCode.includes('econnreset') ||
      causeCode.includes('etimedout') ||
      causeCode.includes('epipe') ||
      causeCode.includes('econnaborted') ||
      causeCode.includes('enetreset') ||
      name === 'timeouterror' ||
      name === 'aborterror' ||
      msg.includes('econnrefused') ||
      msg.includes('econnreset') ||
      msg.includes('timed out') ||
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
    return new Promise((resolve) => setTimeout(resolve, ms));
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
    if (!cfg.apiKey && cfg.password) {
      authMethod = await ensureQbitSession(cfg);
    }

    const versionRaw = await callQbitApi(cfg, '/api/v2/app/version');
    if (!cfg.apiKey && !cfg.password && qbitCookie) {
      authMethod = 'cookie';
    }

    const [webApiRaw, list, defaultSaveRaw] = await Promise.all([
      callQbitApi(cfg, '/api/v2/app/webapiVersion'),
      callQbitApi(cfg, '/api/v2/torrents/info'),
      callQbitApi(cfg, '/api/v2/app/defaultSavePath').catch(() => ''),
    ]);

    const cleanSaveRoot = typeof defaultSaveRaw === 'string' ? defaultSaveRaw.trim() : '';
    if (
      cleanSaveRoot &&
      path.isAbsolute(cleanSaveRoot) &&
      !isUnsafeDownloadFolderChoice(cleanSaveRoot) &&
      !isPathInsideDir(cleanSaveRoot, resolveUserDataDir())
    ) {
      knownQbitSaveRootDir = path.resolve(cleanSaveRoot);
    }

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
    const forceSupersede = Boolean(options.fromSaveConfig);
    if (activeConnectPromise && !forceSupersede) {
      return activeConnectPromise;
    }

    if (forceSupersede && typeof options.generation !== 'number') {
      connectGeneration += 1;
    }
    const myConnectGen =
      typeof options.generation === 'number' ? options.generation : connectGeneration;
    const isSuperseded = () => isShuttingDown || connectGeneration !== myConnectGen;
    const guardedSetQbitState = (nextState, nextError, detailPatch = {}, forceEmit = true) => {
      if (!isSuperseded()) {
        setQbitConnectionState(nextState, nextError, detailPatch, forceEmit);
      }
    };

    const trigger = options.trigger || 'manual';
    const allowAutoStart =
      typeof options.allowAutoStart === 'boolean'
        ? options.allowAutoStart
        : qbitLifecyclePrefs.autoStartQbit;
    const autoEnableWebUi = Boolean(options.autoEnableWebUi);
    const ignoreUserQuit = Boolean(options.ignoreUserQuit);
    const maxAttempts = retryBackoffSchedule.length + 1;

    const runPromise = (async () => {
      try {
        if (ignoreUserQuit) {
          userRequestedQuit = false;
        }
        const startQuitGen = userQuitGeneration;

        if (!torrentConfig.enabled && trigger === 'startup') {
          guardedSetQbitState('idle', null, {
            reasonCode: 'disabled',
            hint: null,
            attempt: 0,
            maxAttempts: 0,
          });
          return { ok: false, state: 'idle', reasonCode: 'disabled' };
        }

        if (userRequestedQuit && !ignoreUserQuit) {
          guardedSetQbitState('failed', 'qBittorrent was stopped by user request.', {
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
          guardedSetQbitState('failed', msg, {
            reasonCode: 'loopback_blocked',
            hint: 'Set Host to 127.0.0.1 so qBittorrent Web UI stays private on this computer.',
          });
          return { ok: false, state: 'failed', reasonCode: 'loopback_blocked' };
        }

        guardedSetQbitState('checking', null, {
          reasonCode: 'checking',
          hint: null,
          attempt: 0,
          maxAttempts,
        });

        let iniInfo = inspectLocalQbitIni();
        const probeTimeoutMs = forceSupersede ? 150 : trigger === 'manual' ? 600 : 500;
        const portAlreadyOpen = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, probeTimeoutMs);
        if (isSuperseded()) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
        }
        let qbitWebUiReady = portAlreadyOpen
          ? await isQbitWebUiListening(torrentConfig.host, torrentConfig.port, probeTimeoutMs, true)
          : false;
        if (isSuperseded()) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
        }
        let procBefore = qbitWebUiReady
          ? { running: true, processName: torrentConnectionDetail.processName || null }
          : await detectQbitProcess();
        if (isSuperseded()) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
        }
        let installInfo = null;
        let hasAttemptedSelfHeal = false;
        let didSpawnQbit = false;
        let foreignPortConflictPort = portAlreadyOpen && !qbitWebUiReady ? torrentConfig.port : null;

        async function resolveInstallInfo() {
          if (installInfo) return installInfo;
          installInfo = await qbitLifecycle.detectInstalledQbitPaths({
            platform: runtimePlatform,
            fsModule: fsImpl,
            osModule: osImpl,
            env: envImpl,
            execFilePromise: execFilePromiseLocal,
            includeVersion: false,
          });
          return installInfo;
        }

        function syncTorrentPortIfChanged(nextPort) {
          if (nextPort && Number(nextPort) > 0 && Number(nextPort) !== Number(torrentConfig.port)) {
            torrentConfig = {
              ...torrentConfig,
              host: '127.0.0.1',
              port: Number(nextPort),
            };
            writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
          }
        }

        async function selfHealConfigureAndLaunch({
          stopIfRunning = true,
          avoidPort = null,
          overridePort = false,
          desiredPort = null,
        } = {}) {
          const detected = await resolveInstallInfo();
          if (!detected.installed) {
            return { ok: false, reason: 'not_installed' };
          }

          if (stopIfRunning) {
            const currentProc = await detectQbitProcess();
            if (currentProc.running) {
              setQbitConnectionState('starting', null, {
                reasonCode: 'enabling_webui',
                hint: 'Configuring qBittorrent WebUI and restarting in the background...',
                processRunning: true,
                processName: currentProc.processName,
              });
              const stopRes = await qbitLifecycle.stopQbitProcessGracefully({
                platform: runtimePlatform,
                execFilePromise: execFilePromiseLocal,
                timeoutMs: 5000,
                forceOnTimeout: true,
              });
              if (!stopRes.stopped) {
                return { ok: false, reason: 'stop_failed' };
              }
              procBefore = await detectQbitProcess();
            }
          }

          let targetPort =
            Number(desiredPort) > 0
              ? Number(desiredPort)
              : iniInfo.configFound && iniInfo.port
              ? iniInfo.port
              : torrentConfig.port || 8080;
          let shouldOverridePort = Boolean(overridePort);

          const portOccupiedAfterStop =
            (avoidPort && Number(targetPort) === Number(avoidPort)) ||
            (await isLocalPortOpen('127.0.0.1', targetPort, 300));
          if (portOccupiedAfterStop) {
            const exclude = [targetPort];
            if (avoidPort) exclude.push(avoidPort);
            targetPort = await findFreeLocalPort(undefined, exclude);
            shouldOverridePort = true;
          }

          const enableRes = qbitLifecycle.enableQbitWebUiInConfig(
            {
              port: targetPort,
              overridePort: shouldOverridePort,
              hasSavedPassword: Boolean(torrentConfig.password || torrentConfig.apiKey),
            },
            {
              platform: runtimePlatform,
              fsModule: fsImpl,
              osModule: osImpl,
              env: envImpl,
            }
          );

          if (!enableRes.ok) {
            return { ok: false, reason: 'config_failed', error: enableRes.error };
          }

          iniInfo = inspectLocalQbitIni();
          syncTorrentPortIfChanged(enableRes.port || targetPort);

          setQbitConnectionState('starting', null, {
            reasonCode: 'starting_background',
            hint: null,
            processRunning: false,
            webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : true,
            detectedConfigPort: iniInfo.configFound ? iniInfo.port : torrentConfig.port,
          });

          const launchRes = await launchQbitBackgroundInternal(detected);
          if (!launchRes.ok) {
            return { ok: false, reason: 'launch_failed', launchRes };
          }
          if (launchRes.launched) {
            didSpawnQbit = true;
          }
          procBefore = await detectQbitProcess();
          return { ok: true, launchRes };
        }

        if (portAlreadyOpen && !qbitWebUiReady && autoEnableWebUi && allowAutoStart) {
          const probe = await probeOpenQbitWebUiPorts([
            iniInfo.configFound ? iniInfo.port : 8080,
            8080,
            8081,
            8085,
            8090,
            9090,
          ]);
          if (probe.verifiedPort && probe.verifiedPort !== torrentConfig.port) {
            syncTorrentPortIfChanged(probe.verifiedPort);
            qbitWebUiReady = true;
            foreignPortConflictPort = null;
          } else {
            hasAttemptedSelfHeal = true;
            const healRes = await selfHealConfigureAndLaunch({
              stopIfRunning: true,
              avoidPort: torrentConfig.port,
              overridePort: true,
            });
            if (!healRes.ok && healRes.reason === 'launch_failed') {
              lastAutoRecoveryFailedAt = Date.now();
              setQbitConnectionState(
                'failed',
                healRes.launchRes?.error || 'Could not start qBittorrent in the background.',
                {
                  reasonCode: 'launch_failed',
                  hint: 'Verify your qBittorrent installation or open Auto Install / Update qBittorrent.',
                  processRunning: false,
                }
              );
              return { ok: false, state: 'failed', reasonCode: 'launch_failed' };
            }
          }
        }

        if (!qbitWebUiReady && !hasAttemptedSelfHeal) {
          if (!procBefore.running) {
            await resolveInstallInfo();

            if (!installInfo.installed) {
              const probe = await probeOpenQbitWebUiPorts([
                torrentConfig.port,
                iniInfo.port || 8080,
                8080,
                8081,
                8085,
                9090,
              ]);
              if (probe.verifiedPort) {
                if (probe.verifiedPort === torrentConfig.port) {
                  qbitWebUiReady = true;
                } else if (autoEnableWebUi) {
                  syncTorrentPortIfChanged(probe.verifiedPort);
                  qbitWebUiReady = true;
                } else {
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
              }

              if (!qbitWebUiReady && !portAlreadyOpen) {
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
            }

            if (!qbitWebUiReady) {
              if (autoEnableWebUi) {
                let desiredPort = iniInfo.configFound && iniInfo.port ? iniInfo.port : torrentConfig.port || 8080;
                let shouldOverridePort = false;
                const portOccupied = await isLocalPortOpen('127.0.0.1', desiredPort, 250);
                if (portOccupied && !(await isQbitWebUiListening('127.0.0.1', desiredPort, 300))) {
                  desiredPort = await findFreeLocalPort(undefined, [desiredPort]);
                  shouldOverridePort = true;
                }
                if (
                  shouldOverridePort ||
                  !iniInfo.configFound ||
                  iniInfo.webUiEnabled === false ||
                  iniInfo.httpsEnabled ||
                  !iniInfo.hasLegalNoticeAccepted
                ) {
                  const enableRes = qbitLifecycle.enableQbitWebUiInConfig(
                    {
                      port: desiredPort,
                      overridePort: shouldOverridePort,
                      hasSavedPassword: Boolean(torrentConfig.password || torrentConfig.apiKey),
                    },
                    {
                      platform: runtimePlatform,
                      fsModule: fsImpl,
                      osModule: osImpl,
                      env: envImpl,
                    }
                  );
                  if (enableRes.ok) {
                    iniInfo = inspectLocalQbitIni();
                    syncTorrentPortIfChanged(enableRes.port || desiredPort);
                  }
                }
              }

              if (iniInfo.configFound && iniInfo.webUiEnabled === false) {
                lastAutoRecoveryFailedAt = Date.now();
                setQbitConnectionState(
                  'webui_disabled',
                  'qBittorrent WebUI is disabled in qBittorrent configuration.',
                  {
                    reasonCode: 'webui_disabled',
                    hint: 'Click "Enable WebUI & Start" to enable WebUI automatically and launch qBittorrent in the background.',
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
              if (isSuperseded()) {
                return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
              }
              if (!launchRes.ok) {
                lastAutoRecoveryFailedAt = Date.now();
                guardedSetQbitState(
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
              if (launchRes.launched) {
                didSpawnQbit = true;
              }
            }
          } else if (autoEnableWebUi || (iniInfo.configFound && iniInfo.webUiEnabled === false)) {
            // Process is already running cleanly — check whether it is listening on another port or needs INI fix + restart
            const probe = await probeOpenQbitWebUiPorts([
              torrentConfig.port,
              iniInfo.configFound ? iniInfo.port : 8080,
              8080,
              8081,
              8085,
              8090,
              9090,
            ]);
            if (probe.verifiedPort) {
              if (autoEnableWebUi) {
                syncTorrentPortIfChanged(probe.verifiedPort);
                qbitWebUiReady = true;
              }
            } else {
              const iniPortMismatch =
                iniInfo.configFound &&
                iniInfo.webUiEnabled &&
                iniInfo.port !== torrentConfig.port;
              const needsConfigHeal =
                !iniInfo.configFound ||
                iniInfo.webUiEnabled === false ||
                iniInfo.httpsEnabled ||
                !iniInfo.hasLegalNoticeAccepted ||
                iniPortMismatch;

              if (autoEnableWebUi && allowAutoStart && needsConfigHeal) {
                hasAttemptedSelfHeal = true;
                const healRes = await selfHealConfigureAndLaunch({
                  stopIfRunning: true,
                  avoidPort: foreignPortConflictPort,
                });
                if (!healRes.ok && iniInfo.configFound && iniInfo.webUiEnabled === false) {
                  lastAutoRecoveryFailedAt = Date.now();
                  setQbitConnectionState(
                    'webui_disabled',
                    'qBittorrent is running, but WebUI is disabled in qBittorrent settings.',
                    {
                      reasonCode: 'webui_disabled',
                      hint: 'Click "Enable WebUI & Restart" to enable WebUI automatically and restart qBittorrent in the background.',
                      processRunning: true,
                      processName: procBefore.processName,
                      webUiEnabledInConfig: false,
                      detectedConfigPort: iniInfo.port,
                    }
                  );
                  return { ok: false, state: 'webui_disabled', reasonCode: 'webui_disabled' };
                }
              } else if (iniInfo.configFound && iniInfo.webUiEnabled === false) {
                lastAutoRecoveryFailedAt = Date.now();
                setQbitConnectionState(
                  'webui_disabled',
                  'qBittorrent is running, but WebUI is disabled in qBittorrent settings.',
                  {
                    reasonCode: 'webui_disabled',
                    hint: 'Click "Enable WebUI & Restart" to enable WebUI automatically and restart qBittorrent in the background.',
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

        if (iniInfo.configFound && iniInfo.webUiEnabled && iniInfo.httpsEnabled && !qbitWebUiReady) {
          lastAutoRecoveryFailedAt = Date.now();
          setQbitConnectionState(
            'failed',
            'qBittorrent WebUI has HTTPS enabled, which blocks local HTTP loopback sync.',
            {
              reasonCode: 'https_enabled',
              hint: 'In qBittorrent Options → Web UI, uncheck "Use HTTPS instead of HTTP" for local loopback.',
              processRunning: true,
              httpsEnabledInConfig: true,
              detectedConfigPort: iniInfo.port,
            }
          );
          return { ok: false, state: 'failed', reasonCode: 'https_enabled' };
        }

        // Phase 3: Wait for WebUI readiness + verify authenticated API v2 request with bounded backoff
        let lastErr = null;
        async function runPhase3ConnectLoop() {
          const startedAt = Date.now();
          const attemptQuitGen = typeof userQuitGeneration === 'number' ? userQuitGeneration : 0;
          const quickFailNoSpawn = forceSupersede && !didSpawnQbit;
          const loopMaxAttempts = quickFailNoSpawn ? Math.min(maxAttempts, 2) : maxAttempts;
          for (let attempt = 0; attempt < loopMaxAttempts; attempt += 1) {
            if (
              isSuperseded() ||
              userQuitGeneration !== attemptQuitGen ||
              (userRequestedQuit && !ignoreUserQuit)
            ) {
              return { done: true, result: { ok: false, state: torrentConnectionState, reasonCode: isSuperseded() ? 'superseded' : 'aborted' } };
            }

            guardedSetQbitState('connecting', null, {
              reasonCode: 'connecting_webui',
              hint: null,
              processRunning: true,
              processName: procBefore.processName || torrentConnectionDetail.processName,
              managedByApp: managedQbitByApp,
              webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : null,
              detectedConfigPort: iniInfo.configFound ? iniInfo.port : null,
              attempt: attempt + 1,
              maxAttempts: loopMaxAttempts,
            });

            const portReady = await isLocalPortOpen(
              torrentConfig.host,
              torrentConfig.port,
              quickFailNoSpawn ? 150 : 450
            );
            if (isSuperseded()) {
              return { done: true, result: { ok: false, state: torrentConnectionState, reasonCode: 'superseded' } };
            }
            if (portReady) {
              try {
                const verified = await verifyAuthenticatedWebUi(torrentConfig);
                if (isSuperseded()) {
                  return { done: true, result: { ok: false, state: torrentConnectionState, reasonCode: 'superseded' } };
                }
                torrentVersion = verified.version || torrentVersion;
                torrentWebApiVersion = verified.webApiVersion || torrentWebApiVersion;
                qbitConfigSyncAfterConnect(verified.list);
                guardedSetQbitState('connected', null, {
                  reasonCode: 'ok',
                  hint: null,
                  processRunning: true,
                  managedByApp: managedQbitByApp,
                  webUiEnabledInConfig: iniInfo.configFound ? iniInfo.webUiEnabled : true,
                  detectedConfigPort: iniInfo.configFound ? iniInfo.port : torrentConfig.port,
                  detectedOpenPorts: [torrentConfig.port],
                  attempt: attempt + 1,
                  maxAttempts: loopMaxAttempts,
                  lastConnectedAt: Date.now(),
                });
                resubmitPendingQbitTasks(mapRemoteTorrentList(verified.list));
                rescheduleTorrentPollerIfNeeded();
                return {
                  done: true,
                  result: {
                    ok: true,
                    state: 'connected',
                    version: torrentVersion,
                    webApiVersion: torrentWebApiVersion,
                  },
                };
              } catch (err) {
                if (isSuperseded()) {
                  return { done: true, result: { ok: false, state: torrentConnectionState, reasonCode: 'superseded' } };
                }
                lastErr = err;
                if (isAuthRelatedError(err)) {
                  lastAutoRecoveryFailedAt = Date.now();
                  const diagnosed = diagnoseQbitError(err, torrentConfig);
                  guardedSetQbitState('auth_required', diagnosed.message, {
                    reasonCode: diagnosed.reasonCode,
                    hint: diagnosed.hint,
                    processRunning: true,
                    attempt: attempt + 1,
                    maxAttempts: loopMaxAttempts,
                  });
                  // CRITICAL: stop immediately so we do not trigger qBittorrent's 403 localhost IP ban!
                  return { done: true, result: { ok: false, state: 'auth_required', reasonCode: diagnosed.reasonCode } };
                }
                if (!isConnectionRefusedError(err)) {
                  break;
                }
              }
            }

            if (attempt + 1 < loopMaxAttempts && attempt < retryBackoffSchedule.length) {
              const elapsed = Date.now() - startedAt;
              if (elapsed >= startupMaxWait) {
                break;
              }
              const baseWait = retryBackoffSchedule[attempt];
              const jitter = Math.min(120, Math.round(baseWait * 0.1));
              const rawWait = Math.min(baseWait + jitter, Math.max(20, startupMaxWait - elapsed));
              const waitMs = quickFailNoSpawn ? Math.min(rawWait, 50) : rawWait;
              await sleepMs(waitMs);
            }
          }
          return { done: false };
        }

        const firstPhase3 = await runPhase3ConnectLoop();
        if (firstPhase3.done) {
          return firstPhase3.result;
        }
        if (isSuperseded()) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
        }

        // Self-heal once automatically when WebUI still didn't respond (e.g. stuck modal, stale INI, or port conflict)
        if (autoEnableWebUi && allowAutoStart && !hasAttemptedSelfHeal && !isShuttingDown && !userRequestedQuit) {
          const probeAlt = await probeOpenQbitWebUiPorts([
            iniInfo.configFound ? iniInfo.port : 8080,
            8080,
            8081,
            8085,
            8090,
            9090,
          ]);
          if (probeAlt.verifiedPort) {
            syncTorrentPortIfChanged(probeAlt.verifiedPort);
            const adoptedPhase3 = await runPhase3ConnectLoop();
            if (adoptedPhase3.done) {
              return adoptedPhase3.result;
            }
          } else {
            hasAttemptedSelfHeal = true;
            const healRes = await selfHealConfigureAndLaunch({
              stopIfRunning: true,
              avoidPort: foreignPortConflictPort,
            });
            if (healRes.ok) {
              const healedPhase3 = await runPhase3ConnectLoop();
              if (healedPhase3.done) {
                return healedPhase3.result;
              }
            }
          }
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
        const probe = await probeOpenQbitWebUiPorts(
          probePorts,
          forceSupersede ? 150 : 300,
          forceSupersede ? 600 : 2000
        );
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

        if (isSuperseded()) {
          return { ok: false, state: torrentConnectionState, reasonCode: 'superseded' };
        }
        const diagnosed = diagnoseQbitError(
          lastErr || new Error(`Timed out waiting for WebUI at http://${torrentConfig.host}:${torrentConfig.port}`),
          torrentConfig
        );
        guardedSetQbitState('failed', diagnosed.message, {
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
        if (activeConnectPromise === runPromise) {
          activeConnectPromise = null;
        }
      }
    })();

    activeConnectPromise = runPromise;
    return runPromise;
  }

  function qbitConfigSyncAfterConnect(rawList) {
    if (!Array.isArray(rawList)) return;
    const remoteTorrents = mapRemoteTorrentList(rawList);
    lastRemoteTorrents = remoteTorrents;
    if (remoteTorrents.length === 0) return;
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
          autoEnableWebUi: true,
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
    let freedSlot = false;
    for (const rt of remoteTorrents) {
      if (!rt.hash) continue;
      const existingIdx = tasks.findIndex((t) => isTaskMatchingRemoteTorrent(t, rt));

      if (existingIdx !== -1) {
        const prev = tasks[existingIdx];
        if (prev.status === 'cancelled') continue;
        const nextFileName = rt.name || prev.fileName;
        const nextSpeed = rt.status === 'downloading' ? rt.speedBytesPerSec : 0;
        const nextUploadSpeed =
          rt.stateRaw === 'pausedUP' ||
          rt.stateRaw === 'stoppedUP' ||
          rt.status === 'paused' ||
          rt.status === 'failed' ||
          rt.status === 'cancelled'
            ? 0
            : Number(rt.uploadSpeedBytesPerSec) || 0;
        const nextEta =
          rt.status === 'downloading' ? rt.etaSeconds : rt.status === 'completed' ? 0 : null;
        const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
        const sanitizedRemotePath =
          rt.savePath && isSafeTaskStoragePath(rt.savePath, activeDownloadFolder, true)
            ? path.resolve(rt.savePath)
            : '';
        const nextSavePath = sanitizedRemotePath || prev.savePath;
        const nextError = rt.status === 'failed' ? `qBittorrent status: ${rt.stateRaw}` : null;

        const hasDiff =
          prev.fileName !== nextFileName ||
          prev.torrentHash !== rt.hash ||
          prev.status !== rt.status ||
          prev.progress !== rt.progress ||
          prev.downloadedBytes !== rt.downloadedBytes ||
          prev.totalBytes !== rt.totalBytes ||
          prev.speedBytesPerSec !== nextSpeed ||
          (prev.uploadSpeedBytesPerSec || 0) !== nextUploadSpeed ||
          prev.etaSeconds !== nextEta ||
          (prev.torrentPeers ?? null) !== rt.peers ||
          (prev.torrentSeeds ?? null) !== rt.seeds ||
          (prev.torrentRatio ?? null) !== rt.ratio ||
          prev.torrentStateRaw !== rt.stateRaw ||
          prev.savePath !== nextSavePath ||
          prev.qbitSubmitted !== true ||
          (prev.error || null) !== nextError;

        if (!hasDiff) {
          continue;
        }

        if (
          (prev.status === 'downloading' || prev.status === 'resolving') &&
          rt.status !== 'downloading' &&
          rt.status !== 'resolving'
        ) {
          freedSlot = true;
        }

        const nowTs = Date.now();
        const durationFields = applyActiveDurationAccounting(prev, { status: rt.status }, nowTs);
        const nextTask = {
          ...prev,
          fileName: nextFileName,
          torrentHash: rt.hash,
          status: rt.status,
          progress: rt.progress,
          downloadedBytes: rt.downloadedBytes,
          totalBytes: rt.totalBytes,
          speedBytesPerSec: nextSpeed,
          uploadSpeedBytesPerSec: nextUploadSpeed,
          etaSeconds: nextEta,
          torrentPeers: rt.peers,
          torrentPeersTotal: rt.peersTotal,
          torrentSeeds: rt.seeds,
          torrentSeedsTotal: rt.seedsTotal,
          torrentRatio: rt.ratio,
          torrentStateRaw: rt.stateRaw,
          savePath: nextSavePath,
          canPauseResume: true,
          qbitSubmitted: true,
          qbitNeedsResume: false,
          completedAt: rt.status === 'completed' ? prev.completedAt || nowTs : null,
          error: nextError,
          ...durationFields,
          updatedAt: nowTs,
        };
        tasks[existingIdx] = nextTask;
        if (VALID_HISTORY_STATUSES.has(rt.status) && prev.status !== rt.status) {
          recordTerminalTaskToHistory(nextTask, true);
        }
        changed = true;
      }
    }

    if (changed) {
      emitSnapshot(false, false);
    }
    if (freedSlot) {
      schedulePendingDownloads();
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

      // If not installed, run only a light port check without spamming process detection
      if (
        torrentConnectionState === 'not_installed' ||
        (torrentConnectionState === 'webui_disabled' && !qbitLifecyclePrefs.autoStartQbit)
      ) {
        const portOpen = await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 350);
        if (!portOpen) {
          lastAutoRecoveryFailedAt = Date.now();
          return;
        }
      }

      await ensureQbitConnected({
        trigger: 'poll',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
        autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
      });
      return;
    }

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
      const remoteTorrents = mapRemoteTorrentList(rawList);
      const wasConnected = torrentConnected;
      lastRemoteTorrents = remoteTorrents;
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
      resubmitPendingQbitTasks(remoteTorrents);
      schedulePendingDownloads();
      rescheduleTorrentPollerIfNeeded();
    } catch (err) {
      lastRemoteTorrents = [];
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
            autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
          });
        }
      }

      rescheduleTorrentPollerIfNeeded();
    }
  }

  function isTorrentAlreadyRemote(task, remoteTorrents) {
    if (!Array.isArray(remoteTorrents) || remoteTorrents.length === 0) return false;
    const localHash = (task.torrentHash || extractMagnetInfoHash(task.url) || '').toUpperCase();
    const localName = normalizeTorrentCompareName(task.fileName || task.title);
    return remoteTorrents.some((rt) => {
      if (
        localHash &&
        (localHash === rt.hash ||
          (rt.infohashV1 && localHash === rt.infohashV1) ||
          (rt.infohashV2 && (localHash === rt.infohashV2 || localHash === rt.infohashV2.slice(0, 40))))
      ) {
        return true;
      }
      if (localName && normalizeTorrentCompareName(rt.name) === localName) {
        return true;
      }
      return false;
    });
  }

  function resubmitSingleQbitTask(task) {
    if (!task || activeQbitSubmissions.has(task.id) || isShuttingDown) return Promise.resolve();
    if (
      task.url &&
      path.isAbsolute(String(task.url)) &&
      fsImpl.existsSync(task.url) &&
      /\.torrent$/i.test(task.url)
    ) {
      try {
        const buf = readLocalTorrentFileSafe(task.url);
        return launchQbitTask(task.id, buf, path.basename(task.url));
      } catch {
        // fall through
      }
    }
    return launchQbitTask(task.id);
  }

  function resubmitPendingQbitTasks(remoteTorrents = []) {
    if (!torrentConnected || !torrentConfig.enabled || isShuttingDown) return;
    let queuedForResubmit = false;
    for (const t of tasks.slice()) {
      if (
        t.source !== 'qbittorrent' ||
        !t.autoResumeOnReconnect ||
        t.pausedByUser ||
        t.status === 'cancelled' ||
        t.status === 'completed'
      ) {
        continue;
      }
      if (t.status !== 'queued' && t.status !== 'failed') continue;
      if (isTorrentAlreadyRemote(t, remoteTorrents)) {
        patchTask(t.id, { autoResumeOnReconnect: false, autoResumePending: false, qbitSubmitted: true }, false);
        continue;
      }
      if (t.status !== 'queued') {
        patchTask(
          t.id,
          {
            status: 'queued',
            queuedAt: t.queuedAt || t.createdAt || Date.now(),
          },
          false
        );
      }
      queuedForResubmit = true;
    }
    if (queuedForResubmit) {
      schedulePendingDownloads();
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

  function onWindowCreated() {
    if (pausedTorrentPollingByHide && torrentConfig.enabled && !isShuttingDown && !isWindowHiddenOrMinimized()) {
      pausedTorrentPollingByHide = false;
      syncTorrentPoller(true);
    }
    if (!isShuttingDown) {
      emitSnapshot(true, false);
    }
  }

  function onWindowShown() {
    if (pausedTorrentPollingByHide && torrentConfig.enabled && !isShuttingDown) {
      pausedTorrentPollingByHide = false;
      syncTorrentPoller(true);
    }
    if (
      torrentConfig.enabled &&
      !torrentConnected &&
      !isShuttingDown &&
      !userRequestedQuit &&
      qbitLifecyclePrefs.autoReconnect &&
      torrentConnectionState !== 'auth_required' &&
      (torrentConnectionState !== 'webui_disabled' || qbitLifecyclePrefs.autoStartQbit) &&
      torrentConnectionState !== 'not_installed' &&
      !activeConnectPromise
    ) {
      if (lastAutoRecoveryFailedAt === 0 || Date.now() - lastAutoRecoveryFailedAt >= 3000) {
        lastAutoRecoveryFailedAt = 0;
        void ensureQbitConnected({
          trigger: 'window_shown',
          allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
          autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
        });
      }
    }
    if (windowHiddenSuppressedPending || torrentConfig.enabled) {
      windowHiddenSuppressedPending = false;
      emitSnapshot(true, false);
    }
  }

  async function ensureTorrentConnectedIfNeeded() {
    if (isShuttingDown) return getSnapshot();
    if (!hasExplicitSavedTorrentConfig && !torrentConfig.enabled) {
      const iniInfo = inspectLocalQbitIni();
      if (iniInfo.configFound && iniInfo.webUiEnabled && !iniInfo.httpsEnabled) {
        torrentConfig = {
          ...torrentConfig,
          enabled: true,
          host: '127.0.0.1',
          port: iniInfo.port || 8080,
          username: iniInfo.username || 'admin',
        };
        syncTorrentPoller(false);
      } else if (qbitLifecyclePrefs.autoStartQbit !== false) {
        const installInfo = await qbitLifecycle.detectInstalledQbitPaths({
          platform: runtimePlatform,
          fsModule: fsImpl,
          osModule: osImpl,
          env: envImpl,
          execFilePromise: execFilePromiseLocal,
          includeVersion: false,
        });
        if (!isShuttingDown && !hasExplicitSavedTorrentConfig && !torrentConfig.enabled && installInfo.installed) {
          torrentConfig = {
            ...torrentConfig,
            enabled: true,
            host: '127.0.0.1',
            port: iniInfo.configFound && iniInfo.port ? iniInfo.port : torrentConfig.port || 8080,
            username: iniInfo.configFound && iniInfo.username ? iniInfo.username : torrentConfig.username || 'admin',
          };
          writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
          syncTorrentPoller(false);
        }
      }
    }
    if (
      torrentConfig.enabled &&
      !torrentConnected &&
      !userRequestedQuit &&
      torrentConnectionState !== 'auth_required' &&
      qbitLifecyclePrefs.autoReconnect !== false
    ) {
      lastAutoRecoveryFailedAt = 0;
      await ensureQbitConnected({
        trigger: 'downloads_view',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
        autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
      });
    }
    return getSnapshot();
  }

  function getRuntimeStats() {
    const { downloadLimits } = getDownloadSettings();
    const queueStats = computeQueueStats(downloadLimits);
    const aria2State = aria2Manager && typeof aria2Manager.getState === 'function' ? aria2Manager.getState() : null;
    return {
      taskCount: tasks.length,
      activeHttpCount: activeHttpControllers.size,
      activeAria2Count: activeAria2Tasks.size,
      activeMegaCount: activeMegaStreams.size,
      activeElectronCount: activeElectronItems.size,
      downloadLimits,
      queueStats,
      aria2RpcReady: Boolean(aria2State?.rpcReady),
      torrentEnabled: Boolean(torrentConfig.enabled),
      torrentConnected: Boolean(torrentConnected),
      torrentPollerActive: Boolean(torrentPollTimer),
      torrentPollIntervalMs: torrentPollTimer ? currentTorrentPollMs : null,
      pausedTorrentPollingByHide,
      throttleMs: perfConfig.throttleMs,
      adaptiveTorrentPolling: perfConfig.adaptiveTorrentPolling,
    };
  }

  function readLocalTorrentFileSafe(filePath) {
    assertNotSymlinkIfExists(filePath, fsImpl);
    const st = fsImpl.statSync(filePath);
    if (!st.isFile()) {
      throw new Error('Selected .torrent path is not a regular file.');
    }
    if (st.size <= 0 || st.size > MAX_TORRENT_FILE_BYTES) {
      throw new Error('.torrent file exceeds maximum allowed size (16 MB).');
    }
    return fsImpl.readFileSync(filePath);
  }

  async function fetchRemoteTorrentBufferSafe(torrentUrl) {
    if (!isSafeRemoteDownloadUrl(torrentUrl)) {
      throw new Error('Blocked unsafe .torrent download URL.');
    }
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort('timeout'), 15000);
    try {
      const { response } = await fetchWithSafeRedirects(torrentUrl, {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'application/x-bittorrent,application/octet-stream,*/*;q=0.8',
        },
        signal: timeoutController.signal,
      });
      if (!response || !response.ok) {
        return null;
      }
      const declaredLen = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_TORRENT_FILE_BYTES) {
        throw new Error('Remote .torrent file exceeds maximum allowed size (16 MB).');
      }
      if (!response.body || typeof response.body.getReader !== 'function') {
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.length > MAX_TORRENT_FILE_BYTES) {
          throw new Error('Remote .torrent file exceeds maximum allowed size (16 MB).');
        }
        return buf;
      }
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_TORRENT_FILE_BYTES) {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            throw new Error('Remote .torrent file exceeds maximum allowed size (16 MB).');
          }
          chunks.push(Buffer.from(value));
        }
      }
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timer);
    }
  }

  async function launchQbitTask(taskId, torrentFileBuffer = null, originalFilename = '') {
    const task = findTask(taskId);
    if (!task || activeQbitSubmissions.has(taskId) || isShuttingDown) return;
    activeQbitSubmissions.add(taskId);

    try {
      if (!torrentConfig.enabled && !hasExplicitSavedTorrentConfig) {
        const iniInfo = inspectLocalQbitIni();
        if (iniInfo.configFound && iniInfo.webUiEnabled && !iniInfo.httpsEnabled) {
          torrentConfig = {
            ...torrentConfig,
            enabled: true,
            host: '127.0.0.1',
            port: iniInfo.port || 8080,
            username: iniInfo.username || 'admin',
          };
          syncTorrentPoller(false);
        } else if (qbitLifecyclePrefs.autoStartQbit !== false) {
          const installInfo = await qbitLifecycle.detectInstalledQbitPaths({
            platform: runtimePlatform,
            fsModule: fsImpl,
            osModule: osImpl,
            env: envImpl,
            execFilePromise: execFilePromiseLocal,
            includeVersion: false,
          });
          if (installInfo.installed && !hasExplicitSavedTorrentConfig && !isShuttingDown) {
            torrentConfig = {
              ...torrentConfig,
              enabled: true,
              host: '127.0.0.1',
              port: iniInfo.configFound && iniInfo.port ? iniInfo.port : torrentConfig.port || 8080,
              username: iniInfo.configFound && iniInfo.username ? iniInfo.username : torrentConfig.username || 'admin',
            };
            writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
            syncTorrentPoller(false);
          }
        }
      }

      let effectiveTorrentBuffer = torrentFileBuffer;
      let effectiveFilename = originalFilename;
      let infoHash =
        task.torrentHash || (task.url ? extractMagnetInfoHash(task.url) : '');
      let displayName =
        (task.fileName && task.fileName !== 'download.bin' ? task.fileName : '') ||
        extractMagnetDisplayName(task.url) ||
        task.title;
      const { downloadFolder } = getDownloadSettings();

      if (torrentConfig.enabled) {
        if (!torrentConnected) {
          await ensureQbitConnected({
            trigger: 'download',
            allowAutoStart: true,
            autoEnableWebUi: true,
            ignoreUserQuit: true,
          });
        }

        if (!effectiveTorrentBuffer && task.url && /^https?:\/\//i.test(task.url)) {
          try {
            const fetchedBuf = await fetchRemoteTorrentBufferSafe(task.url);
            if (fetchedBuf && fetchedBuf.length > 4 && fetchedBuf[0] === 0x64) {
              const parsedMeta = parseTorrentBufferMetadata(fetchedBuf, displayName || 'download.torrent');
              if (parsedMeta.infoHash || parsedMeta.name) {
                effectiveTorrentBuffer = fetchedBuf;
                effectiveFilename = sanitizeFileName(
                  parsedMeta.name ? `${parsedMeta.name}.torrent` : 'download.torrent'
                );
                if (parsedMeta.infoHash) infoHash = parsedMeta.infoHash;
                if (parsedMeta.name) displayName = parsedMeta.name;
              }
            }
          } catch (err) {
            if (err instanceof Error && err.message.startsWith('Blocked ')) {
              patchTask(
                taskId,
                {
                  status: 'failed',
                  progress: 0,
                  completedAt: null,
                  canPauseResume: false,
                  autoResumeOnReconnect: false,
                  error: err.message,
                },
                true
              );
              return;
            }
            // Non-bencode HTTP links fall back cleanly to qBittorrent's `urls` handler
          }
        }

        try {
          let multipart;
          if (effectiveTorrentBuffer) {
            multipart = buildMultipartFormBody(
              { savepath: downloadFolder },
              [
                {
                  field: 'torrents',
                  filename: sanitizeFileName(effectiveFilename || `${displayName}.torrent`),
                  buffer: effectiveTorrentBuffer,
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

          pendingTorrentBuffers.delete(taskId);
          patchTask(
            taskId,
            {
              fileName: displayName || task.fileName,
              torrentHash: infoHash || task.torrentHash,
              status: 'resolving',
              progress: 0,
              completedAt: null,
              canPauseResume: true,
              qbitSubmitted: true,
              qbitNeedsResume: false,
              autoResumeOnReconnect: false,
              autoResumePending: false,
              error: null,
            },
            true
          );
          void pollTorrentWebUiOnce();
          setTimeout(() => {
            void pollTorrentWebUiOnce();
          }, 350);
          setTimeout(() => {
            void pollTorrentWebUiOnce();
          }, 1100);
          return;
        } catch (err) {
          const isTransientDisconnect =
            isConnectionRefusedError(err) &&
            qbitLifecyclePrefs.autoReconnect !== false &&
            !userRequestedQuit &&
            torrentConnectionState !== 'not_installed' &&
            torrentConnectionState !== 'webui_disabled' &&
            torrentConnectionState !== 'auth_required' &&
            torrentConnectionDetail.reasonCode !== 'https_enabled';

          if (isTransientDisconnect) {
            patchTask(
              taskId,
              {
                fileName: displayName || task.fileName,
                torrentHash: infoHash || task.torrentHash,
                status: 'queued',
                canPauseResume: true,
                autoResumeOnReconnect: true,
                error: 'qBittorrent is temporarily unreachable — queued to submit automatically when reconnected.',
              },
              true
            );
            return;
          }

          // For local .torrent upload when WebUI fails, surface actionable error instead of opening empty URL
          if (effectiveTorrentBuffer || !task.url) {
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
          // Fallback to OS handler when qBittorrent is not installed or WebUI disabled
        }
      }

      if (task.url) {
        const safeExternal = validateDownloadUrl(task.url);
        if (safeExternal && shellImpl && typeof shellImpl.openExternal === 'function') {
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
          qbitSubmitted: true,
          error: torrentConfig.enabled
            ? 'Opened via external torrent app — live progress requires a connected qBittorrent Web UI.'
            : 'Sent to external torrent app — enable qBittorrent Web UI in Settings for live progress sync.',
          completedAt: null,
        },
        true
      );
    } finally {
      activeQbitSubmissions.delete(taskId);
    }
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
    const buf = readLocalTorrentFileSafe(filePath);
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

    task.queuedAt = Date.now();
    task.queueSeq = ++nextQueueSeq;
    tasks.unshift(task);
    emitSnapshot(true);

    if (torrentConfig.enabled || !hasExplicitSavedTorrentConfig) {
      pendingTorrentBuffers.set(taskId, { buffer: buf, filename: baseName });
      schedulePendingDownloads();
    } else {
      await shellImpl.openPath(filePath);
      patchTask(
        taskId,
        {
          status: 'queued',
          progress: 0,
          canPauseResume: false,
          qbitSubmitted: true,
          completedAt: null,
          error: 'Opened with system torrent app — enable qBittorrent Web UI in Settings for live progress sync.',
        },
        true
      );
    }

    return findTask(taskId) || task;
  }

  async function dispatchScheduledTask(taskId) {
    const task = findTask(taskId);
    if (!task || task.status === 'cancelled' || task.status === 'completed' || task.pausedByUser || isShuttingDown) {
      pendingSlotDispatches.delete(taskId);
      return;
    }

    try {
      const electronItem = activeElectronItems.get(taskId);
      if (electronItem && typeof electronItem.canResume === 'function' && electronItem.canResume()) {
        electronItem.resume();
        patchTask(taskId, { status: 'downloading', error: null, pausedByUser: false }, true);
        pendingSlotDispatches.delete(taskId);
        return;
      }

      if ((task.source === 'browser' || task.electronResumeMeta?.eTag) && tryResumeBrowserInterruptedViaSession(task)) {
        pendingSlotDispatches.delete(taskId);
        return;
      }

      if (task.source === 'qbittorrent') {
        const latestQbit = findTask(taskId) || task;
        if (latestQbit.qbitNeedsResume && latestQbit.torrentHash && torrentConfig.enabled) {
          try {
            const existing = await callQbitApi(
              torrentConfig,
              `/api/v2/torrents/info?hashes=${encodeURIComponent(latestQbit.torrentHash.toLowerCase())}`
            );
            if (Array.isArray(existing) && existing.length > 0) {
              await callQbitPauseOrResume(torrentConfig, 'resume', latestQbit.torrentHash.toLowerCase());
              patchTask(
                taskId,
                {
                  status: 'downloading',
                  canPauseResume: true,
                  qbitSubmitted: true,
                  qbitNeedsResume: false,
                  error: null,
                },
                true
              );
              void pollTorrentWebUiOnce();
              return;
            }
          } catch {
            // Fall through to launchQbitTask if resume query fails
          }
        }
        const pendingFile = pendingTorrentBuffers.get(taskId);
        if (pendingFile) {
          await launchQbitTask(taskId, pendingFile.buffer, pendingFile.filename);
        } else {
          await resubmitSingleQbitTask(latestQbit);
        }
        return;
      }

      if (task.source === 'mega') {
        if (activeMegaCleanupPromises.has(taskId)) {
          await activeMegaCleanupPromises.get(taskId);
        }
        const afterMegaWait = findTask(taskId);
        if (!afterMegaWait || afterMegaWait.pausedByUser || afterMegaWait.status === 'cancelled' || isShuttingDown) {
          return;
        }
        if (!activeMegaStreams.has(taskId)) {
          await runMegaTask(taskId);
        }
        return;
      }

      if (task.source === 'ftp' || task.engine === 'aria2') {
        await runAria2Task(taskId);
        return;
      }

      if (activeHttpCleanupPromises.has(taskId)) {
        await activeHttpCleanupPromises.get(taskId);
      }
      const afterHttpWait = findTask(taskId);
      if (!afterHttpWait || afterHttpWait.pausedByUser || afterHttpWait.status === 'cancelled' || isShuttingDown) {
        return;
      }
      if (!activeHttpControllers.has(taskId)) {
        await runHttpStreamTask(taskId);
      }
    } finally {
      pendingSlotDispatches.delete(taskId);
      schedulePendingDownloads();
    }
  }

  function schedulePendingDownloads() {
    if (isShuttingDown) return;
    if (isSchedulingPending) {
      schedulePendingRequested = true;
      return;
    }

    isSchedulingPending = true;
    try {
      do {
        schedulePendingRequested = false;
        const limits = getDownloadLimits();
        const stats = computeQueueStats(limits);
        let activeTotal = stats.activeTotal;
        const activeByBucket = { ...stats.activeByBucket };
        const effectiveLimits = stats.effectiveLimits;
        const toDispatchIds = [];

        while (activeTotal < limits.maxGlobalConcurrent) {
          const candidatesByBucket = {};
          const eligibleBuckets = [];

          for (const bucket of DOWNLOAD_BUCKET_ORDER) {
            if (activeByBucket[bucket] >= effectiveLimits[bucket]) continue;
            let earliest = null;
            let earliestOrder = Number.POSITIVE_INFINITY;
            for (const t of tasks) {
              if (!t || t.status !== 'queued') continue;
              if (t.pausedByUser) continue;
              if (transientRetryTimers.has(t.id)) continue;
              if (t.autoResumePending) continue;
              if (isTaskHoldingSlot(t)) continue;
              if (getTaskLimitBucket(t) !== bucket) continue;
              if (t.source === 'qbittorrent') {
                if (t.qbitSubmitted && !t.autoResumeOnReconnect && !t.qbitNeedsResume) continue;
                if (torrentConfig.enabled && !torrentConnected && t.autoResumeOnReconnect) continue;
                if (userRequestedQuit) continue;
              }
              const orderTime = Number(t.queuedAt ?? t.createdAt ?? 0);
              const orderSeq = Number(t.queueSeq ?? 0);
              if (
                !earliest ||
                orderTime < earliestOrder.time ||
                (orderTime === earliestOrder.time && orderSeq < earliestOrder.seq)
              ) {
                earliest = t;
                earliestOrder = { time: orderTime, seq: orderSeq };
              }
            }
            if (earliest) {
              candidatesByBucket[bucket] = earliest;
              eligibleBuckets.push(bucket);
            }
          }

          if (eligibleBuckets.length === 0) break;

          // Anti-starvation across buckets with FIFO within each bucket:
          // Pick the eligible bucket with the smallest last-dispatch sequence;
          // break ties (e.g. cold batch) by earliest queued timestamp + monotonic seq.
          eligibleBuckets.sort((a, b) => {
            const seqDiff = (bucketLastDispatchSeq[a] || 0) - (bucketLastDispatchSeq[b] || 0);
            if (seqDiff !== 0) return seqDiff;
            const timeA = Number(candidatesByBucket[a].queuedAt ?? candidatesByBucket[a].createdAt ?? 0);
            const timeB = Number(candidatesByBucket[b].queuedAt ?? candidatesByBucket[b].createdAt ?? 0);
            if (timeA !== timeB) return timeA - timeB;
            return Number(candidatesByBucket[a].queueSeq ?? 0) - Number(candidatesByBucket[b].queueSeq ?? 0);
          });

          const chosenBucket = eligibleBuckets[0];
          const chosenTask = candidatesByBucket[chosenBucket];
          const taskIdx = tasks.findIndex((item) => item.id === chosenTask.id);
          if (taskIdx === -1) break;

          schedulerDispatchSeq += 1;
          bucketLastDispatchSeq[chosenBucket] = schedulerDispatchSeq;
          pendingSlotDispatches.add(chosenTask.id);
          const durationFields = applyActiveDurationAccounting(
            tasks[taskIdx],
            { status: 'resolving' },
            Date.now()
          );
          tasks[taskIdx] = {
            ...tasks[taskIdx],
            status: 'resolving',
            pausedByUser: false,
            autoResumePending: false,
            interruptedByShutdown: false,
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: null,
            error: null,
            ...durationFields,
            updatedAt: Date.now(),
          };
          activeTotal += 1;
          activeByBucket[chosenBucket] += 1;
          toDispatchIds.push(chosenTask.id);
        }

        if (toDispatchIds.length > 0) {
          emitSnapshot(true, false);
          for (const dispatchId of toDispatchIds) {
            void dispatchScheduledTask(dispatchId);
          }
        }
      } while (schedulePendingRequested && !isShuttingDown);
    } finally {
      isSchedulingPending = false;
    }
  }

  function enqueueTaskForScheduling(taskId, options = {}) {
    const idx = tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return null;
    const prev = tasks[idx];
    tasks[idx] = {
      ...prev,
      status: 'queued',
      pausedByUser: false,
      autoResumePending: false,
      interruptedByShutdown: false,
      speedBytesPerSec: 0,
      uploadSpeedBytesPerSec: 0,
      etaSeconds: null,
      queuedAt: options.preserveQueueOrder && prev.queuedAt ? prev.queuedAt : Date.now(),
      queueSeq:
        options.preserveQueueOrder && typeof prev.queueSeq === 'number'
          ? prev.queueSeq
          : ++nextQueueSeq,
      retryCount: options.isAutoRetry ? prev.retryCount : 0,
      qbitNeedsResume:
        typeof options.qbitNeedsResume === 'boolean' ? options.qbitNeedsResume : prev.qbitNeedsResume,
      error: options.preserveError ? prev.error : null,
      updatedAt: Date.now(),
    };
    emitSnapshot(true, false);
    schedulePendingDownloads();
    return findTask(taskId);
  }

  async function startDownload(payload) {
    const cleanUrl = validateDownloadUrl(payload?.url);
    if (!cleanUrl) {
      throw new Error('Only valid http://, https://, ftp://, or magnet:? links are supported.');
    }

    const { downloadFolder } = getDownloadSettings();
    const source = detectSourceFromUrl(cleanUrl, payload?.channelGroup);
    const initialEngine =
      source === 'qbittorrent'
        ? 'qbittorrent'
        : source === 'mega'
        ? 'mega'
        : source === 'ftp'
        ? 'aria2'
        : 'primary';
    const magnetHash = source === 'qbittorrent' ? extractMagnetInfoHash(cleanUrl) : '';
    const requestedTitle = String(payload?.title || '').trim();

    // Always prefer resuming an existing incomplete download / preserved .part file rather than creating a new 0% duplicate
    const existingTask = tasks.find((t) => {
      if (t.status === 'completed') return false;
      if (source === 'qbittorrent' && t.source === 'qbittorrent') {
        if (magnetHash && t.torrentHash && t.torrentHash.toUpperCase() === magnetHash.toUpperCase()) {
          return true;
        }
        return t.url === cleanUrl && (!requestedTitle || !t.title || t.title.toLowerCase() === requestedTitle.toLowerCase());
      }
      if (t.url !== cleanUrl && t.resolvedUrl !== cleanUrl) return false;
      if (!t.savePath || !isPathInsideDir(t.savePath, downloadFolder)) return false;
      const sameTitleOrUnspecified =
        !requestedTitle ||
        !t.title ||
        t.title.toLowerCase() === requestedTitle.toLowerCase() ||
        t.resolvedUrl === cleanUrl;
      if (!sameTitleOrUnspecified) return false;
      const partExists = fsImpl.existsSync(`${path.resolve(t.savePath)}.part`);
      return (
        partExists ||
        Number(t.downloadedBytes || 0) > 0 ||
        t.status === 'downloading' ||
        t.status === 'resolving' ||
        t.status === 'queued'
      );
    });

    if (existingTask) {
      if (
        existingTask.status === 'downloading' ||
        existingTask.status === 'resolving' ||
        existingTask.status === 'queued'
      ) {
        return existingTask;
      }
      if (existingTask.status === 'cancelled') {
        patchTask(existingTask.id, { status: 'paused', pausedByUser: false, error: null }, false);
      }
      await resumeDownload(existingTask.id);
      return findTask(existingTask.id) || existingTask;
    }
    const title = String(payload?.title || '').trim() || 'SecretArea Download';
    const mediaFirePathMatch =
      source === 'mediafire'
        ? cleanUrl.match(/mediafire\.com\/(?:file|file_premium)\/[^/?#]+\/([^/?#]+?)(?:\/file)?(?:[?#]|$)/i)
        : null;
    const rawInitialCandidate = mediaFirePathMatch?.[1] || cleanUrl.split('/').pop() || title;
    const initialName =
      source === 'qbittorrent'
        ? extractMagnetDisplayName(cleanUrl) || `${sanitizeFileName(title)}.torrent`
        : sanitizeFileName(rawInitialCandidate, `${sanitizeFileName(title)}.bin`);

    const taskId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const task = {
      id: taskId,
      title,
      fileName: initialName,
      url: cleanUrl,
      source,
      engine: initialEngine,
      channelGroup: String(payload?.channelGroup || (source === 'ftp' ? 'FTP Transfer' : 'Direct Link')),
      coverImage: sanitizeCoverImageUrl(payload?.coverImage),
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
      error: null,
      createdAt: Date.now(),
      queuedAt: Date.now(),
      queueSeq: ++nextQueueSeq,
      updatedAt: Date.now(),
      completedAt: null,
    };

    tasks.unshift(task);
    emitSnapshot(true);
    schedulePendingDownloads();

    return findTask(taskId) || task;
  }

  async function pauseDownload(id) {
    const task = findTask(id);
    if (!task) return getSnapshot();
    clearTransientRetryTimer(id);
    pendingSlotDispatches.delete(id);

    if (task.source === 'qbittorrent' && task.torrentHash && torrentConfig.enabled) {
      try {
        await callQbitPauseOrResume(torrentConfig, 'pause', task.torrentHash.toLowerCase());
        patchTask(
          id,
          {
            status: 'paused',
            speedBytesPerSec: 0,
            uploadSpeedBytesPerSec: 0,
            etaSeconds: null,
            pausedByUser: true,
            autoResumePending: false,
            autoResumeOnReconnect: false,
            interruptedByShutdown: false,
            qbitNeedsResume: false,
            retryCount: 0,
          },
          true
        );
        void pollTorrentWebUiOnce();
        schedulePendingDownloads();
      } catch (err) {
        const diagnosed = diagnoseQbitError(err, torrentConfig);
        patchTask(id, { error: diagnosed.message }, true);
      }
      return getSnapshot();
    }

    const electronItem = activeElectronItems.get(id);
    if (electronItem) {
      electronItem.pause();
      patchTask(
        id,
        {
          status: 'paused',
          speedBytesPerSec: 0,
          etaSeconds: null,
          pausedByUser: true,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          retryCount: 0,
        },
        true
      );
      schedulePendingDownloads();
      return getSnapshot();
    }

    const megaEntry = activeMegaStreams.get(id);
    if (megaEntry) {
      megaEntry.stop('paused');
      if (activeMegaCleanupPromises.has(id)) {
        await activeMegaCleanupPromises.get(id);
      }
      activeMegaStreams.delete(id);
      const { downloadFolder } = getDownloadSettings();
      const diskBytes = task.savePath ? getDiskPartSizeSync(task.savePath, downloadFolder) : null;
      const nextBytes = diskBytes !== null ? diskBytes : task.downloadedBytes;
      const total = Number(task.totalBytes || 0);
      patchTask(
        id,
        {
          status: 'paused',
          downloadedBytes: nextBytes,
          progress: total > 0 ? Math.min(99.9, Number(((nextBytes / total) * 100).toFixed(1))) : task.progress,
          speedBytesPerSec: 0,
          etaSeconds: null,
          pausedByUser: true,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          retryCount: 0,
        },
        true
      );
      schedulePendingDownloads();
      return getSnapshot();
    }

    const controller = activeHttpControllers.get(id);
    if (controller) {
      controller.abort('paused');
      activeHttpControllers.delete(id);
      if (activeHttpCleanupPromises.has(id)) {
        await activeHttpCleanupPromises.get(id);
      }
      const { downloadFolder } = getDownloadSettings();
      const diskBytes = task.savePath ? getDiskPartSizeSync(task.savePath, downloadFolder) : null;
      const nextBytes = diskBytes !== null ? diskBytes : task.downloadedBytes;
      const total = Number(task.totalBytes || 0);
      patchTask(
        id,
        {
          status: 'paused',
          downloadedBytes: nextBytes,
          progress: total > 0 ? Math.min(99.9, Number(((nextBytes / total) * 100).toFixed(1))) : task.progress,
          speedBytesPerSec: 0,
          etaSeconds: null,
          pausedByUser: true,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          retryCount: 0,
        },
        true
      );
      schedulePendingDownloads();
      return getSnapshot();
    }

    const aria2Entry = activeAria2Tasks.get(id);
    if (aria2Entry || (task.engine === 'aria2' && task.aria2Gid)) {
      const gid = aria2Entry?.gid || task.aria2Gid;
      activeAria2Tasks.delete(id);
      syncAria2Poller();
      if (gid && aria2Manager && typeof aria2Manager.pauseGid === 'function') {
        try {
          await aria2Manager.pauseGid(gid);
        } catch {
          // ignore if already paused/stopped
        }
      }
      const { downloadFolder } = getDownloadSettings();
      const diskBytes = task.savePath ? getDiskPartSizeSync(task.savePath, downloadFolder) : null;
      const nextBytes = diskBytes !== null ? diskBytes : task.downloadedBytes;
      const total = Number(task.totalBytes || 0);
      patchTask(
        id,
        {
          status: 'paused',
          downloadedBytes: nextBytes,
          progress: total > 0 ? Math.min(99.9, Number(((nextBytes / total) * 100).toFixed(1))) : task.progress,
          speedBytesPerSec: 0,
          etaSeconds: null,
          pausedByUser: true,
          autoResumePending: false,
          autoResumeOnReconnect: false,
          interruptedByShutdown: false,
          retryCount: 0,
        },
        true
      );
      schedulePendingDownloads();
      return getSnapshot();
    }

    patchTask(
      id,
      {
        status: 'paused',
        speedBytesPerSec: 0,
        etaSeconds: null,
        pausedByUser: true,
        autoResumePending: false,
        autoResumeOnReconnect: false,
        interruptedByShutdown: false,
        retryCount: 0,
      },
      true
    );
    schedulePendingDownloads();
    return getSnapshot();
  }

  function tryResumeBrowserInterruptedViaSession(task) {
    if (!task || !task.electronResumeMeta?.eTag || !task.savePath) return false;
    const { downloadFolder } = getDownloadSettings();
    if (!isPathInsideDir(task.savePath, downloadFolder)) return false;
    const resolvedSavePath = path.resolve(task.savePath);
    const partPath = `${resolvedSavePath}.part`;
    const sess =
      (sessionImpl && typeof sessionImpl.fromPartition === 'function'
        ? sessionImpl.fromPartition(DOWNLOAD_BROWSER_PARTITION, { cache: false })
        : null) || sessionImpl?.defaultSession;
    if (!sess || typeof sess.createInterruptedDownload !== 'function') {
      return false;
    }
    const chain = task.electronResumeMeta.urlChain;
    if (!Array.isArray(chain) || chain.length === 0 || !chain.every((u) => isSafeRemoteDownloadUrl(u))) {
      return false;
    }

    let offset = 0;
    try {
      if (fsImpl.existsSync(partPath) && !fsImpl.existsSync(resolvedSavePath)) {
        assertNotSymlinkIfExists(partPath, fsImpl);
        const st = fsImpl.statSync(partPath);
        if (st.size > 0) {
          fsImpl.renameSync(partPath, resolvedSavePath);
          offset = st.size;
        }
      } else if (fsImpl.existsSync(resolvedSavePath)) {
        assertNotSymlinkIfExists(resolvedSavePath, fsImpl);
        offset = fsImpl.statSync(resolvedSavePath).size;
      }
    } catch {
      return false;
    }
    if (offset <= 0) return false;

    try {
      registerWillDownloadForSession(sess);
      pendingInterruptedBrowserResumes.set(resolvedSavePath, task.id);
      sess.createInterruptedDownload({
        path: resolvedSavePath,
        urlChain: chain,
        mimeType: task.electronResumeMeta.mimeType || 'application/octet-stream',
        offset,
        length: Number(task.totalBytes || 0),
        lastModified: task.electronResumeMeta.lastModified || '',
        eTag: task.electronResumeMeta.eTag,
        startTime: task.electronResumeMeta.startTime || Math.floor((task.createdAt || Date.now()) / 1000),
      });
      return true;
    } catch {
      pendingInterruptedBrowserResumes.delete(resolvedSavePath);
      try {
        if (fsImpl.existsSync(resolvedSavePath) && !fsImpl.existsSync(partPath)) {
          fsImpl.renameSync(resolvedSavePath, partPath);
        }
      } catch {
        // ignore rollback rename failure
      }
      return false;
    }
  }

  async function resumeDownload(id, options = {}) {
    const task = findTask(id);
    if (!task) return getSnapshot();
    if (task.status === 'cancelled' || task.status === 'completed' || isShuttingDown) {
      return getSnapshot();
    }

    clearTransientRetryTimer(id);

    if (task.source === 'mega') {
      const existingEntry = activeMegaStreams.get(id);
      if (existingEntry && !existingEntry.abortFlag?.paused && !existingEntry.abortFlag?.cancelled) {
        return getSnapshot();
      }
    } else if (task.source !== 'qbittorrent' && task.source !== 'ftp' && task.engine !== 'aria2') {
      const existingController = activeHttpControllers.get(id);
      if (existingController && !existingController.signal?.aborted) {
        return getSnapshot();
      }
    }

    if (isTaskHoldingSlot(task)) {
      return getSnapshot();
    }

    enqueueTaskForScheduling(id, {
      isAutoRetry: Boolean(options?.isAutoRetry),
      preserveQueueOrder: Boolean(options?.isAutoRetry),
      qbitNeedsResume: Boolean(task.source === 'qbittorrent' && task.torrentHash && torrentConfig.enabled),
    });
    return getSnapshot();
  }

  async function cancelDownload(id, deleteFiles = false, options = {}) {
    const task = findTask(id);
    if (!task) return getSnapshot();
    clearTransientRetryTimer(id);
    explicitRestartFallbackTaskIds.delete(id);
    pendingSlotDispatches.delete(id);
    pendingTorrentBuffers.delete(id);

    const confirmedDelete = Boolean(deleteFiles === true && options?.confirmed === true);

    if (task.source === 'qbittorrent' && isValidInfoHash(task.torrentHash) && torrentConfig.enabled) {
      try {
        if (confirmedDelete) {
          await callQbitApi(torrentConfig, '/api/v2/torrents/delete', {
            method: 'POST',
            formParams: {
              hashes: task.torrentHash.toLowerCase(),
              deleteFiles: 'true',
            },
          });
        } else {
          // Preserve downloaded pieces AND qBittorrent .fastresume data cleanly by pausing instead of deleting
          await callQbitPauseOrResume(torrentConfig, 'pause', task.torrentHash.toLowerCase());
        }
      } catch {
        // continue local state update cleanly
      }
    }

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

    const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
    const electronItem = activeElectronItems.get(id);
    if (electronItem) {
      const detachElectron = activeElectronCleanupFns.get(id);
      if (detachElectron) detachElectron();
      let eSavePath = task.savePath;
      try {
        if (!confirmedDelete) {
          if (typeof electronItem.getSavePath === 'function' && electronItem.getSavePath()) {
            eSavePath = electronItem.getSavePath();
          }
          if (typeof electronItem.pause === 'function') {
            electronItem.pause();
          }
          if (
            eSavePath &&
            isPathInsideDir(eSavePath, activeDownloadFolder) &&
            fsImpl.existsSync(eSavePath) &&
            !fsImpl.existsSync(`${path.resolve(eSavePath)}.part`)
          ) {
            const st = fsImpl.lstatSync(eSavePath);
            if (!st.isSymbolicLink() && st.isFile() && st.size > 0) {
              fsImpl.renameSync(eSavePath, `${path.resolve(eSavePath)}.part`);
            }
          }
        } else {
          electronItem.cancel();
        }
      } catch {
        // ignore
      }
      activeElectronItems.delete(id);
    }

    const megaEntry = activeMegaStreams.get(id);
    if (megaEntry) {
      megaEntry.stop('cancelled');
      activeMegaStreams.delete(id);
    }
    if (activeMegaCleanupPromises.has(id)) {
      await activeMegaCleanupPromises.get(id);
    }

    const aria2Entry = activeAria2Tasks.get(id);
    if (aria2Entry || task.aria2Gid) {
      const gid = aria2Entry?.gid || task.aria2Gid;
      activeAria2Tasks.delete(id);
      syncAria2Poller();
      if (gid && aria2Manager) {
        try {
          if (confirmedDelete && typeof aria2Manager.removeGid === 'function') {
            await aria2Manager.removeGid(gid);
          } else if (typeof aria2Manager.pauseGid === 'function') {
            await aria2Manager.pauseGid(gid);
          }
        } catch {
          // ignore
        }
      }
    }

    const controller = activeHttpControllers.get(id);
    if (controller) {
      controller.abort('cancelled');
      activeHttpControllers.delete(id);
    }
    if (activeHttpCleanupPromises.has(id)) {
      await activeHttpCleanupPromises.get(id);
    }

    let remainingPartBytes = null;
    if (task.savePath && isPathInsideDir(task.savePath, activeDownloadFolder)) {
      const partFile = `${path.resolve(task.savePath)}.part`;
      if (confirmedDelete) {
        removeTempFileSafe(partFile);
        removeTempFileSafe(`${partFile}.aria2`);
        removeTempFileSafe(`${path.resolve(task.savePath)}.aria2`);
        if (task.status !== 'completed') {
          removeTempFileSafe(path.resolve(task.savePath));
        }
        remainingPartBytes = 0;
      } else {
        const diskSize = getDiskPartSizeSync(task.savePath, activeDownloadFolder);
        if (diskSize !== null) {
          remainingPartBytes = diskSize;
        }
      }
    }

    const nextBytes =
      confirmedDelete
        ? 0
        : remainingPartBytes !== null
        ? remainingPartBytes
        : Number(task.downloadedBytes || 0);
    const total = Number(task.totalBytes || 0);
    const nextProgress =
      confirmedDelete
        ? 0
        : total > 0
        ? Math.min(99.9, Number(((nextBytes / total) * 100).toFixed(1)))
        : Number(task.progress || 0);

    patchTask(
      id,
      {
        status: 'cancelled',
        downloadedBytes: nextBytes,
        progress: nextProgress,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        pausedByUser: true,
        autoResumePending: false,
        autoResumeOnReconnect: false,
        interruptedByShutdown: false,
        qbitNeedsResume: false,
        retryCount: 0,
        error: null,
      },
      true
    );

    schedulePendingDownloads();
    return getSnapshot();
  }

  async function retryDownload(id) {
    const task = findTask(id);
    if (!task) return getSnapshot();
    clearTransientRetryTimer(id);
    pendingSlotDispatches.delete(id);

    if (activeAria2Tasks.has(id) || task.aria2Gid) {
      const gid = activeAria2Tasks.get(id)?.gid || task.aria2Gid;
      activeAria2Tasks.delete(id);
      syncAria2Poller();
      if (gid && aria2Manager && typeof aria2Manager.removeGid === 'function') {
        await aria2Manager.removeGid(gid).catch(() => null);
      }
    }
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

    if (task.source !== 'qbittorrent' && task.source !== 'mega' && task.source !== 'ftp' && task.engine !== 'aria2') {
      explicitRestartFallbackTaskIds.add(id);
    }

    patchTask(
      id,
      {
        status: 'queued',
        error: null,
        speedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        etaSeconds: null,
        pausedByUser: false,
        autoResumePending: false,
        autoResumeOnReconnect: false,
        interruptedByShutdown: false,
        aria2Gid: undefined,
        aria2ForceSingleConnection: false,
        qbitNeedsResume: Boolean(task.source === 'qbittorrent' && task.torrentHash && torrentConfig.enabled),
        queuedAt: Date.now(),
        retryCount: 0,
        activeTransferMs: 0,
        _activeSegmentStartedAt: null,
        historyCycle: (Number(task.historyCycle) || 0) + 1,
        historyRecordedKey: null,
      },
      true
    );

    schedulePendingDownloads();
    return getSnapshot();
  }

  async function removeTask(id, deleteFiles = false, options = {}) {
    const task = findTask(id);
    if (!task) return getSnapshot();
    clearTransientRetryTimer(id);
    explicitRestartFallbackTaskIds.delete(id);
    pendingSlotDispatches.delete(id);
    pendingTorrentBuffers.delete(id);

    const confirmedDelete = Boolean(deleteFiles === true && options?.confirmed === true);

    if (task.source === 'qbittorrent' && isValidInfoHash(task.torrentHash) && torrentConfig.enabled) {
      try {
        if (confirmedDelete) {
          await callQbitApi(torrentConfig, '/api/v2/torrents/delete', {
            method: 'POST',
            formParams: {
              hashes: task.torrentHash.toLowerCase(),
              deleteFiles: 'true',
            },
          });
        } else if (task.status !== 'completed') {
          // Removing entry from UI without deleting files must preserve qBittorrent pieces & .fastresume state
          await callQbitPauseOrResume(torrentConfig, 'pause', task.torrentHash.toLowerCase());
        } else {
          await callQbitApi(torrentConfig, '/api/v2/torrents/delete', {
            method: 'POST',
            formParams: {
              hashes: task.torrentHash.toLowerCase(),
              deleteFiles: 'false',
            },
          });
        }
      } catch {
        // remove locally cleanly even if remote torrent already deleted
      }
    }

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

    const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
    const electronItem = activeElectronItems.get(id);
    if (electronItem) {
      const detachElectron = activeElectronCleanupFns.get(id);
      if (detachElectron) detachElectron();
      try {
        if (!confirmedDelete) {
          const eSavePath =
            (typeof electronItem.getSavePath === 'function' && electronItem.getSavePath()) || task.savePath;
          if (typeof electronItem.pause === 'function') {
            electronItem.pause();
          }
          if (
            eSavePath &&
            isPathInsideDir(eSavePath, activeDownloadFolder) &&
            fsImpl.existsSync(eSavePath) &&
            !fsImpl.existsSync(`${path.resolve(eSavePath)}.part`)
          ) {
            const st = fsImpl.lstatSync(eSavePath);
            if (!st.isSymbolicLink() && st.isFile() && st.size > 0) {
              fsImpl.renameSync(eSavePath, `${path.resolve(eSavePath)}.part`);
            }
          }
        } else {
          electronItem.cancel();
        }
      } catch {
        // ignore
      }
      activeElectronItems.delete(id);
    }
    const megaEntry = activeMegaStreams.get(id);
    if (megaEntry) {
      megaEntry.stop('cancelled');
      activeMegaStreams.delete(id);
    }
    if (activeMegaCleanupPromises.has(id)) {
      await activeMegaCleanupPromises.get(id);
    }
    const aria2Entry = activeAria2Tasks.get(id);
    if (aria2Entry || task.aria2Gid) {
      const gid = aria2Entry?.gid || task.aria2Gid;
      activeAria2Tasks.delete(id);
      syncAria2Poller();
      if (gid && aria2Manager && typeof aria2Manager.removeGid === 'function') {
        await aria2Manager.removeGid(gid).catch(() => null);
      }
    }

    const controller = activeHttpControllers.get(id);
    if (controller) {
      controller.abort('cancelled');
      activeHttpControllers.delete(id);
    }
    if (activeHttpCleanupPromises.has(id)) {
      await activeHttpCleanupPromises.get(id);
    }

    if (confirmedDelete && task.savePath) {
      if (isPathInsideDir(task.savePath, activeDownloadFolder)) {
        removeTempFileSafe(`${path.resolve(task.savePath)}.part`);
        removeTempFileSafe(`${path.resolve(task.savePath)}.part.aria2`);
        removeTempFileSafe(`${path.resolve(task.savePath)}.aria2`);
        if (task.status !== 'completed') {
          removeTempFileSafe(path.resolve(task.savePath));
        }
      }
    }

    tasks = tasks.filter((t) => t.id !== id);
    emitSnapshot(true);
    schedulePendingDownloads();
    return getSnapshot();
  }

  function clearCompleted() {
    const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
    tasks = tasks.filter((t) => {
      if (
        t.status === 'downloading' ||
        t.status === 'resolving' ||
        t.status === 'queued' ||
        t.status === 'paused'
      ) {
        return true;
      }
      if (t.status !== 'completed' && t.savePath && isPathInsideDir(t.savePath, activeDownloadFolder)) {
        const diskSize = getDiskPartSizeSync(t.savePath, activeDownloadFolder);
        if (diskSize !== null && diskSize > 0) {
          return true;
        }
      }
      return false;
    });
    emitSnapshot(true);
    return getSnapshot();
  }

  function isUnsafeDownloadFolderChoice(folderPath) {
    const resolved = path.resolve(String(folderPath || ''));
    const parsedRoot = path.parse(resolved).root;
    if (!resolved || resolved === parsedRoot || resolved === '/' || /^[A-Za-z]:\\?$/.test(resolved)) {
      return true;
    }
    const lower = resolved.toLowerCase();
    const userDataLower = path.resolve(resolveUserDataDir()).toLowerCase();
    if (lower === userDataLower || lower.startsWith(userDataLower + path.sep)) {
      return true;
    }
    if (runtimePlatform !== 'win32') {
      const allowedTempPrefixes = [
        '/var/folders/',
        '/private/var/folders/',
        '/var/tmp/',
        '/private/var/tmp/',
        '/private/tmp/',
      ];
      if (
        lower === '/var/tmp' ||
        lower === '/private/var/tmp' ||
        lower === '/private/tmp' ||
        allowedTempPrefixes.some((prefix) => lower.startsWith(prefix))
      ) {
        return false;
      }
    }
    const blockedPrefixes = [
      (envImpl.SystemRoot || 'C:\\Windows').toLowerCase(),
      (envImpl.ProgramFiles || 'C:\\Program Files').toLowerCase(),
      (envImpl['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase(),
      (envImpl.ProgramData || 'C:\\ProgramData').toLowerCase(),
      '/bin',
      '/sbin',
      '/usr',
      '/etc',
      '/lib',
      '/lib64',
      '/var',
      '/boot',
      '/dev',
      '/proc',
      '/sys',
      '/root',
      '/system',
      '/library',
      '/applications',
      '/private',
    ];
    return blockedPrefixes.some(
      (prefix) => lower === prefix || lower.startsWith(prefix + path.sep)
    );
  }

  function isSafeTaskStoragePath(targetPath, downloadFolder, isTorrentTask = false) {
    if (typeof targetPath !== 'string' || !targetPath.trim() || /[\x00-\x1f\x7f]/.test(targetPath)) {
      return false;
    }
    const resolved = path.resolve(targetPath.trim());
    if (!path.isAbsolute(resolved)) return false;
    const parentDir = path.dirname(resolved);
    if (isUnsafeDownloadFolderChoice(resolved) || isUnsafeDownloadFolderChoice(parentDir)) {
      return false;
    }
    const cleanDownloadFolder = downloadFolder ? path.resolve(downloadFolder) : '';
    const insideDownloadFolder =
      Boolean(cleanDownloadFolder) &&
      (resolved.toLowerCase() === cleanDownloadFolder.toLowerCase() ||
        isPathInsideDir(resolved, cleanDownloadFolder));
    if (!isTorrentTask) {
      return insideDownloadFolder;
    }
    if (insideDownloadFolder) {
      return true;
    }
    if (knownQbitSaveRootDir) {
      const cleanRoot = path.resolve(knownQbitSaveRootDir);
      if (
        resolved.toLowerCase() === cleanRoot.toLowerCase() ||
        isPathInsideDir(resolved, cleanRoot)
      ) {
        return true;
      }
      return false;
    }
    return true;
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
    emitSnapshot(true);
    return getSnapshot();
  }

  function isRealPathWithinRoots(realTarget, downloadFolder, isTorrentTask = false) {
    try {
      const realDownloadFolder =
        downloadFolder && fsImpl.existsSync(downloadFolder) && typeof fsImpl.realpathSync === 'function'
          ? fsImpl.realpathSync(downloadFolder)
          : downloadFolder;
      if (
        realDownloadFolder &&
        (realTarget === realDownloadFolder || isPathInsideDir(realTarget, realDownloadFolder))
      ) {
        return true;
      }
      if (isTorrentTask && knownQbitSaveRootDir) {
        const realQbitRoot =
          fsImpl.existsSync(knownQbitSaveRootDir) && typeof fsImpl.realpathSync === 'function'
            ? fsImpl.realpathSync(knownQbitSaveRootDir)
            : path.resolve(knownQbitSaveRootDir);
        if (realTarget === realQbitRoot || isPathInsideDir(realTarget, realQbitRoot)) {
          return true;
        }
      }
      return isTorrentTask && !knownQbitSaveRootDir ? !isUnsafeDownloadFolderChoice(realTarget) : false;
    } catch {
      return false;
    }
  }

  function findStorageTargetById(idOrEmpty) {
    if (!idOrEmpty) return null;
    const task = findTask(idOrEmpty);
    if (task?.savePath) return task;
    const histRec = historyRecords.find((r) => r.id === idOrEmpty || r.taskId === idOrEmpty);
    if (histRec?.savePath) return histRec;
    return null;
  }

  async function openFolder(idOrEmpty) {
    const { downloadFolder } = getDownloadSettings();
    if (idOrEmpty) {
      const target = findStorageTargetById(idOrEmpty);
      if (target?.savePath) {
        const resolved = path.resolve(String(target.savePath));
        const isTorrent = target.source === 'qbittorrent';
        if (!isSafeTaskStoragePath(resolved, downloadFolder, isTorrent)) {
          return false;
        }
        try {
          if (fsImpl.existsSync(resolved)) {
            if (fsImpl.lstatSync(resolved).isSymbolicLink()) {
              return false;
            }
            const realResolved =
              typeof fsImpl.realpathSync === 'function' ? fsImpl.realpathSync(resolved) : resolved;
            if (!isRealPathWithinRoots(realResolved, downloadFolder, isTorrent)) {
              return false;
            }
            shellImpl.showItemInFolder(resolved);
            return true;
          }
        } catch {
          return false;
        }
        const parentDir = path.dirname(resolved);
        if (isSafeTaskStoragePath(parentDir, downloadFolder, isTorrent) && fsImpl.existsSync(parentDir)) {
          try {
            if (!fsImpl.lstatSync(parentDir).isSymbolicLink()) {
              const realParent =
                typeof fsImpl.realpathSync === 'function' ? fsImpl.realpathSync(parentDir) : parentDir;
              if (!isRealPathWithinRoots(realParent, downloadFolder, isTorrent)) {
                return false;
              }
              await shellImpl.openPath(parentDir);
              return true;
            }
          } catch {
            // ignore
          }
        }
        return false;
      }
    }
    ensureDirExists(downloadFolder);
    await shellImpl.openPath(downloadFolder);
    return true;
  }

  async function openFile(id) {
    const target = findStorageTargetById(id);
    if (!target?.savePath) return false;
    const { downloadFolder } = getDownloadSettings();
    const resolved = path.resolve(String(target.savePath));
    const isTorrent = target.source === 'qbittorrent';
    if (!isSafeTaskStoragePath(resolved, downloadFolder, isTorrent)) {
      return false;
    }
    if (!fsImpl.existsSync(resolved)) {
      return false;
    }
    try {
      const st = fsImpl.lstatSync(resolved);
      if (st.isSymbolicLink() || !st.isFile()) return false;
      const realResolved =
        typeof fsImpl.realpathSync === 'function' ? fsImpl.realpathSync(resolved) : resolved;
      if (!isRealPathWithinRoots(realResolved, downloadFolder, isTorrent)) {
        return false;
      }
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
    const rawPassword = nextInput?.clearPassword
      ? ''
      : typeof nextInput?.password === 'string' && nextInput.password.length > 0
      ? nextInput.password
      : torrentConfig.password;
    const rawApiKey = nextInput?.clearApiKey
      ? ''
      : typeof nextInput?.apiKey === 'string' && nextInput.apiKey.length > 0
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

    connectGeneration += 1;
    const saveGen = connectGeneration;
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
        fromSaveConfig: true,
        generation: saveGen,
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
      autoEnableWebUi: true,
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
      autoEnableWebUi: true,
      ignoreUserQuit: true,
    });
    return getSnapshot();
  }

  async function quitQbitClient() {
    if (!hasLoadedPersistedTorrentConfig) {
      readPersistedTorrentConfig();
    }
    userRequestedQuit = true;
    userQuitGeneration += 1;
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

    ipcMain.handle('downloads:remove', async (event, id, deleteFiles, confirmed) => {
      if (!isTrustedSender(event)) return null;
      return removeTask(String(id || ''), Boolean(deleteFiles), {
        confirmed: Boolean(confirmed),
      });
    });

    ipcMain.handle('downloads:clear-completed', (event) => {
      if (!isTrustedSender(event)) return null;
      return clearCompleted();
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

    ipcMain.handle('downloads:get-limits', (event) => {
      if (!isTrustedSender(event)) return null;
      return getDownloadLimits();
    });

    ipcMain.handle('downloads:save-limits', (event, limits) => {
      if (!isTrustedSender(event)) return null;
      return saveDownloadLimits(limits);
    });

    ipcMain.handle('downloads:restore-default-limits', (event) => {
      if (!isTrustedSender(event)) return null;
      return restoreDefaultDownloadLimits();
    });

    ipcMain.handle('downloads:ensure-connected', async (event) => {
      if (!isTrustedSender(event)) return null;
      return ensureTorrentConnectedIfNeeded();
    });

    ipcMain.handle('downloads:network-online', (event) => {
      if (!isTrustedSender(event)) return null;
      return notifyNetworkOnline();
    });

    ipcMain.handle('downloads:get-history', (event) => {
      if (!isTrustedSender(event)) return [];
      return getHistory();
    });

    ipcMain.handle('downloads:remove-history', (event, ids) => {
      if (!isTrustedSender(event)) return [];
      return removeHistoryItems(ids);
    });

    ipcMain.handle('downloads:clear-history', (event) => {
      if (!isTrustedSender(event)) return [];
      return clearHistory();
    });

    ipcMain.handle('downloads:open-history-file', async (event, historyId) => {
      if (!isTrustedSender(event)) return false;
      return openFile(String(historyId || ''));
    });

    ipcMain.handle('downloads:open-history-folder', async (event, historyId) => {
      if (!isTrustedSender(event)) return false;
      return openFolder(String(historyId || ''));
    });
  }

  function scheduleStartupAutoResume() {
    if (isShuttingDown || startupResumeTimer) return;
    const hasPending = tasks.some(
      (t) =>
        !t.pausedByUser &&
        t.status !== 'completed' &&
        t.status !== 'cancelled' &&
        (t.autoResumePending === true || (t.autoResumeOnReconnect === true && t.source !== 'qbittorrent'))
    );
    if (!hasPending) return;
    startupResumeTimer = setTimeout(async () => {
      startupResumeTimer = null;
      if (isShuttingDown) return;
      const online = await checkIsNetworkOnline();
      if (isShuttingDown) return;
      if (online) {
        resumeAutoReconnectTasks();
      } else {
        for (const t of tasks.slice()) {
          if (t.autoResumePending && !t.pausedByUser && t.source !== 'qbittorrent') {
            patchTask(
              t.id,
              {
                autoResumePending: false,
                autoResumeOnReconnect: true,
                status: 'failed',
                error: `Offline on startup — Partial data preserved (${t.downloadedBytes || 0} bytes). Will resume automatically when connection returns.`,
              },
              true
            );
          }
        }
        scheduleNetworkRecoveryCheck();
      }
    }, startupResumeDelay);
    if (typeof startupResumeTimer.unref === 'function') {
      startupResumeTimer.unref();
    }
  }

  async function autoEnableInstalledQbitOnColdBoot(iniSnapshot) {
    try {
      if (
        isShuttingDown ||
        userRequestedQuit ||
        hasExplicitSavedTorrentConfig ||
        torrentConfig.enabled ||
        qbitLifecyclePrefs.autoStartQbit === false
      ) {
        return;
      }
      const installInfo = await qbitLifecycle.detectInstalledQbitPaths({
        platform: runtimePlatform,
        fsModule: fsImpl,
        osModule: osImpl,
        env: envImpl,
        execFilePromise: execFilePromiseLocal,
        includeVersion: false,
      });
      if (
        isShuttingDown ||
        userRequestedQuit ||
        hasExplicitSavedTorrentConfig ||
        torrentConfig.enabled ||
        qbitLifecyclePrefs.autoStartQbit === false ||
        !installInfo.installed
      ) {
        return;
      }
      const iniInfo = iniSnapshot || inspectLocalQbitIni();
      torrentConfig = {
        ...torrentConfig,
        enabled: true,
        host: '127.0.0.1',
        port: iniInfo.configFound && iniInfo.port ? iniInfo.port : torrentConfig.port || 8080,
        username: iniInfo.configFound && iniInfo.username ? iniInfo.username : torrentConfig.username || 'admin',
      };
      writePersistedTorrentConfig(torrentConfig, qbitLifecyclePrefs);
      syncTorrentPoller(false);
      await ensureQbitConnected({
        trigger: 'startup',
        allowAutoStart: true,
        autoEnableWebUi: true,
      });
    } catch {
      // ignore cold-boot auto-detection failures cleanly
    }
  }

  function init() {
    readPersistedTorrentConfig();
    let coldBootIni = null;
    if (!hasExplicitSavedTorrentConfig && !torrentConfig.enabled) {
      coldBootIni = inspectLocalQbitIni();
      if (coldBootIni.configFound && coldBootIni.webUiEnabled && !coldBootIni.httpsEnabled) {
        torrentConfig = {
          ...torrentConfig,
          enabled: true,
          host: '127.0.0.1',
          port: coldBootIni.port || 8080,
          username: coldBootIni.username || 'admin',
        };
      }
    }
    readPersistedHistory();
    readPersistedTasks();
    if (sessionImpl && sessionImpl.defaultSession) {
      registerGlobalWillDownload();
    }
    syncTorrentPoller(false);
    if (torrentConfig.enabled) {
      void ensureQbitConnected({
        trigger: 'startup',
        allowAutoStart: qbitLifecyclePrefs.autoStartQbit,
        autoEnableWebUi: qbitLifecyclePrefs.autoStartQbit,
      });
    } else {
      setQbitConnectionState('idle', null, { reasonCode: 'disabled', hint: null }, false);
      if (!hasExplicitSavedTorrentConfig && qbitLifecyclePrefs.autoStartQbit !== false) {
        void autoEnableInstalledQbitOnColdBoot(coldBootIni);
      }
    }
    scheduleStartupAutoResume();
  }

  async function hasAnyActiveTorrentsForShutdown() {
    if (hasActiveTorrentTasks()) return true;
    try {
      const portOpen = torrentConnected || (await isLocalPortOpen(torrentConfig.host, torrentConfig.port, 300));
      if (!portOpen) return false;
      const rawList = await callQbitApi(torrentConfig, '/api/v2/torrents/info');
      const remoteTorrents = mapRemoteTorrentList(rawList);
      return remoteTorrents.some(
        (rt) => rt.status === 'downloading' || rt.status === 'resolving' || rt.status === 'queued'
      );
    } catch {
      return hasActiveTorrentTasks();
    }
  }

  function needsAsyncShutdown() {
    return Boolean(
      activeHttpCleanupPromises.size > 0 ||
        activeMegaCleanupPromises.size > 0 ||
        activeAria2Tasks.size > 0 ||
        (aria2Manager && typeof aria2Manager.isRpcReady === 'function' && aria2Manager.isRpcReady()) ||
        activeLaunchPromise ||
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
    clearAllRecoveryTimers();
    pendingSlotDispatches.clear();
    pendingTorrentBuffers.clear();
    lastRemoteTorrents = [];
    if (aria2PollTimer) {
      clearInterval(aria2PollTimer);
      aria2PollTimer = null;
    }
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

    for (const binding of willDownloadBindings.splice(0, willDownloadBindings.length)) {
      try {
        if (binding.target && typeof binding.target.removeListener === 'function') {
          binding.target.removeListener('will-download', binding.fn);
        }
      } catch {
        // ignore
      }
    }

    for (const isolatedSess of lockedDownloadBrowserSessions) {
      try {
        if (typeof isolatedSess.clearStorageData === 'function') {
          void isolatedSess.clearStorageData();
        }
        if (typeof isolatedSess.clearCache === 'function') {
          void isolatedSess.clearCache();
        }
      } catch {
        // ignore
      }
    }
    lockedDownloadBrowserSessions.clear();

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

    const { downloadFolder: activeDownloadFolder } = getDownloadSettings();
    for (const [taskId, detach] of Array.from(activeElectronCleanupFns.entries())) {
      try {
        detach();
      } catch {
        // ignore
      }
      const item = activeElectronItems.get(taskId);
      if (item) {
        let received = 0;
        let total = 0;
        let savePath = '';
        try {
          received = typeof item.getReceivedBytes === 'function' ? item.getReceivedBytes() : 0;
          total = typeof item.getTotalBytes === 'function' ? item.getTotalBytes() : 0;
          savePath = typeof item.getSavePath === 'function' ? item.getSavePath() : '';
        } catch {
          // ignore
        }
        try {
          if (typeof item.pause === 'function') item.pause();
        } catch {
          // ignore
        }
        const idx = tasks.findIndex((t) => t.id === taskId);
        if (idx !== -1 && (received > 0 || total > 0)) {
          const effTotal = total || tasks[idx].totalBytes || 0;
          tasks[idx] = {
            ...tasks[idx],
            downloadedBytes: Math.max(received, tasks[idx].downloadedBytes || 0),
            totalBytes: effTotal,
            savePath: savePath || tasks[idx].savePath,
            canPauseResume: true,
          };
        }
      }
    }
    activeElectronCleanupFns.clear();
    activeElectronItems.clear();
    pendingInterruptedBrowserResumes.clear();

    for (const controller of activeHttpControllers.values()) {
      controller.abort('shutdown');
    }
    activeHttpControllers.clear();

    for (const entry of activeMegaStreams.values()) {
      entry.stop('shutdown');
    }
    activeMegaStreams.clear();

    // Update active/downloading/resolving/auto-retrying task statuses cleanly before atomic disk flush
    const shutdownNow = Date.now();
    for (let i = 0; i < tasks.length; i += 1) {
      const t = tasks[i];
      if (
        t.source !== 'qbittorrent' &&
        (t.status === 'downloading' ||
          t.status === 'resolving' ||
          t.status === 'queued' ||
          (t.status === 'failed' && t.autoResumeOnReconnect))
      ) {
        const canResume = t.canPauseResume !== false;
        const shouldAutoResume = Boolean(canResume && !t.pausedByUser && !t.nonResumableServer);
        const nextStatus = canResume ? 'paused' : 'failed';
        const durationFields = applyActiveDurationAccounting(t, { status: nextStatus }, shutdownNow);
        const nextTask = {
          ...t,
          status: nextStatus,
          speedBytesPerSec: 0,
          uploadSpeedBytesPerSec: 0,
          etaSeconds: null,
          interruptedByShutdown: shouldAutoResume,
          autoResumePending: false,
          error: canResume ? null : 'Interrupted when application closed.',
          ...durationFields,
          updatedAt: shutdownNow,
        };
        tasks[i] = nextTask;
        if (nextStatus === 'failed') {
          recordTerminalTaskToHistory(nextTask, false);
        }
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

      const aria2Teardowns = Array.from(activeAria2Tasks.values()).map((entry) =>
        aria2Manager && typeof aria2Manager.pauseGid === 'function'
          ? aria2Manager.pauseGid(entry.gid).catch(() => null)
          : Promise.resolve()
      );
      activeAria2Tasks.clear();

      const streamTeardowns = [
        ...Array.from(activeHttpCleanupPromises.values()),
        ...Array.from(activeMegaCleanupPromises.values()),
        ...aria2Teardowns,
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

      // Synchronize actual flushed .part sizes from disk after stream handles close!
      for (let i = 0; i < tasks.length; i += 1) {
        const t = tasks[i];
        if (t.source !== 'qbittorrent' && t.status !== 'completed' && t.status !== 'cancelled' && t.savePath) {
          const diskBytes = getDiskPartSizeSync(t.savePath, activeDownloadFolder);
          if (diskBytes !== null) {
            const total = Number(t.totalBytes || 0);
            tasks[i] = {
              ...t,
              downloadedBytes: diskBytes,
              progress: total > 0 ? Math.min(99.9, Number(((diskBytes / total) * 100).toFixed(1))) : t.progress,
              updatedAt: Date.now(),
            };
          }
        }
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
    getDownloadLimits,
    saveDownloadLimits,
    restoreDefaultDownloadLimits,
    computeQueueStats,
    detectInstalledQbit,
    startDownload,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    retryDownload,
    removeTask,
    clearCompleted,
    setPerformanceConfig,
    onWindowCreated,
    onWindowHidden,
    onWindowShown,
    ensureTorrentConnectedIfNeeded,
    notifyNetworkOnline,
    openFolder,
    openFile,
    getHistory,
    removeHistoryItems,
    clearHistory,
    getRuntimeStats,
  };
}

module.exports = {
  createDownloadManager,
  isPrivateOrLoopbackHostname,
  isSafeRemoteDownloadUrl,
  isSafeRemoteFtpUrl,
  sanitizeCoverImageUrl,
  isPathInsideDir,
  isValidInfoHash,
  buildMultipartFormBody,
  scrubSensitiveText,
  parseHttpContentRange,
  DEFAULT_DOWNLOAD_LIMITS,
  DOWNLOAD_LIMIT_BOUNDS,
  getTaskLimitBucket,
  sanitizeDownloadLimits,
  applyActiveDurationAccounting,
  buildDownloadHistoryRecordFromTask,
  sanitizeDownloadHistoryRecord,
};
