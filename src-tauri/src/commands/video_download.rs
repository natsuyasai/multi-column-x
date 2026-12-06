//! 動画ダウンロードコマンド。
//! variant 選定ロジック（`plan_download`）は純粋関数として分離しテスト容易性を確保する。
//! 実際の保存ダイアログ・HTTP I/O は `download_video` コマンド本体（`#[cfg(desktop)]`）が担う。

use crate::video::{self, hls, http};

#[cfg(desktop)]
use tauri::Emitter;

/// 進捗イベントの発行間隔の下限。この間隔未満での連続発行は間引く
/// （`video::should_emit_progress` を参照。ただし初回・最終は必ず発行する）。
/// desktop版（`ProgressEmitter`）・Android版（`AndroidProgressNotifier`）で共通して使う。
const MIN_PROGRESS_EMIT_INTERVAL: std::time::Duration = std::time::Duration::from_millis(200);

/// 動画ダウンロード進捗のイベントペイロード。JS側はcamelCaseで受け取る。
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub(crate) struct VideoDownloadProgress {
    /// 1-based。mp4なら常に1、HLS映像=1、HLS音声=2。
    #[serde(rename = "fileIndex")]
    pub(crate) file_index: u32,
    /// mp4なら1、HLS(映像+音声)なら2、HLS(映像のみ)なら1。
    #[serde(rename = "fileCount")]
    pub(crate) file_count: u32,
    /// mp4: ダウンロード済みバイト数 / HLS: 完了セグメント数。
    pub(crate) current: u64,
    /// mp4: Content-Length（無ければNone） / HLS: 全セグメント数。
    pub(crate) total: Option<u64>,
    /// "downloading" | "completed" | "failed"
    pub(crate) phase: String,
}

/// (file_index, file_count, current, total, phase) から `VideoDownloadProgress` を組み立てる純粋関数。
/// mp4のバイト単位コールバック `(u64, Option<u64>)` とHLSのセグメント単位コールバック `(u32, u32)` の
/// 両方から呼べるよう、`current`/`total` は呼び出し側で `u64`/`Option<u64>` に変換してから渡す。
#[cfg(desktop)]
fn build_progress_payload(
    file_index: u32,
    file_count: u32,
    current: u64,
    total: Option<u64>,
    phase: &str,
) -> VideoDownloadProgress {
    VideoDownloadProgress {
        file_index,
        file_count,
        current,
        total,
        phase: phase.to_string(),
    }
}

/// 進捗発行の間引き状態（前回emit時刻・初回フラグ・直近の進捗値）を保持し、
/// `video::should_emit_progress` による間引き判定つきで `app.emit_to` する。
/// mp4用・HLS用それぞれの進捗コールバックはこの構造体を介してイベントを発行する。
///
/// `emit_to` は AnyLabel 宛て（`target_label` は呼び出し元 WebView のラベル）。受け手の JS は
/// `listen` に `target` を指定すること（既定 target は宛先に関係なく全 emit を受け取る）。
#[cfg(desktop)]
struct ProgressEmitter<'a> {
    app: &'a tauri::AppHandle,
    target_label: String,
    file_index: u32,
    file_count: u32,
    last_emit_at: Option<std::time::Instant>,
    is_first_call: bool,
    last_current: u64,
    last_total: Option<u64>,
}

#[cfg(desktop)]
impl<'a> ProgressEmitter<'a> {
    fn new(
        app: &'a tauri::AppHandle,
        target_label: String,
        file_index: u32,
        file_count: u32,
    ) -> Self {
        Self {
            app,
            target_label,
            file_index,
            file_count,
            last_emit_at: None,
            is_first_call: true,
            last_current: 0,
            last_total: None,
        }
    }

    /// 進捗コールバックから呼ぶ。間引き判定（`video::should_emit_progress`）を通ったときのみ
    /// `phase="downloading"` のイベントを発行する。
    fn update(&mut self, current: u64, total: Option<u64>, is_last: bool) {
        self.last_current = current;
        self.last_total = total;

        let now = std::time::Instant::now();
        let elapsed = self
            .last_emit_at
            .map(|t| now.duration_since(t))
            .unwrap_or(std::time::Duration::MAX);

        if video::should_emit_progress(
            self.is_first_call,
            is_last,
            elapsed,
            MIN_PROGRESS_EMIT_INTERVAL,
        ) {
            self.emit(current, total, "downloading");
            self.last_emit_at = Some(now);
        }
        self.is_first_call = false;
    }

    /// ダウンロード完了/失敗時に無条件で最終イベントを発行する。
    /// 直近の進捗値（`update`で記録した`last_current`/`last_total`）をそのまま使う。
    fn finish(&self, phase: &str) {
        self.emit(self.last_current, self.last_total, phase);
    }

    fn emit(&self, current: u64, total: Option<u64>, phase: &str) {
        let payload =
            build_progress_payload(self.file_index, self.file_count, current, total, phase);
        let _ = self.app.emit_to(
            &self.target_label,
            crate::ipc_constants::events::VIDEO_DOWNLOAD_PROGRESS,
            payload,
        );
    }
}

/// variants から実際にダウンロードすべき対象を判定した結果。
/// mp4 progressive があれば単一ファイル、無くHLSのみなら映像/音声の最大2ファイルになる。
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum DownloadPlan {
    /// mp4 progressive を1ファイルとしてダウンロードする。
    SingleMp4 { url: String },
    /// HLSの映像・音声を最大2ファイルとしてダウンロードする（音声トラックが無ければ映像のみ）。
    HlsTracks { master_playlist_url: String },
}

/// variants から DownloadPlan を決定する純粋関数（テスト容易性のため副作用から分離）。
/// mp4 progressive があれば最優先でそれを使う（`video::pick_best_mp4_variant`）。
/// 無ければ HLS master playlist（`video::pick_master_playlist_variant`）を使う。
/// どちらも無ければ Err。
pub(crate) fn plan_download(variants: &[video::VideoVariantInput]) -> Result<DownloadPlan, String> {
    if let Some(mp4) = video::pick_best_mp4_variant(variants) {
        return Ok(DownloadPlan::SingleMp4 {
            url: mp4.url.clone(),
        });
    }
    if let Some(hls) = video::pick_master_playlist_variant(variants) {
        return Ok(DownloadPlan::HlsTracks {
            master_playlist_url: hls.url.clone(),
        });
    }
    Err("no downloadable video variant found".to_string())
}

/// 保存ダイアログのコールバックが返す `Option<FilePath>` を `Result<Option<PathBuf>, String>` に変換する純粋関数。
/// `FilePath::Url`（`file://` 等）は `into_path` で通常のパスへ変換を試み、変換できなければエラーにする。
/// `None`（ダイアログをキャンセル）はそのまま `Ok(None)` として返し、呼び出し側でキャンセル扱いにする。
#[cfg(desktop)]
fn resolve_saved_path(
    file_path: Option<tauri_plugin_dialog::FilePath>,
) -> Result<Option<std::path::PathBuf>, String> {
    match file_path {
        None => Ok(None),
        Some(file_path) => file_path.into_path().map(Some).map_err(|e| e.to_string()),
    }
}

/// 保存先ファイルパスを選択する非同期ヘルパー。
/// `blocking_save_file()` はダイアログが閉じるまで呼び出し元スレッド（asyncコマンドを実行している
/// tokioワーカースレッド）を占有してしまうため、非ブロッキングな `save_file(callback)` を
/// `tokio::sync::oneshot` で受け取って `.await` する形に置き換える（ワーカースレッドは
/// ダイアログを待つ間ブロックされず、他のタスクに譲られる）。
/// キャンセル時は `Ok(None)` を返す（エラーにしない。呼び出し側の挙動は従来通り）。
#[cfg(desktop)]
async fn pick_save_path(
    app: &tauri::AppHandle,
    file_name: String,
) -> Result<Option<std::path::PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(file_name)
        .save_file(move |file_path| {
            let _ = tx.send(file_path);
        });

    let file_path = rx.await.map_err(|e| e.to_string())?;
    resolve_saved_path(file_path)
}

/// 動画をダウンロードして保存ダイアログでユーザーが選択した場所に保存する。
/// - mp4 progressive があれば1ファイルとして保存する。
/// - mp4が無くHLSのみの場合は映像・音声を別ファイルとして保存する（音声トラックが無ければ映像のみ）。
/// - 各ファイルの保存ダイアログはそれぞれ独立にキャンセル可能（キャンセルはエラーにしない）。
#[cfg(desktop)]
#[tauri::command]
pub async fn download_video(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    variants: Vec<video::VideoVariantInput>,
    #[allow(non_snake_case)] suggestedFileName: String,
) -> Result<(), String> {
    // 進捗の宛先は呼び出し元 WebView。Windows/macOS のカラムはメインウィンドウの子 WebView で
    // window ラベルは "main" になり、宛先を絞れない。
    let target_label = webview.label().to_string();

    let plan = plan_download(&variants)?;
    let base_name = video::sanitize_filename(&suggestedFileName);

    match plan {
        DownloadPlan::SingleMp4 { url } => {
            // 保存ダイアログを開く前に早期検証する（多重防御。download_to_writer 内部でも検証される）。
            video::validate_variant_url(&url)?;

            let Some(path) = pick_save_path(&app, format!("{base_name}.mp4")).await? else {
                return Ok(()); // キャンセルはエラーにしない
            };

            let client = http::build_client()?;

            let mut emitter = ProgressEmitter::new(&app, target_label.clone(), 1, 1);
            let result = video::download_to_file_or_cleanup(&path, |mut file| {
                let client = &client;
                let url = &url;
                let emitter = &mut emitter;
                async move {
                    let mut on_progress = |current: u64, total: Option<u64>| {
                        let is_last = total.is_some_and(|t| current >= t);
                        emitter.update(current, total, is_last);
                    };
                    http::download_to_writer(client, url, &mut file, &mut on_progress).await
                }
            })
            .await;
            match &result {
                Ok(()) => emitter.finish("completed"),
                Err(_) => emitter.finish("failed"),
            }
            result
        }
        DownloadPlan::HlsTracks {
            master_playlist_url,
        } => {
            video::validate_variant_url(&master_playlist_url)?;
            let client = http::build_client()?;

            let mut master_bytes: Vec<u8> = Vec::new();
            http::download_to_writer(
                &client,
                &master_playlist_url,
                &mut master_bytes,
                &mut |_, _| {},
            )
            .await?;
            let master_text = String::from_utf8(master_bytes)
                .map_err(|e| format!("master playlist is not valid utf-8: {e}"))?;

            let tracks = hls::select_best_tracks(&master_text, &master_playlist_url)?;
            let file_count = if tracks.audio_playlist_url.is_some() {
                2
            } else {
                1
            };

            if let Some(path) = pick_save_path(&app, format!("{base_name}_video.mp4")).await? {
                let mut emitter = ProgressEmitter::new(&app, target_label.clone(), 1, file_count);
                let result = video::download_to_file_or_cleanup(&path, |mut file| {
                    let client = &client;
                    let video_playlist_url = &tracks.video_playlist_url;
                    let emitter = &mut emitter;
                    async move {
                        let mut on_progress = |current: u32, total: u32| {
                            let is_last = current >= total;
                            emitter.update(current as u64, Some(total as u64), is_last);
                        };
                        hls::download_track_to_writer(
                            client,
                            video_playlist_url,
                            &mut file,
                            &mut on_progress,
                        )
                        .await
                    }
                })
                .await;
                match &result {
                    Ok(()) => emitter.finish("completed"),
                    Err(_) => emitter.finish("failed"),
                }
                result?;
            }

            if let Some(audio_url) = tracks.audio_playlist_url {
                if let Some(path) = pick_save_path(&app, format!("{base_name}_audio.m4a")).await? {
                    let mut emitter =
                        ProgressEmitter::new(&app, target_label.clone(), 2, file_count);
                    let result = video::download_to_file_or_cleanup(&path, |mut file| {
                        let client = &client;
                        let audio_url = &audio_url;
                        let emitter = &mut emitter;
                        async move {
                            let mut on_progress = |current: u32, total: u32| {
                                let is_last = current >= total;
                                emitter.update(current as u64, Some(total as u64), is_last);
                            };
                            hls::download_track_to_writer(
                                client,
                                audio_url,
                                &mut file,
                                &mut on_progress,
                            )
                            .await
                        }
                    })
                    .await;
                    match &result {
                        Ok(()) => emitter.finish("completed"),
                        Err(_) => emitter.finish("failed"),
                    }
                    result?;
                }
            }

            Ok(())
        }
    }
}

// ── Android版ダウンロード実行 ────────────────────────────────────────────

/// Android から `handle_android_video_download_request` へ渡されるペイロード。
/// JS（video_long_press_menu.ts、後続ステップで実装）から
/// window.__mcxVideoDownloadBridge 経由で渡ってくる `{ variants, suggestedFileName }` 形式のJSONに対応する。
/// JS→Rust の IPC は camelCase のため `suggestedFileName` に `serde(rename)` を付与する。
/// テスト（desktop向けcargo test）でもパース挙動を検証できるよう `cfg(any(target_os = "android", test))` で有効化する。
#[cfg(any(target_os = "android", test))]
#[derive(serde::Deserialize)]
pub(crate) struct AndroidVideoDownloadPayload {
    pub(crate) variants: Vec<video::VideoVariantInput>,
    #[serde(rename = "suggestedFileName")]
    suggested_file_name: String,
}

/// Android版の進捗通知ヘルパー。desktop版の `ProgressEmitter` と対になる存在だが、
/// `app.emit_to` の代わりに `android_bridge::notify_video_download_progress` をJNI経由で呼ぶ。
/// 間引き判定は desktop版と同じ `video::should_emit_progress` + `MIN_PROGRESS_EMIT_INTERVAL` を使う。
#[cfg(target_os = "android")]
struct AndroidProgressNotifier {
    file_index: i32,
    file_count: i32,
    last_emit_at: Option<std::time::Instant>,
    is_first_call: bool,
}

#[cfg(target_os = "android")]
impl AndroidProgressNotifier {
    fn new(file_index: i32, file_count: i32) -> Self {
        Self {
            file_index,
            file_count,
            last_emit_at: None,
            is_first_call: true,
        }
    }

    /// 進捗コールバックから呼ぶ。間引き判定（`video::should_emit_progress`）を通ったときのみ
    /// `notify_video_download_progress` をJNI経由で呼ぶ（エラーは無視する。通知はベストエフォート）。
    /// `total` が None の場合は 0 を渡す（Kotlin側でindeterminate表示に切り替わるセンチネル値）。
    fn update(&mut self, current: u64, total: Option<u64>, is_last: bool) {
        let now = std::time::Instant::now();
        let elapsed = self
            .last_emit_at
            .map(|t| now.duration_since(t))
            .unwrap_or(std::time::Duration::MAX);

        if video::should_emit_progress(
            self.is_first_call,
            is_last,
            elapsed,
            MIN_PROGRESS_EMIT_INTERVAL,
        ) {
            let _ = crate::android_bridge::notify_video_download_progress(
                self.file_index,
                self.file_count,
                current as i64,
                total.map(|t| t as i64).unwrap_or(0),
            );
            self.last_emit_at = Some(now);
        }
        self.is_first_call = false;
    }
}

/// Android専用: JNIエントリポイント（android_bridge.rs の
/// `Java_com_natsuyasai_multicolumnx_AppBridge_onVideoDownloadRequest`）から呼ばれる。
/// `payload_json` は `{ variants, suggestedFileName }` 形式のJSON文字列。
///
/// desktop版 `download_video` と異なり保存ダイアログはKotlin側（SAF）が担当するため、
/// この関数は「ダウンロードしてアプリのキャッシュ領域に書き込み →
/// `android_bridge::save_downloaded_video` でKotlin側へ保存を依頼する」までを行う。
/// - mp4 progressive があれば1ファイルを保存依頼する。
/// - mp4が無くHLSのみの場合は映像・音声を別ファイルとしてそれぞれ保存依頼する
///   （音声トラックが無ければ映像のみ）。
///
/// 処理本体は内部の async ブロックに切り出し、その成否に関わらず必ず
/// `notify_video_download_finished` を呼んでからその結果を返す
/// （`?` による早期returnが複数あるため、素直に書くとFinished通知漏れが起きるのを防ぐ）。
/// 失敗したときは、Finished の前に `notify_video_download_failed` で失敗の通知を依頼する
/// （後始末は `finish_android_video_download`）。
#[cfg(target_os = "android")]
pub async fn handle_android_video_download_request(
    app: &tauri::AppHandle,
    payload_json: &str,
) -> Result<(), String> {
    use tauri::Manager;

    let result: Result<(), String> = async {
        let payload: AndroidVideoDownloadPayload = serde_json::from_str(payload_json)
            .map_err(|e| format!("failed to parse video download payload: {e}"))?;

        let plan = plan_download(&payload.variants)?;
        let base_name = video::sanitize_filename(&payload.suggested_file_name);

        // payload解析・plan_download成功後、実ダウンロード開始前にForeground Serviceを起動させる。
        let _ = crate::android_bridge::notify_video_download_started();

        let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;

        let client = http::build_client()?;

        match plan {
            DownloadPlan::SingleMp4 { url } => {
                video::validate_variant_url(&url)?;

                let file_name = format!("{base_name}.mp4");
                let temp_path = cache_dir.join(&file_name);
                video::download_to_file_or_cleanup(&temp_path, |mut file| {
                    let client = &client;
                    async move {
                        let mut notifier = AndroidProgressNotifier::new(1, 1);
                        let mut on_progress = |current: u64, total: Option<u64>| {
                            let is_last = total.is_some_and(|t| current >= t);
                            notifier.update(current, total, is_last);
                        };
                        http::download_to_writer(client, &url, &mut file, &mut on_progress).await
                    }
                })
                .await?;
                crate::android_bridge::save_downloaded_video(
                    &temp_path.to_string_lossy(),
                    &file_name,
                    "video/mp4",
                )
            }
            DownloadPlan::HlsTracks {
                master_playlist_url,
            } => {
                video::validate_variant_url(&master_playlist_url)?;

                let mut master_bytes: Vec<u8> = Vec::new();
                http::download_to_writer(
                    &client,
                    &master_playlist_url,
                    &mut master_bytes,
                    &mut |_, _| {},
                )
                .await?;
                let master_text = String::from_utf8(master_bytes)
                    .map_err(|e| format!("master playlist is not valid utf-8: {e}"))?;

                let tracks = hls::select_best_tracks(&master_text, &master_playlist_url)?;
                let file_count = if tracks.audio_playlist_url.is_some() {
                    2
                } else {
                    1
                };

                let video_file_name = format!("{base_name}_video.mp4");
                let video_temp_path = cache_dir.join(&video_file_name);
                video::download_to_file_or_cleanup(&video_temp_path, |mut file| {
                    let client = &client;
                    let video_playlist_url = &tracks.video_playlist_url;
                    async move {
                        let mut notifier = AndroidProgressNotifier::new(1, file_count);
                        let mut on_progress = |current: u32, total: u32| {
                            let is_last = current >= total;
                            notifier.update(current as u64, Some(total as u64), is_last);
                        };
                        hls::download_track_to_writer(
                            client,
                            video_playlist_url,
                            &mut file,
                            &mut on_progress,
                        )
                        .await
                    }
                })
                .await?;
                crate::android_bridge::save_downloaded_video(
                    &video_temp_path.to_string_lossy(),
                    &video_file_name,
                    "video/mp4",
                )?;

                if let Some(audio_url) = tracks.audio_playlist_url {
                    let audio_file_name = format!("{base_name}_audio.m4a");
                    let audio_temp_path = cache_dir.join(&audio_file_name);
                    video::download_to_file_or_cleanup(&audio_temp_path, |mut file| {
                        let client = &client;
                        async move {
                            let mut notifier = AndroidProgressNotifier::new(2, file_count);
                            let mut on_progress = |current: u32, total: u32| {
                                let is_last = current >= total;
                                notifier.update(current as u64, Some(total as u64), is_last);
                            };
                            hls::download_track_to_writer(
                                client,
                                &audio_url,
                                &mut file,
                                &mut on_progress,
                            )
                            .await
                        }
                    })
                    .await?;
                    crate::android_bridge::save_downloaded_video(
                        &audio_temp_path.to_string_lossy(),
                        &audio_file_name,
                        "audio/mp4",
                    )?;
                }

                Ok(())
            }
        }
    }
    .await;

    finish_android_video_download(
        &result,
        || {
            let _ = crate::android_bridge::notify_video_download_failed();
        },
        || {
            let _ = crate::android_bridge::notify_video_download_finished();
        },
    );
    result
}

/// Android のダウンロード処理の後始末。失敗なら失敗の通知を依頼してから、
/// 成否に関わらず進捗の通知（Foreground Service）を終了させる。
/// 失敗の通知を先に出すのは、進捗の通知が消えた後に何も残らない時間を作らないため。
#[cfg(any(target_os = "android", test))]
fn finish_android_video_download(
    result: &Result<(), String>,
    notify_failed: impl FnOnce(),
    notify_finished: impl FnOnce(),
) {
    if result.is_err() {
        notify_failed();
    }
    notify_finished();
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;

    #[test]
    fn download_videoは呼び出し元webview宛てに進捗を送る() {
        const SOURCE: &str = include_str!("video_download.rs");
        let start = SOURCE
            .find("pub async fn download_video(")
            .expect("download_video の定義が見つかること");
        let end = SOURCE[start..]
            .find(") -> Result")
            .expect("引数リストの終端が見つかること")
            + start;
        let signature = &SOURCE[start..end];
        assert!(signature.contains("webview: tauri::Webview"));
        assert!(!signature.contains("tauri::Window"));
    }

    fn mp4(bitrate: Option<u64>, url: &str) -> video::VideoVariantInput {
        video::VideoVariantInput {
            content_type: "video/mp4".to_string(),
            bitrate,
            url: url.to_string(),
        }
    }

    fn hls_variant(url: &str) -> video::VideoVariantInput {
        video::VideoVariantInput {
            content_type: "application/x-mpegURL".to_string(),
            bitrate: None,
            url: url.to_string(),
        }
    }

    mod build_progress_payloadのテスト {
        use super::*;

        #[test]
        fn 各フィールドが引数通りに設定される() {
            let result = build_progress_payload(1, 2, 512, Some(1024), "downloading");
            assert_eq!(
                result,
                VideoDownloadProgress {
                    file_index: 1,
                    file_count: 2,
                    current: 512,
                    total: Some(1024),
                    phase: "downloading".to_string(),
                }
            );
        }

        #[test]
        fn totalがnoneのときはnoneのまま設定される() {
            let result = build_progress_payload(1, 1, 100, None, "downloading");
            assert_eq!(result.total, None);
        }

        #[test]
        fn hlsのセグメント単位の値をu32からu64に変換できる() {
            let current: u32 = 3;
            let total: u32 = 10;
            let result =
                build_progress_payload(1, 2, current as u64, Some(total as u64), "downloading");
            assert_eq!(result.current, 3u64);
            assert_eq!(result.total, Some(10u64));
        }

        #[test]
        fn phaseにcompletedを指定できる() {
            let result = build_progress_payload(1, 1, 100, Some(100), "completed");
            assert_eq!(result.phase, "completed");
        }

        #[test]
        fn phaseにfailedを指定できる() {
            let result = build_progress_payload(1, 1, 50, Some(100), "failed");
            assert_eq!(result.phase, "failed");
        }
    }

    mod plan_downloadのテスト {
        use super::*;

        #[test]
        fn mp4_variantがあればsinglemp4を返す() {
            let variants = vec![mp4(Some(832_000), "https://video.twimg.com/a.mp4")];
            let result = plan_download(&variants);
            assert_eq!(
                result,
                Ok(DownloadPlan::SingleMp4 {
                    url: "https://video.twimg.com/a.mp4".to_string()
                })
            );
        }

        #[test]
        fn 複数mp4_variantがあれば最大bitrateのurlを選ぶ() {
            let variants = vec![
                mp4(Some(256_000), "https://video.twimg.com/low.mp4"),
                mp4(Some(2_176_000), "https://video.twimg.com/high.mp4"),
                mp4(Some(832_000), "https://video.twimg.com/mid.mp4"),
            ];
            let result = plan_download(&variants);
            assert_eq!(
                result,
                Ok(DownloadPlan::SingleMp4 {
                    url: "https://video.twimg.com/high.mp4".to_string()
                })
            );
        }

        #[test]
        fn mp4が無くhlsがあればhlstracksを返す() {
            let variants = vec![hls_variant("https://video.twimg.com/master.m3u8")];
            let result = plan_download(&variants);
            assert_eq!(
                result,
                Ok(DownloadPlan::HlsTracks {
                    master_playlist_url: "https://video.twimg.com/master.m3u8".to_string()
                })
            );
        }

        #[test]
        fn mp4とhls両方あればmp4を優先する() {
            let variants = vec![
                hls_variant("https://video.twimg.com/master.m3u8"),
                mp4(Some(500_000), "https://video.twimg.com/only.mp4"),
            ];
            let result = plan_download(&variants);
            assert_eq!(
                result,
                Ok(DownloadPlan::SingleMp4 {
                    url: "https://video.twimg.com/only.mp4".to_string()
                })
            );
        }

        #[test]
        fn どちらも無ければerrを返す() {
            let variants: Vec<video::VideoVariantInput> = vec![];
            let result = plan_download(&variants);
            assert!(result.is_err());
        }

        #[test]
        fn 対応しないcontent_typeのみならerrを返す() {
            let variants = vec![video::VideoVariantInput {
                content_type: "image/jpeg".to_string(),
                bitrate: None,
                url: "https://video.twimg.com/thumb.jpg".to_string(),
            }];
            let result = plan_download(&variants);
            assert!(result.is_err());
        }
    }

    #[cfg(desktop)]
    mod resolve_saved_pathのテスト {
        use super::*;

        #[test]
        fn noneならnoneを返す() {
            let result = resolve_saved_path(None);
            assert_eq!(result, Ok(None));
        }

        #[test]
        fn pathバリアントならそのままpathbufを返す() {
            let file_path =
                tauri_plugin_dialog::FilePath::from(std::path::PathBuf::from("/tmp/a.mp4"));
            let result = resolve_saved_path(Some(file_path));
            assert_eq!(result, Ok(Some(std::path::PathBuf::from("/tmp/a.mp4"))));
        }

        #[test]
        fn file_urlならpathに変換される() {
            let path = std::env::temp_dir().join("mcx_video_download_test_b.mp4");
            let url = url::Url::from_file_path(&path).unwrap();
            let file_path = tauri_plugin_dialog::FilePath::from(url);
            let result = resolve_saved_path(Some(file_path));
            assert_eq!(result, Ok(Some(path)));
        }

        #[test]
        fn file以外のurlならエラーになる() {
            let url = url::Url::parse("https://example.com/c.mp4").unwrap();
            let file_path = tauri_plugin_dialog::FilePath::from(url);
            let result = resolve_saved_path(Some(file_path));
            assert!(result.is_err());
        }
    }

    mod android_video_download_payloadのテスト {
        use super::*;

        #[test]
        fn camelcaseフィールドを正しくパースできる() {
            let json = r#"{
                "variants": [
                    { "contentType": "video/mp4", "bitrate": 832000, "url": "https://video.twimg.com/a.mp4" }
                ],
                "suggestedFileName": "my video"
            }"#;
            let payload: Result<AndroidVideoDownloadPayload, _> = serde_json::from_str(json);
            assert!(payload.is_ok());
            let payload = payload.unwrap();
            assert_eq!(payload.suggested_file_name, "my video");
            assert_eq!(payload.variants.len(), 1);
            assert_eq!(payload.variants[0].content_type, "video/mp4");
            assert_eq!(payload.variants[0].bitrate, Some(832_000));
            assert_eq!(payload.variants[0].url, "https://video.twimg.com/a.mp4");
        }

        #[test]
        fn bitrateがnullでもパースできる() {
            let json = r#"{
                "variants": [
                    { "contentType": "application/x-mpegURL", "bitrate": null, "url": "https://video.twimg.com/master.m3u8" }
                ],
                "suggestedFileName": "video"
            }"#;
            let payload: Result<AndroidVideoDownloadPayload, _> = serde_json::from_str(json);
            assert!(payload.is_ok());
            assert_eq!(payload.unwrap().variants[0].bitrate, None);
        }

        #[test]
        fn suggestedfilenameが無ければエラーになる() {
            let json = r#"{
                "variants": []
            }"#;
            let payload: Result<AndroidVideoDownloadPayload, _> = serde_json::from_str(json);
            assert!(payload.is_err());
        }

        #[test]
        fn snake_caseのsuggested_file_nameは受け付けない() {
            let json = r#"{
                "variants": [],
                "suggested_file_name": "video"
            }"#;
            let payload: Result<AndroidVideoDownloadPayload, _> = serde_json::from_str(json);
            assert!(payload.is_err());
        }
    }

    mod finish_android_video_download {
        use super::*;
        use std::cell::RefCell;

        /// 後始末が呼んだ通知の順序を記録して返す。
        fn run(result: Result<(), String>) -> Vec<&'static str> {
            let calls = RefCell::new(Vec::new());
            finish_android_video_download(
                &result,
                || calls.borrow_mut().push("failed"),
                || calls.borrow_mut().push("finished"),
            );
            calls.into_inner()
        }

        #[test]
        fn androidで動画のダウンロードが失敗すると失敗の通知を出す() {
            let calls = run(Err("http error: 500".to_string()));

            assert_eq!(calls, vec!["failed", "finished"]);
        }

        #[test]
        fn androidでダウンロードを始める前に失敗したときも失敗の通知を出す() {
            let plan_error = plan_download(&[]).unwrap_err();

            let calls = run(Err(plan_error));

            assert_eq!(calls, vec!["failed", "finished"]);
        }

        #[test]
        fn hlsで映像の保存へ進んだ後に音声のダウンロードが失敗したときも失敗の通知を出す() {
            let calls = run(Err("audio track download failed".to_string()));

            assert!(calls.contains(&"failed"));
            assert_eq!(calls.last(), Some(&"finished"));
        }

        #[test]
        fn androidで動画のダウンロードが成功したときは失敗の通知を出さない() {
            let calls = run(Ok(()));

            assert_eq!(calls, vec!["finished"]);
        }
    }
}
