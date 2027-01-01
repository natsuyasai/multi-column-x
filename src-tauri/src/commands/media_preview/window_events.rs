//! ウィンドウの出来事のうち、拡大表示に関係するものを判定する。

use crate::ipc_constants::labels;

/// 判定に使うウィンドウの出来事。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum WindowChange {
    Moved,
    Resized,
    CloseRequested,
    Destroyed,
    Focused(bool),
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum WindowSignal {
    /// メインウィンドウが動いた・大きさが変わった（最小化を含む）
    MainChanged,
    /// メインウィンドウが閉じられる
    MainClosing,
    /// ポップアップが動いた・大きさが変わった
    SourceChanged(String),
    /// ポップアップが閉じられる
    SourceGone(String),
    /// アプリのウィンドウのフォーカスが変わった（true は得た）
    FocusChanged(bool),
}

pub(super) fn window_signal(label: &str, change: WindowChange) -> Option<WindowSignal> {
    match change {
        WindowChange::Moved | WindowChange::Resized if label == labels::MAIN => {
            Some(WindowSignal::MainChanged)
        }
        WindowChange::CloseRequested | WindowChange::Destroyed if label == labels::MAIN => {
            Some(WindowSignal::MainClosing)
        }
        WindowChange::Moved | WindowChange::Resized if label.starts_with(labels::POPUP_PREFIX) => {
            Some(WindowSignal::SourceChanged(label.to_string()))
        }
        WindowChange::CloseRequested | WindowChange::Destroyed
            if label.starts_with(labels::POPUP_PREFIX) =>
        {
            Some(WindowSignal::SourceGone(label.to_string()))
        }
        WindowChange::Focused(focused) if label != labels::MEDIA_PREVIEW => {
            Some(WindowSignal::FocusChanged(focused))
        }
        _ => None,
    }
}

/// その描画の方式で信用できる合図かを返す。Wayland ではフォーカスの変化で影の大きさが変わり、
/// 内側の大きさが同じでも `Resized` が届きうるため、ネイティブ描画では監視で内側の大きさを比べる。
pub(super) fn is_reliable(signal: &WindowSignal, is_native: bool) -> bool {
    !(is_native && *signal == WindowSignal::MainChanged)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn メインウィンドウの移動と大きさの変更は拡大表示を閉じる合図になる() {
        for change in [WindowChange::Moved, WindowChange::Resized] {
            assert_eq!(
                window_signal("main", change),
                Some(WindowSignal::MainChanged)
            );
        }
    }

    #[test]
    fn ネイティブ描画ではメインウィンドウの大きさの通知だけを使わない() {
        assert!(!is_reliable(&WindowSignal::MainChanged, true));
        for signal in [
            WindowSignal::MainClosing,
            WindowSignal::SourceChanged("popup-a".to_string()),
            WindowSignal::SourceGone("popup-a".to_string()),
            WindowSignal::FocusChanged(false),
        ] {
            assert!(is_reliable(&signal, true), "{signal:?}");
        }
        assert!(is_reliable(&WindowSignal::MainChanged, false));
    }

    #[test]
    fn メインウィンドウを閉じる操作は終了の合図になる() {
        for change in [WindowChange::CloseRequested, WindowChange::Destroyed] {
            assert_eq!(
                window_signal("main", change),
                Some(WindowSignal::MainClosing)
            );
        }
    }

    #[test]
    fn ポップアップの移動や閉じる操作は要求元の変化と消失の合図になる() {
        let popup = "popup-a";
        for change in [WindowChange::Moved, WindowChange::Resized] {
            assert_eq!(
                window_signal(popup, change),
                Some(WindowSignal::SourceChanged(popup.to_string()))
            );
        }
        for change in [WindowChange::CloseRequested, WindowChange::Destroyed] {
            assert_eq!(
                window_signal(popup, change),
                Some(WindowSignal::SourceGone(popup.to_string()))
            );
        }
    }

    #[test]
    fn ほかのウィンドウの移動や閉じる操作は拡大表示に影響しない() {
        for label in ["compose-a", "column-a", "media-preview", "add-account-a"] {
            for change in [
                WindowChange::Moved,
                WindowChange::Resized,
                WindowChange::CloseRequested,
                WindowChange::Destroyed,
                WindowChange::Other,
            ] {
                assert_eq!(window_signal(label, change), None, "{label} {change:?}");
            }
        }
        assert_eq!(window_signal("main", WindowChange::Other), None);
    }

    #[test]
    fn アプリのウィンドウのフォーカスの変化はアクティブかの確認の合図になる() {
        for label in ["main", "column-a", "popup-a", "compose-a"] {
            for focused in [true, false] {
                assert_eq!(
                    window_signal(label, WindowChange::Focused(focused)),
                    Some(WindowSignal::FocusChanged(focused)),
                    "{label}"
                );
            }
        }
        assert_eq!(
            window_signal("media-preview", WindowChange::Focused(true)),
            None
        );
    }
}
