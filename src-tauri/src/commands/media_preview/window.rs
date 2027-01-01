//! 拡大表示の別ウィンドウの生成と、OS ごとの表示・非表示。
//! このウィンドウはフォーカスを奪わず、マウス操作を受け取らず、IPC 権限を持たない。

use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::layout::Rect;
use super::{cache, page};
use crate::commands::webview::external_link;
use crate::ipc_constants::labels;

/// 浮動小数の計算誤差とみなす量（px）。
const ROUNDING_TOLERANCE: f64 = 1e-6;

/// ウィンドウに指定する整数の矩形。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct PixelRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// 位置は四捨五入し、幅と高さは切り捨てる（作業領域をはみ出さないように）。最小は 1。
fn to_pixels(rect: Rect) -> PixelRect {
    let length = |value: f64| ((value + ROUNDING_TOLERANCE).floor() as i32).max(1);
    PixelRect {
        x: rect.x.round() as i32,
        y: rect.y.round() as i32,
        width: length(rect.width),
        height: length(rect.height),
    }
}

/// GTK に指定する矩形。GTK の座標は画面の拡大率で割った値になる。
#[cfg(target_os = "linux")]
pub(super) fn to_logical_pixels(rect: Rect, scale: f64) -> PixelRect {
    to_pixels(Rect::new(
        rect.x / scale,
        rect.y / scale,
        rect.width / scale,
        rect.height / scale,
    ))
}

/// 生成済みの拡大表示ウィンドウ。
pub(super) fn find(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(labels::MEDIA_PREVIEW)
}

/// 拡大表示ウィンドウを非表示のまま生成する。表示は [`show_at`] で行う。
/// `on_title` にはページのタイトルの変化が渡る。
pub(super) fn create(
    app: &AppHandle,
    on_title: impl Fn(String) + Send + 'static,
) -> Result<WebviewWindow, String> {
    let url: Url = page::PAGE_URL
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let builder =
        WebviewWindowBuilder::new(app, labels::MEDIA_PREVIEW, WebviewUrl::CustomProtocol(url))
            .decorations(false)
            .shadow(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            // GTK は大きさを変えられないウィンドウの resize が効かない
            .resizable(cfg!(target_os = "linux"))
            .inner_size(320.0, 240.0)
            .data_directory(cache::directory(&app_data))
            // 閲覧したメディアのキャッシュを残さない
            .incognito(cache::uses_incognito(cfg!(target_os = "linux")))
            .on_navigation(page::is_preview_page_url)
            .on_new_window(external_link::new_window_handler(app.clone()))
            .disable_drag_drop_handler()
            .on_document_title_changed(move |_window, title| on_title(title));
    #[cfg(target_os = "macos")]
    let builder = builder.visible_on_all_workspaces(true);
    let window = builder.build().map_err(|e| e.to_string())?;
    // Linux では tao の API が未表示のウィンドウで異常終了するため、表示のたびに GTK で設定する
    #[cfg(not(target_os = "linux"))]
    if let Err(e) = window.set_ignore_cursor_events(true) {
        // マウス操作を奪うウィンドウは表示しない
        let _ = window.destroy();
        return Err(e.to_string());
    }
    Ok(window)
}

/// 指定の矩形（物理ピクセル）に、フォーカスを奪わずに表示する。表示中なら移動する。
///
/// 生の Win32 API で表示した後は、tao のウィンドウ状態を変える API（show / hide /
/// set_ignore_cursor_events / set_always_on_top など）を呼ばないこと。
/// tao は非表示と認識しているため、ウィンドウが隠される。
#[cfg(windows)]
pub(super) fn show_at(window: &WebviewWindow, rect: Rect, _scale: f64) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    };

    let pixels = to_pixels(rect);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let hwnd = match target.hwnd() {
                Ok(hwnd) => hwnd,
                Err(e) => {
                    log::warn!("[media-preview] failed to get the window handle: {e}");
                    return;
                }
            };
            // 拡大率の違う画面へ移ると 1 回目の指定の後に大きさが変わるため、2 回指定する
            for _ in 0..2 {
                // SAFETY: hwnd は main スレッドで取得した生存中のウィンドウのハンドル。
                let result = unsafe {
                    SetWindowPos(
                        hwnd,
                        Some(HWND_TOPMOST),
                        pixels.x,
                        pixels.y,
                        pixels.width,
                        pixels.height,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    )
                };
                if let Err(e) = result {
                    log::warn!("[media-preview] failed to show the window: {e}");
                }
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
pub(super) fn hide(window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

    let target = window.clone();
    window
        .run_on_main_thread(move || match target.hwnd() {
            Ok(hwnd) => {
                // SAFETY: hwnd は main スレッドで取得した生存中のウィンドウのハンドル。
                // 戻り値は直前の表示状態で、失敗を表さない。
                let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
            }
            Err(e) => log::warn!("[media-preview] failed to get the window handle: {e}"),
        })
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
pub(super) fn show_at(window: &WebviewWindow, rect: Rect, scale: f64) -> Result<(), String> {
    let pixels = to_logical_pixels(rect, scale);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            use gtk::prelude::*;
            let gtk_window = match target.gtk_window() {
                Ok(gtk_window) => gtk_window,
                Err(e) => {
                    log::warn!("[media-preview] failed to get the GTK window: {e}");
                    return;
                }
            };
            gtk_window.set_focus_on_map(false);
            gtk_window.set_accept_focus(false);
            gtk_window.set_keep_above(true);
            gtk_window.resize(pixels.width, pixels.height);
            gtk_window.move_(pixels.x, pixels.y);
            gtk_window.show_all();
            // 表示して実体ができた後でないと設定できない
            if let Some(gdk_window) = gtk_window.window() {
                // 入力を受ける領域を空にして、マウス操作を下のウィンドウへ通す
                gdk_window.input_shape_combine_region(&gtk::cairo::Region::create(), 0, 0);
                gdk_window.move_resize(pixels.x, pixels.y, pixels.width, pixels.height);
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
pub(super) fn hide(window: &WebviewWindow) -> Result<(), String> {
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            use gtk::prelude::*;
            match target.gtk_window() {
                Ok(gtk_window) => gtk_window.hide(),
                Err(e) => log::warn!("[media-preview] failed to get the GTK window: {e}"),
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub(super) fn show_at(window: &WebviewWindow, rect: Rect, _scale: f64) -> Result<(), String> {
    let pixels = to_pixels(rect);
    window
        .set_size(tauri::PhysicalSize::new(
            pixels.width.unsigned_abs(),
            pixels.height.unsigned_abs(),
        ))
        .map_err(|e| e.to_string())?;
    window
        .set_position(tauri::PhysicalPosition::new(pixels.x, pixels.y))
        .map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub(super) fn hide(window: &WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ウィンドウの位置は四捨五入し大きさは切り捨てて1以上にする() {
        // 計算の誤差で 1 px 欠けないようにする
        assert_eq!(
            to_pixels(Rect::new(-1492.4, 10.6, 1_151.999_999_999_9, 863.7)),
            PixelRect {
                x: -1492,
                y: 11,
                width: 1152,
                height: 863
            }
        );
        let tiny = to_pixels(Rect::new(0.0, 0.0, 0.2, 0.0));
        assert_eq!((tiny.width, tiny.height), (1, 1));
    }
}
