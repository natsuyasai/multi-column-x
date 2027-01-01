use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;

use crate::commands::settings_file::{
    block_writes_if_unreadable, change_and_save_store, SettingsRecovery, SettingsRecoveryState,
    APP_SETTINGS_KEY, SETTINGS_FILE,
};
use crate::commands::time_util::unix_now_secs;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AccountData {
    pub id: String,
    pub label: String,
    #[serde(rename = "dataDirectory")]
    pub data_directory: String,
    pub color: String,
    #[serde(rename = "createdAt")]
    pub created_at: String,
    #[serde(rename = "xUserId", default)]
    pub x_user_id: Option<String>,
}

// ColumnSettings は構造体レベルの #[serde(default)] により、キーが欠落しているフィールドは
// すべて impl Default for ColumnSettings（このすぐ下）の値にフォールバックする。
// フィールドごとの既定値の唯一の定義元は impl Default であり、#[serde(default = "...")] は使わない。
// TypeScript 側の対応定義: src/types/index.ts の DEFAULT_COLUMN_SETTINGS
// 値を変更するときは TypeScript 側も必ず合わせること。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct ColumnSettings {
    #[serde(rename = "autoReloadEnabled")]
    pub auto_reload_enabled: bool,
    #[serde(
        rename = "autoReloadInterval",
        deserialize_with = "deserialize_auto_reload_interval"
    )]
    pub auto_reload_interval: u32,
    #[serde(rename = "showCountdown")]
    pub show_countdown: bool,
    #[serde(rename = "hideHeaderEnabled")]
    pub hide_header_enabled: bool,
    #[serde(rename = "hideTweetInputEnabled")]
    pub hide_tweet_input_enabled: bool,
    #[serde(rename = "showCustomMenu")]
    pub show_custom_menu: bool,
    #[serde(rename = "customCSS")]
    pub custom_css: String,
    #[serde(rename = "scrollPosRestoreEnabled")]
    pub scroll_pos_restore_enabled: bool,
    #[serde(rename = "visibleLinks")]
    pub visible_links: Vec<String>,
    #[serde(rename = "smallImageEnabled")]
    pub small_image_enabled: bool,
    #[serde(rename = "smallImageWidth")]
    pub small_image_width: String,
    #[serde(rename = "blurImageEnabled")]
    pub blur_image_enabled: bool,
    #[serde(rename = "blurImageAmount")]
    pub blur_image_amount: String,
    #[serde(rename = "ngWords")]
    pub ng_words: Vec<String>,
    #[serde(rename = "repostHiddenUserIds")]
    pub repost_hidden_user_ids: Vec<String>,
    #[serde(rename = "whitelistEnabled")]
    pub whitelist_enabled: bool,
    #[serde(rename = "whitelistWords")]
    pub whitelist_words: Vec<String>,
    #[serde(rename = "desktopNotifyEnabled")]
    pub desktop_notify_enabled: bool,
    #[serde(rename = "returnToLastReadEnabled")]
    pub return_to_last_read_enabled: bool,
}

// ColumnSettings のデフォルト値（新規インストール時 / キー欠落時の唯一の定義元）。
// TypeScript 側の対応定義: src/types/index.ts の DEFAULT_COLUMN_SETTINGS
// 値を変更するときは TypeScript 側も必ず合わせること（契約テスト: contracts/default-settings.json の columnSettings）。
impl Default for ColumnSettings {
    fn default() -> Self {
        Self {
            auto_reload_enabled: true,
            auto_reload_interval: 600,
            show_countdown: true,
            hide_header_enabled: true,
            hide_tweet_input_enabled: true,
            show_custom_menu: false,
            custom_css: String::new(),
            scroll_pos_restore_enabled: true,
            visible_links: vec![],
            small_image_enabled: false,
            small_image_width: "50%".to_string(),
            blur_image_enabled: false,
            blur_image_amount: "10px".to_string(),
            ng_words: vec![],
            repost_hidden_user_ids: vec![],
            whitelist_enabled: false,
            whitelist_words: vec![],
            desktop_notify_enabled: false,
            return_to_last_read_enabled: false,
        }
    }
}

/// メディアの拡大表示（PC のホバー）の最大サイズ。作業領域の幅・高さに対する上限の割合を選ぶ。
/// 保存値が 3 値以外（未知の文字列・空文字・数値・null）でも設定全体の読み込みを失敗させず、
/// 既定の「大」として扱う（`Deserialize` を手書きで寛容にしている）。
/// TypeScript 側の対応定義: src/types/index.ts の MediaPreviewMaxSize
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MediaPreviewMaxSize {
    Small,
    Medium,
    #[default]
    Large,
}

impl MediaPreviewMaxSize {
    /// 作業領域の幅・高さに対する上限の割合（小 40% / 中 60% / 大 80%）。
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub fn ratio(self) -> f64 {
        match self {
            Self::Small => 0.4,
            Self::Medium => 0.6,
            Self::Large => 0.8,
        }
    }

    /// 保存値から作る。`"small"` / `"medium"` / `"large"` 以外（キー無し・null・数値を含む）は「大」。
    pub fn from_value(value: Option<&serde_json::Value>) -> Self {
        match value.and_then(serde_json::Value::as_str) {
            Some("small") => Self::Small,
            Some("medium") => Self::Medium,
            _ => Self::Large,
        }
    }
}

impl<'de> Deserialize<'de> for MediaPreviewMaxSize {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(Self::from_value(Some(&value)))
    }
}

/// ポップアップ（メディア・リンク）を開くときの位置とサイズの決め方（PC のみ）。
/// - `Fixed`: 従来どおり（メインウィンドウを基準に毎回計算する）
/// - `Restore`: 前回閉じたときの位置とサイズを復元する
///
/// 保存値が `"fixed"` / `"restore"` 以外（未知の文字列・空文字・数値・null）でも設定全体の
/// 読み込みを失敗させず、既定の「従来どおり」として扱う（`Deserialize` を手書きで寛容にしている）。
/// TypeScript 側の対応定義: src/lib/popupWindowBoundsMode.ts の PopupWindowBoundsMode
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PopupWindowBoundsMode {
    #[default]
    Fixed,
    Restore,
}

impl PopupWindowBoundsMode {
    /// 保存値から作る。`"restore"` 以外（キー無し・null・数値を含む）は「従来どおり」。
    pub fn from_value(value: Option<&serde_json::Value>) -> Self {
        match value.and_then(serde_json::Value::as_str) {
            Some("restore") => Self::Restore,
            _ => Self::Fixed,
        }
    }
}

impl<'de> Deserialize<'de> for PopupWindowBoundsMode {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(Self::from_value(Some(&value)))
    }
}

/// 自動更新のタイミング。`Jitter` は周期に ±20% の揺らぎを入れて順番待ちから実行し、`Strict` は設定周期どおり同時に更新する。
/// 保存値が `"jitter"` / `"strict"` 以外（未知の文字列・空文字・数値・null）でも設定全体の読み込みを失敗させず、既定の `Jitter` として扱う。
/// TypeScript 側の対応定義: src/lib/autoReloadTiming.ts の AutoReloadTiming
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AutoReloadTiming {
    #[default]
    Jitter,
    Strict,
}

impl AutoReloadTiming {
    pub fn from_value(value: Option<&serde_json::Value>) -> Self {
        match value.and_then(serde_json::Value::as_str) {
            Some("strict") => Self::Strict,
            _ => Self::Jitter,
        }
    }
}

impl<'de> Deserialize<'de> for AutoReloadTiming {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(Self::from_value(Some(&value)))
    }
}

/// 同じアカウントの自動更新の 60 秒あたりの回数の最小・最大・既定。
/// TypeScript 側の対応定義: src/lib/autoReloadScheduler.ts の AUTO_RELOAD_ACCOUNT_MAX_STARTS_*
pub const AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN: u8 = 1;
pub const AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX: u8 = 12;
pub const AUTO_RELOAD_ACCOUNT_MAX_STARTS_DEFAULT: u8 = 4;

/// 保存値から回数を作る。有限の数値は四捨五入して 1〜12 に収め、それ以外（キー無し・文字列・null・真偽値・配列）は既定の 4。
/// TypeScript 側の normalizeAutoReloadAccountMaxStarts と同じ結果にすること。
pub fn normalize_auto_reload_account_max_starts(value: Option<&serde_json::Value>) -> u8 {
    let number = value
        .and_then(serde_json::Value::as_f64)
        .filter(|n| n.is_finite());
    match number {
        // 範囲内に収めた値だけを u8 にするので、切り詰めは起きない
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        Some(n) => n.round().clamp(
            f64::from(AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN),
            f64::from(AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX),
        ) as u8,
        None => AUTO_RELOAD_ACCOUNT_MAX_STARTS_DEFAULT,
    }
}

/// 回数の寛容な読み込み。不正な値でも設定全体の読み込みを失敗させず、補正した値にする
/// （素の整数型だと、小数・負数・文字列・null で AppSettingsData 全体の解析が失敗し、全設定が既定値に戻ってしまう）。
pub fn deserialize_auto_reload_account_max_starts<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u8, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize_auto_reload_account_max_starts(Some(&value)))
}

/// 真偽値でない保存値を OFF として読む（ほかの設定まで読めなくしないため）。
fn deserialize_bool_or_false<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<bool, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_bool().unwrap_or(false))
}

/// 設定画面の数値欄の範囲。TypeScript 側の対応定義: src/lib/gridLayout.ts の MOBILE_COLUMN_COUNT_*、
/// src/components/AppSettingsPanel/numericRanges.ts
const AUTO_RELOAD_INTERVAL_RANGE: RangeInclusive<u32> = 10..=3600;
const SWIPE_AREA_HEIGHT_RANGE: RangeInclusive<u32> = 16..=56;
const SWIPE_AREA_OPACITY_RANGE: RangeInclusive<u8> = 0..=100;
const MOBILE_COLUMN_COUNT_RANGE: RangeInclusive<u8> = 2..=6;

/// 整数の設定の寛容な読み込み。整数でない数値は整数にして範囲へ収め、null は既定値にする
/// （素の整数型だと、小数や負数が 1 つあるだけで保存・読み込み全体が失敗する）。
/// 型に収まる整数は範囲外でも変えない。以前の版で保存でき、そのとおり動いていた値だから
/// （自動更新の間隔の 0 は「更新しない」として動く。最小値に上げると急に更新が始まる）。
/// 数値以外の型は、壊れた設定やバックアップを見つけられるようエラーのままにする。
fn deserialize_integer_in<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
    range: &RangeInclusive<u32>,
    type_max: u32,
    default: u32,
    to_integer: fn(f64) -> f64,
) -> Result<u32, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(default);
    }
    let as_integer = value.as_u64().and_then(|n| u32::try_from(n).ok());
    if let Some(integer) = as_integer.filter(|n| *n <= type_max) {
        return Ok(integer);
    }
    let number = value
        .as_f64()
        .ok_or_else(|| serde::de::Error::custom("expected a number"))?;
    let clamped = to_integer(number).clamp(f64::from(*range.start()), f64::from(*range.end()));
    // 範囲内に収めた値だけを u32 にするので、切り詰めは起きない
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let integer = clamped as u32;
    Ok(integer)
}

/// 自動更新の間隔。0 以下の不正値は、最短の間隔ではなく既定値にする（更新しすぎを避ける）。
fn deserialize_interval<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
    default: u32,
) -> Result<u32, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    if value.as_f64().is_some_and(|n| n < 0.0) {
        return Ok(default);
    }
    deserialize_integer_in(
        value,
        &AUTO_RELOAD_INTERVAL_RANGE,
        u32::MAX,
        default,
        f64::round,
    )
    .map_err(serde::de::Error::custom)
}

fn deserialize_small_integer_in<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
    range: &RangeInclusive<u8>,
    default: u8,
    to_integer: fn(f64) -> f64,
) -> Result<u8, D::Error> {
    let wide = u32::from(*range.start())..=u32::from(*range.end());
    let value = deserialize_integer_in(
        deserializer,
        &wide,
        u32::from(u8::MAX),
        u32::from(default),
        to_integer,
    )?;
    u8::try_from(value).map_err(serde::de::Error::custom)
}

pub(crate) fn deserialize_auto_reload_interval<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    deserialize_interval(deserializer, ColumnSettings::default().auto_reload_interval)
}

pub(crate) fn deserialize_default_auto_reload_interval<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    deserialize_interval(
        deserializer,
        GlobalSettingsData::default().default_auto_reload_interval,
    )
}

pub(crate) fn deserialize_swipe_area_height<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u32, D::Error> {
    deserialize_integer_in(
        deserializer,
        &SWIPE_AREA_HEIGHT_RANGE,
        u32::MAX,
        GlobalSettingsData::default().mobile_swipe_area_height,
        f64::round,
    )
}

pub(crate) fn deserialize_swipe_area_opacity<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u8, D::Error> {
    deserialize_small_integer_in(
        deserializer,
        &SWIPE_AREA_OPACITY_RANGE,
        GlobalSettingsData::default().mobile_swipe_area_opacity,
        f64::round,
    )
}

/// 列数だけは TypeScript 側の clampMobileColumnCount と同じく小数を切り捨てる。
pub(crate) fn deserialize_mobile_column_count<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u8, D::Error> {
    deserialize_small_integer_in(
        deserializer,
        &MOBILE_COLUMN_COUNT_RANGE,
        GlobalSettingsData::default().mobile_column_count,
        f64::floor,
    )
}

// デシリアライズ時のデフォルト値ヘルパー関数。
// ColumnData / GlobalSettingsData の一部フィールドで個別に参照する。
fn default_height_mode() -> String {
    "auto".to_string()
}
fn default_column_scale() -> String {
    "default".to_string()
}
fn default_ui_scale() -> String {
    "auto".to_string()
}
fn default_language() -> String {
    "auto".to_string()
}

impl Default for WindowBounds {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: 1400.0,
            height: 900.0,
        }
    }
}

// GlobalSettingsData のデフォルト値。
// TypeScript 側の対応定義: src/types/index.ts の DEFAULT_GLOBAL_SETTINGS
// 値を変更するときは TypeScript 側も必ず合わせること。
impl Default for GlobalSettingsData {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            custom_css: String::new(),
            window_bounds: WindowBounds::default(),
            default_account_id: None,
            default_auto_reload_enabled: true,
            default_auto_reload_interval: 600,
            default_show_countdown: true,
            default_hide_header_enabled: true,
            default_hide_tweet_input_enabled: true,
            default_show_custom_menu: false,
            default_scroll_pos_restore_enabled: false,
            default_column_custom_css: String::new(),
            popup_esc_close_enabled: true,
            compose_keep_open: true,
            video_auto_play_stop_enabled: true,
            image_popup_enabled: true,
            video_popup_enabled: true,
            media_preview_enabled: false,
            media_preview_max_size: MediaPreviewMaxSize::default(),
            media_preview_while_inactive: false,
            media_preview_sound: true,
            popup_window_bounds_mode: PopupWindowBoundsMode::default(),
            small_image_enabled: false,
            small_image_width: "50%".to_string(),
            blur_image_enabled: false,
            blur_image_amount: "10px".to_string(),
            hide_ad_enabled: true,
            hide_grok_button_enabled: false,
            api_rate_limit_monitor_enabled: true,
            auto_reload_timing: AutoReloadTiming::default(),
            auto_reload_skip_when_inactive: false,
            auto_reload_skip_when_minimized: true,
            auto_reload_skip_hidden_columns: false,
            auto_reload_account_max_starts: AUTO_RELOAD_ACCOUNT_MAX_STARTS_DEFAULT,
            column_scale: default_column_scale(),
            ui_scale: default_ui_scale(),
            language: default_language(),
            use_x_app_for_compose: false,
            mobile_swipe_area_enabled: true,
            mobile_swipe_area_height: 28,
            mobile_swipe_area_opacity: 50,
            mobile_two_column_enabled: true,
            mobile_column_count: 2,
            presets: vec![],
            ng_words: vec![],
            repost_hidden_user_ids: vec![],
            pending_data_directory_deletions: vec![],
            hardware_video_decode_enabled: true,
            h264_download_prompt_dismissed: false,
            linux_native_wayland_enabled: false,
            column_suspend_enabled: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ColumnData {
    pub id: String,
    #[serde(rename = "accountId")]
    pub account_id: String,
    #[serde(rename = "pageType")]
    pub page_type: String,
    #[serde(rename = "customUrl")]
    pub custom_url: Option<String>,
    #[serde(rename = "homeTabName")]
    pub home_tab_name: Option<String>,
    #[serde(rename = "searchQuery")]
    pub search_query: Option<String>,
    /// 検索カラムを追加した時点で「最新」タブ指定を記録するフラグ。既存の保存済みカラムには存在しないため false。
    #[serde(rename = "searchLiveTab")]
    #[serde(default)]
    pub search_live_tab: bool,
    #[serde(rename = "listId")]
    pub list_id: Option<String>,
    pub width: f64,
    pub order: u32,
    pub label: Option<String>,
    pub settings: ColumnSettings,
    #[serde(rename = "gridRow")]
    #[serde(default)]
    pub grid_row: u32,
    #[serde(rename = "gridCol")]
    #[serde(default)]
    pub grid_col: u32,
    #[serde(rename = "heightMode")]
    #[serde(default = "default_height_mode")]
    pub height_mode: String,
    #[serde(rename = "heightValue")]
    pub height_value: Option<f64>,
    #[serde(rename = "heightUnit")]
    pub height_unit: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WindowBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ColumnPresetData {
    pub id: String,
    pub name: String,
    pub columns: Vec<ColumnData>,
}

// GlobalSettingsData は構造体レベルの #[serde(default)] により、キーが欠落しているフィールドは
// すべて impl Default for GlobalSettingsData（このすぐ下）の値にフォールバックする。
// フィールドごとの既定値の唯一の定義元は impl Default であり、#[serde(default = "...")] は使わない。
// TypeScript 側の対応定義: src/types/index.ts の DEFAULT_GLOBAL_SETTINGS
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct GlobalSettingsData {
    pub theme: String,
    #[serde(rename = "customCSS")]
    pub custom_css: String,
    #[serde(rename = "windowBounds")]
    pub window_bounds: WindowBounds,
    #[serde(rename = "defaultAccountId")]
    pub default_account_id: Option<String>,
    #[serde(rename = "defaultAutoReloadEnabled")]
    pub default_auto_reload_enabled: bool,
    #[serde(
        rename = "defaultAutoReloadInterval",
        deserialize_with = "deserialize_default_auto_reload_interval"
    )]
    pub default_auto_reload_interval: u32,
    #[serde(rename = "popupEscCloseEnabled")]
    pub popup_esc_close_enabled: bool,
    /// 投稿後も投稿ウィンドウを開いておくか（PC のみ）。以前の版の設定にはキーが無いため既定は true
    #[serde(rename = "composeKeepOpen")]
    pub compose_keep_open: bool,
    #[serde(rename = "videoAutoPlayStopEnabled")]
    pub video_auto_play_stop_enabled: bool,
    #[serde(rename = "imagePopupEnabled")]
    pub image_popup_enabled: bool,
    #[serde(rename = "videoPopupEnabled")]
    pub video_popup_enabled: bool,
    #[serde(rename = "mediaPreviewEnabled")]
    pub media_preview_enabled: bool,
    /// メディアの拡大表示の最大サイズ。PC のホバーの拡大表示にだけ効く。
    #[serde(rename = "mediaPreviewMaxSize")]
    pub media_preview_max_size: MediaPreviewMaxSize,
    /// アプリが非アクティブでも拡大表示する（PC のみ）。既定は false
    #[serde(rename = "mediaPreviewWhileInactive")]
    pub media_preview_while_inactive: bool,
    /// 拡大表示の動画を音ありで再生する（PC・Android）。既定は true（従来どおり音あり）
    #[serde(rename = "mediaPreviewSound")]
    pub media_preview_sound: bool,
    /// ポップアップを開くときの位置とサイズの決め方（PC のみ）。既定は従来どおり
    #[serde(rename = "popupWindowBoundsMode")]
    pub popup_window_bounds_mode: PopupWindowBoundsMode,
    #[serde(rename = "defaultShowCountdown")]
    pub default_show_countdown: bool,
    #[serde(rename = "defaultHideHeaderEnabled")]
    pub default_hide_header_enabled: bool,
    #[serde(rename = "defaultHideTweetInputEnabled")]
    pub default_hide_tweet_input_enabled: bool,
    #[serde(rename = "defaultShowCustomMenu")]
    pub default_show_custom_menu: bool,
    #[serde(rename = "defaultScrollPosRestoreEnabled")]
    pub default_scroll_pos_restore_enabled: bool,
    #[serde(rename = "defaultColumnCustomCSS")]
    pub default_column_custom_css: String,
    #[serde(rename = "smallImageEnabled")]
    pub small_image_enabled: bool,
    #[serde(rename = "smallImageWidth")]
    pub small_image_width: String,
    #[serde(rename = "blurImageEnabled")]
    pub blur_image_enabled: bool,
    #[serde(rename = "blurImageAmount")]
    pub blur_image_amount: String,
    #[serde(rename = "hideAdEnabled")]
    pub hide_ad_enabled: bool,
    #[serde(rename = "hideGrokButtonEnabled")]
    pub hide_grok_button_enabled: bool,
    #[serde(rename = "apiRateLimitMonitorEnabled")]
    pub api_rate_limit_monitor_enabled: bool,
    /// 自動更新のタイミング（揺らぎあり / 厳密）。全カラム共通。
    #[serde(rename = "autoReloadTiming")]
    pub auto_reload_timing: AutoReloadTiming,
    /// 自動更新を、アプリのどのウィンドウにもフォーカスが無い間は見送る（PC のみ）。既定は false
    #[serde(rename = "autoReloadSkipWhenInactive")]
    pub auto_reload_skip_when_inactive: bool,
    /// 自動更新を、最小化中（Android はバックグラウンド中）は見送る。既定は true
    #[serde(rename = "autoReloadSkipWhenMinimized")]
    pub auto_reload_skip_when_minimized: bool,
    /// 自動更新を、画面に一部も表示されていないカラムでは見送る。既定は false
    #[serde(rename = "autoReloadSkipHiddenColumns")]
    pub auto_reload_skip_hidden_columns: bool,
    /// 揺らぎありのとき、同じアカウントの自動更新を 60 秒あたり何回まで始めるか（1〜12。既定 4）。
    /// 不正な値でも設定全体の読み込みを失敗させず補正する。
    #[serde(
        rename = "autoReloadAccountMaxStarts",
        deserialize_with = "deserialize_auto_reload_account_max_starts"
    )]
    pub auto_reload_account_max_starts: u8,
    #[serde(rename = "columnScale")]
    pub column_scale: String,
    #[serde(rename = "uiScale")]
    pub ui_scale: String,
    pub language: String,
    #[serde(rename = "useXAppForCompose")]
    pub use_x_app_for_compose: bool,
    #[serde(rename = "mobileSwipeAreaEnabled")]
    pub mobile_swipe_area_enabled: bool,
    #[serde(
        rename = "mobileSwipeAreaHeight",
        deserialize_with = "deserialize_swipe_area_height"
    )]
    pub mobile_swipe_area_height: u32,
    #[serde(
        rename = "mobileSwipeAreaOpacity",
        deserialize_with = "deserialize_swipe_area_opacity"
    )]
    pub mobile_swipe_area_opacity: u8,
    #[serde(rename = "mobileTwoColumnEnabled")]
    pub mobile_two_column_enabled: bool,
    #[serde(
        rename = "mobileColumnCount",
        deserialize_with = "deserialize_mobile_column_count"
    )]
    pub mobile_column_count: u8,
    pub presets: Vec<ColumnPresetData>,
    #[serde(rename = "ngWords")]
    pub ng_words: Vec<String>,
    #[serde(rename = "repostHiddenUserIds")]
    pub repost_hidden_user_ids: Vec<String>,
    /// アカウント削除時にデータフォルダ削除へ失敗した保存先パスの再実行対象一覧。
    /// アプリ設定画面から手動で再実行できる（詳細: docs/development ではなく本フィールド追加時の plan.md 参照）。
    #[serde(rename = "pendingDataDirectoryDeletions")]
    #[serde(default)]
    pub pending_data_directory_deletions: Vec<String>,
    /// Linux で動画のハードウェアデコード（VA-API）を使うか。端末依存のためバックアップ対象外。
    #[serde(rename = "hardwareVideoDecodeEnabled")]
    pub hardware_video_decode_enabled: bool,
    /// H.264 デコーダ取得の案内を「今後表示しない」と拒否したか。端末依存のためバックアップ対象外。
    #[serde(rename = "h264DownloadPromptDismissed")]
    pub h264_download_prompt_dismissed: bool,
    /// Linux で Wayland のまま動かし、カラムをメインウィンドウに埋め込むか。起動前に読むため、
    /// 反映は次の起動から。端末依存のためバックアップ対象外。
    #[serde(
        rename = "linuxNativeWaylandEnabled",
        deserialize_with = "deserialize_bool_or_false"
    )]
    pub linux_native_wayland_enabled: bool,
    /// Linux で画面外のカラムを休止するか。端末依存のためバックアップ対象外。
    #[serde(rename = "columnSuspendEnabled")]
    pub column_suspend_enabled: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AppSettingsData {
    pub accounts: Vec<AccountData>,
    pub columns: Vec<ColumnData>,
    #[serde(rename = "globalSettings")]
    pub global_settings: GlobalSettingsData,
}

/// 旧 areaRemoveEnabled / defaultAreaRemoveEnabled を新フィールド
/// (hideHeaderEnabled / hideTweetInputEnabled, defaultHideHeaderEnabled / defaultHideTweetInputEnabled)
/// へ引き継ぐ。新フィールドが既に存在する場合は上書きしない（冪等）。
/// globalSettings.defaultAreaRemoveEnabled、トップレベル columns[].settings、
/// globalSettings.presets[].columns[].settings の3箇所を対象にする。
fn migrate_area_remove_enabled(value: &mut serde_json::Value) {
    fn migrate_column_settings(settings: &mut serde_json::Value) {
        let Some(obj) = settings.as_object_mut() else {
            return;
        };
        if let Some(old) = obj.get("areaRemoveEnabled").cloned() {
            obj.entry("hideHeaderEnabled")
                .or_insert_with(|| old.clone());
            obj.entry("hideTweetInputEnabled").or_insert(old);
        }
    }

    fn migrate_columns(columns: &mut serde_json::Value) {
        let Some(arr) = columns.as_array_mut() else {
            return;
        };
        for column in arr {
            if let Some(settings) = column.get_mut("settings") {
                migrate_column_settings(settings);
            }
        }
    }

    let Some(root) = value.as_object_mut() else {
        return;
    };

    if let Some(columns) = root.get_mut("columns") {
        migrate_columns(columns);
    }

    let Some(gobj) = root
        .get_mut("globalSettings")
        .and_then(|global| global.as_object_mut())
    else {
        return;
    };

    if let Some(old) = gobj.get("defaultAreaRemoveEnabled").cloned() {
        gobj.entry("defaultHideHeaderEnabled")
            .or_insert_with(|| old.clone());
        gobj.entry("defaultHideTweetInputEnabled").or_insert(old);
    }

    let Some(presets) = gobj
        .get_mut("presets")
        .and_then(|presets| presets.as_array_mut())
    else {
        return;
    };
    for preset in presets {
        if let Some(pcolumns) = preset.get_mut("columns") {
            migrate_columns(pcolumns);
        }
    }
}

/// 自動更新の動作の設定のうち保存されていないキーを、この設定が加わる前と同じ動作（厳密・見送る条件はすべてオフ）で補う。
/// 新規インストール（保存済みの設定が無い）は `AppSettingsData::default()`（揺らぎあり・最小化中だけ見送る）を使い、
/// ここは通らない。保存済みの設定があるのに新しいキーが無いのは以前の版から更新した環境なので、
/// アップデートで動作を変えないようにする。すでにあるキーの値は変えない。
/// 構造体の既定値ではなく解析前の JSON を変換するのは、既定値の変更が「新規」と「更新」を区別できないため。
pub(crate) fn fill_missing_auto_reload_settings(
    global: &mut serde_json::Map<String, serde_json::Value>,
) {
    global
        .entry("autoReloadTiming")
        .or_insert_with(|| serde_json::json!("strict"));
    for key in [
        "autoReloadSkipWhenInactive",
        "autoReloadSkipWhenMinimized",
        "autoReloadSkipHiddenColumns",
    ] {
        global.entry(key).or_insert(serde_json::Value::Bool(false));
    }
}

/// 保存済みの appSettings の JSON に対して `fill_missing_auto_reload_settings` を適用する。
/// バックアップファイルの解析前にも使う（新しい設定項目を持たない古いバックアップは、以前の版と同じ動作で復元する）。
/// `globalSettings` が無い設定も保存済みの設定として扱い、空のオブジェクトを作って補う。
pub(crate) fn migrate_auto_reload_settings(value: &mut serde_json::Value) {
    let Some(root) = value.as_object_mut() else {
        return;
    };
    let global = root
        .entry("globalSettings")
        .or_insert_with(|| serde_json::json!({}));
    if let Some(global) = global.as_object_mut() {
        fill_missing_auto_reload_settings(global);
    }
}

/// 保存済みの appSettings（無ければ None）を解析した結果。
/// `Loaded`/`Invalid` は AppSettingsData を含み比較的サイズが大きいため、
/// enum 全体のサイズを抑えるために Box に包む（clippy::large_enum_variant 対策）。
pub(crate) enum ParsedSettings {
    /// 正常に解析できた。
    Loaded(Box<AppSettingsData>),
    /// appSettings キー自体が保存されていない（初回起動）。
    Missing,
    /// 解析に失敗した。raw はマイグレーション前の元の JSON 値（退避用）。
    Invalid {
        raw: Box<serde_json::Value>,
        error: String,
    },
}

/// 保存値がウィンドウ位置だけ（`{"globalSettings":{"windowBounds":{x,y,width,height}}}`）ならその位置を返す。
///
/// 新規インストール後に何も操作せず閉じると、終了時の位置の保存だけが行われてこの形になる。
/// 壊れた設定を誤って正常扱いしないよう、キーが 1 つでも多い・少ない・型が違う値は `None` にする。
fn window_bounds_only(stored: &serde_json::Value) -> Option<WindowBounds> {
    let global = sole_value(stored, "globalSettings")?;
    let bounds = sole_value(global, "windowBounds")?;
    if bounds.as_object()?.len() != 4 {
        return None;
    }
    serde_json::from_value(bounds.clone()).ok()
}

/// オブジェクトが `key` だけを持つとき、その値を返す。
fn sole_value<'a>(value: &'a serde_json::Value, key: &str) -> Option<&'a serde_json::Value> {
    let object = value.as_object()?;
    if object.len() != 1 {
        return None;
    }
    object.get(key)
}

/// 保存済みの appSettings を解析する。マイグレーションは解析前に適用するが、
/// 退避用に返す raw はマイグレーション前の値にする（手で復旧できるように）。
pub(crate) fn parse_stored_settings(stored: Option<serde_json::Value>) -> ParsedSettings {
    let Some(raw) = stored else {
        return ParsedSettings::Missing;
    };

    // 旧設定の移行・補完より前に判定する（新規インストールの既定値に、以前の版からの更新用の補完を混ぜないため）
    if let Some(window_bounds) = window_bounds_only(&raw) {
        return ParsedSettings::Loaded(Box::new(AppSettingsData {
            global_settings: GlobalSettingsData {
                window_bounds,
                ..GlobalSettingsData::default()
            },
            ..AppSettingsData::default()
        }));
    }

    let mut migrated = raw.clone();
    migrate_area_remove_enabled(&mut migrated);
    migrate_auto_reload_settings(&mut migrated);

    match serde_json::from_value::<AppSettingsData>(migrated) {
        Ok(settings) => ParsedSettings::Loaded(Box::new(settings)),
        Err(e) => ParsedSettings::Invalid {
            raw: Box::new(raw),
            error: e.to_string(),
        },
    }
}

pub(crate) use crate::commands::time_util::utc_datetime_parts;

/// 退避ファイル名を生成する（純粋関数）。既存の退避ファイルを上書きしないよう
/// タイムスタンプ（UTC, YYYYMMDD-HHMMSS）を含める。
pub(crate) fn backup_file_name(unix_secs: u64) -> String {
    let (year, month, day, hour, minute, second) = utc_datetime_parts(unix_secs);
    format!("settings.json.{year:04}{month:02}{day:02}-{hour:02}{minute:02}{second:02}.bak")
}

/// 解析に失敗した元データを app_data_dir 配下へ退避する。
/// 退避に失敗しても起動は継続するため、失敗時は None を返しログに出す。
fn backup_invalid_settings(app: &AppHandle, raw: &serde_json::Value) -> Option<String> {
    let dir = match app.path().app_data_dir() {
        Ok(d) => d,
        Err(e) => {
            log::error!("failed to get the settings backup directory: {e}");
            return None;
        }
    };
    if let Err(e) = std::fs::create_dir_all(&dir) {
        log::error!("failed to create the settings backup directory: {e}");
        return None;
    }

    let path = dir.join(backup_file_name(unix_now_secs()));

    let content = match serde_json::to_string_pretty(raw) {
        Ok(c) => c,
        Err(e) => {
            log::error!("failed to serialize the backup data: {e}");
            return None;
        }
    };

    match std::fs::write(&path, content) {
        Ok(()) => Some(path.to_string_lossy().to_string()),
        Err(e) => {
            log::error!("failed to back up the settings: {e}");
            None
        }
    }
}

/// load_settings の戻り値。解析に失敗したときは既定値で起動しつつ、
/// loadFailed / backupPath でフロントへ通知する。
#[derive(Serialize)]
pub struct LoadSettingsResult {
    pub settings: AppSettingsData,
    #[serde(rename = "loadFailed")]
    pub load_failed: bool,
    #[serde(rename = "backupPath")]
    pub backup_path: Option<String>,
}

/// 起動時の復旧結果から load_settings の戻り値を決める（純粋関数）。
/// 復旧不能のときだけ「読み込み失敗」として返し、それ以外は従来処理へ進める（None）。
fn apply_recovery(recovery: Option<SettingsRecovery>) -> Option<LoadSettingsResult> {
    match recovery {
        Some(SettingsRecovery::Unrecoverable { backup_path }) => Some(LoadSettingsResult {
            settings: AppSettingsData::default(),
            load_failed: true,
            backup_path,
        }),
        Some(SettingsRecovery::Restored) => {
            log::warn!("restored the corrupted settings file from the previous generation");
            None
        }
        Some(SettingsRecovery::Healthy | SettingsRecovery::Unreadable) | None => None,
    }
}

#[tauri::command]
pub async fn load_settings(
    caller: tauri::Webview,
    app: AppHandle,
) -> Result<LoadSettingsResult, String> {
    crate::commands::require_main_caller(&caller)?;
    // 結果を取り出す前に判定する（取り出すと、画面の再読み込みで空の設定を正常として返してしまう）
    block_writes_if_unreadable(&app)?;
    let recovery = app
        .try_state::<SettingsRecoveryState>()
        .and_then(|state| state.0.lock().unwrap_or_else(|e| e.into_inner()).take());
    if let Some(result) = apply_recovery(recovery) {
        return Ok(result);
    }
    let store = app.store(SETTINGS_FILE).map_err(|e| e.to_string())?;
    let stored = store.get(APP_SETTINGS_KEY);

    match parse_stored_settings(stored) {
        ParsedSettings::Loaded(settings) => Ok(LoadSettingsResult {
            settings: *settings,
            load_failed: false,
            backup_path: None,
        }),
        ParsedSettings::Missing => Ok(LoadSettingsResult {
            settings: AppSettingsData::default(),
            load_failed: false,
            backup_path: None,
        }),
        ParsedSettings::Invalid { raw, error } => {
            log::error!("failed to load the settings: {error}");
            let backup_path = backup_invalid_settings(&app, &raw);
            Ok(LoadSettingsResult {
                settings: AppSettingsData::default(),
                load_failed: true,
                backup_path,
            })
        }
    }
}

#[tauri::command]
pub async fn save_settings(
    caller: tauri::Webview,
    app: AppHandle,
    settings: AppSettingsData,
) -> Result<(), String> {
    crate::commands::require_main_caller(&caller)?;
    let store = app.store(SETTINGS_FILE).map_err(|e| e.to_string())?;
    let value = serde_json::to_value(&settings).map_err(|e| e.to_string())?;
    // 保存に失敗しても、ストアは利用者の最新の設定のままにする（次に成功した保存で書かれる）
    change_and_save_store(
        &app,
        &store,
        || {
            store.set(APP_SETTINGS_KEY, value);
            Ok(())
        },
        |()| {},
        |e| e,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_bounds_default_values() {
        let wb = WindowBounds::default();
        assert_eq!(wb.x, 0.0);
        assert_eq!(wb.y, 0.0);
        assert_eq!(wb.width, 1400.0);
        assert_eq!(wb.height, 900.0);
    }

    #[test]
    fn global_settings_default_theme_is_system() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.theme, "system");
    }

    #[test]
    fn global_settings_default_column_scale_is_default() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.column_scale, "default");
    }

    #[test]
    fn 既定ではアプリuiの表示サイズは端末に合わせるが選ばれている() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.ui_scale, "auto");
    }

    #[test]
    fn 旧バージョンの設定jsonを読み込んでもアプリuiの表示サイズはautoになる() {
        let json = serde_json::json!({ "columnScale": "large" });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.ui_scale, "auto");
        assert_eq!(gs.column_scale, "large");
    }

    #[test]
    fn 選んだアプリuiの表示サイズは保存と読み込みの往復で保たれる() {
        let mut settings = AppSettingsData::default();
        settings.global_settings.ui_scale = "xLarge".to_string();
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(json["globalSettings"]["uiScale"], "xLarge");
        let restored: AppSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(restored.global_settings.ui_scale, "xLarge");
    }

    #[test]
    fn 初回起動時の言語設定は自動である() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.language, "auto");
    }

    #[test]
    fn 言語設定が保存されていない旧設定jsonを読み込んでも言語設定は自動になる() {
        let json = serde_json::json!({ "columnScale": "large" });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.language, "auto");
        assert_eq!(gs.column_scale, "large");
    }

    #[test]
    fn 言語設定を変更すると保存と読み込みの往復で引き継がれる() {
        let mut settings = AppSettingsData::default();
        settings.global_settings.language = "en".to_string();
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(json["globalSettings"]["language"], "en");
        let restored: AppSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(restored.global_settings.language, "en");
    }

    #[test]
    fn global_settings_default_popup_esc_close_enabled() {
        let gs = GlobalSettingsData::default();
        assert!(gs.popup_esc_close_enabled);
    }

    #[test]
    fn global_settings_default_image_popup_enabled() {
        let gs = GlobalSettingsData::default();
        assert!(gs.image_popup_enabled);
    }

    #[test]
    fn global_settings_default_video_popup_enabled() {
        let gs = GlobalSettingsData::default();
        assert!(gs.video_popup_enabled);
    }

    #[test]
    fn 設定の値がない状態で起動すると拡大表示はoffになる() {
        let json = serde_json::json!({ "columnScale": "large" });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(!gs.media_preview_enabled);
        assert!(!GlobalSettingsData::default().media_preview_enabled);
    }

    #[test]
    fn 拡大表示の最大サイズの既定値は大である() {
        assert_eq!(MediaPreviewMaxSize::default(), MediaPreviewMaxSize::Large);
        assert_eq!(
            GlobalSettingsData::default().media_preview_max_size,
            MediaPreviewMaxSize::Large
        );
    }

    #[test]
    fn 設定に最大サイズの値がない状態で起動すると大になる() {
        let json = serde_json::json!({ "mediaPreviewEnabled": true });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.media_preview_max_size, MediaPreviewMaxSize::Large);
    }

    #[test]
    fn 拡大表示の動画の音の設定の既定値はonで古い設定でもonになる() {
        assert!(GlobalSettingsData::default().media_preview_sound);

        let json = serde_json::json!({ "mediaPreviewEnabled": true });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(gs.media_preview_sound);
    }

    #[test]
    fn 拡大表示の動画の音の設定はキー名mediapreviewsoundで保存される() {
        let gs = GlobalSettingsData {
            media_preview_sound: false,
            ..GlobalSettingsData::default()
        };
        let json = serde_json::to_value(&gs).unwrap();
        assert_eq!(json["mediaPreviewSound"], serde_json::json!(false));

        let restored: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(!restored.media_preview_sound);
    }

    #[test]
    fn 非アクティブでも拡大表示する設定の既定値はoffで古い設定でもoffになる() {
        assert!(!GlobalSettingsData::default().media_preview_while_inactive);

        let json = serde_json::json!({ "mediaPreviewEnabled": true });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(!gs.media_preview_while_inactive);
    }

    #[test]
    fn 非アクティブでも拡大表示する設定はキー名mediapreviewwhileinactiveで保存される() {
        let gs = GlobalSettingsData {
            media_preview_while_inactive: true,
            ..GlobalSettingsData::default()
        };
        let json = serde_json::to_value(&gs).unwrap();
        assert_eq!(json["mediaPreviewWhileInactive"], serde_json::json!(true));

        let restored: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(restored.media_preview_while_inactive);
    }

    #[test]
    fn 最大サイズの小と中と大はそれぞれ4割と6割と8割になる() {
        assert_eq!(MediaPreviewMaxSize::Small.ratio(), 0.4);
        assert_eq!(MediaPreviewMaxSize::Medium.ratio(), 0.6);
        assert_eq!(MediaPreviewMaxSize::Large.ratio(), 0.8);
    }

    #[test]
    fn 最大サイズはsmallとmediumとlargeがそれぞれ対応する値になる() {
        for (text, expected) in [
            ("small", MediaPreviewMaxSize::Small),
            ("medium", MediaPreviewMaxSize::Medium),
            ("large", MediaPreviewMaxSize::Large),
        ] {
            let value = serde_json::json!(text);
            assert_eq!(MediaPreviewMaxSize::from_value(Some(&value)), expected);
        }
    }

    #[test]
    fn 最大サイズが空や未知の文字列や数値やnullやキーなしのときは大になる() {
        for value in [
            serde_json::json!(""),
            serde_json::json!("huge"),
            serde_json::json!("Small"),
            serde_json::json!(123),
            serde_json::json!(true),
            serde_json::json!([]),
            serde_json::Value::Null,
        ] {
            assert_eq!(
                MediaPreviewMaxSize::from_value(Some(&value)),
                MediaPreviewMaxSize::Large,
                "{value}"
            );
        }
        assert_eq!(
            MediaPreviewMaxSize::from_value(None),
            MediaPreviewMaxSize::Large
        );
    }

    #[test]
    fn 不正な最大サイズが保存されていても設定全体は読み込めて大になる() {
        for value in [
            serde_json::json!(""),
            serde_json::json!("huge"),
            serde_json::json!(123),
            serde_json::Value::Null,
        ] {
            let json = serde_json::json!({
                "mediaPreviewEnabled": true,
                "mediaPreviewMaxSize": value,
            });
            let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
            assert_eq!(gs.media_preview_max_size, MediaPreviewMaxSize::Large);
            assert!(gs.media_preview_enabled, "{value}");
        }
    }

    #[test]
    fn 選んだ最大サイズは保存と読み込みの往復で保たれる() {
        for (size, text) in [
            (MediaPreviewMaxSize::Small, "small"),
            (MediaPreviewMaxSize::Medium, "medium"),
            (MediaPreviewMaxSize::Large, "large"),
        ] {
            let mut settings = AppSettingsData::default();
            settings.global_settings.media_preview_max_size = size;
            let json = serde_json::to_value(&settings).unwrap();
            assert_eq!(json["globalSettings"]["mediaPreviewMaxSize"], text);
            let restored: AppSettingsData = serde_json::from_value(json).unwrap();
            assert_eq!(restored.global_settings.media_preview_max_size, size);
        }
    }

    #[test]
    fn 自動更新の動作の設定は古い設定でも既定値になる() {
        let json = serde_json::json!({ "mediaPreviewEnabled": true });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Jitter);
        assert!(!gs.auto_reload_skip_when_inactive);
        assert!(gs.auto_reload_skip_when_minimized);
        assert!(!gs.auto_reload_skip_hidden_columns);
    }

    /// 保存済みの設定（既定値の設定を JSON にしたもの）から、自動更新の動作の 4 キーのうち `remove` を取り除く。
    fn stored_settings_without(remove: &[&str]) -> serde_json::Value {
        let mut json = serde_json::to_value(AppSettingsData::default()).unwrap();
        let global = json["globalSettings"].as_object_mut().unwrap();
        for key in remove {
            global.remove(*key);
        }
        json
    }

    const AUTO_RELOAD_KEYS: [&str; 4] = [
        "autoReloadTiming",
        "autoReloadSkipWhenInactive",
        "autoReloadSkipWhenMinimized",
        "autoReloadSkipHiddenColumns",
    ];

    fn loaded_global(json: serde_json::Value) -> GlobalSettingsData {
        match parse_stored_settings(Some(json)) {
            ParsedSettings::Loaded(settings) => settings.global_settings,
            _ => panic!("Loaded になるはず"),
        }
    }

    #[test]
    fn 既存環境からのアップデートでは厳密で見送る条件がすべてオフになる() {
        let gs = loaded_global(stored_settings_without(&AUTO_RELOAD_KEYS));
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Strict);
        assert!(!gs.auto_reload_skip_when_inactive);
        assert!(!gs.auto_reload_skip_when_minimized);
        assert!(!gs.auto_reload_skip_hidden_columns);
    }

    #[test]
    fn 保存済みの新しい設定項目はアップデートの扱いで上書きされない() {
        // 揺らぎあり・最小化中は見送る・他はオフ（既定値と同じ）を明示的に保存した設定
        let gs = loaded_global(stored_settings_without(&[]));
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Jitter);
        assert!(gs.auto_reload_skip_when_minimized);

        // 一部のキーだけ保存されている設定は、無いキーだけが従来動作で補われる
        let gs = loaded_global(stored_settings_without(&[
            "autoReloadSkipWhenInactive",
            "autoReloadSkipWhenMinimized",
            "autoReloadSkipHiddenColumns",
        ]));
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Jitter);
        assert!(!gs.auto_reload_skip_when_inactive);
        assert!(!gs.auto_reload_skip_when_minimized);

        let mut json =
            stored_settings_without(&["autoReloadTiming", "autoReloadSkipHiddenColumns"]);
        json["globalSettings"]["autoReloadSkipWhenInactive"] = serde_json::json!(true);
        json["globalSettings"]["autoReloadSkipWhenMinimized"] = serde_json::json!(true);
        let gs = loaded_global(json);
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Strict);
        assert!(gs.auto_reload_skip_when_inactive);
        assert!(gs.auto_reload_skip_when_minimized);
        assert!(!gs.auto_reload_skip_hidden_columns);
    }

    #[test]
    fn 全体設定が無い保存済みの設定も既存環境として扱い従来動作で補う() {
        let mut json = serde_json::json!({ "accounts": [], "columns": [] });
        migrate_auto_reload_settings(&mut json);
        assert_eq!(json["globalSettings"]["autoReloadTiming"], "strict");
        for key in &AUTO_RELOAD_KEYS[1..] {
            assert_eq!(json["globalSettings"][*key], false, "{key}");
        }
    }

    #[test]
    fn 保存済みの設定が無い新規インストールでは揺らぎありで最小化時だけ見送る() {
        assert!(matches!(
            parse_stored_settings(None),
            ParsedSettings::Missing
        ));
        let gs = AppSettingsData::default().global_settings;
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Jitter);
        assert!(!gs.auto_reload_skip_when_inactive);
        assert!(gs.auto_reload_skip_when_minimized);
        assert!(!gs.auto_reload_skip_hidden_columns);
    }

    #[test]
    fn 自動更新のタイミングの保存値が不正でも読み込みは失敗せず揺らぎありになる() {
        for value in [
            serde_json::json!(""),
            serde_json::json!("fast"),
            serde_json::json!(123),
            serde_json::Value::Null,
            serde_json::json!([]),
        ] {
            let json = serde_json::json!({ "autoReloadTiming": value });
            let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
            assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Jitter, "{value}");
        }
        let json = serde_json::json!({ "autoReloadTiming": "strict" });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Strict);
    }

    #[test]
    fn 自動更新の動作の設定はキー名で保存される() {
        let json = serde_json::to_value(GlobalSettingsData::default()).unwrap();
        assert_eq!(json["autoReloadTiming"], "jitter");
        assert_eq!(json["autoReloadSkipWhenInactive"], false);
        assert_eq!(json["autoReloadSkipWhenMinimized"], true);
        assert_eq!(json["autoReloadSkipHiddenColumns"], false);
    }

    #[test]
    fn 保存済みの設定に回数が無いと4回になる() {
        let gs = loaded_global(stored_settings_without(&["autoReloadAccountMaxStarts"]));
        assert_eq!(gs.auto_reload_account_max_starts, 4);
    }

    #[test]
    fn 保存済みの設定の回数はキー名で保存され往復しても変わらない() {
        let mut json = stored_settings_without(&[]);
        json["globalSettings"]["autoReloadAccountMaxStarts"] = serde_json::json!(8);
        let gs = loaded_global(json);
        assert_eq!(gs.auto_reload_account_max_starts, 8);
        let saved = serde_json::to_value(&gs).unwrap();
        assert_eq!(saved["autoReloadAccountMaxStarts"], 8);
    }

    #[test]
    fn 範囲外や不正な回数は補正される() {
        let cases = [
            (serde_json::json!(0), 1),
            (serde_json::json!(13), 12),
            (serde_json::json!(-2), 1),
            (serde_json::json!(3.4), 3),
            (serde_json::json!(3.6), 4),
            (serde_json::json!(12.6), 12),
            (serde_json::json!("文字列"), 4),
            (serde_json::Value::Null, 4),
            (serde_json::json!(true), 4),
            (serde_json::json!([8]), 4),
            (serde_json::json!(1e30), 12),
        ];
        for (stored, expected) in cases {
            let mut json = stored_settings_without(&[]);
            json["globalSettings"]["autoReloadAccountMaxStarts"] = stored.clone();
            let gs = loaded_global(json);
            assert_eq!(gs.auto_reload_account_max_starts, expected, "{stored}");
        }
    }

    #[test]
    fn 回数が不正でも他の設定は保存されていた値のまま読み込まれる() {
        let mut json = stored_settings_without(&[]);
        let global = &mut json["globalSettings"];
        global["autoReloadAccountMaxStarts"] = serde_json::json!("文字列");
        global["theme"] = serde_json::json!("dark");
        global["defaultAutoReloadInterval"] = serde_json::json!(300);
        global["autoReloadTiming"] = serde_json::json!("strict");
        global["ngWords"] = serde_json::json!(["foo"]);
        let gs = loaded_global(json);
        assert_eq!(gs.auto_reload_account_max_starts, 4);
        assert_eq!(gs.theme, "dark");
        assert_eq!(gs.default_auto_reload_interval, 300);
        assert_eq!(gs.auto_reload_timing, AutoReloadTiming::Strict);
        assert_eq!(gs.ng_words, vec!["foo".to_string()]);
    }

    #[test]
    fn ポップアップの位置とサイズの既定値は従来どおりである() {
        assert_eq!(
            PopupWindowBoundsMode::default(),
            PopupWindowBoundsMode::Fixed
        );
        assert_eq!(
            GlobalSettingsData::default().popup_window_bounds_mode,
            PopupWindowBoundsMode::Fixed
        );
    }

    #[test]
    fn 保存された値が無いときピンはオンになる_設定をまだ保存していない() {
        assert!(AppSettingsData::default().global_settings.compose_keep_open);
    }

    #[test]
    fn 保存された値が無いときピンはオンになる_以前の版の設定にキーが無い() {
        let json = serde_json::json!({ "theme": "dark" });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(gs.compose_keep_open);
    }

    #[test]
    fn この設定項目を持たない既存の設定ファイルを読むと従来どおりになる() {
        let json = serde_json::json!({ "popupEscCloseEnabled": false });
        let gs: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(gs.popup_window_bounds_mode, PopupWindowBoundsMode::Fixed);
    }

    #[test]
    fn ポップアップの位置とサイズはfixedとrestoreがそれぞれ対応する値になる() {
        for (text, expected) in [
            ("fixed", PopupWindowBoundsMode::Fixed),
            ("restore", PopupWindowBoundsMode::Restore),
        ] {
            let value = serde_json::json!(text);
            assert_eq!(PopupWindowBoundsMode::from_value(Some(&value)), expected);
        }
    }

    #[test]
    fn ポップアップの位置とサイズが空や未知の文字列や数値やnullやキーなしのときは従来どおりになる()
    {
        for value in [
            serde_json::json!(""),
            serde_json::json!("unknown"),
            serde_json::json!("Restore"),
            serde_json::json!(123),
            serde_json::json!(true),
            serde_json::json!([]),
            serde_json::Value::Null,
        ] {
            assert_eq!(
                PopupWindowBoundsMode::from_value(Some(&value)),
                PopupWindowBoundsMode::Fixed,
                "{value}"
            );
        }
        assert_eq!(
            PopupWindowBoundsMode::from_value(None),
            PopupWindowBoundsMode::Fixed
        );
    }

    #[test]
    fn 未知の値が保存されている場合は他の設定項目が正常に読み込まれる() {
        for value in [
            serde_json::json!("unknown"),
            serde_json::json!(""),
            serde_json::json!(123),
            serde_json::Value::Null,
        ] {
            let json = serde_json::json!({
                "accounts": [{
                    "id": "acc1",
                    "label": "User 1",
                    "dataDirectory": "acc1",
                    "color": "#1d9bf0",
                    "createdAt": "2026-01-01T00:00:00Z",
                }],
                "columns": [],
                "globalSettings": {
                    "theme": "dark",
                    "popupEscCloseEnabled": false,
                    "mediaPreviewMaxSize": "small",
                    "popupWindowBoundsMode": value,
                },
            });
            let settings: AppSettingsData = serde_json::from_value(json).unwrap();
            let gs = &settings.global_settings;
            assert_eq!(
                gs.popup_window_bounds_mode,
                PopupWindowBoundsMode::Fixed,
                "{value}"
            );
            assert_eq!(gs.theme, "dark", "{value}");
            assert!(!gs.popup_esc_close_enabled, "{value}");
            assert_eq!(gs.media_preview_max_size, MediaPreviewMaxSize::Small);
            assert_eq!(settings.accounts.len(), 1, "{value}");
            assert_eq!(settings.accounts[0].id, "acc1");
        }
    }

    #[test]
    fn 選んだポップアップの位置とサイズは保存と読み込みの往復で保たれる() {
        for (mode, text) in [
            (PopupWindowBoundsMode::Fixed, "fixed"),
            (PopupWindowBoundsMode::Restore, "restore"),
        ] {
            let mut settings = AppSettingsData::default();
            settings.global_settings.popup_window_bounds_mode = mode;
            let json = serde_json::to_value(&settings).unwrap();
            assert_eq!(json["globalSettings"]["popupWindowBoundsMode"], text);
            let restored: AppSettingsData = serde_json::from_value(json).unwrap();
            assert_eq!(restored.global_settings.popup_window_bounds_mode, mode);
        }
    }

    #[test]
    fn global_settings_default_mobile_swipe_area() {
        let gs = GlobalSettingsData::default();
        assert!(gs.mobile_swipe_area_enabled);
        assert_eq!(gs.mobile_swipe_area_height, 28);
        assert_eq!(gs.mobile_swipe_area_opacity, 50);
    }

    #[test]
    fn global_settings_default_mobile_two_column_enabled() {
        let gs = GlobalSettingsData::default();
        assert!(gs.mobile_two_column_enabled);
    }

    /// mobileTwoColumnEnabled 追加前に保存された旧 GlobalSettings JSON を
    /// デシリアライズしてもエラーにならず、デフォルト値 true にフォールバックすることを確認する。
    #[test]
    fn mobile_two_column_enabledが無い旧設定はデフォルトでtrueになる() {
        let json = serde_json::json!({
            "theme": "dark",
            "customCSS": "",
            "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            "defaultAccountId": null,
        });
        let settings: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(settings.mobile_two_column_enabled);
    }

    #[test]
    fn global_settings_default_mobile_column_count() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.mobile_column_count, 2);
    }

    /// 列数を含まない既存の設定ファイルを読み込むと列数は2になる。
    #[test]
    fn mobile_column_countが無い旧設定はデフォルトで2になる() {
        let json = serde_json::json!({
            "theme": "dark",
            "customCSS": "",
            "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            "defaultAccountId": null,
            "mobileTwoColumnEnabled": true,
        });
        let settings: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(settings.mobile_column_count, 2);
    }

    #[test]
    fn global_settings_default_auto_reload_interval() {
        let gs = GlobalSettingsData::default();
        assert_eq!(gs.default_auto_reload_interval, 600);
    }

    #[test]
    fn app_settings_default_has_empty_collections() {
        let settings = AppSettingsData::default();
        assert!(settings.accounts.is_empty());
        assert!(settings.columns.is_empty());
    }

    /// TS 側（src/types/defaults.contract.test.ts）と同じ fixture を参照する契約テスト。
    /// デフォルト値を変更したら contracts/default-settings.json を再生成すること。
    /// fixture にはカラム設定の既定値契約用の `columnSettings` キーも同居しているため、
    /// AppSettingsData に対応する accounts / columns / globalSettings の3キーのみを比較する。
    #[test]
    fn default_settings_match_contract_fixture() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../contracts/default-settings.json")).unwrap();
        let expected = serde_json::json!({
            "accounts": fixture["accounts"],
            "columns": fixture["columns"],
            "globalSettings": fixture["globalSettings"],
        });
        let actual = serde_json::to_value(AppSettingsData::default()).unwrap();
        assert_eq!(actual, expected);
    }

    /// キーが全く無い空の全体設定 JSON（`{}`）を読み込んだ結果が、
    /// 新規インストール時の既定値（contracts/default-settings.json の globalSettings）と一致することを確認する。
    #[test]
    fn 空の全体設定を読み込むと新規インストール時の既定値と一致する() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../contracts/default-settings.json")).unwrap();
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        let actual = serde_json::to_value(&settings).unwrap();
        assert_eq!(actual, fixture["globalSettings"]);
    }

    /// defaultScrollPosRestoreEnabled が欠落した旧全体設定は、新規インストール時と同じ false になる
    /// （旧 serde 既定値 true から変更）。
    #[test]
    fn defaultscrollposrestoreenabledが無い旧全体設定はデフォルトでfalseになる() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!settings.default_scroll_pos_restore_enabled);
    }

    /// videoAutoPlayStopEnabled が欠落した旧全体設定は、新規インストール時と同じ true になる
    /// （旧 serde 既定値 false から変更）。
    #[test]
    fn videoautoplaystopenabledが無い旧全体設定はデフォルトでtrueになる() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(settings.video_auto_play_stop_enabled);
    }

    /// hideAdEnabled が欠落した旧全体設定は、新規インストール時と同じ true になる
    /// （旧 serde 既定値 false から変更）。
    #[test]
    fn hideadenabledが無い旧全体設定はデフォルトでtrueになる() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(settings.hide_ad_enabled);
    }

    /// ポスト内の Grok ボタンを非表示にする設定は、新規インストール時は OFF になる。
    #[test]
    fn hidegrokbuttonenabledの既定値はfalseである() {
        let gs = GlobalSettingsData::default();
        assert!(!gs.hide_grok_button_enabled);
    }

    /// hideGrokButtonEnabled が欠落した旧全体設定は OFF として読み込まれ、
    /// ほかの設定（広告非表示・動画の自動再生停止）は既定値のまま変わらない。
    #[test]
    fn hidegrokbuttonenabledが無い旧全体設定はfalseになりほかの設定は変わらない() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!settings.hide_grok_button_enabled);
        assert!(settings.hide_ad_enabled);
        assert!(settings.video_auto_play_stop_enabled);
    }

    /// ON にした Grok ボタン非表示設定は、保存（シリアライズ）と読み込みの往復で ON のまま保たれる。
    #[test]
    fn hidegrokbuttonenabledをtrueにすると保存と読み込みの往復で保たれる() {
        let settings = GlobalSettingsData {
            hide_grok_button_enabled: true,
            ..GlobalSettingsData::default()
        };

        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["hideGrokButtonEnabled"], serde_json::json!(true));

        let loaded: GlobalSettingsData = serde_json::from_value(saved).unwrap();
        assert!(loaded.hide_grok_button_enabled);
    }

    /// defaultAccountId 等これまで必須だったフィールドが欠落していても
    /// エラーにならず既定値（None）になることを確認する。
    #[test]
    fn defaultaccountidが無い旧全体設定はデフォルトでnoneになる() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(settings.default_account_id, None);
    }

    /// 設定ファイルにハードウェアデコードの項目が無いとき、ハードウェアデコードは有効になる。
    #[test]
    fn ハードウェアデコード設定の既定値は有効である() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(settings.hardware_video_decode_enabled);
    }

    #[test]
    fn ネイティブ描画の値が壊れていてもほかの設定は使われる() {
        let mut value = serde_json::to_value(AppSettingsData::default()).unwrap();
        value["globalSettings"]["theme"] = "dark".into();
        for broken in [
            serde_json::json!("true"),
            serde_json::json!(1),
            serde_json::json!(null),
        ] {
            value["globalSettings"]["linuxNativeWaylandEnabled"] = broken;
            let ParsedSettings::Loaded(settings) = parse_stored_settings(Some(value.clone()))
            else {
                panic!("設定全体が読めなくなった");
            };
            assert!(!settings.global_settings.linux_native_wayland_enabled);
            assert_eq!(settings.global_settings.theme, "dark");
        }
    }

    /// 設定ファイルに H.264 取得案内の拒否状態が無いとき、拒否していない状態になる。
    #[test]
    fn h264取得案内の拒否状態の既定値は拒否していない状態である() {
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!settings.h264_download_prompt_dismissed);
    }

    #[test]
    fn 休止の設定の初期の値はオフである() {
        assert!(!GlobalSettingsData::default().column_suspend_enabled);
        let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!settings.column_suspend_enabled);
    }

    #[test]
    fn 休止の設定はキー名columnsuspendenabledで保存され読み込める() {
        let settings = GlobalSettingsData {
            column_suspend_enabled: true,
            ..GlobalSettingsData::default()
        };

        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["columnSuspendEnabled"], serde_json::json!(true));

        let loaded: GlobalSettingsData = serde_json::from_value(saved).unwrap();
        assert!(loaded.column_suspend_enabled);
    }

    /// カラム設定の showCustomMenu が欠落しているとき、新規インストール時と同じ false（無効）になる。
    #[test]
    fn カラム設定のカスタムメニューのキーが無いときは無効になる() {
        let json = serde_json::json!({
            "autoReloadEnabled": true,
            "autoReloadInterval": 600,
            "customCSS": "",
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert!(!settings.show_custom_menu);
    }

    /// キーが全く無い空のカラム設定 JSON（`{}`）を読み込んだ結果が、
    /// 新規インストール時の既定値（contracts/default-settings.json の columnSettings、
    /// TS の DEFAULT_COLUMN_SETTINGS 相当）と一致することを確認する。
    #[test]
    fn 空のカラム設定を読み込むと新規インストール時の既定値と一致する() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../contracts/default-settings.json")).unwrap();
        let settings: ColumnSettings = serde_json::from_value(serde_json::json!({})).unwrap();
        let actual = serde_json::to_value(&settings).unwrap();
        assert_eq!(actual, fixture["columnSettings"]);
    }

    /// 新フィールド追加前に保存された旧カラム設定 JSON（desktopNotifyEnabled 欠落）を
    /// デシリアライズしてもエラーにならず、デフォルト値 false にフォールバックすることを確認する。
    #[test]
    fn 通知設定フィールドが無い旧カラム設定はデフォルトで通知しない() {
        let json = serde_json::json!({
            "autoReloadEnabled": true,
            "autoReloadInterval": 600,
            "areaRemoveEnabled": true,
            "customCSS": "",
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert!(!settings.desktop_notify_enabled);
    }

    /// 新しく追加したカラムでは戻るボタン設定（returnToLastReadEnabled）がOFFになっている。
    #[test]
    fn returntolastreadenabledの初期値はfalse() {
        assert!(!ColumnSettings::default().return_to_last_read_enabled);
    }

    /// returnToLastReadEnabled 追加前に保存された旧カラム設定 JSON（キー欠落）を
    /// デシリアライズしてもエラーにならず、デフォルト値 false にフォールバックすることを確認する。
    #[test]
    fn 設定値を持たない保存済みカラムを読み込むと戻るボタン設定はoffになる() {
        let json = serde_json::json!({
            "autoReloadEnabled": true,
            "autoReloadInterval": 600,
            "customCSS": "",
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert!(!settings.return_to_last_read_enabled);
    }

    /// returnToLastReadEnabled が true で保存されたカラム設定は、rename どおり true として読み込まれる。
    #[test]
    fn returntolastreadenabledがtrueの保存済みカラム設定はtrueとして読み込まれる() {
        let json = serde_json::json!({
            "returnToLastReadEnabled": true,
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert!(settings.return_to_last_read_enabled);
    }

    /// リポスト非表示ユーザーID追加前に保存された旧カラム設定 JSON（repostHiddenUserIds 欠落）を
    /// デシリアライズしてもエラーにならず、空配列にフォールバックすることを確認する。
    #[test]
    fn 旧バージョンのカラム設定はリポスト元ユーザーidが空として読み込まれる() {
        let json = serde_json::json!({
            "autoReloadEnabled": true,
            "autoReloadInterval": 600,
            "customCSS": "",
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert!(settings.repost_hidden_user_ids.is_empty());
    }

    /// 同上の全体設定版。repostHiddenUserIds が欠落した旧 GlobalSettings JSON は空配列になる。
    #[test]
    fn 旧バージョンの全体設定はリポスト元ユーザーidが空として読み込まれる() {
        let json = serde_json::json!({
            "theme": "dark",
            "customCSS": "",
            "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            "defaultAccountId": null,
        });
        let settings: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(settings.repost_hidden_user_ids.is_empty());
    }

    /// アカウント削除時のデータフォルダ削除リトライ機能追加前に保存された旧 GlobalSettings JSON
    /// （pendingDataDirectoryDeletions 欠落）をデシリアライズしてもエラーにならず、
    /// 空配列にフォールバックすることを確認する。
    #[test]
    fn 旧バージョンの全体設定は削除保留フォルダが空として読み込まれる() {
        let json = serde_json::json!({
            "theme": "dark",
            "customCSS": "",
            "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            "defaultAccountId": null,
        });
        let settings: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert!(settings.pending_data_directory_deletions.is_empty());
    }

    /// 削除保留フォルダは JSON のキー名 pendingDataDirectoryDeletions で読み書きでき、
    /// 保存→読み込み（アプリ再起動相当）を経ても内容が保持される。
    #[test]
    fn 削除保留フォルダはjsonのキー名pendingdatadirectorydeletionsで読み書きできてラウンドトリップする(
    ) {
        let json = serde_json::json!({
            "theme": "dark",
            "customCSS": "",
            "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
            "defaultAccountId": null,
            "pendingDataDirectoryDeletions": ["/data/accounts/account-a"],
        });
        let settings: GlobalSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(
            settings.pending_data_directory_deletions,
            vec!["/data/accounts/account-a".to_string()]
        );
        let value = serde_json::to_value(&settings).unwrap();
        assert_eq!(
            value["pendingDataDirectoryDeletions"],
            serde_json::json!(["/data/accounts/account-a"])
        );
        // 保存→読み込みで保持される（アプリ再起動を想定したラウンドトリップ）
        let restored: GlobalSettingsData = serde_json::from_value(value).unwrap();
        assert_eq!(
            restored.pending_data_directory_deletions,
            settings.pending_data_directory_deletions
        );
    }

    #[test]
    fn リポスト元ユーザーidはjsonのキー名reposthiddenuseridsで読み書きできる() {
        let json = serde_json::json!({
            "autoReloadEnabled": true,
            "autoReloadInterval": 600,
            "customCSS": "",
            "repostHiddenUserIds": ["alice", "Bob_1"],
        });
        let settings: ColumnSettings = serde_json::from_value(json).unwrap();
        assert_eq!(
            settings.repost_hidden_user_ids,
            vec!["alice".to_string(), "Bob_1".to_string()]
        );
        let value = serde_json::to_value(&settings).unwrap();
        assert_eq!(
            value["repostHiddenUserIds"],
            serde_json::json!(["alice", "Bob_1"])
        );
    }

    #[test]
    fn app_settings_default_roundtrips_through_json() {
        let settings = AppSettingsData::default();
        let json = serde_json::to_value(&settings).unwrap();
        let restored: AppSettingsData = serde_json::from_value(json).unwrap();
        assert_eq!(
            restored.global_settings.theme,
            settings.global_settings.theme
        );
        assert_eq!(
            restored.global_settings.column_scale,
            settings.global_settings.column_scale
        );
    }

    /// xUserId 追加前に保存された旧 account JSON をデシリアライズしてもエラーにならず、
    /// x_user_id が None にフォールバックすることを確認する。
    #[test]
    fn xuserid無しの既存jsonをデシリアライズできる() {
        let json = serde_json::json!({
            "id": "acc-1",
            "label": "テストアカウント",
            "dataDirectory": "/path/to/data",
            "color": "#1d9bf0",
            "createdAt": "2026-05-02T00:00:00Z",
        });
        let account: AccountData = serde_json::from_value(json).unwrap();
        assert_eq!(account.x_user_id, None);
    }

    #[test]
    fn xuserid有りのjsonをデシリアライズできる() {
        let json = serde_json::json!({
            "id": "acc-1",
            "label": "テストアカウント",
            "dataDirectory": "/path/to/data",
            "color": "#1d9bf0",
            "createdAt": "2026-05-02T00:00:00Z",
            "xUserId": "1234567890",
        });
        let account: AccountData = serde_json::from_value(json).unwrap();
        assert_eq!(account.x_user_id, Some("1234567890".to_string()));
    }

    /// トップレベル columns[].settings の旧 areaRemoveEnabled: false が、
    /// 新フィールド hideHeaderEnabled / hideTweetInputEnabled の両方に false として移行されることを確認する。
    #[test]
    fn 旧arearemoveenabledがfalseの場合両方の新フィールドがfalseに移行される() {
        let mut json = serde_json::json!({
            "columns": [
                {
                    "id": "col-1",
                    "settings": {
                        "areaRemoveEnabled": false,
                        "customCSS": "",
                    }
                }
            ]
        });

        migrate_area_remove_enabled(&mut json);

        let settings = &json["columns"][0]["settings"];
        assert_eq!(settings["hideHeaderEnabled"], serde_json::json!(false));
        assert_eq!(settings["hideTweetInputEnabled"], serde_json::json!(false));
    }

    /// areaRemoveEnabled: false と hideHeaderEnabled: true が両方存在する場合、
    /// マイグレーション後も hideHeaderEnabled は true のまま変わらない（新フィールド優先・冪等性）。
    #[test]
    fn 新フィールドが既に存在する場合は旧フィールドで上書きされない() {
        let mut json = serde_json::json!({
            "columns": [
                {
                    "id": "col-1",
                    "settings": {
                        "areaRemoveEnabled": false,
                        "hideHeaderEnabled": true,
                        "customCSS": "",
                    }
                }
            ]
        });

        migrate_area_remove_enabled(&mut json);

        let settings = &json["columns"][0]["settings"];
        assert_eq!(settings["hideHeaderEnabled"], serde_json::json!(true));
        // hideTweetInputEnabled は未設定だったので areaRemoveEnabled の値(false)が移行される。
        assert_eq!(settings["hideTweetInputEnabled"], serde_json::json!(false));
    }

    /// globalSettings.defaultAreaRemoveEnabled の値が defaultHideHeaderEnabled /
    /// defaultHideTweetInputEnabled の両方に伝播することを確認する。
    #[test]
    fn globalsettingsのdefaultarearemoveenabledが両方の新フィールドに移行される() {
        let mut json = serde_json::json!({
            "globalSettings": {
                "defaultAreaRemoveEnabled": false,
            }
        });

        migrate_area_remove_enabled(&mut json);

        let global = &json["globalSettings"];
        assert_eq!(global["defaultHideHeaderEnabled"], serde_json::json!(false));
        assert_eq!(
            global["defaultHideTweetInputEnabled"],
            serde_json::json!(false)
        );
    }

    /// globalSettings.presets[].columns[].settings の areaRemoveEnabled も
    /// トップレベル columns と同様に移行されることを確認する（見落としやすい箇所）。
    #[test]
    fn プリセット内カラム設定のarearemoveenabledも移行される() {
        let mut json = serde_json::json!({
            "globalSettings": {
                "presets": [
                    {
                        "id": "preset-1",
                        "name": "プリセット1",
                        "columns": [
                            {
                                "id": "col-1",
                                "settings": {
                                    "areaRemoveEnabled": false,
                                    "customCSS": "",
                                }
                            }
                        ]
                    }
                ]
            }
        });

        migrate_area_remove_enabled(&mut json);

        let settings = &json["globalSettings"]["presets"][0]["columns"][0]["settings"];
        assert_eq!(settings["hideHeaderEnabled"], serde_json::json!(false));
        assert_eq!(settings["hideTweetInputEnabled"], serde_json::json!(false));
    }

    /// contracts/default-settings.json（実際にアプリが保存する既定値と同じ形の JSON）は
    /// 正常に解析できる（false-positive でバックアップ・通知が発生しないことの回帰ガード）。
    #[test]
    fn contracts配下の既定設定jsonは正常に解析できる() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../contracts/default-settings.json")).unwrap();
        let result = parse_stored_settings(Some(fixture));
        assert!(matches!(result, ParsedSettings::Loaded(_)));
    }

    #[test]
    fn 解析できない設定は退避対象として返る() {
        let json = serde_json::json!({
            "accounts": "壊れた値",
            "columns": [],
            "globalSettings": {},
        });
        let result = parse_stored_settings(Some(json));
        assert!(matches!(result, ParsedSettings::Invalid { .. }));
    }

    #[test]
    fn ウィンドウ位置だけの設定ではない不完全な設定のとき従来どおり読み込み失敗になる() {
        let bounds = serde_json::json!({ "x": 1.0, "y": 2.0, "width": 800.0, "height": 600.0 });
        let cases = [
            ("空オブジェクト", serde_json::json!({})),
            (
                "globalSettingsが空",
                serde_json::json!({ "globalSettings": {} }),
            ),
            (
                "heightが無い",
                serde_json::json!({ "globalSettings": { "windowBounds": { "x": 1.0, "y": 2.0, "width": 800.0 } } }),
            ),
            (
                "xが文字列",
                serde_json::json!({ "globalSettings": { "windowBounds": { "x": "1", "y": 2.0, "width": 800.0, "height": 600.0 } } }),
            ),
            (
                "windowBoundsに余分なキーがある",
                serde_json::json!({ "globalSettings": { "windowBounds": { "x": 1.0, "y": 2.0, "width": 800.0, "height": 600.0, "extra": 1 } } }),
            ),
            (
                "globalSettingsにthemeも残っている",
                serde_json::json!({ "globalSettings": { "theme": "dark", "windowBounds": bounds } }),
            ),
            (
                "accountsはあるがcolumnsが無い",
                serde_json::json!({ "accounts": [], "globalSettings": { "windowBounds": bounds } }),
            ),
            ("null", serde_json::Value::Null),
        ];

        for (name, json) in cases {
            match parse_stored_settings(Some(json.clone())) {
                ParsedSettings::Invalid { raw, .. } => {
                    assert_eq!(*raw, json, "{name}: rawが元の値と一致しない");
                }
                ParsedSettings::Loaded(_) => panic!("{name}: Loaded になった"),
                ParsedSettings::Missing => panic!("{name}: Missing になった"),
            }
        }
    }

    #[test]
    fn 正しい設定は読み込まれる() {
        let json = serde_json::to_value(AppSettingsData::default()).unwrap();
        let result = parse_stored_settings(Some(json));
        match result {
            ParsedSettings::Loaded(settings) => {
                assert_eq!(settings.global_settings.theme, "system");
            }
            _ => panic!("Loaded になるはず"),
        }
    }

    #[test]
    fn 保存済み設定が無いときは未保存として扱う() {
        let result = parse_stored_settings(None);
        assert!(matches!(result, ParsedSettings::Missing));
    }

    /// GlobalSettingsData のうち #[serde(default)] が付いていないフィールド
    /// (theme, customCSS, windowBounds, defaultAccountId) だけを含む JSON でも解析できる。
    #[test]
    fn 必須項目だけの設定でも解析できる() {
        let json = serde_json::json!({
            "accounts": [],
            "columns": [],
            "globalSettings": {
                "theme": "dark",
                "customCSS": "",
                "windowBounds": { "x": 0.0, "y": 0.0, "width": 1400.0, "height": 900.0 },
                "defaultAccountId": null,
            },
        });
        let result = parse_stored_settings(Some(json));
        assert!(matches!(result, ParsedSettings::Loaded(_)));
    }

    /// 退避されるのはマイグレーション前の元の値であること（手で復旧できるようにするため）。
    /// areaRemoveEnabled のような旧フィールドがそのまま残り、移行後の hideHeaderEnabled は
    /// 追加されていないことを確認する。
    #[test]
    fn 退避されるrawはマイグレーション前の値のまま() {
        let json = serde_json::json!({
            "accounts": "壊れた値",
            "columns": [
                {
                    "id": "col-1",
                    "settings": {
                        "areaRemoveEnabled": true,
                        "customCSS": "",
                    }
                }
            ],
            "globalSettings": {},
        });
        let result = parse_stored_settings(Some(json));
        match result {
            ParsedSettings::Invalid { raw, .. } => {
                let settings = &raw["columns"][0]["settings"];
                assert_eq!(settings["areaRemoveEnabled"], serde_json::json!(true));
                assert!(settings.get("hideHeaderEnabled").is_none());
            }
            _ => panic!("Invalid になるはず"),
        }
    }

    #[test]
    fn 退避ファイル名はタイムスタンプを含む() {
        assert_eq!(backup_file_name(0), "settings.json.19700101-000000.bak");
        assert_eq!(
            backup_file_name(1_700_000_000),
            "settings.json.20231114-221320.bak"
        );
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        /// フィールドが「存在しない」「存在してtrue」「存在してfalse」の3状態を表現する。
        fn maybe_bool() -> impl Strategy<Value = Option<bool>> {
            prop_oneof![Just(None), any::<bool>().prop_map(Some)]
        }

        /// Option<bool> を settings オブジェクトへ、Some(b) なら該当キーを b で追加し、
        /// None ならキー自体を追加しない、という形で組み立てるヘルパー。
        fn insert_if_some(
            obj: &mut serde_json::Map<String, serde_json::Value>,
            key: &str,
            v: Option<bool>,
        ) {
            if let Some(b) = v {
                obj.insert(key.to_string(), serde_json::json!(b));
            }
        }

        /// 任意個数(0〜3件)の column の settings に areaRemoveEnabled: old のみを設定した
        /// (hideHeaderEnabled / hideTweetInputEnabled は未設定の) JSON を組み立てる。
        fn build_columns_with_old_only(old: bool, count: usize) -> serde_json::Value {
            let columns: Vec<serde_json::Value> = (0..count)
                .map(|i| {
                    serde_json::json!({
                        "id": format!("col-{i}"),
                        "settings": {
                            "areaRemoveEnabled": old,
                            "customCSS": "",
                        }
                    })
                })
                .collect();
            serde_json::json!({ "columns": columns })
        }

        /// 任意の bool 値の組み合わせ(areaRemoveEnabled の値、hideHeaderEnabled /
        /// hideTweetInputEnabled が既に存在するかどうかとその値)を持つ、単一 column の
        /// settings JSON を組み立てる。
        fn build_column_settings(
            area_remove_enabled: Option<bool>,
            hide_header_enabled: Option<bool>,
            hide_tweet_input_enabled: Option<bool>,
        ) -> serde_json::Value {
            let mut obj = serde_json::Map::new();
            obj.insert("customCSS".to_string(), serde_json::json!(""));
            insert_if_some(&mut obj, "areaRemoveEnabled", area_remove_enabled);
            insert_if_some(&mut obj, "hideHeaderEnabled", hide_header_enabled);
            insert_if_some(&mut obj, "hideTweetInputEnabled", hide_tweet_input_enabled);
            serde_json::json!({
                "columns": [
                    { "id": "col-1", "settings": serde_json::Value::Object(obj) }
                ]
            })
        }

        proptest! {
            /// 性質1: 新フィールドが元々存在しない場合、areaRemoveEnabled(old) の値が
            /// すべての column の hideHeaderEnabled / hideTweetInputEnabled 両方に伝播する。
            #[test]
            fn 新フィールド未設定なら旧フィールドの値が全columnの新フィールドへ伝播する(
                old in any::<bool>(),
                count in 0usize..=3,
            ) {
                let mut json = build_columns_with_old_only(old, count);

                migrate_area_remove_enabled(&mut json);

                let columns = json["columns"].as_array().unwrap();
                prop_assert_eq!(columns.len(), count);
                for column in columns {
                    let settings = &column["settings"];
                    prop_assert_eq!(&settings["hideHeaderEnabled"], &serde_json::json!(old));
                    prop_assert_eq!(&settings["hideTweetInputEnabled"], &serde_json::json!(old));
                }
            }

            /// 性質2: migrate_area_remove_enabled は冪等である。
            /// areaRemoveEnabled / hideHeaderEnabled / hideTweetInputEnabled の
            /// 存在有無・値の任意の組み合わせに対し、1回適用した結果と
            /// さらにもう1回適用した結果が完全に一致する。
            #[test]
            fn マイグレーションは2回適用しても1回適用と同じ結果になる(
                area_remove_enabled in maybe_bool(),
                hide_header_enabled in maybe_bool(),
                hide_tweet_input_enabled in maybe_bool(),
            ) {
                let mut json = build_column_settings(
                    area_remove_enabled,
                    hide_header_enabled,
                    hide_tweet_input_enabled,
                );

                migrate_area_remove_enabled(&mut json);
                let once = json.clone();

                migrate_area_remove_enabled(&mut json);
                let twice = json;

                prop_assert_eq!(once, twice);
            }
        }
    }

    #[test]
    fn 復旧不能のときは読み込み失敗と退避先を返す() {
        let result = apply_recovery(Some(SettingsRecovery::Unrecoverable {
            backup_path: Some("/data/settings.json.bak".to_string()),
        }))
        .expect("復旧不能なら結果を返す");

        assert!(result.load_failed);
        assert_eq!(
            result.backup_path.as_deref(),
            Some("/data/settings.json.bak")
        );
    }

    #[test]
    fn 退避に失敗した復旧不能でも読み込み失敗として返す() {
        let result = apply_recovery(Some(SettingsRecovery::Unrecoverable { backup_path: None }))
            .expect("復旧不能なら結果を返す");

        assert!(result.load_failed);
        assert_eq!(result.backup_path, None);
    }

    #[test]
    fn 設定ファイルを読み取れなかったときは結果を取り出す前にエラーを返す() {
        let code = include_str!("settings.rs");
        let body = &code[code.find("pub async fn load_settings(").unwrap()..];
        let block = body
            .find("block_writes_if_unreadable(&app)?")
            .expect("読み取れなかったときの判定がない");
        assert!(block < body.find(".take()").unwrap());
    }

    #[test]
    fn 正常_復元済み_復旧結果なしのときは従来処理へ進む() {
        assert!(apply_recovery(Some(SettingsRecovery::Healthy)).is_none());
        assert!(apply_recovery(Some(SettingsRecovery::Restored)).is_none());
        assert!(apply_recovery(None).is_none());
    }

    fn settings_json_with_interval(value: &serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "accounts": [],
            "columns": [],
            "globalSettings": { "defaultAutoReloadInterval": value },
        })
    }

    #[test]
    fn 自動更新の間隔が小数や範囲外でも設定全体は読み込めて補正される() {
        for (value, expected) in [
            (serde_json::json!(60.5), 61),
            (serde_json::json!(4.4), 10),
            (serde_json::json!(-5), 600),
            (serde_json::json!(1e12), 3600),
            (serde_json::json!(null), 600),
            (serde_json::json!(120), 120),
        ] {
            let settings: AppSettingsData =
                serde_json::from_value(settings_json_with_interval(&value))
                    .unwrap_or_else(|e| panic!("{value}: {e}"));
            assert_eq!(
                settings.global_settings.default_auto_reload_interval, expected,
                "{value}"
            );
        }
    }

    #[test]
    fn カラムの自動更新の間隔が小数や範囲外でも補正される() {
        for (value, expected) in [
            (serde_json::json!(60.5), 61),
            (serde_json::json!(-5), 600),
            (serde_json::json!(null), 600),
        ] {
            let settings: ColumnSettings =
                serde_json::from_value(serde_json::json!({ "autoReloadInterval": value }))
                    .unwrap_or_else(|e| panic!("{value}: {e}"));
            assert_eq!(settings.auto_reload_interval, expected, "{value}");
        }
    }

    // 範囲を検証していなかった版では範囲外の整数も保存でき、0 は「更新しない」として動いていた。
    // 読み込みで最小値に変えると、更新したとたんに全カラムが 10 秒間隔で動き出す。
    #[test]
    fn 以前の版で保存できた範囲外の整数の間隔は読み込みで変えない() {
        for value in [0, 5, 7200] {
            let settings: ColumnSettings =
                serde_json::from_value(serde_json::json!({ "autoReloadInterval": value })).unwrap();
            assert_eq!(settings.auto_reload_interval, value);
        }
    }

    #[test]
    fn モバイルの数値の設定が小数や範囲外でも補正される() {
        let read = |value: serde_json::Value| -> (u32, u8, u8) {
            let settings: GlobalSettingsData = serde_json::from_value(serde_json::json!({
                "mobileSwipeAreaHeight": value,
                "mobileSwipeAreaOpacity": value,
                "mobileColumnCount": value,
            }))
            .unwrap_or_else(|e| panic!("{value}: {e}"));
            (
                settings.mobile_swipe_area_height,
                settings.mobile_swipe_area_opacity,
                settings.mobile_column_count,
            )
        };
        assert_eq!(read(serde_json::json!(20.5)), (21, 21, 6));
        assert_eq!(read(serde_json::json!(2.9)), (16, 3, 2));
        assert_eq!(read(serde_json::json!(-1)), (16, 0, 2));
        assert_eq!(read(serde_json::json!(1000.5)), (56, 100, 6));
        assert_eq!(read(serde_json::json!(null)), (28, 50, 2));
    }

    #[test]
    fn 自動更新の間隔が文字列なら設定の解析に失敗する() {
        let value = settings_json_with_interval(&serde_json::json!("600"));
        assert!(serde_json::from_value::<AppSettingsData>(value).is_err());
    }
}
