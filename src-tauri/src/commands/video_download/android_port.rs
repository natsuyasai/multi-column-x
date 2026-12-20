//! Android の動画ダウンロードの実装側（Kotlin への JNI 呼び出しと HTTP ダウンロード）。
//! 順序は `android::DownloadCoordinator` が決める。ここはその指示を実際の操作にするだけ。
//! ログには動画の URL・保存先の URI を出さない。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use tauri::Manager;

use super::android::{DownloadFile, DownloadPort, Picked, TrackKind};
use super::replies::{Reply, REPLIES};
use super::{
    download_hls_track_with_progress, fetch_master_playlist, plan_download,
    AndroidProgressNotifier, AndroidVideoDownloadPayload, DownloadPlan,
};
use crate::android_bridge as bridge;
use crate::video::{self, hls, http};

/// 1 回のダウンロード要求の実装。
pub(super) struct AndroidPort {
    app: tauri::AppHandle,
    payload_json: String,
    /// 一時ファイル名の衝突を避けるための要求ごとの ID。
    request_id: i64,
    /// `resolve_files` で作った HTTP クライアント（`download` で使い回す）。
    client: OnceLock<reqwest::Client>,
}

impl AndroidPort {
    pub(super) fn new(app: tauri::AppHandle, payload_json: String) -> Self {
        Self {
            app,
            payload_json,
            request_id: REPLIES.next_id(),
            client: OnceLock::new(),
        }
    }

    fn temp_path(&self, file_name: &str) -> Result<PathBuf, String> {
        let cache_dir = self.app.path().app_cache_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
        Ok(cache_dir.join(format!("video-download-{}-{file_name}", self.request_id)))
    }
}

/// HLS の master playlist から、保存するファイル（映像、音声の順。音声が無ければ映像のみ）を決める。
fn hls_files(base_name: &str, tracks: hls::SelectedTracks) -> Vec<DownloadFile> {
    let mut files = vec![DownloadFile {
        url: tracks.video_playlist_url,
        file_name: format!("{base_name}_video.mp4"),
        kind: TrackKind::Hls,
    }];
    if let Some(audio_url) = tracks.audio_playlist_url {
        files.push(DownloadFile {
            url: audio_url,
            file_name: format!("{base_name}_audio.m4a"),
            kind: TrackKind::Hls,
        });
    }
    files
}

/// mp4 を `temp_path` へダウンロードし、進捗を Android に通知する（失敗時は一時ファイルを削除する）。
async fn download_mp4_with_progress(
    client: &reqwest::Client,
    url: &str,
    temp_path: &Path,
    file_index: i32,
    file_count: i32,
) -> Result<(), String> {
    video::download_to_file_or_cleanup(temp_path, |mut file| async move {
        let mut notifier = AndroidProgressNotifier::new(file_index, file_count);
        let mut on_progress = |current: u64, total: Option<u64>| {
            let is_last = total.is_some_and(|t| current >= t);
            notifier.update(current, total, is_last);
        };
        http::download_to_writer(client, url, &mut file, &mut on_progress).await
    })
    .await
}

impl DownloadPort for AndroidPort {
    async fn request_notification_permission(&self) {
        let pending = REPLIES.register();
        if bridge::request_notification_permission(pending.id()).is_err() {
            return;
        }
        // 許可・拒否のどちらでも続行する
        let _ = pending.wait().await;
    }

    async fn resolve_files(&self) -> Result<Vec<DownloadFile>, String> {
        let payload: AndroidVideoDownloadPayload = serde_json::from_str(&self.payload_json)
            .map_err(|e| format!("failed to parse video download payload: {e}"))?;
        let plan = plan_download(&payload.variants)?;
        let base_name = video::sanitize_filename(&payload.suggested_file_name);
        let client = http::build_client()?;

        let files = match plan {
            DownloadPlan::SingleMp4 { url } => {
                video::validate_variant_url(&url)?;
                vec![DownloadFile {
                    url,
                    file_name: format!("{base_name}.mp4"),
                    kind: TrackKind::Mp4,
                }]
            }
            DownloadPlan::HlsTracks {
                master_playlist_url,
            } => {
                video::validate_variant_url(&master_playlist_url)?;
                let master_text = fetch_master_playlist(&client, &master_playlist_url).await?;
                let tracks = hls::select_best_tracks(&master_text, &master_playlist_url)?;
                hls_files(&base_name, tracks)
            }
        };
        let _ = self.client.set(client);
        Ok(files)
    }

    async fn pick_destination(&self, file_name: &str) -> Result<Picked, String> {
        let pending = REPLIES.register();
        bridge::pick_video_destination(pending.id(), file_name)?;
        match pending.wait().await {
            Reply::Picked(uri) => Ok(Picked::Destination(uri)),
            Reply::Cancelled => Ok(Picked::Cancelled),
            Reply::Aborted => Ok(Picked::Aborted),
            Reply::Error(error) => Err(error),
            _ => Err("unexpected reply for destination picker".to_string()),
        }
    }

    async fn download(
        &self,
        file: &DownloadFile,
        index: i32,
        count: i32,
    ) -> Result<PathBuf, String> {
        let client = self
            .client
            .get()
            .ok_or_else(|| "http client is not ready".to_string())?;
        let temp_path = self.temp_path(&file.file_name)?;
        // 前の動画の進捗が通知に残らないよう、開始時にこのファイルの進捗へ切り替える
        let _ = bridge::notify_video_download_progress(index, count, 0, 0);
        match file.kind {
            TrackKind::Mp4 => {
                download_mp4_with_progress(client, &file.url, &temp_path, index, count).await?;
            }
            TrackKind::Hls => {
                download_hls_track_with_progress(client, &file.url, &temp_path, index, count)
                    .await?;
            }
        }
        Ok(temp_path)
    }

    async fn write(&self, temp: &Path, destination: &str) -> Result<String, String> {
        let pending = REPLIES.register();
        bridge::write_video_to_destination(pending.id(), &temp.to_string_lossy(), destination)?;
        match pending.wait().await {
            Reply::Written(name) => Ok(name),
            Reply::Error(error) => Err(error),
            _ => Err("unexpected reply for destination write".to_string()),
        }
    }

    fn remove_temp(&self, temp: &Path) {
        let _ = std::fs::remove_file(temp);
    }

    fn delete_destination(&self, destination: &str) {
        if bridge::delete_video_destination(destination).is_err() {
            eprintln!("[video download] failed to request destination deletion");
        }
    }

    fn notify_started(&self) {
        let _ = bridge::notify_video_download_started();
    }

    fn notify_completed(&self, names: &[String]) {
        let _ = bridge::notify_video_download_completed(&names.join(", "));
    }

    fn notify_failed(&self) {
        let _ = bridge::notify_video_download_failed();
    }

    fn notify_finished(&self) {
        let _ = bridge::notify_video_download_finished();
    }
}
