//! 使われなくなったアカウントの、端末に残ったログイン状態を起動時に見つける（Android）。
//!
//! Android のログイン状態は WebView Profile にあり、アカウントを消した時点で消せなかったもの
//! （以前の版で削除したアカウント、ログインの途中でアプリが終了したアカウント）が残る。
//! 外部サイトのカラムのログイン状態も同じ名前の付け方なので、閉じたときに消せなかったものはここで消える。
//! 使用中のログインを消すと利用者はログインし直すしかないため、少しでも判定できないときは何も消さない。
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use std::{fs, io};

use serde_json::Value;

use crate::commands::settings::{parse_stored_settings, ParsedSettings};
use crate::commands::settings_file::{read_all_generations, SettingsRecovery};

/// ログインの途中のアカウント ID の記録（1 行に 1 つ）。
const ADDITIONS_FILE: &str = "pending_account_additions.txt";

/// ログイン画面のコマンドと起動時の掃除が、同じファイルを同時に書き換えないようにする。
static ADDITIONS_LOCK: Mutex<()> = Mutex::new(());

/// 起動時点の、消してよいかを決める材料。画面の操作が始まる前に集めること
/// （後から集めると、このプロセスで追加しているアカウントが混ざる）。
pub(crate) struct StartupMaterials {
    /// 確定できなければ None（何も消さない）。
    known: Option<KnownAccounts>,
    /// ログイン画面を開いたまま、結果が確かめられていないアカウント。
    additions: Vec<String>,
    /// Rust 側の保存先（`<app_data>/accounts/account-<id>`）が残っているアカウント。
    data_dir_ids: Vec<String>,
}

/// 決めた結果。
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Plan {
    /// ログイン状態と保存先を消すアカウント。
    pub discard: Vec<String>,
    /// 登録まで終わっていて、追加の記録だけを外すアカウント。
    pub finished_additions: Vec<String>,
}

impl StartupMaterials {
    /// `recovery` は設定ファイルの復旧の結果、`stored` は設定ストアの `appSettings`。
    pub(crate) fn collect(
        app_data: &Path,
        recovery: Option<&SettingsRecovery>,
        stored: Option<Value>,
    ) -> Self {
        Self {
            known: KnownAccounts::read(app_data, recovery, stored),
            additions: read_additions(app_data),
            data_dir_ids: account_ids_in(&app_data.join("accounts")),
        }
    }

    /// いまの設定に登録されているアカウント（カラムが使うものを含む）。確定できなければ None。
    /// 削除を予約したプロファイルのうち、登録に戻ったものを守るのに使う。直前の世代は含めない
    /// （削除した直後のアカウントが必ず残っていて、予約を実行できなくなるため）。
    pub(crate) fn registered_ids(&self) -> Option<Vec<String>> {
        Some(self.known.as_ref()?.registered.clone())
    }

    /// `device_ids` は、この起動の最初に端末にあったアカウント（Kotlin が控えたもの）。
    pub(crate) fn plan(&self, device_ids: &[String]) -> Plan {
        let Some(known) = &self.known else {
            return Plan::default();
        };
        let mut plan = Plan::default();
        let mut seen = HashSet::new();
        for id in self.additions.iter().filter(|id| is_account_id(id)) {
            if !seen.insert(id) {
                continue;
            }
            if known.is_account(id) {
                plan.finished_additions.push(id.clone());
            } else if !known.is_in_broken_file(id) {
                plan.discard.push(id.clone());
            }
        }
        // 設定が無いのは、失われた結果かもしれないため、持ち主の無いものを判定しない。
        // 登録が 0 件というだけでは止めない（外部サイトのカラムだけを使う端末で、消す手段が無くなる）
        if !known.has_settings {
            return plan;
        }
        for id in device_ids.iter().chain(&self.data_dir_ids) {
            if is_account_id(id) && seen.insert(id) && !known.is_protected(id) {
                plan.discard.push(id.clone());
            }
        }
        plan
    }
}

/// `setup` で材料を集める。
#[cfg(target_os = "android")]
pub(crate) fn collect_at_startup(app: &tauri::AppHandle) -> Option<StartupMaterials> {
    use crate::commands::settings_file::{SettingsRecoveryState, APP_SETTINGS_KEY, SETTINGS_FILE};
    use tauri::Manager;
    use tauri_plugin_store::StoreExt;

    let app_data = app.path().app_data_dir().ok()?;
    let recovery = app
        .try_state::<SettingsRecoveryState>()
        .and_then(|state| state.0.lock().ok()?.clone());
    let stored = app.store(SETTINGS_FILE).ok()?.get(APP_SETTINGS_KEY);
    Some(StartupMaterials::collect(
        &app_data,
        recovery.as_ref(),
        stored,
    ))
}

/// 予約したプロファイルの削除を行い、登録の無いアカウントのログイン状態と保存先を消す。失敗したら記録を残し、次の起動でやり直す。
#[cfg(target_os = "android")]
pub(crate) fn discard(app: &tauri::AppHandle, materials: &StartupMaterials) -> Result<(), String> {
    use tauri::Manager;

    if let Some(registered) = materials.registered_ids() {
        crate::android_bridge::run_pending_profile_deletions(&registered)?;
    }
    let device_ids = crate::android_bridge::stored_account_ids()?;
    let plan = materials.plan(&device_ids);
    if plan == Plan::default() {
        return Ok(());
    }
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    if !plan.discard.is_empty() {
        log::info!("discarding {} leftover accounts", plan.discard.len());
        crate::android_bridge::remove_account_sessions(&plan.discard)?;
        remove_data_dirs(&app_data, &plan.discard)?;
    }
    let settled = [plan.discard, plan.finished_additions].concat();
    forget_additions(&app_data, &settled).map_err(|e| e.to_string())
}

/// アカウントの保存先（`<app_data>/accounts/account-<id>`）を消す。無ければ何もしない。
fn remove_data_dirs(app_data: &Path, account_ids: &[String]) -> Result<(), String> {
    for id in account_ids {
        match fs::remove_dir_all(app_data.join("accounts").join(format!("account-{id}"))) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(())
}

/// 設定に現れるアカウント。現在の設定だけでなく、直前の世代と壊れた設定の退避も含む
/// （利用者が手で戻せるものを消さないため）。
struct KnownAccounts {
    /// 保存済みの設定があるか。まだ一度も保存していない端末では false。
    has_settings: bool,
    /// いまの設定の登録アカウントと、カラムが使うアカウント。
    registered: Vec<String>,
    accounts: HashSet<String>,
    /// アカウント以外で、そのアカウントのログイン状態を使うもの（カラムなど）の参照。
    used: HashSet<String>,
    /// 解析できない世代の中身。ID が文字列として現れれば守る。
    broken_files: Vec<String>,
}

impl KnownAccounts {
    fn read(
        app_data: &Path,
        recovery: Option<&SettingsRecovery>,
        stored: Option<Value>,
    ) -> Option<Self> {
        if recovery != Some(&SettingsRecovery::Healthy) {
            return None;
        }
        let files = read_all_generations(app_data).ok()?;
        let (has_settings, registered) = match parse_stored_settings(stored) {
            ParsedSettings::Loaded(settings) => {
                let accounts = settings.accounts.iter().map(|a| a.id.clone());
                let used = settings.columns.iter().map(|c| c.account_id.clone());
                (true, accounts.chain(used).collect())
            }
            // まだ一度も保存していない端末。ファイルがあるのに中身が無いのは、失われたのかもしれない
            ParsedSettings::Missing if files.is_empty() => (false, Vec::new()),
            ParsedSettings::Missing | ParsedSettings::Invalid { .. } => return None,
        };
        let mut known = Self {
            has_settings,
            registered,
            accounts: HashSet::new(),
            used: HashSet::new(),
            broken_files: Vec::new(),
        };
        for text in files {
            known.add_file(text);
        }
        Some(known)
    }

    fn add_file(&mut self, text: String) {
        let parsed = serde_json::from_str::<Value>(&text).ok();
        // 解析に失敗した設定の退避は、appSettings の中身だけを持つ
        let settings = parsed
            .as_ref()
            .map(|value| value.get("appSettings").unwrap_or(value));
        let (Some(accounts), Some(columns)) = (
            settings.and_then(|s| s.get("accounts")?.as_array()),
            settings.and_then(|s| s.get("columns")?.as_array()),
        ) else {
            self.broken_files.push(text);
            return;
        };
        self.accounts.extend(strings(accounts, "id"));
        self.used.extend(strings(columns, "accountId"));
        // プリセットの X のカラムは、削除したアカウントを参照したまま残る。外部サイトのログインだけを守る
        let presets = settings
            .and_then(|s| s.pointer("/globalSettings/presets")?.as_array())
            .into_iter()
            .flatten()
            .filter_map(|preset| preset.get("columns")?.as_array())
            .flatten()
            .filter(|column| column.get("pageType").and_then(Value::as_str) == Some("external"));
        self.used.extend(strings(presets, "accountId"));
    }

    fn is_account(&self, id: &str) -> bool {
        self.accounts.contains(id) || self.used.contains(id)
    }

    fn is_in_broken_file(&self, id: &str) -> bool {
        self.broken_files.iter().any(|text| text.contains(id))
    }

    fn is_protected(&self, id: &str) -> bool {
        self.is_account(id) || self.is_in_broken_file(id)
    }
}

/// 各要素の `key` の文字列を集める。
fn strings<'a>(values: impl IntoIterator<Item = &'a Value>, key: &str) -> Vec<String> {
    values
        .into_iter()
        .filter_map(|value| value.get(key)?.as_str().map(String::from))
        .collect()
}

/// `account-<id>` という名前のフォルダの ID を返す。読めなければ空。
fn account_ids_in(accounts_dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(accounts_dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            Some(name.to_str()?.strip_prefix("account-")?.to_string())
        })
        .collect()
}

/// アカウントの追加で作る ID（ハイフン区切り・小文字の UUID）か。
/// 人が作ったフォルダや、別の用途のプロファイルを対象にしないため、形が少しでも違えば false。
fn is_account_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.hyphenated().to_string() == id)
}

/// ログイン画面を開く前に呼ぶ。途中でアプリが終了しても、次の起動で作りかけを見つけられるようにする。
pub(crate) fn record_addition(app_data: &Path, account_id: &str) -> io::Result<()> {
    update_additions(app_data, |ids| ids.push(account_id.to_string()))
}

/// 片付けたか、登録を確かめた記録を外す。
pub(crate) fn forget_additions(app_data: &Path, account_ids: &[String]) -> io::Result<()> {
    update_additions(app_data, |ids| ids.retain(|id| !account_ids.contains(id)))
}

fn read_additions(app_data: &Path) -> Vec<String> {
    fs::read_to_string(app_data.join(ADDITIONS_FILE))
        .unwrap_or_default()
        .lines()
        .map(String::from)
        .collect()
}

fn update_additions(app_data: &Path, change: impl FnOnce(&mut Vec<String>)) -> io::Result<()> {
    let _guard = ADDITIONS_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut ids = read_additions(app_data);
    change(&mut ids);
    let text: String = ids.iter().map(|id| format!("{id}\n")).collect();
    let temp = app_data.join(format!("{ADDITIONS_FILE}.tmp"));
    fs::write(&temp, text)?;
    fs::rename(temp, app_data.join(ADDITIONS_FILE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const A: &str = "aaaaaaaa-1111-4111-8111-111111111111";
    const B: &str = "bbbbbbbb-2222-4222-8222-222222222222";
    const C: &str = "cccccccc-3333-4333-8333-333333333333";
    /// どこにも登録が無く、消えるべきもの（「消さない」の確認が、設定を読めていないせいで通らないようにする）。
    const LEFTOVER: &str = "dddddddd-4444-4444-8444-444444444444";

    fn account(id: &str) -> Value {
        json!({ "id": id, "label": "x", "dataDirectory": format!("/data/accounts/account-{id}"),
                "color": "#000", "createdAt": "2026-01-01T00:00:00Z" })
    }

    fn column(account_id: &str, page_type: &str) -> Value {
        json!({ "id": "col-1", "accountId": account_id, "pageType": page_type,
                "order": 0, "width": 350, "settings": {} })
    }

    fn settings(accounts: &[&str], columns: Vec<Value>, presets: Vec<Value>) -> Value {
        json!({
            "accounts": accounts.iter().map(|id| account(id)).collect::<Vec<_>>(),
            "columns": columns,
            "globalSettings": { "presets": presets },
        })
    }

    struct Device {
        dir: tempfile::TempDir,
        recovery: SettingsRecovery,
        stored: Option<Value>,
    }

    impl Device {
        /// `app_settings` を保存してある、正常に起動した端末。
        fn with(app_settings: Value) -> Self {
            let device = Self {
                dir: tempfile::tempdir().unwrap(),
                recovery: SettingsRecovery::Healthy,
                stored: Some(app_settings.clone()),
            };
            device.write(
                "settings.json",
                &json!({ "appSettings": app_settings }).to_string(),
            );
            device
        }

        fn write(&self, name: &str, text: &str) {
            std::fs::write(self.dir.path().join(name), text).unwrap();
        }

        fn plan(&self, ids: &[&str]) -> Plan {
            let ids: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
            StartupMaterials::collect(self.dir.path(), Some(&self.recovery), self.stored.clone())
                .plan(&ids)
        }

        fn discarded(&self, ids: &[&str]) -> Vec<String> {
            self.plan(ids).discard
        }
    }

    #[test]
    fn 登録もどの世代の設定にも無いアカウントだけを消す() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        device.write(
            "settings.json.prev",
            &json!({ "appSettings": settings(&[A, C], vec![], vec![]) }).to_string(),
        );
        assert_eq!(device.discarded(&[A, B, C]), vec![B.to_string()]);
    }

    #[test]
    fn カラムだけが参照しているアカウントは消さない() {
        let device = Device::with(settings(&[A], vec![column(B, "home")], vec![]));
        assert_eq!(device.discarded(&[A, B, LEFTOVER]), vec![LEFTOVER]);
    }

    #[test]
    fn プリセットの外部サイトのカラムが使うものは消さず削除済みアカウントの参照では残さない() {
        let preset = json!({ "id": "p", "name": "p",
            "columns": [column(B, "external"), column(C, "home")] });
        let device = Device::with(settings(&[A], vec![], vec![preset]));
        assert_eq!(device.discarded(&[A, B, C]), vec![C.to_string()]);
    }

    #[test]
    fn 退避した壊れた設定に現れるアカウントは消さない() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        // 解析に失敗した設定の退避（appSettings の中身だけが入る）と、途中で切れたファイル
        device.write(
            "settings.json.20260101-000000.bak",
            &settings(&[B], vec![], vec![]).to_string(),
        );
        device.write(
            "settings.json.20260102-000000.bak",
            &format!("{{\"appSettings\":{{\"accounts\":[{{\"id\":\"{C}\""),
        );
        assert_eq!(device.discarded(&[A, B, C, LEFTOVER]), vec![LEFTOVER]);
    }

    #[test]
    fn 設定を確定できないときは何も消さない() {
        let healthy = settings(&[A], vec![], vec![]);
        for recovery in [
            SettingsRecovery::Restored,
            SettingsRecovery::Unrecoverable { backup_path: None },
            SettingsRecovery::Unreadable,
        ] {
            let mut device = Device::with(healthy.clone());
            device.recovery = recovery.clone();
            assert!(device.discarded(&[A, B]).is_empty(), "{recovery:?}");
        }

        let mut missing = Device::with(healthy.clone());
        missing.stored = None;
        assert!(missing.discarded(&[A, B]).is_empty(), "設定が無い");

        let invalid = Device::with(json!({ "accounts": "壊れた値", "columns": [] }));
        assert!(invalid.discarded(&[A, B]).is_empty(), "解析できない");

        let materials = StartupMaterials::collect(missing.dir.path(), None, Some(healthy));
        assert!(
            materials.plan(&[B.to_string()]).discard.is_empty(),
            "復旧の結果が無い"
        );
    }

    #[test]
    fn 読み取れない世代があるときは何も消さない() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        // フォルダは読み取りに失敗する
        std::fs::create_dir(device.dir.path().join("settings.json.prev")).unwrap();
        assert!(device.discarded(&[A, B]).is_empty());
    }

    #[test]
    fn 登録アカウントが無くてもどの設定にも無いものだけを消す() {
        let preset = json!({ "id": "p", "name": "p", "columns": [column(B, "external")] });
        let device = Device::with(settings(&[], vec![column(A, "external")], vec![preset]));
        device.write(
            "settings.json.20260101-000000.bak",
            &settings(&[C], vec![], vec![]).to_string(),
        );
        assert_eq!(device.discarded(&[A, B, C, LEFTOVER]), vec![LEFTOVER]);
    }

    #[test]
    fn 最後のカラムを閉じて何も無くなった設定でも残ったものを消す() {
        let device = Device::with(settings(&[], vec![], vec![]));
        assert_eq!(device.discarded(&[LEFTOVER]), vec![LEFTOVER]);
    }

    #[test]
    fn 登録アカウントが無く設定を確定できないときは何も消さない() {
        let mut device = Device::with(settings(&[], vec![], vec![]));
        device.recovery = SettingsRecovery::Restored;
        assert!(device.discarded(&[LEFTOVER]).is_empty(), "前の世代に戻した");
        device.recovery = SettingsRecovery::Healthy;
        device.stored = None;
        assert!(device.discarded(&[LEFTOVER]).is_empty(), "中身が無い");
        std::fs::remove_file(device.dir.path().join("settings.json")).unwrap();
        assert!(
            device.discarded(&[LEFTOVER]).is_empty(),
            "まだ保存していない"
        );
    }

    #[test]
    fn 命名規則に合わない名前は対象にしない() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        let upper = B.to_uppercase();
        let suffixed = format!("{B}x");
        let braced = format!("{{{B}}}");
        let simple = B.replace('-', "");
        for id in ["", "..", "default", &upper, &suffixed, &braced, &simple] {
            assert_eq!(device.discarded(&[id, LEFTOVER]), vec![LEFTOVER], "{id}");
        }
    }

    #[test]
    fn 保存先のフォルダだけが残っているアカウントも消す() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        for name in [
            format!("account-{A}"),
            format!("account-{B}"),
            "other".to_string(),
        ] {
            std::fs::create_dir_all(device.dir.path().join("accounts").join(name)).unwrap();
        }
        assert_eq!(device.discarded(&[]), vec![B.to_string()]);
    }

    #[test]
    fn 追加の途中で終わったアカウントは登録が無くても消す() {
        let device = Device::with(settings(&[], vec![], vec![]));
        record_addition(device.dir.path(), B).unwrap();
        assert_eq!(device.discarded(&[]), vec![B.to_string()]);
    }

    #[test]
    fn 設定をまだ一度も保存していない端末でも追加の途中のアカウントを消す() {
        let mut device = Device::with(json!({}));
        std::fs::remove_file(device.dir.path().join("settings.json")).unwrap();
        device.stored = None;
        record_addition(device.dir.path(), B).unwrap();
        assert_eq!(device.discarded(&[B, C]), vec![B.to_string()]);
    }

    #[test]
    fn 名前の入力前に終了して削除予定に入ったアカウントも消す() {
        let mut stored = settings(&[], vec![], vec![]);
        stored["globalSettings"]["pendingDataDirectoryDeletions"] =
            json!([format!("/data/accounts/account-{B}")]);
        let device = Device::with(stored);
        record_addition(device.dir.path(), B).unwrap();
        assert_eq!(device.discarded(&[B]), vec![B.to_string()]);
    }

    #[test]
    fn 登録されたアカウントは消さず追加の記録だけを外す() {
        let device = Device::with(settings(&[A], vec![], vec![]));
        record_addition(device.dir.path(), A).unwrap();
        let plan = device.plan(&[A]);
        assert_eq!(plan.discard, Vec::<String>::new());
        assert_eq!(plan.finished_additions, vec![A.to_string()]);
    }

    #[test]
    fn 設定を確定できないときは追加の記録を残す() {
        let mut device = Device::with(settings(&[], vec![], vec![]));
        device.recovery = SettingsRecovery::Restored;
        record_addition(device.dir.path(), B).unwrap();
        assert_eq!(device.plan(&[B]), Plan::default());
    }

    #[test]
    fn 追加の記録は指定した分だけ外れ残りは次の起動でも読める() {
        let device = Device::with(settings(&[], vec![], vec![]));
        for id in [A, B, B, C] {
            record_addition(device.dir.path(), id).unwrap();
        }
        forget_additions(device.dir.path(), &[A.to_string(), C.to_string()]).unwrap();
        assert_eq!(device.discarded(&[]), vec![B.to_string()]);
        forget_additions(device.dir.path(), &[B.to_string()]).unwrap();
        assert!(device.discarded(&[]).is_empty());
    }

    fn registered(device: &Device) -> Option<Vec<String>> {
        StartupMaterials::collect(
            device.dir.path(),
            Some(&device.recovery),
            device.stored.clone(),
        )
        .registered_ids()
    }

    #[test]
    fn 削除の予約から守るのは現在の設定のアカウントとカラムだけ() {
        let device = Device::with(settings(&[A], vec![column(B, "home")], vec![]));
        // 削除した直後のアカウントは、必ず直前の世代に残っている
        device.write(
            "settings.json.prev",
            &json!({ "appSettings": settings(&[A, C], vec![], vec![]) }).to_string(),
        );
        assert_eq!(
            registered(&device),
            Some(vec![A.to_string(), B.to_string()])
        );
    }

    #[test]
    fn 最後のアカウントを削除した後も予約を実行できる() {
        let device = Device::with(settings(&[], vec![], vec![]));
        assert_eq!(registered(&device), Some(vec![]));
    }

    #[test]
    fn 設定を確定できないときは削除の予約を実行しない() {
        let mut device = Device::with(settings(&[A], vec![], vec![]));
        device.recovery = SettingsRecovery::Restored;
        assert_eq!(registered(&device), None);

        let invalid = Device::with(json!({ "accounts": "壊れた値", "columns": [] }));
        assert_eq!(registered(&invalid), None);
    }

    #[test]
    fn 保存先は指定したアカウントの分だけ消える() {
        let dir = tempfile::tempdir().unwrap();
        for id in [A, B] {
            let account = dir.path().join("accounts").join(format!("account-{id}"));
            std::fs::create_dir_all(account.join("sub")).unwrap();
        }
        remove_data_dirs(dir.path(), &[B.to_string(), C.to_string()]).unwrap();
        assert_eq!(account_ids_in(&dir.path().join("accounts")), vec![A]);
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        fn id(n: u128) -> String {
            uuid::Uuid::from_u128(n).hyphenated().to_string()
        }

        proptest! {
            /// 登録の状態・端末の中身・追加の記録がどうであっても、登録アカウントは消さない。
            #[test]
            fn 登録アカウントは決して消さない(
                registered in proptest::collection::vec(any::<u128>(), 0..5),
                others in proptest::collection::vec(any::<u128>(), 0..5),
                recorded in any::<bool>(),
            ) {
                let registered: Vec<String> = registered.into_iter().map(id).collect();
                let refs: Vec<&str> = registered.iter().map(String::as_str).collect();
                let device = Device::with(settings(&refs, vec![], vec![]));
                let mut on_device: Vec<String> = others.into_iter().map(id).collect();
                on_device.extend(registered.clone());
                if recorded {
                    for id in &on_device {
                        record_addition(device.dir.path(), id).unwrap();
                    }
                }
                let ids: Vec<&str> = on_device.iter().map(String::as_str).collect();
                for id in device.discarded(&ids) {
                    prop_assert!(!registered.contains(&id));
                }
            }

            /// 登録アカウントが無くても、配置とプリセットの外部サイトのカラムが使うものは残し、ほかは消す。
            #[test]
            fn 外部サイトのカラムが使うものだけが残る(
                shown in proptest::collection::hash_set(any::<u128>(), 0..5),
                kept in proptest::collection::hash_set(any::<u128>(), 0..5),
                others in proptest::collection::hash_set(any::<u128>(), 0..5),
            ) {
                let columns = |ids: &HashSet<u128>| -> Vec<Value> {
                    ids.iter().map(|n| column(&id(*n), "external")).collect()
                };
                let preset = json!({ "id": "p", "name": "p", "columns": columns(&kept) });
                let device = Device::with(settings(&[], columns(&shown), vec![preset]));
                let used: HashSet<u128> = shown.union(&kept).copied().collect();
                let on_device: Vec<String> =
                    used.union(&others).map(|n| id(*n)).collect();
                let ids: Vec<&str> = on_device.iter().map(String::as_str).collect();
                let discarded: HashSet<String> = device.discarded(&ids).into_iter().collect();
                let expected: HashSet<String> =
                    others.difference(&used).map(|n| id(*n)).collect();
                prop_assert_eq!(discarded, expected);
            }
        }
    }
}
