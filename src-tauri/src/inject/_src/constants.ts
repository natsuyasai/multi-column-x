// src-tauri/src/inject/_src/constants.ts
//
// inject スクリプト内で使用する Tauri IPC コマンド名の定義一覧。
// メインアプリ側の対応定数は src/constants/ipc.ts を参照。
//
// 注意: inject スクリプトは Vite で個別の単体 JS ファイルとしてビルドされ、
// Rust の include_str!() で埋め込まれるため、このファイルは import できない。
// 各スクリプトファイルの先頭でローカル定数として同じ値を定義すること。

/** inject スクリプトから呼び出す Tauri IPC コマンド名 */
export const INJECT_COMMANDS = {
  /** メディアリンククリック時にポップアップウィンドウを開く */
  OPEN_POPUP_WINDOW: "open_popup_window",
  /** コンテキストメニューからリンクポップアップウィンドウを開く */
  OPEN_LINK_POPUP_WINDOW: "open_link_popup_window",
  /** ポップアップウィンドウを閉じる */
  CLOSE_POPUP_WINDOW: "close_popup_window",
  /** 投稿ウィンドウのピンの現在値を問い合わせる */
  GET_COMPOSE_KEEP_OPEN: "get_compose_keep_open",
  /** 投稿ウィンドウのピンの切り替えを要求する */
  SET_COMPOSE_KEEP_OPEN: "set_compose_keep_open",
  /** ポップアップウィンドウのセッション（アカウント）を切り替える */
  SWITCH_POPUP_SESSION: "switch_popup_session",
  /** 横スクロール量をメインウィンドウに報告する */
  REPORT_WEBVIEW_SCROLL: "report_webview_scroll",
  /** タイムライン取得の応答（429/403・レート制限ヘッダー）を自動更新の自動停止へ報告する */
  REPORT_TIMELINE_RESPONSE: "report_timeline_response",
  /** メディアの拡大表示を要求する */
  SHOW_MEDIA_PREVIEW: "show_media_preview",
  /** 拡大表示が続いているかを確かめつつ、呼び出し元の生存を知らせる */
  KEEP_MEDIA_PREVIEW: "keep_media_preview",
  /** 拡大表示を閉じる */
  CLOSE_MEDIA_PREVIEW: "close_media_preview",
} as const;
