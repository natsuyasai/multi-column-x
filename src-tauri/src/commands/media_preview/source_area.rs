//! 要求元の WebView が画面上で占める範囲。要求の座標は呼び出し元の申告なので、
//! 実際のカーソルがこの範囲にあることを表示の要求と表示中の監視で確かめる。

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};

use super::layout::Rect;

/// 要求元の画面上の範囲。座標系はカーソル位置と同じ（デスクトップ座標）。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SourceArea {
    /// WebView 全体
    pub frame: Rect,
    /// そのうち画面に見えている部分
    pub visible: Rect,
}

impl SourceArea {
    /// ウィンドウ自体が WebView の要求元（ポップアップと Linux のカラム）。
    pub fn of_window(inner: Rect) -> Self {
        Self {
            frame: inner,
            visible: inner,
        }
    }

    /// 親ウィンドウの子 WebView の要求元。`child` は親の内側を原点にした矩形。
    /// 子 WebView は親の内側で切り取られるため、重ならない（画面外へ退避している）場合は None。
    pub fn of_child(window_inner: Rect, child: Rect) -> Option<Self> {
        let frame = Rect::new(
            window_inner.x + child.x,
            window_inner.y + child.y,
            child.width,
            child.height,
        );
        let visible = frame.intersection(&window_inner)?;
        Some(Self { frame, visible })
    }

    /// カーソルが見えている部分にあるかを返す。`margin` は端の丸め誤差とみなす距離。
    pub fn is_cursor_inside(&self, cursor: (f64, f64), margin: f64) -> bool {
        self.visible.expanded(margin).contains(cursor)
    }

    /// 元のメディアの矩形を WebView の範囲に収める。重ならなければ None。
    pub fn clip_media(&self, media: Rect) -> Option<Rect> {
        media.intersection(&self.frame)
    }

    /// 座標系を `factor` 倍したものにする。
    pub fn scaled(&self, factor: f64) -> Self {
        let scale = |rect: Rect| {
            Rect::new(
                rect.x * factor,
                rect.y * factor,
                rect.width * factor,
                rect.height * factor,
            )
        };
        Self {
            frame: scale(self.frame),
            visible: scale(self.visible),
        }
    }
}

/// 要求元の範囲を調べる。非表示のウィンドウ、親の外へ退避した子 WebView、調べられない場合は None。
/// ウィンドウの状態の取得は main スレッドの応答を待つため、main スレッドから呼ばないこと。
pub(super) fn observe(app: &AppHandle, source: &str) -> Option<SourceArea> {
    // ポップアップと Linux のカラムは WebviewWindow、Windows / macOS のカラムは子 WebView
    if let Some(window) = app.get_webview_window(source) {
        // 非表示のウィンドウ（画面外へ出た Linux のカラム）には直前の位置が残る
        if !window.is_visible().ok()? {
            return None;
        }
        let inner = rect_of(window.inner_position().ok()?, window.inner_size().ok()?);
        let factor = cursor_space_factor(app, window.scale_factor().ok()?)?;
        return Some(SourceArea::of_window(inner).scaled(factor));
    }
    let webview = app.get_webview(source)?;
    let window = webview.window();
    let inner = rect_of(window.inner_position().ok()?, window.inner_size().ok()?);
    let child = rect_of(webview.position().ok()?, webview.size().ok()?);
    let factor = cursor_space_factor(app, window.scale_factor().ok()?)?;
    Some(SourceArea::of_child(inner, child)?.scaled(factor))
}

fn rect_of(position: PhysicalPosition<i32>, size: PhysicalSize<u32>) -> Rect {
    Rect::new(
        position.x.into(),
        position.y.into(),
        size.width.into(),
        size.height.into(),
    )
}

/// ウィンドウの物理座標をカーソル位置の座標系へ直す倍率。
/// macOS の tao はカーソル位置を主画面の拡大率で、ウィンドウの位置をそのウィンドウの拡大率で
/// 物理座標にする。ほかの OS は同じ座標系を返す。
fn cursor_space_factor(app: &AppHandle, window_scale: f64) -> Option<f64> {
    if !cfg!(target_os = "macos") {
        return Some(1.0);
    }
    let primary = app.primary_monitor().ok()??;
    Some(primary.scale_factor() / window_scale)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 左の画面に置いたメインウィンドウの内側（物理ピクセル）。
    const WINDOW: Rect = Rect::new(-1800.0, 60.0, 1500.0, 900.0);

    #[test]
    fn 子webviewの範囲は親ウィンドウの内側の位置を足した画面上の矩形になる() {
        let area = SourceArea::of_child(WINDOW, Rect::new(450.0, 60.0, 525.0, 840.0));

        let expected = Rect::new(-1350.0, 120.0, 525.0, 840.0);
        assert_eq!(area, Some(SourceArea::of_window(expected)));
    }

    #[test]
    fn 親ウィンドウの外へ退避した子webviewは範囲を持たない() {
        // ダイアログの表示中の退避（x = -9999 を拡大率 1.5 で物理座標にした値）と横スクロールの先
        for x in [-14998.5, -525.0, 1500.0, 4000.0] {
            let child = Rect::new(x, 60.0, 525.0, 840.0);

            assert_eq!(SourceArea::of_child(WINDOW, child), None, "{x}");
        }
    }

    #[test]
    fn 一部がはみ出した子webviewは親ウィンドウの内側の部分だけが見えている() {
        let area = SourceArea::of_child(WINDOW, Rect::new(-200.0, 60.0, 525.0, 1000.0))
            .expect("一部は見えている");

        assert_eq!(area.frame, Rect::new(-2000.0, 120.0, 525.0, 1000.0));
        assert_eq!(area.visible, Rect::new(-1800.0, 120.0, 325.0, 840.0));
    }

    #[test]
    fn カーソルは見えている部分と端の許容の内側にある場合だけ範囲内になる() {
        let area = SourceArea::of_window(Rect::new(100.0, 200.0, 300.0, 400.0));

        for inside in [
            (100.0, 200.0),
            (399.9, 599.9),
            (97.0, 203.0),
            (403.0, 603.0),
        ] {
            assert!(area.is_cursor_inside(inside, 4.0), "{inside:?}");
        }
        for outside in [
            (95.0, 300.0),
            (404.5, 300.0),
            (200.0, 195.0),
            (200.0, 604.5),
        ] {
            assert!(!area.is_cursor_inside(outside, 4.0), "{outside:?}");
        }
    }

    #[test]
    fn 見えていない部分のカーソルは範囲内にならない() {
        let area = SourceArea::of_child(WINDOW, Rect::new(-200.0, 60.0, 525.0, 840.0))
            .expect("一部は見えている");

        // WebView の範囲内だが、親ウィンドウの外
        assert!(!area.is_cursor_inside((-1900.0, 500.0), 4.0));
        assert!(area.is_cursor_inside((-1700.0, 500.0), 4.0));
    }

    #[test]
    fn 元のメディアの矩形はwebviewの範囲に切り詰める() {
        let area = SourceArea::of_window(Rect::new(100.0, 200.0, 300.0, 400.0));

        assert_eq!(
            area.clip_media(Rect::new(-5000.0, -5000.0, 20000.0, 20000.0)),
            Some(Rect::new(100.0, 200.0, 300.0, 400.0))
        );
        let inside = Rect::new(110.0, 250.0, 200.0, 100.0);
        assert_eq!(area.clip_media(inside), Some(inside));
        assert_eq!(area.clip_media(Rect::new(900.0, 250.0, 200.0, 100.0)), None);
        // 親ウィンドウからはみ出した部分も WebView の中なので残す
        let partly = SourceArea::of_child(WINDOW, Rect::new(-200.0, 60.0, 525.0, 840.0))
            .expect("一部は見えている");
        let off_window = Rect::new(-2000.0, 200.0, 300.0, 100.0);
        assert_eq!(partly.clip_media(off_window), Some(off_window));
    }

    #[test]
    fn 範囲はカーソル位置の座標系へ倍率を掛けて直せる() {
        let area = SourceArea {
            frame: Rect::new(100.0, 200.0, 300.0, 400.0),
            visible: Rect::new(150.0, 200.0, 250.0, 400.0),
        };

        assert_eq!(
            area.scaled(2.0),
            SourceArea {
                frame: Rect::new(200.0, 400.0, 600.0, 800.0),
                visible: Rect::new(300.0, 400.0, 500.0, 800.0),
            }
        );
        assert_eq!(area.scaled(0.5).frame, Rect::new(50.0, 100.0, 150.0, 200.0));
    }
}
