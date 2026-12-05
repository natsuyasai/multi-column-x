//! 拡大表示の WebView の保存先と、閲覧したメディアのキャッシュを残さないための扱い。
//! 閲覧内容をディスクに残さないモードで開き、使えない OS では起動時に保存先ごと削除する。

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// 拡大表示の WebView の保存先の名前。アカウントの保存先（Cookie）とは共有しない。
const DIRECTORY_NAME: &str = "media-preview-webview";

/// 拡大表示の WebView の保存先。
pub(super) fn directory(app_data: &Path) -> PathBuf {
    app_data.join(DIRECTORY_NAME)
}

/// 閲覧内容をディスクに残さないモード（incognito）で開くか。
/// Linux の wry は incognito のたびに新しい WebContext を作るが、tauri-runtime-wry は保存先ごとの
/// 登録済みの記録を保つため、窓を作り直すと独自プロトコルが登録されず拡大ページを開けなくなる。
pub(super) fn uses_incognito(is_linux: bool) -> bool {
    !is_linux
}

/// 起動時の後始末。拡大表示ウィンドウを作る前に呼ぶこと。失敗してもアプリは続ける。
pub(crate) fn clear(app: &AppHandle) {
    let result = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())
        .and_then(|app_data| clear_in(&app_data, cfg!(target_os = "linux")));
    if let Err(e) = result {
        log::warn!("[media-preview] failed to remove the cached data: {e}");
    }
}

/// 閲覧内容を残さないモードを使えない OS では保存先を削除する。削除したら true。
fn clear_in(app_data: &Path, is_linux: bool) -> Result<bool, String> {
    if uses_incognito(is_linux) {
        return Ok(false);
    }
    remove(app_data, &directory(app_data))
}

/// 削除してよいのは、アプリのデータディレクトリ直下の拡大表示の保存先そのものだけ。
fn is_removable(app_data: &Path, target: &Path) -> bool {
    app_data.is_absolute() && app_data.parent().is_some() && target == directory(app_data)
}

/// `target` が拡大表示の保存先であれば削除する。削除したら true。無ければ何もしない。
fn remove(app_data: &Path, target: &Path) -> Result<bool, String> {
    if !is_removable(app_data, target) {
        return Err("the path is not the preview data directory".to_string());
    }
    match std::fs::remove_dir_all(target) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app_data() -> PathBuf {
        std::env::temp_dir().join("com.example.app")
    }

    #[test]
    fn 削除できるのはアプリのデータディレクトリ直下の拡大表示の保存先だけである() {
        let app_data = app_data();

        assert!(is_removable(&app_data, &directory(&app_data)));
        assert_eq!(directory(&app_data), app_data.join("media-preview-webview"));
    }

    #[test]
    fn 拡大表示の保存先以外のパスは削除を拒否する() {
        let app_data = app_data();
        let parent = app_data.parent().expect("親がある").to_path_buf();

        for target in [
            PathBuf::new(),
            parent.clone(),
            app_data.clone(),
            app_data.join("accounts"),
            app_data.join("accounts").join("media-preview-webview"),
            app_data.join("media-preview-webview-backup"),
            app_data.join("media-preview-webview").join("EBWebView"),
            app_data.join("media-preview-webview").join(".."),
            app_data
                .join("accounts")
                .join("..")
                .join("media-preview-webview"),
            parent.join("media-preview-webview"),
            PathBuf::from("media-preview-webview"),
        ] {
            assert!(!is_removable(&app_data, &target), "{target:?}");
        }
    }

    #[test]
    fn アプリのデータディレクトリが絶対パスでないか最上位の場合は削除を拒否する() {
        let root = app_data()
            .ancestors()
            .last()
            .expect("最上位がある")
            .to_path_buf();

        for app_data in [PathBuf::new(), PathBuf::from("data"), root] {
            assert!(
                !is_removable(&app_data, &directory(&app_data)),
                "{app_data:?}"
            );
        }
    }

    #[test]
    fn 保存先を削除してもほかのデータは残る() {
        let temp = tempfile::tempdir().expect("一時ディレクトリ");
        let app_data = temp.path().to_path_buf();
        let cache = directory(&app_data).join("Cache");
        let account = app_data.join("accounts").join("a1");
        for dir in [&cache, &account] {
            std::fs::create_dir_all(dir).expect("作成");
            std::fs::write(dir.join("data"), b"x").expect("書き込み");
        }

        assert_eq!(remove(&app_data, &directory(&app_data)), Ok(true));

        assert!(!directory(&app_data).exists());
        assert!(account.join("data").exists());
        // 無い場合は何もしない
        assert_eq!(remove(&app_data, &directory(&app_data)), Ok(false));
    }

    #[test]
    fn 拒否するパスは削除せず失敗を返す() {
        let temp = tempfile::tempdir().expect("一時ディレクトリ");
        let app_data = temp.path().to_path_buf();
        let account = app_data.join("accounts");
        std::fs::create_dir_all(&account).expect("作成");

        assert!(remove(&app_data, &account).is_err());
        assert!(remove(&app_data, &app_data).is_err());

        assert!(account.exists());
    }

    #[test]
    fn 起動時の削除は閲覧内容を残さないモードを使えないlinuxだけで行う() {
        let temp = tempfile::tempdir().expect("一時ディレクトリ");
        let app_data = temp.path().to_path_buf();
        std::fs::create_dir_all(directory(&app_data)).expect("作成");

        // ほかの OS は保存先に残らず、同時に起動した別の実行が使っている可能性もある
        assert_eq!(clear_in(&app_data, false), Ok(false));
        assert!(directory(&app_data).exists());

        assert_eq!(clear_in(&app_data, true), Ok(true));
        assert!(!directory(&app_data).exists());
    }

    #[test]
    fn 閲覧内容を残さないモードはlinux以外で使う() {
        assert!(uses_incognito(false));
        // Linux の tauri-runtime-wry は作り直した窓に独自プロトコルを登録し直さないため使わない
        assert!(!uses_incognito(true));
    }

    #[test]
    fn 起動時は拡大表示を始める前に保存先を削除する() {
        let source = include_str!("../../lib.rs");

        let clear = source
            .find("commands::media_preview::clear_cache(app.handle())")
            .expect("起動時に削除する");
        let start = source
            .find("commands::media_preview::start(app.handle().clone())")
            .expect("拡大表示を始める");
        assert!(clear < start);
    }

    #[test]
    fn 拡大表示ウィンドウは専用の保存先と閲覧内容を残さないモードを指定する() {
        let source = include_str!("window.rs");

        assert!(source.contains(".incognito(cache::uses_incognito(cfg!(target_os = \"linux\")))"));
        assert!(source.contains(".data_directory(cache::directory(&app_data))"));
    }
}
