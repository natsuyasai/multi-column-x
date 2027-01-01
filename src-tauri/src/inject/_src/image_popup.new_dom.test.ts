// 新しい X の画面（再生ボタンは video の次の兄弟の中、投稿は div[role=article]、引用は
// div[role=link][data-href]）で、動画のポップアップと写真のポップアップが働くことを検証する。
// image_popup.ts は import 時に document へ capture の click リスナーを登録するため import は一度だけ行う。
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";
import "./x_dom";
import {
  buildPost,
  buildStatusDetail,
  buildTimelineSection,
} from "./x_dom_test_dom";

const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);
const bridgePostMessage = vi.fn();

function setConfig(config: Partial<MultiColumnXConfig>): void {
  window.__multiColumnXConfig = config as MultiColumnXConfig;
}

function click(element: Element): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
}

function mount(post: HTMLElement): HTMLElement {
  document.body.appendChild(buildTimelineSection([post]));
  return post;
}

function overlayOf(root: ParentNode, index: number): Element {
  return Array.from(root.querySelectorAll("video"))[index]
    .nextElementSibling as Element;
}

function playButtonIn(root: ParentNode, index = 0): HTMLElement {
  return overlayOf(root, index).querySelector(
    'button:not([tabindex="-1"])',
  ) as HTMLElement;
}

function overlayButtonIn(root: ParentNode, index = 0): HTMLElement {
  return overlayOf(root, index).querySelector(
    'button[tabindex="-1"]',
  ) as HTMLElement;
}

function lastBridgeMessage(): unknown {
  const raw = bridgePostMessage.mock.lastCall?.[0];
  return typeof raw === "string" ? JSON.parse(raw) : undefined;
}

describe("inject/image_popup 新しい X の画面（デスクトップ）", () => {
  beforeAll(async () => {
    window.__TAURI__ = { core: { invoke: invokeMock } };
    await import("./image_popup");
  });

  beforeEach(() => {
    invokeMock.mockClear();
    document.body.innerHTML = "";
    setConfig({ imagePopupEnabled: true, videoPopupEnabled: true });
  });

  afterEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("投稿の動画の再生ボタンを押すと /<user>/status/<id>/video/1 のポップアップを開く要求が出る", () => {
    const post = mount(
      buildPost({ user: "alice", id: "1900000000000000001", video: true }),
    );

    const event = click(playButtonIn(post));

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/alice/status/1900000000000000001/video/1",
      previewImage: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("再生ボタンの中のアイコンを押しても同じようにポップアップを開く", () => {
    const post = mount(buildPost({ video: true }));
    const icon = document.createElement("svg");
    playButtonIn(post).appendChild(icon);

    click(icon);

    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("GIF の再生ボタンを押してもポップアップを開く要求が出る", () => {
    const post = mount(
      buildPost({ user: "alice", id: "1900000000000000001", gif: true }),
    );

    click(playButtonIn(post));

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/alice/status/1900000000000000001/video/1",
      previewImage: "https://pbs.twimg.com/tweet_video_thumb/Gif1?format=webp",
    });
  });

  it("再生中の操作の帯（role=slider を含む）の一時停止・ミュートボタンではポップアップを開かない", () => {
    const post = mount(buildPost({ video: "playing" }));
    const video = post.querySelector("video")!;

    for (const button of Array.from(
      video.nextElementSibling!.querySelectorAll("button"),
    )) {
      const event = click(button);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("デスクトップでは全面の透明ボタンを押しても X のインライン再生のままでポップアップを開かない", () => {
    const post = mount(buildPost({ video: true }));

    const event = click(overlayButtonIn(post));

    expect(invokeMock).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("「動画をポップアップで開く」が無効なら再生ボタンを傍受しない", () => {
    setConfig({ imagePopupEnabled: true, videoPopupEnabled: false });
    const post = mount(buildPost({ video: true }));

    const event = click(playButtonIn(post));

    expect(invokeMock).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("引用の中の動画は引用元の status ID の動画ページを開く", () => {
    const post = mount(
      buildPost({
        user: "alice",
        id: "1900000000000000001",
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );

    click(playButtonIn(post));

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/bob/status/1900000000000000050/video/1",
      previewImage: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
    });
  });

  it("引用ツイートと本体の両方に動画があるとき、それぞれの投稿の動画ページを開く", () => {
    const post = mount(
      buildPost({
        user: "alice",
        id: "1900000000000000001",
        video: true,
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );

    click(playButtonIn(post, 1));
    click(playButtonIn(post, 0));

    expect(invokeMock.mock.calls.map((call) => call[1]?.url)).toEqual([
      "https://x.com/bob/status/1900000000000000050/video/1",
      "https://x.com/alice/status/1900000000000000001/video/1",
    ]);
  });

  it("投稿詳細の対象投稿（role 無しの article・data-href 無し）の動画は URL の status ID を使う", () => {
    window.history.pushState({}, "", "/carol/status/1900000000000000077");
    const detail = buildStatusDetail("carol", "190000000000000007");
    document.body.appendChild(detail);
    const target = detail.querySelector("article") as HTMLElement;
    target.insertAdjacentHTML(
      "beforeend",
      '<div role="group"><div><video></video><div><div><button type="button"><span><svg></svg></span></button></div></div></div></div>',
    );
    const button = target.querySelector("video + div button") as HTMLElement;

    click(button);

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/carol/status/1900000000000000077/video/1",
    });
  });

  it("写真のリンクは URL で判定してポップアップを開く", () => {
    const post = mount(
      buildPost({ user: "alice", id: "1900000000000000001", photos: 2 }),
    );
    const second = post.querySelectorAll("a[href*='/photo/']")[1];

    const event = click(second.querySelector("img")!);

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/alice/status/1900000000000000001/photo/2",
      previewImage: "https://pbs.twimg.com/media/key2?format=jpg&name=large",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("引用の中の写真のリンクは引用元の写真のポップアップを開く", () => {
    const post = mount(
      buildPost({
        quoted: { user: "bob", id: "1900000000000000050" },
      }),
    );

    click(post.querySelector("[role='link'] a[href*='/photo/'] img")!);

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/bob/status/1900000000000000050/photo/1",
      previewImage: "https://pbs.twimg.com/media/key1?format=jpg&name=large",
    });
  });
});

describe("inject/image_popup 新しい X の画面（Android）", () => {
  function setAndroid(multiColumnActive: boolean): void {
    setConfig({
      imagePopupEnabled: true,
      videoPopupEnabled: true,
      mediaPopupRequiresMultiColumn: true,
    });
    window.__mcxMultiColumnActive = multiColumnActive;
  }

  beforeEach(() => {
    bridgePostMessage.mockClear();
    invokeMock.mockClear();
    document.body.innerHTML = "";
    window.__TAURI__ = { core: { invoke: invokeMock } };
    window.__mcxMediaPopupBridge = { postMessage: bridgePostMessage };
  });

  afterEach(() => {
    delete window.__mcxMediaPopupBridge;
    delete window.__mcxMultiColumnActive;
    setConfig({});
  });

  it("再生前の動画の全面ボタン（tabindex=-1）をタップすると動画のポップアップを開く要求が出る", () => {
    setAndroid(true);
    const post = mount(
      buildPost({ user: "alice", id: "1900000000000000001", video: true }),
    );

    const event = click(overlayButtonIn(post));

    expect(event.defaultPrevented).toBe(true);
    expect(lastBridgeMessage()).toEqual({
      type: "openMediaPopup",
      url: "https://x.com/alice/status/1900000000000000001/video/1",
    });
  });

  it("動画のサムネイル画像をタップしてもポップアップを開く要求が出る", () => {
    setAndroid(true);
    const post = mount(
      buildPost({ user: "alice", id: "1900000000000000001", video: true }),
    );

    click(post.querySelector("video + div img")!);

    expect(lastBridgeMessage()).toEqual({
      type: "openMediaPopup",
      url: "https://x.com/alice/status/1900000000000000001/video/1",
    });
  });

  it("モバイル版の動画のサムネイルと全面ボタンをタップするとポップアップを開く要求が出る", () => {
    setAndroid(true);
    const post = mount(
      buildPost({
        user: "alice",
        id: "1900000000000000001",
        video: "mobile",
      }),
    );
    const expected = {
      type: "openMediaPopup",
      url: "https://x.com/alice/status/1900000000000000001/video/1",
    };

    click(post.querySelector("video + div img")!);
    expect(lastBridgeMessage()).toEqual(expected);
    bridgePostMessage.mockClear();

    const event = click(
      post.querySelector("button[aria-label='メディアを表示']")!,
    );
    expect(event.defaultPrevented).toBe(true);
    expect(lastBridgeMessage()).toEqual(expected);
  });

  it("再生中の動画の全面ボタン（一時停止）をタップしてもポップアップを開かない", () => {
    setAndroid(true);
    const post = mount(buildPost({ video: "playing" }));

    const event = click(overlayButtonIn(post));

    expect(event.defaultPrevented).toBe(false);
    expect(bridgePostMessage).not.toHaveBeenCalled();
  });

  it("複数カラム表示でないときはサムネイルをタップしても傍受しない", () => {
    setAndroid(false);
    const post = mount(buildPost({ video: true }));

    const event = click(overlayButtonIn(post));

    expect(event.defaultPrevented).toBe(false);
    expect(bridgePostMessage).not.toHaveBeenCalled();
  });

  it("引用の中の動画をタップすると引用元の動画ページのポップアップを要求する", () => {
    setAndroid(true);
    const post = mount(
      buildPost({
        quoted: { user: "bob", id: "1900000000000000050", video: true },
      }),
    );

    click(overlayButtonIn(post));

    expect(lastBridgeMessage()).toEqual({
      type: "openMediaPopup",
      url: "https://x.com/bob/status/1900000000000000050/video/1",
    });
  });
});
