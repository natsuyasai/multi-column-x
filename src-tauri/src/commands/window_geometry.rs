//! デスクトップのウィンドウ位置まわりの共有ロジック（メインウィンドウの復元とポップアップの復元で使う）。

/// 復元時、ウィンドウの左上がいずれかのモニターに「見えている」とみなす最小の重なり（物理 px）。
pub(crate) const MIN_VISIBLE_PX: f64 = 100.0;

/// モニターの領域（物理座標の x, y, 幅, 高さ）。
pub(crate) type MonitorRect = (f64, f64, f64, f64);

/// 保存済みの位置 `(x, y)` がいずれかのモニター上に `MIN_VISIBLE_PX` 以上見える位置かを判定する純粋関数。
/// 外部モニターを外した後などに、画面外へ復元してしまうのを防ぐ。
pub(crate) fn is_on_any_monitor(x: f64, y: f64, monitors: &[MonitorRect]) -> bool {
    monitors.iter().any(|&(mx, my, mw, mh)| {
        x + MIN_VISIBLE_PX > mx && x < mx + mw && y + MIN_VISIBLE_PX > my && y < my + mh
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const モニター1: MonitorRect = (0.0, 0.0, 1920.0, 1080.0);
    const モニター2: MonitorRect = (1920.0, 0.0, 1280.0, 1024.0);

    #[test]
    fn モニター内の位置は画面上と判定される() {
        assert!(is_on_any_monitor(100.0, 100.0, &[モニター1]));
    }

    #[test]
    fn モニターが無い場合は画面外と判定される() {
        assert!(!is_on_any_monitor(0.0, 0.0, &[]));
    }

    #[test]
    fn 左端から100px未満しか重ならない位置は境界で画面外になる() {
        // x + 100 > mx が条件のため、x = -100 は画面外、x = -99 は画面上
        assert!(!is_on_any_monitor(-100.0, 0.0, &[モニター1]));
        assert!(is_on_any_monitor(-99.0, 0.0, &[モニター1]));
    }

    #[test]
    fn 右端と下端の境界は含まれない() {
        assert!(!is_on_any_monitor(1920.0, 0.0, &[モニター1]));
        assert!(is_on_any_monitor(1919.0, 0.0, &[モニター1]));
        assert!(!is_on_any_monitor(0.0, 1080.0, &[モニター1]));
        assert!(is_on_any_monitor(0.0, 1079.0, &[モニター1]));
    }

    #[test]
    fn 複数モニターのいずれかに入っていれば画面上と判定される() {
        assert!(is_on_any_monitor(2500.0, 500.0, &[モニター1, モニター2]));
        assert!(!is_on_any_monitor(2500.0, 500.0, &[モニター1]));
    }

    #[test]
    fn 外部モニターを外した後の座標は画面外と判定される() {
        assert!(!is_on_any_monitor(-1800.0, 200.0, &[モニター1]));
    }
}
