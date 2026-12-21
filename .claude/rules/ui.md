---
paths:
  - "src/**/*.tsx"
  - "src/**/*.scss"
  - "src/index.css"
  - "src/lib/theme.ts"
  - "src/lib/uiScale.ts"
  - "src/lib/androidBackHandler.ts"
  - "src/components/AppSettingsPanel/settingsCategories.ts"
---

# UI（React / SCSS）

- `ui-design-principles` スキルに従う（余白は 0.25rem の倍数、最小文字 12px、hover / active / focus-visible / disabled の定義、44px の操作領域は Android のみ、固定バーの高さは変えない）
- 寸法は `rem` で書く。`px` は 1px 以下のヘアラインと media query だけ（アプリ UI の倍率を `<html>` の font-size で変えるため）
- モーダルは素の `div` + `role="dialog"` ではなく `src/components/ModalDialog/ModalDialog.tsx`（ネイティブ `<dialog>`）で作り、`.overlay` に `_dialog-modal.scss` の `modal-overlay` を `@include` する
- パネル型ダイアログは `src/styles/_dialog-fullscreen.scss` のミキシンで Android 全画面化する
- 白文字を載せる塗り背景は `--mcx-accent-fill`（`--mcx-accent` では読めない）
- Story のテーマは `document.documentElement` の `data-theme` で切り替える

詳細: `docs/development/ui-design-principles-notes.md`、`docs/development/ui-scale-notes.md`

## 設定画面のカテゴリ・タブ

`AppSettingsPanel` / `SettingsPanel` のカテゴリ定義は `settingsCategories.ts` が唯一の場所。Android の端末の戻る操作を画面側で処理するときは `useAndroidBackHandler` で登録する（`MainActivity` は触らない）。詳細: `docs/development/settings-panel-navigation-notes.md`
