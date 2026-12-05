# ショートカットヘルプ

`?` キーでキーボードショートカットの一覧を表示し、閉じる。

## Sub-features

- `help-open`: 一覧が開く
- `help-close`: `Escape` で閉じる

## How to get to it (user POV)

- メイン UI にフォーカスがある状態で `?`

## Driving it with ui.cjs

Preconditions:

- `state` の `dialogs` が空

- **開く。** `node $V\ui.cjs press "?"` → `state` の `dialogs` が `["キーボードショートカット"]`
- **内容。** `node $V\ui.cjs snapshot "$run\evidence\help\open.aria.txt"` → `Ctrl+T ツイートを作成` から `? このヘルプを表示` まで 9 項目
- **閉じる。** `node $V\ui.cjs press Escape` → `dialogs` が空
- **証拠。** 開いた状態の `shot "$run\evidence\help\open.png"` と ARIA ファイル

## Gotchas

- 別のダイアログが開いている間は `?` を押しても開かない
- カラム（x.com）にフォーカスがある場合の `?` はこの経路では確認できない
