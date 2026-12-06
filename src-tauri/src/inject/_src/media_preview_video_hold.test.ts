// 拡大表示の再生中に元の画面の動画を一時停止し、閉じたら再開することを検証する。
import { describe, it, expect, beforeEach } from "vitest";
import {
  GIF_THUMBNAIL,
  makePlayable,
  postPlayingVideo,
  type VideoState,
} from "./media_preview_test_dom";
import { mcxPreviewHoldVideos } from "./media_preview_video_hold";

const OTHER_THUMBNAIL =
  "https://pbs.twimg.com/amplify_video_thumb/2/img/Other.jpg";

function addVideo(state: VideoState = {}, thumbnail = OTHER_THUMBNAIL) {
  const media = postPlayingVideo(thumbnail);
  return { ...media, ...makePlayable(media.video, state) };
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("inject/media_preview_video_hold", () => {
  it.each([
    ["無音で自動再生", { muted: true }],
    ["音ありで再生", {}],
  ])(
    "拡大表示で動画を再生するとカラムの同じ動画が一時停止し閉じると再開する（%s）",
    (_name, state) => {
      const same = addVideo(state);

      const release = mcxPreviewHoldVideos(same.tweetPhoto);
      expect(same.video.paused).toBe(true);

      release();
      expect(same.video.paused).toBe(false);
    },
  );

  it("停止していた動画は拡大表示を閉じても再生されない", () => {
    const same = addVideo({ paused: true });
    const other = addVideo({ paused: true });

    mcxPreviewHoldVideos(same.tweetPhoto)();

    expect(same.play).not.toHaveBeenCalled();
    expect(other.play).not.toHaveBeenCalled();
    expect(same.video.paused).toBe(true);
  });

  it("拡大表示の再生中は同じカラムの音が出ているほかの動画が一時停止する", () => {
    const same = addVideo({ muted: true });
    const other = addVideo();

    const release = mcxPreviewHoldVideos(same.tweetPhoto);
    expect(other.video.paused).toBe(true);

    release();
    expect(other.video.paused).toBe(false);
  });

  it.each([
    ["無音のほかの動画", { muted: true }, OTHER_THUMBNAIL],
    ["音量が0のほかの動画", { volume: 0 }, OTHER_THUMBNAIL],
    ["ほかの再生中のGIF（音を持たない）", {}, GIF_THUMBNAIL],
  ])("%sは止めない", (_name, state, thumbnail) => {
    const same = addVideo({ muted: true });
    const other = addVideo(state, thumbnail);

    mcxPreviewHoldVideos(same.tweetPhoto);

    expect(other.pause).not.toHaveBeenCalled();
  });

  it("Xの再生部品が再生し直しても止め直すのは1つの動画につき3回までである", () => {
    const same = addVideo();
    mcxPreviewHoldVideos(same.tweetPhoto);

    for (let i = 0; i < 3; i++) {
      void same.video.play();
      expect(same.video.paused).toBe(true);
    }
    void same.video.play();

    expect(same.video.paused).toBe(false);
    expect(same.pause).toHaveBeenCalledTimes(4);
  });

  it("再開の指示を重ねても再生の再開は1回で、その後の再生は止めない", () => {
    const same = addVideo();
    const release = mcxPreviewHoldVideos(same.tweetPhoto);

    release();
    release();
    expect(same.play).toHaveBeenCalledTimes(1);

    void same.video.play();
    expect(same.video.paused).toBe(false);
  });

  it("画面から無くなった動画は再開しない", () => {
    const same = addVideo();
    const release = mcxPreviewHoldVideos(same.tweetPhoto);

    same.tweetPhoto.remove();
    release();

    expect(same.play).not.toHaveBeenCalled();
  });

  it("再開が拒否されてもほかの動画は再開する", async () => {
    const same = addVideo();
    const other = addVideo();
    same.video.play = () => Promise.reject(new Error("denied"));
    const release = mcxPreviewHoldVideos(same.tweetPhoto);

    release();
    await Promise.resolve();

    expect(other.video.paused).toBe(false);
  });
});
