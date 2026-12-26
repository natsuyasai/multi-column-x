// src-tauri/src/state.rs
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub struct WebviewRegistry {
    pub entries: HashMap<String, WebviewEntry>,
}

pub struct WebviewEntry {
    #[allow(dead_code)]
    pub column_id: String,
    #[allow(dead_code)]
    pub account_id: String,
    pub data_directory: String,
}

/// カラム WebView の作成・削除をラベルごとに 1 件ずつにする排他。
/// Tauri は WebView を作成の完了後に表へ登録するため、作成中に同じラベルを操作すると、
/// 削除は何も閉じずに成功し、作成は重複検査を通って 2 枚目ができる。
#[derive(Default)]
pub struct ColumnOperationLocks {
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl ColumnOperationLocks {
    /// 先に取った処理の完了を待って排他を取る。返り値を破棄すると解放する。
    /// 表のロックは排他を待つ前に放す（await をまたいで持たない）。
    pub async fn acquire(&self, label: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self
                .locks
                .lock()
                .expect("column operation locks mutex poisoned");
            // 使われていない分（表だけが持つもの）を捨て、削除済みカラムの分を溜めない
            locks.retain(|_, lock| Arc::strong_count(lock) > 1);
            Arc::clone(locks.entry(label.to_string()).or_default())
        };
        lock.lock_owned().await
    }
}

/// 常駐コンポーズ WebView の状態（デスクトップ / Android 共通）。
pub struct ComposeSession {
    pub label: String,
    pub account_id: String,
}

/// open_compose_window が取るべきアクション。
#[derive(Debug, PartialEq)]
pub enum ComposeAction {
    /// 既存の常駐を再表示して /compose/post へ遷移する
    Reuse { label: String },
    /// アカウントが変わったため旧常駐を破棄して作り直す
    Replace { old_label: String },
    /// 常駐が無いので新規作成する
    CreateNew,
}

/// 現在の常駐コンポーズ状態と要求されたアカウントIDから、取るべきアクションを判定する。
pub fn decide_compose_action(
    current: Option<&ComposeSession>,
    requested_account_id: &str,
) -> ComposeAction {
    match current {
        None => ComposeAction::CreateNew,
        Some(session) if session.account_id == requested_account_id => ComposeAction::Reuse {
            label: session.label.clone(),
        },
        Some(session) => ComposeAction::Replace {
            old_label: session.label.clone(),
        },
    }
}

/// 指定した label が現在常駐しているコンポーズ WebView のものかどうかを判定する。
/// close_popup_window の Esc 経路で「破棄せず非表示にする」対象かどうかの判定に使う。
pub fn is_persistent_compose_label(compose: Option<&ComposeSession>, label: &str) -> bool {
    compose.is_some_and(|session| session.label == label)
}

pub struct AppState {
    pub registry: Mutex<WebviewRegistry>,
    pub column_operations: ColumnOperationLocks,
    pub compose: Mutex<Option<ComposeSession>>,
    /// 投稿ウィンドウのピンの値の写し。保存元はメインウィンドウの設定で、未受信なら None。
    #[cfg(desktop)]
    pub compose_keep_open: Mutex<Option<bool>>,
    /// 現在追跡中の公式設定ポップアップのラベル（アカウント切替時は新ラベルへ付け替える。
    /// 実際に破棄された時点でこのラベルと一致すれば OFFICIAL_SETTINGS_POPUP_CLOSED を emit する）。
    pub official_settings_popup_label: Mutex<Option<String>>,
    /// 最後にフォーカスしたポップアップのラベル（アプリ終了時に位置とサイズを記憶する対象を選ぶ）。
    #[cfg(desktop)]
    pub last_focused_popup_label: Mutex<Option<String>>,
    /// メインウィンドウの終了処理に入ったか。立った後は個々のポップアップが閉じても位置とサイズを記憶しない。
    #[cfg(desktop)]
    pub popup_bounds_exiting: std::sync::atomic::AtomicBool,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            registry: Mutex::new(WebviewRegistry {
                entries: HashMap::new(),
            }),
            column_operations: ColumnOperationLocks::default(),
            compose: Mutex::new(None),
            #[cfg(desktop)]
            compose_keep_open: Mutex::new(None),
            official_settings_popup_label: Mutex::new(None),
            #[cfg(desktop)]
            last_focused_popup_label: Mutex::new(None),
            #[cfg(desktop)]
            popup_bounds_exiting: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

impl WebviewRegistry {
    pub fn register(
        &mut self,
        label: String,
        column_id: String,
        account_id: String,
        data_directory: String,
    ) {
        self.entries.insert(
            label,
            WebviewEntry {
                column_id,
                account_id,
                data_directory,
            },
        );
    }

    pub fn unregister(&mut self, label: &str) {
        self.entries.remove(label);
    }

    pub fn get_account_id(&self, label: &str) -> Option<&str> {
        self.entries.get(label).map(|e| e.account_id.as_str())
    }

    /// Android はアカウント ID でセッションを分けるため使わない。
    #[cfg(any(test, not(target_os = "android")))]
    pub fn get_data_directory(&self, label: &str) -> Option<&str> {
        self.entries.get(label).map(|e| e.data_directory.as_str())
    }

    /// 稼働中プロファイル（data_directory）ごとの代表 label。
    /// 空の data_directory は除外し、同一 data_directory では辞書順最小の label を代表にする。
    /// 結果は data_directory 順（決定的）。
    pub fn distinct_data_directories(&self) -> Vec<(String, String)> {
        let mut representatives: HashMap<&str, &str> = HashMap::new();
        for (label, entry) in &self.entries {
            if entry.data_directory.is_empty() {
                continue;
            }
            representatives
                .entry(entry.data_directory.as_str())
                .and_modify(|current| {
                    if label.as_str() < *current {
                        *current = label.as_str();
                    }
                })
                .or_insert(label.as_str());
        }
        let mut result: Vec<(String, String)> = representatives
            .into_iter()
            .map(|(dir, label)| (dir.to_string(), label.to_string()))
            .collect();
        result.sort();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_registry() -> WebviewRegistry {
        WebviewRegistry {
            entries: HashMap::new(),
        }
    }

    #[tokio::test]
    async fn 同じlabelの操作は先の操作が終わるまで待つ() {
        let locks = ColumnOperationLocks::default();
        let first = locks.acquire("column-1").await;
        let mut second = Box::pin(locks.acquire("column-1"));
        let wait = std::time::Duration::from_millis(20);
        assert!(tokio::time::timeout(wait, second.as_mut()).await.is_err());
        drop(first);
        assert!(tokio::time::timeout(wait, second).await.is_ok());
    }

    #[tokio::test]
    async fn 別のlabelの操作は待たない() {
        let locks = ColumnOperationLocks::default();
        let _first = locks.acquire("column-1").await;
        let wait = std::time::Duration::from_millis(20);
        assert!(tokio::time::timeout(wait, locks.acquire("column-2"))
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn 終わった操作のlabelは次の操作のときに表から消える() {
        let locks = ColumnOperationLocks::default();
        drop(locks.acquire("column-1").await);
        let _second = locks.acquire("column-2").await;
        let labels: Vec<String> = locks.locks.lock().unwrap().keys().cloned().collect();
        assert_eq!(labels, vec!["column-2".to_string()]);
    }

    #[test]
    fn register_したlabelでaccount_idとdata_directoryが取得できる() {
        let mut registry = new_registry();
        registry.register(
            "col-1".to_string(),
            "column-1".to_string(),
            "account-1".to_string(),
            "/data/dir/1".to_string(),
        );
        assert_eq!(registry.get_account_id("col-1"), Some("account-1"));
        assert_eq!(registry.get_data_directory("col-1"), Some("/data/dir/1"));
    }

    #[test]
    fn unregister_したlabelはget系がnoneを返す() {
        let mut registry = new_registry();
        registry.register(
            "col-1".to_string(),
            "column-1".to_string(),
            "account-1".to_string(),
            "/data/dir/1".to_string(),
        );
        registry.unregister("col-1");
        assert_eq!(registry.get_account_id("col-1"), None);
        assert_eq!(registry.get_data_directory("col-1"), None);
    }

    #[test]
    fn 未登録のlabelはget系がnoneを返す() {
        let registry = new_registry();
        assert_eq!(registry.get_account_id("unknown"), None);
        assert_eq!(registry.get_data_directory("unknown"), None);
    }

    #[test]
    fn 存在しないlabelをunregisterしてもパニックしない() {
        let mut registry = new_registry();
        registry.unregister("unknown");
        assert_eq!(registry.get_account_id("unknown"), None);
    }

    #[test]
    fn 同一labelをregisterすると最新の値で上書きされる() {
        let mut registry = new_registry();
        registry.register(
            "col-1".to_string(),
            "column-1".to_string(),
            "account-old".to_string(),
            "/data/dir/old".to_string(),
        );
        registry.register(
            "col-1".to_string(),
            "column-1".to_string(),
            "account-new".to_string(),
            "/data/dir/new".to_string(),
        );
        assert_eq!(registry.get_account_id("col-1"), Some("account-new"));
        assert_eq!(registry.get_data_directory("col-1"), Some("/data/dir/new"));
        assert_eq!(registry.entries.len(), 1);
    }

    #[test]
    fn 複数のlabelを独立して登録できる() {
        let mut registry = new_registry();
        registry.register(
            "col-1".to_string(),
            "column-1".to_string(),
            "account-1".to_string(),
            "/data/dir/1".to_string(),
        );
        registry.register(
            "col-2".to_string(),
            "column-2".to_string(),
            "account-2".to_string(),
            "/data/dir/2".to_string(),
        );
        assert_eq!(registry.get_account_id("col-1"), Some("account-1"));
        assert_eq!(registry.get_account_id("col-2"), Some("account-2"));
        registry.unregister("col-1");
        assert_eq!(registry.get_account_id("col-1"), None);
        assert_eq!(registry.get_account_id("col-2"), Some("account-2"));
    }

    #[test]
    fn app_state_newは空のregistryを持つ() {
        let state = AppState::new();
        let registry = state.registry.lock().unwrap();
        assert!(registry.entries.is_empty());
    }

    #[test]
    fn app_state_newはcomposeがnoneである() {
        let state = AppState::new();
        let compose = state.compose.lock().unwrap();
        assert!(compose.is_none());
    }

    #[test]
    fn app_state_newは公式設定ポップアップ追跡ラベルがnoneである() {
        let state = AppState::new();
        let label = state.official_settings_popup_label.lock().unwrap();
        assert!(label.is_none());
    }

    #[test]
    fn decide_compose_actionは常駐なしのときcreate_newを返す() {
        let action = decide_compose_action(None, "account-1");
        assert_eq!(action, ComposeAction::CreateNew);
    }

    #[test]
    fn decide_compose_actionは同一アカウントのときreuseを返しlabelが一致する() {
        let current = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-1".to_string(),
        };
        let action = decide_compose_action(Some(&current), "account-1");
        assert_eq!(
            action,
            ComposeAction::Reuse {
                label: "compose-1".to_string()
            }
        );
    }

    #[test]
    fn decide_compose_actionは別アカウントのときreplaceを返しold_labelが旧常駐のlabelである() {
        let current = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-old".to_string(),
        };
        let action = decide_compose_action(Some(&current), "account-new");
        assert_eq!(
            action,
            ComposeAction::Replace {
                old_label: "compose-1".to_string()
            }
        );
    }

    #[test]
    fn is_persistent_compose_labelは常駐なしのときfalseを返す() {
        assert!(!is_persistent_compose_label(None, "compose-1"));
    }

    #[test]
    fn is_persistent_compose_labelは常駐labelと一致するときtrueを返す() {
        let current = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-1".to_string(),
        };
        assert!(is_persistent_compose_label(Some(&current), "compose-1"));
    }

    #[test]
    fn is_persistent_compose_labelは常駐labelと不一致のときfalseを返す() {
        let current = ComposeSession {
            label: "compose-1".to_string(),
            account_id: "account-1".to_string(),
        };
        assert!(!is_persistent_compose_label(Some(&current), "popup-2"));
    }

    #[test]
    fn data_directoryで重複排除し代表labelは辞書順最小になる() {
        let mut registry = new_registry();
        for (label, dir) in [
            ("c-2", "/d/b"),
            ("c-1", "/d/b"),
            ("c-3", "/d/a"),
            ("c-0", ""),
        ] {
            registry.register(label.into(), "col".into(), "acc".into(), dir.into());
        }
        assert_eq!(
            registry.distinct_data_directories(),
            vec![
                ("/d/a".to_string(), "c-3".to_string()),
                ("/d/b".to_string(), "c-1".to_string()),
            ]
        );
    }

    #[test]
    fn 空のregistryではdistinct_data_directoriesが空になる() {
        assert!(new_registry().distinct_data_directories().is_empty());
    }
}
