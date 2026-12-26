//! どの設定からも参照されない、外部サイトカラムのデータフォルダを起動時に見つける。
//!
//! 以前の版はバックアップの復元で使われなくなったフォルダ（Cookie を含む）を消さなかったので、端末に残っている。
//! 使用中のログインを消すと取り返しがつかないため、少しでも判定できないときは候補を返さない。
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;
use tauri::Manager;
use tauri_plugin_store::StoreExt;

use super::column::{EXTERNAL_COLUMNS_DIR, EXTERNAL_COLUMN_DIR_PREFIX};
use crate::commands::settings::{parse_stored_settings, ParsedSettings};
use crate::commands::settings_file::{
    read_all_generations, SettingsRecovery, SettingsRecoveryState, APP_SETTINGS_KEY, SETTINGS_FILE,
};

/// 起動時に見つけた候補。画面へ 1 回だけ渡す。
pub(crate) struct ExternalLeftovers(Mutex<Vec<PathBuf>>);

/// 候補を決める。画面の操作が始まる前（`setup`）に呼ぶこと
/// （後から探すと、追加の途中でまだ設定に無いカラムのフォルダが混ざる）。
pub(crate) fn collect_at_startup<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> ExternalLeftovers {
    let found = || {
        let app_data = app.path().app_data_dir().ok()?;
        let recovery = app
            .try_state::<SettingsRecoveryState>()
            .and_then(|state| state.0.lock().ok()?.clone());
        let stored = app.store(SETTINGS_FILE).ok()?.get(APP_SETTINGS_KEY);
        find_unreferenced(&app_data, recovery.as_ref(), stored)
    };
    ExternalLeftovers(Mutex::new(found().unwrap_or_default()))
}

/// どの世代の設定にも ID が現れない、外部サイトカラムのデータフォルダを返す。判定できなければ None。
fn find_unreferenced(
    app_data: &Path,
    recovery: Option<&SettingsRecovery>,
    stored: Option<Value>,
) -> Option<Vec<PathBuf>> {
    if recovery != Some(&SettingsRecovery::Healthy) {
        return None;
    }
    let ParsedSettings::Loaded(settings) = parse_stored_settings(stored) else {
        return None;
    };
    // 中身の無い設定は、失われた結果かもしれない
    if settings.accounts.is_empty()
        && settings.columns.is_empty()
        && settings.global_settings.presets.is_empty()
    {
        return None;
    }
    // 直前の世代や、壊れた設定の退避も含める（利用者が手で戻せるものを守る）。
    // 解析せずに文字列として探すので、壊れていても、参照の種類が増えても漏れない
    let generations = read_all_generations(app_data).ok()?;
    let is_mentioned = |id: &str| generations.iter().any(|text| text.contains(id));
    let found = std::fs::read_dir(app_data.join(EXTERNAL_COLUMNS_DIR))
        .ok()?
        .filter_map(Result::ok)
        // リンクはたどらない（file_type はリンク先を見ない）
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| {
            let name = entry.file_name();
            let id = name
                .to_str()
                .and_then(|name| name.strip_prefix(EXTERNAL_COLUMN_DIR_PREFIX));
            id.is_some_and(|id| uuid::Uuid::try_parse(id).is_ok() && !is_mentioned(id))
        })
        .map(|entry| entry.path())
        .collect();
    Some(found)
}

/// 起動時に見つけた、参照されていない外部サイトカラムのデータフォルダを返す。2 回目以降は空
/// （メイン画面だけが読み直されたときに、起動時の判定を使い回さない）。
#[tauri::command]
pub async fn take_unreferenced_external_directories(
    caller: tauri::Webview,
    leftovers: tauri::State<'_, ExternalLeftovers>,
) -> Result<Vec<String>, String> {
    crate::commands::require_main_caller(&caller)?;
    let mut found = leftovers.0.lock().unwrap_or_else(|e| e.into_inner());
    Ok(std::mem::take(&mut *found)
        .into_iter()
        .map(|dir| dir.to_string_lossy().into_owned())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    const USED: &str = "11111111-1111-4111-8111-111111111111";
    const PRESET: &str = "22222222-2222-4222-8222-222222222222";
    const OLD: &str = "33333333-3333-4333-8333-333333333333";

    fn column(id: &str) -> Value {
        json!({
            "id": id, "accountId": id, "pageType": "external", "customUrl": "https://example.com/",
            "width": 350.0, "order": 0, "settings": {}
        })
    }

    fn settings() -> Value {
        json!({
            "accounts": [],
            "columns": [column(USED)],
            "globalSettings": { "presets": [{ "id": "p", "name": "p", "columns": [column(PRESET)] }] }
        })
    }

    struct Fixture(tempfile::TempDir);

    impl Fixture {
        /// 使用中・プリセットだけが参照する・どこからも参照されないフォルダがある
        fn new() -> Self {
            let fixture = Self(tempfile::tempdir().unwrap());
            fixture.write("settings.json", &json!({ "appSettings": settings() }));
            for id in [USED, PRESET, OLD] {
                fs::create_dir_all(fixture.dir(id)).unwrap();
            }
            fixture
        }

        fn dir(&self, id: &str) -> PathBuf {
            self.0
                .path()
                .join("external_columns")
                .join(format!("column-{id}"))
        }

        fn write(&self, name: &str, value: &Value) {
            fs::write(self.0.path().join(name), value.to_string()).unwrap();
        }

        fn find(&self) -> Option<Vec<PathBuf>> {
            find_unreferenced(
                self.0.path(),
                Some(&SettingsRecovery::Healthy),
                Some(settings()),
            )
        }
    }

    #[test]
    fn どこからも参照されないフォルダだけを見つける() {
        let fixture = Fixture::new();
        assert_eq!(fixture.find(), Some(vec![fixture.dir(OLD)]));
    }

    #[test]
    fn 直前の世代や壊れた設定の退避に現れるフォルダは候補にしない() {
        for name in ["settings.json.prev", "settings.json.20260101.bak"] {
            let fixture = Fixture::new();
            fs::write(
                fixture.0.path().join(name),
                format!("{{ 壊れた設定 \"id\": \"{OLD}\""),
            )
            .unwrap();
            assert_eq!(fixture.find(), Some(vec![]), "{name}");
        }
    }

    #[test]
    fn 設定を正常に読めなかった起動では探さない() {
        let fixture = Fixture::new();
        let find = |recovery: Option<SettingsRecovery>, stored: Option<Value>| {
            find_unreferenced(fixture.0.path(), recovery.as_ref(), stored)
        };
        for recovery in [
            None,
            Some(SettingsRecovery::Restored),
            Some(SettingsRecovery::Unrecoverable { backup_path: None }),
            Some(SettingsRecovery::Unreadable),
        ] {
            assert_eq!(
                find(recovery.clone(), Some(settings())),
                None,
                "{recovery:?}"
            );
        }
        for stored in [None, Some(json!({ "accounts": "壊れている" }))] {
            assert_eq!(find(Some(SettingsRecovery::Healthy), stored), None);
        }
    }

    #[test]
    fn アカウントもカラムもプリセットも無い設定では探さない() {
        let fixture = Fixture::new();
        let empty = json!({ "accounts": [], "columns": [], "globalSettings": {} });
        assert_eq!(
            find_unreferenced(
                fixture.0.path(),
                Some(&SettingsRecovery::Healthy),
                Some(empty)
            ),
            None
        );
    }

    #[test]
    fn 読めない世代があるときは探さない() {
        let fixture = Fixture::new();
        // ファイルとして読めないもの
        fs::create_dir(fixture.0.path().join("settings.json.prev")).unwrap();
        assert_eq!(fixture.find(), None);
    }

    #[test]
    fn 外部カラムのフォルダでないものは候補にしない() {
        let fixture = Fixture::new();
        let external = fixture.0.path().join("external_columns");
        fs::remove_dir_all(fixture.dir(OLD)).unwrap();
        fs::write(fixture.dir(OLD), "ファイル").unwrap();
        for name in ["column-", "column-memo", &format!("account-{OLD}"), OLD] {
            fs::create_dir(external.join(name)).unwrap();
        }
        fs::create_dir_all(
            fixture
                .0
                .path()
                .join("accounts")
                .join(format!("account-{OLD}")),
        )
        .unwrap();
        assert_eq!(fixture.find(), Some(vec![]));
    }

    #[test]
    fn 見つけたフォルダは削除を許可されるパスになる() {
        let fixture = Fixture::new();
        for dir in fixture.find().unwrap() {
            assert!(super::super::column::is_external_column_data_dir(
                &dir,
                fixture.0.path()
            ));
        }
    }
}
