#!/usr/bin/env bash
# WSL の Linux 試験環境が揃っているか確認する。足りないものがあれば列挙して exit 1。
#   使い方: wsl-doctor.sh
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"

missing=()
echo "OS: $(. /etc/os-release && echo "$PRETTY_NAME") / kernel $(uname -r)"
if wk=$(pkg-config --modversion webkit2gtk-4.1 2>/dev/null); then echo "WebKitGTK: $wk"; else missing+=("libwebkit2gtk-4.1-dev（apt）"); fi
if v=$(cargo --version 2>/dev/null); then echo "cargo: $v"; else missing+=("Rust（rustup）"); fi
cargo clippy --version >/dev/null 2>&1 || missing+=("clippy（rustup component add clippy）")
cargo fmt --version >/dev/null 2>&1 || missing+=("rustfmt（rustup component add rustfmt）")
if v=$(node --version 2>/dev/null); then echo "node: $v ($(command -v node))"; else missing+=("node"); fi
case "$(command -v node 2>/dev/null)" in /mnt/*) missing+=("node が Windows 側を指している（WSL 側に入れる）") ;; esac
if [ -x "$HOME/.local/bin/pnpm" ]; then echo "pnpm: $(pnpm --version 2>/dev/null)"; else missing+=("pnpm（corepack enable --install-directory ~/.local/bin pnpm）"); fi

for c in git gst-inspect-1.0 meson ninja patchelf Xvfb openbox xdpyinfo xwininfo import ffprobe dbus-daemon python3 curl; do
  command -v "$c" >/dev/null 2>&1 || missing+=("コマンド $c（apt）")
done
[ -x /usr/libexec/at-spi-bus-launcher ] || missing+=("at-spi2-core（apt）")
python3 -c 'import gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi' 2>/dev/null || missing+=("python3-gi gir1.2-atspi-2.0（apt）")
ldconfig -p | grep -q 'libfuse.so.2' || missing+=("libfuse2t64（apt。AppImage の起動に要る）")
ldconfig -p | grep -q 'libopenh264.so.7' || missing+=("libopenh264-7（apt。verify-appimage-media.sh が使う）")

if [ -d "$MCX_WSL_REPO/.git" ]; then
  echo "クローン: $MCX_WSL_REPO @ $(git -C "$MCX_WSL_REPO" log -1 --format='%h %ci %s')"
  [ -d "$MCX_WSL_REPO/src-tauri/gstreamer-plugins" ] && echo "codec プラグイン: あり" || echo "codec プラグイン: なし（wsl-build-appimage.sh の初回に生成）"
else
  echo "クローン: なし（wsl-sync.sh で作る）"
fi
echo "WSLg: DISPLAY=${DISPLAY:-} WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}"
echo "Xvfb ディスプレイ: $(bash "$here/wsl-display.sh" status 2>/dev/null | tail -n1)"
echo "空きメモリ: $(free -h | awk '/^Mem:/{print $7}') / ディスク空き: $(df -h "$HOME" | awk 'NR==2{print $4}')"

if [ ${#missing[@]} -gt 0 ]; then
  echo "--- 足りないもの"
  printf '  - %s\n' "${missing[@]}"
  exit 1
fi
echo "--- OK"
