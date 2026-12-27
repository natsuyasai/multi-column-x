import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./i18n";

const originalPushState = history.pushState;
const originalReplaceState = history.replaceState;

function openMenu(): void {
  const el = document.createElement("div");
  el.dataset.testid = "videoComponent";
  el.appendChild(document.createElement("video"));
  document.body.appendChild(el);
  el.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 100,
      clientY: 100,
    }),
  );
}

/** import のたびに登録される document / window のリスナーを記録し、テスト後に外す。 */
const registered: Array<() => void> = [];
function trackListeners(target: EventTarget): void {
  const original = target.addEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation(
    (type: string, fn: unknown, opts?: unknown) => {
      original(type, fn as EventListener, opts as AddEventListenerOptions);
      registered.push(() =>
        target.removeEventListener(type, fn as EventListener, opts as boolean),
      );
    },
  );
}

function getMenu(): HTMLElement | null {
  return document.querySelector("#tv-video-long-press-menu");
}

describe("inject/video_long_press_menu のページ移動でメニューを閉じる", () => {
  beforeEach(async () => {
    document.body.innerHTML = "";
    window.__mcxVideoDownloadBridge = { postMessage: vi.fn() };
    history.pushState = originalPushState;
    history.replaceState = originalReplaceState;
    history.replaceState(null, "", "/start");
    trackListeners(document);
    trackListeners(window);
    vi.resetModules();
    await import("./video_long_press_menu");
  });

  afterEach(() => {
    registered.splice(0).forEach((remove) => remove());
    vi.restoreAllMocks();
    delete window.__mcxVideoDownloadBridge;
    getMenu()?.remove();
    history.pushState = originalPushState;
    history.replaceState = originalReplaceState;
  });

  it("履歴の移動（popstate）でメニューが閉じる", () => {
    openMenu();
    expect(getMenu()).not.toBeNull();

    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(getMenu()).toBeNull();
  });

  it("pushStateでURLが変わるとメニューが閉じる", () => {
    openMenu();

    history.pushState(null, "", "/next");

    expect(getMenu()).toBeNull();
  });

  it("replaceStateでURLが変わるとメニューが閉じる", () => {
    openMenu();

    history.replaceState(null, "", "/replaced");

    expect(getMenu()).toBeNull();
  });

  it("URLが変わらないreplaceStateではメニューは表示されたまま", () => {
    openMenu();

    history.replaceState({ a: 1 }, "", location.href);

    expect(getMenu()).not.toBeNull();
  });

  it("pagehideでメニューが閉じる", () => {
    openMenu();

    window.dispatchEvent(new Event("pagehide"));

    expect(getMenu()).toBeNull();
  });

  it("ページが非表示（visibilitychangeでhidden）になるとメニューが閉じる", () => {
    openMenu();
    const spy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");

    document.dispatchEvent(new Event("visibilitychange"));

    expect(getMenu()).toBeNull();
    spy.mockRestore();
  });

  it("自動更新が表示状態を偽装している間はメニューは閉じない", () => {
    openMenu();
    const spy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    window.__mcxFakingVisibility = true;

    document.dispatchEvent(new Event("visibilitychange"));

    window.__mcxFakingVisibility = false;
    expect(getMenu()).not.toBeNull();
    spy.mockRestore();
  });

  it("ページが表示状態のvisibilitychangeではメニューは閉じない", () => {
    openMenu();
    const spy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");

    document.dispatchEvent(new Event("visibilitychange"));

    expect(getMenu()).not.toBeNull();
    spy.mockRestore();
  });

  it("ページのどこかをクリックするとメニューが閉じる", () => {
    openMenu();

    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(getMenu()).toBeNull();
  });

  it("メニューが無いときの履歴操作は何も起きない", () => {
    expect(() => {
      history.pushState(null, "", "/none");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }).not.toThrow();
    expect(getMenu()).toBeNull();
  });

  it("別スクリプトが先に包んだpushStateとも共存し元の関数は1回だけ呼ばれる", async () => {
    const original = vi.fn((...args: Parameters<History["pushState"]>) =>
      originalPushState.apply(history, args),
    );
    const other = vi.fn();
    history.pushState = function (
      this: History,
      ...args: Parameters<History["pushState"]>
    ) {
      other();
      return original.apply(this, args);
    };
    registered.splice(0).forEach((remove) => remove());
    vi.resetModules();
    await import("./video_long_press_menu");
    openMenu();

    history.pushState(null, "", "/coexist");

    expect(original).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
    expect(getMenu()).toBeNull();
  });
  it("元の履歴関数へthis・引数・戻り値をそのまま渡す", () => {
    const seen: { self: unknown; args: unknown[] } = { self: null, args: [] };
    const sentinel = Symbol("result");
    registered.splice(0).forEach((remove) => remove());
    history.pushState = function (this: History, ...args: unknown[]) {
      seen.self = this;
      seen.args = args;
      return sentinel;
    } as unknown as typeof history.pushState;
    return import("./video_long_press_menu?passthrough").then(() => {
      const result = (history.pushState as (...a: unknown[]) => unknown)(
        { k: 1 },
        "",
        "/pass",
      );

      expect(result).toBe(sentinel);
      expect(seen.self).toBe(history);
      expect(seen.args).toEqual([{ k: 1 }, "", "/pass"]);
    });
  });
});
