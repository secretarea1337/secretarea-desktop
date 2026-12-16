const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');

test('TopUtilityBar removes navbar reload button while preserving Settings reload row and i18n keys', () => {
  const topbarSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/TopUtilityBar.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/SettingsView.tsx'), 'utf8');

  assert.doesNotMatch(topbarSrc, /\bonReloadApp\b/, 'TopUtilityBar must not expose onReloadApp prop or navbar button');
  assert.doesNotMatch(topbarSrc, /\bArrowsClockwise\b/, 'TopUtilityBar must remove unused ArrowsClockwise reload icon');
  const topbarCallMatch = /<TopUtilityBar[\s\S]*?\/>/.exec(appSrc);
  assert.ok(topbarCallMatch, 'Expected <TopUtilityBar ... /> in App.tsx');
  assert.doesNotMatch(topbarCallMatch[0], /\bonReloadApp=/, 'App must not pass onReloadApp to TopUtilityBar');

  assert.match(settingsSrc, /onReloadApp/, 'Settings view must retain dedicated Reload App row');
  assert.match(topbarSrc, /sa-titlebar-drag/, 'TopUtilityBar must integrate draggable frameless desktop header');
  assert.match(topbarSrc, /sa-titlebar-nodrag/, 'TopUtilityBar must mark interactive clusters no-drag');
  assert.match(topbarSrc, /hidden 2xl:inline/, 'TopUtilityBar utility nav labels must expand cleanly only at 2xl+');
  assert.match(topbarSrc, /hidden md:inline-flex/, 'TopUtilityBar utility nav must defer to Navbar drawer below md');
  assert.match(topbarSrc, /onMinimizeWindow/, 'TopUtilityBar must render desktop Minimize control');
  assert.match(topbarSrc, /onToggleMaximizeWindow/, 'TopUtilityBar must render desktop Maximize/Restore control');
  assert.match(topbarSrc, /onCloseWindow/, 'TopUtilityBar must render desktop Close control');
});

test('electron/main.cjs configures single frameless header cleanly and protects window controls with isTrustedSender', () => {
  const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/main.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/preload.cjs'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/index.css'), 'utf8');

  assert.match(mainSrc, /titleBarStyle:\s*'hiddenInset'/);
  assert.match(mainSrc, /frame:\s*false/);
  assert.match(mainSrc, /transparent:\s*false/);
  assert.match(mainSrc, /backgroundColor:\s*'#0e141b'/);

  for (const ch of ['window:is-maximized', 'window:minimize', 'window:toggle-maximize', 'window:close']) {
    const escaped = ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(mainSrc, new RegExp(`ipcMain\\.handle\\('${escaped}'[\\s\\S]{0,160}isTrustedSender\\(event\\)`));
  }

  assert.match(preloadSrc, /isMaximized:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('window:is-maximized'\)/);
  assert.match(preloadSrc, /minimize:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('window:minimize'\)/);
  assert.match(preloadSrc, /toggleMaximize:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('window:toggle-maximize'\)/);
  assert.match(preloadSrc, /close:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('window:close'\)/);
  assert.match(cssSrc, /\.sa-titlebar-drag[\s\S]*?-webkit-app-region:\s*drag/);
  assert.match(cssSrc, /\.sa-titlebar-nodrag[\s\S]*?-webkit-app-region:\s*no-drag/);
});

test('Desktop Check for Updates always reports checking status, handles GitHub fallback/404, and opens in all modes', () => {
  const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/main.cjs'), 'utf8');
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/DesktopUpdaterModal.tsx'), 'utf8');

  assert.match(mainSrc, /function fetchGithubReleaseResult\(/);
  assert.match(mainSrc, /async function checkGithubReleasesFallback\(/);
  assert.match(mainSrc, /checkResult\s*===\s*null/);
  assert.match(mainSrc, /Update check timed out/);

  assert.match(appSrc, /onOpenUpdates=\{handleOpenUpdaterModal\}/);
  assert.doesNotMatch(appSrc, /const shouldMountUpdaterModal =\s*Boolean\(updaterBridge\)/);
  assert.match(modalSrc, /const effectiveState:\s*DesktopUpdateState\s*=\s*state\s*\|\|\s*\{/);
  assert.doesNotMatch(modalSrc, /\bstate\.(availableVersion|progress)\b/);
  assert.match(modalSrc, /t\.readyToCheckMsg/);
});

test('qBittorrent in-app update and stop-client flows handle running processes cleanly without silent stalls', () => {
  const setupSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/qbitSetupManager.cjs'), 'utf8');
  const compSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/componentManager.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(REPO_ROOT, 'electron/preload.cjs'), 'utf8');
  const qbitModalSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/QbitSetupWizardModal.tsx'), 'utf8');

  assert.match(setupSrc, /async function stopRunningQbitCleanly\(/);
  assert.match(setupSrc, /async function stopClientOnly\(/);
  assert.match(setupSrc, /ipcMain\.handle\('qbit-setup:stop-client'[\s\S]{0,160}isTrustedSender\(event\)/);
  assert.match(setupSrc, /closeIfRunning\s*=\s*Boolean\(options\.closeIfRunning\)/);
  assert.match(compSrc, /closeIfRunning:\s*opts\?\.closeIfRunning\s*!==\s*false/);
  assert.match(preloadSrc, /stopClient:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('qbit-setup:stop-client'\)/);
  assert.match(qbitModalSrc, /closeAndUpdateBtn/);
  assert.match(qbitModalSrc, /closeQbitOnlyBtn/);
  assert.match(qbitModalSrc, /closeIfRunning:\s*true/);
});
