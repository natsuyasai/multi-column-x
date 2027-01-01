---
paths:
  - "src-tauri/src/lib.rs"
  - "src-tauri/src/commands/webview/**"
  - "src-tauri/src/commands/media_preview/**"
  - "src-tauri/src/commands/extensions/**"
  - "src/components/AppSettingsPanel/ExtensionsTab.tsx"
  - "src/lib/extensionsSupport.ts"
---

# WebView・ウィンドウ・ブラウザ拡張機能

拡大表示のウィンドウ（`commands/media_preview/`）を変えるときは `docs/development/media-preview-notes.md` を読む。

## builder

- カラム / ポップアップ / コンポーズは `commands/webview/builder.rs` のヘルパー（`account_webview_window` / `account_child_webview`）で生成し、`Builder::new` を直接書かない。例外は Linux の従来の描画のカラム独立ウィンドウだけ
- それ以外のファイルで builder を新設するなら次を必ず付ける
  - `.on_new_window(external_link::new_window_handler(app.clone()))`: http/https/mailto/tel だけ既定ブラウザで開き、常に Deny する
  - `.disable_drag_drop_handler()`: Windows で Tauri 既定のファイルドロップ処理が X ページの HTML5 DnD を横取りするため
  - アカウントの data_directory を使うなら `#[cfg(windows)]` で `.browser_extensions_enabled(true)`（食い違うと `ERROR_INVALID_STATE`）
- 契約テスト（`commands/webview/mod.rs`）は決まったファイルしか見ない。builder を持つファイルを増やしたら `builder_sources` にも足す

詳細・実機 CDP 検証手順: `docs/development/external-link-new-window-notes.md`

## 常駐ウィンドウの破棄

`WebviewWindow::close()` は `prevent_close()` + `hide()` で閉じる操作を握っている常駐ウィンドウ（例: `compose-`）には効かない。新設したらメインウィンドウの `CloseRequested`（`lib.rs`）に明示 `destroy()` を追加する。詳細: `docs/development/compose-popup-topbar-notes.md`

## Linux のカラム

方式が 2 つある（`linux_display::is_native` で分岐）。従来の描画（X11、既定）はカラムが独立 `WebviewWindow`、ネイティブ描画（Wayland）は子 WebView（`column_native.rs`）。カラムに触る変更は両方で確かめる。

従来の描画は親クリップが効かないため、はみ出しは `linux_column_layout`（`commands/webview/column.rs`）で制御する。仕様は `docs/development/linux-column-spec.md`。**インライン実装・テスト無しで複数回デグレードした領域なので、変更時は必ず `docs/development/linux-webview-notes.md` のテスト方針に従う。**

## ブラウザ拡張機能（Windows のみ）

状態は `settings.json` の `browserExtensions` キー（`appSettings` とは別。バックアップ対象外）に持ち、保存は `save_store_atomically` を使う。コマンドは `column-webview.json` に足さない。詳細: `docs/development/browser-extensions-notes.md`
