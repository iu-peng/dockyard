#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_PATH="${1:-$ROOT_DIR/src-tauri/target/release/bundle/macos/Dockyard.app}"
if [[ ! -d "$APP_PATH" ]]; then
  echo "未找到已构建的 Dockyard.app：$APP_PATH" >&2
  exit 1
fi

if [[ $# -ge 2 ]]; then
  DMG_PATH="$2"
else
  VERSION="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP_PATH/Contents/Info.plist")"
  ARCH="$(uname -m)"
  if [[ "$ARCH" == arm64 ]]; then ARCH=aarch64; fi
  DMG_PATH="$ROOT_DIR/src-tauri/target/release/bundle/dmg/Dockyard_${VERSION}_${ARCH}.dmg"
fi

codesign --verify --deep --strict "$APP_PATH"
DMG_DIR="$(dirname "$DMG_PATH")"
mkdir -p "$DMG_DIR"
STAGING_DIR="$(mktemp -d "$DMG_DIR/.dockyard-dmg.XXXXXX")"
trap 'rm -rf "$STAGING_DIR"' EXIT

mkdir "$STAGING_DIR/payload"
ditto "$APP_PATH" "$STAGING_DIR/payload/Dockyard.app"
ln -s /Applications "$STAGING_DIR/payload/Applications"

hdiutil create -volname Dockyard -srcfolder "$STAGING_DIR/payload" -format ULMO "$STAGING_DIR/Dockyard.dmg"
hdiutil verify "$STAGING_DIR/Dockyard.dmg"
mv -f "$STAGING_DIR/Dockyard.dmg" "$DMG_PATH"
echo "DMG 已生成：$DMG_PATH"
