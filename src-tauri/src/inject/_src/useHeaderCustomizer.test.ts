// useHeaderCustomizer.ts の hideHeaderEnabled / hideTweetInputEnabled による
// スタイル挿入制御と、ヘッダーのリンク抽出（visibleLinks による絞り込み・既定リンクへの
// フォールバック）、ナビ・投稿欄の表示切り替えを検証する。
import { renderHook, cleanup, waitFor, act } from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
} from "vitest";
import {
  BOTTOM_BAR_NAVIGATION_SELECTOR,
  CLOSE_ICON_PATH,
  COMPOSE_ICON_PATH,
  DEFAULT_NAV_LINKS,
  HEADER_HIDE_STYLE_ID,
  NAV_VISIBLE_KEY,
  TWEET_INPUT_HIDE_STYLE_ID,
} from "./headerCustomizerTypes";
import { fallbackNavLinks, useHeaderCustomizer } from "./useHeaderCustomizer";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";

// 共有DOM監視ハブ(dom_observer.ts)は自身の内部MutationObserverを明示的に
// disconnectしない常駐前提の設計のため、ハブが作るMutationObserverを追跡し、
// このファイルの全テスト終了後に確実にdisconnectする
// （dom_observer.test.ts / mobile_area_hide.test.ts と同じ対策）。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

// useHeaderCustomizerはDOM変化検知に共有DOM監視ハブ(window.__mcxDomObserver)を
// 使うため、side effectとしてハブを初期化するimportが必要（dom_observer.test.ts参照）。
// 上記のMutationObserverスタブが効いた状態で初期化するため動的importで行う。
beforeAll(async () => {
  await import("./dom_observer");
});

afterAll(() => {
  createdObservers.forEach((observer) => observer.disconnect());
  createdObservers.clear();
});

/**
 * role="navigation" を含む BottomBar 要素（下部固定ヘッダー表示時のnav）を作成して
 * document.body に追加するヘルパー。
 */
function appendBottomBarWithNavigation(): HTMLElement {
  const bottomBar = document.createElement("div");
  bottomBar.setAttribute("data-testid", "BottomBar");
  const nav = document.createElement("nav");
  nav.setAttribute("role", "navigation");
  bottomBar.appendChild(nav);
  document.body.appendChild(bottomBar);
  return bottomBar;
}

/**
 * role="navigation" を含まない BottomBar 要素（左サイド表示時にも常に存在する要素）を
 * 作成して document.body に追加するヘルパー。
 */
function appendBottomBarWithoutNavigation(): HTMLElement {
  const bottomBar = document.createElement("div");
  bottomBar.setAttribute("data-testid", "BottomBar");
  document.body.appendChild(bottomBar);
  return bottomBar;
}

describe("useHeaderCustomizer", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    window.__multiColumnXConfig = undefined;
  });

  afterEach(() => {
    cleanup();
    window.__multiColumnXConfig = undefined;
  });

  it("hideHeaderEnabledがtrueのときheader非表示styleを挿入する", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();
  });

  it("hideHeaderEnabledがfalseのときheader非表示styleを挿入しない", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: false,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();
  });

  it("hideTweetInputEnabledがtrueのとき投稿欄非表示styleを挿入する", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).not.toBeNull();
  });

  it("hideTweetInputEnabledがfalseのとき投稿欄非表示styleを挿入しない", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: false,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).toBeNull();
  });

  it("__multiColumnXConfigが未設定のときは両方ともデフォルトtrue相当でstyleを挿入する", () => {
    renderHook(() => useHeaderCustomizer());

    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).not.toBeNull();
  });

  it("role=navigationを含むBottomBar要素が存在する場合、ヘッダー非表示CSSが注入されない", () => {
    appendBottomBarWithNavigation();
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(
      document.querySelector(BOTTOM_BAR_NAVIGATION_SELECTOR),
    ).not.toBeNull();
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();
  });

  it("role=navigationを含まないBottomBar要素のみの場合、ヘッダー非表示CSSが注入される", () => {
    appendBottomBarWithoutNavigation();
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.querySelector(BOTTOM_BAR_NAVIGATION_SELECTOR)).toBeNull();
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();
  });

  it("BottomBar要素が全く存在しない場合、ヘッダー非表示CSSが注入される", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());

    expect(document.querySelector(BOTTOM_BAR_NAVIGATION_SELECTOR)).toBeNull();
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();
  });

  it("マウント後にrole=navigationを含むBottomBar要素が追加されると注入済みのヘッダー非表示CSSが解除される", async () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();

    appendBottomBarWithNavigation();

    await waitFor(() => {
      expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();
    });
  });

  it("マウント後にrole=navigationを含むBottomBar要素が削除されるとヘッダー非表示CSSが再注入される", async () => {
    const bottomBar = appendBottomBarWithNavigation();
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();

    bottomBar.remove();

    await waitFor(() => {
      expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();
    });
  });

  it("resizeイベント発火時に再判定される", async () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();

    appendBottomBarWithNavigation();
    window.dispatchEvent(new Event("resize"));

    await waitFor(() => {
      expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();
    });
  });
});

describe("useHeaderCustomizer の共有ハブ非存在時のフォールバック", () => {
  let originalHub: Window["__mcxDomObserver"];

  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    window.__multiColumnXConfig = undefined;
    // 共有ハブ(window.__mcxDomObserver)が無い環境を再現するため、このdescribeの
    // 間だけ一時的に取り除く（他のdescribeのテストへ影響しないよう復元する）。
    originalHub = window.__mcxDomObserver;
    delete window.__mcxDomObserver;
  });

  afterEach(() => {
    cleanup();
    window.__multiColumnXConfig = undefined;
    window.__mcxDomObserver = originalHub;
  });

  it("window.__mcxDomObserverが存在しない場合でも、ローカルのMutationObserverでヘッダー非表示CSSが再判定される", async () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
    } as Window["__multiColumnXConfig"];

    renderHook(() => useHeaderCustomizer());
    expect(document.getElementById(HEADER_HIDE_STYLE_ID)).not.toBeNull();

    appendBottomBarWithNavigation();

    await waitFor(() => {
      expect(document.getElementById(HEADER_HIDE_STYLE_ID)).toBeNull();
    });
  });
});

/** header[role="banner"] に a[role="link"] を並べて document.body に追加する。 */
function appendHeaderWithLinks(
  links: { href: string; ariaLabel: string }[],
): void {
  const header = document.createElement("header");
  header.setAttribute("role", "banner");
  for (const link of links) {
    const anchor = document.createElement("a");
    anchor.setAttribute("role", "link");
    anchor.setAttribute("href", link.href);
    anchor.setAttribute("aria-label", link.ariaLabel);
    anchor.innerHTML = `<svg data-label="${link.ariaLabel}"></svg>`;
    header.appendChild(anchor);
  }
  document.body.appendChild(header);
}

describe("useHeaderCustomizer のリンク抽出と切り替え", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    localStorage.clear();
    window.__multiColumnXConfig = undefined;
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
    window.__multiColumnXConfig = undefined;
  });

  it("ヘッダーのリンクからaria-labelがXのものを除き表示対象のリンクだけを抽出する", () => {
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
      visibleLinks: ["Home", "Explore"],
    } as unknown as Window["__multiColumnXConfig"];
    appendHeaderWithLinks([
      { href: "/", ariaLabel: "X" },
      { href: "/home", ariaLabel: "Home" },
      { href: "/notifications", ariaLabel: "Notifications" },
      { href: "/explore", ariaLabel: "Explore" },
    ]);

    const { result } = renderHook(() => useHeaderCustomizer());
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks).toEqual([
      {
        href: "/home",
        ariaLabel: "Home",
        svgContent: '<svg data-label="Home"></svg>',
        label: "Home",
      },
      {
        href: "/explore",
        ariaLabel: "Explore",
        svgContent: '<svg data-label="Explore"></svg>',
        label: "Explore",
      },
    ]);
  });

  it("表示対象の指定が空ならヘッダーのX以外のリンクをすべて抽出する", () => {
    appendHeaderWithLinks([
      { href: "/", ariaLabel: "X" },
      { href: "/home", ariaLabel: "Home" },
      { href: "/notifications", ariaLabel: "Notifications" },
    ]);

    const { result } = renderHook(() => useHeaderCustomizer());
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks.map((link) => link.href)).toEqual([
      "/home",
      "/notifications",
    ]);
  });

  it("ヘッダーが見つからないまま5秒経つと表示対象に対応する既定のリンクを使う", () => {
    const [firstKey, secondKey] = Object.keys(DEFAULT_NAV_LINKS);
    window.__multiColumnXConfig = {
      hideHeaderEnabled: true,
      hideTweetInputEnabled: true,
      visibleLinks: [secondKey, "存在しないリンク", firstKey],
    } as unknown as Window["__multiColumnXConfig"];

    const { result } = renderHook(() => useHeaderCustomizer());
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(result.current.navLinks).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(result.current.navLinks).toEqual([
      DEFAULT_NAV_LINKS[secondKey],
      DEFAULT_NAV_LINKS[firstKey],
    ]);
  });

  it("ヘッダーが遅れて現れたときは再試行で抽出する", () => {
    const { result } = renderHook(() => useHeaderCustomizer());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.navLinks).toEqual([]);

    appendHeaderWithLinks([{ href: "/home", ariaLabel: "Home" }]);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.navLinks.map((link) => link.href)).toEqual(["/home"]);

    // 抽出できた後は既定のリンクで上書きしない
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(result.current.navLinks.map((link) => link.href)).toEqual(["/home"]);
  });

  it("ナビの表示切り替えは状態を反転してlocalStorageに保存する", () => {
    localStorage.setItem(NAV_VISIBLE_KEY, "true");
    const { result } = renderHook(() => useHeaderCustomizer());
    expect(result.current.isNavVisible).toBe(true);

    act(() => {
      result.current.toggleNavVisibility();
    });

    expect(result.current.isNavVisible).toBe(false);
    expect(localStorage.getItem(NAV_VISIBLE_KEY)).toBe("false");
  });

  it("投稿欄の切り替えで非表示styleと投稿ボタンのアイコン・aria-labelが入れ替わる", () => {
    const { result } = renderHook(() => useHeaderCustomizer());
    const button = document.createElement("a");
    button.innerHTML = "<svg></svg>";
    result.current.composeButtonRef.current = button;
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).not.toBeNull();

    act(() => {
      result.current.toggleTweetInputArea();
    });
    expect(result.current.isTweetInputVisible).toBe(true);
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).toBeNull();
    expect(button.querySelector("svg")?.innerHTML).toBe(
      `<path d="${CLOSE_ICON_PATH}"></path>`,
    );
    expect(button.getAttribute("aria-label")).toBe("閉じる");

    act(() => {
      result.current.toggleTweetInputArea();
    });
    expect(result.current.isTweetInputVisible).toBe(false);
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).not.toBeNull();
    expect(button.querySelector("svg")?.innerHTML).toBe(
      `<path d="${COMPOSE_ICON_PATH}"></path>`,
    );
    expect(button.getAttribute("aria-label")).toBe("ポストする");
  });
});

describe("fallbackNavLinks", () => {
  it("表示対象の指定が空なら既定のリンクをすべて返す", () => {
    expect(fallbackNavLinks([])).toEqual(Object.values(DEFAULT_NAV_LINKS));
  });

  it("表示対象の指定順に既定のリンクを返し、既定に無いものは除く", () => {
    const [firstKey, secondKey] = Object.keys(DEFAULT_NAV_LINKS);
    expect(fallbackNavLinks([secondKey, "存在しないリンク", firstKey])).toEqual(
      [DEFAULT_NAV_LINKS[secondKey], DEFAULT_NAV_LINKS[firstKey]],
    );
  });
});
