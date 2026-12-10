/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRequirements } from '../src/utils/parsers.ts';
import { evaluateCanRunGame, clearCanRunEvaluationCache } from '../src/services/canRunIt.ts';
import type { GameItem, HardwareMonitorSnapshot } from '../src/types.ts';
import {
  mergeSpecsWithHardwareSnapshot,
  type SystemHardwareSpecs,
} from '../src/services/systemSpecs.ts';

function makeItem(
  overrides: Partial<GameItem> & { requirements?: string } = {}
): GameItem {
  const { requirements: rawReqs = '', ...rest } = overrides;
  const parsedRequirements = rest.parsedRequirements ?? parseRequirements(rawReqs);
  return {
    tab: 'game',
    id: 'test-1',
    name: 'Test Title',
    description: '',
    version: '1.0',
    originalSize: '50 GB',
    repackSize: '30 GB',
    repackSizeMB: 30720,
    category: 'Action',
    genreList: ['Action'],
    genresRaw: 'Action',
    languages: 'English',
    repackBy: '',
    trailerUrl: '',
    embedTrailerUrl: null,
    coverImage: '',
    galleryImages: [],
    galleryVideos: [],
    parsedRequirements,
    parsedSteps: [],
    parsedTools: [],
    dateAdded: '',
    dateTimestamp: 0,
    isNew: false,
    isPinned: false,
    isFree: false,
    primaryMagnet: null,
    mirrors: [],
    rawFields: rawReqs ? { Requirements: rawReqs } : {},
    ...rest,
  };
}

function makeSpecs(overrides: Partial<SystemHardwareSpecs> = {}): SystemHardwareSpecs {
  return {
    osName: 'Windows 11 Pro 24H2 (x64)',
    osPlatform: 'win32',
    osDistro: 'Windows 11',
    osEdition: 'Pro',
    osVersion: '11',
    osBuild: '26100',
    osArch: 'x64',
    cpuName: 'Intel Core i7-13700K',
    cpuCores: 24,
    cpuPhysicalCores: 16,
    cpuSpeedGhz: 5.4,
    gpuName: 'NVIDIA GeForce RTX 4070',
    gpuVramGB: 12,
    ramGB: 32,
    ramAvailableGB: 24,
    ramIsApprox: false,
    freeSpaceGB: 250,
    totalSpaceGB: 1000,
    spaceDrive: 'C:',
    source: 'electron',
    detectedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

test('parseRequirements parses sheet pipe format and dual Minimum/Recommended blocks accurately', () => {
  const single = parseRequirements(
    'OS: win11| ram : 16 Gb | Cpu : Intel Core i7-10700 | Gpu : NVIDIA GeForce RTX 3060 12GB | Storage: 85 GB'
  );
  assert.equal(single.os, 'win11');
  assert.equal(single.ram, '16 Gb');
  assert.equal(single.cpu, 'Intel Core i7-10700');
  assert.equal(single.gpu, 'NVIDIA GeForce RTX 3060 12GB');
  assert.equal(single.storage, '85 GB');
  assert.equal(single.isExplicitMinimumOnly, false);

  const dual = parseRequirements(`
    Minimum:
    OS: Windows 10 64-bit
    CPU: Intel Core i5-8400
    RAM: 8 GB
    GPU: NVIDIA GeForce GTX 1060 6GB
    Storage: 60 GB

    Recommended:
    OS: Windows 11 64-bit
    CPU: Intel Core i7-12700K
    RAM: 16 GB
    GPU: NVIDIA GeForce RTX 3070 8GB
    Storage: 60 GB
  `);
  assert.ok(dual.minimum);
  assert.ok(dual.recommended);
  assert.match(dual.minimum.gpu || '', /GTX 1060/i);
  assert.match(dual.recommended.gpu || '', /RTX 3070/i);
  assert.equal(dual.recommended.ram, '16 GB');
});

test('parseRequirements splits inline parenthetical Minimum/Recommended tool specs', () => {
  const parsed = parseRequirements(
    'OS: Windows 10/11 | Processor: Intel 6-Core (Minimum) / Intel 8-Core (Recommended) | RAM: 16 GB (Minimum) / 32 GB (Recommended) | GPU: 4 GB VRAM (Minimum) / RTX 3060 8 GB (Recommended) | Storage: 25 GB'
  );
  assert.ok(parsed.minimum);
  assert.ok(parsed.recommended);
  assert.match(parsed.minimum.cpu || '', /6-Core/i);
  assert.match(parsed.recommended.cpu || '', /8-Core/i);
  assert.match(parsed.minimum.ram || '', /16 GB/i);
  assert.match(parsed.recommended.ram || '', /32 GB/i);
  assert.match(parsed.recommended.gpu || '', /RTX 3060/i);
});

test('evaluateCanRunGame is Recommended-first and never treats Minimum-Only as Recommended Ready', () => {
  clearCanRunEvaluationCache();

  const item = makeItem({
    requirements: `
      Minimum:
      OS: Windows 10
      CPU: Intel Core i5-8400
      RAM: 8 GB
      GPU: GTX 1060 6GB
      Recommended:
      OS: Windows 10/11
      CPU: Intel Core i7-12700K
      RAM: 16 GB
      GPU: RTX 3070 8GB
    `,
  });

  // High-spec PC passes Recommended
  const strongRes = evaluateCanRunGame(item, makeSpecs());
  assert.equal(strongRes.tierStatus, 'recommended');
  assert.equal(strongRes.status, 'can-run');
  assert.equal(strongRes.meetsRecommended, true);

  // Mid-spec PC meets GTX 1060 / 16 GB RAM Minimum, fails RTX 3070 Recommended
  const midRes = evaluateCanRunGame(
    item,
    makeSpecs({
      cpuName: 'Intel Core i5-10400F',
      cpuPhysicalCores: 6,
      cpuCores: 12,
      gpuName: 'NVIDIA GeForce GTX 1660',
      gpuVramGB: 6,
      ramGB: 16,
    })
  );
  assert.equal(midRes.tierStatus, 'minimum-only');
  assert.equal(midRes.status, 'minimum-only');
  assert.equal(midRes.meetsRecommended, false);
  assert.equal(midRes.meetsMinimum, true);

  // Explicit Minimum-only spec sheet entry can pass Minimum but NEVER claims Recommended Ready
  const minOnlyItem = makeItem({
    id: 'min-only',
    requirements:
      'Minimum System Requirements: OS: Windows 10 | CPU: Core i5-8400 | RAM: 8 GB | GPU: GTX 1060 6GB',
  });
  const minOnlyEval = evaluateCanRunGame(minOnlyItem, makeSpecs());
  assert.equal(minOnlyEval.tierStatus, 'minimum-only');
  assert.equal(minOnlyEval.status, 'minimum-only');
});

test('OS compatibility blocks Windows-only apps on Linux/macOS and Win11-only titles on Win10', () => {
  clearCanRunEvaluationCache();
  const winItem = makeItem({
    requirements: 'OS: Windows 11 64-bit | CPU: Core i5-12400 | RAM: 16 GB | GPU: RTX 3060 8GB',
  });

  const onLinux = evaluateCanRunGame(
    winItem,
    makeSpecs({
      osName: 'Ubuntu 24.04 LTS (x64)',
      osPlatform: 'linux',
      osDistro: 'Ubuntu',
      osVersion: '24.04',
    })
  );
  assert.equal(onLinux.tierStatus, 'cannot-run');
  assert.ok(onLinux.weakComponents.includes('os'));

  const onWin10 = evaluateCanRunGame(
    winItem,
    makeSpecs({
      osName: 'Windows 10 Pro 22H2 (x64)',
      osPlatform: 'win32',
      osDistro: 'Windows 10',
      osVersion: '10',
      osBuild: '19045',
    })
  );
  assert.equal(onWin10.tierStatus, 'cannot-run');
  assert.ok(onWin10.weakComponents.includes('os'));
});

test('Insufficient hardware data returns insufficient-data instead of guessing pass', () => {
  clearCanRunEvaluationCache();
  const vramHeavyTool = makeItem({
    tab: 'architect',
    requirements: 'OS: Windows 10/11 | CPU: 8-Core | RAM: 16 GB | GPU: RTX 3070 8 GB VRAM | Storage: 20 GB',
  });

  const unknownPc = evaluateCanRunGame(
    vramHeavyTool,
    makeSpecs({
      cpuName: 'Unknown CPU',
      cpuPhysicalCores: null,
      cpuCores: null,
      cpuSpeedGhz: null,
      gpuName: 'Unknown GPU',
      gpuVramGB: null,
      ramGB: null,
      freeSpaceGB: null,
    })
  );
  assert.equal(unknownPc.tierStatus, 'insufficient-data');
  assert.equal(unknownPc.status, 'unknown');
});

test('Tools compatibility evaluates core count, Intel generation tags, VRAM, and free disk space', () => {
  clearCanRunEvaluationCache();
  const toolItem = makeItem({
    tab: 'architect',
    requirements:
      'OS: Windows 11 | CPU: Intel 8-Core (14th Gen or higher) | RAM: 16 GB | GPU: NVIDIA GPU 8 GB VRAM | Storage: 40 GB',
  });

  const olderCpu = evaluateCanRunGame(
    toolItem,
    makeSpecs({
      cpuName: 'Intel Core i5-12400F',
      cpuPhysicalCores: 6,
      cpuCores: 12,
    })
  );
  assert.equal(olderCpu.tierStatus, 'cannot-run');
  assert.ok(olderCpu.weakComponents.includes('cpu'));

  const gen14Specs = makeSpecs({
    cpuName: 'Intel Core i7-14700K',
    cpuPhysicalCores: 20,
    cpuCores: 28,
    gpuName: 'NVIDIA GeForce RTX 4070',
    gpuVramGB: 12,
    ramGB: 32,
    freeSpaceGB: 100,
  });
  const passingTool = evaluateCanRunGame(toolItem, gen14Specs);
  assert.equal(passingTool.tierStatus, 'recommended');

  // Cache invalidates automatically when specs mutate (e.g. free disk space shrinks below 40 GB)
  const lowDiskTool = evaluateCanRunGame(toolItem, {
    ...gen14Specs,
    freeSpaceGB: 15,
  });
  assert.equal(lowDiskTool.tierStatus, 'cannot-run');
  assert.ok(lowDiskTool.weakComponents.includes('space'));
});

test('Recommended-only entry without Minimum block sets hasRecommendedTier=true, hasMinimumTier=false for UI alert', () => {
  clearCanRunEvaluationCache();
  const gtaEnhanced = makeItem({
    name: 'GTA V Enhanced',
    requirements:
      'OS: Windows 11 | CPU: Intel Core i5-9600K | RAM: 16 GB | GPU: NVIDIA GeForce RTX 3060 8GB | Storage: 105 GB',
  });

  // User PC that meets official Minimum (Win 10 / GTX 1650 / 8 GB) but not Recommended
  const minCapablePc = evaluateCanRunGame(
    gtaEnhanced,
    makeSpecs({
      osName: 'Windows 10 Pro (x64)',
      osPlatform: 'win32',
      osDistro: 'Windows 10',
      osVersion: '10',
      cpuName: 'Intel Core i7-4770',
      cpuPhysicalCores: 4,
      cpuCores: 8,
      gpuName: 'NVIDIA GeForce GTX 1650',
      gpuVramGB: 4,
      ramGB: 8,
      freeSpaceGB: 150,
    })
  );

  assert.equal(minCapablePc.tierStatus, 'cannot-run');
  assert.equal(minCapablePc.evaluatedTier, 'recommended');
  assert.equal(minCapablePc.hasRecommendedTier, true);
  assert.equal(minCapablePc.hasMinimumTier, false);
  assert.equal(minCapablePc.headline, 'Below Recommended Specs');
  assert.match(minCapablePc.summaryText, /Minimum specs aren't listed here/i);
});

test('Browser-detected PC specs evaluate light titles as Can Run and heavy titles as Cant Run without 0-result stall', () => {
  clearCanRunEvaluationCache();
  const browserSpecs = makeSpecs({
    source: 'browser',
    osName: 'Windows 10 / 11',
    osPlatform: 'win32',
    osVersion: null,
    osBuild: null,
    osArch: 'x64',
    cpuName: '20-Thread Processor',
    cpuPhysicalCores: null,
    cpuCores: 20,
    cpuSpeedGhz: null,
    gpuName: 'Intel Iris Xe Graphics',
    gpuVramGB: null,
    ramGB: 32,
    ramIsApprox: true,
    freeSpaceGB: null,
    totalSpaceGB: null,
    spaceDrive: null,
  });

  const lightGame = makeItem({
    name: 'Rise of the Tomb Raider',
    requirements: 'OS: win11| ram : 6 Gb | Cpu : Intel Core i3-2100 | Gpu : NVIDIA GeForce GTX 650 2GB',
  });
  const heavyGame = makeItem({
    name: 'Modern AAA Game',
    requirements: 'OS: win11| ram : 16 Gb | Cpu : Intel Core i7-10700 | Gpu : NVIDIA GeForce RTX 3060 8GB',
  });

  const lightEval = evaluateCanRunGame(lightGame, browserSpecs);
  assert.equal(lightEval.tierStatus, 'recommended');
  assert.equal(lightEval.status, 'can-run');

  const heavyEval = evaluateCanRunGame(heavyGame, browserSpecs);
  assert.equal(heavyEval.tierStatus, 'cannot-run');
  assert.ok(heavyEval.weakComponents.includes('gpu'));
});

test('mergeSpecsWithHardwareSnapshot keeps storage free space, VRAM, CPU clock, and RAM synchronized in realtime', () => {
  clearCanRunEvaluationCache();

  const initialBootSpecs = makeSpecs({
    source: 'browser',
    osName: 'Windows 10 / 11',
    cpuName: 'Unknown CPU',
    cpuPhysicalCores: null,
    cpuCores: 16,
    cpuSpeedGhz: null,
    gpuName: 'Unknown GPU',
    gpuVramGB: null,
    ramGB: 16,
    ramAvailableGB: null,
    ramIsApprox: true,
    freeSpaceGB: 120,
    totalSpaceGB: 500,
    spaceDrive: 'C:',
  });

  const makeLiveSnapshot = (freeSpaceGB: number): HardwareMonitorSnapshot => ({
    timestamp: Date.now(),
    platform: 'win32',
    os: {
      osName: 'Windows 11 Pro 24H2 (x64)',
      osPlatform: 'win32',
      osDistro: 'Windows 11',
      osEdition: 'Pro',
      osVersion: '11',
      osBuild: '26100',
      osRelease: '24H2',
      osArch: 'x64',
    },
    hostname: 'WORKSTATION',
    uptimeSeconds: 1200,
    isMonitoring: true,
    intervalMs: 1500,
    cpu: {
      model: 'AMD Ryzen 7 7800X3D',
      manufacturer: 'AMD',
      usagePercent: 22,
      temperatureCelsius: 54,
      clockSpeedGhz: 4.85,
      physicalCores: 8,
      logicalThreads: 16,
      powerWatts: 48,
      coreLoads: [],
    },
    gpus: [
      {
        id: 'gpu-0',
        model: 'NVIDIA GeForce RTX 4070 SUPER',
        manufacturer: 'NVIDIA',
        utilizationPercent: 18,
        temperatureCelsius: 46,
        vramUsedMB: 1800,
        vramTotalMB: 12288,
        clockSpeedMhz: 2475,
        fanSpeedPercent: 30,
        fanSpeedRpm: null,
        powerWatts: 40,
      },
    ],
    ram: {
      totalBytes: 32 * 1024 ** 3,
      usedBytes: 10 * 1024 ** 3,
      availableBytes: 22 * 1024 ** 3,
      usagePercent: 31,
      memoryType: 'DDR5',
      speedMhz: 6000,
    },
    storage: [
      {
        id: 'C:',
        name: 'System (C:)',
        model: 'Samsung 990 PRO 1TB',
        mount: 'C:',
        driveType: 'NVMe SSD',
        totalBytes: 1000 * 1024 ** 3,
        usedBytes: (1000 - freeSpaceGB) * 1024 ** 3,
        freeBytes: freeSpaceGB * 1024 ** 3,
        usagePercent: Math.round(((1000 - freeSpaceGB) / 1000) * 100),
        readBytesPerSec: 0,
        writeBytesPerSec: 0,
        temperatureCelsius: 38,
      },
    ],
    storageTotals: {
      physicalDriveCount: 1,
      partitionCount: 1,
      totalBytes: 1000 * 1024 ** 3,
      usedBytes: (1000 - freeSpaceGB) * 1024 ** 3,
      freeBytes: freeSpaceGB * 1024 ** 3,
      usagePercent: Math.round(((1000 - freeSpaceGB) / 1000) * 100),
      readBytesPerSec: 0,
      writeBytesPerSec: 0,
    },
    network: {
      activeInterface: null,
      interfaces: [],
      totalDownloadBytesPerSec: 0,
      totalUploadBytesPerSec: 0,
    },
  });

  const heavyGame = makeItem({
    id: 'realtime-test',
    name: 'Realtime Storage Game',
    requirements:
      'OS: Windows 11 | CPU: Ryzen 5 5600X | RAM: 16 GB | GPU: RTX 3070 8GB | Storage: 95 GB',
  });

  const plentySpaceSpecs = mergeSpecsWithHardwareSnapshot(initialBootSpecs, makeLiveSnapshot(180.5));
  assert.equal(plentySpaceSpecs.source, 'electron');
  assert.equal(plentySpaceSpecs.ramIsApprox, false);
  assert.equal(plentySpaceSpecs.cpuName, 'AMD Ryzen 7 7800X3D');
  assert.equal(plentySpaceSpecs.cpuSpeedGhz, 4.85);
  assert.equal(plentySpaceSpecs.gpuName, 'NVIDIA GeForce RTX 4070 SUPER');
  assert.equal(plentySpaceSpecs.gpuVramGB, 12);
  assert.equal(plentySpaceSpecs.ramGB, 32);
  assert.equal(plentySpaceSpecs.ramAvailableGB, 22);
  assert.equal(plentySpaceSpecs.freeSpaceGB, 180.5);
  assert.equal(plentySpaceSpecs.totalSpaceGB, 1000);

  const canRunNow = evaluateCanRunGame(heavyGame, plentySpaceSpecs);
  assert.equal(canRunNow.tierStatus, 'recommended');

  // Realtime shrink below 95 GB immediately flips verdict to Cannot Run due to storage
  const lowSpaceSpecs = mergeSpecsWithHardwareSnapshot(plentySpaceSpecs, makeLiveSnapshot(42.2));
  assert.equal(lowSpaceSpecs.freeSpaceGB, 42.2);
  const cannotRunNow = evaluateCanRunGame(heavyGame, lowSpaceSpecs);
  assert.equal(cannotRunNow.tierStatus, 'cannot-run');
  assert.ok(cannotRunNow.weakComponents.includes('space'));

  // Custom user profiles stay isolated from auto-sync overwrite
  const customProfile = makeSpecs({
    source: 'custom',
    cpuName: 'Custom User CPU',
    gpuName: 'Custom User GPU',
    freeSpaceGB: 10,
  });
  const mergedCustom = mergeSpecsWithHardwareSnapshot(customProfile, makeLiveSnapshot(500));
  assert.equal(mergedCustom.source, 'custom');
  assert.equal(mergedCustom.cpuName, 'Custom User CPU');
  assert.equal(mergedCustom.freeSpaceGB, 10);
});

