(() => {
  const rootEl = document.getElementById('overlay-root');
  const headerEl = document.getElementById('overlay-header');
  const titleEl = document.getElementById('overlay-title');
  const statusEl = document.getElementById('overlay-status');
  const gridEl = document.getElementById('overlay-grid');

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
  const rowRefs = new Map();
  const sparkHistory = new Map();
  const MAX_SPARK_POINTS = 28;

  function formatSpeed(bps) {
    if (typeof bps !== 'number' || !Number.isFinite(bps) || bps < 0) return 'N/A';
    if (bps < 1024) return `${Math.round(bps)} B/s`;
    const mb = bps / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB/s`;
    return `${(bps / 1024).toFixed(kbFloor(bps / 1024))} KB/s`;
  }

  function kbFloor(kb) {
    return kb >= 100 ? 0 : 1;
  }

  function formatGb(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'N/A';
    return `${(bytes / 1024 ** 3).toFixed(1)}`;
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
        return typeof packet.fps === 'number' && Number.isFinite(packet.fps)
          ? { text: `${Math.round(packet.fps)}`, numeric: packet.fps, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'frametime':
        return typeof packet.frametimeMs === 'number' && Number.isFinite(packet.frametimeMs)
          ? { text: `${packet.frametimeMs.toFixed(1)} ms`, numeric: packet.frametimeMs, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'fps_avg':
        return typeof packet.fpsAvg === 'number' && Number.isFinite(packet.fpsAvg)
          ? { text: `${Math.round(packet.fpsAvg)}`, numeric: packet.fpsAvg, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'fps_1_low':
        return typeof packet.fps1Low === 'number' && Number.isFinite(packet.fps1Low)
          ? { text: `${Math.round(packet.fps1Low)}`, numeric: packet.fps1Low, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_usage':
        return typeof packet.cpuUsage === 'number' && Number.isFinite(packet.cpuUsage)
          ? { text: `${Math.round(packet.cpuUsage)}%`, numeric: packet.cpuUsage, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_temp':
        return typeof packet.cpuTemp === 'number' && Number.isFinite(packet.cpuTemp)
          ? { text: `${Math.round(packet.cpuTemp)}°C`, numeric: packet.cpuTemp, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'cpu_freq':
        return typeof packet.cpuFreqGhz === 'number' && Number.isFinite(packet.cpuFreqGhz)
          ? { text: `${packet.cpuFreqGhz.toFixed(2)} GHz`, numeric: packet.cpuFreqGhz, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_usage':
        return typeof packet.gpuUsage === 'number' && Number.isFinite(packet.gpuUsage)
          ? { text: `${Math.round(packet.gpuUsage)}%`, numeric: packet.gpuUsage, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_temp':
        return typeof packet.gpuTemp === 'number' && Number.isFinite(packet.gpuTemp)
          ? { text: `${Math.round(packet.gpuTemp)}°C`, numeric: packet.gpuTemp, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_freq':
        return typeof packet.gpuFreqMhz === 'number' && Number.isFinite(packet.gpuFreqMhz)
          ? { text: `${Math.round(packet.gpuFreqMhz)} MHz`, numeric: packet.gpuFreqMhz, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'gpu_power':
        return typeof packet.gpuPowerW === 'number' && Number.isFinite(packet.gpuPowerW)
          ? { text: `${packet.gpuPowerW.toFixed(0)} W`, numeric: packet.gpuPowerW, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'vram_usage': {
        if (typeof packet.vramUsedMB === 'number' && typeof packet.vramTotalMB === 'number' && packet.vramTotalMB > 0) {
          const pct = (packet.vramUsedMB / packet.vramTotalMB) * 100;
          return {
            text: `${(packet.vramUsedMB / 1024).toFixed(1)}/${(packet.vramTotalMB / 1024).toFixed(1)} GB`,
            numeric: pct,
            available: true,
            state: 'live',
          };
        }
        if (typeof packet.vramUsedMB === 'number' && Number.isFinite(packet.vramUsedMB)) {
          return { text: `${(packet.vramUsedMB / 1024).toFixed(1)} GB`, numeric: packet.vramUsedMB, available: true, state: 'live' };
        }
        return unavailableStateFor(id, packet);
      }
      case 'ram_usage': {
        if (typeof packet.ramUsedBytes === 'number' && typeof packet.ramTotalBytes === 'number' && packet.ramTotalBytes > 0) {
          return {
            text: `${formatGb(packet.ramUsedBytes)}/${formatGb(packet.ramTotalBytes)} GB`,
            numeric: packet.ramUsagePercent ?? (packet.ramUsedBytes / packet.ramTotalBytes) * 100,
            available: true,
            state: 'live',
          };
        }
        if (typeof packet.ramUsagePercent === 'number' && Number.isFinite(packet.ramUsagePercent)) {
          return { text: `${Math.round(packet.ramUsagePercent)}%`, numeric: packet.ramUsagePercent, available: true, state: 'live' };
        }
        return unavailableStateFor(id, packet);
      }
      case 'net_down':
        return typeof packet.netDownBytesPerSec === 'number' && Number.isFinite(packet.netDownBytesPerSec)
          ? { text: formatSpeed(packet.netDownBytesPerSec), numeric: packet.netDownBytesPerSec / 1024, available: true, state: 'live' }
          : unavailableStateFor(id, packet);
      case 'net_up':
        return typeof packet.netUpBytesPerSec === 'number' && Number.isFinite(packet.netUpBytesPerSec)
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

  function applyConfig(payload) {
    if (!payload || !payload.profile) return;
    currentConfig = payload;
    const { profile } = payload;
    const v = profile.visual || {};
    const pos = profile.position || {};

    rootEl.dataset.theme = v.theme || 'glass';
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

    // Rebuild metric DOM nodes only on config update
    gridEl.textContent = '';
    rowRefs.clear();

    for (const m of enabledMetrics) {
      const row = document.createElement('div');
      const wantsGraph = Boolean(v.showGraphs && m.showGraph && v.layoutMode !== 'compact');
      row.className = wantsGraph ? 'metric-row has-graph' : 'metric-row';

      const top = document.createElement('div');
      top.className = 'metric-top';

      let labelEl = null;
      if (v.showMetricLabels !== false) {
        labelEl = document.createElement('span');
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

  function applyPacket(packet) {
    if (!packet) return;
    lastPacket = packet;
    if (!currentConfig?.profile) return;
    const profile = currentConfig.profile;
    const v = profile.visual || {};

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
