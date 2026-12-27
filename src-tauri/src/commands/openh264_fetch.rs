//! Linux AppImage版で、Cisco公式サーバーからOpenH264バイナリを
//! ユーザー操作時に直接ダウンロードし有効化するコマンド。
//! Cisco の特許ロイヤリティ負担は「Ciscoの配布チャネルから直接ダウンロードする」
//! 場合にのみ適用されるため、AppImageには同梱せずこの方式を採る。

use crate::commands::app_error::{codes, AppError};
use crate::commands::arch_support::validate_arch;
use crate::commands::openh264_http_client::{
    build_client_with, map_reqwest_error, CONNECT_TIMEOUT, READ_TIMEOUT,
};
use crate::commands::settings_file::atomic_write;

const OPENH264_VERSION: &str = "2.4.1";
/// ダウンロードして配置する OpenH264 共有ライブラリのファイル名。
/// 配置済みかの判定（`media_codec`）と書き込み先で必ず同じ名前を使う。
pub(crate) const OPENH264_LIB_FILENAME: &str = "libopenh264.so.7";
// x86_64 (amd64) 用の実測値。ダウンロードして一致確認済み。
const OPENH264_SHA256_AMD64: &str =
    "ca413853d99d960ebcd5ae5b4c65a85bb2b5598e9042e64700a9f4b737ca3a3f";

/// Cisco公式配布サーバーのダウンロードURLを組み立てる（純粋関数）。
pub(crate) fn build_download_url(version: &str) -> String {
    format!("http://ciscobinary.openh264.org/libopenh264-{version}-linux64.7.so.bz2")
}

/// ダウンロードしたバイト列が expected_hex（64桁hex, 大文字小文字問わず）と
/// 一致するか検証する（純粋関数）。
pub(crate) fn verify_sha256(data: &[u8], expected_hex: &str) -> Result<(), AppError> {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(data);
    let actual = hasher.finalize();
    let actual_hex: String = actual.iter().map(|b| format!("{b:02x}")).collect();
    if actual_hex.eq_ignore_ascii_case(expected_hex) {
        Ok(())
    } else {
        Err(AppError::internal(format!(
            "sha256 mismatch: expected {expected_hex}, got {actual_hex}"
        )))
    }
}

/// bzip2圧縮されたバイト列を展開する。
pub(crate) fn decompress_bz2(data: &[u8]) -> Result<Vec<u8>, AppError> {
    use bzip2::read::BzDecoder;
    use std::io::Read;
    let mut decoder = BzDecoder::new(data);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| AppError::with_detail(codes::H264_EXTRACT_FAILED, e))?;
    Ok(out)
}

/// GStreamerのプラグインレジストリキャッシュディレクトリのパスを計算する（純粋関数）。
/// `$XDG_CACHE_HOME/gstreamer-1.0`、未設定か空なら `$HOME/.cache/gstreamer-1.0` を返す。
/// GStreamer（GLib）が実際に使う場所を消すための関数なので、XDG の仕様と違って相対パスも
/// そのまま使う（GLib がそう動く）。場所が決まらなければ `None`（カレントを消さないため）。
pub(crate) fn compute_gstreamer_registry_cache_dir(
    xdg_cache_home: Option<&str>,
    home: Option<&str>,
) -> Option<std::path::PathBuf> {
    xdg_cache_home
        .filter(|value| !value.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| home.map(|h| std::path::PathBuf::from(h).join(".cache")))
        .map(|base| base.join("gstreamer-1.0"))
}

#[cfg(all(desktop, target_os = "linux"))]
fn invalidate_gstreamer_registry_cache() {
    // GLib は HOME が設定されていれば空でもそのまま使い、未設定のときだけ passwd のホームを使う。
    let home = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .or_else(std::env::home_dir);
    let Some(dir) = compute_gstreamer_registry_cache_dir(
        std::env::var("XDG_CACHE_HOME").ok().as_deref(),
        home.as_deref().and_then(std::path::Path::to_str),
    ) else {
        return;
    };
    if dir.exists() {
        if let Err(e) = std::fs::remove_dir_all(&dir) {
            log::warn!("failed to delete the GStreamer registry cache: {e}");
        }
    }
}

/// 展開済みのライブラリを `dir` に配置する。配置済みかの判定（`media_codec`）はファイルの有無
/// しか見ないため、書きかけが残らないように一時ファイルへ書いてから置き換える。
fn install_openh264_lib(dir: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    atomic_write(&dir.join(OPENH264_LIB_FILENAME), bytes)
}

/// main ウィンドウ以外からの呼び出しを拒否する（column/popup WebView は x.com を
/// 表示しておりIPCが付与されているため、任意のダウンロードトリガーを防ぐ）。
pub(crate) fn validate_window_label(window_label: &str) -> Result<(), AppError> {
    if window_label != crate::ipc_constants::labels::MAIN {
        Err(AppError::internal(
            "download_and_enable_h264 is only allowed from the main window",
        ))
    } else {
        Ok(())
    }
}

/// Cisco公式サーバーからOpenH264バイナリをダウンロードし、SHA256検証・bzip2展開のうえ
/// linux_codec_env::openh264_lib_dir() 配下に配置する。成功時はGStreamerの
/// レジストリキャッシュを削除する（次回起動時の再スキャンを強制するため）。
#[cfg(all(desktop, target_os = "linux"))]
#[tauri::command]
pub async fn download_and_enable_h264(caller: tauri::Webview) -> Result<(), AppError> {
    validate_window_label(caller.label())?;
    validate_arch(std::env::consts::ARCH)?;

    let url = build_download_url(OPENH264_VERSION);
    let client = build_client_with(READ_TIMEOUT, CONNECT_TIMEOUT)?;
    let resp = client.get(&url).send().await.map_err(map_reqwest_error)?;
    if !resp.status().is_success() {
        return Err(AppError::internal(format!(
            "download failed: HTTP {}",
            resp.status()
        )));
    }
    let bytes = resp.bytes().await.map_err(map_reqwest_error)?;
    verify_sha256(&bytes, OPENH264_SHA256_AMD64)?;
    let decompressed = decompress_bz2(&bytes)?;

    install_openh264_lib(&crate::linux_codec_env::openh264_lib_dir(), &decompressed)
        .map_err(AppError::internal)?;

    invalidate_gstreamer_registry_cache();

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ===== build_download_url のテスト =====

    #[test]
    fn build_download_urlはバージョン文字列をurl内に埋め込む() {
        let result = build_download_url("2.4.1");
        assert_eq!(
            result,
            "http://ciscobinary.openh264.org/libopenh264-2.4.1-linux64.7.so.bz2"
        );
    }

    // ===== verify_sha256 のテスト =====

    #[test]
    fn verify_sha256は正しいsha256を渡すとokを返す() {
        let data = b"hello world";
        let expected = "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9";
        let result = verify_sha256(data, expected);
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn verify_sha256は誤ったsha256を渡すとerrを返す() {
        let data = b"hello world";
        let wrong_hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let result = verify_sha256(data, wrong_hash);
        assert!(result.is_err());
    }

    #[test]
    fn verify_sha256は大文字hexでも受け入れる() {
        let data = b"hello world";
        let uppercase = "B94D27B9934D3E08A52E52D7DA7DABFAC484EFE37A5380EE9088F7ACE2EFCDE9";
        let result = verify_sha256(data, uppercase);
        assert_eq!(result, Ok(()));
    }

    // ===== decompress_bz2 のテスト =====

    #[test]
    fn decompress_bz2は実際にbzip2圧縮したバイト列を展開して元データと一致することを確認する() {
        use bzip2::write::BzEncoder;
        use std::io::Write;

        let original = b"test data for bzip2 compression";
        let mut encoder = BzEncoder::new(Vec::new(), bzip2::Compression::best());
        encoder.write_all(original).unwrap();
        let compressed = encoder.finish().unwrap();

        let result = decompress_bz2(&compressed);
        assert!(result.is_ok());
        assert_eq!(result.unwrap(), original.to_vec());
    }

    #[test]
    fn decompress_bz2は不正なバイト列を渡すとerrを返す() {
        let invalid_data = b"this is not bzip2 data";
        let result = decompress_bz2(invalid_data);
        let err = result.unwrap_err();
        assert_eq!(err.code, codes::H264_EXTRACT_FAILED);
        assert!(err.detail.is_some());
    }

    // ===== compute_gstreamer_registry_cache_dir のテスト =====

    #[test]
    fn compute_gstreamer_registry_cache_dirはxdg_cache_homeが指定されていればそれを優先する() {
        let result =
            compute_gstreamer_registry_cache_dir(Some("/custom/cache"), Some("/home/user"));
        assert_eq!(
            result,
            Some(std::path::PathBuf::from("/custom/cache/gstreamer-1.0"))
        );
    }

    #[test]
    fn compute_gstreamer_registry_cache_dirはxdg_cache_homeがnoneでhomeがあればhome_cacheを返す() {
        let result = compute_gstreamer_registry_cache_dir(None, Some("/home/user"));
        assert_eq!(
            result,
            Some(std::path::PathBuf::from("/home/user/.cache/gstreamer-1.0"))
        );
    }

    #[test]
    fn compute_gstreamer_registry_cache_dirはxdg_cache_homeが空文字ならhome_cacheを返す() {
        assert_eq!(
            compute_gstreamer_registry_cache_dir(Some(""), Some("/home/user")),
            Some(std::path::PathBuf::from("/home/user/.cache/gstreamer-1.0"))
        );
    }

    #[test]
    fn compute_gstreamer_registry_cache_dirは相対パスのxdg_cache_homeをgstreamerと同じくそのまま使う(
    ) {
        assert_eq!(
            compute_gstreamer_registry_cache_dir(Some("relcache"), Some("/home/user")),
            Some(std::path::PathBuf::from("relcache/gstreamer-1.0"))
        );
    }

    #[test]
    fn compute_gstreamer_registry_cache_dirは場所が決まらなければカレントを指さずnoneを返す() {
        for value in [None, Some("")] {
            assert_eq!(
                compute_gstreamer_registry_cache_dir(value, None),
                None,
                "XDG_CACHE_HOME={value:?}"
            );
        }
    }

    // ===== install_openh264_lib のテスト =====

    fn file_names(dir: &std::path::Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .expect("フォルダの読み取りに失敗した")
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn ライブラリの配置はフォルダが無ければ作り一時ファイルを残さない() {
        let root = tempfile::tempdir().expect("tempdirの作成に失敗した");
        let dir = root.path().join("data/gstreamer-openh264");

        install_openh264_lib(&dir, b"new").expect("配置に失敗した");

        assert_eq!(
            std::fs::read(dir.join(OPENH264_LIB_FILENAME)).unwrap(),
            b"new"
        );
        assert_eq!(file_names(&dir), [OPENH264_LIB_FILENAME]);
    }

    /// 最終パスのファイルへ直接書くと、書き込みの途中で終了したときに書きかけが残る。
    /// 直接書いていないことを、置き換え前のファイルの実体が変わらないことで確かめる。
    #[test]
    fn ライブラリの配置は既存のファイルへ直接書かずに置き換える() {
        let root = tempfile::tempdir().expect("tempdirの作成に失敗した");
        let dir = root.path().join("lib");
        std::fs::create_dir(&dir).unwrap();
        let dest = dir.join(OPENH264_LIB_FILENAME);
        let old_link = root.path().join("old");
        std::fs::write(&dest, b"old").unwrap();
        std::fs::hard_link(&dest, &old_link).unwrap();

        install_openh264_lib(&dir, b"new").expect("配置に失敗した");

        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
        assert_eq!(std::fs::read(&old_link).unwrap(), b"old");
        assert_eq!(file_names(&dir), [OPENH264_LIB_FILENAME]);
    }

    #[test]
    fn ライブラリの配置に失敗したら一時ファイルを残さない() {
        let dir = tempfile::tempdir().expect("tempdirの作成に失敗した");
        // 空でないフォルダは置き換えられない
        let blocker = dir.path().join(OPENH264_LIB_FILENAME);
        std::fs::create_dir(&blocker).unwrap();
        std::fs::write(blocker.join("child"), b"").unwrap();

        assert!(install_openh264_lib(dir.path(), b"new").is_err());

        assert_eq!(file_names(dir.path()), [OPENH264_LIB_FILENAME]);
    }

    // ===== validate_window_label のテスト =====

    #[test]
    fn validate_window_labelはmainなら_okを返す() {
        let result = validate_window_label("main");
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn validate_window_labelはmain以外なら_errを返す() {
        let result = validate_window_label("column-0");
        assert!(result.is_err());
    }

    #[test]
    fn カラムのwebviewラベルからの呼び出しを拒否する() {
        let result = validate_window_label("column-abc");
        assert!(result.is_err());
    }

    #[test]
    fn ポップアップのwebviewラベルからの呼び出しを拒否する() {
        let result = validate_window_label("popup-abc");
        assert!(result.is_err());
    }
}
