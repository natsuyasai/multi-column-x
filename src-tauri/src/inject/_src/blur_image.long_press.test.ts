// 画像ぼかしの長押し操作と、その後に続く click の干渉を検証する。
// click は image_popup.ts（document の capture）も受け取るため、両方の IIFE を実際に
// import して、ポップアップ要求（open_popup_window の invoke）の有無で判定する。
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

function setConfig(config: Partial<MultiColumnXConfig> = {}): void {
  window.__multiColumnXConfig = {
    blurImageEnabled: true,
    blurImageAmount: "10px",
    imagePopupEnabled: true,
    videoPopupEnabled: true,
    ...config,
  } as MultiColumnXConfig;
}

function createBlurWrapper(): { wrapper: HTMLElement; bgDiv: HTMLElement } {
  const wrapper = document.createElement("div");
  const bgDiv = document.createElement("div");
  bgDiv.style.backgroundImage = "url(https://example.com/photo.jpg)";
  wrapper.append(bgDiv, document.createElement("img"));
  return { wrapper, bgDiv };
}

function addPhoto() {
  const article = document.createElement("article");
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "/user/status/1/photo/1");
  const photoRoot = document.createElement("div");
  photoRoot.dataset.testid = "tweetPhoto";
  const { wrapper, bgDiv } = createBlurWrapper();
  photoRoot.appendChild(wrapper);
  anchor.appendChild(photoRoot);
  article.appendChild(anchor);
  document.body.appendChild(article);
  const img = wrapper.querySelector("img") as HTMLImageElement;
  return { article, anchor, photoRoot, bgDiv, img };
}

function createInterstitial() {
  const interstitial = document.createElement("div");
  interstitial.dataset.testid = "previewInterstitial";
  const { wrapper, bgDiv } = createBlurWrapper();
  const playButton = document.createElement("button");
  playButton.dataset.testid = "playButton";
  interstitial.append(wrapper, playButton);
  return { interstitial, bgDiv, playButton };
}

function addArticle(content: HTMLElement): void {
  const article = document.createElement("article");
  const permalink = document.createElement("a");
  permalink.setAttribute("href", "/user/status/1");
  permalink.appendChild(document.createElement("time"));
  article.append(permalink, content);
  document.body.appendChild(article);
}

function addVideoIn(containerTestId: string) {
  const container = document.createElement("div");
  container.dataset.testid = containerTestId;
  const video = createInterstitial();
  container.appendChild(video.interstitial);
  addArticle(container);
  return video;
}

function addVideo() {
  return addVideoIn("tweetPhoto");
}

function addCardVideo() {
  return addVideoIn("card.wrapper");
}

function addStandaloneVideo() {
  const video = createInterstitial();
  addArticle(video.interstitial);
  return video;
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

function pressMouse(target: Element, button = 0): void {
  fire(target, "pointerdown", button);
  fire(target, "mousedown", button);
}

function releaseMouse(target: Element, button = 0): void {
  fire(target, "mouseup", button);
}

function shortClick(target: Element): void {
  pressMouse(target);
  releaseMouse(target);
  fire(target, "click");
}

function longPressAndRelease(target: Element): void {
  pressMouse(target);
  vi.advanceTimersByTime(LONG_PRESS_MS);
  releaseMouse(target);
  fire(target, "click");
}

function pressTouch(target: Element): void {
  fire(target, "pointerdown");
  fireTouch(target, "touchstart");
}

function longPressTouchAndRelease(target: Element): void {
  pressTouch(target);
  vi.advanceTimersByTime(LONG_PRESS_MS);
  fireTouch(target, "touchend");
  fire(target, "click");
}

function tap(target: Element): MouseEvent {
  pressTouch(target);
  fireTouch(target, "touchend");
  return fire(target, "click");
}

// X 本体の click ハンドラ（画面遷移）の代わり。
function watchClicksReachingPage(): ReturnType<typeof vi.fn> {
  const handler = vi.fn();
  document.addEventListener("click", handler);
  return handler;
}

function popupRequests(): unknown[] {
  return invokeMock.mock.calls.filter(([cmd]) => cmd === "open_popup_window");
}

describe("inject/blur_image の長押しとクリック", () => {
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
    delete window.__multiColumnXConfig;
  });

  it("左ボタンの長押しで解除して離してもポップアップが開かない", async () => {
    const { img, bgDiv } = addPhoto();
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    longPressAndRelease(img);

    expect(bgDiv.style.filter).toBe("");
    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("解除済みの画像を長押しして再ぼかしして離してもポップアップが開かない", async () => {
    const { img, bgDiv } = addPhoto();
    await importScripts();
    longPressAndRelease(img);
    expect(bgDiv.style.filter).toBe("");
    vi.advanceTimersByTime(1000);
    invokeMock.mockClear();

    longPressAndRelease(img);

    expect(bgDiv.style.filter).toBe(BLURRED);
    expect(popupRequests()).toHaveLength(0);
  });

  it("短いクリックではこれまで通りポップアップが開く", async () => {
    const { img, bgDiv } = addPhoto();
    await importScripts();

    shortClick(img);

    expect(popupRequests()).toHaveLength(1);
    expect(bgDiv.style.filter).toBe(BLURRED);
  });

  it("長押し解除の次のクリックはこれまで通り効く", async () => {
    const { img } = addPhoto();
    await importScripts();
    longPressAndRelease(img);
    invokeMock.mockClear();

    shortClick(img);

    expect(popupRequests()).toHaveLength(1);
  });

  it("画像の外でボタンを離してもその操作では画面遷移せず次のクリックは効く", async () => {
    const { article, img } = addPhoto();
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    pressMouse(img);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    releaseMouse(article);
    const outsideClick = fire(article, "click");

    expect(outsideClick.defaultPrevented).toBe(true);
    expect(reachedPage).not.toHaveBeenCalled();
    expect(popupRequests()).toHaveLength(0);

    shortClick(elsewhere);

    expect(reachedPage).toHaveBeenCalledTimes(1);
  });

  it("ボタンを離してクリックが発生しないまま時間が経つと打ち消しは残らない", async () => {
    const { anchor, img } = addPhoto();
    await importScripts();
    pressMouse(img);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    releaseMouse(img);

    vi.advanceTimersByTime(500);
    anchor.click();

    expect(popupRequests()).toHaveLength(1);
  });

  it("打ち消すのは長押しに伴うクリック1回だけで直後のプログラムクリックは処理される", async () => {
    const { anchor, img } = addPhoto();
    await importScripts();
    longPressAndRelease(img);

    anchor.click();

    expect(popupRequests()).toHaveLength(1);
  });

  it("長押し中に無関係な要素がクリックされても処理され離してもポップアップは開かない", async () => {
    const { img } = addPhoto();
    const unrelated = document.createElement("button");
    document.body.appendChild(unrelated);
    await importScripts();
    const reachedPage = watchClicksReachingPage();
    pressMouse(img);
    vi.advanceTimersByTime(LONG_PRESS_MS);

    unrelated.click();

    expect(reachedPage).toHaveBeenCalledTimes(1);

    releaseMouse(img);
    fire(img, "click");

    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).toHaveBeenCalledTimes(1);
  });

  it("動画の再生ボタンの上を長押しして離しても再生やポップアップが始まらない", async () => {
    const { playButton } = addVideo();
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    longPressAndRelease(playButton);

    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("投稿の動画をマウスで長押しするとぼかしが解除される", async () => {
    const { playButton, bgDiv } = addVideo();
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    longPressAndRelease(playButton);

    expect(bgDiv.style.filter).toBe("");
    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("ぼかしを解除した動画をもう一度長押しすると再びぼかされる", async () => {
    const { playButton, bgDiv } = addVideo();
    await importScripts();
    const reachedPage = watchClicksReachingPage();
    longPressAndRelease(playButton);
    expect(bgDiv.style.filter).toBe("");
    vi.advanceTimersByTime(1000);

    longPressAndRelease(playButton);

    expect(bgDiv.style.filter).toBe(BLURRED);
    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("投稿の動画をタッチで長押しするたびにぼかしが1回ずつ切り替わる", async () => {
    const { playButton, bgDiv } = addVideo();
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    longPressTouchAndRelease(playButton);
    expect(bgDiv.style.filter).toBe("");
    vi.advanceTimersByTime(1000);
    longPressTouchAndRelease(playButton);

    expect(bgDiv.style.filter).toBe(BLURRED);
    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("リンクカード内の動画を長押しするたびにぼかしが1回ずつ切り替わる", async () => {
    const { playButton, bgDiv } = addCardVideo();
    await importScripts();
    const reachedPage = watchClicksReachingPage();

    longPressAndRelease(playButton);
    expect(bgDiv.style.filter).toBe("");
    vi.advanceTimersByTime(1000);
    longPressAndRelease(playButton);

    expect(bgDiv.style.filter).toBe(BLURRED);
    expect(popupRequests()).toHaveLength(0);
    expect(reachedPage).not.toHaveBeenCalled();
  });

  it("投稿の枠に包まれていない動画も長押しでぼかしが切り替わる", async () => {
    const { playButton, bgDiv } = addStandaloneVideo();
    await importScripts();

    longPressAndRelease(playButton);

    expect(bgDiv.style.filter).toBe("");
  });

  it("タッチの長押しで解除して指を離してもポップアップが開かない", async () => {
    const { img, bgDiv } = addPhoto();
    await importScripts();

    pressTouch(img);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireTouch(img, "touchend");
    fire(img, "click");

    expect(bgDiv.style.filter).toBe("");
    expect(popupRequests()).toHaveLength(0);
  });

  it("ポップアップ無効時はタッチの長押し後にクリックが発生しなくても次のタップは打ち消されない", async () => {
    setConfig({ imagePopupEnabled: false });
    const { anchor, img, bgDiv } = addPhoto();
    await importScripts();
    const preventedAtLink: boolean[] = [];
    anchor.addEventListener("click", (e) => {
      preventedAtLink.push(e.defaultPrevented);
      e.preventDefault(); // jsdom は画面遷移を実装していない
    });
    pressTouch(img);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireTouch(img, "touchend");
    expect(bgDiv.style.filter).toBe("");

    tap(img);

    expect(preventedAtLink).toEqual([false]);
  });

  it("右クリックではぼかしの状態が変わらない", async () => {
    const { img, bgDiv } = addPhoto();
    await importScripts();

    pressMouse(img, 2);
    fire(img, "contextmenu", 2);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    releaseMouse(img, 2);

    expect(bgDiv.style.filter).toBe(BLURRED);
  });
});
