//! Android の動画ダウンロードの順序制御。
//! 許可 → 保存先の選択（全ファイル）→ ダウンロードと書き込み（1 本ずつ）→ 通知、の順序と
//! 後始末をここで決め、JNI などの副作用は [`DownloadPort`] の裏に置く
//! （desktop の `cargo test` で順序を検証できるようにするため）。

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Mutex;
use std::task::Poll;

/// ダウンロードの方法。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TrackKind {
    /// mp4 progressive を 1 ファイルとして取得する。
    Mp4,
    /// HLS の 1 トラック（メディアプレイリスト）を取得する。
    Hls,
}

/// 保存する 1 ファイル。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct DownloadFile {
    pub url: String,
    pub file_name: String,
    pub kind: TrackKind,
}

/// 保存先の選択結果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Picked {
    /// 保存先が決まった（保存先の URI）。
    Destination(String),
    /// 選択がキャンセルされた。
    Cancelled,
    /// 画面の破棄などで選択を続けられなくなった。
    Aborted,
}

/// 1 回のダウンロード要求が外の世界へ出す操作。要求ごとに 1 つ作る（要求の内容は実装側が持つ）。
pub(super) trait DownloadPort: Sync {
    /// 通知の許可を求める。拒否・失敗でも続行する（結果は返さない）。
    fn request_notification_permission(&self) -> impl Future<Output = ()> + Send;
    /// 保存するファイルの一覧を決める（構成を調べる小さな通信だけを行う）。
    fn resolve_files(&self) -> impl Future<Output = Result<Vec<DownloadFile>, String>> + Send;
    /// 1 ファイルの保存先を利用者に選んでもらう。
    fn pick_destination(
        &self,
        file_name: &str,
    ) -> impl Future<Output = Result<Picked, String>> + Send;
    /// 1 ファイルを一時ファイルへダウンロードする（`index` は 1 始まり、`count` は選ばれた数）。
    fn download(
        &self,
        file: &DownloadFile,
        index: i32,
        count: i32,
    ) -> impl Future<Output = Result<PathBuf, String>> + Send;
    /// 一時ファイルを保存先へ書き込む。保存名（取れなければ空文字）を返す。
    fn write(
        &self,
        temp: &Path,
        destination: &str,
    ) -> impl Future<Output = Result<String, String>> + Send;
    fn remove_temp(&self, temp: &Path);
    /// 作られた保存先の文書を削除する（削除できなくても何もしない）。
    fn delete_destination(&self, destination: &str);
    fn notify_started(&self);
    fn notify_completed(&self, names: &[String]);
    fn notify_failed(&self);
    fn notify_finished(&self);
}

/// 保存先が決まった 1 ファイル。
struct Job {
    file: DownloadFile,
    destination: String,
}

/// 保存先の選択をすべて聞いた結果。
enum Picks {
    Chosen(Vec<Job>),
    /// 何も選ばれなかった、または取り消された（通知は出さない）。
    Silent,
    Failed,
}

/// 動画のダウンロード要求の順序を制御する（本番は static 1 個）。
pub(super) struct DownloadCoordinator {
    /// 許可と保存先のダイアログを全要求で直列にする。
    dialogs: tokio::sync::Mutex<()>,
    /// ダウンロードを 1 本ずつ（保存先が決まった順に）行う。
    downloads: tokio::sync::Mutex<()>,
    /// 進行中と順番待ちの数。
    active: Mutex<usize>,
}

impl DownloadCoordinator {
    pub(super) const fn new() -> Self {
        Self {
            dialogs: tokio::sync::Mutex::const_new(()),
            downloads: tokio::sync::Mutex::const_new(()),
            active: Mutex::new(0),
        }
    }

    /// 1 回のダウンロード要求を最後まで処理する。
    pub(super) async fn run<P: DownloadPort>(&self, port: &P) {
        self.ask_notification_permission(port).await;
        let Ok(files) = port.resolve_files().await else {
            log_failure("resolve");
            port.notify_failed();
            return;
        };

        let dialogs = self.dialogs.lock().await;
        let jobs = match pick_destinations(port, files).await {
            Picks::Chosen(jobs) => jobs,
            Picks::Silent => return,
            Picks::Failed => {
                port.notify_failed();
                return;
            }
        };
        // 順番待ちの列には、保存先を決めた順に（ダイアログを離す前に）並ぶ。
        let active = ActiveGuard::enter(&self.active, port);
        let mut turn = Box::pin(self.downloads.lock());
        let first = poll_once(&mut turn).await;
        drop(dialogs);
        let turn = match first {
            Some(guard) => guard,
            None => turn.await,
        };

        let outcome = download_all(port, &jobs).await;
        drop(turn);
        match outcome {
            Ok(names) => port.notify_completed(&names),
            Err(_) => port.notify_failed(),
        }
        // 進捗の通知を消すのは、完了・失敗の通知の後。
        drop(active);
    }

    /// 他の要求の許可ダイアログと重ならないように、1 つずつ許可を求める。
    async fn ask_notification_permission<P: DownloadPort>(&self, port: &P) {
        let _dialogs = self.dialogs.lock().await;
        port.request_notification_permission().await;
    }
}

/// 進行中と順番待ちの数を数え、0 から 1 になるときに開始、1 から 0 になるときに終了を通知する。
/// 通知はカウントのロックを持ったまま呼ぶ（開始と終了の通知が入れ替わらないように）。
/// パニックや早期 return でも必ず減らすため、減らす処理は drop に置く。
struct ActiveGuard<'a, P: DownloadPort> {
    count: &'a Mutex<usize>,
    port: &'a P,
}

impl<'a, P: DownloadPort> ActiveGuard<'a, P> {
    fn enter(count: &'a Mutex<usize>, port: &'a P) -> Self {
        let mut active = lock_count(count);
        if *active == 0 {
            port.notify_started();
        }
        *active += 1;
        drop(active);
        Self { count, port }
    }
}

impl<P: DownloadPort> Drop for ActiveGuard<'_, P> {
    fn drop(&mut self) {
        let mut active = lock_count(self.count);
        *active = active.saturating_sub(1);
        if *active == 0 {
            self.port.notify_finished();
        }
    }
}

fn lock_count(count: &Mutex<usize>) -> std::sync::MutexGuard<'_, usize> {
    count
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// 1 度だけ poll して、すぐ終わればその結果を返す。終わらなければ待ち行列に登録された状態で None を返す
/// （この後 `.await` で続きを待てる）。
async fn poll_once<F: Future + Unpin>(future: &mut F) -> Option<F::Output> {
    std::future::poll_fn(|cx| match Pin::new(&mut *future).poll(cx) {
        Poll::Ready(output) => Poll::Ready(Some(output)),
        Poll::Pending => Poll::Ready(None),
    })
    .await
}

/// 全ファイルの保存先を順に聞く。キャンセルされたファイルは除く。
/// 中断・失敗のときは、それまでに選ばれた保存先の文書を削除する。
async fn pick_destinations<P: DownloadPort>(port: &P, files: Vec<DownloadFile>) -> Picks {
    let mut jobs: Vec<Job> = Vec::new();
    for file in files {
        match port.pick_destination(&file.file_name).await {
            Ok(Picked::Destination(destination)) => jobs.push(Job { file, destination }),
            Ok(Picked::Cancelled) => {}
            Ok(Picked::Aborted) => {
                delete_destinations(port, &jobs);
                return Picks::Silent;
            }
            Err(_) => {
                log_failure("pick");
                delete_destinations(port, &jobs);
                return Picks::Failed;
            }
        }
    }
    if jobs.is_empty() {
        Picks::Silent
    } else {
        Picks::Chosen(jobs)
    }
}

/// 選ばれたファイルを順にダウンロードして保存する。保存名の一覧を返す。
/// 途中で失敗したら、そのファイルと以降の保存先を削除して中断する（保存済みのものは残す）。
async fn download_all<P: DownloadPort>(port: &P, jobs: &[Job]) -> Result<Vec<String>, String> {
    let count = i32::try_from(jobs.len()).unwrap_or(i32::MAX);
    let mut names = Vec::with_capacity(jobs.len());
    for (position, job) in jobs.iter().enumerate() {
        let index = i32::try_from(position + 1).unwrap_or(i32::MAX);
        match save_one(port, job, index, count).await {
            Ok(name) => names.push(name),
            Err(error) => {
                delete_destinations(port, &jobs[position..]);
                return Err(error);
            }
        }
    }
    Ok(names)
}

/// 1 ファイルをダウンロードして保存先へ書き込む。一時ファイルは書き込みの成否に関わらず消す。
async fn save_one<P: DownloadPort>(
    port: &P,
    job: &Job,
    index: i32,
    count: i32,
) -> Result<String, String> {
    let temp = port
        .download(&job.file, index, count)
        .await
        .inspect_err(|_| log_failure("download"))?;
    let written = port.write(&temp, &job.destination).await;
    port.remove_temp(&temp);
    let saved = written.inspect_err(|_| log_failure("write"))?;
    Ok(if saved.is_empty() {
        job.file.file_name.clone()
    } else {
        saved
    })
}

/// 失敗した段階だけを記録する。エラー文字列には動画の URL が含まれうるため出さない。
fn log_failure(stage: &str) {
    eprintln!("[video download] failed: {stage}");
}

fn delete_destinations<P: DownloadPort>(port: &P, jobs: &[Job]) {
    for job in jobs {
        port.delete_destination(&job.destination);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::Arc;
    use tokio::sync::Notify;

    /// 呼び出しの記録。待ち合わせのために、記録が増えたことを通知する。
    #[derive(Default)]
    struct EventLog {
        events: Mutex<Vec<String>>,
        changed: Notify,
    }

    impl EventLog {
        fn push(&self, event: String) {
            self.events.lock().unwrap().push(event);
            self.changed.notify_waiters();
        }

        fn snapshot(&self) -> Vec<String> {
            self.events.lock().unwrap().clone()
        }

        fn position(&self, event: &str) -> Option<usize> {
            self.snapshot().iter().position(|e| e == event)
        }

        fn has(&self, event: &str) -> bool {
            self.position(event).is_some()
        }

        fn count_ending_with(&self, suffix: &str) -> usize {
            self.snapshot()
                .iter()
                .filter(|e| e.ends_with(suffix))
                .count()
        }

        /// 記録に `event` が現れるまで待つ（時間では待たない）。
        async fn wait_for(&self, event: &str) {
            loop {
                let notified = self.changed.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                if self.has(event) {
                    return;
                }
                notified.await;
            }
        }

        #[track_caller]
        fn index_of(&self, event: &str) -> usize {
            self.position(event)
                .unwrap_or_else(|| panic!("{event} が記録に無い: {:?}", self.snapshot()))
        }
    }

    fn file(name: &str, kind: TrackKind) -> DownloadFile {
        DownloadFile {
            url: format!("https://video.example/{name}"),
            file_name: name.to_string(),
            kind,
        }
    }

    fn mp4_files() -> Vec<DownloadFile> {
        vec![file("v.mp4", TrackKind::Mp4)]
    }

    fn hls_files() -> Vec<DownloadFile> {
        vec![
            file("v_video.mp4", TrackKind::Hls),
            file("v_audio.m4a", TrackKind::Hls),
        ]
    }

    /// 呼び出しを記録するだけの port。`name` が空でなければ記録の先頭に `name:` を付ける。
    struct FakePort {
        prefix: String,
        log: Arc<EventLog>,
        files: Result<Vec<DownloadFile>, String>,
        picks: Mutex<VecDeque<Result<Picked, String>>>,
        permission_gate: Option<Arc<Notify>>,
        pick_gate: Option<Arc<Notify>>,
        download_gate: Option<Arc<Notify>>,
        failing_downloads: Vec<String>,
        failing_writes: Vec<&'static str>,
        saved_name: Option<String>,
        downloaded: Mutex<Vec<DownloadFile>>,
    }

    impl FakePort {
        fn new(name: &str, log: &Arc<EventLog>, files: Vec<DownloadFile>) -> Self {
            Self {
                prefix: if name.is_empty() {
                    String::new()
                } else {
                    format!("{name}:")
                },
                log: Arc::clone(log),
                files: Ok(files),
                picks: Mutex::new(VecDeque::new()),
                permission_gate: None,
                pick_gate: None,
                download_gate: None,
                failing_downloads: Vec::new(),
                failing_writes: Vec::new(),
                saved_name: None,
                downloaded: Mutex::new(Vec::new()),
            }
        }

        fn with_picks(self, picks: Vec<Result<Picked, String>>) -> Self {
            *self.picks.lock().unwrap() = picks.into();
            self
        }

        fn record(&self, event: impl AsRef<str>) {
            self.log.push(format!("{}{}", self.prefix, event.as_ref()));
        }

        fn dest(file_name: &str) -> String {
            format!("dest:{file_name}")
        }
    }

    impl DownloadPort for FakePort {
        async fn request_notification_permission(&self) {
            self.record("permission");
            if let Some(gate) = &self.permission_gate {
                gate.notified().await;
            }
            self.record("permission-answered");
        }

        async fn resolve_files(&self) -> Result<Vec<DownloadFile>, String> {
            self.record("resolve");
            self.files.clone()
        }

        async fn pick_destination(&self, file_name: &str) -> Result<Picked, String> {
            self.record(format!("pick:{file_name}"));
            if let Some(gate) = &self.pick_gate {
                gate.notified().await;
            }
            let scripted = self.picks.lock().unwrap().pop_front();
            let result = scripted.unwrap_or_else(|| Ok(Picked::Destination(Self::dest(file_name))));
            self.record(format!("picked:{file_name}"));
            result
        }

        async fn download(
            &self,
            file: &DownloadFile,
            index: i32,
            count: i32,
        ) -> Result<PathBuf, String> {
            self.downloaded.lock().unwrap().push(file.clone());
            self.record(format!("download:{}:{index}/{count}", file.file_name));
            if let Some(gate) = &self.download_gate {
                gate.notified().await;
            }
            if self.failing_downloads.contains(&file.url) {
                return Err("http error: 500".to_string());
            }
            Ok(PathBuf::from("cache").join(&file.file_name))
        }

        async fn write(&self, temp: &Path, destination: &str) -> Result<String, String> {
            let name = temp.file_name().unwrap().to_string_lossy().into_owned();
            self.record(format!("write:{name}->{destination}"));
            if self.failing_writes.contains(&name.as_str()) {
                return Err("failed to open output stream".to_string());
            }
            Ok(self
                .saved_name
                .clone()
                .unwrap_or_else(|| format!("saved-{name}")))
        }

        fn remove_temp(&self, temp: &Path) {
            let name = temp.file_name().unwrap().to_string_lossy().into_owned();
            self.record(format!("remove_temp:{name}"));
        }

        fn delete_destination(&self, destination: &str) {
            self.record(format!("delete:{destination}"));
        }

        fn notify_started(&self) {
            self.record("started");
        }

        fn notify_completed(&self, names: &[String]) {
            self.record(format!("completed:{}", names.join(",")));
        }

        fn notify_failed(&self) {
            self.record("failed");
        }

        fn notify_finished(&self) {
            self.record("finished");
        }
    }

    fn url_of(name: &str) -> String {
        format!("https://video.example/{name}")
    }

    fn new_log() -> Arc<EventLog> {
        Arc::new(EventLog::default())
    }

    async fn run_to_end(port: &FakePort) {
        DownloadCoordinator::new().run(port).await;
    }

    // ── 通知の許可 ──

    #[tokio::test]
    async fn 通知が未許可のときは保存先の選択より前に許可を求める() {
        let log = new_log();
        let gate = Arc::new(Notify::new());
        let mut port = FakePort::new("", &log, mp4_files());
        port.permission_gate = Some(Arc::clone(&gate));
        let coordinator = DownloadCoordinator::new();

        let driver = async {
            log.wait_for("permission").await;
            assert!(
                !log.has("pick:v.mp4"),
                "許可の画面に答える前に保存先を聞いた"
            );
            gate.notify_one();
        };
        tokio::join!(coordinator.run(&port), driver);

        assert!(log.index_of("permission-answered") < log.index_of("pick:v.mp4"));
    }

    #[tokio::test]
    async fn 通知の許可を拒否しても保存先を選んでダウンロードできる() {
        let log = new_log();
        // 許可の確認は拒否でも「終わった」として返る（port は結果を返さない）
        let port = FakePort::new("", &log, mp4_files());

        run_to_end(&port).await;

        let events = log.snapshot();
        assert!(events.contains(&"pick:v.mp4".to_string()));
        assert!(events.contains(&"download:v.mp4:1/1".to_string()));
        assert!(log.has("completed:saved-v.mp4"));
    }

    // ── 保存先の選択 ──

    #[tokio::test]
    async fn 保存先を選ぶまで動画本体をダウンロードしない() {
        let log = new_log();
        let gate = Arc::new(Notify::new());
        let mut port = FakePort::new("", &log, mp4_files());
        port.pick_gate = Some(Arc::clone(&gate));
        let coordinator = DownloadCoordinator::new();

        let driver = async {
            log.wait_for("pick:v.mp4").await;
            let before_pick = log.snapshot();
            assert!(
                !before_pick.iter().any(|e| e.starts_with("download")),
                "保存先を選ぶ前にダウンロードを始めた: {before_pick:?}"
            );
            assert!(!log.has("started"), "保存先を選ぶ前に開始を通知した");
            gate.notify_one();
        };
        tokio::join!(coordinator.run(&port), driver);

        assert!(log.index_of("picked:v.mp4") < log.index_of("download:v.mp4:1/1"));
    }

    #[tokio::test]
    async fn 映像と音声が別の動画は両方の保存先を聞いてからダウンロードする() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files());

        run_to_end(&port).await;

        let video_pick = log.index_of("pick:v_video.mp4");
        let audio_pick = log.index_of("pick:v_audio.m4a");
        let video_download = log.index_of("download:v_video.mp4:1/2");
        let audio_download = log.index_of("download:v_audio.m4a:2/2");
        assert!(video_pick < audio_pick, "映像、音声の順に聞く");
        assert!(
            audio_pick < video_download,
            "両方に答えた後にダウンロードする"
        );
        assert!(video_download < audio_download);
        assert!(log.has("completed:saved-v_video.mp4,saved-v_audio.m4a"));
    }

    #[tokio::test]
    async fn 映像の保存先だけキャンセルすると音声だけをダウンロードする() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files()).with_picks(vec![Ok(Picked::Cancelled)]);

        run_to_end(&port).await;

        let events = log.snapshot();
        assert!(!events.iter().any(|e| e.starts_with("download:v_video")));
        assert!(events.contains(&"download:v_audio.m4a:1/1".to_string()));
        assert!(log.has("completed:saved-v_audio.m4a"));
        assert!(!log.has("failed"));
    }

    #[tokio::test]
    async fn 音声の保存先だけキャンセルすると映像だけをダウンロードする() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files()).with_picks(vec![
            Ok(Picked::Destination("dest:v_video.mp4".into())),
            Ok(Picked::Cancelled),
        ]);

        run_to_end(&port).await;

        let events = log.snapshot();
        assert!(!events.iter().any(|e| e.starts_with("download:v_audio")));
        assert!(events.contains(&"download:v_video.mp4:1/1".to_string()));
        assert!(log.has("completed:saved-v_video.mp4"));
        assert!(!log.has("failed"));
    }

    #[tokio::test]
    async fn すべての保存先をキャンセルすると何もダウンロードせず通知も出さない() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files())
            .with_picks(vec![Ok(Picked::Cancelled), Ok(Picked::Cancelled)]);

        run_to_end(&port).await;

        let events = log.snapshot();
        for silent in [
            "download",
            "started",
            "completed",
            "failed",
            "finished",
            "write",
            "delete",
        ] {
            assert!(
                !events.iter().any(|e| e.starts_with(silent)),
                "{silent} が呼ばれた: {events:?}"
            );
        }
    }

    // ── 状況の通知 ──

    #[tokio::test]
    async fn 保存先への書き込みが終わると完了の通知を1件出す() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.saved_name = Some("my video.mp4".to_string());

        run_to_end(&port).await;

        let completed: Vec<_> = log
            .snapshot()
            .into_iter()
            .filter(|e| e.starts_with("completed"))
            .collect();
        assert_eq!(completed, vec!["completed:my video.mp4".to_string()]);
        assert!(!log.has("failed"));
        assert!(log.index_of("completed:my video.mp4") < log.index_of("finished"));
    }

    #[tokio::test]
    async fn 保存名が取れないときは提案した名前を完了の通知に使う() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.saved_name = Some(String::new());

        run_to_end(&port).await;

        assert!(log.has("completed:v.mp4"));
    }

    #[tokio::test]
    async fn 保存先の選択前の準備で失敗すると失敗の通知を出し完了の通知は出さない() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.files = Err("no downloadable video variant found".to_string());

        run_to_end(&port).await;

        assert_eq!(
            log.snapshot(),
            vec!["permission", "permission-answered", "resolve", "failed"]
        );
    }

    #[tokio::test]
    async fn ダウンロードで失敗すると失敗の通知を出し完了の通知は出さない() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.failing_downloads = vec![url_of("v.mp4")];

        run_to_end(&port).await;

        assert!(log.has("failed"));
        assert!(!log.snapshot().iter().any(|e| e.starts_with("completed")));
        // 失敗の通知の後に進捗の通知を消す
        assert!(log.index_of("failed") < log.index_of("finished"));
    }

    #[tokio::test]
    async fn 保存先への書き込みで失敗すると失敗の通知を出し完了の通知は出さない() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.failing_writes = vec!["v.mp4"];

        run_to_end(&port).await;

        assert!(log.has("failed"));
        assert!(!log.snapshot().iter().any(|e| e.starts_with("completed")));
        assert!(log.index_of("failed") < log.index_of("finished"));
    }

    #[tokio::test]
    async fn 選ばれたファイルの種類と名前がそのままダウンロードへ渡る() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files());

        run_to_end(&port).await;

        let downloaded = port.downloaded.lock().unwrap().clone();
        assert_eq!(downloaded.len(), 2);
        assert_eq!(downloaded[0].kind, TrackKind::Hls);
        assert_eq!(downloaded[0].url, "https://video.example/v_video.mp4");
        assert_eq!(downloaded[1].file_name, "v_audio.m4a");
    }

    // ── 続けてダウンロードした場合 ──

    /// 動画 A（ダウンロード中で止めてある）と動画 B を重ねて走らせ、A を止めたまま B の保存先を聞くところまで進めてから A を再開する。
    async fn run_a_then_b(log: &Arc<EventLog>, a: FakePort, gate_a: &Arc<Notify>, b: FakePort) {
        let coordinator = DownloadCoordinator::new();
        let run_b = async {
            log.wait_for("A:download:a.mp4:1/1").await;
            coordinator.run(&b).await;
        };
        let driver = async {
            log.wait_for("B:picked:b.mp4").await;
            assert!(
                !log.has("A:completed:saved-a.mp4") && !log.has("A:failed"),
                "B の保存先を聞く時点で A はまだ終わっていない"
            );
            assert!(
                !log.has("B:download:b.mp4:1/1"),
                "B のダウンロードは A の後"
            );
            gate_a.notify_one();
        };
        tokio::join!(coordinator.run(&a), run_b, driver);
    }

    fn gated_a(log: &Arc<EventLog>) -> (FakePort, Arc<Notify>) {
        let gate = Arc::new(Notify::new());
        let mut a = FakePort::new("A", log, vec![file("a.mp4", TrackKind::Mp4)]);
        a.download_gate = Some(Arc::clone(&gate));
        (a, gate)
    }

    #[tokio::test]
    async fn 進行中に別の動画を始めると保存先はすぐ聞きダウンロードは順番に行う() {
        let log = new_log();
        let (a, gate_a) = gated_a(&log);
        let b = FakePort::new("B", &log, vec![file("b.mp4", TrackKind::Mp4)]);

        run_a_then_b(&log, a, &gate_a, b).await;

        assert!(log.index_of("B:picked:b.mp4") < log.index_of("A:completed:saved-a.mp4"));
        assert!(log.index_of("A:completed:saved-a.mp4") < log.index_of("B:download:b.mp4:1/1"));
    }

    #[tokio::test]
    async fn 順番待ちがある間は進捗の通知を消さない() {
        let log = new_log();
        let (a, gate_a) = gated_a(&log);
        let b = FakePort::new("B", &log, vec![file("b.mp4", TrackKind::Mp4)]);

        run_a_then_b(&log, a, &gate_a, b).await;

        assert_eq!(
            log.count_ending_with("finished"),
            1,
            "終了の通知は 1 回だけ"
        );
        assert!(log.index_of("A:completed:saved-a.mp4") < log.index_of("B:finished"));
        assert!(log.index_of("B:completed:saved-b.mp4") < log.index_of("B:finished"));
        assert!(!log.has("A:finished"));
    }

    #[tokio::test]
    async fn 開始の通知は進行中が無いときだけ出す() {
        let log = new_log();
        let (a, gate_a) = gated_a(&log);
        let b = FakePort::new("B", &log, vec![file("b.mp4", TrackKind::Mp4)]);

        run_a_then_b(&log, a, &gate_a, b).await;
        assert_eq!(
            log.count_ending_with("started"),
            1,
            "重なった B は開始を通知しない"
        );
        assert!(log.has("A:started"));

        // すべて終わった後に始めた動画は、あらためて開始を通知する
        let c = FakePort::new("C", &log, vec![file("c.mp4", TrackKind::Mp4)]);
        run_to_end(&c).await;
        assert!(log.has("C:started"));
        assert_eq!(log.count_ending_with("started"), 2);
    }

    #[tokio::test]
    async fn 一本が失敗しても順番待ちの動画のダウンロードを続ける() {
        let log = new_log();
        let (mut a, gate_a) = gated_a(&log);
        a.failing_downloads = vec![url_of("a.mp4")];
        let b = FakePort::new("B", &log, vec![file("b.mp4", TrackKind::Mp4)]);

        run_a_then_b(&log, a, &gate_a, b).await;

        assert!(log.has("A:failed"));
        assert!(log.index_of("A:failed") < log.index_of("B:download:b.mp4:1/1"));
        assert!(log.has("B:completed:saved-b.mp4"));
        assert!(!log.has("A:completed:saved-a.mp4"));
    }

    #[tokio::test]
    async fn 保存先が決まった順にダウンロードする() {
        let log = new_log();
        let (a, gate_a) = gated_a(&log);
        let b = FakePort::new("B", &log, vec![file("b.mp4", TrackKind::Mp4)]);
        let c = FakePort::new("C", &log, vec![file("c.mp4", TrackKind::Mp4)]);
        let coordinator = DownloadCoordinator::new();

        let run_b = async {
            log.wait_for("A:download:a.mp4:1/1").await;
            coordinator.run(&b).await;
        };
        let run_c = async {
            log.wait_for("B:picked:b.mp4").await;
            coordinator.run(&c).await;
        };
        let driver = async {
            log.wait_for("C:picked:c.mp4").await;
            gate_a.notify_one();
        };
        tokio::join!(coordinator.run(&a), run_b, run_c, driver);

        let order = [
            "A:download:a.mp4:1/1",
            "B:download:b.mp4:1/1",
            "C:download:c.mp4:1/1",
        ];
        let positions: Vec<usize> = order.iter().map(|e| log.index_of(e)).collect();
        assert!(positions.windows(2).all(|w| w[0] < w[1]), "{positions:?}");
    }

    // ── 後始末 ──

    #[tokio::test]
    async fn 失敗すると保存し終えていない保存先のファイルを削除する() {
        let log = new_log();
        let mut port = FakePort::new("", &log, hls_files());
        port.failing_downloads = vec![url_of("v_video.mp4")];

        run_to_end(&port).await;

        assert!(!log
            .snapshot()
            .iter()
            .any(|e| e.starts_with("download:v_audio")));
        assert!(log.has("delete:dest:v_video.mp4"));
        assert!(log.has("delete:dest:v_audio.m4a"));
        assert!(log.has("failed"));
    }

    #[tokio::test]
    async fn 映像の保存後に音声が失敗しても映像は残す() {
        let log = new_log();
        let mut port = FakePort::new("", &log, hls_files());
        port.failing_downloads = vec![url_of("v_audio.m4a")];

        run_to_end(&port).await;

        assert!(log.has("write:v_video.mp4->dest:v_video.mp4"));
        assert!(
            !log.has("delete:dest:v_video.mp4"),
            "保存済みの映像は削除しない"
        );
        assert!(log.has("delete:dest:v_audio.m4a"));
        assert!(log.has("failed"));
        assert!(!log.snapshot().iter().any(|e| e.starts_with("completed")));
    }

    #[tokio::test]
    async fn 書き込みに失敗した動画の保存先は削除し以降の保存先も削除する() {
        let log = new_log();
        let mut port = FakePort::new("", &log, hls_files());
        port.failing_writes = vec!["v_video.mp4"];

        run_to_end(&port).await;

        assert!(log.has("delete:dest:v_video.mp4"));
        assert!(log.has("delete:dest:v_audio.m4a"));
        assert!(!log
            .snapshot()
            .iter()
            .any(|e| e.starts_with("download:v_audio")));
    }

    #[tokio::test]
    async fn 保存先の文書を削除できなくても失敗の通知を出す() {
        // 削除は結果を返さない操作で、削除できなかった場合も呼び出し側は続行する
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.failing_downloads = vec![url_of("v.mp4")];

        run_to_end(&port).await;

        assert!(log.index_of("delete:dest:v.mp4") < log.index_of("failed"));
        assert!(log.has("failed"));
        assert!(log.has("finished"));
    }

    #[tokio::test]
    async fn 保存に成功したときは一時ファイルを残さない() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files());

        run_to_end(&port).await;

        assert!(log.has("remove_temp:v_video.mp4"));
        assert!(log.has("remove_temp:v_audio.m4a"));
        assert!(
            log.index_of("write:v_video.mp4->dest:v_video.mp4")
                < log.index_of("remove_temp:v_video.mp4")
        );
    }

    #[tokio::test]
    async fn 書き込みに失敗したときも一時ファイルを残さない() {
        let log = new_log();
        let mut port = FakePort::new("", &log, mp4_files());
        port.failing_writes = vec!["v.mp4"];

        run_to_end(&port).await;

        assert!(log.index_of("write:v.mp4->dest:v.mp4") < log.index_of("remove_temp:v.mp4"));
    }

    #[tokio::test]
    async fn 保存先の選択中に中断されると何も通知せず選択済みの保存先を削除する() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files()).with_picks(vec![
            Ok(Picked::Destination("dest:v_video.mp4".into())),
            Ok(Picked::Aborted),
        ]);

        run_to_end(&port).await;

        let events = log.snapshot();
        assert!(events.contains(&"delete:dest:v_video.mp4".to_string()));
        for silent in ["download", "started", "completed", "failed", "finished"] {
            assert!(
                !events.iter().any(|e| e.starts_with(silent)),
                "{silent} が呼ばれた: {events:?}"
            );
        }
    }

    #[tokio::test]
    async fn 保存先の選択に失敗すると選択済みの保存先を削除して失敗を通知する() {
        let log = new_log();
        let port = FakePort::new("", &log, hls_files()).with_picks(vec![
            Ok(Picked::Destination("dest:v_video.mp4".into())),
            Err("error".to_string()),
        ]);

        run_to_end(&port).await;

        assert!(log.has("delete:dest:v_video.mp4"));
        assert!(log.has("failed"));
        assert!(!log.has("started"));
        assert!(!log.has("finished"));
    }

    #[tokio::test]
    async fn 中断されて途中で破棄されても進行中の数は元に戻る() {
        let log = new_log();
        let coordinator = DownloadCoordinator::new();
        let (a, _gate) = gated_a(&log);

        // ダウンロードの途中（ゲートで止まったまま）で future を捨てる
        let dropped = async {
            tokio::select! {
                () = coordinator.run(&a) => {},
                () = log.wait_for("A:download:a.mp4:1/1") => {},
            }
        };
        dropped.await;
        assert!(log.has("A:finished"), "捨てられても終了を通知する");

        let c = FakePort::new("C", &log, mp4_files());
        coordinator.run(&c).await;
        assert!(log.has("C:started"));
    }
}
