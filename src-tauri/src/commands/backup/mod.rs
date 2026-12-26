//! バックアップ／リストア機能。
//!
//! - `format`: ファイル形式・検証・エクスポート変換（純粋関数）
//! - `restore`: 復元の置換計算と退避付き適用（純粋関数）
//! - `snapshot`: 復元直前の自動退避（専用ファイル・世代制限）
//! - `file_io`: 保存・読込（desktop はダイアログ、Android は SAF）
//!
//! このファイルは Tauri コマンド（メインウィンドウ専用）で、各処理を組み合わせるだけにする。

pub mod file_io;
pub mod format;
pub mod restore;
pub mod snapshot;

#[cfg(test)]
mod file_io_tests;
#[cfg(test)]
mod format_tests;
#[cfg(test)]
mod restore_tests;
#[cfg(test)]
mod snapshot_tests;

use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;

use self::format::{
    encode_export, export_file_name, parse_backup, rfc3339_utc, BackupError, BackupFile,
};
use self::restore::{apply_with_snapshot, RestorePayload};
use crate::commands::settings::{parse_stored_settings, AppSettingsData, ParsedSettings};
use crate::commands::settings_file::{change_and_save_store, APP_SETTINGS_KEY, SETTINGS_FILE};
use crate::commands::time_util::unix_now_secs;

/// 復元直前の退避を置くディレクトリ名（app_data_dir 配下）。
const SNAPSHOT_DIR_NAME: &str = "restore_snapshots";

fn io_error(e: impl std::fmt::Display) -> BackupError {
    BackupError::Io {
        code: None,
        message: e.to_string(),
    }
}

/// ストアに保存されている現在の設定を読む。解析できない設定は `SettingsUnreadable`。
/// 未保存（初回起動）は既定値として扱う。
fn load_current_settings(
    store: &tauri_plugin_store::Store<tauri::Wry>,
) -> Result<AppSettingsData, BackupError> {
    match parse_stored_settings(store.get(APP_SETTINGS_KEY)) {
        ParsedSettings::Loaded(settings) => Ok(*settings),
        ParsedSettings::Missing => Ok(AppSettingsData::default()),
        ParsedSettings::Invalid { .. } => Err(BackupError::SettingsUnreadable),
    }
}

/// 現在の設定をバックアップファイルとして書き出す。保存ダイアログをキャンセルしたら `false`。
#[tauri::command]
pub async fn export_backup(caller: tauri::Webview, app: AppHandle) -> Result<bool, BackupError> {
    crate::commands::require_main_caller(&caller).map_err(io_error)?;
    let store = app.store(SETTINGS_FILE).map_err(io_error)?;
    let settings = load_current_settings(&store)?;

    let now = unix_now_secs();
    let bytes = encode_export(
        &settings,
        &app.package_info().version.to_string(),
        &rfc3339_utc(now),
    )?;
    file_io::save_backup_file(&app, &export_file_name(now), bytes).await
}

/// バックアップファイルを選んで検証する。ストアには一切触れない。選択をキャンセルしたら `None`。
#[tauri::command]
pub async fn read_backup(
    caller: tauri::Webview,
    app: AppHandle,
) -> Result<Option<BackupFile>, BackupError> {
    crate::commands::require_main_caller(&caller).map_err(io_error)?;
    match file_io::pick_backup_file(&app).await? {
        Some(bytes) => parse_backup(&bytes).map(Some),
        None => Ok(None),
    }
}

/// 現在の設定を退避してから、カラムと設定を復元内容で置き換える。
/// 保存は 1 回のアトミック書き込みで、失敗したらメモリ上のストアも元に戻す。
/// 途中の状態をほかの保存が書かないよう、読み取りから巻き戻しまでを 1 つの排他の中で行う。
///置換後の設定を返す。
#[tauri::command]
pub async fn apply_restore(
    caller: tauri::Webview,
    app: AppHandle,
    payload: RestorePayload,
) -> Result<AppSettingsData, BackupError> {
    crate::commands::require_main_caller(&caller).map_err(io_error)?;
    let store = app.store(SETTINGS_FILE).map_err(io_error)?;
    let snapshot_dir = app
        .path()
        .app_data_dir()
        .map_err(io_error)?
        .join(SNAPSHOT_DIR_NAME);
    let replace = || {
        let previous = store.get(APP_SETTINGS_KEY);
        let current = load_current_settings(&store)?;
        let next = apply_with_snapshot(&snapshot_dir, unix_now_secs(), &current, payload)?;
        store.set(
            APP_SETTINGS_KEY,
            serde_json::to_value(&next).map_err(io_error)?,
        );
        Ok((next, previous))
    };
    let undo = |(_, previous)| match previous {
        Some(value) => store.set(APP_SETTINGS_KEY, value),
        None => {
            store.delete(APP_SETTINGS_KEY);
        }
    };
    let (next, _) = change_and_save_store(&app, &store, replace, undo, |e| io_error(e))?;
    Ok(next)
}
