// context_menu.ts は IIFE のため、import 時に contextmenu リスナーが document へ登録される。
// 画面文言は共有ハブ window.__mcxI18n 経由で設定される。
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";

/** かな・カタカナ・漢字を1文字でも含むか（英語表示の検証用） */
function containsJapanese(text: string): boolean {
  return /[぀-ヿ一-鿿]/.test(text);
}

beforeAll(async () => {
  // リスナーが二重登録されないよう、このファイルでは一度だけ import する
  vi.resetModules();
  await import("./context_menu");
});

function openMenu(x = 10, y = 10): HTMLElement {
  const link = document.createElement("a");
  link.setAttribute("href", "/example/status/1");
  document.body.appendChild(link);
  link.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    }),
  );
  const menu = document.getElementById("tv-context-menu");
  if (!menu) throw new Error("menu not found");
  return menu;
}

describe("inject/context_menu の表示言語", () => {
  afterEach(() => {
    document.getElementById("tv-context-menu")?.remove();
    document.body.innerHTML = "";
    window.__mcxI18n?.setLang("ja");
  });

  it("日本語のときメニュー項目は従来と同じ文言になる", () => {
    expect(openMenu().textContent).toBe("ポップアップウィンドウで開く");
  });

  it("表示言語が英語のときメニュー項目が英語になり日本語を含まない", () => {
    window.__mcxI18n?.setLang("en");

    const text = openMenu().textContent ?? "";

    expect(text).toBe("Open in popup window");
    expect(containsJapanese(text)).toBe(false);
  });

  it("メニュー表示中に表示言語を切り替えると表示済みのメニュー項目も切り替わる", () => {
    const menu = openMenu();
    expect(menu.textContent).toBe("ポップアップウィンドウで開く");

    window.__mcxI18n?.setLang("en");

    expect(menu.textContent).toBe("Open in popup window");
  });
});

describe("inject/context_menu のリンクの解決", () => {
  const invokeMock = vi.fn(() => Promise.resolve<unknown>(undefined));

  afterEach(() => {
    document.getElementById("tv-context-menu")?.remove();
    document.body.innerHTML = "";
    invokeMock.mockClear();
    window.__TAURI__ = undefined;
  });

  function rightClick(href: string): MouseEvent {
    const link = document.createElement("a");
    link.setAttribute("href", href);
    document.body.appendChild(link);
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    link.dispatchEvent(event);
    return event;
  }

  it.each([
    "mailto:a@example.com",
    "tel:0123",
    "JavaScript:void(0)",
    "https://[",
  ])(
    "http(s) として開けないリンク（%s）では独自メニューを出さず既定の動作も止めない",
    (href) => {
      const event = rightClick(href);

      expect(document.getElementById("tv-context-menu")).toBeNull();
      expect(event.defaultPrevented).toBe(false);
    },
  );

  it.each([
    ["/user/status/1", "https://x.com/user/status/1"],
    ["//example.com/a", "https://example.com/a"],
    ["https://example.com/b", "https://example.com/b"],
  ])("リンク（%s）を絶対 URL にして開く", (href, url) => {
    window.__TAURI__ = { core: { invoke: invokeMock } };
    rightClick(href);

    document
      .querySelector("#tv-context-menu > div")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(invokeMock).toHaveBeenCalledWith("open_link_popup_window", {
      accountId: null,
      url,
    });
  });
});

const MENU_WIDTH = 230;
const MENU_HEIGHT = 40;

/** jsdom はレイアウトしないため、表示域とメニューの大きさをスタブする */
function stubViewport(width: number, height: number): void {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.id !== "tv-context-menu") return original.call(this);
      const { style } = this as HTMLElement;
      return new DOMRect(
        parseFloat(style.left),
        parseFloat(style.top),
        MENU_WIDTH,
        MENU_HEIGHT,
      );
    },
  );
}

/** スクロールバーを除く表示域の大きさをスタブする（afterEach で削除して復元する） */
function stubClientSize(
  property: "clientWidth" | "clientHeight",
  value: number,
): void {
  Object.defineProperty(document.documentElement, property, {
    configurable: true,
    get: () => value,
  });
}

function expectInside(menu: HTMLElement, width: number, height: number): void {
  const left = parseFloat(menu.style.left);
  const top = parseFloat(menu.style.top);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left + MENU_WIDTH).toBeLessThanOrEqual(width);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top + MENU_HEIGHT).toBeLessThanOrEqual(height);
}

describe("inject/context_menu のメニュー位置", () => {
  afterEach(() => {
    document.getElementById("tv-context-menu")?.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document.documentElement, "clientWidth");
    Reflect.deleteProperty(document.documentElement, "clientHeight");
  });

  it.each([
    { x: 10, left: 10 },
    { x: 175, left: 120 },
    { x: 340, left: 110 },
  ])(
    "リンクの右クリックメニューは横位置によらず表示域内に出る（横位置 $x）",
    ({ x, left }) => {
      stubViewport(350, 600);

      const menu = openMenu(x, 100);

      expect(menu.style.left).toBe(`${left}px`);
      expectInside(menu, 350, 600);
    },
  );

  it("リンクの右クリックメニューは上下どちらにも収まらないときも表示域内に出る", () => {
    stubViewport(350, 60);

    const menu = openMenu(10, 30);

    expect(menu.style.top).toBe("20px");
    expectInside(menu, 350, 60);
  });

  it("リンクの右クリックメニューはスクロールバーを除いた表示域に収まる", () => {
    stubViewport(350, 600);
    stubClientSize("clientWidth", 335);

    const menu = openMenu(110, 100);

    expect(menu.style.left).toBe("105px");
  });

  it("リンクの右クリックメニューは横スクロールバーを除いた表示域に収まる", () => {
    stubViewport(350, 600);
    stubClientSize("clientHeight", 585);

    const menu = openMenu(10, 550);

    expect(menu.style.top).toBe("510px");
  });

  it("メニューは表示域より広くならず項目の文言は折り返せる", () => {
    const menu = openMenu();

    expect(menu.style.maxWidth).toBe("100%");
    expect(menu.style.boxSizing).toBe("border-box");
    expect(menu.style.width).toBe("max-content");
    expect(menu.style.minWidth).toBe("min(200px, 100%)");
    expect((menu.firstElementChild as HTMLElement).style.whiteSpace).not.toBe(
      "nowrap",
    );
  });
});
