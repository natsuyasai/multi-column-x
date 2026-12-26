// popup_toolbar_space.ts は IIFE のため、import 時に window.__mcxReserveToolbarSpace が公開される。
// jsdom はレイアウトを持たないため、位置はインラインスタイルや <style> で与え、
// 結果は computed の指定値で確認する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// 解除関数の呼び忘れや解除漏れがあっても、後続のテストへ監視が残らないようにする。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const TOOLBAR_HEIGHT = 40;

let release: (() => void) | undefined;

function addElement(
  cssText: string,
  parent: Element = document.body,
): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = cssText;
  parent.appendChild(el);
  return el;
}

function addStyleSheet(css: string): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
  return style;
}

function showToolbar({ addEndSpace = true } = {}): HTMLElement {
  const toolbar = addElement("position: fixed; bottom: 0; height: 40px");
  release = window.__mcxReserveToolbarSpace?.(
    toolbar,
    TOOLBAR_HEIGHT,
    addEndSpace,
  );
  return toolbar;
}

/** jsdom はレイアウトを持たないため、領域の下端の位置はスタブで与える。 */
function addScrollArea(
  bottom: number,
  overflowY = "auto",
): { area: HTMLElement; sticky: HTMLElement } {
  const area = addElement(`overflow-y: ${overflowY}`);
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue({
    bottom,
  } as DOMRect);
  const sticky = addElement("position: sticky; bottom: 0", area);
  return { area, sticky };
}

/** MutationObserver の通知と requestAnimationFrame の処理が終わるまで待つ。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }
}

describe("inject/popup_toolbar_space のバー分の領域確保", () => {
  beforeEach(async () => {
    vi.resetModules();
    await import("./popup_toolbar_space");
  });

  afterEach(() => {
    release?.();
    release = undefined;
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    delete window.__mcxReserveToolbarSpace;
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("画面全体を覆う固定要素はバーの上端までに収まる", async () => {
    const el = addElement("position: fixed; top: 0; bottom: 0");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
    expect(getComputedStyle(el).maxHeight).toBe("calc(100% - 40px)");
  });

  it("下端に固定された要素はバーの上に持ち上がる", async () => {
    const el = addElement("position: fixed; bottom: 0");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("高さに上限がある下端固定要素は大きくならない", async () => {
    const el = addElement("position: fixed; bottom: 0; max-height: 300px");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
    expect(getComputedStyle(el).maxHeight).toBe("300px");
  });

  it("下端に貼り付くsticky要素はバーの上に持ち上がる", async () => {
    const el = addElement("position: sticky; bottom: 0");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("下部バーに届かない内側のスクロール領域のとき、下端に貼り付く部品の位置は変わらない", async () => {
    const { sticky } = addScrollArea(202);

    showToolbar();
    await settle();

    expect(getComputedStyle(sticky).bottom).toBe("0px");
  });

  it("内側のスクロール領域が下部バーの裏まで続くとき、下端に貼り付く部品はバーの上に持ち上がる", async () => {
    const { sticky } = addScrollArea(window.innerHeight);

    showToolbar();
    await settle();

    expect(getComputedStyle(sticky).bottom).toBe("40px");
  });

  it("内側のスクロール領域の下端が下部バーの上端と同じとき、下端に貼り付く部品の位置は変わらない", async () => {
    const { sticky } = addScrollArea(window.innerHeight - TOOLBAR_HEIGHT);

    showToolbar();
    await settle();

    expect(getComputedStyle(sticky).bottom).toBe("0px");
  });

  it("内側のスクロール領域の下端が下部バーの上端を端数だけ超えるとき、下端に貼り付く部品の位置は変わらない", async () => {
    const { sticky } = addScrollArea(window.innerHeight - TOOLBAR_HEIGHT + 0.8);

    showToolbar();
    await settle();

    expect(getComputedStyle(sticky).bottom).toBe("0px");
  });

  it.each(["scroll", "hidden"])(
    "下部バーに届かない内側の領域の overflow-y が %s でも、下端に貼り付く部品の位置は変わらない",
    async (overflowY) => {
      const { sticky } = addScrollArea(202, overflowY);

      showToolbar();
      await settle();

      expect(getComputedStyle(sticky).bottom).toBe("0px");
    },
  );

  it("body が overflow: hidden でも、画面の下端に貼り付く部品はバーの上に持ち上がる", async () => {
    document.body.style.overflowY = "hidden";
    const el = addElement("position: sticky; bottom: 0");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
    document.body.removeAttribute("style");
  });

  it("overflow-y: clip の内側の要素はスクロール領域とみなさず、下端に貼り付く部品はバーの上に持ち上がる", async () => {
    const { sticky } = addScrollArea(202, "clip");

    showToolbar();
    await settle();

    expect(getComputedStyle(sticky).bottom).toBe("40px");
  });

  it("上端を基準に置かれて下端に届く固定要素は変えない", async () => {
    // 実ブラウザでは bottom を指定しない固定要素でも computed の bottom が実寸の px になる。
    // その状態を、computed は 10px・指定値は auto というスタブで再現する。
    const el = addElement("position: fixed; top: 50px; bottom: 10px");
    Object.assign(el, {
      computedStyleMap: () => ({
        get: (property: string) =>
          property === "bottom" ? { toString: () => "auto" } : undefined,
      }),
    });

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("10px");
    expect(getComputedStyle(el).top).toBe("50px");
  });

  it("下端に掛からない要素は変えない: 画面の下の外側に退避された固定要素", async () => {
    const el = addElement("position: fixed; bottom: -100px");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("-100px");
  });

  it("下端に掛からない要素は変えない: 画面以外を基準に配置される固定要素", async () => {
    const el = addElement("position: fixed; bottom: 0");
    // jsdom はレイアウトを持たないため、ビューポート以外を包含ブロックにする状態をスタブする。
    Object.defineProperty(el, "offsetParent", { get: () => document.body });

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("0px");
  });

  it("下端に掛からない要素は変えない: 下部バー自身", async () => {
    const toolbar = addElement("position: fixed; bottom: 0; height: 40px");
    const child = addElement("position: fixed; bottom: 0", toolbar);

    release = window.__mcxReserveToolbarSpace?.(toolbar, TOOLBAR_HEIGHT, true);
    await settle();

    expect(getComputedStyle(toolbar).bottom).toBe("0px");
    expect(getComputedStyle(child).bottom).toBe("0px");
  });

  it("下端に掛からない要素は変えない: 画面上部だけに固定された見出し", async () => {
    const el = addElement("position: fixed; top: 0; height: 50px");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("auto");
    expect(getComputedStyle(el).maxHeight).toBe("none");
  });

  it("下端に掛からない要素は変えない: 固定表示ではない通常の要素", async () => {
    const el = addElement("position: relative; bottom: 0");

    showToolbar();
    await settle();

    expect(getComputedStyle(el).bottom).toBe("0px");
  });

  it("後から現れた下端固定の要素もバーの上に持ち上がる", async () => {
    showToolbar();
    await settle();

    const direct = addElement("position: fixed; bottom: 0");
    const subtree = document.createElement("div");
    const nested = addElement("position: fixed; bottom: 0", subtree);
    document.body.appendChild(subtree);
    await settle();

    expect(getComputedStyle(direct).bottom).toBe("40px");
    expect(getComputedStyle(nested).bottom).toBe("40px");
  });

  it("属性の変化で下端固定になった要素もバーの上に持ち上がる", async () => {
    addStyleSheet(".docked { position: fixed; bottom: 0; }");
    const byStyle = addElement("");
    const byClass = addElement("");
    showToolbar();
    await settle();

    byStyle.style.position = "fixed";
    byStyle.style.bottom = "0px";
    byClass.className = "docked";
    await settle();

    expect(getComputedStyle(byStyle).bottom).toBe("40px");
    expect(getComputedStyle(byClass).bottom).toBe("40px");
  });

  it("画面サイズが変わって下端固定になった要素もバーの上に持ち上がる", async () => {
    // 要素の class / style を変えると属性の監視で拾えてしまうため、<style> の中身だけを変える。
    const sheet = addStyleSheet("#panel { position: fixed; bottom: 200px; }");
    const el = addElement("");
    el.id = "panel";
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("200px");

    sheet.textContent = "#panel { position: fixed; bottom: 0; }";
    window.dispatchEvent(new Event("resize"));
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("持ち上げた要素が下端固定でなくなったら元の配置に戻る: 画面の下の外側へ退避する", async () => {
    const el = addElement("position: fixed; bottom: 0");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    el.style.bottom = "-100px";
    await settle();

    expect(getComputedStyle(el).bottom).toBe("-100px");
  });

  it("持ち上げた要素が下端固定でなくなったら元の配置に戻る: 固定表示ではなくなる", async () => {
    const el = addElement("position: fixed; bottom: 0");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    el.style.position = "static";
    await settle();

    expect(getComputedStyle(el).bottom).toBe("0px");
  });

  it("再判定を繰り返しても持ち上げ量は変わらない", async () => {
    const el = addElement("position: fixed; bottom: 0");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new Event("resize"));
      await settle();

      expect(getComputedStyle(el).bottom).toBe("40px");
    }
  });

  it("再判定で持ち上げた要素のスクロール位置は変わらない", async () => {
    const el = addElement("position: fixed; bottom: 0; overflow: auto");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    // 印が外れると要素の高さが伸び、末尾まで送ったスクロール位置が 40px 手前に丸められる。
    // その状態を、印の無い要素のスタイルが読まれた時点で縮むスタブで再現する。
    const isLifted = () => el.hasAttribute("data-mcx-toolbar-space");
    let scrollTop = 1240;
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = isLifted() ? value : Math.min(value, 1200);
      },
    });
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (target, pseudo) => {
        if (target === el && !isLifted()) scrollTop = Math.min(scrollTop, 1200);
        return originalGetComputedStyle(target, pseudo);
      },
    );

    window.dispatchEvent(new Event("resize"));
    await settle();

    expect(el.scrollTop).toBe(1240);
  });

  it("X以外のページは末尾をバーより上に出せる", async () => {
    // jsdom は疑似要素を描画しないため、余白は挿入されたスタイルの内容で確認する。
    const pageSheet = addStyleSheet("body { padding-bottom: 20px; }");

    showToolbar();
    await settle();

    const inserted = Array.from(document.querySelectorAll("style"))
      .filter((style) => style !== pageSheet)
      .map((style) => style.textContent)
      .join("\n");
    expect(inserted).toContain(
      'body::after{content:"";display:block;height:40px}',
    );
    expect(inserted).toContain("html{scroll-padding-bottom:40px}");
    expect(getComputedStyle(document.body).paddingBottom).toBe("20px");
  });

  it("Xのページには末尾の余白を足さない", async () => {
    const el = addElement("position: fixed; bottom: 0");

    showToolbar({ addEndSpace: false });
    await settle();

    expect(document.head.textContent).not.toContain("body::after");
    expect(document.head.textContent).toContain(
      "html{scroll-padding-bottom:40px}",
    );
    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("スクロールロックなどで固定表示になった html と body 自体は変えない", async () => {
    showToolbar();
    await settle();

    document.documentElement.style.cssText = "position: fixed; bottom: 0";
    document.body.style.cssText = "position: fixed; top: 0; bottom: 0";
    await settle();

    const html = getComputedStyle(document.documentElement);
    expect(html.bottom).toBe("0px");
    expect(getComputedStyle(document.body).bottom).toBe("0px");
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  it("body のクラス変化で下端固定になった子孫もバーの上に持ち上がる", async () => {
    addStyleSheet(".docked #panel { position: fixed; bottom: 0; }");
    const el = addElement("");
    el.id = "panel";
    showToolbar();
    await settle();

    document.body.classList.add("docked");
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
    document.body.classList.remove("docked");
  });

  it("祖先のクラス変化で退避した持ち上げ中の子孫は元の配置に戻る", async () => {
    addStyleSheet(
      "#panel { position: fixed; bottom: 0; } .closed #panel { bottom: -100px; }",
    );
    const wrapper = addElement("");
    const el = addElement("", wrapper);
    el.id = "panel";
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    wrapper.classList.add("closed");
    await settle();

    expect(getComputedStyle(el).bottom).toBe("-100px");
  });

  it("無関係な要素の追加や属性変化では持ち上げ中の要素を再判定しない", async () => {
    const el = addElement("position: fixed; bottom: 0");
    const other = addElement("");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");
    const spy = vi.spyOn(window, "getComputedStyle");

    addElement("");
    other.classList.add("changed");
    await settle();

    expect(spy.mock.calls.map(([target]) => target)).not.toContain(el);
  });

  it("transition の終了で下端固定になった子孫もバーの上に持ち上がる", async () => {
    const sheet = addStyleSheet("#panel { position: fixed; bottom: 200px; }");
    const wrapper = addElement("");
    const el = addElement("", wrapper);
    el.id = "panel";
    showToolbar();
    await settle();

    sheet.textContent = "#panel { position: fixed; bottom: 0; }";
    wrapper.dispatchEvent(new Event("transitionend", { bubbles: true }));
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("animation の終了で下端固定になった子孫もバーの上に持ち上がる", async () => {
    const sheet = addStyleSheet("#panel { position: fixed; bottom: 200px; }");
    const wrapper = addElement("");
    const el = addElement("", wrapper);
    el.id = "panel";
    showToolbar();
    await settle();

    sheet.textContent = "#panel { position: fixed; bottom: 0; }";
    wrapper.dispatchEvent(new Event("animationend", { bubbles: true }));
    await settle();

    expect(getComputedStyle(el).bottom).toBe("40px");
  });

  it("再判定で持ち上げた要素の横スクロール位置も変わらない", async () => {
    const el = addElement("position: fixed; bottom: 0; overflow: auto");
    showToolbar();
    await settle();

    const isLifted = () => el.hasAttribute("data-mcx-toolbar-space");
    let scrollLeft = 640;
    Object.defineProperty(el, "scrollLeft", {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => {
        scrollLeft = isLifted() ? value : Math.min(value, 600);
      },
    });
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (target, pseudo) => {
        if (target === el && !isLifted())
          scrollLeft = Math.min(scrollLeft, 600);
        return originalGetComputedStyle(target, pseudo);
      },
    );

    window.dispatchEvent(new Event("resize"));
    await settle();

    expect(el.scrollLeft).toBe(640);
  });

  it("解除すると印と挿入したスタイルが取り除かれる", async () => {
    const el = addElement("position: fixed; bottom: 0");
    showToolbar();
    await settle();
    expect(getComputedStyle(el).bottom).toBe("40px");

    release?.();

    expect(el.hasAttribute("data-mcx-toolbar-space")).toBe(false);
    expect(document.head.querySelectorAll("style")).toHaveLength(0);
  });

  it("解除した後は予約済みの再判定も含めて変化に追従しない", async () => {
    showToolbar();
    await settle();
    const pending = addElement("position: fixed; bottom: 0");
    await Promise.resolve();

    release?.();
    const added = addElement("position: fixed; bottom: 0");
    window.dispatchEvent(new Event("resize"));
    added.dispatchEvent(new Event("transitionend", { bubbles: true }));
    added.dispatchEvent(new Event("animationend", { bubbles: true }));
    await settle();

    expect(pending.hasAttribute("data-mcx-toolbar-space")).toBe(false);
    expect(added.hasAttribute("data-mcx-toolbar-space")).toBe(false);
  });

  it("再判定の間はアニメーションを止める指定を付け、スタイルを確定してスクロール位置を戻してから外す", async () => {
    const el = addElement("position: fixed; bottom: 0; overflow: auto");
    showToolbar();
    await settle();

    const isLifted = () => el.hasAttribute("data-mcx-toolbar-space");
    const isMeasuring = () => el.hasAttribute("data-mcx-toolbar-measuring");
    const events: string[] = [];
    let scrollTop = 1240;
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        events.push(`restore lifted=${isLifted()} measuring=${isMeasuring()}`);
        scrollTop = value;
      },
    });
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (target, pseudo) => {
        if (target === el) {
          events.push(`read lifted=${isLifted()} measuring=${isMeasuring()}`);
          if (!isLifted()) scrollTop = Math.min(scrollTop, 1200);
        }
        return originalGetComputedStyle(target, pseudo);
      },
    );

    window.dispatchEvent(new Event("resize"));
    await settle();

    expect(events).toEqual([
      "read lifted=false measuring=true",
      "read lifted=true measuring=true",
      "restore lifted=true measuring=true",
    ]);
    expect(isMeasuring()).toBe(false);
    expect(document.head.textContent).toContain(
      "[data-mcx-toolbar-measuring]{transition-duration:0s !important;transition-delay:0s !important;scroll-behavior:auto !important}",
    );
  });

  describe("投稿画面が隠れている間", () => {
    /** 描画が止まった状態を模す: rAF を保留し、document.hidden を true にする。 */
    function pauseRendering(): {
      resume: () => void;
      runFrames: () => void;
    } {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        frames.push(cb);
        return frames.length;
      });
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      return {
        resume: () => hidden.mockReturnValue(false),
        runFrames: () => frames.splice(0).forEach((cb) => cb(0)),
      };
    }

    it("隠れている間に追加されて取り除かれた要素は再表示の後に位置の判定の対象にならない", async () => {
      showToolbar();
      await settle();
      const spy = vi.spyOn(window, "getComputedStyle");
      const rendering = pauseRendering();
      try {
        const removed = addElement("position: fixed; bottom: 0");
        removed.remove();
        await Promise.resolve();

        rendering.resume();
        rendering.runFrames();

        expect(spy.mock.calls.map(([target]) => target)).not.toContain(removed);
      } finally {
        rendering.resume();
      }
    });

    it("隠れている間に追加された下端の部品は再表示の後にツールバーの上へ持ち上がる", async () => {
      showToolbar();
      await settle();
      const rendering = pauseRendering();
      try {
        const docked = addElement("position: fixed; bottom: 0");
        await Promise.resolve();

        rendering.resume();
        rendering.runFrames();

        expect(getComputedStyle(docked).bottom).toBe("40px");
      } finally {
        rendering.resume();
      }
    });
  });

  describe("余白のスタイルが取り除かれた場合", () => {
    afterEach(() => {
      window.__mcxComposeMode = undefined;
    });

    async function removeSpaceStyle(): Promise<HTMLElement> {
      showToolbar();
      const style = document.head.lastElementChild as HTMLElement;
      style.remove();
      await settle();
      return style;
    }

    it("投稿ウィンドウでは余白のスタイルを付け直す", async () => {
      window.__mcxComposeMode = "window";

      const style = await removeSpaceStyle();

      expect(style.isConnected).toBe(true);
    });

    it.each([
      ["通常のポップアップ", undefined],
      ["投稿カラム", "column" as const],
    ])("%sでは余白のスタイルを付け直さない", async (_, mode) => {
      window.__mcxComposeMode = mode;

      const style = await removeSpaceStyle();

      expect(style.isConnected).toBe(false);
    });
  });
});
