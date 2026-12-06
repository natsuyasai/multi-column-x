// 拡大表示で読み込む高解像度の画像と動画の URL を、サムネイルの URL と
// X の React の内部データ（fiber）から取り出せることを検証する。
import { describe, it, expect, beforeEach } from "vitest";
import {
  mcxPreviewImageUrl,
  mcxPreviewVideoData,
  mcxPreviewVideoUrl,
} from "./media_preview_source";
import {
  mcxPreviewFindTarget,
  type McxPreviewTarget,
} from "./media_preview_target";
import {
  CARD_THUMBNAIL,
  GIF_THUMBNAIL,
  HLS_ONLY,
  MP4_HIGH,
  MP4_LOW,
  VIDEO_THUMBNAIL,
  attachFiber,
  linkCard,
  playerVariants,
  playingVideo,
  postPlayingVideo,
  postVideo,
  quoted,
  article,
  pendingVideo,
  testid,
  tweetMedia,
} from "./media_preview_test_dom";

function targetOf(node: Element): McxPreviewTarget {
  const target = mcxPreviewFindTarget(node, {
    pathname: "/home",
    blurEnabled: false,
  });
  if (!target) throw new Error("対象メディアではありません");
  return target;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("高解像度の画像のURL", () => {
  it.each([
    [
      "https://pbs.twimg.com/media/abc?format=png&name=small",
      "https://pbs.twimg.com/media/abc?format=png&name=large",
    ],
    [
      "https://pbs.twimg.com/media/abc.png",
      "https://pbs.twimg.com/media/abc?format=png&name=large",
    ],
    [
      "https://pbs.twimg.com/media/abc",
      "https://pbs.twimg.com/media/abc?format=jpg&name=large",
    ],
    [
      "https://pbs.twimg.com/card_img/1/xyz?format=jpg&name=360x360",
      "https://pbs.twimg.com/card_img/1/xyz?format=jpg&name=orig",
    ],
  ])("%s は大きい画像のURLになる", (thumbnail, expected) => {
    expect(mcxPreviewImageUrl(thumbnail)).toBe(expected);
  });
});

describe("対象メディアは拡大表示できる（動画のURL）", () => {
  it("投稿の動画は投稿のデータからビットレートが最大のmp4を使う", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, { 31: { tweet: tweetMedia() } });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(MP4_HIGH);
  });

  it("引用投稿内の動画は一致しない投稿のデータで打ち切らず上までたどる", () => {
    const created = pendingVideo();
    article(quoted(testid("testCondensedMedia", created.tweetPhoto)));
    const other = tweetMedia(
      "https://pbs.twimg.com/amplify_video_thumb/9/a.jpg",
      [{ content_type: "video/mp4", url: MP4_LOW, bitrate: 632000 }],
    );
    attachFiber(created.tweetPhoto, {
      20: { tweet: other },
      61: { tweet: tweetMedia() },
    });

    expect(mcxPreviewVideoUrl(targetOf(created.image))).toBe(MP4_HIGH);
  });

  it.each([
    ["リポストの動画", { retweeted_status: tweetMedia() }],
    ["引用された投稿の動画", { quoted_status: tweetMedia() }],
    [
      "リポストされた引用の動画",
      { retweeted_status: { quoted_status: tweetMedia() } },
    ],
  ])("%sは投稿の内側のデータから取り出す", (_name, tweet) => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, { 31: { tweet } });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(MP4_HIGH);
  });

  it("再生前の動画は箱より上にある再生用データをサムネイルが一致すれば使う", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      9: {
        media: [
          {
            poster: {
              url: "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA.jpg",
            },
            source: { variants: playerVariants() },
          },
        ],
      },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(MP4_HIGH);
  });

  it("箱より上の再生用データはサムネイルが一致しなければ使わない", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      9: {
        media: [
          {
            poster: {
              url: "https://pbs.twimg.com/amplify_video_thumb/9/a.jpg",
            },
            source: { variants: playerVariants() },
          },
        ],
        variants: playerVariants(),
      },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();
  });

  it("箱より上の再生用データはサムネイルの指定が無ければ使わない", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      9: { media: [{ source: { variants: playerVariants() } }] },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();
  });

  it("再生部品に作り替わった動画は部品のデータを使う", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, { paused: true });
    attachFiber(video.component, { 3: { variants: playerVariants() } });

    expect(mcxPreviewVideoUrl(targetOf(video.surface))).toBe(MP4_HIGH);
  });

  it("再生部品の別の形のデータを使う", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, { paused: true });
    attachFiber(video.component, {
      3: { media: [{ source: { variants: playerVariants() } }] },
    });

    expect(mcxPreviewVideoUrl(targetOf(video.surface))).toBe(MP4_HIGH);
  });

  it("投稿のGIFは投稿のデータの動画を使う", () => {
    const { image, tweetPhoto } = postVideo(GIF_THUMBNAIL);
    const url = "https://video.twimg.com/tweet_video/Other.mp4";
    attachFiber(tweetPhoto, {
      31: {
        tweet: tweetMedia("https://pbs.twimg.com/tweet_video_thumb/GifA.jpg", [
          { content_type: "video/mp4", url, bitrate: 0 },
        ]),
      },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(url);
  });

  it("GIFのデータが見つからなければサムネイルの名前からURLを組み立てる", () => {
    const { image } = postVideo(GIF_THUMBNAIL);

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(
      "https://video.twimg.com/tweet_video/GifA.mp4",
    );
  });

  it("リンクカードの動画部分は部品のデータを使う", () => {
    const video = playingVideo(CARD_THUMBNAIL, { paused: true });
    linkCard(video.player);
    attachFiber(video.component, { 5: { variants: playerVariants(MP4_LOW) } });

    expect(mcxPreviewVideoUrl(targetOf(video.surface))).toBe(MP4_LOW);
  });
});

describe("動画の再生とダウンロードに使うデータ", () => {
  const THUMBNAIL =
    "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA.jpg";
  const HLS_VARIANT = {
    contentType: "application/x-mpegURL",
    url: HLS_ONLY[0].url,
    bitrate: 0,
  };

  it("投稿のデータのvariants全体と再生に使うmp4と投稿のidを返す", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: { tweet: { ...tweetMedia(), id_str: "123" } },
    });

    const data = mcxPreviewVideoData(targetOf(image));

    expect(data.variants.map((v) => v.url)).toEqual([
      HLS_ONLY[0].url,
      MP4_LOW,
      MP4_HIGH,
    ]);
    expect(data.url).toBe(MP4_HIGH);
    expect(data.statusId).toBe("123");
  });

  it("投稿のidはメディアを持つ側の投稿のものを使う", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: {
        tweet: {
          id_str: "1",
          quoted_status: { ...tweetMedia(), id_str: "2" },
        },
      },
    });

    expect(mcxPreviewVideoData(targetOf(image)).statusId).toBe("2");
  });

  it.each([
    ["数字でない", "12a"],
    ["空", ""],
    ["文字列でない", 12],
  ])("投稿のidが%sなら空にする", (_name, id) => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: { tweet: { ...tweetMedia(), id_str: id } },
    });

    expect(mcxPreviewVideoData(targetOf(image)).statusId).toBe("");
  });

  it("HLS形式だけの場合はvariantsを返し再生に使うmp4は無い", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: { tweet: tweetMedia(THUMBNAIL, HLS_ONLY) },
    });

    const data = mcxPreviewVideoData(targetOf(image));

    expect(data.variants).toEqual([HLS_VARIANT]);
    expect(data.url).toBeNull();
  });

  it("投稿のデータがHLSだけでも再生部品のmp4があればそちらを使う", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, { paused: true });
    attachFiber(video.tweetPhoto, {
      31: { tweet: tweetMedia(THUMBNAIL, HLS_ONLY) },
    });
    attachFiber(video.component, { 3: { variants: playerVariants() } });

    expect(mcxPreviewVideoData(targetOf(video.surface)).url).toBe(MP4_HIGH);
  });

  it("GIFでデータが見つからなければ名前から組み立てたmp4だけをvariantsにする", () => {
    const { image } = postVideo(GIF_THUMBNAIL);

    expect(mcxPreviewVideoData(targetOf(image))).toEqual({
      variants: [
        {
          contentType: "video/mp4",
          url: "https://video.twimg.com/tweet_video/GifA.mp4",
          bitrate: 0,
        },
      ],
      url: "https://video.twimg.com/tweet_video/GifA.mp4",
      statusId: "",
    });
  });

  it("動画のデータが見つからなければ空になる", () => {
    const { image } = postVideo();

    expect(mcxPreviewVideoData(targetOf(image))).toEqual({
      variants: [],
      url: null,
      statusId: "",
    });
  });
});

describe("再生できない動画はサムネイルの拡大表示のままになる", () => {
  it("再生用データを取得できない", () => {
    const { image } = postVideo();

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();
  });

  it("再生用データがHLS形式だけ", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: {
        tweet: tweetMedia(
          "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA.jpg",
          HLS_ONLY,
        ),
      },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();
  });

  it("Xの動画配信以外のURLは使わない", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, {
      31: {
        tweet: tweetMedia(
          "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA.jpg",
          [
            {
              content_type: "video/mp4",
              url: "https://video.twimg.com.example.com/a.mp4",
              bitrate: 1,
            },
          ],
        ),
      },
    });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();
  });

  it("内部データは80段までしかたどらない", () => {
    const { image, tweetPhoto } = postVideo();
    attachFiber(tweetPhoto, { 80: { tweet: tweetMedia() } });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBeNull();

    attachFiber(tweetPhoto, { 79: { tweet: tweetMedia() } });

    expect(mcxPreviewVideoUrl(targetOf(image))).toBe(MP4_HIGH);
  });
});
