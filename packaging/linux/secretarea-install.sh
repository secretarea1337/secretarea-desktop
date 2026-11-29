#!/usr/bin/env bash
# ============================================================================
# SecretArea Desktop - Modern Linux AppImage Installer
# Installs SecretArea.AppImage into ~/.local/share/SecretArea with desktop
# integration, hicolor icon, secretarea:// protocol handler, and clean uninstall.
# ============================================================================
set -euo pipefail

APP_NAME="SecretArea"
APP_ID="site.secretarea.desktop"
DESKTOP_ID="secretarea.desktop"
INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/SecretArea"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"
TARGET_APPIMAGE="$INSTALL_DIR/SecretArea.AppImage"
DESKTOP_FILE="$APPS_DIR/$DESKTOP_ID"
SYMLINK_FILE="$BIN_DIR/secretarea"
DESKTOP_SHORTCUT="${XDG_DESKTOP_DIR:-$HOME/Desktop}/$DESKTOP_ID"

PURPLE='\033[38;5;135m'
GOLD='\033[38;5;220m'
LAVENDER='\033[38;5;183m'
GREEN='\033[38;5;84m'
RESET='\033[0m'
BOLD='\033[1m'

has_gui_dialog() {
  [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && (command -v zenity >/dev/null 2>&1 || command -v kdialog >/dev/null 2>&1)
}

ui_confirm() {
  local title="$1"
  local msg="$2"
  if command -v zenity >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    zenity --question --title="$title" --text="$msg" --width=420
    return $?
  elif command -v kdialog >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    kdialog --title "$title" --yesno "$msg"
    return $?
  fi
  printf "${LAVENDER}%s${RESET}\n" "$msg"
  read -r -p "Continue? [Y/n]: " reply
  [[ -z "$reply" || "$reply" =~ ^[Yy]$ ]]
}

ui_info() {
  local title="$1"
  local msg="$2"
  if command -v zenity >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    zenity --info --title="$title" --text="$msg" --width=420
    return 0
  elif command -v kdialog >/dev/null 2>&1 && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    kdialog --title "$title" --msgbox "$msg"
    return 0
  fi
  printf "${GREEN}${BOLD}%s${RESET}\n%s\n" "$title" "$msg"
}

do_uninstall() {
  rm -f "$TARGET_APPIMAGE" "$DESKTOP_FILE" "$SYMLINK_FILE" "$ICON_DIR/secretarea.png" "$DESKTOP_SHORTCUT"
  rmdir --ignore-fail-on-non-empty "$INSTALL_DIR" 2>/dev/null || true
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q "$APPS_DIR" || true
  fi
  ui_info "SecretArea Uninstalled" "SecretArea Desktop has been cleanly removed from your user profile."
}

if [[ "${1:-}" == "--uninstall" ]]; then
  do_uninstall
  exit 0
fi

APPIMAGE_SRC="${1:-}"
if [[ -z "$APPIMAGE_SRC" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  APPIMAGE_SRC="$(find "$SCRIPT_DIR" "$PWD" -maxdepth 2 -type f -name 'SecretArea*.AppImage' 2>/dev/null | head -n 1 || true)"
fi

if [[ -z "$APPIMAGE_SRC" || ! -f "$APPIMAGE_SRC" ]]; then
  printf "${GOLD}Usage:${RESET} %s /path/to/SecretArea-*.AppImage [--uninstall]\n" "$0" >&2
  exit 1
fi

printf "${PURPLE}${BOLD}====================================================${RESET}\n"
printf "${GOLD}${BOLD}  Welcome To SecretArea Desktop App (Linux Setup)   ${RESET}\n"
printf "${PURPLE}${BOLD}====================================================${RESET}\n"

if ! ui_confirm "Welcome To SecretArea Desktop App" \
  "Install SecretArea Desktop to:\n$TARGET_APPIMAGE\n\nIncludes desktop launcher icon, CLI command (secretarea), and secretarea:// link support."; then
  exit 0
fi

mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"
cp -f "$APPIMAGE_SRC" "$TARGET_APPIMAGE"
chmod +x "$TARGET_APPIMAGE"
ln -sf "$TARGET_APPIMAGE" "$SYMLINK_FILE"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$SCRIPT_DIR/icons/256x256.png" ]]; then
  cp -f "$SCRIPT_DIR/icons/256x256.png" "$ICON_DIR/secretarea.png"
fi

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=SecretArea
Comment=SecretArea Desktop Game Launcher
Exec="$TARGET_APPIMAGE" %U
Icon=secretarea
Type=Application
Categories=Game;Utility;
StartupWMClass=SecretArea
MimeType=x-scheme-handler/secretarea;
Terminal=false
X-AppImage-Identifier=$APP_ID
EOF
chmod 644 "$DESKTOP_FILE"

if [[ -d "${XDG_DESKTOP_DIR:-$HOME/Desktop}" ]]; then
  cp -f "$DESKTOP_FILE" "$DESKTOP_SHORTCUT"
  chmod +x "$DESKTOP_SHORTCUT" || true
fi

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q "$APPS_DIR" || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" || true
fi
if command -v xdg-mime >/dev/null 2>&1; then
  xdg-mime default "$DESKTOP_ID" x-scheme-handler/secretarea || true
fi

ui_info "Thanks for Choosing SecretArea Desktop!" \
  "SecretArea has been installed and integrated with your Linux desktop.\n\nLaunch from your app menu or run: secretarea"
