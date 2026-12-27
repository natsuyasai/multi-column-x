//! settings.json の破損耐性（アトミック書き込み・起動時の検査と復旧）。
use std::{collections::HashMap, fs, io, path::Path, sync::Mutex, time::Duration};

use tauri::Manager;

pub(crate) const SETTINGS_FILE: &str = "settings.json";
/// settings.json 内でアプリ設定（`AppSettingsData`）を保存するキー。
pub(crate) const APP_SETTINGS_KEY: &str = "appSettings";
pub(crate) const PREV_FILE: &str = "settings.json.prev";
const TMP_FILE: &str = "settings.json.tmp";

/// 設定ファイルのすべての世代（`settings.json`、`.prev`、`.tmp`、`.bak`）の中身を読む。
/// 1 つでも読めなければ Err（そこから参照されるものを守れないため）。
pub(crate) fn read_all_generations(app_data: &Path) -> io::Result<Vec<String>> {
    let entries = match std::fs::read_dir(app_data) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut files = Vec::new();
    for entry in entries {
        let entry = entry?;
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with(SETTINGS_FILE)
        {
            files.push(String::from_utf8_lossy(&std::fs::read(entry.path())?).into_owned());
        }
    }
    Ok(files)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SettingsRecovery {
    Healthy,
    Restored,
    Unrecoverable {
        backup_path: Option<String>,
    },
    /// 読み取り自体に失敗した。中身は正常かもしれないので、以後の書き込みを止める。
    Unreadable,
}

pub(crate) struct SettingsRecoveryState(pub Mutex<Option<SettingsRecovery>>);

impl SettingsRecoveryState {
    fn is_unreadable(&self) -> bool {
        let recovery = self.0.lock().unwrap_or_else(|e| e.into_inner());
        matches!(*recovery, Some(SettingsRecovery::Unreadable))
    }
}

/// 読み取りを再試行する間隔。ウイルス対策ソフトなどによる一時的な占有をやり過ごす。
/// 起動を待たせるので、合計は 1 秒以内に収める。
const READ_RETRY_DELAYS: [Duration; 4] = [
    Duration::from_millis(50),
    Duration::from_millis(100),
    Duration::from_millis(250),
    Duration::from_millis(500),
];

/// 読み取りに失敗したら間隔を空けて再試行する。ファイルが無いときは待たずに返す。
fn read_with_retry(
    mut read: impl FnMut() -> io::Result<Vec<u8>>,
    mut wait: impl FnMut(Duration),
) -> io::Result<Vec<u8>> {
    for delay in READ_RETRY_DELAYS {
        match read() {
            Err(e) if e.kind() != io::ErrorKind::NotFound => wait(delay),
            result => return result,
        }
    }
    read()
}

fn read_settings_file(path: &Path) -> io::Result<Vec<u8>> {
    read_with_retry(|| fs::read(path), std::thread::sleep)
}

/// JSON としてパースでき、トップレベルがオブジェクトなら true。
fn is_valid_settings_bytes(bytes: &[u8]) -> bool {
    matches!(
        serde_json::from_slice::<serde_json::Value>(bytes),
        Ok(serde_json::Value::Object(_))
    )
}

/// 一時ファイルに write_fn で書き込み → sync_all → rename で path を置換する。
/// write_fn が Err を返したら一時ファイルを削除して Err を返し、path は変更しない。
pub(crate) fn atomic_write_with<F>(path: &Path, write_fn: F) -> io::Result<()>
where
    F: FnOnce(&mut fs::File) -> io::Result<()>,
{
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let tmp_path = parent.join(TMP_FILE);
    let result = (|| {
        let mut file = fs::File::create(&tmp_path)?;
        write_fn(&mut file)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp_path, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }
    sync_parent_dir(parent);
    Ok(())
}

/// 親ディレクトリを fsync する（unix のみ。失敗しても保存は成功扱い）。
#[cfg(unix)]
fn sync_parent_dir(parent: &Path) {
    if let Err(e) = fs::File::open(parent).and_then(|dir| dir.sync_all()) {
        log::warn!("failed to fsync the settings directory: {e}");
    }
}

#[cfg(not(unix))]
fn sync_parent_dir(_parent: &Path) {}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use io::Write;
    atomic_write_with(path, |file| file.write_all(bytes))
}

/// main が正常なら prev へコピー（失敗は log::warn! のみで保存は継続）→ main をアトミックに置換。
pub(crate) fn write_settings_atomically(dir: &Path, bytes: &[u8]) -> io::Result<()> {
    let main = dir.join(SETTINGS_FILE);
    if fs::read(&main).is_ok_and(|b| is_valid_settings_bytes(&b)) {
        if let Err(e) = fs::copy(&main, dir.join(PREV_FILE)) {
            log::warn!("failed to save the previous generation of the settings: {e}");
        }
    }
    atomic_write(&main, bytes)
}

/// 並行する保存（ユーザー設定・ウィンドウ位置・拡張機能など）の、ストアの写しの取得から
/// ファイルの書き込みまでを直列化する。一時ファイルの衝突を防ぎ、後から書く側が必ず最新の写しを書く。
static SAVE_LOCK: Mutex<()> = Mutex::new(());

const UNREADABLE_AT_STARTUP: &str = "the settings file could not be read at startup";

/// 起動時に設定ファイルを読み取れていれば（復旧した場合を含む）書き込んでよい。
fn check_writable(state: Option<&SettingsRecoveryState>) -> Result<(), &'static str> {
    if state.is_some_and(SettingsRecoveryState::is_unreadable) {
        return Err(UNREADABLE_AT_STARTUP);
    }
    Ok(())
}

fn refuse_to_serialize(
    _: &HashMap<String, serde_json::Value>,
) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
    Err(UNREADABLE_AT_STARTUP.into())
}

/// 起動時に設定ファイルを読み取れなかったなら、ストアを書き込めないものへ差し替えて Err を返す。
///
/// このときのストアは空で、書き出すと読めなかっただけの正常な設定を失う。
/// プラグインの終了時の保存は登録時（`lib.rs` の `settings_store_builder`）に止めてあるが、
/// 登録のしかたが変わっても空の内容で上書きしないよう、ここでも書けないストアにする。
/// `Store::close_resource` は登録も消し、次の `app.store()` が自動保存つきで作り直すので使わない。
pub(crate) fn block_writes_if_unreadable(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.try_state::<SettingsRecoveryState>();
    let Err(refusal) = check_writable(state.as_deref()) else {
        return Ok(());
    };
    tauri_plugin_store::StoreBuilder::new(app, SETTINGS_FILE)
        .create_new()
        .disable_auto_save()
        .serialize(refuse_to_serialize)
        .build()
        .map_err(|e| e.to_string())?;
    Err(refusal.to_string())
}

/// 変更 → 保存 →（失敗したら）巻き戻しを、1 つの排他の中で行う。
fn change_then_save<T, E>(
    change: impl FnOnce() -> Result<T, E>,
    save: impl FnOnce() -> Result<(), E>,
    undo: impl FnOnce(T),
) -> Result<T, E> {
    let _guard = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let value = change()?;
    if let Err(e) = save() {
        undo(value);
        return Err(e);
    }
    Ok(value)
}

/// 全エントリを書く。排他は呼び出し側（`change_then_save`）が取る。
/// 写しを排他の外で取ると、先に写しを取った側が後から書いて新しい内容を消す。
fn write_store(
    app: &tauri::AppHandle,
    store: &tauri_plugin_store::Store<tauri::Wry>,
) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let map: serde_json::Map<String, serde_json::Value> = store.entries().into_iter().collect();
    let bytes = serde_json::to_vec_pretty(&map).map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_settings_atomically(&dir, &bytes).map_err(|e| e.to_string())
}

/// ストアを変更してアトミックに保存する。保存に失敗したら `undo` に `change` の結果を渡す。
///
/// `appSettings` は複数の書き手（設定の保存・ウィンドウ位置・復元）が丸ごと置き換えるので、
/// 読み取りと `store.set` は必ず `change` の中で行う。外で行うと、間に入った保存を巻き戻す。
/// `change` と `undo` は排他の中で動くため、別の保存を呼ばないこと（デッドロックする）。
pub(crate) fn change_and_save_store<T, E>(
    app: &tauri::AppHandle,
    store: &tauri_plugin_store::Store<tauri::Wry>,
    change: impl FnOnce() -> Result<T, E>,
    undo: impl FnOnce(T),
    to_error: fn(String) -> E,
) -> Result<T, E> {
    block_writes_if_unreadable(app).map_err(to_error)?;
    change_then_save(change, || write_store(app, store).map_err(to_error), undo)
}

/// ストアの全エントリをアトミックに settings.json へ保存する（Store::save の代替）。
/// `appSettings` 以外の、書き手が 1 つだけのキーを変えたときに使う。
pub(crate) fn save_store_atomically(
    app: &tauri::AppHandle,
    store: &tauri_plugin_store::Store<tauri::Wry>,
) -> Result<(), String> {
    change_and_save_store(app, store, || Ok(()), |()| {}, |e| e)
}

/// 起動時に settings.json を検査し、壊れていれば退避して直前世代から復元する。
/// 読み取れないときは壊れているとは限らないため、どのファイルにも触れない。
pub(crate) fn recover_settings_file(dir: &Path, unix_secs: u64) -> SettingsRecovery {
    let main = dir.join(SETTINGS_FILE);
    let main_bytes = match read_settings_file(&main) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SettingsRecovery::Healthy,
        Err(e) => {
            log::error!("failed to read the settings file: {e}");
            return SettingsRecovery::Unreadable;
        }
    };
    if is_valid_settings_bytes(&main_bytes) {
        return SettingsRecovery::Healthy;
    }

    let prev = dir.join(PREV_FILE);
    let prev_valid = match read_settings_file(&prev) {
        Ok(b) => is_valid_settings_bytes(&b),
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => {
            log::error!("failed to read the previous generation of the settings: {e}");
            return SettingsRecovery::Unreadable;
        }
    };
    let backup_path = backup_broken_file(dir, &main, unix_secs);
    if prev_valid {
        match fs::copy(&prev, &main) {
            Ok(_) => return SettingsRecovery::Restored,
            Err(e) => {
                log::error!("failed to restore the settings from the previous generation: {e}");
            }
        }
    }
    SettingsRecovery::Unrecoverable { backup_path }
}

/// 壊れた main を dir 配下へ退避する。失敗しても起動は継続するため None を返しログに出す。
fn backup_broken_file(dir: &Path, main: &Path, unix_secs: u64) -> Option<String> {
    let backup = dir.join(crate::commands::settings::backup_file_name(unix_secs));
    match fs::copy(main, &backup) {
        Ok(_) => Some(backup.to_string_lossy().to_string()),
        Err(e) => {
            log::error!("failed to move the corrupted settings file aside: {e}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn 書き込みが途中で失敗しても元の設定ファイルは変わらない() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SETTINGS_FILE);
        fs::write(&path, b"{\"a\":1}").unwrap();

        let result = atomic_write_with(&path, |file| {
            file.write_all(b"{\"a\":")?;
            Err(io::Error::other("中断"))
        });

        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{\"a\":1}");
        assert!(!dir.path().join(TMP_FILE).exists());
    }

    #[test]
    fn 保存すると新しい内容が読み込める() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":1}").unwrap();

        write_settings_atomically(dir.path(), b"{\"a\":2}").unwrap();

        let read = fs::read(dir.path().join(SETTINGS_FILE)).unwrap();
        assert_eq!(read, b"{\"a\":2}");
        assert!(is_valid_settings_bytes(&read));
    }

    #[test]
    fn 保存が成功したあと一時ファイルが残らない() {
        let dir = tempfile::tempdir().unwrap();

        write_settings_atomically(dir.path(), b"{}").unwrap();

        assert!(dir.path().join(SETTINGS_FILE).exists());
        assert!(!dir.path().join(TMP_FILE).exists());
    }

    #[test]
    fn 正常なjsonオブジェクトだけが有効と判定される() {
        assert!(is_valid_settings_bytes(b"{}"));
        assert!(!is_valid_settings_bytes(b""));
        assert!(!is_valid_settings_bytes(b"{\"a\":"));
        assert!(!is_valid_settings_bytes(b"[1]"));
    }

    const SECS: u64 = 1_700_000_000;

    fn backup_path_of(dir: &Path) -> std::path::PathBuf {
        dir.join(crate::commands::settings::backup_file_name(SECS))
    }

    #[test]
    fn 保存すると新しい内容が次回起動時に正常として扱われる() {
        let dir = tempfile::tempdir().unwrap();
        write_settings_atomically(dir.path(), b"{\"a\":1}").unwrap();

        assert_eq!(
            recover_settings_file(dir.path(), SECS),
            SettingsRecovery::Healthy
        );
        assert_eq!(
            fs::read(dir.path().join(SETTINGS_FILE)).unwrap(),
            b"{\"a\":1}"
        );
    }

    #[test]
    fn 空の設定ファイルは退避され復旧不能として報告される() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"").unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        let backup = backup_path_of(dir.path());
        assert_eq!(
            result,
            SettingsRecovery::Unrecoverable {
                backup_path: Some(backup.to_string_lossy().to_string())
            }
        );
        assert!(backup.exists());
    }

    #[test]
    fn 途中で切れたjsonの設定ファイルは退避され復旧不能として報告される() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"appSettings\":{\"acc").unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        assert!(matches!(
            result,
            SettingsRecovery::Unrecoverable {
                backup_path: Some(_)
            }
        ));
        assert_eq!(
            fs::read(backup_path_of(dir.path())).unwrap(),
            b"{\"appSettings\":{\"acc"
        );
    }

    #[test]
    fn 直前世代も壊れているときは復旧不能として報告される() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"").unwrap();
        fs::write(dir.path().join(PREV_FILE), b"{").unwrap();

        assert!(matches!(
            recover_settings_file(dir.path(), SECS),
            SettingsRecovery::Unrecoverable { .. }
        ));
    }

    #[test]
    fn 設定ファイルが無いときは何もせず正常として扱う() {
        let dir = tempfile::tempdir().unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        assert_eq!(result, SettingsRecovery::Healthy);
        assert!(!dir.path().join(SETTINGS_FILE).exists());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn 壊れた設定ファイルは直前の世代から復元される() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":").unwrap();
        fs::write(dir.path().join(PREV_FILE), b"{\"a\":1}").unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        assert_eq!(result, SettingsRecovery::Restored);
        assert_eq!(
            fs::read(dir.path().join(SETTINGS_FILE)).unwrap(),
            b"{\"a\":1}"
        );
        assert_eq!(fs::read(backup_path_of(dir.path())).unwrap(), b"{\"a\":");
    }

    #[test]
    fn 正常な設定ファイルは退避も復元もされない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":2}").unwrap();
        fs::write(dir.path().join(PREV_FILE), b"{\"a\":1}").unwrap();

        assert_eq!(
            recover_settings_file(dir.path(), SECS),
            SettingsRecovery::Healthy
        );
        assert_eq!(
            fs::read(dir.path().join(SETTINGS_FILE)).unwrap(),
            b"{\"a\":2}"
        );
        assert!(!backup_path_of(dir.path()).exists());
    }

    #[test]
    fn 保存すると直前の内容がprevに残る() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":1}").unwrap();

        write_settings_atomically(dir.path(), b"{\"a\":2}").unwrap();

        assert_eq!(fs::read(dir.path().join(PREV_FILE)).unwrap(), b"{\"a\":1}");
    }

    #[test]
    fn 壊れた設定ファイルは直前世代を上書きしない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(PREV_FILE), b"{\"a\":0}").unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":").unwrap();

        write_settings_atomically(dir.path(), b"{\"a\":2}").unwrap();

        assert_eq!(fs::read(dir.path().join(PREV_FILE)).unwrap(), b"{\"a\":0}");
    }

    #[test]
    fn 一時的に読み取れなくても再試行で読めれば内容を返す() {
        let mut calls = 0;
        let bytes = read_with_retry(
            || {
                calls += 1;
                if calls < 3 {
                    Err(io::Error::from(io::ErrorKind::PermissionDenied))
                } else {
                    Ok(b"{}".to_vec())
                }
            },
            |_| {},
        );
        assert_eq!(bytes.unwrap(), b"{}");
        assert_eq!(calls, 3);
    }

    #[test]
    fn 読み取れないままなら再試行を打ち切ってエラーを返す() {
        let mut waited = Duration::ZERO;
        let result = read_with_retry(
            || Err(io::Error::from(io::ErrorKind::PermissionDenied)),
            |delay| waited += delay,
        );
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert!(waited > Duration::ZERO);
        assert!(waited <= Duration::from_secs(1), "起動を待たせすぎない");
    }

    #[test]
    fn ファイルが無いときは再試行しない() {
        let result = read_with_retry(
            || Err(io::Error::from(io::ErrorKind::NotFound)),
            |_| panic!("待たない"),
        );
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
    }

    /// 同じ名前のディレクトリは、どの OS でも NotFound 以外の読み取りエラーになる。
    fn make_unreadable(path: &Path) {
        fs::create_dir(path).unwrap();
    }

    #[test]
    fn 設定ファイルを読み取れないときは何も書き換えない() {
        let dir = tempfile::tempdir().unwrap();
        make_unreadable(&dir.path().join(SETTINGS_FILE));
        fs::write(dir.path().join(PREV_FILE), b"{\"a\":1}").unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        assert_eq!(result, SettingsRecovery::Unreadable);
        assert!(dir.path().join(SETTINGS_FILE).is_dir());
        assert_eq!(fs::read(dir.path().join(PREV_FILE)).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[cfg(windows)]
    #[test]
    fn 他のプロセスが占有した正常な設定ファイルは直前の世代で上書きされない() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join(SETTINGS_FILE);
        fs::write(&main, b"{\"a\":2}").unwrap();
        fs::write(dir.path().join(PREV_FILE), b"{\"a\":1}").unwrap();
        // FILE_SHARE_WRITE だけを許し、読み取りを拒む（書き込みは通るので、上書きされうる状態になる）
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(2)
            .open(&main)
            .unwrap();

        let result = recover_settings_file(dir.path(), SECS);

        drop(lock);
        assert_eq!(fs::read(&main).unwrap(), b"{\"a\":2}");
        assert_eq!(result, SettingsRecovery::Unreadable);
    }

    #[test]
    fn 壊れた設定ファイルの直前の世代が読み取れないときは何も書き換えない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(SETTINGS_FILE), b"{\"a\":").unwrap();
        make_unreadable(&dir.path().join(PREV_FILE));

        let result = recover_settings_file(dir.path(), SECS);

        assert_eq!(result, SettingsRecovery::Unreadable);
        assert_eq!(
            fs::read(dir.path().join(SETTINGS_FILE)).unwrap(),
            b"{\"a\":"
        );
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn 保存を止めるのは読み取れなかったときだけである() {
        let writable =
            |recovery| check_writable(Some(&SettingsRecoveryState(Mutex::new(recovery)))).is_ok();
        assert!(!writable(Some(SettingsRecovery::Unreadable)));
        assert!(writable(Some(SettingsRecovery::Healthy)));
        assert!(writable(Some(SettingsRecovery::Restored)));
        assert!(writable(Some(SettingsRecovery::Unrecoverable {
            backup_path: None
        })));
        assert!(writable(None));
        assert!(check_writable(None).is_ok());
    }

    #[test]
    fn 書き込みを止めたストアは内容の変換に必ず失敗する() {
        assert!(refuse_to_serialize(&HashMap::new()).is_err());
    }

    #[test]
    fn 設定ファイルを読み取れなかったときは書き込みより前に保存を拒否する() {
        let code = production_code();
        let save = &code[code.find("fn change_and_save_store<").unwrap()..];
        let guard = save
            .find("block_writes_if_unreadable(app)")
            .expect("拒否の判定がない");
        assert!(guard < save.find("change_then_save(").unwrap());

        // プラグインは終了時に全ストアを直接書くので、書けないストアへの差し替えまで要る
        let block = &code[code.find("fn block_writes_if_unreadable(").unwrap()..];
        for call in [
            ".create_new()",
            ".disable_auto_save()",
            ".serialize(refuse_to_serialize)",
        ] {
            assert!(block.contains(call), "{call}");
        }
    }

    /// テストモジュールより前の本体（コメント行を除く）。
    fn production_code() -> String {
        include_str!("settings_file.rs")
            .split("#[cfg(test)]")
            .next()
            .expect("split は必ず1要素以上を返す")
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// ストアの代わり。`appSettings` をユーザーの設定とウィンドウ位置の組で表す。
    #[derive(Clone, Copy, Debug, PartialEq)]
    struct AppSettings {
        user: u32,
        bounds: u32,
    }

    /// 先に始めた変更の途中で、別のスレッドの保存を割り込ませる。
    fn with_interruption(first: impl FnOnce(&dyn Fn()) + Send, second: impl FnOnce() + Send) {
        let (started, wait_started) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            scope.spawn(move || {
                first(&|| {
                    started.send(()).unwrap();
                    // 排他が無ければ、この間に割り込みが完了する
                    std::thread::sleep(Duration::from_millis(100));
                });
            });
            scope.spawn(move || {
                wait_started.recv().unwrap();
                second();
            });
        });
    }

    #[test]
    fn 設定を読んで書き戻す間に保存された変更は巻き戻されない() {
        let store = Mutex::new(AppSettings { user: 0, bounds: 0 });
        let disk = Mutex::new(None);
        let save = || -> Result<(), String> {
            *disk.lock().unwrap() = Some(*store.lock().unwrap());
            Ok(())
        };
        with_interruption(
            |pause| {
                let change = || {
                    let read = *store.lock().unwrap();
                    pause();
                    *store.lock().unwrap() = AppSettings { bounds: 1, ..read };
                    Ok(())
                };
                change_then_save(change, save, |()| {}).unwrap();
            },
            || {
                let change = || {
                    store.lock().unwrap().user = 1;
                    Ok(())
                };
                change_then_save(change, save, |()| {}).unwrap();
            },
        );
        let expected = AppSettings { user: 1, bounds: 1 };
        assert_eq!(*store.lock().unwrap(), expected);
        assert_eq!(*disk.lock().unwrap(), Some(expected));
    }

    #[test]
    fn 保存に失敗して巻き戻す変更は並行した別の保存でディスクに残らない() {
        let store = Mutex::new("現在");
        let disk = Mutex::new("現在");
        with_interruption(
            |pause| {
                let result = change_then_save(
                    || {
                        let previous = std::mem::replace(&mut *store.lock().unwrap(), "復元");
                        pause();
                        Ok(previous)
                    },
                    || Err("disk full".to_string()),
                    |previous| *store.lock().unwrap() = previous,
                );
                assert!(result.is_err());
            },
            || {
                let save = || -> Result<(), String> {
                    *disk.lock().unwrap() = *store.lock().unwrap();
                    Ok(())
                };
                change_then_save(|| Ok(()), save, |()| {}).unwrap();
            },
        );
        assert_eq!(*store.lock().unwrap(), "現在");
        assert_eq!(*disk.lock().unwrap(), "現在");
    }

    #[test]
    fn 変更に失敗したら保存も巻き戻しもしない() {
        let result: Result<(), &str> = change_then_save(
            || Err("変更できない"),
            || panic!("保存しない"),
            |()| panic!("巻き戻さない"),
        );
        assert_eq!(result, Err("変更できない"));
    }

    #[test]
    fn ストアの写しは排他の内側だけで取る() {
        let code = production_code();
        // 写しを取るのは write_store だけで、write_store は排他の中で動く保存としてだけ渡す
        assert_eq!(code.matches("store.entries()").count(), 1);
        assert_eq!(code.matches("write_store(").count(), 2);
        assert!(code.contains(
            "change_then_save(change, || write_store(app, store).map_err(to_error), undo)"
        ));
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn 任意のバイト列で有効判定がpanicしない(bytes in proptest::collection::vec(any::<u8>(), 0..256)) {
            let _ = is_valid_settings_bytes(&bytes);
        }

        #[test]
        fn アトミック書き込みした内容は常に読み戻せる(bytes in proptest::collection::vec(any::<u8>(), 0..256)) {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join(SETTINGS_FILE);
            atomic_write(&path, &bytes).unwrap();
            prop_assert_eq!(fs::read(&path).unwrap(), bytes);
        }
    }
}
