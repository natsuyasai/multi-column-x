#!/usr/bin/env bash
# WSL 内で試験するときの共通環境。各スクリプトの先頭で `source` する（単体で実行しても意味はない）。
#   - Windows 側の PATH（/mnt/<ドライブ>/... の pnpm・node・cargo など）を除外する。混ざると Windows 版の
#     pnpm / cargo が呼ばれ、ネイティブモジュールやビルド成果物が壊れる
#   - 試験用クローンの場所: MCX_WSL_REPO（既定 ~/work/multi-column-x。ext4 上に置く。/mnt/<ドライブ> 上だとビルドが極端に遅い）
#   - 表示先: MCX_WSL_DISPLAY_MODE=xvfb（既定。:99 の Xvfb）/ wslg（WSLg の :0。窓が Windows デスクトップに出る）

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export MCX_WSL_REPO="${MCX_WSL_REPO:-$HOME/work/multi-column-x}"
export MCX_WSL_DISPLAY_MODE="${MCX_WSL_DISPLAY_MODE:-xvfb}"
export MCX_XVFB_DISPLAY="${MCX_XVFB_DISPLAY:-:99}"
export MCX_XVFB_SCREEN="${MCX_XVFB_SCREEN:-1920x1080x24}"
export MCX_WSL_STATE_DIR="${MCX_WSL_STATE_DIR:-$HOME/.cache/mcx-wsl-test}"
mkdir -p "$MCX_WSL_STATE_DIR"

# 表示先を設定する。xvfb では WAYLAND_DISPLAY を外し、アプリの「WAYLAND_DISPLAY があれば GDK_BACKEND=x11」の分岐に
# 頼らず X11 で動かす（WSLg の Wayland へ窓が出るのを防ぐ）
mcx_wsl_apply_display() {
  case "$MCX_WSL_DISPLAY_MODE" in
    xvfb)
      export DISPLAY="$MCX_XVFB_DISPLAY"
      unset WAYLAND_DISPLAY
      export GDK_BACKEND=x11
      # Xvfb 用に起動したセッションバス（wsl-display.sh start が書く）
      if [ -f "$MCX_WSL_STATE_DIR/dbus.env" ]; then
        # shellcheck disable=SC1091
        . "$MCX_WSL_STATE_DIR/dbus.env"
      fi
      ;;
    wslg)
      export DISPLAY="${DISPLAY:-:0}"
      export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"
      ;;
    *)
      echo "MCX_WSL_DISPLAY_MODE は xvfb / wslg のどちらか: $MCX_WSL_DISPLAY_MODE" >&2
      return 2
      ;;
  esac
}
