; ============================================================================
; SecretArea Desktop - Custom Branded NSIS Installer Experience
; Included via package.json -> build.nsis.include (assisted / non-oneClick)
;
; Preserves:
; - applicationId (site.secretarea.desktop), shortcuts, AUMI registration
; - Per-user / Per-machine elevation (multiUserUi + UAC.dll)
; - Custom installation directory & $INSTDIR\SecretArea sanitization
; - Upgrade / uninstaller flow, silent /S updates, --updated launch flag
; - EN (1033), FR (1036), ES (3082), AR (1025 RTL)
; ============================================================================

ManifestDPIAware true

!include "LogicLib.nsh"
!include "FileFunc.nsh"

; ---------------------------------------------------------------------------
; Asset paths resolved relative to this file (${__FILEDIR__})
; ---------------------------------------------------------------------------
!define SA_PRIMARY_SIDEBAR_PNG "${__FILEDIR__}\..\..\build\installer\secretarea-installer-sidebar.png"
!define SA_GENERATED_SIDEBAR_BMP "${__FILEDIR__}\..\..\build\installer\.generated\sidebar.bmp"
!define SA_FALLBACK_SIDEBAR_PNG "${__FILEDIR__}\fallback\sidebar-fallback.png"
!define SA_FALLBACK_SIDEBAR_BMP "${__FILEDIR__}\fallback\sidebar-fallback.bmp"

!if /FileExists "${SA_PRIMARY_SIDEBAR_PNG}"
  !define SA_SIDEBAR_PNG_SRC "${SA_PRIMARY_SIDEBAR_PNG}"
!else
  !define SA_SIDEBAR_PNG_SRC "${SA_FALLBACK_SIDEBAR_PNG}"
!endif

!if /FileExists "${SA_GENERATED_SIDEBAR_BMP}"
  !define SA_SIDEBAR_BMP_SRC "${SA_GENERATED_SIDEBAR_BMP}"
!else
  !define SA_SIDEBAR_BMP_SRC "${SA_FALLBACK_SIDEBAR_BMP}"
!endif

!define SA_ICONS_DIR "${__FILEDIR__}\icons"
!define SA_SOUNDS_DIR "${__FILEDIR__}\sounds"

; ---------------------------------------------------------------------------
; SecretArea Palette & MUI2 Theme Configuration
; Deep bg:      #090B18  (RGB 9,11,24     -> COLORREF 0x00180B09, ARGB 0xFF090B18)
; Secondary bg: #171B2B  (RGB 23,27,43    -> COLORREF 0x002B1B17, ARGB 0xFF171B2B)
; Neon purple:  #7000FF  (RGB 112,0,255   -> COLORREF 0x00FF0070, ARGB 0xFF7000FF)
; Violet:       #B52CFF  (RGB 181,44,255  -> COLORREF 0x00FF2CB5, ARGB 0xFFB52CFF)
; Royal gold:   #FFC000  (RGB 255,192,0   -> COLORREF 0x0000C0FF, ARGB 0xFFFFC000)
; Primary text: #F5F3FF  (RGB 245,243,255 -> COLORREF 0x00FFF3F5, ARGB 0xFFF5F3FF)
; ---------------------------------------------------------------------------
!define MUI_BGCOLOR "090B18"
!define MUI_TEXTCOLOR "F5F3FF"
!define MUI_HEADER_TRANSPARENT_TEXT
!define MUI_INSTFILESPAGE_COLORS "F5F3FF 090B18"
!define MUI_DIRECTORYPAGE_BGCOLOR "171B2B"
!define MUI_DIRECTORYPAGE_TEXTCOLOR "F5F3FF"
!define MUI_ABORTWARNING

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT SecretAreaGuiInit
!else
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.SecretAreaUnGuiInit
!endif

; Win32 / GDI+ Constants
!define SA_WS_EX_NOINHERITLAYOUT 0x00100000
!define SA_WS_CLIPSIBLINGS 0x04000000
!define SA_SS_BITMAP 0x0000000E
!define SA_SS_ICON 0x00000003
!define SA_SS_REALSIZECONTROL 0x00000040
!define SA_SS_NOPREFIX 0x00000080
!define SA_SS_CENTERIMAGE 0x00000200
!define SA_SS_ENDELLIPSIS 0x00004000
!define SA_SS_PATHELLIPSIS 0x00008000
!define SA_STM_SETICON 0x0170
!define SA_BM_SETSTYLE 0x00F4
!define SA_IMAGE_ICON 1
!define SA_LR_LOADFROMFILE 0x0010
!define SA_PBM_SETBARCOLOR 0x0409
!define SA_PBM_SETBKCOLOR 0x2001
!define SA_LVM_SETBKCOLOR 0x1001
!define SA_LVM_SETTEXTCOLOR 0x1024
!define SA_LVM_SETTEXTBKCOLOR 0x1026
!define SA_SND_ASYNC_NODEFAULT 0x00020003
!define SA_SPI_GETCLIENTAREAANIMATION 0x1042

; ---------------------------------------------------------------------------
; Localization Strings (1033=EN, 1036=FR, 3082=ES, 1025=AR RTL)
; All custom IDs prefixed with SA_ to prevent collision with electron-builder.
; ---------------------------------------------------------------------------


; English (1033)
LangString SA_WELCOME_TITLE 1033 "Welcome to SecretArea Desktop"
LangString SA_INSTALL_MODE_HEADER_TITLE 1033 "Choose Installation Type"
LangString SA_DIRECTORY_HEADER_TITLE 1033 "Choose Install Location"
LangString SA_FINISH_HEADER_TITLE 1033 "Thanks for Choosing SecretArea Desktop!"
LangString SA_WELCOME_BRAND_TITLE 1033 "Welcome To SecretArea Desktop App"
LangString SA_WELCOME_HERO_T 1033 "Everything in One Launcher"
LangString SA_WELCOME_INFO 1033 "Click Next to choose install options."
LangString SA_FEAT_LAUNCHER_T 1033 "Game Launcher"
LangString SA_FEAT_DOWNLOADS_T 1033 "Download Manager"
LangString SA_FEAT_HARDWARE_T 1033 "Gaming & Hardware"
LangString SA_FEAT_PERF_T 1033 "Benchmarks & Clean"
LangString SA_FEAT_UPDATES_T 1033 "Updates & Alerts"
LangString SA_FEAT_DESKTOP_T 1033 "Desktop Integration"
LangString SA_FEAT_SETTINGS_T 1033 "Custom Settings"

LangString SA_PROGRESS_H_TITLE 1033 "Installing SecretArea Desktop"
LangString SA_PROGRESS_BRAND_TITLE 1033 "SecretArea"
LangString SA_PROGRESS_CARD_TITLE 1033 "Installation Progress"
LangString SA_PHASE_EXTRACTING 1033 "Phase 2/3: Extracting SecretArea Desktop packages..."
LangString SA_PHASE_FINALIZING 1033 "Phase 3/3: Creating shortcuts and registering application..."
LangString SA_PHASE_COMPLETE 1033 "Installation complete. Ready to finish."
LangString SA_INSTALL_TARGET_PREFIX 1033 "Destination:"

LangString SA_FINISH_TITLE 1033 "Welcome to the Pack!"
LangString SA_FINISH_HERO_T 1033 "Ready to Launch"
LangString SA_FINISH_LAUNCH 1033 "Launch SecretArea Desktop now"
LangString SA_FINISH_BTN 1033 "&Finish"
LangString SA_FINISH_HINT 1033 "Thanks for joining the Pack — select Finish to launch!"
LangString SA_SOUND_ON 1033 "Sound: On"
LangString SA_SOUND_OFF 1033 "Sound: Off"

; French (1036)
LangString SA_WELCOME_TITLE 1036 "Bienvenue dans SecretArea Desktop"
LangString SA_INSTALL_MODE_HEADER_TITLE 1036 "Choisissez le type d’installation"
LangString SA_DIRECTORY_HEADER_TITLE 1036 "Choisissez l’emplacement d’installation"
LangString SA_FINISH_HEADER_TITLE 1036 "Merci d’avoir choisi SecretArea Desktop !"
LangString SA_WELCOME_BRAND_TITLE 1036 "Bienvenue dans l’application SecretArea Desktop"
LangString SA_WELCOME_HERO_T 1036 "Tout votre univers en un clic"
LangString SA_WELCOME_INFO 1036 "Cliquez sur Suivant pour continuer."
LangString SA_FEAT_LAUNCHER_T 1036 "Lanceur de jeux"
LangString SA_FEAT_DOWNLOADS_T 1036 "Téléchargements"
LangString SA_FEAT_HARDWARE_T 1036 "Jeu et matériel"
LangString SA_FEAT_PERF_T 1036 "Tests & nettoyage"
LangString SA_FEAT_UPDATES_T 1036 "Mises à jour"
LangString SA_FEAT_DESKTOP_T 1036 "Intégration bureau"
LangString SA_FEAT_SETTINGS_T 1036 "Réglages perso"

LangString SA_PROGRESS_H_TITLE 1036 "Installation de SecretArea Desktop"
LangString SA_PROGRESS_BRAND_TITLE 1036 "SecretArea"
LangString SA_PROGRESS_CARD_TITLE 1036 "Progression de l'installation"
LangString SA_PHASE_EXTRACTING 1036 "Étape 2/3 : Extraction des fichiers SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 1036 "Étape 3/3 : Création des raccourcis et configuration..."
LangString SA_PHASE_COMPLETE 1036 "Installation terminée. Prêt au lancement."
LangString SA_INSTALL_TARGET_PREFIX 1036 "Dossier cible :"

LangString SA_FINISH_TITLE 1036 "Bienvenue dans la meute !"
LangString SA_FINISH_HERO_T 1036 "Prêt pour le lancement"
LangString SA_FINISH_LAUNCH 1036 "Lancer SecretArea Desktop maintenant"
LangString SA_FINISH_BTN 1036 "&Terminer"
LangString SA_FINISH_HINT 1036 "Merci de rejoindre la meute — cliquez sur Terminer !"
LangString SA_SOUND_ON 1036 "Son : Activé"
LangString SA_SOUND_OFF 1036 "Son : Coupé"

; Spanish International (3082)
LangString SA_WELCOME_TITLE 3082 "Bienvenido a SecretArea Desktop"
LangString SA_INSTALL_MODE_HEADER_TITLE 3082 "Elegir el tipo de instalación"
LangString SA_DIRECTORY_HEADER_TITLE 3082 "Elegir la ubicación de instalación"
LangString SA_FINISH_HEADER_TITLE 3082 "¡Gracias por elegir SecretArea Desktop!"
LangString SA_WELCOME_BRAND_TITLE 3082 "Bienvenido a la aplicación SecretArea Desktop"
LangString SA_WELCOME_HERO_T 3082 "Todo en un solo lanzador"
LangString SA_WELCOME_INFO 3082 "Pulsa Siguiente para continuar."
LangString SA_FEAT_LAUNCHER_T 3082 "Lanzador de juegos"
LangString SA_FEAT_DOWNLOADS_T 3082 "Gestor de descargas"
LangString SA_FEAT_HARDWARE_T 3082 "Gaming y hardware"
LangString SA_FEAT_PERF_T 3082 "Pruebas y limpieza"
LangString SA_FEAT_UPDATES_T 3082 "Actualizaciones"
LangString SA_FEAT_DESKTOP_T 3082 "Integración PC"
LangString SA_FEAT_SETTINGS_T 3082 "Ajustes propios"

LangString SA_PROGRESS_H_TITLE 3082 "Instalando SecretArea Desktop"
LangString SA_PROGRESS_BRAND_TITLE 3082 "SecretArea"
LangString SA_PROGRESS_CARD_TITLE 3082 "Progreso de la instalación"
LangString SA_PHASE_EXTRACTING 3082 "Fase 2/3: Extrayendo paquetes de SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 3082 "Fase 3/3: Creando accesos directos y registro..."
LangString SA_PHASE_COMPLETE 3082 "Instalación completada. Listo para finalizar."
LangString SA_INSTALL_TARGET_PREFIX 3082 "Carpeta de destino:"

LangString SA_FINISH_TITLE 3082 "¡Bienvenido a la manada!"
LangString SA_FINISH_HERO_T 3082 "Listo para iniciar"
LangString SA_FINISH_LAUNCH 3082 "Iniciar SecretArea Desktop ahora"
LangString SA_FINISH_BTN 3082 "&Finalizar"
LangString SA_FINISH_HINT 3082 "¡Gracias por unirte! Pulsa Finalizar para iniciar."
LangString SA_SOUND_ON 3082 "Sonido: Sí"
LangString SA_SOUND_OFF 3082 "Sonido: No"

; Arabic (1025 - RTL)
LangString SA_WELCOME_TITLE 1025 "مرحباً بك في SecretArea Desktop"
LangString SA_INSTALL_MODE_HEADER_TITLE 1025 "اختر نوع التثبيت"
LangString SA_DIRECTORY_HEADER_TITLE 1025 "اختر موقع التثبيت"
LangString SA_FINISH_HEADER_TITLE 1025 "شكراً لاختيارك SecretArea Desktop!"
LangString SA_WELCOME_BRAND_TITLE 1025 "مرحباً بك في تطبيق SecretArea Desktop"
LangString SA_WELCOME_HERO_T 1025 "كل ألعابك وأدواتك في مكان واحد"
LangString SA_WELCOME_INFO 1025 "اضغط التالي للمتابعة."
LangString SA_FEAT_LAUNCHER_T 1025 "مشغّل الألعاب"
LangString SA_FEAT_DOWNLOADS_T 1025 "مدير التنزيلات"
LangString SA_FEAT_HARDWARE_T 1025 "الألعاب والعتاد"
LangString SA_FEAT_PERF_T 1025 "الاختبار والتنظيف"
LangString SA_FEAT_UPDATES_T 1025 "التحديثات والتنبيهات"
LangString SA_FEAT_DESKTOP_T 1025 "تكامل سطح المكتب"
LangString SA_FEAT_SETTINGS_T 1025 "إعدادات مخصّصة"

LangString SA_PROGRESS_H_TITLE 1025 "جارٍ تثبيت SecretArea Desktop"
LangString SA_PROGRESS_BRAND_TITLE 1025 "SecretArea"
LangString SA_PROGRESS_CARD_TITLE 1025 "تقدّم التثبيت"
LangString SA_PHASE_EXTRACTING 1025 "المرحلة 2/3: استخراج حزم SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 1025 "المرحلة 3/3: إنشاء الاختصارات وإتمام الإعداد..."
LangString SA_PHASE_COMPLETE 1025 "اكتمل التثبيت. جاهز للإنهاء."
LangString SA_INSTALL_TARGET_PREFIX 1025 "مجلد الوجهة:"

LangString SA_FINISH_TITLE 1025 "أهلاً بك في القطيع!"
LangString SA_FINISH_HERO_T 1025 "جاهز للتشغيل"
LangString SA_FINISH_LAUNCH 1025 "تشغيل SecretArea Desktop الآن"
LangString SA_FINISH_BTN 1025 "&إنهاء"
LangString SA_FINISH_HINT 1025 "شكراً لانضمامك إلينا — اضغط إنهاء للتشغيل!"
LangString SA_SOUND_ON 1025 "الصوت: يعمل"
LangString SA_SOUND_OFF 1025 "الصوت: صامت"


; ---------------------------------------------------------------------------
; Variables (separated cleanly for Installer vs Uninstaller under -WX)
; ---------------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
  Var /GLOBAL saGdipToken
  Var /GLOBAL saAssetsReady
  Var /GLOBAL saNoSound
  Var /GLOBAL saMusicPlaying
  Var /GLOBAL saSoundToggleBtn
  Var /GLOBAL saReducedMotion
  Var /GLOBAL saSidebarCtrl
  Var /GLOBAL saSidebarBmp
  Var /GLOBAL saDividerCtrl
  Var /GLOBAL saHeaderAccentCtrl
  Var /GLOBAL saFooterDividerCtrl
  Var /GLOBAL saHeaderIcon
  Var /GLOBAL saDirStyledHwnd
  Var /GLOBAL saTitleFont
  Var /GLOBAL saCardTitleFont
  Var /GLOBAL saBoldFont
  Var /GLOBAL saSmallFont

  ; Dynamic page / GDI+ handles tracked & cleaned cleanly between pages
  Var /GLOBAL saDlg
  Var /GLOBAL saDlgW
  Var /GLOBAL saDlgH
  Var /GLOBAL saUsableW
  Var /GLOBAL saGapPx
  Var /GLOBAL saPadPx
  Var /GLOBAL saColW
  Var /GLOBAL saCol2X
  Var /GLOBAL saCol2W
  Var /GLOBAL saBoxX
  Var /GLOBAL saBoxY
  Var /GLOBAL saBoxW
  Var /GLOBAL saBoxH
  Var /GLOBAL saIconPx
  Var /GLOBAL saCardHwnd
  Var /GLOBAL saTmpIconPath
  Var /GLOBAL saTmpBmp
  Var /GLOBAL saTmpIcon
  Var /GLOBAL saTempBmp1
  Var /GLOBAL saTempBmp2
  Var /GLOBAL saTempBmp3
  Var /GLOBAL saTempBmp4
  Var /GLOBAL saTempBmp5
  Var /GLOBAL saTempBmp6
  Var /GLOBAL saTempBmp7
  Var /GLOBAL saTempIcon0
  Var /GLOBAL saTempIcon1
  Var /GLOBAL saTempIcon2
  Var /GLOBAL saTempIcon3
  Var /GLOBAL saTempIcon4
  Var /GLOBAL saTempIcon5
  Var /GLOBAL saTempIcon6

  ; Finish page controls & Finish button halo
  Var /GLOBAL saLaunchCheck
  Var /GLOBAL saShouldLaunch
  Var /GLOBAL saFinishHaloCtrl
  Var /GLOBAL saFinishHaloBmp
!else
  Var /GLOBAL saUnBoldFont
!endif

; ---------------------------------------------------------------------------
; Helper Macros
; ---------------------------------------------------------------------------
!macro SA_MapRect HWND X Y W H
  StrCpy $R1 0
  StrCpy $R2 0
  StrCpy $R3 0
  StrCpy $R4 0
  System::Call '*(i ${X}, i ${Y}, i ${W}, i ${H}) p.R9'
  ${If} $R9 != 0
    System::Call 'USER32::MapDialogRect(p ${HWND}, p R9) i.R0'
    ${If} $R0 != 0
      System::Call '*$R9(i.R1, i.R2, i.R3, i.R4)'
    ${EndIf}
    System::Free $R9
  ${EndIf}
!macroend

; Map right-pane control coordinates (X >= 178 in LTR, shifted by -178 in RTL parent
; so controls stay on the visual RIGHT while sidebar stays pinned on the visual LEFT)
!macro SA_MapRightRect HWND X Y W H
  ${If} $(^RTL) == 1
    !define /math _SA_RX ${X} - 178
    !insertmacro SA_MapRect ${HWND} ${_SA_RX} ${Y} ${W} ${H}
    !undef _SA_RX
  ${Else}
    !insertmacro SA_MapRect ${HWND} ${X} ${Y} ${W} ${H}
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER

!macro _SA_FREE_BMP VAR
  ${If} ${VAR} != 0
    System::Call 'GDI32::DeleteObject(p ${VAR})'
    StrCpy ${VAR} 0
  ${EndIf}
!macroend

!macro _SA_FREE_ICO VAR
  ${If} ${VAR} != 0
    System::Call 'USER32::DestroyIcon(p ${VAR})'
    StrCpy ${VAR} 0
  ${EndIf}
!macroend

!macro SA_RenderFeatureCard COL YPCT HPCT ICON_FILE TITLE_TXT OUT_BMP OUT_ICON
  ; Resolve exact non-overlapping pixel geometry strictly inside $saUsableW x $saDlgH
  ${If} ${COL} == 0
    StrCpy $saBoxX 0
    StrCpy $saBoxW $saColW
  ${Else}
    StrCpy $saBoxX $saCol2X
    StrCpy $saBoxW $saCol2W
  ${EndIf}
  IntOp $saBoxY $saDlgH * ${YPCT}
  IntOp $saBoxY $saBoxY / 1000
  IntOp $saBoxH $saDlgH * ${HPCT}
  IntOp $saBoxH $saBoxH / 1000

  IntOp $saIconPx $saBoxH * 46
  IntOp $saIconPx $saIconPx / 100
  ${If} $saIconPx < 18
    StrCpy $saIconPx 18
  ${EndIf}
  ${If} $saIconPx > 28
    StrCpy $saIconPx 28
  ${EndIf}

  IntOp $R1 $saBoxX + $saPadPx
  IntOp $R2 $saBoxH - $saIconPx
  IntOp $R2 $R2 / 2
  IntOp $R2 $saBoxY + $R2

  ; Create foreground controls BEFORE background bitmap and keep above bitmaps with WS_CLIPSIBLINGS
  ${NSD_CreateIcon} 0u 0u 16u 16u ""
  Pop $saCardHwnd
  SetCtlColors $saCardHwnd "" "171B2B"
  System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i $R1, i $R2, i $saIconPx, i $saIconPx, i 0x0010)'
  StrCpy $saTmpIconPath "${ICON_FILE}"
  Call SecretAreaLoadCardIcon
  StrCpy ${OUT_ICON} $saTmpIcon

  IntOp $R1 $R1 + $saIconPx
  IntOp $R1 $R1 + $saPadPx
  IntOp $R3 $saBoxX + $saBoxW
  IntOp $R3 $R3 - $R1
  IntOp $R3 $R3 - $saPadPx
  ${If} $R3 < 20
    StrCpy $R3 20
  ${EndIf}

  IntOp $R2 $saBoxY + 2
  IntOp $R4 $saBoxH - 4
  ${NSD_CreateLabel} 0u 0u 40u 12u "${TITLE_TXT}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $saBoldFont 0
  SetCtlColors $0 "F5F3FF" "171B2B"
  Push $0
  Call SecretAreaEnableSingleLineLabel
  System::Call 'USER32::SetWindowPos(p $0, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'

  ${NSD_CreateBitmap} 0u 0u 40u 20u ""
  Pop $saCardHwnd
  Call SecretAreaPrepBoxBitmapStyle
  StrCpy $R3 $saBoxW
  StrCpy $R4 $saBoxH
  StrCpy $R5 0
  StrCpy $R6 0xFF7000FF
  StrCpy $R7 0xFFFFC000
  Call SecretAreaBuildStyledBoxBmp
  StrCpy ${OUT_BMP} $saTmpBmp
  ${If} ${OUT_BMP} != 0
    SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} ${OUT_BMP}
  ${EndIf}
  System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i $saBoxX, i $saBoxY, i $saBoxW, i $saBoxH, i 0x0010)'
!macroend

; ---------------------------------------------------------------------------
; Pre-Init, Welcome, InstFiles, Finish Page Declarations
; ---------------------------------------------------------------------------
!macro preInit
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/LANG=" $R1
  ${IfNot} ${Errors}
    ${If} $R1 == "fr"
    ${OrIf} $R1 == "fr_FR"
    ${OrIf} $R1 == "1036"
      StrCpy $LANGUAGE 1036
    ${ElseIf} $R1 == "es"
    ${OrIf} $R1 == "es_ES"
    ${OrIf} $R1 == "3082"
      StrCpy $LANGUAGE 3082
    ${ElseIf} $R1 == "ar"
    ${OrIf} $R1 == "ar_SA"
    ${OrIf} $R1 == "1025"
      StrCpy $LANGUAGE 1025
    ${ElseIf} $R1 == "en"
    ${OrIf} $R1 == "en_US"
    ${OrIf} $R1 == "1033"
      StrCpy $LANGUAGE 1033
    ${EndIf}
  ${EndIf}

  StrCpy $saNoSound "0"
  ClearErrors
  ${GetOptions} $R0 "/NOSOUND" $R1
  ${IfNot} ${Errors}
    StrCpy $saNoSound "1"
  ${EndIf}
!macroend

!macro customWelcomePage
  PageEx custom
    PageCallbacks SecretAreaWelcomeShow SecretAreaWelcomeLeave
    Caption " "
  PageExEnd

  ; Hook Install Mode page shown immediately after Welcome
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SecretAreaInstallModeShow
!macroend

!macro customPageAfterChangeDir
  ; Do NOT redefine MUI_PAGE_CUSTOMFUNCTION_PRE (assistedInstaller.nsh sets instFilesPre)
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SecretAreaInstFilesShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE SecretAreaInstFilesLeave
!macroend

!macro customInstall
  ${IfNot} ${Silent}
    DetailPrint "$(SA_PHASE_FINALIZING)"
    DetailPrint "$(SA_PHASE_COMPLETE)"
  ${EndIf}
  SetAutoClose true
!macroend

!macro customFinishPage
  PageEx custom
    PageCallbacks SecretAreaFinishShow SecretAreaFinishLeave
    Caption " "
  PageExEnd
!macroend

; ---------------------------------------------------------------------------
; !macro customHeader runs AFTER MUI2, assistedInstaller.nsh, and addLangs
; so all $mui.* and $MultiUser.* variables exist for all functions.
; ---------------------------------------------------------------------------
!macro customHeader
  ShowInstDetails hide

  Section "-SecretAreaPrep"
    ${IfNot} ${Silent}
      DetailPrint "$(SA_PHASE_EXTRACTING)"
    ${EndIf}
  SectionEnd

  Function SecretAreaEnsureAssets
    ${If} $saAssetsReady == "1"
      Return
    ${EndIf}
    StrCpy $saAssetsReady "1"
    InitPluginsDir

    File "/oname=$PLUGINSDIR\sa-sidebar.png" "${SA_SIDEBAR_PNG_SRC}"
    File "/oname=$PLUGINSDIR\sa-sidebar.bmp" "${SA_SIDEBAR_BMP_SRC}"

    File "/oname=$PLUGINSDIR\sa-welcome.ico" "${SA_ICONS_DIR}\welcome.ico"
    File "/oname=$PLUGINSDIR\sa-install.ico" "${SA_ICONS_DIR}\install.ico"
    File "/oname=$PLUGINSDIR\sa-progress.ico" "${SA_ICONS_DIR}\progress.ico"
    File "/oname=$PLUGINSDIR\sa-completion.ico" "${SA_ICONS_DIR}\completion.ico"
    File "/oname=$PLUGINSDIR\sa-launcher.ico" "${SA_ICONS_DIR}\launcher.ico"
    File "/oname=$PLUGINSDIR\sa-downloads.ico" "${SA_ICONS_DIR}\downloads.ico"
    File "/oname=$PLUGINSDIR\sa-hardware.ico" "${SA_ICONS_DIR}\hardware.ico"
    File "/oname=$PLUGINSDIR\sa-performance.ico" "${SA_ICONS_DIR}\performance.ico"
    File "/oname=$PLUGINSDIR\sa-updates.ico" "${SA_ICONS_DIR}\updates.ico"
    File "/oname=$PLUGINSDIR\sa-settings.ico" "${SA_ICONS_DIR}\settings.ico"

    File "/oname=$PLUGINSDIR\sa-step.wav" "${SA_SOUNDS_DIR}\step.wav"
    File "/oname=$PLUGINSDIR\sa-click.wav" "${SA_SOUNDS_DIR}\click.wav"
    File "/oname=$PLUGINSDIR\sa-complete.wav" "${SA_SOUNDS_DIR}\complete.wav"
    File "/oname=$PLUGINSDIR\sa-ambient.wav" "${SA_SOUNDS_DIR}\ambient.wav"
  FunctionEnd

  Function SecretAreaPlaySound
    Exch $0
    ${If} $saNoSound == "1"
    ${OrIf} ${Silent}
    ${OrIf} $saReducedMotion == "1"
      Pop $0
      Return
    ${EndIf}
    ${If} ${FileExists} "$0"
      System::Call 'WINMM::PlaySoundW(w r0, p 0, i ${SA_SND_ASYNC_NODEFAULT}) i.r1'
    ${EndIf}
    Pop $0
  FunctionEnd

  Function SecretAreaPlayClick
    Push "$PLUGINSDIR\sa-click.wav"
    Call SecretAreaPlaySound
  FunctionEnd

  Function SecretAreaOnAudioClick
    Pop $0
    Call SecretAreaPlayClick
  FunctionEnd

  Function SecretAreaStartAmbientMusic
    ${If} $saNoSound == "1"
    ${OrIf} ${Silent}
    ${OrIf} $saReducedMotion == "1"
    ${OrIf} $saMusicPlaying == "1"
      Return
    ${EndIf}
    ${If} ${FileExists} "$PLUGINSDIR\sa-ambient.wav"
      System::Call 'WINMM::mciSendStringW(w "open $\"$PLUGINSDIR\sa-ambient.wav$\" type waveaudio alias sa_bgm", w "", i 0, p 0) i.r0'
      ${If} $0 == 0
        System::Call 'WINMM::mciSendStringW(w "play sa_bgm repeat", w "", i 0, p 0) i.r0'
        ${If} $0 == 0
          StrCpy $saMusicPlaying "1"
        ${Else}
          System::Call 'WINMM::mciSendStringW(w "close sa_bgm", w "", i 0, p 0)'
        ${EndIf}
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function SecretAreaStopAmbientMusic
    ${If} $saMusicPlaying == "1"
      System::Call 'WINMM::mciSendStringW(w "stop sa_bgm", w "", i 0, p 0)'
      System::Call 'WINMM::mciSendStringW(w "close sa_bgm", w "", i 0, p 0)'
      StrCpy $saMusicPlaying "0"
    ${EndIf}
  FunctionEnd

  Function SecretAreaOnToggleSound
    Pop $0
    ${If} $saNoSound == "1"
      StrCpy $saNoSound "0"
      Call SecretAreaStartAmbientMusic
      Call SecretAreaPlayClick
      ${If} $saSoundToggleBtn != 0
        SendMessage $saSoundToggleBtn ${WM_SETTEXT} 0 "STR:$(SA_SOUND_ON)"
      ${EndIf}
    ${Else}
      StrCpy $saNoSound "1"
      Call SecretAreaStopAmbientMusic
      ${If} $saSoundToggleBtn != 0
        SendMessage $saSoundToggleBtn ${WM_SETTEXT} 0 "STR:$(SA_SOUND_OFF)"
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function SecretAreaCreateSoundToggle
    Exch $R4
    Exch
    Exch $R2
    Push $0
    Push $1
    IntOp $0 $saUsableW - 76
    ${If} $0 < 0
      StrCpy $0 0
    ${EndIf}
    ${If} $saNoSound == "1"
      StrCpy $1 "$(SA_SOUND_OFF)"
    ${Else}
      StrCpy $1 "$(SA_SOUND_ON)"
    ${EndIf}
    ${NSD_CreateButton} 0u 0u 40u 14u "$1"
    Pop $saSoundToggleBtn
    ${If} $saSoundToggleBtn != 0
      SendMessage $saSoundToggleBtn ${WM_SETFONT} $saSmallFont 0
      System::Call 'UXTHEME::SetWindowTheme(p $saSoundToggleBtn, w "DarkMode_Explorer", p 0)'
      System::Call 'USER32::SetWindowPos(p $saSoundToggleBtn, p 0, i $0, i $R2, i 76, i $R4, i 0x0010)'
      ${NSD_OnClick} $saSoundToggleBtn SecretAreaOnToggleSound
    ${EndIf}
    Pop $1
    Pop $0
    Pop $R2
    Pop $R4
  FunctionEnd

  Function SecretAreaSetHeaderIcon
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    ${If} $mui.Header.Image != 0
    ${AndIf} ${FileExists} "$0"
      StrCpy $3 28
      System::Call '*(i,i,i,i) p.r2'
      ${If} $2 != 0
        System::Call 'USER32::GetClientRect(p $mui.Header.Image, p r2)'
        System::Call '*$2(i, i, i.r3, i.r4)'
        System::Free $2
        ${If} $4 < $3
          StrCpy $3 $4
        ${EndIf}
        ${If} $3 < 16
          StrCpy $3 28
        ${EndIf}
        ${If} $3 > 64
          StrCpy $3 64
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::LoadImageW(p 0, w r0, i ${SA_IMAGE_ICON}, i r3, i r3, i ${SA_LR_LOADFROMFILE}) p.r1'
      ${If} $1 != 0
        SendMessage $mui.Header.Image ${SA_STM_SETICON} $1 0
        ShowWindow $mui.Header.Image ${SW_SHOW}
        System::Call 'USER32::InvalidateRect(p $mui.Header.Image, p 0, i 1)'
        ${If} $saHeaderIcon != 0
          System::Call 'USER32::DestroyIcon(p $saHeaderIcon)'
        ${EndIf}
        StrCpy $saHeaderIcon $1
      ${EndIf}
    ${EndIf}
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaSnapPageTo1018
    Exch $0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    ${If} $0 != 0
      !insertmacro SA_MapRightRect $HWNDPARENT 186 44 262 166
      System::Call 'USER32::SetWindowPos(p r0, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    ${EndIf}
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $0
  FunctionEnd

  Function SecretAreaHideHeaderSubText
    ${If} $mui.Header.SubText != 0
      SendMessage $mui.Header.SubText ${WM_SETTEXT} 0 "STR:"
      ShowWindow $mui.Header.SubText ${SW_HIDE}
      EnableWindow $mui.Header.SubText 0
    ${EndIf}
  FunctionEnd

  Function SecretAreaSetHeaderTitle
    Exch $0
    Push $1
    Push $R1
    Push $R2
    Push $R3
    Push $R4

    ${If} $mui.Header.Background != 0
      System::Call 'USER32::GetWindowLongW(p $mui.Header.Background, i -16) i.r1'
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $mui.Header.Background, i -16, i r1)'
      System::Call 'USER32::SetWindowPos(p $mui.Header.Background, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    ${If} $mui.Header.Text != 0
      SendMessage $mui.Header.Text ${WM_SETTEXT} 0 "STR:$0"
      SetCtlColors $mui.Header.Text "F5F3FF" "171B2B"
      SendMessage $mui.Header.Text ${WM_SETFONT} $saCardTitleFont 0
      EnableWindow $mui.Header.Text 1
      ShowWindow $mui.Header.Text ${SW_SHOW}

      Push $mui.Header.Text
      Call SecretAreaEnableSingleLineLabel

      !insertmacro SA_MapRightRect $HWNDPARENT 214 11 234 16
      System::Call 'USER32::SetWindowPos(p $mui.Header.Text, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'USER32::InvalidateRect(p $mui.Header.Text, p 0, i 1)'
    ${EndIf}

    ${If} $mui.Header.Image != 0
      System::Call 'USER32::SetWindowPos(p $mui.Header.Image, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p $mui.Header.Image, p 0, i 1)'
    ${EndIf}

    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaMeasureClient
    Exch $0
    Push $1
    Push $2
    Push $3
    StrCpy $saDlgW 392
    StrCpy $saDlgH 270
    ${If} $0 != 0
      System::Call '*(i,i,i,i) p.r1'
      ${If} $1 != 0
        System::Call 'USER32::GetClientRect(p r0, p r1) i.r2'
        ${If} $2 != 0
          System::Call '*$1(i, i, i.r2, i.r3)'
          ${If} $2 > 100
          ${AndIf} $3 > 100
            StrCpy $saDlgW $2
            StrCpy $saDlgH $3
          ${EndIf}
        ${EndIf}
        System::Free $1
      ${EndIf}
    ${EndIf}

    IntOp $saUsableW $saDlgW - 1
    IntOp $saGapPx $saUsableW * 4
    IntOp $saGapPx $saGapPx / 100
    ${If} $saGapPx < 10
      StrCpy $saGapPx 10
    ${EndIf}

    IntOp $saPadPx $saUsableW * 25
    IntOp $saPadPx $saPadPx / 1000
    ${If} $saPadPx < 7
      StrCpy $saPadPx 7
    ${EndIf}
    ${If} $saPadPx > 14
      StrCpy $saPadPx 14
    ${EndIf}

    IntOp $saColW $saUsableW - $saGapPx
    IntOp $saColW $saColW / 2
    IntOp $saCol2X $saColW + $saGapPx
    IntOp $saCol2W $saUsableW - $saCol2X

    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaEnableNoPrefix
    Exch $0
    Push $1
    ${If} $0 != 0
      System::Call 'USER32::GetWindowLongW(p r0, i -16) i.r1'
      IntOp $1 $1 | ${SA_SS_NOPREFIX}
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p r0, i -16, i r1)'
    ${EndIf}
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaEnableSingleLineLabel
    Exch $0
    Push $1
    ${If} $0 != 0
      System::Call 'USER32::GetWindowLongW(p r0, i -16) i.r1'
      IntOp $1 $1 | ${SA_SS_NOPREFIX}
      IntOp $1 $1 | ${SA_SS_CENTERIMAGE}
      IntOp $1 $1 | ${SA_SS_ENDELLIPSIS}
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p r0, i -16, i r1)'
    ${EndIf}
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaPrepBoxBitmapStyle
    Push $0
    ${If} $saCardHwnd != 0
      System::Call 'USER32::GetWindowLongW(p $saCardHwnd, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
      System::Call 'USER32::SetWindowLongW(p $saCardHwnd, i -16, i r0)'
    ${EndIf}
    Pop $0
  FunctionEnd

  Function SecretAreaLoadCardIcon
    Push $0
    Push $1
    Push $2
    Push $3
    StrCpy $saTmpIcon 0
    ${If} $saCardHwnd != 0
    ${AndIf} ${FileExists} "$saTmpIconPath"
      System::Call 'USER32::GetWindowLongW(p $saCardHwnd, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      IntOp $0 $0 | ${SA_SS_ICON}
      IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $saCardHwnd, i -16, i r0)'

      StrCpy $2 20
      System::Call '*(i,i,i,i) p.r1'
      ${If} $1 != 0
        System::Call 'USER32::GetClientRect(p $saCardHwnd, p r1)'
        System::Call '*$1(i, i, i.r2, i.r3)'
        System::Free $1
        ${If} $3 < $2
          StrCpy $2 $3
        ${EndIf}
        ${If} $2 < 16
          StrCpy $2 20
        ${EndIf}
        ${If} $2 > 64
          StrCpy $2 64
        ${EndIf}
      ${EndIf}

      System::Call 'USER32::LoadImageW(p 0, w "$saTmpIconPath", i ${SA_IMAGE_ICON}, i r2, i r2, i ${SA_LR_LOADFROMFILE}) p.r0'
      ${If} $0 != 0
        SendMessage $saCardHwnd ${SA_STM_SETICON} $0 0
        ShowWindow $saCardHwnd ${SW_SHOW}
        System::Call 'USER32::InvalidateRect(p $saCardHwnd, p 0, i 1)'
        StrCpy $saTmpIcon $0
      ${EndIf}
    ${EndIf}
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaBuildStyledBoxBmp
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $R8
    Push $R9

    StrCpy $saTmpBmp 0
    StrCpy $3 0
    StrCpy $4 0
    StrCpy $5 0
    StrCpy $6 0
    ${If} $saGdipToken != 0
    ${AndIf} $R3 > 4
    ${AndIf} $R4 > 4
      System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R3, i R4, i 0, i 0x0026200A, p 0, *p.r3) i.r5'
      ${If} $5 == 0
      ${AndIf} $3 != 0
        StrCpy $5 0
        System::Call 'gdiplus::GdipGetImageGraphicsContext(p r3, *p.r4) i.r5'
        ${If} $5 == 0
        ${AndIf} $4 != 0
          System::Call 'gdiplus::GdipSetSmoothingMode(p r4, i 4)'
          System::Call 'gdiplus::GdipGraphicsClear(p r4, i 0xFF090B18)'

          ; Rounded outer border (radius=6px, diameter=12px) using pure integer GDI+ calls
          StrCpy $0 6
          ${If} $R3 < 18
          ${OrIf} $R4 < 18
            StrCpy $0 2
          ${EndIf}
          IntOp $1 $0 * 2
          IntOp $2 $R3 - $1
          IntOp $7 $R4 - $1

          StrCpy $5 0
          System::Call 'gdiplus::GdipCreateSolidFill(i R6, *p.r5) i.R9'
          ${If} $R9 == 0
          ${AndIf} $5 != 0
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i 0, i 0, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i r2, i 0, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i 0, i r7, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i r2, i r7, i r1, i r1)'
            IntOp $6 $R3 - $1
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i r0, i 0, i r6, i R4)'
            IntOp $R8 $R4 - $1
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 0, i r0, i R3, i R8)'
            System::Call 'gdiplus::GdipDeleteBrush(p r5)'
          ${EndIf}

          ; Inner rounded card surface (#171B2B inset by 1px)
          IntOp $0 $0 - 1
          ${If} $0 < 1
            StrCpy $0 1
          ${EndIf}
          IntOp $1 $0 * 2
          IntOp $6 $R3 - 2
          IntOp $R8 $R4 - 2
          IntOp $2 $6 - $1
          IntOp $2 $2 + 1
          IntOp $7 $R8 - $1
          IntOp $7 $7 + 1

          StrCpy $5 0
          System::Call 'gdiplus::GdipCreateSolidFill(i 0xFF171B2B, *p.r5) i.R9'
          ${If} $R9 == 0
          ${AndIf} $5 != 0
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i 1, i 1, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i r2, i 1, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i 1, i r7, i r1, i r1)'
            System::Call 'gdiplus::GdipFillEllipseI(p r4, p r5, i r2, i r7, i r1, i r1)'
            IntOp $2 $6 - $1
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i r0, i 1, i r2, i R8)'
            IntOp $7 $R8 - $1
            IntOp $0 $0 + 1
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 1, i r0, i r6, i r7)'
            System::Call 'gdiplus::GdipDeleteBrush(p r5)'
          ${EndIf}

          ; Optional top accent highlight bar clipped cleanly inside rounded corners
          ${If} $R5 > 0
            StrCpy $5 0
            System::Call 'gdiplus::GdipCreateSolidFill(i R7, *p.r5) i.R9'
            ${If} $R9 == 0
            ${AndIf} $5 != 0
              IntOp $6 $R3 - 10
              ${If} $6 > 4
                System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 5, i 0, i r6, i R5)'
              ${Else}
                System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 1, i 0, i R3, i R5)'
              ${EndIf}
              System::Call 'gdiplus::GdipDeleteBrush(p r5)'
            ${EndIf}
          ${EndIf}

          System::Call 'gdiplus::GdipDeleteGraphics(p r4)'
        ${EndIf}
        StrCpy $6 0
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r3, *p.r6, i 0xFF090B18) i.r5'
        ${If} $5 == 0
        ${AndIf} $6 != 0
          StrCpy $saTmpBmp $6
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r3)'
      ${EndIf}
    ${EndIf}

    Pop $R9
    Pop $R8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaRenderSidebarBitmap
    Exch $1
    Exch
    Exch $0
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $R5
    Push $R6
    Push $R7
    Push $R8
    Push $R9

    StrCpy $7 0
    StrCpy $2 0
    StrCpy $3 0
    StrCpy $4 0
    StrCpy $5 0
    StrCpy $6 0
    ${If} $saGdipToken != 0
    ${AndIf} $0 > 0
    ${AndIf} $1 > 0
    ${AndIf} ${FileExists} "$PLUGINSDIR\sa-sidebar.png"
      System::Call 'gdiplus::GdipCreateBitmapFromFile(w "$PLUGINSDIR\sa-sidebar.png", *p.r2) i.r5'
      ${If} $5 == 0
      ${AndIf} $2 != 0
        System::Call 'gdiplus::GdipGetImageWidth(p r2, *i.r3)'
        System::Call 'gdiplus::GdipGetImageHeight(p r2, *i.r4)'
        ${If} $3 > 0
        ${AndIf} $4 > 0
          IntOp $R5 $3 * $1
          IntOp $R6 $0 * $4
          ${If} $R5 > $R6
            IntOp $R7 $4 * $0
            IntOp $R7 $R7 / $1
            IntOp $R8 $3 - $R7
            IntOp $R8 $R8 / 2
            StrCpy $R9 0
            StrCpy $R5 $4
          ${Else}
            StrCpy $R7 $3
            IntOp $R5 $3 * $1
            IntOp $R5 $R5 / $0
            ${If} $R5 > $4
              StrCpy $R5 $4
            ${EndIf}
            StrCpy $R8 0
            IntOp $R9 $4 - $R5
            IntOp $R9 $R9 * 28
            IntOp $R9 $R9 / 100
          ${EndIf}

          System::Call 'gdiplus::GdipCreateBitmapFromScan0(i r0, i r1, i 0, i 0x0026200A, p 0, *p.r5) i.r6'
          ${If} $6 == 0
          ${AndIf} $5 != 0
            StrCpy $6 0
            System::Call 'gdiplus::GdipGetImageGraphicsContext(p r5, *p.r6) i.r4'
            ${If} $4 == 0
            ${AndIf} $6 != 0
              System::Call 'gdiplus::GdipGraphicsClear(p r6, i 0xFF090B18)'
              System::Call 'gdiplus::GdipSetInterpolationMode(p r6, i 7)'
              System::Call 'gdiplus::GdipSetPixelOffsetMode(p r6, i 4)'
              System::Call 'gdiplus::GdipDrawImageRectRectI(p r6, p r2, i 0, i 0, i r0, i r1, i R8, i R9, i R7, i R5, i 2, p 0, p 0, p 0)'
              System::Call 'gdiplus::GdipDeleteGraphics(p r6)'
            ${EndIf}
            System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r5, *p.r7, i 0xFF090B18) i.r6'
            ${If} $6 != 0
              StrCpy $7 0
            ${EndIf}
            System::Call 'gdiplus::GdipDisposeImage(p r5)'
          ${EndIf}
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r2)'
      ${EndIf}
    ${EndIf}

    ${If} $7 == 0
    ${AndIf} ${FileExists} "$PLUGINSDIR\sa-sidebar.bmp"
      System::Call 'USER32::LoadImageW(p 0, w "$PLUGINSDIR\sa-sidebar.bmp", i ${IMAGE_BITMAP}, i r0, i r1, i ${SA_LR_LOADFROMFILE}) p.r7'
    ${EndIf}

    StrCpy $saTmpBmp $7
    Pop $R9
    Pop $R8
    Pop $R7
    Pop $R6
    Pop $R5
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $0
    Pop $1
    Push $saTmpBmp
  FunctionEnd

  Function SecretAreaCleanupPageGdi
    StrCpy $saSoundToggleBtn 0
    !insertmacro _SA_FREE_BMP $saTempBmp1
    !insertmacro _SA_FREE_BMP $saTempBmp2
    !insertmacro _SA_FREE_BMP $saTempBmp3
    !insertmacro _SA_FREE_BMP $saTempBmp4
    !insertmacro _SA_FREE_BMP $saTempBmp5
    !insertmacro _SA_FREE_BMP $saTempBmp6
    !insertmacro _SA_FREE_BMP $saTempBmp7

    !insertmacro _SA_FREE_ICO $saTempIcon0
    !insertmacro _SA_FREE_ICO $saTempIcon1
    !insertmacro _SA_FREE_ICO $saTempIcon2
    !insertmacro _SA_FREE_ICO $saTempIcon3
    !insertmacro _SA_FREE_ICO $saTempIcon4
    !insertmacro _SA_FREE_ICO $saTempIcon5
    !insertmacro _SA_FREE_ICO $saTempIcon6
  FunctionEnd

  Function SecretAreaGuiInit
    Call SecretAreaEnsureAssets

    StrCpy $saReducedMotion "0"
    StrCpy $0 1
    System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETCLIENTAREAANIMATION}, i 0, *i 1 .r0, i 0) i.r1'
    ${If} $1 != 0
    ${AndIf} $0 == 0
      StrCpy $saReducedMotion "1"
    ${EndIf}

    StrCpy $saGdipToken 0
    StrCpy $2 0
    System::Call '*(i 1, p 0, i 0, i 0) p.r1'
    ${If} $1 != 0
      System::Call 'gdiplus::GdiplusStartup(*p.r2, p r1, p 0) i.r0'
      System::Free $1
      ${If} $0 == 0
      ${AndIf} $2 != 0
        StrCpy $saGdipToken $2
      ${EndIf}
    ${EndIf}

    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i.r0'
    ${If} $0 != 0
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'
    ${EndIf}

    CreateFont $saTitleFont "$(^Font)" "12" "700"
    CreateFont $saCardTitleFont "$(^Font)" "10" "700"
    CreateFont $saBoldFont "$(^Font)" "8" "700"
    CreateFont $saSmallFont "$(^Font)" "8" "400"

    !insertmacro SA_MapRect $HWNDPARENT 0 0 456 246
    StrCpy $R5 $R3
    StrCpy $R6 $R4

    ${If} $R5 > 100
    ${AndIf} $R6 > 100
      System::Call '*(i,i,i,i) p.r1'
      System::Call '*(i,i,i,i) p.r2'
      ${If} $1 != 0
      ${AndIf} $2 != 0
        System::Call 'USER32::GetWindowRect(p $HWNDPARENT, p r1)'
        System::Call 'USER32::GetClientRect(p $HWNDPARENT, p r2)'
        System::Call '*$1(i.r3, i.r4, i.r5, i.r6)'
        System::Call '*$2(i, i, i.r7, i.r8)'

        IntOp $5 $5 - $3
        IntOp $6 $6 - $4
        IntOp $7 $5 - $7
        IntOp $8 $6 - $8
        IntOp $R7 $R5 + $7
        IntOp $R8 $R6 + $8

        IntOp $5 $5 - $R7
        IntOp $5 $5 / 2
        IntOp $3 $3 + $5
        IntOp $6 $6 - $R8
        IntOp $6 $6 / 2
        IntOp $4 $4 + $6
        ${If} $3 < 16
          StrCpy $3 16
        ${EndIf}
        ${If} $4 < 16
          StrCpy $4 16
        ${EndIf}
        System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i R7, i R8, i 0x0014)'
      ${EndIf}
      ${If} $1 != 0
        System::Free $1
      ${EndIf}
      ${If} $2 != 0
        System::Free $2
      ${EndIf}
    ${EndIf}

    SetCtlColors $HWNDPARENT "F5F3FF" "090B18"

    !insertmacro SA_MapRect $HWNDPARENT 0 0 178 246
    StrCpy $R7 $R3
    StrCpy $R8 $R4
    ${If} $(^RTL) == 1
      IntOp $R1 $R5 - $R7
    ${Else}
      StrCpy $R1 0
    ${EndIf}

    System::Call 'USER32::CreateWindowExW(i ${SA_WS_EX_NOINHERITLAYOUT}, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_SS_BITMAP}, i R1, i 0, i R7, i R8, p $HWNDPARENT, p 2001, p 0, p 0) p.s'
    Pop $saSidebarCtrl
    Push $R7
    Push $R8
    Call SecretAreaRenderSidebarBitmap
    Pop $saSidebarBmp
    ${If} $saSidebarCtrl != 0
      ${If} $saSidebarBmp != 0
        SendMessage $saSidebarCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saSidebarBmp
      ${Else}
        SetCtlColors $saSidebarCtrl "" "090B18"
      ${EndIf}
    ${EndIf}

    ${If} $(^RTL) == 1
      IntOp $R1 $R5 - $R7
      IntOp $R1 $R1 - 1
    ${Else}
      StrCpy $R1 $R7
    ${EndIf}
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}, i R1, i 0, i 1, i R8, p $HWNDPARENT, p 2002, p 0, p 0) p.s'
    Pop $saDividerCtrl
    ${If} $saDividerCtrl != 0
      SetCtlColors $saDividerCtrl "7000FF" "7000FF"
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 178 0 278 38
    SetCtlColors $mui.Header.Background "" "171B2B"
    System::Call 'USER32::GetWindowLongW(p $mui.Header.Background, i -16) i.r0'
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $mui.Header.Background, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $mui.Header.Background, p 1, i R1, i R2, i R3, i R4, i 0x0010)'

    StrCpy $R2 $R4
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}, i R1, i R2, i R3, i 1, p $HWNDPARENT, p 2003, p 0, p 0) p.s'
    Pop $saHeaderAccentCtrl
    ${If} $saHeaderAccentCtrl != 0
      SetCtlColors $saHeaderAccentCtrl "7000FF" "7000FF"
      System::Call 'USER32::SetWindowPos(p $saHeaderAccentCtrl, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 188 9 20 20
    SetCtlColors $mui.Header.Image "" "171B2B"
    System::Call 'USER32::SetWindowPos(p $mui.Header.Image, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    System::Call 'USER32::GetWindowLongW(p $mui.Header.Image, i -16) i.r0'
    IntOp $0 $0 & 0xFFFFFFE0
    IntOp $0 $0 | ${SA_SS_ICON}
    IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $mui.Header.Image, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $mui.Header.Image, p 0, i 0, i 0, i 0, i 0, i 0x0033)'

    !insertmacro SA_MapRightRect $HWNDPARENT 214 11 234 16
    SetCtlColors $mui.Header.Text "F5F3FF" "171B2B"
    SendMessage $mui.Header.Text ${WM_SETFONT} $saCardTitleFont 0
    Push $mui.Header.Text
    Call SecretAreaEnableSingleLineLabel
    System::Call 'USER32::SetWindowPos(p $mui.Header.Text, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    Call SecretAreaHideHeaderSubText

    ShowWindow $mui.Line.Standard ${SW_HIDE}
    ShowWindow $mui.Line.FullWindow ${SW_HIDE}

    GetDlgItem $1 $HWNDPARENT 1018
    ${If} $1 != 0
      !insertmacro SA_MapRightRect $HWNDPARENT 186 44 262 166
      System::Call 'USER32::SetWindowPos(p r1, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 178 215 278 1
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}, i R1, i R2, i R3, i 1, p $HWNDPARENT, p 2004, p 0, p 0) p.s'
    Pop $saFooterDividerCtrl
    ${If} $saFooterDividerCtrl != 0
      SetCtlColors $saFooterDividerCtrl "171B2B" "171B2B"
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 186 225 108 12
    SetCtlColors $mui.Branding.Text "9D7BFF" "090B18"
    System::Call 'USER32::SetWindowPos(p $mui.Branding.Text, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    ShowWindow $mui.Branding.Background ${SW_HIDE}

    !insertmacro SA_MapRightRect $HWNDPARENT 296 223 49 16
    System::Call 'USER32::SetWindowPos(p $mui.Button.Back, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Back, w "DarkMode_Explorer", p 0)'

    !insertmacro SA_MapRightRect $HWNDPARENT 349 223 49 16
    System::Call 'USER32::SetWindowPos(p $mui.Button.Next, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Next, w "DarkMode_Explorer", p 0)'
    SendMessage $mui.Button.Next ${WM_SETFONT} $saBoldFont 0

    !insertmacro SA_MapRightRect $HWNDPARENT 402 223 49 16
    System::Call 'USER32::SetWindowPos(p $mui.Button.Cancel, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Cancel, w "DarkMode_Explorer", p 0)'

    Call SecretAreaStartAmbientMusic
  FunctionEnd

  Function .onGUIEnd
    Call SecretAreaStopAmbientMusic
    Call SecretAreaCleanupPageGdi
    ${If} $saSidebarBmp != 0
      System::Call 'GDI32::DeleteObject(p $saSidebarBmp)'
      StrCpy $saSidebarBmp 0
    ${EndIf}
    ${If} $saFinishHaloBmp != 0
      System::Call 'GDI32::DeleteObject(p $saFinishHaloBmp)'
      StrCpy $saFinishHaloBmp 0
    ${EndIf}
    ${If} $saHeaderIcon != 0
      System::Call 'USER32::DestroyIcon(p $saHeaderIcon)'
      StrCpy $saHeaderIcon 0
    ${EndIf}
    ${If} $saTitleFont != 0
      System::Call 'GDI32::DeleteObject(p $saTitleFont)'
      StrCpy $saTitleFont 0
    ${EndIf}
    ${If} $saCardTitleFont != 0
      System::Call 'GDI32::DeleteObject(p $saCardTitleFont)'
      StrCpy $saCardTitleFont 0
    ${EndIf}
    ${If} $saBoldFont != 0
      System::Call 'GDI32::DeleteObject(p $saBoldFont)'
      StrCpy $saBoldFont 0
    ${EndIf}
    ${If} $saSmallFont != 0
      System::Call 'GDI32::DeleteObject(p $saSmallFont)'
      StrCpy $saSmallFont 0
    ${EndIf}
    ${If} $saGdipToken != 0
      System::Call 'gdiplus::GdiplusShutdown(p $saGdipToken)'
      StrCpy $saGdipToken 0
    ${EndIf}
  FunctionEnd

  Function .onVerifyInstDir
    FindWindow $0 "#32770" "" $HWNDPARENT
    ${If} $0 == 0
      Return
    ${EndIf}
    GetDlgItem $1 $0 1019
    ${If} $1 == 0
      Return
    ${EndIf}
    ${If} $saDirStyledHwnd == $0
      Return
    ${EndIf}
    StrCpy $saDirStyledHwnd $0

    Call SecretAreaCleanupPageGdi

    Push "$PLUGINSDIR\sa-install.ico"
    Call SecretAreaSetHeaderIcon
    Push "$(SA_DIRECTORY_HEADER_TITLE)"
    Call SecretAreaSetHeaderTitle
    Call SecretAreaHideHeaderSubText

    SetCtlColors $0 "F5F3FF" "090B18"

    Push $0
    Call SecretAreaSnapPageTo1018
    Push $0
    Call SecretAreaMeasureClient

    ; Clean up any previously injected directory cards if revisiting Back -> Next
    GetDlgItem $2 $0 4001
    ${If} $2 != 0
      System::Call 'USER32::DestroyWindow(p r2)'
    ${EndIf}
    GetDlgItem $2 $0 4002
    ${If} $2 != 0
      System::Call 'USER32::DestroyWindow(p r2)'
    ${EndIf}
    GetDlgItem $2 $0 4003
    ${If} $2 != 0
      System::Call 'USER32::DestroyWindow(p r2)'
    ${EndIf}

    GetDlgItem $2 $0 1006
    ${If} $2 != 0
      IntOp $R4 $saDlgH * 175
      IntOp $R4 $R4 / 1000
      Push $2
      Call SecretAreaEnableNoPrefix
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 2, i $saUsableW, i $R4, i 0x0010)'
      SetCtlColors $2 "C4B5FD" "090B18"
    ${EndIf}

    ; Extract Destination Folder group caption, hide jagged white GroupBox (1020), and render rounded card (4001)
    StrCpy $3 "Destination Folder"
    GetDlgItem $2 $0 1020
    ${If} $2 != 0
      System::Call 'USER32::SendMessageW(p r2, i 0x000D, i 128, w.r3)'
      ShowWindow $2 ${SW_HIDE}
    ${EndIf}

    IntOp $saBoxY $saDlgH * 215
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 330
    IntOp $saBoxH $saBoxH / 1000

    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxH * 18
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    IntOp $R3 $saUsableW - $saPadPx
    IntOp $R3 $R3 - $saPadPx
    IntOp $R4 $saBoxH * 22
    IntOp $R4 $R4 / 100
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w r3, i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}|${SA_SS_CENTERIMAGE}|${SA_SS_ENDELLIPSIS}, i $R1, i $R2, i $R3, i $R4, p r0, p 4003, p 0, p 0) p.s'
    Pop $2
    ${If} $2 != 0
      SendMessage $2 ${WM_SETFONT} $saBoldFont 0
      SetCtlColors $2 "FFC000" "171B2B"
    ${EndIf}

    GetDlgItem $2 $0 1019
    ${If} $2 != 0
      StrCpy $R1 $saPadPx
      IntOp $R2 $saBoxH * 50
      IntOp $R2 $R2 / 100
      IntOp $R2 $saBoxY + $R2
      IntOp $R3 $saUsableW * 70
      IntOp $R3 $R3 / 100
      IntOp $R4 $saBoxH * 27
      IntOp $R4 $R4 / 100
      System::Call 'USER32::GetWindowLongW(p r2, i -16) i.r3'
      IntOp $3 $3 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p r2, i -16, i r3)'
      System::Call 'USER32::SetWindowPos(p r2, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
      SetCtlColors $2 "F5F3FF" "090B18"
    ${EndIf}

    GetDlgItem $2 $0 1001
    ${If} $2 != 0
      IntOp $R1 $saUsableW * 76
      IntOp $R1 $R1 / 100
      IntOp $R2 $saBoxH * 47
      IntOp $R2 $R2 / 100
      IntOp $R2 $saBoxY + $R2
      IntOp $R3 $saUsableW - $R1
      IntOp $R3 $R3 - $saPadPx
      IntOp $R4 $saBoxH * 33
      IntOp $R4 $R4 / 100
      System::Call 'USER32::GetWindowLongW(p r2, i -16) i.r3'
      IntOp $3 $3 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p r2, i -16, i r3)'
      System::Call 'USER32::SetWindowPos(p r2, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p r2, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i 0, i $saBoxY, i $saUsableW, i $saBoxH, p r0, p 4001, p 0, p 0) p.s'
    Pop $saCardHwnd
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saCardHwnd != 0
    ${AndIf} $saTempBmp1 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
      System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'
    ${EndIf}

    ; Storage capacity metrics rounded card (4002) behind Space required (1023) & Space available (1024)
    IntOp $saBoxY $saDlgH * 595
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 270
    IntOp $saBoxH $saBoxH / 1000

    GetDlgItem $2 $0 1023
    ${If} $2 != 0
      StrCpy $R1 $saPadPx
      IntOp $R2 $saBoxH * 18
      IntOp $R2 $R2 / 100
      IntOp $R2 $saBoxY + $R2
      IntOp $R3 $saUsableW - $saPadPx
      IntOp $R3 $R3 - $saPadPx
      IntOp $R4 $saBoxH * 30
      IntOp $R4 $R4 / 100
      Push $2
      Call SecretAreaEnableNoPrefix
      System::Call 'USER32::SetWindowPos(p r2, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
      SetCtlColors $2 "C4B5FD" "171B2B"
    ${EndIf}

    GetDlgItem $2 $0 1024
    ${If} $2 != 0
      StrCpy $R1 $saPadPx
      IntOp $R2 $saBoxH * 54
      IntOp $R2 $R2 / 100
      IntOp $R2 $saBoxY + $R2
      IntOp $R3 $saUsableW - $saPadPx
      IntOp $R3 $R3 - $saPadPx
      IntOp $R4 $saBoxH * 30
      IntOp $R4 $R4 / 100
      Push $2
      Call SecretAreaEnableNoPrefix
      System::Call 'USER32::SetWindowPos(p r2, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
      SetCtlColors $2 "FFC000" "171B2B"
    ${EndIf}

    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i 0, i $saBoxY, i $saUsableW, i $saBoxH, p r0, p 4002, p 0, p 0) p.s'
    Pop $saCardHwnd
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 0
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFF7000FF
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp2 $saTmpBmp
    ${If} $saCardHwnd != 0
    ${AndIf} $saTempBmp2 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp2
      System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'
    ${EndIf}

    GetDlgItem $2 $0 4003
    ${If} $2 != 0
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r2, p 0, i 1)'
    ${EndIf}
    GetDlgItem $2 $0 1019
    ${If} $2 != 0
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r2, p 0, i 1)'
    ${EndIf}
    GetDlgItem $2 $0 1001
    ${If} $2 != 0
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}
    GetDlgItem $2 $0 1023
    ${If} $2 != 0
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r2, p 0, i 1)'
    ${EndIf}
    GetDlgItem $2 $0 1024
    ${If} $2 != 0
      System::Call 'USER32::SetWindowPos(p r2, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r2, p 0, i 1)'
    ${EndIf}

    Push "$PLUGINSDIR\sa-step.wav"
    Call SecretAreaPlaySound
  FunctionEnd

  Function SecretAreaWelcomeShow
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi

    !insertmacro MUI_HEADER_TEXT "$(SA_WELCOME_TITLE)" ""
    Push "$PLUGINSDIR\sa-welcome.ico"
    Call SecretAreaSetHeaderIcon
    Push "$(SA_WELCOME_BRAND_TITLE)"
    Call SecretAreaSetHeaderTitle
    Call SecretAreaHideHeaderSubText

    nsDialogs::Create 1018
    Pop $saDlg
    ${If} $saDlg == error
      Abort
    ${EndIf}
    SetCtlColors $saDlg "F5F3FF" "090B18"

    Push $saDlg
    Call SecretAreaMeasureClient

    ; Hero card bounds: Y=2%, H=20% (Icon + single concise Title only)
    IntOp $saBoxY $saDlgH * 20
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 200
    IntOp $saBoxH $saBoxH / 1000
    IntOp $saIconPx $saBoxH * 52
    IntOp $saIconPx $saIconPx / 100
    ${If} $saIconPx < 20
      StrCpy $saIconPx 20
    ${EndIf}
    ${If} $saIconPx > 32
      StrCpy $saIconPx 32
    ${EndIf}

    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxH - $saIconPx
    IntOp $R2 $R2 / 2
    IntOp $R2 $saBoxY + $R2

    ; Create foreground controls BEFORE hero bitmap so WS_CLIPSIBLINGS never clips them
    ${NSD_CreateIcon} 0u 0u 18u 18u ""
    Pop $saCardHwnd
    SetCtlColors $saCardHwnd "" "171B2B"
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i $R1, i $R2, i $saIconPx, i $saIconPx, i 0x0010)'
    StrCpy $saTmpIconPath "$PLUGINSDIR\sa-welcome.ico"
    Call SecretAreaLoadCardIcon
    StrCpy $saTempIcon0 $saTmpIcon

       IntOp $R1 $saPadPx + $saIconPx
    IntOp $R1 $R1 + $saPadPx
    IntOp $R3 $saUsableW - $R1
    IntOp $R3 $R3 - $saPadPx

    ; Keep only the concise hero title beside the Welcome icon.
    IntOp $R2 $saBoxH - 18
    IntOp $R2 $R2 / 2
    IntOp $R2 $saBoxY + $R2
    StrCpy $R4 18
    ${NSD_CreateLabel} 0u 0u 40u 18u "$(SA_WELCOME_HERO_T)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saCardTitleFont 0
    SetCtlColors $0 "C4B5FD" "171B2B"
    Push $0
    Call SecretAreaEnableSingleLineLabel
    System::Call 'USER32::SetWindowPos(p $0, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'

    ${NSD_CreateBitmap} 0u 0u 40u 20u ""
    Pop $saCardHwnd
    Call SecretAreaPrepBoxBitmapStyle
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saTempBmp1 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'

    !insertmacro SA_RenderFeatureCard 0 260 190 "$PLUGINSDIR\sa-launcher.ico"    "$(SA_FEAT_LAUNCHER_T)"  $saTempBmp2 $saTempIcon1
    !insertmacro SA_RenderFeatureCard 1 260 190 "$PLUGINSDIR\sa-downloads.ico"   "$(SA_FEAT_DOWNLOADS_T)" $saTempBmp3 $saTempIcon2
    !insertmacro SA_RenderFeatureCard 0 480 190 "$PLUGINSDIR\sa-hardware.ico"    "$(SA_FEAT_HARDWARE_T)"  $saTempBmp4 $saTempIcon3
    !insertmacro SA_RenderFeatureCard 1 480 190 "$PLUGINSDIR\sa-performance.ico" "$(SA_FEAT_PERF_T)"      $saTempBmp5 $saTempIcon4
    !insertmacro SA_RenderFeatureCard 0 700 190 "$PLUGINSDIR\sa-updates.ico"     "$(SA_FEAT_UPDATES_T)"   $saTempBmp6 $saTempIcon5
    !insertmacro SA_RenderFeatureCard 1 700 190 "$PLUGINSDIR\sa-settings.ico"    "$(SA_FEAT_SETTINGS_T)"  $saTempBmp7 $saTempIcon6

    IntOp $R2 $saDlgH * 912
    IntOp $R2 $R2 / 1000
    IntOp $R3 $saUsableW - 84
    IntOp $R4 $saDlgH * 88
    IntOp $R4 $R4 / 1000
    ${NSD_CreateLabel} 0u 0u 40u 14u "$(SA_WELCOME_INFO)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "9D7BFF" "090B18"
    Push $0
    Call SecretAreaEnableSingleLineLabel
    System::Call 'USER32::SetWindowPos(p $0, p 0, i 0, i $R2, i $R3, i $R4, i 0x0010)'

    Push $R2
    Push $R4
    Call SecretAreaCreateSoundToggle

    nsDialogs::SetRTL $(^RTL)
    Push "$PLUGINSDIR\sa-step.wav"
    Call SecretAreaPlaySound
    nsDialogs::Show
  FunctionEnd

  Function SecretAreaWelcomeLeave
    Call SecretAreaPlayClick
    Call SecretAreaCleanupPageGdi
  FunctionEnd

  Function SecretAreaInstallModeShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    StrCpy $saDirStyledHwnd 0

    Push "$PLUGINSDIR\sa-install.ico"
    Call SecretAreaSetHeaderIcon
    Push "$(SA_INSTALL_MODE_HEADER_TITLE)"
    Call SecretAreaSetHeaderTitle
    Call SecretAreaHideHeaderSubText

    SetCtlColors $MultiUser.InstallModePage "F5F3FF" "090B18"

    Push $MultiUser.InstallModePage
    Call SecretAreaSnapPageTo1018
    Push $MultiUser.InstallModePage
    Call SecretAreaMeasureClient

    IntOp $R4 $saDlgH * 150
    IntOp $R4 $R4 / 1000
    System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.Text, p 0, i 0, i 0, i $saUsableW, i $R4, i 0x0010)'
    SetCtlColors $MultiUser.InstallModePage.Text "C4B5FD" "090B18"
    Push $MultiUser.InstallModePage.Text
    Call SecretAreaEnableNoPrefix

    IntOp $saBoxY $saDlgH * 170
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 720
    IntOp $saBoxH $saBoxH / 1000
    StrCpy $R1 $saPadPx
    IntOp $R3 $saUsableW - $saPadPx
    IntOp $R3 $R3 - $saPadPx

    IntOp $R2 $saBoxH * 10
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    IntOp $R4 $saBoxH * 16
    IntOp $R4 $R4 / 100
    System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.AllUsers, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
    System::Call 'UXTHEME::SetWindowTheme(p $MultiUser.InstallModePage.AllUsers, w " ", w " ")'
    SetCtlColors $MultiUser.InstallModePage.AllUsers "F5F3FF" "171B2B"

    IntOp $R2 $saBoxH * 30
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.CurrentUser, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
    System::Call 'UXTHEME::SetWindowTheme(p $MultiUser.InstallModePage.CurrentUser, w " ", w " ")'
    SetCtlColors $MultiUser.InstallModePage.CurrentUser "F5F3FF" "171B2B"

    IntOp $R2 $saBoxH * 52
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    IntOp $R4 $saBoxH * 42
    IntOp $R4 $R4 / 100
    System::Call 'USER32::SetWindowPos(p $RadioButtonLabel1, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
    SetCtlColors $RadioButtonLabel1 "FFC000" "171B2B"
    Push $RadioButtonLabel1
    Call SecretAreaEnableNoPrefix

    ${NSD_CreateBitmap} 0u 0u 40u 20u ""
    Pop $saCardHwnd
    Call SecretAreaPrepBoxBitmapStyle
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saTempBmp1 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'

    nsDialogs::SetRTL $(^RTL)
    Push "$PLUGINSDIR\sa-step.wav"
    Call SecretAreaPlaySound
  FunctionEnd

  Function SecretAreaInstFilesShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    StrCpy $saDirStyledHwnd 0

    !insertmacro MUI_HEADER_TEXT "$(SA_PROGRESS_H_TITLE)" ""
    Push "$PLUGINSDIR\sa-progress.ico"
    Call SecretAreaSetHeaderIcon

    ${If} $mui.Header.Background != 0
      System::Call 'USER32::GetWindowLongW(p $mui.Header.Background, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $mui.Header.Background, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p $mui.Header.Background, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    ; Brand name beside the upper Progress header icon
    SendMessage $mui.Header.Text ${WM_SETTEXT} 0 "STR:$(SA_PROGRESS_BRAND_TITLE)"
    SetCtlColors $mui.Header.Text "F5F3FF" "171B2B"
    SendMessage $mui.Header.Text ${WM_SETFONT} $saCardTitleFont 0
    EnableWindow $mui.Header.Text 1
    ShowWindow $mui.Header.Text ${SW_SHOW}
    Push $mui.Header.Text
    Call SecretAreaEnableSingleLineLabel
    !insertmacro SA_MapRightRect $HWNDPARENT 214 3 234 15
    System::Call 'USER32::SetWindowPos(p $mui.Header.Text, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    System::Call 'USER32::InvalidateRect(p $mui.Header.Text, p 0, i 1)'

    ; Keep the Installing SecretArea Desktop subtitle below the brand
    ${If} $mui.Header.SubText != 0
      SendMessage $mui.Header.SubText ${WM_SETTEXT} 0 "STR:$(SA_PROGRESS_H_TITLE)"
      SetCtlColors $mui.Header.SubText "C4B5FD" "171B2B"
      SendMessage $mui.Header.SubText ${WM_SETFONT} $saSmallFont 0
      EnableWindow $mui.Header.SubText 1
      ShowWindow $mui.Header.SubText ${SW_SHOW}
      Push $mui.Header.SubText
      Call SecretAreaEnableSingleLineLabel
      !insertmacro SA_MapRightRect $HWNDPARENT 214 19 234 15
      System::Call 'USER32::SetWindowPos(p $mui.Header.SubText, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'USER32::InvalidateRect(p $mui.Header.SubText, p 0, i 1)'
    ${EndIf}

    ${If} $mui.Header.Image != 0
      System::Call 'USER32::SetWindowPos(p $mui.Header.Image, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p $mui.Header.Image, p 0, i 1)'
    ${EndIf}

    EnableWindow $mui.Button.Back 0
    EnableWindow $mui.Button.Next 0
    SendMessage $mui.Button.Next ${SA_BM_SETSTYLE} 0 1
    SetCtlColors $mui.InstFilesPage "F5F3FF" "090B18"

    ; Snap IDD_INSTFILES strictly to 1018 bounds before measuring so nothing overflows right edge
    Push $mui.InstFilesPage
    Call SecretAreaSnapPageTo1018
    Push $mui.InstFilesPage
    Call SecretAreaMeasureClient

    ; Hide underlying NSIS InstFiles status text (1006) so no phase/status text leaks into or below box
    ${If} $mui.InstFilesPage.Text != 0
      ShowWindow $mui.InstFilesPage.Text ${SW_HIDE}
    ${EndIf}

    IntOp $saBoxY $saDlgH * 20
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 380
    IntOp $saBoxH $saBoxH / 1000
    IntOp $saIconPx $saBoxH * 28
    IntOp $saIconPx $saIconPx / 100
    ${If} $saIconPx < 20
      StrCpy $saIconPx 20
    ${EndIf}
    ${If} $saIconPx > 32
      StrCpy $saIconPx 32
    ${EndIf}

    ; Create foreground card controls BEFORE card bitmap (3001) with WS_CLIPSIBLINGS (Icon + Title + ProgressBar only)
    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxH * 16
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_ICON}|${SA_SS_CENTERIMAGE}, i $R1, i $R2, i $saIconPx, i $saIconPx, p $mui.InstFilesPage, p 3002, p 0, p 0) p.s'
    Pop $saCardHwnd
    ${If} $saCardHwnd != 0
      SetCtlColors $saCardHwnd "" "171B2B"
      StrCpy $saTmpIconPath "$PLUGINSDIR\sa-progress.ico"
      Call SecretAreaLoadCardIcon
      StrCpy $saTempIcon0 $saTmpIcon
    ${EndIf}

    IntOp $R1 $saPadPx + $saIconPx
    IntOp $R1 $R1 + $saPadPx
    IntOp $R3 $saUsableW - $R1
    IntOp $R3 $R3 - $saPadPx
    StrCpy $1 "$(SA_PROGRESS_CARD_TITLE)"
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w r1, i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}|${SA_SS_CENTERIMAGE}|${SA_SS_ENDELLIPSIS}, i $R1, i $R2, i $R3, i $saIconPx, p $mui.InstFilesPage, p 3003, p 0, p 0) p.s'
    Pop $0
    ${If} $0 != 0
      SendMessage $0 ${WM_SETFONT} $saCardTitleFont 0
      SetCtlColors $0 "F5F3FF" "171B2B"
    ${EndIf}

    StrCpy $R1 $saPadPx
    IntOp $R3 $saUsableW - $saPadPx
    IntOp $R3 $R3 - $saPadPx
    IntOp $R2 $saBoxH * 58
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    IntOp $R4 $saBoxH * 22
    IntOp $R4 $R4 / 100
    System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16) i.r0'
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ProgressBar, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
    SendMessage $mui.InstFilesPage.ProgressBar ${SA_PBM_SETBARCOLOR} 0 0x00FF2CB5
    SendMessage $mui.InstFilesPage.ProgressBar ${SA_PBM_SETBKCOLOR} 0 0x00180B09

    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i 0, i $saBoxY, i $saUsableW, i $saBoxH, p $mui.InstFilesPage, p 3001, p 0, p 0) p.s'
    Pop $saCardHwnd
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saCardHwnd != 0
    ${AndIf} $saTempBmp1 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
      System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'
    ${EndIf}

    ; Ensure every foreground card control paints strictly above 3001
    GetDlgItem $0 $mui.InstFilesPage 3002
    ${If} $0 != 0
      System::Call 'USER32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r0, p 0, i 1)'
    ${EndIf}
    GetDlgItem $0 $mui.InstFilesPage 3003
    ${If} $0 != 0
      System::Call 'USER32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r0, p 0, i 1)'
    ${EndIf}
    System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ProgressBar, p 0, i 0, i 0, i 0, i 0, i 0x0013)'

    IntOp $saBoxY $saDlgH * 425
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 145
    IntOp $saBoxH $saBoxH / 1000

    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxH * 24
    IntOp $R2 $R2 / 100
    IntOp $R2 $saBoxY + $R2
    IntOp $R3 $saUsableW * 62
    IntOp $R3 $R3 / 100
    IntOp $R4 $saBoxH * 52
    IntOp $R4 $R4 / 100
    StrCpy $1 "$(SA_INSTALL_TARGET_PREFIX) $INSTDIR"
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w r1, i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_PATHELLIPSIS}|${SA_SS_NOPREFIX}|${SA_SS_CENTERIMAGE}, i $R1, i $R2, i $R3, i $R4, p $mui.InstFilesPage, p 3006, p 0, p 0) p.s'
    Pop $0
    ${If} $0 != 0
      SendMessage $0 ${WM_SETFONT} $saSmallFont 0
      SetCtlColors $0 "C4B5FD" "171B2B"
    ${EndIf}

    ${If} $mui.InstFilesPage.ShowLogButton != 0
      IntOp $R1 $saUsableW * 68
      IntOp $R1 $R1 / 100
      IntOp $R2 $saBoxH * 17
      IntOp $R2 $R2 / 100
      IntOp $R2 $saBoxY + $R2
      IntOp $R3 $saUsableW - $R1
      IntOp $R3 $R3 - $saPadPx
      IntOp $R4 $saBoxH * 66
      IntOp $R4 $R4 / 100
      System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.ShowLogButton, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.ShowLogButton, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ShowLogButton, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.ShowLogButton, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i 0, i $saBoxY, i $saUsableW, i $saBoxH, p $mui.InstFilesPage, p 3007, p 0, p 0) p.s'
    Pop $saCardHwnd
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 0
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFF7000FF
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp2 $saTmpBmp
    ${If} $saCardHwnd != 0
    ${AndIf} $saTempBmp2 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp2
      System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'
    ${EndIf}

    GetDlgItem $0 $mui.InstFilesPage 3006
    ${If} $0 != 0
      System::Call 'USER32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p r0, p 0, i 1)'
    ${EndIf}
    ${If} $mui.InstFilesPage.ShowLogButton != 0
      System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ShowLogButton, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
      System::Call 'USER32::InvalidateRect(p $mui.InstFilesPage.ShowLogButton, p 0, i 1)'
    ${EndIf}

    ${If} $mui.InstFilesPage.Log != 0
      IntOp $R2 $saDlgH * 595
      IntOp $R2 $R2 / 1000
      IntOp $R4 $saDlgH * 395
      IntOp $R4 $R4 / 1000
      System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.Log, p 0, i 0, i $R2, i $saUsableW, i $R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.Log, w "DarkMode_Explorer", p 0)'
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETBKCOLOR} 0 0x002B1B17
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETTEXTBKCOLOR} 0 0x002B1B17
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETTEXTCOLOR} 0 0x00FFF3F5
      ShowWindow $mui.InstFilesPage.Log ${SW_HIDE}
    ${EndIf}
  FunctionEnd

  Function SecretAreaInstFilesLeave
    Call SecretAreaPlayClick
    Call SecretAreaCleanupPageGdi
  FunctionEnd

  Function SecretAreaFinishShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi

    !insertmacro MUI_HEADER_TEXT "$(SA_FINISH_HEADER_TITLE)" ""
    Push "$PLUGINSDIR\sa-completion.ico"
    Call SecretAreaSetHeaderIcon
    Push "$(SA_FINISH_HEADER_TITLE)"
    Call SecretAreaSetHeaderTitle
    Call SecretAreaHideHeaderSubText

    SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$(SA_FINISH_BTN)"
    EnableWindow $mui.Button.Next 1
    SendMessage $mui.Button.Next ${SA_BM_SETSTYLE} 1 1
    EnableWindow $mui.Button.Back 0

    ${If} $saFinishHaloCtrl == 0
      !insertmacro SA_MapRightRect $HWNDPARENT 347 221 53 20
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $HWNDPARENT, p 2005, p 0, p 0) p.s'
      Pop $saFinishHaloCtrl
      StrCpy $R5 2
      StrCpy $R6 0xFFFFC000
      StrCpy $R7 0xFF7000FF
      Call SecretAreaBuildStyledBoxBmp
      StrCpy $saFinishHaloBmp $saTmpBmp
      ${If} $saFinishHaloCtrl != 0
      ${AndIf} $saFinishHaloBmp != 0
        SendMessage $saFinishHaloCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saFinishHaloBmp
        System::Call 'USER32::SetWindowPos(p $saFinishHaloCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
      ${EndIf}
    ${Else}
      ShowWindow $saFinishHaloCtrl ${SW_SHOW}
    ${EndIf}

    nsDialogs::Create 1018
    Pop $saDlg
    ${If} $saDlg == error
      Abort
    ${EndIf}
    SetCtlColors $saDlg "F5F3FF" "090B18"

    Push $saDlg
    Call SecretAreaMeasureClient

    ; Hero card bounds: Y=2%, H=20% (Icon + single concise Title only)
    IntOp $saBoxY $saDlgH * 20
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 200
    IntOp $saBoxH $saBoxH / 1000
    IntOp $saIconPx $saBoxH * 52
    IntOp $saIconPx $saIconPx / 100
    ${If} $saIconPx < 20
      StrCpy $saIconPx 20
    ${EndIf}
    ${If} $saIconPx > 32
      StrCpy $saIconPx 32
    ${EndIf}

    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxH - $saIconPx
    IntOp $R2 $R2 / 2
    IntOp $R2 $saBoxY + $R2

    ; Create hero foreground controls BEFORE hero bitmap so WS_CLIPSIBLINGS never clips them
    ${NSD_CreateIcon} 0u 0u 20u 20u ""
    Pop $saCardHwnd
    SetCtlColors $saCardHwnd "" "171B2B"
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i $R1, i $R2, i $saIconPx, i $saIconPx, i 0x0010)'
    StrCpy $saTmpIconPath "$PLUGINSDIR\sa-completion.ico"
    Call SecretAreaLoadCardIcon
    StrCpy $saTempIcon0 $saTmpIcon

    IntOp $R1 $saPadPx + $saIconPx
    IntOp $R1 $R1 + $saPadPx
    IntOp $R3 $saUsableW - $R1
    IntOp $R3 $R3 - $saPadPx
    IntOp $R2 $saBoxY + 2
    IntOp $R4 $saBoxH - 4
    ${NSD_CreateLabel} 0u 0u 40u 14u "$(SA_FINISH_HERO_T)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saCardTitleFont 0
    SetCtlColors $0 "F5F3FF" "171B2B"
    Push $0
    Call SecretAreaEnableSingleLineLabel
    System::Call 'USER32::SetWindowPos(p $0, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'

    ${NSD_CreateBitmap} 0u 0u 40u 20u ""
    Pop $saCardHwnd
    Call SecretAreaPrepBoxBitmapStyle
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saTempBmp1 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'

    !insertmacro SA_RenderFeatureCard 0 260 200 "$PLUGINSDIR\sa-downloads.ico" "$(SA_FEAT_DOWNLOADS_T)" $saTempBmp2 $saTempIcon1
    !insertmacro SA_RenderFeatureCard 1 260 200 "$PLUGINSDIR\sa-hardware.ico"  "$(SA_FEAT_HARDWARE_T)"  $saTempBmp3 $saTempIcon2
    !insertmacro SA_RenderFeatureCard 0 490 200 "$PLUGINSDIR\sa-launcher.ico"  "$(SA_FEAT_DESKTOP_T)"   $saTempBmp4 $saTempIcon3
    !insertmacro SA_RenderFeatureCard 1 490 200 "$PLUGINSDIR\sa-updates.ico"   "$(SA_FEAT_UPDATES_T)"   $saTempBmp5 $saTempIcon4

    ; Create launch checkbox BEFORE its background box so WS_CLIPSIBLINGS never clips it
    IntOp $saBoxY $saDlgH * 730
    IntOp $saBoxY $saBoxY / 1000
    IntOp $saBoxH $saDlgH * 150
    IntOp $saBoxH $saBoxH / 1000
    StrCpy $R1 $saPadPx
    IntOp $R2 $saBoxY + 3
    IntOp $R3 $saUsableW - $saPadPx
    IntOp $R3 $R3 - $saPadPx
    IntOp $R4 $saBoxH - 6
    ${NSD_CreateCheckbox} 0u 0u 40u 14u "$(SA_FINISH_LAUNCH)"
    Pop $saLaunchCheck
    System::Call 'UXTHEME::SetWindowTheme(p $saLaunchCheck, w " ", w " ")'
    SendMessage $saLaunchCheck ${WM_SETFONT} $saBoldFont 0
    SetCtlColors $saLaunchCheck "F5F3FF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $saLaunchCheck, p 0, i $R1, i $R2, i $R3, i $R4, i 0x0010)'
    !ifndef HIDE_RUN_AFTER_FINISH
      SendMessage $saLaunchCheck ${BM_SETCHECK} ${BST_CHECKED} 0
    !endif
    ${NSD_OnClick} $saLaunchCheck SecretAreaOnAudioClick
    ${NSD_SetFocus} $saLaunchCheck

    ${NSD_CreateBitmap} 0u 0u 40u 16u ""
    Pop $saCardHwnd
    Call SecretAreaPrepBoxBitmapStyle
    StrCpy $R3 $saUsableW
    StrCpy $R4 $saBoxH
    StrCpy $R5 0
    StrCpy $R6 0xFFFFC000
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp6 $saTmpBmp
    ${If} $saTempBmp6 != 0
      SendMessage $saCardHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp6
    ${EndIf}
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 1, i 0, i $saBoxY, i $saUsableW, i $saBoxH, i 0x0010)'

    IntOp $R2 $saDlgH * 912
    IntOp $R2 $R2 / 1000
    IntOp $R3 $saUsableW - 84
    IntOp $R4 $saDlgH * 88
    IntOp $R4 $R4 / 1000
    ${NSD_CreateLabel} 0u 0u 40u 14u "$(SA_FINISH_HINT)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "9D7BFF" "090B18"
    Push $0
    Call SecretAreaEnableSingleLineLabel
    System::Call 'USER32::SetWindowPos(p $0, p 0, i 0, i $R2, i $R3, i $R4, i 0x0010)'

    Push $R2
    Push $R4
    Call SecretAreaCreateSoundToggle

    nsDialogs::SetRTL $(^RTL)
    Push "$PLUGINSDIR\sa-complete.wav"
    Call SecretAreaPlaySound
    nsDialogs::Show
  FunctionEnd

  Function SecretAreaFinishLeave
    Call SecretAreaPlayClick
    ${If} $saFinishHaloCtrl != 0
      ShowWindow $saFinishHaloCtrl ${SW_HIDE}
    ${EndIf}

    StrCpy $saShouldLaunch 0
    ${If} $saLaunchCheck != 0
      SendMessage $saLaunchCheck ${BM_GETCHECK} 0 0 $saShouldLaunch
    ${EndIf}
    Call SecretAreaCleanupPageGdi

    ${If} $saShouldLaunch = ${BST_CHECKED}
      ${if} ${isUpdated}
        StrCpy $0 "--updated"
      ${else}
        StrCpy $0 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $1 "$launchLink" "open" "$0"
    ${EndIf}
  FunctionEnd
!macroend

!else
; ---------------------------------------------------------------------------
; Uninstaller UI Styling inside customHeader (MUI2 vars exist here)
; ---------------------------------------------------------------------------
!macro customHeader
  Function un.SecretAreaUnGuiInit
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i.r0'
    ${If} $0 != 0
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'
    ${EndIf}

    CreateFont $saUnBoldFont "$(^Font)" "9" "700"
    SetCtlColors $HWNDPARENT "F5F3FF" "090B18"
    SetCtlColors $mui.Header.Background "" "171B2B"
    SetCtlColors $mui.Header.Text "F5F3FF" "transparent"
    SendMessage $mui.Header.Text ${WM_SETFONT} $saUnBoldFont 0
    SetCtlColors $mui.Header.SubText "C4B5FD" "transparent"
    SetCtlColors $mui.Branding.Text "9D7BFF" "090B18"

    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Back, w "DarkMode_Explorer", p 0)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Next, w "DarkMode_Explorer", p 0)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.Button.Cancel, w "DarkMode_Explorer", p 0)'
  FunctionEnd
!macroend

!endif
