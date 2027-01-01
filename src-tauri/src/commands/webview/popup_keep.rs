//! 画像・動画のポップアップの使い回し（デスクトップのみコンパイルし、動くのは Linux だけ）。
//!
//! 閉じられたポップアップは隠して 1 つだけ保持し、次に同じアカウントで画像・動画を開くときに使う。
//! 状態は `PopupKeeper` に閉じ込め、ウィンドウの操作はロックを放してから行う。
use crate::ipc_constants::labels;
use crate::state::AppState;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::MutexGuard;
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// 保持してから破棄するまでの時間。
const KEEP_DURATION: Duration = Duration::from_secs(10 * 60);

/// 読み込みが終わるのを待つ時間。X のページは開いてから 7〜11 秒ほど読み込み中になる。
/// 読み込み前や異常終了したページは答えないため、過ぎたら破棄する。
const ANSWER_TIMEOUT: Duration = Duration::from_secs(20);

/// 読み込み中のページに、保持できるかを尋ね直す間隔。
const ASK_INTERVAL: Duration = Duration::from_millis(500);

/// 表示した後に位置が落ち着くのを待つ時間。
const SHOWN_SETTLE: Duration = Duration::from_millis(200);

/// ページを隠したことを知らせ、保持できるかを返させるスクリプト。
const ON_HIDDEN_SCRIPT: &str = "window.__mcxPopupReuse?.onHidden?.()";

/// 保持できるかについての、ページの回答。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PageAnswer {
    Keepable,
    /// 読み込み中。後で尋ね直す
    Loading,
    NotKeepable,
}

impl PageAnswer {
    /// `eval_with_callback` が返す JSON を読む（純粋関数）。受け口がまだ無いページの空の値は読み込み中とみなす。
    fn parse(json: &str) -> Self {
        match json {
            "true" => Self::Keepable,
            "\"loading\"" | "" | "null" | "undefined" => Self::Loading,
            _ => Self::NotKeepable,
        }
    }
}

/// ポップアップを作ったときの前提。使い回すには、開くときの前提と一致する必要がある。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PopupIdentity {
    pub account_id: String,
    pub data_dir: PathBuf,
    /// 移動先を空にした起動スクリプトのハッシュ（起動スクリプトに固定される設定の変化を検出する）
    pub page_settings: u64,
}

/// 保持しているポップアップ。
#[derive(Debug)]
struct Kept {
    label: String,
    identity: PopupIdentity,
    generation: u64,
    /// ページが「保持できる」と答えたか。答えるまでは使わない
    confirmed: bool,
}

/// 保持を始めた結果。
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct BeginKeep {
    pub generation: u64,
    /// 入れ替わりで破棄する、先に保持していたウィンドウ
    pub discard: Option<String>,
}

/// ポップアップを閉じる操作の扱い。
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct CloseOutcome {
    /// `Some` なら閉じずに隠して保持する（値は世代番号）
    pub keep: Option<u64>,
    /// 破棄するウィンドウ（閉じようとしているもの以外）
    pub discard: Option<String>,
}

/// 開くときの扱い。
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OpenPlan {
    Reuse { label: String },
    CreateNew { discard: Option<String> },
}

/// 閉じようとしているポップアップの状況。
pub(crate) struct ClosingPopup<'a> {
    pub label: &'a str,
    /// いまの設定で作る場合の前提。画像・動画のポップアップでなければ `None`
    pub current: Option<&'a PopupIdentity>,
    /// 表示中の URL
    pub url: Option<&'a str>,
    /// 公式設定として追跡中か
    pub official_settings: bool,
}

/// 画像・動画のポップアップの登録と、保持している 1 つを持つ。
#[derive(Default)]
pub(crate) struct PopupKeeper {
    media: HashMap<String, PopupIdentity>,
    kept: Option<Kept>,
    generation: u64,
    exiting: bool,
}

impl PopupKeeper {
    /// 画像・動画のポップアップを控える。アカウントが分からないものは使い回さないので控えない。
    pub(crate) fn register(&mut self, label: &str, identity: PopupIdentity) {
        if !identity.account_id.is_empty() {
            self.media.insert(label.to_string(), identity);
        }
    }

    /// 控えと保持を外す。画像・動画のポップアップとして控えていたかを返す。
    pub(crate) fn forget(&mut self, label: &str) -> bool {
        if self.is_kept(label) {
            self.kept = None;
        }
        self.media.remove(label).is_some()
    }

    /// ページが異常終了したポップアップを外す。保持していたなら、破棄するラベルを返す。
    // 異常終了の通知を受けるのは Linux（WebKitGTK）だけ
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub(crate) fn crashed(&mut self, label: &str) -> Option<String> {
        let was_kept = self.is_kept(label);
        self.forget(label);
        was_kept.then(|| label.to_string())
    }

    pub(crate) fn identity_of(&self, label: &str) -> Option<PopupIdentity> {
        self.media.get(label).cloned()
    }

    pub(crate) fn is_kept(&self, label: &str) -> bool {
        self.kept.as_ref().is_some_and(|kept| kept.label == label)
    }

    /// アプリの終了に入る。以降は何も保持しない。
    pub(crate) fn begin_exit(&mut self) {
        self.exiting = true;
    }

    /// 保持を始める。控えが無い、終了中、作ったときから前提が変わった場合は `None`。
    pub(crate) fn begin_keep(&mut self, label: &str, current: &PopupIdentity) -> Option<BeginKeep> {
        if self.exiting || self.media.get(label) != Some(current) {
            return None;
        }
        let discard = self
            .kept
            .take()
            .map(|kept| kept.label)
            .filter(|previous| previous != label);
        if let Some(previous) = &discard {
            self.media.remove(previous);
        }
        self.generation += 1;
        self.kept = Some(Kept {
            label: label.to_string(),
            identity: current.clone(),
            generation: self.generation,
            confirmed: false,
        });
        Some(BeginKeep {
            generation: self.generation,
            discard,
        })
    }

    /// 閉じる操作を、隠して保持するか、そのまま閉じるかに振り分ける。
    pub(crate) fn on_close(&mut self, closing: ClosingPopup<'_>, is_linux: bool) -> CloseOutcome {
        if closing.official_settings {
            self.forget(closing.label);
            return CloseOutcome {
                keep: None,
                discard: self.discard_all(),
            };
        }
        let on_x = closing
            .url
            .is_some_and(|url| super::popup::validate_media_popup_url(url).is_ok());
        let begun = closing
            .current
            .filter(|_| is_linux && on_x)
            .and_then(|current| self.begin_keep(closing.label, current));
        match begun {
            Some(begun) => CloseOutcome {
                keep: Some(begun.generation),
                discard: begun.discard,
            },
            None => {
                self.forget(closing.label);
                CloseOutcome::default()
            }
        }
    }

    /// ページの回答を反映する。保持できないなら破棄するラベルを返す。
    /// 回答を待つ間に使われた・入れ替わった場合の遅れた回答は何もしない。
    pub(crate) fn confirm(
        &mut self,
        label: &str,
        generation: u64,
        keepable: bool,
    ) -> Option<String> {
        let kept = self
            .kept
            .as_mut()
            .filter(|kept| kept.label == label && kept.generation == generation)?;
        if keepable {
            kept.confirmed = true;
            return None;
        }
        self.discard_kept_if(|_| true)
    }

    /// 開くときに、保持しているものを使うかを決める。使う場合はここで取り出す。
    pub(crate) fn plan_open(&mut self, identity: &PopupIdentity) -> OpenPlan {
        let Some(kept) = self
            .kept
            .as_ref()
            .filter(|kept| kept.identity.account_id == identity.account_id)
        else {
            return OpenPlan::CreateNew { discard: None };
        };
        if kept.identity != *identity {
            return OpenPlan::CreateNew {
                discard: self.discard_all(),
            };
        }
        if !kept.confirmed {
            return OpenPlan::CreateNew { discard: None };
        }
        match self.kept.take() {
            Some(kept) => OpenPlan::Reuse { label: kept.label },
            None => OpenPlan::CreateNew { discard: None },
        }
    }

    /// 保持の時間切れ。同じ世代を保持し続けているときだけ、破棄するラベルを返す。
    pub(crate) fn expire(&mut self, generation: u64) -> Option<String> {
        self.discard_kept_if(|kept| kept.generation == generation)
    }

    /// まだ保持できるかが決まっていないか。
    pub(crate) fn is_waiting(&self, generation: u64) -> bool {
        self.kept
            .as_ref()
            .is_some_and(|kept| kept.generation == generation && !kept.confirmed)
    }

    /// 回答の待ち時間切れ。まだ答えていないときだけ、破棄するラベルを返す。
    pub(crate) fn expire_unanswered(&mut self, generation: u64) -> Option<String> {
        if self.is_waiting(generation) {
            self.discard_all()
        } else {
            None
        }
    }

    pub(crate) fn discard_account(&mut self, account_id: &str) -> Option<String> {
        self.discard_kept_if(|kept| kept.identity.account_id == account_id)
    }

    /// データフォルダを消す前に呼ぶ。そのフォルダのポップアップは、表示中のものも以降は保持しない。
    pub(crate) fn discard_data_dir(&mut self, data_dir: &Path) -> Option<String> {
        let discarded = self.discard_kept_if(|kept| kept.identity.data_dir == data_dir);
        self.media
            .retain(|_, identity| identity.data_dir != data_dir);
        discarded
    }

    pub(crate) fn discard_all(&mut self) -> Option<String> {
        self.discard_kept_if(|_| true)
    }

    fn discard_kept_if(&mut self, matches: impl FnOnce(&Kept) -> bool) -> Option<String> {
        if !self.kept.as_ref().is_some_and(matches) {
            return None;
        }
        let label = self.kept.take()?.label;
        self.media.remove(&label);
        Some(label)
    }
}

/// 起動スクリプトから、前提の比較に使う値を求める（純粋関数）。
fn page_settings_hash(init_script: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    init_script.hash(&mut hasher);
    hasher.finish()
}

/// いまの設定で画像・動画のポップアップを作る場合の前提。
pub(super) fn media_identity(app: &AppHandle, account_id: &str, data_dir: &Path) -> PopupIdentity {
    popup_identity(account_id, data_dir, |target_href, preview_image| {
        super::popup::build_popup_init(
            app,
            labels::POPUP_PREFIX,
            account_id,
            target_href,
            true,
            preview_image,
        )
        .init_script
    })
}

/// 起動スクリプトの組み立て方 `build_script`（引数は移動先と先出しの画像）から前提を作る（純粋関数）。
/// 開くたびに変わる移動先と画像は、空にして組み立てる（違っていても使い回せる）。
fn popup_identity(
    account_id: &str,
    data_dir: &Path,
    build_script: impl FnOnce(&str, Option<&str>) -> String,
) -> PopupIdentity {
    let script = build_script("", None);
    PopupIdentity {
        account_id: account_id.to_string(),
        data_dir: data_dir.to_path_buf(),
        page_settings: page_settings_hash(&script),
    }
}

fn keeper(app: &AppHandle) -> MutexGuard<'_, PopupKeeper> {
    app.state::<AppState>()
        .inner()
        .popup_keeper
        .lock()
        .expect("popup_keeper mutex poisoned")
}

/// 保持をやめたウィンドウを破棄する。`close()` だと保持に戻るため `destroy()` を使う。
/// 破棄したかを返す。
fn destroy(app: &AppHandle, label: Option<String>) -> bool {
    let Some(window) = label.and_then(|label| app.get_webview_window(&label)) else {
        return false;
    };
    if let Err(e) = window.destroy() {
        log::warn!("failed to destroy a kept popup: {e}");
    }
    true
}

/// 作った画像・動画のポップアップを控え、ページの異常終了を監視する。
pub(super) fn track(app: &AppHandle, label: &str, identity: PopupIdentity) {
    keeper(app).register(label, identity);
    #[cfg(target_os = "linux")]
    if let Some(window) = app.get_webview_window(label) {
        let app = app.clone();
        let label = label.to_string();
        let watched = window.with_webview(move |platform_webview| {
            use webkit2gtk::WebViewExt;
            platform_webview
                .inner()
                .connect_web_process_terminated(move |_webview, _reason| {
                    let discard = keeper(&app).crashed(&label);
                    destroy(&app, discard);
                });
        });
        if let Err(e) = watched {
            log::warn!("failed to watch the popup web process: {e}");
        }
    }
}

/// 控えを外し、画像・動画のポップアップだったかを返す（アカウント切替で閉じる前に呼び、保持させない）。
pub(super) fn forget(app: &AppHandle, label: &str) -> bool {
    keeper(app).forget(label)
}

pub(crate) fn is_kept(app: &AppHandle, label: &str) -> bool {
    keeper(app).is_kept(label)
}

pub(crate) fn begin_exit(app: &AppHandle) {
    keeper(app).begin_exit();
}

/// データフォルダを消す前に、そのフォルダを使う保持中のポップアップを破棄する。破棄したかを返す。
pub(crate) fn discard_data_dir(app: &AppHandle, data_dir: &Path) -> bool {
    let discard = keeper(app).discard_data_dir(data_dir);
    destroy(app, discard)
}

/// 再認証を始める前に、そのアカウントの保持中のポップアップを破棄する。
pub(crate) fn discard_account(app: &AppHandle, account_id: &str) {
    let discard = keeper(app).discard_account(account_id);
    destroy(app, discard);
}

/// ポップアップの `CloseRequested` で呼ぶ。保持する場合は閉じるのを止めて隠す。
/// `official_settings` は、追跡を解除する前に判定した値を渡す。
pub(crate) fn on_close_requested(
    window: &tauri::Window,
    api: &tauri::CloseRequestApi,
    official_settings: bool,
) {
    let app = window.app_handle();
    let label = window.label();
    let webview = app.get_webview_window(label);
    // 起動スクリプトの組み立てはロックの外で行う
    let registered = keeper(app).identity_of(label);
    let current = registered.map(|id| media_identity(app, &id.account_id, &id.data_dir));
    let url = webview.as_ref().and_then(|w| w.url().ok());
    let outcome = keeper(app).on_close(
        ClosingPopup {
            label,
            current: current.as_ref(),
            url: url.as_ref().map(|u| u.as_str()),
            official_settings,
        },
        cfg!(target_os = "linux"),
    );
    destroy(app, outcome.discard);
    let (Some(generation), Some(webview)) = (outcome.keep, webview) else {
        return;
    };
    api.prevent_close();
    let hidden = webview
        .hide()
        .and_then(|()| ask_page(app, &webview, label, generation));
    if let Err(e) = hidden {
        log::warn!("failed to keep a popup: {e}");
        let discard = keeper(app).confirm(label, generation, false);
        destroy(app, discard);
        return;
    }
    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        let waited = ask_until_loaded(&app, &label, generation).await;
        let discard = keeper(&app).expire_unanswered(generation);
        destroy(&app, discard);
        tokio::time::sleep(KEEP_DURATION.saturating_sub(waited)).await;
        let discard = keeper(&app).expire(generation);
        destroy(&app, discard);
    });
}

/// 読み込み中のページに、保持できるかが決まるか時間切れになるまで尋ね直す。待った時間を返す。
async fn ask_until_loaded(app: &AppHandle, label: &str, generation: u64) -> Duration {
    let mut waited = Duration::ZERO;
    while waited < ANSWER_TIMEOUT {
        tokio::time::sleep(ASK_INTERVAL).await;
        waited += ASK_INTERVAL;
        if !keeper(app).is_waiting(generation) {
            break;
        }
        let Some(window) = app.get_webview_window(label) else {
            break;
        };
        if let Err(e) = ask_page(app, &window, label, generation) {
            log::warn!("failed to ask a hidden popup: {e}");
        }
    }
    waited
}

/// 隠したページに、保持できるかを尋ねる。
fn ask_page(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    label: &str,
    generation: u64,
) -> tauri::Result<()> {
    let app = app.clone();
    let label = label.to_string();
    let webview: &tauri::Webview = window.as_ref();
    webview.eval_with_callback(ON_HIDDEN_SCRIPT, move |answer| {
        let keepable = match PageAnswer::parse(&answer) {
            PageAnswer::Keepable => true,
            PageAnswer::NotKeepable => false,
            PageAnswer::Loading => return,
        };
        let discard = keeper(&app).confirm(&label, generation, keepable);
        destroy(&app, discard);
    })
}

/// 保持しているポップアップで `url` を開けたら `true`。使えないものは破棄して `false`（新しく作る）。
pub(super) fn reuse(
    app: &AppHandle,
    identity: &PopupIdentity,
    url: &str,
    preview_image: Option<&str>,
) -> bool {
    let plan = keeper(app).plan_open(identity);
    let label = match plan {
        OpenPlan::Reuse { label } => label,
        OpenPlan::CreateNew { discard } => {
            destroy(app, discard);
            return false;
        }
    };
    match show_kept(app, &label, &identity.account_id, url, preview_image) {
        Ok(()) => true,
        Err(e) => {
            log::warn!("failed to reuse a popup: {e}");
            app.state::<AppState>()
                .popup_accounts
                .lock()
                .expect("popup_accounts mutex poisoned")
                .unregister(&label);
            keeper(app).forget(&label);
            destroy(app, Some(label));
            false
        }
    }
}

/// 使い回すページに渡す、次に開く対象。
#[derive(serde::Serialize)]
struct ReuseTarget<'a> {
    href: &'a str,
    #[serde(rename = "previewImage")]
    preview_image: Option<&'a str>,
}

/// 保持しているページに次の対象を開かせるスクリプト（純粋関数）。
fn reuse_script(url: &str, preview_image: Option<&str>) -> Result<String, String> {
    super::page_notification_script(
        "__mcxPopupReuse.open",
        &ReuseTarget {
            href: url,
            preview_image,
        },
    )
}

/// ページに移動先を渡し、位置とサイズを当てて前面に出す。
fn show_kept(
    app: &AppHandle,
    label: &str,
    account_id: &str,
    url: &str,
    preview_image: Option<&str>,
) -> Result<(), String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| "the kept popup window is missing".to_string())?;
    let script = reuse_script(url, preview_image)?;
    super::popup::open_recording_account(&app.state::<AppState>(), label, account_id, || {
        window.eval(script).map_err(|e| e.to_string())
    })?;

    reset_window_state(&window);
    let restored = super::popup_bounds::restored_bounds_for_open(app);
    let place = || super::popup::place_popup(app, &window, restored);
    // X11 のウィンドウマネージャーは表示前の位置指定を無視することがあるため、表示の前後で当てる
    place();
    window.show().map_err(|e| e.to_string())?;
    place();
    bring_to_front(app, label);
    place_after_shown(app, label, restored);
    Ok(())
}

/// 最大化・最小化・全画面を解く。
fn reset_window_state(window: &tauri::WebviewWindow) {
    for reset in [
        window.unmaximize(),
        window.unminimize(),
        window.set_fullscreen(false),
    ] {
        if let Err(e) = reset {
            log::warn!("failed to reset the popup window state: {e}");
        }
    }
}

/// 最大化したまま閉じたウィンドウは、表示した後に解除が終わり、位置が画面の端へ戻される。
/// 隠した時点で最大化かどうかを読めなくなるため、判定せずに必ず当て直す（同じ位置なら何も変わらない）。
fn place_after_shown(
    app: &AppHandle,
    label: &str,
    restored: Option<super::popup_bounds::PopupWindowBounds>,
) {
    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SHOWN_SETTLE).await;
        // 待つ間に閉じられていたら何もしない
        if keeper(&app).is_kept(&label) {
            return;
        }
        if let Some(window) = app.get_webview_window(&label) {
            // Wayland では、表示する前に解いても、表示した時点で最大化に戻る
            if crate::commands::display_mode::is_native() {
                reset_window_state(&window);
            }
            super::popup::place_popup(&app, &window, restored);
        }
    });
}

fn bring_to_front(app: &AppHandle, label: &str) {
    let Some(window) = app.get_window(label) else {
        return;
    };
    // Linux の tao の `set_focus` は GNOME で拒否されうる
    #[cfg(target_os = "linux")]
    let focused = crate::linux_window_focus::present_for_user_launch(&window);
    #[cfg(not(target_os = "linux"))]
    let focused = window.set_focus();
    if let Err(e) = focused {
        log::warn!("failed to focus the popup: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ネイティブ描画では表示が落ち着いてから最大化を解いて大きさを当て直す() {
        let code = include_str!("popup_keep.rs");
        let (_, rest) = code.split_once("\nfn place_after_shown(").unwrap();
        let body = rest.split("\n}\n").next().unwrap();
        let wait = body
            .find("sleep(SHOWN_SETTLE)")
            .expect("表示を待っていない");
        let reset = body
            .find("reset_window_state(&window)")
            .expect("表示した後に最大化を解いていない");
        let place = body.find("place_popup(").expect("大きさを当て直していない");
        assert!(wait < reset && reset < place);
        assert!(body[wait..reset].contains("display_mode::is_native()"));
    }

    const X_URL: &str = "https://x.com/user/status/1/photo/1";

    fn 前提(account_id: &str) -> PopupIdentity {
        PopupIdentity {
            account_id: account_id.to_string(),
            data_dir: PathBuf::from(format!("/data/{account_id}")),
            page_settings: 1,
        }
    }

    fn 表示中(keeper: &mut PopupKeeper, label: &str, account_id: &str) {
        keeper.register(label, 前提(account_id));
    }

    fn 閉じる(keeper: &mut PopupKeeper, label: &str) -> CloseOutcome {
        let current = keeper.identity_of(label);
        keeper.on_close(
            ClosingPopup {
                label,
                current: current.as_ref(),
                url: Some(X_URL),
                official_settings: false,
            },
            true,
        )
    }

    /// 閉じて、ページが保持できると答えたところまで進め、世代を返す。
    fn 保持する(keeper: &mut PopupKeeper, label: &str, account_id: &str) -> u64 {
        表示中(keeper, label, account_id);
        let generation = 閉じる(keeper, label).keep.expect("保持される");
        assert_eq!(keeper.confirm(label, generation, true), None);
        generation
    }

    fn 新規() -> OpenPlan {
        OpenPlan::CreateNew { discard: None }
    }

    fn 再利用(label: &str) -> OpenPlan {
        OpenPlan::Reuse {
            label: label.to_string(),
        }
    }

    /// 起動スクリプトに移動先と画像をそのまま入れる組み立て方で、前提を作る。
    fn 組み立てた前提(account_id: &str) -> PopupIdentity {
        popup_identity(
            account_id,
            Path::new("/data"),
            |target_href, preview_image| {
                crate::inject::build_popup_init_script(
                    "[]",
                    account_id,
                    target_href,
                    true,
                    "ja",
                    true,
                    preview_image,
                )
            },
        )
    }

    #[test]
    fn 使い回しの前提は移動先と先出しの画像を空にして組み立てる() {
        let mut passed = None;

        popup_identity("a", Path::new("/data"), |target_href, preview_image| {
            passed = Some((target_href.to_string(), preview_image.map(str::to_string)));
            String::new()
        });

        assert_eq!(passed, Some((String::new(), None)));
    }

    #[test]
    fn 先出しする画像が違っても使い回せる() {
        let mut keeper = PopupKeeper::default();
        keeper.register("popup-1", 組み立てた前提("a"));
        let generation = 閉じる(&mut keeper, "popup-1").keep.expect("保持される");
        keeper.confirm("popup-1", generation, true);

        assert_eq!(keeper.plan_open(&組み立てた前提("a")), 再利用("popup-1"));
    }

    #[test]
    fn 使い回すページには移動先と先出しの画像をオブジェクトで渡す() {
        let script = reuse_script(X_URL, Some("https://pbs.twimg.com/media/b")).expect("組み立て");

        assert_eq!(
            script,
            format!(
                "window.__mcxPopupReuse.open&&window.__mcxPopupReuse.open({{\"href\":\"{X_URL}\",\"previewImage\":\"https://pbs.twimg.com/media/b\"}});"
            )
        );
    }

    #[test]
    fn 先出しする画像が無ければ使い回すページにはnullを渡す() {
        let script = reuse_script(X_URL, None).expect("組み立て");

        assert!(script.contains(r#""previewImage":null"#));
    }

    #[test]
    fn 閉じたポップアップは保持される() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        let outcome = 閉じる(&mut keeper, "popup-1");

        assert!(outcome.keep.is_some());
        assert_eq!(outcome.discard, None);
        assert!(keeper.is_kept("popup-1"));
    }

    #[test]
    fn 同じアカウントで開くと保持しているポップアップを使う() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.plan_open(&前提("a")), 再利用("popup-1"));
    }

    #[test]
    fn ページが答えるまでは保持しているポップアップを使わない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");
        閉じる(&mut keeper, "popup-1");

        assert_eq!(keeper.plan_open(&前提("a")), 新規());
        assert!(keeper.is_kept("popup-1"));
    }

    #[test]
    fn 別のアカウントで開くと保持しているものを使わず新しく開く() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.plan_open(&前提("b")), 新規());
        assert!(keeper.is_kept("popup-1"));
    }

    #[test]
    fn 保持しているものが無ければ新しく開く() {
        assert_eq!(PopupKeeper::default().plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 表示中のポップアップは使い回さない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 続けてクリックしても保持しているポップアップは1回だけ使われる() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.plan_open(&前提("a")), 再利用("popup-1"));
        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 使い回したポップアップは閉じるともう一度保持される() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        keeper.plan_open(&前提("a"));

        assert!(閉じる(&mut keeper, "popup-1").keep.is_some());
    }

    #[test]
    fn _2つ目を閉じると先に保持していたものは破棄される() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        表示中(&mut keeper, "popup-2", "a");

        let outcome = 閉じる(&mut keeper, "popup-2");

        assert_eq!(outcome.discard.as_deref(), Some("popup-1"));
        assert!(keeper.is_kept("popup-2"));
        assert!(!keeper.is_kept("popup-1"));
        assert_eq!(keeper.identity_of("popup-1"), None);
    }

    #[test]
    fn 異常終了したポップアップは使わない() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.crashed("popup-1").as_deref(), Some("popup-1"));
        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 表示中に異常終了したポップアップは破棄せず閉じても保持しない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.crashed("popup-1"), None);
        assert_eq!(閉じる(&mut keeper, "popup-1").keep, None);
    }

    #[test]
    fn 閉じて10分たつと破棄される() {
        assert_eq!(KEEP_DURATION, Duration::from_secs(600));
        let mut keeper = PopupKeeper::default();
        let generation = 保持する(&mut keeper, "popup-1", "a");

        assert_eq!(keeper.expire(generation).as_deref(), Some("popup-1"));
        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 閉じて20秒以内に読み込みが終わらないと破棄される() {
        assert_eq!(ANSWER_TIMEOUT, Duration::from_secs(20));
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");
        let unanswered = 閉じる(&mut keeper, "popup-1").keep.expect("保持を始める");
        assert_eq!(
            keeper.expire_unanswered(unanswered).as_deref(),
            Some("popup-1")
        );

        // 答えたものは、回答の待ち時間が切れても残る
        let answered = 保持する(&mut keeper, "popup-2", "a");
        assert_eq!(keeper.expire_unanswered(answered), None);
        assert!(keeper.is_kept("popup-2"));
    }

    #[test]
    fn 読み込みを続けている間にクリックすると新しく開く() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");
        let generation = 閉じる(&mut keeper, "popup-1").keep.expect("保持を始める");

        assert!(keeper.is_waiting(generation));
        assert_eq!(keeper.plan_open(&前提("a")), 新規());

        // 読み込みが終わると使えるようになり、尋ね直さない
        assert_eq!(keeper.confirm("popup-1", generation, true), None);
        assert!(!keeper.is_waiting(generation));
        assert_eq!(keeper.plan_open(&前提("a")), 再利用("popup-1"));
    }

    #[test]
    fn ページの回答を読む() {
        assert_eq!(PageAnswer::parse("true"), PageAnswer::Keepable);
        assert_eq!(PageAnswer::parse("false"), PageAnswer::NotKeepable);
        // 読み込み中と、受け口がまだ無いページは、後で尋ね直す
        for loading in ["\"loading\"", "", "null", "undefined"] {
            assert_eq!(PageAnswer::parse(loading), PageAnswer::Loading, "{loading}");
        }
        assert_eq!(PageAnswer::parse("\"other\""), PageAnswer::NotKeepable);
    }

    #[test]
    fn 使った後に閉じ直すと10分は数え直される() {
        let mut keeper = PopupKeeper::default();
        let first = 保持する(&mut keeper, "popup-1", "a");
        keeper.plan_open(&前提("a"));
        let second = 閉じる(&mut keeper, "popup-1").keep.expect("保持される");

        // 1 回目の時限が切れても残る
        assert_eq!(keeper.expire(first), None);
        assert!(keeper.is_kept("popup-1"));
        assert_eq!(keeper.expire(second).as_deref(), Some("popup-1"));
    }

    #[test]
    fn 使い回せない状態で閉じたポップアップは保持しない_ページが保持できないと答えた場合() {
        // 返信の入力途中・ログイン画面・読み込み中は、ページが保持できないと答える
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");
        let generation = 閉じる(&mut keeper, "popup-1").keep.expect("保持される");

        let discard = keeper.confirm("popup-1", generation, false);

        assert_eq!(discard.as_deref(), Some("popup-1"));
        assert!(!keeper.is_kept("popup-1"));
        assert_eq!(keeper.identity_of("popup-1"), None);
    }

    #[test]
    fn 使い回せない状態で閉じたポップアップは保持しない_x以外のページを表示中の場合() {
        for url in [Some("https://example.com/"), Some("about:blank"), None] {
            let mut keeper = PopupKeeper::default();
            表示中(&mut keeper, "popup-1", "a");

            let outcome = keeper.on_close(
                ClosingPopup {
                    label: "popup-1",
                    current: Some(&前提("a")),
                    url,
                    official_settings: false,
                },
                true,
            );

            assert_eq!(outcome, CloseOutcome::default(), "{url:?}");
            assert_eq!(keeper.identity_of("popup-1"), None);
        }
    }

    #[test]
    fn 遅れて届いた回答は使っているポップアップを破棄しない() {
        let mut keeper = PopupKeeper::default();
        let first = 保持する(&mut keeper, "popup-1", "a");
        keeper.plan_open(&前提("a"));

        assert_eq!(keeper.confirm("popup-1", first, false), None);
        閉じる(&mut keeper, "popup-1");
        assert_eq!(keeper.confirm("popup-1", first, false), None);
        assert!(keeper.is_kept("popup-1"));
    }

    fn 起動スクリプトの値(
        accounts: &str,
        esc_close: bool,
        language: &str,
        media_preview: bool,
    ) -> u64 {
        let mut script = crate::inject::build_popup_init_script(
            accounts, "a", "", esc_close, language, true, None,
        );
        script.push_str(&crate::inject::popup_media_preview_script(
            labels::POPUP_PREFIX,
            media_preview,
            false,
        ));
        page_settings_hash(&script)
    }

    #[test]
    fn 保持した後に前提が変わると使わずに破棄する() {
        let before = 起動スクリプトの値("[]", true, "ja", false);
        assert_eq!(before, 起動スクリプトの値("[]", true, "ja", false));
        let 変更 = [
            ("表示言語", 起動スクリプトの値("[]", true, "en", false)),
            (
                "Esc で閉じる設定",
                起動スクリプトの値("[]", false, "ja", false),
            ),
            ("拡大表示の設定", 起動スクリプトの値("[]", true, "ja", true)),
            (
                "アカウントの一覧",
                起動スクリプトの値(r#"[{"id":"b"}]"#, true, "ja", false),
            ),
        ];
        for (name, page_settings) in 変更 {
            let mut keeper = PopupKeeper::default();
            let mut identity = 前提("a");
            identity.page_settings = before;
            keeper.register("popup-1", identity.clone());
            let generation = keeper
                .begin_keep("popup-1", &identity)
                .expect("保持される")
                .generation;
            keeper.confirm("popup-1", generation, true);

            identity.page_settings = page_settings;

            assert_eq!(
                keeper.plan_open(&identity),
                OpenPlan::CreateNew {
                    discard: Some("popup-1".to_string())
                },
                "{name}"
            );
            assert!(!keeper.is_kept("popup-1"), "{name}");
        }
    }

    #[test]
    fn データフォルダが変わったアカウントの保持は使わずに破棄する() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        let mut identity = 前提("a");
        identity.data_dir = PathBuf::from("/data/new");

        assert_eq!(
            keeper.plan_open(&identity),
            OpenPlan::CreateNew {
                discard: Some("popup-1".to_string())
            }
        );
    }

    #[test]
    fn 作った後に前提が変わったポップアップは閉じても保持しない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");
        let mut current = 前提("a");
        current.page_settings = 2;

        assert_eq!(keeper.begin_keep("popup-1", &current), None);
    }

    #[test]
    fn アカウントが分からないポップアップは保持しない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "");

        assert_eq!(閉じる(&mut keeper, "popup-1").keep, None);
    }

    #[test]
    fn アカウントの削除と再認証では保持しているポップアップを破棄する() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        assert_eq!(keeper.discard_data_dir(Path::new("/data/b")), None);
        assert_eq!(keeper.discard_account("b"), None);
        assert_eq!(
            keeper.discard_data_dir(Path::new("/data/a")).as_deref(),
            Some("popup-1")
        );

        保持する(&mut keeper, "popup-2", "a");
        assert_eq!(keeper.discard_account("a").as_deref(), Some("popup-2"));
        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn 削除するフォルダを使う表示中のポップアップは閉じても保持しない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        keeper.discard_data_dir(Path::new("/data/a"));

        assert_eq!(閉じる(&mut keeper, "popup-1").keep, None);
    }

    #[test]
    fn 公式設定のポップアップを閉じると保持しているポップアップも破棄される() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");

        let outcome = keeper.on_close(
            ClosingPopup {
                label: "popup-settings",
                current: None,
                url: Some("https://x.com/settings"),
                official_settings: true,
            },
            true,
        );

        assert_eq!(
            outcome,
            CloseOutcome {
                keep: None,
                discard: Some("popup-1".to_string())
            }
        );
        assert_eq!(keeper.plan_open(&前提("a")), 新規());
    }

    #[test]
    fn メインウィンドウを閉じると保持中も表示中もすべて破棄される() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        表示中(&mut keeper, "popup-2", "a");

        keeper.begin_exit();

        // どちらも閉じるのを止めない
        assert_eq!(閉じる(&mut keeper, "popup-1").keep, None);
        assert_eq!(閉じる(&mut keeper, "popup-2").keep, None);
        assert!(!keeper.is_kept("popup-1"));
    }

    #[test]
    fn アカウントを切り替えると切り替え前のウィンドウは保持されない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        assert!(keeper.forget("popup-1"), "画像・動画の窓だったと分かる");
        assert_eq!(閉じる(&mut keeper, "popup-1").keep, None);
        assert!(!keeper.forget("popup-link"));
    }

    #[test]
    fn 保持しているポップアップの位置とサイズは記憶されない() {
        let mut keeper = PopupKeeper::default();
        保持する(&mut keeper, "popup-1", "a");
        表示中(&mut keeper, "popup-2", "a");

        let candidates: Vec<&str> = ["popup-1", "popup-2"]
            .into_iter()
            .filter(|label| !keeper.is_kept(label))
            .collect();

        assert_eq!(
            super::super::popup_bounds::popup_to_record_on_exit(Some("popup-1"), &candidates)
                .as_deref(),
            Some("popup-2")
        );
        // 閉じるときと終了時の両方の記憶が、保持中を除いている
        let code = include_str!("popup_bounds.rs");
        assert_eq!(code.matches("popup_keep::is_kept(app,").count(), 2);
    }

    #[test]
    fn リンクと公式設定のポップアップは閉じると破棄される() {
        // 控えるのは画像・動画のポップアップだけ
        let mut keeper = PopupKeeper::default();

        assert_eq!(閉じる(&mut keeper, "popup-link"), CloseOutcome::default());
        assert!(!keeper.is_kept("popup-link"));
    }

    #[test]
    fn linux以外ではポップアップを保持しない() {
        let mut keeper = PopupKeeper::default();
        表示中(&mut keeper, "popup-1", "a");

        let outcome = keeper.on_close(
            ClosingPopup {
                label: "popup-1",
                current: Some(&前提("a")),
                url: Some(X_URL),
                official_settings: false,
            },
            false,
        );

        assert_eq!(outcome, CloseOutcome::default());
        assert!(!keeper.is_kept("popup-1"));
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;
        use std::collections::BTreeSet;

        #[derive(Clone, Debug)]
        enum 操作 {
            開く(u8),
            閉じる(usize),
            回答(usize, bool),
            時間切れ(usize),
            異常終了(usize),
            削除(u8),
        }

        fn 操作の生成() -> impl Strategy<Value = 操作> {
            prop_oneof![
                (0..2u8).prop_map(操作::開く),
                (0..8usize).prop_map(操作::閉じる),
                (0..8usize, any::<bool>()).prop_map(|(i, k)| 操作::回答(i, k)),
                (0..8usize).prop_map(操作::時間切れ),
                (0..8usize).prop_map(操作::異常終了),
                (0..2u8).prop_map(操作::削除),
            ]
        }

        proptest! {
            /// 隠れて残るウィンドウは常に 1 つ以下で、外れたものは必ず呼び出し元に返る（取り残さない）。
            /// 取り出したウィンドウは、閉じ直すまで二度と返らない。
            #[test]
            fn 任意の操作列で保持は1つ以下で取り出したものは重ねて返らない(
                ops in prop::collection::vec(操作の生成(), 0..60)
            ) {
                let mut keeper = PopupKeeper::default();
                let mut visible: Vec<String> = Vec::new();
                let mut hidden: BTreeSet<String> = BTreeSet::new();
                let mut asked: Vec<(String, u64)> = Vec::new();
                let mut next = 0;
                for op in ops {
                    match op {
                        操作::開く(account) => match keeper.plan_open(&前提(&account.to_string())) {
                            OpenPlan::Reuse { label } => {
                                prop_assert!(hidden.remove(&label), "隠れていないものを再利用した");
                                visible.push(label);
                            }
                            OpenPlan::CreateNew { discard } => {
                                if let Some(label) = discard {
                                    prop_assert!(hidden.remove(&label));
                                }
                                next += 1;
                                let label = format!("popup-{next}");
                                keeper.register(&label, 前提(&account.to_string()));
                                visible.push(label);
                            }
                        },
                        操作::閉じる(i) if !visible.is_empty() => {
                            let label = visible.remove(i % visible.len());
                            let outcome = 閉じる(&mut keeper, &label);
                            if let Some(previous) = outcome.discard {
                                prop_assert!(hidden.remove(&previous));
                            }
                            if let Some(generation) = outcome.keep {
                                hidden.insert(label.clone());
                                asked.push((label, generation));
                            }
                        }
                        操作::回答(i, keepable) if !asked.is_empty() => {
                            let (label, generation) = asked[i % asked.len()].clone();
                            if let Some(discard) = keeper.confirm(&label, generation, keepable) {
                                prop_assert!(hidden.remove(&discard));
                            }
                        }
                        操作::時間切れ(i) if !asked.is_empty() => {
                            let generation = asked[i % asked.len()].1;
                            if let Some(discard) = keeper.expire(generation) {
                                prop_assert!(hidden.remove(&discard));
                            }
                        }
                        操作::異常終了(i) if !asked.is_empty() => {
                            let label = asked[i % asked.len()].0.clone();
                            if let Some(discard) = keeper.crashed(&label) {
                                prop_assert!(hidden.remove(&discard));
                            }
                            visible.retain(|l| *l != label);
                        }
                        操作::削除(account) => {
                            let dir = 前提(&account.to_string()).data_dir;
                            if let Some(discard) = keeper.discard_data_dir(&dir) {
                                prop_assert!(hidden.remove(&discard));
                            }
                        }
                        _ => {}
                    }
                    prop_assert!(hidden.len() <= 1);
                    for label in &hidden {
                        prop_assert!(keeper.is_kept(label));
                    }
                    for label in &visible {
                        prop_assert!(!keeper.is_kept(label));
                    }
                }
            }
        }
    }
}
