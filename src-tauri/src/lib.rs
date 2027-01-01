mod acl_contract;
#[cfg(target_os = "android")]
mod android_bridge;
mod commands;
mod http_tls;
mod inject;
mod ipc_constants;
#[cfg(all(desktop, target_os = "linux"))]
mod linux_codec_env;
#[cfg(all(desktop, target_os = "linux"))]
mod linux_display;
#[cfg(all(desktop, target_os = "linux"))]
mod linux_ime_cursor;
#[cfg(all(desktop, target_os = "linux"))]
mod linux_window_focus;
#[cfg(test)]
mod log_language_contract;
mod state;
mod video;

#[cfg(desktop)]
use commands::settings_file::APP_SETTINGS_KEY;
use commands::settings_file::SETTINGS_FILE;
#[cfg(desktop)]
use commands::window_geometry::{is_on_any_monitor, MonitorRect};
use state::AppState;
use tauri::Manager;
#[cfg(desktop)]
use tauri::{PhysicalPosition, PhysicalSize};
#[cfg(desktop)]
use tauri_plugin_store::StoreExt;

/// `settings`（`appSettings` ストア全体）の `globalSettings.windowBounds` だけを
/// `bounds` に差し替えた新しい値を返す純粋関数。
///
/// `accounts` / `columns` / `globalSettings` 内の他フィールド（`customCSS`,
/// `ngWords` など）には一切触れない。`settings` がオブジェクトでない場合や
/// `globalSettings` が存在しない・オブジェクトでない場合も panic せず、
/// 空オブジェクトから安全に構築する。
#[cfg(desktop)]
fn merge_window_bounds(
    settings: serde_json::Value,
    bounds: serde_json::Value,
) -> serde_json::Value {
    let mut settings = match settings {
        serde_json::Value::Object(map) => serde_json::Value::Object(map),
        _ => serde_json::json!({}),
    };
    let root = settings
        .as_object_mut()
        .expect("settings was just normalized into an object");
    let global = root
        .entry("globalSettings")
        .or_insert_with(|| serde_json::json!({}));
    if !global.is_object() {
        *global = serde_json::json!({});
    }
    global
        .as_object_mut()
        .expect("global was just normalized into an object")
        .insert("windowBounds".to_string(), bounds);
    settings
}

/// 終了時に保存するウィンドウ領域を決める純粋関数。
///
/// - 位置は枠を含むウィンドウ左上（`outer_position`）。`set_position` が外側左上基準のため。
/// - サイズは枠を含まない内側（`inner_size`）。`set_size` が内側（クライアント領域）サイズを
///   設定するため、枠込みの値を保存すると復元のたびに枠分だけ大きくなる。
/// - 最小化中は座標が画面外（Windows では -32000 付近）・サイズが極小になるため `None`
///   （保存せず前回の保存値を維持する）。
#[cfg(desktop)]
fn window_bounds_to_save(
    outer_position: (i32, i32),
    inner_size: (u32, u32),
    is_minimized: bool,
) -> Option<serde_json::Value> {
    if is_minimized {
        return None;
    }
    Some(serde_json::json!({
        "x": outer_position.0 as f64,
        "y": outer_position.1 as f64,
        "width": inner_size.0 as f64,
        "height": inner_size.1 as f64,
    }))
}

/// メインウィンドウを閉じるときに、他ウィンドウをどう片付けるかの計画。
#[cfg(desktop)]
#[derive(Debug, PartialEq, Eq, Default)]
struct WindowsToCloseOnMainExit {
    /// `destroy()` で確実に破棄するもの（`prevent_close` で `close()` が効かない常駐ウィンドウ）。
    destroy: Vec<String>,
    /// `close()` で閉じるもの。
    close: Vec<String>,
}

/// メイン終了時の後始末対象をラベルから決める純粋関数。
///
/// - コンポーズ(`compose-`): 全 OS で destroy（常駐のため close() が効かない）
/// - 拡大表示(`media-preview`): 全 OS で destroy（非表示のまま使い回すため残すと終了しない）
/// - ポップアップ(`popup-`): 全デスクトップ OS で close（独立 WebviewWindow）
/// - 拡張機能ページ(`extension-`)・アカウント追加と再認証(`add-account-`): 同上。残すとプロセスが終わらず、
///   二重起動の検出に掛かって起動し直せなくなる
/// - カラム(`column-`): Linux のみ close（Windows/macOS は親ウィンドウの子 WebView）
/// - それ以外（`main` 等）は対象外
#[cfg(desktop)]
fn windows_to_close_on_main_exit<'a>(
    labels: impl IntoIterator<Item = &'a str>,
    is_linux: bool,
) -> WindowsToCloseOnMainExit {
    use crate::ipc_constants::labels as prefix;

    let mut plan = WindowsToCloseOnMainExit::default();
    for label in labels {
        if label.starts_with(prefix::COMPOSE_PREFIX) || label == prefix::MEDIA_PREVIEW {
            plan.destroy.push(label.to_string());
        } else if label.starts_with(prefix::POPUP_PREFIX)
            || label.starts_with(prefix::EXTENSION_PREFIX)
            || label.starts_with(prefix::ADD_ACCOUNT_PREFIX)
            || (is_linux && label.starts_with(prefix::COLUMN_PREFIX))
        {
            plan.close.push(label.to_string());
        }
    }
    plan
}

/// 保存済みサイズから復元時に `set_size` へ渡す内側サイズを求める純粋関数（最小 600x400 にクランプ）。
#[cfg(desktop)]
fn restored_inner_size(width: f64, height: f64) -> (u32, u32) {
    (width.max(600.0) as u32, height.max(400.0) as u32)
}

/// 保存済みの設定から、復元するウィンドウ領域を取り出す純粋関数。未保存・解析不能なら `None`。
#[cfg(desktop)]
fn window_bounds_to_restore(
    stored: Option<serde_json::Value>,
) -> Option<crate::commands::settings::WindowBounds> {
    use crate::commands::settings::{parse_stored_settings, ParsedSettings};

    match parse_stored_settings(stored) {
        ParsedSettings::Loaded(settings) => Some(settings.global_settings.window_bounds),
        ParsedSettings::Missing | ParsedSettings::Invalid { .. } => None,
    }
}

/// 保存済みのウィンドウ位置・サイズをメインウィンドウへ復元する。
/// 設定が未保存・解析不能、またはメインウィンドウが無い場合は何もしない。
#[cfg(desktop)]
fn restore_window_bounds(app: &tauri::App) -> Result<(), String> {
    if commands::display_mode::is_native() {
        restore_native_window_size(app.handle());
        return Ok(());
    }
    let store = app.store(SETTINGS_FILE).map_err(|e| e.to_string())?;
    let Some(wb) = window_bounds_to_restore(store.get(APP_SETTINGS_KEY)) else {
        return Ok(());
    };
    let Some(window) = app.get_webview_window(crate::ipc_constants::labels::MAIN) else {
        return Ok(());
    };
    let monitors: Vec<MonitorRect> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            (
                pos.x as f64,
                pos.y as f64,
                size.width as f64,
                size.height as f64,
            )
        })
        .collect();
    if is_on_any_monitor(wb.x, wb.y, &monitors) {
        let _ = window.set_position(PhysicalPosition::new(wb.x as i32, wb.y as i32));
    }
    let (clamped_w, clamped_h) = restored_inner_size(wb.width, wb.height);
    let _ = window.set_size(PhysicalSize::new(clamped_w, clamped_h));
    Ok(())
}

/// ネイティブ描画（Wayland）で記憶した大きさを復元する。位置はデスクトップ環境が決める。
#[cfg(desktop)]
fn restore_native_window_size(app: &tauri::AppHandle) {
    use commands::native_size::{saved, SizeKey};

    let (Some(size), Some(window)) = (
        saved(app, SizeKey::Main),
        app.get_window(crate::ipc_constants::labels::MAIN),
    ) else {
        return;
    };
    let (width, height) = restored_inner_size(size.width, size.height);
    let _ = window.set_size(tauri::LogicalSize::new(width, height));
}

#[cfg(desktop)]
fn save_window_bounds(window: &tauri::Window) {
    if commands::display_mode::is_native() {
        commands::native_size::record(window, commands::native_size::SizeKey::Main);
        return;
    }
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    // 取得失敗は「最小化ではない」扱いにする（保存を止めて古い値が残り続けるより安全）
    let minimized = window.is_minimized().unwrap_or(false);
    let Some(bounds) = window_bounds_to_save((pos.x, pos.y), (size.width, size.height), minimized)
    else {
        return;
    };
    let Ok(store) = window.app_handle().store(SETTINGS_FILE) else {
        return;
    };
    let merge = || {
        let settings = store
            .get(APP_SETTINGS_KEY)
            .unwrap_or_else(|| serde_json::json!({}));
        store.set(APP_SETTINGS_KEY, merge_window_bounds(settings, bounds));
        Ok(())
    };
    let app = window.app_handle();
    let saved: Result<(), String> =
        crate::commands::settings_file::change_and_save_store(app, &store, merge, |()| {}, |e| e);
    if let Err(e) = saved {
        log::error!("failed to save window bounds: {e}");
    }
}

/// opener プラグインの自動クリックスクリプト（全フレームで target=_blank を IPC に変換する）を有効にするか。
///
/// デスクトップでは別オリジン iframe から IPC が ACL 拒否され既定動作だけ潰れるため無効にし、
/// 新規ウィンドウ要求を `on_new_window` で処理する。mobile は従来どおり有効。
fn opener_js_links_on_click() -> bool {
    cfg!(mobile)
}

/// メインウィンドウ終了（`CloseRequested`）時の後始末。追跡解除 → 常駐ウィンドウの破棄・クローズの順で行う。
#[cfg(desktop)]
fn on_main_window_close_requested(window: &tauri::Window) {
    // 以降に閉じるポップアップは、使い回しのために保持しない（保持中のものも閉じる）
    crate::commands::webview::popup_keep::begin_exit(window.app_handle());
    save_window_bounds(window);
    // ポップアップを閉じる（= 個別の CloseRequested が走る）前に、終了時に記憶する 1 つを記憶して終了中にする。
    crate::commands::webview::popup_bounds::record_on_main_exit(window.app_handle());

    // アプリ終了処理に入る前に、公式設定ポップアップの追跡を止める。
    // 終了時にポップアップが道連れで閉じられても OFFICIAL_SETTINGS_POPUP_CLOSED を
    // 誤って emit させないため。
    {
        let state = window.app_handle().state::<AppState>();
        *state
            .official_settings_popup_label
            .lock()
            .expect("official_settings_popup_label mutex poisoned") = None;
    }

    // 閉じる対象のウィンドウは純粋関数で選定する。
    // - 常駐コンポーズは CloseRequested を prevent_close + hide で握るため close() では
    //   閉じられず、非表示のまま残ってアプリ終了を妨げる。destroy() で明示破棄する（全 OS）。
    // - ポップアップ・拡張機能ページ・アカウント追加は全デスクトップ OS で独立ウィンドウのため close() で閉じる。
    // - カラムは Linux のみ独立ウィンドウ（Windows/macOS は子 WebView）のため Linux だけ close する。
    let app = window.app_handle();
    let all_labels: Vec<String> = app.webview_windows().keys().cloned().collect();
    let plan = windows_to_close_on_main_exit(
        all_labels.iter().map(String::as_str),
        cfg!(target_os = "linux"),
    );
    for label in &plan.destroy {
        if let Some(ww) = app.get_webview_window(label) {
            let _ = ww.destroy();
        }
    }
    for label in &plan.close {
        if let Some(ww) = app.get_webview_window(label) {
            let _ = ww.close();
        }
    }
}

/// 起動中にもう一度起動されたとき、既存のメインウィンドウを前面に出す（2 つ目のプロセスは自分で終わる）。
#[cfg(desktop)]
fn focus_main_window(app: &tauri::AppHandle) {
    // メインは子 WebView を載せる `Window` のため、`get_webview_window` では取れない
    let Some(window) = app.get_window(crate::ipc_constants::labels::MAIN) else {
        return;
    };
    #[cfg(target_os = "linux")]
    let result = linux_window_focus::present_for_user_launch(&window);
    #[cfg(not(target_os = "linux"))]
    let result = {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        window.set_focus()
    };
    if let Err(e) = result {
        log::warn!("failed to focus the main window for a second launch: {e}");
    }
}

/// 全ウィンドウ共通のウィンドウイベントハンドラ（メインウィンドウとポップアップの終了処理を振り分ける）。
#[cfg(desktop)]
fn handle_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    // 拡大表示は、元のウィンドウの移動・終了やフォーカスの変化に追従する
    commands::media_preview::window_event(window.app_handle(), window.label(), event);

    if let tauri::WindowEvent::Focused(true) = event {
        if window
            .label()
            .starts_with(crate::ipc_constants::labels::POPUP_PREFIX)
        {
            crate::commands::webview::popup_bounds::note_focused(
                window.app_handle(),
                window.label(),
            );
        }
    }

    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == crate::ipc_constants::labels::MAIN {
            on_main_window_close_requested(window);
        } else if window
            .label()
            .starts_with(crate::ipc_constants::labels::POPUP_PREFIX)
        {
            // 位置とサイズの記憶は、閉じる処理（追跡の解除・通知）より先に行う。
            crate::commands::webview::popup_bounds::record(window);
            // 追跡は次の閉鎖処理で解除されるため、先に控える
            let official_settings = window
                .state::<AppState>()
                .official_settings_popup_label
                .lock()
                .expect("official_settings_popup_label mutex poisoned")
                .as_deref()
                == Some(window.label());
            // 公式設定ポップアップが実際に閉じられた（アカウント切替による内部的な閉じ直しではない）
            // ことを検出し、追跡中のラベルと一致すれば OFFICIAL_SETTINGS_POPUP_CLOSED を emit する。
            crate::commands::webview::handle_popup_closed(window.app_handle(), window.label());
            // 画像・動画のポップアップは、閉じずに隠して次に使い回すことがある
            crate::commands::webview::popup_keep::on_close_requested(
                window,
                api,
                official_settings,
            );
        }
    }
}

/// ストアプラグインの書き込みを止めるための serialize。必ず `Err` を返す。
///
/// プラグインは `RunEvent::Exit` で登録済みの全ストアに `Store::save`（`fs::write`）を呼ぶ。
/// `disable_auto_save` では止まらず、アトミック保存と `SAVE_LOCK` をすり抜けるため、書き込みの手前で失敗させる。
fn refuse_plugin_save(
    _: &std::collections::HashMap<String, serde_json::Value>,
) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
    Err("skipped on purpose: this store is written only by save_store_atomically".into())
}

/// 設定ストアの登録内容。プラグインからの書き込み（自動保存と終了時の保存）を両方とも止める。
fn settings_store_builder<R: tauri::Runtime, M: Manager<R>>(
    manager: &M,
    path: impl AsRef<std::path::Path>,
) -> tauri_plugin_store::StoreBuilder<R> {
    tauri_plugin_store::StoreBuilder::new(manager, path)
        .disable_auto_save()
        .serialize(refuse_plugin_save)
}

/// アプリ起動時の初期化（`Builder::setup`）。設定ファイルの復旧 → 自動保存無効のストア登録の順序を崩さないこと。
fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // 設定ファイルの検査・復旧は、プラグインが読み込み失敗を握りつぶす前（ストア生成前）に行う。
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let recovery = crate::commands::settings_file::recover_settings_file(
        &data_dir,
        crate::commands::time_util::unix_now_secs(),
    );
    app.manage(crate::commands::settings_file::SettingsRecoveryState(
        std::sync::Mutex::new(Some(recovery)),
    ));
    // プラグインからの書き込みを止めたストアを先に登録する（以降の app.store(SETTINGS_FILE) はこれを返す）。
    // 止めないとアトミック書き込みをすり抜けるため必須。
    settings_store_builder(app, SETTINGS_FILE)
        .build()
        .map_err(|e| e.to_string())?;
    // 画面が動き始めると、設定にまだ無いカラムのフォルダが作られうるため、ここで候補を確定する。
    app.manage(commands::webview::external_leftovers::collect_at_startup(
        app.handle(),
    ));
    #[cfg(all(desktop, target_os = "linux"))]
    linux_display::detect();
    #[cfg(desktop)]
    restore_window_bounds(app)?;
    // PC のメディア拡大表示で閲覧したメディアのキャッシュを残さない。
    #[cfg(desktop)]
    crate::commands::media_preview::clear_cache(app.handle());
    // PC のメディア拡大表示の操作を直列に処理するタスクを起動する。
    #[cfg(desktop)]
    app.manage(crate::commands::media_preview::start(app.handle().clone()));
    #[cfg(target_os = "android")]
    crate::android_bridge::store_app_handle(app.handle().clone());
    Ok(())
}

/// ログの出力先（標準出力とログファイル）。プラグインの既定と同じ。
/// 既定に標準出力が含まれるので、`Builder::target` で足すと標準出力に 2 行ずつ出る。
fn log_targets() -> [tauri_plugin_log::Target; 2] {
    use tauri_plugin_log::{Target, TargetKind};
    [
        Target::new(TargetKind::Stdout),
        Target::new(TargetKind::LogDir { file_name: None }),
    ]
}

/// GTK・GStreamer・WebKit が起動時に読む環境変数を整える。Tauri の構築より前に呼ぶ。
#[cfg(all(desktop, target_os = "linux"))]
fn prepare_linux_environment() {
    // 自プロセスを再実行することがあるため、必ず最初に行う
    linux_codec_env::ensure_openh264_ld_library_path();
    linux_codec_env::configure_gstreamer_env();
    linux_display::configure_gdk_backend(&linux_codec_env::read_settings_text());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Tauri の mobile の開発プロキシ（`tauri android dev`）は起動時に reqwest クライアントを作る。
    // 本アプリは reqwest を `rustls-no-provider` で使うため、Tauri の初期化より前に
    // プロバイダを install しないと起動直後に panic する。
    http_tls::ensure_crypto_provider();

    #[cfg(all(desktop, target_os = "linux"))]
    prepare_linux_environment();

    let builder = tauri::Builder::default();

    // 2 つのプロセスが settings.json を互いに上書きしないよう、二重起動を防ぐ。
    // 2 つ目のプロセスはこのプラグインの初期化で終わるため、必ず最初に登録する。
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        focus_main_window(app);
    }));

    let builder = builder
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(opener_js_links_on_click())
                .build(),
        )
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets(log_targets())
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Warn
                })
                .build(),
        )
        .manage(AppState::new())
        .setup(setup_app);

    // デスクトップのみ自動更新・再起動プラグインを登録する。
    // Android は APK 自己更新を別実装するため登録しない。
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init());

    // 拡大表示ウィンドウのページ。固定の内容を返すだけで、アプリ全体の CSP は広げない。
    #[cfg(desktop)]
    let builder = builder.register_uri_scheme_protocol(
        commands::media_preview::SCHEME,
        |context, request| {
            commands::media_preview::respond(context.webview_label(), request.uri().path())
        },
    );

    #[cfg(desktop)]
    let builder = builder.on_window_event(handle_window_event);

    // 再起動計画の置き場（`relaunch_app` が書き、`RunEvent::Exit` で取り出す）。
    #[cfg(desktop)]
    let builder = builder.manage(commands::relaunch::PendingRelaunch::default());

    let app = builder
        .invoke_handler(tauri::generate_handler![
            commands::settings::load_settings,
            commands::settings::save_settings,
            commands::backup::export_backup,
            commands::backup::read_backup,
            commands::backup::apply_restore,
            commands::webview::create_column_webview,
            commands::webview::get_external_column_data_directory,
            commands::webview::delete_external_column_data,
            commands::webview::external_leftovers::take_unreferenced_external_directories,
            commands::webview::remove_column_webview,
            commands::webview::resize_column_webview,
            commands::webview::query_column_activity,
            commands::webview::open_popup_window,
            commands::webview::open_link_popup_window,
            commands::webview::close_popup_window,
            commands::webview::switch_popup_session,
            commands::webview::eval_in_webview,
            commands::webview::report_webview_scroll,
            commands::webview::report_new_posts_count,
            commands::webview::report_official_settings,
            commands::webview::report_api_rate_limit,
            commands::webview::report_timeline_response,
            commands::webview::report_keyboard_shortcut,
            commands::webview::set_column_cookies,
            commands::webview::is_webview_profile_supported,
            commands::webview::update_mobile_swipe_bar,
            commands::webview::flash_mobile_swipe_bar,
            commands::webview::set_mobile_media_popup_active,
            commands::account::open_add_account_window,
            commands::account::reauth_account_window,
            commands::account::delete_account_data,
            commands::account::close_window,
            commands::account::detect_account_user_ids,
            commands::webview::open_compose_window,
            commands::webview::get_compose_keep_open,
            commands::webview::set_compose_keep_open,
            commands::webview::sync_compose_keep_open,
            commands::update::install_apk_update,
            commands::media_codec::check_media_codec_support,
            #[cfg(all(desktop, target_os = "linux"))]
            commands::openh264_fetch::download_and_enable_h264,
            #[cfg(desktop)]
            commands::relaunch::relaunch_app,
            #[cfg(desktop)]
            commands::relaunch::save_window_state,
            #[cfg(desktop)]
            commands::video_download::download_video,
            commands::video_download::can_show_video_notifications,
            commands::video_download::open_notification_settings,
            #[cfg(desktop)]
            commands::app_activity::get_app_activity,
            #[cfg(desktop)]
            commands::display_mode::is_native_wayland_active,
            #[cfg(desktop)]
            commands::media_preview::show_media_preview,
            #[cfg(desktop)]
            commands::media_preview::close_media_preview,
            #[cfg(desktop)]
            commands::media_preview::keep_media_preview,
            commands::extensions::list_extensions,
            commands::extensions::detect_chrome_extensions,
            commands::extensions::pick_extension_folder,
            commands::extensions::add_extension_from_folder,
            commands::extensions::add_chrome_extension,
            commands::extensions::set_extension_enabled,
            commands::extensions::remove_extension,
            commands::extensions::open_extension_page,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        // 再起動計画があれば、イベントループ終了後（全ウィンドウ破棄後）に新プロセスを起動する。
        #[cfg(desktop)]
        if commands::relaunch::should_spawn_on(&event) {
            commands::relaunch::spawn_pending_relaunch(app_handle);
        }
        #[cfg(not(desktop))]
        let _ = (app_handle, event);
    });
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    fn sample_bounds() -> serde_json::Value {
        serde_json::json!({
            "x": 10.0,
            "y": 20.0,
            "width": 800.0,
            "height": 600.0,
        })
    }

    /// 新規インストール後に何も操作せず閉じたときに保存される設定（終了時の保存と同じ手順で作る）。
    fn fresh_install_closed_settings() -> serde_json::Value {
        let bounds =
            window_bounds_to_save((10, 20), (800, 600), false).expect("通常状態では保存対象になる");
        merge_window_bounds(serde_json::json!({}), bounds)
    }

    #[test]
    fn 新規インストール後に操作せず閉じたとき次の起動では既定値と前回の位置で読み込まれる() {
        use crate::commands::settings::{parse_stored_settings, AppSettingsData, ParsedSettings};

        let settings = match parse_stored_settings(Some(fresh_install_closed_settings())) {
            ParsedSettings::Loaded(settings) => settings,
            ParsedSettings::Missing => panic!("Missing になった"),
            ParsedSettings::Invalid { error, .. } => panic!("Invalid になった: {error}"),
        };

        let mut expected = serde_json::to_value(AppSettingsData::default()).unwrap();
        expected["globalSettings"]["windowBounds"] = sample_bounds();
        assert_eq!(serde_json::to_value(&*settings).unwrap(), expected);
    }

    #[test]
    fn 新規インストール後に操作せず閉じたとき次の起動で位置とサイズが復元対象になる() {
        let wb = window_bounds_to_restore(Some(fresh_install_closed_settings()))
            .expect("復元対象になる");

        assert_eq!(
            (wb.x, wb.y, wb.width, wb.height),
            (10.0, 20.0, 800.0, 600.0)
        );
    }

    #[test]
    fn 保存済みの設定があるときは保存した位置とサイズが復元対象になる() {
        use crate::commands::settings::AppSettingsData;

        let defaults = serde_json::to_value(AppSettingsData::default()).unwrap();
        let stored = merge_window_bounds(defaults, sample_bounds());

        let wb = window_bounds_to_restore(Some(stored)).expect("復元対象になる");

        assert_eq!(
            (wb.x, wb.y, wb.width, wb.height),
            (10.0, 20.0, 800.0, 600.0)
        );
    }

    #[test]
    fn 読み込めない設定のとき位置とサイズは復元しない() {
        let stored = serde_json::json!({ "accounts": "壊れた値", "columns": [] });

        assert!(window_bounds_to_restore(Some(stored)).is_none());
    }

    #[test]
    fn 保存済みの設定が無いとき位置とサイズは復元しない() {
        assert!(window_bounds_to_restore(None).is_none());
    }

    #[test]
    fn globalsettingsの他フィールドを保持したままwindowboundsだけ更新する() {
        let settings = serde_json::json!({
            "accounts": [],
            "columns": [],
            "globalSettings": {
                "customCSS": "body { color: red; }",
                "ngWords": ["spam", "ad"],
                "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            },
        });

        let merged = merge_window_bounds(settings, sample_bounds());

        assert_eq!(
            merged["globalSettings"]["customCSS"],
            "body { color: red; }"
        );
        assert_eq!(
            merged["globalSettings"]["ngWords"],
            serde_json::json!(["spam", "ad"])
        );
        assert_eq!(merged["globalSettings"]["windowBounds"], sample_bounds());
    }

    #[test]
    fn columnsとaccountsは変更前のまま保持される() {
        let settings = serde_json::json!({
            "accounts": [{ "id": "acc1", "dataDirectory": "dir1" }],
            "columns": [{ "id": "col1", "gridRow": 0, "gridCol": 0 }],
            "globalSettings": {},
        });

        let merged = merge_window_bounds(settings.clone(), sample_bounds());

        assert_eq!(merged["accounts"], settings["accounts"]);
        assert_eq!(merged["columns"], settings["columns"]);
    }

    #[test]
    fn globalsettingsキーが存在しない空オブジェクトでもwindowboundsが追加される() {
        let settings = serde_json::json!({});

        let merged = merge_window_bounds(settings, sample_bounds());

        assert_eq!(merged["globalSettings"]["windowBounds"], sample_bounds());
    }

    #[test]
    fn settingsがオブジェクトでない場合でもpanicせずwindowboundsを含む構造が返る() {
        let merged_from_null = merge_window_bounds(serde_json::Value::Null, sample_bounds());
        assert_eq!(
            merged_from_null["globalSettings"]["windowBounds"],
            sample_bounds()
        );

        let merged_from_array = merge_window_bounds(serde_json::json!([1, 2, 3]), sample_bounds());
        assert_eq!(
            merged_from_array["globalSettings"]["windowBounds"],
            sample_bounds()
        );
    }

    #[test]
    fn 終了時の保存サイズは枠を含まない内側サイズになる() {
        // 外側 1957x1375 / 内側 1941x1336 のウィンドウでは内側を保存する
        let bounds = window_bounds_to_save((100, 50), (1941, 1336), false)
            .expect("通常状態では保存対象になる");

        assert_eq!(bounds["width"], 1941.0);
        assert_eq!(bounds["height"], 1336.0);
        assert_ne!(bounds["width"], 1957.0);
        assert_ne!(bounds["height"], 1375.0);
    }

    #[test]
    fn 終了時の保存位置は外側左上の座標になる() {
        let bounds = window_bounds_to_save((100, 50), (1941, 1336), false)
            .expect("通常状態では保存対象になる");

        assert_eq!(bounds["x"], 100.0);
        assert_eq!(bounds["y"], 50.0);
    }

    #[test]
    fn 最小化中は保存対象がなくnoneになる() {
        assert!(window_bounds_to_save((100, 50), (1941, 1336), true).is_none());
        // Windows の最小化中は位置が画面外・サイズが極小になる
        assert!(window_bounds_to_save((-32000, -32000), (160, 28), true).is_none());
    }

    #[test]
    fn 保存されたサイズで復元した内側サイズは保存値と一致する() {
        assert_eq!(restored_inner_size(1941.0, 1336.0), (1941, 1336));
    }

    #[test]
    fn 保存した領域を復元してもサイズが変化しない() {
        let bounds = window_bounds_to_save((100, 50), (1941, 1336), false)
            .expect("通常状態では保存対象になる");
        let width = bounds["width"].as_f64().expect("width は数値");
        let height = bounds["height"].as_f64().expect("height は数値");

        // 保存 → 復元を繰り返しても増えない
        let mut size = restored_inner_size(width, height);
        for _ in 0..3 {
            let saved = window_bounds_to_save((100, 50), size, false).expect("保存対象になる");
            size = restored_inner_size(
                saved["width"].as_f64().expect("width は数値"),
                saved["height"].as_f64().expect("height は数値"),
            );
        }
        assert_eq!(size, (1941, 1336));
    }

    #[test]
    fn 復元サイズは最小600x400にクランプされる() {
        assert_eq!(restored_inner_size(100.0, 100.0), (600, 400));
        assert_eq!(restored_inner_size(600.0, 400.0), (600, 400));
        assert_eq!(restored_inner_size(599.0, 399.0), (600, 400));
        assert_eq!(restored_inner_size(601.0, 401.0), (601, 401));
    }

    /// 設定ストアだけを登録したモックアプリ（ファイルは一時フォルダの絶対パスで指定する）。
    fn app_with_settings_store(
        file: &std::path::Path,
    ) -> (
        tauri::App<tauri::test::MockRuntime>,
        std::sync::Arc<tauri_plugin_store::Store<tauri::test::MockRuntime>>,
    ) {
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_store::Builder::new().build())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("モックアプリを作れる");
        let store = settings_store_builder(&app, file)
            .build()
            .expect("ストアを登録できる");
        (app, store)
    }

    #[test]
    fn 終了イベントが起きても設定ファイルは書き換わらない() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(SETTINGS_FILE);
        let saved = br#"{"appSettings":{"saved":true}}"#;
        std::fs::write(&file, saved).unwrap();
        let (app, store) = app_with_settings_store(&file);
        store.set("unsaved", 1);
        tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
            .build()
            .unwrap();

        // 唯一のウィンドウを破棄してイベントループを終わらせ、実際の RunEvent::Exit を起こす
        let exited = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let seen = exited.clone();
        app.run_return(move |app, event| match event {
            tauri::RunEvent::Ready => app.get_webview_window("main").unwrap().destroy().unwrap(),
            tauri::RunEvent::Exit => seen.store(true, std::sync::atomic::Ordering::SeqCst),
            _ => {}
        });

        assert!(exited.load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(std::fs::read(&file).unwrap(), saved);
    }

    #[test]
    fn 登録した設定ストアから保存済みの値と追加した値の両方を読める() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(SETTINGS_FILE);
        std::fs::write(&file, br#"{"appSettings":{"saved":true}}"#).unwrap();
        let (_app, store) = app_with_settings_store(&file);

        store.set("added", 1);

        // 自前の保存（save_store_atomically）が直列化する内容
        let entries: serde_json::Map<String, serde_json::Value> =
            store.entries().into_iter().collect();
        assert_eq!(
            serde_json::Value::Object(entries),
            serde_json::json!({ "appSettings": { "saved": true }, "added": 1 })
        );
    }

    fn strs(v: &[String]) -> Vec<&str> {
        v.iter().map(String::as_str).collect()
    }

    #[test]
    fn メイン終了時はポップアップをすべてclose対象にしコンポーズはdestroy対象にする() {
        let labels = ["main", "popup-1", "popup-2", "compose-1"];
        for is_linux in [false, true] {
            let plan = windows_to_close_on_main_exit(labels, is_linux);
            assert_eq!(strs(&plan.close), vec!["popup-1", "popup-2"]);
            assert_eq!(strs(&plan.destroy), vec!["compose-1"]);
        }

        let plan = windows_to_close_on_main_exit(["main", "popup-1", "column-1"], false);
        assert_eq!(strs(&plan.close), vec!["popup-1"]);
    }

    #[test]
    fn メイン終了時は拡張機能ページとアカウント追加のウィンドウもclose対象にする() {
        use crate::ipc_constants::labels;
        let add_account = format!("{}01234567", labels::ADD_ACCOUNT_PREFIX);
        let extension = format!("{}abc", labels::EXTENSION_PREFIX);
        for is_linux in [false, true] {
            let plan = windows_to_close_on_main_exit(
                ["main", add_account.as_str(), extension.as_str()],
                is_linux,
            );
            assert_eq!(
                strs(&plan.close),
                vec![add_account.as_str(), extension.as_str()]
            );
            assert!(plan.destroy.is_empty());
        }
    }

    #[test]
    fn メイン終了時は拡大表示のウィンドウを破棄する() {
        for is_linux in [false, true] {
            let plan = windows_to_close_on_main_exit(["main", "media-preview"], is_linux);
            assert_eq!(strs(&plan.destroy), vec!["media-preview"]);
            assert!(plan.close.is_empty());
        }
    }

    #[test]
    fn メイン終了時にウィンドウが無ければ空の計画になる() {
        let plan = windows_to_close_on_main_exit(std::iter::empty::<&str>(), true);
        assert_eq!(plan, WindowsToCloseOnMainExit::default());
    }

    #[test]
    fn linuxではカラムもclose対象になる() {
        let plan = windows_to_close_on_main_exit(["column-1", "popup-1"], true);
        assert_eq!(strs(&plan.close), vec!["column-1", "popup-1"]);

        let plan = windows_to_close_on_main_exit(["column-1", "popup-1"], false);
        assert_eq!(strs(&plan.close), vec!["popup-1"]);
    }

    #[test]
    fn メイン終了時は追跡解除をウィンドウ後始末より先に行う() {
        // 追跡が None なら公式設定ポップアップの閉鎖通知は出ない（popup.rs の
        // is_tracked_popup 系テストが担保）。そのためポップアップを閉じる前に必ず解除する。
        let code = production_code();
        let start = code
            .find("fn on_main_window_close_requested(")
            .expect("メイン終了時の後始末関数が見つからない");
        let rest = &code[start..];
        let end = rest
            .find("\n}\n")
            .expect("メイン終了時の後始末関数の終端が見つからない");
        let body = &rest[..end];

        let untrack = body
            .find("official_settings_popup_label")
            .expect("追跡解除が見つからない");
        let none_assign = untrack
            + body[untrack..]
                .find("= None")
                .expect("追跡解除の None 代入が見つからない");
        let plan_pos = body
            .find("windows_to_close_on_main_exit(")
            .expect("後始末対象の選定が純粋関数を経由していない");
        let windows_pos = body
            .find("webview_windows()")
            .expect("webview_windows が見つからない");
        assert!(
            none_assign < plan_pos,
            "追跡解除が後始末の選定より後ろにある"
        );
        assert!(
            untrack < windows_pos,
            "追跡解除が webview_windows より後ろにある"
        );
    }

    #[test]
    fn メイン終了時はポップアップの位置とサイズの記憶をウィンドウ後始末より先に行う() {
        let code = production_code();
        let start = code
            .find("fn on_main_window_close_requested(")
            .expect("メイン終了時の後始末関数が見つからない");
        let rest = &code[start..];
        let end = rest
            .find("\n}\n")
            .expect("メイン終了時の後始末関数の終端が見つからない");
        let body = &rest[..end];

        let record = body
            .find("popup_bounds::record_on_main_exit(")
            .expect("終了時のポップアップ記憶が呼ばれていない");
        let plan_pos = body
            .find("windows_to_close_on_main_exit(")
            .expect("後始末対象の選定が見つからない");
        let close_pos = body.find(".close()").expect("close 呼び出しが見つからない");
        assert!(
            record < plan_pos,
            "記憶がポップアップの後始末より後ろにある"
        );
        assert!(
            record < close_pos,
            "記憶がポップアップの close より後ろにある"
        );
    }

    #[test]
    fn ポップアップを閉じるときは記憶を閉じる後始末より先に行う() {
        let code = production_code();
        let start = code
            .find("fn handle_window_event(")
            .expect("ウィンドウイベントハンドラが見つからない");
        let rest = &code[start..];
        let end = rest
            .find("\n}\n")
            .expect("ウィンドウイベントハンドラの終端が見つからない");
        let body = &rest[..end];

        let record = body
            .find("popup_bounds::record(window)")
            .expect("ポップアップを閉じるときの記憶が呼ばれていない");
        let closed = body
            .find("handle_popup_closed(")
            .expect("ポップアップの閉鎖処理が見つからない");
        assert!(record < closed, "記憶が閉鎖処理より後ろにある");
        assert!(
            body.contains("popup_bounds::note_focused("),
            "フォーカスしたポップアップを控えていない"
        );
    }

    #[test]
    fn ポップアップの使い回しは終了に入ってから後始末し公式設定は追跡解除の前に判定する() {
        let code = production_code();
        let body_of = |name: &str| {
            let (_, rest) = code.split_once(name).expect("関数が見つからない");
            rest.split_once("\n}\n")
                .expect("関数の終端が見つからない")
                .0
                .to_string()
        };
        let main_close = body_of("fn on_main_window_close_requested(");
        let exit = main_close
            .find("popup_keep::begin_exit(")
            .expect("終了に入ることを知らせていない");
        assert!(exit < main_close.find(".close()").expect("close が無い"));

        let events = body_of("fn handle_window_event(");
        let official = events
            .find("official_settings_popup_label")
            .expect("公式設定の判定が無い");
        let closed = events.find("handle_popup_closed(").expect("閉鎖処理が無い");
        let keep = events
            .find("popup_keep::on_close_requested(")
            .expect("使い回しに渡していない");
        assert!(official < closed && closed < keep);
    }

    /// 本番コード部分（テストモジュール以降を除き、`//` 行を除いたもの）を返す。
    fn production_code() -> String {
        include_str!("lib.rs")
            .split("#[cfg(all(test, desktop))]")
            .next()
            .expect("split は必ず1要素以上を返す")
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn 二重起動の検出は最初のプラグインとして登録されている() {
        // プラグインは登録順に初期化され、2 つ目のプロセスはその場で終わる。
        // 後ろに置くと、終わる前に他のプラグインの初期化が走る。
        let code = production_code();
        let first = code
            .find(".plugin(")
            .expect("プラグインの登録が見つからない");
        assert!(
            code[first + ".plugin(".len()..]
                .trim_start()
                .starts_with("tauri_plugin_single_instance::"),
            "最初に登録されるプラグインが二重起動の検出ではない"
        );
    }

    /// tao の `set_focus` は、Linux では最小化中に無視され、GNOME では古い時刻の要求として
    /// 拒否されるため、二重起動の通知では使わない。
    #[test]
    fn 二重起動で前面に出す処理はlinuxだけ専用の関数を使う() {
        let code = production_code();
        let start = code
            .find("fn focus_main_window(")
            .expect("前面に出す関数が見つからない");
        let rest = &code[start..];
        let body = &rest[..rest.find("\n}\n").expect("関数の終端が見つからない")];

        let (_, after_linux) = body
            .split_once("#[cfg(target_os = \"linux\")]")
            .expect("Linux の分岐が無い");
        let (linux, others) = after_linux
            .split_once("#[cfg(not(target_os = \"linux\"))]")
            .expect("Linux 以外の分岐が無い");
        assert!(linux.contains("linux_window_focus::present_for_user_launch("));
        assert!(!linux.contains("set_focus("));
        assert!(others.contains("unminimize("));
        assert!(others.contains("set_focus("));
    }

    #[test]
    fn save_window_bounds関数は内側サイズを取得し外側サイズを保存に使わない() {
        let code = production_code();
        let start = code
            .find("fn save_window_bounds")
            .expect("save_window_bounds が見つからない");
        let rest = &code[start..];
        let end = rest.find("\nfn ").unwrap_or(rest.len());
        let body = &rest[..end];

        assert!(body.contains("inner_size()"), "内側サイズを取得していない");
        assert!(
            !body.contains("outer_size()"),
            "外側サイズを取得している（復元のたびに枠分大きくなる）"
        );
        assert!(
            body.contains("outer_position()"),
            "外側位置を取得していない"
        );
        assert!(
            body.contains("window_bounds_to_save("),
            "保存値の決定が純粋関数を経由していない"
        );
        assert!(
            body.contains("is_minimized()"),
            "最小化状態を確認していない"
        );
    }

    #[test]
    fn 復元処理は内側サイズ計算関数を経由して設定する() {
        let code = production_code();

        assert!(
            code.contains("restored_inner_size(wb.width, wb.height)"),
            "復元サイズが純粋関数を経由していない"
        );
        assert!(
            !code.contains("wb.width.max(600.0)"),
            "復元サイズのクランプが直書きされている"
        );
    }
}

#[cfg(test)]
mod opener_tests {
    use super::*;

    #[cfg(desktop)]
    #[test]
    fn デスクトップではopenerの自動クリックスクリプトが無効() {
        assert!(!opener_js_links_on_click());
    }

    #[cfg(mobile)]
    #[test]
    fn モバイルではopenerの自動クリックスクリプトが有効() {
        assert!(opener_js_links_on_click());
    }

    #[test]
    fn openerプラグインは自動クリックスクリプトの有無を明示して登録されている() {
        let src = include_str!("lib.rs");
        // テストモジュール以降（このテスト自身の文字列リテラルを含む）は照合対象外にする
        let body = src
            .split("#[cfg(all(test, desktop))]")
            .next()
            .expect("split は必ず1要素以上を返す");
        let code: String = body
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");

        assert!(
            code.contains("tauri_plugin_opener::Builder::new()"),
            "opener は Builder 経由で登録されていない"
        );
        assert!(
            code.contains(".open_js_links_on_click(opener_js_links_on_click())"),
            "opener の自動クリックスクリプトの有無が判定関数で指定されていない"
        );
        assert!(
            !code.contains("tauri_plugin_opener::init()"),
            "opener が init() で直接登録されている（自動クリックスクリプトが常に有効になる）"
        );
    }
}
