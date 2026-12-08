import type {
  Aria2SetupState,
  ComponentId,
  ComponentManagerSnapshot,
  ManagedComponentInfo,
} from '../types';
import { detectRuntimePlatform } from './launcherSettings';

export const ARIA2_OFFICIAL_RELEASES_URL =
  'https://github.com/aria2/aria2/releases/latest';

export interface SecretAreaAria2SetupBridge {
  getState: () => Promise<Aria2SetupState | null>;
  checkStatus: (opts?: { force?: boolean }) => Promise<Aria2SetupState | null>;
  startInstall: (
    userConfirmed: boolean,
    mode?: 'auto' | 'install' | 'update' | 'repair' | 'reinstall'
  ) => Promise<{ ok: boolean; error?: string | null; state?: Aria2SetupState } | null>;
  verify: () => Promise<{ ok: boolean; error?: string | null; state?: Aria2SetupState } | null>;
  cancel: () => Promise<Aria2SetupState | null>;
  openOfficialReleases: () => Promise<boolean>;
  onStateChange: (callback: (state: Aria2SetupState) => void) => () => void;
}

export interface SecretAreaComponentManagerBridge {
  getState: () => Promise<ComponentManagerSnapshot | null>;
  checkAll: (opts?: { force?: boolean }) => Promise<ComponentManagerSnapshot | null>;
  checkOne: (id: ComponentId, opts?: { force?: boolean }) => Promise<ComponentManagerSnapshot | null>;
  installOrUpdate: (
    id: ComponentId,
    userConfirmed: boolean,
    mode?: 'auto' | 'install' | 'update' | 'repair' | 'reinstall'
  ) => Promise<{ ok: boolean; error?: string | null; state?: ComponentManagerSnapshot } | null>;
  repair: (
    id: ComponentId,
    userConfirmed: boolean
  ) => Promise<{ ok: boolean; error?: string | null; state?: ComponentManagerSnapshot } | null>;
  verify: (
    id: ComponentId
  ) => Promise<{ ok: boolean; error?: string | null; state?: ComponentManagerSnapshot } | null>;
  skip: (id: ComponentId, skipped?: boolean) => Promise<ComponentManagerSnapshot | null>;
  cancel: (id: ComponentId) => Promise<ComponentManagerSnapshot | null>;
  dismissMigration: (completeSchema?: boolean) => Promise<ComponentManagerSnapshot | null>;
  openOfficial: (id: ComponentId) => Promise<boolean>;
  onUpdated: (callback: (snapshot: ComponentManagerSnapshot) => void) => () => void;
}

interface SecretAreaDesktopWithComponents {
  isDesktop?: boolean;
  aria2Setup?: SecretAreaAria2SetupBridge;
  components?: SecretAreaComponentManagerBridge;
}

export function getDesktopAria2SetupBridge(): SecretAreaAria2SetupBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    secretAreaDesktop?: SecretAreaDesktopWithComponents;
  };
  if (!win.secretAreaDesktop?.isDesktop || !win.secretAreaDesktop?.aria2Setup) {
    return null;
  }
  return win.secretAreaDesktop.aria2Setup;
}

export function getDesktopComponentManagerBridge(): SecretAreaComponentManagerBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    secretAreaDesktop?: SecretAreaDesktopWithComponents;
  };
  if (!win.secretAreaDesktop?.isDesktop || !win.secretAreaDesktop?.components) {
    return null;
  }
  return win.secretAreaDesktop.components;
}

export const EMPTY_ARIA2_SETUP_STATE: Aria2SetupState = {
  stage: 'idle',
  installed: false,
  healthy: false,
  verified: false,
  executablePath: null,
  installSource: null,
  installedVersion: null,
  latestRelease: null,
  actionNeeded: 'unknown',
  updateAvailable: false,
  newerInstalled: false,
  platform: typeof navigator !== 'undefined' ? detectRuntimePlatform() : 'win32',
  arch: 'x64',
  licenseId: 'GPL-2.0-or-later',
  officialReleasesUrl: ARIA2_OFFICIAL_RELEASES_URL,
  officialDocsUrl: 'https://aria2.github.io/',
  progressPercent: null,
  downloadedBytes: 0,
  totalBytes: 0,
  speedBytesPerSec: 0,
  statusMessage: null,
  error: null,
  lastCheckedAt: null,
  lastVerifiedAt: null,
  rpcReady: false,
  rpcState: 'not_installed',
  processRunning: false,
  supportsAutoInstall: typeof navigator !== 'undefined' ? detectRuntimePlatform() === 'win32' : true,
  supportsAutoUpdate: typeof navigator !== 'undefined' ? detectRuntimePlatform() === 'win32' : true,
  manualInstallCommand: null,
  recentlyInstalled: false,
  recentlyUpdated: false,
  checksumVerified: false,
  sha256Actual: null,
  backupAvailable: false,
  platformNote: null,
};

export function createWebFallbackComponentSnapshot(): ComponentManagerSnapshot {
  const platform = detectRuntimePlatform();
  const isWin = platform === 'win32';
  const webPreviewMsg =
    'System component detection and local binary installation require the SecretArea Desktop application.';

  const components: ManagedComponentInfo[] = [
    {
      id: 'qbittorrent',
      name: 'qBittorrent',
      category: 'download_engine',
      required: false,
      optional: true,
      skipped: false,
      status: 'Optional',
      rawStage: 'idle',
      installed: false,
      healthy: false,
      verified: false,
      executablePath: null,
      installedVersion: null,
      latestVersion: null,
      updateAvailable: false,
      newerInstalled: false,
      actionNeeded: 'install',
      busy: false,
      progress: null,
      error: null,
      statusMessage: webPreviewMsg,
      limitations: [webPreviewMsg],
      privilegesNote: null,
      licenseId: 'GPL-2.0-or-later',
      officialUrl: 'https://www.qbittorrent.org/download',
      lastCheckedAt: null,
      verifiedAt: null,
    },
    {
      id: 'aria2',
      name: 'aria2 Download Engine',
      category: 'download_engine',
      required: false,
      optional: true,
      skipped: false,
      status: 'Optional',
      rawStage: 'idle',
      installed: false,
      healthy: false,
      verified: false,
      executablePath: null,
      installedVersion: null,
      latestVersion: null,
      updateAvailable: false,
      newerInstalled: false,
      actionNeeded: isWin ? 'install' : 'manual',
      busy: false,
      progress: null,
      error: null,
      statusMessage: webPreviewMsg,
      limitations: [webPreviewMsg],
      privilegesNote:
        'Runs strictly as an unprivileged localhost-only JSON-RPC process in SecretArea Desktop.',
      licenseId: 'GPL-2.0-or-later',
      officialUrl: ARIA2_OFFICIAL_RELEASES_URL,
      lastCheckedAt: null,
      verifiedAt: null,
      metadata: {
        rpcReady: false,
        rpcState: 'not_installed',
        supportsAutoInstall: isWin,
        supportsAutoUpdate: isWin,
      },
    },
  ];

  return {
    schemaVersion: 2,
    platform,
    components,
    summary: {
      total: components.length,
      readyCount: 0,
      limitedCount: 0,
      optionalCount: components.filter((c) => c.status === 'Optional').length,
      failedCount: 0,
      unsupportedCount: components.filter((c) => c.status === 'Unsupported').length,
      updatesAvailableCount: 0,
    },
    migration: {
      onboardingCompleted: false,
      setupSchemaVersion: 0,
      targetSchemaVersion: 2,
      isExistingUserUpgrade: false,
      shouldShowBanner: false,
      pendingComponentIds: [],
    },
  };
}
