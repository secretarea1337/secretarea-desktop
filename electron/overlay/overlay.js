(() => {
  const rootEl = document.getElementById('overlay-root');
  const headerEl = document.getElementById('overlay-header');
  const titleEl = document.getElementById('overlay-title');
  const clockEl = document.getElementById('overlay-clock');
  const statusEl = document.getElementById('overlay-status');
  const gridEl = document.getElementById('overlay-grid');
  const richEl = document.getElementById('overlay-rich');

  const METRIC_LABELS = {
    fps: 'FPS',
    frametime: 'FRAME',
    fps_avg: 'AVG',
    fps_1_low: '1% LOW',
    cpu_usage: 'CPU',
    cpu_temp: 'CPU T',
    cpu_freq: 'CPU CLK',
    gpu_usage: 'GPU',
    gpu_temp: 'GPU T',
    gpu_freq: 'GPU CLK',
    gpu_power: 'GPU PWR',
    vram_usage: 'VRAM',
    ram_usage: 'RAM',
    net_down: 'NET ↓',
    net_up: 'NET ↑',
  };

  const FONT_STACKS = {
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    display: '"Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    inter: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  };

  const WEIGHT_MAP = {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
  };

  const SHADOW_MAP = {
    none: 'none',
    subtle: '0 4px 12px rgba(0, 0, 0, 0.25)',
    medium: '0 10px 28px rgba(0, 0, 0, 0.4)',
    strong: '0 16px 40px rgba(0, 0, 0, 0.62)',
  };

  let currentConfig = null;
  let lastPacket = null;
  let richRefs = null;
  const rowRefs = new Map();
  const sparkHistory = new Map();
  const cpuUtilHistory = [];
  const gpuUtilHistory = [];
  const ftWaveHistory = [];
  const MAX_SPARK_POINTS = 28;
  const MAX_HIST_BARS = 18;
  const MAX_FT_POINTS = 48;

  function formatLiveClock() {
    const now = new Date();
    const dateStr = now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: '2-digit',
    });
    const timeStr = now.toLocaleTimeString(undefined, {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return `${dateStr} · ${timeStr}`;
  }

  function updateAllClockDisplays() {
    const visual = currentConfig?.profile?.visual;
    const showClock = visual?.showDateTime !== false;
    const text = showClock ? formatLiveClock() : '';
    if (clockEl) {
      clockEl.textContent = text;
      clockEl.style.display = showClock ? '' : 'none';
    }
    if (richRefs?.dtStrip && richRefs?.dtClock) {
      richRefs.dtStrip.style.display = showClock ? 'flex' : 'none';
      if (showClock) {
        richRefs.dtClock.textContent = text;
      }
    }
  }

  setInterval(updateAllClockDisplays, 1000);

  function formatSpeed(bps) {
    if (typeof bps !== 'number' || !Number.isFinite(bps) || bps < 0) return 'N/A';
    if (bps < 1024) return `${Math.round(bps)} B/s`;
    const mb = bps / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB/s`;
    const kb = bps / 1024;
    return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB/s`;
  }

  function formatGb(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'N/A';
    return `${(bytes / 1024 ** 3).toFixed(1)}`;
  }

  function isFiniteNum(val) {
    return typeof val === 'number' && Number.isFinite(val);
  }

  function deriveCpuVendorTag(packet) {
    const name = `${packet?.cpuVendor || ''} ${packet?.cpuName || ''}`.toLowerCase();
    if (name.includes('ryzen') || name.includes('amd') || name.includes('epyc')) {
      return 'AMD RYZEN';
    }
    if (name.includes('intel') || name.includes('core') || name.includes('xeon')) {
      return 'INTEL CORE';
    }
    return packet?.cpuVendor ? String(packet.cpuVendor).toUpperCase().slice(0, 12) : 'CPU';
  }

  function deriveGpuVendorTag(packet) {
    const name = `${packet?.gpuVendor || ''} ${packet?.gpuName || ''}`.toLowerCase();
    if (name.includes('nvidia') || name.includes('geforce') || name.includes('rtx') || name.includes('gtx')) {
      return 'NVIDIA';
    }
    if (name.includes('amd') || name.includes('radeon') || name.includes('ati')) {
      return 'AMD';
    }
    if (name.includes('intel') || name.includes('arc')) {
      return 'INTEL';
    }
    return packet?.gpuVendor ? String(packet.gpuVendor).toUpperCase().slice(0, 12) : 'GPU';
  }

  function shortHardwareName(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    const cleaned = raw
      .replace(/nvidia\s+geforce\s+/i, '')
      .replace(/amd\s+radeon\(tm\)\s+/i, '')
      .replace(/amd\s+radeon\s+/i, '')
      .replace(/intel\(r\)\s+core\(tm\)\s+/i, '')
      .replace(/\s+processor$/i, '')
      .trim();
    return (cleaned || raw).slice(0, 14);
  }

  function unavailableStateFor(id, packet) {
    const rawState = packet?.metricStates?.[id];
    const state =
      rawState === 'unsupported' || rawState === 'permission_required' || rawState === 'error'
        ? rawState
        : 'unavailable';
    if (state === 'unsupported') {
      return { text: 'UNSUPP', numeric: null, available: false, state };
    }
    if (state === 'permission_required') {
      return { text: 'PERM REQ', numeric: null, available: false, state };
    }
    if (state === 'error') {
      return { text: 'ERROR', numeric: null, available: false, state };
    }
    if (id === 'fps' || id === 'frametime' || id === 'fps_avg' || id === 'fps_1_low') {
      if (packet?.fpsProviderInstalled === false) {
        return { text: 'NO SRC', numeric: null, available: false, state: 'unavailable' };
      }
      if (!packet?.activeGameTitle) {
        return { text: 'NO GAME', numeric: null, available: false, state: 'unavailable' };
      }
      return { text: 'WAIT...', numeric: null, available: false, state: 'unavailable' };
    }
    return { text: 'UNAVAIL', numeric: null, available: false, state: 'unavailable' };
  }

  function extractMetricDisplay(id, packet) {
    if (!packet) return { text: '--', numeric: null, available: false, state: 'unavailable' };
    switch (id) {
      case 'fps':
        return isFiniteNum(packet.fps)
          ? { text: `${Math.round(packet.fps)}`, numeric: packet.fps, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'frametime':
        return isFiniteNum(packet.frametimeMs)
          ? { text: `${packet.frametimeMs.toFixed(1)} ms`, numeric: packet.frametimeMs, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'fps_avg':
        return isFiniteNum(packet.fpsAvg)
          ? { text: `${Math.round(packet.fpsAvg)}`, numeric: packet.fpsAvg, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'fps_1_low':
        return isFiniteNum(packet.fps1Low)
          ? { text: `${Math.round(packet.fps1Low)}`, numeric: packet.fps1Low, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_usage':
        return isFiniteNum(packet.cpuUsage)
          ? { text: `${Math.round(packet.cpuUsage)}%`, numeric: packet.cpuUsage, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_temp':
        return isFiniteNum(packet.cpuTemp)
          ? { text: `${Math.round(packet.cpuTemp)}°C`, numeric: packet.cpuTemp, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_freq':
        return isFiniteNum(packet.cpuFreqGhz)
          ? { text: `${packet.cpuFreqGhz.toFixed(2)} GHz`, numeric: packet.cpuFreqGhz, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_usage':
        return isFiniteNum(packet.gpuUsage)
          ? { text: `${Math.round(packet.gpuUsage)}%`, numeric: packet.gpuUsage, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_temp':
        return isFiniteNum(packet.gpuTemp)
          ? { text: `${Math.round(packet.gpuTemp)}°C`, numeric: packet.gpuTemp, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_freq':
        return isFiniteNum(packet.gpuFreqMhz)
          ? { text: `${Math.round(packet.gpuFreqMhz)} MHz`, numeric: packet.gpuFreqMhz, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_power':
        return isFiniteNum(packet.gpuPowerW)
          ? { text: `${packet.gpuPowerW.toFixed(0)} W`, numeric: packet.gpuPowerW, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'vram_usage': {
        if (isFiniteNum(packet.vramUsedMB) && isFiniteNum(packet.vramTotalMB) && packet.vramTotalMB > 0) {
          const pct = (packet.vramUsedMB / packet.vramTotalMB) * 100;
          return {
            text: `${(packet.vramUsedMB / 1024).toFixed(1)}/${(packet.vramTotalMB / 1024).toFixed(1)} GB`,
            numeric: pct,
            available: true,
            state: 'live',
          };
        }
        if (isFiniteNum(packet.vramUsedMB)) {
          return { text: `${(packet.vramUsedMB / 1024).toFixed(1)} GB`, numeric: packet.vramUsedMB, available: true, state: 'live' };
        }
        return unavailableStateFor(id, packet);
      }
      case 'ram_usage': {
        if (isFiniteNum(packet.ramUsedBytes) && isFiniteNum(packet.ramTotalBytes) && packet.ramTotalBytes > 0) {
          return {
            text: `${formatGb(packet.ramUsedBytes)}/${formatGb(packet.ramTotalBytes)} GB`,
            numeric: packet.ramUsagePercent ?? (packet.ramUsedBytes / packet.ramTotalBytes) * 100,
            available: true,
            state: 'live',
          };
        }
        if (isFiniteNum(packet.ramUsagePercent)) {
          return { text: `${Math.round(packet.ramUsagePercent)}%`, numeric: packet.ramUsagePercent, available: true, state: 'live' };
        }
        return unavailableStateFor(id, packet);
      }
      case 'net_down':
        return isFiniteNum(packet.netDownBytesPerSec)
          ? { text: formatSpeed(packet.netDownBytesPerSec), numeric: packet.netDownBytesPerSec / 1024, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'net_up':
        return isFiniteNum(packet.netUpBytesPerSec)
          ? { text: formatSpeed(packet.netUpBytesPerSec), numeric: packet.netUpBytesPerSec / 1024, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      default:
        return unavailableStateFor(id, packet);
    }
  }

  function drawSparkline(canvas, samples, color) {
    if (!canvas || !samples || samples.length < 2) return;
    const width = canvas.clientWidth || 180;
    const height = canvas.clientHeight || 16;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    let min = Infinity;
    let max = -Infinity;
    for (const v of samples) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = Math.max(1, max - min);
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const count = samples.length;
    for (let i = 0; i < count; i += 1) {
      const x = (i / Math.max(1, count - 1)) * (width - 2) + 1;
      const y = height - 2 - ((samples[i] - min) / span) * (height - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function drawSteppedHistogram(canvas, samples, fillColor) {
    if (!canvas) return;
    const width = canvas.clientWidth || 170;
    const height = canvas.clientHeight || 28;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(0, height - 1, width, 1);

    if (!samples || samples.length === 0) return;

    const slots = MAX_HIST_BARS;
    const stepW = width / slots;
    const startOffset = slots - samples.length;
    ctx.fillStyle = fillColor;
    for (let i = 0; i < samples.length; i += 1) {
      const pct = Math.max(0, Math.min(100, Number(samples[i]) || 0));
      const barH = Math.max(2, (pct / 100) * (height - 2));
      const x = (startOffset + i) * stepW;
      const w = Math.ceil(stepW) + 0.5;
      ctx.fillRect(x, height - barH, w, barH);
    }
  }

  function drawFrametimeWave(canvas, samples, strokeColor) {
    if (!canvas) return;
    const width = canvas.clientWidth || 256;
    const height = canvas.clientHeight || 24;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const baseY = height - 5;
    if (!samples || samples.length < 2) {
      ctx.beginPath();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.25;
      ctx.moveTo(0, baseY);
      ctx.lineTo(width, baseY);
      ctx.stroke();
      return;
    }

    let min = Infinity;
    let max = -Infinity;
    for (const v of samples) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = Math.max(2, max - min);
    ctx.beginPath();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.35;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const count = samples.length;
    for (let i = 0; i < count; i += 1) {
      const x = (i / Math.max(1, count - 1)) * (width - 2) + 1;
      const norm = (samples[i] - min) / span;
      const y = height - 3 - norm * (height - 7);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function buildDtStrip() {
    const strip = makeEl('div', 'ov-dt-strip');
    const dtClock = makeEl('span', 'ov-dt-clock', formatLiveClock());
    const dtState = makeEl('span', 'ov-dt-state', 'LIVE');
    strip.appendChild(dtClock);
    strip.appendChild(dtState);
    return { dtStrip: strip, dtClock, dtState };
  }

  function buildTelemetryCardDom() {
    richEl.textContent = '';
    const dt = buildDtStrip();
    const card = makeEl('div', 'ov-card-telemetry');
    card.appendChild(dt.dtStrip);

    // Top row: FPS / Frametime left + 5 progress bars right
    const top = makeEl('div', 'ov-tc-top');
    const fpsCol = makeEl('div', 'ov-tc-fps-col');
    const fpsVal = makeEl('div', 'ov-tc-fps-val is-na', 'N/A');
    const divider = makeEl('div', 'ov-tc-divider');
    const ftVal = makeEl('div', 'ov-tc-ft-val is-na', '--');
    const ftLbl = makeEl('div', 'ov-tc-ft-label', 'FRAME TIME');
    fpsCol.appendChild(fpsVal);
    fpsCol.appendChild(divider);
    fpsCol.appendChild(ftVal);
    fpsCol.appendChild(ftLbl);
    top.appendChild(fpsCol);

    const barsWrap = makeEl('div', 'ov-tc-bars');
    const barDefs = [
      { key: 'avg', label: 'AVG', fill: '#7c5dfa', valColor: '#ffffff' },
      { key: 'max', label: 'MAX', fill: '#9ef075', valColor: '#ffffff' },
      { key: 'min', label: 'MIN', fill: '#58b4e8', valColor: '#fb923c' },
      { key: 'p1', label: '1%', fill: '#ffffff', valColor: '#eab308' },
      { key: 'p01', label: '0.1%', fill: '#525866', valColor: '#eab308' },
    ];
    const barRefs = {};
    for (const def of barDefs) {
      const row = makeEl('div', 'ov-tc-bar-row');
      const lbl = makeEl('span', 'ov-tc-bar-lbl', def.label);
      const track = makeEl('div', 'ov-tc-bar-track');
      const fill = makeEl('div', 'ov-tc-bar-fill');
      fill.style.background = def.fill;
      track.appendChild(fill);
      const val = makeEl('span', 'ov-tc-bar-val', '--');
      val.style.color = def.valColor;
      row.appendChild(lbl);
      row.appendChild(track);
      row.appendChild(val);
      barsWrap.appendChild(row);
      barRefs[def.key] = { fill, val };
    }
    top.appendChild(barsWrap);
    card.appendChild(top);

    // RAM copper bar
    const ramBar = makeEl('div', 'ov-tc-ram');
    const ramFill = makeEl('div', 'ov-tc-ram-fill');
    const ramTotalText = makeEl('span', 'ov-tc-ram-text', 'RAM N/A');
    const ramUsedText = makeEl('span', 'ov-tc-ram-text', 'N/A');
    ramBar.appendChild(ramFill);
    ramBar.appendChild(ramTotalText);
    ramBar.appendChild(ramUsedText);
    card.appendChild(ramBar);

    // CPU block
    const cpuBlock = makeEl('div', 'ov-tc-proc');
    const cpuLeft = makeEl('div', 'ov-tc-proc-left');
    const cpuVendor = makeEl('div', 'ov-tc-vendor is-cpu', 'CPU');
    const cpuTemp = makeEl('div', 'ov-tc-temp is-cpu', 'N/A');
    cpuLeft.appendChild(cpuVendor);
    cpuLeft.appendChild(cpuTemp);
    const cpuRight = makeEl('div', 'ov-tc-proc-right');
    const cpuLoadRow = makeEl('div', 'ov-tc-load-row');
    cpuLoadRow.appendChild(makeEl('span', 'ov-tc-load-lbl', 'CPU LOAD'));
    const cpuLoadVal = makeEl('span', 'ov-tc-load-val', 'N/A');
    cpuLoadRow.appendChild(cpuLoadVal);
    const cpuCanvas = makeEl('canvas', 'ov-tc-hist-canvas');
    cpuRight.appendChild(cpuLoadRow);
    cpuRight.appendChild(cpuCanvas);
    cpuBlock.appendChild(cpuLeft);
    cpuBlock.appendChild(cpuRight);
    card.appendChild(cpuBlock);

    // GPU block
    const gpuBlock = makeEl('div', 'ov-tc-proc');
    const gpuLeft = makeEl('div', 'ov-tc-proc-left');
    const gpuVendor = makeEl('div', 'ov-tc-vendor is-gpu', 'GPU');
    const gpuTemp = makeEl('div', 'ov-tc-temp is-gpu', 'N/A');
    gpuLeft.appendChild(gpuVendor);
    gpuLeft.appendChild(gpuTemp);
    const gpuRight = makeEl('div', 'ov-tc-proc-right');
    const gpuLoadRow = makeEl('div', 'ov-tc-load-row');
    gpuLoadRow.appendChild(makeEl('span', 'ov-tc-load-lbl', 'GPU LOAD'));
    const gpuLoadVal = makeEl('span', 'ov-tc-load-val', 'N/A');
    gpuLoadRow.appendChild(gpuLoadVal);
    const gpuCanvas = makeEl('canvas', 'ov-tc-hist-canvas');
    gpuRight.appendChild(gpuLoadRow);
    gpuRight.appendChild(gpuCanvas);
    gpuBlock.appendChild(gpuLeft);
    gpuBlock.appendChild(gpuRight);
    card.appendChild(gpuBlock);

    richEl.appendChild(card);
    return {
      mode: 'telemetry_card',
      ...dt,
      fpsVal,
      ftVal,
      barRefs,
      ramFill,
      ramTotalText,
      ramUsedText,
      cpuVendor,
      cpuTemp,
      cpuLoadVal,
      cpuCanvas,
      gpuVendor,
      gpuTemp,
      gpuLoadVal,
      gpuCanvas,
    };
  }

  function makeClassicRow(lblClass, labelText) {
    const row = makeEl('div', 'ov-co-row');
    const lbl = makeEl('span', lblClass, labelText);
    const col1 = makeEl('span', 'ov-co-val-yellow', '');
    const col2 = makeEl('span', 'ov-co-val-yellow', '');
    row.appendChild(lbl);
    row.appendChild(col1);
    row.appendChild(col2);
    return { row, lbl, col1, col2 };
  }

  function setValUnit(el, valueText, unitText, unitClass) {
    el.textContent = '';
    if (valueText === null || valueText === undefined || valueText === '') return;
    el.appendChild(document.createTextNode(String(valueText)));
    if (unitText) {
      el.appendChild(makeEl('span', unitClass || 'ov-co-unit', unitText));
    }
  }

  function buildClassicOsdDom() {
    richEl.textContent = '';
    const dt = buildDtStrip();
    const card = makeEl('div', 'ov-card-classic');
    card.appendChild(dt.dtStrip);

    // GPU Section
    const gpuSec = makeEl('div', 'ov-co-section');
    const gpuHead = makeClassicRow('ov-co-lbl-gpu', 'GPU');
    const gpuPwr = makeClassicRow('ov-co-lbl-gpu', 'power');
    const gpuClk = makeClassicRow('ov-co-lbl-gpu', 'C-clock');
    const gpuVram = makeClassicRow('ov-co-lbl-gpu', 'VRAM');
    const gpuMem = makeClassicRow('ov-co-lbl-gpu', 'M-clock');
    const gpuFan = makeClassicRow('ov-co-lbl-gpu', 'Fanspeed');
    [gpuHead, gpuPwr, gpuClk, gpuVram, gpuMem, gpuFan].forEach((r) => gpuSec.appendChild(r.row));
    card.appendChild(gpuSec);

    // CPU / RAM Section
    const cpuSec = makeEl('div', 'ov-co-section');
    const cpuHead = makeClassicRow('ov-co-lbl-cpu', 'CPU');
    const cpuClk = makeClassicRow('ov-co-lbl-cpu', 'Clock');
    const cpuPwr = makeClassicRow('ov-co-lbl-cpu', 'power');
    const cpuRam = makeClassicRow('ov-co-lbl-cpu', 'RAM');
    [cpuHead, cpuClk, cpuPwr, cpuRam].forEach((r) => cpuSec.appendChild(r.row));
    card.appendChild(cpuSec);

    // FPS Section
    const fpsSec = makeEl('div', 'ov-co-section');
    const fpsLow = makeClassicRow('ov-co-lbl-fps', 'Low 1%');
    fpsLow.col1.className = 'ov-co-val-white';
    const fpsAvg = makeClassicRow('ov-co-lbl-fps', 'AVG.');
    fpsAvg.col1.className = 'ov-co-val-white';
    const fpsCur = makeClassicRow('ov-co-lbl-fps', 'FPS');
    fpsCur.col1.className = 'ov-co-val-white';
    fpsSec.appendChild(fpsLow.row);
    fpsSec.appendChild(fpsAvg.row);
    fpsSec.appendChild(fpsCur.row);

    const ftMeta = makeEl('div', 'ov-co-ft-meta');
    ftMeta.appendChild(makeEl('div', 'ov-co-ft-lbl', 'Frametime'));
    const ftMs = makeEl('div', 'ov-co-ft-ms', 'N/A');
    ftMeta.appendChild(ftMs);
    const waveCanvas = makeEl('canvas', 'ov-co-wave-canvas');
    ftMeta.appendChild(waveCanvas);
    fpsSec.appendChild(ftMeta);
    card.appendChild(fpsSec);

    richEl.appendChild(card);
    return {
      mode: 'classic_osd',
      ...dt,
      gpuHead,
      gpuPwr,
      gpuClk,
      gpuVram,
      gpuMem,
      gpuFan,
      cpuHead,
      cpuClk,
      cpuPwr,
      cpuRam,
      fpsLow,
      fpsAvg,
      fpsCur,
      ftMs,
      waveCanvas,
    };
  }

  function applyConfig(payload) {
    if (!payload || !payload.profile) return;
    currentConfig = payload;
    const { profile } = payload;
    const v = profile.visual || {};
    const pos = profile.position || {};
    const theme = v.theme || 'glass';

    rootEl.dataset.theme = theme;
    rootEl.dataset.layout = v.layoutMode || 'detailed';
    rootEl.classList.toggle('is-interactive', !pos.clickThrough);

    const style = rootEl.style;
    style.setProperty('--ov-bg', v.backgroundColor || 'rgba(13, 19, 29, 0.72)');
    style.setProperty('--ov-text', v.textColor || '#f1f5f9');
    style.setProperty('--ov-muted', v.mutedColor || '#94a3b8');
    style.setProperty('--ov-accent', v.accentColor || '#38bdf8');
    style.setProperty('--ov-graph', v.graphColor || v.accentColor || '#38bdf8');
    style.setProperty('--ov-warn', v.warningColor || '#f59e0b');
    style.setProperty('--ov-crit', v.criticalColor || '#fb7185');
    style.setProperty('--ov-border', v.borderColor || 'rgba(148, 163, 184, 0.24)');
    style.setProperty('--ov-opacity', String((Number(v.opacity) || 90) / 100));
    style.setProperty('--ov-blur', `${Number(v.blurIntensity) || 0}px`);
    style.setProperty('--ov-radius', `${Number(v.borderRadius) || 10}px`);
    style.setProperty('--ov-border-w', `${Number(v.borderWidth) ?? 1}px`);
    style.setProperty('--ov-pad', `${Number(v.padding) || 10}px`);
    style.setProperty('--ov-gap', `${Number(v.rowGap) || 6}px`);
    style.setProperty('--ov-font-size', `${Number(v.fontSize) || 12}px`);
    style.setProperty('--ov-font-weight', WEIGHT_MAP[v.fontWeight] || '600');
    style.setProperty('--ov-font-family', FONT_STACKS[v.fontFamily] || FONT_STACKS.mono);
    style.setProperty('--ov-shadow', SHADOW_MAP[v.shadowIntensity] || SHADOW_MAP.medium);

    if (theme === 'telemetry_card' || theme === 'classic_osd') {
      headerEl.classList.add('is-hidden');
      gridEl.classList.add('is-hidden');
      richEl.classList.remove('is-hidden');
      if (!richRefs || richRefs.mode !== theme) {
        richRefs = theme === 'telemetry_card' ? buildTelemetryCardDom() : buildClassicOsdDom();
      }
      updateAllClockDisplays();
      if (lastPacket) applyPacket(lastPacket);
      return;
    }

    // Generic grid layout
    richEl.classList.add('is-hidden');
    richEl.textContent = '';
    richRefs = null;
    gridEl.classList.remove('is-hidden');

    const enabledMetrics = (profile.metrics || []).filter((m) => m.enabled);
    const colCount =
      v.columns === 1 || v.columns === 2 || v.columns === 3
        ? v.columns
        : v.layoutMode === 'compact'
        ? Math.min(4, Math.max(2, enabledMetrics.length))
        : 1;
    style.setProperty('--ov-cols', String(colCount));

    headerEl.classList.toggle('is-hidden', v.showHeader === false);
    if (titleEl) {
      titleEl.textContent = lastPacket?.activeGameTitle || profile.name || 'PERFORMANCE';
    }
    updateAllClockDisplays();

    gridEl.textContent = '';
    rowRefs.clear();

    for (const m of enabledMetrics) {
      const row = document.createElement('div');
      const wantsGraph = Boolean(v.showGraphs && m.showGraph && v.layoutMode !== 'compact');
      row.className = wantsGraph ? 'metric-row has-graph' : 'metric-row';

      const top = document.createElement('div');
      top.className = 'metric-top';

      if (v.showMetricLabels !== false) {
        const labelEl = document.createElement('span');
        labelEl.className = 'metric-label';
        labelEl.textContent = METRIC_LABELS[m.id] || m.id.toUpperCase();
        top.appendChild(labelEl);
      }

      const valEl = document.createElement('span');
      valEl.className = 'metric-value';
      valEl.textContent = '--';
      if (m.colorOverride) {
        valEl.style.setProperty('--ov-metric-color', m.colorOverride);
      }
      top.appendChild(valEl);
      row.appendChild(top);

      let canvasEl = null;
      if (wantsGraph) {
        canvasEl = document.createElement('canvas');
        canvasEl.className = 'metric-canvas';
        row.appendChild(canvasEl);
      }

      gridEl.appendChild(row);
      rowRefs.set(m.id, { metric: m, row, valEl, canvasEl });
    }

    if (lastPacket) {
      applyPacket(lastPacket);
    }
  }

  function applyRichTelemetryCard(packet) {
    const r = richRefs;
    if (!r) return;
    const paused = Boolean(packet.monitoringPaused || currentConfig?.monitoringPaused);
    r.dtState.textContent = paused ? 'PAUSED' : packet.activeGameTitle ? 'LIVE' : 'IDLE';
    r.dtState.classList.toggle('is-paused', paused);

    const fps = isFiniteNum(packet.fps) ? Math.round(packet.fps) : null;
    r.fpsVal.textContent = fps !== null ? String(fps) : 'N/A';
    r.fpsVal.classList.toggle('is-na', fps === null);

    const ft = isFiniteNum(packet.frametimeMs) ? packet.frametimeMs.toFixed(1) : null;
    r.ftVal.textContent = ft !== null ? ft : '--';
    r.ftVal.classList.toggle('is-na', ft === null);

    const avg = isFiniteNum(packet.fpsAvg) ? Math.round(packet.fpsAvg) : null;
    const max = isFiniteNum(packet.fpsMax) ? Math.round(packet.fpsMax) : null;
    const min = isFiniteNum(packet.fpsMin) ? Math.round(packet.fpsMin) : null;
    const p1 = isFiniteNum(packet.fps1Low) ? Math.round(packet.fps1Low) : null;
    const p01 = isFiniteNum(packet.fps01Low) ? Math.round(packet.fps01Low) : null;
    const scaleCap = Math.max(max || 0, fps || 0, avg || 0, 120);

    const updateBar = (key, num) => {
      const ref = r.barRefs[key];
      if (!ref) return;
      if (num === null) {
        ref.val.textContent = 'N/A';
        ref.fill.style.width = '0%';
      } else {
        ref.val.textContent = String(num);
        const pct = Math.max(4, Math.min(100, Math.round((num / scaleCap) * 100)));
        ref.fill.style.width = `${pct}%`;
      }
    };
    updateBar('avg', avg);
    updateBar('max', max);
    updateBar('min', min);
    updateBar('p1', p1);
    updateBar('p01', p01);

    if (isFiniteNum(packet.ramUsedBytes) && isFiniteNum(packet.ramTotalBytes) && packet.ramTotalBytes > 0) {
      const totalGb = Math.round(packet.ramTotalBytes / 1024 ** 3);
      const usedGb = (packet.ramUsedBytes / 1024 ** 3).toFixed(1);
      const pct = Math.max(0, Math.min(100, (packet.ramUsedBytes / packet.ramTotalBytes) * 100));
      r.ramTotalText.textContent = `RAM ${totalGb}GB`;
      r.ramUsedText.textContent = `${usedGb}GB`;
      r.ramFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      r.ramTotalText.textContent = 'RAM N/A';
      r.ramUsedText.textContent = 'N/A';
      r.ramFill.style.width = '0%';
    }

    r.cpuVendor.textContent = deriveCpuVendorTag(packet);
    r.cpuTemp.textContent = isFiniteNum(packet.cpuTemp) ? `${Math.round(packet.cpuTemp)}°C` : 'N/A';
    r.cpuLoadVal.textContent = isFiniteNum(packet.cpuUsage) ? `${Math.round(packet.cpuUsage)}%` : 'N/A';
    drawSteppedHistogram(r.cpuCanvas, cpuUtilHistory, '#ef3340');

    r.gpuVendor.textContent = deriveGpuVendorTag(packet);
    r.gpuTemp.textContent = isFiniteNum(packet.gpuTemp) ? `${Math.round(packet.gpuTemp)}°C` : 'N/A';
    r.gpuLoadVal.textContent = isFiniteNum(packet.gpuUsage) ? `${Math.round(packet.gpuUsage)}%` : 'N/A';
    drawSteppedHistogram(r.gpuCanvas, gpuUtilHistory, '#9ef075');
  }

  function applyRichClassicOsd(packet) {
    const r = richRefs;
    if (!r) return;
    const paused = Boolean(packet.monitoringPaused || currentConfig?.monitoringPaused);
    r.dtState.textContent = paused ? 'PAUSED' : packet.activeGameTitle ? 'LIVE' : 'IDLE';
    r.dtState.classList.toggle('is-paused', paused);

    r.gpuHead.lbl.textContent = shortHardwareName(packet.gpuName, 'GPU');
    setValUnit(r.gpuHead.col1, isFiniteNum(packet.gpuUsage) ? Math.round(packet.gpuUsage) : 'N/A', isFiniteNum(packet.gpuUsage) ? '%' : '');
    setValUnit(r.gpuHead.col2, isFiniteNum(packet.gpuTemp) ? Math.round(packet.gpuTemp) : '', isFiniteNum(packet.gpuTemp) ? '°C' : '');

    setValUnit(r.gpuPwr.col1, isFiniteNum(packet.gpuPowerW) ? packet.gpuPowerW.toFixed(1) : 'N/A', isFiniteNum(packet.gpuPowerW) ? ' W' : '');
    setValUnit(r.gpuClk.col1, isFiniteNum(packet.gpuFreqMhz) ? Math.round(packet.gpuFreqMhz) : 'N/A', isFiniteNum(packet.gpuFreqMhz) ? ' MHz' : '');
    setValUnit(r.gpuVram.col1, isFiniteNum(packet.vramUsedMB) ? Math.round(packet.vramUsedMB) : 'N/A', isFiniteNum(packet.vramUsedMB) ? ' MB' : '');
    setValUnit(r.gpuMem.col1, isFiniteNum(packet.gpuMemClockMhz) ? Math.round(packet.gpuMemClockMhz) : 'N/A', isFiniteNum(packet.gpuMemClockMhz) ? ' MHz' : '');
    setValUnit(r.gpuFan.col1, isFiniteNum(packet.gpuFanPct) ? Math.round(packet.gpuFanPct) : 'N/A', isFiniteNum(packet.gpuFanPct) ? '%' : '');
    setValUnit(r.gpuFan.col2, isFiniteNum(packet.gpuFanRpm) ? Math.round(packet.gpuFanRpm) : '', isFiniteNum(packet.gpuFanRpm) ? ' RPM' : '');

    r.cpuHead.lbl.textContent = shortHardwareName(packet.cpuName, 'CPU');
    setValUnit(r.cpuHead.col1, isFiniteNum(packet.cpuUsage) ? Math.round(packet.cpuUsage) : 'N/A', isFiniteNum(packet.cpuUsage) ? '%' : '');
    const cpuMhz = isFiniteNum(packet.cpuFreqGhz) ? Math.round(packet.cpuFreqGhz * 1000) : null;
    setValUnit(r.cpuClk.col1, cpuMhz !== null ? cpuMhz : 'N/A', cpuMhz !== null ? ' MHz' : '');
    setValUnit(r.cpuClk.col2, isFiniteNum(packet.cpuTemp) ? Math.round(packet.cpuTemp) : '', isFiniteNum(packet.cpuTemp) ? '°C' : '');
    setValUnit(r.cpuPwr.col1, isFiniteNum(packet.cpuPowerW) ? Math.round(packet.cpuPowerW) : 'N/A', isFiniteNum(packet.cpuPowerW) ? ' W' : '');
    const ramMb = isFiniteNum(packet.ramUsedBytes) ? Math.round(packet.ramUsedBytes / (1024 * 1024)) : null;
    setValUnit(r.cpuRam.col1, ramMb !== null ? ramMb : 'N/A', ramMb !== null ? ' MB' : '');

    setValUnit(r.fpsLow.col1, isFiniteNum(packet.fps1Low) ? Math.round(packet.fps1Low) : 'N/A', isFiniteNum(packet.fps1Low) ? ' FPS' : '', 'ov-co-unit-fps');
    setValUnit(r.fpsAvg.col1, isFiniteNum(packet.fpsAvg) ? Math.round(packet.fpsAvg) : 'N/A', isFiniteNum(packet.fpsAvg) ? ' FPS' : '', 'ov-co-unit-fps');
    setValUnit(r.fpsCur.col1, isFiniteNum(packet.fps) ? Math.round(packet.fps) : 'N/A', isFiniteNum(packet.fps) ? ' FPS' : '', 'ov-co-unit-fps');

    r.ftMs.textContent = isFiniteNum(packet.frametimeMs) ? `${packet.frametimeMs.toFixed(1)} ms` : 'N/A';
    const waveSeries =
      Array.isArray(packet.ftSeries) && packet.ftSeries.length >= 2 ? packet.ftSeries : ftWaveHistory;
    drawFrametimeWave(r.waveCanvas, waveSeries, '#f87171');
  }

  function applyPacket(packet) {
    if (!packet) return;
    lastPacket = packet;

    if (isFiniteNum(packet.cpuUsage)) {
      cpuUtilHistory.push(packet.cpuUsage);
      if (cpuUtilHistory.length > MAX_HIST_BARS) cpuUtilHistory.shift();
    }
    if (isFiniteNum(packet.gpuUsage)) {
      gpuUtilHistory.push(packet.gpuUsage);
      if (gpuUtilHistory.length > MAX_HIST_BARS) gpuUtilHistory.shift();
    }
    if (isFiniteNum(packet.frametimeMs)) {
      ftWaveHistory.push(packet.frametimeMs);
      if (ftWaveHistory.length > MAX_FT_POINTS) ftWaveHistory.shift();
    }

    if (!currentConfig?.profile) return;
    const profile = currentConfig.profile;
    const v = profile.visual || {};
    const theme = v.theme || 'glass';

    updateAllClockDisplays();

    if (theme === 'telemetry_card' && richRefs?.mode === 'telemetry_card') {
      applyRichTelemetryCard(packet);
      return;
    }
    if (theme === 'classic_osd' && richRefs?.mode === 'classic_osd') {
      applyRichClassicOsd(packet);
      return;
    }

    if (titleEl) {
      titleEl.textContent = packet.activeGameTitle || profile.name || 'PERFORMANCE';
    }
    if (statusEl) {
      const paused = Boolean(packet.monitoringPaused || currentConfig.monitoringPaused);
      statusEl.textContent = paused ? 'PAUSED' : 'LIVE';
      statusEl.classList.toggle('is-paused', paused);
    }

    for (const [id, ref] of rowRefs.entries()) {
      const info = extractMetricDisplay(id, packet);
      if (!info.available && v.hideUnavailableMetrics) {
        ref.row.style.display = 'none';
        continue;
      }
      ref.row.style.display = '';
      if (ref.valEl.textContent !== info.text) {
        ref.valEl.textContent = info.text;
      }
      const threshold = ref.metric.warningThreshold;
      const isWarn =
        info.available &&
        typeof threshold === 'number' &&
        typeof info.numeric === 'number' &&
        info.numeric >= threshold;
      ref.valEl.classList.toggle('is-warn', Boolean(isWarn));
      ref.valEl.classList.toggle('is-unavailable', !info.available && info.state === 'unavailable');
      ref.valEl.classList.toggle('is-unsupported', info.state === 'unsupported');
      ref.valEl.classList.toggle('is-permission', info.state === 'permission_required');
      ref.valEl.classList.toggle('is-error', info.state === 'error');
      ref.valEl.title =
        info.state === 'live'
          ? ''
          : ['fps', 'frametime', 'fps_avg', 'fps_1_low'].includes(id) && packet.fpsReason
          ? packet.fpsReason
          : info.state;

      if (ref.canvasEl && info.available && typeof info.numeric === 'number') {
        let arr = sparkHistory.get(id);
        if (!arr) {
          arr = [];
          sparkHistory.set(id, arr);
        }
        arr.push(info.numeric);
        if (arr.length > MAX_SPARK_POINTS) {
          arr.shift();
        }
        drawSparkline(
          ref.canvasEl,
          arr,
          isWarn ? v.warningColor || '#f59e0b' : ref.metric.colorOverride || v.graphColor || '#38bdf8'
        );
      }
    }
  }

  // Interactive drag-to-move when click-through is disabled
  let dragging = false;
  let lastScreenX = 0;
  let lastScreenY = 0;

  rootEl.addEventListener('pointerdown', (e) => {
    if (currentConfig?.profile?.position?.clickThrough) return;
    if (e.button !== 0) return;
    dragging = true;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    try {
      rootEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture error
    }
  });

  rootEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.screenX - lastScreenX;
    const dy = e.screenY - lastScreenY;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    void window.secretAreaOverlay?.moveBy?.(dx, dy);
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    void window.secretAreaOverlay?.commitDrag?.();
  };

  rootEl.addEventListener('pointerup', endDrag);
  rootEl.addEventListener('pointercancel', endDrag);

  window.secretAreaOverlay?.onConfig?.(applyConfig);
  window.secretAreaOverlay?.onData?.(applyPacket);
  window.secretAreaOverlay
    ?.getInitialState?.()
    .then((initial) => {
      if (initial?.profile && !currentConfig) {
        applyConfig(initial);
      }
      if (initial?.packet && !lastPacket) {
        applyPacket(initial.packet);
      }
    })
    .catch(() => {});
})();
