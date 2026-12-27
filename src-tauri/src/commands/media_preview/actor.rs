//! 拡大表示の操作を 1 本のタスクで直列に処理し、状態機械の指示を実行する。
//! 直列にすることで表示と閉じるの順序の競合を避け、main スレッドは送信だけして待たない
//! （このタスクはウィンドウの操作で main スレッドの応答を待つため）。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Monitor, WebviewWindow};
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, MissedTickBehavior};

use super::layout::{monitor_for_point, MonitorArea, Rect};
use super::page_watch::PageWatch;
use super::request::ShowMediaPreviewRequest;
use super::state::{Effect, Input, NewSession, PreviewContent, State};
use super::{activity, page, source_area, window};
use crate::commands::settings::MediaPreviewMaxSize;
use crate::commands::ui_language::current_ui_lang;

/// 表示中の監視の間隔。
const TICK_INTERVAL: Duration = Duration::from_millis(100);
/// 非アクティブを観測している間に、アクティブになったかを確かめ直す間隔。
const ACTIVATION_CHECK_INTERVAL: Duration = Duration::from_millis(250);
/// フォーカスを失った直後は、次のウィンドウがまだ前面になっていないことがあるため待つ時間。
const FOCUS_LOST_CHECK_DELAY: Duration = Duration::from_millis(100);

/// 破棄したウィンドウが無くなるのを待つ上限と、確かめる間隔。
const DESTROY_TIMEOUT: Duration = Duration::from_secs(2);
const DESTROY_CHECK_INTERVAL: Duration = Duration::from_millis(20);

#[derive(Debug)]
pub(super) enum Message {
    Show {
        source: String,
        request: Box<ShowMediaPreviewRequest>,
        /// 呼び出しのたびに保存済みの設定から読んだ最大サイズ（要求には含めない）
        max_size: MediaPreviewMaxSize,
        /// 呼び出しのたびに保存済みの設定から読んだ「非アクティブでも拡大表示する」（要求には含めない）
        allow_inactive: bool,
        /// 呼び出しのたびに保存済みの設定から読んだ「拡大表示の動画の音を出す」（要求には含めない）
        sound: bool,
        reply: oneshot::Sender<bool>,
    },
    Keep {
        source: String,
        request_id: u64,
        reply: oneshot::Sender<bool>,
    },
    Close {
        source: String,
        request_id: u64,
    },
    /// 拡大ページのタイトルが変わった
    PageTitle(String),
    SourceGone {
        source: String,
    },
    SourceBounds {
        source: String,
        bounds: (f64, f64, f64, f64),
    },
    SourceWindowChanged {
        source: String,
    },
    MainWindowChanged,
    /// アプリのウィンドウがフォーカスを得た
    FocusGained,
    /// アプリのウィンドウがフォーカスを失った
    FocusLost,
    /// アプリがアクティブかを確かめる
    CheckActivity,
}

/// アクターへの送信口。
#[derive(Clone)]
pub(crate) struct MediaPreviewHandle {
    sender: mpsc::UnboundedSender<Message>,
    /// アプリの終了中。拡大表示ウィンドウを作り直すとアプリが終了できなくなる
    exiting: Arc<AtomicBool>,
}

impl MediaPreviewHandle {
    /// 送るだけで待たない。main スレッドから呼んでよい。
    pub(super) fn send(&self, message: Message) {
        // 受信側が無いのはアプリの終了中だけ
        let _ = self.sender.send(message);
    }

    /// 送って結果を待つ。結果が得られなければ false。
    pub(super) async fn ask(&self, message: impl FnOnce(oneshot::Sender<bool>) -> Message) -> bool {
        let (reply, answer) = oneshot::channel();
        self.send(message(reply));
        answer.await.unwrap_or(false)
    }

    pub(super) fn begin_exit(&self) {
        self.exiting.store(true, Ordering::SeqCst);
    }

    fn is_exiting(&self) -> bool {
        self.exiting.load(Ordering::SeqCst)
    }
}

/// アクターを起動し、送信口を返す。
pub(crate) fn start(app: AppHandle) -> MediaPreviewHandle {
    let (sender, receiver) = mpsc::unbounded_channel();
    let handle = MediaPreviewHandle {
        sender,
        exiting: Arc::new(AtomicBool::new(false)),
    };
    let actor = Actor {
        app,
        handle: handle.clone(),
        state: State::default(),
        page_watch: PageWatch::default(),
        rect: Rect::new(0.0, 0.0, 1.0, 1.0),
        scale: 1.0,
        visible: false,
    };
    tauri::async_runtime::spawn(actor.run(receiver));
    handle
}

struct Actor {
    app: AppHandle,
    handle: MediaPreviewHandle,
    state: State,
    page_watch: PageWatch,
    /// 直近に指示された表示位置
    rect: Rect,
    /// 表示中の画面の拡大率
    scale: f64,
    visible: bool,
}

impl Actor {
    async fn run(mut self, mut receiver: mpsc::UnboundedReceiver<Message>) {
        let mut ticker = tokio::time::interval(TICK_INTERVAL);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut activation_check = tokio::time::interval(ACTIVATION_CHECK_INTERVAL);
        activation_check.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            let page_deadline = self.page_watch.deadline();
            tokio::select! {
                message = receiver.recv() => {
                    let Some(message) = message else { break };
                    if self.receive(message) {
                        ticker.reset();
                    }
                }
                // 監視は表示中だけ動かす
                _ = ticker.tick(), if self.state.has_session() => self.tick(),
                _ = activation_check.tick(), if self.state.awaits_activation() => {
                    self.recheck_activation();
                }
                // 拡大表示が閉じた後も、応答があるまで待つ
                _ = tokio::time::sleep_until(page_deadline.unwrap_or_else(Instant::now)),
                    if page_deadline.is_some() =>
                {
                    self.discard_unresponsive_window().await;
                }
            }
        }
    }

    /// メッセージ 1 件を処理する。新しい拡大表示を受け付けたら true を返す。
    fn receive(&mut self, message: Message) -> bool {
        match message {
            Message::Show {
                source,
                request,
                max_size,
                allow_inactive,
                sound,
                reply,
            } => {
                let accepted = self.show(source, *request, max_size, allow_inactive, sound);
                let _ = reply.send(accepted);
                return accepted;
            }
            Message::Keep {
                source,
                request_id,
                reply,
            } => {
                self.dispatch(Input::Keep {
                    source: source.clone(),
                    request_id,
                    now: unix_millis(),
                });
                let _ = reply.send(self.state.is_current(&source, request_id));
            }
            Message::Close { source, request_id } => {
                self.dispatch(Input::Close { source, request_id });
            }
            Message::PageTitle(title) => {
                if let Some(notice) = page::parse_title(&title) {
                    // 閉じた後や前の拡大表示の通知でも、ページは動いている
                    self.page_watch.responded();
                    log::debug!(
                        "[media-preview] page notice: generation={} events={:?} visibility={}",
                        notice.generation,
                        notice.events,
                        notice.visibility
                    );
                    // 処理済みの出来事は状態機械が無視する
                    for event in notice.events {
                        self.dispatch(Input::Page {
                            generation: notice.generation,
                            event,
                        });
                    }
                }
            }
            Message::SourceGone { source } => self.dispatch(Input::SourceGone { source }),
            Message::SourceBounds { source, bounds } => {
                self.dispatch(Input::SourceBounds { source, bounds });
            }
            Message::SourceWindowChanged { source } => {
                self.dispatch(Input::SourceWindowChanged { source });
            }
            Message::MainWindowChanged => self.dispatch(Input::MainWindowChanged),
            Message::FocusGained | Message::CheckActivity => {
                let active = activity::snapshot(&self.app).active;
                // フォーカスの変化がここまで届いているかを実機で切り分けるためのログ
                log::debug!("[media-preview] activity check after a focus change: active={active}");
                self.dispatch(Input::Activity {
                    active,
                    now: unix_millis(),
                });
            }
            Message::FocusLost => {
                let handle = self.handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(FOCUS_LOST_CHECK_DELAY).await;
                    handle.send(Message::CheckActivity);
                });
            }
        }
        false
    }

    /// 表示要求を処理し、受け付けたかを返す。
    fn show(
        &mut self,
        source: String,
        request: ShowMediaPreviewRequest,
        max_size: MediaPreviewMaxSize,
        allow_inactive: bool,
        sound: bool,
    ) -> bool {
        let focus = activity::snapshot(&self.app);
        let screen = match screen_at_cursor(&self.app) {
            Ok(screen) => screen,
            Err(e) => {
                log::warn!("[media-preview] failed to locate the cursor: {e}");
                return false;
            }
        };
        let source_area = source_area::observe(&self.app, &source);
        // 画面の拡大率や座標系の食い違いを実機で切り分けるためのログ
        log::debug!(
            "[media-preview] show requested: cursor={:?} source_area={source_area:?}",
            screen.cursor
        );
        let request_id = request.request_id;
        let new = NewSession {
            source: source.clone(),
            request_id,
            media: request.media_rect(screen.cursor),
            cursor: screen.cursor,
            work_area: screen.area.work_area,
            scale: screen.area.scale,
            natural: request.effective_natural(),
            wait_started_at: request.wait_started_at,
            max_size,
            allow_inactive,
            content: PreviewContent {
                kind: request.kind,
                thumbnail_url: request.thumbnail_url,
                source_url: request.source_url,
                labels: page::preview_labels(current_ui_lang(&self.app)),
                sound,
            },
        };
        let effects = self.state.handle(Input::Show {
            new: Box::new(new),
            app_active: focus.active,
            front: focus.front,
            source_area,
            now: unix_millis(),
        });
        if !self.state.is_current(&source, request_id) {
            return false;
        }
        self.scale = screen.area.scale;
        self.apply_or_abandon(effects) && self.state.is_current(&source, request_id)
    }

    fn tick(&mut self) {
        let Some(source) = self.state.source().map(str::to_string) else {
            return;
        };
        let focus = activity::snapshot(&self.app);
        let cursor = self
            .app
            .cursor_position()
            .ok()
            .map(|position| (position.x, position.y));
        self.dispatch(Input::Tick {
            now: unix_millis(),
            app_active: focus.active,
            front: focus.front,
            minimized: activity::is_minimized(&self.app, &source),
            cursor,
            source_area: source_area::observe(&self.app, &source),
        });
    }

    /// アクティブになっていたら記録する。
    fn recheck_activation(&mut self) {
        if !activity::snapshot(&self.app).active {
            return;
        }
        log::debug!("[media-preview] the app became active again");
        self.dispatch(Input::Activity {
            active: true,
            now: unix_millis(),
        });
    }

    fn dispatch(&mut self, input: Input) {
        let effects = self.state.handle(input);
        self.apply_or_abandon(effects);
    }

    /// 指示を実行する。ウィンドウの生成や操作に失敗したら拡大表示を捨てて false を返す。
    /// 要求元は生存通知の結果で閉じたことを知る。
    fn apply_or_abandon(&mut self, effects: Vec<Effect>) -> bool {
        for effect in effects {
            if let Err(e) = self.apply(effect) {
                log::warn!("[media-preview] failed to update the preview window: {e}");
                self.abandon();
                return false;
            }
        }
        true
    }

    fn apply(&mut self, effect: Effect) -> Result<(), String> {
        match effect {
            Effect::Render { generation } => {
                let Some(content) = self.state.content(generation) else {
                    return Ok(());
                };
                let script = page::render_script(generation, content)?;
                self.ensure_window()?
                    .eval(&script)
                    .map_err(|e| e.to_string())?;
                self.page_watch.render_sent(Instant::now());
            }
            Effect::Place(rect) => {
                self.rect = rect;
                if self.visible {
                    window::show_at(&self.ensure_window()?, self.rect, self.scale)?;
                }
            }
            Effect::Show => {
                self.visible = true;
                window::show_at(&self.ensure_window()?, self.rect, self.scale)?;
            }
            Effect::Hide => {
                self.visible = false;
                if let Some(preview) = window::find(&self.app) {
                    preview
                        .eval(page::CLEAR_SCRIPT)
                        .map_err(|e| e.to_string())?;
                    window::hide(&preview)?;
                }
            }
            Effect::NotifyClosed { source, request_id } => {
                self.notify_source(&source, "onClosed", request_id);
            }
            Effect::NotifyPlaying { source, request_id } => {
                self.notify_source(&source, "onPlaying", request_id);
            }
        }
        Ok(())
    }

    fn abandon(&mut self) {
        self.state.discard();
        self.visible = false;
        if let Some(preview) = window::find(&self.app) {
            // 失敗した後の片付けなので、ここでの失敗は無視する
            let _ = preview.eval(page::CLEAR_SCRIPT);
            let _ = window::hide(&preview);
        }
    }

    /// 応答しなくなったウィンドウを破棄する。次の表示で [`Self::ensure_window`] が作り直す。
    async fn discard_unresponsive_window(&mut self) {
        log::warn!("[media-preview] the preview page does not respond; discarding the window");
        // 作り直したウィンドウを古い期限で破棄しないように、見張りも終える
        self.page_watch.responded();
        if let Some(preview) = window::find(&self.app) {
            if let Err(e) = preview.destroy() {
                log::warn!("[media-preview] failed to destroy the window: {e}");
            }
        }
        // 破棄は main スレッドで後から行われる。残っている間は作り直せない
        let give_up_at = Instant::now() + DESTROY_TIMEOUT;
        while window::find(&self.app).is_some() {
            if Instant::now() >= give_up_at {
                log::warn!("[media-preview] the window is still alive after destroying it");
                break;
            }
            tokio::time::sleep(DESTROY_CHECK_INTERVAL).await;
        }
        self.visible = false;
        self.dispatch(Input::PageGone);
    }

    /// 拡大表示ウィンドウを返す。初回だけ生成して使い回す。
    fn ensure_window(&self) -> Result<WebviewWindow, String> {
        if let Some(preview) = window::find(&self.app) {
            return Ok(preview);
        }
        if self.handle.is_exiting() {
            return Err("the app is exiting".to_string());
        }
        let handle = self.handle.clone();
        let preview = window::create(&self.app, move |title| {
            handle.send(Message::PageTitle(title));
        })?;
        // 生成中に終了処理が始まった場合は残さない
        if self.handle.is_exiting() {
            let _ = preview.destroy();
            return Err("the app is exiting".to_string());
        }
        Ok(preview)
    }

    /// 要求元のカラム / ポップアップへ知らせる。要求元が無くなっていれば何もしない。
    fn notify_source(&self, source: &str, method: &str, request_id: u64) {
        let script =
            format!("window.__mcxMediaPreview&&window.__mcxMediaPreview.{method}({request_id});");
        // ポップアップは全 OS で WebviewWindow。取り逃すと要求元が止めた動画を再開できない
        let result = if let Some(webview) = self.app.get_webview(source) {
            webview.eval(&script)
        } else if let Some(webview_window) = self.app.get_webview_window(source) {
            webview_window.eval(&script)
        } else {
            return;
        };
        if let Err(e) = result {
            log::warn!("[media-preview] failed to notify the source webview: {e}");
        }
    }
}

struct Screen {
    cursor: (f64, f64),
    area: MonitorArea,
}

/// 現在のカーソル位置と、その画面を調べる。
/// `monitor_from_point` は OS ごとに座標系が違うため、画面の一覧から選ぶ。
fn screen_at_cursor(app: &AppHandle) -> Result<Screen, String> {
    let position = app.cursor_position().map_err(|e| e.to_string())?;
    let cursor = (position.x, position.y);
    let monitors: Vec<MonitorArea> = app
        .available_monitors()
        .map_err(|e| e.to_string())?
        .iter()
        .map(monitor_area)
        .collect();
    let index = monitor_for_point(&monitors, cursor).ok_or("no monitor is available")?;
    Ok(Screen {
        cursor,
        area: monitors[index],
    })
}

fn monitor_area(monitor: &Monitor) -> MonitorArea {
    let rect = |x: i32, y: i32, width: u32, height: u32| {
        Rect::new(x.into(), y.into(), width.into(), height.into())
    };
    let (position, size) = (monitor.position(), monitor.size());
    let work_area = monitor.work_area();
    MonitorArea {
        bounds: rect(position.x, position.y, size.width, size.height),
        work_area: rect(
            work_area.position.x,
            work_area.position.y,
            work_area.size.width,
            work_area.size.height,
        ),
        scale: monitor.scale_factor(),
    }
}

fn unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}
