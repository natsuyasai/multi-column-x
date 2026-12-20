// @vitest-environment-options { "url": "https://x.com/home" }
//
// compose_only.ts は IIFE のため import 時に実行され、/home のインライン投稿フォーム
// 以外をスポットライトCSS（data 属性 + 注入 style）で隠す副作用を登録する。
// 再適用関数を window.__multiColumnX.applyComposeOnly として公開しているため、
// テストは DOM を組んでからこれを呼び、どの要素が隠されるかを検証する。
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";

// 新旧 DOM の要素特定の共有ハブ（window.__mcxXDom）。投稿欄の FAB・タイムラインのセルの特定に使う
import "./x_dom";
import {
  buildAppFrame,
  buildHomeNarrow,
  buildHomeWide,
} from "./x_dom_test_dom";

const HIDDEN_ATTR = "data-mcx-compose-hidden";
const FAB_SELECTOR = '[data-testid="FloatingActionButtons_Tweet_Button"]';

function isHidden(id: string): boolean {
  return !!document.getElementById(id)?.hasAttribute(HIDDEN_ATTR);
}

// /home の投稿フォーム周辺を模した DOM を組む。
// body 直下: sidebar / appRoot(...composer...) / (任意で)toast レイヤ。
function buildHomeDom(options: { withToast?: boolean } = {}): void {
  const toast = options.withToast
    ? '<div id="toastWrap"><div data-testid="toast">ポストを送信しました。</div></div>'
    : "";
  document.body.innerHTML = `
    <div id="sidebar">sidebar</div>
    <div id="appRoot">
      <div data-testid="primaryColumn">
        <div id="htl">
          <div id="header">header</div>
          <div id="composer">
            <div id="ta" data-testid="tweetTextarea_0" role="textbox"></div>
            <button data-testid="tweetButtonInline">Post</button>
          </div>
          <div id="timeline"><div data-testid="cellInnerDiv">tweet</div></div>
        </div>
      </div>
    </div>
    ${toast}
  `;
}

/** 表示判定（getClientRects）を、hidden の要素とその子孫だけ「表示されていない」にするスタブにする。 */
function stubShown(hidden: Element[]): void {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
    this: Element,
  ) {
    const isHidden = hidden.some((el) => el.contains(this));
    return (isHidden ? [] : [{}]) as unknown as DOMRectList;
  });
}

describe("inject/compose_only", () => {
  beforeAll(async () => {
    await import("./compose_only");
  });

  beforeEach(() => {
    document.body.innerHTML = "";
    // jsdom はレイアウトを持たず getClientRects が常に空になるため、既定ではすべて表示されている扱いにする
    stubShown([]);
  });

  // /compose/post への pushState を行うテストがあるため、他テストの前提
  // （このファイルは https://x.com/home 固定）に影響しないよう毎回 /home に戻す。
  afterEach(() => {
    history.pushState(null, "", "/home");
    vi.restoreAllMocks();
  });

  it("投稿フォーム領域だけ残し、ヘッダー・タイムライン・サイドバーを隠す", () => {
    buildHomeDom();

    window.__multiColumnX.applyComposeOnly!();

    // 経路外の兄弟は隠れる
    expect(isHidden("header")).toBe(true);
    expect(isHidden("timeline")).toBe(true);
    expect(isHidden("sidebar")).toBe(true);
    // 投稿フォーム領域とその配下・経路上の祖先は隠れない
    expect(isHidden("composer")).toBe(false);
    expect(isHidden("ta")).toBe(false);
    expect(isHidden("htl")).toBe(false);
    expect(isHidden("appRoot")).toBe(false);
  });

  it("投稿フォーム(tweetTextarea_0)が見つからない場合は何も隠さない", () => {
    document.body.innerHTML = '<div id="x">a</div><div id="y">b</div>';

    window.__multiColumnX.applyComposeOnly!();

    expect(document.querySelectorAll(`[${HIDDEN_ATTR}]`).length).toBe(0);
  });

  it("完了トーストを含む枝は隠さない（whitelist）", () => {
    buildHomeDom({ withToast: true });

    window.__multiColumnX.applyComposeOnly!();

    expect(isHidden("sidebar")).toBe(true);
    expect(isHidden("toastWrap")).toBe(false);
  });

  it("非描画要素(script/style等)は隠さない（churn防止）", () => {
    buildHomeDom();
    // X が高頻度で付け外しする類の非描画要素を body 直下に追加。
    const script = document.createElement("script");
    script.id = "someScript";
    document.body.appendChild(script);
    const style = document.createElement("style");
    style.id = "someStyle";
    document.body.appendChild(style);

    window.__multiColumnX.applyComposeOnly!();

    // 描画要素は隠すが、非描画要素は対象外（付け外しによる churn を防ぐ）
    expect(isHidden("sidebar")).toBe(true);
    expect(isHidden("someScript")).toBe(false);
    expect(isHidden("someStyle")).toBe(false);
  });

  it("再適用してもstyle要素を作り直さず内容も変えない（無限ループ防止）", () => {
    buildHomeDom();
    window.__multiColumnX.applyComposeOnly!();

    const style1 = document.getElementById("mcx-compose-only");
    const textNode1 = style1?.firstChild;
    expect(style1).not.toBeNull();

    // 再適用しても同一の style ノード・同一のテキストノードのまま
    // （textContent を再代入すると子ノードが差し替わり MutationObserver を自己再発火させる）。
    window.__multiColumnX.applyComposeOnly!();
    window.__multiColumnX.applyComposeOnly!();

    const style2 = document.getElementById("mcx-compose-only");
    expect(style2).toBe(style1);
    expect(style2?.firstChild).toBe(textNode1);
    expect(document.querySelectorAll("style#mcx-compose-only").length).toBe(1);
  });

  it("投稿フォームを特定できないときは前回の適用状態を保持する（点滅防止）", () => {
    buildHomeDom();
    // このケースは tweetTextarea_0 自体は存在するため、FAB フォールバックには
    // 入らないはずである。それを明示するため FAB を配置し click spy を仕込む。
    const fab = document.createElement("a");
    fab.setAttribute("data-testid", "FloatingActionButtons_Tweet_Button");
    fab.setAttribute("href", "/compose/post");
    document.body.appendChild(fab);
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();
    expect(isHidden("timeline")).toBe(true);
    expect(isHidden("sidebar")).toBe(true);

    // タイムラインの cellInnerDiv が一時的に消える（読込中を模擬）→ keep 特定不可
    document.querySelector('[data-testid="cellInnerDiv"]')?.remove();
    window.__multiColumnX.applyComposeOnly!();

    // 前回のマーカーが保持され、スポットライトが解除（点滅）しない
    expect(isHidden("timeline")).toBe(true);
    expect(isHidden("sidebar")).toBe(true);
    // textarea 自体は存在し続けているため FAB フォールバックには入らない
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("インライン投稿フォームがない場合、コンポーズFABを自動タップする", () => {
    document.body.innerHTML =
      '<a data-testid="FloatingActionButtons_Tweet_Button" href="/compose/post">ポストを作成</a>';
    const fab = document.querySelector(FAB_SELECTOR) as HTMLElement;
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("既に/compose/postに遷移済みの場合はFABを再タップしない", () => {
    document.body.innerHTML =
      '<a data-testid="FloatingActionButtons_Tweet_Button" href="/compose/post">ポストを作成</a>';
    const fab = document.querySelector(FAB_SELECTOR) as HTMLElement;
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);
    history.pushState(null, "", "/compose/post");

    window.__multiColumnX.applyComposeOnly!();

    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("FABが見つからない場合は何もしない（エラーにならない）", () => {
    document.body.innerHTML = '<div id="x">a</div>';

    expect(() => window.__multiColumnX.applyComposeOnly!()).not.toThrow();
    expect(document.querySelectorAll(`[${HIDDEN_ATTR}]`).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 新 DOM（刷新後の X）と表示判定
// ---------------------------------------------------------------------------

function q<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

function attrHidden(el: Element): boolean {
  return el.hasAttribute(HIDDEN_ATTR);
}

describe("inject/compose_only の新 DOM", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    stubShown([]);
  });

  afterEach(() => {
    history.pushState(null, "", "/home");
    vi.restoreAllMocks();
  });

  it("投稿カラムが新 DOM の投稿欄だけを残す", () => {
    document.body.appendChild(buildHomeWide());

    window.__multiColumnX.applyComposeOnly!();

    const composer = q("main form").parentElement!;
    expect(attrHidden(composer)).toBe(false);
    // 投稿欄以外（ヘッダー・タイムライン・左カラム）は隠れる
    expect(attrHidden(q("main header"))).toBe(true);
    expect(attrHidden(q("main section"))).toBe(true);
    expect(attrHidden(q("#app-frame > .grid > div:first-child"))).toBe(true);
    // 経路上の祖先は隠れない
    for (const selector of [
      "main",
      "main > div",
      ".col-start-2",
      "#app-frame",
    ]) {
      expect(attrHidden(q(selector))).toBe(false);
    }
  });

  it("タイムラインの section の中の role=status（新着ピル）があっても隠れる", () => {
    document.body.appendChild(
      buildAppFrame({ leftColumn: true, inlineComposer: true, pill: 3 }),
    );

    window.__multiColumnX.applyComposeOnly!();

    expect(q('section [role="status"]')).not.toBeNull();
    expect(attrHidden(q("main section"))).toBe(true);
  });

  it("main を含む枝の外の role=alert / role=status は投稿完了の通知として隠さない", () => {
    document.body.appendChild(buildHomeWide());
    const alertWrap = document.createElement("div");
    alertWrap.innerHTML = '<div role="alert">ポストを送信しました。</div>';
    const statusWrap = document.createElement("div");
    statusWrap.innerHTML = '<div role="status" aria-live="polite">done</div>';
    const other = document.createElement("div");
    document.body.append(alertWrap, statusWrap, other);

    window.__multiColumnX.applyComposeOnly!();

    expect(attrHidden(alertWrap)).toBe(false);
    expect(attrHidden(statusWrap)).toBe(false);
    expect(attrHidden(other)).toBe(true);
  });

  it("インライン投稿欄が非表示の狭い幅では下部の枝の FAB を押す", () => {
    document.body.appendChild(buildHomeNarrow());
    stubShown([q("main form").parentElement!]);
    const fab = q<HTMLButtonElement>(
      "#app-frame > .contents > .sticky > button",
    );
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(`[${HIDDEN_ATTR}]`).length).toBe(0);
  });

  it("表示されている textarea があれば FAB は押さない", () => {
    document.body.appendChild(buildHomeNarrow());
    const fab = q<HTMLButtonElement>(
      "#app-frame > .contents > .sticky > button",
    );
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();

    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("旧 DOM の tweetTextarea_0 も表示されていなければ FAB を押す", () => {
    document.body.innerHTML = `
      <div id="appRoot"><div id="composer"><div data-testid="tweetTextarea_0" role="textbox"></div></div>
      <div id="timeline"><div data-testid="cellInnerDiv">tweet</div></div></div>
      <a data-testid="FloatingActionButtons_Tweet_Button" href="/compose/post">ポストを作成</a>`;
    stubShown([q("#composer")]);
    const clickSpy = vi.fn();
    q(FAB_SELECTOR).addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("投稿画面の dialog 内の textarea を残してホームを隠す", () => {
    history.pushState(null, "", "/compose/post");
    document.body.appendChild(buildHomeNarrow());
    stubShown([q("main form").parentElement!]);
    const dialog = document.createElement("div");
    dialog.innerHTML =
      '<div role="dialog"><form><textarea></textarea></form></div>';
    document.body.appendChild(dialog);
    const fab = q<HTMLButtonElement>(
      "#app-frame > .contents > .sticky > button",
    );
    const clickSpy = vi.fn();
    fab.addEventListener("click", clickSpy);

    window.__multiColumnX.applyComposeOnly!();

    expect(attrHidden(q("#app-frame"))).toBe(true);
    expect(attrHidden(dialog)).toBe(false);
    expect(clickSpy).not.toHaveBeenCalled();
  });
});
