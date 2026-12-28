#!/usr/bin/env bash
#
# install.test.sh — install.sh のテスト
#
# 実行: ./scripts/install.test.sh
#
# 一時ディレクトリを HOME にし、偽の curl と必要なコマンドだけを置いた PATH で
# install.sh を実行して結果を検証する（通信しない。実環境のインストールにも触れない）。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_SCRIPT="$SCRIPT_DIR/install.sh"
BASH_BIN="$(command -v bash)"

PASS=0
FAIL=0

SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT

ok() {
  echo "  OK: $1"
  PASS=$((PASS + 1))
}

ng() {
  echo "  NG: $1"
  echo "      終了コード: $STATUS / 出力:" >&2
  sed 's/^/      /' "$OUTPUT" >&2
  FAIL=$((FAIL + 1))
}

# check <説明> <コマンド...>: コマンドが成功すれば OK
check() {
  local desc="$1"
  shift
  if "$@"; then ok "$desc"; else ng "$desc"; fi
}

# --- 偽のコマンド -----------------------------------------------------------

# install.sh が使うコマンドだけを置く。jq がシステムにあっても見えないようにするため、
# 既存の PATH は引き継がない。
BASE_BIN="$SANDBOX/bin"
JQ_BIN="$SANDBOX/bin-jq"
mkdir -p "$BASE_BIN" "$JQ_BIN"

# link_cmd <置き場所> <コマンド名>
link_cmd() {
  local real
  real="$(command -v "$2")"
  printf '#!%s\nexec "%s" "$@"\n' "$BASH_BIN" "$real" > "$1/$2"
  chmod +x "$1/$2"
}

for cmd in cat chmod cp find grep head mkdir mktemp mv rm tr; do
  link_cmd "$BASE_BIN" "$cmd"
done

# 偽の curl。API の応答は RELEASE_JSON、ダウンロードの内容は DOWNLOAD_BODY を返す。
# DOWNLOAD_FAILS=1 のときは途中まで書いてから失敗する（転送が切れた状態）。
cat > "$BASE_BIN/curl" <<EOF
#!$BASH_BIN
out="" url=""
while [ \$# -gt 0 ]; do
  case "\$1" in
    -o) out="\$2"; shift 2 ;;
    -*) shift ;;
    *) url="\$1"; shift ;;
  esac
done
case "\$url" in
  https://api.github.com/*) cat "\$RELEASE_JSON" ;;
  "\$EXPECTED_URL")
    if [ "\${DOWNLOAD_FAILS:-0}" = "1" ]; then
      printf 'partial' > "\$out"
      echo "curl: (18) transfer closed" >&2
      exit 18
    fi
    cat "\$DOWNLOAD_BODY" > "\$out"
    ;;
  *) echo "想定外の URL: \$url" >&2; exit 22 ;;
esac
EOF
chmod +x "$BASE_BIN/curl"

# ダウンロードされる AppImage の代わり（--appimage-extract で呼ばれても何もしない）
DOWNLOAD_BODY="$SANDBOX/new.AppImage"
printf '#!%s\n# new version\nexit 0\n' "$BASH_BIN" > "$DOWNLOAD_BODY"

# --- リリース情報 -----------------------------------------------------------

EXPECTED_URL="https://github.com/natsuyasai/multi-column-x/releases/download/v1.2.3/MultiColumnX_1.2.3_amd64.AppImage"

# GitHub API の応答と同じ、コロンの後に空白がある整形済みの JSON
PRETTY_JSON="$SANDBOX/pretty.json"
cat > "$PRETTY_JSON" <<EOF
{
  "url": "https://api.github.com/repos/natsuyasai/multi-column-x/releases/1",
  "tag_name": "v1.2.3",
  "assets": [
    {
      "name": "MultiColumnX_1.2.3_amd64.AppImage.sig",
      "browser_download_url": "$EXPECTED_URL.sig"
    },
    {
      "name": "MultiColumnX_1.2.3_amd64.AppImage",
      "browser_download_url": "$EXPECTED_URL"
    }
  ],
  "body": "本文の \"tag_name\": \"v9.9.9\" は値として扱わない"
}
EOF

COMPACT_JSON="$SANDBOX/compact.json"
printf '{"tag_name":"v1.2.3","assets":[{"name":"MultiColumnX_1.2.3_amd64.AppImage","browser_download_url":"%s"}]}\n' \
  "$EXPECTED_URL" > "$COMPACT_JSON"

NO_APPIMAGE_JSON="$SANDBOX/no-appimage.json"
cat > "$NO_APPIMAGE_JSON" <<'EOF'
{
  "tag_name": "v1.2.3",
  "assets": [
    {
      "name": "latest.json",
      "browser_download_url": "https://github.com/natsuyasai/multi-column-x/releases/download/v1.2.3/latest.json"
    }
  ]
}
EOF

# --- 実行と判定 -------------------------------------------------------------

# new_home: 空の HOME を用意する
new_home() {
  TEST_HOME="$(mktemp -d "$SANDBOX/home.XXXXXX")"
  INSTALL_DIR="$TEST_HOME/.local/bin"
  APPIMAGE="$INSTALL_DIR/MultiColumnX.AppImage"
  OUTPUT="$TEST_HOME/output.txt"
}

# run_install <PATH> <リリース情報> [ダウンロードを失敗させるか]
# 上書きの確認には y と答える。
run_install() {
  STATUS=0
  printf 'y\n' | env HOME="$TEST_HOME" PATH="$1" RELEASE_JSON="$2" DOWNLOAD_FAILS="${3:-0}" \
    DOWNLOAD_BODY="$DOWNLOAD_BODY" EXPECTED_URL="$EXPECTED_URL" \
    "$BASH_BIN" "$TARGET_SCRIPT" > "$OUTPUT" 2>&1 || STATUS=$?
}

succeeded() { [ "$STATUS" -eq 0 ]; }
failed() { [ "$STATUS" -ne 0 ]; }
prints() { grep -qF -- "$1" "$OUTPUT"; }
new_app_installed() { cmp -s "$DOWNLOAD_BODY" "$APPIMAGE" && [ -x "$APPIMAGE" ]; }
old_app_kept() { [ "$(cat "$APPIMAGE")" = "old version" ]; }
# GNOME などは起動中のウィンドウの WM_CLASS（実行ファイル名 multicolumnx）と大文字小文字も含めて照合する
desktop_entry_matches_window() {
  grep -qx 'StartupWMClass=multicolumnx' "$TEST_HOME/.local/share/applications/multi-column-x.desktop"
}
# 配置先に AppImage 以外（書きかけのファイル）が無い
no_leftovers() { [ "$(ls -A "$INSTALL_DIR")" = "MultiColumnX.AppImage" ]; }

assert_installs() {
  new_home
  run_install "$1" "$2"
  check "成功する" succeeded
  check "バージョンが表示される" prints "バージョン: v1.2.3"
  check "AppImage が配置され実行権限が付く" new_app_installed
  # 偽の AppImage はアイコンを展開しないため、警告を出して続行する
  check "アイコンが無くても警告を出して続行する" prints "警告: AppImage 内にアイコンが見つかりませんでした。"
  check "Desktop Entry の StartupWMClass がウィンドウの WM_CLASS と一致する" desktop_entry_matches_window
  check "最後まで完了する" prints "インストール完了！"
}

assert_reports_missing_appimage() {
  new_home
  run_install "$1" "$NO_APPIMAGE_JSON"
  check "失敗する" failed
  check "理由が表示される" prints "エラー: AppImage のダウンロード URL が見つかりません。"
}

echo "[テスト] jq の無い環境でコロンの後に空白がある応答からインストールできる"
assert_installs "$BASE_BIN" "$PRETTY_JSON"

echo "[テスト] jq の無い環境で空白の無い1行の応答からインストールできる"
assert_installs "$BASE_BIN" "$COMPACT_JSON"

echo "[テスト] jq の無い環境で AppImage がリリースに無いとき理由を表示して失敗する"
assert_reports_missing_appimage "$BASE_BIN"

if command -v jq > /dev/null 2>&1; then
  link_cmd "$JQ_BIN" jq

  echo "[テスト] jq のある環境でコロンの後に空白がある応答からインストールできる"
  assert_installs "$BASE_BIN:$JQ_BIN" "$PRETTY_JSON"

  echo "[テスト] jq のある環境で AppImage がリリースに無いとき理由を表示して失敗する"
  assert_reports_missing_appimage "$BASE_BIN:$JQ_BIN"
else
  echo "[省略] jq が無いため、jq を使う経路のテストは実行しない"
fi

# 旧版がインストール済みの HOME を用意する
new_home_with_old_app() {
  new_home
  mkdir -p "$INSTALL_DIR"
  printf 'old version' > "$APPIMAGE"
  chmod +x "$APPIMAGE"
}

echo "[テスト] 上書き更新のダウンロードが途中で失敗しても既存のアプリが残る"
new_home_with_old_app
run_install "$BASE_BIN" "$PRETTY_JSON" 1
check "失敗する" failed
check "既存の AppImage は元の内容のまま" old_app_kept
check "書きかけのファイルが残らない" no_leftovers

echo "[テスト] 上書き更新が成功すると新しいアプリに置き換わり実行できる"
new_home_with_old_app
run_install "$BASE_BIN" "$PRETTY_JSON"
check "成功する" succeeded
check "新しい内容に置き換わり実行権限が付く" new_app_installed
check "書きかけのファイルが残らない" no_leftovers

# --- 集計 -----------------------------------------------------------------
echo ""
echo "結果: $PASS 件成功 / $FAIL 件失敗"
if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
