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
