import test from 'node:test';
import assert from 'node:assert/strict';
import { getTranslations } from '../src/i18n/translations.ts';
import {
  OVERLAY_METRIC_ORDER,
  applyThemePresetToVisual,
  createDefaultOverlayConfig,
  createDefaultVisualConfig,
  evaluateOverlayMetricSeverity,
  formatOverlayMetricValue,
  loadWebOverlayConfig,
  saveWebOverlayConfig,
} from '../src/services/overlayService.ts';
import type { HardwareMonitorSnapshot, OverlayFpsStatus } from '../src/types.ts';

test('All four localization packs (en, fr, es, ar) include complete non-empty Performance Overlay translations', () => {
  const enOverlay = getTranslations('en').overlay;
  const expectedKeys = Object.keys(enOverlay) as Array<keyof typeof enOverlay>;
  assert.ok(expectedKeys.length >= 60);

  for (const lang of ['en', 'fr', 'es', 'ar'] as const) {
    const pack = getTranslations(lang);
    assert.ok(pack.nav.overlay && pack.nav.overlay.trim().length > 0, `Missing nav.overlay for ${lang}`);
    for (const key of expectedKeys) {
      if (key === 'metricLabels') continue;
      const value = pack.overlay[key];
      assert.equal(typeof value, 'string', `Missing overlay.${String(key)} for ${lang}`);
      assert.ok((value as string).trim().length > 0, `Empty overlay.${String(key)} for ${lang}`);
    }
    assert.equal(Object.keys(pack.overlay.metricLabels).length, OVERLAY_METRIC_ORDER.length);
    for (const metricId of OVERLAY_METRIC_ORDER) {
      const label = pack.overlay.metricLabels[metricId];
      assert.equal(typeof label, 'string', `Missing metricLabels.${metricId} for ${lang}`);
      assert.ok(label.trim().length > 0, `Empty metricLabels.${metricId} for ${lang}`);
    }
  }
});

test('overlayService formatOverlayMetricValue never invents missing values or shows 0 fallback and honors 5 explicit states', () => {
  for (const metricId of OVERLAY_METRIC_ORDER) {
    const empty = formatOverlayMetricValue(metricId, null, null, { usePreviewSamples: false });
    assert.equal(empty.available, false);
    assert.equal(empty.state, 'unavailable');
    assert.equal(empty.text, 'Unavailable');
    assert.notEqual(empty.text, '0');
  }

  const macUnsupported = formatOverlayMetricValue('fps', null, null, {
    usePreviewSamples: false,
    metricStates: {
      fps: { state: 'unsupported', reason: 'macOS native API restriction' },
    },
  });
  assert.equal(macUnsupported.available, false);
  assert.equal(macUnsupported.state, 'unsupported');
  assert.equal(macUnsupported.text, 'Unsupported');

  const etwPerm = formatOverlayMetricValue('fps', null, null, {
    usePreviewSamples: false,
    metricStates: {
      fps: { state: 'permission_required', reason: 'Performance Log Users required' },
    },
  });
  assert.equal(etwPerm.state, 'permission_required');
  assert.equal(etwPerm.text, 'Perm. Required');

  const sampleFps = formatOverlayMetricValue('fps', null, null, { usePreviewSamples: true });
  assert.equal(sampleFps.available, true);
  assert.equal(sampleFps.state, 'live');
  assert.notEqual(sampleFps.text, 'Unavailable');

  const snapshot: HardwareMonitorSnapshot = {
    timestamp: Date.now(),
    platform: 'win32',
    hostname: 'DESKTOP-TEST',
    uptimeSeconds: 3600,
    isMonitoring: true,
    intervalMs: 1000,
    cpu: {
      model: 'Ryzen 7 7800X3D',
      manufacturer: 'AMD',
      usagePercent: 42.4,
      temperatureCelsius: 64.2,
      clockSpeedGhz: 4.85,
      physicalCores: 8,
      logicalThreads: 16,
      powerWatts: 68,
      coreLoads: [],
    },
    ram: {
      totalBytes: 32 * 1024 ** 3,
      usedBytes: 16 * 1024 ** 3,
      availableBytes: 16 * 1024 ** 3,
      usagePercent: 50,
      memoryType: 'DDR5',
      speedMhz: 6000,
    },
    gpus: [
      {
        id: 'gpu-0',
        model: 'NVIDIA GeForce RTX 4080',
        manufacturer: 'NVIDIA',
        utilizationPercent: 91,
        temperatureCelsius: 71,
        vramUsedMB: 8192,
        vramTotalMB: 16384,
        clockSpeedMhz: 2610,
        fanSpeedPercent: 45,
        fanSpeedRpm: 1400,
        powerWatts: 245,
      },
    ],
    storage: [],
    storageTotals: {
      totalBytes: 0,
      usedBytes: 0,
      freeBytes: 0,
      usagePercent: 0,
      readBytesPerSec: 0,
      writeBytesPerSec: 0,
    },
    network: {
      activeInterface: null,
      totalDownloadBytesPerSec: 2_621_440,
      totalUploadBytesPerSec: 524_288,
      interfaces: [],
    },
  };

  const fpsStatus: OverlayFpsStatus = {
    available: true,
    fps: 165,
    frametimeMs: 6.1,
    fpsAvg: 158,
    fps1Low: 118,
    source: 'external_file',
    reason: null,
  };

  assert.equal(formatOverlayMetricValue('fps', snapshot, fpsStatus).text, '165');
  assert.equal(formatOverlayMetricValue('frametime', snapshot, fpsStatus).text, '6.1 ms');
  assert.equal(formatOverlayMetricValue('cpu_usage', snapshot, fpsStatus).text, '42%');
  assert.equal(formatOverlayMetricValue('cpu_temp', snapshot, fpsStatus).text, '64°C');
  assert.equal(formatOverlayMetricValue('cpu_freq', snapshot, fpsStatus).text, '4.85 GHz');
  assert.equal(formatOverlayMetricValue('gpu_usage', snapshot, fpsStatus).text, '91%');
  assert.equal(formatOverlayMetricValue('gpu_power', snapshot, fpsStatus).text, '245 W');
  assert.equal(formatOverlayMetricValue('vram_usage', snapshot, fpsStatus).text, '8.0/16 GB');
  assert.equal(formatOverlayMetricValue('ram_usage', snapshot, fpsStatus).text, '16.0/32 GB');
  assert.equal(formatOverlayMetricValue('net_down', snapshot, fpsStatus).text, '2.5 MB/s');
  assert.equal(formatOverlayMetricValue('net_up', snapshot, fpsStatus).text, '512 KB/s');
});

test('overlayService handles theme presets, threshold severity evaluation, and web config persistence', () => {
  const baseVisual = createDefaultVisualConfig('glass');
  const pureBlack = applyThemePresetToVisual(baseVisual, 'pure_black');
  assert.equal(pureBlack.theme, 'pure_black');
  assert.equal(pureBlack.blurIntensity, 0);
  assert.equal(pureBlack.accentColor, '#22c55e');

  assert.equal(evaluateOverlayMetricSeverity(70, 85), 'normal');
  assert.equal(evaluateOverlayMetricSeverity(85, 85), 'warning');
  assert.equal(evaluateOverlayMetricSeverity(95, 85), 'critical');
  assert.equal(evaluateOverlayMetricSeverity(null, 85), 'normal');

  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };

  try {
    const cfg = createDefaultOverlayConfig();
    cfg.enabled = true;
    cfg.behavior.mode = 'both';
    saveWebOverlayConfig(cfg);

    const loaded = loadWebOverlayConfig();
    assert.equal(loaded.enabled, true);
    assert.equal(loaded.behavior.mode, 'both');
    assert.equal(loaded.profiles.length, 3);
  } finally {
    if (prevWindow !== undefined) {
      (globalThis as { window?: unknown }).window = prevWindow;
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  }
});
