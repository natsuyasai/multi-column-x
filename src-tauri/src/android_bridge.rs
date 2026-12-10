//! Kotlin から Activity 参照を受け取り、AddAccount 起動に使う JNI ブリッジ。
//! MainActivity.onCreate → AppBridge.initContext(this) → ここの JNI 関数 の順で初期化される。

use jni::objects::{GlobalRef, JClass, JObject, JValue};
use jni::sys::jboolean;
use jni::{JNIEnv, JavaVM};
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Mutex;

static MAIN_ACTIVITY: Mutex<Option<(JavaVM, GlobalRef)>> = Mutex::new(None);

/// Tauri AppHandle（back ボタンでポップアップを閉じるイベント emit に使う）。
static TAURI_APP: Mutex<Option<tauri::AppHandle>> = Mutex::new(None);

/// 現在開いているポップアップウィンドウ数。back ボタン処理の可否判定に使う。
static POPUP_COUNT: AtomicI32 = AtomicI32::new(0);

/// アプリ起動時に AppHandle を保存する。
pub fn store_app_handle(app: tauri::AppHandle) {
    *TAURI_APP.lock().expect("TAURI_APP mutex poisoned") = Some(app);
}

/// ポップアップ/コンポーズウィンドウが開かれたときに呼ぶ。
pub fn increment_popup_count() {
    POPUP_COUNT.fetch_add(1, Ordering::Relaxed);
}

/// ポップアップ/コンポーズウィンドウが閉じられたときに呼ぶ。
pub fn decrement_popup_count() {
    let prev = POPUP_COUNT.fetch_sub(1, Ordering::Relaxed);
    if prev <= 0 {
        POPUP_COUNT.store(0, Ordering::Relaxed);
    }
}

/// AppBridge.closeTopPopup() から呼ばれる JNI エントリポイント。
/// ポップアップが開いていれば close-topmost-popup イベントを emit して true を返す。
/// 開いていなければ false を返してデフォルトの back 動作に委ねる。
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_closeTopPopup<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jboolean {
    use tauri::Emitter;
    if POPUP_COUNT.load(Ordering::Relaxed) <= 0 {
        return 0;
    }
    let guard = TAURI_APP.lock().expect("TAURI_APP mutex poisoned");
    if let Some(app) = guard.as_ref() {
        let _ = app.emit(crate::ipc_constants::events::CLOSE_TOPMOST_POPUP, ());
        1
    } else {
        0
    }
}

/// AppBridge.onPopupSwitchSession(popupId, accountId, url) から呼ばれる JNI エントリポイント。
/// ポップアップツールバーのアカウント切替を受け取り、ポップアップを選択アカウントの
/// セッションで再作成する。
///
/// WebView の JavaBridge スレッドから呼ばれ、再作成は呼び出し元 WebView 自身の
/// destroy を伴うため、ブロックせず別タスクへ逃がしてから即座に返す。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onPopupSwitchSession<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    popup_id: jni::objects::JString<'local>,
    account_id: jni::objects::JString<'local>,
    url: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let (Some(popup_id), Some(account_id), Some(url)) = (
        to_string(&mut env, &popup_id),
        to_string(&mut env, &account_id),
        to_string(&mut env, &url),
    ) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onPopupSwitchSession] app handle not initialized");
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::commands::webview::switch_popup_session_android(
            &app,
            &popup_id,
            &account_id,
            &url,
        ) {
            eprintln!("[AppBridge.onPopupSwitchSession] {e}");
        }
    });
}

/// AppBridge.onMediaPopupRequest(label, url) から呼ばれる JNI エントリポイント。
/// column WebView 内の image_popup.ts / video_long_press_menu.ts が
/// window.__mcxMediaPopupBridge 経由でメディアのポップアップ表示を要求してくる
/// （Android のネイティブ WebView には Tauri IPC が無いため）。
///
/// ポップアップ生成は UI スレッド同期を伴うため、ブロックせず別タスクへ逃がして即座に返す。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onMediaPopupRequest<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    label: jni::objects::JString<'local>,
    url: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let (Some(label), Some(url)) = (to_string(&mut env, &label), to_string(&mut env, &url)) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onMediaPopupRequest] app handle not initialized");
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::commands::webview::open_media_popup_from_android(&app, &label, &url)
        {
            eprintln!("[AppBridge.onMediaPopupRequest] {e}");
        }
    });
}

/// Kotlin から受け取ったシステムバーの高さ（dp）。
static STATUS_BAR_HEIGHT_DP: AtomicI32 = AtomicI32::new(0);
static NAV_BAR_HEIGHT_DP: AtomicI32 = AtomicI32::new(0);

/// AppBridge.onInsets(top, bottom) から呼ばれる JNI エントリポイント。
/// ステータスバー・ナビゲーションバーの高さ（dp）を保存する。
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onInsets<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
    top: i32,
    bottom: i32,
) {
    eprintln!("[AppBridge.onInsets] top={top}dp bottom={bottom}dp");
    STATUS_BAR_HEIGHT_DP.store(top, Ordering::Relaxed);
    NAV_BAR_HEIGHT_DP.store(bottom, Ordering::Relaxed);
}

/// JS 側から呼ばれる get_mobile_insets コマンド用のゲッター。
pub fn get_system_bar_insets() -> (i32, i32) {
    let top = STATUS_BAR_HEIGHT_DP.load(Ordering::Relaxed);
    let bottom = NAV_BAR_HEIGHT_DP.load(Ordering::Relaxed);
    eprintln!("[get_system_bar_insets] top={top}dp bottom={bottom}dp");
    (top, bottom)
}

/// AppBridge.initContext(activity) から呼ばれる JNI エントリポイント。
/// MainActivity の GlobalRef を保存する。
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_initContext<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    activity: JObject<'local>,
) {
    let vm = match env.get_java_vm() {
        Ok(vm) => vm,
        Err(e) => {
            eprintln!("[AppBridge] get_java_vm: {e}");
            return;
        }
    };
    let global_ref = match env.new_global_ref(&activity) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("[AppBridge] new_global_ref: {e}");
            return;
        }
    };
    *MAIN_ACTIVITY.lock().expect("MAIN_ACTIVITY mutex poisoned") = Some((vm, global_ref));
    println!("[AppBridge] context initialized");
}

/// MainActivity.launchAddAccount(accountId) 経由で AddAccount Activity を起動する。
/// accountId は AddAccount Activity に Intent Extra として渡され、WebView Profile の分離に使われる。
/// MainActivity.launchComposeTweet() 経由で X アプリのツイート画面を Intent で起動する。
/// X アプリが未インストールの場合はブラウザの x.com にフォールバックする。
pub fn launch_compose_tweet_intent() -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(activity, "launchComposeTweet", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.launchAddAccount(accountId) 経由で AddAccount Activity を起動する。
/// accountId は AddAccount Activity に Intent Extra として渡され、WebView Profile の分離に使われる。
pub fn launch_add_account_activity(account_id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_account_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "launchAddAccount",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_account_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.launchReauthAccount(accountId, expectedUserId) 経由で
/// AddAccount Activity を再認証モードで起動する。expectedUserId は null 可。
pub fn launch_reauth_account_activity(
    account_id: &str,
    expected_user_id: Option<&str>,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_account_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        // expected_user_id が None のときは Java null を渡す（Kotlin 側 String? = null）
        let j_expected: JObject = match expected_user_id {
            Some(s) => env.new_string(s).map_err(|e| e.to_string())?.into(),
            None => JObject::null(),
        };
        env.call_method(
            activity,
            "launchReauthAccount",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&*j_account_id), JValue::Object(&j_expected)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.downloadAndInstallApk(url, expectedSha256) 経由で APK を DL してインストーラを起動する。
/// アプリ内 APK 自己更新（Android）で使う。expected_sha256 はダウンロード後の検証に使う。
pub fn download_and_install_apk(url: &str, expected_sha256: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_url = env.new_string(url).map_err(|e| e.to_string())?;
        let j_expected = env.new_string(expected_sha256).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "downloadAndInstallApk",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&*j_url), JValue::Object(&*j_expected)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

// ── カラム WebView ネイティブ操作 ────────────────────────────────────────

/// MainActivity.createColumnWebView を呼び出してカラム WebView を生成する。
/// width_dp / height_dp は CSS px（= dp）で受け取る。
/// account_id はアカウントごとの WebView Profile 分離に使われる。
pub fn create_column_webview(
    id: &str,
    url: &str,
    width_dp: i32,
    height_dp: i32,
    init_script: &str,
    visible: bool,
    account_id: &str,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        let j_url = env.new_string(url).map_err(|e| e.to_string())?;
        let j_script = env.new_string(init_script).map_err(|e| e.to_string())?;
        let j_account_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "createColumnWebView",
            "(Ljava/lang/String;Ljava/lang/String;IILjava/lang/String;ZLjava/lang/String;)V",
            &[
                JValue::Object(&*j_id),
                JValue::Object(&*j_url),
                JValue::Int(width_dp),
                JValue::Int(height_dp),
                JValue::Object(&*j_script),
                JValue::Bool(visible as u8),
                JValue::Object(&*j_account_id),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// AppBridge.onApiRateLimitReport(label, payloadJson) から呼ばれるJNIエントリポイント。
/// column WebView 内の api_rate_limit_monitor.ts が window.__mcxApiRateLimitBridge 経由で
/// レート制限情報を送ってくる（Android のネイティブ WebView には Tauri IPC が無いため）。
///
/// I/Oを伴わない軽量な処理（Mutexロック+emit）のため、onInsets と同様に同期的に処理する。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onApiRateLimitReport<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    label: jni::objects::JString<'local>,
    payload_json: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let (Some(label), Some(payload_json)) = (
        to_string(&mut env, &label),
        to_string(&mut env, &payload_json),
    ) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onApiRateLimitReport] app handle not initialized");
        return;
    };
    if let Err(e) =
        crate::commands::webview::report_api_rate_limit_from_android(&app, &label, &payload_json)
    {
        eprintln!("[AppBridge.onApiRateLimitReport] {e}");
    }
}

/// AppBridge.onOfficialSettingsReport(accountId, snapshot) から呼ばれる JNI エントリポイント。
/// ポップアップ内の popup_toolbar.ts が window.__mcxPopupBridge.reportOfficialSettings 経由で
/// 公式設定スナップショットを送ってくる（Android のネイティブ WebView には Tauri IPC が無いため）。
///
/// I/Oを伴わない軽量な処理（Mutexロック+emit）のため、onInsets と同様に同期的に処理する。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onOfficialSettingsReport<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    account_id: jni::objects::JString<'local>,
    snapshot: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let (Some(account_id), Some(snapshot)) = (
        to_string(&mut env, &account_id),
        to_string(&mut env, &snapshot),
    ) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onOfficialSettingsReport] app handle not initialized");
        return;
    };
    if let Err(e) = crate::commands::webview::report_official_settings_from_android(
        &app,
        &account_id,
        &snapshot,
    ) {
        eprintln!("[AppBridge.onOfficialSettingsReport] {e}");
    }
}

/// AppBridge.onPopupClosed(popupId) から呼ばれる JNI エントリポイント。
/// MainActivity の removePopupWebView / closeTopPopupWebView が非常駐ポップアップ WebView を
/// 実際に破棄した直後に呼ばれる（終了ボタン／戻るボタン経由）。追跡中の公式設定ポップアップと
/// 一致する場合のみ OFFICIAL_SETTINGS_POPUP_CLOSED を emit する（handle_popup_closed 側で判定）。
///
/// I/Oを伴わない軽量な処理（Mutexロック+emit）のため、onInsets と同様に同期的に処理する。
/// UI スレッドから呼ばれる想定（既存の onSwipeNavigate 等と同じパターンで安全に emit できる）。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onPopupClosed<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    popup_id: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let Some(popup_id) = to_string(&mut env, &popup_id) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onPopupClosed] app handle not initialized");
        return;
    };
    crate::commands::webview::handle_popup_closed(&app, &popup_id);
}

/// MainActivity.removeColumnWebView を呼び出してカラム WebView を削除する。
pub fn remove_column_webview(id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "removeColumnWebView",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.showColumnWebView を呼び出してカラム WebView を表示する。
/// x_dp / y_dp / width_dp / height_dp は CSS px（= dp）。
pub fn show_column_webview(
    id: &str,
    x_dp: i32,
    y_dp: i32,
    width_dp: i32,
    height_dp: i32,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "showColumnWebView",
            "(Ljava/lang/String;IIII)V",
            &[
                JValue::Object(&*j_id),
                JValue::Int(x_dp),
                JValue::Int(y_dp),
                JValue::Int(width_dp),
                JValue::Int(height_dp),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.hideColumnWebView を呼び出してカラム WebView を非表示にする。
pub fn hide_column_webview(id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "hideColumnWebView",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.evalInColumnWebView を呼び出してカラム WebView で JS を評価する。
pub fn eval_in_column_webview(id: &str, script: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        let j_script = env.new_string(script).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "evalInColumnWebView",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&*j_id), JValue::Object(&*j_script)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.createPopupWebView を呼び出して全画面ポップアップ WebView を生成する。
pub fn create_popup_webview(
    id: &str,
    url: &str,
    init_script: &str,
    account_id: &str,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        let j_url = env.new_string(url).map_err(|e| e.to_string())?;
        let j_script = env.new_string(init_script).map_err(|e| e.to_string())?;
        let j_account_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "createPopupWebView",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
            &[
                JValue::Object(&*j_id),
                JValue::Object(&*j_url),
                JValue::Object(&*j_script),
                JValue::Object(&*j_account_id),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.removePopupWebView を呼び出してポップアップ WebView を削除する。
pub fn remove_popup_webview(id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "removePopupWebView",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.hidePopupWebView を呼び出して常駐コンポーズ WebView を破棄せず非表示退避する。
/// アプリ終了以外の「閉じる」操作（戻るボタン / close_popup_window）から呼ばれる。
pub fn hide_popup_webview(id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "hidePopupWebView",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.reshowPopupWebView を呼び出して退避中の常駐コンポーズ WebView を再表示し、
/// 指定 URL へ遷移する。対象が退避されていなければ `Ok(false)` を返し、
/// 呼び出し側（open_compose_window）で新規作成にフォールバックする。
/// 注意: `call_activity_method` ヘルパーは戻り値 `()` 固定のため使えず、
/// bool 戻り値を受け取るために attach ロジックをここで直接書く。
pub fn reshow_popup_webview(id: &str, url: &str) -> Result<bool, String> {
    let guard = MAIN_ACTIVITY
        .lock()
        .map_err(|e| format!("mutex lock: {e}"))?;
    let (vm, activity_ref) = guard.as_ref().ok_or("android context not initialized")?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("attach_current_thread: {e}"))?;
    // pending exception をクリアしてから呼び出し、後続 JNI 呼び出しへの影響を防ぐ
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    let j_id = env.new_string(id).map_err(|e| e.to_string())?;
    let j_url = env.new_string(url).map_err(|e| e.to_string())?;
    let result = env
        .call_method(
            activity_ref.as_obj(),
            "reshowPopupWebView",
            "(Ljava/lang/String;Ljava/lang/String;)Z",
            &[JValue::Object(&*j_id), JValue::Object(&*j_url)],
        )
        .and_then(|v| v.z())
        .map_err(|e| e.to_string());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result
}

// ── モバイルスワイプバー ネイティブオーバーレイ ──────────────────────────

/// MainActivity.setSwipeBarOverlay を呼び出してスワイプバーのネイティブオーバーレイを更新する。
/// y_dp はカラム WebView と同じ座標系（mobileColumnLayout と同じ計算元）の絶対座標。
/// Gravity.BOTTOM 等の相対配置は使わない（IME表示・回転でカラムとズレるため）。
pub fn set_swipe_bar_overlay(
    visible: bool,
    y_dp: i32,
    height_dp: i32,
    opacity_percent: i32,
    dark_theme: bool,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(
            activity,
            "setSwipeBarOverlay",
            "(ZIIIZ)V",
            &[
                JValue::Bool(visible as u8),
                JValue::Int(y_dp),
                JValue::Int(height_dp),
                JValue::Int(opacity_percent),
                JValue::Bool(dark_theme as u8),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.setMediaPopupActive を呼び出して、複数カラム表示フラグ
/// （メディアのポップアップ表示の有効条件）をネイティブへ伝える。
pub fn set_media_popup_active(active: bool) -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(
            activity,
            "setMediaPopupActive",
            "(Z)V",
            &[JValue::Bool(active as u8)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.setSwipeBarFlash を呼び出し、スワイプによるカラム遷移が実際に確定したときの
/// 視覚フラッシュ演出をトリガーする。React側の navigateColumn が実際に遷移を決定したときのみ
/// 呼ばれる想定（Kotlin側でジェスチャー完了時に自前判定してはいけない。理由は plan.md 参照）。
pub fn set_swipe_bar_flash(direction: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_direction = env.new_string(direction).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "setSwipeBarFlash",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_direction)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// AppBridge.onSwipeNavigate(direction) から呼ばれる JNI エントリポイント。
/// スワイプジェスチャーでカラム遷移が要求されたことを React 側へ伝える。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onSwipeNavigate<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    direction: jni::objects::JString<'local>,
) {
    use tauri::Emitter;
    let direction: String = match env.get_string(&direction) {
        Ok(s) => s.into(),
        Err(e) => {
            eprintln!("[AppBridge.onSwipeNavigate] get_string: {e}");
            return;
        }
    };
    let guard = TAURI_APP.lock().expect("TAURI_APP mutex poisoned");
    if let Some(app) = guard.as_ref() {
        let _ = app.emit(
            crate::ipc_constants::events::MOBILE_SWIPE_NAVIGATE,
            direction,
        );
    }
}

/// AppBridge.onSwipeProgress(direction) から呼ばれる JNI エントリポイント。
/// スワイプジェスチャー中の指の移動方向を React 側へ伝える。
/// 空文字列は「進捗なし（指を離した/方向未確定）」を表す。JS側で "" → null に変換する。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onSwipeProgress<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    direction: jni::objects::JString<'local>,
) {
    use tauri::Emitter;
    let direction: String = match env.get_string(&direction) {
        Ok(s) => s.into(),
        Err(e) => {
            eprintln!("[AppBridge.onSwipeProgress] get_string: {e}");
            return;
        }
    };
    let guard = TAURI_APP.lock().expect("TAURI_APP mutex poisoned");
    if let Some(app) = guard.as_ref() {
        let _ = app.emit(
            crate::ipc_constants::events::MOBILE_SWIPE_PROGRESS,
            direction,
        );
    }
}

/// AppBridge.onSwipeDoubleTap() から呼ばれる JNI エントリポイント。
/// スワイプ領域でダブルタップが確定したことを React 側へ伝える。
/// React 側はアクティブカラムを先頭スクロール+リロードする（タブのダブルタップと同じ動作）。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onSwipeDoubleTap<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
) {
    use tauri::Emitter;
    let guard = TAURI_APP.lock().expect("TAURI_APP mutex poisoned");
    if let Some(app) = guard.as_ref() {
        let _ = app.emit(crate::ipc_constants::events::MOBILE_SWIPE_DOUBLE_TAP, ());
    }
}

/// AppBridge.onColumnTouched(label) から呼ばれる JNI エントリポイント。
/// カラム WebView が指で操作されたことを、カラム ID を添えて React 側へ伝える。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onColumnTouched<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    label: jni::objects::JString<'local>,
) {
    use tauri::Emitter;
    let label: String = match env.get_string(&label) {
        Ok(s) => s.into(),
        Err(e) => {
            eprintln!("[AppBridge.onColumnTouched] get_string: {e}");
            return;
        }
    };
    let Some(column_id) = crate::commands::webview::column_id_from_label(&label) else {
        eprintln!("[AppBridge.onColumnTouched] not a column label: {label}");
        return;
    };
    let guard = TAURI_APP.lock().expect("TAURI_APP mutex poisoned");
    if let Some(app) = guard.as_ref() {
        let _ = app.emit(
            crate::ipc_constants::events::MOBILE_COLUMN_TOUCHED,
            column_id.to_string(),
        );
    }
}

/// AppBridge.onColumnRendererGone(label) から呼ばれる JNI エントリポイント。
/// カラム WebView の描画プロセスが落ちて破棄されたことを、カラム ID を添えて React 側へ伝える
/// （Linux の WebProcess クラッシュと同じ column-webview-crashed イベントで、作り直しを促す）。
/// MAIN_ACTIVITY のロックは取らない（Rust がロックを持って UI スレッドを待つ経路と互いに待つため）。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onColumnRendererGone<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    label: jni::objects::JString<'local>,
) {
    let label: String = match env.get_string(&label) {
        Ok(s) => s.into(),
        Err(e) => {
            eprintln!("[AppBridge.onColumnRendererGone] get_string: {e}");
            return;
        }
    };
    let Some(column_id) = crate::commands::webview::column_id_from_label(&label) else {
        eprintln!("[AppBridge.onColumnRendererGone] not a column label: {label}");
        return;
    };
    emit_column_webview_crashed(column_id);
}

/// column-webview-crashed を emit する。TAURI_APP は clone してロックを放してから emit する。
#[cfg(target_os = "android")]
fn emit_column_webview_crashed(column_id: &str) {
    use tauri::Emitter;
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    if let Some(app) = app {
        let _ = app.emit(
            crate::ipc_constants::events::COLUMN_WEBVIEW_CRASHED,
            column_id.to_string(),
        );
    }
}

/// MainActivity.setAccountCookies を呼び出して CookieManager を指定アカウントに切り替える。
/// showColumnWebView とは独立しているため、WebView の表示状態に影響しない。
pub fn set_account_cookies(account_id: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "setAccountCookies",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&*j_id)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.isWebViewProfileSupported() を呼び出し、Profile API 対応可否を返す。
/// 取得失敗時は Err（呼び出し側で false にフォールバックする）。
/// 注意: `call_activity_method` ヘルパーは戻り値 `()` 固定のため使えず、
/// bool 戻り値を受け取るために attach ロジックをここで直接書く。
pub fn is_webview_profile_supported() -> Result<bool, String> {
    let guard = MAIN_ACTIVITY
        .lock()
        .map_err(|e| format!("mutex lock: {e}"))?;
    let (vm, activity_ref) = guard.as_ref().ok_or("android context not initialized")?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("attach_current_thread: {e}"))?;
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    let result = env
        .call_method(
            activity_ref.as_obj(),
            "isWebViewProfileSupported",
            "()Z",
            &[],
        )
        .and_then(|v| v.z())
        .map_err(|e| e.to_string());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result
}

// ── 動画ダウンロード（Android） ──────────────────────────────────────────

/// MainActivity.saveDownloadedVideo(tempPath, suggestedFileName, mimeType) を呼び出す。
/// Rust側でダウンロード済みの一時ファイルをKotlin側のSAF保存ダイアログでユーザー選択先へ
/// コピーしてもらう（動画ダウンロード機能・Android）。
pub fn save_downloaded_video(
    temp_path: &str,
    suggested_file_name: &str,
    mime_type: &str,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_temp_path = env.new_string(temp_path).map_err(|e| e.to_string())?;
        let j_suggested = env
            .new_string(suggested_file_name)
            .map_err(|e| e.to_string())?;
        let j_mime = env.new_string(mime_type).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "saveDownloadedVideo",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
            &[
                JValue::Object(&*j_temp_path),
                JValue::Object(&*j_suggested),
                JValue::Object(&*j_mime),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.notifyVideoDownloadStarted() を呼び出す。
/// 動画ダウンロード開始時にForeground Serviceを起動させる（バックグラウンド中断対策）。
pub fn notify_video_download_started() -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(activity, "notifyVideoDownloadStarted", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.notifyVideoDownloadProgress(fileIndex, fileCount, current, total) を呼び出す。
/// total が不明な場合は 0 以下を渡すこと（Kotlin側でindeterminate表示に切り替わる）。
pub fn notify_video_download_progress(
    file_index: i32,
    file_count: i32,
    current: i64,
    total: i64,
) -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(
            activity,
            "notifyVideoDownloadProgress",
            "(IIJJ)V",
            &[
                JValue::Int(file_index),
                JValue::Int(file_count),
                JValue::Long(current),
                JValue::Long(total),
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.notifyVideoDownloadFinished() を呼び出す。
/// ダウンロード処理全体（成功/失敗問わず）が終わったら必ず呼び、Foreground Serviceを終了させる。
pub fn notify_video_download_finished() -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(activity, "notifyVideoDownloadFinished", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.notifyVideoDownloadFailed() を呼び出す。
/// ダウンロードが失敗したとき、`notify_video_download_finished` の前に呼び、失敗の通知を出させる。
pub fn notify_video_download_failed() -> Result<(), String> {
    call_activity_method(|env, activity| {
        env.call_method(activity, "notifyVideoDownloadFailed", "()V", &[])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// AppBridge.onVideoDownloadRequest(payloadJson) から呼ばれるJNIエントリポイント。
/// column WebView 内の video_long_press_menu.ts（後続ステップで実装）が
/// window.__mcxVideoDownloadBridge 経由でダウンロード要求を送ってくる。
///
/// WebView の JavaBridge スレッドから呼ばれ、ダウンロード処理はHTTP I/Oを伴うため、
/// ブロックせず別タスクへ逃がしてから即座に返す。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onVideoDownloadRequest<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    payload_json: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let Some(payload_json) = to_string(&mut env, &payload_json) else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onVideoDownloadRequest] app handle not initialized");
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::commands::video_download::handle_android_video_download_request(
            &app,
            &payload_json,
        )
        .await
        {
            eprintln!("[AppBridge.onVideoDownloadRequest] {e}");
        }
    });
}

/// AppBridge.onMediaPreviewRequest(label, payload) から呼ばれる JNI エントリポイント。
/// カラム / ポップアップの長押しの拡大表示の要求を検証し、重ね表示の内容を MainActivity へ渡す。
/// 呼び出し元のスレッドを塞がないよう、別タスクへ逃がしてから即座に返す。
/// 要求と URL はログに出さない。
#[cfg(target_os = "android")]
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onMediaPreviewRequest<
    'local,
>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    label: jni::objects::JString<'local>,
    payload: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> Option<String> {
        env.get_string(s).ok().map(|v| v.into())
    }
    let (Some(label), Some(payload)) = (to_string(&mut env, &label), to_string(&mut env, &payload))
    else {
        return;
    };
    let app = TAURI_APP.lock().expect("TAURI_APP mutex poisoned").clone();
    let Some(app) = app else {
        eprintln!("[AppBridge.onMediaPreviewRequest] app handle not initialized");
        return;
    };
    tauri::async_runtime::spawn(async move {
        let spec = crate::commands::media_layer::build_layer_spec(
            &label,
            &payload,
            crate::commands::settings_store::load_media_preview_enabled(&app),
            crate::commands::ui_language::current_ui_lang(&app),
        );
        let result = match spec {
            Ok(Some(spec)) => show_media_layer(&label, &spec),
            Ok(None) => Ok(()),
            Err(e) => Err(e),
        };
        if let Err(e) = result {
            eprintln!("[AppBridge.onMediaPreviewRequest] {e}");
        }
    });
}

/// MainActivity.showMediaLayer を呼び出して拡大表示（または長押しメニュー）の重ね表示を出す。
#[cfg(target_os = "android")]
pub fn show_media_layer(source: &str, spec: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_source = env.new_string(source).map_err(|e| e.to_string())?;
        let j_spec = env.new_string(spec).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "showMediaLayer",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&*j_source), JValue::Object(&*j_spec)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.detectXUserId(accountId) を呼び出し、そのアカウントのプロファイルの
/// twid Cookie から X ユーザーIDを取得する。取得できなければ None。
pub fn detect_x_user_id(account_id: &str) -> Result<Option<String>, String> {
    let mut detected = None;
    call_activity_method(|env, activity| {
        let j_account_id = env.new_string(account_id).map_err(|e| e.to_string())?;
        let result = env
            .call_method(
                activity,
                "detectXUserId",
                "(Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(&*j_account_id)],
            )
            .and_then(|v| v.l())
            .map_err(|e| e.to_string())?;
        let value: String = env
            .get_string(&jni::objects::JString::from(result))
            .map_err(|e| e.to_string())?
            .into();
        detected = Some(value).filter(|v| !v.is_empty());
        Ok(())
    })?;
    Ok(detected)
}

// ── バックアップ／リストア（Android SAF） ─────────────────────────────────

/// MainActivity.startBackupExport(tempPath, suggestedFileName) を呼び出す。
/// Rust が書いた一時ファイルを、Kotlin 側の SAF「名前を付けて保存」ダイアログで
/// 利用者が選んだ場所へコピーしてもらう。結果は onBackupFileResult で通知される。
pub fn start_backup_export(temp_path: &str, suggested_file_name: &str) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_temp_path = env.new_string(temp_path).map_err(|e| e.to_string())?;
        let j_suggested = env
            .new_string(suggested_file_name)
            .map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "startBackupExport",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&*j_temp_path), JValue::Object(&*j_suggested)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// MainActivity.startBackupImport(destPath, maxBytes) を呼び出す。
/// Kotlin 側の SAF「ファイルを開く」ダイアログで選ばれたファイルを、maxBytes を超えた時点で
/// 打ち切りながら destPath へコピーしてもらう。結果は onBackupFileResult で通知される。
pub fn start_backup_import(dest_path: &str, max_bytes: i64) -> Result<(), String> {
    call_activity_method(|env, activity| {
        let j_dest_path = env.new_string(dest_path).map_err(|e| e.to_string())?;
        env.call_method(
            activity,
            "startBackupImport",
            "(Ljava/lang/String;J)V",
            &[JValue::Object(&*j_dest_path), JValue::Long(max_bytes)],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// AppBridge.onBackupFileResult(status, detail) から呼ばれる JNI エントリポイント。
/// SAF ダイアログの結果（saved / picked / cancelled / tooLarge / interrupted / error）を、
/// Rust 側で待っているバックアップコマンドへ渡す。
#[no_mangle]
pub unsafe extern "C" fn Java_com_natsuyasai_multicolumnx_AppBridge_onBackupFileResult<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    status: jni::objects::JString<'local>,
    detail: jni::objects::JString<'local>,
) {
    fn to_string(env: &mut JNIEnv, s: &jni::objects::JString) -> String {
        env.get_string(s).map(String::from).unwrap_or_default()
    }
    let status = to_string(&mut env, &status);
    let detail = to_string(&mut env, &detail);
    crate::commands::backup::file_io::deliver_bridge_result(
        crate::commands::backup::file_io::BridgeResult::from_bridge(&status, &detail),
    );
}

/// MAIN_ACTIVITY の JavaVM / GlobalRef を使って JNI 処理を実行するヘルパー。
fn call_activity_method<F>(f: F) -> Result<(), String>
where
    F: FnOnce(&mut JNIEnv, &JObject) -> Result<(), String>,
{
    let guard = MAIN_ACTIVITY
        .lock()
        .map_err(|e| format!("mutex lock: {e}"))?;
    let (vm, activity_ref) = guard.as_ref().ok_or("android context not initialized")?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("attach_current_thread: {e}"))?;
    // pending exception をクリアしてから呼び出し、後続 JNI 呼び出しへの影響を防ぐ
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    let result = f(&mut env, activity_ref.as_obj());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result
}
