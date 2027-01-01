//! ポップアップの位置とサイズの記憶と復元（デスクトップのみ）。
//!
//! 記憶値は `settings.json` のトップレベルの別キー（`popupWindowBounds`）に持つ。
//! `appSettings` の中に置くと、フロントの設定保存（`save_settings`）が全体を置き換えて消してしまうため。
//! このモジュールだけが読み書きし、`appSettings` には触れない。単位は物理 px
//! （位置は外側の左上、サイズは内側）。
use crate::commands::display_mode;
use crate::commands::native_size::{self, ContentSize, SizeKey};
use crate::commands::settings::PopupWindowBoundsMode;
use crate::commands::settings_file::{save_store_atomically, SETTINGS_FILE};
use crate::commands::settings_store::load_popup_window_bounds_mode;
use crate::commands::window_geometry::{is_on_any_monitor, MonitorRect};
use crate::ipc_constants::labels;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};
use tauri_plugin_store::StoreExt;

/// 記憶した位置とサイズを入れる `settings.json` のトップレベルのキー。
pub(crate) const STORE_KEY: &str = "popupWindowBounds";

/// ポップアップの内側サイズの下限（論理 px）。モニターの表示倍率を掛けて物理 px にする。
const MIN_WIDTH_LOGICAL: f64 = 400.0;
const MIN_HEIGHT_LOGICAL: f64 = 300.0;

/// 記憶したポップアップの位置とサイズ。
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PopupWindowBounds {
    /// 外側の左上 X（物理 px）
    pub x: i32,
    /// 外側の左上 Y（物理 px）
    pub y: i32,
    /// 内側の幅（物理 px）
    pub width: u32,
    /// 内側の高さ（物理 px）
    pub height: u32,
}

/// 閉じるときに記憶する値を決める純粋関数。最小化・最大化・全画面のどれかなら `None`
/// （通常の状態の位置とサイズではないため、前回の記憶を残す）。
pub(crate) fn bounds_to_record(
    outer_position: (i32, i32),
    inner_size: (u32, u32),
    minimized: bool,
    maximized: bool,
    fullscreen: bool,
) -> Option<PopupWindowBounds> {
    if minimized || maximized || fullscreen {
        return None;
    }
    Some(PopupWindowBounds {
        x: outer_position.0,
        y: outer_position.1,
        width: inner_size.0,
        height: inner_size.1,
    })
}

/// 保存されている値を読む純粋関数。欠落・型の不一致・幅や高さが 0 の値は `None`（パニックしない）。
pub(crate) fn parse_saved(value: Option<&serde_json::Value>) -> Option<PopupWindowBounds> {
    let bounds: PopupWindowBounds = serde_json::from_value(value?.clone()).ok()?;
    (bounds.width > 0 && bounds.height > 0).then_some(bounds)
}

/// 表示倍率 `scale` のモニター上での内側サイズの下限（物理 px）。
/// 浮動小数の誤差（1.1 * 400 = 440.00000000000006 など）で 1 px 余分に切り上がらないよう丸める。
fn min_inner_size(scale: f64) -> (u32, u32) {
    let up = |logical: f64| ((logical * scale * 1e6).round() / 1e6).ceil() as u32;
    (up(MIN_WIDTH_LOGICAL), up(MIN_HEIGHT_LOGICAL))
}

/// 位置 `(x, y)` が載っているモニターの表示倍率。左上を含むモニターを優先し、
/// 無ければ `is_on_any_monitor` の基準で重なる最初のモニターを使う。
fn scale_at(x: f64, y: f64, monitors: &[(MonitorRect, f64)]) -> Option<f64> {
    let containing = monitors
        .iter()
        .find(|((mx, my, mw, mh), _)| x >= *mx && x < mx + mw && y >= *my && y < my + mh);
    containing
        .or_else(|| {
            monitors
                .iter()
                .find(|(rect, _)| is_on_any_monitor(x, y, std::slice::from_ref(rect)))
        })
        .map(|(_, scale)| *scale)
}

/// 開くときに使う位置とサイズを決める純粋関数。`None` は「従来どおりの経路で開く」の意味。
/// 記憶した位置がどのモニターにも見えない場合も `None`。サイズは下限より小さければ下限まで広げる。
pub(crate) fn restore_bounds(
    mode: PopupWindowBoundsMode,
    saved: Option<PopupWindowBounds>,
    monitors: &[(MonitorRect, f64)],
) -> Option<PopupWindowBounds> {
    if mode != PopupWindowBoundsMode::Restore {
        return None;
    }
    let saved = saved?;
    // どのモニターにも見えない位置は倍率が決まらず `None`（従来どおりの経路）になる
    let scale = scale_at(saved.x as f64, saved.y as f64, monitors)?;
    let (min_w, min_h) = min_inner_size(scale);
    Some(PopupWindowBounds {
        width: saved.width.max(min_w),
        height: saved.height.max(min_h),
        ..saved
    })
}

/// アプリ終了時に記憶するポップアップを選ぶ純粋関数。最後にフォーカスしたものが開いていればそれ、
/// 閉じていれば開いているものをラベル順で先頭の 1 つ、1 つも開いていなければ `None`。
pub(crate) fn popup_to_record_on_exit(
    last_focused: Option<&str>,
    open_popup_labels: &[&str],
) -> Option<String> {
    if let Some(label) = last_focused.filter(|l| open_popup_labels.contains(l)) {
        return Some(label.to_string());
    }
    open_popup_labels.iter().min().map(|l| l.to_string())
}

/// 閉じる時点の設定とアプリ終了中かどうかから、記憶するかを決める純粋関数。
/// 終了時は 1 つだけを別途記憶するため、個々のポップアップが閉じるときは記憶しない。
pub(crate) fn should_record(mode: PopupWindowBoundsMode, exiting: bool) -> bool {
    mode == PopupWindowBoundsMode::Restore && !exiting
}

/// ポップアップの現在の位置とサイズを取り、記憶用の値にする（最小化中などは `None`）。
fn current_bounds(window: &tauri::Window) -> Option<PopupWindowBounds> {
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    // 状態の取得失敗は「その状態ではない」扱いにする（記憶を止めて古い値が残り続けるより安全）
    bounds_to_record(
        (pos.x, pos.y),
        (size.width, size.height),
        window.is_minimized().unwrap_or(false),
        window.is_maximized().unwrap_or(false),
        window.is_fullscreen().unwrap_or(false),
    )
}

/// 記憶値を設定ファイルへ書く。`appSettings` は読まず、`STORE_KEY` だけを書き換える。
fn write_bounds(app: &AppHandle, bounds: PopupWindowBounds) {
    let Ok(store) = app.store(SETTINGS_FILE) else {
        return;
    };
    let Ok(value) = serde_json::to_value(bounds) else {
        return;
    };
    store.set(STORE_KEY, value);
    if let Err(e) = save_store_atomically(app, &store) {
        log::error!("failed to save popup window bounds: {e}");
    }
}

/// 今の位置とサイズを記憶する。ネイティブ描画（Wayland）では位置を読めないため、
/// サイズだけを別のキーに記憶し、従来の描画の記憶には触れない。
fn record_current(window: &tauri::Window) {
    if display_mode::is_native() {
        native_size::record(window, SizeKey::Popup);
        return;
    }
    if let Some(bounds) = current_bounds(window) {
        write_bounds(window.app_handle(), bounds);
    }
}

/// ネイティブ描画で開くときのサイズを決める純粋関数。位置はデスクトップ環境が決めるので使われない。
pub(crate) fn restore_native_size(
    mode: PopupWindowBoundsMode,
    saved: Option<ContentSize>,
    scale: f64,
) -> Option<PopupWindowBounds> {
    if mode != PopupWindowBoundsMode::Restore {
        return None;
    }
    let size = saved?.at_least(MIN_WIDTH_LOGICAL, MIN_HEIGHT_LOGICAL);
    Some(PopupWindowBounds {
        x: 0,
        y: 0,
        width: (size.width * scale).round() as u32,
        height: (size.height * scale).round() as u32,
    })
}

/// ポップアップが閉じられるときに位置とサイズを記憶する。
/// 設定は閉じる時点の値を読み、アプリ終了中は何もしない（終了時は `record_on_main_exit` が 1 つだけ記憶する）。
pub(crate) fn record(window: &tauri::Window) {
    let app = window.app_handle();
    let exiting = app
        .state::<AppState>()
        .popup_bounds_exiting
        .load(Ordering::SeqCst);
    // 使い回すために隠しているポップアップの位置とサイズは記憶しない
    if super::popup_keep::is_kept(app, window.label())
        || !should_record(load_popup_window_bounds_mode(app), exiting)
    {
        return;
    }
    record_current(window);
}

/// メインウィンドウを閉じてアプリを終了するときに、ポップアップを閉じる前に呼ぶ。
/// 終了中フラグを立てたうえで、最後にフォーカスしたポップアップ（無ければ開いている 1 つ）だけを記憶する。
/// 選んだポップアップが最大化中などで記憶できないときも、他のポップアップで代用しない。
pub(crate) fn record_on_main_exit(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.popup_bounds_exiting.store(true, Ordering::SeqCst);
    if !should_record(load_popup_window_bounds_mode(app), false) {
        return;
    }
    let windows = app.webview_windows();
    let open: Vec<&str> = windows
        .keys()
        .map(String::as_str)
        .filter(|l| l.starts_with(labels::POPUP_PREFIX))
        .filter(|l| !super::popup_keep::is_kept(app, l))
        .collect();
    let last_focused = state
        .last_focused_popup_label
        .lock()
        .expect("last_focused_popup_label mutex poisoned")
        .clone();
    let Some(label) = popup_to_record_on_exit(last_focused.as_deref(), &open) else {
        return;
    };
    let Some(window) = app.get_window(&label) else {
        return;
    };
    record_current(&window);
}

/// ポップアップがフォーカスを得たことを控える（アプリ終了時に記憶する対象を選ぶため）。
pub(crate) fn note_focused(app: &AppHandle, label: &str) {
    *app.state::<AppState>()
        .last_focused_popup_label
        .lock()
        .expect("last_focused_popup_label mutex poisoned") = Some(label.to_string());
}

/// 開く時点の設定・記憶値・モニター構成から、復元する位置とサイズを求める。
/// `None` のときは従来の位置とサイズ（メインウィンドウ基準）で開く。
pub(crate) fn restored_bounds_for_open(app: &AppHandle) -> Option<PopupWindowBounds> {
    let mode = load_popup_window_bounds_mode(app);
    if mode != PopupWindowBoundsMode::Restore {
        return None;
    }
    if display_mode::is_native() {
        let scale = app.get_window(labels::MAIN)?.scale_factor().unwrap_or(1.0);
        return restore_native_size(mode, native_size::saved(app, SizeKey::Popup), scale);
    }
    let saved = app
        .store(SETTINGS_FILE)
        .ok()
        .and_then(|store| parse_saved(store.get(STORE_KEY).as_ref()));
    let monitors: Vec<(MonitorRect, f64)> = app
        // メインは子 WebView を載せる `Window`。`get_webview_window` では取れず空になるため `get_window` を使う
        .get_window(labels::MAIN)
        .and_then(|w| w.available_monitors().ok())
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            (
                (
                    pos.x as f64,
                    pos.y as f64,
                    size.width as f64,
                    size.height as f64,
                ),
                m.scale_factor(),
            )
        })
        .collect();
    restore_bounds(mode, saved, &monitors)
}

/// 非表示で作ったポップアップへ位置とサイズ（物理 px）を適用して表示する。
/// 論理値で渡すと混在 DPI でずれるため、作成後に物理値で設定する。適用に失敗しても表示は行う。
pub(crate) fn apply_restored(window: &tauri::WebviewWindow, b: PopupWindowBounds) {
    if let Err(e) = window.set_position(PhysicalPosition::new(b.x, b.y)) {
        log::warn!("failed to restore popup position: {e}");
    }
    if let Err(e) = window.set_size(PhysicalSize::new(b.width, b.height)) {
        log::warn!("failed to restore popup size: {e}");
    }
    if let Err(e) = window.show() {
        log::warn!("failed to show restored popup: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::settings::PopupWindowBoundsMode::{Fixed, Restore};

    const モニター100: (MonitorRect, f64) = ((0.0, 0.0, 1920.0, 1080.0), 1.0);
    const モニター150: (MonitorRect, f64) = ((1920.0, 0.0, 2560.0, 1440.0), 1.5);

    #[test]
    fn ネイティブ描画では記憶したサイズだけで開く() {
        let size = |width, height| Some(ContentSize { width, height });
        let opened = |mode, saved, scale| {
            restore_native_size(mode, saved, scale).map(|b| (b.width, b.height))
        };
        assert_eq!(opened(Restore, size(800.0, 600.0), 1.0), Some((800, 600)));
        // 記憶は論理 px なので、表示倍率の違う画面でも見た目の大きさが変わらない
        assert_eq!(opened(Restore, size(800.0, 600.0), 2.0), Some((1600, 1200)));
        assert_eq!(opened(Restore, size(10.0, 10.0), 1.0), Some((400, 300)));
        assert_eq!(opened(Restore, None, 1.0), None);
        assert_eq!(opened(Fixed, size(800.0, 600.0), 1.0), None);
    }

    fn 記憶(x: i32, y: i32, width: u32, height: u32) -> PopupWindowBounds {
        PopupWindowBounds {
            x,
            y,
            width,
            height,
        }
    }

    // ---- 開くときの位置とサイズの決定 ----

    #[test]
    fn 従来どおりのときは記憶があっても従来の経路で開く() {
        let saved = Some(記憶(300, 200, 1000, 700));
        assert_eq!(restore_bounds(Fixed, saved, &[モニター100]), None);
    }

    #[test]
    fn 復元が選ばれていて記憶があると記憶した位置とサイズで開く() {
        let saved = Some(記憶(300, 200, 1000, 700));
        assert_eq!(restore_bounds(Restore, saved, &[モニター100]), saved);
    }

    #[test]
    fn 復元が選ばれていても記憶が無いときは従来の経路で開く() {
        assert_eq!(restore_bounds(Restore, None, &[モニター100]), None);
    }

    #[test]
    fn 記憶した位置がどのモニターにも見えないときは従来の経路で開く() {
        let saved = Some(記憶(-5000, 200, 1000, 700));
        assert_eq!(restore_bounds(Restore, saved, &[モニター100]), None);
        // モニターを取得できない場合も従来の経路
        let saved = Some(記憶(300, 200, 1000, 700));
        assert_eq!(restore_bounds(Restore, saved, &[]), None);
    }

    #[test]
    fn 記憶した位置が見える範囲の境界では復元する() {
        // 画面左端から 99px はみ出していても 100px 未満の重なりでなければ見える（画面外判定は左上から 100px）
        let saved = Some(記憶(-99, 0, 1000, 700));
        assert_eq!(restore_bounds(Restore, saved, &[モニター100]), saved);
        let saved = Some(記憶(-100, 0, 1000, 700));
        assert_eq!(restore_bounds(Restore, saved, &[モニター100]), None);
    }

    #[test]
    fn 記憶したサイズが下限より小さいときは下限まで広げて開く() {
        let saved = Some(記憶(300, 200, 200, 100));
        assert_eq!(
            restore_bounds(Restore, saved, &[モニター100]),
            Some(記憶(300, 200, 400, 300))
        );
    }

    #[test]
    fn 表示倍率150パーセントのモニターでは下限を倍率で換算して広げる() {
        let saved = Some(記憶(2000, 100, 1000, 100));
        assert_eq!(
            restore_bounds(Restore, saved, &[モニター100, モニター150]),
            Some(記憶(2000, 100, 1000, 450))
        );
        let saved = Some(記憶(2000, 100, 100, 1000));
        assert_eq!(
            restore_bounds(Restore, saved, &[モニター100, モニター150]),
            Some(記憶(2000, 100, 600, 1000))
        );
    }

    #[test]
    fn 下限の換算は浮動小数の誤差で余分に切り上がらない() {
        assert_eq!(min_inner_size(1.1), (440, 330));
        assert_eq!(min_inner_size(1.0), (400, 300));
        assert_eq!(min_inner_size(1.25), (500, 375));
        assert_eq!(min_inner_size(2.0), (800, 600));
    }

    #[test]
    fn 左上を含まなくても重なるモニターの倍率を使う() {
        // x = -50 はどのモニターにも含まれないが、モニターの左端と重なっているので、そのモニターの倍率を使う
        let saved = Some(記憶(-50, 0, 100, 100));
        let monitors = [((0.0, 0.0, 1920.0, 1080.0), 2.0)];
        assert_eq!(
            restore_bounds(Restore, saved, &monitors),
            Some(記憶(-50, 0, 800, 600))
        );
    }

    #[test]
    fn 記憶した位置とサイズの値が壊れているときは読み取れず従来の経路になる() {
        use serde_json::json;
        assert_eq!(parse_saved(None), None);
        assert_eq!(parse_saved(Some(&json!(null))), None);
        assert_eq!(parse_saved(Some(&json!("壊れた値"))), None);
        assert_eq!(parse_saved(Some(&json!({}))), None);
        assert_eq!(
            parse_saved(Some(
                &json!({"x": "a", "y": 0, "width": 800, "height": 600})
            )),
            None
        );
        assert_eq!(
            parse_saved(Some(&json!({"x": 0, "y": 0, "width": -1, "height": 600}))),
            None
        );
        assert_eq!(
            parse_saved(Some(&json!({"x": 0, "y": 0, "width": 0, "height": 600}))),
            None
        );
        assert_eq!(
            parse_saved(Some(&json!({"x": 0, "y": 0, "width": 800, "height": 0}))),
            None
        );
        assert_eq!(
            parse_saved(Some(
                &json!({"x": 1.5, "y": 0, "width": 800, "height": 600})
            )),
            None
        );
    }

    #[test]
    fn 正しい値は読み取れ負の位置も扱える() {
        use serde_json::json;
        assert_eq!(
            parse_saved(Some(
                &json!({"x": -1200, "y": 30, "width": 800, "height": 600})
            )),
            Some(記憶(-1200, 30, 800, 600))
        );
    }

    #[test]
    fn 記憶値は往復しても変わらない() {
        let b = 記憶(-10, 20, 1000, 700);
        let v = serde_json::to_value(b).unwrap();
        assert_eq!(parse_saved(Some(&v)), Some(b));
    }

    // ---- 記憶 ----

    #[test]
    fn 復元が選ばれているときポップアップを閉じると位置とサイズを記憶する() {
        assert_eq!(
            bounds_to_record((300, 200), (1000, 700), false, false, false),
            Some(記憶(300, 200, 1000, 700))
        );
        assert!(should_record(Restore, false));
    }

    #[test]
    fn 従来どおりのときはポップアップを閉じても記憶しない() {
        assert!(!should_record(Fixed, false));
    }

    #[test]
    fn 従来どおりで開いたポップアップも閉じる時点で復元なら記憶する() {
        // 記憶の可否は閉じる時点のモードだけで決まる（開いた経路には依存しない）
        assert!(should_record(Restore, false));
        // 閉じる時点で従来どおりに変わっていれば記憶しない
        assert!(!should_record(Fixed, false));
    }

    #[test]
    fn 最小化中のポップアップを閉じても記憶を更新しない() {
        assert_eq!(
            bounds_to_record((300, 200), (1000, 700), true, false, false),
            None
        );
    }

    #[test]
    fn 最大化中のポップアップを閉じても記憶を更新しない() {
        assert_eq!(
            bounds_to_record((300, 200), (1000, 700), false, true, false),
            None
        );
    }

    #[test]
    fn 全画面のポップアップを閉じても記憶を更新しない() {
        assert_eq!(
            bounds_to_record((300, 200), (1000, 700), false, false, true),
            None
        );
    }

    #[test]
    fn アプリ終了時は最後にフォーカスしたポップアップを記憶する() {
        assert_eq!(
            popup_to_record_on_exit(Some("popup-b"), &["popup-a", "popup-b"]),
            Some("popup-b".to_string())
        );
    }

    #[test]
    fn アプリ終了時にフォーカスしたポップアップが既に閉じていれば開いているいずれか1つを記憶する() {
        assert_eq!(
            popup_to_record_on_exit(Some("popup-z"), &["popup-b", "popup-a"]),
            Some("popup-a".to_string())
        );
        assert_eq!(
            popup_to_record_on_exit(None, &["popup-b", "popup-a"]),
            Some("popup-a".to_string())
        );
    }

    #[test]
    fn アプリ終了時にポップアップが1つも開いていなければ記憶しない() {
        assert_eq!(popup_to_record_on_exit(Some("popup-a"), &[]), None);
        assert_eq!(popup_to_record_on_exit(None, &[]), None);
    }

    #[test]
    fn アプリ終了時は個々のポップアップが閉じるときに重ねて記憶しない() {
        assert!(!should_record(Restore, true));
        assert!(!should_record(Fixed, true));
    }

    #[test]
    fn アプリ終了時に選んだポップアップが最大化中なら他で代用せず記憶しない() {
        // 選ぶのは 1 つだけで、その 1 つに bounds_to_record を適用した結果が None なら何も書かない
        let chosen = popup_to_record_on_exit(Some("popup-b"), &["popup-a", "popup-b"]);
        assert_eq!(chosen.as_deref(), Some("popup-b"));
        assert_eq!(
            bounds_to_record((0, 0), (1000, 700), false, true, false),
            None
        );
        let code = 本番コード();
        let body = 関数本体(&code, "pub(crate) fn record_on_main_exit(");
        assert_eq!(
            body.matches("record_current(").count(),
            1,
            "終了時の記憶が 1 回だけになっていない"
        );
        assert!(
            body.contains("popup_to_record_on_exit("),
            "記憶対象の選定が純粋関数を経由していない"
        );
    }

    // ---- ソース上の契約 ----

    fn 本番コード() -> String {
        include_str!("popup_bounds.rs")
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("split は必ず1要素以上を返す")
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn 復元のモニター一覧はメインウィンドウをwindowとして引く() {
        // メインは子 WebView を載せる Window で、get_webview_window では取れず
        // モニター一覧が空になる（空だと黙って従来の位置で開いてしまう。実機で確認済み）
        let code = 本番コード();
        let body = 関数本体(&code, "fn restored_bounds_for_open(");
        assert!(
            body.contains("get_window(labels::MAIN)"),
            "メインウィンドウは get_window で引く"
        );
        assert!(
            !body.contains("get_webview_window(labels::MAIN)"),
            "get_webview_window ではメインを取れない"
        );
    }

    fn 関数本体<'a>(code: &'a str, signature: &str) -> &'a str {
        let start = code
            .find(signature)
            .unwrap_or_else(|| panic!("{signature} が見つからない"));
        let rest = &code[start..];
        let end = rest.find("\n}\n").unwrap_or(rest.len());
        &rest[..end]
    }

    #[test]
    fn アプリ終了時は記憶する前に終了中フラグを立てる() {
        let code = 本番コード();
        let body = 関数本体(&code, "pub(crate) fn record_on_main_exit(");
        let flag = body
            .find("popup_bounds_exiting.store(true")
            .expect("終了中フラグを立てていない");
        let write = body.find("record_current(").expect("記憶の書き込みが無い");
        assert!(flag < write);
    }

    #[test]
    fn 閉じる時点の設定を読んでから記憶の要否を決める() {
        let code = 本番コード();
        let body = 関数本体(&code, "pub(crate) fn record(");
        let load = body
            .find("load_popup_window_bounds_mode(")
            .expect("閉じる時点で設定を読んでいない");
        let decide = body
            .find("should_record(")
            .expect("記憶の要否が純粋関数を経由していない");
        let write = body.find("record_current(").expect("記憶の書き込みが無い");
        // `should_record(load_popup_window_bounds_mode(app), exiting)` の形で、閉じる時点の設定を直接渡す
        assert!(decide < load && load < write);
    }

    #[test]
    fn ネイティブ描画では位置を含む従来の記憶を書かない() {
        let code = 本番コード();
        let body = 関数本体(&code, "fn record_current(");
        let native = body
            .find("native_size::record(window, SizeKey::Popup);\n        return;")
            .expect("ネイティブ描画のサイズだけを記憶して終わっていない");
        assert!(body.find("is_native()").unwrap() < native);
        assert!(native < body.find("write_bounds(").unwrap());
        assert_eq!(
            code.matches("write_bounds(").count(),
            2,
            "定義と record_current 以外から従来の記憶を書いている"
        );
    }

    #[test]
    fn 記憶は専用キーだけを書きapp_settingsに触れない() {
        let code = 本番コード();
        assert_eq!(code.matches("store.set(").count(), 1);
        assert!(code.contains("store.set(STORE_KEY,"));
        for forbidden in [
            "store.delete(",
            "APP_SETTINGS_KEY",
            "store.save(",
            ".clear(",
        ] {
            assert!(!code.contains(forbidden), "{forbidden} を使っている");
        }
        assert!(
            code.contains("save_store_atomically(app, &store)"),
            "アトミック保存を経由していない"
        );
        assert_eq!(STORE_KEY, "popupWindowBounds");
        assert_ne!(STORE_KEY, crate::commands::settings_file::APP_SETTINGS_KEY);
    }

    fn 書き換えられるキー一覧(source: &str) -> Vec<String> {
        let mut keys = Vec::new();
        for call in ["store.set(", "store.delete("] {
            for part in source.split(call).skip(1) {
                let rest = part.trim_start();
                let key = if rest.starts_with("APP_SETTINGS_KEY") {
                    crate::commands::settings_file::APP_SETTINGS_KEY
                } else {
                    rest.strip_prefix('"')
                        .and_then(|r| r.split('"').next())
                        .unwrap_or("<非リテラル>")
                };
                keys.push(key.to_string());
            }
        }
        keys
    }

    fn 本番コードのみ(source: &str) -> &str {
        source
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("split は必ず1要素以上を返す")
    }

    #[test]
    fn 設定を保存しても記憶した位置とサイズは消えない() {
        // save_settings は appSettings キーだけを書き換える。ストアは全エントリを書き出すため、
        // 触れなければ記憶値のキーは残る。
        let keys =
            書き換えられるキー一覧(本番コードのみ(include_str!("../settings.rs")));
        assert!(!keys.is_empty());
        assert!(
            keys.iter()
                .all(|k| k == crate::commands::settings_file::APP_SETTINGS_KEY),
            "{keys:?}"
        );
    }

    #[test]
    fn 従来どおりに戻しても記憶した位置とサイズは消えない() {
        // モード変更（設定の保存）で記憶のキーを消すコードが無いこと。
        // 記憶のキーを書き換えるのはこのモジュールの 1 箇所だけで、削除は存在しない。
        let sources = [
            本番コードのみ(include_str!("../settings.rs")),
            本番コードのみ(include_str!("../backup/mod.rs")),
            本番コードのみ(include_str!("../settings_store.rs")),
        ];
        for source in sources {
            assert!(
                !source.contains("\"popupWindowBounds\""),
                "記憶のキーに触れている"
            );
            assert!(!source.contains("popup_bounds::STORE_KEY"));
        }
        assert!(!本番コード().contains("store.delete("));
    }

    #[test]
    fn 位置とサイズを記憶しても他の設定とメインウィンドウの位置は変わらない() {
        // 書き換えるキーは記憶のキーだけ（appSettings の windowBounds には触れない）
        let keys = 書き換えられるキー一覧(&本番コード());
        assert_eq!(keys, vec!["<非リテラル>".to_string()]);
        assert!(本番コード().contains("store.set(STORE_KEY,"));
        assert!(!本番コード().contains("windowBounds"));
        assert!(!本番コード().contains("save_window_bounds"));
    }

    #[test]
    fn アカウント切替で旧ポップアップを閉じるときも記憶される経路を通る() {
        // 切替は旧ウィンドウを close()（CloseRequested が発火する）で閉じる。destroy() だと記憶されない。
        let code = include_str!("popup.rs")
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("split は必ず1要素以上を返す");
        let body = 関数本体(code, "async fn close_popup_capturing_bounds(");
        assert!(body.contains("window.close()"));
        assert!(!body.contains("destroy()"));
    }

    /// `popup.rs` の本番コード（テストモジュールより前）。
    fn ポップアップの本番コード() -> &'static str {
        include_str!("popup.rs")
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("split は必ず1要素以上を返す")
    }

    #[test]
    fn アカウント切替では枠を含まない大きさと外側の左上の位置を引き継ぐ() {
        // 外側サイズを控えると、新しいウィンドウの内側サイズになり、切替のたびに枠の分だけ大きくなる
        let body = 関数本体(
            ポップアップの本番コード(),
            "async fn close_popup_capturing_bounds(",
        );
        assert!(body.contains("inner_size()"), "内側サイズを控えていない");
        assert!(!body.contains("outer_size()"), "外側サイズを控えている");
        // Wayland では内側サイズにも枠と影が含まれる
        let native = body
            .split_once("display_mode::is_native() {")
            .and_then(|(_, rest)| rest.split_once("} else {"))
            .expect("ネイティブ描画の分岐が無い")
            .0;
        assert!(native.contains("native_size::content_size("));
        assert!(
            body.contains("outer_position()"),
            "外側の左上の位置を控えていない"
        );
    }

    #[test]
    fn アカウント切替で引き継いだ位置と大きさは表示倍率で換算せずに適用される() {
        // メインと倍率の違うモニターでずれないよう、非表示で作ってから物理 px で適用する
        let code = ポップアップの本番コード();
        let body = 関数本体(code, "fn build_switched_popup(");
        assert!(body.contains("visible(false)"));
        assert!(body.contains("popup_bounds::apply_restored("));
        for body in [
            body,
            関数本体(code, "async fn switch_popup_session_window("),
        ] {
            assert!(!body.contains("scale_factor("), "表示倍率で換算している");
        }
    }

    #[test]
    fn アカウント切替で位置と大きさを取得できないときは既定の大きさで開く() {
        let body = 関数本体(ポップアップの本番コード(), "fn build_switched_popup(");
        assert!(body.contains("DEFAULT_POPUP_INNER_SIZE"));
    }

    // ---- 記憶値の永続化の往復（ストアのマップ上） ----

    #[test]
    fn 記憶値は他のキーを変えずに設定ファイルのマップへ入る() {
        let mut map = serde_json::Map::new();
        map.insert(
            "appSettings".to_string(),
            serde_json::json!({"globalSettings": {"windowBounds": {"x": 1}}}),
        );
        let before = map.clone();
        map.insert(
            STORE_KEY.to_string(),
            serde_json::to_value(記憶(300, 200, 1000, 700)).unwrap(),
        );
        for (k, v) in &before {
            assert_eq!(map.get(k), Some(v));
        }
        assert_eq!(
            parse_saved(map.get(STORE_KEY)),
            Some(記憶(300, 200, 1000, 700))
        );
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn 復元結果は下限以上かつ位置は入力のまま(
                x in 0i32..1800,
                y in 0i32..1000,
                width in 1u32..6000,
                height in 1u32..4000,
                scale in prop::sample::select(vec![1.0f64, 1.25, 1.5, 1.75, 2.0, 2.25, 3.0]),
            ) {
                let saved = 記憶(x, y, width, height);
                let monitors = [((0.0, 0.0, 1920.0, 1080.0), scale)];
                let result = restore_bounds(Restore, Some(saved), &monitors)
                    .expect("モニター内の位置なら復元される");
                let (min_w, min_h) = min_inner_size(scale);
                prop_assert!(result.width >= min_w);
                prop_assert!(result.height >= min_h);
                prop_assert!(result.width >= width);
                prop_assert!(result.height >= height);
                prop_assert_eq!((result.x, result.y), (x, y));
                prop_assert_eq!(min_w, (400.0 * scale).ceil() as u32);
                prop_assert_eq!(min_h, (300.0 * scale).ceil() as u32);
            }

            #[test]
            fn 従来どおりなら常に復元しない(
                x in -5000i32..5000,
                y in -5000i32..5000,
                width in 0u32..6000,
                height in 0u32..4000,
            ) {
                let saved = Some(記憶(x, y, width, height));
                prop_assert_eq!(restore_bounds(Fixed, saved, &[モニター100]), None);
            }

            #[test]
            fn 任意のjsonでもパニックしない(s in ".{0,40}", n in any::<i64>()) {
                let _ = parse_saved(Some(&serde_json::json!(s)));
                let _ = parse_saved(Some(&serde_json::json!(n)));
                let _ = parse_saved(Some(&serde_json::json!({"x": n, "y": n, "width": n, "height": n})));
            }
        }
    }
}
