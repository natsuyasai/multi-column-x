// 拡大表示で動画を再生している間、元の画面の動画を一時停止する。
// このファイルを import してよいのは media_preview エントリとその配下だけ。

import { mcxPreviewIsAudibleVideo } from "./media_preview_target";

/** X の再生部品が再生し直そうとした場合に止め直す回数の上限（再生と停止の繰り返しを避ける）。 */
const MCX_PREVIEW_MAX_REPAUSE = 3;

/** 動画を一時停止して再生し直しを抑える。戻り値は抑えるのをやめて再開する関数。 */
function mcxPreviewHoldVideo(video: HTMLVideoElement): () => void {
  let repaused = 0;
  const repause = (): void => {
    if (repaused >= MCX_PREVIEW_MAX_REPAUSE) return;
    repaused++;
    video.pause();
  };
  video.pause();
  video.addEventListener("play", repause);
  return () => {
    video.removeEventListener("play", repause);
    if (video.isConnected) video.play()?.catch(() => {});
  };
}

/**
 * 元のメディアの箱で再生中の動画と、ページ内で音が出ているほかの動画を一時停止する。
 * 戻り値は一時停止した動画の再生を再開する関数（2 回目以降の呼び出しは何もしない）。
 */
export function mcxPreviewHoldVideos(element: HTMLElement): () => void {
  const targets = Array.from(document.querySelectorAll("video")).filter(
    (video) =>
      element.contains(video) ? !video.paused : mcxPreviewIsAudibleVideo(video),
  );
  let releases = targets.map(mcxPreviewHoldVideo);
  return () => {
    const pending = releases;
    releases = [];
    pending.forEach((release) => release());
  };
}
