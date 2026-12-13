const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const { sanitizeProcessName } = require('./overlayConfig.cjs');

// Curated known game / gaming runtime executables (cross-platform normalized process names).
// Never hooks or injects; used strictly for read-only running process matching.
const KNOWN_GAME_CATALOG = Object.freeze([
  { processName: 'gta5.exe', title: 'Grand Theft Auto V' },
  { processName: 'gta5_enhanced.exe', title: 'Grand Theft Auto V Enhanced' },
  { processName: 'playgtav.exe', title: 'Grand Theft Auto V' },
  { processName: 'fivem_gtaprocess.exe', title: 'FiveM' },
  { processName: 'fivem.exe', title: 'FiveM' },
  { processName: 'ragemp_v.exe', title: 'RAGE Multiplayer' },
  { processName: 'rdr2.exe', title: 'Red Dead Redemption 2' },
  { processName: 'cyberpunk2077.exe', title: 'Cyberpunk 2077' },
  { processName: 'witcher3.exe', title: 'The Witcher 3: Wild Hunt' },
  { processName: 'eldenring.exe', title: 'Elden Ring' },
  { processName: 'bg3.exe', title: "Baldur's Gate 3" },
  { processName: 'bg3_dx11.exe', title: "Baldur's Gate 3 (DX11)" },
  { processName: 'starfield.exe', title: 'Starfield' },
  { processName: 'hogwartslegacy.exe', title: 'Hogwarts Legacy' },
  { processName: 'cs2.exe', title: 'Counter-Strike 2' },
  { processName: 'cs2', title: 'Counter-Strike 2' },
  { processName: 'dota2.exe', title: 'Dota 2' },
  { processName: 'dota2', title: 'Dota 2' },
  { processName: 'valorant-win64-shipping.exe', title: 'VALORANT' },
  { processName: 'fortniteclient-win64-shipping.exe', title: 'Fortnite' },
  { processName: 'r5apex.exe', title: 'Apex Legends' },
  { processName: 'overwatch.exe', title: 'Overwatch 2' },
  { processName: 'cod.exe', title: 'Call of Duty' },
  { processName: 'tslgame.exe', title: 'PUBG: BATTLEGROUNDS' },
  { processName: 'rainbowsix.exe', title: "Rainbow Six Siege" },
  { processName: 'rainbowsix_vulkan.exe', title: "Rainbow Six Siege" },
  { processName: 'league of legends.exe', title: 'League of Legends' },
  { processName: 'helldivers2.exe', title: 'Helldivers 2' },
  { processName: 'palworld-win64-shipping.exe', title: 'Palworld' },
  { processName: 'forzahorizon5.exe', title: 'Forza Horizon 5' },
  { processName: 'fc25.exe', title: 'EA SPORTS FC 25' },
  { processName: 'fc24.exe', title: 'EA SPORTS FC 24' },
  { processName: 'nba2k25.exe', title: 'NBA 2K25' },
  { processName: 'tlou-i.exe', title: 'The Last of Us Part I' },
  { processName: 'spider-man.exe', title: "Marvel's Spider-Man" },
  { processName: 'godofwar.exe', title: 'God of War' },
  { processName: 'gowr.exe', title: 'God of War Ragnarök' },
  { processName: 'ghostoftsushima.exe', title: "Ghost of Tsushima" },
  { processName: 're4.exe', title: 'Resident Evil 4' },
  { processName: 're2.exe', title: 'Resident Evil 2' },
  { processName: 'revillage.exe', title: 'Resident Evil Village' },
  { processName: 'sekiro.exe', title: 'Sekiro: Shadows Die Twice' },
  { processName: 'hollow_knight.exe', title: 'Hollow Knight' },
  { processName: 'hades2.exe', title: 'Hades II' },
  { processName: 'hades.exe', title: 'Hades' },
  { processName: 'minecraft.windows.exe', title: 'Minecraft' },
  { processName: 'minecraft.exe', title: 'Minecraft' },
  { processName: 'javaw.exe', title: 'Minecraft (Java)' },
  { processName: 'robloxplayerbeta.exe', title: 'Roblox' },
  { processName: 'genshinimpact.exe', title: 'Genshin Impact' },
  { processName: 'starrail.exe', title: 'Honkai: Star Rail' },
  { processName: 'zenlesszonezero.exe', title: 'Zenless Zone Zero' },
  { processName: 'destiny2.exe', title: 'Destiny 2' },
  { processName: 'warframe.x64.exe', title: 'Warframe' },
  { processName: 'pathofexile_x64.exe', title: 'Path of Exile' },
  { processName: 'pathofexile2_x64.exe', title: 'Path of Exile 2' },
  { processName: 'diablo iv.exe', title: 'Diablo IV' },
  { processName: 'wow.exe', title: 'World of Warcraft' },
  { processName: 'ffxiv_dx11.exe', title: 'Final Fantasy XIV' },
  { processName: 'monhuntwilds.exe', title: 'Monster Hunter Wilds' },
  { processName: 'monsterhunterworld.exe', title: 'Monster Hunter: World' },
  { processName: 'rustclient.exe', title: 'Rust' },
  { processName: 'escapefromtarkov.exe', title: 'Escape from Tarkov' },
  { processName: 'valheim.exe', title: 'Valheim' },
  { processName: 'bf2042.exe', title: 'Battlefield 2042' },
  { processName: 'factorio.exe', title: 'Factorio' },
  { processName: 'factorio', title: 'Factorio' },
  { processName: 'terraria.exe', title: 'Terraria' },
  { processName: 'stardew valley.exe', title: 'Stardew Valley' },
  { processName: 'rocketleague.exe', title: 'Rocket League' },
  { processName: 'eurotrucks2.exe', title: 'Euro Truck Simulator 2' },
  { processName: 'amtrucks.exe', title: 'American Truck Simulator' },
  { processName: 'beamng.drive.x64.exe', title: 'BeamNG.drive' },
  { processName: 'flightsimulator.exe', title: 'Microsoft Flight Simulator' },
  { processName: 'msfs2024.exe', title: 'Microsoft Flight Simulator 2024' },
  { processName: 'acc.exe', title: 'Assetto Corsa Competizione' },
  { processName: 'acs.exe', title: 'Assetto Corsa' },
  { processName: 'blackmythwukong-win64-shipping.exe', title: 'Black Myth: Wukong' },
  { processName: 'b1-win64-shipping.exe', title: 'Black Myth: Wukong' },
  { processName: 'stalker2-win64-shipping.exe', title: 'S.T.A.L.K.E.R. 2' },
  { processName: 'space marine 2 - retail.exe', title: 'Warhammer 40,000: Space Marine 2' },
  { processName: 'deathstranding.exe', title: 'Death Stranding' },
  { processName: 'alanwake2.exe', title: 'Alan Wake 2' },
  { processName: 'metroexodus.exe', title: 'Metro Exodus' },
  { processName: 'dl2.exe', title: 'Dying Light 2' },
  { processName: 'acshadows.exe', title: "Assassin's Creed Shadows" },
  { processName: 'acmirage.exe', title: "Assassin's Creed Mirage" },
  { processName: 'acvalhalla.exe', title: "Assassin's Creed Valhalla" },
  { processName: 'wine64-preloader', title: 'Wine / Proton Game' },
  { processName: 'wine-preloader', title: 'Wine / Proton Game' },
  { processName: 'gamescope', title: 'Gamescope Session' },
]);

function execFileText(cmd, args, timeoutMs = 2000) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || typeof stdout !== 'string') {
          resolve('');
          return;
        }
        resolve(stdout);
      }
    );
  });
}

function parseWindowsTasklistCsv(csvText) {
  if (!csvText || typeof csvText !== 'string') return [];
  const results = [];
  const lines = csvText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // CSV format: "Image Name","PID","Session Name","Session#","Mem Usage"
    const match = trimmed.match(/^"([^"]+)","(\d+)"/);
    if (!match) continue;
    const rawName = sanitizeProcessName(match[1]);
    const pid = Number(match[2]);
    if (!rawName || !Number.isFinite(pid) || pid <= 0) continue;
    results.push({ pid, name: rawName });
  }
  return results;
}

function parseMacPsOutput(psText) {
  if (!psText || typeof psText !== 'string') return [];
  const results = [];
  const lines = psText.split(/\r?\n/);
  for (const line of lines) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const rawName = sanitizeProcessName(match[2]);
    if (!rawName || !Number.isFinite(pid) || pid <= 0) continue;
    results.push({ pid, name: rawName });
  }
  return results;
}

async function listLinuxProcProcesses(procRoot = '/proc') {
  let entries;
  try {
    entries = await fsp.readdir(procRoot);
  } catch {
    return [];
  }

  const pids = [];
  for (const entry of entries) {
    if (/^\d+$/.test(entry)) {
      pids.push(entry);
    }
  }

  const results = [];
  const CHUNK_SIZE = 48;
  for (let i = 0; i < pids.length; i += CHUNK_SIZE) {
    const slice = pids.slice(i, i + CHUNK_SIZE);
    const batch = await Promise.all(
      slice.map(async (pidStr) => {
        try {
          const comm = await fsp.readFile(path.join(procRoot, pidStr, 'comm'), 'utf8');
          const name = sanitizeProcessName(comm);
          if (!name) return null;
          return { pid: Number(pidStr), name };
        } catch {
          return null;
        }
      })
    );
    for (const item of batch) {
      if (item) results.push(item);
    }
  }
  return results;
}

async function sampleRunningProcesses({
  platform = process.platform,
  procRoot = '/proc',
  runCommand = execFileText,
} = {}) {
  if (platform === 'linux') {
    return listLinuxProcProcesses(procRoot);
  }
  if (platform === 'win32') {
    const csv = await runCommand('tasklist', ['/FO', 'CSV', '/NH'], 2200);
    return parseWindowsTasklistCsv(csv);
  }
  if (platform === 'darwin') {
    const out = await runCommand('ps', ['-axo', 'pid=,comm='], 2200);
    return parseMacPsOutput(out);
  }
  return [];
}

function normalizeProcessMatchKey(name) {
  const clean = sanitizeProcessName(name);
  if (!clean) return '';
  return clean.replace(/\.exe$/i, '');
}

function matchRunningProcesses({
  processes = [],
  perGameRules = [],
  autoHideApps = [],
  knownGames = KNOWN_GAME_CATALOG,
} = {}) {
  const procIndex = new Map();
  for (const proc of processes) {
    if (!proc || !proc.name) continue;
    const exact = sanitizeProcessName(proc.name);
    const base = normalizeProcessMatchKey(proc.name);
    if (exact && !procIndex.has(exact)) procIndex.set(exact, proc);
    if (base && !procIndex.has(base)) procIndex.set(base, proc);
  }

  // 1. Check auto-hide apps first
  let autoHideMatch = null;
  for (const appName of Array.isArray(autoHideApps) ? autoHideApps : []) {
    const exact = sanitizeProcessName(appName);
    const base = normalizeProcessMatchKey(appName);
    const hit = (exact && procIndex.get(exact)) || (base && procIndex.get(base)) || null;
    if (hit) {
      autoHideMatch = { processName: hit.name, pid: hit.pid, ruleProcess: exact };
      break;
    }
  }

  // 2. Check explicit user per-game rules first (higher priority than built-in catalog)
  let matchedGame = null;
  for (const rule of Array.isArray(perGameRules) ? perGameRules : []) {
    if (!rule || rule.enabled === false) continue;
    const exact = sanitizeProcessName(rule.processName);
    const base = normalizeProcessMatchKey(rule.processName);
    const hit = (exact && procIndex.get(exact)) || (base && procIndex.get(base)) || null;
    if (hit) {
      matchedGame = {
        pid: hit.pid,
        processName: hit.name,
        gameTitle: rule.gameTitle || hit.name,
        source: 'user_rule',
        action: rule.action || 'show',
        profileId: rule.profileId || null,
        ruleId: rule.id || null,
      };
      break;
    }
  }

  // 3. Fallback to built-in known game catalog
  if (!matchedGame) {
    for (const entry of knownGames) {
      const exact = sanitizeProcessName(entry.processName);
      const base = normalizeProcessMatchKey(entry.processName);
      const hit = (exact && procIndex.get(exact)) || (base && procIndex.get(base)) || null;
      if (hit) {
        matchedGame = {
          pid: hit.pid,
          processName: hit.name,
          gameTitle: entry.title,
          source: 'catalog',
          action: 'show',
          profileId: null,
          ruleId: null,
        };
        break;
      }
    }
  }

  // 4. Generic Unreal Engine Win64-Shipping & FiveM GTA process matching
  if (!matchedGame) {
    for (const proc of processes) {
      const exact = sanitizeProcessName(proc?.name);
      if (!exact) continue;
      if (/^fivem_b\d+_gtaprocess\.exe$/i.test(exact) || /^fivem.*gtaprocess\.exe$/i.test(exact)) {
        matchedGame = {
          pid: proc.pid,
          processName: exact,
          gameTitle: 'FiveM',
          source: 'catalog',
          action: 'show',
          profileId: null,
          ruleId: null,
        };
        break;
      }
      if (/-win64-shipping\.exe$/i.test(exact) && !/crash|cef|helper|updater|bootstrap/i.test(exact)) {
        const rawLabel = exact.replace(/-win64-shipping\.exe$/i, '').replace(/[_-]+/g, ' ').trim();
        const prettyTitle = rawLabel
          ? rawLabel.replace(/\b\w/g, (ch) => ch.toUpperCase())
          : exact;
        matchedGame = {
          pid: proc.pid,
          processName: exact,
          gameTitle: prettyTitle,
          source: 'catalog',
          action: 'show',
          profileId: null,
          ruleId: null,
        };
        break;
      }
    }
  }

  return {
    activeGame: matchedGame,
    autoHideApp: autoHideMatch,
    processCount: processes.length,
  };
}

module.exports = {
  KNOWN_GAME_CATALOG,
  parseWindowsTasklistCsv,
  parseMacPsOutput,
  listLinuxProcProcesses,
  sampleRunningProcesses,
  matchRunningProcesses,
  normalizeProcessMatchKey,
};
