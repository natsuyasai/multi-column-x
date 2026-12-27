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
use super::external_deletion::name_before_deletion;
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
        let mut found = find_half_deleted(&app_data);
        found.extend(find_unreferenced(&app_data, recovery.as_ref(), stored).unwrap_or_default());
        Some(found)
    };
    ExternalLeftovers(Mutex::new(found().unwrap_or_default()))
}

/// `external_columns` にあるフォルダのうち、カラム ID（名前から接頭辞を除いたもの）が条件に合うものを返す。
fn external_dirs(app_data: &Path, matches: impl Fn(&str) -> bool) -> Option<Vec<PathBuf>> {
    let entries = std::fs::read_dir(app_data.join(EXTERNAL_COLUMNS_DIR)).ok()?;
    let found = entries
        .filter_map(Result::ok)
        // リンクはたどらない（file_type はリンク先を見ない）
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| {
            entry
                .file_name()
                .to_str()
                .and_then(|name| name.strip_prefix(EXTERNAL_COLUMN_DIR_PREFIX))
                .is_some_and(&matches)
        })
        .map(|entry| entry.path())
        .collect();
    Some(found)
}

/// 削除の途中で終了して残ったフォルダを返す。名前を変えた後なので、設定がどうであっても、もう使われない。
fn find_half_deleted(app_data: &Path) -> Vec<PathBuf> {
    external_dirs(app_data, |id| {
        name_before_deletion(id).is_some_and(|id| uuid::Uuid::try_parse(id).is_ok())
    })
    .unwrap_or_default()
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
    external_dirs(app_data, |id| {
        uuid::Uuid::try_parse(id).is_ok() && !is_mentioned(id)
    })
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

/// 保存済みの設定（`settings.json`）のどのカラム・プリセット・アカウントも `column_id` を使っていないか。
/// 確かめられなければ false。設定ストアではなくファイルを読むのは、保存に失敗してもストアは新しい値のまま残り、
/// 次の起動で戻ってくるカラムを「使っていない」と取り違えるため。
#[cfg(any(test, target_os = "android"))]
fn is_unreferenced_on_disk(app_data: &Path, column_id: &str) -> bool {
    let read = || {
        let text = std::fs::read_to_string(app_data.join(SETTINGS_FILE)).ok()?;
        let file: Value = serde_json::from_str(&text).ok()?;
        let settings = file.get(APP_SETTINGS_KEY)?;
        let uses = |list: &Value| {
            list.as_array().map(|items| {
                items.iter().any(|item| {
                    ["id", "accountId"]
                        .iter()
                        .any(|key| item.get(key).and_then(Value::as_str) == Some(column_id))
                })
            })
        };
        let mut used = uses(settings.get("accounts")?)? || uses(settings.get("columns")?)?;
        // プリセットは、一度も保存していない設定には無い
        if let Some(presets) = settings.pointer("/globalSettings/presets") {
            for preset in presets.as_array()? {
                used |= uses(preset.get("columns")?)?;
            }
        }
        Some(!used)
    };
    read().unwrap_or(false)
}

/// Android のログイン状態は WebView Profile（`account-<カラム ID>`）にあり、フォルダを消しても残る。
/// 保存済みの設定が使っていないカラムのものなら消してもらう。閉じただけでプリセットに残るカラムの分は消さない。
#[cfg(target_os = "android")]
pub(crate) fn forget_session(app_data: &Path, data_dir: &Path) -> Result<(), String> {
    let column_id = data_dir
        .file_name()
        .and_then(|name| name.to_str()?.strip_prefix(EXTERNAL_COLUMN_DIR_PREFIX))
        .map(|id| name_before_deletion(id).unwrap_or(id));
    match column_id {
        Some(id) if is_unreferenced_on_disk(app_data, id) => {
            crate::android_bridge::schedule_profile_deletion(id)
        }
        _ => Ok(()),
    }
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
    fn 削除の途中で残ったフォルダは設定にidが現れても見つける() {
        let fixture = Fixture::new();
        let left = fixture.dir(&format!("{PRESET}.deleting-0123"));
        for dir in [&left, &fixture.dir("memo.deleting-0123")] {
            fs::create_dir(dir).unwrap();
        }
        assert_eq!(find_half_deleted(fixture.0.path()), [left]);
        // 参照されないフォルダの方には混ざらない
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

    #[test]
    fn 保存済みの設定が使っていないカラムだけを使っていないと判定する() {
        let fixture = Fixture::new();
        let unreferenced = |id| is_unreferenced_on_disk(fixture.0.path(), id);
        assert!(unreferenced(OLD));
        assert!(!unreferenced(USED));
        assert!(!unreferenced(PRESET));

        // 削除予定にフォルダのパスが載っていても、使っていることにはしない
        let mut closing = settings();
        closing["globalSettings"]["pendingDataDirectoryDeletions"] =
            json!([fixture.dir(OLD).to_string_lossy()]);
        fixture.write("settings.json", &json!({ "appSettings": closing }));
        assert!(unreferenced(OLD));

        let mut accounts = settings();
        accounts["accounts"] = json!([{ "id": OLD }]);
        fixture.write("settings.json", &json!({ "appSettings": accounts }));
        assert!(!unreferenced(OLD));
    }

    #[test]
    fn 保存済みの設定を確かめられないときは使っていないと判定しない() {
        let fixture = Fixture::new();
        for broken in [
            json!({}),
            json!({ "appSettings": {} }),
            json!({ "appSettings": { "accounts": [], "columns": "壊れている" } }),
            json!({ "appSettings": {
                "accounts": [], "columns": [], "globalSettings": { "presets": [{}] }
            } }),
        ] {
            fixture.write("settings.json", &broken);
            assert!(!is_unreferenced_on_disk(fixture.0.path(), OLD), "{broken}");
        }
        fs::write(fixture.0.path().join("settings.json"), "{ 途中").unwrap();
        assert!(!is_unreferenced_on_disk(fixture.0.path(), OLD));
        fs::remove_file(fixture.0.path().join("settings.json")).unwrap();
        assert!(!is_unreferenced_on_disk(fixture.0.path(), OLD));
    }
}
