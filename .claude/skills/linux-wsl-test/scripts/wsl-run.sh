#!/usr/bin/env bash
# 共通環境（wsl-env.sh）と表示先を設定してコマンドを実行する。autonomous-manual-test の linux-*.sh / wk.cjs /
# linux-window.py などを WSL で使うときの入口。
#   使い方: wsl-run.sh <コマンド> [引数...]
#   例（PowerShell から）:
#     wsl -d Ubuntu -- bash <このスクリプトの WSL パス> bash <linux-launch.sh の WSL パス> <AppImage> --pid-file ...
#   表示先は MCX_WSL_DISPLAY_MODE（xvfb 既定 / wslg）。PowerShell から変えるときは
#     wsl -d Ubuntu -- env MCX_WSL_DISPLAY_MODE=wslg bash <このスクリプト> ...
#   xvfb のときは事前に wsl-display.sh start が必要（応答しなければここで止める）。
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"
mcx_wsl_apply_display
if [ $# -eq 0 ]; then
  echo "usage: wsl-run.sh <コマンド> [引数...]" >&2
  exit 2
fi
if [ "$MCX_WSL_DISPLAY_MODE" = xvfb ] && ! timeout 2 xdpyinfo >/dev/null 2>&1; then
  echo "DISPLAY=$DISPLAY が応答しない。先に wsl-display.sh start を実行する" >&2
  exit 1
fi
exec "$@"
