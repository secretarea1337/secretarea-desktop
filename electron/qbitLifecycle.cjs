const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ALLOWED_EXECUTABLE_BASENAMES = new Set([
  'qbittorrent.exe',
  'qbittorrent',
  'qbittorrent-nox',
  'qbittorrent.app',
  'org.qbittorrent.qbittorrent',
]);

function isLoopbackHost(host) {
  const clean = String(host || '').trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === 'localhost' ||
    clean === '::1' ||
    clean === '[::1]'
  );
}

function normalizeVersionString(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const match = str.match(/(\d+(?:\.\d+){1,3})/);
  if (!match || !match[1]) return '';
  const parts = match[1].split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length > 3 && parts[parts.length - 1] === 0) {
    parts.pop();
  }
  return parts.join('.');
}

function validateQbitExecutablePath(exePath, platform = process.platform) {
  if (typeof exePath !== 'string' || !exePath.trim()) return '';
  if (/[\x00-\x1f\x7f]/.test(exePath)) return '';
  const cleaned = exePath.trim();
  const isWin = platform === 'win32';
  const pathImpl = isWin ? path.win32 : path.posix;
  const resolved = pathImpl.normalize(cleaned);
  const isAbs = pathImpl.isAbsolute(resolved);
  if (!isAbs) return '';
  const base = pathImpl.basename(resolved).toLowerCase();
  if (isWin && base !== 'qbittorrent.exe') return '';
  if (!isWin && !ALLOWED_EXECUTABLE_BASENAMES.has(base)) return '';
  return resolved;
}

function defaultExecFilePromise(cmd, args, options = {}, execFileFn = execFile) {
  return new Promise((resolve) => {
    try {
      execFileFn(
        cmd,
        args,
        {
          timeout: options.timeoutMs || 5000,
          windowsHide: true,
          maxBuffer: 2 * 1024 * 1024,
          env: options.env ? { ...(options.baseEnv || process.env), ...options.env } : options.baseEnv || process.env,
        },
        (err, stdout, stderr) => {
          resolve({
            ok: !err,
            code: err && typeof err.code === 'number' ? err.code : err ? -1 : 0,
            stdout: String(stdout || '').trim(),
            stderr: String(stderr || '').trim(),
            error: err || null,
          });
        }
      );
    } catch (err) {
      resolve({
        ok: false,
        code: -1,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err : new Error(String(err)),
      });
    }
  });
}

function parseQbitIniWebUi(iniContent) {
  const result = {
    configFound: false,
    webUiEnabled: false,
    address: '127.0.0.1',
    port: 8080,
    username: 'admin',
    isLoopbackOnly: true,
    localhostAuthDisabled: false,
    httpsEnabled: false,
    startMinimized: false,
    systrayEnabled: false,
    hasPasswordHash: false,
    hasLegalNoticeAccepted: false,
    legalNoticeExplicitlyRejected: false,
  };
  if (typeof iniContent !== 'string' || !iniContent.trim()) {
    return result;
  }
  result.configFound = true;
  const lines = iniContent.split(/\r?\n/);
  let explicitAddress = '';
  let currentSection = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.slice(1, -1).trim().toLowerCase();
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    const normKey = key.replace(/\//g, '\\').toLowerCase();

    if (currentSection === 'legalnotice' && normKey === 'accepted') {
      const lowered = val.toLowerCase();
      result.hasLegalNoticeAccepted = lowered === 'true';
      result.legalNoticeExplicitlyRejected = lowered === 'false';
      continue;
    }

    if (normKey === 'webui\\enabled') {
      result.webUiEnabled = val.toLowerCase() === 'true';
    } else if (normKey === 'webui\\address') {
      explicitAddress = val;
    } else if (normKey === 'webui\\port') {
      const p = parseInt(val, 10);
      if (Number.isFinite(p) && p > 0 && p <= 65535) {
        result.port = p;
      }
    } else if (normKey === 'webui\\username') {
      if (val) result.username = val;
    } else if (normKey === 'webui\\localhostauth') {
      // qBittorrent LocalHostAuth=false means localhost bypass is enabled
      result.localhostAuthDisabled = val.toLowerCase() === 'false';
    } else if (normKey === 'webui\\https\\enabled') {
      result.httpsEnabled = val.toLowerCase() === 'true';
    } else if (normKey === 'preferences\\general\\startminimized') {
      result.startMinimized = val.toLowerCase() === 'true';
    } else if (normKey === 'preferences\\general\\systray') {
      result.systrayEnabled = val.toLowerCase() === 'true';
    } else if (
      (normKey === 'webui\\password_pbkdf2' ||
        normKey === 'webui\\password_ha1' ||
        normKey === 'webui\\password') &&
      val.replace(/^"|"$/g, '').trim().length > 0
    ) {
      result.hasPasswordHash = true;
    }
  }

  if (explicitAddress) {
    result.address = explicitAddress;
    const lowerAddr = explicitAddress.toLowerCase();
    result.isLoopbackOnly =
      lowerAddr === '127.0.0.1' || lowerAddr === 'localhost' || lowerAddr === '::1';
  } else {
    // qBittorrent defaults WebUI\Address to "*" (all interfaces) unless bound explicitly
    result.address = '*';
    result.isLoopbackOnly = false;
  }

  return result;
}

function hasFlatpakQbitInstalledSync(deps = {}) {
  const platform = deps.platform || process.platform;
  if (platform !== 'linux') return false;
  const fsModule = deps.fsModule || fs;
  const homeDir = deps.homeDir || (deps.osModule || os).homedir();
  const posixOrHost = String(homeDir || '').startsWith('/') ? path.posix : path;
  const nativePaths = [
    '/usr/bin/qbittorrent',
    '/usr/local/bin/qbittorrent',
    '/usr/bin/qbittorrent-nox',
    '/usr/local/bin/qbittorrent-nox',
  ];
  const flatpakPaths = [
    '/var/lib/flatpak/exports/bin/org.qbittorrent.qBittorrent',
    posixOrHost.join(
      homeDir,
      '.local',
      'share',
      'flatpak',
      'exports',
      'bin',
      'org.qbittorrent.qBittorrent'
    ),
  ];
  try {
    const hasNative = nativePaths.some((p) => fsModule.existsSync(p));
    if (hasNative) return false;
    return flatpakPaths.some((p) => fsModule.existsSync(p));
  } catch {
    return false;
  }
}

function resolveQbitIniCandidates(deps = {}) {
  const platform = deps.platform || process.platform;
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || (deps.osModule || os).homedir();

  if (platform === 'win32') {
    const appData = env.APPDATA || path.win32.join(homeDir, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');
    return Array.from(
      new Set([
        path.win32.join(appData, 'qBittorrent', 'qBittorrent.ini'),
        path.win32.join(appData, 'qBittorrent', 'qBittorrent.conf'),
        path.win32.join(localAppData, 'qBittorrent', 'qBittorrent.ini'),
      ])
    );
  }

  const posixOrHost = String(homeDir || '').startsWith('/') ? path.posix : path;

  if (platform === 'darwin') {
    return [
      posixOrHost.join(homeDir, 'Library', 'Preferences', 'qBittorrent', 'qBittorrent.ini'),
      posixOrHost.join(homeDir, 'Library', 'Preferences', 'qBittorrent', 'qBittorrent.conf'),
      posixOrHost.join(homeDir, '.config', 'qBittorrent', 'qBittorrent.conf'),
    ];
  }

  const xdgConfig = env.XDG_CONFIG_HOME && String(env.XDG_CONFIG_HOME).trim()
    ? String(env.XDG_CONFIG_HOME).trim()
    : posixOrHost.join(homeDir, '.config');
  const xdgPathImpl = xdgConfig.startsWith('/') ? path.posix : path;

  const nativeCandidates = [
    xdgPathImpl.join(xdgConfig, 'qBittorrent', 'qBittorrent.conf'),
    posixOrHost.join(homeDir, '.config', 'qBittorrent', 'qBittorrent.conf'),
    posixOrHost.join(homeDir, '.config', 'qBittorrent', 'qBittorrent.ini'),
  ];
  const flatpakCandidates = [
    posixOrHost.join(
      homeDir,
      '.var',
      'app',
      'org.qbittorrent.qBittorrent',
      'config',
      'qBittorrent',
      'qBittorrent.conf'
    ),
    posixOrHost.join(
      homeDir,
      '.var',
      'app',
      'org.qbittorrent.qBittorrent',
      'config',
      'qBittorrent',
      'qBittorrent.ini'
    ),
  ];

  const preferFlatpak =
    typeof deps.preferFlatpak === 'boolean'
      ? deps.preferFlatpak
      : deps.fsModule
      ? hasFlatpakQbitInstalledSync(deps)
      : false;

  const ordered = preferFlatpak
    ? [...flatpakCandidates, ...nativeCandidates]
    : [...nativeCandidates, ...flatpakCandidates];
  return Array.from(new Set(ordered));
}

function inspectQbitWebUiConfig(deps = {}) {
  const fsModule = deps.fsModule || fs;
  const candidates = resolveQbitIniCandidates(deps);
  let iniPath = candidates[0] || null;
  for (const cand of candidates) {
    try {
      if (cand && fsModule.existsSync(cand)) {
        iniPath = cand;
        break;
      }
    } catch {
      // ignore access errors
    }
  }

  if (!iniPath || !fsModule.existsSync(iniPath)) {
    return {
      iniPath,
      configFound: false,
      webUiEnabled: false,
      address: '127.0.0.1',
      port: 8080,
      username: 'admin',
      isLoopbackOnly: true,
      localhostAuthDisabled: false,
      httpsEnabled: false,
      startMinimized: false,
      systrayEnabled: false,
      hasPasswordHash: false,
      hasLegalNoticeAccepted: false,
      legalNoticeExplicitlyRejected: false,
    };
  }

  try {
    const content = fsModule.readFileSync(iniPath, 'utf8');
    return {
      iniPath,
      ...parseQbitIniWebUi(content),
    };
  } catch (err) {
    return {
      iniPath,
      configFound: false,
      readError: err?.code || (err instanceof Error ? err.message : String(err || 'Read failed')),
      webUiEnabled: false,
      address: '127.0.0.1',
      port: 8080,
      username: 'admin',
      isLoopbackOnly: true,
      localhostAuthDisabled: false,
      httpsEnabled: false,
      startMinimized: false,
      systrayEnabled: false,
      hasPasswordHash: false,
      hasLegalNoticeAccepted: false,
      legalNoticeExplicitlyRejected: false,
    };
  }
}

function enableQbitWebUiInConfig(options = {}, deps = {}) {
  const platform = deps.platform || process.platform;
  const fsModule = deps.fsModule || fs;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const candidates = resolveQbitIniCandidates(deps);
  if (!candidates || candidates.length === 0) {
    return { ok: false, error: 'Could not resolve qBittorrent configuration path.' };
  }

  let iniPath = candidates[0];
  let existed = false;
  for (const cand of candidates) {
    try {
      if (cand && fsModule.existsSync(cand)) {
        iniPath = cand;
        existed = true;
        break;
      }
    } catch {
      // ignore access errors
    }
  }

  if (
    platform === 'win32' &&
    !existed &&
    !(deps.env && deps.env.APPDATA) &&
    !process.env.APPDATA &&
    !/^[A-Za-z]:[\\/]/.test(String(iniPath || ''))
  ) {
    return {
      ok: false,
      iniPath,
      error: 'Skipping unconfigured Windows AppData INI creation without explicit APPDATA.',
    };
  }

  try {
    if (existed && typeof fsModule.lstatSync === 'function') {
      const st = fsModule.lstatSync(iniPath);
      if (st && typeof st.isSymbolicLink === 'function' && st.isSymbolicLink()) {
        return {
          ok: false,
          error: 'Security policy: Refusing to modify a symbolic link qBittorrent config file.',
        };
      }
    }

    let existingContent = '';
    if (existed) {
      existingContent = fsModule.readFileSync(iniPath, 'utf8');
    }

    const parsed = parseQbitIniWebUi(existingContent);
    const requestedPort = Number(options.port);
    const targetPort =
      options.overridePort && Number.isFinite(requestedPort) && requestedPort > 0 && requestedPort <= 65535
        ? Math.round(requestedPort)
        : parsed.configFound && parsed.port > 0 && parsed.port <= 65535
        ? parsed.port
        : Number.isFinite(requestedPort) && requestedPort > 0 && requestedPort <= 65535
        ? Math.round(requestedPort)
        : 8080;

    const requestedAddress = typeof options.address === 'string' ? options.address.trim() : '';
    const targetAddress =
      requestedAddress && isLoopbackHost(requestedAddress)
        ? requestedAddress
        : parsed.configFound && parsed.isLoopbackOnly && isLoopbackHost(parsed.address)
        ? parsed.address
        : '127.0.0.1';

    const shouldDisableLocalhostAuth =
      !parsed.hasPasswordHash && !Boolean(options.hasSavedPassword);

    const eol = existingContent.includes('\r\n')
      ? '\r\n'
      : platform === 'win32'
      ? '\r\n'
      : '\n';
    const sep =
      existingContent.includes('WebUI/') && !existingContent.includes('WebUI\\')
        ? '/'
        : '\\';

    const desiredEntries = [
      { normKey: 'webui\\enabled', key: `WebUI${sep}Enabled`, value: 'true' },
      { normKey: 'webui\\address', key: `WebUI${sep}Address`, value: targetAddress },
      { normKey: 'webui\\port', key: `WebUI${sep}Port`, value: String(targetPort) },
      { normKey: 'webui\\https\\enabled', key: `WebUI${sep}HTTPS${sep}Enabled`, value: 'false' },
    ];
    if (shouldDisableLocalhostAuth) {
      desiredEntries.push({
        normKey: 'webui\\localhostauth',
        key: `WebUI${sep}LocalHostAuth`,
        value: 'false',
      });
    }

    const lines = existingContent ? existingContent.split(/\r?\n/) : [];
    const seenKeys = new Set();
    let inPreferences = false;
    let inLegalNotice = false;
    let prefSectionStart = -1;
    let prefSectionEnd = -1;
    let legalSectionStart = -1;
    let legalSectionEnd = -1;
    let seenLegalAccepted = false;

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        if (inPreferences && prefSectionEnd === -1) {
          prefSectionEnd = i;
        }
        if (inLegalNotice && legalSectionEnd === -1) {
          legalSectionEnd = i;
        }
        const sectionLower = trimmed.toLowerCase();
        inPreferences = sectionLower === '[preferences]';
        inLegalNotice = sectionLower === '[legalnotice]';
        if (inPreferences && prefSectionStart === -1) {
          prefSectionStart = i;
        }
        if (inLegalNotice && legalSectionStart === -1) {
          legalSectionStart = i;
        }
        continue;
      }
      if ((!inPreferences && !inLegalNotice) || !trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
        continue;
      }
      const eqIdx = lines[i].indexOf('=');
      if (eqIdx === -1) continue;
      const rawKey = lines[i].slice(0, eqIdx).trim();
      const normKey = rawKey.replace(/\//g, '\\').toLowerCase();
      if (inLegalNotice && normKey === 'accepted') {
        lines[i] = `${rawKey}=true`;
        seenLegalAccepted = true;
        continue;
      }
      if (!inPreferences) continue;
      const match = desiredEntries.find((entry) => entry.normKey === normKey);
      if (match) {
        lines[i] = `${rawKey}=${match.value}`;
        seenKeys.add(match.normKey);
      }
    }

    const missingLines = desiredEntries
      .filter((entry) => !seenKeys.has(entry.normKey))
      .map((entry) => `${entry.key}=${entry.value}`);

    if (missingLines.length > 0) {
      if (prefSectionStart === -1) {
        if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
          lines.push('');
        }
        lines.push('[Preferences]', ...missingLines);
      } else {
        let insertAt = prefSectionEnd === -1 ? lines.length : prefSectionEnd;
        while (insertAt > prefSectionStart + 1 && lines[insertAt - 1].trim() === '') {
          insertAt -= 1;
        }
        lines.splice(insertAt, 0, ...missingLines);
        if (legalSectionStart > insertAt) {
          legalSectionStart += missingLines.length;
        }
        if (legalSectionEnd > insertAt) {
          legalSectionEnd += missingLines.length;
        }
      }
    }

    if (!seenLegalAccepted) {
      if (legalSectionStart === -1) {
        if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
          lines.push('');
        }
        lines.push('[LegalNotice]', 'Accepted=true');
      } else {
        let insertLegalAt = legalSectionEnd === -1 ? lines.length : legalSectionEnd;
        while (insertLegalAt > legalSectionStart + 1 && lines[insertLegalAt - 1].trim() === '') {
          insertLegalAt -= 1;
        }
        lines.splice(insertLegalAt, 0, 'Accepted=true');
      }
    }

    let nextContent = lines.join(eol);
    if (!nextContent.endsWith(eol)) {
      nextContent += eol;
    }

    const parentDir = pathImpl.dirname(iniPath);
    if (parentDir && typeof fsModule.mkdirSync === 'function') {
      fsModule.mkdirSync(parentDir, { recursive: true });
    }
    fsModule.writeFileSync(iniPath, nextContent, 'utf8');

    return {
      ok: true,
      iniPath,
      port: targetPort,
      address: targetAddress,
      localhostAuthDisabled: shouldDisableLocalhostAuth || parsed.localhostAuthDisabled,
      createdNew: !existed,
    };
  } catch (err) {
    return {
      ok: false,
      iniPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function detectQbitProcessStatus(deps = {}) {
  const platform = deps.platform || process.platform;
  const execPromise =
    deps.execFilePromise ||
    ((cmd, args, opts) => defaultExecFilePromise(cmd, args, opts, deps.execFileFn || execFile));

  const processes = [];

  if (platform === 'win32') {
    const res = await execPromise(
      'tasklist.exe',
      ['/FI', 'IMAGENAME eq qbittorrent.exe', '/FO', 'CSV', '/NH'],
      { timeoutMs: 4500 }
    );
    if (res.ok && res.stdout) {
      for (const rawLine of res.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || !line.toLowerCase().includes('qbittorrent.exe')) continue;
        const pidMatch = line.match(/^"[^"]*qbittorrent\.exe"\s*,\s*"(\d+)"/i);
        const pid = pidMatch ? parseInt(pidMatch[1], 10) : null;
        processes.push({
          name: 'qbittorrent.exe',
          pid: Number.isFinite(pid) ? pid : null,
          kind: 'gui',
        });
      }
    }
    return {
      running: processes.length > 0,
      processName: processes[0]?.name || null,
      viaSystemdUser: false,
      processes,
    };
  }

  if (platform === 'darwin') {
    const [guiRes, noxRes] = await Promise.all([
      execPromise('pgrep', ['-ix', 'qbittorrent'], { timeoutMs: 2500 }),
      execPromise('pgrep', ['-x', 'qbittorrent-nox'], { timeoutMs: 2500 }),
    ]);
    if (guiRes.ok && guiRes.stdout) {
      for (const line of guiRes.stdout.split(/\r?\n/)) {
        const pid = parseInt(line.trim(), 10);
        if (Number.isFinite(pid)) {
          processes.push({ name: 'qbittorrent', pid, kind: 'gui' });
        }
      }
    }
    if (noxRes.ok && noxRes.stdout) {
      for (const line of noxRes.stdout.split(/\r?\n/)) {
        const pid = parseInt(line.trim(), 10);
        if (Number.isFinite(pid)) {
          processes.push({ name: 'qbittorrent-nox', pid, kind: 'nox' });
        }
      }
    }
    return {
      running: processes.length > 0,
      processName: processes[0]?.name || null,
      viaSystemdUser: false,
      processes,
    };
  }

  // Linux: detect qbittorrent, qbittorrent-nox, Flatpak, or user systemd unit
  const [guiRes, noxRes] = await Promise.all([
    execPromise('pgrep', ['-x', 'qbittorrent'], { timeoutMs: 2500 }),
    execPromise('pgrep', ['-x', 'qbittorrent-nox'], { timeoutMs: 2500 }),
  ]);

  if (guiRes.ok && guiRes.stdout) {
    for (const line of guiRes.stdout.split(/\r?\n/)) {
      const pid = parseInt(line.trim(), 10);
      if (Number.isFinite(pid)) {
        processes.push({ name: 'qbittorrent', pid, kind: 'gui' });
      }
    }
  }
  if (noxRes.ok && noxRes.stdout) {
    for (const line of noxRes.stdout.split(/\r?\n/)) {
      const pid = parseInt(line.trim(), 10);
      if (Number.isFinite(pid)) {
        processes.push({ name: 'qbittorrent-nox', pid, kind: 'nox' });
      }
    }
  }

  if (processes.length === 0) {
    const sysRes = await execPromise(
      'systemctl',
      ['--user', 'is-active', 'qbittorrent-nox'],
      { timeoutMs: 2000 }
    );
    if (sysRes.ok && String(sysRes.stdout || '').trim().toLowerCase() === 'active') {
      processes.push({ name: 'qbittorrent-nox', pid: null, kind: 'systemd' });
    }
  }

  if (processes.length === 0) {
    const flatpakPsRes = await execPromise(
      'flatpak',
      ['ps', '--columns=application,pid'],
      { timeoutMs: 2000 }
    );
    if (flatpakPsRes.ok && flatpakPsRes.stdout) {
      for (const rawLine of flatpakPsRes.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.toLowerCase().includes('org.qbittorrent.qbittorrent')) continue;
        const pidMatch = line.match(/(\d+)\s*$/);
        const pid = pidMatch ? parseInt(pidMatch[1], 10) : null;
        processes.push({
          name: 'org.qbittorrent.qBittorrent',
          pid: Number.isFinite(pid) ? pid : null,
          kind: 'flatpak',
        });
      }
    }
  }

  return {
    running: processes.length > 0,
    processName: processes[0]?.name || null,
    viaSystemdUser: processes.some((p) => p.kind === 'systemd'),
    viaFlatpak: processes.some((p) => p.kind === 'flatpak'),
    processes,
  };
}

async function detectInstalledQbitPaths(deps = {}) {
  const platform = deps.platform || process.platform;
  const fsModule = deps.fsModule || fs;
  const env = deps.env || process.env;
  const homeDir = deps.homeDir || (deps.osModule || os).homedir();
  const execPromise =
    deps.execFilePromise ||
    ((cmd, args, opts) => defaultExecFilePromise(cmd, args, opts, deps.execFileFn || execFile));

  const includeVersion = deps.includeVersion !== false;

  if (platform === 'win32') {
    let executablePath = null;
    let registryVersion = null;

    const localAppData = env.LOCALAPPDATA || '';
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const programW6432 = env.ProgramW6432 || '';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const standardWinPaths = Array.from(
      new Set(
        [
          path.win32.join(programFiles, 'qBittorrent', 'qbittorrent.exe'),
          programW6432 ? path.win32.join(programW6432, 'qBittorrent', 'qbittorrent.exe') : '',
          'C:\\Program Files\\qBittorrent\\qbittorrent.exe',
          path.win32.join(programFilesX86, 'qBittorrent', 'qbittorrent.exe'),
          'C:\\Program Files (x86)\\qBittorrent\\qbittorrent.exe',
          localAppData ? path.win32.join(localAppData, 'Programs', 'qBittorrent', 'qbittorrent.exe') : '',
        ].filter(Boolean)
      )
    );

    for (const cand of standardWinPaths) {
      if (fsModule.existsSync(cand)) {
        executablePath = cand;
        break;
      }
    }

    if (!executablePath) {
      const psDetectScript = [
        '$ErrorActionPreference = "SilentlyContinue";',
        '$roots = @(',
        '  "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
        '  "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",',
        '  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*"',
        ');',
        '$entry = Get-ItemProperty $roots | Where-Object { $_.DisplayName -like "*qBittorrent*" } | Select-Object -First 1 DisplayVersion, InstallLocation, UninstallString;',
        '$qbitReg = Get-ItemProperty "HKLM:\\SOFTWARE\\qBittorrent" | Select-Object -First 1 "(default)", InstallLocation;',
        '$magnetCmd = (Get-ItemProperty "HKCU:\\Software\\Classes\\magnet\\shell\\open\\command")."(default)";',
        '$classCmd = (Get-ItemProperty "HKLM:\\SOFTWARE\\Classes\\qBittorrent\\shell\\open\\command")."(default)";',
        '@{ entry = $entry; qbitReg = $qbitReg; magnetCmd = $magnetCmd; classCmd = $classCmd } | ConvertTo-Json -Depth 4 -Compress',
      ].join(' ');

      const regRes = await execPromise(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psDetectScript],
        { timeoutMs: 7000 }
      );

      if (regRes.ok && regRes.stdout) {
        try {
          const parsed = JSON.parse(regRes.stdout);
          if (parsed?.entry?.DisplayVersion) {
            registryVersion = normalizeVersionString(parsed.entry.DisplayVersion) || null;
          }
          const rawCandidates = [];
          if (parsed?.entry?.InstallLocation) {
            rawCandidates.push(path.win32.join(String(parsed.entry.InstallLocation), 'qbittorrent.exe'));
          }
          if (parsed?.qbitReg?.InstallLocation) {
            rawCandidates.push(path.win32.join(String(parsed.qbitReg.InstallLocation), 'qbittorrent.exe'));
          }
          for (const cmdVal of [parsed?.magnetCmd, parsed?.classCmd, parsed?.entry?.UninstallString]) {
            const str = String(cmdVal || '');
            const exeMatch =
              str.match(/"([^"]*qbittorrent\.exe)"/i) ||
              str.match(/([A-Za-z]:\\[^\r\n"]*qbittorrent\.exe)/i);
            if (exeMatch && exeMatch[1]) {
              rawCandidates.push(exeMatch[1]);
            } else if (str.toLowerCase().includes('qbittorrent') && str.toLowerCase().includes('uninst.exe')) {
              const uninstMatch =
                str.match(/"([^"]*uninst\.exe)"/i) || str.match(/([A-Za-z]:\\[^\r\n"]*uninst\.exe)/i);
              if (uninstMatch && uninstMatch[1]) {
                rawCandidates.push(path.win32.join(path.win32.dirname(uninstMatch[1]), 'qbittorrent.exe'));
              }
            }
          }
          for (const cand of rawCandidates) {
            if (cand && fsModule.existsSync(cand)) {
              executablePath = cand;
              break;
            }
          }
        } catch {
          // continue safely
        }
      }
    }

    let exeVersion = null;
    if (includeVersion && executablePath && fsModule.existsSync(executablePath)) {
      const verRes = await execPromise(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          '$v = (Get-Item -LiteralPath $env:QBIT_EXE_PATH).VersionInfo; @{ ProductVersion = $v.ProductVersion; FileVersion = $v.FileVersion } | ConvertTo-Json -Compress',
        ],
        { timeoutMs: 6000, env: { QBIT_EXE_PATH: executablePath } }
      );
      if (verRes.ok && verRes.stdout) {
        try {
          const parsedVer = JSON.parse(verRes.stdout);
          exeVersion =
            normalizeVersionString(parsedVer?.ProductVersion) ||
            normalizeVersionString(parsedVer?.FileVersion) ||
            null;
        } catch {
          // ignore
        }
      }
    }

    return {
      installed: Boolean(executablePath || registryVersion),
      executablePath,
      noxExecutablePath: null,
      installedVersion: exeVersion || registryVersion || null,
    };
  }

  const posixOrHost = String(homeDir || '').startsWith('/') ? path.posix : path;

  if (platform === 'darwin') {
    const bundleCandidates = [
      '/Applications/qBittorrent.app',
      posixOrHost.join(homeDir, 'Applications', 'qBittorrent.app'),
      '/Applications/qbittorrent.app',
    ];
    const cliCandidates = [
      '/opt/homebrew/bin/qbittorrent',
      '/opt/homebrew/bin/qbittorrent-nox',
      '/usr/local/bin/qbittorrent',
      '/usr/local/bin/qbittorrent-nox',
    ];
    let executablePath = null;
    let noxExecutablePath = null;

    for (const cand of bundleCandidates) {
      if (fsModule.existsSync(cand)) {
        executablePath = cand;
        break;
      }
    }
    for (const cand of cliCandidates) {
      if (fsModule.existsSync(cand)) {
        if (cand.endsWith('-nox') && !noxExecutablePath) {
          noxExecutablePath = cand;
        }
        if (!executablePath) {
          executablePath = cand;
        }
      }
    }

    if (!executablePath) {
      const whichRes = await execPromise('which', ['qbittorrent'], { timeoutMs: 2000 });
      if (whichRes.ok && whichRes.stdout && fsModule.existsSync(whichRes.stdout.split(/\r?\n/)[0])) {
        executablePath = whichRes.stdout.split(/\r?\n/)[0];
      }
    }

    let installedVersion = null;
    if (executablePath) {
      if (executablePath.toLowerCase().endsWith('.app')) {
        const plistPath = path.posix.join(executablePath, 'Contents', 'Info.plist');
        if (fsModule.existsSync(plistPath)) {
          const plistOut = await execPromise(
            'plutil',
            ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plistPath],
            { timeoutMs: 2500 }
          );
          if (plistOut.ok && plistOut.stdout) {
            installedVersion = normalizeVersionString(plistOut.stdout) || null;
          }
        }
      } else {
        const out = await execPromise(executablePath, ['--version'], { timeoutMs: 2500 });
        if (out.ok && out.stdout) {
          installedVersion = normalizeVersionString(out.stdout) || null;
        }
      }
    }

    return {
      installed: Boolean(executablePath || noxExecutablePath),
      executablePath: executablePath || noxExecutablePath,
      noxExecutablePath,
      installedVersion,
    };
  }

  // Linux: check standard binaries, qbittorrent-nox, PATH via which, and Flatpak
  const guiCandidates = [
    '/usr/bin/qbittorrent',
    '/usr/local/bin/qbittorrent',
    '/var/lib/flatpak/exports/bin/org.qbittorrent.qBittorrent',
    posixOrHost.join(homeDir, '.local', 'share', 'flatpak', 'exports', 'bin', 'org.qbittorrent.qBittorrent'),
  ];
  const noxCandidates = [
    '/usr/bin/qbittorrent-nox',
    '/usr/local/bin/qbittorrent-nox',
  ];

  let guiPath = guiCandidates.find((p) => fsModule.existsSync(p)) || null;
  let noxPath = noxCandidates.find((p) => fsModule.existsSync(p)) || null;

  if (!guiPath) {
    const whichGui = await execPromise('which', ['qbittorrent'], { timeoutMs: 2000 });
    const cand = whichGui.ok ? whichGui.stdout.split(/\r?\n/)[0].trim() : '';
    if (cand && fsModule.existsSync(cand)) guiPath = cand;
  }
  if (!noxPath) {
    const whichNox = await execPromise('which', ['qbittorrent-nox'], { timeoutMs: 2000 });
    const cand = whichNox.ok ? whichNox.stdout.split(/\r?\n/)[0].trim() : '';
    if (cand && fsModule.existsSync(cand)) noxPath = cand;
  }

  // Prefer GUI unless headless (no DISPLAY/WAYLAND_DISPLAY) or only qbittorrent-nox is installed
  const hasDisplay = Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  const preferredPath = (!hasDisplay && noxPath) ? noxPath : (guiPath || noxPath);

  const isFlatpak = Boolean(preferredPath && preferredPath.toLowerCase().includes('flatpak'));
  let installedVersion = null;
  const verTarget = preferredPath || noxPath || guiPath;
  if (verTarget) {
    if (isFlatpak) {
      const fpInfo = await execPromise(
        'flatpak',
        ['info', 'org.qbittorrent.qBittorrent'],
        { timeoutMs: 2500 }
      );
      if (fpInfo.ok && fpInfo.stdout) {
        const verLine = fpInfo.stdout.match(/^\s*Version\s*:\s*(.+)$/im);
        if (verLine && verLine[1]) {
          installedVersion = normalizeVersionString(verLine[1]) || null;
        }
      }
      if (!installedVersion) {
        const out = await execPromise(verTarget, ['--version'], { timeoutMs: 2500 });
        if (out.ok && out.stdout) {
          installedVersion = normalizeVersionString(out.stdout) || null;
        }
      }
    } else {
      const out = await execPromise(verTarget, ['--version'], { timeoutMs: 2500 });
      if (out.ok && out.stdout) {
        installedVersion = normalizeVersionString(out.stdout) || null;
      }
    }
  }

  return {
    installed: Boolean(preferredPath),
    executablePath: preferredPath,
    noxExecutablePath: noxPath,
    installedVersion,
    isFlatpak,
  };
}

function selectPreferredLaunchTarget(installInfo, deps = {}) {
  const platform = deps.platform || process.platform;
  const env = deps.env || process.env;
  const preferBackground = Boolean(deps.minimized);

  if (platform === 'linux') {
    const hasDisplay = Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
    // On headless Linux, or when qbittorrent-nox is installed alongside minimized preference and no GUI is strictly needed:
    if (!hasDisplay && installInfo.noxExecutablePath) {
      return installInfo.noxExecutablePath;
    }
    if (preferBackground && installInfo.noxExecutablePath && !installInfo.executablePath) {
      return installInfo.noxExecutablePath;
    }
  }

  return installInfo.executablePath || installInfo.noxExecutablePath || null;
}

async function launchQbitProcess(options = {}, deps = {}) {
  const platform = deps.platform || process.platform;
  const fsModule = deps.fsModule || fs;
  const env = deps.env || process.env;
  const spawnFn = deps.spawnFn || spawn;
  const execPromise =
    deps.execFilePromise ||
    ((cmd, args, opts) => defaultExecFilePromise(cmd, args, opts, deps.execFileFn || execFile));
  const shellModule = deps.shellModule || null;
  const minimized = options.minimized !== false;

  // 1. Pre-launch duplicate check
  const runningBefore = await detectQbitProcessStatus({ platform, execFilePromise: execPromise });
  if (runningBefore.running) {
    return {
      ok: true,
      launched: false,
      alreadyRunning: true,
      executablePath: options.executablePath || null,
      processName: runningBefore.processName,
      pid: runningBefore.processes[0]?.pid ?? null,
    };
  }

  const rawExe = options.executablePath;
  const safeExe = validateQbitExecutablePath(rawExe, platform);
  if (!safeExe || !fsModule.existsSync(safeExe)) {
    const targetOsLabel =
      platform === 'darwin' ? 'this Mac' : platform === 'linux' ? 'this Linux system' : 'this PC';
    return {
      ok: false,
      launched: false,
      alreadyRunning: false,
      executablePath: null,
      error: `qBittorrent executable was not found on ${targetOsLabel}.`,
    };
  }

  // 2. Platform-specific launch
  if (platform === 'win32') {
    if (minimized) {
      const psCmd =
        '$p = Start-Process -FilePath $env:QBIT_EXE_PATH -WindowStyle Minimized -PassThru; if ($p) { $p.Id }';
      const psRes = await execPromise(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
        { timeoutMs: 12000, env: { QBIT_EXE_PATH: safeExe }, baseEnv: env }
      );
      if (psRes.ok) {
        const pidNum = parseInt(psRes.stdout, 10);
        if (Number.isFinite(pidNum) && pidNum > 0) {
          return {
            ok: true,
            launched: true,
            alreadyRunning: false,
            minimized: true,
            executablePath: safeExe,
            processName: 'qbittorrent.exe',
            pid: pidNum,
          };
        }
      }
      // If PowerShell timed out or returned empty stdout, verify whether qBittorrent actually started before fallback spawn
      const runningAfterPs = await detectQbitProcessStatus({ platform, execFilePromise: execPromise });
      if (runningAfterPs.running) {
        return {
          ok: true,
          launched: true,
          alreadyRunning: false,
          minimized: true,
          executablePath: safeExe,
          processName: runningAfterPs.processName || 'qbittorrent.exe',
          pid: runningAfterPs.processes[0]?.pid ?? null,
        };
      }
    }

    try {
      const child = spawnFn(safeExe, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: minimized,
        shell: false,
      });
      if (child && typeof child.unref === 'function') {
        child.unref();
      }
      return {
        ok: true,
        launched: true,
        alreadyRunning: false,
        minimized,
        executablePath: safeExe,
        processName: 'qbittorrent.exe',
        pid: child?.pid ?? null,
      };
    } catch (err) {
      if (shellModule && typeof shellModule.openPath === 'function') {
        const errMsg = await shellModule.openPath(safeExe);
        if (!errMsg) {
          return {
            ok: true,
            launched: true,
            alreadyRunning: false,
            minimized: false,
            executablePath: safeExe,
            processName: 'qbittorrent.exe',
            pid: null,
          };
        }
        return { ok: false, launched: false, alreadyRunning: false, error: errMsg };
      }
      return {
        ok: false,
        launched: false,
        alreadyRunning: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (platform === 'darwin') {
    const appBundleMatch = safeExe.match(/^(.*\.app)(?:\/Contents\/MacOS\/[^/]+)?$/i);
    const appBundlePath = appBundleMatch ? appBundleMatch[1] : null;
    if (appBundlePath) {
      const args = minimized ? ['-g', '-j', '-a', appBundlePath] : ['-a', appBundlePath];
      let openRes = await execPromise('open', args, { timeoutMs: 5000, baseEnv: env });
      if (!openRes.ok && minimized) {
        openRes = await execPromise('open', ['-g', '-a', appBundlePath], { timeoutMs: 5000, baseEnv: env });
      }
      if (!openRes.ok && shellModule && typeof shellModule.openPath === 'function') {
        const shellErr = await shellModule.openPath(appBundlePath);
        if (!shellErr) openRes = { ok: true, stdout: '', stderr: '' };
      }
      if (openRes.ok) {
        return {
          ok: true,
          launched: true,
          alreadyRunning: false,
          minimized,
          executablePath: safeExe,
          processName: 'qbittorrent',
          pid: null,
        };
      }
      return {
        ok: false,
        launched: false,
        alreadyRunning: false,
        error: openRes.stderr || 'Failed to launch qBittorrent.app',
      };
    }
  }

  // Linux & macOS CLI / Homebrew / qbittorrent-nox
  try {
    const child = spawnFn(safeExe, [], {
      detached: true,
      stdio: 'ignore',
      env,
      shell: false,
    });
    if (child && typeof child.unref === 'function') {
      child.unref();
    }
    return {
      ok: true,
      launched: true,
      alreadyRunning: false,
      minimized,
      executablePath: safeExe,
      processName: path.posix.basename(safeExe),
      pid: child?.pid ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      launched: false,
      alreadyRunning: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function stopQbitProcessGracefully(deps = {}) {
  const platform = deps.platform || process.platform;
  const execPromise =
    deps.execFilePromise ||
    ((cmd, args, opts) => defaultExecFilePromise(cmd, args, opts, deps.execFileFn || execFile));
  const timeoutMs = Number.isFinite(Number(deps.timeoutMs)) ? Number(deps.timeoutMs) : 5000;
  const forceOnTimeout = deps.forceOnTimeout !== false;

  const before = await detectQbitProcessStatus({ platform, execFilePromise: execPromise });
  if (!before.running) {
    return { ok: true, stopped: true, wasRunning: false };
  }

  if (platform === 'win32') {
    await execPromise('taskkill.exe', ['/IM', 'qbittorrent.exe'], { timeoutMs: 4000 });
  } else if (platform === 'darwin') {
    await Promise.all([
      execPromise('pkill', ['-TERM', '-ix', 'qbittorrent'], { timeoutMs: 3000 }),
      execPromise('pkill', ['-TERM', '-x', 'qbittorrent-nox'], { timeoutMs: 3000 }),
    ]);
  } else {
    if (before.viaSystemdUser) {
      await execPromise('systemctl', ['--user', 'stop', 'qbittorrent-nox'], { timeoutMs: 4000 });
    } else if (before.viaFlatpak) {
      await execPromise('flatpak', ['kill', 'org.qbittorrent.qBittorrent'], { timeoutMs: 4000 });
    } else {
      await Promise.all([
        execPromise('pkill', ['-TERM', '-x', 'qbittorrent'], { timeoutMs: 3000 }),
        execPromise('pkill', ['-TERM', '-x', 'qbittorrent-nox'], { timeoutMs: 3000 }),
      ]);
    }
  }

  const gracefulBudgetMs = forceOnTimeout ? Math.min(2200, Math.max(400, timeoutMs)) : Math.max(500, timeoutMs);
  const gracefulDeadline = Date.now() + gracefulBudgetMs;
  while (Date.now() < gracefulDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const check = await detectQbitProcessStatus({ platform, execFilePromise: execPromise });
    if (!check.running) {
      return { ok: true, stopped: true, wasRunning: true, forced: false };
    }
  }

  if (forceOnTimeout) {
    if (platform === 'win32') {
      await execPromise('taskkill.exe', ['/F', '/T', '/IM', 'qbittorrent.exe'], { timeoutMs: 4000 });
    } else if (platform === 'darwin') {
      await Promise.all([
        execPromise('pkill', ['-KILL', '-ix', 'qbittorrent'], { timeoutMs: 3000 }),
        execPromise('pkill', ['-KILL', '-x', 'qbittorrent-nox'], { timeoutMs: 3000 }),
      ]);
    } else if (before.viaFlatpak) {
      await execPromise('flatpak', ['kill', 'org.qbittorrent.qBittorrent'], { timeoutMs: 4000 });
    } else {
      await Promise.all([
        execPromise('pkill', ['-KILL', '-x', 'qbittorrent'], { timeoutMs: 3000 }),
        execPromise('pkill', ['-KILL', '-x', 'qbittorrent-nox'], { timeoutMs: 3000 }),
      ]);
    }

    const forceDeadline = Date.now() + Math.max(800, timeoutMs - gracefulBudgetMs);
    while (Date.now() < forceDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const check = await detectQbitProcessStatus({ platform, execFilePromise: execPromise });
      if (!check.running) {
        return { ok: true, stopped: true, wasRunning: true, forced: true };
      }
    }
  }

  return { ok: false, stopped: false, wasRunning: true };
}

module.exports = {
  isLoopbackHost,
  normalizeVersionString,
  validateQbitExecutablePath,
  parseQbitIniWebUi,
  resolveQbitIniCandidates,
  inspectQbitWebUiConfig,
  enableQbitWebUiInConfig,
  detectQbitProcessStatus,
  detectInstalledQbitPaths,
  selectPreferredLaunchTarget,
  launchQbitProcess,
  stopQbitProcessGracefully,
};
