# テーマの切り替え

アプリ設定の「表示」でテーマ（ダーク / ライト / システム）を選ぶ。選択は下書きで、「適用」を押すまで画面にも設定にも反映されない。

## Sub-features

- `theme-cancel`: 下書きを「キャンセル」で破棄する
- `theme-apply`: 「適用」で画面と `settings.json` に反映する
- `theme-restore`: 元のテーマに戻す

## How to get to it (user POV)

- ツールバーの「アプリ設定」ボタン
- `Ctrl+,`

## Driving it with ui.cjs

Preconditions:

- `ui.cjs state` の `theme` と、`node $S\settings-edit.cjs get appSettings.globalSettings.theme` を記録した（以下は `dark` の場合）

- **開く。** `node $V\ui.cjs click button "アプリ設定 (Ctrl+,)"` → `state` の `dialogs` に `アプリ設定`
- **下書き。** `node $V\ui.cjs check "テーマを変更する"` → `node $V\ui.cjs click button "ライト" --group=テーマ` → `snapshot` で `ライト` が `[pressed]`。`state` の `theme` はまだ `dark`
- **キャンセル。** `node $V\ui.cjs click button "キャンセル"` → `dialogs` が空、`theme` は `dark`
- **適用。** もう一度開いてチェックと「ライト」を選び、`node $V\ui.cjs click button "適用"` → `state` の `theme` が `light`
- **永続化。** 数秒待って `node $S\settings-edit.cjs get appSettings.globalSettings.theme` → `"light"`
- **元に戻す。** 開く → `check "テーマを変更する"` → `click button "ダーク" --group=テーマ` → `click button "適用"` → 画面と `settings.json` の両方が `dark`
- **証拠。** `shot "$run\evidence\theme\before.png"` / `light.png` / `restored.png`、下書きの `snapshot "$run\evidence\theme\draft.aria.txt"`

## Gotchas

- テーマのボタンは「テーマを変更する」をチェックするまで `disabled`。このチェックは保存されず、開き直すと外れている
- 「ダーク」などの名前は他の場所と重なりうるので `--group=テーマ` を付ける
- 元が `system` の場合、画面の `theme` は OS の配色で `dark` / `light` のどちらかになる。戻すときは「システム」を選ぶ
