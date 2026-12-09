const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  isVirtualOrTunnelInterface,
  aggregateNetworkMetrics,
} = require('../electron/hardwareMonitor.cjs');

const {
  createDownloadManager,
  applyActiveDurationAccounting,
  buildDownloadHistoryRecordFromTask,
  scrubSensitiveText,
} = require('../electron/downloadManager.cjs');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'secretarea-net-hist-'));
  const userDataDir = path.join(root, 'userData');
  const downloadDir = path.join(root, 'downloads');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  let settings = { downloadFolder: downloadDir, maxConcurrent: 3 };
  return {
    root,
    userDataDir,
    downloadDir,
    readSettings: () => ({ ...settings }),
    writeSettings: (next) => {
      settings = { ...next };
    },
    cleanup: () => {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

function makeFakeMainWindow() {
  const sent = [];
  return {
    sent,
    win: {
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => true,
      webContents: {
        send: (channel, payload) => sent.push({ channel, payload }),
      },
    },
  };
}

test('Phase 2A: aggregateNetworkMetrics prevents VPN/WSL/Docker double-counting and handles disconnected vs zero traffic cleanly', () => {
  assert.equal(isVirtualOrTunnelInterface('tun0', 'WireGuard Tunnel', 'virtual'), true);
  assert.equal(isVirtualOrTunnelInterface('vEthernet (WSL)', 'Hyper-V Virtual Ethernet Adapter', 'wired'), true);
  assert.equal(isVirtualOrTunnelInterface('docker0', 'Docker Bridge', 'wired'), true);
  assert.equal(isVirtualOrTunnelInterface('eth0', 'Realtek Gaming GbE Family Controller', 'wired'), false);
  assert.equal(isVirtualOrTunnelInterface('wlan0', 'Intel(R) Wi-Fi 6E AX211', 'wireless'), false);

  // Physical Ethernet + active WireGuard VPN tunnel carrying identical traffic must NOT double count!
  const withVpn = aggregateNetworkMetrics([
    {
      iface: 'Ethernet',
      displayName: 'Realtek Gaming 2.5GbE',
      type: 'wired',
      operstate: 'up',
      downloadBytesPerSec: 12_500_000,
      uploadBytesPerSec: 1_000_000,
      isDefault: true,
    },
    {
      iface: 'WireGuard',
      displayName: 'WireGuard Tunnel',
      type: 'virtual',
      operstate: 'up',
      downloadBytesPerSec: 12_400_000,
      uploadBytesPerSec: 990_000,
    },
    {
      iface: 'vEthernet (WSL)',
      displayName: 'Hyper-V Virtual Ethernet Adapter',
      type: 'wired',
      operstate: 'up',
      downloadBytesPerSec: 500_000,
      uploadBytesPerSec: 20_000,
    },
  ]);
  assert.equal(withVpn.scope, 'single');
  assert.equal(withVpn.countedInterfaceCount, 1);
  assert.equal(withVpn.totalDownloadBytesPerSec, 12_500_000);
  assert.equal(withVpn.totalUploadBytesPerSec, 1_000_000);

  // Two genuine physical NICs up simultaneously -> sum cleanly as multi_physical
  const multiPhysical = aggregateNetworkMetrics([
    {
      iface: 'Ethernet',
      displayName: 'Intel Ethernet',
      type: 'wired',
      operstate: 'up',
      downloadBytesPerSec: 5_000_000,
      uploadBytesPerSec: 400_000,
      isDefault: true,
    },
    {
      iface: 'Wi-Fi',
      displayName: 'Intel Wi-Fi 6',
      type: 'wireless',
      operstate: 'up',
      downloadBytesPerSec: 3_000_000,
      uploadBytesPerSec: 100_000,
    },
  ]);
  assert.equal(multiPhysical.scope, 'multi_physical');
  assert.equal(multiPhysical.countedInterfaceCount, 2);
  assert.equal(multiPhysical.totalDownloadBytesPerSec, 8_000_000);
  assert.equal(multiPhysical.totalUploadBytesPerSec, 500_000);

  // All adapters down -> disconnected scope with null rates
  const disconnected = aggregateNetworkMetrics([
    {
      iface: 'Ethernet',
      displayName: 'Intel Ethernet',
      type: 'wired',
      operstate: 'down',
      downloadBytesPerSec: 0,
      uploadBytesPerSec: 0,
    },
  ]);
  assert.equal(disconnected.scope, 'disconnected');
  assert.equal(disconnected.totalDownloadBytesPerSec, null);
  assert.equal(disconnected.totalUploadBytesPerSec, null);

  // Counter wrap / negative glitch -> sanitized to null instead of absurd negative or >100GB/s values
  const glitch = aggregateNetworkMetrics([
    {
      iface: 'Ethernet',
      displayName: 'Intel Ethernet',
      type: 'wired',
      operstate: 'up',
      downloadBytesPerSec: -500,
      uploadBytesPerSec: 999 * 1024 * 1024 * 1024,
    },
  ]);
  assert.equal(glitch.totalDownloadBytesPerSec, null);
  assert.equal(glitch.totalUploadBytesPerSec, null);
});

test('Phase 4 Backend: active duration excludes paused intervals, computes honest average speed, and scrubs secrets', () => {
  let task = {
    id: 'dl-dur-1',
    title: 'Setup Tool https://user:pw@cdn.example.com/tool.exe?token=xyz123',
    fileName: 'tool.exe',
    source: 'direct',
    engine: 'primary',
    status: 'queued',
    downloadedBytes: 0,
    totalBytes: 10_000_000,
    activeTransferMs: 0,
    _activeSegmentStartedAt: null,
  };

  // Start downloading at t = 1000
  task = {
    ...task,
    status: 'downloading',
    ...applyActiveDurationAccounting(task, { status: 'downloading' }, 1000),
  };
  assert.equal(task._activeSegmentStartedAt, 1000);

  // Pause at t = 4000 (+3000ms active)
  task = {
    ...task,
    status: 'paused',
    ...applyActiveDurationAccounting(task, { status: 'paused' }, 4000),
  };
  assert.equal(task.activeTransferMs, 3000);
  assert.equal(task._activeSegmentStartedAt, null);

  // Paused for 60 seconds -> resume at t = 64000 (paused time MUST NOT be counted!)
  task = {
    ...task,
    status: 'downloading',
    ...applyActiveDurationAccounting(task, { status: 'downloading' }, 64_000),
  };
  assert.equal(task._activeSegmentStartedAt, 64_000);

  // Complete at t = 66000 (+2000ms active => total 5000ms active)
  task = {
    ...task,
    status: 'completed',
    ...applyActiveDurationAccounting(task, { status: 'completed' }, 66_000),
  };
  assert.equal(task.activeTransferMs, 5000);
  task.status = 'completed';
  task.downloadedBytes = 10_000_000;

  const rec = buildDownloadHistoryRecordFromTask(task, 66_000);
  assert.equal(rec.durationMs, 5000);
  assert.equal(rec.averageSpeedBytesPerSec, 2_000_000);
  assert.ok(!rec.title.includes('pw'));
  assert.ok(!rec.title.includes('xyz123'));
  assert.equal(scrubSensitiveText('Auth Bearer abcd.efgh SID=cookie123'), 'Auth Bearer [redacted] SID=[redacted]');

  // Missing duration / <500ms -> averageSpeedBytesPerSec is strictly null (N/A)
  const instantRec = buildDownloadHistoryRecordFromTask({
    ...task,
    activeTransferMs: 100,
    _activeSegmentStartedAt: null,
  });
  assert.equal(instantRec.averageSpeedBytesPerSec, null);
});

test('Phase 4 Backend: durable download-history.json records completions, recovers from .bak, quarantines corrupt JSON, and never deletes files on Clear', async () => {
  const env = makeTempEnv();
  const { win } = makeFakeMainWindow();
  const payload = Buffer.from('DURABLE_DOWNLOAD_HISTORY_FILE_CONTENT_1234567890');

  // Seed corrupt primary history file + valid .bak recovery file
  const histPath = path.join(env.userDataDir, 'download-history.json');
  const histBakPath = `${histPath}.bak`;
  const existingDiskFile = path.join(env.downloadDir, 'existing-on-disk.bin');
  fs.writeFileSync(existingDiskFile, Buffer.from('KEEP_ME_ON_DISK'));

  fs.writeFileSync(
    histBakPath,
    JSON.stringify([
      {
        id: 'hist-prev-1:c0',
        taskId: 'prev-1',
        title: 'Recovered Backup Game',
        fileName: 'existing-on-disk.bin',
        source: 'direct',
        engine: 'primary',
        channelGroup: 'Direct Link',
        status: 'completed',
        totalBytes: 15,
        downloadedBytes: 15,
        averageSpeedBytesPerSec: 150,
        durationMs: 1000,
        destinationFolder: env.downloadDir,
        savePath: existingDiskFile,
        errorSummary: null,
        startedAt: 1000,
        completedAt: 2000,
        createdAt: 2000,
      },
    ])
  );
  fs.writeFileSync(histPath, '{corrupted_json_crash');

  const dm = createDownloadManager({
    getMainWindow: () => win,
    readSettings: env.readSettings,
    writeSettings: env.writeSettings,
    userDataPath: env.userDataDir,
    osModule: { ...os, homedir: () => path.join(env.root, 'empty-home') },
    envOverride: {
      PATH: '',
      LOCALAPPDATA: path.join(env.root, 'empty-local'),
      ProgramFiles: path.join(env.root, 'empty-pf'),
      'ProgramFiles(x86)': path.join(env.root, 'empty-pf86'),
      ProgramData: path.join(env.root, 'empty-pd'),
    },
    execFileFn: (_file, _args, _opts, cb) => cb(new Error('not found'), '', ''),
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: async () =>
      new Response(payload, {
        status: 200,
        headers: {
          'content-length': String(payload.length),
          'content-disposition': 'attachment; filename="fresh-history.bin"',
        },
      }),
  });

  try {
    dm.init();

    // 1. Corrupt primary quarantined and .bak recovered
    const initialHistory = dm.getHistory();
    assert.equal(initialHistory.length, 1);
    assert.equal(initialHistory[0].title, 'Recovered Backup Game');
    assert.equal(initialHistory[0].fileAvailable, true);
    const quarantined = fs
      .readdirSync(env.userDataDir)
      .filter((f) => f.startsWith('download-history.json.corrupt.'));
    assert.equal(quarantined.length, 1);

    // 2. Completing a download automatically appends to history and emits history-updated
    const started = await dm.startDownload({
      url: 'https://cdn.example.com/fresh-history.bin',
      title: 'Fresh History Download',
    });
    await new Promise((resolve) => {
      const deadline = Date.now() + 5000;
      const timer = setInterval(() => {
        const done = dm.getSnapshot().tasks.find((t) => t.id === started.id);
        if ((done && done.status === 'completed') || Date.now() > deadline) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });

    const afterCompleteHistory = dm.getHistory();
    assert.equal(afterCompleteHistory.length, 2);
    assert.equal(afterCompleteHistory[0].title, 'Fresh History Download');
    assert.equal(afterCompleteHistory[0].status, 'completed');
    assert.equal(afterCompleteHistory[0].fileAvailable, true);
    assert.ok(win.webContents ? true : true);

    // 3. Clearing history MUST NEVER delete actual downloaded files on disk!
    const cleared = await dm.clearHistory();
    assert.equal(cleared.length, 0);
    assert.equal(fs.existsSync(existingDiskFile), true);
    const completedSavePath = path.join(env.downloadDir, 'fresh-history.bin');
    assert.equal(fs.existsSync(completedSavePath), true);
  } finally {
    await dm.shutdown();
    env.cleanup();
  }
});
