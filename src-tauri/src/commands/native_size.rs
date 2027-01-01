//! ネイティブ描画（Wayland）でのウィンドウの大きさの記憶。
//!
//! Wayland ではウィンドウの位置を読めず（常に 0,0）、内側の大きさには枠と影が含まれる。
//! そのまま従来の記憶に書くと、位置が壊れ、起動のたびにウィンドウが大きくなる。
//! そのため中身（WebView）の大きさだけを論理 px で、従来の描画とは別のキーに持つ。

use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, Manager, PhysicalSize};
use tauri_plugin_store::StoreExt;

use crate::commands::settings_file::{save_store_atomically, SETTINGS_FILE};

/// 記憶した大きさを入れる `settings.json` のトップレベルのキー。書くのはこのモジュールだけ。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SizeKey {
    Main,
    Popup,
}

impl SizeKey {
    fn as_str(self) -> &'static str {
        match self {
            Self::Main => "nativeWindowSize",
            Self::Popup => "nativePopupSize",
        }
    }
}

/// 中身の大きさ（論理 px）。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct ContentSize {
    pub width: f64,
    pub height: f64,
}

impl ContentSize {
    /// 下限より小さければ下限まで広げる。
    pub(crate) fn at_least(self, width: f64, height: f64) -> Self {
        Self {
            width: self.width.max(width),
            height: self.height.max(height),
        }
    }
}

/// 記憶する大きさを決める純粋関数。最大化・全画面のときは通常の大きさではないので記憶しない。
fn size_to_record(size: ContentSize, maximized: bool, fullscreen: bool) -> Option<ContentSize> {
    (!maximized && !fullscreen && is_usable(size)).then_some(size)
}

fn is_usable(size: ContentSize) -> bool {
    // GTK は配置前のウィジェットの大きさを 1 とする
    size.width > 1.0 && size.height > 1.0
}

/// 保存されている値を読む純粋関数。欠落・型の不一致・使えない大きさは `None`。
fn parse_saved(value: Option<&serde_json::Value>) -> Option<ContentSize> {
    let size: ContentSize = serde_json::from_value(value?.clone()).ok()?;
    is_usable(size).then_some(size)
}

/// ウィンドウの中身の大きさ（物理 px）。
pub(crate) fn content_size(window: &tauri::Window) -> Option<PhysicalSize<u32>> {
    window.app_handle().get_webview(window.label())?.size().ok()
}

/// 今の大きさを記憶する。
pub(crate) fn record(window: &tauri::Window, key: SizeKey) {
    let Some(size) = content_size(window) else {
        return;
    };
    let size: LogicalSize<f64> = size.to_logical(window.scale_factor().unwrap_or(1.0));
    let size = ContentSize {
        width: size.width,
        height: size.height,
    };
    let Some(size) = size_to_record(
        size,
        window.is_maximized().unwrap_or(false),
        window.is_fullscreen().unwrap_or(false),
    ) else {
        return;
    };
    let app = window.app_handle();
    let (Ok(store), Ok(value)) = (app.store(SETTINGS_FILE), serde_json::to_value(size)) else {
        return;
    };
    store.set(key.as_str(), value);
    if let Err(e) = save_store_atomically(app, &store) {
        log::error!("failed to save the window size: {e}");
    }
}

/// 記憶した大きさを読む。無ければ `None`（既定の大きさで開く）。
pub(crate) fn saved(app: &tauri::AppHandle, key: SizeKey) -> Option<ContentSize> {
    let store = app.store(SETTINGS_FILE).ok()?;
    parse_saved(store.get(key.as_str()).as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SIZE: ContentSize = ContentSize {
        width: 1000.0,
        height: 700.0,
    };

    #[test]
    fn 通常の状態の大きさだけを記憶する() {
        assert_eq!(size_to_record(SIZE, false, false), Some(SIZE));
        assert_eq!(size_to_record(SIZE, true, false), None);
        assert_eq!(size_to_record(SIZE, false, true), None);
        let not_laid_out = ContentSize {
            width: 1.0,
            height: 1.0,
        };
        assert_eq!(size_to_record(not_laid_out, false, false), None);
    }

    #[test]
    fn 記憶した大きさを読み戻せ壊れた値は無いものとして扱う() {
        let value = serde_json::to_value(SIZE).unwrap();
        assert_eq!(parse_saved(Some(&value)), Some(SIZE));
        for broken in [
            json!(null),
            json!("1000x700"),
            json!({ "width": 1000 }),
            json!({ "width": 0, "height": 700 }),
            json!({ "width": -5, "height": 700 }),
        ] {
            assert_eq!(parse_saved(Some(&broken)), None, "{broken}");
        }
        assert_eq!(parse_saved(None), None);
    }

    #[test]
    fn ネイティブ描画の大きさは従来の描画の記憶と別に保存する() {
        let mut stored = json!({
            "appSettings": { "globalSettings": {
                "windowBounds": { "x": 300.0, "y": 200.0, "width": 1200.0, "height": 800.0 }
            } },
            "popupWindowBounds": { "x": 50, "y": 60, "width": 700, "height": 500 }
        });
        let before = stored.clone();
        for key in [SizeKey::Main, SizeKey::Popup] {
            stored[key.as_str()] = serde_json::to_value(SIZE).unwrap();
        }
        assert_eq!(stored["appSettings"], before["appSettings"]);
        assert_eq!(stored["popupWindowBounds"], before["popupWindowBounds"]);
        assert_eq!(parse_saved(stored.get("nativeWindowSize")), Some(SIZE));
        assert_eq!(parse_saved(stored.get("nativePopupSize")), Some(SIZE));
    }

    #[test]
    fn ネイティブ描画の記憶が無いときは既定の大きさになる() {
        let stored =
            json!({ "popupWindowBounds": { "x": 0, "y": 0, "width": 700, "height": 500 } });
        assert_eq!(parse_saved(stored.get(SizeKey::Main.as_str())), None);
        assert_eq!(parse_saved(stored.get(SizeKey::Popup.as_str())), None);
    }
}
