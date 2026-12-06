//! 拡大表示に読み込ませる URL の検証。

use url::Url;

use super::PreviewKind;
use crate::video::ALLOWED_VIDEO_HOST;

const IMAGE_HOST: &str = "pbs.twimg.com";
const MAX_URL_LENGTH: usize = 2048;

/// 画像（サムネイル・高解像度画像）として読み込める URL かを判定する。
pub(crate) fn is_allowed_image_url(url: &str) -> bool {
    is_allowed_url(url, IMAGE_HOST)
}

fn is_allowed_url(url: &str, host: &str) -> bool {
    url.len() <= MAX_URL_LENGTH
        && Url::parse(url)
            .is_ok_and(|parsed| is_plain_https(&parsed) && parsed.host_str() == Some(host))
}

/// https で、ポート指定もユーザー情報も持たない URL かを判定する。
fn is_plain_https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

/// 動画（動画と GIF の再生用データ）として読み込める URL かを判定する。
pub(crate) fn is_allowed_video_url(url: &str) -> bool {
    is_allowed_url(url, ALLOWED_VIDEO_HOST)
}

/// 種類に応じて、サムネイルと再生用データ（高解像度画像）の URL を検証する。
pub(crate) fn validate_media_urls(
    kind: PreviewKind,
    thumbnail_url: &str,
    source_url: Option<&str>,
) -> Result<(), String> {
    if !is_allowed_image_url(thumbnail_url) {
        return Err("thumbnail url is not allowed".to_string());
    }
    let is_allowed_source: fn(&str) -> bool = match kind {
        PreviewKind::Photo => is_allowed_image_url,
        PreviewKind::Video | PreviewKind::Gif => is_allowed_video_url,
    };
    match source_url {
        Some(url) if is_allowed_source(url) => Ok(()),
        Some(_) => Err("source url is not allowed".to_string()),
        None if kind == PreviewKind::Photo => Err("source url is required for a photo".to_string()),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const IMAGE: &str = "https://pbs.twimg.com/media/a?format=jpg&name=small";
    const VIDEO: &str = "https://video.twimg.com/tweet_video/a.mp4";

    #[test]
    fn xの画像配信ホストのhttpsのurlは画像として許可する() {
        assert!(is_allowed_image_url(
            "https://pbs.twimg.com/media/abc?format=jpg&name=large"
        ));
    }

    #[test]
    fn 別のホストや似たホストの画像は許可しない() {
        for url in [
            "https://example.com/media/abc.jpg",
            "https://video.twimg.com/media/abc.jpg",
            "https://pbs.twimg.com.example.com/media/abc.jpg",
            "https://evilpbs.twimg.com/media/abc.jpg",
            "https://sub.pbs.twimg.com/media/abc.jpg",
            "abc.jpg",
        ] {
            assert!(!is_allowed_image_url(url), "{url}");
        }
    }

    #[test]
    fn httpsでない画像のurlは許可しない() {
        for url in [
            "http://pbs.twimg.com/media/abc.jpg",
            "ftp://pbs.twimg.com/media/abc.jpg",
        ] {
            assert!(!is_allowed_image_url(url), "{url}");
        }
    }

    #[test]
    fn ポート指定やユーザー情報のあるurlは許可しない() {
        for url in [
            "https://pbs.twimg.com:8443/media/abc.jpg",
            "https://user@pbs.twimg.com/media/abc.jpg",
            "https://user:pass@pbs.twimg.com/media/abc.jpg",
            "https://:pass@pbs.twimg.com/media/abc.jpg",
        ] {
            assert!(!is_allowed_image_url(url), "{url}");
        }
    }

    #[test]
    fn urlは2048文字まで許可し超えると許可しない() {
        let base = "https://pbs.twimg.com/media/";
        let longest = format!("{base}{}", "a".repeat(2048 - base.len()));

        assert!(is_allowed_image_url(&longest));
        assert!(!is_allowed_image_url(&format!("{longest}a")));
    }

    #[test]
    fn 動画はxの動画配信ホストだけを許可し画像ホストは許可しない() {
        assert!(is_allowed_video_url(
            "https://video.twimg.com/ext_tw_video/1/pu/vid/720x1280/a.mp4?tag=12"
        ));
        assert!(!is_allowed_video_url("https://pbs.twimg.com/media/a.mp4"));
        assert!(!is_allowed_video_url(
            "https://video.twimg.com.example.com/a.mp4"
        ));
        assert!(!is_allowed_video_url("http://video.twimg.com/a.mp4"));
    }

    #[test]
    fn 写真は高解像度のurlが必須で動画とgifは省略できる() {
        assert!(validate_media_urls(PreviewKind::Photo, IMAGE, Some(IMAGE)).is_ok());
        assert!(validate_media_urls(PreviewKind::Photo, IMAGE, None).is_err());
        assert!(validate_media_urls(PreviewKind::Video, IMAGE, None).is_ok());
        assert!(validate_media_urls(PreviewKind::Gif, IMAGE, None).is_ok());
    }

    #[test]
    fn 種類に合わないホストのurlは拒否する() {
        for (kind, thumbnail, source) in [
            (PreviewKind::Photo, VIDEO, Some(IMAGE)),
            (PreviewKind::Photo, IMAGE, Some(VIDEO)),
            (PreviewKind::Video, VIDEO, Some(VIDEO)),
            (PreviewKind::Video, IMAGE, Some(IMAGE)),
            (PreviewKind::Gif, IMAGE, Some(IMAGE)),
        ] {
            let result = validate_media_urls(kind, thumbnail, source);
            assert!(result.is_err(), "{kind:?} {thumbnail} {source:?}");
        }
        assert!(validate_media_urls(PreviewKind::Video, IMAGE, Some(VIDEO)).is_ok());
        assert!(validate_media_urls(PreviewKind::Gif, IMAGE, Some(VIDEO)).is_ok());
    }
}
