let electronApi = {};
try {
  electronApi = require('electron');
} catch {
  electronApi = {};
}
const { shell } = electronApi;
const { scrubSensitiveText } = require('./shared/netSafety.cjs');

const SETUP_SCHEMA_VERSION = 2;

const COMPONENT_IDS = ['qbittorrent', 'aria2'];
const VALID_COMPONENT_MODES = new Set(['auto', 'install', 'update', 'repair', 'reinstall']);

function normalizeComponentMode(rawMode) {
  const clean = String(rawMode || 'auto').trim().toLowerCase();
  return VALID_COMPONENT_MODES.has(clean) ? clean : 'auto';
}

function sanitizeComponentError(err) {
  return scrubSensitiveText(err instanceof Error ? err.message : String(err || ''));
}

function createComponentManager({
  getMainWindow,
  readSettings,
  writeSettings,
  qbitSetupManager,
  aria2Manager,
  getDownloadSnapshot,
  platformOverride,
  appVersionProvider,
} = {}) {
  const effectivePlatform = platformOverride || process.platform;
  const recentActions = {
    qbittorrent: { installed: false, updated: false, verifiedAt: null },
    aria2: { installed: false, updated: false, verifiedAt: null },
  };
  const lastRuntimeErrors = {
    qbittorrent: null,
    aria2: null,
  };

  function logComponent(level, message, meta = null) {
    try {
      const clean = sanitizeComponentError(message);
      if (meta && typeof meta === 'object') {
        const safeMeta = JSON.parse(sanitizeComponentError(JSON.stringify(meta)));
        console[level](`[component-manager] ${clean}`, safeMeta);
      } else {
        console[level](`[component-manager] ${clean}`);
      }
    } catch {
      // ignore logging error
    }
  }

  function getPersistedSetupMeta() {
    const raw = typeof readSettings === 'function' ? readSettings() : {};
    const setupMeta =
      raw && typeof raw.componentSetupState === 'object' && raw.componentSetupState !== null
        ? raw.componentSetupState
        : {};
    const onboardingCompleted = Boolean(raw?.onboardingCompleted);
    const setupSchemaVersion = Number.isFinite(Number(raw?.setupSchemaVersion))
      ? Number(raw.setupSchemaVersion)
      : onboardingCompleted
      ? 1
      : 0;
    return {
      onboardingCompleted,
      setupSchemaVersion,
      dismissedUpgradeBannerVersion:
        typeof raw?.dismissedUpgradeBannerVersion === 'string'
          ? raw.dismissedUpgradeBannerVersion
          : null,
      skipped:
        setupMeta.skipped && typeof setupMeta.skipped === 'object' ? setupMeta.skipped : {},
    };
  }

  function buildQbitDto(skippedMap) {
    const qs = qbitSetupManager ? qbitSetupManager.getState() : null;
    const dlSnap = typeof getDownloadSnapshot === 'function' ? getDownloadSnapshot() : null;
    const installed = Boolean(qs?.installed);
    const installedVersion = qs?.installedVersion || null;
    const latestVersion = qs?.latestRelease?.version || null;
    const connected = Boolean(dlSnap?.torrentConnected || qs?.webUiVerifiedConnected);
    const busy = Boolean(
      qs?.stage && !['idle', 'ready', 'completed', 'cancelled', 'error'].includes(qs.stage)
    );
    const updateAvailable = Boolean(qs?.actionNeeded === 'update_available');
    const newerInstalled = Boolean(qs?.actionNeeded === 'newer_installed');
    const isSkipped = Boolean(skippedMap?.qbittorrent);

    let status = 'Optional';
    let actionNeeded = 'install';
    const limitations = [];

    if (qs?.stage === 'error') {
      status = 'Failed';
      actionNeeded = installed ? 'repair' : 'install';
    } else if (!installed) {
      status = 'Optional';
      actionNeeded = effectivePlatform === 'win32' ? 'install' : 'manual';
      if (effectivePlatform !== 'win32') {
        limitations.push('Automatic qBittorrent installer targets Windows; install via your OS package manager or official site.');
      }
    } else if (connected) {
      status = recentActions.qbittorrent.updated ? 'Updated' : 'Ready';
      actionNeeded = updateAvailable ? 'update' : 'none';
    } else {
      status = 'Installed';
      actionNeeded = 'configure';
      limitations.push('qBittorrent is installed, but local WebUI connection is not verified yet.');
    }

    return {
      id: 'qbittorrent',
      name: 'qBittorrent',
      category: 'download_engine',
      required: false,
      optional: true,
      skipped: isSkipped,
      status,
      rawStage: qs?.stage || 'idle',
      installed,
      healthy: installed,
      verified: connected,
      executablePath: qs?.executablePath || null,
      installedVersion,
      latestVersion,
      updateAvailable,
      newerInstalled,
      actionNeeded,
      busy,
      progress: typeof qs?.progressPercent === 'number' ? qs.progressPercent : null,
      error: qs?.error ? sanitizeComponentError(qs.error) : null,
      statusMessage: qs?.statusMessage || null,
      limitations,
      privilegesNote: null,
      licenseId: 'GPL-2.0-or-later',
      officialUrl: qs?.officialDownloadUrl || 'https://www.qbittorrent.org/download',
      lastCheckedAt: qs?.lastCheckedAt || null,
      verifiedAt: connected ? recentActions.qbittorrent.verifiedAt || Date.now() : null,
      metadata: {
        isRunning: Boolean(qs?.isRunning),
        webUiEnabledInConfig: qs?.webUiConfig?.webUiEnabled ?? null,
        webUiPort: qs?.webUiConfig?.port ?? null,
        webUiConnected: connected,
        sourceName: 'Official qBittorrent Releases',
      },
    };
  }

  function buildAria2Dto(skippedMap) {
    const as = aria2Manager ? aria2Manager.getState() : null;
    const installed = Boolean(as?.installed);
    const healthy = Boolean(as?.healthy);
    const rpcReady = Boolean(as?.rpcReady);
    const verified = Boolean(as?.verified && (rpcReady || as?.rpcState === 'rpc_verified'));
    const supportsAutoInstall =
      typeof as?.supportsAutoInstall === 'boolean'
        ? as.supportsAutoInstall
        : effectivePlatform === 'win32';
    const supportsAutoUpdate =
      typeof as?.supportsAutoUpdate === 'boolean'
        ? as.supportsAutoUpdate
        : effectivePlatform === 'win32';
    const busy = Boolean(
      as?.stage && !['idle', 'ready', 'cancelled', 'error'].includes(as.stage)
    );
    const updateAvailable = Boolean(as?.updateAvailable);
    const newerInstalled = Boolean(as?.newerInstalled);
    const isSkipped = Boolean(skippedMap?.aria2);
    const limitations = [];

    if (as?.platformNote) {
      limitations.push(as.platformNote);
    }

    let status = 'Optional';
    let actionNeeded = 'install';

    const aria2Error = as?.error
      ? sanitizeComponentError(as.error)
      : lastRuntimeErrors.aria2 || null;

    if (as?.stage === 'error' || lastRuntimeErrors.aria2) {
      status = 'Failed';
      actionNeeded = installed && !healthy ? 'repair' : supportsAutoInstall ? 'install' : 'manual';
    } else if (!installed) {
      status = 'Optional';
      actionNeeded =
        as?.actionNeeded === 'manual_required' || !supportsAutoInstall ? 'manual' : 'install';
    } else if (!healthy) {
      status = 'Failed';
      actionNeeded = supportsAutoInstall ? 'repair' : 'manual';
    } else if (!verified) {
      status = 'Installed';
      actionNeeded = 'verify';
    } else {
      status = as?.recentlyUpdated || recentActions.aria2.updated ? 'Updated' : 'Ready';
      actionNeeded = updateAvailable
        ? supportsAutoUpdate && as?.actionNeeded !== 'manual_update'
          ? 'update'
          : 'manual'
        : 'none';
    }

    return {
      id: 'aria2',
      name: 'aria2 Download Engine',
      category: 'download_engine',
      required: false,
      optional: true,
      skipped: isSkipped,
      status,
      rawStage: as?.stage || 'idle',
      installed,
      healthy,
      verified,
      executablePath: as?.executablePath || null,
      installedVersion: as?.installedVersion || null,
      latestVersion: as?.latestRelease?.version || null,
      updateAvailable,
      newerInstalled,
      actionNeeded,
      busy,
      progress: typeof as?.progressPercent === 'number' ? as.progressPercent : null,
      error: aria2Error,
      statusMessage: as?.statusMessage || aria2Error || null,
      limitations,
      privilegesNote: 'Runs strictly as an unprivileged localhost-only JSON-RPC process with a random per-session token.',
      licenseId: as?.licenseId || 'GPL-2.0-or-later',
      officialUrl: as?.officialReleasesUrl || 'https://github.com/aria2/aria2/releases/latest',
      lastCheckedAt: as?.lastCheckedAt || null,
      verifiedAt: as?.lastVerifiedAt || recentActions.aria2.verifiedAt || null,
      metadata: {
        installSource: as?.installSource || null,
        rpcReady,
        rpcState: as?.rpcState || (installed ? (healthy ? (verified ? 'rpc_verified' : 'daemon_stopped') : 'binary_unhealthy') : 'not_installed'),
        supportsAutoInstall,
        supportsAutoUpdate,
        manualInstallCommand: as?.manualInstallCommand || null,
        processRunning: Boolean(as?.processRunning),
        checksumVerified: Boolean(as?.checksumVerified),
        sha256Actual: as?.sha256Actual || null,
      },
    };
  }

  function getSnapshot() {
    const meta = getPersistedSetupMeta();
    const components = [
      buildQbitDto(meta.skipped),
      buildAria2Dto(meta.skipped),
    ];

    const newManagedIds = ['aria2'];
    const attentionComponents = components.filter(
      (c) =>
        newManagedIds.includes(c.id) &&
        c.status !== 'Unsupported' &&
        !c.skipped &&
        (!c.installed || c.updateAvailable || c.status === 'Failed')
    );

    const currentAppVer =
      typeof appVersionProvider === 'function' ? appVersionProvider() : null;
    const isExistingUserUpgrade = Boolean(
      meta.onboardingCompleted && meta.setupSchemaVersion < SETUP_SCHEMA_VERSION
    );
    const shouldShowMigrationBanner = Boolean(
      isExistingUserUpgrade &&
        attentionComponents.length > 0 &&
        (!meta.dismissedUpgradeBannerVersion ||
          meta.dismissedUpgradeBannerVersion !== currentAppVer)
    );

    return {
      schemaVersion: SETUP_SCHEMA_VERSION,
      platform: effectivePlatform,
      components,
      summary: {
        total: components.length,
        readyCount: components.filter((c) => c.status === 'Ready' || c.status === 'Updated').length,
        limitedCount: components.filter((c) => c.status === 'Limited' || c.status === 'Installed').length,
        optionalCount: components.filter((c) => c.status === 'Optional').length,
        failedCount: components.filter((c) => c.status === 'Failed').length,
        unsupportedCount: components.filter((c) => c.status === 'Unsupported').length,
        updatesAvailableCount: components.filter((c) => c.updateAvailable).length,
      },
      migration: {
        onboardingCompleted: meta.onboardingCompleted,
        setupSchemaVersion: meta.setupSchemaVersion,
        targetSchemaVersion: SETUP_SCHEMA_VERSION,
        isExistingUserUpgrade,
        shouldShowBanner: shouldShowMigrationBanner,
        pendingComponentIds: attentionComponents.map((c) => c.id),
      },
    };
  }

  function emitSnapshot() {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (win && !win.isDestroyed?.() && win.webContents) {
      win.webContents.send('component-manager:updated', getSnapshot());
    }
  }

  async function checkComponent(id, { force = true } = {}) {
    if (!COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown component id: ${id}`);
    }
    lastRuntimeErrors[id] = null;
    logComponent('info', `checkComponent(${id}) requested`, {
      force,
      platform: effectivePlatform,
    });
    try {
      if (id === 'qbittorrent' && qbitSetupManager) {
        await qbitSetupManager.checkStatus({ isStartup: false });
      } else if (id === 'aria2') {
        if (!aria2Manager) {
          throw new Error('aria2 manager is unavailable in main process.');
        }
        await aria2Manager.checkStatus({ force, verifyRpc: true });
      }
    } catch (err) {
      const cleanErr = sanitizeComponentError(
        err instanceof Error ? err.message : `Failed to check status for ${id}.`
      );
      lastRuntimeErrors[id] = cleanErr;
      logComponent('error', `checkComponent(${id}) failed`, { error: cleanErr });
    }
    emitSnapshot();
    const snap = getSnapshot();
    const dto = snap.components.find((c) => c.id === id);
    logComponent('info', `checkComponent(${id}) finished`, {
      status: dto?.status || null,
      installed: Boolean(dto?.installed),
      verified: Boolean(dto?.verified),
      executablePath: dto?.executablePath || null,
      rpcState: dto?.metadata?.rpcState || null,
      error: dto?.error || null,
    });
    return snap;
  }

  async function checkAll({ force = true } = {}) {
    lastRuntimeErrors.qbittorrent = null;
    lastRuntimeErrors.aria2 = null;
    logComponent('info', 'checkAll requested', { force, platform: effectivePlatform });
    const [qbitRes, aria2Res] = await Promise.allSettled([
      qbitSetupManager ? qbitSetupManager.checkStatus({ isStartup: false }) : Promise.resolve(),
      aria2Manager
        ? aria2Manager.checkStatus({ force, verifyRpc: Boolean(force) })
        : Promise.resolve(),
    ]);
    if (qbitRes.status === 'rejected') {
      lastRuntimeErrors.qbittorrent = sanitizeComponentError(qbitRes.reason);
    }
    if (aria2Res.status === 'rejected') {
      lastRuntimeErrors.aria2 = sanitizeComponentError(aria2Res.reason);
    }
    emitSnapshot();
    return getSnapshot();
  }

  async function verifyComponent(id) {
    if (!COMPONENT_IDS.includes(id)) {
      return { ok: false, error: `Unknown component: ${id}`, state: getSnapshot() };
    }
    lastRuntimeErrors[id] = null;
    logComponent('info', `verifyComponent(${id}) requested`, { platform: effectivePlatform });

    if (id === 'aria2') {
      if (!aria2Manager) {
        lastRuntimeErrors.aria2 = 'aria2 manager unavailable.';
        emitSnapshot();
        return { ok: false, error: 'aria2 manager unavailable.', state: getSnapshot() };
      }
      try {
        const res = await aria2Manager.verifyInstallation();
        if (res.ok) recentActions.aria2.verifiedAt = Date.now();
        else if (res.error) lastRuntimeErrors.aria2 = sanitizeComponentError(res.error);
        emitSnapshot();
        logComponent('info', 'verifyComponent(aria2) finished', {
          ok: Boolean(res.ok),
          error: res.error || null,
        });
        return { ...res, state: getSnapshot() };
      } catch (err) {
        const cleanErr = sanitizeComponentError(err);
        lastRuntimeErrors.aria2 = cleanErr;
        emitSnapshot();
        logComponent('error', 'verifyComponent(aria2) threw unexpected error', { error: cleanErr });
        return { ok: false, error: cleanErr, state: getSnapshot() };
      }
    }

    if (id === 'qbittorrent') {
      if (!qbitSetupManager) {
        return { ok: false, error: 'qBittorrent manager unavailable.', state: getSnapshot() };
      }
      const res = await qbitSetupManager.refreshLocalOnly();
      const connected = Boolean(
        res?.webUiVerifiedConnected || (typeof getDownloadSnapshot === 'function' && getDownloadSnapshot()?.torrentConnected)
      );
      if (connected) recentActions.qbittorrent.verifiedAt = Date.now();
      emitSnapshot();
      return { ok: Boolean(res?.installed), connected, state: getSnapshot() };
    }

    return { ok: false, error: 'Unsupported verify target.', state: getSnapshot() };
  }

  async function installOrUpdate(id, { userConfirmed = false, mode = 'auto', closeIfRunning = true } = {}) {
    const normalizedMode = normalizeComponentMode(mode);
    if (!COMPONENT_IDS.includes(id)) {
      return { ok: false, error: `Unknown component: ${id}`, state: getSnapshot() };
    }
    if (!userConfirmed) {
      return {
        ok: false,
        error: 'Explicit user confirmation is required before installing or updating components.',
        state: getSnapshot(),
      };
    }

    clearSkipped(id);

    if (id === 'qbittorrent' && qbitSetupManager) {
      const before = qbitSetupManager.getState();
      const res = await qbitSetupManager.startInstall({
        userConfirmed: true,
        closeIfRunning: Boolean(closeIfRunning),
      });
      const after = qbitSetupManager.getState();
      if (after?.installed && after?.stage !== 'error') {
        if (before?.installed) recentActions.qbittorrent.updated = true;
        else recentActions.qbittorrent.installed = true;
      }
      emitSnapshot();
      return { ok: res?.stage !== 'error', state: getSnapshot(), raw: res };
    }

    if (id === 'aria2' && aria2Manager) {
      const before = aria2Manager.getState();
      const res = await aria2Manager.installOrUpdate({ userConfirmed: true, mode: normalizedMode });
      if (res.ok) {
        if (before?.installed && normalizedMode !== 'repair') recentActions.aria2.updated = true;
        else recentActions.aria2.installed = true;
        recentActions.aria2.verifiedAt = Date.now();
      }
      emitSnapshot();
      return { ok: Boolean(res.ok), error: res.error || null, state: getSnapshot() };
    }

    return { ok: false, error: `Manager unavailable for ${id}.`, state: getSnapshot() };
  }

  function clearSkipped(id) {
    if (typeof readSettings !== 'function' || typeof writeSettings !== 'function') return;
    const raw = readSettings() || {};
    const prevMeta =
      raw.componentSetupState && typeof raw.componentSetupState === 'object'
        ? raw.componentSetupState
        : {};
    const prevSkipped =
      prevMeta.skipped && typeof prevMeta.skipped === 'object' ? { ...prevMeta.skipped } : {};
    if (prevSkipped[id]) {
      delete prevSkipped[id];
      writeSettings({
        componentSetupState: {
          ...prevMeta,
          skipped: prevSkipped,
        },
      });
    }
  }

  function skipComponent(id, skipped = true) {
    if (!COMPONENT_IDS.includes(id)) return getSnapshot();
    if (typeof readSettings === 'function' && typeof writeSettings === 'function') {
      const raw = readSettings() || {};
      const prevMeta =
        raw.componentSetupState && typeof raw.componentSetupState === 'object'
          ? raw.componentSetupState
          : {};
      const prevSkipped =
        prevMeta.skipped && typeof prevMeta.skipped === 'object' ? { ...prevMeta.skipped } : {};
      prevSkipped[id] = Boolean(skipped);
      writeSettings({
        componentSetupState: {
          ...prevMeta,
          skipped: prevSkipped,
        },
      });
    }
    emitSnapshot();
    return getSnapshot();
  }

  function cancelComponent(id) {
    if (id === 'aria2' && aria2Manager) {
      aria2Manager.cancelOperation();
    }
    emitSnapshot();
    return getSnapshot();
  }

  function dismissMigrationBanner(completeSchema = true) {
    if (typeof writeSettings === 'function') {
      const ver = typeof appVersionProvider === 'function' ? appVersionProvider() : null;
      const patch = {
        dismissedUpgradeBannerVersion: ver || 'upgraded',
      };
      if (completeSchema) {
        patch.setupSchemaVersion = SETUP_SCHEMA_VERSION;
      }
      writeSettings(patch);
    }
    emitSnapshot();
    return getSnapshot();
  }

  function openOfficialPage(id) {
    const snap = getSnapshot();
    const target = snap.components.find((c) => c.id === id);
    if (!target?.officialUrl || !shell || typeof shell.openExternal !== 'function') {
      return false;
    }
    try {
      const parsed = new URL(target.officialUrl);
      if (parsed.protocol !== 'https:') return false;
      void shell.openExternal(target.officialUrl);
      return true;
    } catch {
      return false;
    }
  }

  function registerIpc(ipcMain, isTrustedSender) {
    ipcMain.handle('component-manager:get-state', (event) => {
      if (!isTrustedSender(event)) {
        logComponent('warn', 'Blocked untrusted IPC caller for component-manager:get-state');
        return null;
      }
      return getSnapshot();
    });

    ipcMain.handle('component-manager:check-all', async (event, opts) => {
      if (!isTrustedSender(event)) {
        logComponent('warn', 'Blocked untrusted IPC caller for component-manager:check-all');
        return null;
      }
      logComponent('info', 'IPC component-manager:check-all received', {
        force: Boolean(opts?.force ?? true),
      });
      return checkAll({ force: Boolean(opts?.force ?? true) });
    });

    ipcMain.handle('component-manager:check-one', async (event, opts) => {
      if (!isTrustedSender(event)) {
        logComponent('warn', 'Blocked untrusted IPC caller for component-manager:check-one');
        return null;
      }
      logComponent('info', 'IPC component-manager:check-one received', {
        id: opts?.id || null,
        force: Boolean(opts?.force ?? true),
      });
      return checkComponent(opts?.id, { force: Boolean(opts?.force ?? true) });
    });

    ipcMain.handle('component-manager:install-or-update', async (event, opts) => {
      if (!isTrustedSender(event)) return { ok: false, error: 'Unauthorized' };
      return installOrUpdate(opts?.id, {
        userConfirmed: Boolean(opts?.userConfirmed),
        mode: normalizeComponentMode(opts?.mode),
        closeIfRunning: opts?.closeIfRunning !== false,
      });
    });

    ipcMain.handle('component-manager:repair', async (event, opts) => {
      if (!isTrustedSender(event)) return { ok: false, error: 'Unauthorized' };
      return installOrUpdate(opts?.id, {
        userConfirmed: Boolean(opts?.userConfirmed),
        mode: 'repair',
      });
    });

    ipcMain.handle('component-manager:verify', async (event, opts) => {
      if (!isTrustedSender(event)) {
        logComponent('warn', 'Blocked untrusted IPC caller for component-manager:verify');
        return { ok: false, error: 'Unauthorized' };
      }
      logComponent('info', 'IPC component-manager:verify received', { id: opts?.id || null });
      return verifyComponent(opts?.id);
    });

    ipcMain.handle('component-manager:skip', (event, opts) => {
      if (!isTrustedSender(event)) return null;
      return skipComponent(opts?.id, opts?.skipped !== false);
    });

    ipcMain.handle('component-manager:cancel', (event, opts) => {
      if (!isTrustedSender(event)) return null;
      return cancelComponent(opts?.id);
    });

    ipcMain.handle('component-manager:dismiss-migration', (event, opts) => {
      if (!isTrustedSender(event)) return null;
      return dismissMigrationBanner(opts?.completeSchema !== false);
    });

    ipcMain.handle('component-manager:open-official', (event, opts) => {
      if (!isTrustedSender(event)) return false;
      return openOfficialPage(opts?.id);
    });
  }

  return {
    SETUP_SCHEMA_VERSION,
    getSnapshot,
    emitSnapshot,
    checkAll,
    checkComponent,
    verifyComponent,
    installOrUpdate,
    skipComponent,
    cancelComponent,
    dismissMigrationBanner,
    openOfficialPage,
    registerIpc,
  };
}

module.exports = {
  createComponentManager,
  SETUP_SCHEMA_VERSION,
  COMPONENT_IDS,
};
