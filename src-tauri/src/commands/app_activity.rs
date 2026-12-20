use tauri::AppHandle;

#[derive(serde::Serialize)]
pub struct AppActivityPayload {
    #[serde(rename = "appActive")]
    pub app_active: bool,
    pub minimized: bool,
}

/// アプリが前面か・メインウィンドウが最小化か。メインウィンドウだけが呼べる（自動更新の見送り判定用）。
#[tauri::command]
pub async fn get_app_activity(
    caller: tauri::Webview,
    app: AppHandle,
) -> Result<AppActivityPayload, String> {
    crate::commands::require_main_caller(&caller)?;
    // ウィンドウ状態の取得は main スレッドの応答を待つので、専用スレッドで実行する
    let activity = tauri::async_runtime::spawn_blocking(move || {
        crate::commands::media_preview::app_activity(&app)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(AppActivityPayload {
        app_active: activity.active,
        minimized: activity.minimized,
    })
}
