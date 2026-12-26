//! カラム WebView の作成・削除・リサイズ・Cookie 切替。
#[cfg(all(desktop, not(target_os = "linux")))]
use super::builder::account_child_webview;
#[cfg(target_os = "linux")]
use super::external_link;
#[cfg(desktop)]
use super::parse_url;
#[cfg(desktop)]
use crate::commands::media_preview;
use crate::commands::settings::ColumnData;
use crate::commands::settings_store::{column_script_settings_from, load_global_settings};
use crate::inject::{build_init_script, InitScriptParams};
#[cfg(any(target_os = "linux", windows))]
use crate::ipc_constants::events;
use crate::ipc_constants::labels;
use crate::state::AppState;
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "linux", windows))]
use tauri::Emitter;
#[cfg(desktop)]
use tauri::WebviewUrl;
use tauri::{AppHandle, Manager};
#[cfg(all(desktop, not(target_os = "linux")))]
use tauri::{LogicalPosition, LogicalSize};
#[cfg(windows)]
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, COREWEBVIEW2_PROCESS_FAILED_KIND,
    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};

fn webview_label(column_id: &str) -> String {
    format!("{}{}", labels::COLUMN_PREFIX, column_id)
}

/// カラム WebView のラベルからカラム ID を取り出す。カラムのラベルでなければ None。
#[cfg(any(target_os = "android", test))]
pub(crate) fn column_id_from_label(label: &str) -> Option<&str> {
    label
        .strip_prefix(labels::COLUMN_PREFIX)
        .filter(|id| !id.is_empty())
}

/// 追加時に「最新」タブ指定が記録された検索カラムの URL に付ける X の検索 URL パラメータ。
const SEARCH_LIVE_TAB_PARAM: &str = "f=live";

fn resolve_url(column: &ColumnData) -> String {
    match column.page_type.as_str() {
        "home" => match column.home_tab_name.as_deref().filter(|s| !s.is_empty()) {
            Some(tab) => format!("https://x.com/home?{}", urlencoding::encode(tab)),
            None => "https://x.com/home".to_string(),
        },
        "notifications" => "https://x.com/notifications".to_string(),
        "search" => {
            let base = format!(
                "https://x.com/search?q={}",
                urlencoding::encode(column.search_query.as_deref().unwrap_or(""))
            );
            if column.search_live_tab {
                format!("{base}&{SEARCH_LIVE_TAB_PARAM}")
            } else {
                base
            }
        }
        "list" => format!(
            "https://x.com/i/lists/{}",
            column.list_id.as_deref().unwrap_or("")
        ),
        "custom" => column
            .custom_url
            .clone()
            .unwrap_or_else(|| "https://x.com/home".to_string()),
        // external カラムはアカウント非依存・X非依存の任意サイト表示が目的のため、
        // custom_url 未指定時のフォールバックも X関連URLにせず about:blank にする。
        "external" => column
            .custom_url
            .clone()
            .unwrap_or_else(|| "about:blank".to_string()),
        // 投稿カラムは /home を表示し、inject(compose_only) でインライン投稿フォーム以外を隠す。
        // /compose/post は投稿完了時に遷移が発生しロック方式が破綻するため使わない。
        "compose" => "https://x.com/home".to_string(),
        _ => "https://x.com/home".to_string(),
    }
}

#[derive(serde::Deserialize)]
pub struct CreateWebviewArgs {
    pub column: ColumnData,
    #[serde(rename = "dataDirectory")]
    pub data_directory: String,
    pub x: f64,
    // Android は位置を show_column_webview で別に受け取るため、作成時の縦位置を使わない
    #[cfg(desktop)]
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 投稿フォームだけを表示する投稿専用カラムかどうかを判定する。
fn is_compose_column(column: &ColumnData) -> bool {
    column.page_type == "compose"
}

/// 投稿専用カラム（page_type == "compose"）ではインライン投稿フォームが本体機能のため、
/// ユーザーが `hideTweetInputEnabled` を true にしていても投稿欄を隠さない（常に false 扱い）。
/// それ以外のカラム種別では設定値をそのまま反映する。
fn effective_hide_tweet_input_enabled(column: &ColumnData) -> bool {
    if is_compose_column(column) {
        false
    } else {
        column.settings.hide_tweet_input_enabled
    }
}

/// 投稿専用カラムには縮小する対象のタイムラインが無いため、保存値に関わらず無効にする
/// （保存値は書き換えない）。
fn effective_small_image_enabled(column: &ColumnData) -> bool {
    !is_compose_column(column) && column.settings.small_image_enabled
}

/// 投稿専用カラムでは添付画像をぼかさないよう、保存値に関わらず無効にする
/// （保存値は書き換えない）。
fn effective_blur_image_enabled(column: &ColumnData) -> bool {
    !is_compose_column(column) && column.settings.blur_image_enabled
}

/// 「前回の境目へ戻る」ボタンの inject スクリプトを注入するカラム種別かどうかを判定する。
/// 対象はホームタイムライン（page_type == "home"）のみ。投稿カラム（page_type == "compose"）も
/// URL としては /home を表示するが、対象外（インライン投稿フォーム専用のため）。
fn is_return_to_last_read_target(column: &ColumnData) -> bool {
    column.page_type == "home"
}

/// 写真閲覧後のスクロール位置復元は、画像縮小表示が有効なときだけ有効にする。
/// 縮小表示がOFFのときは復元設定がONでも無効として扱う。
fn effective_scroll_pos_restore_enabled(column: &ColumnData) -> bool {
    column.settings.scroll_pos_restore_enabled && effective_small_image_enabled(column)
}

/// モバイルかつスワイプ切替領域が有効なときだけ、その高さ(px/dp)を返す。
/// それ以外（デスクトップ、またはモバイルでも無効時）は0を返し、
/// 「前回の続きへ戻る」ボタン等の下端位置補正に使う。
fn resolve_mobile_swipe_area_offset(
    is_mobile: bool,
    settings: &crate::commands::settings_store::ColumnScriptSettings,
) -> u32 {
    if is_mobile && settings.mobile_swipe_area_enabled {
        settings.mobile_swipe_area_height
    } else {
        0
    }
}

/// カラム WebView に注入する init script を、設定ストアの読み出しを含めて構築する。
/// desktop / mobile 双方の `create_column_webview` から呼ばれ、挙動差分は `is_mobile` のみ。
fn build_column_init_script(app: &AppHandle, column: &ColumnData, is_mobile: bool) -> String {
    let global_settings = load_global_settings(app);
    let script_settings = column_script_settings_from(&global_settings);
    let language = crate::commands::ui_language::current_ui_lang(app).as_code();
    build_init_script(&column_init_script_params(
        column,
        is_mobile,
        &script_settings,
        language,
    ))
}

/// カラム個別設定と全体設定（`ColumnScriptSettings`）から init script のパラメータを組み立てる純粋関数。
fn column_init_script_params<'a>(
    column: &'a ColumnData,
    is_mobile: bool,
    script_settings: &'a crate::commands::settings_store::ColumnScriptSettings,
    language: &'a str,
) -> InitScriptParams<'a> {
    InitScriptParams {
        is_mobile,
        hide_header_enabled: column.settings.hide_header_enabled,
        hide_tweet_input_enabled: effective_hide_tweet_input_enabled(column),
        show_custom_menu: column.settings.show_custom_menu,
        scroll_pos_restore_enabled: effective_scroll_pos_restore_enabled(column),
        video_auto_play_stop_enabled: script_settings.video_auto_play_stop_enabled,
        small_image_enabled: effective_small_image_enabled(column),
        small_image_width: &column.settings.small_image_width,
        blur_image_enabled: effective_blur_image_enabled(column),
        blur_image_amount: &column.settings.blur_image_amount,
        hide_ad_enabled: script_settings.hide_ad_enabled,
        hide_grok_button_enabled: script_settings.hide_grok_button_enabled,
        api_rate_limit_monitor_enabled: script_settings.api_rate_limit_monitor_enabled,
        emoji_font_fix_enabled: cfg!(target_os = "linux"),
        image_popup_enabled: script_settings.image_popup_enabled,
        video_popup_enabled: script_settings.video_popup_enabled,
        media_preview_enabled: script_settings.media_preview_enabled,
        custom_css: &column.settings.custom_css,
        visible_links: &column.settings.visible_links,
        ng_words: &column.settings.ng_words,
        global_ng_words: &script_settings.global_ng_words,
        repost_hidden_user_ids: &column.settings.repost_hidden_user_ids,
        global_repost_hidden_user_ids: &script_settings.global_repost_hidden_user_ids,
        whitelist_enabled: column.settings.whitelist_enabled,
        whitelist_words: &column.settings.whitelist_words,
        // 投稿カラム（/home 表示）ではインライン投稿フォーム以外を隠す。
        compose_only_enabled: is_compose_column(column),
        minimal_injection: column.page_type == "external",
        return_to_last_read_included: is_return_to_last_read_target(column),
        return_to_last_read_enabled: column.settings.return_to_last_read_enabled,
        mobile_swipe_area_offset: resolve_mobile_swipe_area_offset(is_mobile, script_settings),
        language,
    }
}

/// column_id がファイルパスとして安全か（パス区切り文字・親ディレクトリ参照を含まないか）を判定する。
/// IPC 経由で任意の文字列を受け取る `column_id` に対するパストラバーサル対策の純粋関数部分。
pub(super) const EXTERNAL_COLUMNS_DIR: &str = "external_columns";
pub(super) const EXTERNAL_COLUMN_DIR_PREFIX: &str = "column-";

fn is_safe_column_id(column_id: &str) -> bool {
    !column_id.is_empty()
        && !column_id.contains('/')
        && !column_id.contains('\\')
        && !column_id.contains("..")
}

/// external カラム（アカウント非依存の任意URLカラム）専用のデータディレクトリのパスを組み立てる
/// （存在確認・作成は行わない純粋関数）。column_id は IPC 経由で任意の文字列を受け取るため、
/// パストラバーサル対策として `is_safe_column_id` を満たさない値は `None` を返す。
fn external_column_data_dir(app_data: &Path, column_id: &str) -> Option<PathBuf> {
    if !is_safe_column_id(column_id) {
        return None;
    }
    Some(
        app_data
            .join(EXTERNAL_COLUMNS_DIR)
            .join(format!("{EXTERNAL_COLUMN_DIR_PREFIX}{column_id}")),
    )
}

/// `external_column_data_dir` が組み立てる形
/// （`<app_data>/external_columns/column-<安全なID>`）と完全に一致するパスか。
/// 字句的判定（存在確認しない）。親ディレクトリ参照・深い階層・別ディレクトリは拒否する。
pub(crate) fn is_external_column_data_dir(path: &Path, app_data: &Path) -> bool {
    use std::path::Component;
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let Some(id) = name.strip_prefix(EXTERNAL_COLUMN_DIR_PREFIX) else {
        return false;
    };
    is_safe_column_id(id) && path.parent() == Some(app_data.join(EXTERNAL_COLUMNS_DIR).as_path())
}

/// 削除できたら None、再試行しても消せなければ削除予定に登録すべきパス文字列を返す。
/// 削除処理 `remove` は注入できる（テストで失敗を再現するため）。
async fn delete_external_dir_with_retry<F>(
    data_dir: &Path,
    attempts: u32,
    interval: std::time::Duration,
    remove: F,
) -> Option<String>
where
    F: Fn(&Path) -> std::io::Result<()>,
{
    let result = crate::commands::account::retry_with_delay(attempts, interval, || async {
        if data_dir.exists() {
            remove(data_dir)
        } else {
            Ok(())
        }
    })
    .await;
    match result {
        Ok(()) => None,
        Err(e) => {
            log::warn!(
                "[delete_external_column_data] failed after retries {}: {e}",
                data_dir.display()
            );
            Some(data_dir.to_string_lossy().to_string())
        }
    }
}

/// 削除予定に登録すべきパスを決める。消せなかったときのほか、消せても作り直されうるときも登録する。
fn external_dir_to_schedule(
    undeleted: Option<String>,
    data_dir: &Path,
    may_reappear: bool,
) -> Option<String> {
    undeleted.or_else(|| may_reappear.then(|| data_dir.to_string_lossy().into_owned()))
}

/// external カラム（アカウント非依存の任意URLカラム）専用のデータディレクトリを解決する。
/// カラムIDごとに固有のディレクトリを作成し、WebView のセッション（Cookie等）を
/// 他のカラム・アカウントと完全に分離する。
#[tauri::command]
pub async fn get_external_column_data_directory(
    caller: tauri::Webview,
    app: AppHandle,
    column_id: String,
) -> Result<String, String> {
    crate::commands::require_main_caller(&caller)?;
    if !is_safe_column_id(&column_id) {
        return Err("invalid column id".to_string());
    }
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let data_dir = external_column_data_dir(&app_data, &column_id)
        .ok_or_else(|| "invalid column id".to_string())?;
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    Ok(data_dir.to_string_lossy().to_string())
}

/// external カラム専用のデータディレクトリを削除する。column_id から Rust 側でパスを
/// 組み立てるため、呼び出し元（TS 側）は任意パスを直接指定できない。ディレクトリが
/// 存在しない場合は何もしない（カラム追加前にキャンセルされた場合など）。
/// WebView2 は破棄直後もフォルダを掴むことがあるため再試行し、それでも消せなければ
/// 削除予定に登録すべきパスを返す。Linux では、消せても WebKit が作り直しうるため必ず返す。
#[tauri::command]
pub async fn delete_external_column_data(
    caller: tauri::Webview,
    app: AppHandle,
    column_id: String,
) -> Result<Option<String>, String> {
    crate::commands::require_main_caller(&caller)?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let data_dir = external_column_data_dir(&app_data, &column_id)
        .ok_or_else(|| "invalid column id".to_string())?;
    let undeleted = delete_external_dir_with_retry(
        &data_dir,
        crate::commands::account::DELETE_RETRY_MAX_ATTEMPTS,
        crate::commands::account::DELETE_RETRY_INTERVAL,
        |p| std::fs::remove_dir_all(p),
    )
    .await;
    // 消せなければ削除予定に載せ、次の起動の再実行（delete_account_data）でやり直す
    #[cfg(target_os = "android")]
    let undeleted = undeleted.or_else(|| {
        let failed = super::external_leftovers::forget_session(&app_data, &data_dir).err()?;
        log::warn!("[delete_external_column_data] failed to forget the session: {failed}");
        Some(data_dir.to_string_lossy().into_owned())
    });
    Ok(external_dir_to_schedule(
        undeleted,
        &data_dir,
        crate::commands::account::DELETED_DIR_MAY_REAPPEAR,
    ))
}

/// WebView2 のプロセスの異常終了のうち、カラム全体が表示できなくなり作り直しが要るものか。
/// 応答なしは自然に戻りうるため、iframe・GPU などはカラムの表示が残るか WebView2 が自分で
/// 立て直すため対象にしない。ブラウザプロセスの終了は、同じフォルダを使う全カラムに届く。
#[cfg(windows)]
fn is_column_process_gone(kind: COREWEBVIEW2_PROCESS_FAILED_KIND) -> bool {
    kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
        || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
}

/// カラム WebView のフォーカスとプロセスの異常終了を TS 側へ知らせる。
/// フォーカスは column-webview-focused で、当たったカラムの未読バッジを消すために使う。
/// 異常終了は Linux と同じ column-webview-crashed で、カラムを作り直すために使う。
#[cfg(windows)]
fn watch_column_events(webview: &tauri::Webview, app: &AppHandle, label: &str, column_id: &str) {
    let focus_app = app.clone();
    let focus_column_id = column_id.to_string();
    let crash_app = app.clone();
    let crash_label = label.to_string();
    let crash_column_id = column_id.to_string();
    let _ = webview.with_webview(move |platform_webview| {
        let controller = platform_webview.controller();
        let mut token: i64 = 0;
        let handler =
            webview2_com::FocusChangedEventHandler::create(Box::new(move |_sender, _args| {
                let _ = focus_app.emit(events::COLUMN_WEBVIEW_FOCUSED, &focus_column_id);
                Ok(())
            }));
        unsafe {
            let _ = controller.add_GotFocus(&handler, &mut token);
        }
        watch_column_process(&controller, crash_app, crash_label, crash_column_id);
    });
}

/// カラムのプロセスの異常終了を column-webview-crashed で TS 側へ知らせる。
#[cfg(windows)]
fn watch_column_process(
    controller: &ICoreWebView2Controller,
    app: AppHandle,
    label: String,
    column_id: String,
) {
    let handler =
        webview2_com::ProcessFailedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            unsafe { args.ProcessFailedKind(&mut kind)? };
            if is_column_process_gone(kind) {
                log::warn!("[column] WebView2 process failed: kind={}", kind.0);
                media_preview::source_gone(&app, &label);
                let _ = app.emit(events::COLUMN_WEBVIEW_CRASHED, &column_id);
            }
            Ok(())
        }));
    let mut token: i64 = 0;
    let subscribed = unsafe {
        controller
            .CoreWebView2()
            .and_then(|core| core.add_ProcessFailed(&handler, &mut token))
    };
    if let Err(e) = subscribed {
        log::warn!("[column] failed to watch the WebView2 process: {e}");
    }
}

#[cfg(desktop)]
#[tauri::command]
pub async fn create_column_webview(
    caller: tauri::Webview,
    app: AppHandle,
    args: CreateWebviewArgs,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let url = resolve_url(&args.column);
    let label = webview_label(&args.column.id);
    // 作成の途中で同じカラムの作成・削除が重ならないようにする（戻るまで持つ）
    let state = app.state::<AppState>();
    let _operation = state.column_operations.acquire(&label).await;
    let data_dir = PathBuf::from(&args.data_directory);
    // 作り直し（再読み込み）は拡大表示を閉じる。以後の配置の変化を比べる基準も記録する
    media_preview::source_gone(&app, &label);
    media_preview::source_bounds(&app, &label, args.x, args.y, args.width, args.height);

    let init_script = build_column_init_script(&app, &args.column, false);

    // parent() は &WebviewWindow を要求するため、Linux では get_webview_window を使う。
    // 非Linux の場合は一般の Window を取得して add_child を呼び出す。
    #[cfg(target_os = "linux")]
    let window = app
        .get_webview_window(labels::MAIN)
        .ok_or("main window not found")?;
    #[cfg(not(target_os = "linux"))]
    let window = app
        .get_window(labels::MAIN)
        .ok_or("main window not found")?;

    // On Linux, window.add_child() places WebViews into a GTK VBox which ignores
    // position/size parameters. Instead, create an undecorated WebviewWindow at the
    // correct screen coordinates (main window inner position + column logical offset).
    #[cfg(target_os = "linux")]
    {
        let scale = window.scale_factor().unwrap_or(1.0);
        let inner_pos = window.inner_position().map_err(|e| e.to_string())?;
        let screen_x = inner_pos.x as f64 / scale + args.x;
        let screen_y = inner_pos.y as f64 / scale + args.y;
        // visible(false) で非表示のまま作成し、起動完了後の recalculateAllBounds で
        // 正しい座標に配置してから表示する。WM がウィンドウ位置を確定する前に
        // 誤った座標で可視化され WebKit WebProcess が不正状態で起動するのを防ぐ
        // （空白カラム対策）。parent() の transient-for で常にメインより前面に維持する。
        let webview_window =
            tauri::WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parse_url(&url)?))
                .initialization_script(&init_script)
                .on_new_window(external_link::new_window_handler(app.clone()))
                .disable_drag_drop_handler()
                .data_directory(data_dir)
                .decorations(false)
                .skip_taskbar(true)
                .visible(false)
                .position(screen_x, screen_y)
                .inner_size(args.width.max(1.0), args.height.max(1.0))
                .parent(&window)
                .map_err(|e| e.to_string())?
                .build()
                .map_err(|e| e.to_string())?;

        // WebKitGTK の WebProcess がクラッシュ（白画面/フリーズ）したら検知して
        // フロントへ通知する。TS 側が当該カラムの WebView を再生成して復旧する。
        let crash_app = app.clone();
        let crash_column_id = args.column.id.clone();
        let crash_label = label.clone();
        // カラム WebView が OS フォーカスを得たら column-webview-focused を emit する。
        // TS 側はこれを listen して、フォーカスが当たったカラムの未読バッジを自動的に消す。
        let focus_app = app.clone();
        let focus_column_id = args.column.id.clone();
        let _ = webview_window.with_webview(move |platform_webview| {
            use gtk::prelude::WidgetExt;
            use webkit2gtk::WebViewExt;
            let webview = platform_webview.inner();
            webview.connect_web_process_terminated(move |_webview, _reason| {
                media_preview::source_gone(&crash_app, &crash_label);
                let _ = crash_app.emit(events::COLUMN_WEBVIEW_CRASHED, &crash_column_id);
            });
            webview.connect_focus_in_event(move |_widget, _event| {
                let _ = focus_app.emit(events::COLUMN_WEBVIEW_FOCUSED, &focus_column_id);
                gtk::glib::Propagation::Proceed
            });
        });
    }

    #[cfg(not(target_os = "linux"))]
    let child_webview = {
        let builder = account_child_webview(
            &app,
            &label,
            WebviewUrl::External(parse_url(&url)?),
            &init_script,
            data_dir,
        );
        window
            .add_child(
                builder,
                LogicalPosition::new(args.x, args.y),
                LogicalSize::new(args.width, args.height),
            )
            .map_err(|e| e.to_string())?
    };

    #[cfg(windows)]
    watch_column_events(&child_webview, &app, &label, &args.column.id);

    let mut registry = state.registry.lock().expect("registry mutex poisoned");
    registry.register(
        label,
        args.column.id.clone(),
        args.column.account_id.clone(),
        args.data_directory.clone(),
    );
    drop(registry);

    // Windows: 拡張機能をこのカラムのプロファイルへ同期する。カラム作成のレスポンスを遅らせないよう
    // 別タスクで実行し、WebView2 側に Add / Remove があったときだけ再読込する。
    // 同一 data_directory のカラムが同時に作られても、service 側の直列化 Mutex により
    // 2 回目以降は差分ゼロで即終了する。external カラムはアカウントではないため同期しない。
    #[cfg(windows)]
    if args.column.page_type != "external" {
        let sync_app = app.clone();
        let sync_webview = child_webview.clone();
        let sync_data_directory = args.data_directory.clone();
        tauri::async_runtime::spawn(async move {
            match crate::commands::extensions::service::reconcile_webview(
                &sync_app,
                &sync_webview,
                &sync_data_directory,
            )
            .await
            {
                Ok(true) => {
                    if let Err(e) = sync_webview.reload() {
                        log::warn!("[extensions] failed to reload the column: {e}");
                    }
                }
                Ok(false) => {}
                Err(e) => log::warn!("[extensions] failed to sync when creating the column: {e}"),
            }
        });
    }

    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn create_column_webview(
    caller: tauri::Webview,
    app: AppHandle,
    args: CreateWebviewArgs,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let url = resolve_url(&args.column);
    let label = webview_label(&args.column.id);
    // 作成の途中で同じカラムの作成・削除が重ならないようにする（戻るまで持つ）
    let state = app.state::<AppState>();
    let _operation = state.column_operations.acquire(&label).await;

    let init_script = build_column_init_script(&app, &args.column, true);

    // Android では Tauri WebviewWindowBuilder を使わず、
    // ネイティブ Android WebView を content FrameLayout のオーバーレイとして追加する。
    // これにより setContentView によるメイン WebView の上書きを回避し、
    // React MobileTabBar が画面下部に常時表示される。
    #[cfg(target_os = "android")]
    {
        let visible = args.x >= 0.0;
        crate::android_bridge::create_column_webview(
            &label,
            &url,
            args.width as i32,
            args.height as i32,
            &init_script,
            visible,
            &args.column.account_id,
        )?;
    }

    let mut registry = state.registry.lock().expect("registry mutex poisoned");
    registry.register(
        label,
        args.column.id.clone(),
        args.column.account_id.clone(),
        args.data_directory.clone(),
    );

    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
pub async fn remove_column_webview(
    caller: tauri::Webview,
    app: AppHandle,
    column_id: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let label = webview_label(&column_id);
    // 作成の途中で同じカラムの作成・削除が重ならないようにする（戻るまで持つ）
    let state = app.state::<AppState>();
    let _operation = state.column_operations.acquire(&label).await;
    media_preview::source_gone(&app, &label);

    // On Linux, column WebViews are WebviewWindows; on other platforms they are child Webviews.
    if let Some(window) = app.get_webview_window(&label) {
        window.close().map_err(|e| e.to_string())?;
    } else if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }

    let mut registry = state.registry.lock().expect("registry mutex poisoned");
    registry.unregister(&label);

    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn remove_column_webview(
    caller: tauri::Webview,
    app: AppHandle,
    column_id: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let label = webview_label(&column_id);
    // 作成の途中で同じカラムの作成・削除が重ならないようにする（戻るまで持つ）
    let state = app.state::<AppState>();
    let _operation = state.column_operations.acquire(&label).await;

    #[cfg(target_os = "android")]
    {
        if let Err(e) = crate::android_bridge::remove_column_webview(&label) {
            log::warn!("failed to remove the native column webview: {e}");
        }
    }

    let mut registry = state.registry.lock().expect("registry mutex poisoned");
    registry.unregister(&label);

    Ok(())
}

#[derive(serde::Deserialize)]
pub struct ResizeBounds {
    #[serde(rename = "columnId")]
    pub column_id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[cfg(desktop)]
#[tauri::command]
pub async fn resize_column_webview(
    caller: tauri::Webview,
    app: AppHandle,
    bounds: ResizeBounds,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let label = webview_label(&bounds.column_id);
    // ダイアログの表示・横スクロール・並べ替え・幅変更はすべてここを通る
    media_preview::source_bounds(
        &app,
        &label,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
    );

    // On Linux, column WebViews are undecorated WebviewWindows. Reposition by computing
    // screen coordinates from the main window's current inner position each time,
    // so columns stay in sync even after the main window is moved.
    #[cfg(target_os = "linux")]
    if let Some(webview_window) = app.get_webview_window(&label) {
        let window = app
            .get_window(labels::MAIN)
            .ok_or("main window not found")?;
        let scale = window.scale_factor().unwrap_or(1.0);
        let inner_pos = window.inner_position().map_err(|e| e.to_string())?;
        let inner_size = window.inner_size().map_err(|e| e.to_string())?;
        let win_logical_width = inner_size.width as f64 / scale;

        let screen_y = inner_pos.y as f64 / scale + bounds.y;

        // 幅クリップ（左右対称）: ウィンドウは常に x>=0 に配置し、はみ出し分だけ幅を縮める。
        // Linux WM がウィンドウを画面内にクランプするため負位置クリップ（案A）は使えない。
        // x_offset は常に 0 以上。完全に画面外のときのみ非表示にする。
        let layout = linux_column_layout(bounds.x, bounds.width, win_logical_width);
        // is_visible はイベントループ処理済みの状態を返すため、直前の hide / show 要求が
        // 未処理だとずれうる（その場合も当て直しが 1 回増減するだけで悪化はしない）。
        let was_visible = webview_window.is_visible().unwrap_or(false);
        let (x_offset, vis_width) = layout.unwrap_or((0.0, 1.0));
        let screen_x = inner_pos.x as f64 / scale + x_offset;
        let geometry = linux_column_geometry(screen_x, screen_y, vis_width, bounds.height);
        let ops = linux_column_window_ops(layout.is_some(), was_visible);
        // tao の hide / show 要求（チャネル経由）と main-thread クロージャの実行順序は保証されない
        // ため、Hide / SetBounds / Show をすべて同じクロージャ内で GTK を直接操作して順に行う。
        let ww = webview_window.clone();
        webview_window
            .run_on_main_thread(move || {
                use gtk::prelude::*;
                let Ok(gtk_window) = ww.gtk_window() else {
                    return;
                };
                for op in ops {
                    match op {
                        LinuxColumnWindowOp::Hide => gtk_window.hide(),
                        // show 前に reposition してフラッシュ回避（既存コメント方針を踏襲）
                        LinuxColumnWindowOp::SetBounds => {
                            let g = geometry;
                            // GTK3 は move を即時送信し resize をアイドル時まで遅らせるため、別々に
                            // 送ると移動時点の旧幅で WM（Mutter）が画面内へ位置を補正してしまう。
                            // GTK 側の要求サイズ・位置も更新したうえで、GdkWindow へ位置と幅を
                            // 1 回でまとめて送る。
                            gtk_window.resize(g.width, g.height);
                            gtk_window.move_(g.x, g.y);
                            if let Some(gdk_window) = gtk_window.window() {
                                gdk_window.move_resize(g.x, g.y, g.width, g.height);
                            }
                        }
                        // tao の show と同じ
                        LinuxColumnWindowOp::Show => gtk_window.show_all(),
                    }
                }
            })
            .map_err(|e| e.to_string())?;
    }

    #[cfg(not(target_os = "linux"))]
    if let Some(webview) = app.get_webview(&label) {
        // Windows / macOS: WebView は親ウィンドウの add_child で配置されるため、
        // 親ウィンドウのクライアント領域でクリップされる。Sidebar は廃止され
        // 横方向 TopBar に置き換わったため、左端クリップは不要。
        webview
            .set_bounds(tauri::Rect {
                position: LogicalPosition::new(bounds.x, bounds.y).into(),
                size: LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)).into(),
            })
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn resize_column_webview(
    caller: tauri::Webview,
    _app: AppHandle,
    bounds: ResizeBounds,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let label = webview_label(&bounds.column_id);

    #[cfg(target_os = "android")]
    {
        if bounds.x >= 0.0 {
            if let Err(e) = crate::android_bridge::show_column_webview(
                &label,
                bounds.x as i32,
                bounds.y as i32,
                bounds.width as i32,
                bounds.height as i32,
            ) {
                log::warn!("failed to show the native column webview: {e}");
            }
        } else if let Err(e) = crate::android_bridge::hide_column_webview(&label) {
            log::warn!("failed to hide the native column webview: {e}");
        }
    }

    Ok(())
}

/// アクティブカラムのアカウントに CookieManager を切り替える（Android / Profile API 非対応端末のみ）。
/// setActiveColumn から resize_column_webview より先に呼ばれ、正しいアカウントで WebView が動作する。
#[tauri::command]
pub async fn set_column_cookies(
    caller: tauri::Webview,
    #[allow(non_snake_case, unused_variables)] accountId: String,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    #[cfg(target_os = "android")]
    {
        crate::android_bridge::set_account_cookies(&accountId)?;
    }
    Ok(())
}

/// Linux カラムの表示レイアウトを計算する純粋関数（幅クリップ・左右対称）。
///
/// 戻り値:
/// - `None`               : カラムを hide する（完全に画面外）
/// - `Some((x_offset, vis_width))` : screen_x = inner_pos.x/scale + x_offset で配置し、
///   幅 vis_width で表示する。x_offset は常に 0 以上（負にならない）。
///
/// ウィンドウは常に x>=0 に配置し、はみ出した分だけ幅を縮める（左右対称クリップ）。
/// Linux の WM はウィンドウ X 座標を画面内にクランプするため、負位置クリップ（案A）は使えない。
/// 左端はみ出し時: x_offset=0、vis_width=bounds_x+bounds_width（はみ出した左側分だけ縮む）。
/// 右端はみ出し時: x_offset=bounds_x、vis_width=win_logical_width-bounds_x（幅を縮める）。
#[cfg(target_os = "linux")]
fn linux_column_layout(
    bounds_x: f64,
    bounds_width: f64,
    win_logical_width: f64,
) -> Option<(f64, f64)> {
    // ウィンドウ配置の論理X（常に 0 以上）
    let left = bounds_x.max(0.0);
    // 可視領域の右端を win_logical_width でクリップ
    let right = (bounds_x + bounds_width).min(win_logical_width);
    // 可視幅が 0 以下なら完全に画面外（左または右）
    if right - left <= 0.0 {
        return None;
    }
    // f64 の加算精度で right-left が bounds_width をわずかに超える場合があるため
    // .min(bounds_width) で要求幅を超えないことを厳密に保証する。
    let vis_width = (right - left).min(bounds_width).max(1.0);
    Some((left, vis_width))
}

/// Linux カラムウィンドウへ適用する操作。
#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LinuxColumnWindowOp {
    Hide,
    SetBounds,
    Show,
}

/// Linux カラムウィンドウへ適用する操作列を決める純粋関数。
///
/// - 完全に画面外（`visible_in_window == false`）: 非表示にするだけ（位置・幅は設定しない）
/// - 直前まで表示中: 表示前に位置・幅を 1 回設定して表示する（フラッシュ回避）
/// - 直前まで非表示: 上に加え、表示後にもう一度位置・幅を設定する。
///   WM によっては map 前（非表示中）の位置指定を無視して map 時に位置を決め直すため。
#[cfg(target_os = "linux")]
fn linux_column_window_ops(
    visible_in_window: bool,
    was_visible: bool,
) -> &'static [LinuxColumnWindowOp] {
    use LinuxColumnWindowOp::*;
    match (visible_in_window, was_visible) {
        (false, _) => &[Hide],
        (true, true) => &[SetBounds, Show],
        (true, false) => &[SetBounds, Show, SetBounds],
    }
}

/// Linux カラムウィンドウへ適用する位置・サイズ（GTK の論理ピクセル、整数）。
#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LinuxColumnGeometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

/// 配置計算の結果（論理ピクセル、f64）を GTK へ渡す整数へ丸める。幅と高さは最小 1。
#[cfg(target_os = "linux")]
fn linux_column_geometry(
    screen_x: f64,
    screen_y: f64,
    width: f64,
    height: f64,
) -> LinuxColumnGeometry {
    LinuxColumnGeometry {
        x: screen_x.round() as i32,
        y: screen_y.round() as i32,
        width: (width.round() as i32).max(1),
        height: (height.round() as i32).max(1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn 描画かブラウザのプロセスが終了したときだけカラムの異常終了として扱う() {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        for kind in [
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        ] {
            assert!(is_column_process_gone(kind), "{kind:?}");
        }
        for kind in [
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
            COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_UTILITY_PROCESS_EXITED,
        ] {
            assert!(!is_column_process_gone(kind), "{kind:?}");
        }
    }

    #[test]
    fn 外部カラムのデータフォルダ判定は許可形のみ通す() {
        let app_data = Path::new("/data/app");
        let ext = app_data.join("external_columns");
        assert!(is_external_column_data_dir(
            &ext.join("column-abc123"),
            app_data
        ));
        let rejected = [
            ext.clone(),
            ext.join("column-a").join("sub"),
            ext.join("foo"),
            ext.join("column-.."),
            ext.join("column-a..b"),
            ext.join("column-"),
            app_data.join("other").join("column-a"),
            app_data.join("accounts").join("column-a"),
            PathBuf::from("/etc"),
            PathBuf::from(""),
            ext.join("..")
                .join("accounts")
                .join("x")
                .join("..")
                .join("..")
                .join("column-a"),
        ];
        for path in rejected {
            assert!(
                !is_external_column_data_dir(&path, app_data),
                "path={path:?}"
            );
        }
    }

    #[tokio::test]
    async fn 外部カラムのデータフォルダが存在すれば削除されnoneを返す() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("external_columns").join("column-a");
        std::fs::create_dir_all(dir.join("Default")).unwrap();
        std::fs::write(dir.join("Default").join("Cookies"), b"x").unwrap();
        let result = delete_external_dir_with_retry(&dir, 5, std::time::Duration::ZERO, |p| {
            std::fs::remove_dir_all(p)
        })
        .await;
        assert_eq!(result, None);
        assert!(!dir.exists());
    }

    #[tokio::test]
    async fn 外部カラムのデータフォルダが元から無ければnoneを返す() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("external_columns").join("column-none");
        let result = delete_external_dir_with_retry(&dir, 5, std::time::Duration::ZERO, |p| {
            std::fs::remove_dir_all(p)
        })
        .await;
        assert_eq!(result, None);
    }

    #[test]
    fn 作り直されうる環境では外部カラムのフォルダを削除できても予定に載せるパスを返す() {
        let dir = Path::new("/app/external_columns/column-a");
        assert_eq!(
            external_dir_to_schedule(None, dir, true),
            Some("/app/external_columns/column-a".to_string())
        );
        assert_eq!(external_dir_to_schedule(None, dir, false), None);
    }

    #[test]
    fn 外部カラムのフォルダを消せなければ環境によらず予定に載せるパスを返す() {
        let dir = Path::new("/app/external_columns/column-a");
        for may_reappear in [true, false] {
            assert_eq!(
                external_dir_to_schedule(Some("undeleted".to_string()), dir, may_reappear),
                Some("undeleted".to_string())
            );
        }
    }

    #[tokio::test]
    async fn 使用中で二回失敗した後に削除できればnoneを返す() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("column-a");
        std::fs::create_dir_all(&dir).unwrap();
        let calls = AtomicU32::new(0);
        let result = delete_external_dir_with_retry(
            &dir,
            crate::commands::account::DELETE_RETRY_MAX_ATTEMPTS,
            std::time::Duration::ZERO,
            |p| {
                if calls.fetch_add(1, Ordering::SeqCst) < 2 {
                    Err(std::io::Error::other("locked"))
                } else {
                    std::fs::remove_dir_all(p)
                }
            },
        )
        .await;
        assert_eq!(result, None);
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn 全ての再試行が失敗したらフォルダのパスをsomeで返す() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("column-a");
        std::fs::create_dir_all(&dir).unwrap();
        let calls = AtomicU32::new(0);
        let result = delete_external_dir_with_retry(
            &dir,
            crate::commands::account::DELETE_RETRY_MAX_ATTEMPTS,
            std::time::Duration::ZERO,
            |_| {
                calls.fetch_add(1, Ordering::SeqCst);
                Err(std::io::Error::other("locked"))
            },
        )
        .await;
        assert_eq!(result, Some(dir.to_string_lossy().to_string()));
        assert_eq!(
            calls.load(Ordering::SeqCst),
            crate::commands::account::DELETE_RETRY_MAX_ATTEMPTS
        );
    }
    use crate::commands::settings::ColumnSettings;

    fn column(page_type: &str) -> ColumnData {
        ColumnData {
            id: "c1".into(),
            account_id: "a1".into(),
            page_type: page_type.into(),
            custom_url: None,
            home_tab_name: None,
            search_query: None,
            search_live_tab: false,
            list_id: None,
            width: 400.0,
            order: 0,
            label: None,
            settings: serde_json::from_str::<ColumnSettings>(
                r#"{"autoReloadEnabled":true,"autoReloadInterval":600,"hideHeaderEnabled":true,"hideTweetInputEnabled":true,"customCSS":""}"#,
            )
            .unwrap(),
            grid_row: 1,
            grid_col: 1,
            height_mode: "auto".into(),
            height_value: None,
            height_unit: None,
        }
    }

    #[test]
    fn resolve_url_home_without_tab() {
        assert_eq!(resolve_url(&column("home")), "https://x.com/home");
    }

    #[test]
    fn resolve_url_home_with_tab_appends_query() {
        let mut col = column("home");
        col.home_tab_name = Some("フォロー中".into());
        assert!(resolve_url(&col).starts_with("https://x.com/home?"));
    }

    #[test]
    fn resolve_url_notifications() {
        assert_eq!(
            resolve_url(&column("notifications")),
            "https://x.com/notifications"
        );
    }

    #[test]
    fn resolve_url_search_encodes_query() {
        let mut col = column("search");
        col.search_query = Some("rust lang".into());
        assert_eq!(resolve_url(&col), "https://x.com/search?q=rust%20lang");
    }

    fn live_search_column(query: Option<&str>) -> ColumnData {
        let mut col = column("search");
        col.search_query = query.map(String::from);
        col.search_live_tab = true;
        col
    }

    #[test]
    fn resolve_url_search最新タブ指定ありは最新タブ指定を含む() {
        assert_eq!(
            resolve_url(&live_search_column(Some("rust"))),
            "https://x.com/search?q=rust&f=live"
        );
    }

    #[test]
    fn resolve_url_search最新タブ指定なしの既存カラムは従来のurlのまま() {
        let mut col = column("search");
        col.search_query = Some("東京 天気".into());
        assert_eq!(
            resolve_url(&col),
            "https://x.com/search?q=%E6%9D%B1%E4%BA%AC%20%E5%A4%A9%E6%B0%97"
        );
    }

    #[test]
    fn resolve_url_search最新タブ指定ありはアンパサンドを含むクエリでもf_liveが独立したパラメータになる(
    ) {
        let url = resolve_url(&live_search_column(Some("a&f=top")));
        assert_eq!(url, "https://x.com/search?q=a%26f%3Dtop&f=live");
        let params: Vec<&str> = url
            .strip_prefix("https://x.com/search?")
            .expect("search URL は固定プレフィックスで始まる")
            .split('&')
            .collect();
        assert_eq!(params, vec!["q=a%26f%3Dtop", "f=live"]);
    }

    #[test]
    fn resolve_url_search最新タブ指定ありは空白と日本語を含むクエリでも最新タブ指定が末尾に付く() {
        assert_eq!(
            resolve_url(&live_search_column(Some("東京 天気"))),
            "https://x.com/search?q=%E6%9D%B1%E4%BA%AC%20%E5%A4%A9%E6%B0%97&f=live"
        );
    }

    #[test]
    fn resolve_url_search最新タブ指定ありはクエリ未指定でも最新タブ指定を含む() {
        assert_eq!(
            resolve_url(&live_search_column(None)),
            "https://x.com/search?q=&f=live"
        );
    }

    #[test]
    fn resolve_url_検索以外のカラム種別は最新タブ指定が立っていても最新タブ指定を含まない() {
        for page_type in [
            "home",
            "notifications",
            "list",
            "custom",
            "external",
            "compose",
            "unknown",
        ] {
            let mut col = column(page_type);
            col.search_live_tab = true;
            col.custom_url = Some("https://x.com/i/bookmarks".into());
            col.list_id = Some("123".into());
            col.home_tab_name = Some("フォロー中".into());
            assert!(
                !resolve_url(&col).contains("f=live"),
                "page_type={page_type} の URL に f=live が含まれている"
            );
        }
    }

    #[test]
    fn column_data_searchlivetabを持たない保存済みjsonはfalseとして読み込まれる() {
        let mut json = serde_json::to_value(column("search")).unwrap();
        json.as_object_mut().unwrap().remove("searchLiveTab");
        let restored: ColumnData = serde_json::from_value(json).unwrap();
        assert!(!restored.search_live_tab);
    }

    #[test]
    fn column_data_searchlivetabはcamelcaseのjsonキーで読み書きされる() {
        let json = serde_json::to_value(live_search_column(Some("rust"))).unwrap();
        assert_eq!(json["searchLiveTab"], serde_json::Value::Bool(true));
        let restored: ColumnData = serde_json::from_value(json).unwrap();
        assert!(restored.search_live_tab);
    }

    #[test]
    fn resolve_url_search保存して復元した最新タブ指定つきカラムも最新タブで開かれる() {
        let saved = serde_json::to_string(&live_search_column(Some("rust"))).unwrap();
        let restored: ColumnData = serde_json::from_str(&saved).unwrap();
        assert_eq!(resolve_url(&restored), "https://x.com/search?q=rust&f=live");
    }

    #[test]
    fn resolve_url_search保存して復元した最新タブ指定なしカラムは従来のurlのまま() {
        let mut col = column("search");
        col.search_query = Some("rust".into());
        let saved = serde_json::to_string(&col).unwrap();
        let restored: ColumnData = serde_json::from_str(&saved).unwrap();
        assert_eq!(resolve_url(&restored), "https://x.com/search?q=rust");
    }

    #[test]
    fn resolve_url_custom_uses_custom_url() {
        let mut col = column("custom");
        col.custom_url = Some("https://x.com/i/bookmarks".into());
        assert_eq!(resolve_url(&col), "https://x.com/i/bookmarks");
    }

    #[test]
    fn resolve_url_external_uses_custom_url() {
        let mut col = column("external");
        col.custom_url = Some("https://example.com".into());
        assert_eq!(resolve_url(&col), "https://example.com");
    }

    #[test]
    fn resolve_url_externalはcustom_url未指定時about_blankを返す() {
        assert_eq!(resolve_url(&column("external")), "about:blank");
    }

    #[test]
    fn resolve_url_composeはhomeを返す() {
        assert_eq!(resolve_url(&column("compose")), "https://x.com/home");
    }

    #[test]
    fn resolve_url_unknown_falls_back_to_home() {
        assert_eq!(resolve_url(&column("unknown")), "https://x.com/home");
    }

    #[test]
    fn webview_label_uses_column_prefix() {
        assert_eq!(webview_label("abc"), "column-abc");
    }

    #[test]
    fn カラムのラベルからカラムidを取り出す() {
        assert_eq!(column_id_from_label("column-abc-123"), Some("abc-123"));
    }

    #[test]
    fn カラム以外のラベルからはカラムidを取り出さない() {
        assert_eq!(column_id_from_label("popup-abc"), None);
        assert_eq!(column_id_from_label("main"), None);
        assert_eq!(column_id_from_label("abc"), None);
    }

    #[test]
    fn id部分が空のラベルからはカラムidを取り出さない() {
        assert_eq!(column_id_from_label("column-"), None);
        assert_eq!(column_id_from_label(""), None);
    }

    #[test]
    fn effective_hide_tweet_input_enabledはcomposeカラムでtrue設定を無視してfalseになる() {
        let mut col = column("compose");
        col.settings.hide_tweet_input_enabled = true;
        assert!(!effective_hide_tweet_input_enabled(&col));
    }

    #[test]
    fn effective_hide_tweet_input_enabledはhomeカラムでtrue設定がそのまま反映される() {
        let mut col = column("home");
        col.settings.hide_tweet_input_enabled = true;
        assert!(effective_hide_tweet_input_enabled(&col));
    }

    #[test]
    fn effective_hide_tweet_input_enabledはhomeカラムでfalse設定がそのまま反映される() {
        let mut col = column("home");
        col.settings.hide_tweet_input_enabled = false;
        assert!(!effective_hide_tweet_input_enabled(&col));
    }

    #[test]
    fn effective_scroll_pos_restore_enabledは縮小表示onかつ復元onでtrueになる() {
        let mut col = column("home");
        col.settings.small_image_enabled = true;
        col.settings.scroll_pos_restore_enabled = true;
        assert!(effective_scroll_pos_restore_enabled(&col));
    }

    #[test]
    fn effective_scroll_pos_restore_enabledは縮小表示offなら復元onでもfalseになる() {
        let mut col = column("home");
        col.settings.small_image_enabled = false;
        col.settings.scroll_pos_restore_enabled = true;
        assert!(!effective_scroll_pos_restore_enabled(&col));
    }

    #[test]
    fn effective_scroll_pos_restore_enabledは復元offなら縮小表示onでもfalseになる() {
        let mut col = column("home");
        col.settings.small_image_enabled = true;
        col.settings.scroll_pos_restore_enabled = false;
        assert!(!effective_scroll_pos_restore_enabled(&col));
    }

    #[test]
    fn is_return_to_last_read_targetはhomeカラムでtrueになる() {
        assert!(is_return_to_last_read_target(&column("home")));
    }

    #[test]
    fn is_return_to_last_read_targetはhome以外のカラムでfalseになる() {
        for page_type in [
            "compose",
            "notifications",
            "search",
            "list",
            "custom",
            "external",
        ] {
            assert!(
                !is_return_to_last_read_target(&column(page_type)),
                "page_type={page_type} はfalseになるはず"
            );
        }
    }

    fn script_settings(
        mobile_swipe_area_enabled: bool,
        mobile_swipe_area_height: u32,
    ) -> crate::commands::settings_store::ColumnScriptSettings {
        crate::commands::settings_store::ColumnScriptSettings {
            video_auto_play_stop_enabled: false,
            hide_ad_enabled: false,
            hide_grok_button_enabled: false,
            api_rate_limit_monitor_enabled: false,
            image_popup_enabled: false,
            video_popup_enabled: false,
            media_preview_enabled: false,
            global_ng_words: vec![],
            global_repost_hidden_user_ids: vec![],
            mobile_swipe_area_enabled,
            mobile_swipe_area_height,
        }
    }

    fn image_settings_column(page_type: &str) -> ColumnData {
        let mut col = column(page_type);
        col.settings.small_image_enabled = true;
        col.settings.blur_image_enabled = true;
        col.settings.scroll_pos_restore_enabled = true;
        col
    }

    #[test]
    fn 画像の設定がオンで保存された投稿カラムでも画像ブラーは適用されない() {
        let col = image_settings_column("compose");
        let settings = script_settings(true, 28);
        let params = column_init_script_params(&col, false, &settings, "ja");
        assert!(!params.blur_image_enabled);
        assert!(col.settings.blur_image_enabled);
    }

    #[test]
    fn 画像の設定がオンで保存された投稿カラムでも画像縮小は適用されない() {
        let col = image_settings_column("compose");
        let settings = script_settings(true, 28);
        let params = column_init_script_params(&col, false, &settings, "ja");
        assert!(!params.small_image_enabled);
        assert!(col.settings.small_image_enabled);
    }

    #[test]
    fn 画像縮小が適用されない投稿カラムでは写真閲覧後のスクロール位置復元も無効になる() {
        let col = image_settings_column("compose");
        let settings = script_settings(true, 28);
        let params = column_init_script_params(&col, false, &settings, "ja");
        assert!(!params.scroll_pos_restore_enabled);
    }

    #[test]
    fn 画像の設定がオンのホームカラムではこれまでどおり適用される() {
        let col = image_settings_column("home");
        let settings = script_settings(true, 28);
        let params = column_init_script_params(&col, false, &settings, "ja");
        assert!(params.blur_image_enabled);
        assert!(params.small_image_enabled);
        assert!(params.scroll_pos_restore_enabled);
    }

    #[test]
    fn 全体設定の拡大表示の値が起動スクリプトの設定へ伝わる() {
        let home = column("home");
        for enabled in [true, false] {
            let mut settings = script_settings(true, 28);
            settings.media_preview_enabled = enabled;
            let params = column_init_script_params(&home, false, &settings, "ja");
            assert_eq!(params.media_preview_enabled, enabled);
        }
    }

    #[test]
    fn 全体設定のgrokボタン非表示がonのとき起動スクリプトの設定へ伝わる() {
        let mut settings = script_settings(true, 28);
        settings.hide_grok_button_enabled = true;
        let home = column("home");
        let params = column_init_script_params(&home, false, &settings, "ja");
        assert!(params.hide_grok_button_enabled);
    }

    #[test]
    fn 全体設定のgrokボタン非表示がoffのとき起動スクリプトの設定でも無効になる() {
        let mut settings = script_settings(true, 28);
        settings.hide_grok_button_enabled = false;
        let home = column("home");
        let params = column_init_script_params(&home, false, &settings, "ja");
        assert!(!params.hide_grok_button_enabled);
    }

    #[test]
    fn resolve_mobile_swipe_area_offsetはモバイルかつ有効なとき高さを返す() {
        assert_eq!(
            resolve_mobile_swipe_area_offset(true, &script_settings(true, 28)),
            28
        );
    }

    #[test]
    fn resolve_mobile_swipe_area_offsetはモバイルでも無効なとき0を返す() {
        assert_eq!(
            resolve_mobile_swipe_area_offset(true, &script_settings(false, 28)),
            0
        );
    }

    #[test]
    fn resolve_mobile_swipe_area_offsetはデスクトップでは有効でも0を返す() {
        assert_eq!(
            resolve_mobile_swipe_area_offset(false, &script_settings(true, 28)),
            0
        );
    }

    #[test]
    fn is_safe_column_idは通常のuuidを許可する() {
        assert!(is_safe_column_id("550e8400-e29b-41d4-a716-446655440000"));
    }

    #[test]
    fn is_safe_column_idはスラッシュを含む値を拒否する() {
        assert!(!is_safe_column_id("abc/def"));
    }

    #[test]
    fn is_safe_column_idはバックスラッシュを含む値を拒否する() {
        assert!(!is_safe_column_id("abc\\def"));
    }

    #[test]
    fn is_safe_column_idは親ディレクトリ参照を含む値を拒否する() {
        assert!(!is_safe_column_id("../../etc/passwd"));
    }

    #[test]
    fn is_safe_column_idは空文字を拒否する() {
        assert!(!is_safe_column_id(""));
    }

    #[test]
    fn external_column_data_dirは有効なidでexternal_columns配下のパスを返す() {
        let app_data = Path::new("/data/app");
        assert_eq!(
            external_column_data_dir(app_data, "abc-123"),
            Some(PathBuf::from("/data/app/external_columns/column-abc-123"))
        );
    }

    #[test]
    fn external_column_data_dirはスラッシュを含むidでnoneを返す() {
        let app_data = Path::new("/data/app");
        assert_eq!(external_column_data_dir(app_data, "abc/def"), None);
    }

    #[test]
    fn external_column_data_dirは親ディレクトリ参照を含むidでnoneを返す() {
        let app_data = Path::new("/data/app");
        assert_eq!(external_column_data_dir(app_data, "../../etc/passwd"), None);
    }

    #[test]
    fn external_column_data_dirは空文字のidでnoneを返す() {
        let app_data = Path::new("/data/app");
        assert_eq!(external_column_data_dir(app_data, ""), None);
    }

    #[cfg(target_os = "linux")]
    #[allow(non_snake_case)]
    mod linux_layout {
        use super::super::linux_column_layout;
        use super::super::{linux_column_window_ops, LinuxColumnWindowOp};

        use super::super::{linux_column_geometry, LinuxColumnGeometry};

        #[test]
        fn 位置と幅は配置計算の結果を整数に丸めた値になる() {
            assert_eq!(
                linux_column_geometry(1750.4, 137.6, 170.5, 1050.0),
                LinuxColumnGeometry {
                    x: 1750,
                    y: 138,
                    width: 171,
                    height: 1050
                }
            );
        }

        #[test]
        fn 幅と高さは1未満にならない() {
            let g = linux_column_geometry(0.0, 0.0, 0.2, 0.0);
            assert_eq!((g.width, g.height), (1, 1));
        }

        #[test]
        fn 表示中のカラムの位置と幅は1回の指定でまとめて適用する() {
            let source = include_str!("column.rs");
            let body = source
                .split("\n#[cfg(test)]\nmod tests {")
                .next()
                .and_then(|s| s.split("pub async fn resize_column_webview").nth(1))
                .and_then(|s| s.split("#[cfg(not(target_os = \"linux\"))]").next())
                .expect("resize_column_webview の Linux 分岐が見つからない");
            assert!(body.contains("move_resize("));
            assert!(!body.contains("set_position("));
            assert!(!body.contains("set_size("));
        }

        #[test]
        fn 画面外で非表示だったカラムが画面内に戻るときは表示後に位置と幅を当て直す() {
            use LinuxColumnWindowOp::*;
            assert_eq!(
                linux_column_window_ops(true, false),
                &[SetBounds, Show, SetBounds]
            );
        }

        #[test]
        fn もともと表示中のカラムは位置と幅を1回だけ設定する() {
            use LinuxColumnWindowOp::*;
            assert_eq!(linux_column_window_ops(true, true), &[SetBounds, Show]);
        }

        #[test]
        fn 画面外に出たカラムは非表示にし位置と幅は設定しない() {
            use LinuxColumnWindowOp::*;
            assert_eq!(linux_column_window_ops(false, true), &[Hide]);
            assert_eq!(linux_column_window_ops(false, false), &[Hide]);
        }

        #[test]
        fn 左端はみ出しはx_offsetが0でvis_widthがはみ出し分だけ縮む() {
            // bounds_x が負だが右側は表示範囲内 → x_offset=0、幅はみ出し分だけ縮小（幅クリップ・左右対称）
            let result = linux_column_layout(-100.0, 400.0, 1000.0);
            assert_eq!(result, Some((0.0, 300.0)));
        }

        #[test]
        fn 右端はみ出しはvis_widthがwin_logical_widthとbounds_xの差にクリップされる() {
            // bounds_x + bounds_width > win_logical_width → 右端のみクリップ
            let result = linux_column_layout(800.0, 400.0, 1000.0);
            assert_eq!(result, Some((800.0, 200.0)));
        }

        #[test]
        fn 完全に左の場合はNoneを返す() {
            // bounds_x + bounds_width <= 0.0 → 完全に画面外（左）
            let result = linux_column_layout(-400.0, 400.0, 1000.0);
            assert_eq!(result, None);
        }

        #[test]
        fn 完全に右の場合はNoneを返す() {
            // bounds_x >= win_logical_width → 完全に画面外（右）
            let result = linux_column_layout(1000.0, 400.0, 1000.0);
            assert_eq!(result, None);
        }

        #[test]
        fn ウィンドウ内に完全収容の場合はbounds_xとbounds_widthをそのまま返す() {
            // 左右どちらにもはみ出さない → bounds_x と bounds_width をそのまま返す
            let result = linux_column_layout(100.0, 400.0, 1000.0);
            assert_eq!(result, Some((100.0, 400.0)));
        }

        /// 回帰防止: 左端カラムが「全幅のまま左端に居座り、完全に画面外になるまで縮まない」
        /// デグレード（負の screen_x を指定して WM クランプされる案A）を捕捉する。
        /// 左へスクロールが進む（bounds_x が小さくなる）ほど x_offset は常に 0、
        /// vis_width は単調に縮み、全幅(400)で居座らないことを保証する。
        #[test]
        fn 左端カラムは全幅で居座らずスクロールが進むほど幅が縮む() {
            let width = 400.0;
            let win = 1000.0;
            // bounds_x: -50 → -150 → -250 と左へはみ出していくケース
            let r1 = linux_column_layout(-50.0, width, win).expect("一部可視なので表示");
            let r2 = linux_column_layout(-150.0, width, win).expect("一部可視なので表示");
            let r3 = linux_column_layout(-250.0, width, win).expect("一部可視なので表示");

            // x_offset は常に 0（WM クランプを受ける負位置にしない）
            assert_eq!(r1.0, 0.0);
            assert_eq!(r2.0, 0.0);
            assert_eq!(r3.0, 0.0);

            // 全幅(400)で居座らない＝デグレードしていないこと
            assert!(r1.1 < width, "vis_width={} が全幅のまま居座っている", r1.1);
            // はみ出すほど幅は単調に縮む
            assert!(
                r1.1 > r2.1,
                "{} は {} より大きいはず（縮小が進む）",
                r1.1,
                r2.1
            );
            assert!(
                r2.1 > r3.1,
                "{} は {} より大きいはず（縮小が進む）",
                r2.1,
                r3.1
            );

            // 具体値: width - |x| に一致
            assert_eq!(r1, (0.0, 350.0));
            assert_eq!(r2, (0.0, 250.0));
            assert_eq!(r3, (0.0, 150.0));
        }

        /// 回帰防止: 右端カラムが「全幅のまま右端に居座り、縮まない」デグレードを捕捉する。
        /// 右へはみ出しが進む（bounds_x が大きくなる）ほど x_offset は bounds_x のまま、
        /// vis_width は win_logical_width - bounds_x で単調に縮み、全幅(400)で居座らないことを保証する。
        #[test]
        fn 右端カラムは全幅で居座らずはみ出しが進むほど幅が縮む() {
            let width = 400.0;
            let win = 1000.0;
            // bounds_x: 650 → 750 → 850 と右へはみ出していくケース（いずれも x+width > win）
            let r1 = linux_column_layout(650.0, width, win).expect("一部可視なので表示");
            let r2 = linux_column_layout(750.0, width, win).expect("一部可視なので表示");
            let r3 = linux_column_layout(850.0, width, win).expect("一部可視なので表示");

            // x_offset は bounds_x のまま（右端は位置を動かさず幅だけクリップ）
            assert_eq!(r1.0, 650.0);
            assert_eq!(r2.0, 750.0);
            assert_eq!(r3.0, 850.0);

            // 全幅(400)で居座らない＝デグレードしていないこと
            assert!(r1.1 < width, "vis_width={} が全幅のまま居座っている", r1.1);
            // はみ出すほど幅は単調に縮む
            assert!(
                r1.1 > r2.1,
                "{} は {} より大きいはず（縮小が進む）",
                r1.1,
                r2.1
            );
            assert!(
                r2.1 > r3.1,
                "{} は {} より大きいはず（縮小が進む）",
                r2.1,
                r3.1
            );

            // 具体値: win - bounds_x に一致
            assert_eq!(r1, (650.0, 350.0));
            assert_eq!(r2, (750.0, 250.0));
            assert_eq!(r3, (850.0, 150.0));
        }
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            /// 検索クエリは URL エンコードされて埋め込まれ、デコードすると元の値に戻る（ラウンドトリップ）。
            #[test]
            fn resolve_url_search_query_roundtrips(query in any::<String>(), live in any::<bool>()) {
                let mut col = column("search");
                col.search_query = Some(query.clone());
                col.search_live_tab = live;
                let url = resolve_url(&col);
                let rest = url
                    .strip_prefix("https://x.com/search?q=")
                    .expect("search URL は固定プレフィックスで始まる");
                let encoded = if live {
                    rest.strip_suffix("&f=live").expect("最新タブ指定ありの URL は f=live で終わる")
                } else {
                    rest
                };
                let decoded = urlencoding::decode(encoded)
                    .expect("エンコード結果は常にデコード可能")
                    .into_owned();
                prop_assert_eq!(decoded, query);
            }

            /// どんな検索クエリでも、f=live は最新タブ指定ありのときだけ独立した 2 つ目のパラメータとして付く。
            #[test]
            fn resolve_url_search_live_param_only_when_flagged(query in any::<String>(), live in any::<bool>()) {
                let mut col = column("search");
                col.search_query = Some(query);
                col.search_live_tab = live;
                let url = resolve_url(&col);
                let params: Vec<&str> = url
                    .strip_prefix("https://x.com/search?")
                    .expect("search URL は固定プレフィックスで始まる")
                    .split('&')
                    .collect();
                prop_assert!(params[0].starts_with("q="));
                if live {
                    prop_assert_eq!(params.len(), 2);
                    prop_assert_eq!(params[1], "f=live");
                } else {
                    prop_assert_eq!(params.len(), 1);
                }
            }

            /// どの page_type・どんな入力でも、生成 URL は常に https:// スキームになる。
            #[test]
            fn resolve_url_always_https(
                page_type in prop::sample::select(vec![
                    "home", "notifications", "search", "list", "custom", "unknown",
                ]),
                value in any::<String>(),
            ) {
                let mut col = column(page_type);
                col.home_tab_name = Some(value.clone());
                col.search_query = Some(value.clone());
                col.list_id = Some(value.clone());
                // custom は URL をそのまま使うため、http(s) の値を与える
                col.custom_url = Some(format!("https://x.com/{value}"));
                let url = resolve_url(&col);
                prop_assert!(url.starts_with("https://"));
            }
        }
    }

    /// linux_column_layout のプロパティテスト（Linux 専用関数のため Linux ガード）。
    ///
    /// ジェネレータ範囲を有限値に制約する理由:
    ///   - f64 の `any::<f64>()` は NaN・±inf を含み、比較演算や算術演算が
    ///     不定動作を引き起こすため、有限区間のみを対象とする。
    ///   - `bounds_x`: 画面外への移動を含む実用範囲として ±10000 論理ピクセル。
    ///   - `bounds_width` / `win_logical_width`: 1 以上の正値（幅ゼロや負幅は
    ///     プロダクトコードの呼び出し側で保証済み）、上限 5000 は超大型ディスプレイ相当。
    #[cfg(target_os = "linux")]
    #[allow(non_snake_case)]
    mod linux_properties {
        use super::super::linux_column_layout;
        use proptest::prelude::*;

        proptest! {
            /// 表示されるときx_offsetは常にbounds_xを0でクランプした値である。
            ///
            /// linux_column_layout が Some を返す場合、x_offset は max(bounds_x, 0.0) に等しい。
            /// 左端はみ出し時は 0 に、それ以外は bounds_x をそのまま返す（幅クリップ・左右対称）。
            #[test]
            fn 表示されるときx_offsetは常にbounds_xを0でクランプした値である(
                bounds_x in -10000.0f64..10000.0,
                bounds_width in 1.0f64..5000.0,
                win_logical_width in 1.0f64..5000.0,
            ) {
                if let Some((x_offset, _)) = linux_column_layout(bounds_x, bounds_width, win_logical_width) {
                    prop_assert_eq!(x_offset, bounds_x.max(0.0));
                }
            }

            /// 表示されるときx_offsetは常に0以上である。
            ///
            /// Linux WM がウィンドウを画面内にクランプするため、x_offset が負になると
            /// WM クランプによってウィンドウが意図しない位置に配置される。
            /// この不変条件により WM クランプを受けないことを保証する。
            #[test]
            fn 表示されるときx_offsetは常に0以上である(
                bounds_x in -10000.0f64..10000.0,
                bounds_width in 1.0f64..5000.0,
                win_logical_width in 1.0f64..5000.0,
            ) {
                if let Some((x_offset, _)) = linux_column_layout(bounds_x, bounds_width, win_logical_width) {
                    prop_assert!(x_offset >= 0.0, "x_offset={x_offset} は 0.0 未満（WM クランプが発生する）");
                }
            }

            /// 表示されるときvis_widthは常に1以上である。
            ///
            /// WebView のサイズが 0 以下になると GTK がエラーを起こすため、
            /// vis_width は必ず 1.0 以上でなければならない。`.max(1.0)` による保証の不変条件。
            #[test]
            fn 表示されるときvis_widthは常に1以上である(
                bounds_x in -10000.0f64..10000.0,
                bounds_width in 1.0f64..5000.0,
                win_logical_width in 1.0f64..5000.0,
            ) {
                if let Some((_, vis_width)) = linux_column_layout(bounds_x, bounds_width, win_logical_width) {
                    prop_assert!(vis_width >= 1.0, "vis_width={vis_width} は 1.0 未満");
                }
            }

            /// bounds_widthが1以上ならvis_widthはbounds_width以下にクリップされる。
            ///
            /// 右端クリップは幅を「縮小のみ」する。入力より大きい幅を返すことはなく、
            /// カラムがウィンドウ右端を越えて表示されないことを保証する。
            #[test]
            fn bounds_widthが1以上ならvis_widthはbounds_width以下にクリップされる(
                bounds_x in -10000.0f64..10000.0,
                bounds_width in 1.0f64..5000.0,
                win_logical_width in 1.0f64..5000.0,
            ) {
                if let Some((_, vis_width)) = linux_column_layout(bounds_x, bounds_width, win_logical_width) {
                    prop_assert!(
                        vis_width <= bounds_width,
                        "vis_width={vis_width} が bounds_width={bounds_width} を超えている"
                    );
                }
            }

            /// Noneを返すのは完全に画面外のときだけである。
            ///
            /// None（WebView を hide）の条件と、実際の戻り値の双方向一致を検証する。
            /// カラムが部分的にでも表示範囲に入っている場合は必ず Some を返す。
            #[test]
            fn Noneを返すのは完全に画面外のときだけである(
                bounds_x in -10000.0f64..10000.0,
                bounds_width in 1.0f64..5000.0,
                win_logical_width in 1.0f64..5000.0,
            ) {
                let result = linux_column_layout(bounds_x, bounds_width, win_logical_width);
                let is_out_of_screen =
                    bounds_x + bounds_width <= 0.0 || bounds_x >= win_logical_width;
                prop_assert_eq!(
                    result.is_none(),
                    is_out_of_screen,
                    "bounds_x={}, bounds_width={}, win_logical_width={}: result={:?}, is_out_of_screen={}",
                    bounds_x, bounds_width, win_logical_width, result, is_out_of_screen
                );
            }
        }
    }
}
