# バックアップの書き出し

アカウントの名前と色・カラム構成・設定を 1 つのファイルに書き出す。ログイン情報は含まない。

## Sub-features

- `backup-dialog`: OS の保存ダイアログが既定のファイル名で開く
- `backup-save`: 指定先に保存し、完了メッセージが出る
- `backup-content`: ファイルにアカウントとカラムが入り、認証情報が入らない

## How to get to it (user POV)

- アプリ設定 → 「バックアップ」 → 「バックアップを書き出す」

## Driving it with ui.cjs

Preconditions:

- 保存先 `$out = "$run\evidence\backup\export.mcxbackup.json"` の親フォルダを作った
- `$appPid = [int](Get-Content "$run\app.pid")`

- **開く。** `node $V\ui.cjs click button "アプリ設定 (Ctrl+,)"` → `node $V\ui.cjs click button "バックアップ"`
- **書き出し。** `node $V\ui.cjs click button "バックアップを書き出す"` → 数秒待つ → `pwsh -NoProfile -File $S\win-dialog.ps1 dump -ProcId $appPid` の `id=1001` に `multi-column-x-<日付>.mcxbackup.json`
- **保存。** `pwsh -NoProfile -File $S\win-dialog.ps1 save -ProcId $appPid -Path $out` → ファイルができる
- **完了表示。** `node $V\ui.cjs snapshot "$run\evidence\backup\result.aria.txt"` → `status: バックアップを書き出しました。`
- **中身。** 次で、キーが `format,schemaVersion,appVersion,exportedAt,accounts,columns,globalSettings`、件数が画面と一致、認証情報らしきキーが `false`
  `node -e "const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log(Object.keys(j).join(','),j.accounts.length,j.columns.length,/cookie|token|password|dataDirectory/i.test(JSON.stringify(j,(k,v)=>k==='globalSettings'?undefined:v)))" $out`
- **閉じる。** `node $V\ui.cjs press Escape`
- **証拠と削除。** 上の出力を `$run\evidence\backup\summary.txt` に残し、`$out` 自体は個人情報を含むので削除する

## Gotchas

- 「閉じる」という名前のボタンはこの画面に 2 つある（右上と下部）。`Escape` で閉じる
- `win-dialog.ps1` の日本語の出力は文字化けすることがある。`id=1001` の ASCII のファイル名で判定する
- ダイアログが出るまで数秒かかる。`NODIALOG` なら待って再確認する
- 「バックアップファイルを選択」以降の復元は実データを置き換えるので実行しない
