//! 利用者がアプリをもう一度起動したときに、既存のウィンドウを前面に出す（Linux）。
//!
//! tao の `set_focus` は使えない。
//! - 時刻 0 で `present_with_time` を呼ぶため、GTK3 が X11 では「このアプリの最後の操作時刻」に
//!   置き換える。別のウィンドウの操作より古いので、GNOME はフォーカス奪取とみなして拒否し、
//!   「注意を求めている」印を付けるだけになる。
//! - 最小化中は何もしない。`unminimize` は非同期なので、直後に呼んでも最小化中と判定される。
//!
//! 2 つ目の起動は利用者の操作なので、その通知を受けた時点の X サーバーの時刻を使う。

use gtk::prelude::*;

/// GTK が「今の時刻」と解釈する値。
const CURRENT_TIME: u32 = 0;

/// 最小化を解いて前面に出す。GTK はメインスレッドでしか触れないため、処理はそこで行う。
pub(crate) fn present_for_user_launch(window: &tauri::Window) -> tauri::Result<()> {
    let target = window.clone();
    window.run_on_main_thread(move || match target.gtk_window() {
        Ok(gtk_window) => present(&gtk_window),
        Err(e) => log::warn!("failed to get the GTK window to present: {e}"),
    })
}

fn present(gtk_window: &gtk::ApplicationWindow) {
    // 起動処理の途中などで非表示のウィンドウを、ここで表示させない（tao の `set_focus` と同じ）
    if !gtk_window.get_visible() {
        return;
    }
    gtk_window.deiconify();
    gtk_window.present_with_time(launch_time(gtk_window));
}

/// X サーバーの現在時刻。X11 でなければ GTK に任せる。
fn launch_time(gtk_window: &gtk::ApplicationWindow) -> u32 {
    gtk_window
        .window()
        .and_then(|gdk_window| gdk_window.downcast::<gdkx11::X11Window>().ok())
        .map_or(CURRENT_TIME, |x11| gdkx11::x11_get_server_time(&x11))
}
