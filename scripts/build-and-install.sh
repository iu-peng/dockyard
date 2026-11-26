#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# 补齐非登录 Shell 下常见的 Node / Cargo / pnpm 路径
if [[ -d "$HOME/.nvm/versions/node" ]]; then
  LATEST_NODE="$(ls -1 "$HOME/.nvm/versions/node" | sort -V | tail -n 1 || true)"
  if [[ -n "$LATEST_NODE" && -d "$HOME/.nvm/versions/node/$LATEST_NODE/bin" ]]; then
    export PATH="$HOME/.nvm/versions/node/$LATEST_NODE/bin:$PATH"
  fi
fi
export PATH="$HOME/.cargo/bin:$HOME/.local/share/pnpm:/opt/homebrew/bin:/usr/local/bin:$PATH"

BUILD_CMD="npm run build"
if command -v pnpm >/dev/null 2>&1; then
  BUILD_CMD="pnpm build"
fi

echo "==> 1/4 构建前端与 Dockyard.app..."
npx tauri build --bundles app --config "{\"build\":{\"beforeBuildCommand\":\"$BUILD_CMD\"}}"

echo "==> 2/4 打包 DMG 安装包..."
bash "$ROOT_DIR/scripts/build-dmg.sh"

APP_SRC="$ROOT_DIR/src-tauri/target/release/bundle/macos/Dockyard.app"
APP_DST="/Applications/Dockyard.app"

echo "==> 3/4 安装到 $APP_DST..."
if pgrep -x dockyard >/dev/null 2>&1; then
  osascript -e 'tell application "Dockyard" to quit' 2>/dev/null || true
  for _ in $(seq 1 15); do
    pgrep -x dockyard >/dev/null 2>&1 || break
    sleep 0.2
  done
  OLD_PIDS="$(pgrep -x dockyard || true)"
  if [[ -n "$OLD_PIDS" ]]; then
    echo "$OLD_PIDS" | xargs kill -TERM 2>/dev/null || true
    for _ in $(seq 1 15); do
      pgrep -x dockyard >/dev/null 2>&1 || break
      sleep 0.2
    done
  fi
fi

rm -rf "$APP_DST"
cp -R "$APP_SRC" "$APP_DST"
codesign --verify --deep --strict "$APP_DST"

echo "==> 4/4 启动 Dockyard..."
env -i HOME="$HOME" USER="$USER" LOGNAME="$LOGNAME" PATH="/usr/bin:/bin:/usr/sbin:/sbin" open "$APP_DST"

echo "完成："
echo "  - DMG: $ROOT_DIR/src-tauri/target/release/bundle/dmg/Dockyard_0.1.0_aarch64.dmg"
echo "  - APP: $APP_DST"
