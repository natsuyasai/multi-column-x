//! settings.json の破損耐性（アトミック書き込み・起動時の検査と復旧）。
use std::{fs, io, path::Path, sync::Mutex};

use tauri::Manager;

pub(crate) const SETTINGS_FILE: &str = "settings.json";
/// settings.json 内でアプリ設定（`AppSettingsData`）を保存するキー。
pub(crate) const APP_SETTINGS_KEY: &str = "appSettings";
pub(crate) const PREV_FILE: &str = "settings.json.prev";
const TMP_FILE: &str = "settings.json.tmp";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SettingsRecovery {
    Healthy,
    Restored,
    Unrecoverable { backup_path: Option<String> },
}

pub(crate) struct SettingsRecoveryState(pub Mutex<Option<SettingsRecovery>>);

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

/// ストアの全エントリをアトミックに settings.json へ保存する（Store::save の代替）。
pub(crate) fn save_store_atomically(
    app: &tauri::AppHandle,
    store: &tauri_plugin_store::Store<tauri::Wry>,
) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    // 写しはロックの内側で取る。外で取ると、先に写しを取った側が後から書いて新しい内容を消す。
    let _guard = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let map: serde_json::Map<String, serde_json::Value> = store.entries().into_iter().collect();
    let bytes = serde_json::to_vec_pretty(&map).map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_settings_atomically(&dir, &bytes).map_err(|e| e.to_string())
}

/// 起動時に settings.json を検査し、壊れていれば退避して直前世代から復元する。
pub(crate) fn recover_settings_file(dir: &Path, unix_secs: u64) -> SettingsRecovery {
    let main = dir.join(SETTINGS_FILE);
    let main_bytes = match fs::read(&main) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SettingsRecovery::Healthy,
        Err(e) => {
            log::error!("failed to read the settings file: {e}");
            Vec::new()
        }
    };
    if is_valid_settings_bytes(&main_bytes) {
        return SettingsRecovery::Healthy;
    }

    let backup_path = backup_broken_file(dir, &main, unix_secs);
    let prev = dir.join(PREV_FILE);
    let prev_valid = fs::read(&prev).is_ok_and(|b| is_valid_settings_bytes(&b));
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

    #[test]
    fn 保存の写しは排他の内側で取る() {
        let code = production_code();
        let body_start = code
            .find("fn save_store_atomically(")
            .expect("save_store_atomically が見つからない");
        let body = &code[body_start..];
        let body_end = body.find("\n}").expect("関数の終わりが見つからない");
        let body = &body[..body_end];

        let lock = body
            .find("SAVE_LOCK.lock()")
            .expect("SAVE_LOCK を取っていない");
        let entries = body
            .find("store.entries()")
            .expect("store.entries() を呼んでいない");
        assert!(
            lock < entries,
            "store.entries() は SAVE_LOCK を取った後に呼ぶこと（後から書く側が古い写しで上書きしないため）"
        );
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
