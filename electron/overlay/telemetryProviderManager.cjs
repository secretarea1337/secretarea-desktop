const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { computeFpsStatsFromFrametimes, parseCsvColumnIndices, parseCsvDataRow, isMetricCsvHeaderLine } = require('./fpsProbe.cjs');
const { isAllowedHttpsUrl } = require('../shared/netSafety.cjs');

let electronNet = null;
try {
  electronNet = require('electron')?.net || null;
} catch {
  electronNet = null;
}

const PRESENTMON_GITHUB_API_LATEST = 'https://api.github.com/repos/GameTechDev/PresentMon/releases/latest';
const PRESENTMON_OFFICIAL_RELEASES_URL = 'https://github.com/GameTechDev/PresentMon/releases/latest';
const MANGOHUD_OFFICIAL_RELEASES_URL = 'https://github.com/flightlessmango/MangoHud/releases/latest';
const MAX_PRESENTMON_BINARY_BYTES = 64 * 1024 * 1024;
const ALLOWED_PROVIDER_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

function isAllowedHttpsProviderUrl(rawUrl) {
  return isAllowedHttpsUrl(rawUrl, ALLOWED_PROVIDER_HOSTS);
}

function runExecFileSafe(cmd, args, timeoutMs = 3000, extraEnv = null) {
  return new Promise((resolve) => {
    const opts = { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    if (extraEnv && typeof extraEnv === 'object') {
      opts.env = { ...process.env, ...extraEnv };
    }
    execFile(
      cmd,
      args,
      opts,
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? err.code ?? err.status ?? 1 : 0,
          stdout: typeof stdout === 'string' ? stdout.trim() : '',
          stderr: typeof stderr === 'string' ? stderr.trim() : '',
        });
      }
    );
  });
}

function parsePresentMonVersion(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const m = text.match(/v?(\d+\.\d+\.\d+(?:\.\d+)?)/i);
  return m ? m[1] : null;
}

function parseMangoHudVersion(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const m = text.match(/v?(\d+\.\d+\.\d+(?:-\d+)?)/i);
  return m ? m[1] : null;
}

function parseMangoHudConfigOutputFolder(confText, homeDir = os.homedir()) {
  if (typeof confText !== 'string' || !confText.trim()) return null;
  for (const rawLine of confText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^output_folder\s*=\s*(.+)$/i);
    if (match) {
      let folder = match[1].trim().replace(/^["']|["']$/g, '');
      if (folder.startsWith('~/')) {
        const pathImpl = String(homeDir || '').startsWith('/') ? path.posix : path;
        folder = pathImpl.join(homeDir, folder.slice(2));
      }
      return folder || null;
    }
  }
  return null;
}

function buildProviderConsentInfo(providerId, platform = process.platform) {
  if (providerId === 'presentmon' || platform === 'win32') {
    return {
      providerId: 'presentmon',
      name: 'Intel PresentMon (Console Telemetry)',
      license: 'MIT License',
      sourceUrl: PRESENTMON_OFFICIAL_RELEASES_URL,
      downloadSizeApprox: '~3–8 MB portable executable',
      permissionsRequired:
        'Windows ETW (Event Tracing for Windows) access requires either Administrator rights or membership in the local "Performance Log Users" group.',
      compatibility:
        'Windows 10 / 11 (x64). Captures DX9, DX11, DX12, Vulkan, OpenGL, and UWP frame pacing via Windows ETW without injecting DLLs into games.',
      resourceImpact:
        'Starts only while an active game is detected; uses ~10–20 MB RAM and <1% CPU. Terminated automatically when the game exits or overlay stops.',
      installMethod:
        'Downloads official verified PresentMon release binary from GitHub into SecretArea app tools folder. Never alters game files or anti-cheat drivers.',
    };
  }

  if (providerId === 'mangohud' || platform === 'linux') {
    return {
      providerId: 'mangohud',
      name: 'MangoHud (Vulkan / OpenGL Layer)',
      license: 'MIT License',
      sourceUrl: MANGOHUD_OFFICIAL_RELEASES_URL,
      downloadSizeApprox: '~5–12 MB OS package',
      permissionsRequired:
        'System package installation uses pkexec / sudo prompt cleanly with your approval. Runtime logging writes only to your chosen user log folder (~/.local/share/MangoHud).',
      compatibility:
        'Linux X11 & Wayland. Vulkan/DXVK/Proton games activate via MANGOHUD=1 %command% or mangohud %command%; OpenGL games ignore MANGOHUD=1 and require launching with mangohud %command%. Already-running games without MangoHud cannot be hooked. Note: standard MangoHud flushes CSV logs when logging stops (Shift_L+F2) or when the game exits.',
      resourceImpact:
        'Zero SecretArea CPU overhead when no game writes logs; event-driven file watch reads only appended log bytes while active.',
      installMethod:
        'Uses your distribution package manager (e.g. apt via pkexec) with explicit confirmation, or displays exact package instructions for Arch/Fedora/Flatpak.',
    };
  }

  return {
    providerId: 'macos_native',
    name: 'macOS Native Telemetry (No Unprivileged Game FPS API)',
    license: 'System Built-in',
    sourceUrl: 'https://developer.apple.com/documentation/metal',
    downloadSizeApprox: '0 MB (no installable FPS provider)',
    permissionsRequired:
      'External game FPS/frametime is not exposed by public unprivileged macOS user-space APIs; SMC temperatures and powermetrics require root privileges.',
    compatibility:
      'macOS Quartz / Metal Spaces. CPU load, vm_stat RAM, and network rates are live; external game FPS remains Unsupported unless you configure a read-only custom telemetry file.',
    resourceImpact: 'Zero additional overhead.',
    installMethod: 'No installation required or available.',
  };
}

function selectPresentMonReleaseAsset(releaseJson) {
  const assets = Array.isArray(releaseJson?.assets) ? releaseJson.assets : [];
  // Prefer console x64 standalone exe (non-UI MSI installer, non-ARM64 unless arm64)
  const exeAssets = assets.filter((a) => {
    const name = String(a?.name || '').toLowerCase();
    return (
      name.endsWith('.exe') &&
      name.includes('presentmon') &&
      !name.includes('installer') &&
      !name.includes('setup') &&
      !name.includes('arm64') &&
      isAllowedHttpsProviderUrl(a?.browser_download_url)
    );
  });
  const chosen =
    exeAssets.find((a) => /x64/i.test(a.name)) ||
    exeAssets[0] ||
    null;
  if (!chosen) return null;
  const rawDigest = typeof chosen.digest === 'string' ? chosen.digest : '';
  const shaMatch = rawDigest.match(/^sha256:([a-fA-F0-9]{64})$/);
  return {
    name: chosen.name,
    url: chosen.browser_download_url,
    size: Number(chosen.size) || 0,
    sha256: shaMatch ? shaMatch[1].toLowerCase() : null,
    version: parsePresentMonVersion(releaseJson?.tag_name || releaseJson?.name || chosen.name),
  };
}

function parseWindowsWhoamiGroups(output) {
  if (typeof output !== 'string' || !output.trim()) {
    return { isAdmin: null, isPerfLogUser: null, hasEtwRights: null };
  }
  const lines = output.split(/\r?\n/);
  const adminLine = lines.find((l) => /S-1-5-32-544\b/i.test(l));
  const perfLine = lines.find((l) => /S-1-5-32-559\b/i.test(l) || /Performance Log Users/i.test(l));
  const isDenied = (line) => /\bdeny\s+only\b/i.test(line);

  // Windows Mandatory Integrity Level SIDs are identical across all OS languages/locales:
  // S-1-16-4096 (Low), S-1-16-8192 (Medium / standard UAC non-elevated),
  // S-1-16-12288 (High / UAC elevated), S-1-16-16384 (System).
  const hasHighIntegrity = lines.some((l) => /S-1-16-(?:12288|16384)\b/i.test(l));
  const hasLowerIntegrity = lines.some((l) => /S-1-16-(?:4096|8192)\b/i.test(l));

  let hasAdminSid = false;
  if (hasHighIntegrity) {
    hasAdminSid = !adminLine || !isDenied(adminLine);
  } else if (hasLowerIntegrity) {
    hasAdminSid = false;
  } else {
    hasAdminSid = Boolean(adminLine && !isDenied(adminLine));
  }

  const hasPerfSid = Boolean(perfLine && !isDenied(perfLine));
  return {
    isAdmin: hasAdminSid,
    isPerfLogUser: hasPerfSid,
    hasEtwRights: hasAdminSid || hasPerfSid,
  };
}

function extractPresentMonSessionError(stderrText) {
  if (typeof stderrText !== 'string' || !stderrText.trim()) return '';
  const lines = stderrText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const fatalLines = lines.filter((l) => !/^warning:/i.test(l));
  const chosen = fatalLines.length > 0 ? fatalLines.join(' ') : lines.join(' ');
  return chosen.slice(0, 420);
}

function parsePresentMonPermissionError(stderrText) {
  if (typeof stderrText !== 'string' || !stderrText.trim()) return false;
  return /(access is denied|0x80070005|performance log users|administrator privileges|failed to start(?: trace)? session|insufficient privilege)/i.test(
    stderrText
  );
}

function createTelemetryProviderManager({
  getUserDataPath,
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir(),
  execFn = runExecFileSafe,
  spawnFn = spawn,
  fetchFn = null,
  getRelaunchSpec = null,
  onReleaseSingleInstanceLock = null,
  onReclaimSingleInstanceLock = null,
  onRequestRelaunchExit = null,
} = {}) {
  let activeProviderState = {
    platform,
    providerId:
      platform === 'win32'
        ? 'presentmon'
        : platform === 'linux'
        ? 'mangohud'
        : 'macos_native',
    providerName:
      platform === 'win32'
        ? 'Intel PresentMon'
        : platform === 'linux'
        ? 'MangoHud'
        : 'macOS Native APIs',
    installed: false,
    version: null,
    executablePath: null,
    permissionState: platform === 'darwin' ? 'unsupported' : 'unavailable',
    permissionReason: null,
    isAdmin: null,
    isPerfLogUser: null,
    mangohudLogDir: null,
    installInProgress: false,
    lastInstallError: null,
    sessionActive: false,
    sessionPid: null,
    sessionError: null,
    lastCheckedAt: null,
    consentInfo: buildProviderConsentInfo(
      platform === 'win32' ? 'presentmon' : platform === 'linux' ? 'mangohud' : 'macos_native',
      platform
    ),
  };

  let presentMonChild = null;
  let presentMonTargetPid = null;
  let presentMonStdoutBuf = '';
  let presentMonIndices = null;
  let presentMonFrameRing = [];
  let presentMonLastSample = null;
  let presentMonSampleListener = null;
  let presentMonEmitTimer = null;
  let pendingRingDirty = false;
  let cachedWinPermissionResult = null;

  function getManagedToolsDir() {
    const base = typeof getUserDataPath === 'function' ? getUserDataPath() : os.tmpdir();
    return path.join(base, 'tools', 'presentmon');
  }

  async function doFetch(url, options = {}) {
    if (typeof fetchFn === 'function') return fetchFn(url, options);
    if (electronNet && typeof electronNet.fetch === 'function') {
      return electronNet.fetch(url, options);
    }
    return globalThis.fetch(url, options);
  }

  async function discoverWindowsPresentMon() {
    const managedDir = getManagedToolsDir();
    const intelLocalDir = path.join(env.LOCALAPPDATA || '', 'Intel', 'PresentMon');
    const intelProgDir = path.join(env.ProgramFiles || 'C:\\Program Files', 'Intel', 'PresentMon');
    const intelProg86Dir = path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Intel', 'PresentMon');
    const candidates = [
      path.join(managedDir, 'PresentMon.exe'),
      path.join(env.LOCALAPPDATA || '', 'Programs', 'PresentMon', 'PresentMon.exe'),
      path.join(intelLocalDir, 'PresentMon.exe'),
      path.join(intelProgDir, 'PresentMon.exe'),
      path.join(intelProg86Dir, 'PresentMon.exe'),
      path.join(env.ProgramFiles || 'C:\\Program Files', 'PresentMon', 'PresentMon.exe'),
    ].filter(Boolean);

    // Also include any versioned PresentMon-*.exe inside managedDir or Intel PresentMon directories
    for (const dir of [managedDir, intelLocalDir, intelProgDir]) {
      try {
        if (dir && fs.existsSync(dir)) {
          for (const entry of fs.readdirSync(dir)) {
            if (/^PresentMon.*\.exe$/i.test(entry)) {
              candidates.unshift(path.join(dir, entry));
            }
          }
        }
      } catch {
        // ignore
      }
    }

    let foundPath = null;
    for (const cand of candidates) {
      try {
        if (cand && fs.existsSync(cand) && fs.statSync(cand).isFile()) {
          foundPath = cand;
          break;
        }
      } catch {
        // ignore
      }
    }

    if (!foundPath) {
      const whereRes = await execFn('where.exe', ['PresentMon.exe'], 1800);
      if (whereRes.ok && whereRes.stdout) {
        const firstLine = whereRes.stdout.split(/\r?\n/)[0]?.trim();
        try {
          if (firstLine && fs.existsSync(firstLine) && fs.statSync(firstLine).isFile()) {
            foundPath = firstLine;
          }
        } catch {
          // ignore invalid candidate
        }
      }
    }

    let version = null;
    if (foundPath) {
      const verRes = await execFn(foundPath, ['--version'], 1800);
      version = parsePresentMonVersion(`${verRes.stdout}\n${verRes.stderr}`) || parsePresentMonVersion(path.basename(foundPath));
    }

    if (!cachedWinPermissionResult) {
      const grpRes = await execFn('whoami', ['/groups'], 1800);
      cachedWinPermissionResult = parseWindowsWhoamiGroups(grpRes.stdout);
    }

    let permissionState = 'unavailable';
    let permissionReason = null;
    if (!foundPath) {
      permissionState = 'unavailable';
      permissionReason = 'PresentMon binary not found. Optional user-consented setup is available.';
    } else if (cachedWinPermissionResult?.hasEtwRights === false) {
      permissionState = 'permission_required';
      permissionReason =
        'Windows ETW frame capture requires running SecretArea as Administrator (UAC elevated) or adding your Windows user to the "Performance Log Users" group.';
    } else if (cachedWinPermissionResult?.hasEtwRights === true) {
      permissionState = 'live';
      permissionReason = cachedWinPermissionResult.isAdmin
        ? 'PresentMon ready (Administrator ETW rights active)'
        : 'PresentMon ready (Performance Log Users ETW rights active)';
    } else {
      permissionState = 'live';
      permissionReason = 'PresentMon detected; ETW rights will be verified on game launch.';
    }

    return {
      installed: Boolean(foundPath),
      version,
      executablePath: foundPath,
      permissionState,
      permissionReason,
      isAdmin:
        typeof cachedWinPermissionResult?.isAdmin === 'boolean'
          ? cachedWinPermissionResult.isAdmin
          : null,
      isPerfLogUser:
        typeof cachedWinPermissionResult?.isPerfLogUser === 'boolean'
          ? cachedWinPermissionResult.isPerfLogUser
          : null,
    };
  }

  async function discoverLinuxMangoHud() {
    const candidates = ['/usr/bin/mangohud', '/usr/local/bin/mangohud'];
    let foundPath = candidates.find((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        return false;
      }
    }) || null;

    if (!foundPath) {
      const whichRes = await execFn('which', ['mangohud'], 1500);
      if (whichRes.ok && whichRes.stdout) {
        const first = whichRes.stdout.split(/\r?\n/)[0]?.trim();
        try {
          if (first && fs.existsSync(first) && fs.statSync(first).isFile()) foundPath = first;
        } catch {
          // ignore invalid candidate
        }
      }
    }

    // Check Flatpak MangoHud Vulkan layer fallback even when host CLI isn't installed
    let flatpakInstalled = false;
    if (!foundPath) {
      const flatpakDir = '/var/lib/flatpak/runtime/org.freedesktop.Platform.VulkanLayer.MangoHud';
      const userFlatpakDir = path.join(homeDir, '.local/share/flatpak/runtime/org.freedesktop.Platform.VulkanLayer.MangoHud');
      if (fs.existsSync(flatpakDir) || fs.existsSync(userFlatpakDir)) {
        flatpakInstalled = true;
      }
    }

    let version = null;
    if (foundPath) {
      const vRes = await execFn(foundPath, ['--version'], 1500);
      version = parseMangoHudVersion(`${vRes.stdout}\n${vRes.stderr}`);
    }

    // Check user MangoHud config for log output directory
    const confPath = path.join(homeDir, '.config', 'MangoHud', 'MangoHud.conf');
    let logDir = null;
    try {
      if (fs.existsSync(confPath)) {
        const confText = await fsp.readFile(confPath, 'utf8');
        logDir = parseMangoHudConfigOutputFolder(confText, homeDir);
      }
    } catch {
      // ignore read failure
    }
    if (!logDir) {
      const defaultDir = path.join(homeDir, '.local', 'share', 'MangoHud');
      if (fs.existsSync(defaultDir)) logDir = defaultDir;
    }

    const installed = Boolean(foundPath || flatpakInstalled);
    let permissionState = 'unavailable';
    let permissionReason = null;

    if (!installed) {
      permissionState = 'unavailable';
      permissionReason =
        'MangoHud is not installed. SecretArea never hooks already-running games; install MangoHud optionally and launch Vulkan (MANGOHUD=1) or OpenGL (mangohud %command%) games to record CSV logs.';
    } else if (!logDir) {
      permissionState = 'permission_required';
      permissionReason =
        'MangoHud is installed, but CSV logging (output_folder) is not configured yet in ~/.config/MangoHud/MangoHud.conf.';
    } else {
      permissionState = 'live';
      permissionReason = `MangoHud ${version ? `v${version} ` : ''}ready (${logDir}). Launch Vulkan games with MANGOHUD=1 or OpenGL with mangohud %command%; running games without MangoHud cannot be captured, and CSV logs flush on Shift_L+F2 stop or exit.`;
    }

    return {
      installed,
      version: version || (flatpakInstalled ? 'Flatpak Layer' : null),
      executablePath: foundPath || (flatpakInstalled ? 'Flatpak VulkanLayer.MangoHud' : null),
      permissionState,
      permissionReason,
      mangohudLogDir: logDir,
      confPath,
    };
  }

  async function refreshDiscovery() {
    let details = {};
    if (platform === 'win32') {
      cachedWinPermissionResult = null;
      details = await discoverWindowsPresentMon();
    } else if (platform === 'linux') {
      details = await discoverLinuxMangoHud();
    } else {
      details = {
        installed: false,
        version: null,
        executablePath: null,
        permissionState: 'unsupported',
        permissionReason:
          'Public macOS user-space APIs do not expose external game FPS / frametime telemetry without kernel/private APIs or in-process Metal hooks.',
      };
    }

    activeProviderState = {
      ...activeProviderState,
      ...details,
      sessionError: activeProviderState.sessionActive ? activeProviderState.sessionError : null,
      lastCheckedAt: Date.now(),
    };
    return getState();
  }

  function stopPresentMonSession() {
    if (presentMonEmitTimer) {
      clearInterval(presentMonEmitTimer);
      presentMonEmitTimer = null;
    }
    const child = presentMonChild;
    presentMonChild = null;
    presentMonTargetPid = null;
    presentMonStdoutBuf = '';
    presentMonIndices = null;
    presentMonFrameRing = [];
    pendingRingDirty = false;
    presentMonLastSample = null;
    presentMonSampleListener = null;
    presentMonEndListener = null;

    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      const forceKill = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 250);
      if (typeof forceKill.unref === 'function') forceKill.unref();
    }

    activeProviderState = {
      ...activeProviderState,
      sessionActive: false,
      sessionPid: null,
    };
  }

  function handlePresentMonStdoutLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (isMetricCsvHeaderLine(trimmed)) {
      presentMonIndices = parseCsvColumnIndices(trimmed);
      return;
    }
    if (!presentMonIndices) return;
    const ms = parseCsvDataRow(trimmed, presentMonIndices);
    if (ms === null) return;
    presentMonFrameRing.push(ms);
    if (presentMonFrameRing.length > 240) {
      presentMonFrameRing.shift();
    }
    pendingRingDirty = true;
  }

  let presentMonEndListener = null;

  function startPresentMonSession({ pid, intervalMs = 1000, onSample, onSessionEnded }) {
    if (platform !== 'win32') return false;
    if (!activeProviderState.installed || !activeProviderState.executablePath) return false;
    if (activeProviderState.permissionState === 'permission_required') return false;
    if (!Number.isFinite(Number(pid)) || Number(pid) <= 0) return false;

    const cleanPid = Math.round(Number(pid));
    if (presentMonChild && presentMonTargetPid === cleanPid && presentMonChild.exitCode === null) {
      presentMonSampleListener = typeof onSample === 'function' ? onSample : presentMonSampleListener;
      presentMonEndListener = typeof onSessionEnded === 'function' ? onSessionEnded : presentMonEndListener;
      return true;
    }

    stopPresentMonSession();
    presentMonSampleListener = typeof onSample === 'function' ? onSample : null;
    presentMonEndListener = typeof onSessionEnded === 'function' ? onSessionEnded : null;
    presentMonTargetPid = cleanPid;

    const args = [
      '--process_id',
      String(cleanPid),
      '--output_stdout',
      '--session_name',
      'SecretAreaPresentMon',
      '--stop_existing_session',
      '--no_console_stats',
    ];
    if (cachedWinPermissionResult?.isAdmin !== false) {
      args.push('--terminate_on_proc_exit');
    }
    let child;
    try {
      child = spawnFn(activeProviderState.executablePath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      activeProviderState = {
        ...activeProviderState,
        sessionActive: false,
        sessionPid: null,
        sessionError: err instanceof Error ? err.message : 'Failed to start PresentMon',
      };
      return false;
    }

    presentMonChild = child;
    let stderrAcc = '';

    child.stdout?.on('data', (chunk) => {
      if (presentMonChild !== child) return;
      presentMonStdoutBuf += chunk.toString('utf8');
      let nl;
      while ((nl = presentMonStdoutBuf.indexOf('\n')) >= 0) {
        const line = presentMonStdoutBuf.slice(0, nl);
        presentMonStdoutBuf = presentMonStdoutBuf.slice(nl + 1);
        handlePresentMonStdoutLine(line);
      }
    });

    child.stderr?.on('data', (chunk) => {
      if (stderrAcc.length < 4096) {
        stderrAcc += chunk.toString('utf8');
      }
      if (parsePresentMonPermissionError(stderrAcc)) {
        const sampleCb = presentMonSampleListener;
        const cleanDetail = extractPresentMonSessionError(stderrAcc);
        const permReason =
          'PresentMon ETW trace session requires Administrator privileges (Run as administrator) or "Performance Log Users" group membership.';
        stopPresentMonSession();
        activeProviderState = {
          ...activeProviderState,
          permissionState: 'permission_required',
          permissionReason: permReason,
          sessionError: cleanDetail || permReason,
        };
        if (typeof sampleCb === 'function') {
          sampleCb({
            available: false,
            state: 'permission_required',
            fps: null,
            frametimeMs: null,
            fpsAvg: null,
            fps1Low: null,
            source: 'presentmon',
            reason: permReason,
          });
        }
      }
    });

    child.once('exit', (code) => {
      if (presentMonChild !== child) return;
      const sampleCb = presentMonSampleListener;
      const endCb = presentMonEndListener;
      const permDenied = parsePresentMonPermissionError(stderrAcc);
      const cleanDetail = extractPresentMonSessionError(stderrAcc);
      const errMsg = permDenied
        ? cleanDetail || 'PresentMon ETW trace session requires Administrator or Performance Log Users privileges.'
        : code && code !== 0
        ? `PresentMon exited with code ${code}${cleanDetail ? `: ${cleanDetail}` : ''}`
        : null;
      if (permDenied) {
        activeProviderState.permissionState = 'permission_required';
        activeProviderState.permissionReason =
          'PresentMon ETW trace session requires Administrator privileges (Run as administrator) or "Performance Log Users" group membership.';
      }
      activeProviderState = {
        ...activeProviderState,
        sessionActive: false,
        sessionPid: null,
        sessionError: errMsg,
      };
      presentMonChild = null;
      presentMonTargetPid = null;
      presentMonLastSample = null;
      presentMonSampleListener = null;
      presentMonEndListener = null;
      if (presentMonEmitTimer) {
        clearInterval(presentMonEmitTimer);
        presentMonEmitTimer = null;
      }
      if (errMsg && sampleCb) {
        sampleCb({
          available: false,
          state: permDenied ? 'permission_required' : 'error',
          fps: null,
          frametimeMs: null,
          fpsAvg: null,
          fps1Low: null,
          source: 'presentmon',
          reason: errMsg,
        });
      }
      if (typeof endCb === 'function') {
        endCb({ code, error: errMsg, permissionDenied: permDenied });
      }
    });

    const emitMs = Math.max(500, Math.min(2000, Number(intervalMs) || 1000));
    presentMonEmitTimer = setInterval(() => {
      if (!pendingRingDirty || presentMonFrameRing.length === 0) return;
      pendingRingDirty = false;
      const stats = computeFpsStatsFromFrametimes(presentMonFrameRing);
      if (!stats.fps) return;
      presentMonLastSample = {
        available: true,
        state: 'live',
        fps: stats.fps,
        frametimeMs: stats.frametimeMs,
        fpsAvg: stats.fpsAvg,
        fpsMax: stats.fpsMax,
        fpsMin: stats.fpsMin,
        fps1Low: stats.fps1Low,
        fps01Low: stats.fps01Low,
        frametimes: stats.frametimes,
        source: 'presentmon_etw',
        reason: null,
      };
      if (typeof presentMonSampleListener === 'function') {
        presentMonSampleListener(presentMonLastSample);
      }
    }, emitMs);
    if (typeof presentMonEmitTimer.unref === 'function') presentMonEmitTimer.unref();

    activeProviderState = {
      ...activeProviderState,
      sessionActive: true,
      sessionPid: cleanPid,
      sessionError: null,
    };
    return true;
  }

  async function installProvider({ userConfirmed = false } = {}) {
    if (!userConfirmed) {
      return {
        ok: false,
        status: 'confirmation_required',
        consentInfo: activeProviderState.consentInfo,
        state: getState(),
      };
    }

    if (activeProviderState.installInProgress) {
      return { ok: false, status: 'busy', state: getState() };
    }

    if (platform === 'win32') {
      activeProviderState = {
        ...activeProviderState,
        installInProgress: true,
        lastInstallError: null,
      };
      try {
        if (!isAllowedHttpsProviderUrl(PRESENTMON_GITHUB_API_LATEST)) {
          throw new Error('Blocked untrusted telemetry provider URL');
        }
        const metaRes = await doFetch(PRESENTMON_GITHUB_API_LATEST, {
          redirect: 'follow',
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SecretArea-Desktop' },
        });
        if (metaRes?.url && !isAllowedHttpsProviderUrl(metaRes.url)) {
          throw new Error('Blocked untrusted redirect destination for PresentMon metadata.');
        }
        if (!metaRes || !metaRes.ok) {
          throw new Error(`Failed to fetch PresentMon release metadata (${metaRes?.status || 'network error'})`);
        }
        const releaseJson = await metaRes.json();
        const asset = selectPresentMonReleaseAsset(releaseJson);
        if (!asset || !isAllowedHttpsProviderUrl(asset.url)) {
          throw new Error('No verified standalone PresentMon executable found in official GitHub release.');
        }

        const binRes = await doFetch(asset.url, {
          redirect: 'follow',
          headers: { 'User-Agent': 'SecretArea-Desktop' },
        });
        if (binRes?.url && !isAllowedHttpsProviderUrl(binRes.url)) {
          throw new Error('Blocked untrusted redirect destination for PresentMon binary.');
        }
        if (!binRes || !binRes.ok) {
          throw new Error(`Failed to download PresentMon executable (${binRes?.status || 'network error'})`);
        }
        const announcedLength = Number(binRes.headers?.get?.('content-length') || 0);
        if (Number.isFinite(announcedLength) && announcedLength > MAX_PRESENTMON_BINARY_BYTES) {
          throw new Error('PresentMon download exceeded maximum allowed binary size.');
        }
        const buf = Buffer.from(await binRes.arrayBuffer());
        if (buf.length > MAX_PRESENTMON_BINARY_BYTES) {
          throw new Error('PresentMon download exceeded maximum allowed binary size.');
        }
        if (buf.length < 100 * 1024 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
          throw new Error('Downloaded file failed Windows PE executable integrity validation.');
        }
        if (asset.sha256) {
          const actualHash = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
          if (actualHash !== asset.sha256) {
            throw new Error(`SHA-256 verification failed for ${asset.name}. Expected ${asset.sha256}, got ${actualHash}.`);
          }
        }

        const toolsDir = getManagedToolsDir();
        await fsp.mkdir(toolsDir, { recursive: true });
        const targetExe = path.join(toolsDir, 'PresentMon.exe');
        const tmpExe = path.join(toolsDir, `PresentMon.exe.tmp-${Date.now()}`);
        await fsp.writeFile(tmpExe, buf);
        await fsp.rename(tmpExe, targetExe);

        await refreshDiscovery();
        activeProviderState = {
          ...activeProviderState,
          installInProgress: false,
          lastInstallError: null,
        };
        return {
          ok: true,
          status: 'installed',
          executablePath: targetExe,
          version: asset.version || activeProviderState.version,
          state: getState(),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'PresentMon installation failed';
        activeProviderState = {
          ...activeProviderState,
          installInProgress: false,
          lastInstallError: msg,
        };
        return { ok: false, status: 'error', error: msg, state: getState() };
      }
    }

    if (platform === 'linux') {
      activeProviderState = {
        ...activeProviderState,
        installInProgress: true,
        lastInstallError: null,
      };
      try {
        const hasPkexec = (await execFn('which', ['pkexec'], 1200)).ok;
        const hasApt = (await execFn('which', ['apt-get'], 1200)).ok;
        if (!hasPkexec || !hasApt) {
          throw new Error(
            'Automatic graphical install requires pkexec and apt-get. Install "mangohud" via your distribution package manager (e.g. sudo pacman -S mangohud / sudo dnf install mangohud).'
          );
        }
        const installRes = await execFn('pkexec', ['apt-get', 'install', '-y', 'mangohud'], 120000);
        if (!installRes.ok) {
          throw new Error(
            installRes.stderr || 'Package installation was cancelled or failed.'
          );
        }
        await refreshDiscovery();
        activeProviderState = {
          ...activeProviderState,
          installInProgress: false,
          lastInstallError: null,
        };
        return { ok: true, status: 'installed', state: getState() };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MangoHud installation failed';
        activeProviderState = {
          ...activeProviderState,
          installInProgress: false,
          lastInstallError: msg,
        };
        return { ok: false, status: 'error', error: msg, state: getState() };
      }
    }

    return {
      ok: false,
      status: 'unsupported',
      error: 'No optional FPS telemetry provider exists for macOS without private/privileged tooling.',
      state: getState(),
    };
  }

  async function configureMangoHudLogging({ userConfirmed = false } = {}) {
    if (platform !== 'linux') {
      return { ok: false, error: 'MangoHud configuration applies only on Linux', state: getState() };
    }
    const confDir = path.join(homeDir, '.config', 'MangoHud');
    const confPath = path.join(confDir, 'MangoHud.conf');
    const backupPath = `${confPath}.secretarea.bak`;
    const logDir = path.join(homeDir, '.local', 'share', 'MangoHud');
    if (!userConfirmed) {
      return {
        ok: false,
        status: 'confirmation_required',
        confPath,
        backupPath,
        logDir,
        keysUpdated: ['output_folder', 'log_interval', 'autostart_log'],
        vulkanLaunchCmd: 'MANGOHUD=1 %command%',
        openglLaunchCmd: 'mangohud %command%',
        flushNote:
          'MangoHud records only games launched with MangoHud enabled and writes CSV logs on Shift_L+F2 toggle or game exit.',
        state: getState(),
      };
    }
    try {
      await fsp.mkdir(confDir, { recursive: true });
      await fsp.mkdir(logDir, { recursive: true });
      let existing = '';
      if (fs.existsSync(confPath)) {
        existing = await fsp.readFile(confPath, 'utf8');
        await fsp.writeFile(backupPath, existing, 'utf8');
      }
      const lines = existing
        ? existing.split(/\r?\n/).filter((l) => !/^\s*(output_folder|log_interval)\s*=/.test(l))
        : [];
      lines.push(`output_folder=${logDir}`);
      lines.push('log_interval=500');
      if (!lines.some((l) => /^\s*autostart_log\s*=/.test(l))) {
        lines.push('autostart_log=1');
      }
      await fsp.writeFile(confPath, `${lines.filter((l, idx, arr) => idx === 0 || l !== '' || arr[idx - 1] !== '').join('\n')}\n`, 'utf8');
      await refreshDiscovery();
      return {
        ok: true,
        confPath,
        backupPath: existing ? backupPath : null,
        logDir,
        vulkanLaunchCmd: 'MANGOHUD=1 %command%',
        openglLaunchCmd: 'mangohud %command%',
        state: getState(),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to configure MangoHud logging',
        state: getState(),
      };
    }
  }

  async function relaunchElevated({ userConfirmed = false } = {}) {
    if (platform !== 'win32') {
      return {
        ok: false,
        error: 'Administrator relaunch applies only on Windows.',
        state: getState(),
      };
    }
    if (!userConfirmed) {
      return {
        ok: false,
        status: 'confirmation_required',
        state: getState(),
      };
    }

    const spec =
      typeof getRelaunchSpec === 'function'
        ? getRelaunchSpec()
        : { execPath: process.execPath, args: [] };
    const execPath = typeof spec?.execPath === 'string' && spec.execPath.trim() ? spec.execPath.trim() : process.execPath;
    const baseArgs = Array.isArray(spec?.args)
      ? spec.args.filter((a) => typeof a === 'string' && a.length > 0 && !a.startsWith('--wait-pid='))
      : [];
    const relaunchArgs = [...baseArgs, `--wait-pid=${process.pid}`];

    let lockReleased = false;
    try {
      if (typeof onReleaseSingleInstanceLock === 'function') {
        onReleaseSingleInstanceLock();
        lockReleased = true;
      }
      const psScript = [
        "$ErrorActionPreference = 'Stop'",
        '$exe = $env:SECRETAREA_RELAUNCH_EXE',
        '$argList = @()',
        'if ($env:SECRETAREA_RELAUNCH_ARGS_JSON) { $parsed = ConvertFrom-Json $env:SECRETAREA_RELAUNCH_ARGS_JSON; if ($parsed -is [System.Array]) { $argList = @($parsed) } elseif ($parsed) { $argList = @([string]$parsed) } }',
        'if ($argList.Count -gt 0) { Start-Process -FilePath $exe -ArgumentList $argList -Verb RunAs } else { Start-Process -FilePath $exe -Verb RunAs }',
      ].join('; ');

      const res = await execFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
        60000,
        {
          SECRETAREA_RELAUNCH_EXE: execPath,
          SECRETAREA_RELAUNCH_ARGS_JSON: JSON.stringify(relaunchArgs),
        }
      );

      if (!res.ok) {
        if (lockReleased && typeof onReclaimSingleInstanceLock === 'function') {
          onReclaimSingleInstanceLock();
        }
        return {
          ok: false,
          status: 'cancelled_or_failed',
          error:
            res.stderr ||
            'Administrator launch was cancelled at the Windows UAC prompt or failed to start.',
          state: getState(),
        };
      }

      if (typeof onRequestRelaunchExit === 'function') {
        onRequestRelaunchExit();
      }
      return {
        ok: true,
        status: 'relaunching',
        state: getState(),
      };
    } catch (err) {
      if (lockReleased && typeof onReclaimSingleInstanceLock === 'function') {
        onReclaimSingleInstanceLock();
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to relaunch as Administrator.',
        state: getState(),
      };
    }
  }

  async function grantPerfLogUsersAccess({ userConfirmed = false } = {}) {
    if (platform !== 'win32') {
      return {
        ok: false,
        error: 'Performance Log Users group configuration applies only on Windows.',
        state: getState(),
      };
    }
    if (!userConfirmed) {
      return {
        ok: false,
        status: 'confirmation_required',
        state: getState(),
      };
    }

    try {
      const whoamiRes = await execFn('whoami', [], 2000);
      const rawAccount =
        (whoamiRes.ok && whoamiRes.stdout ? whoamiRes.stdout.split(/\r?\n/)[0]?.trim() : '') ||
        os.userInfo().username ||
        env.USERNAME ||
        '';
      const cleanedAccount = rawAccount.replace(/[\r\n\0]/g, '').trim();
      if (!cleanedAccount || !/^[A-Za-z0-9._\\@ -]{1,128}$/.test(cleanedAccount)) {
        return {
          ok: false,
          error: 'Unable to determine a valid Windows user account.',
          state: getState(),
        };
      }

      const accountB64 = Buffer.from(cleanedAccount, 'utf8').toString('base64');
      const elevatedPs = [
        "$ErrorActionPreference = 'Stop'",
        `$target = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${accountB64}'))`,
        "$sid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-559')",
        "$groupName = $sid.Translate([System.Text.Principal.NTAccount]).Value.Split('\\')[-1]",
        'if (Get-Command Add-LocalGroupMember -ErrorAction SilentlyContinue) {',
        "  try { Add-LocalGroupMember -SID 'S-1-5-32-559' -Member $target -ErrorAction Stop } catch {",
        "    if ($_.Exception.Message -notmatch 'already a member|1378') { throw }",
        '  }',
        '} else {',
        '  & net.exe localgroup "$groupName" "$target" /add | Out-Null',
        '  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 2) { throw "net localgroup exited with code $LASTEXITCODE" }',
        '}',
      ].join('; ');
      const encodedElevatedCmd = Buffer.from(elevatedPs, 'utf16le').toString('base64');

      const launcherPs = [
        "$ErrorActionPreference = 'Stop'",
        "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand',$env:SECRETAREA_ENCODED_PS) -Verb RunAs -Wait -PassThru -WindowStyle Hidden",
        'if ($null -eq $p) { throw "Failed to launch elevated PowerShell." }',
        'exit $p.ExitCode',
      ].join('; ');

      const res = await execFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', launcherPs],
        60000,
        { SECRETAREA_ENCODED_PS: encodedElevatedCmd }
      );

      if (!res.ok) {
        return {
          ok: false,
          status: 'cancelled_or_failed',
          error:
            res.stderr ||
            'Adding your account to "Performance Log Users" was cancelled at the UAC prompt or failed.',
          state: await refreshDiscovery(),
        };
      }

      const freshState = await refreshDiscovery();
      const relogonRequired = freshState.permissionState === 'permission_required';
      return {
        ok: true,
        status: relogonRequired ? 'granted_relogon_required' : 'granted',
        relogonRequired,
        account: cleanedAccount,
        state: freshState,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update Performance Log Users membership.',
        state: getState(),
      };
    }
  }

  function getLatestPresentMonSample() {
    return presentMonLastSample;
  }

  function getState() {
    return { ...activeProviderState };
  }

  function shutdown() {
    stopPresentMonSession();
  }

  return {
    refreshDiscovery,
    installProvider,
    configureMangoHudLogging,
    relaunchElevated,
    grantPerfLogUsersAccess,
    startPresentMonSession,
    stopPresentMonSession,
    getLatestPresentMonSample,
    getState,
    shutdown,
  };
}

module.exports = {
  PRESENTMON_GITHUB_API_LATEST,
  PRESENTMON_OFFICIAL_RELEASES_URL,
  MANGOHUD_OFFICIAL_RELEASES_URL,
  isAllowedHttpsProviderUrl,
  parsePresentMonVersion,
  parseMangoHudVersion,
  parseMangoHudConfigOutputFolder,
  parseWindowsWhoamiGroups,
  extractPresentMonSessionError,
  parsePresentMonPermissionError,
  selectPresentMonReleaseAsset,
  buildProviderConsentInfo,
  createTelemetryProviderManager,
};
