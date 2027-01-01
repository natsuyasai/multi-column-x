use crate::commands::webview::external_deletion::Deletion;
#[cfg(desktop)]
use crate::ipc_constants::events;
#[cfg(any(test, desktop))]
use crate::ipc_constants::labels;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
#[cfg(desktop)]
use tauri::{Emitter, WebviewUrl};

#[cfg(any(test, target_os = "android"))]
pub(crate) mod leftovers;

/// ログイン完了（/home 到達）の検出ポーリング間隔（ミリ秒）。desktop 用。
#[cfg(desktop)]
const LOGIN_POLL_MS: u64 = 500;
/// ログイン完了を待つ最大ポーリング回数（最大 10 分）。desktop 用。
#[cfg(desktop)]
const LOGIN_MAX_POLLS: u64 = 10 * 60 * 1000 / LOGIN_POLL_MS;
/// AddAccount.kt のセンチネルファイルを確認するポーリング間隔（ミリ秒）。mobile 用。
#[cfg(mobile)]
const SENTINEL_POLL_MS: u64 = 500;
/// センチネルファイルを待つ最大ポーリング回数（最大 10 分）。mobile 用。
#[cfg(mobile)]
const SENTINEL_MAX_POLLS: u64 = 10 * 60 * 1000 / SENTINEL_POLL_MS;

/// アカウントごとのデータフォルダのパス（`<app_data>/accounts/account-<id>`）を作る純粋関数。
#[cfg(desktop)]
fn account_data_dir_path(app_data: &Path, account_id: &str) -> PathBuf {
    app_data
        .join("accounts")
        .join(format!("account-{account_id}"))
}

/// アカウントのデータフォルダを作成してパスを返す。
#[cfg(desktop)]
fn create_account_data_dir(app: &AppHandle, account_id: &str) -> Result<PathBuf, String> {
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let data_dir = account_data_dir_path(&app_data, account_id);
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    Ok(data_dir)
}

/// ログインウィンドウを作れなかったとき（同じウィンドウが既にあるなど）に、先に作ったデータフォルダを消す。
/// フォルダの場所は成功したときにしかフロントへ伝わらないので、残すと消す手段が無い。
#[cfg(desktop)]
fn discard_data_dir_on_failure<T>(result: Result<T, String>, data_dir: &Path) -> Result<T, String> {
    if result.is_err() {
        cleanup_created_data_dir(data_dir);
    }
    result
}

/// `data_dir` を保存先にして、X のログイン画面を新しいウィンドウで開く。
#[cfg(desktop)]
fn open_login_window(
    app: &AppHandle,
    window_label: &str,
    title: crate::commands::ui_language::UiText,
    data_dir: &Path,
) -> Result<(), String> {
    let open = || {
        let url = "https://x.com/login"
            .parse()
            .map_err(|e: url::ParseError| e.to_string())?;
        tauri::WebviewWindowBuilder::new(app, window_label, WebviewUrl::External(url))
            .title(crate::commands::ui_language::current_ui_text(app, title))
            .inner_size(500.0, 700.0)
            .data_directory(data_dir.to_path_buf())
            .build()
            .map(|_| ())
            .map_err(|e| e.to_string())
    };
    discard_data_dir_on_failure(open(), data_dir)
}

/// ログインウィンドウを 1 回見た結果。
#[cfg(desktop)]
enum LoginProbe {
    Waiting,
    Home,
    Closed,
}

/// ログイン待ちの終わり方。
#[cfg(desktop)]
#[derive(Debug, PartialEq)]
enum LoginWait {
    Home,
    Closed,
    TimedOut,
}

/// `interval` ごとに `probe` を呼び、ログイン完了かウィンドウのクローズを待つ。`max_polls` 回で時間切れ。
#[cfg(desktop)]
async fn wait_for_login<P>(max_polls: u64, interval: std::time::Duration, mut probe: P) -> LoginWait
where
    P: FnMut() -> LoginProbe,
{
    for _ in 0..max_polls {
        tokio::time::sleep(interval).await;
        match probe() {
            LoginProbe::Home => return LoginWait::Home,
            LoginProbe::Closed => return LoginWait::Closed,
            LoginProbe::Waiting => {}
        }
    }
    LoginWait::TimedOut
}

/// ログインウィンドウの URL を `LOGIN_POLL_MS` ごとに見て、`/home` へ到達したら `on_home` を呼ぶ。
/// 通知後は仕事がないため終了する。ウィンドウが閉じられた場合も終了する。
/// 開始から 10 分（`LOGIN_MAX_POLLS` 回）で時間切れにし、ウィンドウを閉じる。残すと、その後にログインしても
/// 何も起きないため。フロントは閉じたこと（tauri://destroyed）を取り消しとして扱い、作成済みのフォルダを消す。
/// cookies_for_url は Windows で同期コマンド内から
/// 呼ぶとデッドロックするため、`on_home` はこの tokio タスク内で実行される。
#[cfg(desktop)]
fn spawn_login_completion_poll<F>(app: AppHandle, window_label: String, on_home: F)
where
    F: FnOnce(&AppHandle, &tauri::WebviewWindow) + Send + 'static,
{
    tokio::spawn(async move {
        let interval = std::time::Duration::from_millis(LOGIN_POLL_MS);
        let outcome = wait_for_login(LOGIN_MAX_POLLS, interval, || {
            match app.get_webview_window(&window_label).map(|w| w.url()) {
                None => LoginProbe::Closed,
                Some(Ok(url)) if url.path() == "/home" => LoginProbe::Home,
                Some(_) => LoginProbe::Waiting,
            }
        })
        .await;
        let Some(window) = app.get_webview_window(&window_label) else {
            return;
        };
        match outcome {
            LoginWait::Home => on_home(&app, &window),
            LoginWait::Closed => {}
            LoginWait::TimedOut => {
                log::warn!("[{window_label}] login timed out, closing the window");
                if let Err(e) = window.close() {
                    log::warn!("[{window_label}] failed to close the window: {e}");
                }
            }
        }
    });
}

#[cfg(desktop)]
#[tauri::command]
pub async fn open_add_account_window(
    caller: tauri::Webview,
    app: AppHandle,
) -> Result<String, String> {
    crate::commands::require_main_caller(&caller)?;
    let account_id = uuid::Uuid::new_v4().to_string();
    let window_label = format!("{}{}", labels::ADD_ACCOUNT_PREFIX, &account_id[..8]);

    let data_dir = create_account_data_dir(&app, &account_id)?;
    open_login_window(
        &app,
        &window_label,
        crate::commands::ui_language::UiText::WindowTitleAddAccount,
        &data_dir,
    )?;

    // Rust側でURLをポーリングしてログイン完了を検出する。
    // ウィンドウが閉じられないまま放置された場合に備えて、開始から最大10分で打ち切って
    // ウィンドウを閉じる（mobile 側と同値）。
    spawn_login_completion_poll(app.clone(), window_label.clone(), |app, w| {
        let x_user_id = read_x_user_id(w, "open_add_account_window");
        let _ = app.emit(
            events::ACCOUNT_LOGIN_COMPLETE,
            AccountLoginCompletePayload { x_user_id },
        );
    });

    Ok(serde_json::json!({
        "accountId": account_id,
        "dataDirectory": data_dir.to_string_lossy(),
        "windowLabel": window_label,
    })
    .to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn open_add_account_window(
    caller: tauri::Webview,
    app: AppHandle,
) -> Result<String, String> {
    crate::commands::require_main_caller(&caller)?;
    let account_id = uuid::Uuid::new_v4().to_string();

    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let data_dir = app_data
        .join("accounts")
        .join(format!("account-{account_id}"));
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;

    // 古いセンチネルファイルをクリア
    let sentinel_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let success_sentinel = sentinel_dir.join("add_account_login_complete");
    let cancel_sentinel = sentinel_dir.join("add_account_login_cancelled");
    let _ = std::fs::remove_file(&success_sentinel);
    let _ = std::fs::remove_file(&cancel_sentinel);
    log::info!("[open_add_account] sentinel_dir={}", sentinel_dir.display());

    // AddAccount Activity を JNI 経由で起動する（account_id を渡して WebView Profile を分離する）
    #[cfg(target_os = "android")]
    {
        log::info!(
            "[open_add_account] launching AddAccount Activity via JNI, account_id={account_id}"
        );
        // ログインの途中でアプリが終了しても、次の起動で作りかけを片付けられるようにする。
        // 記録できなくても追加は続ける（残るだけで、登録済みのアカウントには影響しない）
        if let Err(e) = leftovers::record_addition(&app_data, &account_id) {
            log::warn!("[open_add_account] failed to record the addition: {e}");
        }
        check_activity_launch(
            crate::android_bridge::launch_add_account_activity(&account_id),
            "open_add_account",
            Some(&data_dir),
        )?;
    }

    log::info!("[open_add_account] entering poll loop");

    // AddAccount.kt がセンチネルファイルを書き込むまでブロックして待機する。
    // メイン WebView の JavaScript は AddAccount がアクティブな間 suspend されるが、
    // tokio ランタイムは継続して動作するためこのループは正常に実行される。
    for i in 0..SENTINEL_MAX_POLLS {
        tokio::time::sleep(std::time::Duration::from_millis(SENTINEL_POLL_MS)).await;

        if success_sentinel.exists() {
            log::info!("[open_add_account] success sentinel found at poll #{i}");
            let content = std::fs::read_to_string(&success_sentinel).unwrap_or_default();
            let _ = std::fs::remove_file(&success_sentinel);
            return Ok(serde_json::json!({
                "accountId": account_id,
                "dataDirectory": data_dir.to_string_lossy(),
                "windowLabel": "add-account",
                "xUserId": x_user_id_from_sentinel(&content),
            })
            .to_string());
        }
        if cancel_sentinel.exists() {
            log::info!("[open_add_account] cancel sentinel found at poll #{i}");
            let _ = std::fs::remove_file(&cancel_sentinel);
            discard_added_account(&account_id, &data_dir);
            return Err("cancelled".to_string());
        }

        if i % 20 == 0 {
            log::info!("[open_add_account] poll #{i}: still waiting...");
        }
    }

    log::warn!("[open_add_account] timeout");
    discard_added_account(&account_id, &data_dir);
    Err("timeout".to_string())
}

/// twid Cookie の値（`twid=` を剥がした後の部分）から数値ユーザーIDを抽出する。
/// `u%3D<id>`（URLエンコード生値）/ `u=<id>`（デコード後）のどちらの形式にも対応する。
/// `u=` 以降が1文字以上のASCII数字のみの場合に限り `Some` を返し、それ以外は `None`。
#[cfg(any(test, desktop))]
pub fn parse_twid_user_id(twid_value: &str) -> Option<String> {
    let normalized = twid_value.replace("%3D", "=").replace("%3d", "=");
    let id = normalized.strip_prefix("u=")?;
    if crate::commands::is_all_ascii_digits(id) {
        Some(id.to_string())
    } else {
        None
    }
}

/// cookie の (name, value) 列から twid を探して数値ユーザーIDを取り出す。
#[cfg(any(test, desktop))]
fn twid_user_id_from_cookies<'a>(
    cookies: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> Option<String> {
    for (name, value) in cookies {
        if name == "twid" {
            return parse_twid_user_id(value);
        }
    }
    None
}

/// ログインウィンドウの x.com Cookie から twid を読み、数値ユーザーIDを取り出す。
/// cookies_for_url は Windows で同期コマンド内から呼ぶとデッドロックするため、
/// 呼び出し元は必ず tokio::spawn した非同期タスク内で使うこと。取得できなければ None。
#[cfg(desktop)]
fn read_x_user_id(window: &tauri::WebviewWindow, log_tag: &str) -> Option<String> {
    let cookie_url = match "https://x.com".parse() {
        Ok(url) => url,
        Err(e) => {
            log::warn!("[{log_tag}] cookie url parse error: {e}");
            return None;
        }
    };
    match window.cookies_for_url(cookie_url) {
        Ok(cookies) => twid_user_id_from_cookies(cookies.iter().map(|c| (c.name(), c.value()))),
        Err(e) => {
            log::warn!("[{log_tag}] cookies_for_url error: {e}");
            None
        }
    }
}

/// アカウント追加完了イベント（ACCOUNT_LOGIN_COMPLETE）の payload。
/// 追加直後のアカウントへ X ユーザーID を保存するために載せる（取得できなければ None）。
#[cfg(desktop)]
#[derive(Clone, serde::Serialize)]
struct AccountLoginCompletePayload {
    #[serde(rename = "xUserId")]
    x_user_id: Option<String>,
}

/// アカウント追加完了のセンチネル本文（AddAccount.kt の `addAccountSentinelBody`）から
/// X ユーザーIDを取り出す。数値のみを許可し、空・不正な本文は None。
/// mobile 以外では test でのみ使うため、通常の desktop ビルドでは未使用警告にならないよう限定する。
#[cfg(any(test, mobile))]
fn x_user_id_from_sentinel(content: &str) -> Option<String> {
    let id = content.trim();
    if crate::commands::is_all_ascii_digits(id) {
        Some(id.to_string())
    } else {
        None
    }
}

/// detect_account_user_ids の入力。X ユーザーID未取得のアカウントと、その Cookie を持つカラム。
#[derive(serde::Deserialize)]
pub struct DetectUserIdTarget {
    #[serde(rename = "accountId")]
    pub account_id: String,
    /// desktop ではこのカラムの WebView の Cookie を読む。mobile ではプロファイルを accountId で特定するため未使用。
    #[serde(rename = "columnId")]
    #[cfg_attr(mobile, allow(dead_code))]
    pub column_id: String,
}

/// detect_account_user_ids の出力。取得できなかったアカウントは `x_user_id` が None。
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct DetectedUserId {
    #[serde(rename = "accountId")]
    pub account_id: String,
    #[serde(rename = "xUserId")]
    pub x_user_id: Option<String>,
}

/// 既存アカウントの X ユーザーIDを、ログイン済みセッションの twid Cookie から後追いで取得する。
/// 取得できなかったアカウントは None を返す（エラーにしない。呼び出し側は再認証のヒントを出す）。
#[cfg(desktop)]
#[tauri::command]
pub async fn detect_account_user_ids(
    caller: tauri::Webview,
    app: AppHandle,
    targets: Vec<DetectUserIdTarget>,
) -> Result<Vec<DetectedUserId>, String> {
    crate::commands::require_main_caller(&caller)?;
    let cookie_url: url::Url = "https://x.com"
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;
    Ok(targets
        .into_iter()
        .map(|target| {
            let label = format!("{}{}", labels::COLUMN_PREFIX, target.column_id);
            let x_user_id = app.get_webview(&label).and_then(|webview| {
                match webview.cookies_for_url(cookie_url.clone()) {
                    Ok(cookies) => {
                        twid_user_id_from_cookies(cookies.iter().map(|c| (c.name(), c.value())))
                    }
                    Err(e) => {
                        log::warn!("[detect_account_user_ids] cookies_for_url error: {e}");
                        None
                    }
                }
            });
            DetectedUserId {
                account_id: target.account_id,
                x_user_id,
            }
        })
        .collect())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn detect_account_user_ids(
    caller: tauri::Webview,
    targets: Vec<DetectUserIdTarget>,
) -> Result<Vec<DetectedUserId>, String> {
    crate::commands::require_main_caller(&caller)?;
    Ok(targets
        .into_iter()
        .map(|target| {
            #[cfg(target_os = "android")]
            let x_user_id = match crate::android_bridge::detect_x_user_id(&target.account_id) {
                Ok(id) => id,
                Err(e) => {
                    log::warn!("[detect_account_user_ids] JNI error: {e}");
                    None
                }
            };
            #[cfg(not(target_os = "android"))]
            let x_user_id = None;
            DetectedUserId {
                account_id: target.account_id,
                x_user_id,
            }
        })
        .collect())
}

/// 再認証完了イベント（ACCOUNT_REAUTH_COMPLETE）の payload。
#[cfg(any(test, desktop))]
#[derive(Clone, serde::Serialize)]
struct ReauthCompletePayload {
    #[serde(rename = "accountId")]
    account_id: String,
    #[serde(rename = "xUserId")]
    x_user_id: Option<String>,
}

/// 再認証ウィンドウのラベルを作る。アカウントIDの先頭8バイトを識別部分に使う。
/// 8バイト未満、または8バイト目が文字境界でない場合はエラーを返す（panic = "abort" のためスライスで落とさない）。
#[cfg(any(test, desktop))]
fn reauth_window_label(account_id: &str) -> Result<String, String> {
    let head = account_id
        .get(..8)
        .ok_or_else(|| "invalid account id".to_string())?;
    Ok(format!("{}{}", labels::ADD_ACCOUNT_PREFIX, head))
}

/// 新規 UUID の空ディレクトリで x.com/login を開き、まっさらな新規ログインとして再認証する。
/// 旧セッション（`data_directory` 引数）は再利用せず、ログイン完了（/home 到達）時に
/// twid Cookie から数値ユーザーIDを読んで ACCOUNT_REAUTH_COMPLETE イベントを emit する。
/// 新セッションのディレクトリは呼び出し元が対象アカウントへ上書きできるよう
/// 戻り値・イベント payload の双方に含める。
#[cfg(desktop)]
#[tauri::command]
pub async fn reauth_account_window(
    caller: tauri::Webview,
    app: AppHandle,
    account_id: String,
    data_directory: String,
) -> Result<String, String> {
    crate::commands::require_main_caller(&caller)?;

    // 旧セッションのディレクトリは新規ログインでは使わない（呼び出し元が引き続き渡すため引数は維持）。
    let _ = &data_directory;

    let window_label = reauth_window_label(&account_id)?;
    // 旧セッションのまま保持しているポップアップは使わない
    crate::commands::webview::popup_keep::discard_account(&app, &account_id);

    let new_account_id = uuid::Uuid::new_v4().to_string();
    let new_data_dir = create_account_data_dir(&app, &new_account_id)?;
    let new_data_directory = new_data_dir.to_string_lossy().to_string();
    open_login_window(
        &app,
        &window_label,
        crate::commands::ui_language::UiText::WindowTitleReauth,
        &new_data_dir,
    )?;

    // Rust側でURLをポーリングしてログイン完了を検出する。cookies_for_url は
    // Windows で同期コマンド内から呼ぶとデッドロックするため、必ず tokio::spawn
    // した非同期タスク内で読む（open_add_account_window と同じ構造）。
    let account_id_clone = account_id.clone();
    spawn_login_completion_poll(app.clone(), window_label.clone(), move |app, w| {
        let x_user_id = read_x_user_id(w, "reauth_account_window");
        let _ = app.emit(
            events::ACCOUNT_REAUTH_COMPLETE,
            ReauthCompletePayload {
                account_id: account_id_clone,
                x_user_id,
            },
        );
    });

    Ok(serde_json::json!({
        "accountId": account_id,
        "windowLabel": window_label,
        "newDataDirectory": new_data_directory,
    })
    .to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn reauth_account_window(
    caller: tauri::Webview,
    app: AppHandle,
    account_id: String,
    data_directory: String,
    expected_user_id: Option<String>,
) -> Result<String, String> {
    crate::commands::require_main_caller(&caller)?;

    // mobile では Kotlin 側が accountId でプロファイル（WebView Profile）を特定するため未使用。
    let _ = &data_directory;

    let sentinel_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let complete_sentinel = sentinel_dir.join("reauth_complete");
    let mismatch_sentinel = sentinel_dir.join("reauth_mismatch");
    let cancelled_sentinel = sentinel_dir.join("reauth_cancelled");
    let _ = std::fs::remove_file(&complete_sentinel);
    let _ = std::fs::remove_file(&mismatch_sentinel);
    let _ = std::fs::remove_file(&cancelled_sentinel);
    log::info!(
        "[reauth_account_window] sentinel_dir={} account_id={account_id}",
        sentinel_dir.display()
    );

    // AddAccount Activity を再認証モードで JNI 経由で起動する
    #[cfg(target_os = "android")]
    {
        log::info!(
            "[reauth_account_window] launching AddAccount Activity (reauth) via JNI, account_id={account_id}"
        );
        check_activity_launch(
            crate::android_bridge::launch_reauth_account_activity(
                &account_id,
                expected_user_id.as_deref(),
            ),
            "reauth_account_window",
            None,
        )?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = &expected_user_id;
    }

    log::info!("[reauth_account_window] entering poll loop");

    // AddAccount.kt がセンチネルファイルを書き込むまでブロックして待機する。
    for i in 0..SENTINEL_MAX_POLLS {
        tokio::time::sleep(std::time::Duration::from_millis(SENTINEL_POLL_MS)).await;

        if complete_sentinel.exists() {
            log::info!("[reauth_account_window] complete sentinel found at poll #{i}");
            let content = std::fs::read_to_string(&complete_sentinel).unwrap_or_default();
            let _ = std::fs::remove_file(&complete_sentinel);
            let xid = content.trim();
            let x_user_id = if xid.is_empty() {
                serde_json::Value::Null
            } else {
                serde_json::Value::String(xid.to_string())
            };
            return Ok(serde_json::json!({
                "accountId": account_id,
                "xUserId": x_user_id,
            })
            .to_string());
        }
        if mismatch_sentinel.exists() {
            log::info!("[reauth_account_window] mismatch sentinel found at poll #{i}");
            let _ = std::fs::remove_file(&mismatch_sentinel);
            return Err("account-mismatch".to_string());
        }
        if cancelled_sentinel.exists() {
            log::info!("[reauth_account_window] cancelled sentinel found at poll #{i}");
            let _ = std::fs::remove_file(&cancelled_sentinel);
            return Err("cancelled".to_string());
        }

        if i % 20 == 0 {
            log::info!("[reauth_account_window] poll #{i}: still waiting...");
        }
    }

    log::warn!("[reauth_account_window] timeout");
    Err("timeout".to_string())
}

/// アカウントの追加・再認証が途中で終わった場合に、作成済みの保存先ディレクトリを削除する。
/// 失敗はログのみ（呼び出し元は結果を待たない）。
fn cleanup_created_data_dir(data_dir: &Path) {
    if !data_dir.exists() {
        return;
    }
    if let Err(e) = std::fs::remove_dir_all(data_dir) {
        log::warn!(
            "[open_add_account] failed to remove data_dir {}: {e}",
            data_dir.display()
        );
    }
}

/// 追加を終えなかったアカウントの、作成済みの保存先とログイン状態を片付ける。失敗はログのみ。
#[cfg(mobile)]
fn discard_added_account(account_id: &str, data_dir: &Path) {
    cleanup_created_data_dir(data_dir);
    #[cfg(target_os = "android")]
    if let Err(e) = crate::android_bridge::schedule_profile_deletion(account_id) {
        log::warn!("[open_add_account] failed to schedule the profile deletion: {e}");
    }
    #[cfg(not(target_os = "android"))]
    let _ = account_id;
}

/// ログイン画面（AddAccount Activity）を起動した結果を確かめる。失敗なら作成済みの保存先を消してエラーを返す
/// （起動していない画面の結果を待ち続けないため）。
#[cfg(any(test, target_os = "android"))]
fn check_activity_launch(
    result: Result<(), String>,
    log_tag: &str,
    created_data_dir: Option<&Path>,
) -> Result<(), String> {
    result.map_err(|e| {
        log::warn!("[{log_tag}] failed to launch AddAccount Activity: {e}");
        if let Some(dir) = created_data_dir {
            cleanup_created_data_dir(dir);
        }
        format!("launch-failed: {e}")
    })
}

/// 削除対象パスが accounts ルートの「配下」であることを検証する（ルート自体・外部・.. 参照は拒否）。
/// canonicalize は存在しないパスで失敗するため、字句的な正規化（components ベース）で判定する。
fn is_safe_account_dir(path: &Path, accounts_root: &Path) -> bool {
    use std::path::Component;
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    path.starts_with(accounts_root) && path != accounts_root
}

/// データフォルダ削除のリトライ回数・間隔。
/// Windows の WebView2 はカラム WebView を閉じた直後もブラウザプロセスがフォルダを
/// 解放するまで短時間ロックを保持することがあるため、即失敗にせず数回リトライする。
pub(crate) const DELETE_RETRY_MAX_ATTEMPTS: u32 = 5;
pub(crate) const DELETE_RETRY_INTERVAL: std::time::Duration = std::time::Duration::from_millis(200);

/// 削除に成功したデータフォルダが、後から作り直されうるか。
/// Linux では、WebView を閉じた後も終了処理中の WebKit がフォルダを作り直してキャッシュなどを書く。
/// いつまで続くかは通信の状況によるため、待って確かめる代わりに、次の起動で消せるよう画面側へ伝える。
pub(crate) const DELETED_DIR_MAY_REAPPEAR: bool = cfg!(target_os = "linux");

/// 与えられた非同期操作を最大 `attempts` 回試行する。
/// 1回目で成功すれば即 Ok を返す。全て失敗した場合は最後のエラーを返す。
/// 試行の間は `interval` だけ待機する（最後の試行後は待機しない）。
pub(crate) async fn retry_with_delay<F, Fut, T, E>(
    attempts: u32,
    interval: std::time::Duration,
    mut op: F,
) -> Result<T, E>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, E>>,
{
    let mut last_err = None;
    for attempt in 0..attempts.max(1) {
        match op().await {
            Ok(value) => return Ok(value),
            Err(e) => {
                last_err = Some(e);
                if attempt + 1 < attempts {
                    tokio::time::sleep(interval).await;
                }
            }
        }
    }
    Err(last_err.expect("at least one attempt is made because of attempts.max(1)"))
}

/// 保持中のポップアップを破棄してから、データフォルダを消すまで待つ時間。
#[cfg(desktop)]
const KEPT_POPUP_DESTROY_SETTLE: std::time::Duration = std::time::Duration::from_millis(150);

/// `delete_account_data` が削除してよいパスか。
/// accounts 配下、または external_columns 直下の `column-<安全なID>` のみ許可する。
fn is_safe_deletable_data_dir(path: &Path, app_data: &Path) -> bool {
    is_safe_account_dir(path, &app_data.join("accounts"))
        || crate::commands::webview::is_external_column_data_dir(path, app_data)
}

/// アカウントのデータフォルダ（`<app_data>/accounts/account-<id>`）からアカウント ID を取り出す。
/// それ以外のパス（外部カラムのフォルダ、アカウントのフォルダの中など）は None。
#[cfg(any(test, target_os = "android"))]
fn account_id_from_data_dir<'a>(path: &'a Path, app_data: &Path) -> Option<&'a str> {
    if path.parent()? != app_data.join("accounts") {
        return None;
    }
    let id = path.file_name()?.to_str()?.strip_prefix("account-")?;
    (!id.is_empty()).then_some(id)
}

#[tauri::command]
pub async fn delete_account_data(
    caller: tauri::Webview,
    app: AppHandle,
    data_directory: String,
) -> Result<bool, String> {
    crate::commands::require_main_caller(&caller)?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let path = PathBuf::from(&data_directory);
    if !is_safe_deletable_data_dir(&path, &app_data) {
        return Err("invalid account data directory".to_string());
    }
    // 使い回しのために保持しているポップアップがこのフォルダを使っていれば、消す前に破棄する
    #[cfg(desktop)]
    if crate::commands::webview::popup_keep::discard_data_dir(&app, &path) {
        tokio::time::sleep(KEPT_POPUP_DESTROY_SETTLE).await;
    }
    if crate::commands::webview::is_external_column_data_dir(&path, &app_data) {
        return match crate::commands::webview::delete_external_data(&app_data, &path).await {
            Deletion::Deleted => Ok(DELETED_DIR_MAY_REAPPEAR),
            // 途中でカラムが戻った。その後にまた閉じられていることもあるので、削除予定を外させない
            Deletion::Kept => Ok(true),
            Deletion::Failed => Err(format!("failed to delete {}", path.display())),
        };
    }
    // Android のログイン状態は WebView Profile にあり、フォルダを消しても残る
    #[cfg(target_os = "android")]
    if let Some(account_id) = account_id_from_data_dir(&path, &app_data) {
        crate::android_bridge::schedule_profile_deletion(account_id)?;
    }
    retry_with_delay(DELETE_RETRY_MAX_ATTEMPTS, DELETE_RETRY_INTERVAL, || async {
        if path.exists() {
            std::fs::remove_dir_all(&path).map_err(|e| e.to_string())
        } else {
            Ok(())
        }
    })
    .await?;
    Ok(DELETED_DIR_MAY_REAPPEAR)
}

#[tauri::command]
pub async fn close_window(
    caller: tauri::Webview,
    app: AppHandle,
    label: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    if let Some(window) = app.get_webview_window(&label) {
        window.close().map_err(|e| e.to_string())?;
        return Ok(());
    }
    // desktop のみ: child WebView (add_child で作成) を閉じる
    #[cfg(desktop)]
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn アカウントの削除と再認証ではデータを消す前に保持しているポップアップを破棄する() {
        let code = include_str!("account.rs")
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("split は必ず1要素以上を返す");
        let (_, delete) = code
            .split_once("pub async fn delete_account_data(")
            .expect("delete_account_data が見つからない");
        let discard = delete
            .find("popup_keep::discard_data_dir(")
            .expect("保持中のポップアップを破棄していない");
        for removal in ["delete_external_data(", "remove_dir_all("] {
            let position = delete.find(removal).expect("削除の処理が無い");
            assert!(discard < position, "{removal} より後で破棄している");
        }

        let (_, reauth) = code
            .split_once("pub async fn reauth_account_window(")
            .expect("reauth_account_window が見つからない");
        let discard = reauth
            .find("popup_keep::discard_account(")
            .expect("再認証で破棄していない");
        let open = reauth
            .find("open_login_window(")
            .expect("ログイン画面を開いていない");
        assert!(discard < open);
    }

    #[cfg(desktop)]
    #[test]
    fn アカウントのデータフォルダはaccounts配下のaccountハイフンidになる() {
        let path = account_data_dir_path(Path::new("/data/app"), "abc-123");
        assert_eq!(
            path,
            Path::new("/data/app")
                .join("accounts")
                .join("account-abc-123")
        );
    }

    #[test]
    fn センチネル本文の数値idをxユーザーidとして取り出す() {
        assert_eq!(
            x_user_id_from_sentinel(
                "1234567890
"
            ),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn センチネル本文が空または数値以外ならxユーザーidは未設定() {
        for body in ["", "  ", "abc", "12a4", "u=123", "-1"] {
            assert_eq!(x_user_id_from_sentinel(body), None, "body={body:?}");
        }
    }

    #[test]
    fn cleanup_created_data_dirは存在するディレクトリを削除する() {
        let dir = std::env::temp_dir().join(format!("mcx-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(dir.exists());

        cleanup_created_data_dir(&dir);

        assert!(!dir.exists());
    }

    #[cfg(desktop)]
    #[test]
    fn ログイン画面を作れなかったら作成済みのフォルダを消してエラーを返す() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("account-new");
        std::fs::create_dir_all(dir.join("EBWebView")).unwrap();

        let result = discard_data_dir_on_failure(Err::<(), _>("window exists".to_string()), &dir);

        assert_eq!(result, Err("window exists".to_string()));
        assert!(!dir.exists());
    }

    #[cfg(desktop)]
    #[test]
    fn ログイン画面を作れたらフォルダを残す() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("account-new");
        std::fs::create_dir_all(&dir).unwrap();

        assert_eq!(discard_data_dir_on_failure(Ok(()), &dir), Ok(()));
        assert!(dir.exists());
    }

    #[test]
    fn cleanup_created_data_dirは存在しないディレクトリでも失敗しない() {
        let dir = std::env::temp_dir().join(format!("mcx-test-{}", uuid::Uuid::new_v4()));
        assert!(!dir.exists());

        cleanup_created_data_dir(&dir);

        assert!(!dir.exists());
    }

    #[test]
    fn ログイン画面の起動に失敗すると作成済みの保存先を消してエラーを返す() {
        let dir = std::env::temp_dir().join(format!("mcx-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let result = check_activity_launch(Err("no activity".to_string()), "test", Some(&dir));

        assert!(result.is_err());
        assert!(!dir.exists());
    }

    #[test]
    fn 保存先を作っていない再認証でも起動に失敗すればエラーを返す() {
        assert!(check_activity_launch(Err("no activity".to_string()), "test", None).is_err());
    }

    #[test]
    fn ログイン画面を起動できれば保存先を残して続ける() {
        let dir = std::env::temp_dir().join(format!("mcx-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let result = check_activity_launch(Ok(()), "test", Some(&dir));

        assert!(result.is_ok());
        assert!(dir.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(desktop)]
    #[tokio::test]
    async fn ログインが時間内に終わらなければ時間切れになる() {
        let outcome = wait_for_login(3, std::time::Duration::ZERO, || LoginProbe::Waiting).await;
        assert_eq!(outcome, LoginWait::TimedOut);
    }

    #[cfg(desktop)]
    #[tokio::test]
    async fn ログイン待ちの途中で閉じられたら時間切れにしない() {
        let mut polls = 0;
        let outcome = wait_for_login(3, std::time::Duration::ZERO, || {
            polls += 1;
            if polls == 2 {
                LoginProbe::Closed
            } else {
                LoginProbe::Waiting
            }
        })
        .await;
        assert_eq!(outcome, LoginWait::Closed);
        assert_eq!(polls, 2);
    }

    #[cfg(desktop)]
    #[tokio::test]
    async fn 最後の確認でログインが終わっていれば完了になる() {
        let mut polls = 0;
        let outcome = wait_for_login(3, std::time::Duration::ZERO, || {
            polls += 1;
            if polls == 3 {
                LoginProbe::Home
            } else {
                LoginProbe::Waiting
            }
        })
        .await;
        assert_eq!(outcome, LoginWait::Home);
    }

    #[test]
    fn urlエンコード済みtwidから数値idを抽出する() {
        assert_eq!(
            parse_twid_user_id("u%3D1234567890"),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn urlデコード済みtwidから数値idを抽出する() {
        assert_eq!(
            parse_twid_user_id("u=1234567890"),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn 小文字エンコードのtwidからも数値idを抽出する() {
        assert_eq!(
            parse_twid_user_id("u%3d1234567890"),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn idが空のtwidはnoneを返す() {
        assert_eq!(parse_twid_user_id("u="), None);
    }

    #[test]
    fn idが数字以外を含むtwidはnoneを返す() {
        assert_eq!(parse_twid_user_id("u=abc"), None);
    }

    #[test]
    fn uプレフィックスが無いtwidはnoneを返す() {
        assert_eq!(parse_twid_user_id("1234567890"), None);
    }

    #[test]
    fn 空文字のtwidはnoneを返す() {
        assert_eq!(parse_twid_user_id(""), None);
    }

    #[test]
    fn twidを含むcookie列から数値idを抽出する() {
        let cookies = vec![("twid", "u=1234567890")];
        assert_eq!(
            twid_user_id_from_cookies(cookies),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn twidが無いcookie列はnoneを返す() {
        let cookies = vec![("ct0", "abc"), ("auth_token", "xyz")];
        assert_eq!(twid_user_id_from_cookies(cookies), None);
    }

    #[test]
    fn 複数cookieに紛れていてもtwidを抽出する() {
        let cookies = vec![
            ("ct0", "abc"),
            ("twid", "u%3D1234567890"),
            ("auth_token", "xyz"),
        ];
        assert_eq!(
            twid_user_id_from_cookies(cookies),
            Some("1234567890".to_string())
        );
    }

    #[test]
    fn twid値が不正な場合はnoneを返す() {
        let cookies = vec![("twid", "invalid")];
        assert_eq!(twid_user_id_from_cookies(cookies), None);
    }

    #[test]
    fn accounts配下のディレクトリは削除を許可する() {
        let root = Path::new("/data/app/accounts");
        assert!(is_safe_account_dir(
            Path::new("/data/app/accounts/account-abc"),
            root
        ));
    }

    #[test]
    fn accounts直下でないパスは拒否する() {
        let root = Path::new("/data/app/accounts");
        assert!(!is_safe_account_dir(Path::new("/data/app"), root));
        assert!(!is_safe_account_dir(Path::new("/etc"), root));
    }

    #[test]
    fn 親ディレクトリ参照を含むパスは拒否する() {
        let root = Path::new("/data/app/accounts");
        assert!(!is_safe_account_dir(
            Path::new("/data/app/accounts/../../../etc"),
            root
        ));
    }

    #[test]
    fn accountsルート自体は拒否する() {
        let root = Path::new("/data/app/accounts");
        assert!(!is_safe_account_dir(root, root));
    }

    #[test]
    fn externalカラムのデータフォルダは削除可能パスとして許可する() {
        let app_data = Path::new("/data/app");
        let dir = app_data.join("external_columns").join("column-abc123");
        assert!(is_safe_deletable_data_dir(&dir, app_data));
    }

    #[test]
    fn accounts配下のデータフォルダも削除可能パスとして許可する() {
        let app_data = Path::new("/data/app");
        let dir = app_data.join("accounts").join("account-abc");
        assert!(is_safe_deletable_data_dir(&dir, app_data));
    }

    #[test]
    fn アカウントのデータフォルダからアカウントidを取り出す() {
        let app_data = Path::new("/data/app");
        let dir = app_data.join("accounts").join("account-abc-123");
        assert_eq!(account_id_from_data_dir(&dir, app_data), Some("abc-123"));
    }

    #[test]
    fn アカウントのデータフォルダでなければアカウントidを取り出さない() {
        let app_data = Path::new("/data/app");
        let accounts = app_data.join("accounts");
        for path in [
            accounts.clone(),
            accounts.join("account-"),
            accounts.join("other"),
            accounts.join("account-abc").join("sub"),
            app_data.join("external_columns").join("column-abc"),
            app_data.join("external_columns").join("account-abc"),
        ] {
            assert_eq!(
                account_id_from_data_dir(&path, app_data),
                None,
                "path={path:?}"
            );
        }
    }

    #[test]
    fn 削除可能パスの検証は許可範囲外を拒否する() {
        let app_data = Path::new("/data/app");
        let ext = app_data.join("external_columns");
        let rejected = [
            ext.clone(),
            ext.join("column-a").join("sub"),
            ext.join("foo"),
            ext.join("column-.."),
            ext.join("column-a..b"),
            ext.join("column-"),
            app_data.join("other").join("column-a"),
            app_data.join("accounts"),
            app_data.to_path_buf(),
            Path::new("/etc").to_path_buf(),
            PathBuf::from(""),
        ];
        for path in rejected {
            assert!(
                !is_safe_deletable_data_dir(&path, app_data),
                "path={path:?}"
            );
        }
        let traversal = ext
            .join("..")
            .join("accounts")
            .join("x")
            .join("..")
            .join("..")
            .join("etc");
        assert!(!is_safe_deletable_data_dir(&traversal, app_data));
    }

    #[tokio::test]
    async fn 削除は二回失敗した後に成功すればokを返す() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let calls = AtomicU32::new(0);
        let result: Result<(), String> = retry_with_delay(
            DELETE_RETRY_MAX_ATTEMPTS,
            std::time::Duration::from_millis(0),
            || {
                let n = calls.fetch_add(1, Ordering::SeqCst);
                async move {
                    if n < 2 {
                        Err("locked".to_string())
                    } else {
                        Ok(())
                    }
                }
            },
        )
        .await;
        assert!(result.is_ok());
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn 全ての試行が失敗すれば最後のエラーを返す() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let calls = AtomicU32::new(0);
        let result: Result<(), String> = retry_with_delay(
            DELETE_RETRY_MAX_ATTEMPTS,
            std::time::Duration::from_millis(0),
            || {
                let n = calls.fetch_add(1, Ordering::SeqCst);
                async move { Err(format!("locked-{n}")) }
            },
        )
        .await;
        assert_eq!(
            result,
            Err(format!("locked-{}", DELETE_RETRY_MAX_ATTEMPTS - 1))
        );
        assert_eq!(calls.load(Ordering::SeqCst), DELETE_RETRY_MAX_ATTEMPTS);
    }

    #[tokio::test]
    async fn 削除は初回で成功すれば一回しか試行しない() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let calls = AtomicU32::new(0);
        let result: Result<(), String> = retry_with_delay(
            DELETE_RETRY_MAX_ATTEMPTS,
            std::time::Duration::from_millis(0),
            || {
                calls.fetch_add(1, Ordering::SeqCst);
                async move { Ok(()) }
            },
        )
        .await;
        assert!(result.is_ok());
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn 八文字以上のasciiのアカウントidは先頭八文字でラベルを作る() {
        assert_eq!(
            reauth_window_label("0123456789abcdef"),
            Ok(format!("{}01234567", labels::ADD_ACCOUNT_PREFIX))
        );
    }

    #[test]
    fn 八バイト未満のアカウントidのときはエラーになる() {
        assert!(reauth_window_label("abc").is_err());
    }

    #[test]
    fn 八バイト目がマルチバイト文字の途中になるアカウントidのときはエラーになる() {
        assert!(reauth_window_label("あいう").is_err());
    }

    #[test]
    fn 再認証完了payloadはアカウントとユーザーのidだけを含む() {
        let payload = ReauthCompletePayload {
            account_id: "acc-1".to_string(),
            x_user_id: Some("123".to_string()),
        };
        let json = serde_json::to_value(&payload).unwrap();
        // 保存先のパスは OS のユーザー名を含むため、全ウィンドウへ配るイベントには載せない
        assert_eq!(
            json,
            serde_json::json!({ "accountId": "acc-1", "xUserId": "123" })
        );
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            /// u= 形式・u%3D 形式のどちらも、任意の非負整数をそのままユーザーIDとして復元できる。
            #[test]
            fn 非負整数を含むtwid値から同じ数値idを復元できる(n in any::<u64>()) {
                let expected = Some(n.to_string());
                prop_assert_eq!(parse_twid_user_id(&format!("u={n}")), expected.clone());
                prop_assert_eq!(parse_twid_user_id(&format!("u%3D{n}")), expected);
            }

            /// u=/u%3D/u%3d のいずれのプレフィックスも持たない任意の文字列はnoneを返す。
            #[test]
            fn uプレフィックスを持たない文字列はnoneを返す(s in any::<String>()) {
                prop_assume!(
                    !s.starts_with("u=") && !s.starts_with("u%3D") && !s.starts_with("u%3d")
                );
                prop_assert_eq!(parse_twid_user_id(&s), None);
            }

            /// 任意の文字列でラベル生成を呼んでもpanicしない（Result型で必ず返る）。
            #[test]
            fn 任意の文字列でもラベル生成はpanicしない(s in any::<String>()) {
                let _ = reauth_window_label(&s);
            }

            /// 8バイト以上のASCII文字列なら常にOkになり、ラベルの末尾が先頭8文字と一致する。
            #[test]
            fn 八バイト以上のascii文字列は常に先頭八文字がラベル末尾になる(s in "[\x00-\x7f]{8,64}") {
                let result = reauth_window_label(&s);
                prop_assert!(result.is_ok());
                let label = result.unwrap();
                prop_assert_eq!(&label[label.len() - 8..], &s[..8]);
            }
        }
    }
}
