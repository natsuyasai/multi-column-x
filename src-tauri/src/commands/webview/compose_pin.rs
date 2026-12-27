//! 投稿ウィンドウのピン（投稿後も開いておく）の値の受け渡し。
//!
//! 設定を保存するのはメインウィンドウだけ（`save_settings` は appSettings を丸ごと置き換えるため、
//! ここで書くと次の保存で消える）。ここは中継と、開いた投稿ウィンドウへ返す現在値の写しだけを持つ。
//! コマンドを同期関数にしているのは、続けて押したときの順序を入れ替えないため。
#[cfg(desktop)]
use crate::commands::settings_store::load_compose_keep_open;
#[cfg(desktop)]
use crate::ipc_constants::{events, globals, labels};
#[cfg(desktop)]
use crate::state::{is_persistent_compose_label, AppState, ComposeSession};
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, Manager};

#[cfg(desktop)]
fn authorize_compose_reader(caller_label: &str) -> Result<(), String> {
    if caller_label.starts_with(labels::COMPOSE_PREFIX) {
        Ok(())
    } else {
        Err("forbidden: caller must be a compose window".to_string())
    }
}

/// capability は column- / popup- にも効くため、書き換えは常駐の投稿ウィンドウ本人に限る。
#[cfg(desktop)]
fn authorize_compose_writer(
    compose: Option<&ComposeSession>,
    caller_label: &str,
) -> Result<(), String> {
    authorize_compose_reader(caller_label)?;
    if is_persistent_compose_label(compose, caller_label) {
        Ok(())
    } else {
        Err("forbidden: caller must be the persistent compose window".to_string())
    }
}

#[cfg(desktop)]
fn remember(state: &AppState, enabled: bool) {
    *state
        .compose_keep_open
        .lock()
        .expect("compose_keep_open mutex poisoned") = Some(enabled);
}

#[cfg(desktop)]
#[tauri::command]
pub fn get_compose_keep_open(caller: tauri::Webview, app: AppHandle) -> Result<bool, String> {
    authorize_compose_reader(caller.label())?;
    let remembered = *app
        .state::<AppState>()
        .compose_keep_open
        .lock()
        .expect("compose_keep_open mutex poisoned");
    Ok(remembered.unwrap_or_else(|| load_compose_keep_open(&app)))
}

#[cfg(desktop)]
#[tauri::command]
pub fn set_compose_keep_open(
    caller: tauri::Webview,
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let compose = state.compose.lock().expect("compose mutex poisoned");
        authorize_compose_writer(compose.as_ref(), caller.label())?;
    }
    remember(&state, enabled);
    app.emit_to(labels::MAIN, events::COMPOSE_KEEP_OPEN_REQUESTED, enabled)
        .map_err(|e| e.to_string())
}

/// メインウィンドウが持つ値を、開いている投稿ウィンドウへ届ける。
#[cfg(desktop)]
#[tauri::command]
pub fn sync_compose_keep_open(
    caller: tauri::Webview,
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let state = app.state::<AppState>();
    remember(&state, enabled);
    // 送る前にロックを放す（ロックを持ったまま他の処理を呼ばない）
    let label = state
        .compose
        .lock()
        .expect("compose mutex poisoned")
        .as_ref()
        .map(|session| session.label.clone());
    let Some(label) = label else {
        return Ok(());
    };
    super::notify_page(
        &app,
        &label,
        globals::MCX_ON_COMPOSE_KEEP_OPEN_CHANGED,
        &enabled,
    )
}

// モバイルには常駐の投稿ウィンドウのピンが無い。コマンドの一覧をそろえるためだけに置く。
#[cfg(mobile)]
#[tauri::command]
pub fn get_compose_keep_open() -> Result<bool, String> {
    Err("unsupported".to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub fn set_compose_keep_open() -> Result<(), String> {
    Err("unsupported".to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub fn sync_compose_keep_open() -> Result<(), String> {
    Ok(())
}

#[cfg(all(test, desktop))]
mod tests {
    use super::{authorize_compose_reader, authorize_compose_writer};
    use crate::state::ComposeSession;

    fn persistent() -> ComposeSession {
        ComposeSession {
            label: "compose-current".to_string(),
            account_id: "account-1".to_string(),
        }
    }

    #[test]
    fn 投稿ウィンドウ以外からのピンの切り替えは拒否される() {
        let session = persistent();
        for label in ["column-1", "popup-1", "main", "compose-old"] {
            assert!(
                authorize_compose_writer(Some(&session), label).is_err(),
                "{label}"
            );
        }
        assert!(authorize_compose_writer(None, "compose-current").is_err());
    }

    #[test]
    fn 常駐の投稿ウィンドウはピンを切り替えられる() {
        assert!(authorize_compose_writer(Some(&persistent()), "compose-current").is_ok());
    }

    #[test]
    fn ピンの現在値は投稿ウィンドウだけが読める() {
        assert!(authorize_compose_reader("compose-current").is_ok());
        for label in ["column-1", "popup-1", "main"] {
            assert!(authorize_compose_reader(label).is_err(), "{label}");
        }
    }
}
