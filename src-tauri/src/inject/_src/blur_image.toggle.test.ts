// 各メディア左上のぼかし切替ボタンと、長押しがぼかしを切り替えないことを検証する。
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

function setConfig(config: Partial<MultiColumnXConfig> = {}): void {
  window.__multiColumnXConfig = {
    blurImageEnabled: true,
    blurImageAmount: "10px",
    imagePopupEnabled: true,
    videoPopupEnabled: true,
    ...config,
  } as MultiColumnXConfig;
}

function createBlurWrapper(name = "photo"): {
  wrapper: HTMLElement;
  bgDiv: HTMLElement;
} {
  const wrapper = document.createElement("div");
  const bgDiv = document.createElement("div");
  bgDiv.style.backgroundImage = `url(https://example.com/${name}.jpg)`;
  wrapper.append(bgDiv, document.createElement("img"));
  return { wrapper, bgDiv };
}

function addArticle(content: HTMLElement): void {
  const article = document.createElement("article");
  const permalink = document.createElement("a");
  permalink.setAttribute("href", "/user/status/1");
  permalink.appendChild(document.createElement("time"));
  article.append(permalink, content);
  document.body.appendChild(article);
}

function addPhoto(name = "photo") {
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "/user/status/1/photo/1");
  const photoRoot = document.createElement("div");
  photoRoot.dataset.testid = "tweetPhoto";
  const { wrapper, bgDiv } = createBlurWrapper(name);
  photoRoot.appendChild(wrapper);
  anchor.appendChild(photoRoot);
  addArticle(anchor);
  const img = wrapper.querySelector("img") as HTMLImageElement;
  return { anchor, photoRoot, wrapper, bgDiv, img };
}

function addRootWithTwoPhotos() {
  const root = document.createElement("div");
  root.dataset.testid = "card.wrapper";
  const first = createBlurWrapper("first");
  const second = createBlurWrapper("second");
  root.append(first.wrapper, second.wrapper);
  addArticle(root);
  return { root, first, second };
}

function addVideoIn(containerTestId: string) {
  const container = document.createElement("div");
  container.dataset.testid = containerTestId;
  const interstitial = document.createElement("div");
  interstitial.dataset.testid = "previewInterstitial";
  const { wrapper, bgDiv } = createBlurWrapper("video");
  const playButton = document.createElement("button");
  playButton.dataset.testid = "playButton";
  interstitial.append(wrapper, playButton);
  container.appendChild(interstitial);
  addArticle(container);
  return { wrapper, bgDiv, playButton };
}

function toggles(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(TOGGLE));
}

function toggleOf(bgDiv: HTMLElement): HTMLButtonElement {
  const button = bgDiv.parentElement?.querySelector<HTMLButtonElement>(
    `:scope > ${TOGGLE}`,
  );
  if (!button) throw new Error("切替ボタンがありません");
  return button;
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

async function importScripts(options: { lang?: string } = {}): Promise<void> {
  removeTrackedListeners = trackListeners();
  vi.resetModules();
  if (options.lang !== undefined) {
    window.__mcxLang = options.lang;
    await import("./i18n");
  }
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

function fireTouch(target: EventTarget, type: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: [{ clientX: 0, clientY: 0 }],
  });
  target.dispatchEvent(event);
  return event;
}

function fireKey(target: EventTarget, type: string, key: string): Event {
  const event = new KeyboardEvent(type, {
    key,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

/** 利用者がマウスで押すときのイベント列。 */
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

describe("inject/blur_image のぼかし切替ボタン", () => {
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

  describe("ぼかしが有効なカラムでは各メディアに切替ボタンが1つ表示される", () => {
    it("画像に切替ボタンが1つ表示される", async () => {
      const { wrapper, bgDiv } = addPhoto();

      await importScripts();

      expect(toggles()).toHaveLength(1);
      expect(toggleOf(bgDiv).parentElement).toBe(wrapper);
    });

    it("切替ボタンはX公式のセンシティブ表示の非表示ボタンと重ならないよう左上に置く", async () => {
      addPhoto();

      await importScripts();

      const css = document.getElementById(STYLE_ID)?.textContent ?? "";
      expect(css).toMatch(/top: 4px; left: 4px;/);
      expect(css).toMatch(/top: 0; left: 0;/);
      expect(css).not.toMatch(/right:/);
    });

    it("複数の画像にはそれぞれ切替ボタンが1つ表示される", async () => {
      const photos = ["a", "b", "c", "d"].map((name) => addPhoto(name));

      await importScripts();

      expect(toggles()).toHaveLength(4);
      for (const { bgDiv } of photos) expect(toggleOf(bgDiv)).toBeTruthy();
    });

    it.each(["tweetPhoto", "card.wrapper"])(
      "%s の内側の previewInterstitial の入れ子でも切替ボタンは1つだけ表示される",
      async (containerTestId) => {
        addVideoIn(containerTestId);

        await importScripts();
        document.body.appendChild(document.createElement("div"));
        await flushRescan();

        expect(toggles()).toHaveLength(1);
      },
    );

    it("後から追加されたメディアにも切替ボタンが表示される", async () => {
      await importScripts();

      const { bgDiv } = addPhoto();
      await flushRescan();

      expect(toggles()).toHaveLength(1);
      expect(toggleOf(bgDiv)).toBeTruthy();
    });

    it("ボタンを置く要素の位置指定が無い場合だけ相対配置にする", async () => {
      const plain = addPhoto("plain");
      const positioned = addPhoto("positioned");
      positioned.wrapper.style.position = "absolute";

      await importScripts();

      expect(plain.wrapper.style.position).toBe("relative");
      expect(positioned.wrapper.style.position).toBe("absolute");
    });
  });

  describe("切替ボタンを押すとぼかしが解除され、もう一度押すとかかる", () => {
    it("押すたびに解除と再適用が切り替わる", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const button = toggleOf(bgDiv);

      clickWithMouse(button);
      expect(bgDiv.style.filter).toBe("");
      expect(button.getAttribute("data-mcx-blur-state")).toBe("shown");

      clickWithMouse(button);
      expect(bgDiv.style.filter).toBe(BLURRED);
      expect(button.getAttribute("data-mcx-blur-state")).toBe("blurred");
    });

    it("ボタンの中の絵を押しても切り替わる", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const icon = toggleOf(bgDiv).querySelector("svg") as SVGSVGElement;

      clickWithMouse(icon);

      expect(bgDiv.style.filter).toBe("");
    });

    it("同じ枠の中の他のメディアは変わらない", async () => {
      const { first, second } = addRootWithTwoPhotos();
      await importScripts();

      clickWithMouse(toggleOf(first.bgDiv));

      expect(first.bgDiv.style.filter).toBe("");
      expect(second.bgDiv.style.filter).toBe(BLURRED);
      expect(toggleOf(second.bgDiv).getAttribute("data-mcx-blur-state")).toBe(
        "blurred",
      );
    });

    it("入れ子の動画の切替ボタンは1回押すと1回だけ切り替わる", async () => {
      const { bgDiv } = addVideoIn("tweetPhoto");
      await importScripts();

      clickWithMouse(toggleOf(bgDiv));

      expect(bgDiv.style.filter).toBe("");
    });
  });

  describe("切替ボタンを押しても他の動作は起きない", () => {
    it("ポップアップは開かず投稿への移動も起きない", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const reachedPage = watchEvents(document, ["click"]);

      const click = clickWithMouse(toggleOf(bgDiv));

      expect(popupRequests()).toHaveLength(0);
      expect(click.defaultPrevented).toBe(true);
      expect(reachedPage).not.toHaveBeenCalled();
    });

    it("動画の上のボタンを押しても再生やポップアップは始まらない", async () => {
      const { bgDiv } = addVideoIn("tweetPhoto");
      await importScripts();
      const reachedPage = watchEvents(document, ["click"]);

      clickWithMouse(toggleOf(bgDiv));

      expect(popupRequests()).toHaveLength(0);
      expect(reachedPage).not.toHaveBeenCalled();
    });

    it("押した操作はメディアの枠にも画面にも渡らない", async () => {
      const { photoRoot, bgDiv } = addPhoto();
      await importScripts();
      const types = ["pointerdown", "mousedown", "touchstart", "dblclick"];
      const reachedRoot = watchEvents(photoRoot, types);
      const reachedPage = watchEvents(document, types);
      const button = toggleOf(bgDiv);

      fire(button, "pointerdown");
      fire(button, "mousedown");
      fireTouch(button, "touchstart");
      fire(button, "dblclick");

      expect(reachedRoot).not.toHaveBeenCalled();
      expect(reachedPage).not.toHaveBeenCalled();
    });

    it("ボタンを長く押しても直後のメディアのクリックは打ち消されない", async () => {
      const { anchor, bgDiv } = addPhoto();
      await importScripts();
      const button = toggleOf(bgDiv);

      fire(button, "pointerdown");
      fire(button, "mousedown");
      vi.advanceTimersByTime(500);
      fire(button, "mouseup");
      fire(button, "click");
      anchor.click();

      expect(popupRequests()).toHaveLength(1);
    });

    it("ボタンの右クリックや長押しではメニューが出ない", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const reachedPage = watchEvents(document, ["contextmenu"]);

      const event = fire(toggleOf(bgDiv), "contextmenu", 2);

      expect(event.defaultPrevented).toBe(true);
      expect(reachedPage).not.toHaveBeenCalled();
    });

    it("離す操作は止めないためメディアで押してボタンの上で離すと長押しは取り消される", async () => {
      const { img, bgDiv } = addPhoto();
      await importScripts();
      const reachedPage = watchEvents(document, [
        "pointerup",
        "mouseup",
        "touchend",
      ]);
      const button = toggleOf(bgDiv);

      fire(img, "pointerdown");
      fire(img, "mousedown");
      fire(button, "pointerup");
      fire(button, "mouseup");
      fireTouch(button, "touchend");

      expect(reachedPage).toHaveBeenCalledTimes(3);
    });

    it("切替ボタンの中クリックでは写真やリンクが開かず、ぼかしも切り替わらない", async () => {
      const { anchor, bgDiv } = addPhoto();
      await importScripts();
      const reachedLink = watchEvents(anchor, ["auxclick"]);
      const reachedPage = watchEvents(document, ["auxclick"]);

      const event = fire(toggleOf(bgDiv), "auxclick", 1);

      expect(event.defaultPrevented).toBe(true);
      expect(reachedLink).not.toHaveBeenCalled();
      expect(reachedPage).not.toHaveBeenCalled();
      expect(popupRequests()).toHaveLength(0);
      expect(bgDiv.style.filter).toBe(BLURRED);
    });

    it("切替ボタンの上で中ボタンを押しても既定の動作は起きない", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();

      const event = fire(toggleOf(bgDiv), "mousedown", 1);

      expect(event.defaultPrevented).toBe(true);
    });

    it("切替ボタンの上で左ボタンを押したときの既定の動作は打ち消さない", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();

      const event = fire(toggleOf(bgDiv), "mousedown", 0);

      expect(event.defaultPrevented).toBe(false);
    });

    it("ボタン以外の中ボタンの操作は変えない", async () => {
      const { img } = addPhoto();
      await importScripts();

      const down = fire(img, "mousedown", 1);
      const click = fire(img, "auxclick", 1);

      expect(down.defaultPrevented).toBe(false);
      expect(click.defaultPrevented).toBe(false);
    });

    it("ボタン以外のクリックは変えない", async () => {
      const { img } = addPhoto();
      await importScripts();

      fire(img, "click");

      expect(popupRequests()).toHaveLength(1);
    });
  });

  describe("解除した状態は画面の再描画後も保たれる", () => {
    it("作り直されたメディアは解除されたままになる", async () => {
      const first = addPhoto();
      await importScripts();
      clickWithMouse(toggleOf(first.bgDiv));
      document.body.innerHTML = "";

      const recreated = addPhoto();
      await flushRescan();

      expect(recreated.bgDiv.style.filter).toBe("");
      expect(
        toggleOf(recreated.bgDiv).getAttribute("data-mcx-blur-state"),
      ).toBe("shown");
    });
  });

  it("同じ画像が別の場所にある場合は状態が揃う", async () => {
    const first = addPhoto("same");
    const second = addPhoto("same");
    await importScripts();

    clickWithMouse(toggleOf(first.bgDiv));

    expect(second.bgDiv.style.filter).toBe("");
    expect(toggleOf(second.bgDiv).getAttribute("data-mcx-blur-state")).toBe(
      "shown",
    );

    clickWithMouse(toggleOf(second.bgDiv));

    expect(first.bgDiv.style.filter).toBe(BLURRED);
    expect(toggleOf(first.bgDiv).getAttribute("data-mcx-blur-state")).toBe(
      "blurred",
    );
  });

  it.each(LONG_PRESSES)(
    "長押しではぼかしが切り替わらない（%s）",
    async (_label, longPress) => {
      const { img, bgDiv } = addPhoto();
      await importScripts();

      longPress(img);

      expect(bgDiv.style.filter).toBe(BLURRED);
      expect(toggleOf(bgDiv).getAttribute("data-mcx-blur-state")).toBe(
        "blurred",
      );
    },
  );

  it.each(LONG_PRESSES)(
    "ぼかしたメディアの上で長く押して離しても何も開かない（%s）",
    async (_label, longPress) => {
      const { img } = addPhoto();
      await importScripts();
      const reachedPage = watchEvents(document, ["click"]);

      longPress(img);

      expect(popupRequests()).toHaveLength(0);
      expect(reachedPage).not.toHaveBeenCalled();
    },
  );

  it.each(LONG_PRESSES)(
    "ぼかしを解除したメディアを長く押して離すと今までどおり開く（%s）",
    async (_label, longPress) => {
      const { img, bgDiv } = addPhoto();
      await importScripts();
      clickWithMouse(toggleOf(bgDiv));

      longPress(img);

      expect(bgDiv.style.filter).toBe("");
      expect(popupRequests()).toHaveLength(1);
    },
  );

  describe("ぼかし対象が無くなった host の切替ボタンは取り除かれる", () => {
    it("ぼかし対象だけが削除されるとボタンが消え、戻ると再び付く", async () => {
      const { wrapper, bgDiv } = addVideoIn("tweetPhoto");
      await importScripts();
      expect(toggles()).toHaveLength(1);

      bgDiv.remove();
      await flushRescan();
      expect(toggles()).toHaveLength(0);

      wrapper.prepend(bgDiv);
      await flushRescan();
      expect(toggles()).toHaveLength(1);
      expect(toggleOf(bgDiv)).toBeTruthy();
    });
  });

  describe("切替ボタンは状態を名前で示しキーボードで操作できる", () => {
    it("ボタン要素で、読み上げの名前とツールチップが状態に合わせて変わる", async () => {
      const { bgDiv } = addPhoto();
      await importScripts({ lang: "ja" });
      const button = toggleOf(bgDiv);
      const face = button.firstElementChild as HTMLElement;
      expect(button.tagName).toBe("BUTTON");
      expect(button.type).toBe("button");
      expect(button.getAttribute("aria-label")).toBe("ぼかしを解除");
      expect(face.getAttribute("title")).toBe("ぼかしを解除");
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
        "true",
      );

      button.click();

      expect(bgDiv.style.filter).toBe("");
      expect(button.getAttribute("aria-label")).toBe("ぼかしをかける");
      expect(face.getAttribute("title")).toBe("ぼかしをかける");
    });

    it("解除中と、ぼかし中では絵が変わる", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const button = toggleOf(bgDiv);
      const blurredIcon = button.querySelector("svg")?.innerHTML;

      button.click();

      expect(button.querySelectorAll("svg")).toHaveLength(1);
      expect(button.querySelector("svg")?.innerHTML).not.toBe(blurredIcon);
    });

    it.each(["Enter", " "])(
      "「%s」キーは画面へ渡さず、ボタン標準の押下は打ち消さない",
      async (key) => {
        const { photoRoot, bgDiv } = addPhoto();
        await importScripts();
        const reachedRoot = watchEvents(photoRoot, ["keydown", "keyup"]);
        const reachedPage = watchEvents(document, ["keydown", "keyup"]);
        const button = toggleOf(bgDiv);

        const down = fireKey(button, "keydown", key);
        const up = fireKey(button, "keyup", key);

        expect(down.defaultPrevented).toBe(false);
        expect(up.defaultPrevented).toBe(false);
        expect(reachedRoot).not.toHaveBeenCalled();
        expect(reachedPage).not.toHaveBeenCalled();
      },
    );

    it("押下以外のキーは今までどおり画面へ渡る", async () => {
      const { bgDiv } = addPhoto();
      await importScripts();
      const reachedPage = watchEvents(document, ["keydown"]);

      fireKey(toggleOf(bgDiv), "keydown", "Tab");

      expect(reachedPage).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ["ja", "ぼかしを解除", "ぼかしをかける"],
    ["en", "Remove blur", "Apply blur"],
  ])(
    "切替ボタンの名前は表示言語に従う（%s）",
    async (lang, showName, hideName) => {
      const { bgDiv } = addPhoto();
      await importScripts({ lang });
      const button = toggleOf(bgDiv);
      expect(button.getAttribute("aria-label")).toBe(showName);

      button.click();

      expect(button.getAttribute("aria-label")).toBe(hideName);
    },
  );

  it("切替ボタンの名前は表示言語の切替にも追従する", async () => {
    const { bgDiv } = addPhoto();
    await importScripts({ lang: "ja" });
    const button = toggleOf(bgDiv);

    window.__mcxI18n?.setLang("en");

    expect(button.getAttribute("aria-label")).toBe("Remove blur");
    expect(button.firstElementChild?.getAttribute("title")).toBe("Remove blur");
  });

  describe("Androidでは切替ボタンの押せる範囲が広くなる", () => {
    it("Android の設定では 44px 四方になる", async () => {
      setConfig({ mediaPopupRequiresMultiColumn: true });
      const { bgDiv } = addPhoto();

      await importScripts();

      const style = getComputedStyle(toggleOf(bgDiv));
      expect(toggleOf(bgDiv).hasAttribute("data-mcx-blur-touch")).toBe(true);
      expect([style.width, style.height]).toEqual(["44px", "44px"]);
    });

    it("デスクトップの設定では見た目と同じ 28px 四方になる", async () => {
      const { bgDiv } = addPhoto();

      await importScripts();

      const style = getComputedStyle(toggleOf(bgDiv));
      expect(toggleOf(bgDiv).hasAttribute("data-mcx-blur-touch")).toBe(false);
      expect([style.width, style.height]).toEqual(["28px", "28px"]);
    });
  });

  it("状態が変わらない再走査ではボタンの中身を作り直さない", async () => {
    const { bgDiv } = addPhoto();
    await importScripts();
    const button = toggleOf(bgDiv);
    const icon = button.querySelector("svg");

    for (let i = 0; i < 2; i++) {
      document.body.appendChild(document.createElement("div"));
      await flushRescan();
    }

    expect(toggles()).toEqual([button]);
    expect(button.querySelector("svg")).toBe(icon);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("拡大表示がOFFでも切替ボタンは使える", async () => {
    setConfig({ mediaPreviewEnabled: false });
    const { bgDiv } = addPhoto();
    await importScripts();
    await import("./media_preview");
    expect(window.__mcxMediaPreview).toBeUndefined();

    clickWithMouse(toggleOf(bgDiv));

    expect(bgDiv.style.filter).toBe("");
  });

  it("ぼかしが無効なカラムには切替ボタンがない", async () => {
    setConfig({ blurImageEnabled: false });
    addPhoto();

    await importScripts();

    expect(toggles()).toHaveLength(0);
    expect(document.getElementById(STYLE_ID)).toBeNull();
  });
});
