# 外部サイトカラム

アカウントに依存しない任意の URL を、専用セッションのカラムとして追加し、不要になれば削除する。削除するとそのカラムのデータも消える。

## Sub-features

- `ext-add`: URL と表示名を入れて追加する
- `ext-load`: カラムでページが読み込まれる
- `ext-remove`: 確認ダイアログを経て削除する

## How to get to it (user POV)

- ツールバーの「カラムを追加」ボタン
- `Ctrl+N`

## Driving it with ui.cjs

Preconditions:

- `state` の `columns` を記録した
- `settings.json` に `mcxtest-` を含むカラムが無い

- **開く。** `node $V\ui.cjs click button "カラムを追加 (Ctrl+N)"` → ダイアログ `カラムを追加`
- **種類。** `node $V\ui.cjs select "ページタイプ" "外部URL（アカウント非依存）"` → アカウント欄が消え、`URL` 欄が出る
- **入力。** `node $V\ui.cjs fill "URL" "https://example.com/"` と `node $V\ui.cjs fill "表示名（任意）" "mcxtest-verify"`
- **追加。** `node $V\ui.cjs click button "追加"` → `columns` が 1 増える
- **読み込み。** 数秒待って `node $S\cdp.cjs pages` → `column-…` ラベルのページが `https://example.com/`、タイトル `Example Domain`
- **永続化。** `Select-String -Path "$env:APPDATA\com.natsuyasai.multicolumnx\settings.json" -Pattern mcxtest-verify` → 一致あり
- **削除。** `node $V\ui.cjs close-column mcxtest-verify` → `columns` が元の数に戻り、`settings.json` に `mcxtest-verify` が無い
- **後始末の確認。** `node $S\settings-edit.cjs get pendingDataDirectoryDeletions` → `[]`
- **証拠。** `$run\evidence\column\` に入力済みフォーム、追加後、削除後の `shot` と、`cdp.cjs pages` の該当行

## Gotchas

- 「カラムを閉じる」ボタンはカラムの数だけある。ラベルで特定する `close-column` を使う
- 追加されたカラムは右端に並ぶ。`shot` に写るのはヘッダーだけで、ページの中身は CDP のページ一覧で確かめる
- `Get-Content` / `Select-String` で読むときもアプリ起動中に `settings.json` を書き換えない
- 作成時の実行で確認した入口はツールバーのボタンだけ。`Ctrl+N` は未実行
