#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_PATH="$ROOT_DIR/src-tauri/target/release/bundle/macos/Dockyard.app"
DMG_DIR="$ROOT_DIR/src-tauri/target/release/bundle/dmg"
DMG_PATH="$DMG_DIR/Dockyard_0.1.0_aarch64.dmg"
STAGING_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dockyard-dmg.XXXXXX")"

cleanup() {
  rm -rf "$STAGING_DIR"
}
trap cleanup EXIT

if [[ ! -d "$APP_PATH" ]]; then
  echo "未找到已构建的 Dockyard.app：$APP_PATH" >&2
  exit 1
fi

mkdir -p "$DMG_DIR"
rm -f "$DMG_PATH"
cp -R "$APP_PATH" "$STAGING_DIR/Dockyard.app"
ln -s /Applications "$STAGING_DIR/Applications"

hdiutil create -volname "Dockyard" -srcfolder "$STAGING_DIR" -ov -format UDZO "$DMG_PATH"
hdiutil imageinfo "$DMG_PATH" >/dev/null

echo "DMG 已生成：$DMG_PATH"
