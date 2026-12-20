// 新しい X の画面（動画プレイヤーは video の親、動画の情報は fiber の children.props）で、
// 動画の右クリック（長押し）メニューとダウンロード・ポップアップが働くことを検証する。
// video_long_press_menu.ts は import 時に document へリスナーを登録するため import は一度だけ行う。
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from "vitest";
import "./i18n";
import "./x_dom";
import { buildPost, buildStatusDetail } from "./x_dom_test_dom";

const postMessageMock = vi.fn();
const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

function getMenu(): HTMLDivElement | null {
  return document.querySelector<HTMLDivElement>("#tv-video-long-press-menu");
}

function contextMenu(target: Element): MouseEvent {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100,
  });
  target.dispatchEvent(event);
  return event;
}

function selectItem(index: number): void {
  const item = getMenu()?.children[index];
  if (!item) throw new Error("menu item not found");
  item.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
  );
}

function mount(options: Parameters<typeof buildPost>[0]): HTMLElement {
  const post = buildPost(options);
  document.body.appendChild(post);
  return post;
}

/** 動画プレイヤー（video の親）の fiber に、新しい画面の children.props を持たせる。 */
function attachVideoProps(player: Element, id: string): void {
  const props = {
    children: {
      props: {
        mediaPermalink: `https://x.com/alice/status/${id}/video/1`,
        progressiveSrc: "https://video.twimg.com/amplify_video/1/pg.mp4",
        content: { tweetId: id },
        controlBarTopContent: {
          props: {
            media: {
              video_info: {
                variants: [
                  {
                    bitrate: null,
                    content_type: "application/x-mpegURL",
                    url: "https://video.twimg.com/amplify_video/1/pl/x.m3u8",
                  },
                  {
                    bitrate: 832000,
                    content_type: "video/mp4",
                    url: "https://video.twimg.com/amplify_video/1/vid/x.mp4",
                  },
                ],
              },
            },
          },
        },
      },
    },
  };
  (player as unknown as Record<string, unknown>)["__reactFiber$test"] = {
    memoizedProps: props,
    return: null,
  };
}

describe("inject/video_long_press_menu 新しい X の画面", () => {
  beforeAll(async () => {
    await import("./video_long_press_menu");
  });

  beforeEach(() => {
    document.body.innerHTML = "";
    getMenu()?.remove();
    postMessageMock.mockClear();
    invokeMock.mockClear();
    // jsdom は pause を実装しない（ポップアップの項目を選ぶと動画を止める）
    HTMLMediaElement.prototype.pause = () => undefined;
    window.__TAURI__ = { core: { invoke: invokeMock } };
    window.__multiColumnXConfig = {
      videoPopupEnabled: true,
    } as MultiColumnXConfig;
  });

  afterEach(() => {
    delete window.__mcxVideoDownloadBridge;
    delete window.__multiColumnXConfig;
    window.history.pushState({}, "", "/");
    getMenu()?.remove();
  });

  it("動画プレイヤー（video の親）を右クリックすると独自メニューが出て既定のメニューは抑止される", () => {
    const post = mount({ video: true });

    const event = contextMenu(post.querySelector("video")!.parentElement!);

    expect(getMenu()).not.toBeNull();
    expect(event.defaultPrevented).toBe(true);
  });

  it("重ね表示の中（全面の透明ボタンや再生中の操作の帯）を右クリックしても独自メニューが出る", () => {
    const pending = mount({ video: true, id: "1900000000000000010" });
    contextMenu(pending.querySelector("video + div button")!);
    expect(getMenu()).not.toBeNull();
    getMenu()?.remove();

    const playing = mount({ video: "playing", id: "1900000000000000011" });
    contextMenu(playing.querySelector('[role="slider"]')!);

    expect(getMenu()).not.toBeNull();
  });

  it("GIF を右クリックしても独自メニューが出る", () => {
    const post = mount({ gif: true });

    contextMenu(post.querySelector("video")!);

    expect(getMenu()).not.toBeNull();
  });

  it("写真や本文の右クリックでは独自メニューを出さず既定の動作に委ねる", () => {
    const post = mount({ photos: 1 });

    const event = contextMenu(post.querySelector("img")!);

    expect(getMenu()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it("ダウンロードを選ぶと新しい fiber の variants と投稿 ID で download_video が呼ばれる", () => {
    const post = mount({ video: true });
    const player = post.querySelector("video")!.parentElement!;
    attachVideoProps(player, "1900000000000000001");
    contextMenu(player);

    selectItem(0);

    expect(invokeMock).toHaveBeenCalledWith("download_video", {
      variants: [
        {
          contentType: "application/x-mpegURL",
          url: "https://video.twimg.com/amplify_video/1/pl/x.m3u8",
        },
        {
          contentType: "video/mp4",
          bitrate: 832000,
          url: "https://video.twimg.com/amplify_video/1/vid/x.mp4",
        },
      ],
      suggestedFileName: "1900000000000000001",
    });
  });

  it("Android のブリッジがあるときは新しい fiber の variants をブリッジへ送る", () => {
    window.__mcxVideoDownloadBridge = { postMessage: postMessageMock };
    const post = mount({ video: true });
    const player = post.querySelector("video")!.parentElement!;
    attachVideoProps(player, "1900000000000000001");
    contextMenu(player);

    selectItem(0);

    const message = JSON.parse(postMessageMock.mock.calls[0][0] as string);
    expect(message.type).toBe("downloadVideo");
    expect(JSON.parse(message.payload).suggestedFileName).toBe(
      "1900000000000000001",
    );
    expect(JSON.parse(message.payload).variants).toHaveLength(2);
  });

  it("fiber から動画の情報が取れないときはダウンロードしない", () => {
    const post = mount({ video: true });
    contextMenu(post.querySelector("video")!.parentElement!);

    selectItem(0);

    expect(invokeMock).not.toHaveBeenCalled();
    expect(postMessageMock).not.toHaveBeenCalled();
  });

  it("「動画をポップアップで表示」を選ぶと動画の再生を止めて /<user>/status/<id>/video/<n> のポップアップを開く", () => {
    const post = mount({
      user: "alice",
      id: "1900000000000000001",
      video: true,
    });
    const video = post.querySelector("video")!;
    const pause = vi.spyOn(video, "pause").mockImplementation(() => undefined);
    contextMenu(video.parentElement!);

    selectItem(1);

    expect(pause).toHaveBeenCalled();
    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/alice/status/1900000000000000001/video/1",
    });
  });

  it("引用の中の動画は引用元の status ID でポップアップを開く", () => {
    const post = mount({
      quoted: { user: "bob", id: "1900000000000000050", video: true },
    });
    contextMenu(post.querySelector("video")!.parentElement!);

    selectItem(1);

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/bob/status/1900000000000000050/video/1",
    });
  });

  it("投稿詳細の対象投稿の動画は URL の status ID でポップアップを開く", () => {
    window.history.pushState({}, "", "/carol/status/1900000000000000077");
    const detail = buildStatusDetail("carol", "190000000000000007");
    document.body.appendChild(detail);
    const target = detail.querySelector("article") as HTMLElement;
    target.insertAdjacentHTML(
      "beforeend",
      "<div role='group'><div><video></video><div></div></div></div>",
    );
    contextMenu(target.querySelector("video")!.parentElement!);

    selectItem(1);

    expect(invokeMock).toHaveBeenCalledWith("open_popup_window", {
      url: "https://x.com/carol/status/1900000000000000077/video/1",
    });
  });

  it("長押しの拡大表示へ渡す動画ページの URL も新しい画面の動画から決まる", () => {
    const post = mount({
      user: "alice",
      id: "1900000000000000001",
      video: true,
    });

    expect(
      window.__mcxVideoMenuInfo?.popupUrl(post.querySelector("video")!),
    ).toBe("https://x.com/alice/status/1900000000000000001/video/1");
  });

  it("「動画をポップアップで開く」が無効ならポップアップの項目を出さない", () => {
    window.__multiColumnXConfig = {
      videoPopupEnabled: false,
    } as MultiColumnXConfig;
    const post = mount({ video: true });

    contextMenu(post.querySelector("video")!.parentElement!);

    expect(getMenu()?.children).toHaveLength(1);
  });
});
