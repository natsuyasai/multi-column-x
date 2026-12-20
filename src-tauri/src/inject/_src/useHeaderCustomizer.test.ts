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
// 新旧 DOM の要素特定の共有ハブ（window.__mcxXDom）。useHeaderCustomizer はこれ経由でナビ・トップバー行・投稿欄を特定する
import "./x_dom";
import {
  buildAppFrame,
  buildHomeNarrow,
  buildHomeWide,
  buildNotificationsNarrow,
  buildStatusDetail,
  collapseBottomNav,
} from "./x_dom_test_dom";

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

// ---------------------------------------------------------------------------
// 新 DOM（刷新後の X）
// ---------------------------------------------------------------------------

const HIDE_HEADER_ATTR = "data-mcx-hide-header";
const HIDE_TWEET_INPUT_ATTR = "data-mcx-hide-tweet-input";

function setConfig(hideHeader: boolean, hideTweetInput: boolean): void {
  window.__multiColumnXConfig = {
    hideHeaderEnabled: hideHeader,
    hideTweetInputEnabled: hideTweetInput,
  } as Window["__multiColumnXConfig"];
}

function marked(attr: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[${attr}]`));
}

function isInsideMarked(el: Element, attr: string): boolean {
  return el.closest(`[${attr}]`) !== null;
}

function leftBranch(): HTMLElement {
  return document.querySelector("#app-frame > .grid > div:first-child")!;
}

function bottomBranch(): HTMLElement {
  return document.querySelector("#app-frame > .contents")!;
}

describe("useHeaderCustomizer の新 DOM でのヘッダー・投稿欄の非表示", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/home");
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    window.__multiColumnXConfig = undefined;
  });

  afterEach(() => {
    cleanup();
    window.__multiColumnXConfig = undefined;
  });

  it("幅が広いとき左ナビを隠す", () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeWide());

    renderHook(() => useHeaderCustomizer());

    expect(leftBranch().hasAttribute(HIDE_HEADER_ATTR)).toBe(true);
    expect(
      isInsideMarked(document.querySelector("main")!, HIDE_HEADER_ATTR),
    ).toBe(false);
    expect(
      isInsideMarked(
        document.querySelector('[role="tablist"]')!,
        HIDE_HEADER_ATTR,
      ),
    ).toBe(false);
  });

  it("幅が狭いとき下部ナビとトップバー行を隠す", () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeNarrow());

    renderHook(() => useHeaderCustomizer());

    const nav = bottomBranch().querySelector("nav")!;
    expect(isInsideMarked(nav, HIDE_HEADER_ATTR)).toBe(true);
    const topbar = document.querySelector("main header .topbar")!;
    expect(topbar.hasAttribute(HIDE_HEADER_ATTR)).toBe(true);
    expect(
      isInsideMarked(
        document.querySelector('[role="tablist"]')!,
        HIDE_HEADER_ATTR,
      ),
    ).toBe(false);
    // 下部の枝ごとは隠さない（FAB は投稿欄の印で別に扱う）
    expect(bottomBranch().hasAttribute(HIDE_HEADER_ATTR)).toBe(false);
  });

  it("下へスクロールして下部ナビが縮んでも下部ナビと投稿ボタンを隠したままにする", async () => {
    setConfig(true, true);
    const frame = buildHomeNarrow();
    document.body.appendChild(frame);
    renderHook(() => useHeaderCustomizer());

    collapseBottomNav(frame);

    const nav = bottomBranch().querySelector("nav")!;
    const fab = bottomBranch().querySelector(":scope > .sticky > button")!;
    await waitFor(() => {
      expect(isInsideMarked(nav, HIDE_HEADER_ATTR)).toBe(true);
    });
    expect(isInsideMarked(fab, HIDE_TWEET_INPUT_ATTR)).toBe(true);
  });

  it("通知ページのトップバー行を隠す", () => {
    window.history.replaceState(null, "", "/notifications");
    setConfig(true, true);
    document.body.appendChild(buildNotificationsNarrow());

    renderHook(() => useHeaderCustomizer());

    const topbar = document.querySelector("main header .topbar")!;
    expect(topbar.hasAttribute(HIDE_HEADER_ATTR)).toBe(true);
    expect(
      isInsideMarked(
        document.querySelector('[role="tablist"]')!,
        HIDE_HEADER_ATTR,
      ),
    ).toBe(false);
  });

  it("ホームから検索へ遷移したらトップバー行の印を外す", async () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeNarrow());
    renderHook(() => useHeaderCustomizer());
    const topbar = document.querySelector("main header .topbar")!;
    expect(topbar.hasAttribute(HIDE_HEADER_ATTR)).toBe(true);

    window.history.replaceState(null, "", "/search?q=test");
    // X は遷移で DOM を差し替える
    document.body.appendChild(document.createElement("div"));

    await waitFor(() => {
      expect(topbar.hasAttribute(HIDE_HEADER_ATTR)).toBe(false);
    });
  });

  it("tablist の無いページ見出しは隠さない", () => {
    setConfig(true, true);
    document.body.appendChild(
      buildStatusDetail("alice", "1900000000000000001"),
    );

    renderHook(() => useHeaderCustomizer());

    const heading = document.querySelector("main .sticky")!;
    expect(isInsideMarked(heading, HIDE_HEADER_ATTR)).toBe(false);
    expect(isInsideMarked(heading, HIDE_TWEET_INPUT_ATTR)).toBe(false);
  });

  it.each([
    { header: true, input: true },
    { header: true, input: false },
    { header: false, input: true },
  ])(
    "2つの設定の組み合わせで隠す対象が決まる（ヘッダー=$header 投稿欄=$input）",
    ({ header, input }) => {
      setConfig(header, input);
      document.body.appendChild(
        buildAppFrame({
          leftColumn: true,
          bottomBranch: true,
          inlineComposer: true,
          pill: null,
        }),
      );

      renderHook(() => useHeaderCustomizer());

      const left = leftBranch();
      const nav = bottomBranch().querySelector("nav")!;
      const topbar = document.querySelector("main header .topbar")!;
      const fab = bottomBranch().querySelector(":scope > .sticky > button")!;
      const composer = document.querySelector("main form")!.parentElement!;
      expect(left.hasAttribute(HIDE_HEADER_ATTR)).toBe(header);
      expect(isInsideMarked(nav, HIDE_HEADER_ATTR)).toBe(header);
      expect(topbar.hasAttribute(HIDE_HEADER_ATTR)).toBe(header);
      expect(isInsideMarked(fab, HIDE_TWEET_INPUT_ATTR)).toBe(input);
      expect(composer.hasAttribute(HIDE_TWEET_INPUT_ATTR)).toBe(input);
      // 隠す指定のない側の要素に、もう一方の印は付かない
      expect(isInsideMarked(fab, HIDE_HEADER_ATTR)).toBe(false);
      expect(isInsideMarked(composer, HIDE_HEADER_ATTR)).toBe(false);
    },
  );

  it("印は style 要素の有無で効き、CSS は印の属性を display:none にする", () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeWide());

    renderHook(() => useHeaderCustomizer());

    expect(
      document.getElementById(HEADER_HIDE_STYLE_ID)?.textContent,
    ).toContain(`[${HIDE_HEADER_ATTR}]`);
    expect(
      document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)?.textContent,
    ).toContain(`[${HIDE_TWEET_INPUT_ATTR}]`);
  });

  it("投稿ボタンのトグルで投稿欄の非表示 style を外し、もう一度押すと付け直す", () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeWide());
    const { result } = renderHook(() => useHeaderCustomizer());
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).not.toBeNull();

    act(() => {
      result.current.toggleTweetInputArea();
    });
    expect(document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)).toBeNull();

    act(() => {
      result.current.toggleTweetInputArea();
    });
    expect(
      document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)?.textContent,
    ).toContain(`[${HIDE_TWEET_INPUT_ATTR}]`);
    expect(marked(HIDE_TWEET_INPUT_ATTR).length).toBeGreaterThan(0);
  });

  it("アンマウントすると付けた印をすべて外す", () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeWide());
    const { unmount } = renderHook(() => useHeaderCustomizer());
    expect(marked(HIDE_HEADER_ATTR).length).toBeGreaterThan(0);

    unmount();

    expect(marked(HIDE_HEADER_ATTR)).toEqual([]);
    expect(marked(HIDE_TWEET_INPUT_ATTR)).toEqual([]);
  });

  it("広い幅から狭い幅に変わっても隠す対象が追従する", async () => {
    setConfig(true, true);
    const frame = buildAppFrame({
      leftColumn: true,
      inlineComposer: true,
      pill: null,
    });
    document.body.appendChild(frame);
    renderHook(() => useHeaderCustomizer());
    expect(leftBranch().hasAttribute(HIDE_HEADER_ATTR)).toBe(true);

    // X が下部の枝を描画する
    const narrow = buildAppFrame({ bottomBranch: true });
    frame.appendChild(narrow.querySelector(".contents")!);

    await waitFor(() => {
      expect(
        isInsideMarked(bottomBranch().querySelector("nav")!, HIDE_HEADER_ATTR),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(
        isInsideMarked(
          bottomBranch().querySelector(":scope > .sticky > button")!,
          HIDE_TWEET_INPUT_ATTR,
        ),
      ).toBe(true);
    });
  });

  it("DOM が変化しても対象の変わらない印は付け直さない", async () => {
    setConfig(true, true);
    document.body.appendChild(buildHomeWide());
    renderHook(() => useHeaderCustomizer());
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((r) => records.push(...r));
    observer.observe(document.body, { attributes: true, subtree: true });

    document.body.appendChild(document.createElement("div"));
    await new Promise((resolve) => setTimeout(resolve, 80));

    observer.disconnect();
    expect(
      records.filter(
        (r) =>
          r.attributeName === HIDE_HEADER_ATTR ||
          r.attributeName === HIDE_TWEET_INPUT_ATTR,
      ),
    ).toEqual([]);
  });

  it("対象でなくなった要素の印は外す", async () => {
    setConfig(true, true);
    const frame = buildHomeWide();
    document.body.appendChild(frame);
    renderHook(() => useHeaderCustomizer());
    const stale = document.createElement("div");
    stale.setAttribute(HIDE_HEADER_ATTR, "");
    document.body.appendChild(stale);

    await waitFor(() => {
      expect(stale.hasAttribute(HIDE_HEADER_ATTR)).toBe(false);
    });
  });
});

/** 新 DOM の nav（a[href][aria-label] と svg）を持つ app-frame を作り、リンク抽出の結果を返す。 */
function renderNavLinkHook(config: Record<string, unknown>) {
  window.__multiColumnXConfig = {
    hideHeaderEnabled: true,
    hideTweetInputEnabled: true,
    ...config,
  } as unknown as Window["__multiColumnXConfig"];
  return renderHook(() => useHeaderCustomizer());
}

describe("useHeaderCustomizer の新 DOM でのリンク抽出", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.__multiColumnXConfig = undefined;
  });

  it("カスタムメニューのリンクを新しいナビから集める", () => {
    document.body.appendChild(buildHomeNarrow());

    const { result } = renderNavLinkHook({});
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks.map((link) => link.href)).toEqual([
      "/home",
      "/explore",
      "/notifications",
      "/i/chat",
      "/i/grok",
      // 新しいナビには投稿ボタンが無いので、表示対象の指定が空のときだけ既定リンクで補う
      "/compose/post",
    ]);
    // 既定リンクへのフォールバックではなく nav の svg を使う
    expect(result.current.navLinks[0].svgContent).toBe("<svg></svg>");
  });

  it("幅 350 の下部ナビだけでも選択済みのリンクがすべて出る", () => {
    document.body.appendChild(buildHomeNarrow());
    const visibleLinks = [
      "ホーム",
      "調べたいものを検索",
      "通知",
      "ダイレクトメッセージ",
      "リスト",
      "ポストする",
    ];

    const { result } = renderNavLinkHook({ visibleLinks });
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks.map((link) => link.href).sort()).toEqual(
      [
        "/home",
        "/explore",
        "/notifications",
        "/i/chat",
        "/i/lists",
        "/compose/post",
      ].sort(),
    );
    // 抽出できたリンク（チャットを含む）は nav のもの、抽出できなかったものは既定リンク
    expect(
      result.current.navLinks.find((link) => link.href === "/i/chat")
        ?.svgContent,
    ).toBe("<svg></svg>");
    expect(
      result.current.navLinks.find((link) => link.href === "/i/lists")
        ?.svgContent,
    ).toBe(DEFAULT_NAV_LINKS["リスト"].svgContent);
  });

  it("ダイレクトメッセージとチャットは同じリンクとして扱う", () => {
    document.body.appendChild(buildHomeNarrow());

    const { result } = renderNavLinkHook({ visibleLinks: ["チャット"] });
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks.map((link) => link.href)).toEqual([
      "/i/chat",
    ]);
  });

  it("描画されている nav を優先し、どれも描画されていなければ DOM 順で最初の nav を使う", () => {
    const frame = buildAppFrame({
      leftColumn: true,
      bottomBranch: true,
      pill: null,
    });
    document.body.appendChild(frame);
    const bottomNav = frame.querySelector(".contents nav")!;
    bottomNav.querySelector('a[href="/i/grok"]')!.remove();
    const leftNav = frame.querySelector(".grid nav")!;
    leftNav.querySelector('a[href="/i/chat"]')!.remove();
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return (this.closest(".contents") ? [{}] : []) as unknown as DOMRectList;
    });

    const { result } = renderNavLinkHook({});
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.navLinks.map((link) => link.href)).toContain(
      "/i/chat",
    );
    expect(result.current.navLinks.map((link) => link.href)).not.toContain(
      "/i/grok",
    );
  });
});
