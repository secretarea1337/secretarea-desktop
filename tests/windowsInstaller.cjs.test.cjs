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
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  assert.notEqual(pkg.version, '0.0.0');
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
  const customSidebarSource = path.join(REPO_ROOT, 'build', 'installer', 'secretarea-installer-sidebar.png');
  const customIcoSource = path.join(REPO_ROOT, 'build', 'installer', 'installer-icon.ico');
  const hasCustomSidebarSource = fs.existsSync(customSidebarSource) && fs.statSync(customSidebarSource).size >= 33;
  const hasCustomIcoSource = fs.existsSync(customIcoSource) && fs.statSync(customIcoSource).size >= 22;

  const report = prepareInstallerAssets({ quiet: true });
  assert.equal(report.usedCustomSidebar, hasCustomSidebarSource);
  assert.equal(report.usedCustomInstallerIcon, hasCustomIcoSource);
  assert.ok(fs.existsSync(report.sidebarBmpPath));
  assert.ok(fs.existsSync(report.sidebarUninstBmpPath));
  assert.ok(fs.existsSync(report.installerIconPath));
  assert.equal(report.icons.length, 10);
  assert.equal(report.sounds.length, 2);

  // Verify generated installer BMP dimensions (356x534, 24bpp) & uninstaller BMP dimensions (164x314, 24bpp)
  const bmp = fs.readFileSync(report.sidebarBmpPath);
  assert.equal(bmp.toString('ascii', 0, 2), 'BM');
  assert.equal(bmp.readInt32LE(18), 356);
  assert.equal(bmp.readInt32LE(22), 534);
  assert.equal(bmp.readUInt16LE(28), 24);

  const uninstBmp = fs.readFileSync(report.sidebarUninstBmpPath);
  assert.equal(uninstBmp.toString('ascii', 0, 2), 'BM');
  assert.equal(uninstBmp.readInt32LE(18), 164);
  assert.equal(uninstBmp.readInt32LE(22), 314);
  assert.equal(uninstBmp.readUInt16LE(28), 24);

  // Verify every ICO has 6 valid multi-resolution entries (16..96px for HiDPI clarity)
  for (const icoPath of report.icons) {
    const buf = fs.readFileSync(icoPath);
    assert.equal(buf.readUInt16LE(0), 0);
    assert.equal(buf.readUInt16LE(2), 1);
    assert.equal(buf.readUInt16LE(4), 6);
  }

  // Exercise custom PNG scaling path explicitly (covers environments where gitignored build/installer is absent)
  const fallbackPngPath = path.join(REPO_ROOT, 'packaging', 'windows', 'fallback', 'sidebar-fallback.png');
  const customReport = prepareInstallerAssets({
    sourceSidebarPath: fallbackPngPath,
    sourceIcoPath: path.join(REPO_ROOT, 'packaging', 'windows', 'installer-icon.ico'),
    quiet: true,
  });
  assert.equal(customReport.usedCustomSidebar, true);
  assert.equal(customReport.usedCustomInstallerIcon, true);

  // Verify fallback path succeeds cleanly without throwing when custom PNG is missing or empty
  const tmpMissing = path.join(os.tmpdir(), `missing-sidebar-${Date.now()}.png`);
  const fallbackReport = prepareInstallerAssets({ sourceSidebarPath: tmpMissing, quiet: true });
  assert.equal(fallbackReport.usedCustomSidebar, false);

  const tmpEmpty = path.join(os.tmpdir(), `empty-sidebar-${Date.now()}.png`);
  fs.writeFileSync(tmpEmpty, Buffer.alloc(0));
  try {
    const emptyFallbackReport = prepareInstallerAssets({ sourceSidebarPath: tmpEmpty, quiet: true });
    assert.equal(emptyFallbackReport.usedCustomSidebar, false);
  } finally {
    fs.rmSync(tmpEmpty, { force: true });
  }

  const fbPng = decodePng(fs.readFileSync(fallbackPngPath));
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

  // Regression checks for runtime UI / stack / Z-order / register bugs that hid installer pages
  assert.doesNotMatch(content, /MapDialogRect\(p \$\{HWND\}, p R9\) i\.r0/, 'SA_MapRect must not clobber $0');
  assert.doesNotMatch(content, /Section\s+"-SecretAreaPrep"/, 'customHeader must not inject an extra Section before install section');
  assert.match(content, /\*i 1 \.r0/, 'SystemParametersInfoW must use .r0 output syntax');
  assert.match(content, /IntOp \$0 \$0 & 0xFFFFFFE0[\s\S]{0,60}IntOp \$0 \$0 \| \$\{SA_SS_ICON\}/, 'Header icon style must clear SS_TYPEMASK before setting SS_ICON');
  assert.match(content, /GetDlgItem \$R0 \$HWNDPARENT 1018[\s\S]{0,160}SetWindowPos\(p R0, p 0/, 'Control 1018 host rect must be moved cleanly with valid R1..R4 registers and placed above background chrome');
  assert.doesNotMatch(content, /\brR[0-9]\b/, 'System::Call must use R1..R9, never invalid rR1..rR9 register syntax');
  assert.match(content, /SA_SS_REALSIZECONTROL/, 'Sidebar bitmap must include SS_REALSIZECONTROL so fallback bitmaps never overflow into page pane');
  assert.match(content, /Function SecretAreaWelcomeShow[\s\S]*Call SecretAreaApplyChromeLayout[\s\S]*nsDialogs::Create 1018/, 'Welcome page must apply chrome/1018 layout after MUI_GUIINIT before nsDialogs::Create');
  assert.match(content, /Function SecretAreaRenderSidebarBitmap[\s\S]*Exch\s+Pop \$1\s+Exch \$0\s+Pop \$0\s+FunctionEnd/, 'SecretAreaRenderSidebarBitmap must restore $1 and leave NSIS stack balanced');
  assert.match(content, /Function SecretAreaWelcomeShow[\s\S]*?SetCtlColors \$saDlg[^\n]*\n\s*nsDialogs::SetRTL \$\(\^RTL\)/, 'Welcome page must call SetRTL immediately after SetCtlColors $saDlg');
  assert.match(content, /Function SecretAreaFinishShow[\s\S]*?SetCtlColors \$saDlg[^\n]*\n\s*nsDialogs::SetRTL \$\(\^RTL\)/, 'Finish page must call SetRTL immediately after SetCtlColors $saDlg');
  assert.match(content, /SecretAreaInstallModeOrDirShow/, 'InstallMode/Dir SHOW callback must verify active inner dialog safely');
  assert.match(content, /SA_SPI_GETWORKAREA/, 'SecretAreaGuiInit must center installer inside monitor work area');
  assert.match(content, /Function SecretAreaEnsureParentVisible[\s\S]*SA_SW_RESTORE[\s\S]*ShowWindow \$HWNDPARENT \$\{SA_SW_SHOWNORMAL\}/, 'Installer must ensure parent window is restored/shown normally and never trapped minimized/hidden in taskbar');
  assert.match(content, /Function SecretAreaWelcomeShow[\s\S]*Call SecretAreaEnsureParentVisible[\s\S]*nsDialogs::Show/, 'Welcome page must enforce parent window visibility before nsDialogs::Show');
  assert.doesNotMatch(content, /SA_STM_SETICON\}\s+\$\{SA_IMAGE_ICON\}/, 'Icons must use STM_SETIMAGE with IMAGE_ICON, never STM_SETICON with IMAGE_ICON as HICON');
  assert.match(content, /SendMessage \$R0 \$\{SA_STM_SETIMAGE\} \$\{SA_IMAGE_ICON\} \$1/, 'Header icon must be applied via STM_SETIMAGE');
  assert.match(content, /SendMessage \$saCardHwnd \$\{SA_STM_SETIMAGE\} \$\{SA_IMAGE_ICON\} \$0/, 'Card icons must be applied via STM_SETIMAGE');
  assert.match(content, /!macro SA_RenderFeatureCard[\s\S]*Pop \$saBoxHwnd[\s\S]*Call SecretAreaLoadCardIcon[\s\S]*SetWindowPos\(p \$saBoxHwnd, p 1/, 'Feature card bitmap must be pushed to HWND_BOTTOM after overlay controls are created');
  assert.match(content, /Function SecretAreaFinishShow[\s\S]*Pop \$saLaunchCheck[\s\S]*SetWindowPos\(p \$saLaunchCheck, p 0[\s\S]*SetWindowPos\(p \$saBoxHwnd, p 1/, 'Finish launch checkbox must be raised to HWND_TOP above its gold card bitmap');
  assert.match(content, /Var \/GLOBAL saHeaderIconCtrl[\s\S]*GetDlgItem \$R0 \$HWNDPARENT 1046[\s\S]*CreateWindowExW[^\n]*2006/, 'Chrome layout must create header icon fallback control 2006 when control 1046 is absent');
  assert.match(content, /GetDlgItem \$R0 \$HWNDPARENT 1037[\s\S]*SA_WS_CLIPSIBLINGS[\s\S]*SetCtlColors \$R0 "F5F3FF" "171B2B"/, 'Header title 1037 must use WS_CLIPSIBLINGS and solid #171B2B background so 1034 never paints over it');
  assert.match(content, /Call SecretAreaBuildSolidBmp/, 'Header and footer accent bars must render via GDI+ bitmaps for reliable DPI painting');
  assert.match(content, /MultiUser\.InstallModePage\.Text[\s\S]{0,160}0xFFFFFFE0/, 'InstallMode intro label must clear SS_LEFTNOWORDWRAP so text wraps cleanly');
  assert.doesNotMatch(content, /^LangString\s+SA_FEAT_[A-Z]+_D\b/m, 'Feature cards must be title-only with no subtitle/description strings');
  assert.match(content, /SA_SS_NOPREFIX/, 'Card labels must use SS_NOPREFIX so ampersands render literally');
  assert.match(content, /SA_SS_CENTERIMAGE/, 'Card and banner icons must use SS_CENTERIMAGE');
  assert.match(content, /StrCpy \$saTmpIconSize 24[\s\S]*StrCpy \$saTmpIconSize 32/, 'Feature cards use 24px minimum DPI-scaled icons while banners/progress cards use 32px minimum DPI-scaled icons');
  assert.match(content, /GetClientRect\(p \$saCardHwnd, p r2\)[\s\S]*SA_SS_REALSIZECONTROL[\s\S]*LoadImageW\(p 0, w "\$saTmpIconPath", i \$\{SA_IMAGE_ICON\}, i r1, i r1/, 'Card and banner icons must measure client rect at current DPI and pass SS_REALSIZECONTROL');
  assert.match(content, /IntOp \$3 \$2 & 0x1F[\s\S]{0,80}= 0x10[\s\S]{0,80}ShowWindow \$0 \$\{SW_HIDE\}/, 'Chrome layout must hide all SS_ETCHEDHORZ static separator lines with numeric comparison');
  assert.match(content, /Function SecretAreaGuiInit[\s\S]*StrCpy \$saHeaderAccentCtrl 0[\s\S]*StrCpy \$saFinishHaloCtrl 0/, 'Global handles must be initialized to 0 before numeric = 0 checks');
  assert.match(content, /!macro SA_RenderFeatureCard[\s\S]*SA_MapRect \$HWNDPARENT \$\{X\} \$\{Y\} \$\{W\} \$\{H\}[\s\S]*SA_SS_REALSIZECONTROL/, 'Feature cards must map via $HWNDPARENT and enforce SS_REALSIZECONTROL so card bitmaps never overflow into adjacent columns');
  assert.match(content, /SA_RenderFeatureCard \$saDlg 0\s+62\s+126 26[\s\S]*SA_RenderFeatureCard \$saDlg 134 62\s+126 26/, 'Welcome two-column cards must keep a clean 8u center gutter (0..126 and 134..260)');
  assert.match(content, /SA_RenderFeatureCard \$saDlg 0\s+64\s+126 27[\s\S]*SA_RenderFeatureCard \$saDlg 134 64\s+126 27/, 'Finish two-column cards must match Welcome column spacing (0..126 and 134..260)');
  assert.match(content, /!define SA_INSTALLER_ICON "\$\{__FILEDIR__\}\\installer-icon\.ico"/, 'Installer script must define SA_INSTALLER_ICON pointing to packaging/windows/installer-icon.ico');
  assert.doesNotMatch(content, /progress\.ico|sa-progress\.ico/, 'Installation Progress must use packaging/windows/installer-icon.ico instead of progress.ico');
  assert.match(content, /Function SecretAreaInstFilesShow[\s\S]*Push "\$PLUGINSDIR\\sa-installer\.ico"[\s\S]*Call SecretAreaSetHeaderIcon[\s\S]*CreateWindowExW[^\n]*3002[\s\S]*StrCpy \$saTmpIconPath "\$PLUGINSDIR\\sa-installer\.ico"/, 'Installation Progress header and card icon 3002 must both use packaging/windows/installer-icon.ico');
  assert.match(content, /!define MUI_UNWELCOMEFINISHPAGE_BITMAP "\$\{SA_UNINST_SIDEBAR_BMP_SRC\}"[\s\S]*!macro customUnWelcomePage[\s\S]*!define MUI_PAGE_CUSTOMFUNCTION_SHOW un\.SecretAreaUnInstFilesShow[\s\S]*ShowUninstDetails hide[\s\S]*Function un\.SecretAreaRenderSidebarBitmap[\s\S]*Function un\.SecretAreaApplyChromeLayout[\s\S]*Function un\.SecretAreaEnterFinishChrome[\s\S]*Function un\.SecretAreaUnGuiInit[\s\S]*Function un\.SecretAreaFindInstFilesDlg[\s\S]*Function un\.SecretAreaStyleInstFilesControls[\s\S]*Function un\.SecretAreaStyleUnInstFiles[\s\S]*Function un\.SecretAreaUnWelcomeShow[\s\S]*Function un\.SecretAreaUnInstFilesLeave[\s\S]*Call un\.SecretAreaEnterFinishChrome[\s\S]*Function un\.onGUIEnd[\s\S]*Section "un\.-SecretAreaStyle"[\s\S]*!macro customUnInstall/, 'Uninstaller branch must implement full branded Welcome/Progress/Finish sidebar, bitmap, card, dark details, pre-uninstall styling section, finish chrome transition on leave, and cleanup hooks');
  assert.doesNotMatch(content, /!macro customUnInstall[\s\S]*un\.SecretAreaEnterFinishChrome/, 'customUnInstall must not hide InstFiles 1018 or shrink chrome while the uninstaller progress page is still active');
  assert.match(content, /Function un\.SecretAreaFindInstFilesDlg[\s\S]*FindWindowExW\(p \$HWNDPARENT, p r2, w "#32770", p 0\)[\s\S]*Function un\.SecretAreaStyleInstFilesControls[\s\S]*GetDlgItem \$0 \$R0 1004[\s\S]*SA_PBM_SETBARCOLOR\} 0 0x00FF2CB5/, 'Uninstaller progress styling must locate the #32770 dialog owning IDC_PROGRESS (1004) and apply SecretArea violet progress bar color');
  assert.match(content, /SA_LVM_SETCOLUMNWIDTH 0x101E[\s\S]*SetWindowTheme\(p \$mui\.InstFilesPage\.Log, w " ", w " "\)[\s\S]*SendMessage \$mui\.InstFilesPage\.Log \$\{SA_LVM_SETCOLUMNWIDTH\} 0 \$0[\s\S]*SetDetailsPrint listonly[\s\S]*DetailPrint "\$\(SA_PROGRESS_CARD_TITLE\)"[\s\S]*SetWindowTheme\(p \$0, w " ", w " "\)[\s\S]*SendMessage \$0 \$\{SA_LVM_SETCOLUMNWIDTH\} 0 \$1/, 'Both installer and uninstaller details ListView (1016) must disable interfering visual theme, set column width, and log initial DetailPrint lines');
  assert.match(content, /GetDlgItem \$R0 \$HWNDPARENT 1039[\s\S]{0,120}ShowWindow \$R0 \$\{SW_HIDE\}/, 'Chrome layout must hide built-in IDD_INST icon 1039 so no duplicate wolf icon overlaps header text');
  assert.match(content, /!else[\s\S]*!define MUI_FINISHPAGE_NOAUTOCLOSE[\s\S]*!macro customUnWelcomePage/, 'Uninstaller branch must define MUI_FINISHPAGE_NOAUTOCLOSE so MUI_UNPAGE_INSTFILES runs un.SecretAreaUnInstFilesLeave and enters finish chrome cleanly before MUI_UNPAGE_FINISH');
  const normalizedContent = content.replace(/\r\n/g, '\n');
  const branchStart = normalizedContent.indexOf('!ifndef BUILD_UNINSTALLER\n  Var /GLOBAL saGdipToken');
  const branchEnd = normalizedContent.indexOf('!else\n  !ifdef MUI_UNWELCOMEFINISHPAGE_BITMAP');
  assert.ok(branchStart !== -1 && branchEnd > branchStart, 'Expected !ifndef BUILD_UNINSTALLER and !else branch markers');
  const installerBranch = normalizedContent.slice(branchStart, branchEnd);
  assert.doesNotMatch(installerBranch, /MUI_FINISHPAGE_NOAUTOCLOSE/, 'Installer branch must not define MUI_FINISHPAGE_NOAUTOCLOSE');
  assert.match(content, /Function un\.SecretAreaStyleUnInstFiles[\s\S]*StrCpy \$saUnInstStyled 1[\s\S]{0,160}!insertmacro SA_UN_MapRightRect \$HWNDPARENT 115 42 211 147[\s\S]{0,220}SetWindowPos\(p R0, p 0/, 'Uninstaller progress page must explicitly position and raise the InstFiles dialog inside the compact 332u right pane');
  assert.match(content, /Function un\.SecretAreaUnGuiInit[\s\S]*!insertmacro SA_MapRect \$HWNDPARENT 0 0 332 214[\s\S]*!insertmacro SA_MapRect \$HWNDPARENT 0 0 109 193[\s\S]*SA_WS_CLIPSIBLINGS/, 'Uninstaller chrome must match MUI2 Finish 1044 (332u x 214u window, 109u x 193u sidebar) with WS_CLIPSIBLINGS so nothing leaks outside Finish bounds');
  assert.match(content, /!macro SA_UN_MapRightRect[\s\S]*_SA_UN_RX \$\{X\} - 109/, 'Uninstaller right-pane coordinates must use SA_UN_MapRightRect (-109u in RTL)');
  assert.match(content, /Section "un\.-SecretAreaStyle"[\s\S]{0,120}\$\{If\} \$saUnInstStyled = 0[\s\S]{0,60}Call un\.SecretAreaStyleUnInstFiles/, 'Fallback uninstaller style section must run full un.SecretAreaStyleUnInstFiles when $saUnInstStyled = 0');

  // Verify every SA_ LangString exists across EN (1033), FR (1036), ES (3082), AR (1025)
  const keyMatches = [...content.matchAll(/^LangString\s+(SA_[A-Z0-9_]+)\s+(\d+)\s+/gm)];
  const byKey = new Map();
  for (const m of keyMatches) {
    if (!byKey.has(m[1])) byKey.set(m[1], new Set());
    byKey.get(m[1]).add(m[2]);
  }
  assert.ok(byKey.size >= 27, 'Expected comprehensive SA_ localization keys including uninstaller strings');
  for (const [key, lcids] of byKey.entries()) {
    for (const lcid of ['1033', '1036', '3082', '1025']) {
      assert.ok(lcids.has(lcid), `LangString ${key} missing LCID ${lcid}`);
    }
  }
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
      `-DVERSION=${JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')).version}`,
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
