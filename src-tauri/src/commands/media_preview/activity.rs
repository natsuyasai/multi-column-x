//! アプリがアクティブか、どのウィンドウが前面か、最小化されているかの観測（OS ごと）。
//! ウィンドウの状態の取得は main スレッドの応答を待つため、main スレッドから呼ばないこと。

use tauri::{AppHandle, Manager};

use crate::ipc_constants::labels;

/// アプリの前面の状態。
#[derive(Debug)]
pub(super) struct Focus {
    /// アプリのいずれかのウィンドウがキーボードの入力先になっている
    pub active: bool,
    /// 前面にあるアプリ内のウィンドウの識別子（非アクティブなら None）
    pub front: Option<String>,
}

impl Focus {
    fn of(front: Option<String>) -> Self {
        Self {
            active: front.is_some(),
            front,
        }
    }
}

/// Windows の `is_focused` はカラム（子 WebView）にフォーカスがあると false になるため、
/// 前面ウィンドウを持つプロセスで判定する。カラムとメインは同じトップレベルウィンドウになる。
#[cfg(windows)]
pub(super) fn snapshot(_app: &AppHandle) -> Focus {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    // SAFETY: 引数を取らず、現在の前面ウィンドウのハンドルを返すだけ。
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_invalid() {
        return Focus::of(None);
    }
    let mut process_id = 0u32;
    // SAFETY: 出力先はこの関数のローカル変数。無効なハンドルでは何も書き込まれない。
    unsafe { GetWindowThreadProcessId(foreground, Some(&mut process_id)) };
    Focus::of((process_id == std::process::id()).then(|| (foreground.0 as usize).to_string()))
}

#[cfg(not(windows))]
pub(super) fn snapshot(app: &AppHandle) -> Focus {
    let front = app
        .windows()
        .into_iter()
        .filter(|(_, window)| window.is_focused().unwrap_or(false))
        .find_map(|(label, _)| super::state::front_group(&label).map(str::to_string));
    Focus::of(front)
}

/// 要求元を表示しているウィンドウ（ポップアップ自身、カラムならメイン）が最小化されているか。
pub(super) fn is_minimized(app: &AppHandle, source: &str) -> bool {
    let window = if source.starts_with(labels::POPUP_PREFIX) {
        source
    } else {
        labels::MAIN
    };
    app.get_window(window)
        .and_then(|window| window.is_minimized().ok())
        .unwrap_or(false)
}

/// アプリ全体の前面・最小化の状態（自動更新の見送り判定用）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct AppActivity {
    /// アプリのいずれかのウィンドウ（メイン・カラム・ポップアップ・コンポーズ）がキーボードの入力先になっている
    pub active: bool,
    /// メインウィンドウが最小化されている
    pub minimized: bool,
}

/// ウィンドウの状態の取得は main スレッドの応答を待つため、main スレッドから呼ばないこと。
pub(crate) fn app_activity(app: &AppHandle) -> AppActivity {
    AppActivity {
        active: snapshot(app).active,
        minimized: is_minimized(app, labels::MAIN),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::media_preview::state::front_group;

    #[test]
    fn メインとカラムとポップアップとコンポーズが前面なら前面とみなし別のアプリなら前面とみなさない(
    ) {
        assert!(front_group("main").is_some());
        assert!(front_group("column-x").is_some());
        assert!(front_group("popup-x").is_some());
        assert!(front_group("compose-x").is_some());
        assert!(front_group(labels::MEDIA_PREVIEW).is_none());
        assert!(!Focus::of(None).active);
        assert!(Focus::of(front_group("column-x").map(str::to_string)).active);
    }
}
