#!/usr/bin/env bash
#
# pre-edit-dev-notes.test.sh — pre-edit-dev-notes.sh のテスト
#
# 実行: bash .claude/hooks/pre-edit-dev-notes.test.sh
#
# 一時ディレクトリに偽の開発ノートを作り、フックの標準入力 JSON の cwd に
# そのディレクトリを渡して、注入される内容を検証する。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_SCRIPT="$SCRIPT_DIR/pre-edit-dev-notes.sh"

PASS=0
FAIL=0

ok() {
  echo "  OK: $1"
  PASS=$((PASS + 1))
}

ng() {
  echo "  NG: $1"
  echo "      $2" >&2
  FAIL=$((FAIL + 1))
}

assert_contains() {
  if grep -qF -- "$1" <<<"$CONTEXT"; then ok "$2"; else ng "$2" "期待値 \"$1\" が注入文にありません"; fi
}

assert_not_contains() {
  if ! grep -qF -- "$1" <<<"$CONTEXT"; then ok "$2"; else ng "$2" "\"$1\" が注入文に含まれています"; fi
}

assert_within_limit() {
  if [ "$LENGTH" -gt 0 ] && [ "$LENGTH" -le 9000 ]; then
    ok "$1"
  else
    ng "$1" "注入文の文字数が $LENGTH です"
  fi
}

# --- サンドボックス構築 ---------------------------------------------------
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT
NOTES="$SANDBOX/docs/development"

reset_notes() {
  rm -rf "$SANDBOX/docs"
  mkdir -p "$NOTES"
}

# $1=編集対象ファイル。OUTPUT / CONTEXT / LENGTH を設定する
run_hook() {
  OUTPUT=$(jq -n --arg file "$1" --arg cwd "$SANDBOX" '{tool_input:{file_path:$file},cwd:$cwd}' |
    bash "$TARGET_SCRIPT")
  CONTEXT=$(printf '%s' "$OUTPUT" | jq -r '.hookSpecificOutput.additionalContext // empty' | tr -d '\r')
  LENGTH=$(printf '%s' "$OUTPUT" | jq '.hookSpecificOutput.additionalContext // "" | length' | tr -d '\r')
  LENGTH=${LENGTH:-0}
}

# $1=ファイル名 $2=行 $3=繰り返し回数
repeat_line() {
  awk -v line="$2" -v n="$3" 'BEGIN { for (i = 0; i < n; i++) print line }' >>"$NOTES/$1"
}

# --- 全文注入 -------------------------------------------------------------
echo "[テスト] 小さいノートは全文を注入する"
reset_notes
printf '# タイトル\n\n## 節A\n\n本文の行です\n' >"$NOTES/column-layout-notes.md"
run_hook "/repo/src/App.tsx"
assert_contains "本文の行です" "本文が注入される"
assert_contains "[自動注入: docs/development/column-layout-notes.md]" "ノートのパスが付く"
assert_not_contains "文字数上限" "省略の案内は出ない"

# --- 上限超過 -------------------------------------------------------------
echo "[テスト] 上限を超えるノートは指示とパスと見出し一覧を注入する"
reset_notes
printf '# タイトル\n\n## 節A\n\n' >"$NOTES/column-layout-notes.md"
repeat_line column-layout-notes.md "本文の行です" 2000
printf '\n### 節A-1\n\n末尾の本文\n' >>"$NOTES/column-layout-notes.md"
run_hook "/repo/src/App.tsx"
assert_within_limit "9000 文字以下になる"
assert_contains "全文は注入していません" "全文を注入していないと伝える"
assert_contains "Read" "Read で読むよう指示する"
assert_contains "docs/development/column-layout-notes.md" "ノートのパスが残る"
assert_contains "3: ## 節A" "見出しに行番号が付く"
assert_contains "2006: ### 節A-1" "小見出しに行番号が付く"
assert_not_contains "末尾の本文" "本文は注入しない"

# --- コードフェンス -------------------------------------------------------
echo "[テスト] コードフェンス内の # は見出しにしない"
reset_notes
{
  printf '## 本物の節A\n\n```bash\n## フェンス内のコメント1\n```\n\n'
  printf '~~~~\n```\n## フェンス内のコメント2\n~~~~\n\n'
  printf -- '- 項目\n\n  ```\n## フェンス内のコメント3\n  ```\n\n## 本物の節B\n\n'
} >"$NOTES/column-layout-notes.md"
repeat_line column-layout-notes.md "本文の行です" 2000
run_hook "/repo/src/App.tsx"
assert_contains "## 本物の節A" "フェンス前の見出しは残る"
assert_contains "## 本物の節B" "フェンス後の見出しは残る"
assert_not_contains "フェンス内のコメント1" "バッククォートのフェンス内は除く"
assert_not_contains "フェンス内のコメント2" "チルダのフェンス内にある別種のフェンスでは閉じない"
assert_not_contains "フェンス内のコメント3" "字下げされたフェンス内は除く"

# --- 小見出しが多い -------------------------------------------------------
echo "[テスト] 見出し一覧が上限を超える場合は ## の見出しだけにする"
reset_notes
printf '## 大見出しA\n\n' >"$NOTES/column-layout-notes.md"
repeat_line column-layout-notes.md "### 小見出しです小見出しです小見出しです" 600
printf '## 大見出しB\n' >>"$NOTES/column-layout-notes.md"
run_hook "/repo/src/App.tsx"
assert_within_limit "9000 文字以下になる"
assert_contains "1: ## 大見出しA" "先頭の大見出しは残る"
assert_contains "603: ## 大見出しB" "末尾の大見出しは残る"
assert_not_contains "小見出しです" "小見出しは除く"
assert_not_contains "以降省略" "大見出しは省略しない"

# --- 見出しが非常に多い ---------------------------------------------------
echo "[テスト] 見出しが非常に多くても 9000 文字以下で全ノートのパスが残る"
reset_notes
column_notes=(linux-column-spec linux-webview-notes external-link-new-window-notes browser-extensions-notes)
for name in "${column_notes[@]}"; do
  printf '# %s\n' "$name" >"$NOTES/$name.md"
  repeat_line "$name.md" "## とても長い大見出しですとても長い大見出しです𠮷" 500
done
run_hook "/repo/src-tauri/src/commands/webview/column.rs"
assert_within_limit "9000 文字以下になる"
assert_contains "Read で読んでください" "Read の指示が残る"
for name in "${column_notes[@]}"; do
  assert_contains "docs/development/$name.md" "$name のパスが残る"
done
assert_contains "以降省略" "省略したことを伝える"
# 行の途中で切れていないこと
if [ -z "$(grep -E '^  [0-9]+: ' <<<"$CONTEXT" | grep -vE '大見出しです𠮷$' || true)" ]; then
  ok "見出しは行単位で省略する"
else
  ng "見出しは行単位で省略する" "途中で切れた見出しがあります"
fi

# --- バイト数だけ超える ---------------------------------------------------
echo "[テスト] バイト数だけが上限を超える日本語のノートは全文を注入する"
reset_notes
repeat_line column-layout-notes.md "日本語の本文の行です" 500
printf '末尾の本文\n' >>"$NOTES/column-layout-notes.md"
run_hook "/repo/src/App.tsx"
assert_contains "末尾の本文" "末尾まで注入される"
assert_not_contains "文字数上限" "省略の案内は出ない"

# --- 対象外 ---------------------------------------------------------------
echo "[テスト] 対象外のファイルは何も出力しない"
run_hook "/repo/src/components/Other/Other.tsx"
if [ -z "$OUTPUT" ]; then ok "出力が無い"; else ng "出力が無い" "出力: $OUTPUT"; fi

# --- 集計 -----------------------------------------------------------------
echo ""
echo "結果: $PASS 件成功 / $FAIL 件失敗"
if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
