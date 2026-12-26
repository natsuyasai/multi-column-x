//! 拡大表示ウィンドウのページ（独自プロトコルの固定の内容）と、ページとのやり取り。
//! ページには IPC 権限を与えないため、指示は eval で送り、結果は document.title で受け取る。

use serde::Serialize;
use tauri::http::{header, Response, StatusCode};
use tauri::Url;

use super::state::{PageEvent, PreviewContent};
use super::PreviewKind;
use crate::commands::ui_language::{ui_text, UiLang, UiText};
use crate::ipc_constants::labels;

pub(crate) const SCHEME: &str = "mcxpreview";
pub(super) const PAGE_URL: &str = "mcxpreview://localhost/";
/// Windows（WebView2）で独自プロトコルが置き換わった後の拡大ページの URL。
const WINDOWS_PAGE_URL: &str = "http://mcxpreview.localhost/";
/// 拡大ページだけに付ける CSP。X のメディア配信以外は何も読み込めない。
const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src https://pbs.twimg.com; media-src https://video.twimg.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const TITLE_PREFIX: &str = "mcx";
/// 通知される画像・動画の画素数の上限。
const MAX_MEDIA_PIXELS: f64 = 100_000.0;

/// 拡大ページに表示する文言。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PreviewLabels {
    pub loading: &'static str,
    #[serde(rename = "loadFailed")]
    pub load_failed: &'static str,
    #[serde(rename = "playFailed")]
    pub play_failed: &'static str,
}

/// 表示言語の拡大ページの文言。呼び出し元（X のページ）からは受け取らない。
pub(super) fn preview_labels(lang: UiLang) -> PreviewLabels {
    PreviewLabels {
        loading: ui_text(UiText::MediaPreviewLoading, lang),
        load_failed: ui_text(UiText::MediaPreviewLoadFailed, lang),
        play_failed: ui_text(UiText::MediaPreviewPlayFailed, lang),
    }
}

/// 拡大ページからのタイトル通知。
#[derive(Debug, Clone, PartialEq)]
pub(super) struct PageNotice {
    pub generation: u64,
    /// この描画でそれまでに起きた出来事（起きた順）
    pub events: Vec<PageEvent>,
    /// ページの `document.visibilityState`（不具合の切り分け用にログへ出す）
    pub visibility: String,
}

/// `mcx:<generation>:<events>:<thumbWidth>:<thumbHeight>:<sourceWidth>:<sourceHeight>:<seq>:<visibility>`
/// を解析する。`<events>` はその描画でそれまでに起きた出来事を、起きた順に `+` でつないだもの。
/// タイトルは処理の時点の値しか読めないため、ページは毎回すべてを知らせ直す。
pub(super) fn parse_title(title: &str) -> Option<PageNotice> {
    let fields: Vec<&str> = title.split(':').collect();
    let &[TITLE_PREFIX, generation, names, thumbnail_width, thumbnail_height, source_width, source_height, _sequence, visibility] =
        fields.as_slice()
    else {
        return None;
    };
    let generation = generation.parse().ok()?;
    let thumbnail = (parse_size(thumbnail_width)?, parse_size(thumbnail_height)?);
    let source = (parse_size(source_width)?, parse_size(source_height)?);
    let events = names
        .split('+')
        .map(|name| parse_event(name, thumbnail, source))
        .collect::<Option<Vec<_>>>()?;
    Some(PageNotice {
        generation,
        events,
        visibility: visibility.to_string(),
    })
}

fn parse_event(name: &str, thumbnail: (f64, f64), source: (f64, f64)) -> Option<PageEvent> {
    match name {
        "ready" => Some(PageEvent::Ready),
        "received" => Some(PageEvent::Received),
        "thumb" => Some(PageEvent::Thumb(thumbnail)),
        "thumbError" => Some(PageEvent::ThumbError),
        "full" => Some(PageEvent::Full(source)),
        "fullError" => Some(PageEvent::FullError),
        "playing" => Some(PageEvent::Playing(source)),
        "playError" => Some(PageEvent::PlayError),
        _ => None,
    }
}

fn parse_size(value: &str) -> Option<f64> {
    value
        .parse::<f64>()
        .ok()
        .filter(|size| (0.0..=MAX_MEDIA_PIXELS).contains(size))
}

/// 独自プロトコルへのリクエストに応える。独自プロトコルはすべての WebView に登録されるため、
/// 固定の内容は拡大表示ウィンドウからの要求にだけ返す。リクエストで状態は変えない。
pub(crate) fn respond(webview_label: &str, path: &str) -> Response<Vec<u8>> {
    if webview_label != labels::MEDIA_PREVIEW {
        return not_found();
    }
    match path {
        "/" => content("text/html; charset=utf-8", include_str!("page.html")),
        "/page.js" => content(
            "text/javascript; charset=utf-8",
            include_str!("../../inject/media_preview_page.js"),
        ),
        "/page.css" => content("text/css; charset=utf-8", include_str!("page.css")),
        _ => not_found(),
    }
}

fn not_found() -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = StatusCode::NOT_FOUND;
    response
}

fn content(content_type: &str, body: &str) -> Response<Vec<u8>> {
    let mut response = Response::new(body.as_bytes().to_vec());
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, content_type),
        (header::CONTENT_SECURITY_POLICY, PAGE_CSP),
        // このページの由来を動画・画像の配信元へ送らない
        (header::REFERRER_POLICY, "no-referrer"),
    ] {
        if let Ok(value) = header::HeaderValue::from_str(value) {
            headers.insert(name, value);
        }
    }
    response
}

/// 拡大ウィンドウで開いてよい URL（拡大ページ自身）かを判定する。
pub(super) fn is_preview_page_url(url: &Url) -> bool {
    is_page_url_for(url, cfg!(windows))
}

/// Windows ではない OS で `http://mcxpreview.localhost/` はネットワーク上の別のページになるため、
/// OS ごとに使われる形だけを許可する。
fn is_page_url_for(url: &Url, is_windows: bool) -> bool {
    let page_url = if is_windows {
        WINDOWS_PAGE_URL
    } else {
        PAGE_URL
    };
    url.as_str() == page_url
}

/// ページの中身を消して音を止める指示。
pub(super) const CLEAR_SCRIPT: &str = "window.__mcxPreviewPage&&window.__mcxPreviewPage.clear();";

/// 描画の指示を受け取ったことを知らせるタイトルの、`visibility` より前の部分。
fn received_title(generation: u64) -> String {
    format!("{TITLE_PREFIX}:{generation}:received:0:0:0:0:0:")
}

/// 内容を描画させる指示。ページは読み込めるまで何も知らせないため、受け取ったことも先に知らせさせる
/// （読み込みが遅いことと、ページが動いていないことを区別するため）。
/// 同じ描画の通知が既にあれば、まだ読まれていない出来事を消さないよう上書きしない。
/// 値は JSON として埋め込み、文字列の組み立てに生の値を混ぜない。
pub(super) fn render_script(generation: u64, content: &PreviewContent) -> Result<String, String> {
    let payload = serde_json::to_string(&PagePayload {
        generation,
        kind: content.kind,
        thumbnail_url: &content.thumbnail_url,
        source_url: content.source_url.as_deref(),
        labels: &content.labels,
        sound: content.sound,
    })
    .map_err(|e| e.to_string())?;
    Ok(format!(
        "if(window.__mcxPreviewPage){{\
         if(!document.title.startsWith(\"{TITLE_PREFIX}:{generation}:\"))\
         document.title=\"{}\"+document.visibilityState;\
         window.__mcxPreviewPage.render({payload});}}",
        received_title(generation)
    ))
}

/// ページの `McxPreviewPagePayload` に対応する値。
#[derive(Serialize)]
struct PagePayload<'a> {
    generation: u64,
    kind: PreviewKind,
    #[serde(rename = "thumbnailUrl")]
    thumbnail_url: &'a str,
    #[serde(rename = "sourceUrl")]
    source_url: Option<&'a str>,
    labels: &'a PreviewLabels,
    /// 動画を音ありで再生するか。GIF は値にかかわらずページが無音にする
    sound: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header_of<'a>(response: &'a Response<Vec<u8>>, name: &str) -> Option<&'a str> {
        response.headers().get(name).and_then(|v| v.to_str().ok())
    }

    /// 描画の指示から、render に渡す JSON を取り出す。
    fn payload_of(script: &str) -> &str {
        script
            .split_once("window.__mcxPreviewPage.render(")
            .and_then(|(_, rest)| rest.strip_suffix(");}"))
            .expect("render の呼び出し")
    }

    #[test]
    fn 描画の指示は受け取ったことをその世代の通知として知らせさせる() {
        let content = PreviewContent {
            kind: PreviewKind::Photo,
            thumbnail_url: "https://pbs.twimg.com/a".to_string(),
            source_url: None,
            labels: preview_labels(UiLang::Ja),
            sound: true,
        };

        let script = render_script(7, &content).expect("組み立てられる");

        // ページのスクリプトが無い（読み込み前・エラーページ）なら何も知らせない
        assert!(script.starts_with(
            r#"if(window.__mcxPreviewPage){if(!document.title.startsWith("mcx:7:"))document.title="mcx:7:received:"#
        ));
        assert!(script.contains(&received_title(7)));
        assert_eq!(
            parse_title(&format!("{}visible", received_title(7))),
            Some(PageNotice {
                generation: 7,
                events: vec![PageEvent::Received],
                visibility: "visible".to_string(),
            })
        );
    }

    #[test]
    fn ページの通知から世代と出来事と画素数を読み取る() {
        assert_eq!(
            parse_title("mcx:3:thumb:680:453:0:0:2:visible"),
            Some(PageNotice {
                generation: 3,
                events: vec![PageEvent::Thumb((680.0, 453.0))],
                visibility: "visible".to_string(),
            })
        );
        for (name, expected) in [
            ("ready", PageEvent::Ready),
            ("received", PageEvent::Received),
            ("thumb", PageEvent::Thumb((1.0, 2.0))),
            ("thumbError", PageEvent::ThumbError),
            ("full", PageEvent::Full((3.0, 4.0))),
            ("fullError", PageEvent::FullError),
            ("playing", PageEvent::Playing((3.0, 4.0))),
            ("playError", PageEvent::PlayError),
        ] {
            let notice = parse_title(&format!("mcx:1:{name}:1:2:3:4:9:hidden"));
            assert_eq!(notice.map(|n| n.events), Some(vec![expected]), "{name}");
        }
    }

    #[test]
    fn 累積の通知からそれまでに起きた出来事を起きた順に読み取る() {
        let notice = parse_title("mcx:3:thumb+playing+playError:680:453:1280:720:5:visible");

        assert_eq!(
            notice.map(|n| n.events),
            Some(vec![
                PageEvent::Thumb((680.0, 453.0)),
                PageEvent::Playing((1280.0, 720.0)),
                PageEvent::PlayError,
            ])
        );
    }

    #[test]
    fn 形式の違うタイトルや不正な値は通知として扱わない() {
        for title in [
            "",
            "http://mcxpreview.localhost/",
            "other:1:thumb:1:2:0:0:0:visible",
            "mcx:x:thumb:1:2:0:0:0:visible",
            "mcx:-1:thumb:1:2:0:0:0:visible",
            "mcx:1:unknown:1:2:0:0:0:visible",
            "mcx:1::1:2:0:0:0:visible",
            "mcx:1:thumb+unknown:1:2:0:0:0:visible",
            "mcx:1:thumb+:1:2:0:0:0:visible",
            "mcx:1:thumb:1:2:0:0:0",
            "mcx:1:thumb:1:2:0:0:0:visible:extra",
            "mcx:1:thumb:abc:2:0:0:0:visible",
            "mcx:1:thumb:1:-2:0:0:0:visible",
            "mcx:1:thumb:NaN:2:0:0:0:visible",
            "mcx:1:thumb:inf:2:0:0:0:visible",
            "mcx:1:thumb:100001:2:0:0:0:visible",
            "mcx:1:full:1:2:abc:0:0:visible",
            "mcx:1:full:1:2:0:100001:0:visible",
        ] {
            assert_eq!(parse_title(title), None, "{title}");
        }
    }

    #[test]
    fn 拡大ページの文言は表示言語に従う() {
        assert_eq!(
            preview_labels(UiLang::Ja),
            PreviewLabels {
                loading: "読み込み中",
                load_failed: "読み込めませんでした",
                play_failed: "再生できません",
            }
        );
        assert_eq!(
            preview_labels(UiLang::En),
            PreviewLabels {
                loading: "Loading",
                load_failed: "Couldn’t load",
                play_failed: "Can’t play this video",
            }
        );
    }

    #[test]
    fn 拡大ページはx以外の読み込みを許さないcspつきのhtmlを返す() {
        let response = respond(labels::MEDIA_PREVIEW, "/");

        assert_eq!(response.status(), 200);
        assert_eq!(
            header_of(&response, "content-type"),
            Some("text/html; charset=utf-8")
        );
        let csp = header_of(&response, "content-security-policy").expect("CSP がある");
        assert_eq!(csp, PAGE_CSP);
        for directive in [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self'",
            "img-src https://pbs.twimg.com",
            "media-src https://video.twimg.com",
        ] {
            assert!(csp.split("; ").any(|d| d == directive), "{directive}");
        }
        assert_eq!(header_of(&response, "referrer-policy"), Some("no-referrer"));
        let html = String::from_utf8(response.into_body()).unwrap();
        assert!(html.contains(r#"<script src="/page.js" defer></script>"#));
        assert!(html.contains(r#"<link rel="stylesheet" href="/page.css" />"#));
        assert!(
            !html.contains("<style"),
            "インラインの style は CSP で使えない"
        );
    }

    #[test]
    fn 拡大ページのスクリプトとスタイルを返しほかのパスは404にする() {
        for (path, content_type) in [
            ("/page.js", "text/javascript; charset=utf-8"),
            ("/page.css", "text/css; charset=utf-8"),
        ] {
            let response = respond(labels::MEDIA_PREVIEW, path);
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(header_of(&response, "content-type"), Some(content_type));
            assert!(!response.body().is_empty(), "{path}");
        }
        let page_script = respond(labels::MEDIA_PREVIEW, "/page.js");
        let script = String::from_utf8(page_script.into_body()).unwrap();
        assert!(script.contains("__mcxPreviewPage"));
        for path in ["/other", "/page.html", "//", "/../page.js", ""] {
            let response = respond(labels::MEDIA_PREVIEW, path);
            assert_eq!(response.status(), 404, "{path}");
            assert!(response.body().is_empty(), "{path}");
        }
    }

    #[test]
    fn 拡大ページの内容は拡大表示ウィンドウからの要求にだけ返す() {
        for label in [
            "main",
            "column-a",
            "popup-a",
            "compose-a",
            "media-preview2",
            "",
        ] {
            for path in ["/", "/page.js", "/page.css"] {
                let response = respond(label, path);

                assert_eq!(response.status(), 404, "{label} {path}");
                assert!(response.body().is_empty(), "{label} {path}");
            }
        }
    }

    #[test]
    fn 拡大ページのurlはそのosで使われる形だけを許可する() {
        let allowed =
            |url: &str, is_windows: bool| is_page_url_for(&url.parse().expect("URL"), is_windows);

        // Windows の WebView2 では独自プロトコルが http の形に置き換わる
        assert!(allowed("http://mcxpreview.localhost/", true));
        assert!(!allowed("mcxpreview://localhost/", true));
        // ほかの OS の http の形はネットワークへ出る別のページになる
        assert!(allowed("mcxpreview://localhost/", false));
        assert!(!allowed("http://mcxpreview.localhost/", false));
    }

    #[test]
    fn 拡大ウィンドウは拡大ページ以外へ移動できない() {
        for url in [
            "https://x.com/home",
            "https://mcxpreview.localhost/",
            "http://mcxpreview.localhost/page.js",
            "http://mcxpreview.localhost/?a=1",
            "http://mcxpreview.localhost:8080/",
            "http://mcxpreview.localhost.example.com/",
            "mcxpreview://localhost/page.js",
            "mcxpreview://example.com/",
            "about:blank",
        ] {
            let url: Url = url.parse().expect("URL");
            assert!(!is_page_url_for(&url, true), "{url}");
            assert!(!is_page_url_for(&url, false), "{url}");
        }
        let own = if cfg!(windows) {
            WINDOWS_PAGE_URL
        } else {
            PAGE_URL
        };
        assert!(is_preview_page_url(&own.parse().expect("URL")));
    }

    #[test]
    fn 描画の指示は値をjsonとして埋め込む() {
        let content = PreviewContent {
            kind: PreviewKind::Gif,
            thumbnail_url: "https://pbs.twimg.com/a\");alert(1);//".to_string(),
            source_url: None,
            labels: PreviewLabels {
                loading: "読み込み中",
                load_failed: "</script>",
                play_failed: "\\",
            },
            sound: true,
        };

        let script = render_script(7, &content).expect("組み立てられる");

        let payload = payload_of(&script);
        let value: serde_json::Value = serde_json::from_str(payload).expect("JSON");
        assert_eq!(
            value,
            serde_json::json!({
                "generation": 7,
                "kind": "gif",
                "thumbnailUrl": "https://pbs.twimg.com/a\");alert(1);//",
                "sourceUrl": null,
                "labels": {
                    "loading": "読み込み中",
                    "loadFailed": "</script>",
                    "playFailed": "\\"
                },
                "sound": true
            })
        );
    }

    #[test]
    fn 描画の指示に音の設定が含まれる() {
        for sound in [true, false] {
            let content = PreviewContent {
                kind: PreviewKind::Video,
                thumbnail_url: "https://pbs.twimg.com/a".to_string(),
                source_url: Some("https://video.twimg.com/a.mp4".to_string()),
                labels: PreviewLabels {
                    loading: "l",
                    load_failed: "f",
                    play_failed: "p",
                },
                sound,
            };

            let script = render_script(1, &content).expect("組み立てられる");

            let payload = payload_of(&script);
            let value: serde_json::Value = serde_json::from_str(payload).expect("JSON");
            assert_eq!(value["sound"], serde_json::json!(sound));
        }
    }
}
