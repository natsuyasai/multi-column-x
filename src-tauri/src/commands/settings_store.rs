//! settings.json（tauri-plugin-store）からの読み出しヘルパー。
//! スキーマは TypeScript 側 src/types/index.ts と settings.rs の構造体定義に従う。
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

use crate::commands::settings::{GlobalSettingsData, MediaPreviewMaxSize, PopupWindowBoundsMode};
use crate::commands::settings_file::{APP_SETTINGS_KEY, SETTINGS_FILE};

/// settings.json の `appSettings` 値をそのまま取得する。ストアが開けない・未保存なら None。
fn load_app_settings_value(app: &AppHandle) -> Option<serde_json::Value> {
    app.store(SETTINGS_FILE)
        .ok()
        .and_then(|store| store.get(APP_SETTINGS_KEY))
}

pub(crate) fn load_global_settings(app: &AppHandle) -> serde_json::Value {
    load_app_settings_value(app)
        .and_then(|v| v.get("globalSettings").cloned())
        .unwrap_or(serde_json::Value::Null)
}

/// `settings` オブジェクトから `key` の bool 値を取り出す。
/// キーが存在しない・値が bool 以外の場合は `default` を返す。
fn bool_flag(settings: &serde_json::Value, key: &str, default: bool) -> bool {
    settings
        .get(key)
        .and_then(|v| v.as_bool())
        .unwrap_or(default)
}

/// `settings` オブジェクトから `key` の u32 値を取り出す。
/// キーが存在しない・値が非負整数として表現できない場合は `default` を返す。
fn u32_flag(settings: &serde_json::Value, key: &str, default: u32) -> u32 {
    settings
        .get(key)
        .and_then(|v| v.as_u64())
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(default)
}

/// `settings` オブジェクトから `key` の文字列配列を取り出す。
/// キーが存在しない・配列でない場合は空配列を返し、配列内の文字列以外の要素は除外する。
fn string_list(settings: &serde_json::Value, key: &str) -> Vec<String> {
    settings
        .get(key)
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(String::from))
        .collect()
}

/// アカウント配列 JSON を、必須フィールド（id/label/color）が
/// 揃った要素だけを抽出した JSON 文字列へ変換する。配列でない場合は `"[]"` を返す。
/// ポップアップ等の外部サイトが読める場所へ渡す情報のため、ローカル保存先
/// （dataDirectory）は意図的に含めない。
fn accounts_to_json(accounts: &serde_json::Value) -> String {
    accounts
        .as_array()
        .and_then(|arr| {
            let infos: Vec<serde_json::Value> = arr
                .iter()
                .filter_map(|a| {
                    Some(serde_json::json!({
                        "id": a.get("id")?.as_str()?,
                        "label": a.get("label")?.as_str()?,
                        "color": a.get("color")?.as_str()?,
                    }))
                })
                .collect();
            serde_json::to_string(&infos).ok()
        })
        .unwrap_or_else(|| "[]".to_string())
}

/// accounts 配列から account_id に一致するアカウントの dataDirectory を返す（純粋関数）。
/// account_id が空文字、または一致するアカウントが無い・dataDirectory が空文字の場合は None。
#[cfg_attr(target_os = "android", allow(dead_code))]
fn find_account_data_directory(accounts: &serde_json::Value, account_id: &str) -> Option<String> {
    if account_id.is_empty() {
        return None;
    }
    accounts.as_array()?.iter().find_map(|a| {
        if a.get("id")?.as_str()? != account_id {
            return None;
        }
        let dir = a.get("dataDirectory")?.as_str()?;
        if dir.is_empty() {
            return None;
        }
        Some(dir.to_string())
    })
}

/// accounts 配列に account_id と一致するアカウントが登録されているかを返す（純粋関数）。
/// 空文字は未登録扱い。Android は dataDirectory を持たないため、id の有無だけを見る。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn is_registered_account(accounts: &serde_json::Value, account_id: &str) -> bool {
    if account_id.is_empty() {
        return false;
    }
    accounts.as_array().is_some_and(|list| {
        list.iter()
            .any(|a| a.get("id").and_then(|v| v.as_str()) == Some(account_id))
    })
}

/// 設定に登録されたアカウントかどうかを返す。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn account_is_registered(app: &AppHandle, account_id: &str) -> bool {
    let accounts = load_app_settings_value(app)
        .and_then(|v| v.get("accounts").cloned())
        .unwrap_or(serde_json::Value::Null);
    is_registered_account(&accounts, account_id)
}

/// accounts 配列から全アカウントの dataDirectory の集合を返す（純粋関数）。
/// 配列でない（キー無し・型違い）場合、または有効な dataDirectory が 1 つも取れない場合は None。
/// 呼び出し側は None のとき「掃除しない」側に倒す（誤って全削除しないため）。
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn account_data_directories(
    accounts: &serde_json::Value,
) -> Option<std::collections::HashSet<String>> {
    let dirs: std::collections::HashSet<String> = accounts
        .as_array()?
        .iter()
        .filter_map(|a| a.get("dataDirectory")?.as_str())
        .filter(|dir| !dir.is_empty())
        .map(String::from)
        .collect();
    if dirs.is_empty() {
        None
    } else {
        Some(dirs)
    }
}

/// 設定に登録された全アカウントの dataDirectory の集合を返す。取得できなければ None。
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn load_account_data_directories(
    app: &AppHandle,
) -> Option<std::collections::HashSet<String>> {
    let accounts = load_app_settings_value(app).and_then(|v| v.get("accounts").cloned())?;
    account_data_directories(&accounts)
}

/// 設定に登録されたアカウントの保存先を accountId から解決する。未登録ならエラーを返す。
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn resolve_account_data_directory(
    app: &AppHandle,
    account_id: &str,
) -> Result<String, String> {
    let accounts = load_app_settings_value(app)
        .and_then(|v| v.get("accounts").cloned())
        .unwrap_or(serde_json::Value::Null);
    find_account_data_directory(&accounts, account_id)
        .ok_or_else(|| format!("account not found: {account_id}"))
}

pub(crate) fn load_popup_esc_close_enabled(app: &AppHandle) -> bool {
    bool_flag(
        &load_global_settings(app),
        "popupEscCloseEnabled",
        GlobalSettingsData::default().popup_esc_close_enabled,
    )
}

/// キーが無い・真偽値以外は既定値（開いておく）。
#[cfg_attr(not(desktop), allow(dead_code))]
fn compose_keep_open_from(global: &serde_json::Value) -> bool {
    bool_flag(
        global,
        "composeKeepOpen",
        GlobalSettingsData::default().compose_keep_open,
    )
}

/// 「投稿後も投稿ウィンドウを開いておく」を保存済みの設定から読む（PC のみで使う）。
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) fn load_compose_keep_open(app: &AppHandle) -> bool {
    compose_keep_open_from(&load_global_settings(app))
}

/// メディアの拡大表示が有効かを、呼び出しのたびに保存済みの設定から読む。
pub(crate) fn load_media_preview_enabled(app: &AppHandle) -> bool {
    bool_flag(
        &load_global_settings(app),
        "mediaPreviewEnabled",
        GlobalSettingsData::default().media_preview_enabled,
    )
}

/// 読み込み済みの `globalSettings` JSON からメディアの拡大表示の最大サイズを取り出す。
/// キーが無い・許可外の値（空文字・未知の文字列・数値・null）は「大」。
#[cfg_attr(target_os = "android", allow(dead_code))]
fn media_preview_max_size_from(global: &serde_json::Value) -> MediaPreviewMaxSize {
    MediaPreviewMaxSize::from_value(global.get("mediaPreviewMaxSize"))
}

/// メディアの拡大表示の最大サイズを、呼び出しのたびに保存済みの設定から読む。
/// カラムの起動スクリプトへは埋め込まない（変えてもカラムを作り直さず、次の拡大表示から効かせるため）。
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn load_media_preview_max_size(app: &AppHandle) -> MediaPreviewMaxSize {
    media_preview_max_size_from(&load_global_settings(app))
}

/// 読み込み済みの `globalSettings` JSON からポップアップの位置とサイズの決め方を取り出す。
/// キーが無い・許可外の値（空文字・未知の文字列・数値・null）は「従来どおり」。
#[cfg_attr(not(desktop), allow(dead_code))]
fn popup_window_bounds_mode_from(global: &serde_json::Value) -> PopupWindowBoundsMode {
    PopupWindowBoundsMode::from_value(global.get("popupWindowBoundsMode"))
}

/// ポップアップの位置とサイズの決め方を、呼び出しのたびに保存済みの設定から読む（PC のみで使う）。
/// ポップアップを開く時点・閉じる時点の値を使うため、キャッシュしない。
#[cfg_attr(not(desktop), allow(dead_code))]
pub(crate) fn load_popup_window_bounds_mode(app: &AppHandle) -> PopupWindowBoundsMode {
    popup_window_bounds_mode_from(&load_global_settings(app))
}

/// 読み込み済みの `globalSettings` JSON から「非アクティブでも拡大表示する」を取り出す。
/// キーが無い・真偽値以外は false（従来どおりアクティブ時のみ）。
#[cfg_attr(target_os = "android", allow(dead_code))]
fn media_preview_while_inactive_from(global: &serde_json::Value) -> bool {
    bool_flag(
        global,
        "mediaPreviewWhileInactive",
        GlobalSettingsData::default().media_preview_while_inactive,
    )
}

/// 「非アクティブでも拡大表示する」を、呼び出しのたびに保存済みの設定から読む。
/// カラムの起動スクリプトへは埋め込まない（最大サイズと同じく次の拡大表示から効かせるため）。
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn load_media_preview_while_inactive(app: &AppHandle) -> bool {
    media_preview_while_inactive_from(&load_global_settings(app))
}

/// 読み込み済みの `globalSettings` JSON から「拡大表示の動画の音を出す」を取り出す。
/// キーが無い・真偽値以外は true（従来どおり音あり）。
fn media_preview_sound_from(global: &serde_json::Value) -> bool {
    bool_flag(
        global,
        "mediaPreviewSound",
        GlobalSettingsData::default().media_preview_sound,
    )
}

/// 「拡大表示の動画の音を出す」を、呼び出しのたびに保存済みの設定から読む。
/// カラムの起動スクリプトへは埋め込まない（変えてもカラムを作り直さず、次の拡大表示から効かせるため）。
pub(crate) fn load_media_preview_sound(app: &AppHandle) -> bool {
    media_preview_sound_from(&load_global_settings(app))
}

/// カラム起動スクリプト構築に必要な全体設定値をまとめた構造体。
/// `build_column_init_script` が `load_global_settings` を1回だけ呼び出し、
/// ここから全フラグを取り出すために使う。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ColumnScriptSettings {
    pub(crate) video_auto_play_stop_enabled: bool,
    pub(crate) hide_ad_enabled: bool,
    pub(crate) hide_grok_button_enabled: bool,
    pub(crate) api_rate_limit_monitor_enabled: bool,
    pub(crate) image_popup_enabled: bool,
    pub(crate) video_popup_enabled: bool,
    pub(crate) media_preview_enabled: bool,
    pub(crate) global_ng_words: Vec<String>,
    pub(crate) global_repost_hidden_user_ids: Vec<String>,
    pub(crate) mobile_swipe_area_enabled: bool,
    pub(crate) mobile_swipe_area_height: u32,
}

/// 読み込み済みの `globalSettings` JSON からカラム起動スクリプト用の値をまとめて取り出す。
/// 既定値（キー欠落時の値）は `GlobalSettingsData::default()` と一致させる。
pub(crate) fn column_script_settings_from(global: &serde_json::Value) -> ColumnScriptSettings {
    let defaults = GlobalSettingsData::default();
    ColumnScriptSettings {
        video_auto_play_stop_enabled: bool_flag(
            global,
            "videoAutoPlayStopEnabled",
            defaults.video_auto_play_stop_enabled,
        ),
        hide_ad_enabled: bool_flag(global, "hideAdEnabled", defaults.hide_ad_enabled),
        hide_grok_button_enabled: bool_flag(
            global,
            "hideGrokButtonEnabled",
            defaults.hide_grok_button_enabled,
        ),
        api_rate_limit_monitor_enabled: bool_flag(
            global,
            "apiRateLimitMonitorEnabled",
            defaults.api_rate_limit_monitor_enabled,
        ),
        image_popup_enabled: bool_flag(global, "imagePopupEnabled", defaults.image_popup_enabled),
        video_popup_enabled: bool_flag(global, "videoPopupEnabled", defaults.video_popup_enabled),
        media_preview_enabled: bool_flag(
            global,
            "mediaPreviewEnabled",
            defaults.media_preview_enabled,
        ),
        global_ng_words: string_list(global, "ngWords"),
        global_repost_hidden_user_ids: string_list(global, "repostHiddenUserIds"),
        mobile_swipe_area_enabled: bool_flag(
            global,
            "mobileSwipeAreaEnabled",
            defaults.mobile_swipe_area_enabled,
        ),
        mobile_swipe_area_height: u32_flag(
            global,
            "mobileSwipeAreaHeight",
            defaults.mobile_swipe_area_height,
        ),
    }
}

#[cfg(target_os = "android")]
pub(crate) fn load_use_x_app_for_compose(app: &AppHandle) -> bool {
    bool_flag(
        &load_global_settings(app),
        "useXAppForCompose",
        GlobalSettingsData::default().use_x_app_for_compose,
    )
}

pub(crate) fn load_accounts_json(app: &AppHandle) -> String {
    load_app_settings_value(app)
        .and_then(|v| v.get("accounts").cloned())
        .map_or_else(|| "[]".to_string(), |accounts| accounts_to_json(&accounts))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn キーが存在しない場合はデフォルト値を返す() {
        let settings = serde_json::json!({});
        assert!(bool_flag(&settings, "videoAutoPlayStopEnabled", true));
        assert!(!bool_flag(&settings, "hideAdEnabled", false));
    }

    /// globalSettings が丸ごと欠落している（旧バージョンの settings.json 等）とき、
    /// カラムへ注入する動画の自動再生停止・広告の非表示は、新規インストール時と
    /// 同じ既定値（GlobalSettingsData::default() 相当）である true になる。
    #[test]
    fn キーが無いときカラムへ注入する動画の自動再生停止と広告の非表示は有効になる() {
        let settings = serde_json::json!({});
        let default = GlobalSettingsData::default();
        assert!(bool_flag(
            &settings,
            "videoAutoPlayStopEnabled",
            default.video_auto_play_stop_enabled
        ));
        assert!(bool_flag(
            &settings,
            "hideAdEnabled",
            default.hide_ad_enabled
        ));
    }

    #[test]
    fn 投稿ウィンドウを開いておく設定はキーが無いか真偽値以外ならonになる() {
        for global in [
            serde_json::json!({}),
            serde_json::Value::Null,
            serde_json::json!({ "composeKeepOpen": "false" }),
            serde_json::json!({ "composeKeepOpen": null }),
        ] {
            assert!(compose_keep_open_from(&global), "{global}");
        }
    }

    #[test]
    fn 投稿ウィンドウを開いておく設定は保存した真偽値を読む() {
        let on = serde_json::json!({ "composeKeepOpen": true });
        let off = serde_json::json!({ "composeKeepOpen": false });
        assert!(compose_keep_open_from(&on));
        assert!(!compose_keep_open_from(&off));
    }

    #[test]
    fn u32flagはキーが存在しない場合はデフォルト値を返す() {
        let settings = serde_json::json!({});
        assert_eq!(u32_flag(&settings, "mobileSwipeAreaHeight", 28), 28);
    }

    #[test]
    fn 非アクティブでも拡大表示する設定はキーが無いか真偽値以外ならoffになる() {
        for global in [
            serde_json::json!({}),
            serde_json::json!({ "mediaPreviewWhileInactive": "true" }),
            serde_json::json!({ "mediaPreviewWhileInactive": 1 }),
            serde_json::json!({ "mediaPreviewWhileInactive": null }),
        ] {
            assert!(!media_preview_while_inactive_from(&global), "{global}");
        }
    }

    #[test]
    fn 非アクティブでも拡大表示する設定は保存した真偽値を読む() {
        let on = serde_json::json!({ "mediaPreviewWhileInactive": true });
        let off = serde_json::json!({ "mediaPreviewWhileInactive": false });
        assert!(media_preview_while_inactive_from(&on));
        assert!(!media_preview_while_inactive_from(&off));
    }

    #[test]
    fn 拡大表示の動画の音の設定はキーが無いか真偽値以外ならonになる() {
        for global in [
            serde_json::json!({}),
            serde_json::json!({ "mediaPreviewSound": "x" }),
            serde_json::json!({ "mediaPreviewSound": 0 }),
            serde_json::json!({ "mediaPreviewSound": null }),
        ] {
            assert!(media_preview_sound_from(&global), "{global}");
        }
    }

    #[test]
    fn 拡大表示の動画の音の設定は保存した真偽値を読む() {
        let on = serde_json::json!({ "mediaPreviewSound": true });
        let off = serde_json::json!({ "mediaPreviewSound": false });
        assert!(media_preview_sound_from(&on));
        assert!(!media_preview_sound_from(&off));
    }

    #[test]
    fn u32flagは数値が設定されていればその値を返す() {
        let settings = serde_json::json!({ "mobileSwipeAreaHeight": 56 });
        assert_eq!(u32_flag(&settings, "mobileSwipeAreaHeight", 28), 56);
    }

    #[test]
    fn u32flagは数値以外の型のときはデフォルト値を返す() {
        let settings = serde_json::json!({ "mobileSwipeAreaHeight": "56" });
        assert_eq!(u32_flag(&settings, "mobileSwipeAreaHeight", 28), 28);
    }

    #[test]
    fn u32flagは負の値のときはデフォルト値を返す() {
        let settings = serde_json::json!({ "mobileSwipeAreaHeight": -1 });
        assert_eq!(u32_flag(&settings, "mobileSwipeAreaHeight", 28), 28);
    }

    #[test]
    fn u32flagはu32範囲外の数値のときはデフォルト値を返す() {
        let settings = serde_json::json!({ "mobileSwipeAreaHeight": u64::from(u32::MAX) + 1 });
        assert_eq!(u32_flag(&settings, "mobileSwipeAreaHeight", 28), 28);
    }

    #[test]
    fn 保存済みの設定から拡大表示の最大サイズを読み出す() {
        for (text, expected) in [
            ("small", MediaPreviewMaxSize::Small),
            ("medium", MediaPreviewMaxSize::Medium),
            ("large", MediaPreviewMaxSize::Large),
        ] {
            let global = serde_json::json!({ "mediaPreviewMaxSize": text });
            assert_eq!(media_preview_max_size_from(&global), expected);
        }
    }

    #[test]
    fn 拡大表示の最大サイズが無いか不正な保存値のときは大を返す() {
        for global in [
            serde_json::json!({}),
            serde_json::Value::Null,
            serde_json::json!({ "mediaPreviewMaxSize": "" }),
            serde_json::json!({ "mediaPreviewMaxSize": "huge" }),
            serde_json::json!({ "mediaPreviewMaxSize": 123 }),
            serde_json::json!({ "mediaPreviewMaxSize": null }),
        ] {
            assert_eq!(
                media_preview_max_size_from(&global),
                MediaPreviewMaxSize::Large,
                "{global}"
            );
        }
    }

    #[test]
    fn 保存済みの設定からポップアップの位置とサイズの決め方を読み出す() {
        for (text, expected) in [
            ("fixed", PopupWindowBoundsMode::Fixed),
            ("restore", PopupWindowBoundsMode::Restore),
        ] {
            let global = serde_json::json!({ "popupWindowBoundsMode": text });
            assert_eq!(popup_window_bounds_mode_from(&global), expected);
        }
    }

    #[test]
    fn ポップアップの位置とサイズが無いか不正な保存値のときは従来どおりを返す() {
        for global in [
            serde_json::json!({}),
            serde_json::Value::Null,
            serde_json::json!({ "popupWindowBoundsMode": "" }),
            serde_json::json!({ "popupWindowBoundsMode": "unknown" }),
            serde_json::json!({ "popupWindowBoundsMode": 123 }),
            serde_json::json!({ "popupWindowBoundsMode": null }),
        ] {
            assert_eq!(
                popup_window_bounds_mode_from(&global),
                PopupWindowBoundsMode::Fixed,
                "{global}"
            );
        }
    }

    #[test]
    fn 拡大表示の最大サイズはカラム起動スクリプトの設定に含まれない() {
        let global = serde_json::json!({ "mediaPreviewMaxSize": "small" });
        assert_eq!(
            column_script_settings_from(&global),
            column_script_settings_from(&serde_json::json!({ "mediaPreviewMaxSize": "large" }))
        );
    }

    #[test]
    fn bool以外の型はデフォルト値を返す() {
        let settings = serde_json::json!({ "hideAdEnabled": "true" });
        assert!(!bool_flag(&settings, "hideAdEnabled", false));

        let settings = serde_json::json!({ "imagePopupEnabled": 1 });
        assert!(bool_flag(&settings, "imagePopupEnabled", true));
    }

    #[test]
    fn ngwordsは文字列要素のみ抽出する() {
        let settings = serde_json::json!({
            "ngWords": ["spam", 123, "ad", null, "sale"]
        });
        assert_eq!(
            string_list(&settings, "ngWords"),
            vec!["spam".to_string(), "ad".to_string(), "sale".to_string()]
        );
    }

    #[test]
    fn ngwordsキーが存在しない場合は空配列を返す() {
        let settings = serde_json::json!({});
        assert!(string_list(&settings, "ngWords").is_empty());
    }

    #[test]
    fn リポスト元ユーザーidは文字列要素のみ抽出する() {
        let settings = serde_json::json!({
            "repostHiddenUserIds": ["alice", 1, "Bob_1", null]
        });
        assert_eq!(
            string_list(&settings, "repostHiddenUserIds"),
            vec!["alice".to_string(), "Bob_1".to_string()]
        );
    }

    #[test]
    fn 旧バージョンの保存設定はリポスト元ユーザーidが空として読み込まれる() {
        let settings = serde_json::json!({ "ngWords": ["spam"] });
        assert!(string_list(&settings, "repostHiddenUserIds").is_empty());
    }

    #[test]
    fn 全体設定から各フラグを一度に取り出す() {
        let settings = serde_json::json!({
            "videoAutoPlayStopEnabled": true,
            "hideAdEnabled": true,
            "hideGrokButtonEnabled": true,
            "apiRateLimitMonitorEnabled": false,
            "imagePopupEnabled": false,
            "videoPopupEnabled": false,
            "mediaPreviewEnabled": true,
            "ngWords": ["spam"],
            "repostHiddenUserIds": ["alice"],
            "mobileSwipeAreaEnabled": false,
            "mobileSwipeAreaHeight": 56,
        });
        assert_eq!(
            column_script_settings_from(&settings),
            ColumnScriptSettings {
                video_auto_play_stop_enabled: true,
                hide_ad_enabled: true,
                hide_grok_button_enabled: true,
                api_rate_limit_monitor_enabled: false,
                image_popup_enabled: false,
                video_popup_enabled: false,
                media_preview_enabled: true,
                global_ng_words: vec!["spam".to_string()],
                global_repost_hidden_user_ids: vec!["alice".to_string()],
                mobile_swipe_area_enabled: false,
                mobile_swipe_area_height: 56,
            }
        );
    }

    #[test]
    fn キーが無いときは従来と同じ既定値になる() {
        let settings = serde_json::json!({});
        assert_eq!(
            column_script_settings_from(&settings),
            ColumnScriptSettings {
                video_auto_play_stop_enabled: true,
                hide_ad_enabled: true,
                hide_grok_button_enabled: false,
                api_rate_limit_monitor_enabled: true,
                image_popup_enabled: true,
                video_popup_enabled: true,
                media_preview_enabled: false,
                global_ng_words: vec![],
                global_repost_hidden_user_ids: vec![],
                mobile_swipe_area_enabled: true,
                mobile_swipe_area_height: 28,
            }
        );
    }

    #[test]
    fn hidegrokbuttonenabledのキーが無いときはfalseになる() {
        let settings = serde_json::json!({});
        assert!(!column_script_settings_from(&settings).hide_grok_button_enabled);
    }

    #[test]
    fn hidegrokbuttonenabledに設定した値がカラム起動スクリプト用の設定へ伝わる() {
        let on = serde_json::json!({ "hideGrokButtonEnabled": true });
        assert!(column_script_settings_from(&on).hide_grok_button_enabled);

        let off = serde_json::json!({ "hideGrokButtonEnabled": false });
        assert!(!column_script_settings_from(&off).hide_grok_button_enabled);
    }

    #[test]
    fn mobileswipeareaenabledとmobileswipeareaheightのキーが無いときはデフォルト値になる() {
        let settings = serde_json::json!({});
        let result = column_script_settings_from(&settings);
        assert!(result.mobile_swipe_area_enabled);
        assert_eq!(result.mobile_swipe_area_height, 28);
    }

    #[test]
    fn mobileswipeareaenabledとmobileswipeareaheightに設定した値が反映される() {
        let settings = serde_json::json!({
            "mobileSwipeAreaEnabled": false,
            "mobileSwipeAreaHeight": 56,
        });
        let result = column_script_settings_from(&settings);
        assert!(!result.mobile_swipe_area_enabled);
        assert_eq!(result.mobile_swipe_area_height, 56);
    }

    #[test]
    fn アカウントは必須フィールドが揃ったものだけjson化する() {
        let accounts = serde_json::json!([
            {
                "id": "1",
                "label": "acc1",
                "color": "#fff",
                "dataDirectory": "/data/1",
                "createdAt": "2026-01-01"
            },
            {
                "id": "2",
                "label": "acc2",
                // color 欠落 → 除外される
                "dataDirectory": "/data/2"
            }
        ]);
        let json = accounts_to_json(&accounts);
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(
            parsed,
            serde_json::json!([
                {
                    "id": "1",
                    "label": "acc1",
                    "color": "#fff"
                }
            ])
        );
    }

    #[test]
    fn アカウントが配列でない場合は空配列jsonを返す() {
        assert_eq!(accounts_to_json(&serde_json::Value::Null), "[]");
    }

    #[test]
    fn ページへ渡すアカウント情報にはidと表示名と色だけが含まれる() {
        let accounts = serde_json::json!([
            {
                "id": "1",
                "label": "acc1",
                "color": "#fff",
                "dataDirectory": "/data/1",
                "createdAt": "2026-01-01"
            }
        ]);
        let json = accounts_to_json(&accounts);
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(
            parsed,
            serde_json::json!([
                {
                    "id": "1",
                    "label": "acc1",
                    "color": "#fff"
                }
            ])
        );
    }

    #[test]
    fn アカウントidから登録済みの保存先を解決する() {
        let accounts = serde_json::json!([
            { "id": "1", "label": "acc1", "color": "#fff", "dataDirectory": "/data/1" },
            { "id": "2", "label": "acc2", "color": "#000", "dataDirectory": "/data/2" }
        ]);
        assert_eq!(
            find_account_data_directory(&accounts, "2"),
            Some("/data/2".to_string())
        );
    }

    #[test]
    fn 未登録のアカウントidのときは保存先を解決できない() {
        let accounts = serde_json::json!([
            { "id": "1", "label": "acc1", "color": "#fff", "dataDirectory": "/data/1" }
        ]);
        assert_eq!(find_account_data_directory(&accounts, "ghost"), None);
    }

    #[test]
    fn 空のアカウントidのときは保存先を解決できない() {
        let accounts = serde_json::json!([
            { "id": "", "label": "acc1", "color": "#fff", "dataDirectory": "/data/1" }
        ]);
        assert_eq!(find_account_data_directory(&accounts, ""), None);
    }

    #[test]
    fn 登録済みのアカウントidは登録済みと判定される() {
        let accounts = serde_json::json!([{ "id": "1" }, { "id": "2", "dataDirectory": "" }]);
        assert!(is_registered_account(&accounts, "1"));
        assert!(is_registered_account(&accounts, "2"));
    }

    #[test]
    fn 未登録や空のアカウントidは登録済みと判定されない() {
        let accounts = serde_json::json!([{ "id": "1" }, { "id": "" }]);
        assert!(!is_registered_account(&accounts, "ghost"));
        assert!(!is_registered_account(&accounts, ""));
        assert!(!is_registered_account(&serde_json::Value::Null, "1"));
    }

    #[test]
    fn 全アカウントのdatadirectoryが集合として取り出せる() {
        let accounts = serde_json::json!([
            {"id": "1", "dataDirectory": "/d/a"},
            {"id": "2", "dataDirectory": "/d/b"},
            {"id": "3", "dataDirectory": "/d/a"},
            {"id": "4"},
            {"id": "5", "dataDirectory": ""}
        ]);
        let dirs = account_data_directories(&accounts).unwrap();
        let expected: std::collections::HashSet<String> =
            ["/d/a", "/d/b"].iter().map(|s| s.to_string()).collect();
        assert_eq!(dirs, expected);
    }

    #[test]
    fn アカウント一覧が取れないときはdatadirectory集合もnoneになる() {
        assert_eq!(account_data_directories(&serde_json::Value::Null), None);
        assert_eq!(account_data_directories(&serde_json::json!({"a": 1})), None);
        assert_eq!(account_data_directories(&serde_json::json!([])), None);
        assert_eq!(
            account_data_directories(&serde_json::json!([{"id": "1"}])),
            None
        );
    }
}
