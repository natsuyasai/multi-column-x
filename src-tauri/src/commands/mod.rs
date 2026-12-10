pub mod account;
pub mod app_error;
pub mod arch_support;
pub mod backup;
pub mod extensions;
pub mod media_codec;
#[cfg(any(target_os = "android", test))]
pub mod media_layer;
#[cfg(desktop)]
pub mod media_preview;
#[cfg(all(desktop, target_os = "linux"))]
pub mod openh264_fetch;
pub mod openh264_http_client;
pub mod preview_media;
#[cfg(desktop)]
pub mod relaunch;
pub mod settings;
pub mod settings_file;
pub mod settings_store;
pub mod time_util;
pub mod ui_language;
pub mod update;
pub mod video_download;
pub mod webview;

use crate::ipc_constants::labels;

/// ラベルが main ウィンドウのものかどうかを判定する（純粋関数）。
pub(crate) fn is_main_label(label: &str) -> bool {
    label == labels::MAIN
}

/// 破壊的コマンドの呼び出し元が main ウィンドウであることを要求する。
/// カラム / ポップアップ等のリモートコンテンツから呼ばれた場合はエラーを返す。
pub(crate) fn require_main_caller(webview: &tauri::Webview) -> Result<(), String> {
    if is_main_label(webview.label()) {
        Ok(())
    } else {
        Err("forbidden: caller must be the main window".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mainラベルのみ許可する() {
        assert!(is_main_label("main"));
    }

    #[test]
    fn columnプレフィックスのラベルは拒否する() {
        assert!(!is_main_label("column-abc123"));
    }

    #[test]
    fn popupプレフィックスのラベルは拒否する() {
        assert!(!is_main_label("popup-abc123"));
    }

    #[test]
    fn composeプレフィックスのラベルは拒否する() {
        assert!(!is_main_label("compose-abc123"));
    }

    #[test]
    fn add_accountプレフィックスのラベルは拒否する() {
        assert!(!is_main_label("add-account-abc123"));
    }
}
