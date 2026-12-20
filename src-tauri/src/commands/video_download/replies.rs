//! Android の動画ダウンロードで、Kotlin 側の結果（許可・保存先の選択・書き込み）を待つ仕組み。
//! 要求ごとに requestId を振り、JNI を呼ぶ前に待ち受けを登録しておく
//! （結果が JNI 呼び出しより先に届いても取りこぼさないため）。

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Mutex;

use tokio::sync::oneshot;

/// Kotlin から届いた結果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Reply {
    /// 通知の許可の確認が終わった（許可・拒否のどちらでも）。
    Permission,
    /// 保存先が選ばれた（保存先の URI）。
    Picked(String),
    /// 保存先の選択がキャンセルされた。
    Cancelled,
    /// 画面の破棄などで操作が続けられなくなった。
    Aborted,
    /// 保存先への書き込みが終わった（保存名。取れなければ空文字）。
    Written(String),
    /// 失敗した（原因）。
    Error(String),
}

impl Reply {
    /// Kotlin が渡す `status` 文字列と `detail` から結果を作る。未知の status は失敗として扱う。
    pub(super) fn from_bridge(status: &str, detail: &str) -> Self {
        match status {
            "permission" => Self::Permission,
            "picked" => Self::Picked(detail.to_string()),
            "cancelled" => Self::Cancelled,
            "aborted" => Self::Aborted,
            "written" => Self::Written(detail.to_string()),
            "error" => Self::Error(detail.to_string()),
            other => Self::Error(format!("unknown reply status: {other}")),
        }
    }
}

/// requestId と待ち受けの対応表。
pub(super) struct ReplyTable {
    pending: Mutex<HashMap<i64, oneshot::Sender<Reply>>>,
    next_id: AtomicI64,
}

impl ReplyTable {
    pub(super) fn new() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicI64::new(1),
        }
    }

    /// 新しい requestId を振る（待ち受けは登録しない。一時ファイル名の衝突防止などに使う）。
    pub(super) fn next_id(&self) -> i64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    /// 待ち受けを登録する。JNI を呼ぶ前に呼ぶこと。JNI の呼び出しに失敗したときは
    /// 返り値をそのまま捨てれば登録が外れる。
    pub(super) fn register(&self) -> PendingReply<'_> {
        let id = self.next_id();
        let (tx, rx) = oneshot::channel();
        self.lock().insert(id, tx);
        PendingReply {
            table: self,
            id,
            rx,
        }
    }

    /// 結果を待ち受けへ渡す。待ち受けが無い（未知の ID・捨てられた後）なら false を返して何もしない。
    pub(super) fn deliver(&self, id: i64, reply: Reply) -> bool {
        let sender = self.lock().remove(&id);
        sender.is_some_and(|tx| tx.send(reply).is_ok())
    }

    fn remove(&self, id: i64) {
        self.lock().remove(&id);
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<i64, oneshot::Sender<Reply>>> {
        self.pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// 登録済みの待ち受け。捨てると（待たずに終わる・future が破棄される場合も）登録が外れる。
pub(super) struct PendingReply<'a> {
    table: &'a ReplyTable,
    id: i64,
    rx: oneshot::Receiver<Reply>,
}

impl PendingReply<'_> {
    pub(super) fn id(&self) -> i64 {
        self.id
    }

    /// 結果を待つ。ユーザーの操作を待つため時間制限は付けない
    /// （画面の破棄では Kotlin が必ず aborted を返す）。送り手が消えた場合も aborted と同じに扱う。
    pub(super) async fn wait(mut self) -> Reply {
        (&mut self.rx).await.unwrap_or(Reply::Aborted)
    }
}

impl Drop for PendingReply<'_> {
    fn drop(&mut self) {
        self.table.remove(self.id);
    }
}

/// 本番で使う対応表。
#[cfg(target_os = "android")]
pub(super) static REPLIES: std::sync::LazyLock<ReplyTable> =
    std::sync::LazyLock::new(ReplyTable::new);

/// JNI（`AppBridge.onVideoDownloadReply`）から届いた結果を待ち受けへ渡す。未知の ID の結果は捨てる。
#[cfg(target_os = "android")]
pub(crate) fn deliver_reply(request_id: i64, status: &str, detail: &str) {
    REPLIES.deliver(request_id, Reply::from_bridge(status, detail));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 許可の結果はpermissionとして受け取れる() {
        assert_eq!(Reply::from_bridge("permission", ""), Reply::Permission);
    }

    #[test]
    fn 保存先の結果は選択キャンセル中断で区別される() {
        assert_eq!(
            Reply::from_bridge("picked", "content://x/1"),
            Reply::Picked("content://x/1".to_string())
        );
        assert_eq!(Reply::from_bridge("cancelled", ""), Reply::Cancelled);
        assert_eq!(Reply::from_bridge("aborted", ""), Reply::Aborted);
    }

    #[test]
    fn 書き込みの結果は保存名を持つ() {
        assert_eq!(
            Reply::from_bridge("written", "a.mp4"),
            Reply::Written("a.mp4".to_string())
        );
    }

    #[test]
    fn errorは原因を持ち未知のstatusも失敗として扱う() {
        assert_eq!(
            Reply::from_bridge("error", "boom"),
            Reply::Error("boom".to_string())
        );
        assert!(matches!(Reply::from_bridge("zzz", ""), Reply::Error(_)));
    }

    #[tokio::test]
    async fn 登録した待ち受けは返信を受け取る() {
        let table = ReplyTable::new();
        let pending = table.register();
        assert!(table.deliver(pending.id(), Reply::Cancelled));
        assert_eq!(pending.wait().await, Reply::Cancelled);
    }

    #[tokio::test]
    async fn 待ち始める前に届いた返信も取りこぼさない() {
        let table = ReplyTable::new();
        let pending = table.register();
        let id = pending.id();
        table.deliver(id, Reply::Picked("u".to_string()));
        assert_eq!(pending.wait().await, Reply::Picked("u".to_string()));
    }

    #[test]
    fn 未知のidの返信は捨てられる() {
        let table = ReplyTable::new();
        assert!(!table.deliver(9999, Reply::Cancelled));
    }

    #[test]
    fn 同じidへの2回目の返信は捨てられる() {
        let table = ReplyTable::new();
        let pending = table.register();
        let id = pending.id();
        assert!(table.deliver(id, Reply::Cancelled));
        assert!(!table.deliver(id, Reply::Aborted));
    }

    #[test]
    fn 待ち受けを捨てると登録が外れ以後の返信は捨てられる() {
        let table = ReplyTable::new();
        let pending = table.register();
        let id = pending.id();
        drop(pending);
        assert!(!table.deliver(id, Reply::Cancelled));
    }

    #[test]
    fn requestidは呼ぶたびに異なる値になる() {
        let table = ReplyTable::new();
        let first = table.register();
        let second = table.register();
        assert_ne!(first.id(), second.id());
        assert_ne!(table.next_id(), table.next_id());
    }
}
