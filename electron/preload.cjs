const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('secretAreaDesktop', {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  updater: {
    getVersion: () => ipcRenderer.invoke('updater:get-version'),
    getState: () => ipcRenderer.invoke('updater:get-state'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadUpdate: () => ipcRenderer.invoke('updater:download'),
    postponeUpdate: () => ipcRenderer.invoke('updater:postpone'),
    installUpdate: () => ipcRenderer.invoke('updater:install'),
    getReleaseNotes: (version) => ipcRenderer.invoke('updater:get-release-notes', version),
    getReleaseHistory: (forceRefresh) =>
      ipcRenderer.invoke('updater:get-release-history', Boolean(forceRefresh)),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, state) => {
        callback(state);
      };
      ipcRenderer.on('updater:status', listener);
      return () => {
        ipcRenderer.removeListener('updater:status', listener);
      };
    },
  },
  windowControls: {
    isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
    setFullscreen: (flag) => ipcRenderer.invoke('window:set-fullscreen', Boolean(flag)),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    reloadMainWindow: () => ipcRenderer.invoke('window:reload-main'),
    onFullscreenChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, isFullscreen) => {
        callback(Boolean(isFullscreen));
      };
      ipcRenderer.on('window:fullscreen-changed', listener);
      return () => {
        ipcRenderer.removeListener('window:fullscreen-changed', listener);
      };
    },
    onMaximizeChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, isMaximized) => {
        callback(Boolean(isMaximized));
      };
      ipcRenderer.on('window:maximize-changed', listener);
      return () => {
        ipcRenderer.removeListener('window:maximize-changed', listener);
      };
    },
  },
  system: {
    getSpecs: (forceRefresh) => ipcRenderer.invoke('system:get-specs', Boolean(forceRefresh)),
  },
  appearance: {
    getSystemAppearance: () => ipcRenderer.invoke('appearance:get-system'),
    setWindowTheme: (payload) => ipcRenderer.invoke('appearance:set-window-theme', payload),
    onSystemAppearanceChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, payload) => {
        callback(payload);
      };
      ipcRenderer.on('appearance:system-changed', listener);
      return () => {
        ipcRenderer.removeListener('appearance:system-changed', listener);
      };
    },
  },
  settings: {
    getDesktopSettings: () => ipcRenderer.invoke('settings:get-desktop'),
    setStartWithComputer: (enabled) =>
      ipcRenderer.invoke('settings:set-start-with-computer', Boolean(enabled)),
    setCloseBehavior: (behavior) =>
      ipcRenderer.invoke('settings:set-close-behavior', behavior),
    exitApplication: () => ipcRenderer.invoke('app:exit-completely'),
    completeOnboarding: (payload = true) =>
      ipcRenderer.invoke('settings:complete-onboarding', payload),
    markVersionSeen: (version) =>
      ipcRenderer.invoke('settings:mark-version-seen', version),
    setPerformanceSettings: (payload) =>
      ipcRenderer.invoke('settings:set-performance', payload),
    getPerformanceMetrics: () =>
      ipcRenderer.invoke('app:get-performance-metrics'),
  },
  downloads: {
    getState: () => ipcRenderer.invoke('downloads:get-state'),
    start: (payload) => ipcRenderer.invoke('downloads:start', payload),
    addTorrentFile: () => ipcRenderer.invoke('downloads:add-torrent-file'),
    pause: (id) => ipcRenderer.invoke('downloads:pause', id),
    resume: (id) => ipcRenderer.invoke('downloads:resume', id),
    cancel: (id) => ipcRenderer.invoke('downloads:cancel', id),
    retry: (id) => ipcRenderer.invoke('downloads:retry', id),
    remove: (id, deleteFiles, confirmed) =>
      ipcRenderer.invoke('downloads:remove', id, Boolean(deleteFiles), Boolean(confirmed)),
    clearCompleted: () => ipcRenderer.invoke('downloads:clear-completed'),
    chooseFolder: () => ipcRenderer.invoke('downloads:choose-folder'),
    openFolder: (id) => ipcRenderer.invoke('downloads:open-folder', id),
    openFile: (id) => ipcRenderer.invoke('downloads:open-file', id),
    openExternal: (url) => ipcRenderer.invoke('downloads:open-external', url),
    detectTorrentClient: () => ipcRenderer.invoke('downloads:detect-torrent'),
    saveTorrentConfig: (cfg) => ipcRenderer.invoke('downloads:save-torrent-config', cfg),
    testTorrentConnection: (cfg) => ipcRenderer.invoke('downloads:test-torrent-connection', cfg),
    reconnectTorrent: () => ipcRenderer.invoke('downloads:reconnect-torrent'),
    startQbitBackground: () => ipcRenderer.invoke('downloads:start-qbit-background'),
    quitQbit: () => ipcRenderer.invoke('downloads:quit-qbit'),
    applyDetectedPort: (port) => ipcRenderer.invoke('downloads:apply-detected-port', port),
    saveQbitLifecyclePrefs: (prefs) => ipcRenderer.invoke('downloads:save-qbit-lifecycle-prefs', prefs),
    getLimits: () => ipcRenderer.invoke('downloads:get-limits'),
    saveLimits: (limits) => ipcRenderer.invoke('downloads:save-limits', limits),
    restoreDefaultLimits: () => ipcRenderer.invoke('downloads:restore-default-limits'),
    ensureConnected: () => ipcRenderer.invoke('downloads:ensure-connected'),
    notifyNetworkOnline: () => ipcRenderer.invoke('downloads:network-online'),
    getHistory: () => ipcRenderer.invoke('downloads:get-history'),
    removeHistoryItems: (ids) => ipcRenderer.invoke('downloads:remove-history', Array.isArray(ids) ? ids : []),
    clearHistory: () => ipcRenderer.invoke('downloads:clear-history'),
    openHistoryFile: (historyId) => ipcRenderer.invoke('downloads:open-history-file', historyId),
    openHistoryFolder: (historyId) => ipcRenderer.invoke('downloads:open-history-folder', historyId),
    onHistoryUpdated: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, records) => {
        callback(Array.isArray(records) ? records : []);
      };
      ipcRenderer.on('downloads:history-updated', listener);
      return () => {
        ipcRenderer.removeListener('downloads:history-updated', listener);
      };
    },
    onUpdated: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, snapshot) => {
        callback(snapshot);
      };
      ipcRenderer.on('downloads:updated', listener);
      return () => {
        ipcRenderer.removeListener('downloads:updated', listener);
      };
    },
  },
  qbitSetup: {
    getState: () => ipcRenderer.invoke('qbit-setup:get-state'),
    checkStatus: () => ipcRenderer.invoke('qbit-setup:check'),
    refreshLocal: () => ipcRenderer.invoke('qbit-setup:refresh-local'),
    startInstall: (userConfirmed, opts) =>
      ipcRenderer.invoke('qbit-setup:install', {
        userConfirmed: Boolean(userConfirmed),
        closeIfRunning: Boolean(opts?.closeIfRunning),
      }),
    stopClient: () => ipcRenderer.invoke('qbit-setup:stop-client'),
    launchClient: () => ipcRenderer.invoke('qbit-setup:launch-client'),
    dismiss: () => ipcRenderer.invoke('qbit-setup:dismiss'),
    generatePassword: () => ipcRenderer.invoke('qbit-setup:generate-password'),
    openOfficialDownload: () => ipcRenderer.invoke('qbit-setup:open-official'),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, state) => {
        callback(state);
      };
      ipcRenderer.on('qbit-setup:status', listener);
      return () => {
        ipcRenderer.removeListener('qbit-setup:status', listener);
      };
    },
  },
  hardwareMonitor: {
    getSnapshot: () => ipcRenderer.invoke('hardware:get-snapshot'),
    start: (intervalMs) => ipcRenderer.invoke('hardware:start', intervalMs),
    stop: () => ipcRenderer.invoke('hardware:stop'),
    setInterval: (intervalMs) => ipcRenderer.invoke('hardware:set-interval', intervalMs),
    onUpdate: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, snapshot) => {
        callback(snapshot);
      };
      ipcRenderer.on('hardware:update', listener);
      return () => {
        ipcRenderer.removeListener('hardware:update', listener);
      };
    },
  },
  aria2Setup: {
    getState: () => ipcRenderer.invoke('aria2-setup:get-state'),
    checkStatus: (opts) => ipcRenderer.invoke('aria2-setup:check', opts || {}),
    startInstall: (userConfirmed, mode) =>
      ipcRenderer.invoke('aria2-setup:install', {
        userConfirmed: Boolean(userConfirmed),
        mode: mode || 'auto',
      }),
    verify: () => ipcRenderer.invoke('aria2-setup:verify'),
    cancel: () => ipcRenderer.invoke('aria2-setup:cancel'),
    openOfficialReleases: () => ipcRenderer.invoke('aria2-setup:open-official'),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, state) => {
        callback(state);
      };
      ipcRenderer.on('aria2-setup:status', listener);
      return () => {
        ipcRenderer.removeListener('aria2-setup:status', listener);
      };
    },
  },
  components: {
    getState: () => ipcRenderer.invoke('component-manager:get-state'),
    checkAll: (opts) => ipcRenderer.invoke('component-manager:check-all', opts || {}),
    checkOne: (id, opts) =>
      ipcRenderer.invoke('component-manager:check-one', { id, ...(opts || {}) }),
    installOrUpdate: (id, userConfirmed, mode) =>
      ipcRenderer.invoke('component-manager:install-or-update', {
        id,
        userConfirmed: Boolean(userConfirmed),
        mode: mode || 'auto',
      }),
    repair: (id, userConfirmed) =>
      ipcRenderer.invoke('component-manager:repair', {
        id,
        userConfirmed: Boolean(userConfirmed),
      }),
    verify: (id) => ipcRenderer.invoke('component-manager:verify', { id }),
    skip: (id, skipped = true) =>
      ipcRenderer.invoke('component-manager:skip', { id, skipped: Boolean(skipped) }),
    cancel: (id) => ipcRenderer.invoke('component-manager:cancel', { id }),
    dismissMigration: (completeSchema = true) =>
      ipcRenderer.invoke('component-manager:dismiss-migration', {
        completeSchema: Boolean(completeSchema),
      }),
    openOfficial: (id) => ipcRenderer.invoke('component-manager:open-official', { id }),
    onUpdated: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, snapshot) => {
        callback(snapshot);
      };
      ipcRenderer.on('component-manager:updated', listener);
      return () => {
        ipcRenderer.removeListener('component-manager:updated', listener);
      };
    },
  },
  dealsBridge: {
    fetchJson: (url) => ipcRenderer.invoke('deals:fetch-json', url),
    fetchProviderJson: (payload) => ipcRenderer.invoke('deals:fetch-provider-json', payload),
    getCredentialStatus: () => ipcRenderer.invoke('deals:get-credential-status'),
    setCredential: (providerId, apiKey) =>
      ipcRenderer.invoke('deals:set-credential', { providerId, apiKey }),
    clearCredential: (providerId) => ipcRenderer.invoke('deals:clear-credential', providerId),
  },
  overlay: {
    getState: () => ipcRenderer.invoke('overlay:get-state'),
    updateConfig: (patch) => ipcRenderer.invoke('overlay:update-config', patch),
    setEnabled: (enabled) => ipcRenderer.invoke('overlay:set-enabled', Boolean(enabled)),
    setVisible: (visible) => ipcRenderer.invoke('overlay:set-visible', Boolean(visible)),
    setMode: (mode) => ipcRenderer.invoke('overlay:set-mode', mode),
    pauseMonitoring: () => ipcRenderer.invoke('overlay:pause-monitoring'),
    resumeMonitoring: () => ipcRenderer.invoke('overlay:resume-monitoring'),
    setClickThrough: (flag) => ipcRenderer.invoke('overlay:set-click-through', Boolean(flag)),
    upsertProfile: (profile) => ipcRenderer.invoke('overlay:upsert-profile', profile),
    deleteProfile: (profileId) => ipcRenderer.invoke('overlay:delete-profile', profileId),
    duplicateProfile: (profileId, name) =>
      ipcRenderer.invoke('overlay:duplicate-profile', { profileId, name }),
    switchProfile: (profileId) => ipcRenderer.invoke('overlay:switch-profile', profileId),
    exitBackground: () => ipcRenderer.invoke('overlay:exit-background'),
    refreshDisplays: () => ipcRenderer.invoke('overlay:refresh-displays'),
    checkProviders: () => ipcRenderer.invoke('overlay:check-providers'),
    installProvider: (userConfirmed) =>
      ipcRenderer.invoke('overlay:install-provider', { userConfirmed: Boolean(userConfirmed) }),
    configureMangoHud: (userConfirmed) =>
      ipcRenderer.invoke('overlay:configure-mangohud', { userConfirmed: Boolean(userConfirmed) }),
    relaunchElevated: (userConfirmed) =>
      ipcRenderer.invoke('overlay:relaunch-elevated', { userConfirmed: Boolean(userConfirmed) }),
    grantPerfLogUsers: (userConfirmed) =>
      ipcRenderer.invoke('overlay:grant-perf-log-users', { userConfirmed: Boolean(userConfirmed) }),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event, state) => {
        callback(state);
      };
      ipcRenderer.on('overlay:state', listener);
      return () => {
        ipcRenderer.removeListener('overlay:state', listener);
      };
    },
  },
});
