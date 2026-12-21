---
description: "Tauri向けセキュリティレビューを実施する（capabilities, CSP, WebView/IPC, inject, パストラバーサル, 依存脆弱性, 署名鍵）"
user-invocable: true
argument-hint: "（省略可）重点的にレビューする対象範囲。省略時は下記の全項目を確認する"
allowed-tools: "Read, Glob, Grep, Bash"
---

# セキュリティレビュー（Tauri）

**読み取り専用**で行い、自動修正はしない。問題は深刻度（Critical / High / Medium / Low）、場所、推奨対応を付けて報告し、問題の無かった項目も列挙する。一般的な観点に加えて、このプロジェクト固有の次の点を必ず確認する。前提として、**カラム WebView は信頼できない x.com を表示する**。

## capability / ACL

- `src-tauri/capabilities/*.json` の許可が最小限か（特に `column-webview.json`。fs / shell / process などの権限が無いか）
- `build.rs` の `AppManifest` が維持されているか（無いと tauri 2.x はアプリ独自コマンドの ACL を検査しない）。`acl_contract.rs` の契約テストが通るか
- `column-webview.json` の `remote.urls` が x.com / twitter.com 系に限定されているか（X 以外の外部サイトにはコマンドを一切許可しない）
- メインウィンドウ専用コマンドが `require_main_caller` で検証しているか。desktop のカラムは main ウィンドウの子 WebView で `Window::label()` が `"main"` になるため、判定は必ず `tauri::Webview` のラベルで行う

## CSP / WebView（`src-tauri/tauri.conf.json`）

- `app.security.csp` は**現在値**で評価する（過去のレビュー結果を使わない）。`null` は High。`script-src` の `'unsafe-inline'` / `*`、実際の通信先より広い `connect-src` / `img-src` を報告する
- `withGlobalTauri: true` で `window.__TAURI__` がカラムに露出する。呼べるコマンドが capability の `remote` で絞られているか
- 外部 URL を読み込む箇所（ポップアップを含む）に、ドメインとスキームの検証があるか
- WebView builder に `external_link::new_window_handler` が付き、http/https/mailto/tel 以外を既定ブラウザへ渡していないか

## inject（`src-tauri/src/inject/_src/`）

- `innerHTML` / `insertAdjacentHTML` / `document.write` / `eval` / `new Function` に、ユーザー入力（カスタムCSS・NGワード・ヘッダーカスタマイズ等）や X 由来の値が入らないか

## IPC / ファイル

- 引数（ラベル・パス・URL・スクリプト文字列）を Rust 側で検証しているか。`eval_in_webview` などに外部由来の値が混ざらないか。desktop / mobile の両実装で同じ検証があるか
- Android の JS ブリッジが `addWebMessageListener` の X 系オリジン限定で登録され、オリジン制約の無い `addJavascriptInterface` に戻っていないか（`BridgeOrigins.kt` / `MainActivity.kt`）
- ユーザー由来の文字列で組み立てるパスが、ベースディレクトリの外へ出ないか（`is_safe_deletable_data_dir` など）

## 依存関係・秘密情報

- `pnpm audit` と `cargo audit --manifest-path src-tauri/Cargo.toml` の high / critical（devDependencies 由来かを分ける）。`cargo audit` が未導入なら、その旨を報告する
- `.tauri-keys/` / `keystore.properties` / `upload-keystore.jks` がコミットされていないか。ログに認証情報やユーザーの認証状態が出ていないか
