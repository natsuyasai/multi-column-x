// @vitest-environment-options {"url":"https://x.com/"}
// 新しい X の画面（動画プレイヤーは video の親、動画の情報は fiber の children.props）で、
// ポップアップのツールバーのダウンロードが動画の variants を見つけて使うことを検証する。
import { describe, it, expect, vi, beforeEach } from "vitest";
import "./i18n";
import "./x_dom";
import { buildMediaViewer, buildPost } from "./x_dom_test_dom";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

const accounts: Array<TvAccountInfo & { dataDirectory: string }> = [
  { id: "acc1", label: "アカウント1", color: "#fff", dataDirectory: "dir1" },
];

async function importToolbar(): Promise<void> {
  vi.resetModules();
  document.getElementById("tv-popup-toolbar")?.remove();
  await import("./popup_toolbar");
}

function downloadButton(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(
    "#tv-popup-download-button",
  )!;
}

function attachVideoProps(player: Element): void {
  const props = {
    children: {
      props: {
        mediaPermalink:
          "https://x.com/alice/status/1900000000000000001/video/1",
        content: { tweetId: "1900000000000000001" },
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

describe("inject/popup_toolbar 新しい X の画面の動画ダウンロード", () => {
  beforeEach(() => {
    invokeMock.mockClear();
    document.body.innerHTML = "";
    window.__TAURI__ = { core: { invoke: invokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
  });

  it("投稿詳細の動画の fiber に video_info.variants があれば、ダウンロードボタンを押すと download_video が呼ばれる", async () => {
    const post = buildPost({ video: true });
    document.body.appendChild(post);
    attachVideoProps(post.querySelector("video")!.parentElement!);

    await importToolbar();
    downloadButton().click();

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

  it("メディアビューアの dialog の動画があるときは、裏の動画ではなく dialog の動画から取る", async () => {
    const post = buildPost({ video: true, id: "1900000000000000002" });
    document.body.appendChild(post);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    attachVideoProps(viewer.querySelector("video")!.parentElement!);

    await importToolbar();
    downloadButton().click();

    expect(invokeMock).toHaveBeenCalledWith(
      "download_video",
      expect.objectContaining({ suggestedFileName: "1900000000000000001" }),
    );
  });

  it("動画があって fiber から variants が取れるときはダウンロードボタンを表示する", async () => {
    const post = buildPost({ video: true });
    document.body.appendChild(post);
    attachVideoProps(post.querySelector("video")!.parentElement!);

    await importToolbar();

    expect(downloadButton().style.display).toBe("");
  });

  it("動画が無いページではダウンロードボタンを隠す", async () => {
    document.body.appendChild(buildPost({ photos: 1 }));

    await importToolbar();

    expect(downloadButton().style.display).toBe("none");
  });

  it("variants が取れない動画では download_video を呼ばず再生を促す", async () => {
    const post = buildPost({ video: true });
    document.body.appendChild(post);

    await importToolbar();
    downloadButton().click();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(
      document.querySelector("#tv-popup-download-status")?.textContent,
    ).toBe("動画を再生してからダウンロードしてください");
  });
});
