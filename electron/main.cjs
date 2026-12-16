const { app, BrowserWindow, ipcMain, Menu, shell, session, Tray, nativeImage, nativeTheme, powerMonitor, screen, globalShortcut } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const { fileURLToPath } = require('url');
const { execFile } = require('child_process');
let siLib = null;
try {
  siLib = require('systeminformation');
} catch {
  siLib = null;
}
const { createDownloadManager, isPrivateOrLoopbackHostname } = require('./downloadManager.cjs');
const { createQbitSetupManager } = require('./qbitSetupManager.cjs');
const { createAria2Manager } = require('./aria2Manager.cjs');
const { createComponentManager, SETUP_SCHEMA_VERSION } = require('./componentManager.cjs');
const { createHardwareMonitor } = require('./hardwareMonitor.cjs');
const { createOverlayManager } = require('./overlay/overlayManager.cjs');
const { isRealUserMount } = require('./hardware/platformTelemetry.cjs');
const {
  detectOsMetadata,
  mergeWindowsGpuVram,
  detectStorageInventory,
} = require('./hardware/storageAndOs.cjs');
const { registerDealsNetworkBridge } = require('./deals/dealsNetworkBridge.cjs');
const { createDealsCredentialsManager } = require('./deals/dealsCredentialsManager.cjs');
const {
  DEFAULT_DESKTOP_PERF_CONFIG,
  normalizePerformancePayload,
  applyPerformanceConfigToSubsystems: applyPerfConfigCore,
} = require('./performanceConfig.cjs');
const {
  UPDATE_HISTORY_RESET_EPOCH,
  compareSemverVersions,
  extractUpdateCandidateSignature,
  extractGithubReleaseSignature,
  evaluateUpdateAvailability,
  reconcileStartupUpdateState,
} = require('./updaterEvaluator.cjs');

const GITHUB_OWNER = 'secretarea1337';
const GITHUB_REPO = 'secretarea-desktop';

function requestSingleInstanceLockWithWait() {
  if (app.requestSingleInstanceLock()) {
    return true;
  }
  const waitArg = process.argv.find(
    (arg) => typeof arg === 'string' && arg.startsWith('--wait-pid=')
  );
  const waitPid = waitArg ? Number(waitArg.slice('--wait-pid='.length)) : 0;
  if (!Number.isFinite(waitPid) || waitPid <= 0 || waitPid === process.pid) {
    return false;
  }
  const deadline = Date.now() + 4500;
  const lockSab = new SharedArrayBuffer(4);
  const lockView = new Int32Array(lockSab);
  while (Date.now() < deadline) {
    Atomics.wait(lockView, 0, 0, 100);
    if (app.requestSingleInstanceLock()) {
      return true;
    }
  }
  return false;
}

const gotSingleInstanceLock = requestSingleInstanceLockWithWait();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow = null;
let appTray = null;
let isQuitting = false;
let downloadManager = null;
let qbitSetupManager = null;
let aria2Manager = null;
let componentManager = null;
let hardwareMonitor = null;
let overlayManager = null;

function readPackageVersion() {
  if (app.isPackaged) {
    return app.getVersion();
  }
  try {
    const pkgPath = path.join(__dirname, '../package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return typeof parsed.version === 'string' && parsed.version.trim()
      ? parsed.version.trim()
      : app.getVersion();
  } catch {
    return app.getVersion();
  }
}

function stripHtmlNotes(rawNotes) {
  if (!rawNotes) return null;

  let combined = '';
  if (typeof rawNotes === 'string') {
    combined = rawNotes;
  } else if (Array.isArray(rawNotes)) {
    combined = rawNotes
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry.note === 'string') {
          const prefix = entry.version ? `v${entry.version}: ` : '';
          return `${prefix}${entry.note}`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  }

  const text = combined
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text || null;
}

function detectLinuxPackageType() {
  if (process.platform !== 'linux') return null;
  if (process.env.APPIMAGE) return 'appimage';
  try {
    const pkgTypePath = path.join(process.resourcesPath || '', 'package-type');
    if (fs.existsSync(pkgTypePath)) {
      const raw = fs.readFileSync(pkgTypePath, 'utf8').trim().toLowerCase();
      if (raw === 'deb' || raw === 'rpm' || raw === 'pacman' || raw === 'snap') {
        return raw;
      }
    }
  } catch {
    // ignore package-type detection failure
  }
  return app.isPackaged ? 'deb' : 'unpacked';
}

let macSigningChecked = false;
let macAppCodeSigned = false;

function getMacAppBundlePath() {
  if (process.platform !== 'darwin' || !app.isPackaged) return null;
  // process.execPath -> .../SecretArea.app/Contents/MacOS/SecretArea
  const bundlePath = path.resolve(process.execPath, '..', '..', '..');
  return bundlePath.endsWith('.app') ? bundlePath : null;
}

async function detectMacCodeSigningStatus() {
  if (process.platform !== 'darwin') return false;
  if (macSigningChecked) return macAppCodeSigned;
  macSigningChecked = true;
  const bundlePath = getMacAppBundlePath();
  if (!bundlePath) {
    macAppCodeSigned = false;
    return false;
  }
  try {
    const out = await new Promise((resolve) => {
      execFile('codesign', ['-dv', '--verbose=2', bundlePath], { timeout: 3500 }, (err, stdout, stderr) => {
        // codesign prints metadata to stderr
        const combined = `${stdout || ''}\n${stderr || ''}`;
        resolve({ ok: !err, combined });
      });
    });
    if (
      out &&
      out.ok &&
      out.combined &&
      !/Signature=adhoc/i.test(out.combined) &&
      !/code object is not signed/i.test(out.combined) &&
      /Authority=/i.test(out.combined)
    ) {
      macAppCodeSigned = true;
      return true;
    }
  } catch {
    // treat as unsigned on failure
  }
  macAppCodeSigned = false;
  return false;
}

function getManualDownloadUrlForCurrentPlatform(fallbackReleaseUrl = null) {
  const baseLatest = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download`;
  if (process.platform === 'darwin') {
    return process.arch === 'arm64'
      ? `${baseLatest}/SecretArea-macOS-AppleSilicon.dmg`
      : `${baseLatest}/SecretArea-macOS-Intel.dmg`;
  }
  if (process.platform === 'linux') {
    return detectLinuxPackageType() === 'deb'
      ? `${baseLatest}/SecretArea-linux-amd64.deb`
      : `${baseLatest}/SecretArea-linux-x86_64.AppImage`;
  }
  if (process.platform === 'win32') {
    return `${baseLatest}/SecretArea.exe`;
  }
  return fallbackReleaseUrl || `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
}

function isAutoUpdateSupported() {
  if (process.platform === 'linux') {
    return detectLinuxPackageType() === 'appimage';
  }
  if (process.platform === 'darwin') {
    // Squirrel.Mac (MacUpdater) rejects unsigned/adhoc bundles during in-place replacement;
    // unsigned macOS builds cleanly direct users to the official DMG release asset instead.
    return app.isPackaged ? macAppCodeSigned : true;
  }
  return true;
}

const updateState = {
  status: 'idle',
  currentVersion: readPackageVersion(),
  availableVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseDate: null,
  progress: null,
  error: null,
  isManualCheck: false,
  postponed: false,
  lastCheckedAt: null,
  linuxPackageType: detectLinuxPackageType(),
  autoUpdateSupported: isAutoUpdateSupported(),
  manualDownloadUrl: null,
};

let hasCheckedOnStartup = false;
let activeCheckPromise = null;
let activeDownloadPromise = null;
let lastProgressEmitAt = 0;
const startupDeferredTimers = [];

function emitUpdateState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', { ...updateState });
  }
}

function patchUpdateState(patch) {
  Object.assign(updateState, patch);
  emitUpdateState();
}

const PACKAGED_DIST_DIR = path.resolve(__dirname, '../dist');
const PACKAGED_INDEX_HTML = path.resolve(PACKAGED_DIST_DIR, 'index.html');
const PACKAGED_BUILD_META = path.resolve(PACKAGED_DIST_DIR, 'build-meta.json');

let cachedBundledBuildMeta = null;
let hasReconciledStartupState = false;
let lastEvaluatedCandidate = null;

function readBundledBuildMeta() {
  if (cachedBundledBuildMeta) {
    return cachedBundledBuildMeta;
  }
  let version = readPackageVersion();
  let builtAt = null;
  let commitSha = null;
  let workflowRunId = null;
  let workflowRunAttempt = null;
  try {
    if (fs.existsSync(PACKAGED_BUILD_META)) {
      const parsed = JSON.parse(fs.readFileSync(PACKAGED_BUILD_META, 'utf8'));
      if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
        version = parsed.version.trim();
      }
      if (parsed && typeof parsed.builtAt === 'string' && parsed.builtAt.trim()) {
        builtAt = parsed.builtAt.trim();
      }
      if (parsed && typeof parsed.commitSha === 'string' && parsed.commitSha.trim()) {
        commitSha = parsed.commitSha.trim().toLowerCase();
      }
      if (parsed && typeof parsed.workflowRunId === 'string' && parsed.workflowRunId.trim()) {
        workflowRunId = parsed.workflowRunId.trim();
      }
      if (
        parsed &&
        typeof parsed.workflowRunAttempt === 'string' &&
        parsed.workflowRunAttempt.trim()
      ) {
        workflowRunAttempt = parsed.workflowRunAttempt.trim();
      }
    }
  } catch {
    // ignore malformed build-meta.json cleanly
  }
  if (!builtAt) {
    try {
      if (fs.existsSync(PACKAGED_INDEX_HTML)) {
        builtAt = fs.statSync(PACKAGED_INDEX_HTML).mtime.toISOString();
      } else if (app.isPackaged && fs.existsSync(process.execPath)) {
        builtAt = fs.statSync(process.execPath).mtime.toISOString();
      }
    } catch {
      builtAt = null;
    }
  }
  cachedBundledBuildMeta = {
    version,
    builtAt,
    commitSha,
    workflowRunId,
    workflowRunAttempt,
  };
  return cachedBundledBuildMeta;
}

function reconcileUpdaterAndHistoryAtStartup() {
  if (hasReconciledStartupState) return;
  hasReconciledStartupState = true;
  const persisted = readDesktopLauncherSettings();
  const buildMeta = readBundledBuildMeta();
  const result = reconcileStartupUpdateState({
    settings: persisted,
    currentVersion: readPackageVersion(),
    currentBuiltAt: buildMeta.builtAt,
    currentCommitSha: buildMeta.commitSha,
    currentWorkflowRunId: buildMeta.workflowRunId,
    currentWorkflowRunAttempt: buildMeta.workflowRunAttempt,
    resetEpoch: UPDATE_HISTORY_RESET_EPOCH,
  });
  if (result.shouldClearCaches) {
    releaseNotesCache.clear();
    releaseHistoryCache = { items: null, fetchedAt: 0 };
  }
  if (result.changed) {
    try {
      const filePath = getLauncherSettingsPath();
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(result.nextSettings, null, 2), 'utf8');
    } catch {
      // ignore startup reconciliation write error
    }
  }
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir || typeof targetPath !== 'string' || typeof baseDir !== 'string') {
    return false;
  }
  const cleanTarget = path.resolve(targetPath);
  const cleanBase = path.resolve(baseDir);
  if (cleanTarget.includes('\0') || cleanBase.includes('\0')) return false;
  if (process.platform === 'win32') {
    const t = cleanTarget.toLowerCase();
    const b = cleanBase.toLowerCase();
    return t === b || t.startsWith(b + path.sep);
  }
  return cleanTarget === cleanBase || cleanTarget.startsWith(cleanBase + path.sep);
}

function isAllowedAppUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  const trimmed = rawUrl.trim();
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    try {
      const candidate = new URL(trimmed);
      const expected = new URL(devServerUrl);
      return candidate.origin === expected.origin;
    } catch {
      return false;
    }
  }
  if (!trimmed.toLowerCase().startsWith('file://')) return false;
  try {
    const filePath = path.resolve(fileURLToPath(trimmed));
    if (isPathInsideDir(filePath, PACKAGED_DIST_DIR)) {
      return true;
    }
    try {
      const realTarget = fs.realpathSync(filePath);
      const realBase = fs.realpathSync(PACKAGED_DIST_DIR);
      return isPathInsideDir(realTarget, realBase);
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    console.warn('[ipc] Rejected IPC request: mainWindow unavailable or destroyed');
    return false;
  }
  if (event.sender !== mainWindow.webContents) {
    console.warn('[ipc] Rejected IPC request: sender WebContents mismatch');
    return false;
  }
  const senderUrl = event.senderFrame?.url || '';
  const allowed = isAllowedAppUrl(senderUrl);
  if (!allowed) {
    console.warn('[ipc] Rejected IPC request from disallowed sender URL:', senderUrl || '<empty>');
  }
  return allowed;
}

let autoUpdaterConfigured = false;

function configureAutoUpdater() {
  if (!isAutoUpdateSupported() || autoUpdaterConfigured) {
    return;
  }
  autoUpdaterConfigured = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = true;

  autoUpdater.isUpdateAvailable = async (updateInfo) => {
    if (!updateInfo || typeof updateInfo.version !== 'string' || !updateInfo.version.trim()) {
      throw new Error(
        `This file could not be downloaded, or the latest version (from update server) does not have a valid semver version: "${updateInfo?.version}"`
      );
    }
    if (!(await Promise.resolve(autoUpdater.isUpdateSupported(updateInfo)))) {
      return false;
    }
    if (!(await Promise.resolve(autoUpdater.isUserWithinRollout(updateInfo)))) {
      return false;
    }

    reconcileUpdaterAndHistoryAtStartup();
    const candidate = extractUpdateCandidateSignature(updateInfo, process.platform, process.arch);
    const buildMeta = readBundledBuildMeta();
    const persisted = readDesktopLauncherSettings();
    const evalResult = evaluateUpdateAvailability({
      currentVersion: updateState.currentVersion,
      currentBuiltAt: buildMeta.builtAt,
      currentCommitSha: buildMeta.commitSha,
      currentWorkflowRunId: buildMeta.workflowRunId,
      currentWorkflowRunAttempt: buildMeta.workflowRunAttempt,
      installedSignature: persisted.installedReleaseSignature || null,
      remoteVersion: candidate.version || updateInfo.version,
      remoteSha512: candidate.sha512,
      remoteReleaseDate: candidate.releaseDate,
      remoteCommitSha: candidate.commitSha,
      remoteWorkflowRunId: candidate.workflowRunId,
      remoteWorkflowRunAttempt: candidate.workflowRunAttempt,
      allowDowngrade: true,
      allowSameVersion: true,
    });

    if (evalResult.adoptSignature) {
      writeDesktopLauncherSettings({ installedReleaseSignature: evalResult.adoptSignature });
    }

    if (evalResult.updateAvailable) {
      lastEvaluatedCandidate = candidate;
      return true;
    }
    return false;
  };

  const devConfigPath = path.join(__dirname, '../dev-app-update.yml');
  if (!app.isPackaged && fs.existsSync(devConfigPath)) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = devConfigPath;
  }

  autoUpdater.setFeedURL({
    provider: 'github',
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    releaseType: 'release',
  });

  autoUpdater.on('checking-for-update', () => {
    patchUpdateState({
      status: 'checking',
      error: null,
      progress: null,
    });
  });

  autoUpdater.on('update-available', (info) => {
    releaseNotesCache.clear();
    releaseHistoryCache = { items: null, fetchedAt: 0 };
    patchUpdateState({
      status: 'available',
      availableVersion: info?.version || null,
      releaseName: info?.releaseName || null,
      releaseNotes: stripHtmlNotes(info?.releaseNotes),
      releaseDate: info?.releaseDate || null,
      progress: null,
      error: null,
      postponed: false,
      lastCheckedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    patchUpdateState({
      status: 'not-available',
      availableVersion: info?.version || updateState.currentVersion,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      progress: null,
      error: null,
      postponed: false,
      lastCheckedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    const now = Date.now();
    const percent = Math.max(0, Math.min(100, Math.round((progressObj?.percent || 0) * 10) / 10));
    if (percent < 100 && now - lastProgressEmitAt < 120) {
      return;
    }
    lastProgressEmitAt = now;
    patchUpdateState({
      status: 'downloading',
      progress: {
        percent,
        bytesPerSecond: Math.round(progressObj?.bytesPerSecond || 0),
        transferred: Math.round(progressObj?.transferred || 0),
        total: Math.round(progressObj?.total || 0),
      },
      error: null,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    releaseNotesCache.clear();
    releaseHistoryCache = { items: null, fetchedAt: 0 };
    const candidate = extractUpdateCandidateSignature(info, process.platform, process.arch);
    const buildMeta = readBundledBuildMeta();
    writeDesktopLauncherSettings({
      pendingUpdateInstall: {
        version:
          candidate.version ||
          String(info?.version || updateState.availableVersion || '')
            .replace(/^v/i, '')
            .trim(),
        previousVersion: readPackageVersion(),
        previousBuiltAt: buildMeta.builtAt || null,
        previousCommitSha: buildMeta.commitSha || null,
        previousWorkflowRunId: buildMeta.workflowRunId || null,
        sha512: candidate.sha512 || lastEvaluatedCandidate?.sha512 || null,
        releaseDate: candidate.releaseDate || lastEvaluatedCandidate?.releaseDate || null,
        commitSha: candidate.commitSha || lastEvaluatedCandidate?.commitSha || null,
        workflowRunId: candidate.workflowRunId || lastEvaluatedCandidate?.workflowRunId || null,
        workflowRunAttempt:
          candidate.workflowRunAttempt || lastEvaluatedCandidate?.workflowRunAttempt || null,
        downloadedAt: new Date().toISOString(),
      },
    });
    patchUpdateState({
      status: 'downloaded',
      availableVersion: info?.version || updateState.availableVersion,
      releaseName: info?.releaseName || updateState.releaseName,
      releaseNotes: stripHtmlNotes(info?.releaseNotes) || updateState.releaseNotes,
      releaseDate: info?.releaseDate || updateState.releaseDate,
      progress: {
        percent: 100,
        bytesPerSecond: 0,
        transferred: updateState.progress?.total || 0,
        total: updateState.progress?.total || 0,
      },
      error: null,
      postponed: false,
    });
  });

  autoUpdater.on('before-quit-for-update', () => {
    isQuitting = true;
  });

  autoUpdater.on('error', (err) => {
    const rawMsg = err instanceof Error ? err.message : String(err || 'Update check failed.');
    const scrubbedMsg = rawMsg
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
      .replace(/([?&](?:token|access_token|key|secret)=)[^&\s]+/gi, '$1[redacted]');

    // If Squirrel.Mac rejects code signature on an unsigned macOS install, fall back cleanly to DMG download
    if (
      process.platform === 'darwin' &&
      (/code signature/i.test(scrubbedMsg) || /could not get code signature/i.test(scrubbedMsg) || /shipit/i.test(scrubbedMsg))
    ) {
      macSigningChecked = true;
      macAppCodeSigned = false;
      patchUpdateState({
        status: updateState.availableVersion ? 'available' : 'idle',
        autoUpdateSupported: false,
        manualDownloadUrl: getManualDownloadUrlForCurrentPlatform(),
        progress: null,
        error: null,
        lastCheckedAt: new Date().toISOString(),
      });
      return;
    }

    const friendlyMsg = scrubbedMsg.includes('ERR_INTERNET_DISCONNECTED') || scrubbedMsg.includes('ENOTFOUND')
      ? 'Unable to reach GitHub Releases. Please check your internet connection.'
      : scrubbedMsg.split('\n')[0].slice(0, 220);

    patchUpdateState({
      status: 'error',
      progress: null,
      error: friendlyMsg,
      lastCheckedAt: new Date().toISOString(),
    });
  });
}

async function checkGithubReleasesFallback() {
  patchUpdateState({
    status: 'checking',
    error: null,
    progress: null,
  });
  try {
    const res = await fetchGithubReleaseResult(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
    );
    if (!res.ok) {
      if (res.status === 404) {
        patchUpdateState({
          status: 'not-available',
          availableVersion: updateState.currentVersion,
          releaseName: null,
          releaseNotes: null,
          releaseDate: null,
          manualDownloadUrl: null,
          progress: null,
          error: null,
          postponed: false,
          lastCheckedAt: new Date().toISOString(),
        });
        return;
      }
      throw new Error(
        res.status > 0
          ? `GitHub Releases returned HTTP ${res.status}. Please retry in a moment.`
          : res.error || 'Unable to reach GitHub Releases. Please check your internet connection.'
      );
    }

    const latestRel = res.data;
    if (!latestRel || latestRel.draft || latestRel.prerelease) {
      patchUpdateState({
        status: 'not-available',
        availableVersion: updateState.currentVersion,
        releaseName: null,
        releaseNotes: null,
        releaseDate: null,
        manualDownloadUrl: null,
        progress: null,
        error: null,
        postponed: false,
        lastCheckedAt: new Date().toISOString(),
      });
      return;
    }

    const latestVer = String(latestRel.tag_name || latestRel.name || '')
      .replace(/^v/i, '')
      .trim();
    if (!latestVer) {
      throw new Error('Latest release tag is missing a valid version number.');
    }

    const releaseUrl =
      typeof latestRel.html_url === 'string' && /^https:\/\/github\.com\//i.test(latestRel.html_url)
        ? latestRel.html_url
        : `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
    const directPlatformUrl = getManualDownloadUrlForCurrentPlatform(releaseUrl);
    reconcileUpdaterAndHistoryAtStartup();
    const ghSig = extractGithubReleaseSignature(
      latestRel,
      process.platform,
      process.arch,
      detectLinuxPackageType()
    );
    const buildMeta = readBundledBuildMeta();
    const persisted = readDesktopLauncherSettings();
    const evalResult = evaluateUpdateAvailability({
      currentVersion: updateState.currentVersion,
      currentBuiltAt: buildMeta.builtAt,
      currentCommitSha: buildMeta.commitSha,
      currentWorkflowRunId: buildMeta.workflowRunId,
      currentWorkflowRunAttempt: buildMeta.workflowRunAttempt,
      installedSignature: persisted.installedReleaseSignature || null,
      remoteVersion: latestVer,
      remoteSha512: ghSig.sha512,
      remoteReleaseDate: ghSig.releaseDate,
      remoteCommitSha: ghSig.commitSha,
      remoteWorkflowRunId: ghSig.workflowRunId,
      remoteWorkflowRunAttempt: ghSig.workflowRunAttempt,
      allowDowngrade: true,
      allowSameVersion: true,
    });
    if (evalResult.adoptSignature) {
      writeDesktopLauncherSettings({ installedReleaseSignature: evalResult.adoptSignature });
    }
    if (evalResult.updateAvailable) {
      lastEvaluatedCandidate = ghSig;
      releaseNotesCache.clear();
      releaseHistoryCache = { items: null, fetchedAt: 0 };
      patchUpdateState({
        status: 'available',
        availableVersion: latestVer,
        releaseName:
          typeof latestRel.name === 'string' && latestRel.name.trim()
            ? latestRel.name.trim()
            : `SecretArea v${latestVer}`,
        releaseNotes:
          typeof latestRel.body === 'string' && latestRel.body.trim()
            ? stripHtmlNotes(latestRel.body) || latestRel.body.trim()
            : null,
        releaseDate:
          ghSig.releaseDate ||
          (typeof latestRel.published_at === 'string' ? latestRel.published_at : null),
        manualDownloadUrl: directPlatformUrl,
        progress: null,
        error: null,
        postponed: false,
        lastCheckedAt: new Date().toISOString(),
      });
    } else {
      patchUpdateState({
        status: 'not-available',
        availableVersion: updateState.currentVersion,
        releaseName: null,
        releaseNotes: null,
        releaseDate: null,
        manualDownloadUrl: null,
        progress: null,
        error: null,
        postponed: false,
        lastCheckedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    patchUpdateState({
      status: 'error',
      progress: null,
      error: err instanceof Error ? err.message : 'Unable to check GitHub Releases.',
      lastCheckedAt: new Date().toISOString(),
    });
  }
}

async function runUpdateCheck({ manual }) {
  if (updateState.status === 'downloading' || updateState.status === 'downloaded') {
    return { ...updateState };
  }

  if (activeCheckPromise) {
    if (manual && !updateState.isManualCheck) {
      patchUpdateState({ isManualCheck: true });
    }
    await activeCheckPromise;
    return { ...updateState };
  }

  const devConfigExists = fs.existsSync(path.join(__dirname, '../dev-app-update.yml'));
  if (!app.isPackaged && !devConfigExists && !manual) {
    return { ...updateState };
  }

  updateState.isManualCheck = Boolean(manual);
  if (manual) {
    updateState.postponed = false;
  }

  patchUpdateState({
    status: 'checking',
    isManualCheck: Boolean(manual),
    error: null,
    progress: null,
    ...(manual ? { postponed: false } : {}),
  });

  if (!app.isPackaged && !devConfigExists) {
    activeCheckPromise = (async () => {
      try {
        await checkGithubReleasesFallback();
      } finally {
        activeCheckPromise = null;
      }
    })();
    await activeCheckPromise;
    return { ...updateState };
  }

  if (process.platform === 'darwin' && app.isPackaged && !macSigningChecked) {
    await detectMacCodeSigningStatus();
    patchUpdateState({ autoUpdateSupported: isAutoUpdateSupported() });
    if (isAutoUpdateSupported()) {
      configureAutoUpdater();
    }
  }

  // On Linux .deb / non-AppImage installs and unsigned macOS builds, check GitHub Releases directly
  // and direct users to download the verified package/DMG asset safely.
  if (!isAutoUpdateSupported() && app.isPackaged) {
    activeCheckPromise = (async () => {
      try {
        await checkGithubReleasesFallback();
      } finally {
        activeCheckPromise = null;
      }
    })();

    await activeCheckPromise;
    return { ...updateState };
  }

  configureAutoUpdater();

  activeCheckPromise = (async () => {
    let checkTimeout = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        checkTimeout = setTimeout(() => {
          reject(new Error('Update check timed out. Checking GitHub Releases instead.'));
        }, 20000);
      });
      const checkResult = await Promise.race([autoUpdater.checkForUpdates(), timeoutPromise]);
      // electron-updater returns null cleanly without emitting events in portable or inactive setups;
      // fall back to GitHub Releases so manual/auto checks always settle to a concrete state.
      if (checkResult === null || updateState.status === 'checking' || updateState.status === 'idle') {
        await checkGithubReleasesFallback();
      }
    } catch {
      if (updateState.status === 'checking' || updateState.status === 'idle') {
        await checkGithubReleasesFallback();
      }
    } finally {
      if (checkTimeout) clearTimeout(checkTimeout);
      activeCheckPromise = null;
    }
  })();

  await activeCheckPromise;
  return { ...updateState };
}

async function runUpdateDownload() {
  if (updateState.status === 'downloaded') {
    return { ...updateState };
  }
  if (!isAutoUpdateSupported()) {
    const safeUrl = parseSafeExternalUrl(
      updateState.manualDownloadUrl || getManualDownloadUrlForCurrentPlatform()
    );
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
    return { ...updateState };
  }
  if (activeDownloadPromise) {
    await activeDownloadPromise;
    return { ...updateState };
  }
  if (updateState.status !== 'available' && updateState.status !== 'error') {
    return { ...updateState };
  }

  lastProgressEmitAt = 0;
  patchUpdateState({
    status: 'downloading',
    error: null,
    postponed: false,
    progress: {
      percent: 0,
      bytesPerSecond: 0,
      transferred: 0,
      total: 0,
    },
  });

  activeDownloadPromise = (async () => {
    try {
      await autoUpdater.downloadUpdate();
    } catch {
      // Error state handled by autoUpdater 'error' listener
    } finally {
      activeDownloadPromise = null;
    }
  })();

  await activeDownloadPromise;
  return { ...updateState };
}

function registerUpdaterIpc() {
  ipcMain.handle('updater:get-version', (event) => {
    if (!isTrustedSender(event)) return '';
    return updateState.currentVersion;
  });

  ipcMain.handle('updater:get-state', (event) => {
    if (!isTrustedSender(event)) return null;
    return { ...updateState };
  });

  ipcMain.handle('updater:check', async (event) => {
    if (!isTrustedSender(event)) return null;
    return runUpdateCheck({ manual: true });
  });

  ipcMain.handle('updater:download', async (event) => {
    if (!isTrustedSender(event)) return null;
    return runUpdateDownload();
  });

  ipcMain.handle('updater:postpone', (event) => {
    if (!isTrustedSender(event)) return null;
    patchUpdateState({ postponed: true });
    return { ...updateState };
  });

  ipcMain.handle('updater:install', (event) => {
    if (!isTrustedSender(event)) return;
    if (updateState.status !== 'downloaded') return;
    isQuitting = true;
    setImmediate(() => {
      autoUpdater.quitAndInstall(false, true);
    });
  });

  ipcMain.handle('updater:get-release-notes', async (event, version) => {
    if (!isTrustedSender(event)) return null;
    const requestedVersion =
      typeof version === 'string' && version.trim()
        ? version.trim()
        : readPackageVersion();
    return fetchReleaseNotesForVersion(requestedVersion);
  });

  ipcMain.handle('updater:get-release-history', async (event, forceRefresh) => {
    if (!isTrustedSender(event)) return [];
    return fetchReleaseHistory(Boolean(forceRefresh));
  });

  ipcMain.handle('window:is-fullscreen', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('window:set-fullscreen', (event, flag) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(Boolean(flag));
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('window:is-maximized', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    return mainWindow.isMaximized();
  });

  ipcMain.handle('window:minimize', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.minimize();
    return true;
  });

  ipcMain.handle('window:toggle-maximize', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
      return false;
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('window:close', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.close();
    return true;
  });

  ipcMain.handle('window:reload-main', (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.webContents.reload();
    return true;
  });

  ipcMain.handle('system:get-specs', async (event, forceRefresh) => {
    if (!isTrustedSender(event)) return null;
    return getSystemSpecs(Boolean(forceRefresh));
  });

  ipcMain.handle('settings:get-desktop', (event) => {
    if (!isTrustedSender(event)) return null;
    return getDesktopSettingsPayload();
  });

  ipcMain.handle('settings:set-start-with-computer', (event, enabled) => {
    if (!isTrustedSender(event)) return null;
    return applyStartWithComputerSetting(Boolean(enabled));
  });

  ipcMain.handle('settings:set-close-behavior', (event, behavior) => {
    if (!isTrustedSender(event)) return null;
    return applyCloseBehaviorSetting(behavior);
  });

  ipcMain.handle('app:exit-completely', (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    setImmediate(() => {
      performFullAppShutdown();
    });
    return { ok: true };
  });

  ipcMain.handle('settings:complete-onboarding', (event, payload = true) => {
    if (!isTrustedSender(event)) return null;
    const completed =
      typeof payload === 'object' && payload !== null
        ? Boolean(payload.completed ?? true)
        : Boolean(payload);
    const rawVersion =
      typeof payload === 'object' &&
      payload !== null &&
      typeof payload.version === 'string' &&
      payload.version.trim()
        ? payload.version.trim()
        : readPackageVersion();
    const version = /^[0-9A-Za-z._-]{1,32}$/.test(rawVersion)
      ? rawVersion
      : readPackageVersion();
    const rawSetupSchema =
      typeof payload === 'object' && payload !== null && Number.isFinite(Number(payload.setupSchemaVersion))
        ? Number(payload.setupSchemaVersion)
        : SETUP_SCHEMA_VERSION;
    writeDesktopLauncherSettings({
      onboardingCompleted: completed,
      setupSchemaVersion: completed ? rawSetupSchema : 0,
      lastOnboardedVersion: completed ? version : null,
      lastSeenVersion: completed ? version : null,
      justUpdatedBuildNotice: false,
      updateHistoryEpoch: UPDATE_HISTORY_RESET_EPOCH,
    });
    if (componentManager) {
      componentManager.emitSnapshot();
    }
    return getDesktopSettingsPayload();
  });

  ipcMain.handle('settings:mark-version-seen', (event, rawVersion) => {
    if (!isTrustedSender(event)) return null;
    const candidate =
      typeof rawVersion === 'string' && rawVersion.trim()
        ? rawVersion.trim()
        : readPackageVersion();
    const version = /^[0-9A-Za-z._-]{1,32}$/.test(candidate) ? candidate : readPackageVersion();
    writeDesktopLauncherSettings({
      lastSeenVersion: version,
      justUpdatedBuildNotice: false,
      updateHistoryEpoch: UPDATE_HISTORY_RESET_EPOCH,
    });
    return getDesktopSettingsPayload();
  });

  ipcMain.handle('settings:set-performance', (event, payload) => {
    if (!isTrustedSender(event)) return null;
    const normalized = normalizePerformancePayload(payload);
    writeDesktopLauncherSettings({ performanceSettings: normalized });
    applyPerformanceConfigToSubsystems(normalized);
    return { ok: true, effective: normalized };
  });

  ipcMain.handle('app:get-performance-metrics', (event) => {
    if (!isTrustedSender(event)) return null;
    return collectDesktopPerformanceMetrics();
  });

  ipcMain.handle('appearance:get-system', (event) => {
    if (!isTrustedSender(event)) return null;
    return getSystemAppearancePayload();
  });

  ipcMain.handle('appearance:set-window-theme', (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false };
    applyWindowDesktopGlass(payload || {});
    return { ok: true };
  });
}

function applyWindowDesktopGlass(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const activeTheme = payload && typeof payload.activeTheme === 'string' ? payload.activeTheme : 'default';
  const activeOsTheme =
    payload && typeof payload.activeOsTheme === 'string' ? payload.activeOsTheme : 'windows';
  const customEnabled = Boolean(payload && payload.customEnabled);
  const lightMode = Boolean(payload && payload.lightMode);
  const wantsDesktopGlass =
    !customEnabled &&
    activeTheme === 'default' &&
    (activeOsTheme === 'linux' || activeOsTheme === 'macos');

  if (process.platform === 'darwin') {
    try {
      mainWindow.setVibrancy(wantsDesktopGlass ? (lightMode ? 'under-window' : 'hud') : null);
    } catch {
      // Ignore macOS vibrancy unsupported fallback cleanly
    }
  }
}

function getSystemAppearancePayload() {
  return {
    shouldUseDarkColors: Boolean(nativeTheme.shouldUseDarkColors),
    themeSource: nativeTheme.themeSource || 'system',
    highContrast: Boolean(nativeTheme.shouldUseHighContrastColors),
  };
}

const releaseNotesCache = new Map();

function fetchGithubReleaseResult(apiPath) {
  return new Promise((resolve) => {
    const req = https.get(
      {
        hostname: 'api.github.com',
        path: apiPath,
        timeout: 6500,
        headers: {
          'User-Agent': `SecretArea/${readPackageVersion()}`,
          Accept: 'application/vnd.github+json',
        },
      },
      (res) => {
        const statusCode = res?.statusCode || 0;
        if (!res || statusCode !== 200) {
          res?.resume();
          resolve({
            ok: false,
            status: statusCode,
            data: null,
            error: statusCode ? `HTTP ${statusCode}` : 'Unexpected empty response',
          });
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 512 * 1024) {
            body += chunk;
          }
        });
        res.on('end', () => {
          try {
            resolve({ ok: true, status: 200, data: JSON.parse(body), error: null });
          } catch {
            resolve({ ok: false, status: 200, data: null, error: 'Malformed GitHub JSON response' });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, data: null, error: 'GitHub Releases request timed out.' });
    });
    req.on('error', (err) => {
      resolve({
        ok: false,
        status: 0,
        data: null,
        error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
      });
    });
  });
}

async function fetchGithubReleaseJson(apiPath) {
  const res = await fetchGithubReleaseResult(apiPath);
  return res.ok ? res.data : null;
}

async function fetchReleaseNotesForVersion(rawVersion) {
  const cleanVersion = String(rawVersion || readPackageVersion())
    .replace(/^v/i, '')
    .trim();
  if (!/^[0-9A-Za-z._-]{1,32}$/.test(cleanVersion)) {
    return null;
  }
  if (releaseNotesCache.has(cleanVersion)) {
    return releaseNotesCache.get(cleanVersion);
  }

  let data = await fetchGithubReleaseJson(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/v${encodeURIComponent(cleanVersion)}`
  );
  if (!data) {
    data = await fetchGithubReleaseJson(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${encodeURIComponent(cleanVersion)}`
    );
  }

  if (!data && updateState.releaseNotes && updateState.availableVersion === cleanVersion) {
    const fallback = {
      version: cleanVersion,
      releaseName: updateState.releaseName || `SecretArea v${cleanVersion}`,
      notes: updateState.releaseNotes,
      publishedAt: updateState.releaseDate || null,
      source: 'updater',
    };
    releaseNotesCache.set(cleanVersion, fallback);
    return fallback;
  }

  if (!data || typeof data.body !== 'string') {
    return null;
  }

  const parsed = {
    version: cleanVersion,
    releaseName: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `SecretArea v${cleanVersion}`,
    notes: stripHtmlNotes(data.body) || data.body.trim(),
    publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
    source: 'github',
  };
  const MAX_RELEASE_NOTES_CACHE = 24;
  if (releaseNotesCache.size >= MAX_RELEASE_NOTES_CACHE) {
    const oldestKey = releaseNotesCache.keys().next().value;
    if (oldestKey !== undefined) {
      releaseNotesCache.delete(oldestKey);
    }
  }
  releaseNotesCache.set(cleanVersion, parsed);
  return parsed;
}

const RELEASE_HISTORY_TTL_MS = 10 * 60 * 1000;
let releaseHistoryCache = { items: null, fetchedAt: 0 };

async function fetchReleaseHistory(forceRefresh = false) {
  if (
    !forceRefresh &&
    Array.isArray(releaseHistoryCache.items) &&
    Date.now() - releaseHistoryCache.fetchedAt < RELEASE_HISTORY_TTL_MS
  ) {
    return releaseHistoryCache.items;
  }

  const data = await fetchGithubReleaseJson(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=25`
  );
  if (!Array.isArray(data)) {
    return Array.isArray(releaseHistoryCache.items) ? releaseHistoryCache.items : [];
  }

  const parsedList = data
    .filter((rel) => rel && !rel.draft)
    .map((rel) => {
      const rawTag = String(rel.tag_name || rel.name || '').trim();
      const version = rawTag.replace(/^v/i, '').trim();
      const notes =
        typeof rel.body === 'string' && rel.body.trim()
          ? stripHtmlNotes(rel.body) || rel.body.trim()
          : '';
      return {
        version,
        tagName: rawTag || (version ? `v${version}` : ''),
        releaseName:
          typeof rel.name === 'string' && rel.name.trim()
            ? rel.name.trim()
            : `SecretArea v${version}`,
        notes,
        publishedAt: typeof rel.published_at === 'string' ? rel.published_at : null,
        htmlUrl:
          typeof rel.html_url === 'string' && /^https:\/\/github\.com\//i.test(rel.html_url)
            ? rel.html_url
            : null,
        prerelease: Boolean(rel.prerelease),
        source: 'github',
      };
    })
    .filter((entry) => Boolean(entry.version));

  releaseHistoryCache = {
    items: parsedList,
    fetchedAt: Date.now(),
  };
  return parsedList;
}

function getLauncherSettingsPath() {
  return path.join(app.getPath('userData'), 'launcher-settings.json');
}

function readDesktopLauncherSettings() {
  try {
    const filePath = getLauncherSettingsPath();
    if (!fs.existsSync(filePath)) {
      return { startWithComputer: false, closeBehavior: 'exit' };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const startWithComputer = Boolean(parsed?.startWithComputer);
    const rawBehavior = parsed?.closeBehavior;
    const closeBehavior =
      rawBehavior === 'minimize-to-tray' || rawBehavior === 'exit'
        ? rawBehavior
        : startWithComputer
        ? 'minimize-to-tray'
        : 'exit';
    return {
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
      startWithComputer,
      closeBehavior,
    };
  } catch {
    return { startWithComputer: false, closeBehavior: 'exit' };
  }
}

function writeDesktopLauncherSettings(next) {
  try {
    const filePath = getLauncherSettingsPath();
    const existing = readDesktopLauncherSettings();
    const nextStart = Boolean(
      next && typeof next.startWithComputer === 'boolean'
        ? next.startWithComputer
        : existing.startWithComputer
    );
    const rawBehavior = next?.closeBehavior ?? existing.closeBehavior;
    const closeBehavior =
      rawBehavior === 'minimize-to-tray' || rawBehavior === 'exit'
        ? rawBehavior
        : nextStart
        ? 'minimize-to-tray'
        : 'exit';
    const merged = {
      ...existing,
      ...(next && typeof next === 'object' ? next : {}),
      startWithComputer: nextStart,
      closeBehavior,
    };
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf8');
  } catch {
    // ignore disk write errors
  }
}

function isTrayLaunchRequested() {
  if (process.argv.includes('--tray')) return true;
  if (process.platform === 'darwin') {
    try {
      return Boolean(app.getLoginItemSettings().wasOpenedAsHidden);
    } catch {
      return false;
    }
  }
  return false;
}

function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow({ startHidden: false });
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function clearStartupDeferredTimers() {
  while (startupDeferredTimers.length > 0) {
    const timer = startupDeferredTimers.pop();
    if (timer) clearTimeout(timer);
  }
}

let gracefulShutdownPromise = null;
let gracefulShutdownCompleted = false;

function stopNonDownloadSubsystemsSync() {
  isQuitting = true;
  clearStartupDeferredTimers();
  try {
    if (overlayManager) overlayManager.shutdown();
  } catch {
    // ignore
  }
  try {
    if (hardwareMonitor) hardwareMonitor.shutdown();
  } catch {
    // ignore
  }
  try {
    if (qbitSetupManager) qbitSetupManager.shutdown();
  } catch {
    // ignore
  }
  try {
    if (aria2Manager) aria2Manager.cancelOperation();
  } catch {
    // ignore
  }
}

async function runGracefulAppShutdown(timeoutMs = 3500) {
  if (gracefulShutdownPromise) {
    return gracefulShutdownPromise;
  }
  gracefulShutdownPromise = (async () => {
    stopNonDownloadSubsystemsSync();
    if (downloadManager) {
      let timeoutHandle = null;
      try {
        await Promise.race([
          Promise.resolve(downloadManager.shutdown()),
          new Promise((resolve) => {
            timeoutHandle = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } catch {
        // ignore download shutdown error
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    }
    if (aria2Manager) {
      let ariaTimeout = null;
      try {
        await Promise.race([
          Promise.resolve(aria2Manager.shutdown()),
          new Promise((resolve) => {
            ariaTimeout = setTimeout(resolve, 2000);
          }),
        ]);
      } catch {
        // ignore aria2 shutdown error
      } finally {
        if (ariaTimeout) clearTimeout(ariaTimeout);
      }
    }
    gracefulShutdownCompleted = true;
  })();
  return gracefulShutdownPromise;
}

async function performFullAppShutdown() {
  await runGracefulAppShutdown();
  destroySystemTray();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
  }
  app.quit();
}

function getLinuxAutostartDesktopPath() {
  const xdgConfigHome =
    typeof process.env.XDG_CONFIG_HOME === 'string' && process.env.XDG_CONFIG_HOME.trim()
      ? process.env.XDG_CONFIG_HOME.trim()
      : path.join(os.homedir(), '.config');
  return path.join(xdgConfigHome, 'autostart', 'secretarea.desktop');
}

const IS_OVERLAY_SUPPORTED = process.platform === 'win32';

function buildTrayMenuTemplate() {
  const template = [
    {
      label: 'Open SecretArea',
      click: () => showAndFocusMainWindow(),
    },
  ];

  if (IS_OVERLAY_SUPPORTED && overlayManager) {
    const ovState = overlayManager.getRuntimeState?.() || null;
    const ovEnabled = Boolean(ovState?.config?.enabled);
    const ovVisible = Boolean(ovState?.config?.visible);
    const ovPaused = Boolean(ovState?.monitoringPaused);
    const ovMode = ovState?.config?.behavior?.mode || 'desktop';
    const profiles = Array.isArray(ovState?.config?.profiles) ? ovState.config.profiles : [];
    const activeProfileId = ovState?.config?.activeProfileId || '';

    template.push(
      { type: 'separator' },
      {
        label: ovEnabled ? 'Disable Performance Overlay' : 'Enable Performance Overlay',
        click: () => {
          overlayManager?.setEnabled?.(!ovEnabled);
        },
      }
    );

    if (ovEnabled) {
      template.push(
        {
          label: ovVisible ? 'Hide Overlay' : 'Show Overlay',
          click: () => overlayManager?.toggleVisibility?.(),
        },
        {
          label: ovPaused ? 'Resume Hardware Monitoring' : 'Pause Hardware Monitoring',
          click: () => overlayManager?.togglePauseMonitoring?.(),
        },
        {
          label: 'Overlay Mode',
          submenu: [
            {
              label: 'In-Game Overlay (Auto Detect)',
              type: 'radio',
              checked: ovMode === 'in-game',
              click: () => overlayManager?.setMode?.('in-game'),
            },
            {
              label: 'Desktop Overlay',
              type: 'radio',
              checked: ovMode === 'desktop',
              click: () => overlayManager?.setMode?.('desktop'),
            },
            {
              label: 'Both (In-Game & Desktop)',
              type: 'radio',
              checked: ovMode === 'both',
              click: () => overlayManager?.setMode?.('both'),
            },
          ],
        }
      );
      if (profiles.length > 0) {
        template.push({
          label: 'Overlay Profile',
          submenu: profiles.map((p) => ({
            label: p.name,
            type: 'radio',
            checked: p.id === activeProfileId,
            click: () => overlayManager?.switchProfile?.(p.id),
          })),
        });
      }
      template.push({
        label: 'Stop Overlay Background Service',
        click: () => overlayManager?.exitBackgroundService?.(),
      });
    }
  }

  template.push(
    { type: 'separator' },
    {
      label: 'Exit SecretArea Completely',
      click: () => performFullAppShutdown(),
    }
  );
  return template;
}

function refreshSystemTrayMenu() {
  if (!appTray || appTray.isDestroyed()) return;
  try {
    appTray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate()));
  } catch {
    // ignore tray menu rebuild error
  }
}

function syncTrayLifecycleForSettings() {
  const persisted = readDesktopLauncherSettings();
  const shouldKeepTray =
    persisted.startWithComputer ||
    persisted.closeBehavior === 'minimize-to-tray' ||
    isTrayLaunchRequested() ||
    (IS_OVERLAY_SUPPORTED && Boolean(overlayManager?.shouldKeepBackgroundAlive?.()));

  if (shouldKeepTray) {
    ensureSystemTray();
    refreshSystemTrayMenu();
  } else {
    destroySystemTray();
  }
}

function ensureSystemTray() {
  if (appTray && !appTray.isDestroyed()) {
    refreshSystemTrayMenu();
    return appTray;
  }
  const iconPath = resolveAppIcon();
  let trayImg = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  if (!trayImg.isEmpty()) {
    const iconSize = process.platform === 'darwin' ? 18 : 16;
    trayImg = trayImg.resize({ width: iconSize, height: iconSize });
  }
  try {
    appTray = new Tray(trayImg);
    appTray.setToolTip('SecretArea');
    refreshSystemTrayMenu();
    appTray.on('click', () => showAndFocusMainWindow());
    appTray.on('double-click', () => showAndFocusMainWindow());
    return appTray;
  } catch {
    appTray = null;
    return null;
  }
}

function destroySystemTray() {
  if (appTray && !appTray.isDestroyed()) {
    appTray.destroy();
  }
  appTray = null;
}

function syncLoginItemWithOs(enabled) {
  if (!app.isPackaged) return false;
  if (process.platform === 'linux') {
    try {
      const desktopPath = getLinuxAutostartDesktopPath();
      if (!enabled) {
        if (fs.existsSync(desktopPath)) {
          fs.unlinkSync(desktopPath);
        }
        return true;
      }
      const launchTarget =
        (typeof process.env.APPIMAGE === 'string' && process.env.APPIMAGE.trim()) ||
        process.execPath;
      if (!launchTarget || /[\r\n\0"]/.test(launchTarget)) {
        return false;
      }
      fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
      const desktopEntry = [
        '[Desktop Entry]',
        'Type=Application',
        'Version=1.0',
        'Name=SecretArea',
        'Comment=SecretArea Desktop Game Launcher',
        `Exec="${launchTarget}" --tray`,
        'Terminal=false',
        'Categories=Game;Utility;',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n');
      fs.writeFileSync(desktopPath, desktopEntry, 'utf8');
      return true;
    } catch {
      return false;
    }
  }
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
      path: process.execPath,
      args: enabled ? ['--tray'] : [],
    });
    return true;
  } catch {
    return false;
  }
}

function getDesktopSettingsPayload() {
  reconcileUpdaterAndHistoryAtStartup();
  const persisted = readDesktopLauncherSettings();
  let startWithComputer = persisted.startWithComputer;
  if (app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')) {
    try {
      const loginSettings = app.getLoginItemSettings({
        path: process.execPath,
        args: ['--tray'],
      });
      if (typeof loginSettings?.openAtLogin === 'boolean') {
        startWithComputer = loginSettings.openAtLogin || persisted.startWithComputer;
      }
    } catch {
      // fallback to persisted setting
    }
  } else if (app.isPackaged && process.platform === 'linux') {
    try {
      startWithComputer = fs.existsSync(getLinuxAutostartDesktopPath()) || persisted.startWithComputer;
    } catch {
      // fallback to persisted setting
    }
  }
  return {
    startWithComputer,
    closeBehavior: persisted.closeBehavior === 'minimize-to-tray' ? 'minimize-to-tray' : 'exit',
    onboardingCompleted: Boolean(persisted.onboardingCompleted),
    setupSchemaVersion: Number.isFinite(Number(persisted.setupSchemaVersion))
      ? Number(persisted.setupSchemaVersion)
      : persisted.onboardingCompleted
      ? 1
      : 0,
    dismissedUpgradeBannerVersion:
      typeof persisted.dismissedUpgradeBannerVersion === 'string'
        ? persisted.dismissedUpgradeBannerVersion
        : null,
    lastOnboardedVersion:
      typeof persisted.lastOnboardedVersion === 'string' && persisted.lastOnboardedVersion.trim()
        ? persisted.lastOnboardedVersion.trim()
        : null,
    lastSeenVersion:
      typeof persisted.lastSeenVersion === 'string' && persisted.lastSeenVersion.trim()
        ? persisted.lastSeenVersion.trim()
        : null,
    justUpdatedSameVersion: Boolean(persisted.justUpdatedBuildNotice),
    appVersion: readPackageVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    linuxPackageType: detectLinuxPackageType(),
    autoUpdateSupported: isAutoUpdateSupported(),
    trayActive: Boolean(appTray && !appTray.isDestroyed()),
  };
}

function applyStartWithComputerSetting(enabled) {
  writeDesktopLauncherSettings({ startWithComputer: enabled });
  syncLoginItemWithOs(enabled);
  syncTrayLifecycleForSettings();
  return getDesktopSettingsPayload();
}

function applyCloseBehaviorSetting(rawBehavior) {
  const closeBehavior = rawBehavior === 'minimize-to-tray' ? 'minimize-to-tray' : 'exit';
  writeDesktopLauncherSettings({ closeBehavior });
  syncTrayLifecycleForSettings();
  return getDesktopSettingsPayload();
}

let activePerfConfig = { ...DEFAULT_DESKTOP_PERF_CONFIG };
let prevMainCpuSample = process.cpuUsage();
let prevMainCpuAt = Date.now();

function applyPerformanceConfigToSubsystems(cfg) {
  activePerfConfig = applyPerfConfigCore(cfg, {
    downloadManager,
    hardwareMonitor,
  });
  return activePerfConfig;
}

function collectDesktopPerformanceMetrics() {
  const now = Date.now();
  const elapsedMs = Math.max(50, now - prevMainCpuAt);
  const cpuDelta = process.cpuUsage(prevMainCpuSample);
  prevMainCpuSample = process.cpuUsage();
  prevMainCpuAt = now;

  const cpuCoresCount = Math.max(1, os.cpus()?.length || 1);
  const mainCpuPercent = Number(
    Math.min(100, Math.max(0, ((cpuDelta.user + cpuDelta.system) / 1000 / (elapsedMs * cpuCoresCount)) * 100)).toFixed(2)
  );
  const memUsage = process.memoryUsage();
  const mainProcessRssMB = Number((memUsage.rss / (1024 * 1024)).toFixed(1));
  const mainHeapUsedMB = Number((memUsage.heapUsed / (1024 * 1024)).toFixed(1));

  let rawAppMetrics = [];
  try {
    rawAppMetrics = typeof app.getAppMetrics === 'function' ? app.getAppMetrics() : [];
  } catch {
    rawAppMetrics = [];
  }

  let rendererRssMB = 0;
  let rendererCpuPercent = 0;
  let gpuProcessRssMB = 0;
  let gpuCpuPercent = 0;
  const processes = rawAppMetrics.map((proc) => {
    const workingSetKB = Number(proc?.memory?.workingSetSize || 0);
    const rssMB = Number((workingSetKB / 1024).toFixed(1));
    const cpuPct = Number((Number(proc?.cpu?.percentCPUUsage || 0)).toFixed(2));
    const type = String(proc?.type || 'Process');
    const lowerType = type.toLowerCase();
    if (lowerType.includes('tab') || lowerType.includes('renderer')) {
      rendererRssMB += rssMB;
      rendererCpuPercent += cpuPct;
    } else if (lowerType.includes('gpu')) {
      gpuProcessRssMB += rssMB;
      gpuCpuPercent += cpuPct;
    }
    return {
      pid: Number(proc?.pid || 0),
      type,
      name: typeof proc?.name === 'string' && proc.name ? proc.name : type,
      cpuPercent: cpuPct,
      rssMB,
    };
  });

  const totalAppRssMB =
    processes.length > 0
      ? Number(processes.reduce((acc, p) => acc + p.rssMB, 0).toFixed(1))
      : mainProcessRssMB;

  const hwStats =
    hardwareMonitor && typeof hardwareMonitor.getRuntimeStats === 'function'
      ? hardwareMonitor.getRuntimeStats()
      : null;
  const dlStats =
    downloadManager && typeof downloadManager.getRuntimeStats === 'function'
      ? downloadManager.getRuntimeStats()
      : null;

  const winHidden = Boolean(
    !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMinimized() ||
      !mainWindow.isVisible()
  );

  return {
    sampledAt: now,
    mainCpuPercent,
    rendererCpuPercent: Number(rendererCpuPercent.toFixed(2)),
    gpuCpuPercent: Number(gpuCpuPercent.toFixed(2)),
    mainProcessRssMB,
    mainHeapUsedMB,
    rendererRssMB: Number(rendererRssMB.toFixed(1)),
    gpuProcessRssMB: Number(gpuProcessRssMB.toFixed(1)),
    totalAppRssMB,
    processCount: processes.length || 1,
    processes,
    windowHidden: winHidden,
    pollers: {
      hardwareMonitorActive: Boolean(hwStats?.isMonitoring),
      hardwarePausedByHide: Boolean(hwStats?.pausedByHide),
      hardwareIntervalMs: hwStats?.intervalMs ?? null,
      lastHardwareSampleMs: hwStats?.lastSampleDurationMs ?? null,
      torrentPollerActive: Boolean(dlStats?.torrentPollerActive),
      torrentPollIntervalMs: dlStats?.torrentPollIntervalMs ?? null,
      activeDownloadsCount:
        Number(dlStats?.activeHttpCount || 0) +
        Number(dlStats?.activeAria2Count || 0) +
        Number(dlStats?.activeMegaCount || 0) +
        Number(dlStats?.activeElectronCount || 0),
    },
  };
}

let cachedHardwareProfile = null;
let pendingHardwarePromise = null;

function execFileAsync(cmd, args, timeoutMs = 4500) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve('');
          return;
        }
        resolve(String(stdout).trim());
      }
    );
  });
}

function cleanHardwareLabel(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\(R\)/gi, '')
    .replace(/\(TM\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreGpuAdapterPriority(name) {
  const n = name.toLowerCase();
  if (!n) return -100;
  if (
    n.includes('microsoft basic') ||
    n.includes('virtual') ||
    n.includes('parsec') ||
    n.includes('vnc') ||
    n.includes('citrix') ||
    n.includes('mirage')
  ) {
    return -50;
  }
  if (n.includes('nvidia') || n.includes('geforce') || n.includes('rtx') || n.includes('gtx') || n.includes('quadro')) {
    return 100;
  }
  if (n.includes('radeon rx') || n.includes('radeon pro')) {
    return 90;
  }
  if (n.includes('intel') && n.includes('arc')) {
    return 80;
  }
  if (n.includes('amd') || n.includes('radeon')) {
    return 45;
  }
  if (n.includes('iris') || n.includes('uhd') || n.includes('hd graphics') || n.includes('intel')) {
    return 25;
  }
  return 10;
}

function getFriendlyOsName() {
  const platform = process.platform;
  const rel = os.release();
  if (platform === 'win32') {
    const parts = rel.split('.');
    const major = Number(parts[0] || 10);
    const build = Number(parts[2] || 0);
    if (major >= 10 && build >= 22000) {
      return `Windows 11 (${os.arch()})`;
    }
    if (major >= 10) {
      return `Windows 10 (${os.arch()})`;
    }
    return `Windows ${rel} (${os.arch()})`;
  }
  if (platform === 'darwin') {
    return `macOS (${os.arch()})`;
  }
  return `Linux ${rel} (${os.arch()})`;
}

function resolvePreferredDiskTargetPath(preferredPath = null) {
  const persisted = readDesktopLauncherSettings();
  const candidates = [
    preferredPath,
    downloadManager && typeof downloadManager.getSnapshot === 'function'
      ? downloadManager.getSnapshot()?.downloadFolder
      : null,
    persisted?.downloadFolder,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  }
  try {
    return app.getPath('downloads') || app.getPath('userData') || process.cwd();
  } catch {
    return process.cwd();
  }
}

function findExistingAncestorPath(targetPath) {
  let current = typeof targetPath === 'string' && targetPath.trim() ? path.resolve(targetPath.trim()) : process.cwd();
  for (let i = 0; i < 24; i += 1) {
    try {
      if (fs.existsSync(current)) return current;
    } catch {
      // keep walking up
    }
    const parent = path.dirname(current);
    if (!parent || parent === current) break;
    current = parent;
  }
  return process.cwd();
}

function normalizeDriveRootAndLabel(rawTarget) {
  const parsedRoot = path.parse(String(rawTarget || '')).root || String(rawTarget || '/');
  if (process.platform === 'win32') {
    const cleanLetter = parsedRoot.replace(/[\\/]+$/, '').toUpperCase() || 'C:';
    return {
      id: cleanLetter,
      label: cleanLetter,
      mount: `${cleanLetter}\\`,
    };
  }
  const cleanMount = parsedRoot || '/';
  return {
    id: cleanMount,
    label: cleanMount,
    mount: cleanMount,
  };
}

function statfsPath(probePath) {
  try {
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(probePath);
      const bsize = Number(stat.bsize || 0);
      const bavail = Number(stat.bavail || 0);
      const blocks = Number(stat.blocks || 0);
      if (bsize > 0 && blocks > 0) {
        return {
          freeSpaceGB: Number(((bavail * bsize) / (1024 ** 3)).toFixed(1)),
          totalSpaceGB: Math.max(1, Math.round((blocks * bsize) / (1024 ** 3))),
        };
      }
    }
  } catch {
    // ignore statfs error
  }
  return { freeSpaceGB: null, totalSpaceGB: null };
}

function getDiskSpaceInfo(preferredPath = null) {
  const targetPath = resolvePreferredDiskTargetPath(preferredPath);
  const existingPath = findExistingAncestorPath(targetPath);
  const { label: spaceDrive } = normalizeDriveRootAndLabel(targetPath);
  const { freeSpaceGB, totalSpaceGB } = statfsPath(existingPath);
  return {
    spaceDrive,
    freeSpaceGB,
    totalSpaceGB,
  };
}

// Drive mount filtering uses shared isRealUserMount(vol, process.platform) from platformTelemetry.cjs

async function getAllDiskSpaceInfo(preferredPath = null) {
  const targetPath = resolvePreferredDiskTargetPath(preferredPath);
  const baseInfo = getDiskSpaceInfo(targetPath);
  const drivesMap = new Map();

  let fsList = [];
  if (siLib && typeof siLib.fsSize === 'function') {
    let timer = null;
    try {
      const res = await Promise.race([
        siLib.fsSize().catch(() => []),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve([]), 2500);
        }),
      ]);
      if (Array.isArray(res)) {
        fsList = res;
      }
    } catch {
      fsList = [];
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const inventory = await detectStorageInventory({
    siLib,
    fsSizeList: fsList,
  }).catch(() => ({ physicalDisks: [], partitions: [] }));

  for (const part of inventory.partitions || []) {
    drivesMap.set(part.id, {
      ...part,
      isDownloadDrive: false,
    });
  }

  if (drivesMap.size === 0) {
    for (const vol of fsList) {
      if (!isRealUserMount(vol, process.platform)) continue;
      const rawMount = String(vol.mount || '').trim();
      if (!rawMount) continue;
      const isWin = process.platform === 'win32';
      const winMatch = rawMount.match(/^([A-Za-z]:)/);
      const id = isWin && winMatch ? winMatch[1].toUpperCase() : rawMount;
      const mount = isWin && winMatch ? `${id}\\` : rawMount;
      const totalBytes = Number(vol.size || 0);
      const availableBytes = Number.isFinite(Number(vol.available))
        ? Number(vol.available)
        : Math.max(0, totalBytes - Number(vol.used || 0));
      if (totalBytes <= 0) continue;

      const freeSpaceGB = Number((Math.max(0, availableBytes) / (1024 ** 3)).toFixed(1));
      const totalSpaceGB = Math.max(1, Math.round(totalBytes / (1024 ** 3)));
      const existing = drivesMap.get(id);
      if (!existing || totalSpaceGB > existing.totalSpaceGB) {
        drivesMap.set(id, {
          id,
          label: id,
          mount,
          freeSpaceGB,
          totalSpaceGB,
          usedBytes: Math.max(0, totalBytes - availableBytes),
          totalBytes,
          freeBytes: availableBytes,
          isDownloadDrive: false,
        });
      }
    }
  }

  // Match or insert active download folder's drive accurately
  const normalizedTarget = path.resolve(findExistingAncestorPath(targetPath));
  let matchedDownloadId = null;
  if (process.platform === 'win32') {
    const winTarget = normalizedTarget.match(/^([A-Za-z]:)/);
    if (winTarget) matchedDownloadId = winTarget[1].toUpperCase();
  } else {
    let bestLen = -1;
    for (const d of drivesMap.values()) {
      const m = d.mount;
      const matches =
        m === '/' ||
        normalizedTarget === m ||
        normalizedTarget.startsWith(m.endsWith('/') ? m : `${m}/`);
      if (matches && m.length > bestLen) {
        bestLen = m.length;
        matchedDownloadId = d.id;
      }
    }
  }

  if (matchedDownloadId && drivesMap.has(matchedDownloadId)) {
    const entry = drivesMap.get(matchedDownloadId);
    entry.isDownloadDrive = true;
    if (baseInfo.freeSpaceGB !== null) entry.freeSpaceGB = baseInfo.freeSpaceGB;
    if (baseInfo.totalSpaceGB !== null) entry.totalSpaceGB = baseInfo.totalSpaceGB;
  } else if (baseInfo.freeSpaceGB !== null && baseInfo.totalSpaceGB !== null) {
    const norm = normalizeDriveRootAndLabel(targetPath);
    drivesMap.set(norm.id, {
      id: norm.id,
      label: norm.label,
      mount: norm.mount,
      freeSpaceGB: baseInfo.freeSpaceGB,
      totalSpaceGB: baseInfo.totalSpaceGB,
      isDownloadDrive: true,
    });
    matchedDownloadId = norm.id;
  }

  const diskDrives = Array.from(drivesMap.values()).sort((a, b) => {
    if (a.label === '/' && b.label !== '/') return -1;
    if (b.label === '/' && a.label !== '/') return 1;
    return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
  });

  const activeDrive = diskDrives.find((d) => d.isDownloadDrive) || diskDrives[0] || null;
  return {
    spaceDrive: activeDrive ? activeDrive.label : baseInfo.spaceDrive,
    freeSpaceGB: activeDrive ? activeDrive.freeSpaceGB : baseInfo.freeSpaceGB,
    totalSpaceGB: activeDrive ? activeDrive.totalSpaceGB : baseInfo.totalSpaceGB,
    diskDrives,
    physicalDisks: inventory.physicalDisks || [],
  };
}

async function detectWindowsHardwareDetails() {
  const psScript = [
    '$ErrorActionPreference = "SilentlyContinue";',
    '$osObj = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1 Caption,Version,BuildNumber,OSArchitecture;',
    '$cpuObj = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed;',
    '$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {',
    '  [PSCustomObject]@{ Name = $_.Name; AdapterRAM = $_.AdapterRAM; PNPDeviceID = $_.PNPDeviceID }',
    '});',
    '$regAdapters = @(Get-ChildItem -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" | Where-Object { $_.PSChildName -match "^\\d{4}$" } | ForEach-Object {',
    '  $p = Get-ItemProperty -Path $_.PSPath;',
    '  $qw = $p."HardwareInformation.qwMemorySize";',
    '  $dw = $p."HardwareInformation.MemorySize";',
    '  $bytes = if ($null -ne $qw -and [uint64]$qw -gt 0) { [uint64]$qw } elseif ($null -ne $dw -and [uint64]$dw -gt 0) { [uint64]$dw } else { $null };',
    '  if ($p.DriverDesc -or $bytes) { [PSCustomObject]@{ DriverDesc = [string]$p.DriverDesc; MatchingDeviceId = [string]$p.MatchingDeviceId; QwMemorySize = $bytes } }',
    '});',
    '$dxAdapters = @(Get-ChildItem -Path "HKLM:\\SOFTWARE\\Microsoft\\DirectX" | ForEach-Object {',
    '  $p = Get-ItemProperty -Path $_.PSPath;',
    '  if ($p.Description -and $null -ne $p.DedicatedVideoMemory) {',
    '    [PSCustomObject]@{ Description = [string]$p.Description; DedicatedVideoMemory = [uint64]$p.DedicatedVideoMemory }',
    '  }',
    '});',
    '@{ os = $osObj; cpu = $cpuObj; gpus = $gpus; regAdapters = $regAdapters; dxAdapters = $dxAdapters } | ConvertTo-Json -Depth 4 -Compress',
  ].join(' ');

  const out = await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    psScript,
  ]);

  if (!out) return null;
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

async function detectMacHardwareDetails() {
  if (process.platform !== 'darwin') return null;
  const [swVer, swBuild, cpuBrand, cpuPhysRaw, cpuCoresRaw, cpuFreqRaw, hwProfRaw, dispProfRaw] = await Promise.all([
    execFileAsync('sw_vers', ['-productVersion'], 2500),
    execFileAsync('sw_vers', ['-buildVersion'], 2500),
    execFileAsync('sysctl', ['-n', 'machdep.cpu.brand_string'], 2500),
    execFileAsync('sysctl', ['-n', 'hw.physicalcpu'], 2500),
    execFileAsync('sysctl', ['-n', 'hw.logicalcpu'], 2500),
    execFileAsync('sysctl', ['-n', 'hw.cpufrequency_max'], 2500),
    execFileAsync('system_profiler', ['SPHardwareDataType', '-json'], 4500),
    execFileAsync('system_profiler', ['SPDisplaysDataType', '-json'], 5000),
  ]);

  let hwChip = '';
  try {
    if (hwProfRaw) {
      const hwJson = JSON.parse(hwProfRaw);
      const item = Array.isArray(hwJson?.SPHardwareDataType) ? hwJson.SPHardwareDataType[0] : null;
      hwChip = cleanHardwareLabel(item?.chip_type || item?.cpu_type || '');
    }
  } catch {
    // ignore hardware profiler parse errors
  }

  const gpus = [];
  try {
    if (dispProfRaw) {
      const dispJson = JSON.parse(dispProfRaw);
      const items = Array.isArray(dispJson?.SPDisplaysDataType) ? dispJson.SPDisplaysDataType : [];
      for (const item of items) {
        const name = cleanHardwareLabel(item?.sppci_model || item?._name || '');
        if (!name) continue;
        let vramGB = null;
        const vramRaw = String(item?.spdisplays_vram || item?.spdisplays_vram_shared || '').trim();
        const gbMatch = vramRaw.match(/(\d+(?:\.\d+)?)\s*GB/i);
        const mbMatch = vramRaw.match(/(\d+(?:\.\d+)?)\s*MB/i);
        if (gbMatch) {
          vramGB = Number(gbMatch[1]);
        } else if (mbMatch) {
          vramGB = Number((Number(mbMatch[1]) / 1024).toFixed(1));
        }
        gpus.push({ name, vramGB });
      }
    }
  } catch {
    // ignore display profiler parse errors
  }

  const freqHz = Number(cpuFreqRaw);
  return {
    osVersion: swVer || '',
    osBuild: swBuild || '',
    cpuName: cleanHardwareLabel(cpuBrand) || hwChip || '',
    cpuPhysicalCores: Number(cpuPhysRaw) > 0 ? Number(cpuPhysRaw) : null,
    cpuCores: Number(cpuCoresRaw) > 0 ? Number(cpuCoresRaw) : null,
    cpuSpeedGhz: Number.isFinite(freqHz) && freqHz > 0 ? Number((freqHz / 1e9).toFixed(2)) : null,
    gpus,
  };
}

async function detectLinuxStaticDetails() {
  if (process.platform !== 'linux') return null;
  const drmGpus = [];
  let nvidiaOut = null;
  try {
    nvidiaOut = await execFileAsync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 2000);
  } catch {
    nvidiaOut = null;
  }
  if (nvidiaOut) {
    for (const line of nvidiaOut.split(/\r?\n/)) {
      const parts = line.split(',').map((s) => s.trim());
      if (parts[0]) {
        const mb = Number(parts[1]);
        drmGpus.push({
          name: cleanHardwareLabel(parts[0]),
          vramGB: Number.isFinite(mb) && mb > 0 ? Number((mb / 1024).toFixed(1)) : null,
        });
      }
    }
  }

  try {
    if (fs.existsSync('/sys/class/drm')) {
      const entries = fs.readdirSync('/sys/class/drm');
      for (const entry of entries) {
        if (!/^card\d+$/.test(entry)) continue;
        const devDir = path.join('/sys/class/drm', entry, 'device');
        const ueventPath = path.join(devDir, 'uevent');
        if (!fs.existsSync(ueventPath)) continue;
        const uevent = fs.readFileSync(ueventPath, 'utf8');
        const drvMatch = uevent.match(/^DRIVER=(.+)$/m);
        const pciMatch = uevent.match(/^PCI_ID=([0-9A-Fa-f]{4}):([0-9A-Fa-f]{4})/m);
        const drv = drvMatch?.[1]?.trim().toLowerCase() || '';
        const ven = pciMatch?.[1]?.toLowerCase() || '';
        let vramGB = null;
        try {
          const vramRaw = fs.readFileSync(path.join(devDir, 'mem_info_vram_total'), 'utf8');
          const vramBytes = Number(vramRaw.trim());
          if (Number.isFinite(vramBytes) && vramBytes > 0) {
            vramGB = Number((vramBytes / (1024 ** 3)).toFixed(1));
          }
        } catch {
          // ignore if integrated or unreadable
        }
        let label = '';
        if (ven === '10de' || drv.includes('nvidia') || drv.includes('nouveau')) label = 'NVIDIA Graphics Adapter';
        else if (ven === '1002' || drv.includes('amdgpu') || drv.includes('radeon')) label = 'AMD Radeon Graphics';
        else if (ven === '8086' || drv.includes('i915') || drv.includes('xe')) label = 'Intel Graphics';
        if (label && !drmGpus.some((g) => g.name.toLowerCase().includes(label.split(' ')[0].toLowerCase()))) {
          drmGpus.push({ name: label, vramGB });
        }
      }
    }
  } catch {
    // ignore sysfs drm read errors
  }

  let physicalCores = null;
  try {
    if (siLib && typeof siLib.cpu === 'function') {
      const cpuSi = await siLib.cpu().catch(() => null);
      if (cpuSi?.physicalCores > 0) physicalCores = Number(cpuSi.physicalCores);
    }
  } catch {
    // ignore
  }

  return { gpus: drmGpus, physicalCores };
}

function getCurrentAvailableRamGB() {
  try {
    if (hardwareMonitor && typeof hardwareMonitor.getLastSnapshot === 'function') {
      const snap = hardwareMonitor.getLastSnapshot();
      const availBytes = Number(snap?.ram?.availableBytes);
      if (Number.isFinite(availBytes) && availBytes > 0) {
        return Number((availBytes / (1024 ** 3)).toFixed(1));
      }
    }
  } catch {
    // fallback below
  }
  if (process.platform === 'linux') {
    try {
      const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
      const availMatch = meminfo.match(/^MemAvailable:\s*(\d+)\s*kB/m);
      if (availMatch) {
        return Number((Number(availMatch[1]) / (1024 * 1024)).toFixed(1));
      }
    } catch {
      // fallback to os.freemem
    }
  }
  const freeBytes = os.freemem();
  return freeBytes > 0 ? Number((freeBytes / (1024 ** 3)).toFixed(1)) : null;
}

async function detectStaticHardwareProfile() {
  const cpus = os.cpus() || [];
  let cpuName = cleanHardwareLabel(cpus[0]?.model || '') || 'Unknown Processor';
  let cpuCores = cpus.length > 0 ? cpus.length : null;
  let cpuPhysicalCores = null;
  let cpuSpeedGhz = cpus[0]?.speed && cpus[0].speed > 0 ? Number((cpus[0].speed / 1000).toFixed(2)) : null;

  const osMeta = await detectOsMetadata().catch(() => ({
    osName: getFriendlyOsName(),
    osPlatform: process.platform,
    osDistro: os.type(),
    osEdition: null,
    osVersion: os.release(),
    osBuild: null,
    osRelease: null,
    osArch: os.arch(),
  }));

  const osName = osMeta.osName || getFriendlyOsName();
  const totalMem = os.totalmem();
  const ramGB = totalMem > 0 ? Math.max(1, Math.round(totalMem / (1024 ** 3))) : null;
  let allGpus = [];
  let gpuName = '';
  let gpuVramGB = null;

  if (process.platform === 'win32') {
    const [winInfo, smiOut] = await Promise.all([
      detectWindowsHardwareDetails(),
      execFileAsync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 1800).catch(() => null),
    ]);
    const smiGpus = [];
    if (smiOut) {
      for (const line of smiOut.split(/\r?\n/)) {
        const parts = line.split(',').map((s) => s.trim());
        if (parts[0]) {
          smiGpus.push({ name: parts[0], memoryTotalMB: Number(parts[1]) });
        }
      }
    }
    if (winInfo) {
      if (winInfo.cpu?.Name) {
        cpuName = cleanHardwareLabel(winInfo.cpu.Name);
      }
      if (winInfo.cpu?.NumberOfCores && Number(winInfo.cpu.NumberOfCores) > 0) {
        cpuPhysicalCores = Number(winInfo.cpu.NumberOfCores);
      }
      if (winInfo.cpu?.NumberOfLogicalProcessors && Number(winInfo.cpu.NumberOfLogicalProcessors) > 0) {
        cpuCores = Number(winInfo.cpu.NumberOfLogicalProcessors);
      }
      if (winInfo.cpu?.MaxClockSpeed && Number(winInfo.cpu.MaxClockSpeed) > 0) {
        cpuSpeedGhz = Number((Number(winInfo.cpu.MaxClockSpeed) / 1000).toFixed(2));
      }
      const merged = mergeWindowsGpuVram({
        wmiGpus: winInfo.gpus,
        regAdapters: winInfo.regAdapters,
        dxAdapters: winInfo.dxAdapters,
        smiGpus,
      }).sort((a, b) => scoreGpuAdapterPriority(b.name) - scoreGpuAdapterPriority(a.name));

      allGpus = merged.map((g) => g.name);
      if (merged[0]) {
        gpuName = merged[0].name;
        gpuVramGB = merged[0].vramGB;
      }
    }
  } else if (process.platform === 'darwin') {
    const macInfo = await detectMacHardwareDetails();
    if (macInfo) {
      if (macInfo.cpuName) {
        cpuName = macInfo.cpuName;
      }
      if (macInfo.cpuPhysicalCores) {
        cpuPhysicalCores = macInfo.cpuPhysicalCores;
      }
      if (macInfo.cpuCores) {
        cpuCores = macInfo.cpuCores;
      }
      if (!cpuSpeedGhz && macInfo.cpuSpeedGhz) {
        cpuSpeedGhz = macInfo.cpuSpeedGhz;
      }
      if (Array.isArray(macInfo.gpus) && macInfo.gpus.length > 0) {
        const sortedMacGpus = [...macInfo.gpus].sort(
          (a, b) => scoreGpuAdapterPriority(b.name) - scoreGpuAdapterPriority(a.name)
        );
        allGpus = sortedMacGpus.map((g) => g.name);
        gpuName = sortedMacGpus[0].name;
        gpuVramGB = sortedMacGpus[0].vramGB;
      }
    }
  } else if (process.platform === 'linux') {
    const [linuxInfo, siGraphics] = await Promise.all([
      detectLinuxStaticDetails(),
      siLib && typeof siLib.graphics === 'function' ? siLib.graphics().catch(() => null) : Promise.resolve(null),
    ]);
    if (linuxInfo?.physicalCores) {
      cpuPhysicalCores = linuxInfo.physicalCores;
    }
    const candidateGpus = [];
    const siCtrls = Array.isArray(siGraphics?.controllers) ? siGraphics.controllers : [];
    for (const c of siCtrls) {
      const cname = cleanHardwareLabel(c?.model || '');
      if (!cname) continue;
      const vramMb = Number(c?.vram);
      candidateGpus.push({
        name: cname,
        vramGB: Number.isFinite(vramMb) && vramMb > 0 ? Number((vramMb / 1024).toFixed(1)) : null,
      });
    }
    if (linuxInfo?.gpus?.length) {
      for (const lg of linuxInfo.gpus) {
        const match = candidateGpus.find((c) => c.name.toLowerCase().includes(lg.name.split(' ')[0].toLowerCase()));
        if (match) {
          if (match.vramGB === null && lg.vramGB !== null) match.vramGB = lg.vramGB;
        } else {
          candidateGpus.push(lg);
        }
      }
    }
    if (candidateGpus.length > 0) {
      candidateGpus.sort((a, b) => scoreGpuAdapterPriority(b.name) - scoreGpuAdapterPriority(a.name));
      allGpus = candidateGpus.map((g) => g.name);
      gpuName = candidateGpus[0].name;
      gpuVramGB = candidateGpus[0].vramGB;
    }
  }

  if (!gpuName) {
    try {
      const basicGpu = await app.getGPUInfo('basic');
      const devices = Array.isArray(basicGpu?.gpuDevice) ? basicGpu.gpuDevice : [];
      const names = devices
        .map((d) => cleanHardwareLabel(d?.description || d?.driverVendor || ''))
        .filter(Boolean);
      if (names.length > 0) {
        allGpus = names;
        gpuName = names.sort((a, b) => scoreGpuAdapterPriority(b) - scoreGpuAdapterPriority(a))[0];
      }
    } catch {
      // ignore fallback error
    }
  }

  if (!gpuName && allGpus.length > 0) {
    gpuName = allGpus.sort((a, b) => scoreGpuAdapterPriority(b) - scoreGpuAdapterPriority(a))[0];
  }

  return {
    source: 'electron',
    osName,
    osPlatform: osMeta.osPlatform,
    osDistro: osMeta.osDistro,
    osEdition: osMeta.osEdition,
    osVersion: osMeta.osVersion,
    osBuild: osMeta.osBuild,
    osRelease: osMeta.osRelease,
    osArch: osMeta.osArch,
    cpuName,
    cpuPhysicalCores,
    cpuCores,
    cpuSpeedGhz,
    gpuName: gpuName || 'Unknown GPU',
    gpuVramGB,
    allGpus,
    ramGB,
    ramAvailableGB: getCurrentAvailableRamGB(),
    ramIsApprox: false,
  };
}

async function getSystemSpecs(forceRefresh = false) {
  if (!cachedHardwareProfile || forceRefresh) {
    if (!pendingHardwarePromise || forceRefresh) {
      pendingHardwarePromise = detectStaticHardwareProfile()
        .then((profile) => {
          cachedHardwareProfile = profile;
          return profile;
        })
        .finally(() => {
          pendingHardwarePromise = null;
        });
    }
    await pendingHardwarePromise;
  }

  const disk = await getAllDiskSpaceInfo();
  const fallbackMem = os.totalmem();
  const fallbackCores = os.cpus()?.length || 0;
  return {
    ...(cachedHardwareProfile || {
      source: 'electron',
      osName: getFriendlyOsName(),
      osPlatform: process.platform,
      osArch: os.arch(),
      cpuName: 'Unknown Processor',
      cpuPhysicalCores: null,
      cpuCores: fallbackCores > 0 ? fallbackCores : null,
      cpuSpeedGhz: null,
      gpuName: 'Unknown GPU',
      gpuVramGB: null,
      allGpus: [],
      ramGB: fallbackMem > 0 ? Math.max(1, Math.round(fallbackMem / (1024 ** 3))) : null,
      ramIsApprox: false,
    }),
    ramAvailableGB: getCurrentAvailableRamGB(),
    ...disk,
    detectedAt: new Date().toISOString(),
  };
}

function resolveAppIcon() {
  const distIcon = path.join(__dirname, '../dist/img/logo01.png');
  if (fs.existsSync(distIcon)) return distIcon;
  const publicIcon = path.join(__dirname, '../public/img/logo01.png');
  if (fs.existsSync(publicIcon)) return publicIcon;
  return undefined;
}

function parseSafeExternalUrl(targetUrl) {
  if (typeof targetUrl !== 'string') return '';
  const trimmed = targetUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:') {
      if (parsed.username || parsed.password) return '';
      if (!parsed.hostname || isPrivateOrLoopbackHostname(parsed.hostname)) return '';
      return trimmed;
    }
    if (proto === 'magnet:' || proto === 'tg:') {
      return /\s/.test(trimmed) ? '' : trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

function createWindow(options = {}) {
  const startHidden = Boolean(options.startHidden);
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'SecretArea',
    icon: resolveAppIcon(),
    transparent: false,
    backgroundColor: '#0e141b',
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 14, y: 12 },
        }
      : {
          frame: false,
        }),
    autoHideMenuBar: true,
    fullScreenable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  mainWindow.on('enter-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:fullscreen-changed', true);
    }
  });

  mainWindow.on('leave-full-screen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:fullscreen-changed', false);
    }
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:maximize-changed', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:maximize-changed', false);
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!startHidden) {
      mainWindow?.show();
      if (downloadManager && typeof downloadManager.onWindowShown === 'function') {
        downloadManager.onWindowShown();
      }
      if (hardwareMonitor) {
        const hwStartupTimer = setTimeout(() => {
          if (
            !isQuitting &&
            hardwareMonitor &&
            mainWindow &&
            !mainWindow.isDestroyed() &&
            !mainWindow.isMinimized() &&
            mainWindow.isVisible()
          ) {
            void hardwareMonitor.start(activePerfConfig.hardwarePollIntervalMs);
          }
        }, 150);
        startupDeferredTimers.push(hwStartupTimer);
      }
    }
    emitUpdateState();

    if (!hasCheckedOnStartup && app.isPackaged) {
      hasCheckedOnStartup = true;
      const delayMs = activePerfConfig.deferBackgroundChecks ? 10000 : 2500;
      setTimeout(() => {
        void runUpdateCheck({ manual: false });
      }, delayMs);
    }
  });

  const handleWindowBackgrounded = () => {
    if (!activePerfConfig.pauseBackgroundWhenMinimized) return;
    if (hardwareMonitor && !overlayManager?.isMonitoringNeeded?.()) {
      hardwareMonitor.pauseForHidden();
    }
    if (downloadManager && typeof downloadManager.onWindowHidden === 'function') {
      downloadManager.onWindowHidden();
    }
  };

  const handleWindowForegrounded = () => {
    overlayManager?.onMainWindowShown?.();
    if (hardwareMonitor) {
      const hwStats = hardwareMonitor.getRuntimeStats();
      if (hwStats?.pausedByHide) {
        hardwareMonitor.resumeFromHidden();
      } else if (!hwStats?.isMonitoring) {
        void hardwareMonitor.start(activePerfConfig.hardwarePollIntervalMs);
      }
    }
    if (downloadManager && typeof downloadManager.onWindowShown === 'function') {
      downloadManager.onWindowShown();
    }
  };

  mainWindow.on('hide', handleWindowBackgrounded);
  mainWindow.on('minimize', handleWindowBackgrounded);
  mainWindow.on('show', handleWindowForegrounded);
  mainWindow.on('restore', handleWindowForegrounded);

  mainWindow.on('close', (event) => {
    const persisted = readDesktopLauncherSettings();
    if (!isQuitting && persisted.closeBehavior === 'minimize-to-tray') {
      ensureSystemTray();
      if (appTray && !appTray.isDestroyed()) {
        event.preventDefault();
        mainWindow?.hide();
      }
      return;
    }
    if (!isQuitting && IS_OVERLAY_SUPPORTED && overlayManager?.shouldKeepBackgroundAlive?.()) {
      // Allow mainWindow to close to free React/Vite renderer RAM while keeping lightweight overlay + tray alive
      ensureSystemTray();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safeUrl = parseSafeExternalUrl(url);
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAllowedAppUrl(url)) {
      return;
    }
    event.preventDefault();
    const safeUrl = parseSafeExternalUrl(url);
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(PACKAGED_INDEX_HTML);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    overlayManager?.onMainWindowClosed?.();
    if (hardwareMonitor && !overlayManager?.isMonitoringNeeded?.()) {
      hardwareMonitor.stop();
    }
  });

  if (downloadManager && typeof downloadManager.onWindowCreated === 'function') {
    downloadManager.onWindowCreated();
  }
  overlayManager?.onMainWindowShown?.();
}

app.on('second-instance', () => {
  showAndFocusMainWindow();
});

function configureYouTubeEmbedHeaders() {
  const embedReferer = 'https://www.secretarea.site/';
  const embedOrigin = 'https://www.secretarea.site';
  const filter = {
    urls: [
      '*://*.youtube.com/*',
      '*://*.youtube-nocookie.com/*',
      '*://*.ytimg.com/*',
      '*://*.googlevideo.com/*',
    ],
  };

  session.defaultSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const headers = { ...details.requestHeaders };
    const existingReferer = headers.Referer || headers.referer || '';
    const existingOrigin = headers.Origin || headers.origin || '';

    if (
      !existingReferer ||
      existingReferer.startsWith('file://') ||
      existingReferer.startsWith('app://') ||
      existingReferer === 'null'
    ) {
      delete headers.referer;
      headers.Referer = embedReferer;
    }

    if (
      existingOrigin &&
      (existingOrigin === 'null' ||
        existingOrigin.startsWith('file://') ||
        existingOrigin.startsWith('app://'))
    ) {
      delete headers.origin;
      headers.Origin = embedOrigin;
    }

    callback({ requestHeaders: headers });
  });
}

function configureSecurityPolicies() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const isMain = mainWindow && !mainWindow.isDestroyed() && webContents === mainWindow.webContents;
    const allowed = isMain && (permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
    callback(Boolean(allowed));
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    const isMain = mainWindow && !mainWindow.isDestroyed() && webContents === mainWindow.webContents;
    return Boolean(isMain && (permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
  });

  const isDevMode = Boolean(process.env.VITE_DEV_SERVER_URL);
  const scriptSrc = isDevMode ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
  const connectSrc = isDevMode ? "connect-src 'self' https: ws: wss:" : "connect-src 'self' https:";
  const cspHeader = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob: https: http:",
    "frame-src https://*.youtube.com https://*.youtube-nocookie.com https://trocador.app",
    connectSrc,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType === 'mainFrame' && isAllowedAppUrl(details.url)) {
      const responseHeaders = { ...(details.responseHeaders || {}) };
      responseHeaders['Content-Security-Policy'] = [cspHeader];
      callback({ responseHeaders });
      return;
    }
    callback({ cancel: false });
  });
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (attachEvent) => {
    attachEvent.preventDefault();
  });
});

function setupApplicationMenu() {
  if (process.platform !== 'darwin') {
    return;
  }
  const template = [
    {
      label: app.name || 'SecretArea',
      submenu: [
        { role: 'about', label: 'About SecretArea' },
        {
          label: 'Check for Updates...',
          click: () => {
            showAndFocusMainWindow();
            void runUpdateCheck({ manual: true });
          },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide SecretArea' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: 'Quit SecretArea',
          accelerator: 'Command+Q',
          click: () => performFullAppShutdown(),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('open-url', (event, rawUrl) => {
  event.preventDefault();
  if (typeof rawUrl === 'string' && /^secretarea:\/\//i.test(rawUrl.trim())) {
    if (app.isReady()) {
      showAndFocusMainWindow();
    }
  }
});

app.whenReady().then(async () => {
  setupApplicationMenu();
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('appearance:system-changed', getSystemAppearancePayload());
    }
  });
  if (process.platform === 'darwin' && app.dock) {
    const iconPath = resolveAppIcon();
    if (iconPath) {
      try {
        app.dock.setIcon(iconPath);
      } catch {
        // ignore dock icon failure
      }
    }
  }
  if (process.platform === 'darwin' && app.isPackaged) {
    await detectMacCodeSigningStatus();
    updateState.autoUpdateSupported = isAutoUpdateSupported();
    if (!updateState.autoUpdateSupported) {
      updateState.manualDownloadUrl = getManualDownloadUrlForCurrentPlatform();
    }
  }
  configureSecurityPolicies();
  configureYouTubeEmbedHeaders();
  reconcileUpdaterAndHistoryAtStartup();
  configureAutoUpdater();
  registerUpdaterIpc();

  aria2Manager = createAria2Manager({
    getMainWindow: () => mainWindow,
    getUserDataPath: () => app.getPath('userData'),
    readSettings: readDesktopLauncherSettings,
    writeSettings: writeDesktopLauncherSettings,
    onStateChange: () => {
      if (componentManager) {
        componentManager.emitSnapshot();
      }
    },
  });
  aria2Manager.registerIpc(ipcMain, isTrustedSender);

  downloadManager = createDownloadManager({
    getMainWindow: () => mainWindow,
    readSettings: readDesktopLauncherSettings,
    writeSettings: writeDesktopLauncherSettings,
    aria2Manager,
  });
  downloadManager.init();
  downloadManager.registerIpc(ipcMain, isTrustedSender);
  if (powerMonitor && typeof powerMonitor.on === 'function') {
    powerMonitor.on('resume', () => {
      downloadManager?.notifyNetworkOnline?.();
    });
  }

  qbitSetupManager = createQbitSetupManager({
    getMainWindow: () => mainWindow,
    readSettings: readDesktopLauncherSettings,
    writeSettings: writeDesktopLauncherSettings,
    getDownloadSnapshot: () => downloadManager.getSnapshot(),
    testTorrentConnection: () => downloadManager.testTorrentConnection(),
    quitQbitClient: () => downloadManager.quitQbitClient(),
    getLifecyclePrefs: () => downloadManager.getQbitLifecyclePrefs(),
    onClientLaunched: () =>
      downloadManager.ensureQbitConnected({
        trigger: 'manual',
        allowAutoStart: false,
        ignoreUserQuit: true,
      }),
  });
  qbitSetupManager.registerIpc(ipcMain, isTrustedSender);

  hardwareMonitor = createHardwareMonitor({
    getMainWindow: () => mainWindow,
    onSnapshot: (snap) => {
      overlayManager?.onHardwareSnapshot?.(snap);
    },
  });
  hardwareMonitor.registerIpc(ipcMain, isTrustedSender);

  overlayManager = createOverlayManager({
    electronApp: app,
    BrowserWindowCtor: BrowserWindow,
    screenApi: screen,
    globalShortcutApi: globalShortcut,
    getMainWindow: () => mainWindow,
    getUserDataPath: () => app.getPath('userData'),
    hardwareMonitor,
    getRelaunchSpec: () => ({
      execPath: process.execPath,
      args: app.isPackaged ? [] : [path.resolve(__dirname, 'main.cjs')],
    }),
    onReleaseSingleInstanceLock: () => {
      try {
        app.releaseSingleInstanceLock();
      } catch {
        // ignore
      }
    },
    onReclaimSingleInstanceLock: () => {
      try {
        app.requestSingleInstanceLock();
      } catch {
        // ignore
      }
    },
    onRequestRelaunchExit: () => {
      const exitTimer = setTimeout(() => {
        void performFullAppShutdown();
      }, 150);
      if (typeof exitTimer.unref === 'function') exitTimer.unref();
    },
    syncStartWithOs: (enabled) => {
      applyStartWithComputerSetting(Boolean(enabled));
    },
    onTraySyncNeeded: () => {
      syncTrayLifecycleForSettings();
    },
    onBackgroundExited: () => {
      const persistedNow = readDesktopLauncherSettings();
      const stayInTray = persistedNow.closeBehavior === 'minimize-to-tray';
      if ((!mainWindow || mainWindow.isDestroyed()) && !stayInTray && process.platform !== 'darwin') {
        destroySystemTray();
        app.quit();
      } else {
        syncTrayLifecycleForSettings();
      }
    },
  });
  overlayManager.registerIpc(ipcMain, isTrustedSender);

  const dealsCredentialsManager = createDealsCredentialsManager({
    getUserDataPath: () => app.getPath('userData'),
  });
  registerDealsNetworkBridge(ipcMain, isTrustedSender, readPackageVersion, dealsCredentialsManager);

  componentManager = createComponentManager({
    getMainWindow: () => mainWindow,
    readSettings: readDesktopLauncherSettings,
    writeSettings: writeDesktopLauncherSettings,
    qbitSetupManager,
    aria2Manager,
    getDownloadSnapshot: () => downloadManager?.getSnapshot?.() || null,
    appVersionProvider: readPackageVersion,
  });
  componentManager.registerIpc(ipcMain, isTrustedSender);

  const persisted = readDesktopLauncherSettings();
  if (persisted.performanceSettings) {
    applyPerformanceConfigToSubsystems(persisted.performanceSettings);
  } else {
    applyPerformanceConfigToSubsystems(DEFAULT_DESKTOP_PERF_CONFIG);
  }

  overlayManager.init();

  // Stagger background dependency/release checks cleanly so startup avoids concurrent subprocess + network spikes
  const qbitDelayMs = activePerfConfig.deferBackgroundChecks ? 3500 : 800;
  const aria2DelayMs = activePerfConfig.deferBackgroundChecks ? 5000 : 1150;

  startupDeferredTimers.push(
    setTimeout(() => {
      if (!isQuitting && qbitSetupManager) {
        void qbitSetupManager.initStartupCheck();
      }
    }, qbitDelayMs),
    setTimeout(() => {
      if (!isQuitting && aria2Manager) {
        void aria2Manager.initStartupCheck();
      }
    }, aria2DelayMs)
  );

  const launchInTray = isTrayLaunchRequested();
  syncTrayLifecycleForSettings();

  createWindow({ startHidden: launchInTray });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow({ startHidden: false });
    } else {
      showAndFocusMainWindow();
    }
  });
});

app.on('before-quit', (event) => {
  if (gracefulShutdownCompleted) {
    return;
  }
  const requiresAsync =
    Boolean(gracefulShutdownPromise) ||
    Boolean(
      downloadManager &&
        typeof downloadManager.needsAsyncShutdown === 'function' &&
        downloadManager.needsAsyncShutdown()
    ) ||
    Boolean(
      aria2Manager &&
        typeof aria2Manager.isRpcReady === 'function' &&
        aria2Manager.isRpcReady()
    );
  if (!requiresAsync) {
    stopNonDownloadSubsystemsSync();
    try {
      if (downloadManager) void downloadManager.shutdown();
    } catch {
      // ignore
    }
    try {
      if (aria2Manager) void aria2Manager.shutdown();
    } catch {
      // ignore
    }
    gracefulShutdownCompleted = true;
    return;
  }
  event.preventDefault();
  void runGracefulAppShutdown().finally(() => {
    app.quit();
  });
});

app.on('window-all-closed', () => {
  const persisted = readDesktopLauncherSettings();
  const stayInTray = !isQuitting && persisted.closeBehavior === 'minimize-to-tray' && appTray && !appTray.isDestroyed();
  const keepOverlayBg = IS_OVERLAY_SUPPORTED && !isQuitting && Boolean(overlayManager?.shouldKeepBackgroundAlive?.());
  if (process.platform !== 'darwin' && !stayInTray && !keepOverlayBg) {
    app.quit();
  }
});
