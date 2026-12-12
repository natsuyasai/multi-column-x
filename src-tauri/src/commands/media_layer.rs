//! Android の長押しの拡大表示。ページの要求（申告）を検証し、ネイティブの重ね表示へ渡す内容を作る。

use serde::{Deserialize, Serialize};

use crate::commands::preview_media::{url, PreviewKind};
use crate::commands::ui_language::{ui_text, UiLang, UiText};
use crate::commands::video_download::AndroidVideoDownloadPayload;
use crate::commands::webview::validate_media_page_url;
use crate::ipc_constants::labels;
use crate::video::validate_variant_url;

const MAX_PAYLOAD_BYTES: usize = 65_536;
/// 要求番号は JavaScript へ数値として返すため、正確に表せる整数までにする。
const MAX_REQUEST_ID: u64 = (1 << 53) - 1;
const MAX_DOWNLOAD_VARIANTS: usize = 32;

/// 画像は拡大表示を直接出し、動画と GIF は先に長押しメニューを出す。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum LayerMode {
    Preview,
    Menu,
}

/// ページが申告する要求。検証して残したものをそのまま重ね表示へ渡す。
#[derive(Deserialize, Serialize)]
struct LayerRequest {
    #[serde(rename = "requestId")]
    request_id: u64,
    mode: LayerMode,
    kind: PreviewKind,
    #[serde(rename = "thumbnailUrl")]
    thumbnail_url: String,
    #[serde(rename = "sourceUrl")]
    source_url: Option<String>,
    #[serde(rename = "downloadPayload")]
    download_payload: Option<String>,
    #[serde(rename = "popupUrl")]
    popup_url: Option<String>,
}

/// 重ね表示の文言。ページからは受け取らない。
#[derive(Serialize)]
struct LayerLabels {
    enlarge: &'static str,
    download: &'static str,
    popup: &'static str,
    loading: &'static str,
    #[serde(rename = "loadFailed")]
    load_failed: &'static str,
    #[serde(rename = "playFailed")]
    play_failed: &'static str,
    close: &'static str,
}

#[derive(Serialize)]
struct LayerSpec {
    #[serde(flatten)]
    request: LayerRequest,
    labels: LayerLabels,
    /// 設定「拡大表示の動画の音を出す」。長押しメニューを出す時点の値で固定する（ページからは受け取らない）
    sound: bool,
}

/// 要求を検証して重ね表示の内容（JSON）を作る。Ok(None) は「設定が OFF なので何もしない」。
/// `sound` は保存済みの設定から読んだ値で、動画を音ありで再生するか（GIF は値にかかわらず Kotlin 側が無音にする）。
pub(crate) fn build_layer_spec(
    source_label: &str,
    payload: &str,
    enabled: bool,
    sound: bool,
    lang: UiLang,
) -> Result<Option<String>, String> {
    let from_column = source_label.starts_with(labels::COLUMN_PREFIX);
    if !from_column && !source_label.starts_with(labels::POPUP_PREFIX) {
        return Err("media preview is only available in columns and popups".to_string());
    }
    if !enabled {
        return Ok(None);
    }
    let mut request = parse_request(payload)?;
    let menu = request.mode == LayerMode::Menu;
    request.download_payload = request
        .download_payload
        .filter(|download| menu && is_downloadable(download));
    request.popup_url = request
        .popup_url
        .filter(|page| menu && from_column && validate_media_page_url(page).is_ok());
    serde_json::to_string(&LayerSpec {
        request,
        labels: layer_labels(lang),
        sound,
    })
    .map(Some)
    .map_err(|e| format!("failed to serialize media preview spec: {e}"))
}

/// 表示そのものに必要な値を読んで検証する。
fn parse_request(payload: &str) -> Result<LayerRequest, String> {
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err("media preview payload is too large".to_string());
    }
    // serde のエラーは読めなかった値を含むことがあるため、ページ由来の値を出さない固定の文言にする
    let request: LayerRequest =
        serde_json::from_str(payload).map_err(|_| "invalid media preview payload".to_string())?;
    if request.request_id > MAX_REQUEST_ID {
        return Err("media preview request id is out of range".to_string());
    }
    url::validate_media_urls(
        request.kind,
        &request.thumbnail_url,
        request.source_url.as_deref(),
    )?;
    let expected_mode = match request.kind {
        PreviewKind::Photo => LayerMode::Preview,
        PreviewKind::Video | PreviewKind::Gif => LayerMode::Menu,
    };
    if request.mode != expected_mode {
        return Err("media preview mode does not match the kind".to_string());
    }
    Ok(request)
}

/// ダウンロードの項目を出せる内容か。使えない場合は項目を出さないだけで、要求全体は失敗にしない。
fn is_downloadable(payload: &str) -> bool {
    serde_json::from_str::<AndroidVideoDownloadPayload>(payload).is_ok_and(|download| {
        (1..=MAX_DOWNLOAD_VARIANTS).contains(&download.variants.len())
            && download
                .variants
                .iter()
                .all(|variant| validate_variant_url(&variant.url).is_ok())
    })
}

fn layer_labels(lang: UiLang) -> LayerLabels {
    LayerLabels {
        enlarge: ui_text(UiText::MediaLayerEnlarge, lang),
        download: ui_text(UiText::MediaLayerDownload, lang),
        popup: ui_text(UiText::MediaLayerPopup, lang),
        loading: ui_text(UiText::MediaPreviewLoading, lang),
        load_failed: ui_text(UiText::MediaPreviewLoadFailed, lang),
        play_failed: ui_text(UiText::MediaPreviewPlayFailed, lang),
        close: ui_text(UiText::MediaLayerClose, lang),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const COLUMN: &str = "column-1";
    const POPUP: &str = "popup-1";
    const IMAGE: &str = "https://pbs.twimg.com/media/a?format=jpg&name=large";
    const VIDEO: &str = "https://video.twimg.com/amplify_video/1/a.mp4";
    const PAGE: &str = "https://x.com/user/status/1/video/1";

    fn photo_request() -> Value {
        json!({
            "requestId": 7,
            "mode": "preview",
            "kind": "photo",
            "thumbnailUrl": IMAGE,
            "sourceUrl": IMAGE,
            "downloadPayload": null,
            "popupUrl": null,
        })
    }

    fn download_payload(urls: &[&str]) -> String {
        let variants: Vec<Value> = urls
            .iter()
            .map(|url| json!({ "contentType": "video/mp4", "url": url, "bitrate": 1 }))
            .collect();
        json!({ "variants": variants, "suggestedFileName": "1" }).to_string()
    }

    fn video_request() -> Value {
        json!({
            "requestId": 8,
            "mode": "menu",
            "kind": "video",
            "thumbnailUrl": IMAGE,
            "sourceUrl": VIDEO,
            "downloadPayload": download_payload(&[VIDEO]),
            "popupUrl": PAGE,
        })
    }

    fn with(mut request: Value, key: &str, value: Value) -> Value {
        request[key] = value;
        request
    }

    fn build(label: &str, request: &Value) -> Result<Option<String>, String> {
        build_layer_spec(label, &request.to_string(), true, true, UiLang::Ja)
    }

    fn spec(label: &str, request: &Value) -> Value {
        let spec = build(label, request)
            .expect("要求は受け付けられる")
            .expect("内容が作られる");
        serde_json::from_str(&spec).expect("内容は json")
    }

    fn gif_request() -> Value {
        with(video_request(), "kind", json!("gif"))
    }

    fn build_with_sound(request: &Value, sound: bool) -> Value {
        let spec = build_layer_spec(COLUMN, &request.to_string(), true, sound, UiLang::Ja)
            .expect("要求は受け付けられる")
            .expect("内容が作られる");
        serde_json::from_str(&spec).expect("内容は json")
    }

    #[test]
    fn 重ね表示の内容に音の設定がそのまま含まれる() {
        for request in [photo_request(), video_request(), gif_request()] {
            for sound in [true, false] {
                assert_eq!(build_with_sound(&request, sound)["sound"], json!(sound));
            }
        }
    }

    #[test]
    fn ページが申告した音の値は使われない() {
        let request = with(video_request(), "sound", json!(false));

        assert_eq!(build_with_sound(&request, true)["sound"], json!(true));
    }

    #[test]
    fn 拡大表示がoffのときは長押ししても拡大表示と追加の項目が出ない() {
        for request in [photo_request(), video_request()] {
            let result = build_layer_spec(COLUMN, &request.to_string(), false, true, UiLang::Ja);

            assert_eq!(result, Ok(None));
        }
    }

    #[test]
    fn カラムとポップアップ以外からの要求は拒否する() {
        for label in ["main", "compose-1", "media-preview", "xcolumn-1", ""] {
            assert!(build(label, &photo_request()).is_err(), "{label}");
        }
        assert!(build(COLUMN, &photo_request()).is_ok());
        assert!(build(POPUP, &photo_request()).is_ok());
    }

    #[test]
    fn 画像の要求は同じ内容に文言と音の設定を足して返す() {
        let mut result = spec(COLUMN, &photo_request());

        let labels = result.as_object_mut().and_then(|o| o.remove("labels"));
        let sound = result.as_object_mut().and_then(|o| o.remove("sound"));

        assert!(labels.is_some());
        assert!(sound.is_some());
        assert_eq!(result, photo_request());
    }

    #[test]
    fn 動画とgifのメニューの要求はダウンロードとポップアップを残す() {
        for kind in ["video", "gif"] {
            let request = with(video_request(), "kind", json!(kind));

            let result = spec(COLUMN, &request);

            assert_eq!(result["mode"], "menu");
            assert_eq!(result["kind"], kind);
            assert_eq!(result["sourceUrl"], VIDEO);
            assert_eq!(result["downloadPayload"], request["downloadPayload"]);
            assert_eq!(result["popupUrl"], PAGE);
        }
    }

    #[test]
    fn 再生用データの無い動画も受け付ける() {
        let request = with(video_request(), "sourceUrl", Value::Null);

        assert_eq!(spec(COLUMN, &request)["sourceUrl"], Value::Null);
    }

    #[test]
    fn 許可していないurlの要求は拒否する() {
        for request in [
            with(
                photo_request(),
                "thumbnailUrl",
                json!("https://example.com/a"),
            ),
            with(photo_request(), "sourceUrl", json!(VIDEO)),
            with(photo_request(), "sourceUrl", Value::Null),
            with(video_request(), "sourceUrl", json!(IMAGE)),
        ] {
            assert!(build(COLUMN, &request).is_err(), "{request}");
        }
    }

    #[test]
    fn 表示の仕方と種類が食い違う要求は拒否する() {
        for request in [
            with(photo_request(), "mode", json!("menu")),
            with(video_request(), "mode", json!("preview")),
            with(
                with(video_request(), "kind", json!("gif")),
                "mode",
                json!("preview"),
            ),
        ] {
            assert!(build(COLUMN, &request).is_err(), "{request}");
        }
    }

    #[test]
    fn 読めない要求は拒否する() {
        for payload in ["", "{", "{}", "[]"] {
            let result = build_layer_spec(COLUMN, payload, true, true, UiLang::Ja);

            assert!(result.is_err(), "{payload}");
        }
    }

    #[test]
    fn 読めない要求のエラーにページ由来の値を含めない() {
        let marker = "SECRET_MARKER_VALUE";
        for request in [
            with(photo_request(), "mode", json!(marker)),
            with(photo_request(), "kind", json!(marker)),
            with(photo_request(), "requestId", json!(marker)),
            with(photo_request(), "thumbnailUrl", json!({ marker: 1 })),
        ] {
            let error = build(COLUMN, &request).expect_err("読めない要求は拒否される");

            assert!(!error.contains(marker), "{error}");
        }
        let broken = format!("{{\"{marker}\": ");
        let error = build_layer_spec(COLUMN, &broken, true, true, UiLang::Ja)
            .expect_err("壊れた要求は拒否される");
        assert!(!error.contains(marker), "{error}");
    }

    #[test]
    fn 大きすぎる要求は拒否する() {
        let payload = photo_request().to_string();
        let longest = format!("{payload}{}", " ".repeat(65_536 - payload.len()));

        assert!(build_layer_spec(COLUMN, &longest, true, true, UiLang::Ja).is_ok());
        assert!(build_layer_spec(COLUMN, &format!("{longest} "), true, true, UiLang::Ja).is_err());
    }

    #[test]
    fn 要求番号はjavascriptで正確に表せる整数までにする() {
        let largest = with(
            photo_request(),
            "requestId",
            json!(9_007_199_254_740_991_u64),
        );
        let too_large = with(
            photo_request(),
            "requestId",
            json!(9_007_199_254_740_992_u64),
        );

        assert!(build(COLUMN, &largest).is_ok());
        assert!(build(COLUMN, &too_large).is_err());
    }

    #[test]
    fn ダウンロードできない内容は項目だけを落とす() {
        let many = vec![VIDEO; 33];
        for download in [
            download_payload(&["https://example.com/a.mp4"]),
            download_payload(&[VIDEO, "http://video.twimg.com/a.mp4"]),
            download_payload(&[]),
            download_payload(&many),
            "{".to_string(),
            r#"{"variants":[]}"#.to_string(),
        ] {
            let request = with(video_request(), "downloadPayload", json!(download));

            let result = spec(COLUMN, &request);

            assert_eq!(result["downloadPayload"], Value::Null, "{download}");
            assert_eq!(result["popupUrl"], PAGE);
        }
        let limit = download_payload(&vec![VIDEO; 32]);
        let request = with(video_request(), "downloadPayload", json!(limit));
        assert_eq!(spec(COLUMN, &request)["downloadPayload"], json!(limit));
    }

    #[test]
    fn ポップアップで開けない場合は項目だけを落とす() {
        let from_popup = spec(POPUP, &video_request());
        assert_eq!(from_popup["popupUrl"], Value::Null);
        assert_ne!(from_popup["downloadPayload"], Value::Null);

        for page in [
            "https://example.com/user/status/1/video/1",
            "https://x.com/user",
        ] {
            let request = with(video_request(), "popupUrl", json!(page));
            assert_eq!(spec(COLUMN, &request)["popupUrl"], Value::Null, "{page}");
        }
    }

    #[test]
    fn 画像の拡大表示にはダウンロードとポップアップを付けない() {
        let request = with(
            with(
                photo_request(),
                "downloadPayload",
                json!(download_payload(&[VIDEO])),
            ),
            "popupUrl",
            json!(PAGE),
        );

        let result = spec(COLUMN, &request);

        assert_eq!(result["downloadPayload"], Value::Null);
        assert_eq!(result["popupUrl"], Value::Null);
    }

    fn labels_in(lang: UiLang) -> Value {
        let spec = build_layer_spec(COLUMN, &video_request().to_string(), true, true, lang)
            .expect("要求は受け付けられる")
            .expect("内容が作られる");
        serde_json::from_str::<Value>(&spec).expect("内容は json")["labels"].clone()
    }

    #[test]
    fn 文言は表示言語に従う_日本語() {
        assert_eq!(
            labels_in(UiLang::Ja),
            json!({
                "enlarge": "拡大表示",
                "download": "動画をダウンロード",
                "popup": "動画をポップアップで表示",
                "loading": "読み込み中",
                "loadFailed": "読み込めませんでした",
                "playFailed": "再生できません",
                "close": "閉じる",
            })
        );
    }

    #[test]
    fn 文言は表示言語に従う_英語() {
        assert_eq!(
            labels_in(UiLang::En),
            json!({
                "enlarge": "Enlarge",
                "download": "Download video",
                "popup": "Show video in popup",
                "loading": "Loading",
                "loadFailed": "Couldn’t load",
                "playFailed": "Can’t play this video",
                "close": "Close",
            })
        );
    }
}
