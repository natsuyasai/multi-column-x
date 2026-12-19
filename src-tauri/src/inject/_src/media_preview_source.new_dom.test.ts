// 新しい X の画面の動画・GIF で、拡大表示の再生とダウンロードに使う variants と mp4 の URL を、
// 動画プレイヤー（video の親）の fiber の children.props から取り出せることを検証する。
import { describe, it, expect, beforeEach } from "vitest";
import "./x_dom";
import {
  mcxPreviewVideoData,
  mcxPreviewVideoUrl,
} from "./media_preview_source";
import {
  mcxPreviewFindTarget,
  type McxPreviewTarget,
} from "./media_preview_target";
import { buildPost, buildTimelineSection } from "./x_dom_test_dom";

const MP4_LOW = "https://video.twimg.com/amplify_video/1/vid/low.mp4";
const MP4_HIGH = "https://video.twimg.com/amplify_video/1/vid/high.mp4";
const HLS = "https://video.twimg.com/amplify_video/1/pl/x.m3u8";

function mount(options: Parameters<typeof buildPost>[0]): HTMLElement {
  const post = buildPost(options);
  const main = document.createElement("main");
  main.appendChild(buildTimelineSection([post]));
  document.body.appendChild(main);
  return post;
}

function targetOf(post: Element): McxPreviewTarget {
  const target = mcxPreviewFindTarget(post.querySelector("video")!, {
    pathname: "/home",
    blurEnabled: false,
  });
  if (!target) throw new Error("対象メディアではありません");
  return target;
}

/** 動画プレイヤーの fiber に、新しい画面の children.props を持たせる。 */
function attachVideoProps(player: Element, childrenProps: unknown): void {
  (player as unknown as Record<string, unknown>)["__reactFiber$test"] = {
    memoizedProps: { children: { props: childrenProps } },
    return: null,
  };
}

function variantsProps(variants: unknown[], extra: object = {}) {
  return {
    content: { tweetId: "1900000000000000001" },
    controlBarTopContent: {
      props: { media: { video_info: { variants } } },
    },
    ...extra,
  };
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("新しい X の画面: 動画の URL", () => {
  it("fiber の video_info.variants からビットレートが最大の mp4 と投稿の ID を取る", () => {
    const post = mount({ video: true });
    attachVideoProps(
      post.querySelector("video")!.parentElement!,
      variantsProps([
        { bitrate: null, content_type: "application/x-mpegURL", url: HLS },
        { bitrate: 256000, content_type: "video/mp4", url: MP4_LOW },
        { bitrate: 832000, content_type: "video/mp4", url: MP4_HIGH },
      ]),
    );

    const data = mcxPreviewVideoData(targetOf(post));

    expect(data.url).toBe(MP4_HIGH);
    expect(data.statusId).toBe("1900000000000000001");
    expect(data.variants.map((v) => v.url)).toEqual([HLS, MP4_LOW, MP4_HIGH]);
    expect(data.variants[0]).toEqual({
      contentType: "application/x-mpegURL",
      url: HLS,
      bitrate: 0,
    });
  });

  it("variants が無く progressiveSrc だけのときはその mp4 を使う", () => {
    const post = mount({ video: true });
    attachVideoProps(post.querySelector("video")!.parentElement!, {
      progressiveSrc: MP4_HIGH,
      content: { tweetId: "1900000000000000001" },
    });

    expect(mcxPreviewVideoUrl(targetOf(post))).toBe(MP4_HIGH);
  });

  it("動画のホスト以外の mp4 は再生に使わない", () => {
    const post = mount({ video: true });
    attachVideoProps(
      post.querySelector("video")!.parentElement!,
      variantsProps([
        {
          bitrate: 1,
          content_type: "video/mp4",
          url: "https://example.com/evil.mp4",
        },
      ]),
    );

    expect(mcxPreviewVideoUrl(targetOf(post))).toBeNull();
  });

  it("HLS しか無いときは再生用の URL は無く、保存用の variants は残る", () => {
    const post = mount({ video: true });
    attachVideoProps(
      post.querySelector("video")!.parentElement!,
      variantsProps([
        { bitrate: null, content_type: "application/x-mpegURL", url: HLS },
      ]),
    );

    const data = mcxPreviewVideoData(targetOf(post));

    expect(data.url).toBeNull();
    expect(data.variants).toHaveLength(1);
  });

  it("グループ（video の親の親）の fiber に props があっても取れる", () => {
    const post = mount({ video: true });
    attachVideoProps(
      post.querySelector("video")!.parentElement!.parentElement!,
      {
        downloadUrl: MP4_LOW,
      },
    );

    expect(mcxPreviewVideoUrl(targetOf(post))).toBe(MP4_LOW);
  });

  it("引用の中の動画も同じように取れる", () => {
    const post = mount({
      quoted: { user: "bob", id: "1900000000000000050", video: true },
    });
    attachVideoProps(post.querySelector("video")!.parentElement!, {
      progressiveSrc: MP4_HIGH,
    });

    expect(mcxPreviewVideoUrl(targetOf(post))).toBe(MP4_HIGH);
  });

  it("GIF はサムネイルの名前から tweet_video の mp4 の URL を組み立てる", () => {
    const post = mount({ gif: true });

    expect(mcxPreviewVideoUrl(targetOf(post))).toBe(
      "https://video.twimg.com/tweet_video/Gif1.mp4",
    );
  });

  it("fiber が無い動画は URL も variants も無い", () => {
    const post = mount({ video: true });

    const data = mcxPreviewVideoData(targetOf(post));

    expect(data).toEqual({ variants: [], url: null, statusId: "" });
  });
});
