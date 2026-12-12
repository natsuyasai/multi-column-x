#!/usr/bin/env bash
# WSL の試験用ディスプレイ（Xvfb + openbox + D-Bus セッション + AT-SPI）を起動・停止する。
#   使い方: wsl-display.sh start | stop | status
#   - 表示先は MCX_XVFB_DISPLAY（既定 :99）、解像度は MCX_XVFB_SCREEN（既定 1920x1080x24）
#   - 起動したプロセスの PID は $MCX_WSL_STATE_DIR/display.pids に記録し、stop はその PID だけを止める
#     （pkill / killall は使わない。WSLg 側の Xwayland や他の Xvfb を巻き込まないため）
#   - D-Bus のアドレスは $MCX_WSL_STATE_DIR/dbus.env に書き、wsl-env.sh の mcx_wsl_apply_display が読み込む
#   - WSLg（MCX_WSL_DISPLAY_MODE=wslg）で試すときは不要
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"

pids_file="$MCX_WSL_STATE_DIR/display.pids"
dbus_env="$MCX_WSL_STATE_DIR/dbus.env"
disp="$MCX_XVFB_DISPLAY"

alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }

# デーモンを wsl.exe のセッションから切り離して起動し、PID を記録する。
#   setsid: wsl.exe のセッション終了時に一緒に終了するのを防ぐ（openbox・AT-SPI が消えた実績）
#   </dev/null と出力のファイル化: wsl.exe が子の握るパイプの終了を待って返ってこなくなるのを防ぐ
#   （非対話シェルのバックグラウンドジョブはプロセスグループリーダーではないので setsid は fork せず exec し、
#    $! が本体の PID になる）
bg() {
  local name="$1"; shift
  setsid "$@" </dev/null >"$MCX_WSL_STATE_DIR/$name.log" 2>&1 &
  echo "$name $!" >>"$pids_file"
}

status() {
  if [ ! -f "$pids_file" ]; then echo "停止中"; return 1; fi
  local ok=0
  while read -r name pid; do
    if alive "$pid"; then echo "$name pid=$pid 稼働"; else echo "$name pid=$pid 停止"; ok=1; fi
  done <"$pids_file"
  DISPLAY="$disp" timeout 2 xdpyinfo >/dev/null 2>&1 && echo "DISPLAY=$disp 応答あり" || { echo "DISPLAY=$disp 応答なし"; ok=1; }
  return $ok
}

stop() {
  [ -f "$pids_file" ] || { echo "停止中"; return 0; }
  # 起動と逆順に止める
  tac "$pids_file" | while read -r name pid; do
    if alive "$pid"; then kill "$pid" && echo "$name pid=$pid 停止"; fi
  done
  rm -f "$pids_file" "$dbus_env"
}

start() {
  if [ -f "$pids_file" ] && status >/dev/null 2>&1; then
    echo "既に起動している"; status; return 0
  fi
  stop >/dev/null 2>&1 || true
  local num="${disp#:}"
  if [ -e "/tmp/.X11-unix/X$num" ] || [ -e "/tmp/.X$num-lock" ]; then
    echo "$disp は他で使われている（/tmp/.X$num-lock）。MCX_XVFB_DISPLAY を変える" >&2
    return 1
  fi
  : >"$pids_file"
  bg xvfb Xvfb "$disp" -screen 0 "$MCX_XVFB_SCREEN" -nolisten tcp
  for _ in $(seq 1 50); do DISPLAY="$disp" timeout 2 xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
  DISPLAY="$disp" timeout 2 xdpyinfo >/dev/null 2>&1 || { echo "Xvfb が起動しない: $MCX_WSL_STATE_DIR/xvfb.log" >&2; return 1; }

  # セッションバス（AT-SPI・GTK のポータル問い合わせが使う）
  setsid dbus-daemon --session --fork --print-address=1 --print-pid=1 </dev/null >"$MCX_WSL_STATE_DIR/dbus.out" 2>/dev/null
  local addr dpid
  addr="$(sed -n 1p "$MCX_WSL_STATE_DIR/dbus.out")"
  dpid="$(sed -n 2p "$MCX_WSL_STATE_DIR/dbus.out")"
  echo "dbus $dpid" >>"$pids_file"
  printf 'export DBUS_SESSION_BUS_ADDRESS=%q\n' "$addr" >"$dbus_env"

  # ウィンドウマネージャ（無いと窓の移動・WM_DELETE_WINDOW・フォーカスが実機と違いすぎる）
  DISPLAY="$disp" DBUS_SESSION_BUS_ADDRESS="$addr" bg openbox openbox

  # AT-SPI のレジストリ（linux-dialog.py が GTK ダイアログを読むのに要る）
  local atspi=/usr/libexec/at-spi-bus-launcher
  if [ -x "$atspi" ]; then
    DISPLAY="$disp" DBUS_SESSION_BUS_ADDRESS="$addr" bg atspi "$atspi" --launch-immediately
  fi
  sleep 0.5
  status
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  *) echo "usage: wsl-display.sh start | stop | status" >&2; exit 2 ;;
esac
