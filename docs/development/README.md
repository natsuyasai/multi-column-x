# 開発ノート一覧

変更対象のコードだけでは判断できない設計判断・不採用案・落とし穴・実測した事実・責務とルールを記録したノート群。ファイル構成・コマンド一覧・処理の流れなど、コードを読めば分かることはコードを正とし、ここには書かない。手順（検証・環境構築・試験の操作）は `.claude/skills/` に置く。

コードを変更する前に、関連する領域のノートに目を通すこと。

## 仕様

- [linux-column-spec.md](linux-column-spec.md) — Linux カラム WebView の配置・クリッピングの正式仕様、クラッシュ対策、GStreamer 同梱

## 全体・横断

- [architecture-overview.md](architecture-overview.md) — remote capability をドメインに限った理由と多層防御、更新方式のセキュリティ（署名・URL 許可リスト・API digest を使う理由）
- [i18n-notes.md](i18n-notes.md) — 多言語対応：辞書とキーの規約、名前空間、英訳の用語集、Rust・inject・Android の文言の扱い
- [ui-design-principles-notes.md](ui-design-principles-notes.md) — UI デザイン原則をアプリ向けに翻訳した理由、契約テストの方針と例外、ダイアログ a11y、Storybook の落とし穴
- [ui-scale-notes.md](ui-scale-notes.md) — アプリ UI の表示サイズ：`<html>` の font-size による倍率、rem 規約、ネイティブ bounds、Android のパネル型ダイアログ全画面化
- [settings-file-crash-safety-notes.md](settings-file-crash-safety-notes.md) — settings.json のアトミック書き込み、起動時の検査と復旧、`.prev` 世代、読み込み失敗時の保存ガード
- [typescript-version-notes.md](typescript-version-notes.md) — TypeScript 7 だけにした経緯、ESLint・Prettier から oxlint・oxfmt への移行で決めたことと落とし穴
- [user-guide-site-notes.md](user-guide-site-notes.md) — ユーザーガイドサイト（VitePress）の公開範囲・サイドバー・リンクのルール

## 画面・機能

- [column-layout-notes.md](column-layout-notes.md) — グリッドレイアウト、ダイアログ表示中のカラム退避、モバイルのカラム切り替え（スワイプバー）
- [compose-popup-topbar-notes.md](compose-popup-topbar-notes.md) — 投稿ポップアップ、アカウントセッション切り替え、TopBar、ウィンドウ位置の永続化
- [topbar-column-reorder-notes.md](topbar-column-reorder-notes.md) — TopBar のカラム並び替え（dnd-kit）のしきい値・click 抑制・テスト上の注意
- [settings-panel-navigation-notes.md](settings-panel-navigation-notes.md) — 設定画面のカテゴリ・タブ構成、未適用変更の判定、Android の端末の戻る操作
- [api-rate-limit-operations-notes.md](api-rate-limit-operations-notes.md) — API レート制限モニターのヘッダ仕様、severity 判定、operationName の出典と未知の扱い
- [auto-reload-throttle-notes.md](auto-reload-throttle-notes.md) — 自動更新・全カラム更新・一斉読み込みの頻度抑制：スケジューラ設計、見送り・自動停止、数値の根拠、不採用案
- [media-preview-notes.md](media-preview-notes.md) — メディアの拡大表示（PC のホバーと Android との共有部分）：設計判断、OS ごとの表示、実機・実 DOM で確かめた事実、落とし穴
- [backup-restore-notes.md](backup-restore-notes.md) — バックアップ／リストア：ファイル形式、ホワイトリスト出力、復元の責務分担、退避、落とし穴
- [external-column-data-cleanup-notes.md](external-column-data-cleanup-notes.md) — 外部サイトカラムのデータフォルダ削除（再試行・削除予定・起動時削除、許可パス、不採用案）
- [external-link-new-window-notes.md](external-link-new-window-notes.md) — 外部リンクの新規ウィンドウ処理（`on_new_window`）、`.disable_drag_drop_handler()`
- [browser-extensions-notes.md](browser-extensions-notes.md) — ブラウザ拡張機能（Windows のみ）：永続化、reconcile、WebView2 の PoC で確かめた事実、不採用案、macOS / Linux を見送った理由
- [release-theme-reauth-notes.md](release-theme-reauth-notes.md) — 意図的にスコープ外とした判断、リリース CI / 自動更新、テーマ切替、再認証（Cookie 上書き）
- [updater-test-notes.md](updater-test-notes.md) — アプリ更新を試験する仕組みの概要と設計判断（手順は `.claude/skills/updater-test`）

## 層・プラットフォーム

- [inject-ipc-shortcuts-notes.md](inject-ipc-shortcuts-notes.md) — X の画面刷新と共有ハブ（x_dom）、inject スクリプトの制約、IPC 定数の同期箇所、キーボードショートカット、自動更新・広告・Grok 非表示などの実 DOM の実測
- [android-notes.md](android-notes.md) — Android：アカウント追加、APK 自己更新、Cookie 共有、動画ダウンロード、メディアのポップアップと長押しの拡大表示、描画プロセスの異常終了
- [linux-webview-notes.md](linux-webview-notes.md) — Linux カラム WebView の補足、AppImage の H.264/AAC 対応と同梱物の判断、AppImage の再起動、X のページの数字が絵文字フォントで描かれる問題
