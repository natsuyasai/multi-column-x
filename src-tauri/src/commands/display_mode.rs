/// ネイティブ描画（Wayland、カラムの埋め込み）で動いているか。Linux 以外は常に false。
pub(crate) fn is_native() -> bool {
    #[cfg(target_os = "linux")]
    return crate::linux_display::is_native();
    #[cfg(not(target_os = "linux"))]
    false
}

/// 設定が ON でも X11 で起動することがあるため、画面は設定値ではなくこの値で説明を変える。
#[tauri::command]
pub fn is_native_wayland_active(caller: tauri::Webview) -> Result<bool, String> {
    crate::commands::require_main_caller(&caller)?;
    Ok(is_native())
}
