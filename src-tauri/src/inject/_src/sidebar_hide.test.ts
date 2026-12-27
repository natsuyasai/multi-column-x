// sidebar_hide.ts は IIFE のため import 時に実行される。
// apply() は import 時（setup() 内）に即時実行される他、共有DOM監視ハブ
// (dom_observer.ts、window.__mcxDomObserver)経由のDOM変化検知（rAFで1フレーム
// にまとめられた後、100msデバウンス）でも再適用される。公開 API が無いため、
// 各テストは「import した／DOM を変化させた結果の副作用」として検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// 新旧 DOM の要素特定の共有ハブ（window.__mcxXDom）。右サイドバー（aside）の特定に使う
import "./x_dom";
import {
  buildHomeNarrow,
  buildHomeWithAside,
  buildPost,
} from "./x_dom_test_dom";

// dom_observer.test.ts と同様に、共有ハブが作るMutationObserverを追跡し、
// 各テストでフレッシュなハブ（＝1本だけのMutationObserver）を使う。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const SIDEBAR_SELECTOR = 'div[data-testid="sidebarColumn"]';

function addSidebar(): HTMLElement {
  const sidebar = document.createElement("div");
  sidebar.dataset.testid = "sidebarColumn";
  document.body.appendChild(sidebar);
  return sidebar;
}

function addPrimary(): HTMLElement {
  const primary = document.createElement("div");
  primary.dataset.testid = "primaryColumn";
  document.body.appendChild(primary);
  return primary;
}

async function importSidebarHide(): Promise<void> {
  vi.resetModules();
  delete (window as unknown as { __mcxDomObserver?: unknown }).__mcxDomObserver;
  await import("./dom_observer");
  await import("./sidebar_hide");
}

// apply() の再実行は 共有ハブの通知（マイクロタスク→rAF）→ 100ms デバウンスを
// 経るため、実タイマーで十分に待ってから検証する（mobile_area_hide.test.ts と同じ方式）。
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("inject/sidebar_hide のapply", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("sidebarColumnをdisplay:noneで非表示にする", async () => {
    const sidebar = addSidebar();
    addPrimary();

    await importSidebarHide();

    expect(sidebar.style.display).toBe("none");
    expect(sidebar.style.getPropertyPriority("display")).toBe("important");
  });

  it("primaryColumnが存在しない場合でもsidebarColumnは非表示にする", async () => {
    const sidebar = addSidebar();

    await importSidebarHide();

    expect(sidebar.style.display).toBe("none");
  });

  it("sidebarColumnが存在しない場合は何もしない", async () => {
    addPrimary();

    await expect(importSidebarHide()).resolves.not.toThrow();
    expect(document.querySelector(SIDEBAR_SELECTOR)).toBeNull();
  });

  it("primaryColumnのmaxWidthを100%にする", async () => {
    addSidebar();
    const primary = addPrimary();

    await importSidebarHide();

    expect(primary.style.maxWidth).toBe("100%");
  });

  it("primaryColumnが存在しない場合はmaxWidthの拡張を行わない（早期return）", async () => {
    addSidebar();

    await expect(importSidebarHide()).resolves.not.toThrow();
  });

  it("primaryColumn配下のmaxWidthがpx指定のdiv要素をmaxWidth100%に広げる", async () => {
    addSidebar();
    const primary = addPrimary();
    const child = document.createElement("div");
    Object.defineProperty(child, "style", {
      value: { maxWidth: "600px" },
      configurable: true,
    });
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) =>
        ({
          maxWidth: (el as HTMLElement).style.maxWidth,
          width: "",
        }) as CSSStyleDeclaration,
    );
    primary.appendChild(child);

    await importSidebarHide();

    expect((child as HTMLElement).style.maxWidth).toBe("100%");
    vi.restoreAllMocks();
  });

  it("primaryColumn配下にSECTION要素があればそこで子孫探索を打ち切る", async () => {
    addSidebar();
    const primary = addPrimary();
    const section = document.createElement("section");
    const insideDiv = document.createElement("div");
    section.appendChild(insideDiv);
    primary.appendChild(section);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ maxWidth: "600px", width: "" }) as CSSStyleDeclaration,
    );

    await expect(importSidebarHide()).resolves.not.toThrow();
    // SECTION 配下は探索対象外のため、insideDiv の maxWidth は変更されない
    expect((insideDiv as HTMLElement).style.maxWidth).toBe("");
    vi.restoreAllMocks();
  });

  it("primaryColumnの祖先でwidthがpx指定のdiv要素をwidth100%に広げる", async () => {
    addSidebar();
    const main = document.createElement("main");
    const ancestorDiv = document.createElement("div");
    const primary = document.createElement("div");
    primary.dataset.testid = "primaryColumn";
    ancestorDiv.appendChild(primary);
    main.appendChild(ancestorDiv);
    document.body.appendChild(main);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      if (el === ancestorDiv) {
        return { width: "800px", maxWidth: "" } as CSSStyleDeclaration;
      }
      return { width: "", maxWidth: "" } as CSSStyleDeclaration;
    });

    await importSidebarHide();

    expect(ancestorDiv.style.width).toBe("100%");
    vi.restoreAllMocks();
  });

  it("祖先探索はMAIN要素に到達したら打ち切る", async () => {
    addSidebar();
    const outerDiv = document.createElement("div");
    const main = document.createElement("main");
    const primary = document.createElement("div");
    primary.dataset.testid = "primaryColumn";
    main.appendChild(primary);
    outerDiv.appendChild(main);
    document.body.appendChild(outerDiv);
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ width: "800px", maxWidth: "" }) as CSSStyleDeclaration,
    );

    await importSidebarHide();

    // MAIN の外側にある outerDiv は祖先探索の対象外（MAIN で打ち切られる）
    expect(outerDiv.style.width).toBe("");
    vi.restoreAllMocks();
  });

  it("setup経由でMutationObserverによるDOM変化時にも再適用される", async () => {
    const sidebar = addSidebar();
    addPrimary();

    await importSidebarHide();
    expect(sidebar.style.display).toBe("none");

    // 一旦手動で表示に戻し、DOM に変化を起こして再適用（apply() の再実行）を確認する
    sidebar.style.display = "";
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(sidebar.style.display).toBe("none");
    });
  });

  it("DOMの変化が続いていても最大500msほどで再適用される", async () => {
    const sidebar = addSidebar();
    await importSidebarHide();
    sidebar.style.display = "";

    const startedAt = performance.now();
    while (performance.now() - startedAt < 900) {
      document.body.appendChild(document.createElement("div"));
      await wait(20);
    }

    expect(sidebar.style.display).toBe("none");
  });

  it("短時間に複数回DOM変化が起きても100ms内なら1回のデバウンスにまとめられる", async () => {
    const sidebar = addSidebar();
    addPrimary();

    await importSidebarHide();
    sidebar.style.display = "";

    document.body.appendChild(document.createElement("div"));
    await wait(30);
    document.body.appendChild(document.createElement("div"));

    // まだデバウンス時間(100ms)未満なら再適用されていないはず
    expect(sidebar.style.display).toBe("");

    await vi.waitFor(() => {
      expect(sidebar.style.display).toBe("none");
    });
  });
});

describe("inject/sidebar_hide の共有ハブ非存在時のフォールバック", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("window.__mcxDomObserverが存在しない場合でも、ローカルのMutationObserverでDOM変化に追従する", async () => {
    const sidebar = addSidebar();
    addPrimary();

    // 共有ハブ(dom_observer.ts)をimportせずに、ハブ不在の状態を再現する
    vi.resetModules();
    delete (window as unknown as { __mcxDomObserver?: unknown })
      .__mcxDomObserver;
    await import("./sidebar_hide");
    expect(sidebar.style.display).toBe("none");

    sidebar.style.display = "";
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(sidebar.style.display).toBe("none");
    });
  });
});

// ---------------------------------------------------------------------------
// 新 DOM（刷新後の X）
// ---------------------------------------------------------------------------

type StyleMap = Map<Element, Partial<Record<string, string>>>;

/** getComputedStyle を、要素ごとに指定した値（無い項目は既定値）を返すスタブにする。jsdom はレイアウトを持たないため。 */
function stubComputedStyle(styles: StyleMap): void {
  vi.spyOn(window, "getComputedStyle").mockImplementation(
    (el: Element) =>
      ({
        maxWidth: "none",
        width: "auto",
        gridTemplateColumns: "none",
        gridColumnStart: "auto",
        display: "block",
        ...styles.get(el),
      }) as unknown as CSSStyleDeclaration,
  );
}

function q<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/** X が実測した値を、新 DOM の fixture の各要素に割り当てる（幅 1100 の例）。 */
function layoutStyles(): StyleMap {
  const post = q("li [role=article]");
  return new Map<Element, Partial<Record<string, string>>>([
    [q("main"), { maxWidth: "600px", width: "600px" }],
    [q("section > div > .rel"), { maxWidth: "580px" }],
    [
      q("#app-frame .col-start-2"),
      {
        width: "952px",
        gridTemplateColumns: "600px 352px",
        display: "grid",
      },
    ],
    [
      q("#app-frame > .grid"),
      {
        width: "1024px",
        gridTemplateColumns: "72px 952px",
        display: "grid",
      },
    ],
    [q("#app-frame"), { width: "1024px", maxWidth: "1024px" }],
    // 投稿（li の中）の幅制限は変えない
    [post, { maxWidth: "500px" }],
    [post.firstElementChild!, { maxWidth: "500px" }],
  ]);
}

describe("inject/sidebar_hide の新 DOM", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    vi.restoreAllMocks();
  });

  it("右サイドバー（aside）を display:none にする", async () => {
    document.body.appendChild(buildHomeWithAside());
    const aside = q("aside");

    await importSidebarHide();

    expect(aside.style.display).toBe("none");
    expect(aside.style.getPropertyPriority("display")).toBe("important");
  });

  it("aside が無い幅でもエラーにならない", async () => {
    document.body.appendChild(buildHomeNarrow());

    await expect(importSidebarHide()).resolves.not.toThrow();
  });

  it("main と main 配下（li の手前まで）の px の max-width を 100% にする", async () => {
    document.body.appendChild(buildHomeWithAside());
    stubComputedStyle(layoutStyles());

    await importSidebarHide();

    expect(q("main").style.maxWidth).toBe("100%");
    expect(q("section > div > .rel").style.maxWidth).toBe("100%");
  });

  it("li の中（投稿の画像など）の max-width は変えない", async () => {
    document.body.appendChild(buildHomeWithAside());
    stubComputedStyle(layoutStyles());

    await importSidebarHide();

    const post = q("li [role=article]");
    expect(post.style.maxWidth).toBe("");
    expect((post.firstElementChild as HTMLElement).style.maxWidth).toBe("");
  });

  it("main の祖先の px の width と max-width を 100% にする", async () => {
    document.body.appendChild(buildHomeWithAside());
    stubComputedStyle(layoutStyles());

    await importSidebarHide();

    expect(q("#app-frame .col-start-2").style.width).toBe("100%");
    expect(q("#app-frame").style.width).toBe("100%");
    expect(q("#app-frame").style.maxWidth).toBe("100%");
  });

  it("固定幅のトラックを持つ grid を、main の入る列だけが伸びる指定にする", async () => {
    document.body.appendChild(buildHomeWithAside());
    const col = q("#app-frame .col-start-2");
    const styles = layoutStyles();
    // 外側の grid では main の枝（col-start-2）が 2 列目に入る
    styles.set(col, { ...styles.get(col), gridColumnStart: "2" });
    stubComputedStyle(styles);

    await importSidebarHide();

    expect(col.style.getPropertyValue("grid-template-columns")).toBe(
      "minmax(0px, 1fr)",
    );
    expect(
      q("#app-frame > .grid").style.getPropertyValue("grid-template-columns"),
    ).toBe("auto minmax(0px, 1fr)");
  });

  it("DOM が変化したときも同じ値で再適用し、印を付け直さない", async () => {
    document.body.appendChild(buildHomeWithAside());
    stubComputedStyle(layoutStyles());
    await importSidebarHide();
    const main = q("main");
    const before = main.getAttribute("style");

    document.querySelector("ul")!.appendChild(
      Object.assign(document.createElement("li"), {
        innerHTML: buildPost({ id: "1900000000000000077" }).outerHTML,
      }),
    );
    await wait(250);

    expect(main.getAttribute("style")).toBe(before);
  });
});
