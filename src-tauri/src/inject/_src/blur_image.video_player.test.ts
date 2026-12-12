// 動画の再生が始まって再生部品（videoPlayer）に置き換わっても、ぼかしが保たれることを検証する。
// ボタンの click が他の inject へ届かないことは、image_popup.ts（document の capture）も
// 実際に import し、ポップアップ要求（open_popup_window の invoke）の有無で判定する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const invokeMock = vi.fn().mockResolvedValue(undefined);

const LONG_PRESS_MS = 500;
const BLURRED = "blur(10px)";
const TOGGLE = "[data-mcx-blur-toggle]";
const STYLE_ID = "multi-column-x-blur-toggle-style";
const VIDEO_POSTER = "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg";
const OTHER_POSTER = "https://pbs.twimg.com/ext_tw_video_thumb/2/pu/img/b.jpg";
const GIF_POSTER = "https://pbs.twimg.com/tweet_video_thumb/GifA.jpg";

function setConfig(config: Partial<MultiColumnXConfig> = {}): void {
  window.__multiColumnXConfig = {
    blurImageEnabled: true,
    blurImageAmount: "10px",
    imagePopupEnabled: true,
    videoPopupEnabled: true,
    ...config,
  } as MultiColumnXConfig;
}

function testid(id: string, ...children: Node[]): HTMLElement {
  const el = document.createElement("div");
  el.dataset.testid = id;
  el.append(...children);
  return el;
}

function addArticle(content: HTMLElement): void {
  const article = document.createElement("article");
  const permalink = document.createElement("a");
  permalink.setAttribute("href", "/user/status/1");
  permalink.appendChild(document.createElement("time"));
  article.append(permalink, content);
  document.body.appendChild(article);
}

/** 再生前のサムネイル（previewInterstitial）。サムネイルの URL は poster と同じ画像を指す。 */
function createThumbnail(url = VIDEO_POSTER) {
  const wrapper = document.createElement("div");
  const bgDiv = document.createElement("div");
  bgDiv.style.backgroundImage = `url(${url})`;
  wrapper.append(bgDiv, document.createElement("img"));
  const playButton = document.createElement("button");
  playButton.dataset.testid = "playButton";
  const interstitial = testid("previewInterstitial", wrapper, playButton);
  return { interstitial, wrapper, bgDiv, playButton };
}

/** 再生部品に作り替わった動画。poster が無い動画は poster に null を渡す。 */
function createPlayer(poster: string | null = VIDEO_POSTER) {
  const video = document.createElement("video");
  if (poster !== null) video.setAttribute("poster", poster);
  video.play = vi.fn(() => Promise.resolve());
  video.pause = vi.fn();
  const player = testid("videoPlayer", testid("videoComponent", video));
  return { player, video };
}

/** 投稿の動画。再生前はサムネイル、再生を始めると再生部品に置き換わる。 */
function addVideo(containerTestId = "tweetPhoto", poster = VIDEO_POSTER) {
  const thumbnail = createThumbnail(poster);
  const container = testid(containerTestId, thumbnail.interstitial);
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "/user/status/1/video/1");
  anchor.appendChild(container);
  addArticle(anchor);
  const playing = createPlayer(poster);

  function startPlaying(): void {
    thumbnail.interstitial.replaceWith(playing.player);
  }
  return { container, anchor, ...thumbnail, ...playing, startPlaying };
}

/** 最初から再生部品だけの動画。 */
function addPlayerIn(containerTestId: string, poster: string | null) {
  const created = createPlayer(poster);
  const container = testid(containerTestId, created.player);
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "/user/status/1/video/1");
  anchor.appendChild(container);
  addArticle(anchor);
  return { container, anchor, ...created };
}

/** 投稿の枠にも写真にも包まれていない再生部品。 */
function addStandalonePlayer(poster: string | null = VIDEO_POSTER) {
  const created = createPlayer(poster);
  const parent = document.createElement("div");
  parent.appendChild(created.player);
  addArticle(parent);
  return { parent, ...created };
}

/**
 * X の実 DOM の再生前の動画。再生部品（videoPlayer）の内側にサムネイルの overlay
 * （背景画像 div + opacity 0 の IMG + 再生ボタン）が入り、親は position:absolute の placementTracking。
 * 再生が始まると overlay だけが消える。
 */
function addPlayerWithOverlay(poster: string | null = VIDEO_POSTER) {
  const created = createPlayer(poster);
  const overlayWrapper = document.createElement("div");
  const bgDiv = document.createElement("div");
  bgDiv.style.backgroundImage = `url(${VIDEO_POSTER})`;
  overlayWrapper.append(bgDiv, document.createElement("img"));
  const playButton = document.createElement("button");
  playButton.dataset.testid = "playButton";
  const overlay = document.createElement("div");
  overlay.append(overlayWrapper, playButton);
  created.player.appendChild(overlay);
  const placement = testid("placementTracking", created.player);
  placement.style.position = "absolute";
  const container = testid("tweetPhoto", placement);
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "/user/status/1/video/1");
  anchor.appendChild(container);
  addArticle(anchor);
  return {
    container,
    placement,
    overlay,
    overlayWrapper,
    bgDiv,
    ...created,
    startPlaying: () => overlay.remove(),
  };
}

function toggles(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(TOGGLE));
}

function toggleOf(player: HTMLElement): HTMLButtonElement {
  const button = player.parentElement?.querySelector<HTMLButtonElement>(
    `:scope > ${TOGGLE}`,
  );
  if (!button) throw new Error("切替ボタンがありません");
  return button;
}

function toggleStates(): (string | null)[] {
  return toggles().map((button) => button.getAttribute("data-mcx-blur-state"));
}

type ListenerCall = Parameters<typeof window.addEventListener>;
let removeTrackedListeners: () => void = () => {};

// inject のリスナーは vi.resetModules をまたいで window / document に残るため、
// 登録を追跡してテストごとに取り外す。
function trackListeners(): () => void {
  const targets: (Window | Document)[] = [window, document];
  const removers = targets.map((target) => {
    const spy = vi.spyOn(target, "addEventListener");
    return () => {
      for (const [type, listener, options] of spy.mock
        .calls as ListenerCall[]) {
        target.removeEventListener(type, listener, options);
      }
      spy.mockRestore();
    };
  });
  return () => removers.forEach((remove) => remove());
}

async function importScripts(): Promise<void> {
  removeTrackedListeners = trackListeners();
  vi.resetModules();
  await import("./blur_image");
  await import("./image_popup");
  vi.useFakeTimers();
}

function fire(target: EventTarget, type: string, button = 0): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
  });
  target.dispatchEvent(event);
  return event;
}

function fireTouch(target: EventTarget, type: string): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: [{ clientX: 0, clientY: 0 }],
  });
  target.dispatchEvent(event);
}

function clickWithMouse(target: Element): MouseEvent {
  fire(target, "pointerdown");
  fire(target, "mousedown");
  fire(target, "pointerup");
  fire(target, "mouseup");
  return fire(target, "click");
}

function longPressWithMouse(target: Element): void {
  fire(target, "pointerdown");
  fire(target, "mousedown");
  vi.advanceTimersByTime(LONG_PRESS_MS);
  fire(target, "mouseup");
  fire(target, "click");
}

function longPressWithTouch(target: Element): void {
  fire(target, "pointerdown");
  fireTouch(target, "touchstart");
  vi.advanceTimersByTime(LONG_PRESS_MS);
  fireTouch(target, "touchend");
  fire(target, "click");
}

const LONG_PRESSES = [
  ["マウス", longPressWithMouse],
  ["タッチ", longPressWithTouch],
] as const;

/** X 本体や他の inject のハンドラ（document 以降）の代わり。 */
function watchEvents(
  target: EventTarget,
  types: string[],
): ReturnType<typeof vi.fn> {
  const handler = vi.fn();
  types.forEach((type) => target.addEventListener(type, handler));
  return handler;
}

function popupRequests(): unknown[] {
  return invokeMock.mock.calls.filter(([cmd]) => cmd === "open_popup_window");
}

/** MutationObserver の通知と、その後の再走査（requestAnimationFrame）を終わらせる。 */
async function flushRescan(): Promise<void> {
  await vi.advanceTimersByTimeAsync(100);
}

describe("inject/blur_image の動画の再生部品のぼかし", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    invokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: invokeMock } };
    setConfig();
  });

  afterEach(() => {
    removeTrackedListeners();
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    document.getElementById(STYLE_ID)?.remove();
    delete window.__multiColumnXConfig;
    delete window.__mcxI18n;
    delete window.__mcxLang;
  });

  describe("再生が始まってもぼかしが外れない", () => {
    it("動画が再生を始めてサムネイルが再生部品に置き換わっても再生部品がぼかされている", async () => {
      const video = addVideo();
      await importScripts();
      expect(video.bgDiv.style.filter).toBe(BLURRED);

      video.startPlaying();
      await flushRescan();

      expect(video.player.style.filter).toBe(BLURRED);
    });

    it("最初から再生部品になっている動画もぼかされる", async () => {
      const { player } = addPlayerIn("tweetPhoto", VIDEO_POSTER);

      await importScripts();

      expect(player.style.filter).toBe(BLURRED);
    });

    it("投稿の枠にも写真にも包まれていない再生部品もぼかされる", async () => {
      const { player } = addStandalonePlayer();

      await importScripts();

      expect(player.style.filter).toBe(BLURRED);
    });

    it("後から追加された再生部品もぼかされる", async () => {
      await importScripts();

      const { player } = addStandalonePlayer();
      await flushRescan();

      expect(player.style.filter).toBe(BLURRED);
    });

    it.each(["tweetPhoto", "card.wrapper"])(
      "%s の内側の再生部品もぼかされる",
      async (containerTestId) => {
        const { player } = addPlayerIn(containerTestId, VIDEO_POSTER);

        await importScripts();

        expect(player.style.filter).toBe(BLURRED);
      },
    );

    it("引用内やリンクカード内の動画の再生部品もぼかされる", async () => {
      const video = addVideo("card.wrapper");
      await importScripts();

      video.startPlaying();
      await flushRescan();

      expect(video.player.style.filter).toBe(BLURRED);
    });

    it("GIFの再生部品もぼかされる", async () => {
      const { player } = addPlayerIn("tweetPhoto", GIF_POSTER);

      await importScripts();

      expect(player.style.filter).toBe(BLURRED);
    });

    it("画像ぼかしが無効なら再生部品はぼかされない", async () => {
      setConfig({ blurImageEnabled: false });
      const { player } = addPlayerIn("tweetPhoto", VIDEO_POSTER);

      await importScripts();

      expect(player.style.filter).toBe("");
      expect(toggles()).toHaveLength(0);
    });

    it("再走査を繰り返しても再生部品の style を書き換え続けない", async () => {
      const { player } = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await importScripts();
      const button = toggleOf(player);

      for (let i = 0; i < 2; i++) {
        document.body.appendChild(document.createElement("div"));
        await flushRescan();
      }

      expect(player.style.filter).toBe(BLURRED);
      expect(toggles()).toEqual([button]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("再生中の動画の切替ボタン", () => {
    it("再生中の動画に切替ボタンが表示され、解除できる", async () => {
      const { player } = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await importScripts();
      expect(toggles()).toHaveLength(1);
      const button = toggleOf(player);

      clickWithMouse(button);

      expect(player.style.filter).toBe("");
      expect(button.getAttribute("data-mcx-blur-state")).toBe("shown");
    });

    it("解除した動画に切替ボタンで再びぼかしをかけられる", async () => {
      const { player } = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await importScripts();
      const button = toggleOf(player);
      clickWithMouse(button);

      clickWithMouse(button);

      expect(player.style.filter).toBe(BLURRED);
      expect(button.getAttribute("data-mcx-blur-state")).toBe("blurred");
    });

    it("再生前から再生中へ置き換わっても切替ボタンは1つだけになる", async () => {
      const video = addVideo();
      await importScripts();
      expect(toggles()).toHaveLength(1);

      video.startPlaying();
      await flushRescan();

      expect(toggles()).toHaveLength(1);
      expect(toggleOf(video.player)).toBeTruthy();
      expect(toggleStates()).toEqual(["blurred"]);
    });

    it("再生部品が取り除かれると切替ボタンも取り除かれる", async () => {
      const { player } = addStandalonePlayer();
      await importScripts();
      expect(toggles()).toHaveLength(1);

      player.remove();
      await flushRescan();

      expect(toggles()).toHaveLength(0);
    });
  });

  describe("解除の状態は再生の前後で引き継がれる", () => {
    it("解除した動画は再生が始まっても解除のままになる", async () => {
      const video = addVideo();
      await importScripts();
      clickWithMouse(toggleOf(video.bgDiv));
      expect(video.bgDiv.style.filter).toBe("");

      video.startPlaying();
      await flushRescan();

      expect(video.player.style.filter).toBe("");
      expect(toggles()).toHaveLength(1);
      expect(toggleStates()).toEqual(["shown"]);
    });

    it("サイズ指定が違うURLでも同じ画像として解除の状態が揃う", async () => {
      const video = addVideo("tweetPhoto", `${VIDEO_POSTER}?name=small`);
      await importScripts();
      clickWithMouse(toggleOf(video.bgDiv));
      video.video.setAttribute(
        "poster",
        `${VIDEO_POSTER.replace(".jpg", ".png")}?name=large`,
      );

      video.startPlaying();
      await flushRescan();

      expect(video.player.style.filter).toBe("");
      expect(toggleStates()).toEqual(["shown"]);
    });

    it("posterが後から付いた再生部品は解除状態を引き継ぐ", async () => {
      const video = addVideo();
      await importScripts();
      clickWithMouse(toggleOf(video.bgDiv));
      const late = addPlayerIn("tweetPhoto", null);
      await flushRescan();
      expect(late.player.style.filter).toBe(BLURRED);

      late.video.setAttribute("poster", VIDEO_POSTER);
      await flushRescan();

      expect(late.player.style.filter).toBe("");
    });

    it("解除した動画と別の動画のぼかしは連動しない", async () => {
      const first = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      const second = addPlayerIn("tweetPhoto", OTHER_POSTER);
      await importScripts();

      clickWithMouse(toggleOf(first.player));

      expect(first.player.style.filter).toBe("");
      expect(second.player.style.filter).toBe(BLURRED);
      expect(toggleOf(second.player).getAttribute("data-mcx-blur-state")).toBe(
        "blurred",
      );
    });

    it("posterが無い再生部品も要素ごとに解除と再適用ができる", async () => {
      const first = addPlayerIn("tweetPhoto", null);
      const second = addPlayerIn("tweetPhoto", null);
      await importScripts();
      const button = toggleOf(first.player);

      clickWithMouse(button);

      expect(first.player.style.filter).toBe("");
      expect(second.player.style.filter).toBe(BLURRED);

      clickWithMouse(button);

      expect(first.player.style.filter).toBe(BLURRED);
      expect(second.player.style.filter).toBe(BLURRED);
    });

    it("解除した再生部品は再描画で作り直されても解除のままになる", async () => {
      const first = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await importScripts();
      clickWithMouse(toggleOf(first.player));
      document.body.innerHTML = "";

      const recreated = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await flushRescan();

      expect(recreated.player.style.filter).toBe("");
      expect(toggleStates()).toEqual(["shown"]);
    });
  });

  describe("再生部品の内側にサムネイルの overlay がある再生前の動画", () => {
    it("overlay の背景画像にはぼかしを付けず、再生部品だけがぼかされる", async () => {
      const video = addPlayerWithOverlay();

      await importScripts();

      expect(video.player.style.filter).toBe(BLURRED);
      expect(video.bgDiv.style.filter).toBe("");
    });

    it("切替ボタンは再生部品の親側に1つだけで、再生部品の内側には付かない", async () => {
      const video = addPlayerWithOverlay();

      await importScripts();

      expect(toggles()).toHaveLength(1);
      expect(toggleOf(video.player).parentElement).toBe(video.placement);
      expect(video.player.querySelector(TOGGLE)).toBeNull();
      expect(video.placement.style.position).toBe("absolute");
    });

    it.each([
      ["posterがある", VIDEO_POSTER],
      ["posterが無い", null],
    ])(
      "解除してから再生が始まって overlay が消えても解除のままで切替ボタンは1つ（%s）",
      async (_label, poster) => {
        const video = addPlayerWithOverlay(poster);
        await importScripts();
        clickWithMouse(toggleOf(video.player));
        expect(video.player.style.filter).toBe("");
        expect(video.bgDiv.style.filter).toBe("");

        video.startPlaying();
        await flushRescan();

        expect(video.player.style.filter).toBe("");
        expect(toggles()).toHaveLength(1);
        expect(toggleStates()).toEqual(["shown"]);
      },
    );

    it("再生前の動画に切替ボタンで再びぼかしをかけられる", async () => {
      const video = addPlayerWithOverlay();
      await importScripts();
      const button = toggleOf(video.player);
      clickWithMouse(button);

      clickWithMouse(button);

      expect(video.player.style.filter).toBe(BLURRED);
      expect(video.bgDiv.style.filter).toBe("");
      expect(toggleStates()).toEqual(["blurred"]);
    });

    it("再生部品の外にある従来のサムネイルは変わらずぼかされ、切替ボタンは1つだけ", async () => {
      const video = addVideo();

      await importScripts();

      expect(video.bgDiv.style.filter).toBe(BLURRED);
      expect(toggles()).toHaveLength(1);
      expect(toggleOf(video.bgDiv)).toBeTruthy();
    });
  });

  describe("ぼかされた再生部品を長押しして離しても何も起きない", () => {
    it.each(LONG_PRESSES)(
      "写真の枠に包まれた再生部品（%s）",
      async (_label, longPress) => {
        const { player, video } = addPlayerIn("tweetPhoto", VIDEO_POSTER);
        await importScripts();
        const reachedPage = watchEvents(document, ["click"]);

        longPress(video);

        expect(player.style.filter).toBe(BLURRED);
        expect(popupRequests()).toHaveLength(0);
        expect(reachedPage).not.toHaveBeenCalled();
      },
    );

    it.each(LONG_PRESSES)(
      "投稿の枠にも写真にも包まれていない再生部品（%s）",
      async (_label, longPress) => {
        const { player, video } = addStandalonePlayer();
        await importScripts();
        const reachedPage = watchEvents(document, ["click"]);

        longPress(video);

        expect(player.style.filter).toBe(BLURRED);
        expect(reachedPage).not.toHaveBeenCalled();
      },
    );

    it("再生部品の右クリックメニューや画像のドラッグはぼかしの処理では打ち消さない", async () => {
      const { video } = addStandalonePlayer();
      await importScripts();
      const reachedPage = watchEvents(document, ["contextmenu", "dragstart"]);

      const menu = fire(video, "contextmenu", 2);
      const drag = fire(video, "dragstart");

      expect(menu.defaultPrevented).toBe(false);
      expect(drag.defaultPrevented).toBe(false);
      expect(reachedPage).toHaveBeenCalledTimes(2);
    });

    it.each(LONG_PRESSES)(
      "解除した再生部品は長押しして離しても打ち消されない（%s）",
      async (_label, longPress) => {
        const { player, video } = addStandalonePlayer();
        await importScripts();
        clickWithMouse(toggleOf(player));
        const reachedPage = watchEvents(document, ["click"]);

        longPress(video);

        expect(reachedPage).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe("再生部品の切替ボタンは写真やリンクを開かず再生も切り替えない", () => {
    it("ボタンを押しても動画の再生状態は変わらず、ポップアップや遷移も起きない", async () => {
      const { player, video } = addPlayerIn("tweetPhoto", VIDEO_POSTER);
      await importScripts();
      const reachedPage = watchEvents(document, ["click"]);

      const click = clickWithMouse(toggleOf(player));

      expect(video.play).not.toHaveBeenCalled();
      expect(video.pause).not.toHaveBeenCalled();
      expect(popupRequests()).toHaveLength(0);
      expect(click.defaultPrevented).toBe(true);
      expect(reachedPage).not.toHaveBeenCalled();
      expect(player.style.filter).toBe("");
    });
  });
});
