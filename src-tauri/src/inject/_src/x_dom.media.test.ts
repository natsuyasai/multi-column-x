// x_dom ハブのメディア担当（写真・動画プレイヤー・引用・fiber・ドック）の判定を、新 DOM の合成 DOM で検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildDock,
  buildMediaTabItem,
  buildMediaViewer,
  buildPost,
  buildStatusDetail,
  buildTimelineSection,
} from "./x_dom_test_dom";

type Win = { __mcxXDom?: McxXDom };

let hub: McxXDom;

beforeEach(async () => {
  document.body.innerHTML = "";
  vi.resetModules();
  delete (window as unknown as Win).__mcxXDom;
  await import("./x_dom");
  hub = (window as unknown as Win).__mcxXDom as McxXDom;
});

afterEach(() => {
  window.history.pushState({}, "", "/");
});

function mount<T extends HTMLElement>(el: T): T {
  document.body.appendChild(el);
  return el;
}

function setPath(path: string): void {
  window.history.pushState({}, "", path);
}

function attachFiber(el: Element, chain: unknown[]): void {
  // chain[0] が el の fiber、以降は return で上へ繋がる
  let parent: unknown = null;
  for (let i = chain.length - 1; i >= 0; i--) {
    parent = { memoizedProps: chain[i], return: parent };
  }
  (el as unknown as Record<string, unknown>)["__reactFiber$test"] = parent;
}

function videoOf(root: ParentNode): HTMLVideoElement {
  return root.querySelector("video") as HTMLVideoElement;
}

describe("inject/x_dom メディア: 写真", () => {
  it("写真のリンクだけを列挙し、プロフィール画像のリンクは含めない", () => {
    const post = mount(buildPost({ photos: 2 }));
    const profile = document.createElement("a");
    profile.setAttribute("href", "/alice/photo");
    post.appendChild(profile);

    const links = hub.photoLinksIn(post);

    expect(links).toHaveLength(2);
    expect(links.map(hub.photoIndexOf)).toEqual([1, 2]);
    expect(links.every(hub.isPhotoLink)).toBe(true);
    expect(hub.isPhotoLink(profile)).toBe(false);
  });

  it("リンクカードの画像だけを列挙する", () => {
    const post = mount(buildPost({ photos: 1, card: true }));

    const images = hub.cardImagesIn(post);

    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toContain("/card_img/");
    expect(hub.isCardImage(images[0])).toBe(true);
    expect(hub.isCardImage(post.querySelector("img[src*='/media/']")!)).toBe(
      false,
    );
  });
});

describe("inject/x_dom メディア: 動画プレイヤーと再生ボタン", () => {
  it("video の親を動画プレイヤーのルートとし、重ね表示の中の要素からも引ける", () => {
    const post = mount(buildPost({ video: true }));
    const video = videoOf(post);

    expect(hub.videoPlayerOf(video)).toBe(video.parentElement);
    expect(hub.videoPlayerOf(video.nextElementSibling!)).toBe(
      video.parentElement,
    );
    expect(hub.videoPlayerOf(post.querySelector("[id$='-text']")!)).toBeNull();
  });

  it("再生前は中央の再生ボタンを再生ボタンとし、全面の透明ボタンは別に扱う", () => {
    const post = mount(buildPost({ video: true }));
    const video = videoOf(post);

    const play = hub.playButtonOf(video);

    expect(play?.getAttribute("tabindex")).toBeNull();
    expect(hub.overlayButtonOf(video)?.getAttribute("tabindex")).toBe("-1");
    expect(hub.playButtonFromTarget(play!)).toBe(play);
    expect(hub.playButtonFromTarget(hub.overlayButtonOf(video)!)).toBeNull();
    expect(hub.isPrePlay(video)).toBe(true);
  });

  it("再生中の操作の帯（role=slider を含む）のボタンは再生ボタンとして扱わない", () => {
    const post = mount(buildPost({ video: "playing" }));
    const video = videoOf(post);

    expect(hub.playButtonOf(video)).toBeNull();
    for (const button of Array.from(
      video.nextElementSibling!.querySelectorAll("button"),
    )) {
      expect(hub.playButtonFromTarget(button)).toBeNull();
    }
    expect(hub.isPrePlay(video)).toBe(false);
  });

  it("GIF の小さい再生ボタンも再生ボタンとして扱う", () => {
    const post = mount(buildPost({ gif: true }));
    const video = videoOf(post);

    const play = hub.playButtonOf(video);

    expect(play).not.toBeNull();
    expect(hub.playButtonFromTarget(play!)).toBe(play);
  });

  it("Android のタップは再生前の動画の全面ボタンから再生ボタンを返し、再生中は返さない", () => {
    const pending = mount(
      buildPost({ video: true, id: "1900000000000000010" }),
    );
    const playing = mount(
      buildPost({ video: "playing", id: "1900000000000000011" }),
    );

    const tapped = hub.playButtonForTap(hub.overlayButtonOf(videoOf(pending))!);

    expect(tapped).toBe(hub.playButtonOf(videoOf(pending)));
    expect(
      hub.playButtonForTap(hub.overlayButtonOf(videoOf(playing))!),
    ).toBeNull();
  });

  it("操作部の判定は、再生ボタン・再生位置のバー・操作の帯の上だけで、全面の透明ボタンの上は含めない", () => {
    const pending = mount(
      buildPost({ video: true, id: "1900000000000000010" }),
    );
    const playing = mount(
      buildPost({ video: "playing", id: "1900000000000000011" }),
    );
    const pendingVideo = videoOf(pending);
    const playingVideo = videoOf(playing);

    expect(hub.isOnPlayerControl(hub.playButtonOf(pendingVideo)!)).toBe(true);
    expect(hub.isOnPlayerControl(hub.overlayButtonOf(pendingVideo)!)).toBe(
      false,
    );
    expect(hub.isOnPlayerControl(pendingVideo)).toBe(false);
    expect(
      hub.isOnPlayerControl(playing.querySelector('[role="slider"]')!),
    ).toBe(true);
    expect(
      hub.isOnPlayerControl(playing.querySelector('[aria-label="ミュート"]')!),
    ).toBe(true);
    // 帯の中のボタン以外の隙間（時間表示）も帯の一部
    expect(hub.isOnPlayerControl(playing.querySelector(".band")!)).toBe(true);
    expect(hub.isOnPlayerControl(hub.overlayButtonOf(playingVideo)!)).toBe(
      false,
    );
  });
});

describe("inject/x_dom メディア: モバイル版の動画（全面ボタンと再生ボタンの区別）", () => {
  it("モバイル版は svg を持つ中央のボタンを再生ボタンとし、svg の無い全面ボタンは別に扱う", () => {
    const post = mount(buildPost({ video: "mobile" }));
    const video = videoOf(post);

    const play = hub.playButtonOf(video);
    const overlayButton = hub.overlayButtonOf(video);

    expect(play?.querySelector("svg")).not.toBeNull();
    expect(overlayButton?.querySelector("svg")).toBeNull();
    expect(overlayButton?.getAttribute("tabindex")).toBeNull();
    expect(hub.playButtonFromTarget(play!)).toBe(play);
    expect(hub.playButtonFromTarget(overlayButton!)).toBeNull();
    expect(hub.isPrePlay(video)).toBe(true);
  });

  it("モバイル版の全面ボタン・サムネイル・映像のタップは再生前なら中央の再生ボタンを返す", () => {
    const post = mount(buildPost({ video: "mobile" }));
    const video = videoOf(post);
    const play = post.querySelector<HTMLButtonElement>(
      "button[data-slot='xds-button']",
    );

    expect(hub.playButtonOf(video)).toBe(play);
    expect(hub.playButtonForTap(hub.overlayButtonOf(video)!)).toBe(play);
    expect(hub.playButtonForTap(post.querySelector("img")!)).toBe(play);
    expect(hub.playButtonForTap(video)).toBe(play);
  });

  it("モバイル版の操作部の判定は、全面ボタンとサムネイルの上では false で、再生ボタンの上では true", () => {
    const post = mount(buildPost({ video: "mobile" }));
    const video = videoOf(post);

    const fullButton = post.querySelector(
      "button[aria-label='メディアを表示']",
    )!;

    expect(hub.isOnPlayerControl(hub.playButtonOf(video)!)).toBe(true);
    expect(hub.isOnPlayerControl(fullButton)).toBe(false);
    expect(hub.isOnPlayerControl(post.querySelector("img")!)).toBe(false);
  });
});

describe("inject/x_dom メディア: メディアビューア", () => {
  it("URL が /photo/N または /video/N で dialog の中の動画だけをメディアビューアの動画とする", () => {
    setPath("/alice/status/1900000000000000001/video/1");
    const detail = mount(buildStatusDetail("alice", "190000000000000000"));
    const viewer = mount(buildMediaViewer("video"));

    expect(hub.isMediaViewerVideo(videoOf(viewer))).toBe(true);
    // 裏の投稿詳細の動画は対象外
    const behind = detail.querySelector(
      "[role='article']",
    ) as HTMLElement | null;
    behind?.appendChild(document.createElement("video"));
    expect(hub.isMediaViewerVideo(videoOf(behind!))).toBe(false);
  });

  it("URL がメディアビューアでなければ dialog の中の動画でも対象外とする", () => {
    setPath("/compose/post");
    const viewer = mount(buildMediaViewer("video"));

    expect(hub.isMediaViewerVideo(videoOf(viewer))).toBe(false);
  });
});

describe("inject/x_dom メディア: 引用と投稿の特定", () => {
  it("引用の入れ物は data-slot か -attachments の中にある role=link だけで、自分の ID を指す aria-labelledby があっても通知カードは含めない", () => {
    const post = mount(
      buildPost({ quoted: { user: "bob", id: "1900000000000000050" } }),
    );
    const quote = hub.quoteContainerOf(post.querySelector("img")!);

    expect(quote?.getAttribute("data-href")).toBe(
      "/bob/status/1900000000000000050",
    );
    expect(hub.quotedStatusIdOf(quote!)).toBe("1900000000000000050");

    const card = document.createElement("div");
    card.setAttribute("role", "link");
    card.setAttribute("tabindex", "0");
    card.setAttribute("data-href", "/x/status/1");
    card.setAttribute("id", "n1");
    card.setAttribute("aria-labelledby", "n1");
    card.innerHTML = "<img>";
    mount(card);
    expect(hub.quoteContainerOf(card.firstElementChild!)).toBeNull();
  });

  it("data-slot が無くても投稿の -attachments の中の role=link は引用の入れ物とする（投稿詳細の外側でも判定できる）", () => {
    const post = mount(
      buildPost({ quoted: { user: "bob", id: "1900000000000000050" } }),
    );
    const quote = post.querySelector('[role="link"]') as HTMLElement;
    quote.removeAttribute("data-slot");

    expect(hub.quoteContainerOf(quote.querySelector("img")!)).toBe(quote);
  });

  it("-attachments の外では data-slot が無い role=link を引用の入れ物としない（メディアタブ）", () => {
    const post = mount(
      buildPost({ quoted: { user: "bob", id: "1900000000000000050" } }),
    );
    const quote = post.querySelector('[role="link"]') as HTMLElement;
    quote.removeAttribute("data-slot");
    document.body.appendChild(quote);

    expect(hub.quoteContainerOf(quote.querySelector("img")!)).toBeNull();
  });

  it("引用の入れ物に data-href が無いときは中の a[tabindex=-1] から引用元の ID を取る", () => {
    const post = mount(
      buildPost({ quoted: { user: "bob", id: "1900000000000000050" } }),
    );
    const quote = post.querySelector('[role="link"]') as HTMLElement;
    quote.removeAttribute("data-href");
    // data-href が無いと入れ物と認識しない（旧 DOM との区別）。リンクだけから ID を取る関数は直接呼ぶ
    expect(hub.quotedStatusIdOf(quote)).toBe("1900000000000000050");
  });

  it("投稿の中の動画は投稿の status パス、引用の中の動画は引用元の status パスを返す", () => {
    const post = mount(
      buildPost({
        id: "1900000000000000001",
        user: "alice",
        video: true,
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );
    const videos = post.querySelectorAll("video");

    expect(hub.statusPathFor(videos[0])).toBe(
      "/alice/status/1900000000000000001",
    );
    expect(hub.statusPathFor(videos[1])).toBe(
      "/bob/status/1900000000000000050",
    );
  });

  it("投稿詳細の対象投稿（role 無しの article・data-href 無し）は URL の status から取る", () => {
    setPath("/carol/status/1900000000000000077");
    const detail = mount(buildStatusDetail("carol", "190000000000000007"));
    const target = detail.querySelector("article") as HTMLElement;
    target.appendChild(document.createElement("video"));

    expect(hub.statusPathFor(target.querySelector("video")!)).toBe(
      "/carol/status/1900000000000000077",
    );
  });

  it("投稿の外の要素の status パスは null", () => {
    const orphan = mount(document.createElement("div"));
    expect(hub.statusPathFor(orphan)).toBeNull();
  });

  it("メディアの番号は投稿内の写真と動画の並び順で、引用の中は引用だけで数える", () => {
    const post = mount(
      buildPost({
        photos: 2,
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );
    const links = hub.photoLinksIn(post);
    const quoteVideo = post.querySelector('[role="link"] video')!;

    expect(hub.mediaIndexOf(links[0])).toBe(1);
    expect(hub.mediaIndexOf(links[1])).toBe(2);
    expect(hub.mediaIndexOf(quoteVideo)).toBe(1);
  });

  it("動画だけの投稿の動画の番号は 1", () => {
    const post = mount(buildPost({ video: true }));
    expect(hub.mediaIndexOf(videoOf(post))).toBe(1);
  });
});

describe("inject/x_dom メディア: 動画のページ URL", () => {
  it("投稿の動画は投稿の /video/<n>、引用の動画は引用元の /video/<n> の絶対 URL になる", () => {
    const post = mount(
      buildPost({
        id: "1900000000000000001",
        user: "alice",
        video: true,
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );
    const videos = post.querySelectorAll("video");

    expect(hub.videoPageUrlFor(videos[0])).toBe(
      "https://x.com/alice/status/1900000000000000001/video/1",
    );
    expect(hub.videoPageUrlFor(videos[1])).toBe(
      "https://x.com/bob/status/1900000000000000050/video/1",
    );
  });

  it("投稿詳細の対象投稿の動画は URL の status ID の /video/<n> になる", () => {
    setPath("/carol/status/1900000000000000077");
    const detail = mount(buildStatusDetail("carol", "190000000000000007"));
    const target = detail.querySelector("article") as HTMLElement;
    target.appendChild(document.createElement("video"));

    expect(hub.videoPageUrlFor(target.querySelector("video")!)).toBe(
      "https://x.com/carol/status/1900000000000000077/video/1",
    );
  });

  it("DOM から投稿を特定できないときは fiber の mediaPermalink を使う", () => {
    const orphan = mount(document.createElement("div"));
    const video = document.createElement("video");
    orphan.appendChild(video);
    attachFiber(orphan, [
      {
        mediaPermalink: "https://x.com/dave/status/1900000000000000088/video/2",
      },
    ]);

    expect(hub.videoPageUrlFor(video)).toBe(
      "https://x.com/dave/status/1900000000000000088/video/2",
    );
  });

  it("投稿も fiber も分からなければ null", () => {
    const orphan = mount(document.createElement("div"));
    orphan.appendChild(document.createElement("video"));
    expect(hub.videoPageUrlFor(orphan.firstElementChild!)).toBeNull();
  });
});

describe("inject/x_dom メディア: 動画の fiber", () => {
  it("動画プレイヤーの fiber の children.props から variants・投稿 ID・permalink を取る", () => {
    const post = mount(buildPost({ video: true }));
    const player = videoOf(post).parentElement!;
    attachFiber(player, [
      { poster: "p" },
      {
        children: {
          props: {
            mediaPermalink:
              "https://x.com/alice/status/1900000000000000001/video/1",
            progressiveSrc: "https://video.twimg.com/a.mp4",
            content: { tweetId: "1900000000000000001" },
            controlBarTopContent: {
              props: {
                media: {
                  video_info: {
                    variants: [
                      {
                        bitrate: null,
                        content_type: "application/x-mpegURL",
                        url: "https://video.twimg.com/a.m3u8",
                      },
                      {
                        bitrate: 832000,
                        content_type: "video/mp4",
                        url: "https://video.twimg.com/a-832.mp4",
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    ]);

    const info = hub.videoInfoOf(player);

    expect(info?.permalink).toBe(
      "https://x.com/alice/status/1900000000000000001/video/1",
    );
    expect(info?.videoId).toBe("1900000000000000001");
    expect(info?.variants).toEqual([
      {
        contentType: "application/x-mpegURL",
        url: "https://video.twimg.com/a.m3u8",
      },
      {
        contentType: "video/mp4",
        url: "https://video.twimg.com/a-832.mp4",
        bitrate: 832000,
      },
    ]);
  });

  it("variants が無いときは downloadUrl の mp4 を 1 本の variant にする", () => {
    const post = mount(buildPost({ video: true }));
    const player = videoOf(post).parentElement!;
    attachFiber(player, [
      {
        mediaPermalink:
          "https://x.com/alice/status/1900000000000000001/video/1",
        downloadUrl: "https://video.twimg.com/dl.mp4",
        progressiveSrc: "https://video.twimg.com/pg.mp4",
      },
    ]);

    const info = hub.videoInfoOf(player);

    expect(info?.variants).toEqual([
      { contentType: "video/mp4", url: "https://video.twimg.com/dl.mp4" },
    ]);
    expect(info?.videoId).toBe("1900000000000000001");
  });

  it("GIF は fiber に variants が無くても video の src（mp4）を 1 本の variant にする", () => {
    const gif = mount(buildPost({ gif: true, id: "1900000000000000004" }));

    const info = hub.videoInfoOf(videoOf(gif).parentElement!);

    expect(info?.variants).toEqual([
      {
        contentType: "video/mp4",
        url: "https://video.twimg.com/tweet_video/Gif1.mp4",
      },
    ]);
  });

  it("video の src が blob の動画は variant を作らず null のまま", () => {
    const post = mount(buildPost({ video: true }));
    videoOf(post).setAttribute("src", "blob:https://x.com/abc");

    expect(hub.videoInfoOf(videoOf(post).parentElement!)).toBeNull();
  });

  it("グループ（video の親の親）や video 自身の fiber からも取れる", () => {
    const post = mount(buildPost({ video: true, id: "1900000000000000002" }));
    const video = videoOf(post);
    attachFiber(video.parentElement!.parentElement!, [
      { progressiveSrc: "https://video.twimg.com/g.mp4" },
    ]);

    expect(hub.videoInfoOf(video.parentElement!)?.variants[0].url).toBe(
      "https://video.twimg.com/g.mp4",
    );

    const gif = mount(buildPost({ gif: true, id: "1900000000000000003" }));
    attachFiber(videoOf(gif), [
      {
        mediaPermalink:
          "https://x.com/alice/status/1900000000000000003/video/1",
      },
    ]);
    expect(hub.videoInfoOf(videoOf(gif).parentElement!)?.permalink).toContain(
      "/status/1900000000000000003/video/1",
    );
  });

  it("fiber が無い・必要な props が無いときは null", () => {
    const post = mount(buildPost({ video: true }));
    expect(hub.videoInfoOf(videoOf(post).parentElement!)).toBeNull();
    attachFiber(videoOf(post).parentElement!, [{ unrelated: 1 }]);
    expect(hub.videoInfoOf(videoOf(post).parentElement!)).toBeNull();
  });
});

describe("inject/x_dom メディア: ドックとメディアタブ", () => {
  it("main を含む枝の外の [role=region] はドックとし、main の中の region は含めない", () => {
    mount(buildTimelineSection([buildPost()]));
    const main = document.createElement("main");
    main.innerHTML = '<div role="region" id="in-main"><span></span></div>';
    mount(main);
    const dock = mount(buildDock());

    expect(hub.isInDock(dock.querySelector(".dock-inner")!)).toBe(true);
    expect(hub.isInDock(main.querySelector("span")!)).toBe(false);
    expect(hub.isInDock(dock.querySelector("button")!)).toBe(false);
  });

  it("メディアタブの項目は引用の入れ物として扱わない", () => {
    const item = mount(buildMediaTabItem("alice", "1900000000000000009"));
    expect(hub.quoteContainerOf(item.querySelector("img")!)).toBeNull();
    expect(hub.photoLinksIn(item)).toHaveLength(1);
  });
});

describe("inject/x_dom メディア: Android の動画ビューア（URL が /mediaviewer の dialog）", () => {
  it("URL が /mediaviewer で dialog があれば開いていると判定し、dialog の中の動画だけを対象とする", () => {
    setPath("/u/status/1/mediaviewer");
    const back = mount(buildPost({ video: true }));
    const viewer = mount(buildMediaViewer("video"));

    expect(hub.isMediaViewerOpen()).toBe(true);
    expect(hub.isMediaViewerVideo(videoOf(viewer))).toBe(true);
    expect(hub.isMediaViewerVideo(videoOf(back))).toBe(false);
  });

  it("URL が /mediaviewer でも dialog が無ければ開いていると判定しない", () => {
    setPath("/u/status/1/mediaviewer");
    const back = mount(buildPost({ video: true }));

    expect(hub.isMediaViewerOpen()).toBe(false);
    expect(hub.isMediaViewerVideo(videoOf(back))).toBe(false);
  });
});
