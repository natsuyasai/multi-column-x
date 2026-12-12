#!/usr/bin/env bash
# strip-appimage-wayland-libs.sh — AppImage に libwayland-* を同梱させないよう、
# Tauri bundler がキャッシュする linuxdeploy の出力プラグインをラッパーに差し替える。
#
# 背景: AppImage 同梱の古い libwayland-{client,cursor,egl,server} がホストの Mesa/EGL と
# 不整合を起こし、Ubuntu 26.04 で `Could not create default EGL display` となり灰色画面になる。
# 署名（updater の .sig）はバンドル時に行われるため、完成後の再パックはできない。
# そこでバンドル工程の内側（AppDir から AppImage を作る直前）で削除する。
#
# bundler（tauri-bundler）の出力プラグインの扱いは CLI のバージョンで異なる:
#   - 2.12.x 以前: <cache>/linuxdeploy-plugin-appimage.AppImage（直下）を参照・実行する
#   - 2.13 以降  : <cache>/linuxdeploy-plugin-appimage-<arch>/linuxdeploy-plugin-appimage.AppImage
#                  を参照し、それを <bundle出力>/appimage/tools/ へコピーして実行する
# 旧配置にしかラッパーを置かないと新 CLI ではラッパーが実行されず libwayland-* が混入する。
# また tools/ へコピーされるとラッパーの置き場所が変わるため、実体は絶対パスで参照する。
# このスクリプトは新旧両方の配置にラッパーを置く。
#
# 使い方:
#   scripts/strip-appimage-wayland-libs.sh [キャッシュディレクトリ(既定: ~/.cache/tauri)]
#
# 動作:
#   1. 実体（本物のプラグイン）を <cache>/.real/ へ退避する。調達順:
#      既存の .real → 新配置/旧配置にあるラッパーでないファイル → 旧方式の *.AppImage.real
#      → ダウンロード（bundler と同じ URL）。既に退避済みなら何もしない＝冪等
#      ※ 実体はラッパーかどうかを先頭付近の目印文字列で判定し、ラッパーを実体として退避しない
#      ※ キャッシュ直下に退避してはいけない。linuxdeploy は直下の linuxdeploy-plugin-* を
#        正規表現で名前 (appimage) に解決するため、`*.AppImage.real` も同名プラグインとして
#        重複登録され、どちらが使われるかがディレクトリ走査順で変わる（CI で不定に失敗した）
#   2. 新配置・旧配置の両方に同名のラッパースクリプトを置く（毎回再生成）。
#      ラッパーは linuxdeploy が渡す `--appdir <dir>`（無ければ環境変数 APPDIR）配下の usr/lib/libwayland-* を削除して実体へ exec する
#
# 環境変数:
#   STRIP_WAYLAND_SKIP_DOWNLOAD=1  ダウンロードを行わない（テスト用）
#   STRIP_WAYLAND_ARCH             新配置のディレクトリ名に使うアーキテクチャ（既定: x86_64）

set -euo pipefail

CACHE_DIR="${1:-${XDG_CACHE_HOME:-$HOME/.cache}/tauri}"
ARCH="${STRIP_WAYLAND_ARCH:-x86_64}"
PLUGIN="linuxdeploy-plugin-appimage.AppImage"
MARKER="STRIP_APPIMAGE_WAYLAND_WRAPPER"
REAL_DIR="${CACHE_DIR}/.real"
REAL="${REAL_DIR}/${PLUGIN}"
LEGACY_REAL="${CACHE_DIR}/${PLUGIN}.real"
OLD_PATH="${CACHE_DIR}/${PLUGIN}"
NEW_DIR="${CACHE_DIR}/linuxdeploy-plugin-appimage-${ARCH}"
NEW_PATH="${NEW_DIR}/${PLUGIN}"
PLUGIN_URL="https://github.com/linuxdeploy/linuxdeploy-plugin-appimage/releases/download/continuous/linuxdeploy-plugin-appimage-${ARCH}.AppImage"

# 先頭付近に目印があれば、このスクリプトが生成したラッパー
is_wrapper() {
  [ -f "$1" ] && head -c 512 "$1" | grep -aqF "$MARKER"
}

mkdir -p "$CACHE_DIR" "$REAL_DIR"

# 実体の調達: 既存の .real を最優先し、無ければラッパーでない既存ファイルを移す
if [ ! -e "$REAL" ]; then
  for candidate in "$NEW_PATH" "$OLD_PATH" "$LEGACY_REAL"; do
    if [ -f "$candidate" ] && ! is_wrapper "$candidate"; then
      mv "$candidate" "$REAL"
      break
    fi
  done
fi
rm -f "$LEGACY_REAL"

if [ ! -e "$REAL" ]; then
  if [ "${STRIP_WAYLAND_SKIP_DOWNLOAD:-0}" = "1" ]; then
    echo "エラー: 出力プラグインの実体が見つかりません（${NEW_PATH} / ${OLD_PATH}）。" >&2
    exit 1
  fi
  echo "== ダウンロード: ${PLUGIN}"
  curl -fsSL --retry 3 -o "$REAL" "$PLUGIN_URL"
  chmod +x "$REAL"
fi

mkdir -p "$NEW_DIR"
{
  cat <<'HEAD'
#!/usr/bin/env bash
# STRIP_APPIMAGE_WAYLAND_WRAPPER
# strip-appimage-wayland-libs.sh が生成したラッパー。AppImage 化の直前に libwayland-* を除く。
# bundler が別ディレクトリへコピーしても動くよう、実体は絶対パスで参照する。
set -euo pipefail
HEAD
  printf 'REAL=%q\n' "$REAL"
  cat <<'BODY'
# linuxdeploy は本番呼び出しの前に --plugin-type / --plugin-api-version で問い合わせる。
# このとき APPDIR は linuxdeploy 自身の展開先を指し得るので、何も削らず実体へ渡す。
case "${1:-}" in
  --plugin-*) exec "$REAL" "$@" ;;
esac
APPDIR_ARG="${APPDIR:-}"
prev=""
for a in "$@"; do
  case "$a" in
    --appdir=*) APPDIR_ARG="${a#--appdir=}" ;;
    *) [ "$prev" = "--appdir" ] && APPDIR_ARG="$a" ;;
  esac
  prev="$a"
done
if [ -z "$APPDIR_ARG" ] || [ ! -d "$APPDIR_ARG" ]; then
  echo "strip-wayland: AppDir を特定できません (APPDIR='${APPDIR_ARG}')" >&2
  exit 1
fi
find "$APPDIR_ARG/usr/lib" -maxdepth 1 -name 'libwayland-*' -print -delete >&2 || true
exec "$REAL" "$@"
BODY
} >"$NEW_PATH"
chmod +x "$NEW_PATH"
cp -p "$NEW_PATH" "$OLD_PATH"
echo "== ラッパーを設置しました: ${NEW_PATH} / ${OLD_PATH}"
