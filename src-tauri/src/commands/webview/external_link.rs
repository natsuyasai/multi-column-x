//! 新規ウィンドウ要求（`target=_blank` / `window.open`）の URL を外部ブラウザで開くハンドラ。
//! 応答は常に Deny とし、アプリ内に新規ウィンドウを作らない。
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Runtime, Url};
use tauri_plugin_opener::OpenerExt;

/// 外部ブラウザで開いてよいスキーム。
const OPENABLE_SCHEMES: [&str; 4] = ["http", "https", "mailto", "tel"];

/// 1 つの WebView から `OPEN_LIMIT_WINDOW` の間に受け付ける新規ウィンドウ要求の上限。
/// ページはクリック無しでも `window.open` を繰り返せるため、既定ブラウザを際限なく開かせない。
const OPEN_LIMIT: usize = 5;
const OPEN_LIMIT_WINDOW: Duration = Duration::from_secs(10);

/// 直近の新規ウィンドウ要求の時刻（古い順。最大 `OPEN_LIMIT` 件）。
#[derive(Default)]
struct OpenLimiter {
    recent: VecDeque<Instant>,
}

impl OpenLimiter {
    /// この要求を開いてよいか。断った要求も数えるので、要求が途切れるまで開かない。
    fn allow(&mut self, now: Instant) -> bool {
        let within_limit = self.recent.len() < OPEN_LIMIT
            || self
                .recent
                .front()
                .is_some_and(|oldest| now.duration_since(*oldest) >= OPEN_LIMIT_WINDOW);
        if self.recent.len() == OPEN_LIMIT {
            self.recent.pop_front();
        }
        self.recent.push_back(now);
        within_limit
    }
}

/// 新規ウィンドウ要求の URL を外部ブラウザで開いてよいか（純粋関数）。
pub(crate) fn is_openable_external_url(url: &Url) -> bool {
    OPENABLE_SCHEMES.contains(&url.scheme())
}

/// 新規ウィンドウ要求を処理する。`open` は外部ブラウザ起動（テストで差し替える）。
/// 応答は常に Deny（アプリ内に新規ウィンドウを作らない）。
pub(crate) fn handle_new_window<R: Runtime>(
    url: &Url,
    open: impl FnOnce(&str),
) -> NewWindowResponse<R> {
    open_if_openable(url, open);
    NewWindowResponse::Deny
}

/// 許可スキームのときだけ `open` を1回呼ぶ。呼んだかどうかを返す。
/// `handle_new_window` から Runtime 非依存の判定部分を切り出したもの
/// （Windows ではランタイム型を実体化するとテストバイナリが起動できなくなるため、テストはこちらで行う）。
fn open_if_openable(url: &Url, open: impl FnOnce(&str)) -> bool {
    if !is_openable_external_url(url) {
        return false;
    }
    open(url.as_str());
    true
}

/// builder の `.on_new_window(..)` に渡すハンドラを作る。
/// 失敗時のログには URL（クエリに個人情報があり得る）を出さない。
pub(crate) fn new_window_handler<R: Runtime>(
    app: AppHandle<R>,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<R> + Send + 'static {
    let limiter = Mutex::new(OpenLimiter::default());
    move |url, _features| {
        handle_new_window::<R>(&url, |u| {
            let allowed = limiter
                .lock()
                .expect("open limiter mutex poisoned")
                .allow(Instant::now());
            if !allowed {
                log::warn!("too many new window requests; not launching the external browser");
                return;
            }
            if let Err(e) = app.opener().open_url(u, None::<&str>) {
                log::warn!("failed to launch the external browser: {e}");
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn parse(s: &str) -> Url {
        s.parse().expect("テスト用URLはパースできるはず")
    }

    #[test]
    fn 許可スキームのurlは外部ブラウザで開く対象と判定される() {
        let urls = [
            "https://www.youtube.com/watch?v=abc123",
            "http://example.com/page",
            "https://t.co/AbCdEf",
            "mailto:someone@example.com",
            "tel:+81312345678",
        ];
        for u in urls {
            assert!(is_openable_external_url(&parse(u)), "{u}");
        }
    }

    #[test]
    fn 許可しないスキームのurlは外部ブラウザで開く対象と判定されない() {
        let urls = [
            "javascript:alert(1)",
            "file:///C:/Windows/System32/cmd.exe",
            "data:text/html,<script>1</script>",
            "ms-msdt:/id",
            "about:blank",
        ];
        for u in urls {
            assert!(!is_openable_external_url(&parse(u)), "{u}");
        }
    }

    #[test]
    fn 許可スキームの新規ウィンドウ要求は外部ブラウザで開く() {
        let opened: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let url = parse("https://www.youtube.com/watch?v=abc123");

        let called = open_if_openable(&url, |u| opened.borrow_mut().push(u.to_string()));

        assert!(called);
        assert_eq!(
            *opened.borrow(),
            vec!["https://www.youtube.com/watch?v=abc123".to_string()]
        );
    }

    fn allowed_at(limiter: &mut OpenLimiter, start: Instant, millis: &[u64]) -> Vec<bool> {
        millis
            .iter()
            .map(|ms| limiter.allow(start + Duration::from_millis(*ms)))
            .collect()
    }

    #[test]
    fn 短い間に続く新規ウィンドウ要求は上限の回数までしか開かない() {
        let mut limiter = OpenLimiter::default();
        let results = allowed_at(&mut limiter, Instant::now(), &[0, 1, 2, 3, 4, 5, 6]);
        assert_eq!(results, [true, true, true, true, true, false, false]);
    }

    #[test]
    fn 要求が続いている間は時間が経っても開かない() {
        let mut limiter = OpenLimiter::default();
        let every_second: Vec<u64> = (0..60).map(|i| i * 1000).collect();
        let results = allowed_at(&mut limiter, Instant::now(), &every_second);
        assert_eq!(
            results.iter().filter(|allowed| **allowed).count(),
            OPEN_LIMIT
        );
    }

    #[test]
    fn 要求が途切れて一定時間が経てば再び開ける() {
        let mut limiter = OpenLimiter::default();
        let start = Instant::now();
        assert_eq!(
            allowed_at(&mut limiter, start, &[0, 0, 0, 0, 0, 0]),
            [true, true, true, true, true, false]
        );
        assert_eq!(
            allowed_at(&mut limiter, start, &[9_999, 20_000]),
            [false, true]
        );
    }

    #[test]
    fn 普段の間隔で開くリンクは制限されない() {
        let mut limiter = OpenLimiter::default();
        let every_three_seconds: Vec<u64> = (0..20).map(|i| i * 3000).collect();
        let results = allowed_at(&mut limiter, Instant::now(), &every_three_seconds);
        assert!(results.iter().all(|allowed| *allowed));
    }

    #[test]
    fn 許可しないスキームの新規ウィンドウ要求は何も開かない() {
        let opened: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let url = parse("javascript:alert(1)");

        let called = open_if_openable(&url, |u| opened.borrow_mut().push(u.to_string()));

        assert!(!called);
        assert!(opened.borrow().is_empty());
    }
}
