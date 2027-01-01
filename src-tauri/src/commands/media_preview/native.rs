//! ネイティブ描画（Wayland）での拡大表示。独立したウィンドウは位置を決められず、カーソルの画面上の
//! 位置も読めないため、カラムと同じ容器（メインウィンドウの `GtkFixed`）の中に置く。
//!
//! Tauri の子 WebView にはしない。親がメインウィンドウになり、親のラベルの一致で
//! メイン UI 用の IPC 権限がこのページに付くため。
//!
//! 座標は物理ピクセルで、原点はメイン UI の左上。
//! GTK の部品は main スレッドだけで触る。公開する関数は main スレッドの応答を待つため、
//! main スレッドから呼ばないこと。

use std::cell::RefCell;
use std::sync::mpsc;

use gtk::glib::WeakRef;
use gtk::prelude::*;
use tauri::{AppHandle, Manager, Url};
use webkit2gtk::{
    AutoplayPolicy, DownloadExt, NavigationPolicyDecision, NavigationPolicyDecisionExt,
    PermissionRequestExt, PolicyDecision, PolicyDecisionExt, PolicyDecisionType,
    ResponsePolicyDecision, ResponsePolicyDecisionExt, SecurityManagerExt, SettingsExt,
    URIRequestExt, URISchemeRequest, URISchemeRequestExt, URISchemeResponse, URISchemeResponseExt,
    WebContext, WebContextExt, WebView, WebViewExt, WebsitePolicies,
};

use super::layout::Rect;
use super::observation::{ShowView, TickView};
use super::page;
use super::source_area::SourceArea;
use super::window::{to_logical_pixels, PixelRect};
use crate::ipc_constants::labels;

thread_local! {
    /// 部品は親の容器が持つ。メインウィンドウと一緒に破棄されるよう、ここでは弱参照にする。
    static PREVIEW: RefCell<Option<WeakRef<WebView>>> = const { RefCell::new(None) };
}

/// ページ全体を描き直させる。見た目は変えない。
const REPAINT_SCRIPT: &str = "(()=>{const s=document.documentElement.style;s.transform='translateZ(0)';requestAnimationFrame(()=>{s.transform=''})})()";

/// どこにも乗っていないカーソルの位置。どの矩形にも含まれない。
const OUTSIDE: (f64, f64) = (f64::NEG_INFINITY, f64::NEG_INFINITY);

/// ウィンドウの中の観測。
#[derive(Debug, Clone, Copy, PartialEq)]
struct View {
    /// メイン UI の範囲
    content: Rect,
    scale: f64,
    /// カーソルの位置と要求元の範囲。カーソルの下の部品が要求元だと確かめられた場合だけ持つ
    target: Option<((f64, f64), SourceArea)>,
}

impl View {
    /// `content` はメイン UI の大きさ、`frame` は要求元の範囲、`cursor` は要求元の左上からの
    /// カーソルの位置（どれも論理ピクセル）。
    fn new(content: (f64, f64), scale: f64, frame: Rect, cursor: Option<(f64, f64)>) -> Self {
        let content = Rect::new(0.0, 0.0, content.0 * scale, content.1 * scale);
        let frame = Rect::new(
            frame.x * scale,
            frame.y * scale,
            frame.width * scale,
            frame.height * scale,
        );
        let target = cursor.and_then(|(x, y)| {
            let area = SourceArea::of_child(content, frame)?;
            Some(((frame.x + x * scale, frame.y + y * scale), area))
        });
        Self {
            content,
            scale,
            target,
        }
    }

    fn for_show(self) -> Result<ShowView, String> {
        let (cursor, source_area) = self
            .target
            .ok_or("the cursor is not on the source webview")?;
        Ok(ShowView {
            cursor,
            work_area: self.content,
            scale: self.scale,
            source_area: Some(source_area),
            content: Some(self.content),
        })
    }
}

/// 監視の結果。確かめられない場合も「カーソルが外にある」として数え、閉じられるようにする。
fn tick_view(view: Option<View>) -> TickView {
    let target = view.and_then(|view| view.target);
    TickView {
        cursor: Some(target.map_or(OUTSIDE, |(cursor, _)| cursor)),
        source_area: target.map(|(_, area)| area),
        content: view.map(|view| view.content),
    }
}

/// 表示を要求された時点の観測。カーソルが要求元の上に無ければ Err。
pub(super) fn observe_for_show(app: &AppHandle, source: &str) -> Result<ShowView, String> {
    observe(app, source)?.for_show()
}

/// 表示中の監視の観測。
pub(super) fn observe_for_tick(app: &AppHandle, source: &str) -> TickView {
    tick_view(observe(app, source).ok())
}

fn observe(app: &AppHandle, source: &str) -> Result<View, String> {
    with_webview(app, source, observe_on_main)
}

fn observe_on_main(source: &WebView) -> Result<View, String> {
    let container = container_of(source)?;
    // メイン UI はウィンドウと同時に作られるため、常に最初の子になる
    let main = container
        .children()
        .into_iter()
        .next()
        .ok_or("the main UI is not in the container")?;
    let (x, y) = source
        .translate_coordinates(&main, 0, 0)
        .ok_or("the source webview is not placed")?;
    Ok(View::new(
        (
            main.allocated_width().into(),
            main.allocated_height().into(),
        ),
        source.scale_factor().into(),
        Rect::new(
            x.into(),
            y.into(),
            source.allocated_width().into(),
            source.allocated_height().into(),
        ),
        cursor_on(source),
    ))
}

/// カーソルが `source` の上にあれば、その左上からの位置を返す。
/// `gdk_window_get_device_position` はウィンドウの外へ出た後も直前の座標を返すため、
/// 座標ではなくカーソルの下にある部品で判定する。
fn cursor_on(source: &WebView) -> Option<(f64, f64)> {
    let pointer = source.display().default_seat()?.pointer()?;
    let source = source.window()?;
    let (hit, x, y) = pointer.window_at_position_double();
    offset_in(hit?, (x, y), &source, |window, (x, y)| {
        Some((window.parent()?, window.coords_to_parent(x, y)))
    })
}

/// `hit` が `source` 自身かその子孫なら、`hit` の中の位置を `source` の中の位置に直す。
/// `to_parent` は部品とその中の位置を受け取り、親と親の中の位置を返す。
fn offset_in<W: PartialEq>(
    hit: W,
    offset: (f64, f64),
    source: &W,
    to_parent: impl Fn(&W, (f64, f64)) -> Option<(W, (f64, f64))>,
) -> Option<(f64, f64)> {
    let (mut window, mut offset) = (hit, offset);
    while window != *source {
        (window, offset) = to_parent(&window, offset)?;
    }
    Some(offset)
}

/// 作成済みの拡大表示。
pub(super) struct Preview {
    app: AppHandle,
}

/// 作成済みの拡大表示を返す。
pub(super) fn find(app: &AppHandle) -> Option<Preview> {
    on_main(app, || Ok(current().is_some()))
        .unwrap_or(false)
        .then(|| Preview { app: app.clone() })
}

/// 拡大表示を非表示のまま作る。`on_title` にはページのタイトルの変化が渡り、
/// `on_gone` はページのプロセスが異常終了したときに呼ばれる。
pub(super) fn create(
    app: &AppHandle,
    on_title: impl Fn(String) + Send + 'static,
    on_gone: impl Fn() + Send + 'static,
) -> Result<Preview, String> {
    with_webview(app, labels::MAIN, move |main| {
        create_on_main(main, on_title, on_gone)
    })?;
    Ok(Preview { app: app.clone() })
}

impl Preview {
    pub(super) fn eval(&self, script: &str) -> Result<(), String> {
        let script = script.to_string();
        on_main(&self.app, move || {
            let webview = current().ok_or("the preview does not exist")?;
            run_script(&webview, &script);
            Ok(())
        })
    }

    /// 指定の矩形に、全カラムの手前で表示する。表示中なら移動する。
    /// 失敗したら破棄する（カラムの操作を塞いだまま残さず、次の表示で作り直すため）。
    pub(super) fn show_at(&self, rect: Rect, scale: f64) -> Result<(), String> {
        let pixels = to_logical_pixels(rect, scale);
        on_main(&self.app, move || {
            let webview = current().ok_or("the preview does not exist")?;
            discard_on_error(&webview, show_on_top(&webview, pixels))
        })
    }

    /// 表示中に追加・復帰したカラムに覆われていれば、手前へ戻す。
    pub(super) fn keep_on_top(&self) -> Result<(), String> {
        on_main(&self.app, || {
            let Some(webview) = current().filter(WidgetExt::get_visible) else {
                return Ok(());
            };
            // 付け直すたびに描き直しになるため、覆われているときだけ行う
            if !is_covered(&webview) {
                return Ok(());
            }
            let place = webview.allocation();
            attach_last(&container_of(&webview)?, &webview, place.x(), place.y());
            // 付け直すと前に描いた内容が失われ、画像のように動きの無いページは真っ暗なままになる
            run_script(&webview, REPAINT_SCRIPT);
            discard_on_error(&webview, pass_input_through(&webview))
        })
    }

    pub(super) fn hide(&self) -> Result<(), String> {
        on_main(&self.app, || {
            if let Some(webview) = current() {
                webview.hide();
            }
            Ok(())
        })
    }

    pub(super) fn destroy(&self) -> Result<(), String> {
        on_main(&self.app, || {
            destroy_on_main();
            Ok(())
        })
    }
}

/// main スレッドで実行して結果を受け取る。実行されずに捨てられたら Err。
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(task());
    })
    .map_err(|e| e.to_string())?;
    receiver.recv().map_err(|e| e.to_string())?
}

/// ラベルの WebView の部品を、main スレッドで `task` に渡して結果を受け取る。
fn with_webview<T: Send + 'static>(
    app: &AppHandle,
    label: &str,
    task: impl FnOnce(&WebView) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let webview = app.get_webview(label).ok_or("webview not found")?;
    let (sender, receiver) = mpsc::channel();
    webview
        .with_webview(move |platform_webview| {
            let _ = sender.send(task(&platform_webview.inner()));
        })
        .map_err(|e| e.to_string())?;
    receiver.recv().map_err(|e| e.to_string())?
}

fn current() -> Option<WebView> {
    PREVIEW
        .with_borrow(|preview| preview.as_ref().and_then(WeakRef::upgrade))
        // 親と一緒に破棄された後も、ほかに参照が残っていると取れてしまう
        .filter(|webview| webview.parent().is_some())
}

fn container_of(webview: &WebView) -> Result<gtk::Fixed, String> {
    webview
        .parent()
        .and_then(|parent| parent.downcast().ok())
        .ok_or_else(|| "the webview is not in the webview container".to_string())
}

fn create_on_main(
    main: &WebView,
    on_title: impl Fn(String) + 'static,
    on_gone: impl Fn() + 'static,
) -> Result<(), String> {
    let container = container_of(main)?;
    // 閲覧したメディアのキャッシュを残さず、アカウントの Cookie も持たない
    let context = WebContext::new_ephemeral();
    context
        .security_manager()
        .ok_or("the security manager is not available")?
        .register_uri_scheme_as_secure(page::SCHEME);
    context.register_uri_scheme(page::SCHEME, serve_page);
    context.connect_download_started(|_, download| download.cancel());

    let policies = WebsitePolicies::builder()
        .autoplay(AutoplayPolicy::Allow)
        .build();
    let webview = WebView::builder()
        .web_context(&context)
        .website_policies(&policies)
        .build();
    if let Some(settings) = WebViewExt::settings(&webview) {
        // ほかの WebView と同じく、リリースビルドもインスペクタで調べられるようにする
        settings.set_enable_developer_extras(true);
    }
    restrict(&webview);
    webview.connect_title_notify(move |webview| {
        on_title(webview.title().map_or_else(String::new, String::from));
    });
    webview.connect_web_process_terminated(move |_, reason| {
        log::warn!("[media-preview] the web process terminated: {reason:?}");
        on_gone();
    });
    webview.set_can_focus(false);
    webview.set_focus_on_click(false);
    // tao はウィンドウの表示に show_all を使う。隠している部品が現れて操作を塞がないようにする
    webview.set_no_show_all(true);
    container.put(&webview, 0, 0);
    webview.load_uri(page::PAGE_URL);
    PREVIEW.set(Some(webview.downgrade()));
    Ok(())
}

/// 拡大ページ以外への移動・新しい窓・権限の要求を拒否する。
fn restrict(webview: &WebView) {
    webview.connect_decide_policy(|_, decision, kind| {
        if is_allowed(kind, requested_uri(decision).as_deref()) {
            decision.use_();
        } else {
            decision.ignore();
        }
        true
    });
    webview.connect_create(|_, _| None);
    webview.connect_permission_request(|_, request| {
        request.deny();
        true
    });
}

/// 独自プロトコルに応える。ヘッダを渡さないと CSP と Referrer-Policy が効かない。
fn serve_page(request: &URISchemeRequest) {
    let path = request.path().unwrap_or_default();
    // この WebContext を使うのは拡大表示だけ
    let response = page::respond(labels::MEDIA_PREVIEW, &path);
    let headers = soup::MessageHeaders::new(soup::MessageHeadersType::Response);
    for (name, value) in response.headers() {
        headers.append(name.as_str(), value.to_str().unwrap_or_default());
    }
    let body = gtk::glib::Bytes::from(response.body());
    let length = i64::try_from(body.len()).unwrap_or(-1);
    let reply = URISchemeResponse::new(&gtk::gio::MemoryInputStream::from_bytes(&body), length);
    reply.set_status(response.status().as_u16().into(), None);
    let content_type = response.headers().get(tauri::http::header::CONTENT_TYPE);
    if let Some(content_type) = content_type.and_then(|value| value.to_str().ok()) {
        reply.set_content_type(content_type);
    }
    reply.set_http_headers(headers);
    request.finish_with_response(&reply);
}

fn requested_uri(decision: &PolicyDecision) -> Option<String> {
    let request = if let Some(navigation) = decision.downcast_ref::<NavigationPolicyDecision>() {
        navigation.navigation_action()?.request()
    } else {
        decision.downcast_ref::<ResponsePolicyDecision>()?.request()
    };
    request?.uri().map(String::from)
}

/// 拡大ページ自身の読み込みだけを許す。新しい窓は開かせない。
fn is_allowed(kind: PolicyDecisionType, uri: Option<&str>) -> bool {
    matches!(
        kind,
        PolicyDecisionType::NavigationAction | PolicyDecisionType::Response
    ) && uri
        .and_then(|uri| uri.parse::<Url>().ok())
        .is_some_and(|url| page::is_preview_page_url(&url))
}

fn show_on_top(webview: &WebView, pixels: PixelRect) -> Result<(), String> {
    let container = container_of(webview)?;
    if !webview.get_visible() || is_covered(webview) {
        attach_last(&container, webview, pixels.x, pixels.y);
    }
    webview.set_size_request(pixels.width, pixels.height);
    container.move_(webview, pixels.x, pixels.y);
    webview.show();
    // 非表示の間に変えた大きさは、表示後にもう一度配置しないと反映されない
    webview.queue_resize();
    // 付け直すと前に描いた内容が失われるため、ページが描き終えていても描き直させる
    run_script(webview, REPAINT_SCRIPT);
    pass_input_through(webview)
}

/// 最後の子へ付け直して、後から足されたカラムより手前に描かせる。描く順番は容器に足した順で決まり、
/// `GdkWindow::raise` では手前に描かれない。
fn attach_last(container: &gtk::Fixed, webview: &WebView, x: i32, y: i32) {
    container.remove(webview);
    container.put(webview, x, y);
}

fn run_script(webview: &WebView, script: &str) {
    webview.evaluate_javascript(script, None, None, None::<&gtk::gio::Cancellable>, |_| {});
}

/// 入力を受ける領域を空にして、マウス操作を下のカラムへ通す。付け直すと失われるため毎回行う。
fn pass_input_through(webview: &WebView) -> Result<(), String> {
    webview
        .window()
        .ok_or("the preview has no window to pass the input through")?
        .input_shape_combine_region(&gtk::cairo::Region::create(), 0, 0);
    Ok(())
}

/// 後から現れたカラムに覆われているか。
fn is_covered(webview: &WebView) -> bool {
    let Some(window) = webview.window() else {
        return false;
    };
    window
        .parent()
        .is_some_and(|parent| !is_front(&window, &parent.children()))
}

/// 表示に失敗した部品は、カラムの操作を塞がないように隠して破棄する。
fn discard_on_error(webview: &WebView, shown: Result<(), String>) -> Result<(), String> {
    if shown.is_err() {
        webview.hide();
        destroy_on_main();
    }
    shown
}

/// `windows` は手前から順に並んだ兄弟。
fn is_front<W: PartialEq>(window: &W, windows: &[W]) -> bool {
    windows.first() == Some(window)
}

fn destroy_on_main() {
    if let Some(webview) = PREVIEW.take().and_then(|preview| preview.upgrade()) {
        // 容器から外すだけでは、応答を待っている処理が参照を持ち続けて残る。
        // SAFETY: main スレッドで呼び、登録も外したため、以後この部品は使わない。
        unsafe { webview.destroy() };
    }
}

#[cfg(test)]
#[path = "native_tests.rs"]
mod tests;
