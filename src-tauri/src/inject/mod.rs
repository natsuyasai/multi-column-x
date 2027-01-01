// src-tauri/src/inject/mod.rs

use std::borrow::Cow;

use crate::ipc_constants::globals;

/// 文字列値を JS の文字列リテラルとして埋め込むための JSON エンコード。
/// `{:?}`（Rust の Debug 書式）は JS 文字列リテラルとのエスケープ規則の互換性が
/// 保証されないため使わない。エンコードに失敗した場合は空文字列にフォールバックする。
fn js_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

pub struct InitScriptParams<'a> {
    pub is_mobile: bool,
    pub hide_header_enabled: bool,
    pub hide_tweet_input_enabled: bool,
    pub show_custom_menu: bool,
    pub scroll_pos_restore_enabled: bool,
    pub video_auto_play_stop_enabled: bool,
    pub small_image_enabled: bool,
    pub small_image_width: &'a str,
    pub blur_image_enabled: bool,
    pub blur_image_amount: &'a str,
    pub hide_ad_enabled: bool,
    pub hide_grok_button_enabled: bool,
    pub api_rate_limit_monitor_enabled: bool,
    /// Linux のときだけ true（WebKitGTK で ASCII が絵文字フォントで描かれるのを防ぐ）。
    pub emoji_font_fix_enabled: bool,
    /// Linux のときだけ true（読み込み中の仮表示の光る帯が、待機中も CPU を使い続けるのを防ぐ）。
    pub skeleton_shimmer_stop_enabled: bool,
    pub image_popup_enabled: bool,
    pub video_popup_enabled: bool,
    pub media_preview_enabled: bool,
    pub custom_css: &'a str,
    pub visible_links: &'a [String],
    pub ng_words: &'a [String],
    pub global_ng_words: &'a [String],
    pub repost_hidden_user_ids: &'a [String],
    pub global_repost_hidden_user_ids: &'a [String],
    pub whitelist_enabled: bool,
    pub whitelist_words: &'a [String],
    pub compose_only_enabled: bool,
    pub minimal_injection: bool,
    pub return_to_last_read_included: bool,
    pub return_to_last_read_enabled: bool,
    pub mobile_swipe_area_offset: u32,
    /// inject の自前 UI の表示言語（"ja" | "en"）。`window.__mcxLang` として埋め込む。
    pub language: &'a str,
}

// document.body の childList+subtree 監視を共有する単一 MutationObserver ハブ。
// 他のどのスクリプトよりも先に連結し、後続スクリプトが window.__mcxDomObserver を
// 参照できるようにする（詳細は dom_observer.ts のコメント参照）。
const DOM_OBSERVER_HUB: &str = include_str!("dom_observer.js");

// inject の自前 UI 文言を ja/en で切り替える共有ハブ（window.__mcxI18n）。
// DOM_OBSERVER_HUB の直後・他のどのスクリプトよりも前に連結する。
// 初期言語は直前に出力する window.__mcxLang から読む。
const I18N_HUB: &str = include_str!("i18n.js");

// X の要素（投稿・セル・タブ・ナビの枝など）を新旧 DOM の両方で特定する共有ハブ（window.__mcxXDom）。
// I18N_HUB の直後・他のどのスクリプトよりも前に連結する（カラム・ポップアップの両方）。
// minimal_injection（外部サイトのカラム）には含めない。
const X_DOM_HUB: &str = include_str!("x_dom.js");

/// 表示言語を `window.__mcxLang = "ja";` として埋め込む断片を返す。
fn language_script(language: &str) -> String {
    format!("window.{} = {};", globals::MCX_LANG, js_string(language))
}

/// カスタムCSSが空でなければ `applyCustomCSS` 呼び出し断片を返す。
/// 空なら何も注入しない（`None`）。
fn custom_css_call(custom_css: &str) -> Option<String> {
    if custom_css.is_empty() {
        None
    } else {
        Some(format!(
            "\nwindow.{}.applyCustomCSS({});",
            globals::MULTI_COLUMN_X,
            js_string(custom_css)
        ))
    }
}

/// 文字列配列を JS の配列リテラルとして埋め込むための JSON エンコード。
/// エンコードに失敗した場合は空配列にフォールバックする。
fn json_array(values: &[String]) -> String {
    serde_json::to_string(values).unwrap_or_else(|_| "[]".to_string())
}

/// カラム設定（`window.__multiColumnXConfig`）を組み立てる。
/// キーの順序・区切り・空白は既存の出力と完全に同一にすること。
fn config_script(params: &InitScriptParams) -> String {
    let effective_show_custom_menu = params.hide_header_enabled && params.show_custom_menu;
    let entries: [(&str, String); 23] = [
        ("hideHeaderEnabled", params.hide_header_enabled.to_string()),
        (
            "hideTweetInputEnabled",
            params.hide_tweet_input_enabled.to_string(),
        ),
        ("showCustomMenu", effective_show_custom_menu.to_string()),
        ("visibleLinks", json_array(params.visible_links)),
        ("smallImageEnabled", params.small_image_enabled.to_string()),
        ("smallImageWidth", js_string(params.small_image_width)),
        ("blurImageEnabled", params.blur_image_enabled.to_string()),
        ("blurImageAmount", js_string(params.blur_image_amount)),
        ("hideAdEnabled", params.hide_ad_enabled.to_string()),
        (
            "apiRateLimitMonitorEnabled",
            params.api_rate_limit_monitor_enabled.to_string(),
        ),
        ("imagePopupEnabled", params.image_popup_enabled.to_string()),
        ("videoPopupEnabled", params.video_popup_enabled.to_string()),
        ("ngWords", json_array(params.ng_words)),
        ("globalNgWords", json_array(params.global_ng_words)),
        (
            "repostHiddenUserIds",
            json_array(params.repost_hidden_user_ids),
        ),
        (
            "globalRepostHiddenUserIds",
            json_array(params.global_repost_hidden_user_ids),
        ),
        ("whitelistEnabled", params.whitelist_enabled.to_string()),
        ("whitelistWords", json_array(params.whitelist_words)),
        (
            "returnToLastReadEnabled",
            params.return_to_last_read_enabled.to_string(),
        ),
        (
            "scrollPosRestoreEnabled",
            params.scroll_pos_restore_enabled.to_string(),
        ),
        (
            "mobileSwipeAreaOffset",
            params.mobile_swipe_area_offset.to_string(),
        ),
        (
            "hideGrokButtonEnabled",
            params.hide_grok_button_enabled.to_string(),
        ),
        (
            "mediaPreviewEnabled",
            params.media_preview_enabled.to_string(),
        ),
    ];
    let mut body = entries
        .iter()
        .map(|(k, v)| format!("{k}: {v}"))
        .collect::<Vec<_>>()
        .join(", ");
    // Android（mobile）のときだけ、メディアのポップアップを複数カラム表示中に限る目印を足す。
    // デスクトップの出力は一切変えない。
    if params.is_mobile {
        body.push_str(", mediaPopupRequiresMultiColumn: true");
    }
    format!(
        "window.{} = {{ {} }};",
        globals::MULTI_COLUMN_X_CONFIG,
        body
    )
}

/// `cond` が true のときだけ `script` を返し、false なら空文字列を返す。
/// `include_str!` はコンパイル時に静的文字列を埋め込むだけのマクロなので、
/// 呼び出し側で `include_if(cond, include_str!("..."))` のように渡す。
fn include_if(cond: bool, script: &'static str) -> &'static str {
    if cond {
        script
    } else {
        ""
    }
}

/// `cond` が true のとき `"\n"` + `script` を返し、false なら空文字列を返す。
/// 前後のスクリプトと改行で区切って連結する断片に使う。
fn newline_prefixed_if(cond: bool, script: &str) -> String {
    if cond {
        format!("\n{script}")
    } else {
        String::new()
    }
}

// 連結順どおりに並べたスクリプト片。tab_selector の直後に続く
// header/auto_reload/return_to_last_read/video_control/mediaviewer_autoplay の5つは
// 自身の先頭に "\n" を含む（無効時は空文字列）。それ以降は区切りなしで連結する。
// 既存テストが連結順（例: return_to_last_read は auto_reload より後ろ）を
// 検証しているため、並び順を変えないこと。
fn script_parts(params: &InitScriptParams) -> Vec<Cow<'static, str>> {
    let tab_selector = include_str!("tab_selector.js");
    let header_customizer = include_str!("header_customizer.js");
    let auto_reload = include_str!("auto_reload.js");
    let custom_css_js = include_str!("custom_css.js");
    let small_image = include_str!("small_image.js");
    let blur_image = include_str!("blur_image.js");
    let hide_ad = include_str!("hide_ad.js");
    let hide_grok_button = include_str!("hide_grok_button.js");
    let ng_word = include_str!("ng_word.js");
    // mobile でも注入する（Android の複数カラム表示中のポップアップ用。有効判定は config の
    // mediaPopupRequiresMultiColumn とブリッジ・複数カラム表示フラグで JS 側が行う）。
    let image_popup = include_str!("image_popup.js");
    // 表示サイズは x.com 自身の設定 (IndexedDB device:rweb:settings.scale) で管理するため
    // CSS zoom inject は使用しない
    let context_menu = include_if(!params.is_mobile, include_str!("context_menu.js"));
    let scroll_event = include_if(!params.is_mobile, include_str!("scroll_event.js"));
    let keyboard_shortcut = include_if(!params.is_mobile, include_str!("keyboard_shortcut.js"));
    let video_control = include_str!("video_control.js");
    let sidebar_hide = include_str!("sidebar_hide.js");
    let mobile_area_hide = include_if(params.is_mobile, include_str!("mobile_area_hide.js"));
    let notification_header_hide = include_str!("notification_header_hide.js");
    let compose_only = compose_column_script(params.compose_only_enabled, params.is_mobile);
    let video_long_press_menu = include_str!("video_long_press_menu.js");
    // 拡大表示。PC はホバー、Android は長押しで、どちらで動くかはエントリが目印を見て決める
    let media_preview = include_if(
        params.media_preview_enabled,
        include_str!("media_preview.js"),
    );
    let api_rate_limit_monitor = include_str!("api_rate_limit_monitor.js");

    let header_part = newline_prefixed_if(
        params.hide_header_enabled || params.hide_tweet_input_enabled,
        header_customizer,
    );
    let auto_reload_part = newline_prefixed_if(true, auto_reload);
    let return_to_last_read_part = newline_prefixed_if(
        params.return_to_last_read_included,
        include_str!("return_to_last_read.js"),
    );
    let video_control_part =
        newline_prefixed_if(params.video_auto_play_stop_enabled, video_control);
    let mediaviewer_autoplay_part =
        newline_prefixed_if(params.is_mobile, include_str!("mediaviewer_autoplay.js"));

    vec![
        Cow::Borrowed(tab_selector),
        Cow::Owned(header_part),
        Cow::Owned(auto_reload_part),
        Cow::Owned(return_to_last_read_part),
        Cow::Owned(video_control_part),
        Cow::Owned(mediaviewer_autoplay_part),
        Cow::Borrowed(small_image),
        Cow::Borrowed(blur_image),
        Cow::Borrowed(hide_ad),
        Cow::Borrowed(hide_grok_button),
        Cow::Borrowed(ng_word),
        Cow::Borrowed(custom_css_js),
        Cow::Borrowed(image_popup),
        Cow::Borrowed(context_menu),
        Cow::Borrowed(scroll_event),
        Cow::Borrowed(keyboard_shortcut),
        Cow::Borrowed(sidebar_hide),
        Cow::Borrowed(mobile_area_hide),
        Cow::Borrowed(safe_area_reset_script(params.is_mobile)),
        Cow::Borrowed(notification_header_hide),
        compose_only,
        Cow::Borrowed(video_long_press_menu),
        Cow::Borrowed(media_preview),
        Cow::Borrowed(api_rate_limit_monitor),
        Cow::Borrowed(emoji_font_fix_script(params.emoji_font_fix_enabled)),
        Cow::Borrowed(include_if(
            params.skeleton_shimmer_stop_enabled,
            SKELETON_SHIMMER_STOP,
        )),
    ]
}

/// 投稿カラムで投稿欄だけを表示するスクリプト。Android は従来の compose_only のまま、
/// PC は共有ハブ（compose_dom）と投稿ウィンドウと共通のスポットライトを使う。
fn compose_column_script(enabled: bool, is_mobile: bool) -> Cow<'static, str> {
    if !enabled {
        return Cow::Borrowed("");
    }
    if is_mobile {
        return Cow::Borrowed(include_str!("compose_only.js"));
    }
    Cow::Owned(format!(
        "\n;window.{}=\"column\";\n{}\n{}",
        globals::MCX_COMPOSE_MODE,
        include_str!("compose_dom.js"),
        include_str!("compose_spotlight.js")
    ))
}

/// Android で、X が画面端の余白（ステータスバーなど）の分だけ空ける空白を打ち消すスクリプト。
/// カラムは画面端に無く、ポップアップの画面全体も余白の内側にあるため、どちらにも要らない。
pub fn safe_area_reset_script(enabled: bool) -> &'static str {
    include_if(enabled, include_str!("safe_area_reset.js"))
}

/// Linux（WebKitGTK）で X のページの ASCII（数字・#・スペース）が Noto Color Emoji で描かれ、
/// 字送りが広がるのを防ぐスクリプト。`enabled` が false なら空文字列。
pub fn emoji_font_fix_script(enabled: bool) -> &'static str {
    include_if(enabled, include_str!("emoji_font_fix.js"))
}

/// 表示中のページが X のものかの判定（JS の式）。起動スクリプトはページを移るたびに動くため、実行時に見る。
/// `isXHostname`（popup_toolbar.ts）・`is_x_hostname`（commands/webview/popup.rs）と同じホストを対象にする。
const IS_X_PAGE: &str =
    r#"location.protocol==="https:"&&/^(?:.+\.)?(?:x|twitter)\.com$/.test(location.hostname)"#;

/// Linux で、X の読み込み中の仮表示に流れる光の帯を消すスクリプト。
const SKELETON_SHIMMER_STOP: &str = include_str!("skeleton_shimmer_stop.js");

/// ポップアップと投稿ウィンドウの起動スクリプトに足す、光の帯を消す断片。`enabled` が false なら空文字列。
/// リンクのポップアップは外部サイトも開くため、X のページでだけ動かす（カラムは `only_on_x_pages` が判定する）。
pub fn popup_skeleton_shimmer_stop_script(enabled: bool) -> String {
    if !enabled {
        return String::new();
    }
    format!("\n;if({IS_X_PAGE}){{\n{SKELETON_SHIMMER_STOP}\n}}")
}

/// X 以外のページで動かす最小限のスクリプト（カスタム CSS だけ）。
///
/// - 設定の変更は `window.__multiColumnXConfig` があるページへ NG ワードを書き込む（`applyNgWords`）。
///   ページが同名の変数を用意して受け取れないよう、未定義のまま固定する。
/// - 更新の操作は `triggerReload` を呼ぶため、手動の更新で先頭へ戻すだけの関数を置く。
fn minimal_script(custom_css: &str) -> String {
    format!(
        "Object.defineProperty(window,\"{config}\",{{value:undefined}});\n{css}\n\
         window.{api}.triggerReload=function(toTop){{if(toTop)window.scrollTo(0,0);}};{call}",
        config = globals::MULTI_COLUMN_X_CONFIG,
        api = globals::MULTI_COLUMN_X,
        css = include_str!("custom_css.js"),
        call = custom_css_call(custom_css).unwrap_or_default(),
    )
}

/// `x_script` を X のページでだけ動かし、それ以外のページでは最小限のスクリプトに替える。
///
/// カラムは「カスタム URL」やリンクの移動で外部サイトも表示する。NG ワードなどの設定を
/// そのページのスクリプトから読ませないため、判定を先頭に置く。
/// ブロックではなく関数で包むのは、連結した各スクリプトの同名のトップレベル宣言を許すため。
fn only_on_x_pages(x_script: &str, custom_css: &str) -> String {
    format!(
        "(function(){{\nif(!({IS_X_PAGE})){{\n{}\nreturn;\n}}\n{x_script}\n}})();",
        minimal_script(custom_css)
    )
}

pub fn build_init_script(params: &InitScriptParams) -> String {
    if params.minimal_injection {
        return minimal_script(params.custom_css);
    }

    let config = config_script(params);
    let parts = script_parts(params);

    let mut script = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        DOM_OBSERVER_HUB,
        language_script(params.language),
        I18N_HUB,
        X_DOM_HUB,
        config,
        parts.concat()
    );

    if let Some(call) = custom_css_call(params.custom_css) {
        script.push_str(&call);
    }

    only_on_x_pages(&script, params.custom_css)
}

pub fn build_popup_init_script(
    accounts_json: &str,
    current_account_id: &str,
    target_href: &str,
    esc_close_enabled: bool,
    language: &str,
    popup_reuse: bool,
    preview_image: Option<&str>,
) -> String {
    // 使い回し（Linux の画像・動画のポップアップ）の受け口。移動先を上書きしうるため、
    // グローバルの定義の直後、移動先を読むスクリプトより先に連結する。
    let popup_reuse = if popup_reuse {
        include_str!("popup_reuse.js")
    } else {
        ""
    };
    // popup_reuse が読み込み時に使うため、受け口より先に定義する。
    let preview_image = preview_image.map_or_else(String::new, |url| {
        format!(
            "window.{}={};",
            globals::MCX_POPUP_PREVIEW_IMAGE,
            js_string(url)
        )
    });
    // popup_toolbar が呼び出すため、popup_toolbar より先に連結する。
    let popup_toolbar_space = include_str!("popup_toolbar_space.js");
    let popup_toolbar = include_str!("popup_toolbar.js");
    let popup_video_autoplay = include_str!("popup_video_autoplay.js");
    format!(
        "{}\n{}\n{}\n{}\nwindow.{}={};window.{}={};window.{}={};window.{}={};{preview_image}\n{}\n{}\n{}\n{}",
        DOM_OBSERVER_HUB,
        language_script(language),
        I18N_HUB,
        X_DOM_HUB,
        globals::MCX_ACCOUNTS,
        accounts_json,
        globals::MCX_CURRENT_ACCOUNT_ID,
        js_string(current_account_id),
        globals::MCX_TARGET_HREF,
        js_string(target_href),
        globals::MCX_ESC_CLOSE_ENABLED,
        esc_close_enabled,
        popup_reuse,
        popup_toolbar_space,
        popup_toolbar,
        popup_video_autoplay
    )
}

/// ポップアップの起動スクリプトにだけ足す拡大表示の断片。投稿ウィンドウ（同じ起動スクリプトを使う）には足さない。
/// ポップアップにはカラム設定が無いため、Android は長押しで動かす目印を明示して足す。
pub fn popup_media_preview_script(label_prefix: &str, enabled: bool, is_mobile: bool) -> String {
    if !enabled || label_prefix != crate::ipc_constants::labels::POPUP_PREFIX {
        return String::new();
    }
    let android_marker = if is_mobile {
        format!("window.{}=true;", globals::MCX_MEDIA_PREVIEW_ANDROID)
    } else {
        String::new()
    };
    format!(
        "\n;window.{}=true;{android_marker}\n{}",
        globals::MCX_MEDIA_PREVIEW_ENABLED,
        include_str!("media_preview.js")
    )
}

/// PC の投稿ウィンドウの起動スクリプトにだけ足す断片（投稿欄だけの表示と下部バーの操作）。
/// 通常のポップアップと、同じラベルを使う Android・iOS の投稿画面には足さない。
pub fn compose_window_script(label_prefix: &str, is_desktop: bool) -> String {
    if !is_desktop || label_prefix != crate::ipc_constants::labels::COMPOSE_PREFIX {
        return String::new();
    }
    format!(
        "\n;window.{}=\"window\";\n{}\n{}\n{}",
        globals::MCX_COMPOSE_MODE,
        include_str!("compose_dom.js"),
        include_str!("compose_spotlight.js"),
        include_str!("compose_window.js")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 条件が真なら改行を前置したスクリプトを返す() {
        assert_eq!(newline_prefixed_if(true, "a();"), "\na();");
    }

    #[test]
    fn 条件が偽なら空文字列を返す() {
        assert_eq!(newline_prefixed_if(false, "a();"), "");
    }

    /// 拡大表示のスクリプトにだけ現れる目印。
    const MEDIA_PREVIEW_MARKER: &str = "mcx-media-preview-hover";
    /// 長押しの拡大表示の目印。
    const MEDIA_PREVIEW_TOUCH_MARKER: &str = "mcx-media-preview-touch";

    fn column_script(media_preview_enabled: bool, is_mobile: bool) -> String {
        let mut params = default_params();
        params.media_preview_enabled = media_preview_enabled;
        params.is_mobile = is_mobile;
        build_init_script(&params)
    }

    #[test]
    fn 拡大表示がonのデスクトップのカラムの起動スクリプトに拡大表示が含まれる() {
        assert!(column_script(true, false).contains(MEDIA_PREVIEW_MARKER));
    }

    #[test]
    fn 拡大表示がoffのときは起動スクリプトに拡大表示が含まれない() {
        assert!(!column_script(false, false).contains(MEDIA_PREVIEW_MARKER));
    }

    #[test]
    fn モバイルのカラムの起動スクリプトにも拡大表示がonなら含まれる() {
        let script = column_script(true, true);

        assert!(script.contains(MEDIA_PREVIEW_MARKER));
        assert!(script.contains(MEDIA_PREVIEW_TOUCH_MARKER));
    }

    #[test]
    fn モバイルでも拡大表示がoffなら含まれない() {
        let script = column_script(false, true);

        assert!(!script.contains(MEDIA_PREVIEW_MARKER));
        assert!(!script.contains(MEDIA_PREVIEW_TOUCH_MARKER));
    }

    #[test]
    fn ポップアップには拡大表示がonのときだけ足し投稿ウィンドウには足さない() {
        use crate::ipc_constants::labels::{COMPOSE_PREFIX, POPUP_PREFIX};
        // 拡大表示のスクリプト自体も目印の名前を読むため、代入の形で探す
        const ANDROID_MARKER: &str = "window.__mcxMediaPreviewAndroid=true;";

        let desktop = popup_media_preview_script(POPUP_PREFIX, true, false);
        assert!(desktop.contains("window.__mcxMediaPreviewEnabled=true;"));
        assert!(desktop.contains(MEDIA_PREVIEW_MARKER));
        assert!(!desktop.contains(ANDROID_MARKER));

        let mobile = popup_media_preview_script(POPUP_PREFIX, true, true);
        assert!(mobile.contains("window.__mcxMediaPreviewEnabled=true;"));
        assert!(mobile.contains(ANDROID_MARKER));
        assert!(mobile.contains(MEDIA_PREVIEW_TOUCH_MARKER));

        for is_mobile in [false, true] {
            assert_eq!(
                popup_media_preview_script(POPUP_PREFIX, false, is_mobile),
                ""
            );
            assert_eq!(
                popup_media_preview_script(COMPOSE_PREFIX, true, is_mobile),
                ""
            );
        }
        // 拡大表示以外のポップアップの起動スクリプトには含まれない
        let base = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        assert!(!base.contains(MEDIA_PREVIEW_MARKER));
    }

    const COMPOSE_WINDOW_MARKERS: [&str; 4] = [
        "window.__mcxComposeMode=\"window\";",
        "window.__mcxComposeDom = {",
        "mcx-compose-spotlight",
        "tv-compose-back-button",
    ];

    #[test]
    fn 投稿ウィンドウの追加スクリプトはpcの投稿ウィンドウにだけ入る() {
        use crate::ipc_constants::labels::{COMPOSE_PREFIX, POPUP_PREFIX};

        let script = compose_window_script(COMPOSE_PREFIX, true);
        for marker in COMPOSE_WINDOW_MARKERS {
            assert!(script.contains(marker), "{marker}");
        }
        assert_eq!(compose_window_script(COMPOSE_PREFIX, false), "");
        assert_eq!(compose_window_script(POPUP_PREFIX, true), "");
        assert_eq!(compose_window_script(POPUP_PREFIX, false), "");

        let base = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        for marker in [COMPOSE_WINDOW_MARKERS[0], COMPOSE_WINDOW_MARKERS[3]] {
            assert!(!base.contains(marker), "{marker}");
        }
    }

    #[test]
    fn modeの定義は投稿ウィンドウの他のスクリプトより前にある() {
        let script = compose_window_script(crate::ipc_constants::labels::COMPOSE_PREFIX, true);

        let positions: Vec<usize> = COMPOSE_WINDOW_MARKERS
            .iter()
            .map(|marker| script.find(marker).expect(marker))
            .collect();
        assert!(positions.windows(2).all(|pair| pair[0] < pair[1]));
    }

    fn default_params() -> InitScriptParams<'static> {
        InitScriptParams {
            is_mobile: false,
            hide_header_enabled: true,
            hide_tweet_input_enabled: false,
            show_custom_menu: true,
            scroll_pos_restore_enabled: false,
            video_auto_play_stop_enabled: false,
            small_image_enabled: false,
            small_image_width: "50%",
            blur_image_enabled: false,
            blur_image_amount: "10px",
            hide_ad_enabled: false,
            hide_grok_button_enabled: false,
            api_rate_limit_monitor_enabled: true,
            emoji_font_fix_enabled: false,
            skeleton_shimmer_stop_enabled: false,
            image_popup_enabled: true,
            video_popup_enabled: true,
            media_preview_enabled: false,
            custom_css: "",
            visible_links: &[],
            ng_words: &[],
            global_ng_words: &[],
            repost_hidden_user_ids: &[],
            global_repost_hidden_user_ids: &[],
            whitelist_enabled: false,
            whitelist_words: &[],
            compose_only_enabled: false,
            minimal_injection: false,
            return_to_last_read_included: false,
            return_to_last_read_enabled: false,
            mobile_swipe_area_offset: 0,
            language: "ja",
        }
    }

    /// 起動スクリプトのうち、X 以外のページで動く部分（先頭の判定から return まで）と、その後ろ。
    fn split_at_gate(script: &str) -> (&str, &str) {
        let gate = format!("(function(){{\nif(!({IS_X_PAGE})){{\n");
        script
            .strip_prefix(gate.as_str())
            .expect("起動スクリプトの先頭でページを判定していない")
            .split_once("\nreturn;\n}\n")
            .expect("X 以外のページで処理を終えていない")
    }

    #[test]
    fn x以外のページで動く部分には設定とx用のスクリプトが含まれない() {
        let words = vec!["ひみつの語".to_string()];
        let ids = vec!["hidden_user".to_string()];
        let mut params = default_params();
        params.ng_words = &words;
        params.whitelist_words = &words;
        params.global_repost_hidden_user_ids = &ids;
        params.custom_css = ".foo{color:red}";
        let script = build_init_script(&params);
        let (outside_x, on_x) = split_at_gate(&script);

        for secret in ["ひみつの語", "hidden_user", "__mcxXDom", IMAGE_POPUP_MARKER] {
            assert!(!outside_x.contains(secret), "{secret}");
            assert!(on_x.contains(secret), "{secret}");
        }
        assert!(outside_x.contains(r#"applyCustomCSS(".foo{color:red}");"#));
    }

    #[test]
    fn 外部サイトのカラムには最小限のスクリプトだけが入る() {
        let words = vec!["ひみつの語".to_string()];
        let mut params = default_params();
        params.minimal_injection = true;
        params.ng_words = &words;
        params.custom_css = ".foo{color:red}";
        let script = build_init_script(&params);

        assert_eq!(script, minimal_script(".foo{color:red}"));
        assert!(!script.contains("ひみつの語"));
    }

    #[test]
    fn build_init_script_config_contains_ng_words() {
        let words = vec!["spam".to_string(), "bot".to_string()];
        let mut params = default_params();
        params.ng_words = &words;
        let script = build_init_script(&params);
        assert!(script.contains("ngWords"));
        assert!(script.contains(r#"["spam","bot"]"#));
    }

    #[test]
    fn build_init_script_config_ng_words_empty_by_default() {
        let script = build_init_script(&default_params());
        assert!(script.contains("ngWords: []"));
    }

    #[test]
    fn build_init_script_config_contains_global_ng_words() {
        let words = vec!["global_spam".to_string()];
        let mut params = default_params();
        params.global_ng_words = &words;
        let script = build_init_script(&params);
        assert!(script.contains("globalNgWords"));
        assert!(script.contains(r#"["global_spam"]"#));
    }

    #[test]
    fn build_init_script_config_global_ng_words_empty_by_default() {
        let script = build_init_script(&default_params());
        assert!(script.contains("globalNgWords: []"));
    }

    #[test]
    fn 設定したリポスト元ユーザーidがカラム個別として起動時のスクリプトに渡される() {
        let ids = vec!["alice".to_string(), "Bob_1".to_string()];
        let mut params = default_params();
        params.repost_hidden_user_ids = &ids;
        let script = build_init_script(&params);
        assert!(script.contains(r#"repostHiddenUserIds: ["alice","Bob_1"]"#));
    }

    #[test]
    fn 設定したリポスト元ユーザーidが全体設定として起動時のスクリプトに渡される() {
        let ids = vec!["global_user".to_string()];
        let mut params = default_params();
        params.global_repost_hidden_user_ids = &ids;
        let script = build_init_script(&params);
        assert!(script.contains(r#"globalRepostHiddenUserIds: ["global_user"]"#));
    }

    #[test]
    fn リポスト元ユーザーidは既定で全体もカラム個別も空配列になる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("repostHiddenUserIds: []"));
        assert!(script.contains("globalRepostHiddenUserIds: []"));
    }

    #[test]
    fn 全体とカラム個別のリポスト元ユーザーidは互いに混ざらない() {
        let column_ids = vec!["col_user".to_string()];
        let global_ids = vec!["glob_user".to_string()];
        let mut params = default_params();
        params.repost_hidden_user_ids = &column_ids;
        params.global_repost_hidden_user_ids = &global_ids;
        let script = build_init_script(&params);
        assert!(script.contains(r#"repostHiddenUserIds: ["col_user"]"#));
        assert!(script.contains(r#"globalRepostHiddenUserIds: ["glob_user"]"#));
    }

    #[test]
    fn build_init_script_config_whitelist_enabledがtrueのとき有効値になる() {
        let mut params = default_params();
        params.whitelist_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("whitelistEnabled: true"));
    }

    #[test]
    fn build_init_script_config_whitelist_enabledはデフォルトでfalseになる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("whitelistEnabled: false"));
    }

    #[test]
    fn build_init_script_config_contains_whitelist_words() {
        let words = vec!["keep".to_string(), "保持".to_string()];
        let mut params = default_params();
        params.whitelist_words = &words;
        let script = build_init_script(&params);
        assert!(script.contains("whitelistWords"));
        assert!(script.contains(r#"["keep","保持"]"#));
    }

    #[test]
    fn build_init_script_config_whitelist_wordsはデフォルトで空配列になる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("whitelistWords: []"));
    }

    #[test]
    fn build_init_script_config_contains_all_flags() {
        let script = build_init_script(&default_params());
        assert!(script.contains("__multiColumnXConfig"));
        assert!(script.contains("hideHeaderEnabled: true"));
        assert!(script.contains("hideTweetInputEnabled: false"));
        assert!(script.contains("showCustomMenu: true"));
        assert!(script.contains("smallImageEnabled: false"));
        assert!(script.contains("hideAdEnabled: false"));
    }

    #[test]
    fn 設定がonのカラムの起動スクリプトに非表示の指定が含まれる() {
        let mut params = default_params();
        params.hide_grok_button_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("hideGrokButtonEnabled: true"));
        assert!(script.contains("multi-column-x-hide-grok-button"));
    }

    #[test]
    fn 設定がoffのカラムの起動スクリプトではgrokボタンの非表示が無効である() {
        let mut params = default_params();
        params.hide_grok_button_enabled = false;
        let script = build_init_script(&params);
        assert!(script.contains("hideGrokButtonEnabled: false"));
        assert!(!script.contains("hideGrokButtonEnabled: true"));
    }

    #[test]
    fn hide_header_enabledがfalseのときshow_custom_menuがtrueでも実効値showcustommenuはfalseになる()
    {
        let mut params = default_params();
        params.hide_header_enabled = false;
        params.show_custom_menu = true;
        let script = build_init_script(&params);
        assert!(script.contains("showCustomMenu: false"));
    }

    #[test]
    fn hide_tweet_input_enabledのみtrueのときheader_customizerバンドルが含まれる() {
        let mut params = default_params();
        params.hide_header_enabled = false;
        params.hide_tweet_input_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("multi-column-x-header-customizer-root"));
    }

    #[test]
    fn hide_header_enabledとhide_tweet_input_enabledが両方falseのときheader_customizerバンドルが含まれない(
    ) {
        let mut params = default_params();
        params.hide_header_enabled = false;
        params.hide_tweet_input_enabled = false;
        let script = build_init_script(&params);
        assert!(!script.contains("multi-column-x-header-customizer-root"));
    }

    #[test]
    fn build_init_scriptのconfigに画像ポップアップ有効が含まれる() {
        let mut params = default_params();
        params.image_popup_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("imagePopupEnabled: true"));
    }

    #[test]
    fn build_init_scriptのconfigに画像ポップアップ無効が含まれる() {
        let mut params = default_params();
        params.image_popup_enabled = false;
        let script = build_init_script(&params);
        assert!(script.contains("imagePopupEnabled: false"));
    }

    #[test]
    fn build_init_scriptのconfigに動画ポップアップ有効が含まれる() {
        let mut params = default_params();
        params.video_popup_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("videoPopupEnabled: true"));
    }

    #[test]
    fn build_init_scriptのconfigに動画ポップアップ無効が含まれる() {
        let mut params = default_params();
        params.video_popup_enabled = false;
        let script = build_init_script(&params);
        assert!(script.contains("videoPopupEnabled: false"));
    }

    #[test]
    fn small_image_widthとblur_image_amountは通常の値ではダブルクオート文字列として埋め込まれる() {
        let mut params = default_params();
        params.small_image_width = "50%";
        params.blur_image_amount = "10px";
        let script = build_init_script(&params);
        assert!(script.contains(r#"smallImageWidth: "50%""#));
        assert!(script.contains(r#"blurImageAmount: "10px""#));
    }

    #[test]
    fn custom_cssは通常の値では変更前と同じダブルクオート文字列として埋め込まれる() {
        let mut params = default_params();
        params.custom_css = "body { color: red; }";
        let script = build_init_script(&params);
        assert!(script.contains(r#"applyCustomCSS("body { color: red; }");"#));
    }

    #[test]
    fn 引用符やバックスラッシュや改行を含む値もjsの文字列として正しく埋め込まれる() {
        let value = "a\"b\\c\nd";
        let mut params = default_params();
        params.custom_css = value;
        let script = build_init_script(&params);

        // custom_css.js 内の関数定義 `function applyCustomCSS(css) {` と区別するため、
        // 実際の呼び出し `window.__multiColumnX.applyCustomCSS(...)` に一致するマーカーを使う。
        let start_marker = format!("window.{}.applyCustomCSS(", globals::MULTI_COLUMN_X);
        let start = script
            .rfind(&start_marker)
            .expect("applyCustomCSS呼び出しが見つかること")
            + start_marker.len();
        let end = script[start..]
            .find(");")
            .expect("呼び出しの終端が見つかること")
            + start;
        let embedded_json = &script[start..end];

        let decoded: String =
            serde_json::from_str(embedded_json).expect("有効なjson文字列として解釈できること");
        assert_eq!(decoded, value);
    }

    #[test]
    fn build_popup_init_scriptで引用符やバックスラッシュや改行を含む値もjsの文字列として正しく埋め込まれる(
    ) {
        let value = "a\"b\\c\nd";
        let script = build_popup_init_script("[]", value, "https://x.com", true, "ja", false, None);

        let marker = format!("window.{}=", globals::MCX_CURRENT_ACCOUNT_ID);
        let start = script
            .find(&marker)
            .expect("current_account_idの埋め込みが見つかること")
            + marker.len();
        let end = script[start..]
            .find(";window.")
            .expect("次のwindow代入が見つかること")
            + start;
        let embedded_json = &script[start..end];

        let decoded: String =
            serde_json::from_str(embedded_json).expect("有効なjson文字列として解釈できること");
        assert_eq!(decoded, value);
    }

    #[test]
    fn build_init_script_appends_custom_css_when_provided() {
        let mut params = default_params();
        params.custom_css = ".foo { color: red; }";
        let script = build_init_script(&params);
        assert!(script.contains("applyCustomCSS"));
        assert!(script.contains(".foo { color: red; }"));
    }

    #[test]
    fn build_init_script_no_custom_css_call_when_empty() {
        let script = build_init_script(&default_params());
        // custom_css_js にはapplyCustomCSS関数定義が含まれるが、
        // カスタムCSSが空のときはwindow.__multiColumnX.applyCustomCSS(...)呼び出しが生成されない
        assert!(!script.contains("window.__multiColumnX.applyCustomCSS("));
    }

    #[test]
    fn build_init_script_visible_links_serialized_as_json() {
        let links = vec!["https://a.com".to_string(), "https://b.com".to_string()];
        let mut params = default_params();
        params.visible_links = &links;
        let script = build_init_script(&params);
        assert!(script.contains(r#"["https://a.com","https://b.com"]"#));
    }

    // image_popup.js 固有のマーカー（他の注入物には現れない。minify 後も関数名が残る）。
    const IMAGE_POPUP_MARKER: &str = "classifyMediaHref";

    #[test]
    fn mobileのconfigにmediapopuprequiresmulticolumnがtrueで含まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        assert!(config_script(&params).contains("mediaPopupRequiresMultiColumn: true"));
    }

    #[test]
    fn デスクトップのconfigにはmediapopuprequiresmulticolumnが含まれない() {
        assert!(!config_script(&default_params()).contains("mediaPopupRequiresMultiColumn"));
    }

    #[test]
    fn 拡大表示の設定がconfigに埋め込まれる() {
        for enabled in [true, false] {
            let mut params = default_params();
            params.media_preview_enabled = enabled;
            let config = config_script(&params);
            assert!(config.contains(&format!("mediaPreviewEnabled: {enabled}")));
        }
    }

    #[test]
    fn モバイルでもimagepopupenabledとvideopopupenabledがconfigに埋め込まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        params.image_popup_enabled = false;
        params.video_popup_enabled = true;
        let config = config_script(&params);
        assert!(config.contains("imagePopupEnabled: false"));
        assert!(config.contains("videoPopupEnabled: true"));
    }

    #[test]
    fn モバイルのinitスクリプトにimage_popupが含まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        assert!(build_init_script(&params).contains(IMAGE_POPUP_MARKER));
    }

    #[test]
    fn デスクトップのinitスクリプトにimage_popupが含まれる() {
        assert!(build_init_script(&default_params()).contains(IMAGE_POPUP_MARKER));
    }

    #[test]
    fn ポップアップ側のinitスクリプトにはimage_popupが含まれない() {
        let script = build_popup_init_script("[]", "acc", "https://x.com", true, "ja", false, None);
        assert!(!script.contains(IMAGE_POPUP_MARKER));
    }

    #[test]
    fn build_init_script_mobile_includes_mobile_area_hide() {
        let mut params = default_params();
        params.is_mobile = true;
        let script = build_init_script(&params);
        assert!(script.contains("TopNavBar"));
    }

    #[test]
    fn 安全領域の余白の打ち消しはandroidのカラムとポップアップにだけ入る() {
        const MARKER: &str = "multi-column-x-safe-area-reset-style";
        let mut params = default_params();
        assert!(!build_init_script(&params).contains(MARKER));
        params.is_mobile = true;
        assert_eq!(build_init_script(&params).matches(MARKER).count(), 1);

        assert!(safe_area_reset_script(true).contains(MARKER));
        assert_eq!(safe_area_reset_script(false), "");
        // ポップアップでは popup.rs の build_popup_init が足す
        let base = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        assert!(!base.contains(MARKER));
    }

    #[test]
    fn build_init_script_desktop_excludes_mobile_area_hide() {
        let script = build_init_script(&default_params()); // is_mobile: false
        assert!(!script.contains("TopNavBar"));
    }

    #[test]
    fn build_init_script_desktopでnotification_header_hideが含まれる() {
        let script = build_init_script(&default_params()); // is_mobile: false
        assert!(script.contains("multi-column-x-notification-header-hide"));
    }

    #[test]
    fn build_init_script_mobileでnotification_header_hideが含まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        let script = build_init_script(&params);
        assert!(script.contains("multi-column-x-notification-header-hide"));
    }

    const ANDROID_COMPOSE_MARKER: &str = "mcx-compose-only";
    const DESKTOP_COMPOSE_MARKERS: [&str; 3] = [
        "window.__mcxComposeMode=\"column\";",
        "window.__mcxComposeDom = {",
        "mcx-compose-spotlight",
    ];

    fn compose_column(compose_only_enabled: bool, is_mobile: bool) -> String {
        let mut params = default_params();
        params.compose_only_enabled = compose_only_enabled;
        params.is_mobile = is_mobile;
        build_init_script(&params)
    }

    #[test]
    fn pcの投稿カラムには新しいスクリプトが入る() {
        let script = compose_column(true, false);

        for marker in DESKTOP_COMPOSE_MARKERS {
            assert!(script.contains(marker), "{marker}");
        }
        assert!(!script.contains(ANDROID_COMPOSE_MARKER));
        let mode = script.find(DESKTOP_COMPOSE_MARKERS[0]);
        let spotlight = script.find("mcx-compose-spotlight");
        assert!(mode < spotlight);
    }

    #[test]
    fn androidの投稿カラムには従来のスクリプトだけが入る() {
        let script = compose_column(true, true);

        assert!(script.contains(ANDROID_COMPOSE_MARKER));
        for marker in DESKTOP_COMPOSE_MARKERS {
            assert!(!script.contains(marker), "{marker}");
        }
    }

    #[test]
    fn 通常のカラムには投稿欄だけを表示するスクリプトが入らない() {
        for is_mobile in [false, true] {
            let script = compose_column(false, is_mobile);

            assert!(!script.contains(ANDROID_COMPOSE_MARKER));
            for marker in DESKTOP_COMPOSE_MARKERS {
                assert!(!script.contains(marker), "{marker}");
            }
        }
    }

    #[test]
    fn is_mobileがtrueのとき動画長押しメニュースクリプトが含まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        let script = build_init_script(&params);
        assert!(script.contains("tv-video-long-press-menu"));
    }

    #[test]
    fn is_mobileがfalseのときも動画長押しメニュースクリプトが含まれる() {
        let script = build_init_script(&default_params()); // is_mobile: false
        assert!(script.contains("tv-video-long-press-menu"));
    }

    #[test]
    fn build_popup_init_script_embeds_account_and_flags() {
        let script = build_popup_init_script(
            r#"[{"id":"acc1"}]"#,
            "acc1",
            "https://x.com/something",
            true,
            "ja",
            false,
            None,
        );
        assert!(script.contains("__mcxAccounts"));
        assert!(script.contains(r#"[{"id":"acc1"}]"#));
        assert!(script.contains("__mcxCurrentAccountId"));
        assert!(script.contains("acc1"));
        assert!(script.contains("__mcxEscCloseEnabled"));
        assert!(script.contains("true"));
    }

    #[test]
    fn 動画自動再生停止が有効のときvideo_controlが注入結果に含まれる() {
        let mut params = default_params();
        params.video_auto_play_stop_enabled = true;
        let script = build_init_script(&params);
        // video_control.ts 内の一意な識別子
        assert!(script.contains("firstPlayDone"));
    }

    #[test]
    fn 動画自動再生停止が無効のときvideo_controlが注入結果に含まれない() {
        let mut params = default_params();
        params.video_auto_play_stop_enabled = false;
        let script = build_init_script(&params);
        assert!(!script.contains("firstPlayDone"));
    }

    #[test]
    fn モバイルのときmediaviewer自動再生スクリプトが注入結果に含まれる() {
        let mut params = default_params();
        params.is_mobile = true;
        let script = build_init_script(&params);
        // mediaviewer_autoplay.ts がビルド後も残す一意な文字列
        assert!(script.contains("data-mcx-mediaviewer-autoplay"));
        assert!(script.contains("isMediaViewerPath"));
    }

    #[test]
    fn デスクトップのときmediaviewer自動再生スクリプトが注入結果に含まれない() {
        let mut params = default_params();
        params.is_mobile = false;
        let script = build_init_script(&params);
        assert!(!script.contains("data-mcx-mediaviewer-autoplay"));
    }

    #[test]
    fn 動画自動再生停止の有無にかかわらずモバイルではmediaviewer自動再生スクリプトが含まれる() {
        for stop_enabled in [true, false] {
            let mut params = default_params();
            params.is_mobile = true;
            params.video_auto_play_stop_enabled = stop_enabled;
            let script = build_init_script(&params);
            assert!(script.contains("data-mcx-mediaviewer-autoplay"));
        }
    }

    #[test]
    fn mediaviewer自動再生スクリプトはvideo_controlの直後に連結される() {
        let mut params = default_params();
        params.is_mobile = true;
        params.video_auto_play_stop_enabled = true;
        let script = build_init_script(&params);
        let video_control = script.find("firstPlayDone").unwrap();
        let mediaviewer = script.find("data-mcx-mediaviewer-autoplay").unwrap();
        assert!(video_control < mediaviewer);
    }

    #[test]
    fn build_popup_init_scriptに動画自動再生スクリプトが含まれる() {
        let script = build_popup_init_script(
            "[]",
            "acc1",
            "https://x.com/user/status/123/video/1",
            true,
            "ja",
            false,
            None,
        );
        // popup_video_autoplay.ts 内の一意なマーカーコメント
        assert!(script.contains("mcx-video-autoplay"));
        assert!(script.contains("shouldAutoplay"));
    }

    #[test]
    fn build_popup_init_scriptでuuidとhttpsurlは通常の値では変更前と同じダブルクオート文字列として埋め込まれる(
    ) {
        let script = build_popup_init_script(
            "[]",
            "550e8400-e29b-41d4-a716-446655440000",
            "https://x.com/user/status/123",
            true,
            "ja",
            false,
            None,
        );
        assert!(script.contains(r#"__mcxCurrentAccountId="550e8400-e29b-41d4-a716-446655440000""#));
        assert!(script.contains(r#"__mcxTargetHref="https://x.com/user/status/123""#));
    }

    #[test]
    fn build_popup_init_script_esc_close_disabled() {
        let script = build_popup_init_script("[]", "acc1", "", false, "ja", false, None);
        assert!(script.contains("false"));
    }

    const EMOJI_FONT_FIX_MARKER: &str = "U+0080-10FFFF";

    #[test]
    fn linuxのカラムの起動スクリプトに数字を絵文字フォントから外す指定が含まれる() {
        let mut params = default_params();
        params.emoji_font_fix_enabled = true;
        assert!(build_init_script(&params).contains(EMOJI_FONT_FIX_MARKER));
    }

    #[test]
    fn linux以外のカラムの起動スクリプトには数字を絵文字フォントから外す指定が含まれない() {
        let mut params = default_params();
        params.emoji_font_fix_enabled = false;
        assert!(!build_init_script(&params).contains(EMOJI_FONT_FIX_MARKER));
    }

    #[test]
    fn linuxのポップアップと投稿ウィンドウの起動スクリプトにも含まれる() {
        assert!(emoji_font_fix_script(true).contains(EMOJI_FONT_FIX_MARKER));
        assert_eq!(emoji_font_fix_script(false), "");
    }

    #[test]
    fn 外部サイトのカラムの起動スクリプトには含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        params.emoji_font_fix_enabled = true;
        assert!(!build_init_script(&params).contains(EMOJI_FONT_FIX_MARKER));
    }

    const SHIMMER_STOP_MARKER: &str = "multi-column-x-skeleton-shimmer-stop";

    #[test]
    fn linuxのカラムでは光の帯を止める指定が入る() {
        let mut params = default_params();
        params.skeleton_shimmer_stop_enabled = true;
        assert!(build_init_script(&params).contains(SHIMMER_STOP_MARKER));
    }

    #[test]
    fn linuxのポップアップと投稿ウィンドウでも光の帯を止める指定が入る() {
        assert!(popup_skeleton_shimmer_stop_script(true).contains(SHIMMER_STOP_MARKER));
    }

    #[test]
    fn linux以外では光の帯を止める指定が入らない() {
        assert!(!build_init_script(&default_params()).contains(SHIMMER_STOP_MARKER));
        assert_eq!(popup_skeleton_shimmer_stop_script(false), "");
    }

    #[test]
    fn 外部サイトのカラムとポップアップには光の帯を止める指定が入らない() {
        let mut params = default_params();
        params.skeleton_shimmer_stop_enabled = true;
        params.minimal_injection = true;
        assert!(!build_init_script(&params).contains(SHIMMER_STOP_MARKER));

        // ポップアップは同じ起動スクリプトで外部サイトも開くため、X のページかを実行時に判定して囲む
        let popup = popup_skeleton_shimmer_stop_script(true);
        let guard = format!("if({IS_X_PAGE}){{");
        let guard_end = popup.find(&guard).expect("X のページの判定がある") + guard.len();
        assert!(popup.find(SHIMMER_STOP_MARKER).expect("指定がある") > guard_end);
        assert!(popup.trim_end().ends_with('}'));
    }

    #[test]
    fn minimal_injectionがtrueのときcustom_css_jsのみ含まれ他のスクリプトは含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        let script = build_init_script(&params);
        assert!(script.contains("multi-column-x-custom-css"));
        assert!(script.contains("applyCustomCSS"));
        assert!(!script.contains("multi-column-x-header-customizer-root"));
        assert!(!script.contains("recheckNgWords"));
        assert!(!script.contains("window.__multiColumnXConfig = "));
    }

    #[test]
    fn minimal_injectionがtrueかつcustom_cssが空でない場合applycustomcss呼び出しが含まれる() {
        let mut params = default_params();
        params.minimal_injection = true;
        params.custom_css = "body{color:red}";
        let script = build_init_script(&params);
        assert!(script.contains("applyCustomCSS"));
        assert!(script.contains("body{color:red}"));
    }

    #[test]
    fn minimal_injectionがtrueかつcustom_cssが空の場合applycustomcss呼び出しが含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        params.custom_css = "";
        let script = build_init_script(&params);
        // custom_css.js には applyCustomCSS 関数定義自体が含まれるため、
        // 呼び出し (window.__multiColumnX.applyCustomCSS(...)) の有無で判定する
        assert!(!script.contains("window.__multiColumnX.applyCustomCSS("));
    }

    #[test]
    fn minimal_injectionがfalseの場合既存動作を維持する() {
        let mut params = default_params();
        params.minimal_injection = false;
        params.hide_header_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("multi-column-x-header-customizer-root"));
        assert!(script.contains("__multiColumnXConfig"));
    }

    #[test]
    fn build_init_scriptに共有domobserverハブが含まれる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("__mcxDomObserver"));
    }

    #[test]
    fn build_init_scriptで共有domobserverハブが他のどのスクリプトよりも先頭に連結される() {
        let script = build_init_script(&default_params());
        let (_, on_x) = split_at_gate(&script);
        let hub_pos = on_x
            .find("__mcxDomObserver")
            .expect("dom observer hub marker not found");
        let config_pos = on_x
            .find("__multiColumnXConfig")
            .expect("config marker not found");
        assert!(hub_pos < config_pos);
    }

    #[test]
    fn minimal_injectionがtrueのとき共有domobserverハブは含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        let script = build_init_script(&params);
        assert!(!script.contains("__mcxDomObserver"));
    }

    #[test]
    fn build_popup_init_scriptに共有domobserverハブが含まれる() {
        let script = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        assert!(script.contains("__mcxDomObserver"));
    }

    #[test]
    fn return_to_last_read_includedがtrueのとき前回の境目へ戻るスクリプトが含まれる() {
        let mut params = default_params();
        params.return_to_last_read_included = true;
        let script = build_init_script(&params);
        assert!(script.contains("mcx-return-to-last-read"));
    }

    #[test]
    fn return_to_last_read_includedがfalseのとき前回の境目へ戻るスクリプトが含まれない() {
        let script = build_init_script(&default_params());
        assert!(!script.contains("mcx-return-to-last-read"));
    }

    #[test]
    fn return_to_last_read_includedがtrueのとき前回の境目へ戻るスクリプトはauto_reloadより後ろに連結される(
    ) {
        let mut params = default_params();
        params.return_to_last_read_included = true;
        let script = build_init_script(&params);
        let auto_reload_pos = script
            .find("window.__multiColumnX.triggerReload = triggerReload;")
            .expect("auto_reload marker not found");
        let return_to_last_read_pos = script
            .find("mcx-return-to-last-read")
            .expect("return_to_last_read marker not found");
        assert!(auto_reload_pos < return_to_last_read_pos);
    }

    #[test]
    fn build_init_script_configにreturntolastreadenabled_trueが含まれる() {
        let mut params = default_params();
        params.return_to_last_read_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("returnToLastReadEnabled: true"));
    }

    #[test]
    fn build_init_script_configにreturntolastreadenabled_falseが含まれる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("returnToLastReadEnabled: false"));
    }

    #[test]
    fn build_init_script_configにscrollposrestoreenabled_trueが含まれる() {
        let mut params = default_params();
        params.scroll_pos_restore_enabled = true;
        let script = build_init_script(&params);
        assert!(script.contains("scrollPosRestoreEnabled: true"));
    }

    #[test]
    fn build_init_script_configにscrollposrestoreenabled_falseが含まれる() {
        let mut params = default_params();
        params.scroll_pos_restore_enabled = false;
        let script = build_init_script(&params);
        assert!(script.contains("scrollPosRestoreEnabled: false"));
    }

    #[test]
    fn scroll_pos_restore_enabledの値に関わらず写真閲覧後のスクロール復元スクリプトは単独連結されない(
    ) {
        for enabled in [true, false] {
            let mut params = default_params();
            params.scroll_pos_restore_enabled = enabled;
            let script = build_init_script(&params);
            assert!(
                !script.contains("x-home-previous-photo-url"),
                "scroll_pos_restore_enabled={enabled} でも連結されないはず"
            );
        }
    }

    #[test]
    fn build_init_script_configにmobileswipeareaoffsetのデフォルト値0が含まれる() {
        let script = build_init_script(&default_params());
        assert!(script.contains("mobileSwipeAreaOffset: 0"));
    }

    #[test]
    fn build_init_script_configに設定したmobileswipeareaoffsetの値が含まれる() {
        let mut params = default_params();
        params.mobile_swipe_area_offset = 28;
        let script = build_init_script(&params);
        assert!(script.contains("mobileSwipeAreaOffset: 28"));
    }

    #[test]
    fn minimal_injectionがtrueのときreturn_to_last_read_includedがtrueでも前回の境目へ戻るスクリプトは含まれない(
    ) {
        let mut params = default_params();
        params.minimal_injection = true;
        params.return_to_last_read_included = true;
        let script = build_init_script(&params);
        assert!(!script.contains("mcx-return-to-last-read"));
    }

    #[test]
    fn build_popup_init_scriptで共有domobserverハブがpopup_toolbarよりも先頭に連結される() {
        let script = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        let hub_pos = script
            .find("__mcxDomObserver")
            .expect("dom observer hub marker not found");
        let toolbar_pos = script
            .find("tv-popup-toolbar")
            .expect("popup toolbar marker not found");
        assert!(hub_pos < toolbar_pos);
    }

    #[test]
    fn 使い回しの受け口はグローバルの定義の後でツールバーより先に連結される() {
        let script = build_popup_init_script("[]", "acc1", "https://x.com", true, "ja", true, None);
        let target = script
            .find("window.__mcxTargetHref=")
            .expect("target href global not found");
        let reuse = script
            .find("__mcxPopupReuse")
            .expect("popup reuse marker not found");
        let space = script
            .find("data-mcx-toolbar-space")
            .expect("toolbar space marker not found");
        assert!(target < reuse);
        assert!(reuse < space);
    }

    /// 移動先などを固定して、先出しの画像だけを変えたポップアップの起動スクリプト。
    fn preview_script(preview_image: Option<&str>) -> String {
        build_popup_init_script(
            "[]",
            "acc1",
            "https://x.com",
            true,
            "ja",
            true,
            preview_image,
        )
    }

    fn preview_assignment() -> String {
        format!("window.{}=", globals::MCX_POPUP_PREVIEW_IMAGE)
    }

    #[test]
    fn 先出しの画像は移動先の定義の後で受け口より先に定義される() {
        let url = "https://pbs.twimg.com/media/a?format=jpg&name=small";
        let script = preview_script(Some(url));

        let target = script
            .find("window.__mcxTargetHref=")
            .expect("target href global not found");
        let image = script
            .find(&format!("{}\"{url}\";", preview_assignment()))
            .expect("preview image global not found");
        let reuse = script
            .find("__mcxPopupReuse")
            .expect("popup reuse marker not found");
        assert!(target < image);
        assert!(image < reuse);
    }

    #[test]
    fn 先出しする画像が無いポップアップの起動スクリプトには画像を定義しない() {
        assert!(!preview_script(None).contains(&preview_assignment()));
    }

    #[test]
    fn 先出しの画像のurlは引用符や改行を含んでもjsの文字列として埋め込まれる() {
        let value = "https://pbs.twimg.com/media/a\"b\\c\nd;alert(1)";
        let script = preview_script(Some(value));

        let expected = format!(
            "{}{};\n",
            preview_assignment(),
            serde_json::to_string(value).expect("文字列は直列化できる")
        );
        assert!(script.contains(&expected));
        assert!(!script.contains(value));
    }

    #[test]
    fn 使い回さないポップアップには受け口を入れない() {
        let script =
            build_popup_init_script("[]", "acc1", "https://x.com", true, "ja", false, None);
        assert!(!script.contains("__mcxPopupReuse"));
    }

    #[test]
    fn ポップアップの初期化スクリプトに領域を空ける処理がバーより先に含まれる() {
        let script = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        let space_pos = script
            .find("data-mcx-toolbar-space")
            .expect("toolbar space marker not found");
        let toolbar_pos = script
            .find("tv-popup-toolbar")
            .expect("popup toolbar marker not found");
        assert!(space_pos < toolbar_pos);
    }

    #[test]
    fn カラムの注入スクリプトに日本語の表示言語が埋め込まれる() {
        let script = build_init_script(&default_params());
        assert!(script.contains(r#"window.__mcxLang = "ja";"#));
    }

    #[test]
    fn カラムの注入スクリプトに英語の表示言語が埋め込まれる() {
        let mut params = default_params();
        params.language = "en";
        let script = build_init_script(&params);
        assert!(script.contains(r#"window.__mcxLang = "en";"#));
        assert!(!script.contains(r#"window.__mcxLang = "ja";"#));
    }

    #[test]
    fn カラムの注入スクリプトでi18nハブはdomobserverの直後かつ他のスクリプトより前に連結される() {
        let script = build_init_script(&default_params());
        let observer_pos = script
            .find("window.__mcxDomObserver = { subscribe }")
            .expect("dom observer hub marker not found");
        let lang_pos = script
            .find("window.__mcxLang = ")
            .expect("language marker not found");
        let i18n_pos = script
            .find("window.__mcxI18n = api")
            .expect("i18n hub marker not found");
        let config_pos = script
            .find("window.__multiColumnXConfig = ")
            .expect("config marker not found");
        let tab_selector_pos = script
            .find(include_str!("tab_selector.js"))
            .expect("tab selector not found");
        assert!(observer_pos < lang_pos);
        assert!(lang_pos < i18n_pos);
        assert!(i18n_pos < config_pos);
        assert!(config_pos < tab_selector_pos);
    }

    #[test]
    fn カラムの注入スクリプトでxdomハブはi18nハブの直後かつ他のスクリプトより前に連結される() {
        let script = build_init_script(&default_params());
        let i18n_pos = script
            .find("window.__mcxI18n = api")
            .expect("i18n hub marker not found");
        let x_dom_pos = script
            .find("window.__mcxXDom = Object.assign")
            .expect("x dom hub marker not found");
        let config_pos = script
            .find("window.__multiColumnXConfig = ")
            .expect("config marker not found");
        let tab_selector_pos = script
            .find(include_str!("tab_selector.js"))
            .expect("tab selector not found");
        assert!(i18n_pos < x_dom_pos);
        assert!(x_dom_pos < config_pos);
        assert!(x_dom_pos < tab_selector_pos);
    }

    #[test]
    fn minimal_injectionのときはxdomハブも含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        let script = build_init_script(&params);
        assert!(!script.contains("__mcxXDom"));
    }

    #[test]
    fn minimal_injectionのときは表示言語もi18nハブも含まれない() {
        let mut params = default_params();
        params.minimal_injection = true;
        let script = build_init_script(&params);
        assert!(!script.contains("__mcxLang"));
        assert!(!script.contains("__mcxI18n"));
    }

    #[test]
    fn ポップアップの注入スクリプトに表示言語が埋め込まれる() {
        let ja = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        assert!(ja.contains(r#"window.__mcxLang = "ja";"#));
        let en = build_popup_init_script("[]", "acc1", "", true, "en", false, None);
        assert!(en.contains(r#"window.__mcxLang = "en";"#));
    }

    #[test]
    fn ポップアップの注入スクリプトでi18nハブはdomobserverの直後かつツールバーより前に連結される() {
        let script = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        let observer_pos = script
            .find("window.__mcxDomObserver = { subscribe }")
            .expect("dom observer hub marker not found");
        let lang_pos = script
            .find("window.__mcxLang = ")
            .expect("language marker not found");
        let i18n_pos = script
            .find("window.__mcxI18n = api")
            .expect("i18n hub marker not found");
        let accounts_pos = script
            .find("window.__mcxAccounts=")
            .expect("accounts marker not found");
        let toolbar_pos = script
            .find("tv-popup-toolbar")
            .expect("popup toolbar marker not found");
        assert!(observer_pos < lang_pos);
        assert!(lang_pos < i18n_pos);
        assert!(i18n_pos < accounts_pos);
        assert!(accounts_pos < toolbar_pos);
    }

    #[test]
    fn ポップアップの注入スクリプトでxdomハブはi18nハブの直後かつ他のスクリプトより前に連結される()
    {
        let script = build_popup_init_script("[]", "acc1", "", true, "ja", false, None);
        let i18n_pos = script
            .find("window.__mcxI18n = api")
            .expect("i18n hub marker not found");
        let x_dom_pos = script
            .find("window.__mcxXDom = Object.assign")
            .expect("x dom hub marker not found");
        let accounts_pos = script
            .find("window.__mcxAccounts=")
            .expect("accounts marker not found");
        let toolbar_pos = script
            .find("tv-popup-toolbar")
            .expect("popup toolbar marker not found");
        assert!(i18n_pos < x_dom_pos);
        assert!(x_dom_pos < accounts_pos);
        assert!(x_dom_pos < toolbar_pos);
    }
}
