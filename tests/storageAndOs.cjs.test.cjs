const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseWindowsOsInfo,
  parseLinuxOsRelease,
  parseMacOsInfo,
  resolveGpuVramBytes,
  mergeWindowsGpuVram,
  classifyPhysicalDriveType,
  correlateWindowsStorage,
  parseLinuxLsblkStorage,
  parseMacDiskLayoutStorage,
} = require('../electron/hardware/storageAndOs.cjs');

test('OS metadata detection maps Windows 11 builds >= 22000 accurately even when caption mentions Windows 10', () => {
  const win11 = parseWindowsOsInfo({
    caption: 'Microsoft Windows 10 Pro',
    version: '10.0.22631',
    buildNumber: '22631',
    arch: '64-bit',
    displayVersion: '23H2',
  });
  assert.equal(win11.osDistro, 'Windows 11');
  assert.equal(win11.osVersion, '11');
  assert.equal(win11.osBuild, '22631');
  assert.equal(win11.osArch, 'x64');
  assert.equal(win11.osEdition, 'Pro');
  assert.match(win11.osName, /Windows 11 Pro 23H2 \(x64\)/);

  const win10 = parseWindowsOsInfo({
    caption: 'Microsoft Windows 10 Home',
    version: '10.0.19045',
    buildNumber: '19045',
    arch: 'ARM64',
    displayVersion: '22H2',
  });
  assert.equal(win10.osDistro, 'Windows 10');
  assert.equal(win10.osVersion, '10');
  assert.equal(win10.osArch, 'arm64');
});

test('Linux /etc/os-release and macOS sw_vers parsers preserve real distro, kernel/build, and architecture', () => {
  const ubuntu = parseLinuxOsRelease(
    [
      'NAME="Ubuntu"',
      'VERSION_ID="24.04"',
      'VERSION_CODENAME=noble',
      'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
    ].join('\n'),
    '6.8.0-45-generic',
    'x64'
  );
  assert.equal(ubuntu.osPlatform, 'linux');
  assert.equal(ubuntu.osDistro, 'Ubuntu');
  assert.equal(ubuntu.osVersion, '24.04');
  assert.equal(ubuntu.osBuild, '6.8.0-45-generic');
  assert.equal(ubuntu.osArch, 'x64');
  assert.equal(ubuntu.osName, 'Ubuntu 24.04.1 LTS (x64)');

  const mac = parseMacOsInfo({
    productName: 'macOS',
    productVersion: '15.2',
    buildVersion: '24C101',
    arch: 'arm64',
  });
  assert.equal(mac.osPlatform, 'darwin');
  assert.equal(mac.osEdition, 'Apple Silicon');
  assert.equal(mac.osVersion, '15.2');
  assert.equal(mac.osBuild, '24C101');
  assert.equal(mac.osName, 'macOS 15.2 (arm64)');
});

test('64-bit VRAM resolver bypasses 4 GB Win32_VideoController cap for 8/12/16/24 GB GPUs', () => {
  const cap4Gb = 4293918720; // WMI uint32 overflow cap ~4 GB
  const rtx4090Bytes = 24 * 1024 * 1024 * 1024;
  const rx7800xtBytes = 16 * 1024 * 1024 * 1024;

  assert.equal(
    resolveGpuVramBytes({
      wmiAdapterRam: cap4Gb,
      regQwMemorySize: rx7800xtBytes,
      dxDedicatedBytes: null,
      nvidiaSmiMB: null,
    }),
    rx7800xtBytes
  );

  assert.equal(
    resolveGpuVramBytes({
      wmiAdapterRam: cap4Gb,
      regQwMemorySize: 8 * 1024 ** 3,
      dxDedicatedBytes: rtx4090Bytes,
      nvidiaSmiMB: 24564,
    }),
    24564 * 1024 * 1024
  );

  const merged = mergeWindowsGpuVram({
    wmiGpus: [
      {
        Name: 'NVIDIA GeForce RTX 4070',
        PNPDeviceID: 'PCI\\VEN_10DE&DEV_2786&SUBSYS_1234',
        AdapterRAM: cap4Gb,
      },
      {
        Name: 'AMD Radeon RX 7800 XT',
        PNPDeviceID: 'PCI\\VEN_1002&DEV_747E&SUBSYS_5678',
        AdapterRAM: cap4Gb,
      },
    ],
    regAdapters: [
      {
        DriverDesc: 'AMD Radeon RX 7800 XT',
        MatchingDeviceId: 'PCI\\VEN_1002&DEV_747E',
        QwMemorySize: rx7800xtBytes,
      },
    ],
    dxAdapters: [
      {
        Description: 'NVIDIA GeForce RTX 4070',
        DedicatedVideoMemory: 12 * 1024 ** 3,
      },
    ],
  });

  assert.equal(merged.length, 2);
  assert.equal(merged[0].vramGB, 12);
  assert.equal(merged[1].vramGB, 16);
});

test('Windows storage correlation accurately distinguishes physical drives from multiple partitions & external USB', () => {
  const tb = 1000 * 1000 * 1000 * 1000;
  const result = correlateWindowsStorage({
    physicalDisks: [
      { DeviceId: '0', FriendlyName: 'Samsung SSD 980 PRO 1TB', MediaType: 'SSD', BusType: 'NVMe', Size: tb },
      { DeviceId: '1', FriendlyName: 'ST2000DM008-2FR102', MediaType: 'HDD', BusType: 'SATA', Size: 2 * tb },
      { DeviceId: '2', FriendlyName: 'SanDisk Extreme Portable SSD', MediaType: 'SSD', BusType: 'USB', Size: 500 * 1e9 },
    ],
    diskDrives: [
      { Index: 0, DeviceID: '\\\\.\\PHYSICALDRIVE0', InterfaceType: 'SCSI', Model: 'Samsung SSD 980 PRO 1TB', Size: tb },
      { Index: 1, DeviceID: '\\\\.\\PHYSICALDRIVE1', InterfaceType: 'IDE', Model: 'ST2000DM008-2FR102', Size: 2 * tb },
      { Index: 2, DeviceID: '\\\\.\\PHYSICALDRIVE2', InterfaceType: 'USB', Model: 'SanDisk Extreme Portable SSD', Size: 500 * 1e9 },
    ],
    partitions: [
      { DiskNumber: 0, DriveLetter: 'C', Size: 400 * 1024 ** 3 },
      { DiskNumber: 0, DriveLetter: 'D', Size: 530 * 1024 ** 3 },
      { DiskNumber: 1, DriveLetter: 'E', Size: 1860 * 1024 ** 3 },
      { DiskNumber: 2, DriveLetter: 'F', Size: 465 * 1024 ** 3 },
    ],
    logicalDisks: [
      { DeviceID: 'C:', VolumeName: 'Windows', FileSystem: 'NTFS', Size: 400 * 1024 ** 3, FreeSpace: 150 * 1024 ** 3, DriveType: 3 },
      { DeviceID: 'D:', VolumeName: 'Games', FileSystem: 'NTFS', Size: 530 * 1024 ** 3, FreeSpace: 310 * 1024 ** 3, DriveType: 3 },
      { DeviceID: 'E:', VolumeName: 'Archive', FileSystem: 'NTFS', Size: 1860 * 1024 ** 3, FreeSpace: 900 * 1024 ** 3, DriveType: 3 },
      { DeviceID: 'F:', VolumeName: 'Portable', FileSystem: 'exFAT', Size: 465 * 1024 ** 3, FreeSpace: 200 * 1024 ** 3, DriveType: 2 },
      { DeviceID: 'G:', VolumeName: 'DVD', FileSystem: 'UDF', Size: 4 * 1024 ** 3, FreeSpace: 0, DriveType: 5 },
    ],
  });

  // 3 physical drives vs 4 logical partitions (DVD excluded)
  assert.equal(result.physicalDisks.length, 3);
  assert.equal(result.partitions.length, 4);

  assert.equal(result.physicalDisks[0].driveType, 'NVMe SSD');
  assert.equal(result.physicalDisks[0].isExternal, false);
  assert.deepEqual(result.physicalDisks[0].partitionIds, ['C:', 'D:']);

  assert.equal(result.physicalDisks[1].driveType, 'HDD');
  assert.equal(result.physicalDisks[1].isExternal, false);
  assert.deepEqual(result.physicalDisks[1].partitionIds, ['E:']);

  assert.equal(result.physicalDisks[2].driveType, 'SSD');
  assert.equal(result.physicalDisks[2].isExternal, true);
  assert.deepEqual(result.physicalDisks[2].partitionIds, ['F:']);

  const partC = result.partitions.find((p) => p.id === 'C:');
  const partD = result.partitions.find((p) => p.id === 'D:');
  assert.equal(partC.physicalDiskId, 'disk-0');
  assert.equal(partD.physicalDiskId, 'disk-0');
  assert.equal(partC.fileSystem, 'NTFS');
  assert.equal(partC.isExternal, false);
});

test('Linux lsblk parser correlates LUKS/LVM mounts to parent physical disk and filters loop devices', () => {
  const lsblkSample = {
    blockdevices: [
      {
        name: 'loop0',
        type: 'loop',
        size: 67108864,
        mountpoint: '/snap/core22/100',
        fstype: 'squashfs',
      },
      {
        name: 'nvme0n1',
        type: 'disk',
        size: 1000204886016,
        model: 'WD Black SN850X',
        tran: 'nvme',
        rota: false,
        rm: false,
        hotplug: false,
        children: [
          { name: 'nvme0n1p1', type: 'part', size: 1073741824, mountpoint: '/boot/efi', fstype: 'vfat' },
          { name: 'nvme0n1p2', type: 'part', size: 200000000000, mountpoint: '/', fstype: 'ext4', label: 'root' },
          {
            name: 'nvme0n1p3',
            type: 'part',
            size: 790000000000,
            children: [
              {
                name: 'crypt_home',
                kname: 'dm-0',
                type: 'crypt',
                size: 789000000000,
                mountpoint: '/home',
                fstype: 'btrfs',
                label: 'home_vol',
              },
            ],
          },
        ],
      },
      {
        name: 'sda',
        type: 'disk',
        size: 2000398934016,
        model: 'Samsung SSD 870 EVO',
        tran: 'sata',
        rota: false,
        rm: false,
        hotplug: false,
        children: [
          { name: 'sda1', type: 'part', size: 2000390000000, mountpoint: '/mnt/games', fstype: 'ext4' },
        ],
      },
      {
        name: 'sdb',
        type: 'disk',
        size: 128000000000,
        model: 'Cruzer Extreme',
        tran: 'usb',
        rota: false,
        rm: true,
        hotplug: true,
        children: [
          { name: 'sdb1', type: 'part', size: 128000000000, mountpoint: '/media/usb', fstype: 'exfat' },
        ],
      },
    ],
  };

  const fsSizeList = [
    { fs: '/dev/nvme0n1p2', mount: '/', type: 'ext4', size: 200000000000, used: 90000000000, available: 110000000000 },
    { fs: '/dev/mapper/crypt_home', mount: '/home', type: 'btrfs', size: 789000000000, used: 300000000000, available: 489000000000 },
    { fs: '/dev/sda1', mount: '/mnt/games', type: 'ext4', size: 2000390000000, used: 500000000000, available: 1500390000000 },
    { fs: '/dev/sdb1', mount: '/media/usb', type: 'exfat', size: 128000000000, used: 28000000000, available: 100000000000 },
    { fs: '/dev/loop0', mount: '/snap/core22/100', type: 'squashfs', size: 67108864, used: 67108864, available: 0 },
  ];

  const parsed = parseLinuxLsblkStorage(lsblkSample, fsSizeList);
  assert.equal(parsed.physicalDisks.length, 3);
  assert.equal(parsed.partitions.length, 4);

  const nvme = parsed.physicalDisks.find((d) => d.id === 'nvme0n1');
  assert.equal(nvme.driveType, 'NVMe SSD');
  assert.equal(nvme.isExternal, false);
  assert.deepEqual(nvme.partitionIds, ['/', '/home']);

  const sataSsd = parsed.physicalDisks.find((d) => d.id === 'sda');
  assert.equal(sataSsd.driveType, 'SATA SSD');
  assert.equal(sataSsd.isExternal, false);

  const usb = parsed.physicalDisks.find((d) => d.id === 'sdb');
  assert.equal(usb.isExternal, true);
});

test('macOS storage parser excludes synthesized APFS virtual disks from physical count', () => {
  const diskutilOut = [
    '/dev/disk0 (internal, physical):',
    '/dev/disk1 (synthesized):',
    '/dev/disk2 (external, physical):',
    '/dev/disk3 (disk image):',
  ].join('\n');

  const diskLayout = [
    { device: '/dev/disk0', name: 'APPLE SSD AP1024Z', type: 'NVMe', interfaceType: 'Apple Fabric', size: 1000204886016 },
    { device: '/dev/disk1', name: 'APFS Container', type: 'Synthesized', interfaceType: 'Virtual', size: 994000000000 },
    { device: '/dev/disk2', name: 'Samsung T7 Shield', type: 'SSD', interfaceType: 'USB', size: 2000398934016 },
    { device: '/dev/disk3', name: 'Disk Image', type: 'Disk Image', interfaceType: 'Virtual', size: 1073741824 },
  ];

  const fsSizeList = [
    { mount: '/', type: 'apfs', size: 994000000000, used: 400000000000, available: 594000000000 },
    { mount: '/System/Volumes/VM', type: 'apfs', size: 994000000000, used: 2000000000, available: 594000000000 },
    { mount: '/Volumes/SamsungT7', type: 'exfat', size: 2000398934016, used: 600000000000, available: 1400398934016 },
  ];

  const parsed = parseMacDiskLayoutStorage(diskLayout, fsSizeList, diskutilOut);
  assert.equal(parsed.physicalDisks.length, 2);
  assert.equal(parsed.physicalDisks[0].id, 'disk0');
  assert.equal(parsed.physicalDisks[0].isExternal, false);
  assert.equal(parsed.physicalDisks[1].id, 'disk2');
  assert.equal(parsed.physicalDisks[1].isExternal, true);
  assert.equal(parsed.partitions.length, 2);
  assert.equal(classifyPhysicalDriveType({ busType: 'SATA', rotational: false }), 'SATA SSD');
});
