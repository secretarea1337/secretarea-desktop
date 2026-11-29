'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const PKG_PATH = path.join(REPO_ROOT, 'package.json');
const NSH_PATH = path.join(REPO_ROOT, 'packaging', 'windows', 'secretarea-installer.nsh');
const PREPARE_PATH = path.join(REPO_ROOT, 'packaging', 'windows', 'prepare-installer-assets.cjs');
const { prepareInstallerAssets, decodePng } = require(PREPARE_PATH);

function findCachedNsisToolchain() {
  const cacheDir = path.join(os.homedir(), '.cache', 'electron-builder');
  if (!fs.existsSync(cacheDir)) return null;
  const dirs = fs.readdirSync(cacheDir);
  const nsisDir = dirs.find((d) => d.startsWith('nsis-3.'));
  const resDir = dirs.find((d) => d.startsWith('nsis-resources-'));
  if (!nsisDir || !resDir) return null;

  const nsisInner = path.join(cacheDir, nsisDir);
  const nsisSub = fs.readdirSync(nsisInner).map((d) => path.join(nsisInner, d)).find((p) => fs.existsSync(path.join(p, 'linux', 'makensis')) || fs.existsSync(path.join(p, 'makensis.exe')));
  const resInner = path.join(cacheDir, resDir);
  const resSub = fs.readdirSync(resInner).map((d) => path.join(resInner, d)).find((p) => fs.existsSync(path.join(p, 'plugins', 'x86-unicode')));

  if (!nsisSub || !resSub) return null;
  const makensisBin = process.platform === 'linux'
    ? path.join(nsisSub, 'linux', 'makensis')
    : path.join(nsisSub, 'makensis.exe');
  if (!fs.existsSync(makensisBin)) return null;

  return {
    makensisBin,
    nsisRoot: nsisSub,
    pluginsUnicodeDir: path.join(resSub, 'plugins', 'x86-unicode'),
  };
}

test('package.json preserves existing Windows NSIS build contract and enables branded config', () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  assert.equal(pkg.version, '1.0.13');
  assert.equal(pkg.build.appId, 'site.secretarea.desktop');
  assert.equal(pkg.build.productName, 'SecretArea');
  assert.equal(pkg.build.win.artifactName, 'SecretArea.exe');
  assert.equal(pkg.build.beforePack, 'packaging/windows/prepare-installer-assets.cjs');

  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, true);
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.equal(pkg.build.nsis.createStartMenuShortcut, true);
  assert.equal(pkg.build.nsis.shortcutName, 'SecretArea');
  assert.equal(pkg.build.nsis.include, 'packaging/windows/secretarea-installer.nsh');
  assert.equal(pkg.build.nsis.installerIcon, 'packaging/windows/installer-icon.ico');
  assert.equal(pkg.build.nsis.uninstallerIcon, 'packaging/windows/installer-icon.ico');
  assert.deepEqual(pkg.build.nsis.installerLanguages, ['en_US', 'fr_FR', 'es_ES', 'ar_SA']);
});

test('prepareInstallerAssets produces valid BMP/ICO/WAV resources from custom artwork and handles missing artwork gracefully', () => {
  const report = prepareInstallerAssets({ quiet: true });
  assert.equal(report.usedCustomSidebar, true);
  assert.equal(report.usedCustomInstallerIcon, true);
  assert.ok(fs.existsSync(report.sidebarBmpPath));
  assert.ok(fs.existsSync(report.installerIconPath));
  assert.equal(report.icons.length, 10);
  assert.equal(report.sounds.length, 2);

  // Verify generated BMP dimensions (356x534, 24bpp, preserving 2:3 ratio)
  const bmp = fs.readFileSync(report.sidebarBmpPath);
  assert.equal(bmp.toString('ascii', 0, 2), 'BM');
  assert.equal(bmp.readInt32LE(18), 356);
  assert.equal(bmp.readInt32LE(22), 534);
  assert.equal(bmp.readUInt16LE(28), 24);

  // Verify every ICO has 5 valid multi-resolution entries
  for (const icoPath of report.icons) {
    const buf = fs.readFileSync(icoPath);
    assert.equal(buf.readUInt16LE(0), 0);
    assert.equal(buf.readUInt16LE(2), 1);
    assert.equal(buf.readUInt16LE(4), 5);
  }

  // Verify fallback path succeeds cleanly without throwing when custom PNG is missing
  const tmpMissing = path.join(os.tmpdir(), `missing-sidebar-${Date.now()}.png`);
  const fallbackReport = prepareInstallerAssets({ sourceSidebarPath: tmpMissing, quiet: true });
  assert.equal(fallbackReport.usedCustomSidebar, false);
  const fbPng = decodePng(fs.readFileSync(path.join(REPO_ROOT, 'packaging', 'windows', 'fallback', 'sidebar-fallback.png')));
  assert.equal(fbPng.width, 356);
  assert.equal(fbPng.height, 534);

  // Restore primary generated assets from build/installer artwork
  prepareInstallerAssets({ quiet: true });
});

test('secretarea-installer.nsh has complete EN/FR/ES/AR localization, brand palette, real StartApp hook, and accessibility guards', () => {
  const content = fs.readFileSync(NSH_PATH, 'utf8');

  for (const hex of ['090B18', '171B2B', '7000FF', 'B52CFF', 'FFC000', 'F5F3FF']) {
    assert.match(content, new RegExp(hex), `Expected palette hex ${hex}`);
  }

  assert.match(content, /Welcome to SecretArea Desktop/);
  assert.match(content, /Your gaming world, your way\./);
  assert.match(content, /Welcome to the Pack!/);
  assert.match(content, /SecretArea Desktop is ready\./);
  assert.match(content, /Launch SecretArea Desktop now/);
  assert.match(content, /StdUtils\.ExecShellAsUser/);
  assert.match(content, /--updated/);
  assert.match(content, /SA_SPI_GETCLIENTAREAANIMATION/);
  assert.match(content, /nsDialogs::SetRTL \$\(\^RTL\)/);

  // Verify every SA_ LangString exists across EN (1033), FR (1036), ES (3082), AR (1025)
  const keyMatches = [...content.matchAll(/^LangString\s+(SA_[A-Z0-9_]+)\s+(\d+)\s+/gm)];
  const byKey = new Map();
  for (const m of keyMatches) {
    if (!byKey.has(m[1])) byKey.set(m[1], new Set());
    byKey.get(m[1]).add(m[2]);
  }
  assert.ok(byKey.size >= 25, 'Expected comprehensive SA_ localization keys');
  for (const [key, lcids] of byKey.entries()) {
    for (const lcid of ['1033', '1036', '3082', '1025']) {
      assert.ok(lcids.has(lcid), `LangString ${key} missing LCID ${lcid}`);
    }
  }

  // Regression guards against invalid NSIS System::Call register syntax & HWND clobbering
  assert.doesNotMatch(content, /\brR[0-9]\b/, 'System::Call must use R0..R9 (never invalid rR0..rR9)');
  assert.doesNotMatch(content, /\*i\s+1\s+r[0-9]\b/, 'System::Call out-param must include dot before register (e.g. *i 1 .r0)');
  assert.doesNotMatch(content, /MapDialogRect\([^)]*\)\s+i\.r0/, 'SA_MapRect must not clobber $0');
  assert.match(content, /0xFFFFFFE0/, 'Header icon style switch must mask SS_TYPEMASK before setting SA_SS_ICON');
  assert.match(content, /Pop \$0\r?\n\s*Pop \$1\r?\n\s*Push \$saTmpBmp/, 'SecretAreaRenderSidebarBitmap must restore $0 and $1 without leaking stack items');
});

test('NSIS compiler builds uninstaller and full installer cleanly with -WX (warnings as errors)', async (t) => {
  const toolchain = findCachedNsisToolchain();
  const nsisTemplatesDir = path.join(REPO_ROOT, 'node_modules', 'app-builder-lib', 'templates', 'nsis');
  if (!toolchain || !fs.existsSync(nsisTemplatesDir)) {
    t.skip('Cached NSIS toolchain / electron-builder templates not present in this environment');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-nsis-test-'));
  try {
    const includeDir = path.join(nsisTemplatesDir, 'include');
    const dummyAppArchive = path.join(tmpDir, 'dummy-app-64.7z');
    fs.writeFileSync(dummyAppArchive, Buffer.from('377ABCAF271C0004', 'hex'));

    const uninstallerExe = path.join(tmpDir, 'uninstaller.exe');
    const installerExe = path.join(tmpDir, 'SecretArea-test.exe');

    const { LangConfigurator, createAddLangsMacro, addCustomMessageFileInclude } = require(
      path.join(REPO_ROOT, 'node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'nsisLang.js')
    );
    const { NsisScriptGenerator } = require(
      path.join(REPO_ROOT, 'node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'nsisScriptGenerator.js')
    );

    const langCfg = new LangConfigurator({
      installerLanguages: ['en_US', 'fr_FR', 'es_ES', 'ar_SA'],
      multiLanguageInstaller: true,
      unicode: true,
    });
    const fakePackager = {
      getTempFile: async (name) => path.join(tmpDir, `${Date.now()}-${Math.random().toString(16).slice(2)}-${name}`),
    };

    const gen = new NsisScriptGenerator();
    gen.include(path.join(includeDir, 'StdUtils.nsh'));
    gen.addIncludeDir(nsisTemplatesDir);
    gen.addIncludeDir(includeDir);
    gen.flags(['updated', 'force-run', 'keep-shortcuts', 'no-desktop-shortcut', 'delete-app-data', 'allusers', 'currentuser']);
    createAddLangsMacro(gen, langCfg);
    gen.addPluginDir('x86-unicode', toolchain.pluginsUnicodeDir);
    await addCustomMessageFileInclude('messages.yml', fakePackager, gen, langCfg);
    await addCustomMessageFileInclude('assistedMessages.yml', fakePackager, gen, langCfg);
    gen.include(NSH_PATH);

    const baseNsiScript = fs.readFileSync(path.join(nsisTemplatesDir, 'installer.nsi'), 'utf8');
    const combinedScript = `${gen.build()}\n${baseNsiScript}\n`;

    const iconPath = path.join(REPO_ROOT, 'packaging', 'windows', 'installer-icon.ico');
    const commonDefines = [
      '-WX',
      '-INPUTCHARSET', 'UTF8',
      '-XUnicode true',
      `-DPRODUCT_NAME=SecretArea`,
      `-DPRODUCT_FILENAME=SecretArea`,
      `-DAPP_FILENAME=SecretArea`,
      `-DVERSION=1.0.13`,
      `-DAPP_ID=site.secretarea.desktop`,
      `-DAPP_GUID=site.secretarea.desktop`,
      `-DSHORTCUT_NAME=SecretArea`,
      `-DCOMPANY_NAME=SecretArea`,
      `-DAPP_DESCRIPTION=SecretArea Desktop Game Launcher`,
      `-DINSTALL_REGISTRY_KEY=Software\\site.secretarea.desktop`,
      `-DUNINSTALL_REGISTRY_KEY=Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\site.secretarea.desktop`,
      `-DUNINSTALL_DISPLAY_NAME=SecretArea`,
      `-DMUI_ICON=${iconPath}`,
      `-DMUI_UNICON=${iconPath}`,
      `-DUNINSTALLER_ICON=${iconPath}`,
      `-DCOMPRESSION_METHOD=7z`,
      `-DAPP_64=${dummyAppArchive}`,
      `-DAPP_64_UNPACKED_SIZE=1024`,
      `-DallowToChangeInstallationDirectory`,
      `-DMULTIUSER_INSTALLMODE_ALLOW_ELEVATION`,
      `-DINSTALL_MODE_PER_ALL_USERS_REQUIRED`,
      `-DAPP_INSTALLER_STORE_FILE=SecretArea-updater\\installer.exe`,
      `-DUNINSTALLER_OUT_FILE=${uninstallerExe}`,
    ];

    const execEnv = { ...process.env, NSISDIR: toolchain.nsisRoot };

    const runMakensis = (args, scriptContent) => {
      try {
        return execFileSync(toolchain.makensisBin, args, {
          cwd: nsisTemplatesDir,
          env: execEnv,
          input: scriptContent,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        throw new Error(`${err.message}\n--- STDOUT ---\n${err.stdout || ''}\n--- STDERR ---\n${err.stderr || ''}`);
      }
    };

    // 1. Compile Uninstaller (BUILD_UNINSTALLER)
    runMakensis([...commonDefines, '-DBUILD_UNINSTALLER', `-XOutFile ${path.join(tmpDir, 'dummy-uninst-gen.exe')}`, '-'], combinedScript);

    // 2. Compile Full Installer (links real secretarea-installer.nsh UI + icons + sounds + sidebar)
    // Simulate UNINSTALLER_OUT_FILE with valid PE bytes so makensis -WX compiles the full installer end-to-end.
    fs.writeFileSync(uninstallerExe, Buffer.from('MZ'));
    runMakensis([...commonDefines, `-XOutFile ${installerExe}`, '-'], combinedScript);

    assert.ok(fs.existsSync(installerExe), 'Expected compiled NSIS executable');
    const exeBuf = fs.readFileSync(installerExe);
    assert.equal(exeBuf.toString('ascii', 0, 2), 'MZ', 'Compiled installer must start with valid PE header MZ');
    assert.ok(exeBuf.length > 500_000, 'Compiled installer should contain embedded icons, sounds, and sidebar art');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
