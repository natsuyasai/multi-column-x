// カーソルの下の要素から、拡大表示の対象メディアを判定できることを検証する。
import { describe, it, expect, beforeEach } from "vitest";
import { mcxPreviewFindTarget } from "./media_preview_target";
import {
  CARD_THUMBNAIL,
  GIF_THUMBNAIL,
  PHOTO_THUMBNAIL,
  VIDEO_THUMBNAIL,
  androidVideo,
  article,
  element,
  imageParts,
  linkCard,
  mediaTabItem,
  pendingVideo,
  photo,
  playingVideo,
  postAndroidVideo,
  postPhoto,
  postPlayingVideo,
  postVideo,
  quoted,
  setVideoState,
  smallVideoLinkCard,
  testid,
  videoViewer,
} from "./media_preview_test_dom";

const HOME = { pathname: "/home", blurEnabled: false };

function find(node: Element, context = HOME) {
  return mcxPreviewFindTarget(node, context);
}

function expectTarget(
  node: Element,
  box: Element,
  kind: string,
  thumbnailUrl: string,
) {
  const target = find(node);
  expect(target?.element).toBe(box);
  expect(target?.kind).toBe(kind);
  expect(target?.thumbnailUrl).toBe(thumbnailUrl);
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("対象メディアは拡大表示できる", () => {
  it("投稿の画像", () => {
    const { image, tweetPhoto } = postPhoto();

    expectTarget(image, tweetPhoto, "photo", PHOTO_THUMBNAIL);
  });

  it("投稿の動画", () => {
    const { image, tweetPhoto } = postVideo();

    expectTarget(image, tweetPhoto, "video", VIDEO_THUMBNAIL);
  });

  it("投稿の動画（再生部品に作り替わった後）", () => {
    const { surface, tweetPhoto } = postPlayingVideo(VIDEO_THUMBNAIL, {
      paused: true,
    });

    expectTarget(surface, tweetPhoto, "video", VIDEO_THUMBNAIL);
  });

  it("投稿のGIF", () => {
    const { image, tweetPhoto } = postVideo(GIF_THUMBNAIL);

    expectTarget(image, tweetPhoto, "gif", GIF_THUMBNAIL);
  });

  it("引用投稿内の画像", () => {
    const created = photo();
    article(quoted(created.link));

    expectTarget(created.image, created.tweetPhoto, "photo", PHOTO_THUMBNAIL);
  });

  it("引用投稿内の動画（小さい表示は再生ボタンが無い）", () => {
    const created = pendingVideo();
    created.playButton.remove();
    article(quoted(testid("testCondensedMedia", created.tweetPhoto)));

    expectTarget(created.image, created.tweetPhoto, "video", VIDEO_THUMBNAIL);
  });

  it("プロフィールのメディアタブの画像", () => {
    const { image, link } = mediaTabItem();

    expectTarget(image, link, "photo", PHOTO_THUMBNAIL);
  });

  it("リンクカードの画像部分", () => {
    const parts = imageParts(CARD_THUMBNAIL);
    linkCard(parts.box);

    expectTarget(parts.image, parts.box, "photo", CARD_THUMBNAIL);
    expectTarget(parts.background, parts.box, "photo", CARD_THUMBNAIL);
  });

  it("リンクカードの動画部分", () => {
    const video = playingVideo(CARD_THUMBNAIL, { paused: true });
    linkCard(video.player);

    expectTarget(video.surface, video.player, "video", CARD_THUMBNAIL);
  });

  it("小さい動画リンクカードの中央の重ね表示の上でもカードの画像部分を対象にする", () => {
    const card = smallVideoLinkCard();
    const overlayIcon = card.overlay.querySelector("svg") as Element;

    expectTarget(card.overlay, card.media, "photo", CARD_THUMBNAIL);
    expectTarget(overlayIcon, card.media, "photo", CARD_THUMBNAIL);
    expectTarget(card.image, card.box, "photo", CARD_THUMBNAIL);
  });

  it("小さい動画リンクカードの文字の部分は対象にしない", () => {
    const card = smallVideoLinkCard();

    expect(find(card.title)).toBeNull();
    expect(find(card.detail)).toBeNull();
  });

  it("サムネイルの名前から同じメディアを見分けるキーと画像の画素数を返す", () => {
    const { image } = postPhoto();
    Object.defineProperty(image, "naturalWidth", { value: 680 });
    Object.defineProperty(image, "naturalHeight", { value: 453 });

    const target = find(image);

    expect(target?.key).toBe("/media/PhotoA");
    expect(target?.naturalWidth).toBe(680);
    expect(target?.naturalHeight).toBe(453);
  });
});

describe("対象外の画像は拡大表示しない", () => {
  /** 画像の URL だけを変えて、投稿の画像と同じ形に置く。 */
  function inMediaBox(url: string): Element {
    return postPhoto(url).image;
  }

  it.each([
    ["アイコン画像", "https://pbs.twimg.com/profile_images/1/a_normal.jpg"],
    [
      "プロフィールのヘッダー画像",
      "https://pbs.twimg.com/profile_banners/1/2/1500x500",
    ],
    ["絵文字", "https://abs-0.twimg.com/emoji/v2/svg/1f600.svg"],
    [
      "リストのバナー画像",
      "https://pbs.twimg.com/list_banner_img/1/a?format=jpg",
    ],
    ["よく似た別のホストの画像", "https://pbs.twimg.com.example.com/media/a"],
  ])("%s", (_name, url) => {
    expect(find(inMediaBox(url))).toBeNull();
  });

  it("DM内の画像（メッセージの画面）", () => {
    const { image } = postPhoto();

    expect(find(image, { ...HOME, pathname: "/messages/1-2" })).toBeNull();
    expect(find(image, { ...HOME, pathname: "/i/chat/1-2" })).toBeNull();
    expect(find(image)).not.toBeNull();
  });

  it("DM内の画像（画面の隅のメッセージ欄）", () => {
    const created = photo();
    document.body.append(testid("DMDrawer", created.link));

    expect(find(created.image)).toBeNull();
  });

  it("リンクカードの文字部分", () => {
    const { title } = linkCard(imageParts(CARD_THUMBNAIL).box);

    expect(find(title)).toBeNull();
  });

  it("写真を開いた画面に表示中の画像", () => {
    const parts = imageParts(PHOTO_THUMBNAIL);
    document.body.append(
      element(
        "div",
        { role: "dialog" },
        testid("swipe-to-dismiss", testid("tweetPhoto", parts.box)),
      ),
    );

    expect(find(parts.image)).toBeNull();
  });

  describe("閲覧の警告で隠されているメディア", () => {
    function addWarningStyle(): void {
      const style = document.createElement("style");
      style.textContent = ".warning { filter: blur(30px); }";
      document.head.append(style);
    }

    it("投稿の中でメディアを包む要素がぼかされている", () => {
      addWarningStyle();
      const created = photo();
      article(element("div", { class: "warning" }, created.link));

      expect(find(created.image)).toBeNull();
    });

    it("メディアタブの一覧でメディアを包む要素がぼかされている", () => {
      addWarningStyle();
      const { image, link } = mediaTabItem();
      link.parentElement?.classList.add("warning");

      expect(find(image)).toBeNull();
    });

    it("投稿の外側の要素のぼかしは数えない", () => {
      addWarningStyle();
      const { image, link } = postPhoto();
      link.closest("article")?.parentElement?.classList.add("warning");

      expect(find(image)).not.toBeNull();
    });

    it("メディアの内側に掛かる画像ぼかしは警告として扱わない", () => {
      const { image, background } = postPhoto();
      background.style.filter = "blur(10px)";

      expect(find(image, { ...HOME, blurEnabled: false })).not.toBeNull();
      background.style.filter = "";
      expect(find(image, { ...HOME, blurEnabled: true })).not.toBeNull();
    });
  });
});

describe("ぼかしがかかっているメディア", () => {
  it("画像ぼかしが有効でぼかされている間は対象にしない", () => {
    const { image, background } = postPhoto();
    background.style.filter = "blur(10px)";

    expect(find(image, { ...HOME, blurEnabled: true })).toBeNull();
  });

  it("ぼかされた再生部品は拡大表示の対象外になる", () => {
    const { surface, player } = postPlayingVideo(VIDEO_THUMBNAIL, {
      paused: true,
    });
    player.style.filter = "blur(10px)";

    expect(find(surface, { ...HOME, blurEnabled: true })).toBeNull();
  });

  it("画像ぼかしが無効なら再生部品のぼかしは見ない", () => {
    const { surface, player } = postPlayingVideo(VIDEO_THUMBNAIL, {
      paused: true,
    });
    player.style.filter = "blur(10px)";

    expect(find(surface, { ...HOME, blurEnabled: false })).not.toBeNull();
  });

  it("解除した再生部品は拡大表示の対象になる", () => {
    const { surface, player } = postPlayingVideo(VIDEO_THUMBNAIL, {
      paused: true,
    });
    player.style.filter = "blur(10px)";
    player.style.filter = "";

    expect(find(surface, { ...HOME, blurEnabled: true })).not.toBeNull();
  });

  it("再生部品が箱そのものでもぼかされていれば対象外になる", () => {
    const { surface, player } = postPlayingVideo(VIDEO_THUMBNAIL, {
      paused: true,
    });
    player.parentElement?.replaceWith(player);
    player.style.filter = "blur(10px)";

    expect(find(surface, { ...HOME, blurEnabled: true })).toBeNull();
  });
});

describe("視聴を邪魔する場面では拡大表示を出さない", () => {
  const PAUSED = { paused: true };

  it("音ありで視聴中の動画", () => {
    const { surface } = postPlayingVideo();

    expect(find(surface)).toBeNull();
  });

  it.each([
    ["再生と一時停止のボタン", "playPause"],
    ["ミュートのボタン", "mute"],
    ["再生位置のバー", "scrubber"],
    ["再生位置のつまみ", "slider"],
    ["時刻の表示", "time"],
    ["操作の帯の隙間", "gap"],
    ["操作の帯そのもの", "band"],
  ] as const)("動画の再生コントロール（%s）", (_name, part) => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, PAUSED);

    expect(find(video[part])).toBeNull();
    // 映像の面は対象のまま
    expect(find(video.surface)).not.toBeNull();
  });

  it("操作の帯の外にある再生部品のボタン", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, PAUSED);
    const unmute = element("button", { "aria-label": "unmute" });
    video.player.append(unmute);

    expect(find(unmute)).toBeNull();
  });

  it("再生部品の外に置かれた再生位置のバー", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, PAUSED);
    const scrubber = testid("scrubber");
    video.tweetPhoto.append(scrubber);

    expect(find(scrubber)).toBeNull();
  });

  it("再生前の動画の中央の再生ボタン", () => {
    const { playButton, image } = postVideo();
    const icon = element("span");
    playButton.append(icon);

    expect(find(playButton)).toBeNull();
    expect(find(icon)).toBeNull();
    // ボタン以外のサムネイルの部分では出る
    expect(find(image)).not.toBeNull();
  });

  it("ぼかし切替ボタン", () => {
    const { box } = postPhoto();
    const face = element("span");
    box.append(element("button", { "data-mcx-blur-toggle": "" }, face));

    expect(find(face)).toBeNull();
  });
});

describe("長押しで操作する場合の判定", () => {
  const TOUCH = { ...HOME, allowPlaying: true };

  it("音ありで視聴中の動画も対象にする", () => {
    const { surface } = postPlayingVideo();

    expect(find(surface, TOUCH)?.kind).toBe("video");
  });

  it("動画の再生コントロールの上も対象にする", () => {
    const video = postPlayingVideo(VIDEO_THUMBNAIL, { paused: true });
    const { playButton } = postVideo();

    expect(find(video.playPause, TOUCH)?.kind).toBe("video");
    expect(find(playButton, TOUCH)?.kind).toBe("video");
  });

  it("tweetPhotoに包まれない再生前の動画は動画として対象にする", () => {
    const { image, interstitial } = postAndroidVideo();

    const target = find(image, TOUCH);

    expect(target?.element).toBe(interstitial);
    expect(target?.kind).toBe("video");
  });

  it("動画を開いた全画面の一覧に表示中の動画は対象にしない", () => {
    const created = androidVideo();
    videoViewer(created.interstitial);

    expect(find(created.image, TOUCH)).toBeNull();
  });

  it("カーソルで操作する場合は全画面の一覧の内側も従来どおり判定する", () => {
    const created = androidVideo();
    videoViewer(created.interstitial);

    expect(find(created.image)?.kind).toBe("video");
  });

  it("ぼかし切替ボタンは対象にしない", () => {
    const { box } = postPhoto();
    const button = element("button", { "data-mcx-blur-toggle": "" });
    box.append(button);

    expect(find(button, TOUCH)).toBeNull();
  });
});

describe("音が出ていない再生中の動画では拡大表示が出る", () => {
  it.each([
    ["無音で自動再生中の動画", { muted: true }],
    ["音量が0の動画", { volume: 0 }],
    ["一時停止中の動画", { paused: true }],
  ])("%s", (_name, state) => {
    const { surface } = postPlayingVideo(VIDEO_THUMBNAIL, state);

    expect(find(surface)?.kind).toBe("video");
  });

  it("再生中のGIFは音を持たないので対象になる（posterで見分ける）", () => {
    const { surface } = postPlayingVideo(GIF_THUMBNAIL);

    expect(find(surface)?.kind).toBe("gif");
  });

  it("再生中のGIFは音を持たないので対象になる（動画のURLで見分ける）", () => {
    const { surface, video } = postPlayingVideo(VIDEO_THUMBNAIL);
    video.setAttribute("src", "https://video.twimg.com/tweet_video/a.mp4");

    expect(find(surface)).not.toBeNull();
  });

  it("再生部品の中にサムネイルがある場合も、その部品の動画が音ありなら出さない", () => {
    const parts = imageParts(VIDEO_THUMBNAIL);
    const video = document.createElement("video");
    setVideoState(video, {});
    const tweetPhoto = testid("tweetPhoto", parts.box);
    article(testid("videoPlayer", tweetPhoto, video));

    expect(find(parts.image)).toBeNull();
  });
});
