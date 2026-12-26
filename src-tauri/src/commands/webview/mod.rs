//! WebView 関連の Tauri コマンド。
//! カラム / ポップアップ / コンポーズはサブモジュールに分割し、
//! lib.rs の generate_handler! からは従来どおり commands::webview::xxx で参照できるよう再エクスポートする。
#[cfg(not(target_os = "android"))]
mod builder;
mod column;
mod compose;
mod compose_pin;
// Android の WebView はネイティブ側で作り、builder を使わないため未使用になる。
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) mod external_link;
mod popup;
#[cfg(desktop)]
pub(crate) mod popup_bounds;

pub use column::*;
pub use compose::*;
pub use compose_pin::*;
#[cfg(any(target_os = "android", test))]
pub(crate) use popup::validate_media_page_url;
pub use popup::*;

use crate::ipc_constants::events;
use crate::state::{AppState, ComposeSession, PopupAccounts, WebviewRegistry};
use tauri::{AppHandle, Emitter, Manager};

// Android はポップアップ/カラムとも URL 文字列を JNI 経由でそのまま渡すため、
// 到達可能な呼び出し元がなく dead_code になる（参照自体は残るため cfg では消せない）。
#[cfg_attr(target_os = "android", allow(dead_code))]
fn parse_url(s: &str) -> Result<tauri::Url, String> {
    s.parse().map_err(|e: url::ParseError| e.to_string())
}

/// ページの受け口 `window.<function>` へ値を渡すスクリプト（純粋関数）。受け口が無ければ何もしない。
#[cfg(desktop)]
fn page_notification_script(
    function: &str,
    payload: &impl serde::Serialize,
) -> Result<String, String> {
    let json = serde_json::to_string(payload).map_err(|e| e.to_string())?;
    Ok(format!("window.{function}&&window.{function}({json});"))
}

/// カラム・ポップアップ・投稿ウィンドウのページへ値を知らせる。
/// ページにイベントの購読を許可すると、他のウィンドウ宛てのイベントまで読めるため、eval で渡す。
#[cfg(desktop)]
pub(crate) fn notify_page(
    app: &AppHandle,
    label: &str,
    function: &str,
    payload: &impl serde::Serialize,
) -> Result<(), String> {
    let Some(webview) = app.get_webview(label) else {
        return Ok(());
    };
    webview
        .eval(page_notification_script(function, payload)?)
        .map_err(|e| e.to_string())
}

/// ステータスバーとナビゲーションバーの高さ（dp）を返す。
/// Kotlin の WindowInsetsCompat から取得した値を JNI 経由で保存したもの。
#[tauri::command]
pub async fn get_mobile_insets() -> serde_json::Value {
    #[cfg(target_os = "android")]
    {
        let (top, bottom) = crate::android_bridge::get_system_bar_insets();
        serde_json::json!({ "top": top, "bottom": bottom })
    }
    #[cfg(not(target_os = "android"))]
    {
        serde_json::json!({ "top": 0, "bottom": 0 })
    }
}

/// WebView Profile API（アカウントごとのセッション分離）の対応可否を返す。
/// Android 以外（デスクトップ）は常に false（2カラム判定はモバイル専用のため未使用）。
/// 取得失敗時も false（シングル表示へ安全側フォールバック）。
#[tauri::command]
pub async fn is_webview_profile_supported() -> bool {
    #[cfg(target_os = "android")]
    {
        crate::android_bridge::is_webview_profile_supported().unwrap_or(false)
    }
    #[cfg(not(target_os = "android"))]
    {
        false
    }
}

#[tauri::command]
pub async fn eval_in_webview(
    caller: tauri::Webview,
    app: AppHandle,
    label: String,
    script: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    // Android のカラム WebView はネイティブ Android WebView で管理しているため
    // Tauri の get_webview では見つからない。android_bridge 経由で評価する。
    #[cfg(target_os = "android")]
    if label.starts_with(crate::ipc_constants::labels::COLUMN_PREFIX) {
        return crate::android_bridge::eval_in_column_webview(&label, &script);
    }

    if let Some(webview) = app.get_webview(&label) {
        webview.eval(&script).map_err(|e| e.to_string())?;
    } else if let Some(webview_window) = app.get_webview_window(&label) {
        webview_window.eval(&script).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// カラム WebView の横ホイールをカラム群の横スクロールへ中継する。送信元はカラム WebView だけ。
#[tauri::command]
pub async fn report_webview_scroll(
    caller: tauri::Webview,
    app: AppHandle,
    delta: f64,
) -> Result<(), String> {
    authorize_column_caller(caller.label())?;
    app.emit(events::WEBVIEW_SCROLL, delta)
        .map_err(|e| e.to_string())
}

/// report_new_posts_count が emit するペイロードを組み立てる（テスト用に純粋関数として切り出し）。
/// label には呼び出し元コマンドが `caller.label()`（実際の送信元 WebView のラベル）を渡すことを保証する。
fn build_new_posts_count_payload(label: &str, count: u32) -> serde_json::Value {
    serde_json::json!({ "label": label, "count": count })
}

#[tauri::command]
pub async fn report_new_posts_count(
    caller: tauri::Webview,
    app: AppHandle,
    count: u32,
) -> Result<(), String> {
    app.emit(
        events::WEBVIEW_NEW_POSTS_COUNT,
        build_new_posts_count_payload(caller.label(), count),
    )
    .map_err(|e| e.to_string())
}

/// emit するペイロードを組み立てる（テスト用に純粋関数として切り出し）。
fn build_official_settings_payload(account_id: &str, snapshot: &str) -> serde_json::Value {
    serde_json::json!({ "accountId": account_id, "snapshot": snapshot })
}

/// 公式設定を報告してよい送信元（開いているポップアップ）なら、そのアカウントを返す（純粋関数）。
/// 記録があるのは `popup-` だけなので、カラムや投稿ウィンドウからの報告は拒否になる。
fn official_settings_source(popups: &PopupAccounts, caller_label: &str) -> Result<String, String> {
    popups
        .account_of(caller_label)
        .map(str::to_string)
        .ok_or_else(|| "forbidden: caller must be an open popup".to_string())
}

/// 公式設定ポップアップの「各カラムに適用」。アカウントはページに申告させず、送信元から解決する。
#[tauri::command]
pub async fn report_official_settings(
    caller: tauri::Webview,
    app: AppHandle,
    snapshot: String,
) -> Result<(), String> {
    let account_id = {
        let state = app.state::<AppState>();
        let popups = state
            .popup_accounts
            .lock()
            .expect("popup_accounts mutex poisoned");
        official_settings_source(&popups, caller.label())?
    };
    app.emit(
        events::WEBVIEW_OFFICIAL_SETTINGS_CAPTURED,
        build_official_settings_payload(&account_id, &snapshot),
    )
    .map_err(|e| e.to_string())
}

/// Android のポップアップ WebView（ネイティブ WebView・Tauri IPC非対応）から
/// window.__mcxPopupBridge.reportOfficialSettings 経由で届いた通知を emit する。
/// ブリッジは送信元のポップアップを渡さず、アカウントはページの申告のまま届く。
/// そのため、開いているポップアップのアカウントに限って受け付ける。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn report_official_settings_from_android(
    app: &AppHandle,
    account_id: &str,
    snapshot: &str,
) -> Result<(), String> {
    let is_open = app
        .state::<AppState>()
        .popup_accounts
        .lock()
        .expect("popup_accounts mutex poisoned")
        .has_account(account_id);
    if !is_open {
        return Err("forbidden: no open popup uses this account".to_string());
    }
    app.emit(
        events::WEBVIEW_OFFICIAL_SETTINGS_CAPTURED,
        build_official_settings_payload(account_id, snapshot),
    )
    .map_err(|e| e.to_string())
}

/// labelからaccount_idを解決する。まずWebviewRegistry（カラム・ポップアップ系）を見て、
/// 見つからなければ常駐コンポーズ（ComposeSession）を見る。
/// 呼び出し元でregistry→composeの順にMutexをロックしてから渡す設計。
/// この関数自体は参照を受け取るだけでロックの取得・解放には関与しない。
fn resolve_account_id(
    registry: &WebviewRegistry,
    compose: Option<&ComposeSession>,
    label: &str,
) -> Option<String> {
    if let Some(account_id) = registry.get_account_id(label) {
        return Some(account_id.to_string());
    }
    compose
        .filter(|session| session.label == label)
        .map(|session| session.account_id.clone())
}

/// アプリの状態（WebviewRegistry → ComposeSession の順にロック）から label の account_id を解決する。
fn account_id_of_label(app: &AppHandle, label: &str) -> Option<String> {
    let state = app.state::<AppState>();
    let registry = state.registry.lock().expect("registry mutex poisoned");
    let compose = state.compose.lock().expect("compose mutex poisoned");
    resolve_account_id(&registry, compose.as_ref(), label)
}

/// report_api_rate_limit が emit するペイロードを組み立てる（テスト用に純粋関数として切り出し）。
fn build_api_rate_limit_payload(
    label: &str,
    bucket_key: &str,
    limit: u32,
    remaining: u32,
    reset: u64,
    account_id: Option<&str>,
) -> serde_json::Value {
    serde_json::json!({
        "label": label,
        "bucketKey": bucket_key,
        "limit": limit,
        "remaining": remaining,
        "reset": reset,
        "accountId": account_id
    })
}

/// label から account_id を解決した上で WEBVIEW_API_RATE_LIMIT を emit する共通ロジック。
/// デスクトップの Tauri コマンド（report_api_rate_limit）と、Android JNI ブリッジ経由の
/// report_api_rate_limit_from_android の両方から呼ばれる。
fn emit_api_rate_limit_resolving_account(
    app: &AppHandle,
    label: &str,
    bucket_key: &str,
    limit: u32,
    remaining: u32,
    reset: u64,
) -> Result<(), String> {
    let account_id = account_id_of_label(app, label);
    app.emit(
        events::WEBVIEW_API_RATE_LIMIT,
        build_api_rate_limit_payload(
            label,
            bucket_key,
            limit,
            remaining,
            reset,
            account_id.as_deref(),
        ),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn report_api_rate_limit(
    caller: tauri::Webview,
    app: AppHandle,
    bucket_key: String,
    limit: u32,
    remaining: u32,
    reset: u64,
) -> Result<(), String> {
    emit_api_rate_limit_resolving_account(
        &app,
        caller.label(),
        &bucket_key,
        limit,
        remaining,
        reset,
    )
}

/// Android の column WebView（ネイティブ WebView・Tauri IPC非対応）から
/// window.__mcxApiRateLimitBridge 経由で届いた JSON payload を表す構造体。
///
/// 呼び出し元（android_bridge.rs）は Android ターゲットでのみコンパイルされるため、
/// デスクトップ向けビルドでは本番コードから到達不能になり dead_code になる
/// （テストからは呼ばれるため参照自体は残す必要があり、cfg では消せない）。
#[derive(Debug, serde::Deserialize)]
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
struct AndroidApiRateLimitPayload {
    #[serde(rename = "bucketKey")]
    bucket_key: String,
    limit: u32,
    remaining: u32,
    reset: u64,
}

/// Android ブリッジから届く JSON payload をパースする（テスト用に純粋関数として切り出し）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn parse_android_api_rate_limit_payload(
    payload_json: &str,
) -> Result<AndroidApiRateLimitPayload, String> {
    serde_json::from_str(payload_json).map_err(|e| e.to_string())
}

/// report_timeline_response が emit するペイロードを組み立てる（テスト用に純粋関数として切り出し）。
fn build_timeline_response_payload(
    label: &str,
    account_id: Option<&str>,
    status: u16,
    limit: Option<u32>,
    remaining: Option<u32>,
    reset: Option<u64>,
) -> serde_json::Value {
    serde_json::json!({
        "label": label,
        "accountId": account_id,
        "status": status,
        "limit": limit,
        "remaining": remaining,
        "reset": reset
    })
}

/// label から account_id を解決した上で WEBVIEW_TIMELINE_RESPONSE を emit する共通ロジック。
/// デスクトップの Tauri コマンド（report_timeline_response）と、Android JNI ブリッジ経由の
/// report_api_rate_limit_from_android の両方から呼ばれる。
fn emit_timeline_response_resolving_account(
    app: &AppHandle,
    label: &str,
    status: u16,
    limit: Option<u32>,
    remaining: Option<u32>,
    reset: Option<u64>,
) -> Result<(), String> {
    let account_id = account_id_of_label(app, label);
    app.emit(
        events::WEBVIEW_TIMELINE_RESPONSE,
        build_timeline_response_payload(
            label,
            account_id.as_deref(),
            status,
            limit,
            remaining,
            reset,
        ),
    )
    .map_err(|e| e.to_string())
}

/// 呼び出し元がカラム WebView かどうか（コンポーズ・ポップアップ等は対象外）。
fn is_column_label(label: &str) -> bool {
    label.starts_with(crate::ipc_constants::labels::COLUMN_PREFIX)
}

/// カラム WebView だけが呼べるコマンドの呼び出し可否。
fn authorize_column_caller(caller_label: &str) -> Result<(), String> {
    if is_column_label(caller_label) {
        Ok(())
    } else {
        Err("forbidden: caller must be a column webview".to_string())
    }
}

/// カラム WebView の inject（auto_reload.ts）が、タイムライン取得の応答
/// （429/403、またはレート制限ヘッダーが揃った応答）を報告する。自動更新の自動停止の入力になる。
/// 送信元はカラム WebView だけ。引数の limit / remaining / reset はヘッダーが無い 403/429 を受けるため Option。
#[tauri::command]
pub async fn report_timeline_response(
    caller: tauri::Webview,
    app: AppHandle,
    status: u16,
    limit: Option<u32>,
    remaining: Option<u32>,
    reset: Option<u64>,
) -> Result<(), String> {
    authorize_column_caller(caller.label())?;
    emit_timeline_response_resolving_account(&app, caller.label(), status, limit, remaining, reset)
}

/// Android ブリッジから届く、タイムライン応答の JSON payload（`kind` は "timelineResponse"）。
/// デスクトップ向けビルドでは本番コードから到達不能になり dead_code になる。
#[derive(Debug, serde::Deserialize)]
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
struct AndroidTimelineResponsePayload {
    status: u16,
    #[serde(default)]
    limit: Option<u32>,
    #[serde(default)]
    remaining: Option<u32>,
    #[serde(default)]
    reset: Option<u64>,
}

/// payload の `kind` が "timelineResponse" か（純粋関数。テスト用に切り出し）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn is_timeline_response_payload(payload_json: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(payload_json)
        .ok()
        .and_then(|v| {
            v.get("kind")
                .and_then(|k| k.as_str())
                .map(|k| k == "timelineResponse")
        })
        .unwrap_or(false)
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn parse_android_timeline_response_payload(
    payload_json: &str,
) -> Result<AndroidTimelineResponsePayload, String> {
    serde_json::from_str(payload_json).map_err(|e| e.to_string())
}

/// Android の column WebView（ネイティブ WebView・Tauri IPC非対応）から
/// window.__mcxApiRateLimitBridge 経由で届いた JSON payload をパースして emit する。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn report_api_rate_limit_from_android(
    app: &AppHandle,
    label: &str,
    payload_json: &str,
) -> Result<(), String> {
    if is_timeline_response_payload(payload_json) {
        let p = parse_android_timeline_response_payload(payload_json)?;
        return emit_timeline_response_resolving_account(
            app,
            label,
            p.status,
            p.limit,
            p.remaining,
            p.reset,
        );
    }
    let payload = parse_android_api_rate_limit_payload(payload_json)?;
    emit_api_rate_limit_resolving_account(
        app,
        label,
        &payload.bucket_key,
        payload.limit,
        payload.remaining,
        payload.reset,
    )
}

/// カラム WebView にフォーカスがあるときのショートカットをメインウィンドウへ中継する。送信元はカラム WebView だけ。
#[tauri::command]
pub async fn report_keyboard_shortcut(
    caller: tauri::Webview,
    app: AppHandle,
    key: String,
) -> Result<(), String> {
    authorize_column_caller(caller.label())?;
    app.emit(events::WEBVIEW_KEYBOARD_SHORTCUT, key)
        .map_err(|e| e.to_string())
}

/// モバイルスワイプバーのネイティブオーバーレイ状態（表示/位置/高さ/透過度/テーマ）を更新する。
/// Android 以外は no-op（デスクトップはネイティブオーバーレイを持たない）。
/// darkTheme は JS 側 camelCase キーに合わせるため non_snake_case を許容する（全ターゲット共通）。
/// 引数は Android 以外では未参照になるため、非 Android ビルドでのみ unused_variables を許容する
/// （Android ビルドでは実際に使われるため、そちらでは lint を有効なまま保つ）。
#[tauri::command]
#[allow(non_snake_case)]
#[cfg_attr(not(target_os = "android"), allow(unused_variables))]
pub async fn update_mobile_swipe_bar(
    caller: tauri::Webview,
    visible: bool,
    y: i32,
    height: i32,
    opacity: i32,
    darkTheme: bool,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    #[cfg(target_os = "android")]
    {
        crate::android_bridge::set_swipe_bar_overlay(visible, y, height, opacity, darkTheme)?;
    }
    Ok(())
}

/// スワイプによるカラム遷移が確定したときの視覚フラッシュ演出をトリガーする。
/// React 側の navigateColumn が実際に遷移を決定したときのみ呼ばれる想定
/// （Kotlin 側で自前判定しない。理由は plan.md の「設計上の重要な決定 (B)」参照）。
/// Android 以外は no-op。direction は非 Android ビルドでのみ未参照になるため、そのビルドでのみ
/// unused_variables を許容する。
#[tauri::command]
#[cfg_attr(not(target_os = "android"), allow(unused_variables))]
pub async fn flash_mobile_swipe_bar(
    caller: tauri::Webview,
    direction: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    #[cfg(target_os = "android")]
    {
        crate::android_bridge::set_swipe_bar_flash(&direction)?;
    }
    Ok(())
}

/// モバイルの実効表示列数が 2 以上か（メディアのポップアップ表示の有効条件）をネイティブへ通知する。
/// Android 以外は no-op。active は非 Android ビルドでのみ未参照になるため、そのビルドでのみ
/// unused_variables を許容する。
#[tauri::command]
#[cfg_attr(not(target_os = "android"), allow(unused_variables))]
pub async fn set_mobile_media_popup_active(
    caller: tauri::Webview,
    active: bool,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    #[cfg(target_os = "android")]
    {
        crate::android_bridge::set_media_popup_active(active)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn httpsのurlをパースできる() {
        let result = parse_url("https://x.com/home");
        assert!(result.is_ok());
        assert_eq!(result.unwrap().as_str(), "https://x.com/home");
    }

    #[test]
    fn 不正なurlはエラーメッセージを返す() {
        let result = parse_url("not a url");
        assert!(result.is_err());
        assert!(!result.unwrap_err().is_empty());
    }

    #[cfg(desktop)]
    #[test]
    fn ページへの通知は受け口があるときだけ値をjsonで渡す() {
        assert_eq!(
            page_notification_script("__mcxOnTest", &true),
            Ok("window.__mcxOnTest&&window.__mcxOnTest(true);".to_string())
        );
        assert_eq!(
            page_notification_script("__mcxOnTest", &serde_json::json!({ "a": "\");alert(1)//" })),
            Ok(r#"window.__mcxOnTest&&window.__mcxOnTest({"a":"\");alert(1)//"});"#.to_string())
        );
    }

    #[test]
    fn 未読数の通知は送信元のラベルで作られる() {
        let payload = build_new_posts_count_payload("column-a", 3);
        assert_eq!(payload["label"], "column-a");
        assert_eq!(payload["count"], 3);
    }

    #[test]
    fn レート制限は送信元カラムのアカウントとして解決される() {
        let mut registry = new_registry_for_resolve_test();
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
        // 送信元(caller.label())が column-a であれば、他カラム（column-b）のアカウントを
        // 名乗ることはできず、常に送信元自身のアカウントが解決される。
        let result = resolve_account_id(&registry, None, "column-a");
        assert_eq!(result, Some("account-a".to_string()));
    }

    #[test]
    fn api_rate_limitのペイロードが期待した形になる() {
        let payload = build_api_rate_limit_payload(
            "home-timeline",
            "user_tweets",
            150,
            42,
            1_700_000_000,
            Some("account-1"),
        );
        assert_eq!(payload["label"], "home-timeline");
        assert_eq!(payload["bucketKey"], "user_tweets");
        assert_eq!(payload["limit"], 150);
        assert_eq!(payload["remaining"], 42);
        assert_eq!(payload["reset"], 1_700_000_000);
        assert_eq!(payload["accountId"], "account-1");
    }

    #[test]
    fn api_rate_limitのペイロードはaccount_idがnoneの場合accountidがnullになる() {
        let payload = build_api_rate_limit_payload(
            "home-timeline",
            "user_tweets",
            150,
            42,
            1_700_000_000,
            None,
        );
        assert!(payload["accountId"].is_null());
    }

    fn new_registry_for_resolve_test() -> WebviewRegistry {
        WebviewRegistry {
            entries: HashMap::new(),
        }
    }

    #[test]
    fn resolve_account_idはregistryに登録済みのlabelに対してaccount_idを返す() {
        let mut registry = new_registry_for_resolve_test();
        registry.register(
            "column-1".to_string(),
            "col-1".to_string(),
            "account-1".to_string(),
            "/data/dir".to_string(),
        );
        let result = resolve_account_id(&registry, None, "column-1");
        assert_eq!(result, Some("account-1".to_string()));
    }

    #[test]
    fn resolve_account_idはregistryに無くcompose_sessionのlabelと一致する場合account_idを返す() {
        let registry = new_registry_for_resolve_test();
        let compose = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-2".to_string(),
        };
        let result = resolve_account_id(&registry, Some(&compose), "compose-1");
        assert_eq!(result, Some("account-2".to_string()));
    }

    #[test]
    fn resolve_account_idはregistryにもcomposeにも無いlabelはnoneを返す() {
        let registry = new_registry_for_resolve_test();
        let compose = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-2".to_string(),
        };
        let result = resolve_account_id(&registry, Some(&compose), "unknown-label");
        assert_eq!(result, None);
    }

    #[test]
    fn resolve_account_idはcompose_sessionはあるがlabelが不一致の場合noneを返す() {
        let registry = new_registry_for_resolve_test();
        let compose = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-2".to_string(),
        };
        let result = resolve_account_id(&registry, Some(&compose), "compose-2");
        assert_eq!(result, None);
    }

    #[test]
    fn android用ペイロードのjsonパースは正しい形式なら各フィールドを取り出せる() {
        let json = r#"{"bucketKey":"user_tweets","limit":150,"remaining":42,"reset":1700000000}"#;
        let payload = parse_android_api_rate_limit_payload(json).expect("パースに成功するはず");
        assert_eq!(payload.bucket_key, "user_tweets");
        assert_eq!(payload.limit, 150);
        assert_eq!(payload.remaining, 42);
        assert_eq!(payload.reset, 1_700_000_000);
    }

    #[test]
    fn android用ペイロードのjsonパースは不正なjsonの場合エラーになる() {
        let result = parse_android_api_rate_limit_payload("not a json");
        assert!(result.is_err());
        assert!(!result.unwrap_err().is_empty());
    }

    #[test]
    fn android用ペイロードのjsonパースは必須フィールドが欠けている場合エラーになる() {
        let json = r#"{"bucketKey":"user_tweets","limit":150}"#;
        let result = parse_android_api_rate_limit_payload(json);
        assert!(result.is_err());
    }

    #[test]
    fn タイムライン応答のペイロードはキャメルケースで組み立てられる() {
        let payload = build_timeline_response_payload(
            "column-1",
            Some("acc-1"),
            200,
            Some(500),
            Some(20),
            Some(1_700_000_000),
        );
        assert_eq!(
            payload,
            serde_json::json!({
                "label": "column-1",
                "accountId": "acc-1",
                "status": 200,
                "limit": 500,
                "remaining": 20,
                "reset": 1_700_000_000u64
            })
        );
    }

    #[test]
    fn ヘッダーが無い応答のペイロードはlimitとremainingとresetがnullになる() {
        let payload = build_timeline_response_payload("column-1", None, 429, None, None, None);
        assert_eq!(payload["status"], 429);
        assert!(payload["accountId"].is_null());
        assert!(payload["limit"].is_null());
        assert!(payload["remaining"].is_null());
        assert!(payload["reset"].is_null());
    }

    #[test]
    fn androidのブリッジのタイムライン応答のペイロードを判別して解釈できる() {
        let json = r#"{"kind":"timelineResponse","status":200,"limit":500,"remaining":10,"reset":1700000000}"#;
        assert!(is_timeline_response_payload(json));
        let p = parse_android_timeline_response_payload(json).expect("パースに成功するはず");
        assert_eq!(p.status, 200);
        assert_eq!(p.limit, Some(500));
        assert_eq!(p.remaining, Some(10));
        assert_eq!(p.reset, Some(1_700_000_000));
    }

    #[test]
    fn androidのブリッジの従来のレート制限ペイロードはタイムライン応答と判別されない() {
        let json = r#"{"bucketKey":"user_tweets","limit":150,"remaining":42,"reset":1700000000}"#;
        assert!(!is_timeline_response_payload(json));
        assert!(!is_timeline_response_payload(
            r#"{"kind":"other","status":200}"#
        ));
        assert!(!is_timeline_response_payload("not a json"));
    }

    #[test]
    fn http429のタイムライン応答のペイロードを解釈できる() {
        let json = r#"{"kind":"timelineResponse","status":429}"#;
        let p = parse_android_timeline_response_payload(json).expect("パースに成功するはず");
        assert_eq!(p.status, 429);
        assert_eq!(p.limit, None);
        assert_eq!(p.remaining, None);
        assert_eq!(p.reset, None);
    }

    #[test]
    fn 不正な型のタイムライン応答のペイロードはエラーになる() {
        for json in [
            r#"{"kind":"timelineResponse"}"#,
            r#"{"kind":"timelineResponse","status":"429"}"#,
            r#"{"kind":"timelineResponse","status":70000}"#,
            r#"{"kind":"timelineResponse","status":200,"limit":-1}"#,
            r#"{"kind":"timelineResponse","status":200,"reset":1.5}"#,
        ] {
            assert!(
                parse_android_timeline_response_payload(json).is_err(),
                "{json}"
            );
        }
    }

    #[test]
    fn カラムのラベルだけが送信元として許可される() {
        assert!(is_column_label("column-x"));
        assert!(!is_column_label("popup-x"));
        assert!(!is_column_label("compose-x"));
        assert!(!is_column_label("main"));
        assert!(authorize_column_caller("column-x").is_ok());
        for label in ["popup-x", "compose-x", "main"] {
            assert!(authorize_column_caller(label).is_err(), "{label}");
        }
    }

    #[test]
    fn 公式設定は開いているポップアップからだけ受け取りアカウントは送信元から決まる() {
        let mut popups = PopupAccounts::default();
        popups.register("popup-1", "account-1");
        popups.register("popup-2", "account-2");

        assert_eq!(
            official_settings_source(&popups, "popup-2"),
            Ok("account-2".to_string())
        );
        for label in ["column-1", "compose-1", "main", "popup-closed"] {
            assert!(official_settings_source(&popups, label).is_err(), "{label}");
        }
    }

    #[test]
    fn official_settingsのペイロードがaccountidとsnapshotを含むjsonを返す() {
        let payload = build_official_settings_payload("acc1", "snap-data");
        assert_eq!(payload["accountId"], "acc1");
        assert_eq!(payload["snapshot"], "snap-data");
        assert_eq!(
            payload,
            serde_json::json!({"accountId": "acc1", "snapshot": "snap-data"})
        );
    }

    /// テストモジュールを除いた本体部分の、コメント行以外を返す。
    fn production_code(source: &str) -> String {
        source
            .split("#[cfg(test)]")
            .next()
            .unwrap_or_default()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join(
                "
",
            )
    }

    /// webview の builder を直接生成するファイル（ヘルパー本体・カラム・メディアプレビュー・拡張機能ページ）。
    fn builder_sources() -> [(&'static str, &'static str); 4] {
        [
            ("builder.rs", include_str!("builder.rs")),
            ("column.rs", include_str!("column.rs")),
            (
                "media_preview/window.rs",
                include_str!("../media_preview/window.rs"),
            ),
            ("extensions/mod.rs", include_str!("../extensions/mod.rs")),
        ]
    }

    fn builder_count(code: &str) -> usize {
        code.matches("WebviewWindowBuilder::new").count()
            + code.matches("WebviewBuilder::new").count()
    }

    #[test]
    fn 全てのwebview生成箇所に新規ウィンドウハンドラが付いている() {
        for (name, source) in builder_sources() {
            let code = production_code(source);
            let builders = builder_count(&code);
            let handlers = code.matches("external_link::new_window_handler").count();
            assert!(builders > 0, "{name}: webview 生成箇所が見つからない");
            assert_eq!(
                builders, handlers,
                "{name}: webview 生成箇所の数と新規ウィンドウハンドラの数が一致しない"
            );
        }
    }

    #[test]
    fn 全てのwebview生成箇所にファイルドロップ無効化が付いている() {
        for (name, source) in builder_sources() {
            let code = production_code(source);
            let builders = builder_count(&code);
            let disabled = code.matches(".disable_drag_drop_handler()").count();
            assert!(builders > 0, "{name}: webview 生成箇所が見つからない");
            assert_eq!(
                builders, disabled,
                "{name}: webview 生成箇所の数とファイルドロップ無効化の数が一致しない"
            );
        }
    }

    #[test]
    fn アカウントのwebviewはヘルパー経由で生成される() {
        for (name, source) in [
            ("popup.rs", include_str!("popup.rs")),
            ("compose.rs", include_str!("compose.rs")),
        ] {
            let code = production_code(source);
            for forbidden in [
                "WebviewWindowBuilder::new",
                "WebviewBuilder::new",
                "browser_extensions_enabled",
                "new_window_handler",
                "disable_drag_drop_handler",
            ] {
                assert_eq!(
                    code.matches(forbidden).count(),
                    0,
                    "{name}: `{forbidden}` を直接書かずヘルパー（builder.rs）を使う"
                );
            }
            assert!(
                code.matches("account_webview_window(").count() > 0,
                "{name}: account_webview_window を呼んでいない"
            );
        }
    }

    #[test]
    fn 投稿ウィンドウの非表示は閉じるボタンもescも同じ関数を通る() {
        let compose = production_code(include_str!("compose.rs"));
        let popup = production_code(include_str!("popup.rs"));
        // compose.rs は定義と×ボタン（CloseRequested）、popup.rs は閉じる操作（Esc）
        assert_eq!(compose.matches("hide_compose_window(").count(), 2);
        assert_eq!(popup.matches("hide_compose_window(").count(), 1);
        assert_eq!(compose.matches(".hide()").count(), 1);
        assert_eq!(popup.matches(".hide()").count(), 0);
    }

    #[test]
    fn アカウント切替で開くページはページの申告ではなく表示中のurlから決まる() {
        let popup = production_code(include_str!("popup.rs"));
        let (_, rest) = popup
            .split_once("pub async fn switch_popup_session(")
            .expect("switch_popup_session が見つからない");
        let (arguments, body) = rest.split_once("{").expect("本体が見つからない");
        assert!(!arguments.contains("url"), "url を引数で受けている");
        let read = body
            .find("caller.url()")
            .expect("表示中の URL を読んでいない");
        let check = body
            .find("validate_media_popup_url(&url)?")
            .expect("X のページに限っていない");
        let switch = body
            .find("switch_popup_session_window(")
            .expect("切替の処理が無い");
        assert!(read < check && check < switch);
    }

    #[test]
    fn 投稿ウィンドウは既存の常駐の判定から登録まで同じロックを持って作る() {
        const LOCK: &str = "let _creating = state.lock_compose_creation();";
        let compose = production_code(include_str!("compose.rs"));
        // デスクトップ版と Android 版。どちらも判定より先に取る
        let sections: Vec<&str> = compose.split("decide_compose_action(").collect();
        assert_eq!(sections.len(), 3);
        for before in &sections[..2] {
            assert!(before.contains(LOCK), "判定の前にロックを取っていない");
        }
        assert_eq!(compose.matches(LOCK).count(), 2);

        // アカウント切替も、常駐の確認より先に取る
        let popup = production_code(include_str!("popup.rs"));
        let checks: Vec<&str> = popup
            .split("ensure_still_persistent_compose(&state")
            .collect();
        assert_eq!(checks.len(), 3);
        for before in &checks[..2] {
            assert!(before.trim_end().ends_with(LOCK));
        }
    }

    #[test]
    fn アカウント用ヘルパーは全webviewに必要な設定を付ける() {
        let code = production_code(include_str!("builder.rs"));
        let helpers = ["account_webview_window", "account_child_webview"];
        let bodies: Vec<&str> = code.split("pub(super) fn ").skip(1).collect();
        assert_eq!(
            bodies.len(),
            helpers.len(),
            "builder.rs のヘルパー関数の数が想定と異なる"
        );
        assert_eq!(
            code.matches("::new(").count(),
            helpers.len(),
            "ヘルパー外で builder を直接生成している"
        );
        for helper in helpers {
            let body = bodies
                .iter()
                .find(|b| b.starts_with(helper))
                .unwrap_or_else(|| panic!("ヘルパー {helper} が見つからない"));
            for required in [
                "::new(",
                ".initialization_script(",
                ".on_new_window(external_link::new_window_handler(app.clone()))",
                ".disable_drag_drop_handler()",
                ".data_directory(data_dir)",
            ] {
                assert!(body.contains(required), "{helper}: `{required}` が無い");
            }
            let lines: Vec<&str> = body.lines().map(str::trim).collect();
            let flag = lines
                .iter()
                .position(|l| *l == "let builder = builder.browser_extensions_enabled(true);")
                .unwrap_or_else(|| panic!("{helper}: 拡張機能フラグが無い"));
            assert_eq!(
                lines[flag - 1],
                "#[cfg(windows)]",
                "{helper}: 拡張機能フラグが Windows 限定になっていない"
            );
        }
    }

    /// デスクトップ版のコマンド本体（次のコマンド定義の手前まで）を返す。
    fn desktop_command_body(code: &str, name: &str) -> String {
        let marker = format!("pub async fn {name}(");
        code.split("#[cfg(desktop)]")
            .filter_map(|section| section.split_once(marker.as_str()))
            .map(|(_, rest)| rest.split("#[tauri::command]").next().unwrap_or_default())
            .next()
            .unwrap_or_else(|| panic!("デスクトップ版 {name} が見つからない"))
            .to_string()
    }

    #[test]
    fn カラムの作成と削除と配置の変更とクラッシュは拡大表示へ知らせる() {
        let code = production_code(include_str!("column.rs"));
        let create = desktop_command_body(&code, "create_column_webview");
        let gone = create
            .find("media_preview::source_gone(&app, &label)")
            .expect("作成（作り直し）で消失を知らせていない");
        let bounds = create
            .find("media_preview::source_bounds(&app, &label")
            .expect("作成で位置と大きさを知らせていない");
        assert!(gone < bounds, "消失の通知は位置の通知より先に行う");
        assert!(create.contains("media_preview::source_gone(&crash_app, &crash_label)"));
        assert!(desktop_command_body(&code, "remove_column_webview")
            .contains("media_preview::source_gone(&app, &label)"));
        assert!(desktop_command_body(&code, "resize_column_webview")
            .contains("media_preview::source_bounds("));
    }

    #[test]
    fn カラムの子webviewはヘルパー経由で生成されlinuxの独立ウィンドウだけが直接生成する() {
        let code = production_code(include_str!("column.rs"));
        assert_eq!(
            code.matches("WebviewBuilder::new").count(),
            0,
            "column.rs: 子 WebView は account_child_webview を使う"
        );
        // Linux はクリッピング対策で独立 WebviewWindow を使い、デグレ多発領域のためヘルパー化しない
        // （docs/development/linux-column-spec.md）。Windows ではないので拡張機能フラグは不要。
        let marker = "WebviewWindowBuilder::new";
        assert_eq!(
            code.matches(marker).count(),
            1,
            "column.rs: 直接生成してよいのは Linux の独立ウィンドウ 1 箇所だけ"
        );
        let before = &code[..code.find(marker).expect("marker")];
        let last_cfg = &before[before.rfind("#[cfg(").expect("cfg が無い")..];
        assert!(
            last_cfg.starts_with("#[cfg(target_os = \"linux\")]"),
            "column.rs: 直接生成は Linux 限定でなければならない"
        );
        assert_eq!(
            code.matches("browser_extensions_enabled").count(),
            0,
            "column.rs: 拡張機能フラグはヘルパー側で付ける"
        );
        assert!(
            code.matches("account_child_webview(").count() > 0,
            "column.rs: account_child_webview を呼んでいない"
        );
    }

    #[test]
    fn カラム作成のwindows経路で拡張機能を同期し変更があったときだけ再読込する() {
        let code = production_code(include_str!("column.rs"));
        let desktop_fn = code
            .split("pub async fn create_column_webview")
            .nth(1)
            .and_then(|rest| rest.split("#[cfg(mobile)]").next())
            .expect("デスクトップ版 create_column_webview が見つからない");
        let sync_start = desktop_fn
            .find("reconcile_webview(")
            .expect("reconcile_webview の呼び出しが無い");
        let before = &desktop_fn[..sync_start];
        let register = before
            .rfind("registry.register(")
            .expect("レジストリ登録が無い");
        let guard = before
            .rfind("#[cfg(windows)]")
            .expect("cfg(windows) が無い");
        assert!(
            guard > register,
            "reconcile 呼び出しがレジストリ登録の後で cfg(windows) に守られていない"
        );
        assert!(desktop_fn.contains("tauri::async_runtime::spawn"));
        let after = &desktop_fn[sync_start..];
        let ok_true = after.find("Ok(true)").expect("Ok(true) 分岐が無い");
        let reload = after.find(".reload()").expect("再読込が無い");
        assert!(ok_true < reload);
        assert!(after.contains("Ok(false) => {}"));
    }
}
