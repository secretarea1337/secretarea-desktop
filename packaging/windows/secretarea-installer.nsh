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

!define SA_GENERATED_UNINST_SIDEBAR_BMP "${__FILEDIR__}\..\..\build\installer\.generated\sidebar-uninst.bmp"
!define SA_FALLBACK_UNINST_SIDEBAR_BMP "${__FILEDIR__}\fallback\sidebar-uninst-fallback.bmp"

!if /FileExists "${SA_GENERATED_SIDEBAR_BMP}"
  !define SA_SIDEBAR_BMP_SRC "${SA_GENERATED_SIDEBAR_BMP}"
!else
  !define SA_SIDEBAR_BMP_SRC "${SA_FALLBACK_SIDEBAR_BMP}"
!endif

!if /FileExists "${SA_GENERATED_UNINST_SIDEBAR_BMP}"
  !define SA_UNINST_SIDEBAR_BMP_SRC "${SA_GENERATED_UNINST_SIDEBAR_BMP}"
!else
  !define SA_UNINST_SIDEBAR_BMP_SRC "${SA_FALLBACK_UNINST_SIDEBAR_BMP}"
!endif

!define SA_ICONS_DIR "${__FILEDIR__}\icons"
!define SA_SOUNDS_DIR "${__FILEDIR__}\sounds"
!define SA_INSTALLER_ICON "${__FILEDIR__}\installer-icon.ico"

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
!define SA_STM_SETICON 0x0170
!define SA_STM_SETIMAGE 0x0172
!define SA_IMAGE_ICON 1
!define SA_LR_LOADFROMFILE 0x0010
!define SA_PBM_SETBARCOLOR 0x0409
!define SA_PBM_SETBKCOLOR 0x2001
!define SA_PBS_MARQUEE 0x08
!define SA_PBM_SETMARQUEE 0x040A
!define SA_LVM_SETBKCOLOR 0x1001
!define SA_LVM_SETCOLUMNWIDTH 0x101E
!define SA_LVM_SETTEXTCOLOR 0x1024
!define SA_LVM_SETTEXTBKCOLOR 0x1026
!define SA_SND_ASYNC_NODEFAULT 0x00020003
!define SA_SPI_GETWORKAREA 0x0030
!define SA_SPI_GETCLIENTAREAANIMATION 0x1042
!define SA_SW_SHOWNORMAL 1
!define SA_SW_RESTORE 9

; ---------------------------------------------------------------------------
; Localization Strings (1033=EN, 1036=FR, 3082=ES, 1025=AR RTL)
; All custom IDs prefixed with SA_ to prevent collision with electron-builder.
; ---------------------------------------------------------------------------

; English (1033)
LangString SA_WELCOME_TITLE 1033 "Welcome to SecretArea Desktop"
LangString SA_WELCOME_SUB 1033 "Your gaming world, your way."
LangString SA_WELCOME_INTRO 1033 "Unified game launching, download queuing, hardware telemetry, and optimization built for gamers."
LangString SA_WELCOME_INFO 1033 "Choose your install mode and destination next. Select Next to continue or Cancel to exit."
LangString SA_FEAT_LAUNCHER_T 1033 "Game Launcher"
LangString SA_FEAT_DOWNLOADS_T 1033 "Download Manager"
LangString SA_FEAT_HARDWARE_T 1033 "Hardware Monitor"
LangString SA_FEAT_PERF_T 1033 "Game Performance Tools"
LangString SA_FEAT_UPDATES_T 1033 "Automatic Updates"
LangString SA_FEAT_SETTINGS_T 1033 "Personalized Settings"

LangString SA_PROGRESS_H_TITLE 1033 "Installing SecretArea Desktop"
LangString SA_PROGRESS_H_SUB 1033 "Deploying your launcher files and system integrations..."
LangString SA_PROGRESS_CARD_TITLE 1033 "Installation Progress"
LangString SA_PHASE_PREPARING 1033 "Phase 1/3: Preparing destination and checking active files..."
LangString SA_PHASE_EXTRACTING 1033 "Phase 2/3: Extracting SecretArea Desktop packages..."
LangString SA_PHASE_FINALIZING 1033 "Phase 3/3: Creating shortcuts and registering application..."
LangString SA_PHASE_COMPLETE 1033 "Installation complete. Ready to finish."
LangString SA_INSTALL_TARGET_PREFIX 1033 "Destination:"

LangString SA_FINISH_TITLE 1033 "Welcome to the Pack!"
LangString SA_FINISH_SUB 1033 "SecretArea Desktop is ready."
LangString SA_FINISH_BADGE 1033 "INSTALLATION COMPLETE"
LangString SA_FINISH_DESC 1033 "Everything is configured and ready. Your installed capabilities include:"
LangString SA_FINISH_LAUNCH 1033 "Launch SecretArea Desktop now"
LangString SA_FINISH_HINT 1033 "Select Finish to complete setup and close the installer."

LangString SA_UNINST_W_H_TITLE 1033 "Uninstall SecretArea Desktop"
LangString SA_UNINST_W_H_SUB 1033 "Review removal details before continuing."
LangString SA_UNINST_W_CARD_TITLE 1033 "Welcome to SecretArea Uninstall"
LangString SA_UNINST_W_SUB 1033 "Ready to remove SecretArea Desktop"
LangString SA_UNINST_W_DESC 1033 "This wizard will remove SecretArea Desktop files, shortcuts, and system integrations from your computer."
LangString SA_UNINST_W_PATH_LABEL 1033 "Installed location:"
LangString SA_UNINST_W_HINT 1033 "Ensure SecretArea Desktop is closed, then select Next to continue."
LangString SA_UNINST_H_TITLE 1033 "Uninstalling SecretArea Desktop"
LangString SA_UNINST_H_SUB 1033 "Removing application files and system integrations..."
LangString SA_UNINST_CARD_TITLE 1033 "Uninstall Progress"
LangString SA_UNINST_PHASE_ACTIVE 1033 "Removing SecretArea Desktop files and shortcuts..."
LangString SA_UNINST_PHASE_COMPLETE 1033 "Uninstall complete. Ready to close."
LangString SA_UNINST_TARGET_PREFIX 1033 "Target:"

; French (1036)
LangString SA_WELCOME_TITLE 1036 "Bienvenue dans SecretArea Desktop"
LangString SA_WELCOME_SUB 1036 "Votre univers gaming, à votre façon."
LangString SA_WELCOME_INTRO 1036 "Lanceur unifié, file de téléchargements, télémétrie matérielle et outils d'optimisation dédiés aux joueurs."
LangString SA_WELCOME_INFO 1036 "Choisissez la portée et le dossier ensuite. Cliquez sur Suivant pour continuer ou Annuler pour quitter."
LangString SA_FEAT_LAUNCHER_T 1036 "Lanceur de jeux"
LangString SA_FEAT_DOWNLOADS_T 1036 "Gestionnaire de téléchargements"
LangString SA_FEAT_HARDWARE_T 1036 "Moniteur matériel"
LangString SA_FEAT_PERF_T 1036 "Outils de performance jeu"
LangString SA_FEAT_UPDATES_T 1036 "Mises à jour automatiques"
LangString SA_FEAT_SETTINGS_T 1036 "Paramètres personnalisés"

LangString SA_PROGRESS_H_TITLE 1036 "Installation de SecretArea Desktop"
LangString SA_PROGRESS_H_SUB 1036 "Déploiement des fichiers et de l'intégration système..."
LangString SA_PROGRESS_CARD_TITLE 1036 "Progression de l'installation"
LangString SA_PHASE_PREPARING 1036 "Étape 1/3 : Préparation du dossier et vérification..."
LangString SA_PHASE_EXTRACTING 1036 "Étape 2/3 : Extraction des fichiers SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 1036 "Étape 3/3 : Création des raccourcis et configuration..."
LangString SA_PHASE_COMPLETE 1036 "Installation terminée. Prêt au lancement."
LangString SA_INSTALL_TARGET_PREFIX 1036 "Dossier cible :"

LangString SA_FINISH_TITLE 1036 "Bienvenue dans la meute !"
LangString SA_FINISH_SUB 1036 "SecretArea Desktop est prêt."
LangString SA_FINISH_BADGE 1036 "INSTALLATION RÉUSSIE"
LangString SA_FINISH_DESC 1036 "Tout est configuré et prêt. Vos modules installés incluent :"
LangString SA_FINISH_LAUNCH 1036 "Lancer SecretArea Desktop maintenant"
LangString SA_FINISH_HINT 1036 "Cliquez sur Fermer pour terminer et quitter l'assistant."

LangString SA_UNINST_W_H_TITLE 1036 "Désinstallation de SecretArea Desktop"
LangString SA_UNINST_W_H_SUB 1036 "Vérifiez les détails avant de continuer."
LangString SA_UNINST_W_CARD_TITLE 1036 "Bienvenue dans la désinstallation"
LangString SA_UNINST_W_SUB 1036 "Prêt à supprimer SecretArea Desktop"
LangString SA_UNINST_W_DESC 1036 "Cet assistant va supprimer les fichiers, raccourcis et intégrations système de SecretArea Desktop de votre ordinateur."
LangString SA_UNINST_W_PATH_LABEL 1036 "Emplacement installé :"
LangString SA_UNINST_W_HINT 1036 "Fermez SecretArea Desktop, puis cliquez sur Suivant pour continuer ou Annuler pour quitter."
LangString SA_UNINST_H_TITLE 1036 "Désinstallation de SecretArea Desktop"
LangString SA_UNINST_H_SUB 1036 "Suppression des fichiers et de l'intégration système..."
LangString SA_UNINST_CARD_TITLE 1036 "Progression de la désinstallation"
LangString SA_UNINST_PHASE_ACTIVE 1036 "Suppression des fichiers et raccourcis SecretArea Desktop..."
LangString SA_UNINST_PHASE_COMPLETE 1036 "Désinstallation terminée. Prêt à fermer."
LangString SA_UNINST_TARGET_PREFIX 1036 "Dossier cible :"

; Spanish International (3082)
LangString SA_WELCOME_TITLE 3082 "Bienvenido a SecretArea Desktop"
LangString SA_WELCOME_SUB 3082 "Tu mundo gaming, a tu manera."
LangString SA_WELCOME_INTRO 3082 "Lanzador unificado, cola de descargas, telemetría de hardware y optimización diseñada para jugadores."
LangString SA_WELCOME_INFO 3082 "Elige el alcance y la carpeta de destino después. Pulsa Siguiente para continuar o Cancelar para salir."
LangString SA_FEAT_LAUNCHER_T 3082 "Lanzador de juegos"
LangString SA_FEAT_DOWNLOADS_T 3082 "Gestor de descargas"
LangString SA_FEAT_HARDWARE_T 3082 "Monitor de hardware"
LangString SA_FEAT_PERF_T 3082 "Herramientas de rendimiento"
LangString SA_FEAT_UPDATES_T 3082 "Actualizaciones automáticas"
LangString SA_FEAT_SETTINGS_T 3082 "Ajustes personalizados"

LangString SA_PROGRESS_H_TITLE 3082 "Instalando SecretArea Desktop"
LangString SA_PROGRESS_H_SUB 3082 "Implementando archivos del lanzador e integración del sistema..."
LangString SA_PROGRESS_CARD_TITLE 3082 "Progreso de la instalación"
LangString SA_PHASE_PREPARING 3082 "Fase 1/3: Preparando el destino y comprobando archivos..."
LangString SA_PHASE_EXTRACTING 3082 "Fase 2/3: Extrayendo paquetes de SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 3082 "Fase 3/3: Creando accesos directos y registro..."
LangString SA_PHASE_COMPLETE 3082 "Instalación completada. Listo para finalizar."
LangString SA_INSTALL_TARGET_PREFIX 3082 "Carpeta de destino:"

LangString SA_FINISH_TITLE 3082 "¡Bienvenido a la manada!"
LangString SA_FINISH_SUB 3082 "SecretArea Desktop está listo."
LangString SA_FINISH_BADGE 3082 "INSTALACIÓN COMPLETADA"
LangString SA_FINISH_DESC 3082 "Todo está configurado y listo. Tus módulos instalados incluyen:"
LangString SA_FINISH_LAUNCH 3082 "Iniciar SecretArea Desktop ahora"
LangString SA_FINISH_HINT 3082 "Pulsa Terminar para completar la configuración y cerrar."

LangString SA_UNINST_W_H_TITLE 3082 "Desinstalar SecretArea Desktop"
LangString SA_UNINST_W_H_SUB 3082 "Revisa los detalles antes de continuar."
LangString SA_UNINST_W_CARD_TITLE 3082 "Bienvenido a la desinstalación de SecretArea"
LangString SA_UNINST_W_SUB 3082 "Listo para eliminar SecretArea Desktop"
LangString SA_UNINST_W_DESC 3082 "Este asistente eliminará los archivos, accesos directos e integraciones del sistema de SecretArea Desktop de tu equipo."
LangString SA_UNINST_W_PATH_LABEL 3082 "Ubicación instalada:"
LangString SA_UNINST_W_HINT 3082 "Cierra SecretArea Desktop si está abierto y pulsa Siguiente para continuar o Cancelar para salir."
LangString SA_UNINST_H_TITLE 3082 "Desinstalando SecretArea Desktop"
LangString SA_UNINST_H_SUB 3082 "Eliminando archivos de la aplicación e integración..."
LangString SA_UNINST_CARD_TITLE 3082 "Progreso de la desinstalación"
LangString SA_UNINST_PHASE_ACTIVE 3082 "Eliminando archivos y accesos directos de SecretArea Desktop..."
LangString SA_UNINST_PHASE_COMPLETE 3082 "Desinstalación completada. Listo para cerrar."
LangString SA_UNINST_TARGET_PREFIX 3082 "Carpeta:"

; Arabic (1025 - RTL)
LangString SA_WELCOME_TITLE 1025 "مرحباً بك في SecretArea Desktop"
LangString SA_WELCOME_SUB 1025 "عالمك في الألعاب، على طريقتك."
LangString SA_WELCOME_INTRO 1025 "مشغّل ألعاب موحّد، وإدارة تنزيلات سريعة، ومراقبة فورية للعتاد، وأدوات أداء مصمّمة للاعبين."
LangString SA_WELCOME_INFO 1025 "يمكنك اختيار نطاق التثبيت ومجلد الوجهة في الخطوات التالية. اضغط التالي للمتابعة أو إلغاء الأمر للخروج."
LangString SA_FEAT_LAUNCHER_T 1025 "مشغّل الألعاب"
LangString SA_FEAT_DOWNLOADS_T 1025 "مدير التنزيلات"
LangString SA_FEAT_HARDWARE_T 1025 "مراقب العتاد"
LangString SA_FEAT_PERF_T 1025 "أدوات أداء الألعاب"
LangString SA_FEAT_UPDATES_T 1025 "التحديثات التلقائية"
LangString SA_FEAT_SETTINGS_T 1025 "الإعدادات المخصّصة"

LangString SA_PROGRESS_H_TITLE 1025 "جارٍ تثبيت SecretArea Desktop"
LangString SA_PROGRESS_H_SUB 1025 "يتم الآن نشر ملفات التطبيق وتكامل النظام..."
LangString SA_PROGRESS_CARD_TITLE 1025 "تقدّم التثبيت"
LangString SA_PHASE_PREPARING 1025 "المرحلة 1/3: تجهيز مجلد التثبيت والتحقق من الملفات..."
LangString SA_PHASE_EXTRACTING 1025 "المرحلة 2/3: استخراج حزم SecretArea Desktop..."
LangString SA_PHASE_FINALIZING 1025 "المرحلة 3/3: إنشاء الاختصارات وإتمام الإعداد..."
LangString SA_PHASE_COMPLETE 1025 "اكتمل التثبيت. جاهز للإنهاء."
LangString SA_INSTALL_TARGET_PREFIX 1025 "مجلد الوجهة:"

LangString SA_FINISH_TITLE 1025 "أهلاً بك في القطيع!"
LangString SA_FINISH_SUB 1025 "SecretArea Desktop جاهز الآن."
LangString SA_FINISH_BADGE 1025 "تم التثبيت بنجاح"
LangString SA_FINISH_DESC 1025 "تمت تهيئة كل شيء بنجاح. تتضمن المزايا المثبّتة:"
LangString SA_FINISH_LAUNCH 1025 "تشغيل SecretArea Desktop الآن"
LangString SA_FINISH_HINT 1025 "اضغط إنهاء لإكمال الإعداد وإغلاق المثبّت."

LangString SA_UNINST_W_H_TITLE 1025 "إزالة تثبيت SecretArea Desktop"
LangString SA_UNINST_W_H_SUB 1025 "راجع تفاصيل الإزالة قبل المتابعة."
LangString SA_UNINST_W_CARD_TITLE 1025 "مرحباً بك في إزالة تثبيت SecretArea"
LangString SA_UNINST_W_SUB 1025 "جاهز لإزالة تطبيق SecretArea Desktop"
LangString SA_UNINST_W_DESC 1025 "سيقوم هذا المعالج بإزالة ملفات SecretArea Desktop والاختصارات وتكامل النظام من جهازك."
LangString SA_UNINST_W_PATH_LABEL 1025 "المجلد المثبّت:"
LangString SA_UNINST_W_HINT 1025 "تأكد من إغلاق SecretArea Desktop ثم اضغط التالي للمتابعة أو إلغاء الأمر للخروج."
LangString SA_UNINST_H_TITLE 1025 "جارٍ إزالة تثبيت SecretArea Desktop"
LangString SA_UNINST_H_SUB 1025 "يتم الآن إزالة ملفات التطبيق وتكامل النظام..."
LangString SA_UNINST_CARD_TITLE 1025 "تقدّم إزالة التثبيت"
LangString SA_UNINST_PHASE_ACTIVE 1025 "جارٍ إزالة ملفات SecretArea Desktop والاختصارات..."
LangString SA_UNINST_PHASE_COMPLETE 1025 "اكتملت إزالة التثبيت. جاهز للإغلاق."
LangString SA_UNINST_TARGET_PREFIX 1025 "المجلد المستهدف:"

; ---------------------------------------------------------------------------
; Variables (separated cleanly for Installer vs Uninstaller under -WX)
; ---------------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
  Var /GLOBAL saGdipToken
  Var /GLOBAL saAssetsReady
  Var /GLOBAL saWindowShown
  Var /GLOBAL saNoSound
  Var /GLOBAL saReducedMotion
  Var /GLOBAL saSidebarCtrl
  Var /GLOBAL saSidebarBmp
  Var /GLOBAL saDividerCtrl
  Var /GLOBAL saHeaderAccentCtrl
  Var /GLOBAL saHeaderAccentBmp
  Var /GLOBAL saFooterDividerCtrl
  Var /GLOBAL saFooterDividerBmp
  Var /GLOBAL saHeaderIconCtrl
  Var /GLOBAL saHeaderIcon
  Var /GLOBAL saDirStyledHwnd
  Var /GLOBAL saTitleFont
  Var /GLOBAL saCardTitleFont
  Var /GLOBAL saBoldFont
  Var /GLOBAL saSmallFont

  ; Dynamic page / GDI+ handles tracked & cleaned cleanly between pages
  Var /GLOBAL saDlg
  Var /GLOBAL saBoxHwnd
  Var /GLOBAL saCardHwnd
  Var /GLOBAL saTmpIconPath
  Var /GLOBAL saTmpIconSize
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

  ; InstFiles live controls
  Var /GLOBAL saPhaseLabel
  Var /GLOBAL saGlowBar

  ; Finish page controls & Finish button halo
  Var /GLOBAL saLaunchCheck
  Var /GLOBAL saShouldLaunch
  Var /GLOBAL saFinishHaloCtrl
  Var /GLOBAL saFinishHaloBmp
!else
  !ifdef MUI_UNWELCOMEFINISHPAGE_BITMAP
    !undef MUI_UNWELCOMEFINISHPAGE_BITMAP
  !endif
  !define MUI_UNWELCOMEFINISHPAGE_BITMAP "${SA_UNINST_SIDEBAR_BMP_SRC}"
  !ifndef MUI_FINISHPAGE_NOAUTOCLOSE
    !define MUI_FINISHPAGE_NOAUTOCLOSE
  !endif

  Var /GLOBAL saUnGdipToken
  Var /GLOBAL saUnAssetsReady
  Var /GLOBAL saUnWindowShown
  Var /GLOBAL saUnReducedMotion
  Var /GLOBAL saUnSidebarCtrl
  Var /GLOBAL saUnSidebarBmp
  Var /GLOBAL saUnDividerCtrl
  Var /GLOBAL saUnHeaderAccentCtrl
  Var /GLOBAL saUnHeaderAccentBmp
  Var /GLOBAL saUnFooterDividerCtrl
  Var /GLOBAL saUnFooterDividerBmp
  Var /GLOBAL saUnHeaderIconCtrl
  Var /GLOBAL saUnHeaderIcon
  Var /GLOBAL saUnTitleFont
  Var /GLOBAL saUnCardTitleFont
  Var /GLOBAL saUnBoldFont
  Var /GLOBAL saUnSmallFont
  Var /GLOBAL saUnDlg
  Var /GLOBAL saUnTmpBmp
  Var /GLOBAL saUnBoxHwnd
  Var /GLOBAL saUnCardBmp
  Var /GLOBAL saUnCardHwnd
  Var /GLOBAL saUnCardIcon
  Var /GLOBAL saUnTempBmp1
  Var /GLOBAL saUnTempIcon0
  Var /GLOBAL saUnPhaseLabel
  Var /GLOBAL saUnGlowBar
  Var /GLOBAL saUnInstStyled
  Var /GLOBAL saUnFinishChromeEntered

  !macro customUnWelcomePage
    UninstPage custom un.SecretAreaUnWelcomeShow un.SecretAreaUnWelcomeLeave

    ; Hook MUI_UNPAGE_INSTFILES (immediately following customUnWelcomePage in assistedInstaller.nsh)
    !ifdef MUI_PAGE_CUSTOMFUNCTION_SHOW
      !undef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !endif
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.SecretAreaUnInstFilesShow
    !ifdef MUI_PAGE_CUSTOMFUNCTION_LEAVE
      !undef MUI_PAGE_CUSTOMFUNCTION_LEAVE
    !endif
    !define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.SecretAreaUnInstFilesLeave
  !macroend
!endif

; ---------------------------------------------------------------------------
; Helper Macros
; ---------------------------------------------------------------------------
!macro SA_MapRect HWND X Y W H
  System::Call '*(i ${X}, i ${Y}, i ${W}, i ${H}) p.R9'
  ${If} $R9 != 0
    System::Call 'USER32::MapDialogRect(p ${HWND}, p R9)'
    System::Call '*$R9(i.R1, i.R2, i.R3, i.R4)'
    System::Free $R9
  ${Else}
    StrCpy $R1 ${X}
    StrCpy $R2 ${Y}
    StrCpy $R3 ${W}
    StrCpy $R4 ${H}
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

; Uninstaller compact chrome (332u x 214u with 109u x 193u sidebar matching MUI2 Finish 1044)
!macro SA_UN_MapRightRect HWND X Y W H
  ${If} $(^RTL) == 1
    !define /math _SA_UN_RX ${X} - 109
    !insertmacro SA_MapRect ${HWND} ${_SA_UN_RX} ${Y} ${W} ${H}
    !undef _SA_UN_RX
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

!macro SA_RenderFeatureCard DLG X Y W H ICON_FILE TITLE_TXT OUT_BMP OUT_ICON
  !insertmacro SA_MapRect $HWNDPARENT ${X} ${Y} ${W} ${H}
  ${NSD_CreateBitmap} 0u 0u 10u 10u ""
  Pop $saBoxHwnd
  System::Call 'USER32::GetWindowLongW(p $saBoxHwnd, i -16) i.r0'
  IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
  IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
  System::Call 'USER32::SetWindowLongW(p $saBoxHwnd, i -16, i r0)'
  System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i R1, i R2, i R3, i R4, i 0x0010)'
  StrCpy $R5 0
  StrCpy $R6 0xFF7000FF
  StrCpy $R7 0xFFFFC000
  Call SecretAreaBuildStyledBoxBmp
  StrCpy ${OUT_BMP} $saTmpBmp
  ${If} ${OUT_BMP} <> 0
    SendMessage $saBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} ${OUT_BMP}
  ${EndIf}

  !define /math _SA_IX ${X} + 5
  !define /math _SA_IY ${Y} + 3
  !define /math _SA_TX ${X} + 29
  !define /math _SA_TY ${Y} + 7
  !define /math _SA_TW ${W} - 33

  !insertmacro SA_MapRect $HWNDPARENT ${_SA_IX} ${_SA_IY} 20 20
  ${If} $R3 < $R4
    StrCpy $saTmpIconSize $R3
  ${Else}
    StrCpy $saTmpIconSize $R4
  ${EndIf}
  ${If} $saTmpIconSize < 24
    StrCpy $saTmpIconSize 24
  ${EndIf}
  ${NSD_CreateIcon} 0u 0u 10u 10u ""
  Pop $saCardHwnd
  System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
  StrCpy $saTmpIconPath "${ICON_FILE}"
  Call SecretAreaLoadCardIcon
  StrCpy ${OUT_ICON} $saTmpIcon

  !insertmacro SA_MapRect $HWNDPARENT ${_SA_TX} ${_SA_TY} ${_SA_TW} 16
  ${NSD_CreateLabel} 0u 0u 10u 10u "${TITLE_TXT}"
  Pop $0
  System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
  IntOp $1 $1 | ${SA_SS_NOPREFIX}
  IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
  System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
  SendMessage $0 ${WM_SETFONT} $saBoldFont 0
  SetCtlColors $0 "F5F3FF" "171B2B"
  System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

  System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'

  !undef _SA_IX
  !undef _SA_IY
  !undef _SA_TX
  !undef _SA_TY
  !undef _SA_TW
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

  ; Hook Install Mode (or Directory if multiUserUi.nsh does not consume MUI_PAGE_CUSTOMFUNCTION_SHOW)
  !ifdef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !undef MUI_PAGE_CUSTOMFUNCTION_SHOW
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SecretAreaInstallModeOrDirShow
!macroend

!macro customPageAfterChangeDir
  ; Do NOT redefine MUI_PAGE_CUSTOMFUNCTION_PRE (assistedInstaller.nsh sets instFilesPre)
  !ifdef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !undef MUI_PAGE_CUSTOMFUNCTION_SHOW
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SecretAreaInstFilesShow
  !ifdef MUI_PAGE_CUSTOMFUNCTION_LEAVE
    !undef MUI_PAGE_CUSTOMFUNCTION_LEAVE
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE SecretAreaInstFilesLeave
!macroend

!macro customInstall
  ${IfNot} ${Silent}
    ${If} $saPhaseLabel != 0
      SendMessage $saPhaseLabel ${WM_SETTEXT} 0 "STR:$(SA_PHASE_FINALIZING)"
    ${EndIf}
    DetailPrint "$(SA_PHASE_FINALIZING)"
    DetailPrint "$(SA_PHASE_COMPLETE)"
  ${EndIf}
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
    File "/oname=$PLUGINSDIR\sa-installer.ico" "${SA_INSTALLER_ICON}"
    File "/oname=$PLUGINSDIR\sa-completion.ico" "${SA_ICONS_DIR}\completion.ico"
    File "/oname=$PLUGINSDIR\sa-launcher.ico" "${SA_ICONS_DIR}\launcher.ico"
    File "/oname=$PLUGINSDIR\sa-downloads.ico" "${SA_ICONS_DIR}\downloads.ico"
    File "/oname=$PLUGINSDIR\sa-hardware.ico" "${SA_ICONS_DIR}\hardware.ico"
    File "/oname=$PLUGINSDIR\sa-performance.ico" "${SA_ICONS_DIR}\performance.ico"
    File "/oname=$PLUGINSDIR\sa-updates.ico" "${SA_ICONS_DIR}\updates.ico"
    File "/oname=$PLUGINSDIR\sa-settings.ico" "${SA_ICONS_DIR}\settings.ico"

    File "/oname=$PLUGINSDIR\sa-step.wav" "${SA_SOUNDS_DIR}\step.wav"
    File "/oname=$PLUGINSDIR\sa-complete.wav" "${SA_SOUNDS_DIR}\complete.wav"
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

  Function SecretAreaSetHeaderIcon
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $R0
    GetDlgItem $R0 $HWNDPARENT 1046
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Image
    ${EndIf}
    ${If} $R0 = 0
      StrCpy $R0 $saHeaderIconCtrl
    ${EndIf}
    ${If} $R0 != 0
    ${AndIf} ${FileExists} "$0"
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r1'
      IntOp $1 $1 & 0xFFFFFFE0
      IntOp $1 $1 | ${SA_SS_ICON}
      IntOp $1 $1 | ${SA_SS_CENTERIMAGE}
      IntOp $1 $1 | ${SA_SS_REALSIZECONTROL}
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r1)'
      SetCtlColors $R0 "" "171B2B"
      StrCpy $3 32
      System::Call '*(i,i,i,i) p.r2'
      ${If} $2 != 0
        System::Call 'USER32::GetClientRect(p R0, p r2)'
        System::Call '*$2(i, i, i.r1, i.r3)'
        System::Free $2
        ${If} $1 < $3
          StrCpy $3 $1
        ${EndIf}
        ${If} $3 < 32
          StrCpy $3 32
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::LoadImageW(p 0, w r0, i ${SA_IMAGE_ICON}, i r3, i r3, i ${SA_LR_LOADFROMFILE}) p.r1'
      ${If} $1 != 0
        SendMessage $R0 ${SA_STM_SETIMAGE} ${SA_IMAGE_ICON} $1
        ${If} $saHeaderIcon != 0
          System::Call 'USER32::DestroyIcon(p $saHeaderIcon)'
        ${EndIf}
        StrCpy $saHeaderIcon $1
        System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
        System::Call 'USER32::InvalidateRect(p R0, p 0, i 1)'
      ${EndIf}
    ${EndIf}
    Pop $R0
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaLoadCardIcon
    Push $1
    Push $2
    Push $3
    StrCpy $saTmpIcon 0
    ${If} $saTmpIconSize <= 0
      StrCpy $saTmpIconSize 24
    ${EndIf}
    StrCpy $1 $saTmpIconSize
    ${If} $saCardHwnd != 0
    ${AndIf} ${FileExists} "$saTmpIconPath"
      System::Call '*(i,i,i,i) p.r2'
      ${If} $2 != 0
        System::Call 'USER32::GetClientRect(p $saCardHwnd, p r2)'
        System::Call '*$2(i, i, i.r0, i.r3)'
        System::Free $2
        ${If} $0 < $3
          StrCpy $3 $0
        ${EndIf}
        ${If} $3 > $1
          StrCpy $1 $3
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::GetWindowLongW(p $saCardHwnd, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      IntOp $0 $0 | ${SA_SS_ICON}
      IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
      IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $saCardHwnd, i -16, i r0)'
      SetCtlColors $saCardHwnd "" "171B2B"
      System::Call 'USER32::LoadImageW(p 0, w "$saTmpIconPath", i ${SA_IMAGE_ICON}, i r1, i r1, i ${SA_LR_LOADFROMFILE}) p.r0'
      ${If} $0 != 0
        SendMessage $saCardHwnd ${SA_STM_SETIMAGE} ${SA_IMAGE_ICON} $0
        StrCpy $saTmpIcon $0
        System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
        System::Call 'USER32::InvalidateRect(p $saCardHwnd, p 0, i 1)'
      ${EndIf}
    ${EndIf}
    StrCpy $saTmpIconSize 0
    Pop $3
    Pop $2
    Pop $1
  FunctionEnd

  Function SecretAreaBuildSolidBmp
    Push $3
    Push $4
    Push $5
    Push $6

    StrCpy $saTmpBmp 0
    ${If} $saGdipToken != 0
    ${AndIf} $R3 > 0
    ${AndIf} $R4 > 0
      System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R3, i R4, i 0, i 0x0026200A, p 0, *p.r3) i.r5'
      ${If} $5 == 0
      ${AndIf} $3 != 0
        System::Call 'gdiplus::GdipGetImageGraphicsContext(p r3, *p.r4) i.r5'
        ${If} $5 == 0
        ${AndIf} $4 != 0
          System::Call 'gdiplus::GdipGraphicsClear(p r4, i R6)'
          System::Call 'gdiplus::GdipDeleteGraphics(p r4)'
        ${EndIf}
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r3, *p.r6, i 0xFF090B18) i.r5'
        ${If} $5 == 0
          StrCpy $saTmpBmp $6
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r3)'
      ${EndIf}
    ${EndIf}

    Pop $6
    Pop $5
    Pop $4
    Pop $3
  FunctionEnd

  Function SecretAreaBuildStyledBoxBmp
    Push $3
    Push $4
    Push $5
    Push $6
    Push $R8
    Push $R9

    StrCpy $saTmpBmp 0
    ${If} $saGdipToken != 0
    ${AndIf} $R3 > 4
    ${AndIf} $R4 > 4
      System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R3, i R4, i 0, i 0x0026200A, p 0, *p.r3) i.r5'
      ${If} $5 == 0
      ${AndIf} $3 != 0
        System::Call 'gdiplus::GdipGetImageGraphicsContext(p r3, *p.r4) i.r5'
        ${If} $5 == 0
        ${AndIf} $4 != 0
          System::Call 'gdiplus::GdipGraphicsClear(p r4, i R6)'

          IntOp $6 $R3 - 2
          IntOp $R8 $R4 - 2
          System::Call 'gdiplus::GdipCreateSolidFill(i 0xFF171B2B, *p.r5) i.R9'
          ${If} $R9 == 0
          ${AndIf} $5 != 0
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 1, i 1, i r6, i R8)'
            System::Call 'gdiplus::GdipDeleteBrush(p r5)'
          ${EndIf}

          ${If} $R5 > 0
            System::Call 'gdiplus::GdipCreateSolidFill(i R7, *p.r5) i.R9'
            ${If} $R9 == 0
            ${AndIf} $5 != 0
              System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 0, i 0, i R3, i R5)'
              System::Call 'gdiplus::GdipDeleteBrush(p r5)'
            ${EndIf}
          ${EndIf}

          System::Call 'gdiplus::GdipDeleteGraphics(p r4)'
        ${EndIf}
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r3, *p.r6, i 0xFF090B18) i.r5'
        ${If} $5 == 0
          StrCpy $saTmpBmp $6
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r3)'
      ${EndIf}
    ${EndIf}

    Pop $R9
    Pop $R8
    Pop $6
    Pop $5
    Pop $4
    Pop $3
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
    ${If} $saGdipToken != 0
    ${AndIf} $0 > 0
    ${AndIf} $1 > 0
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
            System::Call 'gdiplus::GdipDisposeImage(p r5)'
          ${EndIf}
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r2)'
      ${EndIf}
    ${EndIf}

    ${If} $7 == 0
      System::Call 'USER32::LoadImageW(p 0, w "$PLUGINSDIR\sa-sidebar.bmp", i ${IMAGE_BITMAP}, i r0, i r1, i ${LR_LOADFROMFILE}) p.r7'
    ${EndIf}

    StrCpy $0 $7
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
    Exch
    Pop $1
    Exch $0
    Pop $0
  FunctionEnd

  Function SecretAreaCleanupPageGdi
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

  Function SecretAreaEnsureParentVisible
    ${If} ${Silent}
      Return
    ${EndIf}
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7

    System::Call 'USER32::IsIconic(p $HWNDPARENT) i.r0'
    System::Call 'USER32::IsWindowVisible(p $HWNDPARENT) i.r1'
    ${If} $0 != 0
      ShowWindow $HWNDPARENT ${SA_SW_RESTORE}
    ${EndIf}

    ; Guard against minimized (-32000,-32000) or off-screen parent coordinates
    System::Call '*(i,i,i,i) p.r2'
    ${If} $2 != 0
      System::Call 'USER32::GetWindowRect(p $HWNDPARENT, p r2)'
      System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
      IntOp $7 $5 - $3
      ${If} $3 < -10000
      ${OrIf} $4 < -10000
      ${OrIf} $7 < 200
        IntOp $6 $6 - $4
        ${If} $7 < 400
          StrCpy $7 700
        ${EndIf}
        ${If} $6 < 250
          StrCpy $6 440
        ${EndIf}
        System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETWORKAREA}, i 0, p r2, i 0) i.r5'
        ${If} $5 != 0
          System::Call '*$2(i.r3, i.r4, i, i)'
          IntOp $3 $3 + 32
          IntOp $4 $4 + 32
        ${Else}
          StrCpy $3 32
          StrCpy $4 32
        ${EndIf}
        System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i r7, i r6, i 0x0050)'
      ${EndIf}
      System::Free $2
    ${EndIf}

    ${If} $saWindowShown != "1"
    ${OrIf} $1 == 0
    ${OrIf} $0 != 0
      StrCpy $saWindowShown "1"
      ShowWindow $HWNDPARENT ${SA_SW_SHOWNORMAL}
      System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 0x0043)'
      System::Call 'USER32::SetForegroundWindow(p $HWNDPARENT)'
      BringToFront
      System::Call 'USER32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x0185)'
    ${EndIf}

    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function SecretAreaGuiInit
    StrCpy $saGdipToken 0
    StrCpy $saSidebarCtrl 0
    StrCpy $saSidebarBmp 0
    StrCpy $saDividerCtrl 0
    StrCpy $saHeaderAccentCtrl 0
    StrCpy $saHeaderAccentBmp 0
    StrCpy $saFooterDividerCtrl 0
    StrCpy $saFooterDividerBmp 0
    StrCpy $saHeaderIconCtrl 0
    StrCpy $saHeaderIcon 0
    StrCpy $saDirStyledHwnd 0
    StrCpy $saTmpIconSize 0
    StrCpy $saTmpBmp 0
    StrCpy $saTmpIcon 0
    StrCpy $saTempBmp1 0
    StrCpy $saTempBmp2 0
    StrCpy $saTempBmp3 0
    StrCpy $saTempBmp4 0
    StrCpy $saTempBmp5 0
    StrCpy $saTempBmp6 0
    StrCpy $saTempBmp7 0
    StrCpy $saTempIcon0 0
    StrCpy $saTempIcon1 0
    StrCpy $saTempIcon2 0
    StrCpy $saTempIcon3 0
    StrCpy $saTempIcon4 0
    StrCpy $saTempIcon5 0
    StrCpy $saTempIcon6 0
    StrCpy $saPhaseLabel 0
    StrCpy $saGlowBar 0
    StrCpy $saLaunchCheck 0
    StrCpy $saShouldLaunch 0
    StrCpy $saFinishHaloCtrl 0
    StrCpy $saFinishHaloBmp 0

    Call SecretAreaEnsureAssets

    StrCpy $saReducedMotion "0"
    System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETCLIENTAREAANIMATION}, i 0, *i 1 .r0, i 0) i.r1'
    ${If} $1 <> 0
    ${AndIf} $0 = 0
      StrCpy $saReducedMotion "1"
    ${EndIf}

    StrCpy $saGdipToken 0
    System::Call '*(i 1, p 0, i 0, i 0) p.r1'
    ${If} $1 != 0
      System::Call 'gdiplus::GdiplusStartup(*p.r2, p r1, p 0) i.r0'
      System::Free $1
      ${If} $0 == 0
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
    ${If} $R5 < 400
      StrCpy $R5 684
    ${EndIf}
    ${If} $R6 < 200
      StrCpy $R6 400
    ${EndIf}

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
      ${If} $7 <= 0
      ${OrIf} $7 > 64
        StrCpy $7 16
      ${EndIf}
      ${If} $8 <= 0
      ${OrIf} $8 > 128
        StrCpy $8 39
      ${EndIf}
      IntOp $R7 $R5 + $7
      IntOp $R8 $R6 + $8

      ; Center inside primary monitor work area so off-screen or minimized startup rects never hide the installer
      System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETWORKAREA}, i 0, p r2, i 0) i.r9'
      ${If} $9 != 0
        System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
        IntOp $7 $5 - $3
        IntOp $8 $6 - $4
        ${If} $7 > 200
        ${AndIf} $8 > 200
          IntOp $7 $7 - $R7
          IntOp $7 $7 / 2
          IntOp $7 $3 + $7
          ${If} $7 < $3
            IntOp $7 $3 + 8
          ${EndIf}
          IntOp $8 $8 - $R8
          IntOp $8 $8 / 2
          IntOp $8 $4 + $8
          ${If} $8 < $4
            IntOp $8 $4 + 8
          ${EndIf}
          StrCpy $3 $7
          StrCpy $4 $8
        ${Else}
          StrCpy $3 16
          StrCpy $4 16
        ${EndIf}
      ${Else}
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
      ${EndIf}

      System::Free $1
      System::Free $2
      System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i R7, i R8, i 0x0014)'
    ${Else}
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

    System::Call 'USER32::CreateWindowExW(i ${SA_WS_EX_NOINHERITLAYOUT}, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i 0, i R7, i R8, p $HWNDPARENT, i 2001, p 0, p 0) p.s'
    Pop $saSidebarCtrl
    Push $R7
    Push $R8
    Call SecretAreaRenderSidebarBitmap
    StrCpy $saSidebarBmp $0
    ${If} $saSidebarCtrl != 0
      ${If} $saSidebarBmp != 0
        SendMessage $saSidebarCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saSidebarBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saSidebarCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    ${If} $(^RTL) == 1
      IntOp $R1 $R5 - $R7
      IntOp $R1 $R1 - 1
    ${Else}
      StrCpy $R1 $R7
    ${EndIf}
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}, i R1, i 0, i 1, i R8, p $HWNDPARENT, i 2002, p 0, p 0) p.s'
    Pop $saDividerCtrl
    ${If} $saDividerCtrl != 0
      SetCtlColors $saDividerCtrl "7000FF" "7000FF"
      System::Call 'USER32::SetWindowPos(p $saDividerCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    Call SecretAreaApplyChromeLayout
  FunctionEnd

  ; Uses explicit GetDlgItem IDs + $mui.* so chrome styling succeeds both inside .onGUIInit (before MUI_GUIINIT) and on page show (after MUI_GUIINIT)
  Function SecretAreaApplyChromeLayout
    Push $0
    Push $R0

    !insertmacro SA_MapRightRect $HWNDPARENT 178 0 278 38
    GetDlgItem $R0 $HWNDPARENT 1034
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Background
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 1, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    StrCpy $R2 $R4
    ${If} $saHeaderAccentCtrl = 0
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i 2, p $HWNDPARENT, i 2003, p 0, p 0) p.s'
      Pop $saHeaderAccentCtrl
    ${Else}
      System::Call 'USER32::SetWindowPos(p $saHeaderAccentCtrl, p 0, i R1, i R2, i R3, i 2, i 0x0050)'
    ${EndIf}
    ${If} $saHeaderAccentCtrl <> 0
      ${If} $saHeaderAccentBmp = 0
        Push $R4
        StrCpy $R4 2
        StrCpy $R6 0xFF7000FF
        Call SecretAreaBuildSolidBmp
        StrCpy $saHeaderAccentBmp $saTmpBmp
        Pop $R4
      ${EndIf}
      ${If} $saHeaderAccentBmp <> 0
        SendMessage $saHeaderAccentCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saHeaderAccentBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saHeaderAccentCtrl, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 186 7 24 24
    GetDlgItem $R0 $HWNDPARENT 1046
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Image
    ${EndIf}
    ${If} $R0 <> 0
      ${If} $saHeaderIconCtrl <> 0
        ShowWindow $saHeaderIconCtrl ${SW_HIDE}
      ${EndIf}
    ${Else}
      ${If} $saHeaderIconCtrl = 0
        System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_ICON}|${SA_SS_CENTERIMAGE}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $HWNDPARENT, i 2006, p 0, p 0) p.s'
        Pop $saHeaderIconCtrl
      ${EndIf}
      StrCpy $R0 $saHeaderIconCtrl
    ${EndIf}
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_SHOW}
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      IntOp $0 $0 | ${SA_SS_ICON}
      IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
      IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    ; Hide built-in IDD_INST icon 1039 (top-right of 332u dialog) so it never overlaps custom 456u header text
    GetDlgItem $R0 $HWNDPARENT 1039
    ${If} $R0 <> 0
    ${AndIf} $R0 <> $saHeaderIconCtrl
    ${AndIf} $R0 <> $mui.Header.Image
      ShowWindow $R0 ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 216 6 232 13
    GetDlgItem $R0 $HWNDPARENT 1037
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Text
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "F5F3FF" "171B2B"
      SendMessage $R0 ${WM_SETFONT} $saCardTitleFont 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 216 20 232 12
    GetDlgItem $R0 $HWNDPARENT 1038
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.SubText
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "C4B5FD" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    GetDlgItem $R0 $HWNDPARENT 1035
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1036
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1045
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Line.Standard <> 0
      ShowWindow $mui.Line.Standard ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Line.FullWindow <> 0
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
    ${EndIf}

    ; Hide any built-in SS_ETCHEDHORZ (0x10) / SS_ETCHEDFRAME (0x12) / SS_SUNKEN (0x1000) Static separator lines regardless of resource ID (-1 / 1035 / 1036 / 1045)
    Push $1
    Push $2
    Push $3
    System::Call 'USER32::GetWindow(p $HWNDPARENT, i 5) p.r0'
    ${DoWhile} $0 <> 0
      System::Call 'USER32::GetClassNameW(p r0, t .r1, i 32)'
      ${If} $1 == "Static"
        System::Call 'USER32::GetDlgCtrlID(p r0) i.r3'
        ${If} $3 < 2001
        ${OrIf} $3 > 2006
          System::Call 'USER32::GetWindowLongW(p r0, i -16) i.r2'
          IntOp $3 $2 & 0x1F
          ${If} $3 = 0x10
          ${OrIf} $3 = 0x11
          ${OrIf} $3 = 0x12
            ShowWindow $0 ${SW_HIDE}
          ${Else}
            IntOp $3 $2 & 0x1000
            ${If} $3 <> 0
              ShowWindow $0 ${SW_HIDE}
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::GetWindow(p r0, i 2) p.r0'
    ${Loop}
    Pop $3
    Pop $2
    Pop $1

    GetDlgItem $R0 $HWNDPARENT 1018
    ${If} $R0 <> 0
      !insertmacro SA_MapRightRect $HWNDPARENT 186 44 262 166
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 178 215 278 1
    ${If} $saFooterDividerCtrl = 0
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i 2, p $HWNDPARENT, i 2004, p 0, p 0) p.s'
      Pop $saFooterDividerCtrl
    ${Else}
      System::Call 'USER32::SetWindowPos(p $saFooterDividerCtrl, p 0, i R1, i R2, i R3, i 2, i 0x0050)'
    ${EndIf}
    ${If} $saFooterDividerCtrl <> 0
      ${If} $saFooterDividerBmp = 0
        Push $R4
        StrCpy $R4 2
        StrCpy $R6 0xFF171B2B
        Call SecretAreaBuildSolidBmp
        StrCpy $saFooterDividerBmp $saTmpBmp
        Pop $R4
      ${EndIf}
      ${If} $saFooterDividerBmp <> 0
        SendMessage $saFooterDividerCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saFooterDividerBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saFooterDividerCtrl, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 186 225 108 12
    GetDlgItem $R0 $HWNDPARENT 1028
    ${If} $R0 == 0
      StrCpy $R0 $mui.Branding.Text
    ${EndIf}
    ${If} $R0 != 0
      SetCtlColors $R0 "9D7BFF" "090B18"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1256
    ${If} $R0 != 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Branding.Background != 0
      ShowWindow $mui.Branding.Background ${SW_HIDE}
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 296 223 49 16
    GetDlgItem $R0 $HWNDPARENT 3
    ${If} $R0 == 0
      StrCpy $R0 $mui.Button.Back
    ${EndIf}
    ${If} $R0 != 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 349 223 49 16
    GetDlgItem $R0 $HWNDPARENT 1
    ${If} $R0 == 0
      StrCpy $R0 $mui.Button.Next
    ${EndIf}
    ${If} $R0 != 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
      SendMessage $R0 ${WM_SETFONT} $saBoldFont 0
    ${EndIf}

    !insertmacro SA_MapRightRect $HWNDPARENT 402 223 49 16
    GetDlgItem $R0 $HWNDPARENT 2
    ${If} $R0 == 0
      StrCpy $R0 $mui.Button.Cancel
    ${EndIf}
    ${If} $R0 != 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    Pop $R0
    Pop $0
  FunctionEnd

  Function .onGUIEnd
    Call SecretAreaCleanupPageGdi
    ${If} $saSidebarBmp != 0
      System::Call 'GDI32::DeleteObject(p $saSidebarBmp)'
      StrCpy $saSidebarBmp 0
    ${EndIf}
    ${If} $saHeaderAccentBmp != 0
      System::Call 'GDI32::DeleteObject(p $saHeaderAccentBmp)'
      StrCpy $saHeaderAccentBmp 0
    ${EndIf}
    ${If} $saFooterDividerBmp != 0
      System::Call 'GDI32::DeleteObject(p $saFooterDividerBmp)'
      StrCpy $saFooterDividerBmp 0
    ${EndIf}
    ${If} $saFinishHaloBmp != 0
      System::Call 'GDI32::DeleteObject(p $saFinishHaloBmp)'
      StrCpy $saFinishHaloBmp 0
    ${EndIf}
    ${If} $saHeaderIcon != 0
      System::Call 'USER32::DestroyIcon(p $saHeaderIcon)'
      StrCpy $saHeaderIcon 0
    ${EndIf}
    ${If} $saGdipToken != 0
      System::Call 'gdiplus::GdiplusShutdown(p $saGdipToken)'
      StrCpy $saGdipToken 0
    ${EndIf}
  FunctionEnd

  Function SecretAreaStyleDirectoryPage
    Exch $0
    Push $1
    Push $2

    ${If} $0 == 0
      Pop $2
      Pop $1
      Pop $0
      Return
    ${EndIf}
    GetDlgItem $1 $0 1019
    ${If} $1 == 0
      Pop $2
      Pop $1
      Pop $0
      Return
    ${EndIf}
    ${If} $saDirStyledHwnd == $0
      Pop $2
      Pop $1
      Pop $0
      Return
    ${EndIf}
    StrCpy $saDirStyledHwnd $0

    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    Call SecretAreaApplyChromeLayout

    Push "$PLUGINSDIR\sa-install.ico"
    Call SecretAreaSetHeaderIcon

    SetCtlColors $0 "F5F3FF" "090B18"

    GetDlgItem $2 $0 1006
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 0 2 256 28
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $2 "C4B5FD" "090B18"
    ${EndIf}

    GetDlgItem $2 $0 1020
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 0 38 256 44
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      System::Call 'UXTHEME::SetWindowTheme(p r2, w " ", w " ")'
      SetCtlColors $2 "FFC000" "090B18"
    ${EndIf}

    GetDlgItem $2 $0 1019
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 8 54 184 14
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $2 "F5F3FF" "171B2B"
    ${EndIf}

    GetDlgItem $2 $0 1001
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 198 53 50 16
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      System::Call 'UXTHEME::SetWindowTheme(p r2, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    GetDlgItem $2 $0 1023
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 0 92 256 12
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $2 "C4B5FD" "090B18"
    ${EndIf}

    GetDlgItem $2 $0 1024
    ${If} $2 != 0
      !insertmacro SA_MapRect $0 0 108 256 12
      System::Call 'USER32::SetWindowPos(p r2, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $2 "FFC000" "090B18"
    ${EndIf}

    Push "$PLUGINSDIR\sa-step.wav"
    Call SecretAreaPlaySound

    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function .onVerifyInstDir
    FindWindow $0 "#32770" "" $HWNDPARENT
    ${If} $0 == 0
      Return
    ${EndIf}
    Push $0
    Call SecretAreaStyleDirectoryPage
  FunctionEnd

  Function SecretAreaWelcomeShow
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    Call SecretAreaApplyChromeLayout

    !insertmacro MUI_HEADER_TEXT "$(SA_WELCOME_TITLE)" "$(SA_WELCOME_SUB)"
    Push "$PLUGINSDIR\sa-welcome.ico"
    Call SecretAreaSetHeaderIcon

    nsDialogs::Create 1018
    Pop $saDlg
    ${If} $saDlg == error
      Abort
    ${EndIf}
    SetCtlColors $saDlg "F5F3FF" "090B18"
    nsDialogs::SetRTL $(^RTL)

    !insertmacro SA_MapRect $HWNDPARENT 0 2 260 38
    ${NSD_CreateBitmap} 0u 0u 10u 10u ""
    Pop $saBoxHwnd
    System::Call 'USER32::GetWindowLongW(p $saBoxHwnd, i -16) i.r0'
    IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $saBoxHwnd, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saTempBmp1 <> 0
      SendMessage $saBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 8 6 26 26
    ${If} $R3 < $R4
      StrCpy $saTmpIconSize $R3
    ${Else}
      StrCpy $saTmpIconSize $R4
    ${EndIf}
    ${If} $saTmpIconSize < 32
      StrCpy $saTmpIconSize 32
    ${EndIf}
    ${NSD_CreateIcon} 0u 0u 10u 10u ""
    Pop $saCardHwnd
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $saTmpIconPath "$PLUGINSDIR\sa-welcome.ico"
    Call SecretAreaLoadCardIcon
    StrCpy $saTempIcon0 $saTmpIcon

    !insertmacro SA_MapRect $HWNDPARENT 39 7 213 13
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_WELCOME_TITLE)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saTitleFont 0
    SetCtlColors $0 "FFC000" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 39 22 213 13
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_WELCOME_SUB)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saCardTitleFont 0
    SetCtlColors $0 "F5F3FF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'

    !insertmacro SA_MapRect $HWNDPARENT 0 43 260 17
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_WELCOME_INTRO)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "C4B5FD" "090B18"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_RenderFeatureCard $saDlg 0   62  126 26 "$PLUGINSDIR\sa-launcher.ico"    "$(SA_FEAT_LAUNCHER_T)"  $saTempBmp2 $saTempIcon1
    !insertmacro SA_RenderFeatureCard $saDlg 134 62  126 26 "$PLUGINSDIR\sa-downloads.ico"   "$(SA_FEAT_DOWNLOADS_T)" $saTempBmp3 $saTempIcon2
    !insertmacro SA_RenderFeatureCard $saDlg 0   90  126 26 "$PLUGINSDIR\sa-hardware.ico"    "$(SA_FEAT_HARDWARE_T)"  $saTempBmp4 $saTempIcon3
    !insertmacro SA_RenderFeatureCard $saDlg 134 90  126 26 "$PLUGINSDIR\sa-performance.ico" "$(SA_FEAT_PERF_T)"      $saTempBmp5 $saTempIcon4
    !insertmacro SA_RenderFeatureCard $saDlg 0   118 126 26 "$PLUGINSDIR\sa-updates.ico"     "$(SA_FEAT_UPDATES_T)"   $saTempBmp6 $saTempIcon5
    !insertmacro SA_RenderFeatureCard $saDlg 134 118 126 26 "$PLUGINSDIR\sa-settings.ico"    "$(SA_FEAT_SETTINGS_T)"  $saTempBmp7 $saTempIcon6

    !insertmacro SA_MapRect $HWNDPARENT 0 147 260 18
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_WELCOME_INFO)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "9D7BFF" "090B18"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    Push "$PLUGINSDIR\sa-step.wav"
    Call SecretAreaPlaySound
    Call SecretAreaEnsureParentVisible
    nsDialogs::Show
  FunctionEnd

  Function SecretAreaWelcomeLeave
    Call SecretAreaCleanupPageGdi
  FunctionEnd

  Function SecretAreaInstallModeOrDirShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    Call SecretAreaApplyChromeLayout

    ; Verify whether InstallMode page or Directory page is actually active
    FindWindow $2 "#32770" "" $HWNDPARENT
    ${If} $2 <> 0
    ${AndIf} $MultiUser.InstallModePage <> 0
    ${AndIf} $2 = $MultiUser.InstallModePage
      Push "$PLUGINSDIR\sa-install.ico"
      Call SecretAreaSetHeaderIcon

      SetCtlColors $MultiUser.InstallModePage "F5F3FF" "090B18"

      !insertmacro SA_MapRect $MultiUser.InstallModePage 0 2 256 28
      System::Call 'USER32::GetWindowLongW(p $MultiUser.InstallModePage.Text, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      System::Call 'USER32::SetWindowLongW(p $MultiUser.InstallModePage.Text, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.Text, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $MultiUser.InstallModePage.Text "C4B5FD" "090B18"

      !insertmacro SA_MapRect $MultiUser.InstallModePage 12 40 236 18
      System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.AllUsers, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      System::Call 'UXTHEME::SetWindowTheme(p $MultiUser.InstallModePage.AllUsers, w " ", w " ")'
      SetCtlColors $MultiUser.InstallModePage.AllUsers "F5F3FF" "171B2B"

      !insertmacro SA_MapRect $MultiUser.InstallModePage 12 62 236 18
      System::Call 'USER32::SetWindowPos(p $MultiUser.InstallModePage.CurrentUser, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      System::Call 'UXTHEME::SetWindowTheme(p $MultiUser.InstallModePage.CurrentUser, w " ", w " ")'
      SetCtlColors $MultiUser.InstallModePage.CurrentUser "F5F3FF" "171B2B"

      !insertmacro SA_MapRect $MultiUser.InstallModePage 12 90 236 48
      System::Call 'USER32::SetWindowPos(p $RadioButtonLabel1, p 0, i R1, i R2, i R3, i R4, i 0x0014)'
      SetCtlColors $RadioButtonLabel1 "FFC000" "171B2B"

      Push "$PLUGINSDIR\sa-step.wav"
      Call SecretAreaPlaySound
    ${ElseIf} $2 <> 0
      Push $2
      Call SecretAreaStyleDirectoryPage
    ${EndIf}
    Call SecretAreaEnsureParentVisible
  FunctionEnd

  Function SecretAreaInstFilesShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    Call SecretAreaApplyChromeLayout
    StrCpy $saDirStyledHwnd 0

    !insertmacro MUI_HEADER_TEXT "$(SA_PROGRESS_H_TITLE)" "$(SA_PROGRESS_H_SUB)"
    Push "$PLUGINSDIR\sa-installer.ico"
    Call SecretAreaSetHeaderIcon

    SetCtlColors $mui.InstFilesPage "F5F3FF" "090B18"

    !insertmacro SA_MapRect $mui.InstFilesPage 0 2 260 88
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3001, p 0, p 0) p.s'
    Pop $saBoxHwnd
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saBoxHwnd <> 0
    ${AndIf} $saTempBmp1 <> 0
      SendMessage $saBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}

    !insertmacro SA_MapRect $mui.InstFilesPage 10 8 26 26
    ${If} $R3 < $R4
      StrCpy $saTmpIconSize $R3
    ${Else}
      StrCpy $saTmpIconSize $R4
    ${EndIf}
    ${If} $saTmpIconSize < 32
      StrCpy $saTmpIconSize 32
    ${EndIf}
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_ICON}|${SA_SS_CENTERIMAGE}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3002, p 0, p 0) p.s'
    Pop $saCardHwnd
    StrCpy $saTmpIconPath "$PLUGINSDIR\sa-installer.ico"
    Call SecretAreaLoadCardIcon
    StrCpy $saTempIcon0 $saTmpIcon

    !insertmacro SA_MapRect $mui.InstFilesPage 41 9 211 13
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_PROGRESS_CARD_TITLE)", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3003, p 0, p 0) p.s'
    Pop $0
    ${If} $0 <> 0
      SendMessage $0 ${WM_SETFONT} $saCardTitleFont 0
      SetCtlColors $0 "F5F3FF" "171B2B"
      System::Call 'USER32::SetWindowPos(p $0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $mui.InstFilesPage 41 23 211 12
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_PHASE_PREPARING)", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3004, p 0, p 0) p.s'
    Pop $saPhaseLabel
    ${If} $saPhaseLabel <> 0
      SendMessage $saPhaseLabel ${WM_SETFONT} $saSmallFont 0
      SetCtlColors $saPhaseLabel "FFC000" "171B2B"
      System::Call 'USER32::SetWindowPos(p $saPhaseLabel, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $mui.InstFilesPage 10 46 240 12
    System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16) i.r0'
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ProgressBar, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
    SendMessage $mui.InstFilesPage.ProgressBar ${SA_PBM_SETBARCOLOR} 0 0x00FF2CB5
    SendMessage $mui.InstFilesPage.ProgressBar ${SA_PBM_SETBKCOLOR} 0 0x00180B09

    !insertmacro SA_MapRect $mui.InstFilesPage 10 59 240 2
    System::Call 'USER32::CreateWindowExW(i 0, w "msctls_progress32", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_PBS_MARQUEE}, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3005, p 0, p 0) p.s'
    Pop $saGlowBar
    ${If} $saGlowBar <> 0
      System::Call 'UXTHEME::SetWindowTheme(p $saGlowBar, w " ", w " ")'
      SendMessage $saGlowBar ${SA_PBM_SETBARCOLOR} 0 0x0000C0FF
      SendMessage $saGlowBar ${SA_PBM_SETBKCOLOR} 0 0x002B1B17
      ${If} $saReducedMotion != "1"
        SendMessage $saGlowBar ${SA_PBM_SETMARQUEE} 1 32
      ${EndIf}
    ${EndIf}

    !insertmacro SA_MapRect $mui.InstFilesPage 10 67 240 15
    System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.Text, i -16) i.r0'
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.Text, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.Text, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $saBoldFont 0
    SetCtlColors $mui.InstFilesPage.Text "F5F3FF" "171B2B"
    ${If} $saBoxHwnd <> 0
      System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $mui.InstFilesPage 0 94 176 14
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_INSTALL_TARGET_PREFIX) $INSTDIR", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}|0x00008000, i R1, i R2, i R3, i R4, p $mui.InstFilesPage, i 3006, p 0, p 0) p.s'
    Pop $0
    ${If} $0 <> 0
      SendMessage $0 ${WM_SETFONT} $saSmallFont 0
      SetCtlColors $0 "9D7BFF" "090B18"
    ${EndIf}

    ${If} $mui.InstFilesPage.ShowLogButton <> 0
      !insertmacro SA_MapRect $mui.InstFilesPage 180 93 80 15
      System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.ShowLogButton, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.ShowLogButton, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.ShowLogButton, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.ShowLogButton, w "DarkMode_Explorer", p 0)'
      SendMessage $mui.InstFilesPage.ShowLogButton ${WM_SETFONT} $saBoldFont 0
      System::Call 'USER32::InvalidateRect(p $mui.InstFilesPage.ShowLogButton, p 0, i 1)'
    ${EndIf}

    ${If} $mui.InstFilesPage.Log <> 0
      !insertmacro SA_MapRect $mui.InstFilesPage 0 112 260 52
      System::Call 'USER32::GetWindowLongW(p $mui.InstFilesPage.Log, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $mui.InstFilesPage.Log, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p $mui.InstFilesPage.Log, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $mui.InstFilesPage.Log, w " ", w " ")'
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETBKCOLOR} 0 0x002B1B17
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETTEXTBKCOLOR} 0 0x002B1B17
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETTEXTCOLOR} 0 0x00FFF3F5
      IntOp $0 $R3 - 24
      ${If} $0 < 120
        StrCpy $0 $R3
      ${EndIf}
      SendMessage $mui.InstFilesPage.Log ${SA_LVM_SETCOLUMNWIDTH} 0 $0
      System::Call 'USER32::InvalidateRect(p $mui.InstFilesPage.Log, p 0, i 1)'
    ${EndIf}

    SetDetailsPrint listonly
    DetailPrint "$(SA_PROGRESS_CARD_TITLE)"
    DetailPrint "$(SA_INSTALL_TARGET_PREFIX) $INSTDIR"
    DetailPrint "$(SA_PHASE_PREPARING)"
    DetailPrint "$(SA_PHASE_EXTRACTING)"
    SetDetailsPrint both

    ${If} $saPhaseLabel <> 0
      SendMessage $saPhaseLabel ${WM_SETTEXT} 0 "STR:$(SA_PHASE_EXTRACTING)"
    ${EndIf}
    System::Call 'USER32::RedrawWindow(p $mui.InstFilesPage, p 0, p 0, i 0x0185)'
    Call SecretAreaEnsureParentVisible
  FunctionEnd

  Function SecretAreaInstFilesLeave
    ${If} $saGlowBar <> 0
      SendMessage $saGlowBar ${SA_PBM_SETMARQUEE} 0 0
    ${EndIf}
    ${IfNot} ${Abort}
    ${AndIf} $saPhaseLabel <> 0
      SendMessage $saPhaseLabel ${WM_SETTEXT} 0 "STR:$(SA_PHASE_COMPLETE)"
    ${EndIf}
    Call SecretAreaCleanupPageGdi
  FunctionEnd

  Function SecretAreaFinishShow
    Call SecretAreaEnsureAssets
    Call SecretAreaCleanupPageGdi
    Call SecretAreaApplyChromeLayout

    !insertmacro MUI_HEADER_TEXT "$(SA_FINISH_TITLE)" "$(SA_FINISH_SUB)"
    Push "$PLUGINSDIR\sa-completion.ico"
    Call SecretAreaSetHeaderIcon

    SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$(^CloseBtn)"
    EnableWindow $mui.Button.Back 0

    ${If} $saFinishHaloCtrl = 0
      !insertmacro SA_MapRightRect $HWNDPARENT 347 221 53 20
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $HWNDPARENT, i 2005, p 0, p 0) p.s'
      Pop $saFinishHaloCtrl
      StrCpy $R5 2
      StrCpy $R6 0xFFFFC000
      StrCpy $R7 0xFF7000FF
      Call SecretAreaBuildStyledBoxBmp
      StrCpy $saFinishHaloBmp $saTmpBmp
      ${If} $saFinishHaloCtrl <> 0
      ${AndIf} $saFinishHaloBmp <> 0
        SendMessage $saFinishHaloCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saFinishHaloBmp
        System::Call 'USER32::SetWindowPos(p $saFinishHaloCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0053)'
      ${EndIf}
    ${Else}
      ShowWindow $saFinishHaloCtrl ${SW_SHOW}
    ${EndIf}
    ${If} $mui.Button.Next <> 0
      System::Call 'USER32::SetWindowPos(p $mui.Button.Next, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
    ${EndIf}

    nsDialogs::Create 1018
    Pop $saDlg
    ${If} $saDlg == error
      Abort
    ${EndIf}
    SetCtlColors $saDlg "F5F3FF" "090B18"
    nsDialogs::SetRTL $(^RTL)

    !insertmacro SA_MapRect $HWNDPARENT 0 2 260 44
    ${NSD_CreateBitmap} 0u 0u 10u 10u ""
    Pop $saBoxHwnd
    System::Call 'USER32::GetWindowLongW(p $saBoxHwnd, i -16) i.r0'
    IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $saBoxHwnd, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp1 $saTmpBmp
    ${If} $saTempBmp1 <> 0
      SendMessage $saBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp1
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 8 9 26 26
    ${If} $R3 < $R4
      StrCpy $saTmpIconSize $R3
    ${Else}
      StrCpy $saTmpIconSize $R4
    ${EndIf}
    ${If} $saTmpIconSize < 32
      StrCpy $saTmpIconSize 32
    ${EndIf}
    ${NSD_CreateIcon} 0u 0u 10u 10u ""
    Pop $saCardHwnd
    System::Call 'USER32::SetWindowPos(p $saCardHwnd, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $saTmpIconPath "$PLUGINSDIR\sa-completion.ico"
    Call SecretAreaLoadCardIcon
    StrCpy $saTempIcon0 $saTmpIcon

    !insertmacro SA_MapRect $HWNDPARENT 39 6 213 10
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_FINISH_BADGE)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saBoldFont 0
    SetCtlColors $0 "FFC000" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 39 16 213 14
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_FINISH_TITLE)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saTitleFont 0
    SetCtlColors $0 "F5F3FF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 39 31 213 11
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_FINISH_SUB)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "C4B5FD" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'

    !insertmacro SA_MapRect $HWNDPARENT 0 49 260 12
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_FINISH_DESC)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "C4B5FD" "090B18"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_RenderFeatureCard $saDlg 0   64  126 27 "$PLUGINSDIR\sa-launcher.ico"  "$(SA_FEAT_LAUNCHER_T)"  $saTempBmp2 $saTempIcon1
    !insertmacro SA_RenderFeatureCard $saDlg 134 64  126 27 "$PLUGINSDIR\sa-downloads.ico" "$(SA_FEAT_DOWNLOADS_T)" $saTempBmp3 $saTempIcon2
    !insertmacro SA_RenderFeatureCard $saDlg 0   94  126 27 "$PLUGINSDIR\sa-hardware.ico"  "$(SA_FEAT_HARDWARE_T)"  $saTempBmp4 $saTempIcon3
    !insertmacro SA_RenderFeatureCard $saDlg 134 94  126 27 "$PLUGINSDIR\sa-settings.ico"  "$(SA_FEAT_SETTINGS_T)"  $saTempBmp5 $saTempIcon4

    !insertmacro SA_MapRect $HWNDPARENT 0 126 260 22
    ${NSD_CreateBitmap} 0u 0u 10u 10u ""
    Pop $saBoxHwnd
    System::Call 'USER32::GetWindowLongW(p $saBoxHwnd, i -16) i.r0'
    IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $saBoxHwnd, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $R5 0
    StrCpy $R6 0xFFFFC000
    StrCpy $R7 0xFFFFC000
    Call SecretAreaBuildStyledBoxBmp
    StrCpy $saTempBmp6 $saTmpBmp
    ${If} $saTempBmp6 <> 0
      SendMessage $saBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saTempBmp6
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 10 130 240 14
    ${NSD_CreateCheckbox} 0u 0u 10u 10u "$(SA_FINISH_LAUNCH)"
    Pop $saLaunchCheck
    System::Call 'USER32::GetWindowLongW(p $saLaunchCheck, i -16) i.r0'
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $saLaunchCheck, i -16, i r0)'
    System::Call 'UXTHEME::SetWindowTheme(p $saLaunchCheck, w " ", w " ")'
    SendMessage $saLaunchCheck ${WM_SETFONT} $saBoldFont 0
    SetCtlColors $saLaunchCheck "F5F3FF" "171B2B"
    !ifndef HIDE_RUN_AFTER_FINISH
      SendMessage $saLaunchCheck ${BM_SETCHECK} ${BST_CHECKED} 0
    !endif
    System::Call 'USER32::SetWindowPos(p $saLaunchCheck, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${NSD_SetFocus} $saLaunchCheck
    System::Call 'USER32::SetWindowPos(p $saBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'

    !insertmacro SA_MapRect $HWNDPARENT 0 152 260 12
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_FINISH_HINT)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $saSmallFont 0
    SetCtlColors $0 "9D7BFF" "090B18"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    Push "$PLUGINSDIR\sa-complete.wav"
    Call SecretAreaPlaySound
    Call SecretAreaEnsureParentVisible
    nsDialogs::Show
  FunctionEnd

  Function SecretAreaFinishLeave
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
  ShowUninstDetails hide

  Function un.SecretAreaEnsureAssets
    ${If} $saUnAssetsReady == "1"
      Return
    ${EndIf}
    StrCpy $saUnAssetsReady "1"
    InitPluginsDir

    File "/oname=$PLUGINSDIR\sa-sidebar.png" "${SA_SIDEBAR_PNG_SRC}"
    File "/oname=$PLUGINSDIR\sa-sidebar.bmp" "${SA_SIDEBAR_BMP_SRC}"
    File "/oname=$PLUGINSDIR\sa-installer.ico" "${SA_INSTALLER_ICON}"
  FunctionEnd

  Function un.SecretAreaSetHeaderIcon
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $R0
    GetDlgItem $R0 $HWNDPARENT 1046
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Image
    ${EndIf}
    ${If} $R0 = 0
      StrCpy $R0 $saUnHeaderIconCtrl
    ${EndIf}
    ${If} $R0 <> 0
    ${AndIf} ${FileExists} "$0"
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r1'
      IntOp $1 $1 & 0xFFFFFFE0
      IntOp $1 $1 | ${SA_SS_ICON}
      IntOp $1 $1 | ${SA_SS_CENTERIMAGE}
      IntOp $1 $1 | ${SA_SS_REALSIZECONTROL}
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r1)'
      SetCtlColors $R0 "" "171B2B"
      StrCpy $3 32
      System::Call '*(i,i,i,i) p.r2'
      ${If} $2 != 0
        System::Call 'USER32::GetClientRect(p R0, p r2)'
        System::Call '*$2(i, i, i.r1, i.r3)'
        System::Free $2
        ${If} $1 < $3
          StrCpy $3 $1
        ${EndIf}
        ${If} $3 < 32
          StrCpy $3 32
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::LoadImageW(p 0, w r0, i ${SA_IMAGE_ICON}, i r3, i r3, i ${SA_LR_LOADFROMFILE}) p.r1'
      ${If} $1 <> 0
        SendMessage $R0 ${SA_STM_SETIMAGE} ${SA_IMAGE_ICON} $1
        ${If} $saUnHeaderIcon <> 0
          System::Call 'USER32::DestroyIcon(p $saUnHeaderIcon)'
        ${EndIf}
        StrCpy $saUnHeaderIcon $1
        System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
        System::Call 'USER32::InvalidateRect(p R0, p 0, i 1)'
      ${EndIf}
    ${EndIf}
    Pop $R0
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaBuildSolidBmp
    Push $3
    Push $4
    Push $5
    Push $6

    StrCpy $saUnTmpBmp 0
    ${If} $saUnGdipToken <> 0
    ${AndIf} $R3 > 0
    ${AndIf} $R4 > 0
      System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R3, i R4, i 0, i 0x0026200A, p 0, *p.r3) i.r5'
      ${If} $5 = 0
      ${AndIf} $3 <> 0
        System::Call 'gdiplus::GdipGetImageGraphicsContext(p r3, *p.r4) i.r5'
        ${If} $5 = 0
        ${AndIf} $4 <> 0
          System::Call 'gdiplus::GdipGraphicsClear(p r4, i R6)'
          System::Call 'gdiplus::GdipDeleteGraphics(p r4)'
        ${EndIf}
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r3, *p.r6, i 0xFF090B18) i.r5'
        ${If} $5 = 0
          StrCpy $saUnTmpBmp $6
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r3)'
      ${EndIf}
    ${EndIf}

    Pop $6
    Pop $5
    Pop $4
    Pop $3
  FunctionEnd

  Function un.SecretAreaBuildStyledBoxBmp
    Push $3
    Push $4
    Push $5
    Push $6
    Push $R8
    Push $R9

    StrCpy $saUnTmpBmp 0
    ${If} $saUnGdipToken <> 0
    ${AndIf} $R3 > 4
    ${AndIf} $R4 > 4
      System::Call 'gdiplus::GdipCreateBitmapFromScan0(i R3, i R4, i 0, i 0x0026200A, p 0, *p.r3) i.r5'
      ${If} $5 = 0
      ${AndIf} $3 <> 0
        System::Call 'gdiplus::GdipGetImageGraphicsContext(p r3, *p.r4) i.r5'
        ${If} $5 = 0
        ${AndIf} $4 <> 0
          System::Call 'gdiplus::GdipGraphicsClear(p r4, i R6)'

          IntOp $6 $R3 - 2
          IntOp $R8 $R4 - 2
          System::Call 'gdiplus::GdipCreateSolidFill(i 0xFF171B2B, *p.r5) i.R9'
          ${If} $R9 = 0
          ${AndIf} $5 <> 0
            System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 1, i 1, i r6, i R8)'
            System::Call 'gdiplus::GdipDeleteBrush(p r5)'
          ${EndIf}

          ${If} $R5 > 0
            System::Call 'gdiplus::GdipCreateSolidFill(i R7, *p.r5) i.R9'
            ${If} $R9 = 0
            ${AndIf} $5 <> 0
              System::Call 'gdiplus::GdipFillRectangleI(p r4, p r5, i 0, i 0, i R3, i R5)'
              System::Call 'gdiplus::GdipDeleteBrush(p r5)'
            ${EndIf}
          ${EndIf}

          System::Call 'gdiplus::GdipDeleteGraphics(p r4)'
        ${EndIf}
        System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r3, *p.r6, i 0xFF090B18) i.r5'
        ${If} $5 = 0
          StrCpy $saUnTmpBmp $6
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r3)'
      ${EndIf}
    ${EndIf}

    Pop $R9
    Pop $R8
    Pop $6
    Pop $5
    Pop $4
    Pop $3
  FunctionEnd

  Function un.SecretAreaRenderSidebarBitmap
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
    ${If} $saUnGdipToken <> 0
    ${AndIf} $0 > 0
    ${AndIf} $1 > 0
      System::Call 'gdiplus::GdipCreateBitmapFromFile(w "$PLUGINSDIR\sa-sidebar.png", *p.r2) i.r5'
      ${If} $5 = 0
      ${AndIf} $2 <> 0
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
          ${If} $6 = 0
          ${AndIf} $5 <> 0
            System::Call 'gdiplus::GdipGetImageGraphicsContext(p r5, *p.r6) i.r4'
            ${If} $4 = 0
            ${AndIf} $6 <> 0
              System::Call 'gdiplus::GdipGraphicsClear(p r6, i 0xFF090B18)'
              System::Call 'gdiplus::GdipSetInterpolationMode(p r6, i 7)'
              System::Call 'gdiplus::GdipSetPixelOffsetMode(p r6, i 4)'
              System::Call 'gdiplus::GdipDrawImageRectRectI(p r6, p r2, i 0, i 0, i r0, i r1, i R8, i R9, i R7, i R5, i 2, p 0, p 0, p 0)'
              System::Call 'gdiplus::GdipDeleteGraphics(p r6)'
            ${EndIf}
            System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r5, *p.r7, i 0xFF090B18) i.r6'
            System::Call 'gdiplus::GdipDisposeImage(p r5)'
          ${EndIf}
        ${EndIf}
        System::Call 'gdiplus::GdipDisposeImage(p r2)'
      ${EndIf}
    ${EndIf}

    ${If} $7 = 0
      System::Call 'USER32::LoadImageW(p 0, w "$PLUGINSDIR\sa-sidebar.bmp", i ${IMAGE_BITMAP}, i r0, i r1, i ${LR_LOADFROMFILE}) p.r7'
    ${EndIf}

    StrCpy $0 $7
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
    Exch
    Pop $1
    Exch $0
    Pop $0
  FunctionEnd

  Function un.SecretAreaEnsureParentVisible
    ${If} ${Silent}
      Return
    ${EndIf}
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7

    System::Call 'USER32::IsIconic(p $HWNDPARENT) i.r0'
    System::Call 'USER32::IsWindowVisible(p $HWNDPARENT) i.r1'
    ${If} $0 <> 0
      ShowWindow $HWNDPARENT ${SA_SW_RESTORE}
    ${EndIf}

    System::Call '*(i,i,i,i) p.r2'
    ${If} $2 <> 0
      System::Call 'USER32::GetWindowRect(p $HWNDPARENT, p r2)'
      System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
      IntOp $7 $5 - $3
      ${If} $3 < -10000
      ${OrIf} $4 < -10000
      ${OrIf} $7 < 200
        IntOp $6 $6 - $4
        ${If} $7 < 320
          StrCpy $7 514
        ${EndIf}
        ${If} $6 < 220
          StrCpy $6 388
        ${EndIf}
        System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETWORKAREA}, i 0, p r2, i 0) i.r5'
        ${If} $5 <> 0
          System::Call '*$2(i.r3, i.r4, i, i)'
          IntOp $3 $3 + 32
          IntOp $4 $4 + 32
        ${Else}
          StrCpy $3 32
          StrCpy $4 32
        ${EndIf}
        System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i r7, i r6, i 0x0050)'
      ${EndIf}
      System::Free $2
    ${EndIf}

    ${If} $saUnWindowShown != "1"
    ${OrIf} $1 = 0
    ${OrIf} $0 <> 0
      StrCpy $saUnWindowShown "1"
      ShowWindow $HWNDPARENT ${SA_SW_SHOWNORMAL}
      System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 0x0043)'
      System::Call 'USER32::SetForegroundWindow(p $HWNDPARENT)'
      BringToFront
      System::Call 'USER32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x0185)'
    ${EndIf}

    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaCleanupPageGdi
    ${If} $saUnTempBmp1 <> 0
      System::Call 'GDI32::DeleteObject(p $saUnTempBmp1)'
      StrCpy $saUnTempBmp1 0
    ${EndIf}
    ${If} $saUnCardBmp <> 0
      System::Call 'GDI32::DeleteObject(p $saUnCardBmp)'
      StrCpy $saUnCardBmp 0
    ${EndIf}
    ${If} $saUnTempIcon0 <> 0
      System::Call 'USER32::DestroyIcon(p $saUnTempIcon0)'
      StrCpy $saUnTempIcon0 0
    ${EndIf}
    ${If} $saUnCardIcon <> 0
      System::Call 'USER32::DestroyIcon(p $saUnCardIcon)'
      StrCpy $saUnCardIcon 0
    ${EndIf}
  FunctionEnd

  Function un.SecretAreaHideBuiltInLines
    Push $0
    Push $1
    Push $2
    Push $3
    Push $R0

    GetDlgItem $R0 $HWNDPARENT 1035
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1036
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1045
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}
    ${If} $mui.Line.Standard <> 0
      ShowWindow $mui.Line.Standard ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p $mui.Line.Standard, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}
    ${If} $mui.Line.FullWindow <> 0
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p $mui.Line.FullWindow, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}

    System::Call 'USER32::GetWindow(p $HWNDPARENT, i 5) p.r0'
    ${DoWhile} $0 <> 0
      System::Call 'USER32::GetClassNameW(p r0, t .r1, i 32)'
      ${If} $1 == "Static"
        System::Call 'USER32::GetDlgCtrlID(p r0) i.r3'
        ${If} $3 < 2001
        ${OrIf} $3 > 2006
          System::Call 'USER32::GetWindowLongW(p r0, i -16) i.r2'
          IntOp $3 $2 & 0x1F
          ${If} $3 = 0x10
          ${OrIf} $3 = 0x11
          ${OrIf} $3 = 0x12
            ShowWindow $0 ${SW_HIDE}
            System::Call 'USER32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
          ${Else}
            IntOp $3 $2 & 0x1000
            ${If} $3 <> 0
              ShowWindow $0 ${SW_HIDE}
              System::Call 'USER32::SetWindowPos(p r0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      System::Call 'USER32::GetWindow(p r0, i 2) p.r0'
    ${Loop}

    Pop $R0
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaApplyChromeLayout
    Push $0
    Push $R0

    ${If} $saUnSidebarCtrl <> 0
      ShowWindow $saUnSidebarCtrl ${SW_SHOW}
    ${EndIf}
    ${If} $saUnDividerCtrl <> 0
      ShowWindow $saUnDividerCtrl ${SW_SHOW}
    ${EndIf}

    !insertmacro SA_UN_MapRightRect $HWNDPARENT 109 0 223 36
    GetDlgItem $R0 $HWNDPARENT 1034
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Background
    ${EndIf}
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_SHOW}
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 1, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    StrCpy $R2 $R4
    ${If} $saUnHeaderAccentCtrl = 0
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i 2, p $HWNDPARENT, i 2003, p 0, p 0) p.s'
      Pop $saUnHeaderAccentCtrl
    ${Else}
      ShowWindow $saUnHeaderAccentCtrl ${SW_SHOW}
      System::Call 'USER32::SetWindowPos(p $saUnHeaderAccentCtrl, p 0, i R1, i R2, i R3, i 2, i 0x0054)'
    ${EndIf}
    ${If} $saUnHeaderAccentCtrl <> 0
      ${If} $saUnHeaderAccentBmp = 0
        Push $R4
        StrCpy $R4 2
        StrCpy $R6 0xFF7000FF
        Call un.SecretAreaBuildSolidBmp
        StrCpy $saUnHeaderAccentBmp $saUnTmpBmp
        Pop $R4
      ${EndIf}
      ${If} $saUnHeaderAccentBmp <> 0
        SendMessage $saUnHeaderAccentCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saUnHeaderAccentBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saUnHeaderAccentCtrl, p 0, i 0, i 0, i 0, i 0, i 0x0057)'
    ${EndIf}

    !insertmacro SA_UN_MapRightRect $HWNDPARENT 116 6 22 22
    GetDlgItem $R0 $HWNDPARENT 1046
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Image
    ${EndIf}
    ${If} $R0 <> 0
      ${If} $saUnHeaderIconCtrl <> 0
        ShowWindow $saUnHeaderIconCtrl ${SW_HIDE}
      ${EndIf}
    ${Else}
      ${If} $saUnHeaderIconCtrl = 0
        System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_ICON}|${SA_SS_CENTERIMAGE}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p $HWNDPARENT, i 2006, p 0, p 0) p.s'
        Pop $saUnHeaderIconCtrl
      ${EndIf}
      StrCpy $R0 $saUnHeaderIconCtrl
    ${EndIf}
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_SHOW}
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      IntOp $0 $0 | ${SA_SS_ICON}
      IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
      IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    ; Hide built-in IDD_INST icon 1039 (top-right of 332u dialog) so it never paints a duplicate wolf over header text
    GetDlgItem $R0 $HWNDPARENT 1039
    ${If} $R0 <> 0
    ${AndIf} $R0 <> $saUnHeaderIconCtrl
    ${AndIf} $R0 <> $mui.Header.Image
      ShowWindow $R0 ${SW_HIDE}
      System::Call 'USER32::SetWindowPos(p R0, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    ${EndIf}

    !insertmacro SA_UN_MapRightRect $HWNDPARENT 142 6 184 13
    GetDlgItem $R0 $HWNDPARENT 1037
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.Text
    ${EndIf}
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_SHOW}
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "F5F3FF" "171B2B"
      SendMessage $R0 ${WM_SETFONT} $saUnCardTitleFont 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    !insertmacro SA_UN_MapRightRect $HWNDPARENT 142 19 184 12
    GetDlgItem $R0 $HWNDPARENT 1038
    ${If} $R0 = 0
      StrCpy $R0 $mui.Header.SubText
    ${EndIf}
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_SHOW}
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      SetCtlColors $R0 "C4B5FD" "171B2B"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0050)'
    ${EndIf}

    Call un.SecretAreaHideBuiltInLines

    GetDlgItem $R0 $HWNDPARENT 1018
    ${If} $R0 <> 0
      !insertmacro SA_UN_MapRightRect $HWNDPARENT 115 42 211 147
      System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r0'
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p R0, i -16, i r0)'
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 0 193 332 1
    ${If} $saUnFooterDividerCtrl = 0
      System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i 2, p $HWNDPARENT, i 2004, p 0, p 0) p.s'
      Pop $saUnFooterDividerCtrl
    ${Else}
      System::Call 'USER32::SetWindowPos(p $saUnFooterDividerCtrl, p 0, i R1, i R2, i R3, i 2, i 0x0054)'
    ${EndIf}
    ${If} $saUnFooterDividerCtrl <> 0
      ${If} $saUnFooterDividerBmp = 0
        Push $R4
        StrCpy $R4 2
        StrCpy $R6 0xFF171B2B
        Call un.SecretAreaBuildSolidBmp
        StrCpy $saUnFooterDividerBmp $saUnTmpBmp
        Pop $R4
      ${EndIf}
      ${If} $saUnFooterDividerBmp <> 0
        SendMessage $saUnFooterDividerCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saUnFooterDividerBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saUnFooterDividerCtrl, p 0, i 0, i 0, i 0, i 0, i 0x0057)'
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 8 199 156 12
    GetDlgItem $R0 $HWNDPARENT 1028
    ${If} $R0 = 0
      StrCpy $R0 $mui.Branding.Text
    ${EndIf}
    ${If} $R0 <> 0
      SetCtlColors $R0 "9D7BFF" "090B18"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1256
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Branding.Background <> 0
      ShowWindow $mui.Branding.Background ${SW_HIDE}
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 170 197 49 14
    GetDlgItem $R0 $HWNDPARENT 3
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Back
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 223 197 49 14
    GetDlgItem $R0 $HWNDPARENT 1
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Next
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
      SendMessage $R0 ${WM_SETFONT} $saUnBoldFont 0
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 276 197 49 14
    GetDlgItem $R0 $HWNDPARENT 2
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Cancel
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    Pop $R0
    Pop $0
  FunctionEnd

  ; Prepares compact 332u x 214u frame for MUI2 Finish page (1044 dialog + 164x314 sidebar)
  Function un.SecretAreaEnterFinishChrome
    ${If} $saUnFinishChromeEntered <> 0
      Return
    ${EndIf}
    StrCpy $saUnFinishChromeEntered 1

    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9
    Push $R0
    Push $R5
    Push $R6
    Push $R7
    Push $R8

    ${If} $saUnSidebarCtrl <> 0
      ShowWindow $saUnSidebarCtrl ${SW_HIDE}
    ${EndIf}
    ${If} $saUnDividerCtrl <> 0
      ShowWindow $saUnDividerCtrl ${SW_HIDE}
    ${EndIf}
    ${If} $saUnHeaderAccentCtrl <> 0
      ShowWindow $saUnHeaderAccentCtrl ${SW_HIDE}
    ${EndIf}
    ${If} $saUnHeaderIconCtrl <> 0
      ShowWindow $saUnHeaderIconCtrl ${SW_HIDE}
    ${EndIf}

    GetDlgItem $R0 $HWNDPARENT 1034
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Header.Background <> 0
      ShowWindow $mui.Header.Background ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1037
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Header.Text <> 0
      ShowWindow $mui.Header.Text ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1038
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Header.SubText <> 0
      ShowWindow $mui.Header.SubText ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1046
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Header.Image <> 0
      ShowWindow $mui.Header.Image ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1039
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1018
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}

    Call un.SecretAreaHideBuiltInLines

    !insertmacro SA_MapRect $HWNDPARENT 0 0 332 214
    StrCpy $R5 $R3
    StrCpy $R6 $R4
    ${If} $R5 < 320
      StrCpy $R5 498
    ${EndIf}
    ${If} $R6 < 200
      StrCpy $R6 349
    ${EndIf}

    System::Call '*(i,i,i,i) p.r1'
    System::Call '*(i,i,i,i) p.r2'
    ${If} $1 <> 0
    ${AndIf} $2 <> 0
      System::Call 'USER32::GetWindowRect(p $HWNDPARENT, p r1)'
      System::Call 'USER32::GetClientRect(p $HWNDPARENT, p r2)'
      System::Call '*$1(i.r3, i.r4, i.r5, i.r6)'
      System::Call '*$2(i, i, i.r7, i.r8)'
      IntOp $5 $5 - $3
      IntOp $6 $6 - $4
      IntOp $7 $5 - $7
      IntOp $8 $6 - $8
      ${If} $7 <= 0
      ${OrIf} $7 > 64
        StrCpy $7 16
      ${EndIf}
      ${If} $8 <= 0
      ${OrIf} $8 > 128
        StrCpy $8 39
      ${EndIf}
      IntOp $R7 $R5 + $7
      IntOp $R8 $R6 + $8

      System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETWORKAREA}, i 0, p r2, i 0) i.r9'
      ${If} $9 <> 0
        System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
        IntOp $7 $5 - $3
        IntOp $8 $6 - $4
        ${If} $7 > 200
        ${AndIf} $8 > 200
          IntOp $7 $7 - $R7
          IntOp $7 $7 / 2
          IntOp $7 $3 + $7
          IntOp $8 $8 - $R8
          IntOp $8 $8 / 2
          IntOp $8 $4 + $8
          StrCpy $3 $7
          StrCpy $4 $8
        ${EndIf}
      ${EndIf}

      System::Free $1
      System::Free $2
      System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i R7, i R8, i 0x0014)'
    ${Else}
      ${If} $1 <> 0
        System::Free $1
      ${EndIf}
      ${If} $2 <> 0
        System::Free $2
      ${EndIf}
    ${EndIf}

    ${If} $saUnFooterDividerCtrl <> 0
      !insertmacro SA_MapRect $HWNDPARENT 0 193 332 1
      System::Call 'USER32::SetWindowPos(p $saUnFooterDividerCtrl, p 0, i R1, i R2, i R3, i 2, i 0x0050)'
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 8 199 156 12
    GetDlgItem $R0 $HWNDPARENT 1028
    ${If} $R0 = 0
      StrCpy $R0 $mui.Branding.Text
    ${EndIf}
    ${If} $R0 <> 0
      SetCtlColors $R0 "9D7BFF" "090B18"
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ${EndIf}
    GetDlgItem $R0 $HWNDPARENT 1256
    ${If} $R0 <> 0
      ShowWindow $R0 ${SW_HIDE}
    ${EndIf}
    ${If} $mui.Branding.Background <> 0
      ShowWindow $mui.Branding.Background ${SW_HIDE}
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 170 197 49 14
    GetDlgItem $R0 $HWNDPARENT 3
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Back
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 223 197 49 14
    GetDlgItem $R0 $HWNDPARENT 1
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Next
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
      SendMessage $R0 ${WM_SETFONT} $saUnBoldFont 0
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 276 197 49 14
    GetDlgItem $R0 $HWNDPARENT 2
    ${If} $R0 = 0
      StrCpy $R0 $mui.Button.Cancel
    ${EndIf}
    ${If} $R0 <> 0
      System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p R0, w "DarkMode_Explorer", p 0)'
    ${EndIf}

    System::Call 'USER32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x0185)'

    Pop $R8
    Pop $R7
    Pop $R6
    Pop $R5
    Pop $R0
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaUnGuiInit
    StrCpy $saUnGdipToken 0
    StrCpy $saUnAssetsReady "0"
    StrCpy $saUnWindowShown "0"
    StrCpy $saUnSidebarCtrl 0
    StrCpy $saUnSidebarBmp 0
    StrCpy $saUnDividerCtrl 0
    StrCpy $saUnHeaderAccentCtrl 0
    StrCpy $saUnHeaderAccentBmp 0
    StrCpy $saUnFooterDividerCtrl 0
    StrCpy $saUnFooterDividerBmp 0
    StrCpy $saUnHeaderIconCtrl 0
    StrCpy $saUnHeaderIcon 0
    StrCpy $saUnDlg 0
    StrCpy $saUnTmpBmp 0
    StrCpy $saUnBoxHwnd 0
    StrCpy $saUnCardBmp 0
    StrCpy $saUnCardHwnd 0
    StrCpy $saUnCardIcon 0
    StrCpy $saUnTempBmp1 0
    StrCpy $saUnTempIcon0 0
    StrCpy $saUnPhaseLabel 0
    StrCpy $saUnGlowBar 0
    StrCpy $saUnInstStyled 0
    StrCpy $saUnFinishChromeEntered 0

    Call un.SecretAreaEnsureAssets

    StrCpy $saUnReducedMotion "0"
    System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETCLIENTAREAANIMATION}, i 0, *i 1 .r0, i 0) i.r1'
    ${If} $1 <> 0
    ${AndIf} $0 = 0
      StrCpy $saUnReducedMotion "1"
    ${EndIf}

    System::Call '*(i 1, p 0, i 0, i 0) p.r1'
    ${If} $1 <> 0
      System::Call 'gdiplus::GdiplusStartup(*p.r2, p r1, p 0) i.r0'
      System::Free $1
      ${If} $0 = 0
        StrCpy $saUnGdipToken $2
      ${EndIf}
    ${EndIf}

    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4) i.r0'
    ${If} $0 <> 0
      System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'
    ${EndIf}

    CreateFont $saUnTitleFont "$(^Font)" "10" "700"
    CreateFont $saUnCardTitleFont "$(^Font)" "10" "700"
    CreateFont $saUnBoldFont "$(^Font)" "8" "700"
    CreateFont $saUnSmallFont "$(^Font)" "8" "400"

    !insertmacro SA_MapRect $HWNDPARENT 0 0 332 214
    StrCpy $R5 $R3
    StrCpy $R6 $R4
    ${If} $R5 < 320
      StrCpy $R5 498
    ${EndIf}
    ${If} $R6 < 200
      StrCpy $R6 349
    ${EndIf}

    System::Call '*(i,i,i,i) p.r1'
    System::Call '*(i,i,i,i) p.r2'
    ${If} $1 <> 0
    ${AndIf} $2 <> 0
      System::Call 'USER32::GetWindowRect(p $HWNDPARENT, p r1)'
      System::Call 'USER32::GetClientRect(p $HWNDPARENT, p r2)'
      System::Call '*$1(i.r3, i.r4, i.r5, i.r6)'
      System::Call '*$2(i, i, i.r7, i.r8)'
      IntOp $5 $5 - $3
      IntOp $6 $6 - $4
      IntOp $7 $5 - $7
      IntOp $8 $6 - $8
      ${If} $7 <= 0
      ${OrIf} $7 > 64
        StrCpy $7 16
      ${EndIf}
      ${If} $8 <= 0
      ${OrIf} $8 > 128
        StrCpy $8 39
      ${EndIf}
      IntOp $R7 $R5 + $7
      IntOp $R8 $R6 + $8

      System::Call 'USER32::SystemParametersInfoW(i ${SA_SPI_GETWORKAREA}, i 0, p r2, i 0) i.r9'
      ${If} $9 <> 0
        System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
        IntOp $7 $5 - $3
        IntOp $8 $6 - $4
        ${If} $7 > 200
        ${AndIf} $8 > 200
          IntOp $7 $7 - $R7
          IntOp $7 $7 / 2
          IntOp $7 $3 + $7
          ${If} $7 < $3
            IntOp $7 $3 + 8
          ${EndIf}
          IntOp $8 $8 - $R8
          IntOp $8 $8 / 2
          IntOp $8 $4 + $8
          ${If} $8 < $4
            IntOp $8 $4 + 8
          ${EndIf}
          StrCpy $3 $7
          StrCpy $4 $8
        ${Else}
          StrCpy $3 16
          StrCpy $4 16
        ${EndIf}
      ${Else}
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
      ${EndIf}

      System::Free $1
      System::Free $2
      System::Call 'USER32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i R7, i R8, i 0x0014)'
    ${Else}
      ${If} $1 <> 0
        System::Free $1
      ${EndIf}
      ${If} $2 <> 0
        System::Free $2
      ${EndIf}
    ${EndIf}

    SetCtlColors $HWNDPARENT "F5F3FF" "090B18"

    !insertmacro SA_MapRect $HWNDPARENT 0 0 109 193
    StrCpy $R7 $R3
    StrCpy $R8 $R4
    ${If} $(^RTL) == 1
      IntOp $R1 $R5 - $R7
    ${Else}
      StrCpy $R1 0
    ${EndIf}

    System::Call 'USER32::CreateWindowExW(i ${SA_WS_EX_NOINHERITLAYOUT}, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i 0, i R7, i R8, p $HWNDPARENT, i 2001, p 0, p 0) p.s'
    Pop $saUnSidebarCtrl
    Push $R7
    Push $R8
    Call un.SecretAreaRenderSidebarBitmap
    StrCpy $saUnSidebarBmp $0
    ${If} $saUnSidebarCtrl <> 0
      ${If} $saUnSidebarBmp <> 0
        SendMessage $saUnSidebarCtrl ${STM_SETIMAGE} ${IMAGE_BITMAP} $saUnSidebarBmp
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saUnSidebarCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    ${If} $(^RTL) == 1
      IntOp $R1 $R5 - $R7
      IntOp $R1 $R1 - 1
    ${Else}
      StrCpy $R1 $R7
    ${EndIf}
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}, i R1, i 0, i 1, i R8, p $HWNDPARENT, i 2002, p 0, p 0) p.s'
    Pop $saUnDividerCtrl
    ${If} $saUnDividerCtrl <> 0
      SetCtlColors $saUnDividerCtrl "7000FF" "7000FF"
      System::Call 'USER32::SetWindowPos(p $saUnDividerCtrl, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    Call un.SecretAreaApplyChromeLayout
    Push "$PLUGINSDIR\sa-installer.ico"
    Call un.SecretAreaSetHeaderIcon
  FunctionEnd

  Function un.SecretAreaFindInstFilesDlg
    StrCpy $R0 0
    ${If} $mui.InstFilesPage <> 0
      GetDlgItem $0 $mui.InstFilesPage 1004
      ${If} $0 <> 0
        StrCpy $R0 $mui.InstFilesPage
      ${EndIf}
    ${EndIf}
    ${If} $R0 = 0
      StrCpy $2 0
      ${Do}
        System::Call 'USER32::FindWindowExW(p $HWNDPARENT, p r2, w "#32770", p 0) p.r2'
        ${If} $2 = 0
          ${ExitDo}
        ${EndIf}
        GetDlgItem $0 $2 1004
        ${If} $0 <> 0
          StrCpy $R0 $2
          ${ExitDo}
        ${EndIf}
      ${Loop}
    ${EndIf}
  FunctionEnd

  Function un.SecretAreaStyleInstFilesControls
    ${If} $R0 = 0
      Return
    ${EndIf}

    Push $0
    Push $1
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    Push $R9

    GetDlgItem $0 $R0 1004
    ${If} $0 <> 0
      !insertmacro SA_MapRect $R0 8 43 193 11
      System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
      System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $0, w " ", w " ")'
      SendMessage $0 ${SA_PBM_SETBARCOLOR} 0 0x00FF2CB5
      SendMessage $0 ${SA_PBM_SETBKCOLOR} 0 0x00180B09
      System::Call 'USER32::RedrawWindow(p $0, p 0, p 0, i 0x0185)'
    ${EndIf}

    GetDlgItem $0 $R0 1006
    ${If} $0 <> 0
      !insertmacro SA_MapRect $R0 8 60 193 13
      System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
      System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      SendMessage $0 ${WM_SETFONT} $saUnBoldFont 0
      SetCtlColors $0 "F5F3FF" "171B2B"
    ${EndIf}

    GetDlgItem $0 $R0 1027
    ${If} $0 <> 0
      !insertmacro SA_MapRect $R0 127 78 82 14
      System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
      System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $0, w "DarkMode_Explorer", p 0)'
      SendMessage $0 ${WM_SETFONT} $saUnBoldFont 0
      System::Call 'USER32::InvalidateRect(p $0, p 0, i 1)'
    ${EndIf}

    GetDlgItem $0 $R0 1016
    ${If} $0 <> 0
      !insertmacro SA_MapRect $R0 0 95 209 50
      System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
      IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
      System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'UXTHEME::SetWindowTheme(p $0, w " ", w " ")'
      SendMessage $0 ${SA_LVM_SETBKCOLOR} 0 0x002B1B17
      SendMessage $0 ${SA_LVM_SETTEXTBKCOLOR} 0 0x002B1B17
      SendMessage $0 ${SA_LVM_SETTEXTCOLOR} 0 0x00FFF3F5
      IntOp $1 $R3 - 24
      ${If} $1 < 120
        StrCpy $1 $R3
      ${EndIf}
      SendMessage $0 ${SA_LVM_SETCOLUMNWIDTH} 0 $1
      System::Call 'USER32::InvalidateRect(p $0, p 0, i 1)'
    ${EndIf}

    Pop $R9
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaStyleUnInstFiles
    ${If} $saUnInstStyled <> 0
      Return
    ${EndIf}

    Push $0
    Push $1
    Push $2
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    Push $R5
    Push $R6
    Push $R7
    Push $R9

    Call un.SecretAreaEnsureAssets
    Call un.SecretAreaCleanupPageGdi
    Call un.SecretAreaApplyChromeLayout

    !insertmacro MUI_HEADER_TEXT "$(SA_UNINST_H_TITLE)" "$(SA_UNINST_H_SUB)"
    Push "$PLUGINSDIR\sa-installer.ico"
    Call un.SecretAreaSetHeaderIcon

    ; Find the active IDD_INSTFILES #32770 child owning IDC_PROGRESS (1004), skipping hidden UnWelcome dialog
    Call un.SecretAreaFindInstFilesDlg
    ${If} $R0 = 0
      Pop $R9
      Pop $R7
      Pop $R6
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
      Pop $2
      Pop $1
      Pop $0
      Return
    ${EndIf}

    StrCpy $saUnInstStyled 1
    !insertmacro SA_UN_MapRightRect $HWNDPARENT 115 42 211 147
    System::Call 'USER32::GetWindowLongW(p R0, i -16) i.r1'
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p R0, i -16, i r1)'
    System::Call 'USER32::SetWindowPos(p R0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
    ShowWindow $R0 ${SW_SHOW}
    SetCtlColors $R0 "F5F3FF" "090B18"

    !insertmacro SA_MapRect $R0 0 2 209 74
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_BITMAP}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p R0, i 3001, p 0, p 0) p.s'
    Pop $saUnBoxHwnd
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call un.SecretAreaBuildStyledBoxBmp
    StrCpy $saUnCardBmp $saUnTmpBmp
    ${If} $saUnBoxHwnd <> 0
    ${AndIf} $saUnCardBmp <> 0
      SendMessage $saUnBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saUnCardBmp
    ${EndIf}

    !insertmacro SA_MapRect $R0 8 8 24 24
    ${If} $R3 < $R4
      StrCpy $1 $R3
    ${Else}
      StrCpy $1 $R4
    ${EndIf}
    ${If} $1 < 32
      StrCpy $1 32
    ${EndIf}
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_ICON}|${SA_SS_CENTERIMAGE}|${SA_SS_REALSIZECONTROL}, i R1, i R2, i R3, i R4, p R0, i 3002, p 0, p 0) p.s'
    Pop $saUnCardHwnd
    ${If} $saUnCardHwnd <> 0
    ${AndIf} ${FileExists} "$PLUGINSDIR\sa-installer.ico"
      SetCtlColors $saUnCardHwnd "" "171B2B"
      System::Call 'USER32::LoadImageW(p 0, w "$PLUGINSDIR\sa-installer.ico", i ${SA_IMAGE_ICON}, i r1, i r1, i ${SA_LR_LOADFROMFILE}) p.r1'
      ${If} $1 <> 0
        SendMessage $saUnCardHwnd ${SA_STM_SETIMAGE} ${SA_IMAGE_ICON} $1
        StrCpy $saUnCardIcon $1
        System::Call 'USER32::SetWindowPos(p $saUnCardHwnd, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
        System::Call 'USER32::InvalidateRect(p $saUnCardHwnd, p 0, i 1)'
      ${EndIf}
    ${EndIf}

    !insertmacro SA_MapRect $R0 36 8 167 13
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_UNINST_CARD_TITLE)", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}, i R1, i R2, i R3, i R4, p R0, i 3003, p 0, p 0) p.s'
    Pop $0
    ${If} $0 <> 0
      SendMessage $0 ${WM_SETFONT} $saUnCardTitleFont 0
      SetCtlColors $0 "F5F3FF" "171B2B"
      System::Call 'USER32::SetWindowPos(p $0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $R0 36 22 167 18
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_UNINST_PHASE_ACTIVE)", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}, i R1, i R2, i R3, i R4, p R0, i 3004, p 0, p 0) p.s'
    Pop $saUnPhaseLabel
    ${If} $saUnPhaseLabel <> 0
      SendMessage $saUnPhaseLabel ${WM_SETFONT} $saUnSmallFont 0
      SetCtlColors $saUnPhaseLabel "FFC000" "171B2B"
      System::Call 'USER32::SetWindowPos(p $saUnPhaseLabel, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $R0 8 56 193 2
    System::Call 'USER32::CreateWindowExW(i 0, w "msctls_progress32", w "", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_PBS_MARQUEE}, i R1, i R2, i R3, i R4, p R0, i 3005, p 0, p 0) p.s'
    Pop $saUnGlowBar
    ${If} $saUnGlowBar <> 0
      System::Call 'UXTHEME::SetWindowTheme(p $saUnGlowBar, w " ", w " ")'
      SendMessage $saUnGlowBar ${SA_PBM_SETBARCOLOR} 0 0x0000C0FF
      SendMessage $saUnGlowBar ${SA_PBM_SETBKCOLOR} 0 0x002B1B17
      ${If} $saUnReducedMotion != "1"
        SendMessage $saUnGlowBar ${SA_PBM_SETMARQUEE} 1 32
      ${EndIf}
      System::Call 'USER32::SetWindowPos(p $saUnGlowBar, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    !insertmacro SA_MapRect $R0 0 79 124 14
    System::Call 'USER32::CreateWindowExW(i 0, w "STATIC", w "$(SA_UNINST_TARGET_PREFIX) $INSTDIR", i ${WS_CHILD}|${WS_VISIBLE}|${SA_WS_CLIPSIBLINGS}|${SA_SS_NOPREFIX}|0x00008000, i R1, i R2, i R3, i R4, p R0, i 3006, p 0, p 0) p.s'
    Pop $0
    ${If} $0 <> 0
      SendMessage $0 ${WM_SETFONT} $saUnSmallFont 0
      SetCtlColors $0 "9D7BFF" "090B18"
      System::Call 'USER32::SetWindowPos(p $0, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    Call un.SecretAreaStyleInstFilesControls

    ${If} $saUnBoxHwnd <> 0
      System::Call 'USER32::SetWindowPos(p $saUnBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
    ${EndIf}

    SetDetailsPrint listonly
    DetailPrint "$(SA_UNINST_CARD_TITLE)"
    DetailPrint "$(SA_UNINST_TARGET_PREFIX) $INSTDIR"
    DetailPrint "$(SA_UNINST_PHASE_ACTIVE)"
    SetDetailsPrint both

    System::Call 'USER32::RedrawWindow(p R0, p 0, p 0, i 0x0185)'
    System::Call 'USER32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x0185)'
    Call un.SecretAreaEnsureParentVisible

    Pop $R9
    Pop $R7
    Pop $R6
    Pop $R5
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function un.SecretAreaUnWelcomeShow
    Call un.SecretAreaEnsureAssets
    Call un.SecretAreaCleanupPageGdi
    Call un.SecretAreaApplyChromeLayout

    !insertmacro MUI_HEADER_TEXT "$(SA_UNINST_W_H_TITLE)" "$(SA_UNINST_W_H_SUB)"
    Push "$PLUGINSDIR\sa-installer.ico"
    Call un.SecretAreaSetHeaderIcon

    nsDialogs::Create 1018
    Pop $saUnDlg
    ${If} $saUnDlg == error
      Abort
    ${EndIf}
    SetCtlColors $saUnDlg "F5F3FF" "090B18"
    nsDialogs::SetRTL $(^RTL)

    !insertmacro SA_MapRect $HWNDPARENT 0 2 209 118
    ${NSD_CreateBitmap} 0u 0u 10u 10u ""
    Pop $saUnBoxHwnd
    System::Call 'USER32::GetWindowLongW(p $saUnBoxHwnd, i -16) i.r0'
    IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
    IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $saUnBoxHwnd, i -16, i r0)'
    System::Call 'USER32::SetWindowPos(p $saUnBoxHwnd, p 1, i R1, i R2, i R3, i R4, i 0x0010)'
    StrCpy $R5 2
    StrCpy $R6 0xFF7000FF
    StrCpy $R7 0xFFFFC000
    Call un.SecretAreaBuildStyledBoxBmp
    StrCpy $saUnTempBmp1 $saUnTmpBmp
    ${If} $saUnTempBmp1 <> 0
      SendMessage $saUnBoxHwnd ${STM_SETIMAGE} ${IMAGE_BITMAP} $saUnTempBmp1
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 8 9 24 24
    ${If} $R3 < $R4
      StrCpy $1 $R3
    ${Else}
      StrCpy $1 $R4
    ${EndIf}
    ${If} $1 < 32
      StrCpy $1 32
    ${EndIf}
    ${NSD_CreateIcon} 0u 0u 10u 10u ""
    Pop $saUnCardHwnd
    ${If} $saUnCardHwnd <> 0
    ${AndIf} ${FileExists} "$PLUGINSDIR\sa-installer.ico"
      System::Call 'USER32::GetWindowLongW(p $saUnCardHwnd, i -16) i.r0'
      IntOp $0 $0 & 0xFFFFFFE0
      IntOp $0 $0 | ${SA_SS_ICON}
      IntOp $0 $0 | ${SA_SS_CENTERIMAGE}
      IntOp $0 $0 | ${SA_SS_REALSIZECONTROL}
      IntOp $0 $0 | ${SA_WS_CLIPSIBLINGS}
      System::Call 'USER32::SetWindowLongW(p $saUnCardHwnd, i -16, i r0)'
      SetCtlColors $saUnCardHwnd "" "171B2B"
      System::Call 'USER32::SetWindowPos(p $saUnCardHwnd, p 0, i R1, i R2, i R3, i R4, i 0x0010)'
      System::Call 'USER32::LoadImageW(p 0, w "$PLUGINSDIR\sa-installer.ico", i ${SA_IMAGE_ICON}, i r1, i r1, i ${SA_LR_LOADFROMFILE}) p.r0'
      ${If} $0 <> 0
        SendMessage $saUnCardHwnd ${SA_STM_SETIMAGE} ${SA_IMAGE_ICON} $0
        StrCpy $saUnTempIcon0 $0
        System::Call 'USER32::SetWindowPos(p $saUnCardHwnd, p 0, i 0, i 0, i 0, i 0, i 0x0053)'
        System::Call 'USER32::InvalidateRect(p $saUnCardHwnd, p 0, i 1)'
      ${EndIf}
    ${EndIf}

    !insertmacro SA_MapRect $HWNDPARENT 36 8 167 19
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_UNINST_W_CARD_TITLE)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnTitleFont 0
    SetCtlColors $0 "F5F3FF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 36 27 167 12
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_UNINST_W_SUB)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnSmallFont 0
    SetCtlColors $0 "FFC000" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 8 43 193 38
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_UNINST_W_DESC)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnSmallFont 0
    SetCtlColors $0 "C4B5FD" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 8 84 193 11
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_UNINST_W_PATH_LABEL)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnBoldFont 0
    SetCtlColors $0 "F5F3FF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    !insertmacro SA_MapRect $HWNDPARENT 8 96 193 18
    ${NSD_CreateLabel} 0u 0u 10u 10u "$INSTDIR"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_SS_NOPREFIX}
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    IntOp $1 $1 | 0x00008000
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnSmallFont 0
    SetCtlColors $0 "9D7BFF" "171B2B"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    System::Call 'USER32::SetWindowPos(p $saUnBoxHwnd, p 1, i 0, i 0, i 0, i 0, i 0x0013)'

    !insertmacro SA_MapRect $HWNDPARENT 0 124 209 22
    ${NSD_CreateLabel} 0u 0u 10u 10u "$(SA_UNINST_W_HINT)"
    Pop $0
    System::Call 'USER32::GetWindowLongW(p $0, i -16) i.r1'
    IntOp $1 $1 | ${SA_WS_CLIPSIBLINGS}
    System::Call 'USER32::SetWindowLongW(p $0, i -16, i r1)'
    SendMessage $0 ${WM_SETFONT} $saUnSmallFont 0
    SetCtlColors $0 "9D7BFF" "090B18"
    System::Call 'USER32::SetWindowPos(p $0, p 0, i R1, i R2, i R3, i R4, i 0x0010)'

    Call un.SecretAreaEnsureParentVisible
    nsDialogs::Show
  FunctionEnd

  Function un.SecretAreaUnWelcomeLeave
    Call un.SecretAreaCleanupPageGdi
  FunctionEnd

  Function un.SecretAreaUnInstFilesShow
    Call un.SecretAreaStyleUnInstFiles
  FunctionEnd

  Function un.SecretAreaUnInstFilesLeave
    ${If} $saUnGlowBar <> 0
      SendMessage $saUnGlowBar ${SA_PBM_SETMARQUEE} 0 0
    ${EndIf}
    Call un.SecretAreaCleanupPageGdi
    ${IfNot} ${Abort}
      Call un.SecretAreaEnterFinishChrome
    ${EndIf}
  FunctionEnd

  Function un.onGUIEnd
    ${If} $saUnGlowBar <> 0
      SendMessage $saUnGlowBar ${SA_PBM_SETMARQUEE} 0 0
    ${EndIf}
    Call un.SecretAreaCleanupPageGdi
    ${If} $saUnSidebarBmp <> 0
      System::Call 'GDI32::DeleteObject(p $saUnSidebarBmp)'
      StrCpy $saUnSidebarBmp 0
    ${EndIf}
    ${If} $saUnHeaderAccentBmp <> 0
      System::Call 'GDI32::DeleteObject(p $saUnHeaderAccentBmp)'
      StrCpy $saUnHeaderAccentBmp 0
    ${EndIf}
    ${If} $saUnFooterDividerBmp <> 0
      System::Call 'GDI32::DeleteObject(p $saUnFooterDividerBmp)'
      StrCpy $saUnFooterDividerBmp 0
    ${EndIf}
    ${If} $saUnHeaderIcon <> 0
      System::Call 'USER32::DestroyIcon(p $saUnHeaderIcon)'
      StrCpy $saUnHeaderIcon 0
    ${EndIf}
    ${If} $saUnGdipToken <> 0
      System::Call 'gdiplus::GdiplusShutdown(p $saUnGdipToken)'
      StrCpy $saUnGdipToken 0
    ${EndIf}
  FunctionEnd

  Section "un.-SecretAreaStyle"
    ${IfNot} ${Silent}
      ${If} $saUnInstStyled = 0
        Call un.SecretAreaStyleUnInstFiles
      ${EndIf}
    ${EndIf}
  SectionEnd
!macroend

!macro customUnInstall
  ${IfNot} ${Silent}
    ${If} $saUnGlowBar <> 0
      SendMessage $saUnGlowBar ${SA_PBM_SETMARQUEE} 0 0
    ${EndIf}
    ${If} $saUnPhaseLabel <> 0
      SendMessage $saUnPhaseLabel ${WM_SETTEXT} 0 "STR:$(SA_UNINST_PHASE_COMPLETE)"
    ${EndIf}
    DetailPrint "$(SA_UNINST_PHASE_COMPLETE)"
  ${EndIf}
!macroend

!endif
