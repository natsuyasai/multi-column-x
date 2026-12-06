#!/usr/bin/env bash
#
# strip-appimage-wayland-libs.test.sh — strip-appimage-wayland-libs.sh のテスト
#
# 実行: ./scripts/strip-appimage-wayland-libs.test.sh
#
# 一時ディレクトリのキャッシュにダミーの出力プラグイン（実体）を置いてスクリプトを適用し、
# 生成されたラッパーが libwayland-* を消して実体を呼ぶことを検証する。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_SCRIPT="$SCRIPT_DIR/strip-appimage-wayland-libs.sh"
export STRIP_WAYLAND_SKIP_DOWNLOAD=1

PASS=0
FAIL=0
ok() { echo "  OK: $1"; PASS=$((PASS + 1)); }
ng() { echo "  NG: $1"; FAIL=$((FAIL + 1)); }

SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT

# ダミー実体: 受け取った引数と、呼び出し時点で libwayland が残っているかを記録する
put_dummy() {
  mkdir -p "$(dirname "$1")"
  cat >"$1" <<DUMMY
#!/usr/bin/env bash
echo "\$*" >"$SANDBOX/real-args.txt"
ls "\${APPDIR:-\${2:-}}/usr/lib" >"$SANDBOX/real-libs.txt" 2>/dev/null || true
DUMMY
  chmod +x "$1"
}

make_appdir() {
  rm -rf "$1"
  mkdir -p "$1/usr/lib"
  touch "$1/usr/lib/libwayland-client.so.0" "$1/usr/lib/libwayland-cursor.so.0" \
    "$1/usr/lib/libwayland-egl.so.1" "$1/usr/lib/libwayland-server.so.0" \
    "$1/usr/lib/libgtk-3.so.0"
}

NAME="linuxdeploy-plugin-appimage.AppImage"
CACHE="$SANDBOX/cache"
OLD="$CACHE/$NAME"                                   # 旧配置（Tauri CLI 2.12 以前）
NEW="$CACHE/linuxdeploy-plugin-appimage-x86_64/$NAME" # 新配置（Tauri CLI 2.13 以降）
put_dummy "$OLD"
PLUGIN="$OLD"

echo "[テスト] ラッパー設置"
bash "$TARGET_SCRIPT" "$CACHE" >/dev/null
[ -f "$CACHE/.real/$NAME" ] && ok "実体が .real/ サブディレクトリへ退避される" || ng "実体が退避されない"
# linuxdeploy はキャッシュ直下の linuxdeploy-plugin-* を名前で重複登録し、重複時は走査順で
# どちらが使われるか不定になる。ラッパー以外の linuxdeploy-plugin-* を直下に残さないこと。
COUNT="$(find "$CACHE" -maxdepth 1 -type f -name 'linuxdeploy-plugin-*' | wc -l)"
[ "$COUNT" -eq 1 ] && ok "キャッシュ直下の linuxdeploy-plugin-* はラッパーのみ" || ng "キャッシュ直下に linuxdeploy-plugin-* が ${COUNT} 件ある"
head -n1 "$OLD" | grep -q bash && ok "旧配置に同名のラッパースクリプトが置かれる" || ng "旧配置にラッパーが置かれない"
{ [ -x "$NEW" ] && head -n1 "$NEW" | grep -q bash; } && ok "新配置にもラッパースクリプトが置かれる" || ng "新配置にラッパーが置かれない"

echo "[テスト] 冪等: 2 回目でも実体を上書きしない・ラッパーを実体として退避しない"
bash "$TARGET_SCRIPT" "$CACHE" >/dev/null
grep -q 'real-args' "$CACHE/.real/$NAME" && ok "2 回実行しても .real は元の実体のまま" || ng "2 回目で .real が壊れた"
grep -q 'STRIP_APPIMAGE_WAYLAND_WRAPPER' "$CACHE/.real/$NAME" && ng "ラッパー自身が .real に入った" || ok "ラッパーは .real に入らない"
COUNT="$(find "$CACHE" -maxdepth 1 -type f -name 'linuxdeploy-plugin-*' | wc -l)"
[ "$COUNT" -eq 1 ] && ok "2 回実行後もキャッシュ直下の linuxdeploy-plugin-* はラッパー1件" || ng "2 回実行後に直下が ${COUNT} 件"

echo "[テスト] 新配置のラッパーを別ディレクトリへコピーして実行しても実体が呼ばれる（bundler の tools/ コピー）"
TOOLS="$SANDBOX/bundle/appimage/tools"; mkdir -p "$TOOLS"
cp -p "$NEW" "$TOOLS/$NAME"
A="$SANDBOX/AppDirCopy"; make_appdir "$A"
rm -f "$SANDBOX/real-args.txt"
"$TOOLS/$NAME" --appdir "$A" >/dev/null 2>&1
[ -f "$SANDBOX/real-args.txt" ] && ok "コピー先のラッパーから実体が呼ばれる" || ng "コピー先のラッパーが実体を見つけられない"
ls "$A"/usr/lib/libwayland-* >/dev/null 2>&1 && ng "libwayland-* が残っている" || ok "コピー先のラッパーでも libwayland-* が削除される"

echo "[テスト] 新配置に実体だけがある（新 CLI がダウンロードしたキャッシュ）"
NEWONLY="$SANDBOX/newonly"
put_dummy "$NEWONLY/linuxdeploy-plugin-appimage-x86_64/$NAME"
bash "$TARGET_SCRIPT" "$NEWONLY" >/dev/null
grep -q 'real-args' "$NEWONLY/.real/$NAME" && ok "新配置の実体が .real へ退避される" || ng "新配置の実体が退避されない"
grep -q 'STRIP_APPIMAGE_WAYLAND_WRAPPER' "$NEWONLY/linuxdeploy-plugin-appimage-x86_64/$NAME" && ok "新配置がラッパーに置換される" || ng "新配置がラッパーになっていない"
[ -f "$NEWONLY/$NAME" ] && ok "旧配置にもラッパーが置かれる" || ng "旧配置にラッパーが無い"

echo "[テスト] STRIP_WAYLAND_ARCH で新配置のディレクトリ名が変わる"
ARM="$SANDBOX/arm"
put_dummy "$ARM/linuxdeploy-plugin-appimage-aarch64/$NAME"
STRIP_WAYLAND_ARCH=aarch64 bash "$TARGET_SCRIPT" "$ARM" >/dev/null
grep -q 'real-args' "$ARM/.real/$NAME" && ok "aarch64 の新配置から実体を退避する" || ng "aarch64 の新配置を扱えない"

echo "[テスト] 実体が無くダウンロードも無効ならエラー"
if bash "$TARGET_SCRIPT" "$SANDBOX/empty" >/dev/null 2>&1; then ng "実体なしでも成功した"; else ok "実体なしは失敗する"; fi

echo "[テスト] .real が失われてラッパーだけ残った状態ではラッパーを実体として退避しない"
ONLYWRAP="$SANDBOX/onlywrap"
put_dummy "$ONLYWRAP/$NAME"
bash "$TARGET_SCRIPT" "$ONLYWRAP" >/dev/null
rm -rf "$ONLYWRAP/.real"
if bash "$TARGET_SCRIPT" "$ONLYWRAP" >/dev/null 2>&1; then ng "実体なしでラッパーだけでも成功した"; else ok "ラッパーだけの場合は失敗する"; fi
{ [ -e "$ONLYWRAP/.real/$NAME" ] && grep -q 'STRIP_APPIMAGE_WAYLAND_WRAPPER' "$ONLYWRAP/.real/$NAME"; } && ng "ラッパーが .real に退避された" || ok "ラッパーは .real に退避されない"

echo "[テスト] 旧方式（直下の .AppImage.real）からの移行"
LEGACY="$SANDBOX/legacy"; mkdir -p "$LEGACY"
printf '#!/usr/bin/env bash\necho legacy-real\n' >"$LEGACY/$NAME.real"
chmod +x "$LEGACY/$NAME.real"
bash "$TARGET_SCRIPT" "$LEGACY" >/dev/null
[ ! -e "$LEGACY/$NAME.real" ] && ok "旧 .real が直下から消える" || ng "旧 .real が直下に残っている"
grep -q 'legacy-real' "$LEGACY/.real/$NAME" && ok "旧 .real の中身が .real/ へ移る" || ng "旧 .real が移行されない"

echo "[テスト] --appdir <dir> 形式: libwayland を消して実体を呼ぶ"
A="$SANDBOX/AppDir1"; make_appdir "$A"
"$PLUGIN" --appdir "$A" >/dev/null 2>&1
if ls "$A"/usr/lib/libwayland-* >/dev/null 2>&1; then ng "libwayland-* が残っている"; else ok "libwayland-* が削除される"; fi
[ -f "$A/usr/lib/libgtk-3.so.0" ] && ok "libwayland 以外は残る" || ng "無関係なライブラリまで消えた"
grep -qF -- "--appdir $A" "$SANDBOX/real-args.txt" && ok "実体へ引数がそのまま渡る" || ng "実体へ引数が渡らない"
grep -q 'libwayland' "$SANDBOX/real-libs.txt" && ng "実体呼び出し時点で libwayland が残っている" || ok "実体呼び出し前に削除済み"

echo "[テスト] --appdir=<dir> 形式"
A="$SANDBOX/AppDir2"; make_appdir "$A"
"$PLUGIN" "--appdir=$A" >/dev/null 2>&1
ls "$A"/usr/lib/libwayland-* >/dev/null 2>&1 && ng "libwayland-* が残っている" || ok "libwayland-* が削除される"

echo "[テスト] 環境変数 APPDIR 形式"
A="$SANDBOX/AppDir3"; make_appdir "$A"
APPDIR="$A" "$PLUGIN" >/dev/null 2>&1
ls "$A"/usr/lib/libwayland-* >/dev/null 2>&1 && ng "libwayland-* が残っている" || ok "libwayland-* が削除される"

echo "[テスト] AppDir を特定できなければ失敗する"
if (unset APPDIR; "$PLUGIN" >/dev/null 2>&1); then ng "AppDir 不明でも成功した"; else ok "AppDir 不明は失敗する"; fi

echo "[テスト] linuxdeploy の問い合わせ (--plugin-type) では何も削らず実体へ渡す"
A="$SANDBOX/AppDir4"; make_appdir "$A"
APPDIR="$A" "$PLUGIN" --plugin-type >/dev/null 2>&1
ls "$A"/usr/lib/libwayland-* >/dev/null 2>&1 && ok "問い合わせでは削除しない" || ng "問い合わせで削除された"
grep -qF -- "--plugin-type" "$SANDBOX/real-args.txt" && ok "問い合わせ引数が実体へ渡る" || ng "問い合わせ引数が渡らない"

echo ""
echo "結果: $PASS 件成功 / $FAIL 件失敗"
[ "$FAIL" -eq 0 ]
