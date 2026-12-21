#!/usr/bin/env bash
# PreToolUse (Edit / Write / NotebookEdit) hook:
# 変更対象ファイルがファイル/フォルダ固有の設計知見を持つ場合、
# docs/development 配下の該当開発ノートを additionalContext として注入する。
# 1ファイルが複数ノートに関わる場合（例: lib.rs）はすべて連結して注入する。

input=$(cat)

file_path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
[ -z "$file_path" ] && exit 0

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
default_root="$(cd "$script_dir/../.." && pwd)"
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)
project_root="${cwd:-$default_root}"

# Windows パス（バックスラッシュ区切り）を正規化
norm="${file_path//\\//}"

D="docs/development"
notes=()
case "$norm" in
  *"src-tauri/src/inject/_src/"*)                 notes=("$D/inject-ipc-shortcuts-notes.md") ;;
  *"/src/App.tsx")                                notes=("$D/column-layout-notes.md") ;;
  *"/src/lib/gridLayout.ts")                      notes=("$D/column-layout-notes.md" "$D/ui-scale-notes.md") ;;
  *"/src/styles/_dialog-fullscreen.scss" | \
  *"/src/lib/uiScale.ts" | \
  *"/src/hooks/useUiScale.ts")                    notes=("$D/ui-scale-notes.md") ;;
  *"/src/services/columnWebview.ts")              notes=("$D/column-layout-notes.md") ;;
  *"/src-tauri/src/commands/webview/column.rs")   notes=("$D/linux-column-spec.md" "$D/linux-webview-notes.md" "$D/external-link-new-window-notes.md" "$D/browser-extensions-notes.md") ;;
  *"/src/lib/rafThrottle.ts")                     notes=("$D/linux-webview-notes.md") ;;
  *"/src-tauri/src/commands/webview/external_link.rs") notes=("$D/external-link-new-window-notes.md") ;;
  *"/src-tauri/src/commands/webview/popup.rs" | \
  *"/src-tauri/src/commands/webview/compose.rs")  notes=("$D/external-link-new-window-notes.md" "$D/browser-extensions-notes.md") ;;
  *"/src-tauri/src/lib.rs")                       notes=("$D/compose-popup-topbar-notes.md" "$D/settings-file-crash-safety-notes.md" "$D/external-link-new-window-notes.md") ;;
  *"/src-tauri/src/commands/settings_file.rs" | \
  *"/src-tauri/src/commands/settings.rs" | \
  *"/src/store/useAppStore.ts")                   notes=("$D/settings-file-crash-safety-notes.md") ;;
  *"/src/components/TopBar/"*)                    notes=("$D/topbar-column-reorder-notes.md" "$D/compose-popup-topbar-notes.md") ;;
  *"/src-tauri/gen/android/app/proguard-rules.pro") notes=("$D/android-notes.md") ;;
  *"/MainActivity.kt")                            notes=("$D/android-notes.md" "$D/backup-restore-notes.md") ;;
  *"/src-tauri/src/commands/backup/"* | \
  *"/src/lib/backupRestore.ts" | \
  *"/src/services/backup.ts" | \
  *"/src/hooks/useBackupFlow.ts" | \
  *"/src/components/AppSettingsPanel/BackupTab.tsx") notes=("$D/backup-restore-notes.md") ;;
  *"/src-tauri/src/commands/extensions/"* | \
  *"/src/components/AppSettingsPanel/ExtensionsTab.tsx" | \
  *"/src/lib/extensionsSupport.ts")               notes=("$D/browser-extensions-notes.md") ;;
  *"/src/locales/"* | \
  *"/src/i18n/"* | \
  *"/src-tauri/src/commands/ui_language.rs" | \
  *"/src-tauri/src/commands/app_error.rs")        notes=("$D/i18n-notes.md") ;;
  *"/src/constants/apiRateLimitLabels.ts" | \
  *"/src/components/ApiRateLimitIndicator/"* | \
  *"/src/lib/apiRateLimit.ts")                    notes=("$D/api-rate-limit-operations-notes.md") ;;
  *"/src/lib/theme.ts" | \
  *"/src/hooks/useTheme.ts" | \
  *"/src/lib/reauthIdentity.ts" | \
  *"/src-tauri/src/commands/account.rs" | \
  *"/src/services/updater.ts" | \
  *"/src/hooks/useAppUpdater.ts" | \
  *"/src-tauri/src/commands/update.rs")           notes=("$D/release-theme-reauth-notes.md") ;;
esac

[ ${#notes[@]} -eq 0 ] && exit 0

# 各ノートは「区切り文字(RS) パス 改行 本文」の形で連結する
RS=$'\x1e'
context_text=""
for note in "${notes[@]}"; do
  note_path="$project_root/$note"
  [ -f "$note_path" ] || continue
  context_text+="$RS$note
$(cat "$note_path")

"
done

[ -z "$context_text" ] && exit 0

# additionalContext は 10,000 文字を超えるとプレビューしか渡らないため、
# 余裕を見た上限を超える場合は全文の代わりに見出し一覧を注入する。
# 文字数は jq の length（Unicode のコードポイント数）で数える。
# shellcheck disable=SC2016
filter='
  def limit: 9000;
  # コードフェンス内の行は除く。開始と同じ記号で同じ長さ以上の行だけがフェンスを閉じる。
  def headings:
    reduce (split("\n") | to_entries[]) as $e
      ({fence: null, out: []};
       ($e.value | rtrimstr("\r")) as $line
       | ([$line | capture("^\\s*(?<mark>`{3,}|~{3,})(?<rest>.*)$")] | first) as $f
       | if .fence != null then
           if $f != null and (.fence as $open | $f.mark | startswith($open)) and ($f.rest | test("^\\s*$"))
           then .fence = null else . end
         elif $f != null then .fence = $f.mark
         elif $line | test("^###? ") then .out += ["  \($e.key + 1): \($line)"]
         else . end)
    | .out;

  # 見出しを行単位で割り当て分まで残す。全ノートのパスが残るよう、
  # 残りの文字数をまだ処理していないノートで均等に分ける。
  def truncate($budget):
    . as $sections
    | reduce range(length) as $i
        ({rest: $budget, out: []};
         ((.rest / (($sections | length) - $i)) | floor) as $share
         | (reduce $sections[$i].lines[] as $line
              ({used: 0, lines: [], full: false};
               (($line | length) + 1) as $cost
               | if .full or .used + $cost > $share then .full = true
                 else .used += $cost | .lines += [$line] end)) as $kept
         | .rest -= $kept.used
         | .out += [{path: $sections[$i].path,
                     lines: ($kept.lines + if $kept.full then ["  以降省略"] else [] end)}])
    | .out;

  [ split("\u001e")[1:][]
    | index("\n") as $i
    | {path: .[:$i], body: .[$i + 1:]} ] as $notes
  | ($notes | map("[自動注入: \(.path)]\n\(.body)") | add) as $full
  | if ($full | length) <= limit then $full
    else
      def listing(sections):
        "文字数上限のため、開発ノートの全文は注入していません。編集を続ける前に、下の見出し一覧（行番号: 見出し）から変更に関係する節を選び、Read で読んでください（パスはプロジェクトルートからの相対パス）。\n\n"
        + (sections | map("[開発ノート: \(.path)]\n" + (.lines | join("\n"))) | join("\n\n"));
      ($notes | map({path, lines: (.body | headings)})) as $all
      | ($all | map(.lines |= map(select(test("^  [0-9]+: ## ")))) ) as $major
      | listing($all) as $detailed
      | if ($detailed | length) <= limit then $detailed
        elif (listing($major) | length) <= limit then listing($major)
        else
          # 見出し以外の固定部分（指示・パス・「以降省略」の行）を先に確保する
          (listing($major | map(.lines = ["  以降省略"])) | length) as $fixed
          | listing($major | truncate(limit - $fixed))
        end
    end
  | {hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:.}}
'

# 本文は stdin で渡す（--arg だと Windows のコマンドライン長上限を超えて失敗する）
printf '%s' "$context_text" | jq -Rs "$filter"
