//! アカウントの data_directory を使う WebView の builder を作る共通ヘルパー。
//! 全 WebView に必要な設定（init script・外部リンクの新規ウィンドウ処理・ファイルドロップ無効化・
//! data_directory・Windows の拡張機能フラグ）の付け忘れを防ぐため、builder の生成はここに集約する。
use super::external_link;
use std::path::PathBuf;
use tauri::{AppHandle, WebviewUrl};

/// アカウントの data_directory を使う独立ウィンドウ（ポップアップ / コンポーズ）の builder を作る。
/// タイトル・大きさ・位置などウィンドウ固有の設定は呼び出し側で続けて付ける。
pub(super) fn account_webview_window<'a>(
    app: &'a AppHandle,
    label: &str,
    url: WebviewUrl,
    init_script: &str,
    data_dir: PathBuf,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let builder = tauri::WebviewWindowBuilder::new(app, label, url)
        .initialization_script(init_script)
        .on_new_window(external_link::new_window_handler(app.clone()))
        .disable_drag_drop_handler()
        .data_directory(data_dir);
    // 同一 data_directory の WebView2 環境はフラグが食い違うと生成に失敗するため、
    // アカウントの data_directory を使う全 builder で Windows 限定で有効にする。
    #[cfg(windows)]
    let builder = builder.browser_extensions_enabled(true);
    builder
}

/// アカウントの data_directory を使うカラムの子 WebView の builder を作る（Linux 以外のデスクトップ）。
#[cfg(all(desktop, not(target_os = "linux")))]
pub(super) fn account_child_webview(
    app: &AppHandle,
    label: &str,
    url: WebviewUrl,
    init_script: &str,
    data_dir: PathBuf,
) -> tauri::WebviewBuilder<tauri::Wry> {
    let builder = tauri::WebviewBuilder::new(label, url)
        .initialization_script(init_script)
        .on_new_window(external_link::new_window_handler(app.clone()))
        .disable_drag_drop_handler()
        .data_directory(data_dir);
    // 同一 data_directory の WebView2 環境はフラグが食い違うと生成に失敗するため、
    // アカウントの data_directory を使う全 builder で Windows 限定で有効にする。
    #[cfg(windows)]
    let builder = builder.browser_extensions_enabled(true);
    builder
}
