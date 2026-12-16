const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const MAX_FPS_HISTORY_SAMPLES = 240;

function computeFpsStatsFromFrametimes(frameTimesMs) {
  const valid = Array.isArray(frameTimesMs)
    ? frameTimesMs.filter((ms) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0.1 && ms < 5000)
    : [];
  if (valid.length === 0) {
    return {
      fps: null,
      frametimeMs: null,
      fpsAvg: null,
      fpsMax: null,
      fpsMin: null,
      fps1Low: null,
      fps01Low: null,
      frametimes: [],
    };
  }

  const latestMs = valid[valid.length - 1];
  const sumMs = valid.reduce((acc, v) => acc + v, 0);
  const avgMs = sumMs / valid.length;
  const minMs = Math.min(...valid);
  const maxMs = Math.max(...valid);

  // 1% low & 0.1% low = average FPS of the slowest 1% / 0.1% frame times (highest ms values)
  const sortedDesc = [...valid].sort((a, b) => b - a);
  const onePctCount = Math.max(1, Math.ceil(sortedDesc.length * 0.01));
  const slowest1Slice = sortedDesc.slice(0, onePctCount);
  const slowest1AvgMs = slowest1Slice.reduce((acc, v) => acc + v, 0) / slowest1Slice.length;

  const zeroOnePctCount = Math.max(1, Math.ceil(sortedDesc.length * 0.001));
  const slowest01Slice = sortedDesc.slice(0, zeroOnePctCount);
  const slowest01AvgMs = slowest01Slice.reduce((acc, v) => acc + v, 0) / slowest01Slice.length;

  return {
    fps: Math.round(1000 / latestMs),
    frametimeMs: Number(latestMs.toFixed(1)),
    fpsAvg: Math.round(1000 / avgMs),
    fpsMax: Math.round(1000 / minMs),
    fpsMin: Math.round(1000 / maxMs),
    fps1Low: Math.round(1000 / slowest1AvgMs),
    fps01Low: Math.round(1000 / slowest01AvgMs),
    frametimes: valid.slice(-24).map((ms) => Number(ms.toFixed(1))),
  };
}

function stripBom(text) {
  if (typeof text !== 'string') return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function splitCsvRow(line) {
  const src = String(line || '');
  if (!src.includes('"')) {
    return src.split(',');
  }
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '"') {
      if (inQuotes && src[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function isMangoHudMetadataHeaderLine(line) {
  if (!line || typeof line !== 'string') return false;
  const cols = splitCsvRow(stripBom(line)).map((c) => c.trim().toLowerCase());
  return cols.includes('cpuscheduler') || (cols[0] === 'os' && cols.includes('kernel') && cols.includes('driver'));
}

function isMetricCsvHeaderLine(line) {
  if (!line || typeof line !== 'string') return false;
  const cols = splitCsvRow(stripBom(line)).map((c) => c.trim().toLowerCase());
  if (cols.length === 0) return false;
  // Exclude MangoHud row-1 system metadata header ("os,cpu,gpu,ram,kernel,driver,cpuscheduler")
  if (isMangoHudMetadataHeaderLine(line)) {
    return false;
  }
  return cols.some(
    (c) =>
      c === 'msbetweenpresents' ||
      c === 'frametime' ||
      c === 'frametime_ms' ||
      c === 'msbetweendisplaychange' ||
      c === 'fps'
  );
}

function findMetricHeaderIndex(lines) {
  for (let i = 0; i < Math.min(lines.length, 6); i += 1) {
    if (isMetricCsvHeaderLine(lines[i])) {
      return i;
    }
  }
  return -1;
}

function parseCsvColumnIndices(headerLine) {
  const cols = splitCsvRow(stripBom(headerLine || '')).map((c) => c.trim().toLowerCase());
  const betweenPresentsIdx = cols.findIndex((c) => c === 'msbetweenpresents');
  const displayChangeIdx = cols.findIndex((c) => c === 'msbetweendisplaychange');
  const frameTimeIdx = cols.findIndex((c) => c === 'frametime' || c === 'frametime_ms');
  const fpsIdx = cols.findIndex((c) => c === 'fps');
  const notMeasuredIdx = cols.findIndex((c) => c === 'notmeasured');
  const frameTypeIdx = cols.findIndex((c) => c === 'frametype');
  const primaryFtIdx =
    betweenPresentsIdx >= 0
      ? betweenPresentsIdx
      : frameTimeIdx >= 0
      ? frameTimeIdx
      : displayChangeIdx;
  const altFtIdx =
    primaryFtIdx === betweenPresentsIdx
      ? frameTimeIdx >= 0
        ? frameTimeIdx
        : displayChangeIdx
      : primaryFtIdx === frameTimeIdx
      ? displayChangeIdx
      : -1;
  return {
    ftIdx: primaryFtIdx,
    altFtIdx,
    fpsIdx,
    notMeasuredIdx,
    frameTypeIdx,
  };
}

function parseCsvDataRow(line, { ftIdx, altFtIdx = -1, fpsIdx, notMeasuredIdx = -1, frameTypeIdx = -1 }) {
  const parts = splitCsvRow(line);
  if (notMeasuredIdx >= 0 && parts[notMeasuredIdx] !== undefined) {
    const nm = parts[notMeasuredIdx].trim().toLowerCase();
    if (nm === '1' || nm === 'true') {
      return null;
    }
  }
  if (frameTypeIdx >= 0 && parts[frameTypeIdx] !== undefined) {
    const ft = parts[frameTypeIdx].trim().toLowerCase();
    // Skip PresentMon 2.x AI/interpolated frame rows so 1% Low and base FPS reflect rendered frames
    if (ft && /(generated|fg|fmf|interpolat|synthetic)/i.test(ft)) {
      return null;
    }
  }
  for (const idx of [ftIdx, altFtIdx]) {
    if (idx >= 0 && parts[idx] !== undefined) {
      const raw = parts[idx].trim();
      if (raw && raw.toUpperCase() !== 'NA') {
        const ms = Number(raw);
        // Skip <= 0 ms rows cleanly (PresentMon 2.x frame-gen placeholder rows or empty values)
        if (Number.isFinite(ms) && ms > 0.1 && ms < 5000) {
          return ms;
        }
      }
    }
  }
  if (fpsIdx >= 0 && parts[fpsIdx] !== undefined) {
    const raw = parts[fpsIdx].trim();
    if (raw && raw.toUpperCase() !== 'NA') {
      const fpsVal = Number(raw);
      if (Number.isFinite(fpsVal) && fpsVal > 0.2 && fpsVal < 10000) {
        return 1000 / fpsVal;
      }
    }
  }
  return null;
}

function parseExternalTelemetryTail(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = stripBom(rawText).trim();
  if (!trimmed) return null;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  // Format 1: JSON / NDJSON last line
  const lastLine = lines[lines.length - 1];
  if (lastLine.startsWith('{')) {
    try {
      const obj = JSON.parse(lastLine);
      const fps = Number(obj.fps);
      const frametimeMs = Number(obj.frametimeMs ?? obj.msBetweenPresents);
      const fpsAvg = Number(obj.fpsAvg);
      const fps1Low = Number(obj.fps1Low);
      const hasValidFps = Number.isFinite(fps) && fps > 0;
      const hasValidFt = Number.isFinite(frametimeMs) && frametimeMs > 0;
      if (!hasValidFps && !hasValidFt) return null;
      const baseNdjson = {
        fps: hasValidFps ? Math.round(fps) : Math.round(1000 / frametimeMs),
        frametimeMs: hasValidFt ? Number(frametimeMs.toFixed(1)) : Number((1000 / fps).toFixed(1)),
        fpsAvg: Number.isFinite(fpsAvg) && fpsAvg > 0 ? Math.round(fpsAvg) : null,
        fps1Low: Number.isFinite(fps1Low) && fps1Low > 0 ? Math.round(fps1Low) : null,
        appName: typeof obj.appName === 'string' ? obj.appName.trim() : null,
      };
      if (Number.isFinite(Number(obj.fpsMax)) && Number(obj.fpsMax) > 0) {
        baseNdjson.fpsMax = Math.round(Number(obj.fpsMax));
      }
      if (Number.isFinite(Number(obj.fpsMin)) && Number(obj.fpsMin) > 0) {
        baseNdjson.fpsMin = Math.round(Number(obj.fpsMin));
      }
      if (Number.isFinite(Number(obj.fps01Low)) && Number(obj.fps01Low) > 0) {
        baseNdjson.fps01Low = Math.round(Number(obj.fps01Low));
      }
      if (Array.isArray(obj.frametimes)) {
        baseNdjson.frametimes = obj.frametimes
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n > 0.1 && n < 5000)
          .slice(-24);
      }
      return baseNdjson;
    } catch {
      // fall through to CSV parsing
    }
  }

  // Format 2: PresentMon v1/v2 CSV or MangoHud multi-header CSV
  const headerIdx = findMetricHeaderIndex(lines);
  const frameTimesMs = [];

  if (headerIdx >= 0) {
    const indices = parseCsvColumnIndices(lines[headerIdx]);
    const dataLines = lines.slice(headerIdx + 1);
    for (const line of dataLines.slice(-MAX_FPS_HISTORY_SAMPLES)) {
      if (isMetricCsvHeaderLine(line) || isMangoHudMetadataHeaderLine(line)) continue;
      const ms = parseCsvDataRow(line, indices);
      if (ms !== null) frameTimesMs.push(ms);
    }
  } else {
    // Headerless tail (fallback when header was omitted or single-column frametimes)
    for (const line of lines.slice(-MAX_FPS_HISTORY_SAMPLES)) {
      const parts = splitCsvRow(line).map((p) => p.trim());
      if (parts.length === 1) {
        const num = Number(parts[0]);
        if (Number.isFinite(num) && num > 0.1 && num < 5000) frameTimesMs.push(num);
      } else if (parts.length >= 2) {
        const col0 = Number(parts[0]);
        const col1 = Number(parts[1]);
        if (Number.isFinite(col1) && col1 > 0.5 && col1 < 1000 && Number.isFinite(col0) && col0 > 1) {
          frameTimesMs.push(col1);
        } else if (Number.isFinite(col0) && col0 > 1 && col0 < 1000) {
          frameTimesMs.push(1000 / col0);
        }
      }
    }
  }

  if (frameTimesMs.length === 0) return null;
  const stats = computeFpsStatsFromFrametimes(frameTimesMs);
  return stats.fps ? { ...stats, appName: null } : null;
}

function findNewestActiveCsvInDir(dirPath, maxAgeMs = 15000, now = Date.now()) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    let bestPath = null;
    let bestMtime = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(csv|ndjson|json)$/i.test(entry.name)) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs <= maxAgeMs && st.mtimeMs > bestMtime && st.size > 0) {
          bestMtime = st.mtimeMs;
          bestPath = fullPath;
        }
      } catch {
        // ignore entry stat error
      }
    }
    return bestPath;
  } catch {
    return null;
  }
}

function createFpsProbe({ staleAfterMs = 4000 } = {}) {
  let cachedFileHeader = '';
  let cachedSourceKind = 'external_file';
  let cachedPath = '';
  let lastSeenMtimeMs = 0;
  let lastSeenSize = -1;
  let lastParsedSample = null;
  let activeWatcher = null;
  let watchedTarget = '';

  function buildUnavailable(state, reason, source = null) {
    return {
      available: false,
      state,
      fps: null,
      frametimeMs: null,
      fpsAvg: null,
      fpsMax: null,
      fpsMin: null,
      fps1Low: null,
      fps01Low: null,
      frametimes: [],
      source,
      reason,
    };
  }

  async function sample({
    fpsSourceMode = 'auto',
    fpsTelemetryPath = '',
    platform = process.platform,
    now = Date.now(),
    providerStatus = null,
    mangohudLogDir = null,
  } = {}) {
    if (fpsSourceMode === 'disabled') {
      return buildUnavailable('unavailable', 'FPS probing disabled in overlay settings');
    }

    let cleanPath = typeof fpsTelemetryPath === 'string' ? fpsTelemetryPath.trim() : '';

    // In auto mode on Linux, if user hasn't pinned a file, check MangoHud's configured log folder cheaply
    if (!cleanPath && fpsSourceMode === 'auto' && platform === 'linux' && mangohudLogDir) {
      const detectedCsv = findNewestActiveCsvInDir(mangohudLogDir, staleAfterMs, now);
      if (detectedCsv) {
        cleanPath = detectedCsv;
      }
    }

    if (!cleanPath) {
      if (platform === 'darwin') {
        return buildUnavailable(
          'unsupported',
          'macOS user-space APIs do not expose external game FPS / frametime; configure a custom read-only telemetry file if available'
        );
      }
      if (providerStatus?.permissionState === 'permission_required') {
        return buildUnavailable(
          'permission_required',
          providerStatus.permissionReason ||
            'Telemetry provider requires elevated or Performance Log Users permissions'
        );
      }
      if (providerStatus && !providerStatus.installed) {
        return buildUnavailable(
          'unavailable',
          platform === 'win32'
            ? 'PresentMon is not installed (optional setup available) and no telemetry file is configured'
            : 'MangoHud is not installed or no telemetry log is configured'
        );
      }
      return buildUnavailable(
        'unavailable',
        platform === 'linux'
          ? 'Waiting for active MangoHud CSV log (launch Vulkan with MANGOHUD=1 or OpenGL with mangohud %command%; logs flush on Shift_L+F2 or exit; running games cannot be hooked)'
          : platform === 'win32'
          ? 'Waiting for active PresentMon stream or external CSV log (no unsafe DLL injection)'
          : 'Unavailable on this OS without external telemetry feed'
      );
    }

    try {
      const stat = await fsp.stat(cleanPath);
      if (!stat.isFile()) {
        return buildUnavailable('error', 'Configured FPS telemetry path is not a file', cleanPath);
      }
      if (now - stat.mtimeMs > staleAfterMs) {
        return buildUnavailable('unavailable', 'External FPS telemetry log is idle / stale', cleanPath);
      }

      // Skip redundant file I/O when nothing has changed since the last read
      if (
        cachedPath === cleanPath &&
        lastSeenMtimeMs === stat.mtimeMs &&
        lastSeenSize === stat.size &&
        lastParsedSample
      ) {
        return lastParsedSample;
      }

      if (cachedPath !== cleanPath) {
        cachedPath = cleanPath;
        cachedFileHeader = '';
        cachedSourceKind = cleanPath.toLowerCase().includes('mangohud') ? 'mangohud_log' : 'external_file';
        lastSeenMtimeMs = 0;
        lastSeenSize = -1;
        lastParsedSample = null;
      }

      // Read first 1024 bytes once per file to locate metric column header (PresentMon or MangoHud 3-row CSV), then tail last 16 KB
      const fh = await fsp.open(cleanPath, 'r');
      try {
        if (!cachedFileHeader && stat.size > 0) {
          const headBuf = Buffer.alloc(Math.min(1024, stat.size));
          await fh.read(headBuf, 0, headBuf.length, 0);
          const headLines = stripBom(headBuf.toString('utf8'))
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (headLines.some((l) => isMangoHudMetadataHeaderLine(l))) {
            cachedSourceKind = 'mangohud_log';
          }
          const hdrIdx = findMetricHeaderIndex(headLines);
          if (hdrIdx >= 0) {
            cachedFileHeader = headLines[hdrIdx];
          }
        }
        const tailBytes = Math.min(16384, stat.size);
        const startOffset = Math.max(0, stat.size - tailBytes);
        const tailBuf = Buffer.alloc(tailBytes);
        await fh.read(tailBuf, 0, tailBytes, startOffset);
        let text = stripBom(tailBuf.toString('utf8'));
        if (startOffset > 0 && cachedFileHeader && !text.includes(cachedFileHeader)) {
          const firstNl = text.indexOf('\n');
          if (firstNl >= 0) {
            text = `${cachedFileHeader}\n${text.slice(firstNl + 1)}`;
          }
        }
        const parsed = parseExternalTelemetryTail(text);
        if (!parsed) {
          return buildUnavailable(
            'unavailable',
            'No valid FPS / frametime samples in external telemetry file',
            cleanPath
          );
        }

        lastSeenMtimeMs = stat.mtimeMs;
        lastSeenSize = stat.size;
        lastParsedSample = {
          available: true,
          state: 'live',
          fps: parsed.fps,
          frametimeMs: parsed.frametimeMs,
          fpsAvg: parsed.fpsAvg,
          fpsMax: parsed.fpsMax ?? null,
          fpsMin: parsed.fpsMin ?? null,
          fps1Low: parsed.fps1Low,
          fps01Low: parsed.fps01Low ?? null,
          frametimes: Array.isArray(parsed.frametimes) ? parsed.frametimes : [],
          source: cachedSourceKind,
          reason: null,
        };
        return lastParsedSample;
      } finally {
        await fh.close();
      }
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : '';
      if (code === 'EACCES' || code === 'EPERM') {
        return buildUnavailable(
          'permission_required',
          'Permission denied reading configured FPS telemetry log',
          cleanPath
        );
      }
      return buildUnavailable(
        'error',
        'Configured FPS telemetry file could not be read',
        cleanPath
      );
    }
  }

  function startWatching({ targetPath, onChange }) {
    const clean = typeof targetPath === 'string' ? targetPath.trim() : '';
    if (!clean) {
      stopWatching();
      return false;
    }
    if (activeWatcher && watchedTarget === clean) {
      return true;
    }
    stopWatching();
    try {
      if (!fs.existsSync(clean)) return false;
      activeWatcher = fs.watch(clean, { persistent: false }, () => {
        if (typeof onChange === 'function') {
          onChange(clean);
        }
      });
      activeWatcher.on?.('error', () => {
        stopWatching();
      });
      watchedTarget = clean;
      return true;
    } catch {
      stopWatching();
      return false;
    }
  }

  function stopWatching() {
    if (activeWatcher) {
      try {
        activeWatcher.close();
      } catch {
        // ignore close error
      }
      activeWatcher = null;
    }
    watchedTarget = '';
  }

  return {
    sample,
    startWatching,
    stopWatching,
    isWatching: () => Boolean(activeWatcher),
  };
}

module.exports = {
  computeFpsStatsFromFrametimes,
  parseExternalTelemetryTail,
  parseCsvColumnIndices,
  parseCsvDataRow,
  isMetricCsvHeaderLine,
  isMangoHudMetadataHeaderLine,
  splitCsvRow,
  findNewestActiveCsvInDir,
  createFpsProbe,
};
