//! アプリ更新コマンド（Android: APK 自己更新）。
//! デスクトップは tauri-plugin-updater が担うため、ここでは Android のみ実装する。

/// APK ダウンロード URL として常に許可するプレフィックス（自リポジトリの GitHub Releases）。
const ALLOWED_APK_URL_PREFIX: &str =
    "https://github.com/natsuyasai/multi-column-x/releases/download/";

/// Kotlin（`ApkInstaller.downloadAndInstallApk`）が返す結果コードのうち、成功を表すもの。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const INSTALL_RESULT_STARTED: &str = "started";

/// Android 側の結果コードを IPC の結果へ変換する（純関数・全プラットフォームでテスト可能）。
/// 成功（インストーラを起動できた）以外は、コードをそのままエラー文字列として JS へ返す。
/// コード（`install_permission_required` / `download_failed` / `hash_mismatch` /
/// `installer_launch_failed`）は、フロント（`src/lib/installError.ts`）と一致させる。
/// 想定外の値でも成功扱いにはしない（fail-closed）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn install_result_to_result(code: &str) -> Result<(), String> {
    if code == INSTALL_RESULT_STARTED {
        Ok(())
    } else {
        Err(code.to_string())
    }
}

/// 許可する APK ダウンロード URL のプレフィックス一覧。
/// 通常ビルドは GitHub Releases のみ。`updater-test` feature 有効時だけ、
/// 更新試験用のローカル配信サーバー（ポート 8787）の URL も許可する。
#[cfg(not(feature = "updater-test"))]
const ALLOWED_APK_URL_PREFIXES: &[&str] = &[ALLOWED_APK_URL_PREFIX];

#[cfg(feature = "updater-test")]
const ALLOWED_APK_URL_PREFIXES: &[&str] = &[
    ALLOWED_APK_URL_PREFIX,
    "http://localhost:8787/download/",
    "http://127.0.0.1:8787/download/",
    "http://10.0.2.2:8787/download/",
];

/// APK 更新リクエストの検証（純関数・全プラットフォームでテスト可能）。
/// - 呼び出し元は main ウィンドウのみ（x.com を表示する column/popup WebView からの invoke を拒否）
/// - URL は自リポジトリの GitHub Releases ダウンロード URL のみ許可
///   （`updater-test` feature 有効時のみ、ローカル配信サーバー 8787 の `/download/` 配下も許可）
/// - expected_sha256 は 64 桁 hex
pub(crate) fn validate_install_request(
    window_label: &str,
    url: &str,
    expected_sha256: &str,
) -> Result<(), String> {
    if window_label != crate::ipc_constants::labels::MAIN {
        return Err("install_apk_update is only allowed from the main window".into());
    }
    let rest = ALLOWED_APK_URL_PREFIXES
        .iter()
        .find_map(|prefix| url.strip_prefix(prefix))
        .ok_or_else(|| "invalid apk url: not an allowed release download url".to_string())?;
    if rest.contains("..")
        || rest.contains('\\')
        || rest.contains('?')
        || rest.contains('#')
        || rest.contains('@')
        || rest.chars().any(|c| c.is_whitespace())
    {
        return Err("invalid apk url: forbidden characters".into());
    }
    if !rest.ends_with(".apk") {
        return Err("invalid apk url: not an apk asset".into());
    }
    if expected_sha256.len() != 64 || !expected_sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid expected sha256".into());
    }
    Ok(())
}

/// Android で APK をダウンロードして OS のインストーラを起動する。
/// それ以外のプラットフォームでは未対応エラーを返す。
/// 呼び出し元は main ウィンドウのみ許可し、URL は自リポジトリの GitHub Releases のみ許可する
/// （x.com を表示する column/popup WebView に IPC が付与されているため、任意 URL のインストールを防ぐ）。
#[tauri::command]
pub async fn install_apk_update(
    caller: tauri::Webview,
    url: String,
    expected_sha256: String,
) -> Result<(), String> {
    validate_install_request(caller.label(), &url, &expected_sha256)?;
    #[cfg(target_os = "android")]
    {
        // ダウンロード（数分かかり得る）を含めて Kotlin 側が同期的に処理するため、
        // 非同期ランタイムのワーカーを塞がないようブロッキングスレッドで実行する。
        return tauri::async_runtime::spawn_blocking(move || {
            crate::android_bridge::download_and_install_apk(&url, &expected_sha256)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    {
        Err("install_apk_update is only supported on Android".into())
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;

    const VALID_URL: &str =
        "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app.apk";
    const VALID_SHA256: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn インストーラを起動できたときは正常終了する() {
        assert_eq!(install_result_to_result("started"), Ok(()));
    }

    #[test]
    fn 失敗の結果コードはそのままエラーとして返す() {
        for code in [
            "install_permission_required",
            "download_failed",
            "hash_mismatch",
            "installer_launch_failed",
        ] {
            assert_eq!(install_result_to_result(code), Err(code.to_string()));
        }
    }

    #[test]
    fn 想定外の結果コードは成功扱いにしない() {
        assert_eq!(install_result_to_result(""), Err(String::new()));
        assert_eq!(
            install_result_to_result("unknown"),
            Err("unknown".to_string())
        );
    }

    #[test]
    fn mainウィンドウ_許可プレフィックスのapk_64桁hexで正常終了する() {
        let result = validate_install_request("main", VALID_URL, VALID_SHA256);
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn mainでないウィンドウからの呼び出しを拒否する() {
        let result = validate_install_request("column-0", VALID_URL, VALID_SHA256);
        assert_eq!(
            result,
            Err("install_apk_update is only allowed from the main window".to_string())
        );
    }

    #[test]
    fn カラムのwebviewラベルからの呼び出しを拒否する() {
        let result = validate_install_request("column-abc", VALID_URL, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn ポップアップのwebviewラベルからの呼び出しを拒否する() {
        let result = validate_install_request("popup-abc", VALID_URL, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn 許可プレフィックス以外のurlを拒否する() {
        let result =
            validate_install_request("main", "https://evil.example.com/x.apk", VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlにドット2つを含む場合を拒否する() {
        let url =
            "https://github.com/natsuyasai/multi-column-x/releases/download/../../etc/passwd.apk";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlにアットマークを含む場合を拒否する() {
        let url = "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app.apk@evil.com";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlにクエリを含む場合を拒否する() {
        let url =
            "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app.apk?x=1";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlにハッシュを含む場合を拒否する() {
        let url =
            "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app.apk#frag";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlにバックスラッシュを含む場合を拒否する() {
        let url = "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app\\.apk";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn urlに空白を含む場合を拒否する() {
        let url = "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app .apk";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn apkで終わらないurlを拒否する() {
        let url = "https://github.com/natsuyasai/multi-column-x/releases/download/v1.0.0/app.zip";
        let result = validate_install_request("main", url, VALID_SHA256);
        assert!(result.is_err());
    }

    #[test]
    fn sha256が短い場合を拒否する() {
        let result = validate_install_request("main", VALID_URL, "0123456789abcdef");
        assert!(result.is_err());
    }

    #[test]
    fn sha256が長い場合を拒否する() {
        let too_long = format!("{VALID_SHA256}00");
        let result = validate_install_request("main", VALID_URL, &too_long);
        assert!(result.is_err());
    }

    #[test]
    fn sha256に非hex文字を含む場合を拒否する() {
        let invalid = "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz";
        let result = validate_install_request("main", VALID_URL, invalid);
        assert!(result.is_err());
    }

    #[test]
    fn 有効なhexは大文字小文字混在でも受け入れる() {
        let mixed_case = "0123456789ABCDEF0123456789abcdef0123456789ABCDEF0123456789abcdef";
        let result = validate_install_request("main", VALID_URL, mixed_case);
        assert_eq!(result, Ok(()));
    }

    const LOCAL_URLS: [&str; 3] = [
        "http://localhost:8787/download/app.apk",
        "http://127.0.0.1:8787/download/app.apk",
        "http://10.0.2.2:8787/download/app.apk",
    ];

    #[cfg(feature = "updater-test")]
    #[test]
    fn 試験機能付きビルドではローカル配信サーバーのapkのインストール要求を受け付ける() {
        for url in LOCAL_URLS.iter().copied().chain([VALID_URL]) {
            assert_eq!(
                validate_install_request("main", url, VALID_SHA256),
                Ok(()),
                "{url}"
            );
        }
    }

    #[cfg(feature = "updater-test")]
    #[test]
    fn 試験機能付きビルドでも許可外のapkのインストール要求は拒否する() {
        let cases = [
            (
                "main",
                "http://localhost:9999/download/app.apk",
                VALID_SHA256,
            ),
            ("main", "http://evil.example.com:8787/app.apk", VALID_SHA256),
            ("main", "http://localhost:8787/../etc/app.apk", VALID_SHA256),
            (
                "main",
                "http://localhost:8787/download/app.txt",
                VALID_SHA256,
            ),
            (
                "main",
                "http://localhost:8787/download/app.apk",
                "0123456789abcdef",
            ),
            (
                "column-0",
                "http://localhost:8787/download/app.apk",
                VALID_SHA256,
            ),
        ];
        for (label, url, sha) in cases {
            assert!(
                validate_install_request(label, url, sha).is_err(),
                "{label} {url} {sha}"
            );
        }
    }

    #[cfg(not(feature = "updater-test"))]
    #[test]
    fn 通常ビルドではローカル配信サーバーのapkのインストール要求を拒否する() {
        for url in LOCAL_URLS {
            assert!(validate_install_request("main", url, VALID_SHA256).is_err());
        }
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            /// okを返すなら、urlは許可プレフィックスで始まりapkで終わり、
            /// window_labelはmain、expected_sha256は64文字である（安全側の事後条件）。
            #[test]
            fn okを返すときの事後条件が常に成り立つ(
                window_label in any::<String>(),
                url in any::<String>(),
                expected_sha256 in any::<String>(),
            ) {
                if validate_install_request(&window_label, &url, &expected_sha256).is_ok() {
                    prop_assert_eq!(window_label, "main");
                    prop_assert!(ALLOWED_APK_URL_PREFIXES.iter().any(|p| url.starts_with(p)));
                    prop_assert!(url.ends_with(".apk"));
                    prop_assert_eq!(expected_sha256.len(), 64);
                }
            }

            /// 許可プレフィックス配下でも、禁止文字を含むsuffixを持つapk urlは
            /// window・shaが有効でも常にエラーになる。
            #[test]
            fn 禁止文字を含むurlは常にエラーになる(
                suffix in any::<String>(),
                forbidden in prop::sample::select(vec!["..", "\\", "?", "#", "@", " "]),
            ) {
                let url = format!("{ALLOWED_APK_URL_PREFIX}{suffix}{forbidden}dummy.apk");
                let result = validate_install_request("main", &url, VALID_SHA256);
                prop_assert!(result.is_err());
            }

            /// 64文字でない、または非hexを含む任意文字列をexpected_sha256に与えると、
            /// 他が有効でも常にエラーになる。
            #[test]
            fn 不正なsha256は常にエラーになる(invalid_sha in any::<String>()) {
                prop_assume!(
                    invalid_sha.len() != 64 || !invalid_sha.chars().all(|c| c.is_ascii_hexdigit())
                );
                let result = validate_install_request("main", VALID_URL, &invalid_sha);
                prop_assert!(result.is_err());
            }

            /// 64桁ちょうどのhex文字列は、常に有効なsha256として受け入れられる。
            #[test]
            fn hex64桁ちょうどの文字列は常に受け入れられる(
                valid_sha in proptest::string::string_regex("[0-9a-fA-F]{64}").unwrap(),
            ) {
                let result = validate_install_request("main", VALID_URL, &valid_sha);
                prop_assert_eq!(result, Ok(()));
            }
        }
    }
}
