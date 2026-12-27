---
paths:
  - "src-tauri/gen/android/**"
  - "src-tauri/src/android_bridge.rs"
  - ".cargo/config.toml"
---

# Android

- **`MainActivity.kt` のメソッドを追加・変更したら `proguard-rules.pro` も同時に更新する**（リリースビルドでしか症状が出ない）
- `generated/*.kt` は wry / Tauri の生成物なので直接編集しない。差し込みは wry の class extension（`.cargo/config.toml` の `WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION`）で行い、再生成した生成物も一緒にコミットする（CI は cargo を通さない）
- 複数カラム表示フラグ（`__mcxMultiColumnActive`）の保持者は Kotlin の `MediaPopupFlagSync` だけ。**init script への埋め込みや `columnBuildSignature` への列数追加はしない**（リロードで作成時の値が復活する／回転で全カラムが再構築される）
- メディアのポップアップ要求は `__mcxMediaPopupBridge` → JNI → `open_media_popup_from_android`。送信元は JS に申告させず Rust で URL を再検証する
- WebView プロファイルは使用中に削除できない。使い終えたら `clearSession` でログイン状態を消し、削除は次回起動時の `WebViewProfiles.deleteLeftovers` に任せる。Cookie の書き込みは `writeXCookies` を通す
- アカウントログインの検出は desktop と mobile で異なる。mobile は `AddAccount.kt` が書く `add_account_login_complete` ファイルを `open_add_account_window` がポーリングする（desktop は URL を 500ms ごとにポーリングし `account-login-complete` を emit）

詳細: `docs/development/android-notes.md`。環境準備と単体テスト: `android-dev-setup` スキル
