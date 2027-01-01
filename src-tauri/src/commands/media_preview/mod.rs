//! PC のメディア拡大表示（カーソルを乗せたメディアを別ウィンドウに大きく表示する）。
//!
//! カラム / ポップアップの inject がコマンドで要求し、アクター（`actor`）が状態機械（`state`）に
//! 従って拡大表示（`surface` と `page`）を操作する。表示先は独立したウィンドウ（`window`）で、
//! Linux のネイティブ描画だけはメインウィンドウの中の部品（`native`）にする。

mod activity;
mod actor;
mod cache;
mod layout;
#[cfg(target_os = "linux")]
mod native;
mod observation;
mod page;
mod page_watch;
mod request;
mod source_area;
mod state;
mod surface;
mod window;
mod window_events;

use tauri::{AppHandle, Manager, WindowEvent};

use actor::{MediaPreviewHandle, Message};
use request::{
    accepts_show, ensure_preview_caller, is_source_supported, validate_request,
    ShowMediaPreviewRequest,
};
use window_events::{is_reliable, window_signal, WindowChange, WindowSignal};

use crate::commands::display_mode;
use crate::commands::preview_media::url;
use crate::commands::settings_store::{
    load_media_preview_enabled, load_media_preview_max_size, load_media_preview_sound,
    load_media_preview_while_inactive,
};

pub use crate::commands::preview_media::PreviewKind;
pub(crate) use activity::app_activity;
pub(crate) use actor::start;
pub(crate) use cache::clear as clear_cache;
pub(crate) use page::{respond, SCHEME};

/// 拡大表示を要求する。受け付けたら true。設定が OFF の場合やアプリが非アクティブの場合は false。
#[tauri::command]
pub async fn show_media_preview(
    caller: tauri::Webview,
    app: AppHandle,
    request: ShowMediaPreviewRequest,
) -> Result<bool, String> {
    // 設定は呼び出しのたびに読む（開いたままのポップアップにも OFF がすぐ効く）
    if !accepts_show(caller.label(), load_media_preview_enabled(&app))? {
        return Ok(false);
    }
    validate_request(&request)?;
    if !is_source_supported(caller.label(), display_mode::is_native()) {
        return Ok(false);
    }
    let source = caller.label().to_string();
    // 最大サイズ・非アクティブ・音の設定も呼び出しのたびに読み、この表示の間は固定する（要求や起動スクリプトには含めない）
    let max_size = load_media_preview_max_size(&app);
    let allow_inactive = load_media_preview_while_inactive(&app);
    let sound = load_media_preview_sound(&app);
    Ok(handle(&app)?
        .ask(|reply| Message::Show {
            source,
            request: Box::new(request),
            max_size,
            allow_inactive,
            sound,
            reply,
        })
        .await)
}

/// 呼び出し元の拡大表示を閉じる。表示要求より先に届いた場合は、その要求を取り消す。
#[tauri::command]
#[allow(non_snake_case)]
pub async fn close_media_preview(
    caller: tauri::Webview,
    app: AppHandle,
    requestId: u64,
) -> Result<(), String> {
    ensure_preview_caller(caller.label())?;
    handle(&app)?.send(Message::Close {
        source: caller.label().to_string(),
        request_id: requestId,
    });
    Ok(())
}

/// 呼び出し元が生存していることを知らせる。拡大表示が続いていれば true。
#[tauri::command]
#[allow(non_snake_case)]
pub async fn keep_media_preview(
    caller: tauri::Webview,
    app: AppHandle,
    requestId: u64,
) -> Result<bool, String> {
    ensure_preview_caller(caller.label())?;
    let source = caller.label().to_string();
    Ok(handle(&app)?
        .ask(|reply| Message::Keep {
            source,
            request_id: requestId,
            reply,
        })
        .await)
}

fn handle(app: &AppHandle) -> Result<MediaPreviewHandle, String> {
    app.try_state::<MediaPreviewHandle>()
        .map(|state| state.inner().clone())
        .ok_or_else(|| "media preview is not ready".to_string())
}

/// 起動前の呼び出しは何もしない（拡大表示がまだ無いため）。
fn notify(app: &AppHandle, message: Message) {
    if let Ok(handle) = handle(app) {
        handle.send(message);
    }
}

/// 要求元の削除・作り直し・クラッシュを知らせる。送るだけで待たない。
pub(crate) fn source_gone(app: &AppHandle, label: &str) {
    notify(
        app,
        Message::SourceGone {
            source: label.to_string(),
        },
    );
}

/// 要求元の位置と大きさを知らせる。送るだけで待たない。
pub(crate) fn source_bounds(app: &AppHandle, label: &str, x: f64, y: f64, width: f64, height: f64) {
    notify(
        app,
        Message::SourceBounds {
            source: label.to_string(),
            bounds: (x, y, width, height),
        },
    );
}

/// ウィンドウの出来事を知らせる。main スレッドから呼ばれるため、送るだけで待たない。
pub(crate) fn window_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    let change = match event {
        WindowEvent::Moved(_) => WindowChange::Moved,
        WindowEvent::Resized(_) => WindowChange::Resized,
        WindowEvent::CloseRequested { .. } => WindowChange::CloseRequested,
        WindowEvent::Destroyed => WindowChange::Destroyed,
        WindowEvent::Focused(focused) => WindowChange::Focused(*focused),
        _ => WindowChange::Other,
    };
    let Some(signal) = window_signal(label, change)
        .filter(|signal| is_reliable(signal, display_mode::is_native()))
    else {
        return;
    };
    let Ok(handle) = handle(app) else {
        return;
    };
    handle.send(match signal {
        WindowSignal::MainChanged => Message::MainWindowChanged,
        WindowSignal::MainClosing => {
            handle.begin_exit();
            Message::MainWindowChanged
        }
        WindowSignal::SourceChanged(source) => Message::SourceWindowChanged { source },
        WindowSignal::SourceGone(source) => Message::SourceGone { source },
        WindowSignal::FocusChanged(true) => Message::FocusGained,
        WindowSignal::FocusChanged(false) => Message::FocusLost,
    });
}
