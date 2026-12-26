---
paths:
  - "src-tauri/src/inject/**"
  - "vite.inject.config.ts"
---

# inject スクリプト

- `inject-script-dev` スキルに従う（設定フラグの配線、実 DOM 検証、ショートカットの同期箇所）
- 編集するのは `_src/` だけ。変更後は `pnpm build:inject` を実行し、生成された `inject/*.js` は編集しない

詳細: `docs/development/inject-ipc-shortcuts-notes.md`

拡大表示（`_src/media_preview_*.ts`、長押しメニュー）を変えるときは `docs/development/media-preview-notes.md` も読む。
