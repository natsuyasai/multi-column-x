//! ネイティブ描画（Wayland）でのカラムの配置。カラムはメインウィンドウの中の子 WebView で、
//! はみ出した部分は親が切り取る。幅を縮めないため、横スクロールでページの組み直しが起きない。

use gtk::prelude::*;
use tauri::{AppHandle, Manager};

use crate::ipc_constants::labels;

/// メインウィンドウの中での位置と大きさ（論理 px）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ColumnRect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

/// 要求された位置と大きさ。幅と高さは最小 1。
fn column_rect((x, y): (f64, f64), (width, height): (f64, f64)) -> ColumnRect {
    ColumnRect {
        x: x.round() as i32,
        y: y.round() as i32,
        width: (width.round() as i32).max(1),
        height: (height.round() as i32).max(1),
    }
}

/// カラムを置く矩形を決める純粋関数。メインの中身（`content`）に全く重ならなければ
/// 非表示（None）にする。一部でも重なるなら、位置も大きさも変えない。
fn visible_rect(
    (x, y): (f64, f64),
    (width, height): (f64, f64),
    content: (f64, f64),
) -> Option<ColumnRect> {
    if x + width <= 0.0 || x >= content.0 || y + height <= 0.0 || y >= content.1 {
        return None;
    }
    Some(column_rect((x, y), (width, height)))
}

/// カラムを置く。ウィンドウの外へ完全に出たら隠す。
pub(super) fn place(
    app: &AppHandle,
    column: &tauri::Webview,
    position: (f64, f64),
    size: (f64, f64),
) -> Result<(), String> {
    // ウィンドウの内側の大きさは Wayland では枠を含むため、中身いっぱいに広がるメイン UI で測る
    let main = app
        .get_webview(labels::MAIN)
        .ok_or("main webview not found")?;
    let scale = column.window().scale_factor().unwrap_or(1.0);
    let content = main
        .size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    let rect = visible_rect(position, size, (content.width, content.height));
    column
        .with_webview(move |platform_webview| apply(&platform_webview.inner(), rect))
        .map_err(|e| e.to_string())
}

/// 画面外に作ったカラムの大きさを、隠す前に決める。GTK は非表示のものを配置しないため、
/// 決めずに隠すとページがウィンドウ全体の幅で読み込まれ、表示したときに組み直しになる。
pub(super) fn fix_initial_size(
    webview: &webkit2gtk::WebView,
    position: (f64, f64),
    size: (f64, f64),
) {
    let rect = column_rect(position, size);
    webview.size_allocate(&gtk::Allocation::new(
        rect.x,
        rect.y,
        rect.width,
        rect.height,
    ));
}

/// 位置・大きさ・表示を、1 回の処理の中でまとめて当てる。
fn apply(webview: &webkit2gtk::WebView, rect: Option<ColumnRect>) {
    let Some(container) = webview
        .parent()
        .and_then(|parent| parent.downcast::<gtk::Fixed>().ok())
    else {
        log::warn!("[column] the embedded column is not in the webview container");
        return;
    };
    let Some(rect) = rect else {
        if webview.get_visible() {
            return_focus_to_main(webview, &container);
            webview.hide();
        }
        return;
    };
    webview.set_size_request(rect.width, rect.height);
    container.move_(webview, rect.x, rect.y);
    if !webview.get_visible() {
        webview.show();
        // 非表示の間に変えた大きさは、表示後にもう一度配置しないと反映されない
        webview.queue_resize();
    }
}

/// キー入力の行き先がこのカラムなら、メイン UI へ移す。そのまま隠すと行き先が無くなり、
/// ダイアログを Esc で閉じるなどの操作が効かなくなる。
fn return_focus_to_main(column: &webkit2gtk::WebView, container: &gtk::Fixed) {
    if !column.is_focus() {
        return;
    }
    // メイン UI はウィンドウと同時に作られるため、常に最初の子になる
    if let Some(main) = container.children().first() {
        main.grab_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    const CONTENT: (f64, f64) = (1000.0, 700.0);

    #[test]
    fn ネイティブ描画ではみ出したカラムは幅を変えずに置かれる() {
        for (left, expected) in [
            (0.0, Some(0)),
            (-200.0, Some(-200)),
            (800.0, Some(800)),
            (-399.0, Some(-399)),
            (999.0, Some(999)),
            (-400.0, None),
            (1000.0, None),
        ] {
            let rect = visible_rect((left, 60.0), (400.0, 600.0), CONTENT);
            assert_eq!(rect.map(|r| r.x), expected, "左端 {left}");
            if let Some(rect) = rect {
                assert_eq!((rect.y, rect.width, rect.height), (60, 400, 600));
            }
        }
    }

    #[test]
    fn 上下にはみ出したカラムは大きさを変えず完全に外なら隠す() {
        let rect = visible_rect((0.0, 500.0), (400.0, 600.0), CONTENT).unwrap();
        assert_eq!((rect.y, rect.height), (500, 600));
        assert_eq!(visible_rect((0.0, 700.0), (400.0, 600.0), CONTENT), None);
        assert_eq!(visible_rect((0.0, -600.0), (400.0, 600.0), CONTENT), None);
    }

    #[test]
    fn 大きさは1未満にならない() {
        let rect = visible_rect((10.0, 10.0), (0.2, 0.2), CONTENT).unwrap();
        assert_eq!((rect.width, rect.height), (1, 1));
    }

    proptest! {
        #[test]
        fn 表示するカラムは必ず要求どおりの大きさになる(
            x in -3000.0f64..3000.0, y in -1000.0f64..1000.0,
            width in 1.0f64..2000.0, height in 1.0f64..2000.0,
        ) {
            let overlaps = x < CONTENT.0 && x + width > 0.0 && y < CONTENT.1 && y + height > 0.0;
            let rect = visible_rect((x, y), (width, height), CONTENT);
            prop_assert_eq!(rect.is_some(), overlaps);
            if let Some(rect) = rect {
                prop_assert_eq!(rect.width, width.round() as i32);
                prop_assert_eq!(rect.height, height.round() as i32);
            }
        }
    }
}
