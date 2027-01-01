//! メディア／リンクポップアップウィンドウの作成・セッション切替・クローズ。
#[cfg(not(target_os = "android"))]
use super::builder::account_webview_window;
#[cfg(not(target_os = "android"))]
use super::parse_url;
use crate::commands::is_all_ascii_digits;
#[cfg_attr(mobile, allow(unused_imports))]
use crate::commands::preview_media::url::is_allowed_image_url;
#[cfg(not(target_os = "android"))]
use crate::commands::settings_store::resolve_account_data_directory;
use crate::commands::settings_store::{
    load_accounts_json, load_media_preview_enabled, load_popup_esc_close_enabled,
};
use crate::ipc_constants::{events, labels};
use crate::state::AppState;
#[cfg(target_os = "android")]
use crate::state::ComposeSession;
use crate::state::WebviewRegistry;
#[cfg(not(target_os = "android"))]
use std::path::PathBuf;
#[cfg(not(target_os = "android"))]
use std::time::Duration;
#[cfg(not(target_os = "android"))]
use tauri::WebviewUrl;
use tauri::{AppHandle, Emitter, Manager};
#[cfg(desktop)]
use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize};

/// hostname が x.com / twitter.com またはそのサブドメインかどうかを判定する（純粋関数）。
fn is_x_hostname(host: &str) -> bool {
    host == "x.com"
        || host.ends_with(".x.com")
        || host == "twitter.com"
        || host.ends_with(".twitter.com")
}

/// 画像・動画ポップアップとアカウント切替の移動先として開ける URL か検証する（純粋関数）。
/// https かつホストが x.com / twitter.com またはそのサブドメインのみ許可する。
pub(super) fn validate_media_popup_url(url: &str) -> Result<(), String> {
    let parsed = url::Url::parse(url).map_err(|e| format!("invalid popup url: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("invalid popup url: only https scheme is allowed".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "invalid popup url: missing host".to_string())?;
    if is_x_hostname(host) {
        Ok(())
    } else {
        Err(format!("invalid popup url: host '{host}' is not allowed"))
    }
}

/// モバイルのメディアポップアップで開ける URL か検証する（純粋関数）。
/// validate_media_popup_url（https + X ホスト）に加え、パスが画像・動画の表示ページ
/// （/<user>/status/<id>/photo|video/<n> または /i/status/<id>[/photo|video/<n>]）であること。
/// image_popup.ts の classifyMediaHref と x_dom.ts の videoPageUrlFor / legacyVideoPageUrlOf が生成する形に合わせる。
#[cfg_attr(not(mobile), allow(dead_code))]
pub(crate) fn validate_media_page_url(url: &str) -> Result<(), String> {
    validate_media_popup_url(url)?;
    let parsed = url::Url::parse(url).map_err(|e| format!("invalid popup url: {e}"))?;
    let segs: Vec<&str> = parsed.path_segments().into_iter().flatten().collect();
    let is_media_page = match segs.as_slice() {
        // /i/status/<id>（ユーザー名なしの短縮形。メディア指定は省略可）
        ["i", "status", id] => is_all_ascii_digits(id),
        // /<user>/status/<id>/photo|video/<n>
        [user, "status", id, kind, n] => {
            !user.is_empty()
                && is_all_ascii_digits(id)
                && matches!(*kind, "photo" | "video")
                && is_all_ascii_digits(n)
        }
        _ => false,
    };
    if is_media_page {
        Ok(())
    } else {
        Err("invalid popup url: not a media page".to_string())
    }
}

/// リンクポップアップで開ける URL か検証する（純粋関数）。
/// スキームが http / https のみ許可する（file: / javascript: / data: / 独自スキーム等を拒否）。
pub(super) fn validate_link_popup_url(url: &str) -> Result<(), String> {
    let parsed = url::Url::parse(url).map_err(|e| format!("invalid popup url: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(()),
        other => Err(format!(
            "invalid popup url: scheme '{other}' is not allowed"
        )),
    }
}

#[cfg(desktop)]
const POPUP_FALLBACK_BOUNDS: (LogicalPosition<f64>, LogicalSize<f64>) = (
    LogicalPosition { x: 50.0, y: 50.0 },
    LogicalSize {
        width: 800.0,
        height: 600.0,
    },
);

#[cfg(desktop)]
const POPUP_PADDING: f64 = 50.0;

/// メインウィンドウの位置・サイズ（物理 px）と表示倍率から、POPUP_PADDING ぶん内側に寄せた
/// ポップアップの位置とサイズ（論理 px）を計算する（純粋関数）。
#[cfg(desktop)]
fn padded_popup_bounds(
    main_position: PhysicalPosition<i32>,
    main_size: PhysicalSize<u32>,
    scale: f64,
) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let position = main_position.to_logical::<f64>(scale);
    let size = main_size.to_logical::<f64>(scale);
    (
        LogicalPosition::new(position.x + POPUP_PADDING, position.y + POPUP_PADDING),
        LogicalSize::new(
            size.width - POPUP_PADDING * 2.0,
            size.height - POPUP_PADDING * 2.0,
        ),
    )
}

/// 別のウィンドウの大きさの基準にする、ウィンドウの大きさ（物理 px）。
/// Wayland では外側の大きさに見えない影まで含まれるため、中身の大きさを使う。
#[cfg(desktop)]
fn window_size(window: &tauri::Window) -> Option<PhysicalSize<u32>> {
    if crate::commands::display_mode::is_native() {
        crate::commands::native_size::content_size(window)
    } else {
        window.outer_size().ok()
    }
}

/// デスクトップ専用: メインウィンドウを基準にパディングを付けたポップアップの
/// 位置とサイズを返す。ウィンドウが取得できない場合はフォールバック値を使う。
#[cfg(desktop)]
fn get_popup_bounds(app: &AppHandle) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let Some(window) = app.get_window(labels::MAIN) else {
        return POPUP_FALLBACK_BOUNDS;
    };
    let (Ok(pos), Some(size)) = (window.outer_position(), window_size(&window)) else {
        return POPUP_FALLBACK_BOUNDS;
    };
    padded_popup_bounds(pos, size, window.scale_factor().unwrap_or(1.0))
}

/// デスクトップ専用: 表示済みのポップアップへ、新しく作る場合と同じ位置とサイズを当てる。
#[cfg(desktop)]
pub(super) fn place_popup(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    restored: Option<super::popup_bounds::PopupWindowBounds>,
) {
    let placed = match restored {
        Some(b) => window
            .set_position(PhysicalPosition::new(b.x, b.y))
            .and_then(|()| window.set_size(PhysicalSize::new(b.width, b.height))),
        None => {
            let (pos, size) = get_popup_bounds(app);
            window
                .set_position(pos)
                .and_then(|()| window.set_size(size))
        }
    };
    if let Err(e) = placed {
        log::warn!("failed to place the popup: {e}");
    }
}

/// デスクトップ専用: ポップアップを作る。復元する位置とサイズがあれば非表示で作って物理 px で適用してから表示し、
/// 無ければ従来どおりメインウィンドウ基準の位置とサイズで作る。
#[cfg(desktop)]
fn build_popup_with_bounds(
    app: &AppHandle,
    builder: tauri::WebviewWindowBuilder<'_, tauri::Wry, AppHandle>,
    restored: Option<super::popup_bounds::PopupWindowBounds>,
) -> Result<(), String> {
    match restored {
        None => {
            let (pos, size) = get_popup_bounds(app);
            builder
                .inner_size(size.width, size.height)
                .position(pos.x, pos.y)
                .build()
                .map_err(|e| e.to_string())?;
        }
        Some(bounds) => {
            let window = builder.visible(false).build().map_err(|e| e.to_string())?;
            super::popup_bounds::apply_restored(&window, bounds);
        }
    }
    Ok(())
}

/// ポップアップを `open` で作り、使うアカウントを記録する。作れなかったときは記録を残さない。
/// ページのスクリプトは生成の途中から動くため、記録は生成より先に行う。
pub(super) fn open_recording_account(
    state: &AppState,
    label: &str,
    account_id: &str,
    open: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let popups = || {
        state
            .popup_accounts
            .lock()
            .expect("popup_accounts mutex poisoned")
    };
    popups().register(label, account_id);
    let result = open();
    if result.is_err() {
        popups().unregister(label);
    }
    result
}

/// ページより先に表示する画像として受け取った指定を、使えるものだけに絞る（純粋関数）。
/// 使えない指定はエラーにせず、画像なしとしてポップアップを開く。
#[cfg_attr(mobile, allow(dead_code))]
fn popup_preview_image(requested: Option<String>, is_linux: bool) -> Option<String> {
    requested.filter(|url| is_linux && is_allowed_image_url(url))
}

/// ポップアップ系ウィンドウ共通の初期化情報。
pub(super) struct PopupInit {
    pub(super) label: String,
    pub(super) init_script: String,
}

/// accounts_json / esc 設定を読み込んでポップアップ init script とラベルを生成する。
pub(super) fn build_popup_init(
    app: &AppHandle,
    label_prefix: &str,
    current_account_id: &str,
    target_href: &str,
    popup_reuse: bool,
    preview_image: Option<&str>,
) -> PopupInit {
    let accounts_json = load_accounts_json(app);
    let esc_close_enabled = load_popup_esc_close_enabled(app);
    let mut init_script = crate::inject::build_popup_init_script(
        &accounts_json,
        current_account_id,
        target_href,
        esc_close_enabled,
        crate::commands::ui_language::current_ui_lang(app).as_code(),
        popup_reuse,
        preview_image,
    );
    init_script.push_str(&crate::inject::popup_media_preview_script(
        label_prefix,
        load_media_preview_enabled(app),
        cfg!(mobile),
    ));
    init_script.push_str(&crate::inject::compose_window_script(
        label_prefix,
        cfg!(desktop),
    ));
    init_script.push_str(crate::inject::safe_area_reset_script(cfg!(mobile)));
    init_script.push_str(crate::inject::emoji_font_fix_script(cfg!(
        target_os = "linux"
    )));
    init_script.push_str(&crate::inject::popup_skeleton_shimmer_stop_script(cfg!(
        target_os = "linux"
    )));
    PopupInit {
        label: format!("{}{}", label_prefix, uuid::Uuid::new_v4()),
        init_script,
    }
}

/// caller のラベルから registry を引いて (data_dir, account_id) を返す（純粋関数）。
/// open_popup_window / open_link_popup_window で、送信元 WebView 自身の
/// セッションだけを解決できるようにする（他カラムを名乗ることを構造的に防ぐ）。
/// 未登録の caller には空文字列・空パスを返す（既存コマンドの挙動を維持）。
#[cfg(not(target_os = "android"))]
pub(super) fn popup_session_for_caller(
    registry: &WebviewRegistry,
    caller_label: &str,
) -> (PathBuf, String) {
    let data_dir = registry
        .get_data_directory(caller_label)
        .map_or_else(|| PathBuf::from(""), PathBuf::from);
    let account_id = registry
        .get_account_id(caller_label)
        .unwrap_or("")
        .to_string();
    (data_dir, account_id)
}

/// registry から label の account_id を引く（純粋関数）。未登録は None。
/// モバイルのメディアポップアップで、送信元カラム自身のアカウントだけを解決するために使う。
#[cfg_attr(not(mobile), allow(dead_code))]
pub(super) fn media_popup_account_for_label(
    registry: &WebviewRegistry,
    label: &str,
) -> Option<String> {
    registry.get_account_id(label).map(str::to_string)
}

/// open_link_popup_window でセッションに使うアカウントの決め方（純粋関数）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum LinkPopupAccountSource<'a> {
    /// 呼び出し元が指定した accountId をそのまま使う。
    Explicit(&'a str),
    /// 送信元ラベル（caller.label()）から registry で解決する。
    FromCaller(&'a str),
}

/// main（メインウィンドウ）からの呼び出しで accountId 指定があればそれを使い、
/// それ以外（カラム等のリモートコンテンツ）からの呼び出しでは指定を無視し送信元ラベルから
/// 解決する。これにより、カラム側が任意の accountId を騙って他アカウントのセッションで
/// ポップアップを開くことを構造的に防ぐ。
pub(super) fn link_popup_account_source<'a>(
    caller_label: &'a str,
    account_id: Option<&'a str>,
) -> LinkPopupAccountSource<'a> {
    match account_id {
        Some(aid) if caller_label == labels::MAIN => LinkPopupAccountSource::Explicit(aid),
        _ => LinkPopupAccountSource::FromCaller(caller_label),
    }
}

/// switch_popup_session の呼び出し元ラベルが popup/compose のいずれかであることを検証する
/// （純粋関数）。caller.label() を直接対象ラベルとして使うことで、他ウィンドウのラベルを
/// 騙ってセッション切替対象を差し替えることを構造的に防ぐ。
fn is_switchable_popup_caller_label(label: &str) -> bool {
    label.starts_with(labels::POPUP_PREFIX) || label.starts_with(labels::COMPOSE_PREFIX)
}

const OFFICIAL_SETTINGS_URL_PREFIX: &str = "https://x.com/settings";

/// url が公式設定ページ（前方一致）かどうかを判定する純粋関数。
fn is_official_settings_url(url: &str) -> bool {
    url.starts_with(OFFICIAL_SETTINGS_URL_PREFIX)
}

/// アカウント切替（旧ラベルを閉じて新ラベルで開き直す）後、追跡ラベルがどうあるべきかを返す純粋関数。
/// - 新URLが公式設定ページなら新ラベルを追跡する（旧ラベルを追跡していたかに関わらず）。
/// - 新URLが公式設定ページでなく、かつ旧ラベルを追跡していたなら追跡を解除する。
/// - それ以外は現状維持。
fn next_tracked_label_after_switch(
    tracked: Option<&str>,
    old_label: &str,
    new_label: &str,
    new_url_is_official_settings: bool,
) -> Option<String> {
    if new_url_is_official_settings {
        Some(new_label.to_string())
    } else if tracked == Some(old_label) {
        None
    } else {
        tracked.map(|s| s.to_string())
    }
}

/// 破棄されたラベルが、現在追跡中の公式設定ポップアップのラベルと一致するかを判定する純粋関数。
fn is_tracked_popup(tracked: Option<&str>, closed_label: &str) -> bool {
    tracked == Some(closed_label)
}

/// ポップアップを開いた/開き直した URL が公式設定ページなら、追跡ラベルにセットする。
pub fn track_official_settings_popup_if_matches(app: &AppHandle, label: &str, url: &str) {
    if !is_official_settings_url(url) {
        return;
    }
    let state = app.state::<AppState>();
    *state
        .official_settings_popup_label
        .lock()
        .expect("official_settings_popup_label mutex poisoned") = Some(label.to_string());
}

/// アカウント切替時に追跡ラベルを付け替える。旧ウィンドウ/WebViewを実際に破棄する**前**に呼ぶこと
/// （破棄イベントが飛んできた時点で追跡ラベルが新ラベルに更新済みでないと、切替を「閉じた」と
/// 誤検知してしまうため）。
pub fn retarget_official_settings_popup_tracking(
    app: &AppHandle,
    old_label: &str,
    new_label: &str,
    url: &str,
) {
    let state = app.state::<AppState>();
    let mut guard = state
        .official_settings_popup_label
        .lock()
        .expect("official_settings_popup_label mutex poisoned");
    let current = guard.as_deref();
    *guard = next_tracked_label_after_switch(
        current,
        old_label,
        new_label,
        is_official_settings_url(url),
    );
}

/// ポップアップ（ウィンドウ/ネイティブWebView）が実際に破棄されたときに呼ぶ。
/// 使っていたアカウントの記録を消す。追跡中の公式設定ポップアップと一致する場合のみ追跡を解除し OFFICIAL_SETTINGS_POPUP_CLOSED を emit する。
/// desktop の WindowEvent::CloseRequested ハンドラ（lib.rs）と Android の
/// AppBridge.onPopupClosed JNI ハンドラ（android_bridge.rs）の両方から共通で呼ばれる。
pub fn handle_popup_closed(app: &AppHandle, label: &str) {
    let state = app.state::<AppState>();
    state
        .popup_accounts
        .lock()
        .expect("popup_accounts mutex poisoned")
        .unregister(label);
    let mut guard = state
        .official_settings_popup_label
        .lock()
        .expect("official_settings_popup_label mutex poisoned");
    if !is_tracked_popup(guard.as_deref(), label) {
        return;
    }
    *guard = None;
    drop(guard);
    let _ = app.emit(events::OFFICIAL_SETTINGS_POPUP_CLOSED, ());
}

#[cfg(desktop)]
#[tauri::command]
pub async fn open_popup_window(
    caller: tauri::Webview,
    app: AppHandle,
    url: String,
    #[allow(non_snake_case)] previewImage: Option<String>,
) -> Result<(), String> {
    validate_media_popup_url(&url)?;
    let preview_image = popup_preview_image(previewImage, cfg!(target_os = "linux"));
    let state = app.state::<AppState>();
    let (data_dir, current_account_id) = {
        let registry = state.registry.lock().expect("registry mutex poisoned");
        popup_session_for_caller(&registry, caller.label())
    };

    // 使い回すのは Linux だけ
    let identity = cfg!(target_os = "linux")
        .then(|| super::popup_keep::media_identity(&app, &current_account_id, &data_dir));
    if let Some(identity) = &identity {
        if super::popup_keep::reuse(&app, identity, &url, preview_image.as_deref()) {
            return Ok(());
        }
    }

    let PopupInit {
        label: popup_label,
        init_script: popup_init,
    } = build_popup_init(
        &app,
        labels::POPUP_PREFIX,
        &current_account_id,
        &url,
        identity.is_some(),
        preview_image.as_deref(),
    );
    let restored = super::popup_bounds::restored_bounds_for_open(&app);

    let builder = account_webview_window(
        &app,
        &popup_label,
        WebviewUrl::External(parse_url(&url)?),
        &popup_init,
        data_dir,
    )
    .title(crate::commands::ui_language::current_ui_text(
        &app,
        crate::commands::ui_language::UiText::WindowTitleMedia,
    ));
    open_recording_account(&state, &popup_label, &current_account_id, || {
        build_popup_with_bounds(&app, builder, restored)
    })?;
    if let Some(identity) = identity {
        super::popup_keep::track(&app, &popup_label, identity);
    }
    Ok(())
}

/// mobile: caller_label のカラムのアカウントでメディアポップアップを開く。
/// Tauri コマンド（mobile 版 open_popup_window）と Android JNI（open_media_popup_from_android）の共通処理。
/// `require_registered`: JNI 経由は URL をメディア表示ページに限定し、
/// 未登録ラベル（既に削除されたカラム等）を拒否する。
#[cfg(mobile)]
pub(super) fn open_media_popup_mobile(
    app: &AppHandle,
    caller_label: &str,
    url: &str,
    require_registered: bool,
) -> Result<(), String> {
    if require_registered {
        validate_media_page_url(url)?;
        if !caller_label.starts_with(labels::COLUMN_PREFIX) {
            return Err("unknown column".to_string());
        }
    } else {
        validate_media_popup_url(url)?;
    }
    let state = app.state::<AppState>();
    let current_account_id = {
        let registry = state.registry.lock().expect("registry mutex poisoned");
        match media_popup_account_for_label(&registry, caller_label) {
            Some(id) => id,
            None if require_registered => return Err("unknown column".to_string()),
            None => String::new(),
        }
    };

    let PopupInit {
        label: popup_label,
        init_script: popup_init,
    } = build_popup_init(
        app,
        labels::POPUP_PREFIX,
        &current_account_id,
        url,
        false,
        None,
    );

    #[cfg(target_os = "android")]
    {
        open_recording_account(&state, &popup_label, &current_account_id, || {
            crate::android_bridge::create_popup_webview(
                &popup_label,
                url,
                &popup_init,
                &current_account_id,
            )
        })
    }

    #[cfg(not(target_os = "android"))]
    {
        let data_dir = {
            let registry = state.registry.lock().expect("registry mutex poisoned");
            match registry.get_data_directory(caller_label) {
                Some(dir) => PathBuf::from(dir),
                None => PathBuf::new(),
            }
        };
        let builder = account_webview_window(
            app,
            &popup_label,
            WebviewUrl::External(parse_url(url)?),
            &popup_init,
            data_dir,
        );
        open_recording_account(&state, &popup_label, &current_account_id, || {
            builder.build().map(|_| ()).map_err(|e| e.to_string())
        })
    }
}

/// Android JNI（AppBridge.onMediaPopupRequest）から呼ばれるメディアポップアップ要求の入口。
#[cfg(target_os = "android")]
pub fn open_media_popup_from_android(
    app: &AppHandle,
    label: &str,
    url: &str,
) -> Result<(), String> {
    open_media_popup_mobile(app, label, url, true)
}

#[cfg(mobile)]
#[tauri::command]
pub async fn open_popup_window(
    caller: tauri::Webview,
    app: AppHandle,
    url: String,
    #[allow(non_snake_case)] previewImage: Option<String>,
) -> Result<(), String> {
    // 先出しは Linux だけ
    let _ = previewImage;
    open_media_popup_mobile(&app, caller.label(), &url, false)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn open_link_popup_window(
    caller: tauri::Webview,
    app: AppHandle,
    #[allow(non_snake_case)] accountId: Option<String>,
    url: String,
) -> Result<(), String> {
    validate_link_popup_url(&url)?;
    let (data_dir, current_account_id) =
        match link_popup_account_source(caller.label(), accountId.as_deref()) {
            LinkPopupAccountSource::Explicit(aid) => {
                let dd = resolve_account_data_directory(&app, aid)?;
                (PathBuf::from(dd), aid.to_string())
            }
            LinkPopupAccountSource::FromCaller(label) => {
                let state = app.state::<AppState>();
                let registry = state.registry.lock().expect("registry mutex poisoned");
                popup_session_for_caller(&registry, label)
            }
        };

    let PopupInit {
        label: popup_label,
        init_script: popup_init,
    } = build_popup_init(
        &app,
        labels::POPUP_PREFIX,
        &current_account_id,
        "",
        false,
        None,
    );

    let restored = super::popup_bounds::restored_bounds_for_open(&app);

    let builder = account_webview_window(
        &app,
        &popup_label,
        WebviewUrl::External(parse_url(&url)?),
        &popup_init,
        data_dir,
    )
    .title(crate::commands::ui_language::current_ui_text(
        &app,
        crate::commands::ui_language::UiText::WindowTitleLink,
    ));
    open_recording_account(
        &app.state::<AppState>(),
        &popup_label,
        &current_account_id,
        || build_popup_with_bounds(&app, builder, restored),
    )?;
    track_official_settings_popup_if_matches(&app, &popup_label, &url);

    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn open_link_popup_window(
    caller: tauri::Webview,
    app: AppHandle,
    #[allow(non_snake_case)] accountId: Option<String>,
    url: String,
) -> Result<(), String> {
    validate_link_popup_url(&url)?;
    let caller_label = caller.label();
    let current_account_id = match link_popup_account_source(caller_label, accountId.as_deref()) {
        LinkPopupAccountSource::Explicit(aid) => aid.to_string(),
        LinkPopupAccountSource::FromCaller(label) => {
            let state = app.state::<AppState>();
            let registry = state.registry.lock().expect("registry mutex poisoned");
            registry.get_account_id(label).unwrap_or("").to_string()
        }
    };

    let PopupInit {
        label: popup_label,
        init_script: popup_init,
    } = build_popup_init(
        &app,
        labels::POPUP_PREFIX,
        &current_account_id,
        "",
        false,
        None,
    );

    #[cfg(target_os = "android")]
    {
        open_recording_account(
            &app.state::<AppState>(),
            &popup_label,
            &current_account_id,
            || {
                crate::android_bridge::create_popup_webview(
                    &popup_label,
                    &url,
                    &popup_init,
                    &current_account_id,
                )
            },
        )?;
        track_official_settings_popup_if_matches(&app, &popup_label, &url);
        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let data_dir = match link_popup_account_source(caller_label, accountId.as_deref()) {
            LinkPopupAccountSource::Explicit(aid) => {
                PathBuf::from(resolve_account_data_directory(&app, aid)?)
            }
            LinkPopupAccountSource::FromCaller(label) => {
                let state = app.state::<AppState>();
                let registry = state.registry.lock().expect("registry mutex poisoned");
                popup_session_for_caller(&registry, label).0
            }
        };
        let builder = account_webview_window(
            &app,
            &popup_label,
            WebviewUrl::External(parse_url(&url)?),
            &popup_init,
            data_dir,
        );
        open_recording_account(
            &app.state::<AppState>(),
            &popup_label,
            &current_account_id,
            || builder.build().map(|_| ()).map_err(|e| e.to_string()),
        )?;
        track_official_settings_popup_if_matches(&app, &popup_label, &url);
        Ok(())
    }
}

/// Android 専用: ネイティブポップアップ WebView を削除し、選択アカウントの
/// セッション（WebView Profile）と新しい init script で再作成する。
/// デスクトップの switch_popup_session と同じ「閉じて再作成」をネイティブ経路で行う。
/// popup_toolbar → PopupSessionBridge → AppBridge.onPopupSwitchSession（JNI）から呼ばれる。
#[cfg(target_os = "android")]
pub fn switch_popup_session_android(
    app: &AppHandle,
    popup_label: &str,
    account_id: &str,
    url: &str,
) -> Result<(), String> {
    // popup_toolbar → PopupSessionBridge → AppBridge.onPopupSwitchSession（JNI）経由の
    // 呼び出しは switch_popup_session（Tauri コマンド）を経由しないため、ここでも検証する。
    // url は WebView の現在の URL（PopupSessionBridge が読む）。別アカウントのセッションで開けるのは X のページに限る。
    validate_media_popup_url(url)?;
    // デスクトップの switch_popup_session（resolve_account_data_directory）と同様に、
    // 登録済みアカウントだけを受け付ける（任意の accountId でプロファイルを作らせない）。
    // 旧ポップアップを閉じる前に検証し、失敗時は既存のポップアップを維持する。
    if !crate::commands::settings_store::account_is_registered(app, account_id) {
        return Err(format!("account not found: {account_id}"));
    }
    // compose（COMPOSE_PREFIX）のセッション切替は「常駐の置換」として扱う。
    // POPUP_PREFIX 固定で再作成すると常駐ラベルが popup- になり compose 扱いから
    // 外れてしまう（旧バグ）ため、COMPOSE_PREFIX を維持し常駐状態も更新する。
    if is_compose_popup_label(popup_label) {
        // compose は常に新規作成ページへ遷移する（渡された url は使わない）。
        const COMPOSE_URL: &str = super::compose::COMPOSE_URL;
        let state = app.state::<AppState>();
        let _creating = state.lock_compose_creation();
        ensure_still_persistent_compose(&state, popup_label)?;
        let PopupInit {
            label: new_label,
            init_script: popup_init,
        } = build_popup_init(app, labels::COMPOSE_PREFIX, account_id, "", false, None);
        crate::android_bridge::create_popup_webview(
            &new_label,
            COMPOSE_URL,
            &popup_init,
            account_id,
        )?;
        // 追跡ラベルの付け替えは、旧ラベルを実際に破棄する（remove_popup_webview）前に行う。
        retarget_official_settings_popup_tracking(app, popup_label, &new_label, COMPOSE_URL);
        // 退避中（hide）の旧常駐でも破棄する（Kotlin 側 removePopupWebView の退避分対応）。
        crate::android_bridge::remove_popup_webview(popup_label)?;
        *state.compose.lock().expect("compose mutex poisoned") = Some(ComposeSession {
            label: new_label,
            account_id: account_id.to_string(),
        });
        return Ok(());
    }

    let PopupInit {
        label: new_label,
        init_script: popup_init,
    } = build_popup_init(app, labels::POPUP_PREFIX, account_id, "", false, None);
    open_recording_account(&app.state::<AppState>(), &new_label, account_id, || {
        crate::android_bridge::create_popup_webview(&new_label, url, &popup_init, account_id)
    })?;
    // 追跡ラベルの付け替えは、旧ラベルを実際に破棄する（remove_popup_webview）前に行う。
    retarget_official_settings_popup_tracking(app, popup_label, &new_label, url);
    crate::android_bridge::remove_popup_webview(popup_label)
}

/// ポップアップ・投稿ウィンドウのアカウントを切り替え、同じページを開き直す。
/// 開くページは引数で受けず、呼び出し元が表示中の URL を Rust が読む（ページのスクリプトに、
/// 別アカウントのセッションで任意の URL を開かせないため）。
#[tauri::command]
pub async fn switch_popup_session(
    caller: tauri::Webview,
    app: AppHandle,
    #[allow(non_snake_case)] accountId: String,
) -> Result<(), String> {
    let popup_label = caller.label().to_string();
    if !is_switchable_popup_caller_label(&popup_label) {
        return Err("forbidden: caller must be a popup or compose webview".to_string());
    }
    let url = caller.url().map_err(|e| e.to_string())?.to_string();
    validate_media_popup_url(&url)?;

    #[cfg(target_os = "android")]
    {
        switch_popup_session_android(&app, &popup_label, &accountId, &url)
    }

    #[cfg(not(target_os = "android"))]
    switch_popup_session_window(app, popup_label, accountId, url).await
}

/// popup ラベルが常駐コンポーズ用ラベル（`COMPOSE_PREFIX`）かどうかを判定する。
/// `switch_popup_session_window`（desktop）/ `switch_popup_session_android`（Android）で
/// 「popup として再作成するか compose として常駐再作成するか」を決めるために使う。
#[cfg(any(desktop, target_os = "android"))]
fn is_compose_popup_label(label: &str) -> bool {
    label.starts_with(labels::COMPOSE_PREFIX)
}

/// セッション切替でポップアップを閉じてから再作成するまでの待ち時間（ミリ秒）。
/// 旧ウィンドウの破棄が完了する前に新規ウィンドウを作らないための猶予。
#[cfg(not(target_os = "android"))]
const POPUP_CLOSE_SETTLE_MS: u64 = 150;

/// 旧ウィンドウの位置・サイズを引き継げないときの既定の内側サイズ（論理 px）。
#[cfg(not(target_os = "android"))]
const DEFAULT_POPUP_INNER_SIZE: (f64, f64) = (900.0, 700.0);

/// 旧ポップアップの位置（外側の左上）・サイズ（内側）を控えて閉じ、破棄が済むまで少し待つ。
/// ウィンドウが無い、または位置・サイズのどちらかが取得できないときは `None`。
#[cfg(not(target_os = "android"))]
async fn close_popup_capturing_bounds(
    app: &AppHandle,
    label: &str,
) -> Result<Option<super::popup_bounds::PopupWindowBounds>, String> {
    let Some(window) = app.get_webview_window(label) else {
        return Ok(None);
    };
    let pos = window.outer_position().ok();
    // 新しいウィンドウには内側サイズとして渡すため、枠を含むサイズを控えると切替のたびに枠の分だけ大きくなる。
    // Wayland では内側サイズにも枠と影が含まれるため、中身の大きさを控える
    let size = if crate::commands::display_mode::is_native() {
        crate::commands::native_size::content_size(&window.as_ref().window())
    } else {
        window.inner_size().ok()
    };
    window.close().map_err(|e| e.to_string())?;
    tokio::time::sleep(Duration::from_millis(POPUP_CLOSE_SETTLE_MS)).await;
    Ok(pos
        .zip(size)
        .map(|(pos, size)| super::popup_bounds::PopupWindowBounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        }))
}

/// 控えておいた旧ウィンドウの位置・サイズで新ウィンドウを作る。控えが無いときは既定サイズにする。
/// メインと表示倍率の違うモニターでもずれないよう、非表示で作ってから物理 px で適用して表示する。
#[cfg(not(target_os = "android"))]
fn build_switched_popup(
    builder: tauri::WebviewWindowBuilder<'_, tauri::Wry, AppHandle>,
    previous: Option<super::popup_bounds::PopupWindowBounds>,
) -> Result<(), String> {
    let builder = match previous {
        Some(_) => builder.visible(false),
        None => builder.inner_size(DEFAULT_POPUP_INNER_SIZE.0, DEFAULT_POPUP_INNER_SIZE.1),
    };
    let window = builder.build().map_err(|e| e.to_string())?;
    if let Some(bounds) = previous {
        super::popup_bounds::apply_restored(&window, bounds);
    }
    Ok(())
}

/// アカウント切替で開き直したページで自動クリックするリンク（`build_popup_init` の `target_href`）を決める（純粋関数）。
/// 写真・動画のページは、開いたときと同じくビューアを開くためにその URL を渡す。それ以外は空にする。
/// 投稿のページなどにはページ自身へのリンクがあり、渡すとクリックと読み込みを際限なく繰り返す。
#[cfg(not(target_os = "android"))]
fn auto_click_target_after_switch(url: &str) -> &str {
    let is_media_viewer = url::Url::parse(url).is_ok_and(|parsed| {
        let segments: Vec<&str> = parsed.path_segments().into_iter().flatten().collect();
        matches!(segments.as_slice(), [_, "status", _, "photo" | "video", _])
    });
    if is_media_viewer {
        url
    } else {
        ""
    }
}

/// アカウントを切り替えようとしている投稿ウィンドウが、まだ常駐のものかを確かめる。
/// 投稿ウィンドウを開く操作と重なって先に置き換えられていたら、2 つ目を作らずに断る。
#[cfg(any(desktop, target_os = "android"))]
fn ensure_still_persistent_compose(state: &AppState, label: &str) -> Result<(), String> {
    let compose = state.compose.lock().expect("compose mutex poisoned");
    if crate::state::is_persistent_compose_label(compose.as_ref(), label) {
        Ok(())
    } else {
        Err("the compose window has already been replaced".to_string())
    }
}

/// デスクトップ / iOS: Tauri ウィンドウとしてのポップアップを閉じて再作成する。
#[cfg(not(target_os = "android"))]
async fn switch_popup_session_window(
    app: AppHandle,
    popup_label: String,
    account_id: String,
    url: String,
) -> Result<(), String> {
    // 保存先の解決は旧ウィンドウを閉じる（破棄する）前に行う。解決に失敗した場合は
    // 何も閉じずにエラーを返し、既存のポップアップをそのまま維持する。
    let data_dir_str = resolve_account_data_directory(&app, &account_id)?;

    // compose（COMPOSE_PREFIX）のセッション切替は「常駐の置換」として扱う。
    // popup として再作成すると常駐ラベルが POPUP_PREFIX になり compose 扱いから
    // 外れてしまう（旧バグ）ため、create_compose_window で常駐登録込みに作り直す。
    // iOS（#[cfg(mobile)] かつ非 android）は本対応の対象外のため従来どおり。
    #[cfg(desktop)]
    if is_compose_popup_label(&popup_label) {
        let state = app.state::<AppState>();
        let _creating = state.lock_compose_creation();
        ensure_still_persistent_compose(&state, &popup_label)?;
        if let Some(window) = app.get_webview_window(&popup_label) {
            // close() は常駐用の CloseRequested ハンドラに拾われて非表示化されてしまう
            // ため、置換時は destroy() で確実に破棄する。
            window.destroy().map_err(|e| e.to_string())?;
        }
        let _ = url; // compose は常に投稿欄のページを開くため url は使わない
        return super::compose::create_compose_window(
            &app,
            &account_id,
            PathBuf::from(&data_dir_str),
        )
        .map(|_| ());
    }

    // 旧ウィンドウは保持させない（閉じる前に控えを外す）。画像・動画の窓だったら新しい窓を控える
    #[cfg(desktop)]
    let reusable = super::popup_keep::forget(&app, &popup_label) && cfg!(target_os = "linux");
    #[cfg(not(desktop))]
    let reusable = false;

    let PopupInit {
        label: new_label,
        init_script: popup_init,
    } = build_popup_init(
        &app,
        labels::POPUP_PREFIX,
        &account_id,
        auto_click_target_after_switch(&url),
        reusable,
        None,
    );

    // 追跡ラベルの付け替えは、旧ウィンドウを実際に破棄する（close）前に行う
    // （破棄イベントが飛んできた時点で追跡ラベルが更新済みでないと、切替を「閉じた」と誤検知するため）。
    retarget_official_settings_popup_tracking(&app, &popup_label, &new_label, &url);

    let previous_bounds = close_popup_capturing_bounds(&app, &popup_label).await?;

    let data_dir = PathBuf::from(&data_dir_str);
    #[cfg(desktop)]
    let identity =
        reusable.then(|| super::popup_keep::media_identity(&app, &account_id, &data_dir));

    let builder = account_webview_window(
        &app,
        &new_label,
        WebviewUrl::External(parse_url(&url)?),
        &popup_init,
        data_dir,
    )
    .title(crate::commands::ui_language::current_ui_text(
        &app,
        crate::commands::ui_language::UiText::WindowTitleMedia,
    ));

    open_recording_account(&app.state::<AppState>(), &new_label, &account_id, || {
        build_switched_popup(builder, previous_bounds)
    })?;
    #[cfg(desktop)]
    if let Some(identity) = identity {
        super::popup_keep::track(&app, &new_label, identity);
    }
    Ok(())
}

/// ポップアップを閉じる操作の対象になれるラベルか（popup- / compose- のみ）。
fn is_closable_popup_label(label: &str) -> bool {
    label.starts_with(labels::POPUP_PREFIX) || label.starts_with(labels::COMPOSE_PREFIX)
}

/// close_popup_window の呼び出し可否。対象は popup-/compose- に限り、呼び出し元は main か対象自身に限る。
fn authorize_close_popup(caller_label: &str, target_label: &str) -> Result<(), String> {
    if !is_closable_popup_label(target_label) {
        return Err("forbidden: target is not a popup".to_string());
    }
    if caller_label == labels::MAIN || caller_label == target_label {
        Ok(())
    } else {
        Err("forbidden: caller must be the main window or the popup itself".to_string())
    }
}

#[tauri::command]
pub async fn close_popup_window(
    caller: tauri::Webview,
    app: AppHandle,
    label: String,
) -> Result<(), String> {
    authorize_close_popup(caller.label(), &label)?;
    // 常駐コンポーズは破棄せず非表示にして退避する（戻るボタン／Esc キー経路の対応）。
    // それ以外（popup-）は従来どおり破棄する。
    #[cfg(target_os = "android")]
    {
        let is_persistent_compose = {
            let state = app.state::<AppState>();
            let guard = state.compose.lock().expect("compose mutex poisoned");
            crate::state::is_persistent_compose_label(guard.as_ref(), &label)
        };
        if is_persistent_compose {
            if let Err(e) = crate::android_bridge::hide_popup_webview(&label) {
                log::warn!("failed to hide the native compose webview: {e}");
            }
        } else if let Err(e) = crate::android_bridge::remove_popup_webview(&label) {
            log::warn!("failed to remove the native popup webview: {e}");
        }
    }

    // 常駐コンポーズは破棄せず非表示にする（Esc キー経路の対応）。
    #[cfg(desktop)]
    {
        let is_persistent_compose = {
            let state = app.state::<AppState>();
            let guard = state.compose.lock().expect("compose mutex poisoned");
            crate::state::is_persistent_compose_label(guard.as_ref(), &label)
        };
        if is_persistent_compose {
            if let Some(w) = app.get_webview_window(&label) {
                super::compose::hide_compose_window(&w).map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
    }

    // Android のポップアップはネイティブの WebView で、上で処理済み
    #[cfg(not(target_os = "android"))]
    if let Some(window) = app.get_webview_window(&label) {
        window.close().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(desktop)]
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod authorize_close_popup_tests {
    use super::*;

    #[test]
    fn is_closable_popup_labelはpopup_prefixでtrueを返す() {
        assert!(is_closable_popup_label("popup-abc123"));
    }

    #[test]
    fn is_closable_popup_labelはcompose_prefixでtrueを返す() {
        assert!(is_closable_popup_label("compose-abc123"));
    }

    #[test]
    fn is_closable_popup_labelはmainでfalseを返す() {
        assert!(!is_closable_popup_label(labels::MAIN));
    }

    #[test]
    fn is_closable_popup_labelはcolumn_prefixでfalseを返す() {
        assert!(!is_closable_popup_label("column-abc123"));
    }

    #[test]
    fn 閉じる対象がmainのときは拒否する() {
        assert!(authorize_close_popup(labels::MAIN, labels::MAIN).is_err());
    }

    #[test]
    fn 閉じる対象がcolumnのときは拒否する() {
        assert!(authorize_close_popup(labels::MAIN, "column-abc").is_err());
    }

    #[test]
    fn 閉じる対象がadd_accountのときは拒否する() {
        assert!(authorize_close_popup(labels::MAIN, "add-account-abc").is_err());
    }

    #[test]
    fn mainからpopupを閉じるときは許可する() {
        assert!(authorize_close_popup(labels::MAIN, "popup-abc").is_ok());
    }

    #[test]
    fn mainからcomposeを閉じるときは許可する() {
        assert!(authorize_close_popup(labels::MAIN, "compose-abc").is_ok());
    }

    #[test]
    fn popupが自分自身を閉じるときは許可する() {
        assert!(authorize_close_popup("popup-abc", "popup-abc").is_ok());
    }

    #[test]
    fn 別のpopupから閉じるときは拒否する() {
        assert!(authorize_close_popup("popup-xyz", "popup-abc").is_err());
    }

    #[test]
    fn columnからpopupを閉じるときは拒否する() {
        assert!(authorize_close_popup("column-abc", "popup-xyz").is_err());
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            /// target が popup-/compose- 以外なら caller が何であっても常に拒否される。
            #[test]
            fn targetがpopup_compose以外なら常にerr(
                caller in "[a-z-]{1,20}",
                target in "[a-z-]{1,20}",
            ) {
                prop_assume!(!target.starts_with(labels::POPUP_PREFIX) && !target.starts_with(labels::COMPOSE_PREFIX));
                prop_assert!(authorize_close_popup(&caller, &target).is_err());
            }

            /// caller が main で target が popup- 接頭辞なら常に許可される。
            #[test]
            fn callerがmainでtargetがpopup接頭辞なら常にok(id in "[a-z0-9]{1,20}") {
                let target = format!("{}{}", labels::POPUP_PREFIX, id);
                prop_assert!(authorize_close_popup(labels::MAIN, &target).is_ok());
            }
        }
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn new_registry_for_caller_test() -> WebviewRegistry {
        WebviewRegistry {
            entries: HashMap::new(),
        }
    }

    #[test]
    fn popup_session_for_callerは送信元カラムのアカウントとデータディレクトリを返す() {
        let mut registry = new_registry_for_caller_test();
        registry.register(
            "column-a".to_string(),
            "col-a".to_string(),
            "account-a".to_string(),
            "/data/a".to_string(),
        );
        registry.register(
            "column-b".to_string(),
            "col-b".to_string(),
            "account-b".to_string(),
            "/data/b".to_string(),
        );
        // 送信元(caller.label())が column-a であれば、column-b のセッションを
        // 名乗ることはできず、常に送信元自身のセッションが解決される。
        let (data_dir, account_id) = popup_session_for_caller(&registry, "column-a");
        assert_eq!(account_id, "account-a");
        assert_eq!(data_dir, PathBuf::from("/data/a"));
    }

    #[test]
    fn popup_session_for_callerは未登録の送信元には空文字列を返す() {
        let registry = new_registry_for_caller_test();
        let (data_dir, account_id) = popup_session_for_caller(&registry, "column-unknown");
        assert_eq!(account_id, "");
        assert_eq!(data_dir, PathBuf::from(""));
    }

    #[test]
    fn mainからのリンクポップアップは指定されたアカウントを使う() {
        let result = link_popup_account_source(labels::MAIN, Some("account-1"));
        assert_eq!(result, LinkPopupAccountSource::Explicit("account-1"));
    }

    #[test]
    fn main以外からのリンクポップアップは指定されたアカウントを無視し送信元から解決する() {
        let result = link_popup_account_source("column-a", Some("account-spoofed"));
        assert_eq!(result, LinkPopupAccountSource::FromCaller("column-a"));
    }

    #[test]
    fn mainからのリンクポップアップでアカウント指定がなければ送信元から解決する() {
        let result = link_popup_account_source(labels::MAIN, None);
        assert_eq!(result, LinkPopupAccountSource::FromCaller(labels::MAIN));
    }

    #[test]
    fn is_switchable_popup_caller_labelはpopup接頭辞でtrueを返す() {
        assert!(is_switchable_popup_caller_label("popup-abc123"));
    }

    #[test]
    fn is_switchable_popup_caller_labelはcompose接頭辞でtrueを返す() {
        assert!(is_switchable_popup_caller_label("compose-abc123"));
    }

    #[test]
    fn is_switchable_popup_caller_labelはmainラベルでfalseを返す() {
        assert!(!is_switchable_popup_caller_label(labels::MAIN));
    }

    #[test]
    fn is_switchable_popup_caller_labelはcolumn接頭辞でfalseを返す() {
        assert!(!is_switchable_popup_caller_label("column-abc123"));
    }

    #[test]
    fn padded_popup_bounds_はメイン位置から50px内側に配置する() {
        let (pos, size) = padded_popup_bounds(
            PhysicalPosition::new(100, 200),
            PhysicalSize::new(1400, 900),
            1.0,
        );
        assert_eq!((pos.x, pos.y), (150.0, 250.0));
        assert_eq!((size.width, size.height), (1300.0, 800.0));
    }

    #[test]
    fn padded_popup_bounds_は原点ウィンドウでもパディングを適用する() {
        let (pos, size) = padded_popup_bounds(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(800, 600),
            1.0,
        );
        assert_eq!((pos.x, pos.y), (50.0, 50.0));
        assert_eq!((size.width, size.height), (700.0, 500.0));
    }

    #[test]
    fn 表示倍率が100パーセント以外でもメインウィンドウの50px内側に開く() {
        // 論理 px では位置 (100, 200)・大きさ 1400x900 のメインウィンドウ
        for scale in [1.25, 1.5, 2.0] {
            let physical = |logical: f64| logical * scale;
            let (pos, size) = padded_popup_bounds(
                PhysicalPosition::new(physical(100.0) as i32, physical(200.0) as i32),
                PhysicalSize::new(physical(1400.0) as u32, physical(900.0) as u32),
                scale,
            );
            assert_eq!((pos.x, pos.y), (150.0, 250.0), "scale={scale}");
            assert_eq!((size.width, size.height), (1300.0, 800.0), "scale={scale}");
        }
    }

    #[test]
    fn ポップアップのアカウントは生成中から引けて生成に失敗したら残らない() {
        let state = AppState::new();
        let account = |label: &str| {
            let popups = state.popup_accounts.lock().unwrap();
            popups.account_of(label).map(str::to_string)
        };

        let opened = open_recording_account(&state, "popup-1", "account-1", || {
            assert_eq!(account("popup-1").as_deref(), Some("account-1"));
            Ok(())
        });
        assert!(opened.is_ok());
        assert_eq!(account("popup-1").as_deref(), Some("account-1"));

        let failed =
            open_recording_account(&state, "popup-2", "account-1", || Err("failed".to_string()));
        assert!(failed.is_err());
        assert_eq!(account("popup-2"), None);
    }

    #[test]
    fn アカウント切替後の自動クリックは写真と動画のページでだけ行う() {
        for url in [
            "https://x.com/user/status/1/photo/2",
            "https://x.com/user/status/1/video/1?s=20",
        ] {
            assert_eq!(auto_click_target_after_switch(url), url);
        }
        // ページ自身へのリンクがあり、クリックすると読み込みを繰り返す
        for url in [
            "https://x.com/user/status/1",
            "https://x.com/i/status/1",
            "https://x.com/user",
            "https://x.com/home",
            "https://x.com/settings/display",
        ] {
            assert_eq!(auto_click_target_after_switch(url), "", "{url}");
        }
    }

    #[test]
    fn 置き換え済みの投稿ウィンドウからのアカウント切替は断る() {
        let state = AppState::new();
        assert!(ensure_still_persistent_compose(&state, "compose-old").is_err());

        *state.compose.lock().unwrap() = Some(crate::state::ComposeSession {
            label: "compose-new".to_string(),
            account_id: "account-1".to_string(),
        });
        assert!(ensure_still_persistent_compose(&state, "compose-old").is_err());
        assert!(ensure_still_persistent_compose(&state, "compose-new").is_ok());
    }

    #[test]
    fn is_compose_popup_labelはcompose_prefixで始まるlabelでtrueを返す() {
        assert!(is_compose_popup_label("compose-abc123"));
    }

    #[test]
    fn is_compose_popup_labelはpopup_prefixで始まるlabelでfalseを返す() {
        assert!(!is_compose_popup_label("popup-abc123"));
    }

    #[test]
    fn is_official_settings_urlは公式設定urlの前方一致でtrueを返す() {
        assert!(is_official_settings_url("https://x.com/settings"));
        assert!(is_official_settings_url("https://x.com/settings/profile"));
    }

    #[test]
    fn is_official_settings_urlは公式設定url以外でfalseを返す() {
        assert!(!is_official_settings_url("https://x.com/home"));
        assert!(!is_official_settings_url("https://example.com/settings"));
    }

    #[test]
    fn next_tracked_label_after_switchは新urlが公式設定なら新ラベルを追跡する() {
        let result = next_tracked_label_after_switch(None, "popup-old", "popup-new", true);
        assert_eq!(result, Some("popup-new".to_string()));

        let result_with_other_tracked =
            next_tracked_label_after_switch(Some("popup-other"), "popup-old", "popup-new", true);
        assert_eq!(result_with_other_tracked, Some("popup-new".to_string()));
    }

    #[test]
    fn next_tracked_label_after_switchは旧ラベル追跡中に新urlが非公式設定なら追跡を解除する() {
        let result =
            next_tracked_label_after_switch(Some("popup-old"), "popup-old", "popup-new", false);
        assert_eq!(result, None);
    }

    #[test]
    fn next_tracked_label_after_switchはそれ以外の場合現状維持する() {
        let result_tracked_other =
            next_tracked_label_after_switch(Some("popup-other"), "popup-old", "popup-new", false);
        assert_eq!(result_tracked_other, Some("popup-other".to_string()));

        let result_tracked_none =
            next_tracked_label_after_switch(None, "popup-old", "popup-new", false);
        assert_eq!(result_tracked_none, None);
    }

    #[test]
    fn is_tracked_popupは追跡中ラベルと一致する場合trueを返す() {
        assert!(is_tracked_popup(Some("popup-1"), "popup-1"));
    }

    #[test]
    fn is_tracked_popupは追跡中ラベルと不一致の場合falseを返す() {
        assert!(!is_tracked_popup(Some("popup-1"), "popup-2"));
    }

    #[test]
    fn is_tracked_popupは追跡中ラベルがnoneの場合falseを返す() {
        assert!(!is_tracked_popup(None, "popup-1"));
    }

    #[test]
    fn フォールバック境界は800x600で位置50_50である() {
        let (pos, size) = POPUP_FALLBACK_BOUNDS;
        assert_eq!((pos.x, pos.y), (50.0, 50.0));
        assert_eq!((size.width, size.height), (800.0, 600.0));
    }
}

#[cfg(test)]
mod popup_preview_image_tests {
    use super::*;

    const IMAGE: &str = "https://pbs.twimg.com/media/a?format=jpg&name=small";

    fn 指定(url: &str, is_linux: bool) -> Option<String> {
        popup_preview_image(Some(url.to_string()), is_linux)
    }

    #[test]
    fn linuxではxの画像配信ホストの画像を先出しする() {
        assert_eq!(指定(IMAGE, true).as_deref(), Some(IMAGE));
    }

    #[test]
    fn linux以外では先出ししない() {
        assert_eq!(指定(IMAGE, false), None);
    }

    #[test]
    fn 指定が無ければ先出ししない() {
        assert_eq!(popup_preview_image(None, true), None);
    }

    #[test]
    fn 使えない画像の指定は無視してポップアップを開く() {
        let too_long = format!("https://pbs.twimg.com/media/{}", "a".repeat(2048));
        for url in [
            // 配信元と違うホストの画像
            "https://example.com/media/a.jpg",
            "https://pbs.twimg.com.example.com/media/a.jpg",
            // https ではない画像
            "http://pbs.twimg.com/media/a.jpg",
            "data:image/png;base64,AAAA",
            // ユーザー名やポートの付いた指定
            "https://user@pbs.twimg.com/media/a.jpg",
            "https://pbs.twimg.com:8443/media/a.jpg",
            // 画像ではない文字列
            "abc",
            "",
            // 長すぎる指定
            too_long.as_str(),
        ] {
            assert_eq!(指定(url, true), None, "{url}");
        }
    }
}

/// 先出しの画像を渡すのは、画像・動画のポップアップを新しく作るときだけであることを固定する。
/// 呼び出しは `AppHandle` が要り単体テストできないため、ソースの呼び出し箇所を調べる。
#[cfg(test)]
mod popup_preview_image_caller_tests {
    /// `source` のテストより前にある `build_popup_init` の呼び出しごとに、最後の引数を返す。
    fn preview_arguments(source: &str) -> Vec<String> {
        let code = source.split("#[cfg(test)]").next().unwrap_or_default();
        code.match_indices("build_popup_init(")
            .filter(|(start, _)| !code[..*start].ends_with("fn "))
            .filter_map(|(start, name)| {
                let rest = &code[start + name.len()..];
                // 引数に括弧を含む呼び出しがあるため、文の終わりまでを引数の並びとして扱う
                let arguments = &rest[..rest.find(';')?];
                arguments
                    .trim_end()
                    .trim_end_matches(')')
                    .trim_end()
                    .trim_end_matches(',')
                    .rsplit(',')
                    .next()
                    .map(|last| last.trim().to_string())
            })
            .collect()
    }

    #[test]
    fn リンク_公式設定_投稿_アカウント切替_androidでは先出ししない() {
        let popup = preview_arguments(include_str!("popup.rs"));
        let with_image: Vec<&String> = popup.iter().filter(|last| *last != "None").collect();
        assert_eq!(with_image, ["preview_image.as_deref()"]);
        // 画像・動画（PC と mobile）、リンク（PC と mobile）、アカウント切替（PC、Android の投稿とその他）
        assert_eq!(popup.len(), 7);

        let compose = preview_arguments(include_str!("compose.rs"));
        assert_eq!(compose, ["None", "None"]);
    }
}

#[cfg(test)]
mod validate_media_popup_url_tests {
    use super::*;

    #[test]
    fn 画像や動画のポップアップはxのhttpsページなら開ける() {
        let urls = [
            "https://x.com/user/status/1/photo/1",
            "https://twitter.com/user/status/1/video/1",
            "https://mobile.x.com/user/status/1/photo/1",
        ];
        for url in urls {
            assert!(validate_media_popup_url(url).is_ok(), "{url}");
        }
    }

    #[test]
    fn 画像や動画のポップアップはx以外やhttps以外のurlでは開かずエラーになる() {
        let urls = [
            "http://x.com/user/status/1",
            "https://example.com/",
            "https://x.com.example.com/",
            "https://evilx.com/",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "not a url",
        ];
        for url in urls {
            assert!(validate_media_popup_url(url).is_err(), "{url}");
        }
    }

    /// validate_media_popup_url のプロパティテスト。
    /// 仕様「https かつホストが x.com / twitter.com またはそのサブドメインのときのみ Ok」を
    /// 広い入力域で検証する。
    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn ホストがx系以外なら常にエラーになる(h in "[a-z0-9-]{1,20}\\.(com|net|org)") {
                prop_assume!(
                    h != "x.com"
                        && h != "twitter.com"
                        && !h.ends_with(".x.com")
                        && !h.ends_with(".twitter.com")
                );
                let url = format!("https://{h}/");
                prop_assert!(validate_media_popup_url(&url).is_err());
            }

            #[test]
            fn xホストの任意のサブドメインと任意のパスなら常に許可される(
                base in "x\\.com|twitter\\.com",
                sub in "[a-z0-9]{1,10}",
                path in "[a-zA-Z0-9/_-]{0,30}"
            ) {
                let url = format!("https://{sub}.{base}/{path}");
                prop_assert!(validate_media_popup_url(&url).is_ok());
            }

            #[test]
            fn httpスキームならホストがxでも常にエラーになる(path in "[a-zA-Z0-9/_-]{0,30}") {
                let url = format!("http://x.com/{path}");
                prop_assert!(validate_media_popup_url(&url).is_err());
            }
        }
    }
}

#[cfg(test)]
mod validate_link_popup_url_tests {
    use super::*;

    #[test]
    fn リンクのポップアップはhttpまたはhttpsのurlなら開ける() {
        let urls = [
            "https://x.com/settings",
            "https://example.com/article",
            "http://example.com/",
        ];
        for url in urls {
            assert!(validate_link_popup_url(url).is_ok(), "{url}");
        }
    }

    #[test]
    fn リンクのポップアップはhttpとhttps以外のurlでは開かずエラーになる() {
        let urls = [
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/html,<p>x</p>",
            "ms-settings:",
            "not a url",
        ];
        for url in urls {
            assert!(validate_link_popup_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn ポップアップのアカウント切替でhttpとhttps以外の移動先を指定するとエラーになる() {
        assert!(validate_link_popup_url("file:///C:/Windows/win.ini").is_err());
    }

    /// validate_link_popup_url のプロパティテスト。
    /// 仕様「スキームが http / https のときのみ Ok」を広い入力域で検証する。
    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn httpとhttps以外のスキームなら常にエラーになる(
                scheme in "[a-z][a-z0-9+.-]{0,10}",
                rest in "[a-zA-Z0-9/_.-]{0,20}"
            ) {
                prop_assume!(scheme != "http" && scheme != "https");
                let candidate = format!("{scheme}:{rest}");
                // 生成された文字列は URL として解析できない場合がある
                // （validate_link_popup_url の不具合ではない）。
                // その場合は URL として成立しているケースのみを検証対象とする。
                if url::Url::parse(&candidate).is_err() {
                    return Ok(());
                }
                prop_assert!(validate_link_popup_url(&candidate).is_err());
            }

            #[test]
            fn httpまたはhttpsとランダムホストなら常に許可される(
                scheme in "http|https",
                host in "[a-z0-9-]{1,20}\\.(com|net|org|dev)"
            ) {
                let candidate = format!("{scheme}://{host}/");
                // 生成されたホストは URL として解析できない場合がある
                // （validate_link_popup_url の不具合ではない）。
                if url::Url::parse(&candidate).is_err() {
                    return Ok(());
                }
                prop_assert!(validate_link_popup_url(&candidate).is_ok());
            }
        }
    }
}

#[cfg(test)]
mod validate_media_page_url_tests {
    use super::*;

    #[test]
    fn 画像や動画の表示ページのurlならポップアップを開ける() {
        let urls = [
            "https://x.com/u/status/123/photo/1",
            "https://x.com/u/status/123/video/2",
            "https://x.com/i/status/123",
            "https://x.com/i/status/123/video/1",
            "https://x.com/i/status/123/photo/1",
            "https://twitter.com/u/status/123/photo/1",
            "https://x.com/u/status/123/photo/1?s=20",
        ];
        for url in urls {
            assert!(validate_media_page_url(url).is_ok(), "{url}");
        }
    }

    #[test]
    fn 画像や動画の表示ページ以外のurlが要求されたときはポップアップを開かない() {
        let urls = [
            "https://x.com/home",
            "https://x.com/u/status/123",
            "https://x.com/u/status/abc/photo/1",
            "http://x.com/u/status/123/photo/1",
            "https://evil.example/u/status/1/photo/1",
            "https://x.com.evil.example/u/status/1/photo/1",
            "",
            "javascript:alert(1)",
            "https://x.com/u/status/1/photo/",
        ];
        for url in urls {
            assert!(validate_media_page_url(url).is_err(), "{url}");
        }
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn メディア表示ページとして許可されるurlは常にメディアポップアップ共通の検証も通る(
                user in "[a-zA-Z0-9_]{1,10}",
                id in "[0-9]{1,10}",
                kind in "photo|video",
                n in "[0-9]{1,2}",
            ) {
                let url = format!("https://x.com/{user}/status/{id}/{kind}/{n}");
                prop_assert!(validate_media_page_url(&url).is_ok());
                prop_assert!(validate_media_popup_url(&url).is_ok());
            }

            #[test]
            fn ホストがx系以外なら常にエラーになる(
                h in "[a-z0-9-]{1,20}\\.(com|net|org)",
                user in "[a-zA-Z0-9_]{1,10}",
                id in "[0-9]{1,10}",
                n in "[0-9]{1,2}",
            ) {
                prop_assume!(
                    h != "x.com"
                        && h != "twitter.com"
                        && !h.ends_with(".x.com")
                        && !h.ends_with(".twitter.com")
                );
                let url = format!("https://{h}/{user}/status/{id}/photo/{n}");
                prop_assert!(validate_media_page_url(&url).is_err());
            }
        }
    }
}

#[cfg(test)]
mod media_popup_account_tests {
    use super::*;
    use std::collections::HashMap;

    fn registry_with_two_columns() -> WebviewRegistry {
        let mut registry = WebviewRegistry {
            entries: HashMap::new(),
        };
        registry.register(
            "column-a".to_string(),
            "col-a".to_string(),
            "account-a".to_string(),
            "/data/a".to_string(),
        );
        registry.register(
            "column-b".to_string(),
            "col-b".to_string(),
            "account-b".to_string(),
            "/data/b".to_string(),
        );
        registry
    }

    #[test]
    fn ポップアップ要求は送信元カラムのアカウントでポップアップを開く() {
        let registry = registry_with_two_columns();
        assert_eq!(
            media_popup_account_for_label(&registry, "column-b"),
            Some("account-b".to_string())
        );
        assert_eq!(
            media_popup_account_for_label(&registry, "column-a"),
            Some("account-a".to_string())
        );
    }

    #[test]
    fn 未登録のカラムからのポップアップ要求ではアカウントを解決しない() {
        let registry = registry_with_two_columns();
        assert_eq!(
            media_popup_account_for_label(&registry, "column-unknown"),
            None
        );
    }
}
