pub mod account;
#[cfg(desktop)]
pub mod app_activity;
pub mod app_error;
pub mod arch_support;
pub mod backup;
#[cfg(desktop)]
pub mod display_mode;
pub mod extensions;
pub mod media_codec;
#[cfg(any(target_os = "android", test))]
pub mod media_layer;
#[cfg(desktop)]
pub mod media_preview;
#[cfg(desktop)]
pub(crate) mod native_size;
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
#[cfg(desktop)]
pub mod window_geometry;

use crate::ipc_constants::labels;

/// 空でなく ASCII 数字（0-9）のみで構成されているかを判定する（純粋関数）。
pub(crate) fn is_all_ascii_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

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
    fn 数字のみの文字列は真になる() {
        assert!(is_all_ascii_digits("0"));
        assert!(is_all_ascii_digits("1234567890"));
    }

    #[test]
    fn 空文字列は偽になる() {
        assert!(!is_all_ascii_digits(""));
    }

    #[test]
    fn 数字以外を含む文字列は偽になる() {
        for s in [
            "12a4",
            "-1",
            "1 2",
            " 1",
            "1
",
            "１２３",
            "1.5",
        ] {
            assert!(!is_all_ascii_digits(s), "s={s:?}");
        }
    }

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
