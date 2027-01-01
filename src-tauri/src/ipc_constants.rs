// src-tauri/src/ipc_constants.rs
//
// ネイティブ/WebView 間通信で使用する定数定義。
// TypeScript 側の対応定数は src/constants/ipc.ts を参照。

/// Tauri emit/listen で使用するイベント名
#[allow(dead_code)]
pub mod events {
    /// アカウントログイン完了通知（デスクトップ: Rust emit → TS listen）
    pub const ACCOUNT_LOGIN_COMPLETE: &str = "account-login-complete";
    /// WebView 横スクロール量通知（inject script invoke → TS listen）
    pub const WEBVIEW_SCROLL: &str = "webview-scroll";
    /// 新着投稿カウント（inject script invoke → TS listen）{ label, count }
    pub const WEBVIEW_NEW_POSTS_COUNT: &str = "webview-new-posts-count";
    /// キーボードショートカット（inject script invoke → TS listen）キー種別文字列
    pub const WEBVIEW_KEYBOARD_SHORTCUT: &str = "webview-keyboard-shortcut";
    /// カラム WebView の WebProcess クラッシュ通知（Linux: Rust emit → TS listen）
    /// payload はクラッシュしたカラム ID 文字列。TS 側で当該カラムを再生成する。
    pub const COLUMN_WEBVIEW_CRASHED: &str = "column-webview-crashed";
    /// カラム WebView がフォーカスを得た通知（Windows: Rust emit → TS listen）
    /// payload はフォーカスを得たカラム ID 文字列。TS 側で未読バッジを自動消去する。
    pub const COLUMN_WEBVIEW_FOCUSED: &str = "column-webview-focused";
    /// 再認証完了（desktop: Rust emit → TS listen）payload { accountId, xUserId }。
    /// account-login-complete とは別イベント。
    pub const ACCOUNT_REAUTH_COMPLETE: &str = "account-reauth-complete";
    /// APIレート制限残量通知（inject script invoke → TS listen）{ label, bucketKey, limit, remaining, reset }
    pub const WEBVIEW_API_RATE_LIMIT: &str = "webview-api-rate-limit";
    /// タイムライン取得の応答通知（inject script invoke → TS listen）
    /// payload { label, accountId, status, limit, remaining, reset }。
    pub const WEBVIEW_TIMELINE_RESPONSE: &str = "webview-timeline-response";
    /// モバイルスワイプバーの遷移確定通知（Android JNI → TS listen）payload は "left" | "right"。
    pub const MOBILE_SWIPE_NAVIGATE: &str = "mobile-swipe-navigate";
    /// モバイルスワイプバーのスワイプ中進捗通知（Android JNI → TS listen）payload は "left" | "right" | ""。
    pub const MOBILE_SWIPE_PROGRESS: &str = "mobile-swipe-progress";
    /// モバイルスワイプバーのダブルタップ確定通知（Android JNI → TS listen）payloadなし。
    pub const MOBILE_SWIPE_DOUBLE_TAP: &str = "mobile-swipe-double-tap";
    /// モバイルのカラムを指で操作した通知（Android JNI → TS listen）payload はカラム ID。
    pub const MOBILE_COLUMN_TOUCHED: &str = "mobile-column-touched";
    /// 公式設定ページのスナップショット取得通知（inject script invoke → TS listen）{ accountId, snapshot }
    pub const WEBVIEW_OFFICIAL_SETTINGS_CAPTURED: &str = "webview-official-settings-captured";
    /// 公式設定ポップアップが実際に閉じられた通知（desktop: WindowEvent::CloseRequested →
    /// Rust emit → TS listen／Android: MainActivity破棄経路 → JNI → Rust emit → TS listen）。
    /// アカウント切替による内部的な閉じ直しは含まない（追跡ラベルの付け替えで区別する）。
    pub const OFFICIAL_SETTINGS_POPUP_CLOSED: &str = "official-settings-popup-closed";
    /// 投稿ウィンドウのピンが押された通知（desktop: Rust emit_to main → TS listen）payload は bool。
    pub const COMPOSE_KEEP_OPEN_REQUESTED: &str = "compose-keep-open-requested";
}

/// WebView / ウィンドウラベルのプレフィックス
#[allow(dead_code)]
pub mod labels {
    /// メインウィンドウのラベル
    pub const MAIN: &str = "main";
    /// カラム WebView ラベルプレフィックス（例: "column-<uuid>"）
    pub const COLUMN_PREFIX: &str = "column-";
    /// ポップアップウィンドウラベルプレフィックス（例: "popup-<uuid>"）
    pub const POPUP_PREFIX: &str = "popup-";
    /// コンポーズウィンドウラベルプレフィックス（例: "compose-<uuid>"）
    pub const COMPOSE_PREFIX: &str = "compose-";
    /// アカウント追加ウィンドウラベルプレフィックス（例: "add-account-<uuid8>"）
    pub const ADD_ACCOUNT_PREFIX: &str = "add-account-";
    /// 拡張機能のポップアップ / オプションページ用ウィンドウのラベルプレフィックス（例: "extension-<uuid8>"）。
    /// capability の `windows` には含めない（リモートコンテンツに IPC を与えない）。
    pub const EXTENSION_PREFIX: &str = "extension-";
    /// PC のメディア拡大表示ウィンドウ。どの capability にも含めず、TS からは参照しない。
    pub const MEDIA_PREVIEW: &str = "media-preview";
}

/// inject スクリプトが参照する window グローバル変数名
#[allow(dead_code)]
pub mod globals {
    /// カラム WebView に注入される API オブジェクト
    pub const MULTI_COLUMN_X: &str = "__multiColumnX";
    /// カラム WebView に注入される設定オブジェクト
    pub const MULTI_COLUMN_X_CONFIG: &str = "__multiColumnXConfig";
    /// ポップアップ WebView に注入されるアカウント配列
    pub const MCX_ACCOUNTS: &str = "__mcxAccounts";
    /// ポップアップ WebView に注入される現在アカウント ID
    pub const MCX_CURRENT_ACCOUNT_ID: &str = "__mcxCurrentAccountId";
    /// ポップアップ WebView に注入されるターゲット href
    pub const MCX_TARGET_HREF: &str = "__mcxTargetHref";
    /// 新しく開くポップアップに注入される、ページより先に表示する画像の URL（Linux のみ）
    pub const MCX_POPUP_PREVIEW_IMAGE: &str = "__mcxPopupPreviewImage";
    /// ポップアップ WebView に注入される Esc 閉じる設定
    pub const MCX_ESC_CLOSE_ENABLED: &str = "__mcxEscCloseEnabled";
    /// カラム／ポップアップ WebView に注入される表示言語（"ja" | "en"）
    pub const MCX_LANG: &str = "__mcxLang";
    /// inject の文言を切り替える共有ハブ（i18n.ts が公開する）
    pub const MCX_I18N: &str = "__mcxI18n";
    /// ポップアップ WebView に注入される拡大表示の有効フラグ
    pub const MCX_MEDIA_PREVIEW_ENABLED: &str = "__mcxMediaPreviewEnabled";
    /// ポップアップ WebView（Android）に注入される、長押しで拡大表示を動かす目印
    pub const MCX_MEDIA_PREVIEW_ANDROID: &str = "__mcxMediaPreviewAndroid";
    /// PC の投稿カラム・投稿ウィンドウで投稿欄だけを表示するモード（"column" | "window"）
    pub const MCX_COMPOSE_MODE: &str = "__mcxComposeMode";
    /// 動画ダウンロードの進捗の受け口（desktop: Rust が eval で呼ぶ）。
    /// 引数は { fileIndex, fileCount, current, total, phase }。
    pub const MCX_ON_VIDEO_DOWNLOAD_PROGRESS: &str = "__mcxOnVideoDownloadProgress";
    /// 投稿ウィンドウのピンの値の受け口（desktop: Rust が eval で呼ぶ）。引数は bool。
    pub const MCX_ON_COMPOSE_KEEP_OPEN_CHANGED: &str = "__mcxOnComposeKeepOpenChanged";
}

/// TS 側（src/constants/ipc.contract.test.ts）と同じ fixture を参照する契約テスト。
/// 定数を変更したら contracts/ipc-constants.json も合わせて更新すること。
#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> serde_json::Value {
        serde_json::from_str(include_str!("../../contracts/ipc-constants.json")).unwrap()
    }

    #[test]
    fn events_match_contract_fixture() {
        let expected = &fixture()["events"];
        let actual = [
            ("ACCOUNT_LOGIN_COMPLETE", events::ACCOUNT_LOGIN_COMPLETE),
            ("WEBVIEW_SCROLL", events::WEBVIEW_SCROLL),
            ("WEBVIEW_NEW_POSTS_COUNT", events::WEBVIEW_NEW_POSTS_COUNT),
            (
                "WEBVIEW_KEYBOARD_SHORTCUT",
                events::WEBVIEW_KEYBOARD_SHORTCUT,
            ),
            ("COLUMN_WEBVIEW_CRASHED", events::COLUMN_WEBVIEW_CRASHED),
            ("COLUMN_WEBVIEW_FOCUSED", events::COLUMN_WEBVIEW_FOCUSED),
            ("ACCOUNT_REAUTH_COMPLETE", events::ACCOUNT_REAUTH_COMPLETE),
            ("WEBVIEW_API_RATE_LIMIT", events::WEBVIEW_API_RATE_LIMIT),
            (
                "WEBVIEW_TIMELINE_RESPONSE",
                events::WEBVIEW_TIMELINE_RESPONSE,
            ),
            ("MOBILE_SWIPE_NAVIGATE", events::MOBILE_SWIPE_NAVIGATE),
            ("MOBILE_SWIPE_PROGRESS", events::MOBILE_SWIPE_PROGRESS),
            ("MOBILE_SWIPE_DOUBLE_TAP", events::MOBILE_SWIPE_DOUBLE_TAP),
            ("MOBILE_COLUMN_TOUCHED", events::MOBILE_COLUMN_TOUCHED),
            (
                "WEBVIEW_OFFICIAL_SETTINGS_CAPTURED",
                events::WEBVIEW_OFFICIAL_SETTINGS_CAPTURED,
            ),
            (
                "OFFICIAL_SETTINGS_POPUP_CLOSED",
                events::OFFICIAL_SETTINGS_POPUP_CLOSED,
            ),
            (
                "COMPOSE_KEEP_OPEN_REQUESTED",
                events::COMPOSE_KEEP_OPEN_REQUESTED,
            ),
        ];
        assert_eq!(
            expected.as_object().unwrap().len(),
            actual.len(),
            "fixture のイベント数と Rust 側の定数数が一致しない"
        );
        for (key, value) in actual {
            assert_eq!(expected[key], value, "イベント {key} がドリフトしている");
        }
    }

    #[test]
    fn labels_match_contract_fixture() {
        let expected = &fixture()["labels"];
        let actual = [
            ("MAIN", labels::MAIN),
            ("COLUMN_PREFIX", labels::COLUMN_PREFIX),
            ("POPUP_PREFIX", labels::POPUP_PREFIX),
            ("COMPOSE_PREFIX", labels::COMPOSE_PREFIX),
            ("ADD_ACCOUNT_PREFIX", labels::ADD_ACCOUNT_PREFIX),
        ];
        assert_eq!(expected.as_object().unwrap().len(), actual.len());
        for (key, value) in actual {
            assert_eq!(expected[key], value, "ラベル {key} がドリフトしている");
        }
    }

    #[test]
    fn globals_match_contract_fixture() {
        let expected = &fixture()["globals"];
        let actual = [
            ("MULTI_COLUMN_X", globals::MULTI_COLUMN_X),
            ("MULTI_COLUMN_X_CONFIG", globals::MULTI_COLUMN_X_CONFIG),
            ("MCX_ACCOUNTS", globals::MCX_ACCOUNTS),
            ("MCX_CURRENT_ACCOUNT_ID", globals::MCX_CURRENT_ACCOUNT_ID),
            ("MCX_TARGET_HREF", globals::MCX_TARGET_HREF),
            ("MCX_POPUP_PREVIEW_IMAGE", globals::MCX_POPUP_PREVIEW_IMAGE),
            ("MCX_ESC_CLOSE_ENABLED", globals::MCX_ESC_CLOSE_ENABLED),
            ("MCX_LANG", globals::MCX_LANG),
            ("MCX_I18N", globals::MCX_I18N),
            (
                "MCX_MEDIA_PREVIEW_ENABLED",
                globals::MCX_MEDIA_PREVIEW_ENABLED,
            ),
            (
                "MCX_MEDIA_PREVIEW_ANDROID",
                globals::MCX_MEDIA_PREVIEW_ANDROID,
            ),
            ("MCX_COMPOSE_MODE", globals::MCX_COMPOSE_MODE),
        ];
        assert_eq!(expected.as_object().unwrap().len(), actual.len());
        for (key, value) in actual {
            assert_eq!(
                expected[key], value,
                "グローバル変数名 {key} がドリフトしている"
            );
        }
    }

    /// Rust が eval で呼ぶページの受け口が、inject 側にも同じ名前で定義されていることを検証する。
    #[test]
    fn ページの受け口の名前がinjectの定義と一致する() {
        let video = globals::MCX_ON_VIDEO_DOWNLOAD_PROGRESS;
        let keep_open = globals::MCX_ON_COMPOSE_KEEP_OPEN_CHANGED;
        for (name, source) in [
            (video, include_str!("inject/_src/popup_toolbar.ts")),
            (video, include_str!("inject/_src/video_long_press_menu.ts")),
            (keep_open, include_str!("inject/_src/compose_window.ts")),
        ] {
            assert!(
                source.contains(&format!("window.{name} = ")),
                "inject に {name} の定義が無い"
            );
        }
    }

    /// Rust が起動スクリプトで渡す先出しの画像を、inject 側が同じ名前で読むことを検証する。
    #[test]
    fn 先出しの画像の名前がinjectの読み取りと一致する() {
        let source = include_str!("inject/_src/popup_reuse.ts");
        assert!(source.contains(globals::MCX_POPUP_PREVIEW_IMAGE));
    }

    /// fixture の全コマンド名が lib.rs の generate_handler! に登録されていることを
    /// ソーステキストで検証する。コマンド関数の改名・削除を検出する。
    #[test]
    fn all_contract_commands_are_registered_in_lib_rs() {
        let lib_src = include_str!("lib.rs");
        let commands = fixture()["commands"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        for cmd in &commands {
            assert!(
                lib_src.contains(&format!("::{cmd},")) || lib_src.contains(&format!("::{cmd}\n")),
                "コマンド {cmd} が lib.rs の generate_handler! に見つからない"
            );
        }
    }

    /// lib.rs の `tauri::generate_handler![...]` マクロ本体のソーステキストから、
    /// 登録済みコマンド名（`crate::path::to::fn_name` の最後のセグメント）を抽出する。
    /// `#[cfg(...)]` 行はコマンド名ではないため読み飛ばす。
    fn handler_command_names(lib_src: &str) -> Vec<String> {
        let start = lib_src
            .find("tauri::generate_handler![")
            .expect("generate_handler! マクロが見つからない");
        let body_start = start + "tauri::generate_handler![".len();
        let end = lib_src[body_start..]
            .find("])")
            .expect("generate_handler! マクロの終端 `])` が見つからない");
        let body = &lib_src[body_start..body_start + end];

        body.lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with("#["))
            .map(|line| line.trim_end_matches(','))
            .map(|line| {
                line.rsplit("::")
                    .next()
                    .expect("`::` 区切りのコマンドパスではない")
                    .to_string()
            })
            .collect()
    }

    /// lib.rs の generate_handler! に登録されているコマンドが、すべて契約 fixture に
    /// 含まれていることを検証する（逆方向）。fixture 側の登録漏れ・記載漏れを検出する。
    #[test]
    fn all_registered_commands_in_lib_rs_are_in_contract_fixture() {
        let lib_src = include_str!("lib.rs");
        let registered = handler_command_names(lib_src);
        assert!(
            !registered.is_empty(),
            "generate_handler! からコマンド名を1件も抽出できていない（パーサ不備の疑い）"
        );

        let fixture_commands = fixture()["commands"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect::<Vec<_>>();

        assert_eq!(
            registered.len(),
            fixture_commands.len(),
            "lib.rs に登録されたコマンド数と fixture のコマンド数が一致しない: registered={registered:?}"
        );

        for cmd in &registered {
            assert!(
                fixture_commands.contains(cmd),
                "コマンド {cmd} は lib.rs の generate_handler! に登録されているが、contracts/ipc-constants.json に無い"
            );
        }
    }

    #[test]
    fn 廃止したブラウザ起動コマンドは登録されていない() {
        let lib_src = include_str!("lib.rs");
        let registered = handler_command_names(lib_src);
        assert!(
            !registered.contains(&"open_in_browser".to_string()),
            "open_in_browser は削除済みのはずだが lib.rs に登録されている"
        );
    }
}
