const test = require('node:test');
const assert = require('node:assert/strict');

const {
  matchDisplayMonitors,
  isIntegratedGpuModel,
  determineHybridGpuMode,
} = require('../electron/hardware/displayLaptopAdapter.cjs');

const {
  scoreGpuForOrdering,
  isCpuThermalZoneLabel,
  pickCpuThermalZoneTemp,
  parseNvidiaSmiCsv,
  extractWindowsSensorReadings,
} = require('../electron/hardwareMonitor.cjs');

test('GPU classification & discrete-first scoring (Intel Arc iGPU vs discrete Arc A/B)', () => {
  assert.equal(isIntegratedGpuModel('Intel(R) Arc(TM) Graphics', 'Intel Corporation'), true);
  assert.equal(isIntegratedGpuModel('Intel(R) Arc(TM) 130V GPU', 'Intel'), true);
  assert.equal(isIntegratedGpuModel('Intel(R) Arc(TM) A770 Graphics', 'Intel'), false);
  assert.equal(isIntegratedGpuModel('NVIDIA GeForce RTX 4070', 'NVIDIA'), false);

  const gpus = [
    { id: 'v', model: 'Microsoft Basic Display Adapter', manufacturer: 'Microsoft', vramTotalMB: 0 },
    { id: 'igpu', model: 'Intel(R) Arc(TM) Graphics', manufacturer: 'Intel', vramTotalMB: 2048 },
    { id: 'dgpu', model: 'NVIDIA GeForce RTX 4070', manufacturer: 'NVIDIA', vramTotalMB: 12288 },
  ];
  const sorted = [...gpus].sort((a, b) => scoreGpuForOrdering(b) - scoreGpuForOrdering(a));
  assert.equal(sorted[0].id, 'dgpu');
  assert.equal(sorted[1].id, 'igpu');
  assert.equal(sorted[2].id, 'v');

  const hybridMode = determineHybridGpuMode({
    gpus: [
      { model: 'NVIDIA GeForce RTX 4060 Laptop GPU', manufacturer: 'NVIDIA' },
      { model: 'Intel(R) Arc(TM) Graphics', manufacturer: 'Intel Corporation' },
    ],
    hasBattery: true,
  });
  assert.match(hybridMode, /Optimus|Hybrid/i);
});

test('Multi-monitor matching uses PNP/InstanceName/EDID instead of positional index and preserves GPU link', () => {
  const toCharCodes = (str) => Array.from(str).map((c) => c.charCodeAt(0));

  const siDisps = [
    {
      model: 'LG UltraGear',
      deviceName: '\\\\.\\DISPLAY1\\Monitor0',
      builtin: false,
      main: true,
      currentResX: 2560,
      currentResY: 1440,
      currentRefreshRate: 165,
    },
    {
      model: 'BOE Internal Panel',
      deviceName: '\\\\.\\DISPLAY2\\Monitor0',
      builtin: true,
      main: false,
      currentResX: 1920,
      currentResY: 1200,
      currentRefreshRate: 120,
    },
  ];

  const monIds = [
    {
      InstanceName: 'DISPLAY\\GHOST99\\1&AABBCC&0_0',
      UserFriendlyName: toCharCodes('Ghost Monitor'),
      ManufacturerName: toCharCodes('GHO'),
      SerialNumberID: toCharCodes('000'),
    },
    {
      InstanceName: 'DISPLAY\\BOE0ABC\\4&1122AA&0_0',
      UserFriendlyName: toCharCodes('BOE Internal Panel'),
      ManufacturerName: toCharCodes('BOE'),
      SerialNumberID: toCharCodes('SN-INT-2'),
    },
    {
      InstanceName: 'DISPLAY\\GSM7707\\4&3344BB&0_0',
      UserFriendlyName: toCharCodes('LG UltraGear'),
      ManufacturerName: toCharCodes('GSM'),
      SerialNumberID: toCharCodes('SN-LG-1'),
    },
  ];

  const monConns = [
    { InstanceName: 'DISPLAY\\GHOST99\\1&AABBCC&0_0', VideoOutputTechnology: 5, Active: false },
    { InstanceName: 'DISPLAY\\BOE0ABC\\4&1122AA&0_0', VideoOutputTechnology: 11, Active: true },
    { InstanceName: 'DISPLAY\\GSM7707\\4&3344BB&0_0', VideoOutputTechnology: 10, Active: true },
  ];

  const videoCtrls = [
    { Name: 'Intel(R) UHD Graphics', AdapterCompatibility: 'Intel', PNPDeviceID: 'PCI\\VEN_8086&DEV_A780\\4&1122AA&0' },
    { Name: 'NVIDIA GeForce RTX 4070', AdapterCompatibility: 'NVIDIA', PNPDeviceID: 'PCI\\VEN_10DE&DEV_2786\\4&3344BB&0' },
  ];

  const adapterMatched = matchDisplayMonitors(siDisps, monConns, monIds, videoCtrls);
  assert.equal(adapterMatched.length, 2);
  assert.equal(adapterMatched[0].model, 'LG UltraGear');
  assert.equal(adapterMatched[0].connectionType, 'DisplayPort');
  assert.equal(adapterMatched[0].gpuPnpDeviceId, 'PCI\\VEN_10DE&DEV_2786\\4&3344BB&0');
  assert.equal(adapterMatched[1].model, 'BOE Internal Panel');
  assert.equal(adapterMatched[1].connectionType, 'eDP (Internal)');
  assert.equal(adapterMatched[1].gpuPnpDeviceId, 'PCI\\VEN_8086&DEV_A780\\4&1122AA&0');
});

test('Honest sensor parsing returns null when sensors are missing instead of fabricating values', () => {
  assert.equal(isCpuThermalZoneLabel('ACPI\\ThermalZone\\CPUZ_0'), true);
  assert.equal(isCpuThermalZoneLabel('ACPI\\ThermalZone\\BAT0_0'), false);
  assert.equal(
    pickCpuThermalZoneTemp([
      { InstanceName: 'ACPI\\ThermalZone\\TZ00_0', CurrentTemperature: 3202 },
    ]),
    47.1
  );
  assert.equal(pickCpuThermalZoneTemp([]), null);

  const emptySensors = extractWindowsSensorReadings([]);
  assert.equal(emptySensors.cpuTempC, null);
  assert.equal(emptySensors.fans.length, 0);

  const parsedSmi = parseNvidiaSmiCsv('0, NVIDIA GeForce RTX 4070, 31, 51, 2400, 12288, 2475, 42, 112.5');
  assert.equal(parsedSmi.length, 1);
  assert.equal(parsedSmi[0].temperatureCelsius, 51);
  assert.equal(parsedSmi[0].utilizationPercent, 31);
});

test('HardwareMonitor collectSnapshot handles non-empty GPU controller lists on darwin and win32 without ReferenceError', async () => {
  const si = require('systeminformation');
  const { createHardwareMonitor } = require('../electron/hardwareMonitor.cjs');

  const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
  const origMethods = {
    cpu: si.cpu,
    graphics: si.graphics,
    memLayout: si.memLayout,
    diskLayout: si.diskLayout,
    networkInterfaces: si.networkInterfaces,
    cpuCurrentSpeed: si.cpuCurrentSpeed,
    cpuTemperature: si.cpuTemperature,
    fsStats: si.fsStats,
    networkStats: si.networkStats,
    fsSize: si.fsSize,
    battery: si.battery,
  };

  let fakePlatform = 'darwin';
  let fakeControllers = [{ model: 'Apple M3 Pro', vendor: 'Apple', vram: 18432 }];
  Object.defineProperty(process, 'platform', {
    configurable: true,
    get: () => fakePlatform,
  });

  si.cpu = async () => ({ manufacturer: 'Apple', brand: 'Apple M3 Pro', cores: 12, physicalCores: 12, speed: 3.5 });
  si.graphics = async () => ({
    controllers: fakeControllers,
    displays: [{ model: 'Built-in Retina Display', currentResX: 3024, currentResY: 1964, main: true, builtin: true }],
  });
  si.memLayout = async () => [];
  si.diskLayout = async () => [];
  si.networkInterfaces = async () => [];
  si.cpuCurrentSpeed = async () => ({ avg: 3.5 });
  si.cpuTemperature = async () => ({ main: null });
  si.fsStats = async () => null;
  si.networkStats = async () => [];
  si.fsSize = async () => [];
  si.battery = async () => ({ hasBattery: false });

  try {
    fakePlatform = 'darwin';
    fakeControllers = [{ model: 'Apple M3 Pro', vendor: 'Apple', vram: 18432 }];
    const macHw = createHardwareMonitor({ getMainWindow: () => null });
    try {
      const macSnap = await macHw.start(1500);
      assert.ok(macSnap);
      assert.ok(macSnap.gpus.length >= 1);
      assert.equal(macSnap.gpus[0].manufacturer, 'Apple');
    } finally {
      macHw.shutdown();
    }

    fakePlatform = 'win32';
    fakeControllers = [
      { model: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA', vram: 12288 },
      { model: 'Intel(R) UHD Graphics 770', vendor: 'Intel Corporation', vram: 2048 },
    ];
    const winHw = createHardwareMonitor({ getMainWindow: () => null });
    try {
      const winSnap = await winHw.start(1500);
      assert.ok(winSnap);
      assert.equal(winSnap.gpus.length, 2);
      assert.equal(winSnap.gpus[0].manufacturer, 'NVIDIA');
      assert.equal(winSnap.gpus[1].manufacturer, 'Intel');
    } finally {
      winHw.shutdown();
    }
  } finally {
    Object.assign(si, origMethods);
    if (origPlatformDesc) {
      Object.defineProperty(process, 'platform', origPlatformDesc);
    }
  }
});

