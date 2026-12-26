// mobile_area_hide.ts は IIFE のため import 時に実行される。
// applyHeaderHeightSync() は import 時（setup() 内の apply()）に即時実行される他、
// 共有DOM監視ハブ(dom_observer.ts、window.__mcxDomObserver)経由のDOM変化検知
// （rAFで1フレームにまとめられた後、100msデバウンス）でも再適用される。
// 公開 API が無いため、各テストは「import した／DOM を変化させた結果の副作用」として検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { BOTTOM_BAR_NAVIGATION_SELECTOR } from "./headerCustomizerTypes";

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

function addHeader(): HTMLElement {
  const header = document.createElement("header");
  header.setAttribute("role", "banner");
  document.body.appendChild(header);
  return header;
}

function addTablist(height: number): HTMLElement {
  const tablist = document.createElement("div");
  tablist.setAttribute("role", "tablist");
  Object.defineProperty(tablist, "offsetHeight", {
    value: height,
    configurable: true,
  });
  document.body.appendChild(tablist);
  return tablist;
}

function setConfig(config: Partial<MultiColumnXConfig>): void {
  window.__multiColumnXConfig = config as MultiColumnXConfig;
}

// #layers > (position:absolute な子2つを持つ div) という、applyLayersHide が
// 検出対象とする実DOM相当の最小構成を組み立てる。
// composeButton は投稿ボタン（a[href="/compose/post"]を子孫に持つ）、
// bottomBar はそれ以外のヘッダー要素（Home等のナビリンク）を模している。
function addLayersTarget(): {
  composeButton: HTMLElement;
  bottomBar: HTMLElement;
} {
  const layers = document.createElement("div");
  layers.id = "layers";
  document.body.appendChild(layers);

  const target = document.createElement("div");
  target.id = "target";
  layers.appendChild(target);

  const composeButton = document.createElement("div");
  composeButton.id = "composeButton";
  composeButton.style.position = "absolute";
  composeButton.innerHTML = '<a href="/compose/post">ポストを作成</a>';
  target.appendChild(composeButton);

  const bottomBar = document.createElement("div");
  bottomBar.id = "bottomBar";
  bottomBar.style.position = "absolute";
  bottomBar.innerHTML = '<a href="/home">ホーム</a>';
  target.appendChild(bottomBar);

  return { composeButton, bottomBar };
}

async function importMobileAreaHide(): Promise<void> {
  vi.resetModules();
  delete (window as unknown as { __mcxDomObserver?: unknown }).__mcxDomObserver;
  await import("./dom_observer");
  await import("./mobile_area_hide");
}

// apply() の再実行は MutationObserver 通知（マイクロタスク）→ 100ms デバウンス
// を経るため、実タイマーで十分に待ってから検証する。
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("inject/mobile_area_hide のapplyHeaderHeightSync", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("headerが存在しない場合は何もしない", async () => {
    addTablist(40);

    await importMobileAreaHide();

    const header = document.querySelector("header[role='banner']");
    expect(header).toBeNull();
  });

  it("tablistが存在しない場合は何もしない", async () => {
    const header = addHeader();

    await importMobileAreaHide();

    expect(header.style.height).toBe("");
  });

  it("tablistのoffsetheightが0の場合は何もしない", async () => {
    const header = addHeader();
    addTablist(0);

    await importMobileAreaHide();

    expect(header.style.height).toBe("");
  });

  it("tablistのoffsetheightがheaderのstyle.heightにimportant付きで反映される", async () => {
    const header = addHeader();
    addTablist(40);

    await importMobileAreaHide();

    expect(header.style.height).toBe("40px");
    expect(header.style.getPropertyPriority("height")).toBe("important");
  });

  it("既に同じ高さが設定されている場合はsetpropertyを再度呼ばない", async () => {
    const header = addHeader();
    addTablist(40);

    await importMobileAreaHide();
    expect(header.style.height).toBe("40px");

    const setPropertySpy = vi.spyOn(header.style, "setProperty");

    // DOM に変化を起こし MutationObserver 経由の再適用をトリガーするが、
    // tablist の高さは変わっていないため setProperty は呼ばれないはず
    document.body.appendChild(document.createElement("div"));
    await wait(150);

    expect(setPropertySpy).not.toHaveBeenCalled();
    expect(header.style.height).toBe("40px");
  });

  it("DOMの変化が続いていても最大500msほどで再適用される", async () => {
    const header = addHeader();
    const tablist = addTablist(40);
    await importMobileAreaHide();
    Object.defineProperty(tablist, "offsetHeight", {
      value: 60,
      configurable: true,
    });

    const startedAt = performance.now();
    while (performance.now() - startedAt < 900) {
      document.body.appendChild(document.createElement("div"));
      await wait(20);
    }

    expect(header.style.height).toBe("60px");
  });

  it("setup経由でMutationObserverによるDOM変化時にも再適用される", async () => {
    const header = addHeader();
    const tablist = addTablist(40);

    await importMobileAreaHide();
    expect(header.style.height).toBe("40px");

    // tablist の高さを変更してから DOM に変化を起こし、再適用をトリガーする
    Object.defineProperty(tablist, "offsetHeight", {
      value: 60,
      configurable: true,
    });
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(header.style.height).toBe("60px");
    });
  });
});

describe("inject/mobile_area_hide のapplyLayersHide", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("hideTweetInputEnabledがtrueのとき投稿ボタン要素を非表示にする", async () => {
    setConfig({ hideTweetInputEnabled: true, hideHeaderEnabled: false });
    const { composeButton } = addLayersTarget();

    await importMobileAreaHide();

    expect(composeButton.style.display).toBe("none");
    expect(composeButton.style.getPropertyPriority("display")).toBe(
      "important",
    );
  });

  it("hideTweetInputEnabledがfalseのとき投稿ボタン要素を非表示にしない", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: false });
    const { composeButton } = addLayersTarget();

    await importMobileAreaHide();

    expect(composeButton.style.display).toBe("");
  });

  it("hideHeaderEnabledがtrueのとき投稿ボタン以外の要素を非表示にする", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: true });
    const { bottomBar } = addLayersTarget();

    await importMobileAreaHide();

    expect(bottomBar.style.display).toBe("none");
    expect(bottomBar.style.getPropertyPriority("display")).toBe("important");
  });

  it("hideHeaderEnabledがfalseのとき投稿ボタン以外の要素を非表示にしない", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: false });
    const { bottomBar } = addLayersTarget();

    await importMobileAreaHide();

    expect(bottomBar.style.display).toBe("");
  });

  it("両方falseのときどちらも非表示にしない", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: false });
    const { composeButton, bottomBar } = addLayersTarget();

    await importMobileAreaHide();

    expect(composeButton.style.display).toBe("");
    expect(bottomBar.style.display).toBe("");
  });

  it("設定が未指定のときデフォルトで両方非表示にする", async () => {
    const { composeButton, bottomBar } = addLayersTarget();

    await importMobileAreaHide();

    expect(composeButton.style.display).toBe("none");
    expect(bottomBar.style.display).toBe("none");
  });

  it("position:absoluteな子要素が1つ以下のdivは対象外のまま", async () => {
    setConfig({ hideTweetInputEnabled: true, hideHeaderEnabled: true });

    const layers = document.createElement("div");
    layers.id = "layers";
    document.body.appendChild(layers);

    const target = document.createElement("div");
    target.id = "target";
    layers.appendChild(target);

    const onlyChild = document.createElement("div");
    onlyChild.id = "onlyChild";
    onlyChild.style.position = "absolute";
    onlyChild.innerHTML = '<a href="/compose/post">ポストを作成</a>';
    target.appendChild(onlyChild);

    await importMobileAreaHide();

    expect(onlyChild.style.display).toBe("");
  });

  it("hideTweetInputEnabledがtrueからfalseに変わったとき、非表示にしていた投稿ボタン要素を再表示する", async () => {
    setConfig({ hideTweetInputEnabled: true, hideHeaderEnabled: false });
    const { composeButton } = addLayersTarget();

    await importMobileAreaHide();
    expect(composeButton.style.display).toBe("none");

    window.__multiColumnXConfig = {
      hideTweetInputEnabled: false,
      hideHeaderEnabled: false,
    } as MultiColumnXConfig;
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(composeButton.style.display).toBe("");
    });
  });

  it("hideHeaderEnabledがtrueからfalseに変わったとき、非表示にしていたヘッダー要素を再表示する", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: true });
    const { bottomBar } = addLayersTarget();

    await importMobileAreaHide();
    expect(bottomBar.style.display).toBe("none");

    window.__multiColumnXConfig = {
      hideTweetInputEnabled: false,
      hideHeaderEnabled: false,
    } as MultiColumnXConfig;
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(bottomBar.style.display).toBe("");
    });
  });
});

describe("inject/mobile_area_hide の共有ハブ非存在時のフォールバック", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("window.__mcxDomObserverが存在しない場合でも、ローカルのMutationObserverでDOM変化に追従する", async () => {
    const header = addHeader();
    const tablist = addTablist(40);

    // 共有ハブ(dom_observer.ts)をimportせずに、ハブ不在の状態を再現する
    vi.resetModules();
    delete (window as unknown as { __mcxDomObserver?: unknown })
      .__mcxDomObserver;
    await import("./mobile_area_hide");
    expect(header.style.height).toBe("40px");

    Object.defineProperty(tablist, "offsetHeight", {
      value: 60,
      configurable: true,
    });
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(header.style.height).toBe("60px");
    });
  });
});

describe("inject/mobile_area_hide の狭い画面へ切り替えた後のレイアウト補正", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  // 実DOMと同じく、header と main の親はクラス指定で横並びになっている。
  function addRowLayout(): HTMLElement {
    const style = document.createElement("style");
    style.textContent = ".row { flex-direction: row; }";
    document.head.appendChild(style);

    const parent = document.createElement("div");
    parent.className = "row";
    parent.innerHTML = '<header role="banner"></header><main></main>';
    document.body.appendChild(parent);
    return parent;
  }

  function addBottomBar(): HTMLElement {
    const bottomBar = document.createElement("div");
    bottomBar.setAttribute("data-testid", "BottomBar");
    bottomBar.innerHTML = '<nav role="navigation"></nav>';
    document.body.appendChild(bottomBar);
    return bottomBar;
  }

  function flexDirectionOf(element: HTMLElement): string {
    return getComputedStyle(element).flexDirection;
  }

  it("BottomBar内にナビゲーションがあると横並びの親要素が縦並びになる", async () => {
    const parent = addRowLayout();
    addBottomBar();

    await importMobileAreaHide();

    expect(flexDirectionOf(parent)).toBe("column");
  });

  it("BottomBar内にナビゲーションがないと親要素は横並びのまま", async () => {
    const parent = addRowLayout();

    await importMobileAreaHide();

    expect(flexDirectionOf(parent)).toBe("row");
  });

  it("適用後にナビゲーションが現れるとスクリプトの再実行を待たず縦並びになる", async () => {
    const parent = addRowLayout();
    await importMobileAreaHide();

    addBottomBar();

    expect(flexDirectionOf(parent)).toBe("column");
  });

  it("ナビゲーションがなくなると横並びに戻る", async () => {
    const parent = addRowLayout();
    const bottomBar = addBottomBar();
    await importMobileAreaHide();
    expect(flexDirectionOf(parent)).toBe("column");

    bottomBar.remove();

    expect(flexDirectionOf(parent)).toBe("row");
  });

  it("ヘッダー非表示とツイート入力非表示がOFFでも縦並びになる", async () => {
    setConfig({ hideTweetInputEnabled: false, hideHeaderEnabled: false });
    const parent = addRowLayout();
    addBottomBar();

    await importMobileAreaHide();

    expect(flexDirectionOf(parent)).toBe("column");
  });

  it("挿入したcssの条件はbottombarのナビゲーションのセレクタ定数と一致する", async () => {
    await importMobileAreaHide();

    const style = document.getElementById("multi-column-x-narrow-layout-style");

    expect(style?.textContent).toContain(
      `body:has(${BOTTOM_BAR_NAVIGATION_SELECTOR})`,
    );
  });

  it("補正のstyleが削除されてもページの内容が変化すれば再挿入される", async () => {
    const parent = addRowLayout();
    addBottomBar();
    await importMobileAreaHide();

    document.getElementById("multi-column-x-narrow-layout-style")?.remove();
    expect(flexDirectionOf(parent)).toBe("row");
    document.body.appendChild(document.createElement("div"));

    await vi.waitFor(() => {
      expect(flexDirectionOf(parent)).toBe("column");
    });
  });
});

describe("inject/mobile_area_hide の安全領域の余白の打ち消し", () => {
  const SAFE_AREA_STYLE_ID = "multi-column-x-safe-area-reset-style";
  const SAFE_AREA_VARIABLES = [
    "--safe-area-top",
    "--safe-area-right",
    "--safe-area-bottom",
    "--safe-area-left",
  ];

  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("安全領域の4変数を0pxに上書きするstyleが1本挿入される", async () => {
    await importMobileAreaHide();

    const styles = document.querySelectorAll(`#${SAFE_AREA_STYLE_ID}`);

    expect(styles).toHaveLength(1);
    for (const name of SAFE_AREA_VARIABLES) {
      expect(styles[0].textContent).toContain(`${name}:0px !important`);
    }
  });

  it("ページの内容が変化してもstyleは重複して挿入されない", async () => {
    await importMobileAreaHide();

    document.body.appendChild(document.createElement("div"));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(document.querySelectorAll(`#${SAFE_AREA_STYLE_ID}`)).toHaveLength(1);
  });

  it("設定値に依存せず挿入される", async () => {
    window.__multiColumnXConfig = {
      hideTweetInputEnabled: false,
      hideHeaderEnabled: false,
    } as typeof window.__multiColumnXConfig;

    await importMobileAreaHide();

    expect(document.getElementById(SAFE_AREA_STYLE_ID)).not.toBeNull();
  });
});
