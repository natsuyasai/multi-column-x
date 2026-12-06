// PC のホバーの拡大表示で、待ち時間中のスピナーが待ちの状態に連動することを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GIF_THUMBNAIL,
  VIDEO_THUMBNAIL,
  element,
  postPhoto,
  postVideo,
} from "./media_preview_test_dom";
import {
  disposeMediaPreview,
  hoverOver,
  moveTo,
  pointer,
  resetScreen,
  setRect,
  showRequests,
  trackListeners,
  wait,
} from "./media_preview_test_harness";

const SPINNER_ID = "mcx-preview-dwell-spinner";
const PHOTO_B = "https://pbs.twimg.com/media/PhotoB?format=jpg&name=small";
const NOW = new Date("2026-01-01T00:00:00Z").getTime();

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}

let removeListeners: () => void = () => {};

async function load(): Promise<void> {
  window.__multiColumnXConfig = {
    mediaPreviewEnabled: true,
  } as MultiColumnXConfig;
  vi.resetModules();
  await import("./media_preview");
}

function place<T extends { tweetPhoto: HTMLElement }>(media: T, x = 100): T {
  setRect(media.tweetPhoto, x, 100, 300, 200);
  return media;
}

function spinner(): HTMLElement | null {
  return document.getElementById(SPINNER_ID);
}

function isShown(): boolean {
  const found = spinner();
  return found !== null && found.style.display !== "none";
}

function position(): string | undefined {
  return spinner()?.style.transform;
}

describe("inject/media_preview_desktop の待ち時間中のスピナー", () => {
  beforeEach(() => {
    vi.stubGlobal("MutationObserver", TrackingMutationObserver);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    resetScreen();
    removeListeners = trackListeners();
  });

  afterEach(() => {
    disposeMediaPreview();
    removeListeners();
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    document.getElementById("tv-context-menu")?.remove();
    document.getElementById(SPINNER_ID)?.remove();
    document.getElementById("mcx-preview-dwell-spinner-style")?.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** 画像の上にカーソルを動かして、待ちが始まった状態にする。 */
  async function startWaiting() {
    const media = place(postPhoto());
    await load();
    hoverOver(media.image);
    return media;
  }

  it("カーソルがメディア上に入って待ちが始まるとカーソルの右下にスピナーが表示される", async () => {
    const media = place(postPhoto());
    await load();

    hoverOver(media.image, 150, 170);

    expect(isShown()).toBe(true);
    expect(position()).toBe("translate(166px, 186px)");
  });

  it("画面の右端に近いメディアの上ではスピナーが画面内に収まる", async () => {
    const media = place(postPhoto());
    await load();

    hoverOver(media.image, window.innerWidth - 3, 150);

    expect(position()).toBe(`translate(${window.innerWidth - 20}px, 166px)`);
  });

  it("画面の下端に近いメディアの上ではスピナーが画面内に収まる", async () => {
    const media = place(postPhoto());
    await load();

    hoverOver(media.image, 150, window.innerHeight - 3);

    expect(position()).toBe(`translate(166px, ${window.innerHeight - 20}px)`);
  });

  it("待ちの間は0.4秒たってもスピナーは表示されたままである", async () => {
    await startWaiting();

    await wait(400);

    expect(isShown()).toBe(true);
    expect(showRequests()).toHaveLength(0);
  });

  it("0.5秒たって拡大表示が要求されるとスピナーは消える", async () => {
    await startWaiting();

    await wait(500);

    expect(showRequests()).toHaveLength(1);
    expect(isShown()).toBe(false);
  });

  it("同じメディア上で5pxを超えて動かすと、消えずに新しい位置へ移る", async () => {
    const media = await startWaiting();
    const before = spinner() as HTMLElement;
    const observer = new MutationObserver(() => {});
    observer.observe(before, { attributes: true, attributeOldValue: true });

    moveTo(media.image, 200, 180);
    const records = observer.takeRecords();
    observer.disconnect();

    expect(spinner()).toBe(before);
    expect(position()).toBe("translate(216px, 196px)");
    expect(records.some((r) => r.oldValue?.includes("display: none"))).toBe(
      false,
    );
    expect(isShown()).toBe(true);
  });

  it("5px以内しか動かさないとスピナーの位置は変わらない", async () => {
    const media = await startWaiting();
    const before = position();

    moveTo(media.image, 153, 152);

    expect(position()).toBe(before);
    expect(isShown()).toBe(true);
  });

  it("5px以内の移動では待ちが数え直しにならず、元の時刻で拡大表示が要求される", async () => {
    const media = await startWaiting();
    await wait(300);

    moveTo(media.image, 153, 152);
    await wait(200);

    expect(showRequests()).toHaveLength(1);
    expect(isShown()).toBe(false);
  });

  it("別のメディアへ移ると、消えずにそのカーソルに合わせた位置へ移る", async () => {
    const a = await startWaiting();
    const b = place(postPhoto(PHOTO_B), 500);
    const before = spinner() as HTMLElement;
    const observer = new MutationObserver(() => {});
    observer.observe(before, { attributes: true, attributeOldValue: true });

    moveTo(b.image, 600, 220);
    const records = observer.takeRecords();
    observer.disconnect();

    expect(a.image).not.toBe(b.image);
    expect(spinner()).toBe(before);
    expect(position()).toBe("translate(616px, 236px)");
    expect(records.some((r) => r.oldValue?.includes("display: none"))).toBe(
      false,
    );
    expect(isShown()).toBe(true);
  });

  it("メディア以外の場所へ移ると、同一イベント内でスピナーが消える", async () => {
    await startWaiting();

    moveTo(document.body, 400, 400);

    expect(isShown()).toBe(false);
  });

  it("待ちの間にクリックするとスピナーは消え、拡大表示は出ない", async () => {
    const media = await startWaiting();

    pointer("pointerdown", media.image);

    expect(isShown()).toBe(false);
    await wait(1000);
    expect(showRequests()).toHaveLength(0);
  });

  it("待ちの間に右クリックするとスピナーは消える", async () => {
    const media = await startWaiting();

    pointer("pointerdown", media.image, 150, 150, { button: 2, buttons: 2 });
    pointer("contextmenu", media.image, 150, 150, { button: 2 });

    expect(isShown()).toBe(false);
  });

  it("待ちの間にスクロールするとスピナーは消える", async () => {
    await startWaiting();

    window.dispatchEvent(new Event("scroll"));

    expect(isShown()).toBe(false);
  });

  it("待ちの間にカーソルがページの外へ出るとスピナーは消える", async () => {
    const media = await startWaiting();

    pointer("pointerout", media.image, 150, 150, { relatedTarget: null });

    expect(isShown()).toBe(false);
  });

  it("待ちの間に画面の大きさが変わるとスピナーは消える", async () => {
    await startWaiting();

    window.dispatchEvent(new Event("resize"));

    expect(isShown()).toBe(false);
  });

  it("待ちが終わった時点でカーソルの下に対象がなければ、拡大表示は出ずスピナーも消える", async () => {
    await startWaiting();
    placeBodyUnderPointer();

    await wait(500);

    expect(showRequests()).toHaveLength(0);
    expect(isShown()).toBe(false);
  });

  it("右クリックメニューが開いている間はスピナーを表示しない", async () => {
    const media = place(postPhoto());
    await load();
    document.body.append(element("div", { id: "tv-context-menu" }));

    hoverOver(media.image);

    expect(isShown()).toBe(false);
  });

  it("マウスのボタンを押したままメディア上に動かしてもスピナーを表示しない", async () => {
    const media = place(postPhoto());
    await load();

    hoverOver(media.image, 150, 150, { buttons: 1 });

    expect(isShown()).toBe(false);
  });

  it.each(["pen", "touch"])(
    "%sの入力ではスピナーを表示しない",
    async (pointerType) => {
      const media = place(postPhoto());
      await load();

      hoverOver(media.image, 150, 150, { pointerType });

      expect(isShown()).toBe(false);
    },
  );

  it("待ちの途中でペンの入力に変わるとスピナーは消える", async () => {
    const media = await startWaiting();

    moveTo(media.image, 200, 200, { pointerType: "pen" });

    expect(isShown()).toBe(false);
  });

  it.each([
    ["写真", () => postPhoto()],
    ["動画", () => postVideo(VIDEO_THUMBNAIL)],
    ["GIF", () => postVideo(GIF_THUMBNAIL)],
  ])("%sでも待ちの間にスピナーが表示される", async (_kind, create) => {
    const media = place(create());
    await load();

    hoverOver(media.image, 150, 150);

    expect(isShown()).toBe(true);
    expect(position()).toBe("translate(166px, 166px)");
  });

  it("スピナー上の操作は下の要素に届く", async () => {
    const media = await startWaiting();
    const css = document.getElementById(
      "mcx-preview-dwell-spinner-style",
    )?.textContent;
    const clicked = vi.fn();
    media.image.addEventListener("click", clicked);

    media.image.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(css).toMatch(
      new RegExp(`#${SPINNER_ID} \\{[^}]*pointer-events: none`),
    );
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(isShown()).toBe(true);
  });

  it("表示・移動・消去を繰り返しても、他の要素は変わらずスピナーは1つだけである", async () => {
    const media = await startWaiting();
    const bodyBefore = document.body.innerHTML;

    for (let i = 0; i < 3; i++) {
      moveTo(media.image, 200 + i * 20, 200);
      await wait(500);
      moveTo(document.body, 10, 10);
      moveTo(media.image, 160 + i * 20, 160);
    }

    expect(document.querySelectorAll(`#${SPINNER_ID}`)).toHaveLength(1);
    expect(spinner()?.parentElement).toBe(document.documentElement);
    expect(document.body.innerHTML).toBe(bodyBefore);
  });

  it("視覚効果を減らす設定ではスピナーは回転せずに表示される", async () => {
    await startWaiting();
    const css =
      document.getElementById("mcx-preview-dwell-spinner-style")?.textContent ??
      "";

    expect(isShown()).toBe(true);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[^}]*animation: none/,
    );
  });

  it("拡大表示の機能が停止されるとスピナーは消える", async () => {
    await startWaiting();

    window.__mcxMediaPreview?.dispose();

    expect(spinner()).toBeNull();
    expect(
      document.getElementById("mcx-preview-dwell-spinner-style"),
    ).toBeNull();
  });
});

function placeBodyUnderPointer(): void {
  document.elementFromPoint = () => document.body;
}
