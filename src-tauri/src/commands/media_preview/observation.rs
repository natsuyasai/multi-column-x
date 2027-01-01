//! 表示の要求と監視で使う、カーソルと配置先の観測。描画の方式による違いはここで吸収する。
//! main スレッドの応答を待つため、main スレッドから呼ばないこと。

use tauri::{AppHandle, Monitor};

use super::layout::{monitor_for_point, MonitorArea, Rect};
#[cfg(target_os = "linux")]
use super::native;
use super::source_area::{self, SourceArea};
#[cfg(target_os = "linux")]
use crate::commands::display_mode;

/// 表示を要求された時点の観測。座標は物理ピクセル。
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct ShowView {
    pub cursor: (f64, f64),
    /// 拡大表示を収める範囲（画面の作業領域。ネイティブ描画ではメインウィンドウの内側）
    pub work_area: Rect,
    pub scale: f64,
    pub source_area: Option<SourceArea>,
    /// 変わったら閉じる範囲。ウィンドウの出来事で変化が分かる方式では None
    pub content: Option<Rect>,
}

/// 表示中の監視 1 回分の観測。
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct TickView {
    pub cursor: Option<(f64, f64)>,
    pub source_area: Option<SourceArea>,
    pub content: Option<Rect>,
}

pub(super) fn for_show(app: &AppHandle, source: &str) -> Result<ShowView, String> {
    #[cfg(target_os = "linux")]
    if display_mode::is_native() {
        return native::observe_for_show(app, source);
    }
    let (cursor, area) = screen_at_cursor(app)?;
    Ok(ShowView {
        cursor,
        work_area: area.work_area,
        scale: area.scale,
        source_area: source_area::observe(app, source),
        content: None,
    })
}

pub(super) fn for_tick(app: &AppHandle, source: &str) -> TickView {
    #[cfg(target_os = "linux")]
    if display_mode::is_native() {
        return native::observe_for_tick(app, source);
    }
    TickView {
        cursor: app
            .cursor_position()
            .ok()
            .map(|position| (position.x, position.y)),
        source_area: source_area::observe(app, source),
        content: None,
    }
}

/// 表示を始めてから範囲が変わったかを返す。どちらかが分からなければ変わっていないと扱う。
pub(super) fn has_content_changed(shown: Option<Rect>, current: Option<Rect>) -> bool {
    matches!((shown, current), (Some(shown), Some(current)) if shown != current)
}

/// 現在のカーソル位置と、その画面を調べる。
/// `monitor_from_point` は OS ごとに座標系が違うため、画面の一覧から選ぶ。
fn screen_at_cursor(app: &AppHandle) -> Result<((f64, f64), MonitorArea), String> {
    let position = app.cursor_position().map_err(|e| e.to_string())?;
    let cursor = (position.x, position.y);
    let monitors: Vec<MonitorArea> = app
        .available_monitors()
        .map_err(|e| e.to_string())?
        .iter()
        .map(monitor_area)
        .collect();
    let index = monitor_for_point(&monitors, cursor).ok_or("no monitor is available")?;
    Ok((cursor, monitors[index]))
}

fn monitor_area(monitor: &Monitor) -> MonitorArea {
    let rect = |x: i32, y: i32, width: u32, height: u32| {
        Rect::new(x.into(), y.into(), width.into(), height.into())
    };
    let (position, size) = (monitor.position(), monitor.size());
    let work_area = monitor.work_area();
    MonitorArea {
        bounds: rect(position.x, position.y, size.width, size.height),
        work_area: rect(
            work_area.position.x,
            work_area.position.y,
            work_area.size.width,
            work_area.size.height,
        ),
        scale: monitor.scale_factor(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 範囲の変化は両方が分かる場合だけ変わったと扱う() {
        let shown = Some(Rect::new(0.0, 0.0, 1000.0, 800.0));
        let resized = Some(Rect::new(0.0, 0.0, 1001.0, 800.0));

        assert!(has_content_changed(shown, resized));
        assert!(!has_content_changed(shown, shown));
        // 従来の描画では常に分からない
        assert!(!has_content_changed(None, None));
        assert!(!has_content_changed(shown, None));
    }
}
