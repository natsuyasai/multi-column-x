// 再生画面（メディアを開いた全画面）に大きく表示中のメディアには、ぼかしと切替ボタンを出さないことを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

const TOGGLE = "[data-mcx-blur-toggle]";

function setConfig(config: Partial<MultiColumnXConfig> = {}): void {
  window.__multiColumnXConfig = {
    blurImageEnabled: true,
    blurImageAmount: "10px",
    ...config,
  } as MultiColumnXConfig;
}

async function importBlurImage(): Promise<void> {
  vi.resetModules();
  await import("./blur_image");
}

function openUrl(path: string): void {
  history.replaceState(null, "", path);
}

// 実機の Android の縦の動画フィード（dialog > main > section に前後の動画が並び、投稿の article は無い）
function mountVideoFeed(count: number): HTMLElement {
  const viewer = document.createElement("div");
  viewer.setAttribute("role", "dialog");
  const items = Array.from(
    { length: count },
    (_, i) =>
      `<div><div><video poster="https://pbs.twimg.com/amplify_video_thumb/${i}/img/a.jpg"></video></div></div>`,
  ).join("");
  viewer.innerHTML = `<main><section>${items}</section></main>`;
  document.body.appendChild(viewer);
  return viewer;
}

// DOM 変化を受けた再走査（requestAnimationFrame）が終わるまで待つ
async function waitForRescan(): Promise<void> {
  for (let frame = 0; frame < 2; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

function playersIn(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll("video")).map(
    (video) => video.parentElement!,
  );
}

function expectUntouched(root: ParentNode): void {
  for (const player of playersIn(root)) {
    expect(player.style.filter).toBe("");
  }
  expect(root.querySelector(TOGGLE)).toBeNull();
}

describe("inject/blur_image 再生画面", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    openUrl("/");
  });

  it.each([
    "/alice/status/1/mediaviewer?source=home",
    "/alice/status/1/video/1",
  ])("動画の再生画面を開くとぼかしも切替ボタンも出ない（%s）", async (path) => {
    setConfig();
    openUrl(path);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);

    await importBlurImage();

    expect(playersIn(viewer)).toHaveLength(1);
    expectUntouched(viewer);
  });

  it("縦の動画フィードの再生画面では前後の動画にもぼかしと切替ボタンが出ない", async () => {
    setConfig();
    openUrl("/alice/status/1/mediaviewer?source=home");
    const viewer = mountVideoFeed(3);

    await importBlurImage();

    expect(playersIn(viewer)).toHaveLength(3);
    expectUntouched(viewer);
  });

  it.each(["vss-scroll-view", "swipe-to-dismiss"])(
    "旧画面の再生画面でもぼかしと切替ボタンが出ない（%s）",
    async (testId) => {
      setConfig();
      openUrl("/alice/status/1/video/1");
      const viewer = document.createElement("div");
      viewer.setAttribute("data-testid", testId);
      viewer.innerHTML =
        '<div data-testid="videoPlayer"><div data-testid="videoComponent"><video></video></div></div>';
      document.body.appendChild(viewer);

      await importBlurImage();

      expect(
        viewer.querySelector<HTMLElement>("[data-testid='videoPlayer']")!.style
          .filter,
      ).toBe("");
      expectUntouched(viewer);
    },
  );

  it("再生画面と分かる前に付いたぼかしと切替ボタンは再生画面になると消える", async () => {
    setConfig();
    openUrl("/home");
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    await importBlurImage();
    const [player] = playersIn(viewer);
    expect(player.style.filter).toBe("blur(10px)");
    expect(viewer.querySelector(TOGGLE)).not.toBeNull();

    openUrl("/alice/status/1/video/1");
    viewer.appendChild(document.createElement("div"));

    await vi.waitFor(() => expectUntouched(viewer));
  });

  it("再生画面を開いても裏のタイムラインの動画のぼかしと切替ボタンは残る", async () => {
    setConfig();
    const main = document.createElement("main");
    main.appendChild(buildPost({ video: true }));
    document.body.appendChild(main);
    await importBlurImage();
    const [timelinePlayer] = playersIn(main);

    openUrl("/alice/status/1/video/1");
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    await waitForRescan();

    expectUntouched(viewer);
    expect(timelinePlayer.style.filter).toBe("blur(10px)");
    expect(main.querySelector(TOGGLE)).not.toBeNull();

    viewer.remove();
    openUrl("/home");
    main.appendChild(document.createElement("div"));
    await waitForRescan();

    expect(timelinePlayer.style.filter).toBe("blur(10px)");
    expect(main.querySelector(TOGGLE)).not.toBeNull();
  });

  it("再生画面に出る返信の画像と動画はぼかされる", async () => {
    setConfig();
    openUrl("/alice/status/1/video/1");
    const viewer = buildMediaViewer("video");
    const reply = buildPost({ user: "bob", photos: 1, video: true });
    viewer.appendChild(reply);
    document.body.appendChild(viewer);

    await importBlurImage();

    const image = reply.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    const [player] = playersIn(reply);
    expect(image.style.filter).toBe("blur(10px)");
    expect(player.style.filter).toBe("blur(10px)");
    expect(reply.querySelectorAll(TOGGLE)).toHaveLength(2);
    expect(playersIn(viewer)[0].style.filter).toBe("");
  });

  it("再生画面ではないダイアログの中の動画はぼかされる", async () => {
    setConfig();
    openUrl("/home");
    const dialog = buildMediaViewer("video");
    document.body.appendChild(dialog);

    await importBlurImage();

    const [player] = playersIn(dialog);
    expect(player.style.filter).toBe("blur(10px)");
    expect(dialog.querySelector(TOGGLE)).not.toBeNull();
  });

  it("旧画面の再生画面では写真とサムネイルにもぼかしと切替ボタンが出ない", async () => {
    setConfig();
    const viewer = document.createElement("div");
    viewer.setAttribute("data-testid", "swipe-to-dismiss");
    viewer.innerHTML = `<div data-testid="tweetPhoto"><div style="background-image: url(https://pbs.twimg.com/media/key1.jpg)"></div><img src="https://pbs.twimg.com/media/key1.jpg"></div>
      <a href="/alice/status/1/photo/1"><img src="https://pbs.twimg.com/media/key2.jpg"></a>`;
    document.body.appendChild(viewer);

    await importBlurImage();

    for (const media of viewer.querySelectorAll<HTMLElement>("div, img")) {
      expect(media.style.filter).toBe("");
    }
    expect(viewer.querySelector(TOGGLE)).toBeNull();
  });
});
