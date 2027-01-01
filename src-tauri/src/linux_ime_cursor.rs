//! 埋め込んだカラムで、日本語入力の変換候補がカーソルから離れて出るのを直す（ネイティブ描画のみ）。
//!
//! WebKitGTK は変換候補の基準にするカーソルの位置へ、WebView がウィンドウの中で置かれている
//! 位置を足してから GTK の入力メソッドへ渡す。Wayland の入力メソッド（GTK3 の im-wayland）も
//! 同じ位置を足すため、カラムの位置の分だけ二重にずれる。WebView が左上に無いときだけ起きる。
//!
//! 入力メソッドの文脈は WebKit の内部の型で、差し込める公開の口が無いため、そのクラスの
//! `notify_cursor_area` を一度だけ差し替え、登録した WebView の位置を引いてから元の処理を呼ぶ。

use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::c_int;
use std::sync::OnceLock;

use gtk::glib::{self, translate::ToGlibPtr};
use gtk::prelude::*;
use webkit2gtk::ffi::{WebKitInputMethodContext, WebKitInputMethodContextClass};
use webkit2gtk::{WebView, WebViewExt};

type NotifyCursorArea =
    unsafe extern "C" fn(*mut WebKitInputMethodContext, c_int, c_int, c_int, c_int);

static ORIGINAL: OnceLock<NotifyCursorArea> = OnceLock::new();

thread_local! {
    /// 入力メソッドの文脈のアドレスと、その WebView。GTK の main スレッドからだけ触る。
    static WEBVIEWS: RefCell<HashMap<usize, glib::WeakRef<WebView>>> = RefCell::default();
}

/// 二重に足された WebView の位置を 1 回分引く純粋関数。
fn corrected(cursor: (c_int, c_int), webview: (c_int, c_int)) -> (c_int, c_int) {
    (cursor.0 - webview.0, cursor.1 - webview.1)
}

/// `webview` の変換候補の位置を直す。main スレッドで呼ぶ。
pub(crate) fn correct_candidate_position(webview: &WebView) {
    let Some(context) = webview.input_method_context() else {
        return;
    };
    let pointer: *mut WebKitInputMethodContext = context.to_glib_none().0;
    WEBVIEWS.with_borrow_mut(|webviews| {
        // 作り直したカラムの古い記録を残さない
        webviews.retain(|_, webview| webview.upgrade().is_some());
        webviews.insert(pointer as usize, webview.downgrade());
    });
    if ORIGINAL.get().is_some() {
        return;
    }
    // SAFETY: GObject のインスタンスの先頭はクラスへのポインタで、クラスはプロセスの終了まで残る。
    // `context` は WebKitInputMethodContext の派生型なので、クラスの先頭は
    // WebKitInputMethodContextClass と同じ並びになる。読み書きは main スレッドだけで行う。
    unsafe {
        let class = *pointer.cast::<*mut WebKitInputMethodContextClass>();
        if let Some(original) = (*class).notify_cursor_area {
            let _ = ORIGINAL.set(original);
            (*class).notify_cursor_area = Some(notify_cursor_area);
        }
    }
}

unsafe extern "C" fn notify_cursor_area(
    context: *mut WebKitInputMethodContext,
    x: c_int,
    y: c_int,
    width: c_int,
    height: c_int,
) {
    let Some(original) = ORIGINAL.get() else {
        return;
    };
    let webview = WEBVIEWS
        .with_borrow(|webviews| webviews.get(&(context as usize)).and_then(|w| w.upgrade()));
    let (x, y) = match webview {
        Some(webview) => {
            let allocation = webview.allocation();
            corrected((x, y), (allocation.x(), allocation.y()))
        }
        None => (x, y),
    };
    // SAFETY: 差し替える前に登録されていた関数へ、受け取った文脈をそのまま渡す。
    unsafe { original(context, x, y, width, height) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn カラムの位置が二重に足されたカーソルの位置から1回分を引く() {
        // 左上が (380, 160) のカラムで、ページ内の (123, 44) にカーソルがある
        assert_eq!(corrected((380 + 123, 160 + 44), (380, 160)), (123, 44));
        // 左へはみ出したカラム
        assert_eq!(corrected((-200 + 300, 160 + 44), (-200, 160)), (300, 44));
        // ウィンドウの左上にある WebView は変わらない
        assert_eq!(corrected((123, 44), (0, 0)), (123, 44));
    }
}
