/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_HARDWARE_SNAPSHOT,
  formatNetworkSpeed,
  formatPercent,
  formatStorageBytes,
  formatTemperatureC,
  selectPrimaryGpu,
} from '../src/services/hardwareMonitor.ts';

test('selectPrimaryGpu picks discrete GPU over Intel Arc iGPU and AMD iGPU', () => {
  const best = selectPrimaryGpu([
    {
      id: 'igpu-intel',
      model: 'Intel(R) Arc(TM) Graphics',
      manufacturer: 'Intel Corporation',
      utilizationPercent: 5,
      temperatureCelsius: 40,
      vramUsedMB: null,
      vramTotalMB: 2048,
      clockSpeedMhz: null,
      fanSpeedPercent: null,
      fanSpeedRpm: null,
      powerWatts: null,
    },
    {
      id: 'igpu-amd',
      model: 'AMD Radeon(TM) Graphics',
      manufacturer: 'AMD',
      utilizationPercent: 2,
      temperatureCelsius: 42,
      vramUsedMB: null,
      vramTotalMB: 512,
      clockSpeedMhz: null,
      fanSpeedPercent: null,
      fanSpeedRpm: null,
      powerWatts: null,
    },
    {
      id: 'dgpu',
      model: 'NVIDIA GeForce RTX 4070',
      manufacturer: 'NVIDIA',
      utilizationPercent: 10,
      temperatureCelsius: 48,
      vramUsedMB: 1024,
      vramTotalMB: 12288,
      clockSpeedMhz: 2100,
      fanSpeedPercent: 30,
      fanSpeedRpm: 1000,
      powerWatts: 50,
    },
  ]);
  assert.equal(best?.id, 'dgpu');
});

test('EMPTY_HARDWARE_SNAPSHOT keeps all sensor readings honestly null instead of fabricating defaults', () => {
  assert.equal(EMPTY_HARDWARE_SNAPSHOT.cpu.usagePercent, null);
  assert.equal(EMPTY_HARDWARE_SNAPSHOT.cpu.temperatureCelsius, null);
  assert.equal(EMPTY_HARDWARE_SNAPSHOT.ram.usagePercent, null);
  assert.equal(EMPTY_HARDWARE_SNAPSHOT.network.totalDownloadBytesPerSec, null);
  assert.equal(EMPTY_HARDWARE_SNAPSHOT.network.totalUploadBytesPerSec, null);
  assert.equal(selectPrimaryGpu(EMPTY_HARDWARE_SNAPSHOT.gpus), null);
  assert.equal(formatStorageBytes(null), 'N/A');
  assert.equal(formatNetworkSpeed(null), 'N/A');
  assert.equal(formatPercent(null), 'N/A');
  assert.equal(formatTemperatureC(null), 'N/A');
  assert.equal(formatTemperatureC(0), 'N/A');
  assert.equal(formatNetworkSpeed(1536), '1.5 KB/s');
});
