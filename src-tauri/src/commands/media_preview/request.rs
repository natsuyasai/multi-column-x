//! 表示要求（カラム・ポップアップの inject から届く値）とその検証。

use std::ops::RangeInclusive;

use serde::{Deserialize, Serialize};

use super::layout::Rect;
use super::{url, PreviewKind};
use crate::ipc_constants::labels;

/// ポインタと元のメディアの位置（呼び出し元ページの CSS px）。
const COORDINATE_RANGE: RangeInclusive<f64> = -20000.0..=20000.0;
/// ポインタが元のメディアからこの距離（CSS px）までは丸め誤差として乗っていると扱う。
const POINTER_TOLERANCE: f64 = 4.0;
const DEVICE_PIXEL_RATIO_RANGE: RangeInclusive<f64> = 0.25..=8.0;
const MEDIA_SIZE_RANGE: RangeInclusive<f64> = 1.0..=20000.0;
/// 0 は画素数が分からないことを表す。
const NATURAL_SIZE_RANGE: RangeInclusive<f64> = 0.0..=20000.0;

const MAX_LABEL_CHARS: usize = 200;

/// 拡大ページに表示する文言（呼び出し元が表示言語で用意する）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewLabels {
    pub loading: String,
    #[serde(rename = "loadFailed")]
    pub load_failed: String,
    #[serde(rename = "playFailed")]
    pub play_failed: String,
}

/// `show_media_preview` の要求。座標と大きさは呼び出し元ページの CSS px。
#[derive(Debug, Clone, Deserialize)]
pub struct ShowMediaPreviewRequest {
    #[serde(rename = "requestId")]
    pub request_id: u64,
    pub kind: PreviewKind,
    #[serde(rename = "thumbnailUrl")]
    pub thumbnail_url: String,
    #[serde(rename = "sourceUrl", default)]
    pub source_url: Option<String>,
    #[serde(rename = "pointerX")]
    pub pointer_x: f64,
    #[serde(rename = "pointerY")]
    pub pointer_y: f64,
    /// 元のメディアのうち画面内に見えている部分
    #[serde(rename = "mediaX")]
    pub media_x: f64,
    #[serde(rename = "mediaY")]
    pub media_y: f64,
    #[serde(rename = "mediaWidth")]
    pub media_width: f64,
    #[serde(rename = "mediaHeight")]
    pub media_height: f64,
    #[serde(rename = "devicePixelRatio")]
    pub device_pixel_ratio: f64,
    /// サムネイル画像の画素数（不明なら 0）
    #[serde(rename = "naturalWidth")]
    pub natural_width: f64,
    #[serde(rename = "naturalHeight")]
    pub natural_height: f64,
    pub labels: PreviewLabels,
    /// 表示の待ち時間を数え始めた時刻（UNIX 時刻のミリ秒）
    #[serde(rename = "waitStartedAt")]
    pub wait_started_at: u64,
}

/// 要求の値が拡大表示に使える範囲にあるかを検証する。
pub(super) fn validate_request(request: &ShowMediaPreviewRequest) -> Result<(), String> {
    let coordinates = [
        request.pointer_x,
        request.pointer_y,
        request.media_x,
        request.media_y,
    ];
    // 有限でない値もこの範囲に含まれない
    ensure(
        coordinates
            .iter()
            .all(|value| COORDINATE_RANGE.contains(value)),
        "coordinates are out of range",
    )?;
    ensure(
        DEVICE_PIXEL_RATIO_RANGE.contains(&request.device_pixel_ratio),
        "devicePixelRatio is out of range",
    )?;
    ensure(
        [request.media_width, request.media_height]
            .iter()
            .all(|size| MEDIA_SIZE_RANGE.contains(size)),
        "media size is out of range",
    )?;
    ensure(
        request.is_pointer_on_media(),
        "the pointer must be on the media",
    )?;
    ensure(
        [request.natural_width, request.natural_height]
            .iter()
            .all(|size| NATURAL_SIZE_RANGE.contains(size)),
        "natural size is out of range",
    )?;
    let labels = &request.labels;
    ensure(
        [&labels.loading, &labels.load_failed, &labels.play_failed]
            .iter()
            .all(|label| label.chars().count() <= MAX_LABEL_CHARS),
        "label is too long",
    )?;
    url::validate_media_urls(
        request.kind,
        &request.thumbnail_url,
        request.source_url.as_deref(),
    )
}

impl ShowMediaPreviewRequest {
    fn is_pointer_on_media(&self) -> bool {
        let is_within = |pointer: f64, start: f64, length: f64| {
            (start - POINTER_TOLERANCE..=start + length + POINTER_TOLERANCE).contains(&pointer)
        };
        is_within(self.pointer_x, self.media_x, self.media_width)
            && is_within(self.pointer_y, self.media_y, self.media_height)
    }

    /// 元のメディアの矩形（物理ピクセルのデスクトップ座標）。`cursor` は現在のカーソル位置。
    pub(super) fn media_rect(&self, cursor: (f64, f64)) -> Rect {
        let ratio = self.device_pixel_ratio;
        Rect::new(
            cursor.0 + (self.media_x - self.pointer_x) * ratio,
            cursor.1 + (self.media_y - self.pointer_y) * ratio,
            self.media_width * ratio,
            self.media_height * ratio,
        )
    }

    /// 配置に使う画素数。
    pub(super) fn effective_natural(&self) -> (f64, f64) {
        if self.natural_width > 0.0 && self.natural_height > 0.0 {
            (self.natural_width, self.natural_height)
        } else {
            (self.media_width, self.media_height)
        }
    }
}

fn ensure(condition: bool, message: &str) -> Result<(), String> {
    if condition {
        Ok(())
    } else {
        Err(message.to_string())
    }
}

/// 拡大表示を要求できる呼び出し元かを判定し、設定が有効なら true を返す。
/// 設定は呼び出しのたびに渡すこと（OFF にした設定を開いたままのポップアップにも効かせる）。
pub(super) fn accepts_show(caller_label: &str, enabled: bool) -> Result<bool, String> {
    ensure_preview_caller(caller_label)?;
    Ok(enabled)
}

/// 拡大表示のコマンドを呼べるのはカラムとポップアップだけ。
pub(super) fn ensure_preview_caller(caller_label: &str) -> Result<(), String> {
    if caller_label.starts_with(labels::COLUMN_PREFIX)
        || caller_label.starts_with(labels::POPUP_PREFIX)
    {
        Ok(())
    } else {
        Err("forbidden: caller must be a column or popup window".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> ShowMediaPreviewRequest {
        serde_json::from_value(serde_json::json!({
            "requestId": 1_700_000_000_000_u64,
            "kind": "photo",
            "thumbnailUrl": "https://pbs.twimg.com/media/a?format=jpg&name=small",
            "sourceUrl": "https://pbs.twimg.com/media/a?format=jpg&name=large",
            "pointerX": 150.0,
            "pointerY": 220,
            "mediaX": 100,
            "mediaY": 200,
            "mediaWidth": 300,
            "mediaHeight": 150,
            "devicePixelRatio": 1.5,
            "naturalWidth": 680,
            "naturalHeight": 340,
            "labels": { "loading": "読み込み中", "loadFailed": "失敗", "playFailed": "不可" },
            "waitStartedAt": 1_700_000_000_000_u64,
        }))
        .expect("inject の送る形の要求を受け取れる")
    }

    fn rejects(change: impl FnOnce(&mut ShowMediaPreviewRequest)) -> bool {
        let mut request = request();
        change(&mut request);
        validate_request(&request).is_err()
    }

    #[test]
    fn 拡大表示を要求できるのはカラムとポップアップだけである() {
        assert_eq!(accepts_show("column-abc", true), Ok(true));
        assert_eq!(accepts_show("popup-abc", true), Ok(true));
        for label in ["main", "compose-abc", "add-account-abc", "media-preview"] {
            assert!(accepts_show(label, true).is_err(), "{label}");
        }
    }

    #[test]
    fn offにすると開いているポップアップでもすぐに拡大表示が出なくなる() {
        // 設定はカラムにもポップアップにも、呼び出しのたびに同じように効く
        assert_eq!(accepts_show("popup-abc", false), Ok(false));
        assert_eq!(accepts_show("column-abc", false), Ok(false));
    }

    #[test]
    fn 有限でない座標の要求は拒否する() {
        assert_eq!(validate_request(&request()), Ok(()));
        for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(rejects(|r| r.pointer_x = value), "{value}");
            assert!(rejects(|r| r.pointer_y = value), "{value}");
            assert!(rejects(|r| r.media_x = value), "{value}");
            assert!(rejects(|r| r.media_y = value), "{value}");
        }
    }

    #[test]
    fn 範囲外の拡大率や大きさや画素数の要求は拒否する() {
        for ratio in [0.24, 8.1, 0.0, f64::NAN] {
            assert!(rejects(|r| r.device_pixel_ratio = ratio), "{ratio}");
        }
        for size in [0.0, 0.9, -1.0, 20000.1, f64::NAN, f64::INFINITY] {
            assert!(rejects(|r| r.media_width = size), "{size}");
            assert!(rejects(|r| r.media_height = size), "{size}");
        }
        for natural in [-1.0, 20000.1, f64::NAN] {
            assert!(rejects(|r| r.natural_width = natural), "{natural}");
            assert!(rejects(|r| r.natural_height = natural), "{natural}");
        }
        assert!(!rejects(|r| {
            r.device_pixel_ratio = 0.25;
            r.pointer_x = r.media_x;
            r.media_width = 1.0;
            r.media_height = 20000.0;
            r.natural_width = 0.0;
            r.natural_height = 20000.0;
        }));
        assert!(!rejects(|r| r.device_pixel_ratio = 8.0));
    }

    #[test]
    fn ポインタがメディアの矩形の外にある要求は拒否する() {
        // メディアは (100, 200) 300x150
        for (x, y) in [
            (95.0, 220.0),
            (405.0, 220.0),
            (150.0, 195.0),
            (150.0, 355.0),
        ] {
            assert!(
                rejects(|r| {
                    r.pointer_x = x;
                    r.pointer_y = y;
                }),
                "{x} {y}"
            );
        }
    }

    #[test]
    fn ポインタがメディアの端の丸め誤差の範囲にある要求は受け付ける() {
        for (x, y) in [
            (96.0, 220.0),
            (404.0, 220.0),
            (150.0, 196.0),
            (150.0, 354.0),
        ] {
            assert!(
                !rejects(|r| {
                    r.pointer_x = x;
                    r.pointer_y = y;
                }),
                "{x} {y}"
            );
        }
    }

    #[test]
    fn 上限を超える座標の要求は拒否する() {
        for value in [20000.5, -20000.5, 1e300] {
            assert!(
                rejects(|r| {
                    r.pointer_x = value;
                    r.media_x = value;
                }),
                "{value}"
            );
            assert!(
                rejects(|r| {
                    r.pointer_y = value;
                    r.media_y = value;
                }),
                "{value}"
            );
        }
        for value in [20000.0, -20000.0] {
            assert!(
                !rejects(|r| {
                    r.pointer_x = value;
                    r.media_x = value;
                }),
                "{value}"
            );
        }
    }

    #[test]
    fn 文言は200文字まで受け付け超えると拒否する() {
        assert!(!rejects(|r| r.labels.loading = "あ".repeat(200)));
        assert!(rejects(|r| r.labels.loading = "あ".repeat(201)));
        assert!(rejects(|r| r.labels.load_failed = "a".repeat(201)));
        assert!(rejects(|r| r.labels.play_failed = "a".repeat(201)));
    }

    #[test]
    fn 許可されないurlの要求は拒否する() {
        assert!(rejects(
            |r| r.thumbnail_url = "https://example.com/a.jpg".to_string()
        ));
        assert!(rejects(|r| r.source_url = None));
    }

    #[test]
    fn 元のメディアの位置はカーソルからのcss上の差に拡大率を掛けて物理座標にする() {
        // ポインタ (150, 220)、メディア (100, 200) 300x150、拡大率 1.5
        assert_eq!(
            request().media_rect((1000.0, 500.0)),
            Rect::new(925.0, 470.0, 450.0, 225.0)
        );
    }

    #[test]
    fn 画素数が不明な場合は元のメディアのcss上の大きさで代用する() {
        assert_eq!(request().effective_natural(), (680.0, 340.0));
        for (width, height) in [(0.0, 340.0), (680.0, 0.0), (0.0, 0.0)] {
            let mut request = request();
            request.natural_width = width;
            request.natural_height = height;
            assert_eq!(
                request.effective_natural(),
                (300.0, 150.0),
                "{width} {height}"
            );
        }
    }
}
