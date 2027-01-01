//! 拡大表示を出す先。描画の方式による違い（独立ウィンドウか、メインウィンドウの中の部品か）を
//! ここで吸収する。main スレッドの応答を待つため、main スレッドから呼ばないこと。

use tauri::{AppHandle, WebviewWindow};

use super::layout::Rect;
#[cfg(target_os = "linux")]
use super::native;
use super::window;
#[cfg(target_os = "linux")]
use crate::commands::display_mode;

pub(super) enum Surface {
    Window(Box<WebviewWindow>),
    #[cfg(target_os = "linux")]
    Native(native::Preview),
}

/// 作成済みの表示先。
pub(super) fn find(app: &AppHandle) -> Option<Surface> {
    #[cfg(target_os = "linux")]
    if display_mode::is_native() {
        return native::find(app).map(Surface::Native);
    }
    window::find(app).map(|window| Surface::Window(Box::new(window)))
}

/// 表示先を非表示のまま作る。`on_title` にはページのタイトルの変化が渡る。
/// `on_gone` はページの異常終了で呼ばれる（ネイティブ描画だけ。ほかは応答の見張りで気付く）。
pub(super) fn create(
    app: &AppHandle,
    on_title: impl Fn(String) + Send + 'static,
    on_gone: impl Fn() + Send + 'static,
) -> Result<Surface, String> {
    #[cfg(target_os = "linux")]
    if display_mode::is_native() {
        return native::create(app, on_title, on_gone).map(Surface::Native);
    }
    drop(on_gone);
    window::create(app, on_title).map(|window| Surface::Window(Box::new(window)))
}

impl Surface {
    pub(super) fn eval(&self, script: &str) -> Result<(), String> {
        match self {
            Self::Window(window) => window.eval(script).map_err(|e| e.to_string()),
            #[cfg(target_os = "linux")]
            Self::Native(preview) => preview.eval(script),
        }
    }

    /// 指定の矩形（物理ピクセル）に、フォーカスを奪わずに表示する。表示中なら移動する。
    pub(super) fn show_at(&self, rect: Rect, scale: f64) -> Result<(), String> {
        match self {
            Self::Window(window) => window::show_at(window, rect, scale),
            #[cfg(target_os = "linux")]
            Self::Native(preview) => preview.show_at(rect, scale),
        }
    }

    /// 表示中に現れたカラムより手前へ戻す。独立したウィンドウは常に手前にあるため何もしない。
    pub(super) fn keep_on_top(&self) -> Result<(), String> {
        match self {
            Self::Window(_) => Ok(()),
            #[cfg(target_os = "linux")]
            Self::Native(preview) => preview.keep_on_top(),
        }
    }

    pub(super) fn hide(&self) -> Result<(), String> {
        match self {
            Self::Window(window) => window::hide(window),
            #[cfg(target_os = "linux")]
            Self::Native(preview) => preview.hide(),
        }
    }

    pub(super) fn destroy(&self) -> Result<(), String> {
        match self {
            Self::Window(window) => window.destroy().map_err(|e| e.to_string()),
            #[cfg(target_os = "linux")]
            Self::Native(preview) => preview.destroy(),
        }
    }
}
