//! 拡大ページが描画の指示に応答しているかの見張り。
//! ページの描画プロセスが落ちると、eval は成功したまま指示が黙って無視される。

use std::time::Duration;

use tokio::time::Instant;

/// 描画の指示に、この時間を超えて何も応答が無ければページが動いていないとみなす。
/// 応答は描画の開始時に返るため画像や動画の読み込みの速さには左右されず、
/// 初回のページの読み込みより十分長ければよい。
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(10);

/// 拡大表示が閉じても見張りを続ける（カーソルを 10 秒乗せ続けることは少ないため）。
#[derive(Debug, Default)]
pub(super) struct PageWatch {
    /// 最後の応答より後で、最初に描画を指示した時刻
    unanswered_since: Option<Instant>,
}

impl PageWatch {
    /// 描画を指示した。応答待ちの間の指示では期限を延ばさない。
    pub(super) fn render_sent(&mut self, now: Instant) {
        self.unanswered_since.get_or_insert(now);
    }

    /// ページから通知が届いた。どの拡大表示への通知でも、ページが動いている証拠になる。
    pub(super) fn responded(&mut self) {
        self.unanswered_since = None;
    }

    /// ページが動いていないとみなす時刻。応答待ちでなければ None。
    pub(super) fn deadline(&self) -> Option<Instant> {
        self.unanswered_since.map(|since| since + RESPONSE_TIMEOUT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 描画の指示から10秒を応答の期限にする() {
        let start = Instant::now();
        let mut watch = PageWatch::default();
        assert_eq!(watch.deadline(), None);

        watch.render_sent(start);

        assert_eq!(watch.deadline(), Some(start + Duration::from_secs(10)));
    }

    #[test]
    fn 応答の無いまま描画の指示を繰り返しても期限は延びない() {
        let start = Instant::now();
        let mut watch = PageWatch::default();

        watch.render_sent(start);
        watch.render_sent(start + Duration::from_secs(5));

        assert_eq!(watch.deadline(), Some(start + Duration::from_secs(10)));
    }

    #[test]
    fn 応答が届けば見張りを終え次の指示から数え直す() {
        let start = Instant::now();
        let mut watch = PageWatch::default();

        watch.render_sent(start);
        watch.responded();
        assert_eq!(watch.deadline(), None);

        let next = start + Duration::from_secs(60);
        watch.render_sent(next);
        assert_eq!(watch.deadline(), Some(next + Duration::from_secs(10)));
    }
}
