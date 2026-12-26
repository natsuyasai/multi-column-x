// 新しい X の画面（写真は a[href*="/photo/"]、動画・GIF は video の親、リンクカードは card_img の img、
// メディアタブは [role=listitem] の a）で、拡大表示の対象メディアを判定できることを検証する。
import { describe, it, expect, beforeEach } from "vitest";
import "./x_dom";
import {
  mcxPreviewFindTarget,
  type McxPreviewTargetContext,
} from "./media_preview_target";
import { setVideoState } from "./media_preview_test_dom";
import {
  buildDock,
  buildMediaTabItem,
  buildMediaViewer,
  buildPost,
  buildTimelineSection,
} from "./x_dom_test_dom";

const HOME = { pathname: "/home", blurEnabled: false };
const VIDEO_POSTER = "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg";
const GIF_POSTER = "https://pbs.twimg.com/tweet_video_thumb/Gif1?format=webp";
const CARD = "https://pbs.twimg.com/card_img/1/k?format=jpg&name=medium";

function find(node: Element, context: Partial<McxPreviewTargetContext> = {}) {
  return mcxPreviewFindTarget(node, { ...HOME, ...context });
}

function mount(options: Parameters<typeof buildPost>[0]): HTMLElement {
  const post = buildPost(options);
  const main = document.createElement("main");
  main.appendChild(buildTimelineSection([post]));
  document.body.appendChild(main);
  return post;
}

function playerOf(post: Element): HTMLElement {
  return post.querySelector("video")!.parentElement!;
}

function overlayOf(post: Element): Element {
  return post.querySelector("video")!.nextElementSibling!;
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("新しい X の画面: 対象メディアは拡大表示できる", () => {
  it("投稿の写真（a[href*=/photo/] の img）", () => {
    const post = mount({ photos: 2 });
    const links = post.querySelectorAll("a[href*='/photo/']");

    const target = find(links[1].querySelector("img")!);

    expect(target?.element).toBe(links[1]);
    expect(target?.kind).toBe("photo");
    expect(target?.thumbnailUrl).toBe(
      "https://pbs.twimg.com/media/key2?format=jpg&name=large",
    );
    expect(target?.key).toBe("/media/key2");
  });

  it("投稿の動画（再生前のサムネイル・映像・全面の透明ボタン）は video の親を箱にする", () => {
    const post = mount({ video: true });
    const overlay = overlayOf(post);

    for (const node of [
      post.querySelector("video")!,
      overlay.querySelector("img")!,
      overlay.querySelector("button[tabindex='-1']")!,
    ]) {
      const target = find(node);
      expect(target?.element).toBe(playerOf(post));
      expect(target?.kind).toBe("video");
      expect(target?.thumbnailUrl).toBe(VIDEO_POSTER);
    }
  });

  it("投稿の GIF は gif として対象にする", () => {
    const post = mount({ gif: true });

    const target = find(post.querySelector("video")!);

    expect(target?.element).toBe(playerOf(post));
    expect(target?.kind).toBe("gif");
    expect(target?.thumbnailUrl).toBe(GIF_POSTER);
  });

  it("引用投稿内の写真と動画", () => {
    const post = mount({
      quoted: { user: "bob", id: "1900000000000000050", video: true },
    });
    const photoPost = mount({
      id: "1900000000000000002",
      quoted: { user: "bob", id: "1900000000000000051" },
    });

    expect(find(post.querySelector("video")!)?.kind).toBe("video");
    expect(find(photoPost.querySelector("a[href*='/photo/'] img")!)?.kind).toBe(
      "photo",
    );
  });

  it("リンクカードの画像部分（文字の部分は対象にしない）", () => {
    const post = mount({ card: true });
    const image = post.querySelector("img[src*='/card_img/']")!;

    const target = find(image);

    expect(target?.element).toBe(image.parentElement);
    expect(target?.kind).toBe("photo");
    expect(target?.thumbnailUrl).toBe(CARD);
    expect(
      find(
        post.querySelector("a[href^='https://t.co/'] > div:last-child > div")!,
      ),
    ).toBeNull();
    expect(
      find(post.querySelectorAll("a[href^='https://t.co/']")[1]),
    ).toBeNull();
  });

  it("プロフィールのメディアタブの写真と動画", () => {
    const main = document.createElement("main");
    const photoItem = buildMediaTabItem("alice", "1900000000000000009");
    const videoItem = buildMediaTabItem(
      "alice",
      "1900000000000000010",
      "video",
    );
    main.append(photoItem, videoItem);
    document.body.appendChild(main);

    const photoTarget = find(photoItem.querySelector("img")!);
    const videoTarget = find(videoItem.querySelector("img")!);

    expect(photoTarget?.element).toBe(photoItem.querySelector("a"));
    expect(photoTarget?.kind).toBe("photo");
    expect(videoTarget?.element).toBe(videoItem.querySelector("a"));
    expect(videoTarget?.kind).toBe("video");
  });

  it("対象メディアでない画像（プロフィール画像・本文）は対象にしない", () => {
    const post = mount({ photos: 1 });
    const avatar = document.createElement("a");
    avatar.setAttribute("href", "/alice");
    avatar.innerHTML =
      '<img src="https://pbs.twimg.com/profile_images/1/a.jpg">';
    post.appendChild(avatar);

    expect(find(avatar.querySelector("img")!)).toBeNull();
    expect(find(post.querySelector("[id$='-text']")!)).toBeNull();
  });
});

describe("新しい X の画面: 拡大表示しない場所", () => {
  it("DM・チャット・Grok のドックの中", () => {
    const post = mount({ photos: 1 });
    const dock = buildDock();
    document.body.appendChild(dock);
    const image = post.querySelector("a[href*='/photo/'] img")!;
    const dockInner = dock.querySelector(".dock-inner")!;
    dockInner.appendChild(image.closest("a")!);

    expect(find(image)).toBeNull();
  });

  it("チャットや DM の画面では対象にしない", () => {
    const post = mount({ photos: 1 });
    const image = post.querySelector("a[href*='/photo/'] img")!;

    expect(find(image, { pathname: "/i/chat/1-2" })).toBeNull();
    expect(find(image, { pathname: "/messages/1-2" })).toBeNull();
    expect(find(image)).not.toBeNull();
  });

  it("メディアビューア（URL が /photo/N で dialog の中）に表示中のメディア", () => {
    window.history.pushState(
      {},
      "",
      "/alice/status/1900000000000000001/photo/1",
    );
    const viewer = buildMediaViewer("photo");
    document.body.appendChild(viewer);
    const link = document.createElement("a");
    link.setAttribute("href", "/alice/status/1900000000000000001/photo/1");
    link.appendChild(viewer.querySelector("img")!);
    viewer.appendChild(link);

    expect(
      find(link.querySelector("img")!, {
        pathname: "/alice/status/1900000000000000001/photo/1",
      }),
    ).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("メディアビューアの動画（dialog の中）", () => {
    window.history.pushState(
      {},
      "",
      "/alice/status/1900000000000000001/video/1",
    );
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);

    expect(
      find(viewer.querySelector("video")!, {
        pathname: "/alice/status/1900000000000000001/video/1",
      }),
    ).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("X 標準の動画ビューア（URL が /mediaviewer で dialog の中）に表示中の動画", () => {
    window.history.pushState(
      {},
      "",
      "/alice/status/1900000000000000001/mediaviewer",
    );
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);

    expect(
      find(viewer.querySelector("video")!, {
        pathname: "/alice/status/1900000000000000001/mediaviewer",
      }),
    ).toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("URL がメディアビューアでない dialog の中のメディアは対象のまま", () => {
    window.history.pushState({}, "", "/compose/post");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    const post = buildPost({ photos: 1 });
    dialog.appendChild(post);

    expect(find(post.querySelector("a[href*='/photo/'] img")!)).not.toBeNull();
    window.history.pushState({}, "", "/");
  });

  it("ぼかし切替ボタン", () => {
    const post = mount({ photos: 1 });
    const link = post.querySelector("a[href*='/photo/']")!;
    const toggle = document.createElement("button");
    toggle.setAttribute("data-mcx-blur-toggle", "");
    link.appendChild(toggle);

    expect(find(toggle)).toBeNull();
  });
});

describe("新しい X の画面: 動画の操作部と視聴中", () => {
  it("モバイル版の再生前の動画は、全面ボタン・サムネイル・映像が拡大表示の対象で、中央の再生ボタンの上だけ対象外", () => {
    const post = mount({ video: "mobile" });
    const overlay = overlayOf(post);

    for (const node of [
      post.querySelector("video")!,
      overlay.querySelector("img")!,
      overlay.querySelector("button[aria-label='メディアを表示']")!,
    ]) {
      const target = find(node);
      expect(target?.element).toBe(playerOf(post));
      expect(target?.kind).toBe("video");
    }
    expect(find(overlay.querySelector("button svg")!)).toBeNull();
  });

  it("再生前の動画の中央の再生ボタンの上は対象外で、映像の面は対象のまま", () => {
    const post = mount({ video: true });
    const play = overlayOf(post).querySelector("button:not([tabindex='-1'])")!;

    expect(find(play)).toBeNull();
    expect(find(post.querySelector("video")!)).not.toBeNull();
  });

  it("再生中の操作の帯（role=slider・ボタン・隙間）の上は対象外で、映像の面は対象のまま", () => {
    const post = mount({ video: "playing" });
    setVideoState(post.querySelector("video")!, { paused: true });
    const overlay = overlayOf(post);

    expect(find(overlay.querySelector("[role='slider']")!)).toBeNull();
    expect(find(overlay.querySelector("[aria-label='ミュート']")!)).toBeNull();
    expect(find(overlay.querySelector(".band")!)).toBeNull();
    expect(
      find(overlay.querySelector("button[tabindex='-1']")!),
    ).not.toBeNull();
  });

  it("音ありで視聴中の動画は対象外、音の出ない GIF と一時停止中は対象", () => {
    const post = mount({ video: "playing" });
    const video = post.querySelector("video")!;
    setVideoState(video, { paused: false, muted: false, volume: 1 });
    expect(find(video)).toBeNull();

    setVideoState(video, { paused: true });
    expect(find(video)).not.toBeNull();

    const gif = mount({ gif: true, id: "1900000000000000002" });
    setVideoState(gif.querySelector("video")!, { paused: false, muted: false });
    expect(find(gif.querySelector("video")!)).not.toBeNull();
  });

  it("長押し（allowPlaying）では操作部と視聴中の動画も対象にする", () => {
    const post = mount({ video: "playing" });
    const video = post.querySelector("video")!;
    setVideoState(video, { paused: false, muted: false, volume: 1 });

    expect(
      find(overlayOf(post).querySelector("[role='slider']")!, {
        allowPlaying: true,
      }),
    ).not.toBeNull();
    expect(find(video, { allowPlaying: true })).not.toBeNull();
  });
});

describe("新しい X の画面: ぼかしと閲覧の警告", () => {
  function addWarningStyle(): void {
    const style = document.createElement("style");
    style.textContent = ".warning { filter: blur(30px); }";
    document.head.append(style);
  }

  it("画像ぼかしが有効でぼかされた写真は対象外、解除すれば対象になる", () => {
    const post = mount({ photos: 1 });
    const image = post.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    image.style.filter = "blur(10px)";

    expect(find(image, { blurEnabled: true })).toBeNull();
    expect(find(image, { blurEnabled: false })).not.toBeNull();
    image.style.filter = "";
    expect(find(image, { blurEnabled: true })).not.toBeNull();
  });

  it("ぼかされた動画プレイヤーとリンクカードの画像は対象外", () => {
    const post = mount({ video: true, card: true });
    const player = playerOf(post);
    player.style.filter = "blur(10px)";
    const card = post.querySelector<HTMLElement>("img[src*='/card_img/']")!;
    card.style.filter = "blur(10px)";

    expect(
      find(post.querySelector("video")!, { blurEnabled: true }),
    ).toBeNull();
    expect(find(card, { blurEnabled: true })).toBeNull();
  });

  it("閲覧の警告（メディアを包む要素のぼかし）で隠されたメディアは対象外", () => {
    addWarningStyle();
    const post = mount({ photos: 1 });
    const image = post.querySelector("a[href*='/photo/'] img")!;
    image.closest("a")!.parentElement!.classList.add("warning");

    expect(find(image)).toBeNull();
  });

  it("投稿の外枠（div[role=article]）に掛かったぼかしも警告として扱う", () => {
    addWarningStyle();
    const post = mount({ photos: 1 });
    post.classList.add("warning");

    expect(find(post.querySelector("a[href*='/photo/'] img")!)).toBeNull();
  });

  it("投稿の外側（タイムライン）のぼかしは数えない", () => {
    addWarningStyle();
    const post = mount({ photos: 1 });
    post.parentElement!.classList.add("warning");

    expect(find(post.querySelector("a[href*='/photo/'] img")!)).not.toBeNull();
  });

  it("メディアタブの項目を包む要素のぼかしも警告として扱う", () => {
    addWarningStyle();
    const main = document.createElement("main");
    const item = buildMediaTabItem("alice", "1900000000000000009");
    main.appendChild(item);
    document.body.appendChild(main);
    item.classList.add("warning");

    expect(find(item.querySelector("img")!)).toBeNull();
  });
});
