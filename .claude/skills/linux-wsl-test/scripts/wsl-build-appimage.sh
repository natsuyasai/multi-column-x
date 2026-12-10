#!/usr/bin/env bash
# WSL の試験用クローンで AppImage をビルドし、CI（release.yml）と同じ検査を通す。
#   使い方: wsl-build-appimage.sh [--skip-verify]
#   手順: (1) src-tauri/gstreamer-plugins/ が無ければ build-linux-codec-plugins.sh で生成（git 管理外なので
#         クローンに一度作れば checkout をまたいで残る） (2) strip-appimage-wayland-libs.sh（冪等）
#         (3) tauri build --bundles appimage（updater 用の署名は作らない） (4) verify-appimage-media.sh
#   出力の最終行に `APPIMAGE=<パス>` を出す。
#   先に wsl-sync.sh で対象ブランチを取り込んでおく。
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"
cd "$MCX_WSL_REPO"

verify=1
[ "${1:-}" = "--skip-verify" ] && verify=0
echo "HEAD=$(git log -1 --format='%h %s')"

if [ ! -d src-tauri/gstreamer-plugins ] || [ -z "$(ls -A src-tauri/gstreamer-plugins 2>/dev/null)" ]; then
  echo "=== codec plugins（初回のみ。数分かかる）"
  ./scripts/build-linux-codec-plugins.sh
fi
echo "=== strip libwayland"
./scripts/strip-appimage-wayland-libs.sh

echo "=== tauri build (appimage)"
pnpm build:inject >/dev/null
pnpm exec tauri build --bundles appimage -c '{"bundle":{"createUpdaterArtifacts":false}}'

appimage="$(ls -t src-tauri/target/release/bundle/appimage/*.AppImage | head -n1)"
if [ "$verify" = 1 ]; then
  echo "=== verify-appimage-media"
  ./scripts/verify-appimage-media.sh "$appimage" /usr/lib/x86_64-linux-gnu
fi
echo "APPIMAGE=$MCX_WSL_REPO/$appimage"
