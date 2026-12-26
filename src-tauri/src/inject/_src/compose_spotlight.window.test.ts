// @vitest-environment-options { "url": "https://x.com/home" }
//
// 投稿ウィンドウの読み込み中の覆いとフォーカスは読み込み時に始まるため、テストごとに import し直す。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./x_dom";
import "./compose_dom";
import {
  composerOf,
  element,
  legacyComposer,
  mountHome,
  newComposerForm,
  q,
  SCREENS,
  stubShown,
  timeline,
  type Screen,
} from "./compose_test_dom";

const HIDDEN_ATTR = "data-mcx-compose-hidden";
const observers: MutationObserver[] = [];
const focusListeners: EventListenerOrEventListenerObject[] = [];
const NativeMutationObserver = window.MutationObserver;

async function openWindow(mode: "window" | "column" = "window"): Promise<void> {
  window.__mcxComposeMode = mode;
  vi.resetModules();
  await import("./compose_spotlight");
}

/** 要素とその祖先のどれも隠されておらず、覆われてもいないか */
function isShownToUser(el: Element): boolean {
  return (
    el.closest(`[${HIDDEN_ATTR}]`) === null &&
    getComputedStyle(el).visibility !== "hidden"
  );
}

// 投稿欄がまだ描画されていない X の画面
function mountLoading(): void {
  document.body.innerHTML =
    '<div id="react-root"><header>menu</header><main></main></div><div id="tv-popup-toolbar">bar</div>';
}

// 投稿欄のある画面を後から描画する（下部バーは残る）
function renderHome(screen: Screen): void {
  q("#react-root").remove();
  q("#tv-popup-toolbar").remove();
  mountHome(screen);
  q<HTMLElement>(
    'main textarea, main [data-testid="tweetTextarea_0"]',
  ).setAttribute("contenteditable", "true");
}

function field(): Element {
  return q('main textarea, main [data-testid="tweetTextarea_0"]');
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  stubShown();
  vi.stubGlobal(
    "MutationObserver",
    class extends NativeMutationObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        observers.push(this);
      }
    },
  );
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type, listener, options) => {
      if (type === "focus") focusListeners.push(listener);
      add(type, listener, options);
    },
  );
});

afterEach(() => {
  observers.splice(0).forEach((observer) => observer.disconnect());
  focusListeners
    .splice(0)
    .forEach((listener) => window.removeEventListener("focus", listener));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.getElementById("mcx-compose-spotlight")?.remove();
  document.documentElement.removeAttribute("data-mcx-compose-loading");
  (document.activeElement as HTMLElement | null)?.blur();
  history.pushState(null, "", "/home");
});

describe("読み込み中の表示", () => {
  it("投稿欄が見つかるまでは背景と下部バーだけが表示される（9 秒時点）", async () => {
    mountLoading();
    await openWindow();

    await vi.advanceTimersByTimeAsync(9000);

    expect(isShownToUser(q("#react-root header"))).toBe(false);
    expect(isShownToUser(q("#tv-popup-toolbar"))).toBe(true);
  });

  it("10 秒たっても投稿欄が見つからないとき X の画面がそのまま表示される", async () => {
    mountLoading();
    await openWindow();

    await vi.advanceTimersByTimeAsync(10000);

    expect(isShownToUser(q("#react-root header"))).toBe(true);
  });

  it.each(SCREENS)(
    "10 秒を過ぎてから投稿欄が見つかると投稿欄だけの表示になる（%s）",
    async (screen) => {
      mountLoading();
      await openWindow();
      await vi.advanceTimersByTimeAsync(11000);

      renderHome(screen);
      await vi.advanceTimersByTimeAsync(300);

      expect(isShownToUser(composerOf(screen))).toBe(true);
      expect(isShownToUser(timeline(screen))).toBe(false);
    },
  );

  it.each(SCREENS)(
    "10 秒より前に投稿欄が見つかるとすぐに投稿欄だけの表示になる（%s）",
    async (screen) => {
      mountLoading();
      await openWindow();

      renderHome(screen);
      await vi.advanceTimersByTimeAsync(300);

      expect(isShownToUser(composerOf(screen))).toBe(true);
      expect(isShownToUser(timeline(screen))).toBe(false);
    },
  );

  it("投稿欄以外のページを開いたときは覆わない", async () => {
    history.pushState(null, "", "/user/status/1");
    mountLoading();

    await openWindow();

    expect(isShownToUser(q("#react-root header"))).toBe(true);
  });

  async function openBeforeBody(path: string): Promise<void> {
    history.pushState(null, "", path);
    mountLoading();
    const body = vi.spyOn(document, "body", "get");
    body.mockReturnValue(null as unknown as HTMLElement);
    await openWindow();
    body.mockRestore();
  }

  it("投稿欄のページは本文が描かれる前から覆う", async () => {
    await openBeforeBody("/home");

    expect(isShownToUser(q("#react-root header"))).toBe(false);
  });

  it("投稿欄以外のページは本文が描かれる前も覆わない", async () => {
    await openBeforeBody("/user/status/1");

    expect(isShownToUser(q("#react-root header"))).toBe(true);
  });

  it("投稿カラムは読み込み中も覆わない", async () => {
    mountLoading();

    await openWindow("column");

    expect(isShownToUser(q("#react-root header"))).toBe(true);
  });
});

describe.each(SCREENS)("投稿欄へのフォーカス（%s）", (screen) => {
  it("投稿ウィンドウを表示すると投稿欄に入力できる状態になる", async () => {
    mountLoading();
    await openWindow();

    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);

    expect(document.activeElement).toBe(field());
  });

  it("ウィンドウに戻ると投稿欄に入力できる状態になる", async () => {
    mountLoading();
    await openWindow();
    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);
    (field() as HTMLElement).blur();

    window.dispatchEvent(new FocusEvent("focus"));

    expect(document.activeElement).toBe(field());
  });

  it("付属の画面が開いている間は投稿欄にフォーカスを移さない（絵文字の検索欄にフォーカスがあるとき）", async () => {
    mountLoading();
    document.body.appendChild(
      element('<div role="dialog"><input class="search"></div>'),
    );
    q(".search").focus();
    await openWindow();

    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);
    window.dispatchEvent(new FocusEvent("focus"));

    expect(document.activeElement).toBe(q(".search"));
  });

  it("下部バーを操作している間は投稿欄にフォーカスを移さない", async () => {
    mountLoading();
    await openWindow();
    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);
    const button = element("<button></button>");
    q("#tv-popup-toolbar").appendChild(button);
    button.focus();

    window.dispatchEvent(new FocusEvent("focus"));

    expect(document.activeElement).toBe(button);
  });

  it("付属の画面が開いている間はどこにもフォーカスが無くても投稿欄へ移さない", async () => {
    mountLoading();
    document.body.appendChild(element('<div role="dialog"></div>'));
    await openWindow();

    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);

    expect(document.activeElement).toBe(document.body);
  });
});

describe.each(SCREENS)("投稿欄以外のページ（%s）", (screen) => {
  async function moveTo(path: string): Promise<void> {
    history.pushState(null, "", path);
    // X はページを移ると中身を描き直す
    document.body.appendChild(element("<div></div>"));
    await vi.advanceTimersByTimeAsync(300);
  }

  async function openHome(): Promise<void> {
    mountLoading();
    await openWindow();
    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);
  }

  it("投稿欄以外のページへ移るとそのまま表示される", async () => {
    await openHome();

    await moveTo("/user/status/1");

    expect(document.querySelector(`[${HIDDEN_ATTR}]`)).toBeNull();
    expect(isShownToUser(timeline(screen))).toBe(true);
  });

  it("投稿欄以外のページから投稿欄のページへ戻ると投稿欄だけの表示に戻る", async () => {
    await openHome();
    await moveTo("/user/status/1");

    await moveTo("/home");

    expect(isShownToUser(composerOf(screen))).toBe(true);
    expect(isShownToUser(timeline(screen))).toBe(false);
  });
});

describe.each(SCREENS)("ページとして開く付属の画面（%s）", (screen) => {
  // X は main の中身を描き直してページを移る
  async function moveTo(path: string, markup: string): Promise<void> {
    history.pushState(null, "", path);
    q("main").replaceChildren(element(markup));
    await vi.advanceTimersByTimeAsync(300);
  }

  async function openHome(): Promise<void> {
    mountLoading();
    await openWindow();
    renderHome(screen);
    await vi.advanceTimersByTimeAsync(300);
  }

  const menu = () => q('a[href="/home"]');

  it.each([
    ["GIF の検索", "/i/foundmedia/search"],
    ["予約の日時", "/compose/post/schedule"],
  ])("投稿欄の無い%sのページは全体が表示される", async (_, path) => {
    await openHome();
    expect(isShownToUser(menu())).toBe(false);

    await moveTo(path, '<div><input class="search"></div>');

    expect(document.querySelector(`[${HIDDEN_ATTR}]`)).toBeNull();
    expect(isShownToUser(menu())).toBe(true);
    expect(isShownToUser(q(".search"))).toBe(true);
  });

  it("付属の画面のページを直接開いたときは読み込み中の覆いが残らない", async () => {
    history.pushState(null, "", "/i/foundmedia/search");
    mountLoading();

    await openWindow();

    expect(isShownToUser(q("#react-root header"))).toBe(true);
  });

  it("ホームへ戻ると投稿欄だけの表示に戻る", async () => {
    await openHome();
    await moveTo("/i/foundmedia/search", "<div></div>");

    history.pushState(null, "", "/home");
    q("main").replaceChildren(
      element(
        `<div><div>${screen === "新しい画面" ? newComposerForm() : legacyComposer()}</div><section></section></div>`,
      ),
    );
    await vi.advanceTimersByTimeAsync(300);

    expect(isShownToUser(q("main section"))).toBe(false);
    expect(isShownToUser(menu())).toBe(false);
  });

  it("投稿欄が裏にあるまま開いたときはタイムラインを隠したままにする", async () => {
    await openHome();

    history.pushState(null, "", "/compose/post");
    document.body.appendChild(element('<div role="dialog"></div>'));
    await vi.advanceTimersByTimeAsync(300);

    expect(isShownToUser(timeline(screen))).toBe(false);
  });

  it("付属の画面のページではウィンドウに戻っても投稿欄へフォーカスを移さない", async () => {
    await openHome();
    history.pushState(null, "", "/compose/post");
    (field() as HTMLElement).blur();

    window.dispatchEvent(new FocusEvent("focus"));

    expect(document.activeElement).toBe(document.body);
  });
});

// X が部品を作り直すと隠す印が失われる。描画（rAF）を手動で進めて確かめる。
describe.each(SCREENS)("X が部品を作り直したとき（%s）", (screen) => {
  let frames: FrameRequestCallback[] = [];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
  });

  // MutationObserver のコールバックはマイクロタスクで走る
  const flushMutations = (): Promise<void> => Promise.resolve();

  async function paint(): Promise<void> {
    await flushMutations();
    frames.splice(0).forEach((callback) => callback(performance.now()));
    await flushMutations();
  }

  async function openSpotlight(mode: "window" | "column"): Promise<void> {
    mountLoading();
    await openWindow(mode);
    renderHome(screen);
    await paint();
  }

  // 隠されている部品を、印の無い新しい要素に置き換える
  function recreateTimeline(): void {
    const hidden = timeline(screen).closest(`[${HIDDEN_ATTR}]`)!;
    const fresh = hidden.cloneNode(true) as Element;
    fresh.removeAttribute(HIDDEN_ATTR);
    hidden.replaceWith(fresh);
  }

  // 適用のたびに投稿欄を 1 回だけ探す
  function countApplies() {
    return vi.spyOn(window.__mcxComposeDom!, "inlineTextarea");
  }

  it("投稿欄だけの表示になった後に X が作り直した要素は次の描画の前に隠れる", async () => {
    await openSpotlight("window");
    expect(isShownToUser(timeline(screen))).toBe(false);

    recreateTimeline();
    await paint();

    expect(isShownToUser(timeline(screen))).toBe(false);
  });

  it("続けて変化しても 1 フレームに 1 回だけ適用する", async () => {
    await openSpotlight("window");
    const applies = countApplies();

    recreateTimeline();
    await flushMutations();
    document.body.appendChild(element("<div></div>"));
    await flushMutations();

    expect(frames).toHaveLength(1);
    await paint();
    expect(applies).toHaveBeenCalledTimes(1);
    expect(isShownToUser(timeline(screen))).toBe(false);
  });

  it("自分の変更では適用を繰り返さない", async () => {
    await openSpotlight("window");

    recreateTimeline();
    await paint();

    expect(frames).toHaveLength(0);
  });

  it("描画が止まっていたウィンドウは再開した後も適用を続ける", async () => {
    await openSpotlight("window");
    recreateTimeline();
    await vi.advanceTimersByTimeAsync(60000);
    await paint();

    recreateTimeline();
    await paint();

    expect(isShownToUser(timeline(screen))).toBe(false);
  });

  it("投稿カラムは従来の間隔のまま適用する", async () => {
    await openSpotlight("column");

    recreateTimeline();
    await paint();

    expect(frames).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(249);
    expect(isShownToUser(timeline(screen))).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(isShownToUser(timeline(screen))).toBe(false);
  });
});
