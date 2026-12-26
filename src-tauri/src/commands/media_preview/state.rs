//! 拡大表示の状態機械。副作用を持たず、入力に対して実行すべき操作（`Effect`）を返す。
//! 時刻は UNIX 時刻のミリ秒で入力に含める。

use std::collections::HashMap;
use std::mem::Discriminant;

use super::layout::{place_preview, PlacementInput, Rect};
use super::page::PreviewLabels;
use super::source_area::SourceArea;
use super::PreviewKind;
use crate::commands::settings::MediaPreviewMaxSize;
use crate::ipc_constants::labels;

/// 呼び出し元の生存通知がこの時間を超えて途絶えたら閉じる。
const KEEP_TIMEOUT_MS: u64 = 2000;
/// 同じ要求元の表示を受け付ける最小の間隔。inject は 0.5 秒止まるのを待ってから要求するため、
/// それより短くして通常の操作は妨げない。
const MIN_SHOW_INTERVAL_MS: u64 = 300;
/// 監視で一時的な揺れを無視するため、この回数続けて条件を満たしたら閉じる。
const CLOSE_AFTER_TICKS: u32 = 2;
/// 要求元の位置・大きさの変化とみなさない誤差（px）。
const BOUNDS_TOLERANCE: f64 = 0.5;
/// 元のメディアからこの距離（拡大率 1 のときの px）まではカーソルが乗っていると扱う。
const CURSOR_MARGIN: f64 = 8.0;
/// 要求元の範囲の端からこの距離（拡大率 1 のときの px）までは丸め誤差として範囲内と扱う。
const SOURCE_MARGIN: f64 = 4.0;

/// 拡大ページに表示させる内容。
#[derive(Debug, Clone, PartialEq)]
pub struct PreviewContent {
    pub kind: PreviewKind,
    pub thumbnail_url: String,
    pub source_url: Option<String>,
    pub labels: PreviewLabels,
    /// 設定「拡大表示の動画の音を出す」の値。受け付けた時点で固定し、表示中の設定変更では変わらない。
    /// GIF は値にかかわらず拡大ページが無音にする
    pub sound: bool,
}

/// 表示要求 1 件分。位置と大きさは物理ピクセル。
#[derive(Debug, Clone)]
pub struct NewSession {
    /// 要求元の WebView のラベル
    pub source: String,
    pub request_id: u64,
    pub content: PreviewContent,
    pub media: Rect,
    pub cursor: (f64, f64),
    pub work_area: Rect,
    pub scale: f64,
    pub natural: (f64, f64),
    /// 表示の待ち時間を数え始めた時刻
    pub wait_started_at: u64,
    /// 設定で選んだ最大サイズ。表示を受け付けた時点の値で固定し、表示中の再配置では読み直さない
    pub max_size: MediaPreviewMaxSize,
    /// 設定「非アクティブでも拡大表示する」の値。`max_size` と同じく受け付けた時点で固定する
    pub allow_inactive: bool,
}

impl NewSession {
    fn is_cursor_inside(&self, area: SourceArea, cursor: (f64, f64)) -> bool {
        area.is_cursor_inside(cursor, SOURCE_MARGIN * self.scale)
    }

    /// 実際のカーソルが要求元の上にある場合だけ、元のメディアを要求元の大きさに収めて返す。
    /// 要求の座標は呼び出し元の申告のため、この確認なしには受け付けない。
    fn confined_to(self, source_area: Option<SourceArea>) -> Option<Self> {
        let area = source_area.filter(|&area| self.is_cursor_inside(area, self.cursor))?;
        let media = area.clip_media(self.media)?;
        Some(Self { media, ..self })
    }
}

/// 拡大ページからの通知。値は読み込めた画像・動画の画素数。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PageEvent {
    Ready,
    /// 描画の指示を受け取った（まだ何も読み込めていない）
    Received,
    Thumb((f64, f64)),
    ThumbError,
    Full((f64, f64)),
    FullError,
    Playing((f64, f64)),
    PlayError,
}

#[derive(Debug)]
pub enum Input {
    Show {
        new: Box<NewSession>,
        app_active: bool,
        /// アプリ内で前面にあるウィンドウの識別子（分からなければ None）
        front: Option<String>,
        /// 要求元の画面上の範囲（調べられない・画面に無い場合は None）
        source_area: Option<SourceArea>,
        now: u64,
    },
    Close {
        source: String,
        request_id: u64,
    },
    Keep {
        source: String,
        request_id: u64,
        now: u64,
    },
    Page {
        generation: u64,
        event: PageEvent,
    },
    Tick {
        now: u64,
        app_active: bool,
        front: Option<String>,
        minimized: bool,
        cursor: Option<(f64, f64)>,
        source_area: Option<SourceArea>,
    },
    /// 要求元の削除・作り直し・クラッシュ・ウィンドウの破棄
    SourceGone {
        source: String,
    },
    SourceBounds {
        source: String,
        bounds: (f64, f64, f64, f64),
    },
    /// ポップアップの移動・サイズ変更
    SourceWindowChanged {
        source: String,
    },
    /// メインウィンドウの移動・サイズ変更・最小化・閉じる操作
    MainWindowChanged,
    /// 応答しなくなった拡大ページのウィンドウを破棄した
    PageGone,
    /// アプリがアクティブかを監視以外の機会（ウィンドウのフォーカス変化）に観測した
    Activity {
        active: bool,
        now: u64,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
    Render {
        generation: u64,
    },
    Place(Rect),
    Show,
    /// ウィンドウを隠し、ページの中身も消す
    Hide,
    NotifyClosed {
        source: String,
        request_id: u64,
    },
    NotifyPlaying {
        source: String,
        request_id: u64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Thumbnail {
    Pending,
    Loaded,
    Failed,
}

#[derive(Debug)]
struct Session {
    request: NewSession,
    generation: u64,
    natural: (f64, f64),
    thumbnail: Thumbnail,
    /// 高解像度画像か動画が読み込めた
    source_loaded: bool,
    /// 高解像度画像か動画の読み込み・再生に失敗した
    source_failed: bool,
    visible: bool,
    /// 処理済みの拡大ページの出来事。ページは起きたことをまとめて知らせ直すため、種類ごとに一度だけ扱う
    handled: Vec<Discriminant<PageEvent>>,
    last_keep: u64,
    inactive_ticks: u32,
    outside_ticks: u32,
    last_cursor: (f64, f64),
    /// 表示を始めた時点で前面にあったアプリ内のウィンドウ
    front: Option<String>,
}

impl Session {
    fn new(request: NewSession, generation: u64, front: Option<String>, now: u64) -> Self {
        Self {
            front,
            generation,
            natural: request.natural,
            thumbnail: Thumbnail::Pending,
            source_loaded: false,
            source_failed: false,
            visible: false,
            handled: Vec::new(),
            last_keep: now,
            inactive_ticks: 0,
            outside_ticks: 0,
            last_cursor: request.cursor,
            request,
        }
    }

    fn matches(&self, source: &str, request_id: u64) -> bool {
        self.request.source == source && self.request.request_id == request_id
    }

    /// 初めて受けた種類の出来事なら記録して true を返す。
    fn handle_once(&mut self, event: PageEvent) -> bool {
        let kind = std::mem::discriminant(&event);
        let is_new = !self.handled.contains(&kind);
        if is_new {
            self.handled.push(kind);
        }
        is_new
    }

    fn update_natural(&mut self, natural: (f64, f64)) {
        if natural.0 > 0.0 && natural.1 > 0.0 {
            self.natural = natural;
        }
    }

    fn placement(&self, cursor: (f64, f64)) -> Rect {
        place_preview(&PlacementInput {
            work_area: self.request.work_area,
            media: self.request.media,
            cursor,
            natural: self.natural,
            scale: self.request.scale,
            max_size: self.request.max_size,
        })
    }

    /// 現在の画素数で配置し、まだ表示していなければ表示する。
    fn present(&mut self) -> Vec<Effect> {
        // 表示開始時のカーソル位置を基準にし、移動後のカーソルに重なる場合だけ現在の位置を使う
        let mut rect = self.placement(self.request.cursor);
        if rect.contains(self.last_cursor) {
            rect = self.placement(self.last_cursor);
        }
        let mut effects = vec![Effect::Place(rect)];
        if !self.visible {
            self.visible = true;
            effects.push(Effect::Show);
        }
        effects
    }

    fn is_cursor_on_media(&self, cursor: (f64, f64)) -> bool {
        self.request
            .media
            .expanded(CURSOR_MARGIN * self.request.scale)
            .contains(cursor)
    }

    /// カーソルが要求元の画面の上の、元のメディアに乗っているかを返す。
    fn is_cursor_on_target(&self, cursor: (f64, f64), source_area: Option<SourceArea>) -> bool {
        self.is_cursor_on_media(cursor)
            && source_area.is_some_and(|area| self.request.is_cursor_inside(area, cursor))
    }

    /// アプリ内の別のウィンドウが前面に出たら true を返す。
    fn has_front_changed(&mut self, front: Option<String>) -> bool {
        match (&self.front, front) {
            (Some(started), Some(current)) => *started != current,
            (None, current) => {
                self.front = current;
                false
            }
            (Some(_), None) => false,
        }
    }

    /// 監視 1 回分を反映し、閉じるべきなら true を返す。
    fn observe(
        &mut self,
        now: u64,
        app_active: bool,
        minimized: bool,
        cursor: Option<(f64, f64)>,
        source_area: Option<SourceArea>,
    ) -> bool {
        self.inactive_ticks = if app_active {
            0
        } else {
            self.inactive_ticks + 1
        };
        if let Some(cursor) = cursor {
            self.last_cursor = cursor;
            self.outside_ticks = if self.is_cursor_on_target(cursor, source_area) {
                0
            } else {
                self.outside_ticks + 1
            };
        }
        minimized
            || self.inactive_ticks >= CLOSE_AFTER_TICKS
            || self.outside_ticks >= CLOSE_AFTER_TICKS
            || now.saturating_sub(self.last_keep) > KEEP_TIMEOUT_MS
    }
}

/// アプリが非アクティブからアクティブになった時刻の記録。
/// 非アクティブ中に数え始めた待ち時間では、拡大表示を出さないために使う。
#[derive(Debug, Default)]
struct Activation {
    was_inactive: bool,
    activated_at: Option<u64>,
}

impl Activation {
    fn observe(&mut self, active: bool, now: u64) {
        if !active {
            self.was_inactive = true;
        } else if self.was_inactive {
            self.was_inactive = false;
            self.activated_at = Some(now);
        }
    }

    /// 待ち始めた時刻が直近のアクティブ化より後なら true。
    fn is_after_activation(&self, wait_started_at: u64) -> bool {
        self.activated_at
            .is_none_or(|activated_at| wait_started_at > activated_at)
    }
}

/// 拡大表示の状態。表示は同時に 1 つだけ。
#[derive(Debug, Default)]
pub struct State {
    session: Option<Session>,
    generation: u64,
    /// 要求元ごとの閉じ済みの要求番号の上限（表示より先に閉じる要求が届く場合がある）
    cancelled: HashMap<String, u64>,
    activation: Activation,
    /// 要求元ごとの直前の位置と大きさ
    bounds: HashMap<String, (f64, f64, f64, f64)>,
    /// 要求元ごとの直前に表示を受け付けた時刻
    shown_at: HashMap<String, u64>,
}

impl State {
    pub fn handle(&mut self, input: Input) -> Vec<Effect> {
        match input {
            Input::Show {
                new,
                app_active,
                front,
                source_area,
                now,
            } => self.show(*new, app_active, front, source_area, now),
            Input::Close { source, request_id } => {
                let cancelled = self.cancelled.entry(source.clone()).or_default();
                *cancelled = (*cancelled).max(request_id);
                self.close_if(|session| session.matches(&source, request_id))
            }
            Input::Keep {
                source,
                request_id,
                now,
            } => {
                if let Some(session) = self.session.as_mut() {
                    if session.matches(&source, request_id) {
                        session.last_keep = now;
                    }
                }
                Vec::new()
            }
            Input::Page { generation, event } => self.page(generation, event),
            Input::Tick {
                now,
                app_active,
                front,
                minimized,
                cursor,
                source_area,
            } => {
                if self.session.is_some() {
                    self.activation.observe(app_active, now);
                }
                let should_close = self.session.as_mut().is_some_and(|session| {
                    // 非アクティブを許す設定の表示は、アプリが常にアクティブな場合と同じ扱いにする
                    let app_active = app_active || session.request.allow_inactive;
                    let front_changed = app_active && session.has_front_changed(front);
                    session.observe(now, app_active, minimized, cursor, source_area)
                        || front_changed
                });
                if should_close {
                    self.close()
                } else {
                    Vec::new()
                }
            }
            Input::SourceGone { source } => {
                // 作り直した場合の記録は、この通知のあとに届く配置の通知から取り直す。
                // 要求番号は時刻を元に増えるため、取り消しの記録が無くても新しいページと衝突しない
                self.bounds.remove(&source);
                self.cancelled.remove(&source);
                self.shown_at.remove(&source);
                self.close_if(|session| session.request.source == source)
            }
            Input::SourceBounds { source, bounds } => {
                let previous = self.bounds.insert(source.clone(), bounds);
                if previous.is_some_and(|previous| has_moved(previous, bounds)) {
                    self.close_if(|session| session.request.source == source)
                } else {
                    Vec::new()
                }
            }
            Input::SourceWindowChanged { source } => {
                self.close_if(|session| session.request.source == source)
            }
            Input::MainWindowChanged | Input::PageGone => self.close(),
            Input::Activity { active, now } => {
                self.activation.observe(active, now);
                Vec::new()
            }
        }
    }

    /// 指定の要求が現在の拡大表示かを返す。
    pub fn is_current(&self, source: &str, request_id: u64) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| session.matches(source, request_id))
    }

    /// 非アクティブを観測したままかを返す。この間はアクティブになったかを自分で確かめ直すこと
    /// （復帰がウィンドウの出来事として届かない場合があり、気付かないと次の要求を拒否する）。
    pub fn awaits_activation(&self) -> bool {
        self.activation.was_inactive
    }

    pub fn has_session(&self) -> bool {
        self.session.is_some()
    }

    /// 現在の拡大表示の要求元ラベル。
    pub fn source(&self) -> Option<&str> {
        self.session
            .as_ref()
            .map(|session| session.request.source.as_str())
    }

    /// 表示できなかった拡大表示を、通知せずに捨てる。
    pub fn discard(&mut self) {
        self.session = None;
    }

    pub fn content(&self, generation: u64) -> Option<&PreviewContent> {
        self.session
            .as_ref()
            .filter(|session| session.generation == generation)
            .map(|session| &session.request.content)
    }

    fn show(
        &mut self,
        new: NewSession,
        app_active: bool,
        front: Option<String>,
        source_area: Option<SourceArea>,
        now: u64,
    ) -> Vec<Effect> {
        self.activation.observe(app_active, now);
        // 非アクティブを許す設定なら、非アクティブも「非アクティブ中に数え始めた待ち」も弾かない
        let allow_inactive = new.allow_inactive;
        if !(app_active || allow_inactive)
            || self.is_cancelled(&new)
            || self.is_too_soon(&new.source, now)
            || (!allow_inactive && !self.activation.is_after_activation(new.wait_started_at))
        {
            return Vec::new();
        }
        let Some(new) = new.confined_to(source_area) else {
            return Vec::new();
        };
        let mut effects = Vec::new();
        if let Some(old) = self.session.take() {
            effects.push(Effect::NotifyClosed {
                source: old.request.source,
                request_id: old.request.request_id,
            });
            if old.visible {
                effects.push(Effect::Hide);
            }
        }
        self.shown_at.insert(new.source.clone(), now);
        self.generation += 1;
        effects.push(Effect::Render {
            generation: self.generation,
        });
        self.session = Some(Session::new(new, self.generation, front, now));
        effects
    }

    fn is_cancelled(&self, new: &NewSession) -> bool {
        self.cancelled
            .get(&new.source)
            .is_some_and(|&cancelled| new.request_id <= cancelled)
    }

    /// 同じ要求元の直前の表示から最小の間隔が空いていなければ true。
    /// 時計が戻った場合は空いたと扱う。
    fn is_too_soon(&self, source: &str, now: u64) -> bool {
        self.shown_at
            .get(source)
            .and_then(|&shown_at| now.checked_sub(shown_at))
            .is_some_and(|elapsed| elapsed < MIN_SHOW_INTERVAL_MS)
    }

    fn page(&mut self, generation: u64, event: PageEvent) -> Vec<Effect> {
        let Some(session) = self.session.as_mut() else {
            return Vec::new();
        };
        if event == PageEvent::Ready {
            return vec![Effect::Render {
                generation: session.generation,
            }];
        }
        if generation != session.generation || !session.handle_once(event) {
            return Vec::new();
        }
        match event {
            PageEvent::Ready | PageEvent::Received => Vec::new(),
            PageEvent::Thumb(natural) => {
                session.thumbnail = Thumbnail::Loaded;
                if session.source_loaded {
                    return Vec::new();
                }
                session.update_natural(natural);
                session.present()
            }
            PageEvent::ThumbError => {
                session.thumbnail = Thumbnail::Failed;
                if session.source_failed {
                    self.close()
                } else {
                    Vec::new()
                }
            }
            PageEvent::Full(natural) | PageEvent::Playing(natural) => {
                session.source_loaded = true;
                session.update_natural(natural);
                let mut effects = session.present();
                let is_video_playing = matches!(event, PageEvent::Playing(_))
                    && session.request.content.kind == PreviewKind::Video;
                if is_video_playing {
                    effects.push(Effect::NotifyPlaying {
                        source: session.request.source.clone(),
                        request_id: session.request.request_id,
                    });
                }
                effects
            }
            PageEvent::FullError | PageEvent::PlayError => {
                session.source_failed = true;
                match session.thumbnail {
                    Thumbnail::Failed => self.close(),
                    Thumbnail::Loaded if !session.visible => session.present(),
                    Thumbnail::Loaded | Thumbnail::Pending => Vec::new(),
                }
            }
        }
    }

    fn close_if(&mut self, condition: impl FnOnce(&Session) -> bool) -> Vec<Effect> {
        if self.session.as_ref().is_some_and(condition) {
            self.close()
        } else {
            Vec::new()
        }
    }

    fn close(&mut self) -> Vec<Effect> {
        match self.session.take() {
            Some(session) => vec![
                Effect::Hide,
                Effect::NotifyClosed {
                    source: session.request.source,
                    request_id: session.request.request_id,
                },
            ],
            None => Vec::new(),
        }
    }
}

/// 位置か大きさが誤差（0.5px）を超えて変わったかを返す。
fn has_moved(previous: (f64, f64, f64, f64), current: (f64, f64, f64, f64)) -> bool {
    [
        previous.0 - current.0,
        previous.1 - current.1,
        previous.2 - current.2,
        previous.3 - current.3,
    ]
    .iter()
    .any(|difference| difference.abs() > BOUNDS_TOLERANCE)
}

/// ウィンドウのラベルを、前面の移り変わりを判定する単位にまとめる。
/// 拡大表示のウィンドウ自身は数えない（None）。
// Windows はメインとカラムが同じトップレベルウィンドウのため、ハンドルをそのまま比べる
#[cfg_attr(windows, allow(dead_code))]
pub fn front_group(label: &str) -> Option<&str> {
    if label == labels::MEDIA_PREVIEW {
        None
    } else if label.starts_with(labels::COLUMN_PREFIX) {
        Some(labels::MAIN)
    } else {
        Some(label)
    }
}

#[cfg(test)]
#[path = "state_tests.rs"]
mod tests;
