// return_to_last_read.ts は IIFE のため import 時に実行される。
// 純粋ロジック（return_to_last_read_logic.ts）は logic.test.ts 側で検証済みのため、
// ここでは DOM グルー（triggerReload のラップ・スナップショット記録・ボタン/トースト表示・
// ユーザースクロール検知・探索のDOM接続）のみを検証する。
// jsdom はレイアウトを持たないため getBoundingClientRect は要素ごとにスタブする。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";
import "./x_dom";
import {
  buildPost,
  buildTabList,
  buildTimelineSection,
} from "./x_dom_test_dom";

// --- テスト間の汚染防止 ---
// return_to_last_read.ts は import 時に window への addEventListener と
// （dom_observer ハブ不在時の）フォールバック MutationObserver を登録する。
// window / document は vitest のテスト間で使い回されるため、何もしなければ
// 前のテストで登録したリスナー・observer が残り続け、次のテストの DOM 変更にも
// （古いクロージャの state で）反応してテスト同士が干渉してしまう。
// mobile_area_hide.test.ts と同様に MutationObserver を追跡し、
// 加えて window.addEventListener も追跡して afterEach で確実に後片付けする。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

type ListenerEntry = {
  type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};
const addedListeners: ListenerEntry[] = [];
const originalAddEventListener = window.addEventListener.bind(window);
window.addEventListener = ((
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions,
) => {
  addedListeners.push({ type, listener, options });
  return originalAddEventListener(type, listener, options);
}) as typeof window.addEventListener;

// 写真復元の移植で history.pushState / replaceState をフックするため、
// テスト間でフックが積み重ならないよう afterEach で元の関数に戻す。
const originalPushState = history.pushState;
const originalReplaceState = history.replaceState;

/** かな・カタカナ・漢字を1文字でも含むか（英語表示の検証用） */
function containsJapanese(text: string): boolean {
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(text);
}

// --- DOM構築ヘルパー ---

function setElementRect(el: Element, rect: Partial<DOMRect>): void {
  (el as HTMLElement).getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
      ...rect,
    }) as DOMRect;
}

function addTablist(bottom = 53): HTMLElement {
  const tablist = document.createElement("div");
  tablist.setAttribute("role", "tablist");
  document.body.appendChild(tablist);
  setElementRect(tablist, { bottom });
  return tablist;
}

function addTab(
  tablist: HTMLElement,
  name: string,
  selected: boolean,
): HTMLElement {
  const tab = document.createElement("div");
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-selected", String(selected));
  tab.textContent = name;
  tablist.appendChild(tab);
  return tab;
}

function selectOnlyTab(tablist: HTMLElement, name: string): void {
  tablist.innerHTML = "";
  addTab(tablist, name, true);
}

function addSection(): HTMLElement {
  const section = document.createElement("section");
  section.setAttribute("aria-labelledby", "timeline");
  document.body.appendChild(section);
  return section;
}

/** section 配下に id 列（上から順）のタイムラインcellを構築する。既存の中身は消す。 */
function setTimeline(
  section: HTMLElement,
  ids: string[],
  options: { topStep?: number } = {},
): void {
  section.innerHTML = "";
  const topStep = options.topStep ?? 100;
  ids.forEach((id, index) => {
    const cell = document.createElement("div");
    cell.dataset.testid = "cellInnerDiv";
    const article = document.createElement("article");
    article.setAttribute("role", "article");
    const link = document.createElement("a");
    link.setAttribute("href", `/u/status/${id}`);
    link.appendChild(document.createElement("time"));
    article.appendChild(link);
    cell.appendChild(article);
    section.appendChild(cell);
    const top = index * topStep;
    setElementRect(cell, { top });
    setElementRect(article, { top });
  });
}

/** section 内のすべての cellInnerDiv に style.transform を設定する（仮想リストの描画位置の模擬）。 */
function setCellTransforms(section: HTMLElement, transform: string): void {
  section
    .querySelectorAll<HTMLElement>('[data-testid="cellInnerDiv"]')
    .forEach((cell) => {
      cell.style.transform = transform;
    });
}

// auto_reload.test.ts と同様に document.scrollingElement をダミー要素で差し替える。
const scrollingElementStub: {
  scrollTop: number;
  scrollHeight: number;
} = { scrollTop: 0, scrollHeight: 0 };

function setScrollTop(value: number): void {
  scrollingElementStub.scrollTop = value;
  Object.defineProperty(document, "scrollingElement", {
    value: scrollingElementStub,
    configurable: true,
  });
}

/** setScrollTop が上限でクランプされる（＝仮想リストの終端）スクロール要素スタブ。 */
function setClampedScrollingElement(
  initialAndMax: number,
  scrollHeight: number,
): void {
  let top = initialAndMax;
  const stub = {
    get scrollTop(): number {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.min(value, initialAndMax);
    },
    scrollHeight,
  };
  Object.defineProperty(document, "scrollingElement", {
    value: stub,
    configurable: true,
  });
}

function getButton(): HTMLButtonElement | null {
  return document.getElementById(
    "mcx-return-to-last-read",
  ) as HTMLButtonElement | null;
}

function isButtonVisible(): boolean {
  const btn = getButton();
  const container = document.getElementById(
    "mcx-return-to-last-read-container",
  );
  return !!btn && !!container && container.style.display !== "none";
}

function getToast(): HTMLElement | null {
  return document.getElementById("mcx-return-to-last-read-toast");
}

function getContainer(): HTMLElement | null {
  return document.getElementById("mcx-return-to-last-read-container");
}

function getCloseButton(): HTMLButtonElement | null {
  return document.getElementById(
    "mcx-return-to-last-read-close",
  ) as HTMLButtonElement | null;
}

async function importReturnToLastRead(
  options: {
    enabled?: boolean;
    scrollPosRestoreEnabled?: boolean;
    triggerReload?: ReturnType<typeof vi.fn> | null;
    mobileSwipeAreaOffset?: number;
  } = {},
): Promise<{ triggerReloadMock: ReturnType<typeof vi.fn> | null }> {
  vi.resetModules();
  delete (window as unknown as { __mcxDomObserver?: unknown }).__mcxDomObserver;

  const triggerReloadMock =
    options.triggerReload === null ? null : (options.triggerReload ?? vi.fn());
  window.__multiColumnX = (triggerReloadMock
    ? { triggerReload: triggerReloadMock }
    : {}) as Partial<MultiColumnXAPI> as MultiColumnXAPI;
  window.__multiColumnXConfig = {
    returnToLastReadEnabled: options.enabled ?? false,
    scrollPosRestoreEnabled: options.scrollPosRestoreEnabled ?? false,
    mobileSwipeAreaOffset: options.mobileSwipeAreaOffset,
  } as MultiColumnXConfig;

  await import("./return_to_last_read");
  return { triggerReloadMock };
}

describe("inject/return_to_last_read", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    history.replaceState(null, "", "/home");
    setScrollTop(0);
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    addedListeners.forEach(({ type, listener, options }) => {
      window.removeEventListener(type, listener, options);
    });
    addedListeners.length = 0;
    history.pushState = originalPushState;
    history.replaceState = originalReplaceState;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("読み込み", () => {
    it("triggerReloadが存在しない状態で読み込んでも例外にならない", async () => {
      addTablist();
      addSection();

      await expect(
        importReturnToLastRead({ enabled: true, triggerReload: null }),
      ).resolves.not.toThrow();
    });
  });

  describe("設定OFF時の表示", () => {
    it("設定がOFFのときは更新で新着が入っても戻るボタンが表示されない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: false });

      window.__multiColumnX.triggerReload?.();
      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });
  });

  describe("基準の記録", () => {
    it("更新の直前に先頭から広告を除いた最大5件の投稿を基準として記録する", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      // 先頭にいる状態で 7 件表示（先頭5件が基準候補になる）
      setTimeline(section, ["1", "2", "3", "4", "5", "6", "7"]);

      const { triggerReloadMock } = await importReturnToLastRead({
        enabled: true,
      });

      // triggerReload(true) が実行される瞬間、DOM は仮想リストで深い位置の内容
      // （基準にならないはずの別の投稿群）しか表示していない状態を模す。
      setScrollTop(500);
      setTimeline(section, ["901", "902", "903"]);

      window.__multiColumnX.triggerReload?.(true);

      expect(triggerReloadMock).toHaveBeenCalledWith(true);

      // 更新後、先頭が「最後に先頭で見た並び」と完全一致するなら新着扱いにならない
      // （もし深い位置の内容 901/902/903 が誤って基準にされていたら、以下は新着扱いされ
      // 　ボタンが表示されてしまう）
      setScrollTop(0);
      setTimeline(section, ["1", "2", "3", "4", "5"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });

    it("先頭へ戻した直後に深い位置のセルしか描画されていないときは基準の候補を更新しない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();
      // この時点で基準は [11..15]、先頭に新着も無いのでボタンは非表示のまま。
      expect(isButtonVisible()).toBe(false);

      // triggerReload(true) で scrollTop は 0 になった直後だが、仮想リストはまだ
      // 深い位置のセル（translateY が 0px でない）しか描画できていない状態を模す。
      setScrollTop(0);
      setTimeline(section, ["901", "902", "903"]);
      setCellTransforms(section, "translateY(1200px)");
      window.dispatchEvent(new Event("scroll"));

      // 先頭セル未描画のときに誤って [901,902,903] を先頭候補として取り込むと、
      // 基準 [11..15] と比較して新着扱い（hasNewPostsAbove）となりボタンが
      // 一瞬誤表示されてしまう。ここでは表示されないことを確認する。
      expect(isButtonVisible()).toBe(false);
    });

    it("自動更新がスクロール中に呼ばれても、基準が未消化なら基準は変わらない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });

      window.__multiColumnX.triggerReload?.();

      // ユーザーがスクロールしている最中に自動更新の triggerReload() が再度呼ばれる。
      // この時点で先頭のスナップショットが（本来ありえないが）別の内容に変わっていても、
      // 基準が未消化（consumed=false）なので上書きされてはならない。
      setScrollTop(0);
      setTimeline(section, ["901", "902", "903", "904", "905"]);
      window.dispatchEvent(new Event("scroll")); // topSnapshot を 901... に更新させる
      setScrollTop(300); // スクロール中
      window.__multiColumnX.triggerReload?.();

      // 基準が元の 1〜5 のまま保たれていれば、先頭が 1〜5 のままの更新では新着扱いされない
      setScrollTop(0);
      setTimeline(section, ["1", "2", "3", "4", "5"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });

    it("ラップ後も元のtriggerReloadが同じ引数で1回ずつ呼ばれる", async () => {
      addTablist();
      addSection();
      const { triggerReloadMock } = await importReturnToLastRead({
        enabled: true,
      });

      window.__multiColumnX.triggerReload?.();
      window.__multiColumnX.triggerReload?.(true);

      expect(triggerReloadMock).toHaveBeenCalledTimes(2);
      expect(triggerReloadMock).toHaveBeenNthCalledWith(1, undefined);
      expect(triggerReloadMock).toHaveBeenNthCalledWith(2, true);
    });
  });

  describe("タブ切り替え", () => {
    it("別のタブに切り替えると基準が破棄される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // 新着が入れば表示されることを一度確認しておく
      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // 別タブへ切り替え
      selectOnlyTab(tablist, "フォロー中");
      setTimeline(section, ["200", "300"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);

      // 破棄後は、旧基準に対して新着扱いになるはずだった並びを戻しても表示されない
      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);
    });

    it("タブバーが一時的に見つからないときは基準を破棄しない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // タブバーが再描画中で一時的に見つからない（currentTabName() が null になる）状態を模す。
      tablist.innerHTML = "";
      window.dispatchEvent(new Event("scroll"));

      // タブが復帰する
      addTab(tablist, "おすすめ", true);

      // 基準が破棄されていなければ、基準に無い内容が先頭に来たとき新着扱いされ
      // ボタンが表示される（基準が破棄されていた場合は anchorIds が null のため
      // topUpdated が無視され、ボタンは表示されないままになる）。
      setTimeline(section, ["21", "22", "23", "24", "25"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
    });
  });

  describe("タブ切り替え直後の基準", () => {
    const A = ["11", "12", "13"];
    const B = ["21", "22", "23"];

    async function setUpTabs(): Promise<{
      show: (tab: string, ids: string[]) => void;
      reloadThenShow: (ids: string[]) => boolean;
    }> {
      const tablist = addTablist();
      addTab(tablist, "A", true);
      const section = addSection();
      setTimeline(section, A);
      await importReturnToLastRead({ enabled: true });
      const show = (tab: string, ids: string[]): void => {
        selectOnlyTab(tablist, tab);
        setTimeline(section, ids);
        window.dispatchEvent(new Event("scroll"));
      };
      return {
        show,
        // 更新して基準を記録し、次の一覧でボタンが出るか（出なければ基準が無いか、新着が無い）
        reloadThenShow: (ids) => {
          window.__multiColumnX.triggerReload?.();
          setTimeline(section, ids);
          window.dispatchEvent(new Event("scroll"));
          return isButtonVisible();
        },
      };
    }

    it("前のタブの一覧が残っている間は、それを基準にしない", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", A);

      expect(reloadThenShow(B)).toBe(false);
    });

    it("一覧が切り替わった後は、新しいタブの投稿を基準にする", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", A);
      show("B", B);

      expect(reloadThenShow(["29", ...B])).toBe(true);
    });

    it("続けて別のタブへ移っても、残っている最初のタブの一覧を基準にしない", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", A);
      show("C", A);

      expect(reloadThenShow(["31", "32"])).toBe(false);
    });

    it("一覧が切り替わる前に元のタブへ戻ったら、そのまま基準にする", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", A);
      show("A", A);

      expect(reloadThenShow(["19", ...A])).toBe(true);
    });

    it("切り替わった後に元のタブへ戻ったら、残っている一覧を基準にしない", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", B);
      show("A", B);

      expect(reloadThenShow(A)).toBe(false);
    });

    it("2つのタブの先頭が同じでも、5秒たてば基準にする", async () => {
      const { show, reloadThenShow } = await setUpTabs();
      show("B", A);
      const later = Date.now() + 5000;
      vi.spyOn(Date, "now").mockReturnValue(later);
      show("B", A);

      expect(reloadThenShow(["19", ...A])).toBe(true);
    });
  });

  describe("探索の中断", () => {
    it.each<[string, () => void]>([
      ["ホームを離れた", () => history.replaceState(null, "", "/explore")],
      [
        "別のタブへ切り替えた",
        () =>
          selectOnlyTab(
            document.querySelector('[role="tablist"]') as HTMLElement,
            "フォロー中",
          ),
      ],
      [
        "カラムが非表示になった",
        () => vi.spyOn(document, "hidden", "get").mockReturnValue(true),
      ],
    ])("%sら、位置を動かすのをやめる", async (_name, interrupt) => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13"]);
      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();
      setTimeline(section, ["101", "11", "12"]);
      window.dispatchEvent(new Event("scroll"));
      setTimeline(section, ["901"]);

      vi.useFakeTimers();
      getButton()?.click();
      await vi.advanceTimersByTimeAsync(200);
      interrupt();
      const stoppedAt = document.scrollingElement?.scrollTop;
      expect(stoppedAt).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(5000);

      expect(document.scrollingElement?.scrollTop).toBe(stoppedAt);
      expect(getToast()).toBeNull();
    });
  });

  describe("新着検知でのボタン表示", () => {
    it("更新で基準より上に新しい投稿が入ったとき戻るボタンが表示される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      const btn = getButton();
      expect(btn).not.toBeNull();
      expect(btn?.style.display).not.toBe("none");
      expect(btn?.textContent).toBe("↓ 前回の続きへ");
      expect(btn?.getAttribute("aria-label")).toBe("前回の続きへ戻る");
    });
  });

  describe("閉じるボタン", () => {
    it("閉じるボタンの×が中央に表示されるようdisplay:flexが設定される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      const closeBtn = getCloseButton();
      expect(closeBtn).not.toBeNull();
      expect(closeBtn?.style.display).toBe("flex");
      expect(closeBtn?.style.alignItems).toBe("center");
      expect(closeBtn?.style.justifyContent).toBe("center");
      expect(closeBtn?.style.padding).toBe("0px");
      expect(closeBtn?.style.lineHeight).toBe("1");
    });

    it("閉じるボタンと戻るボタンはタップしやすい48px以上の大きさで表示される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      const closeBtn = getCloseButton();
      expect(closeBtn?.style.width).toBe("48px");
      expect(closeBtn?.style.height).toBe("48px");
      const btn = document.getElementById("mcx-return-to-last-read");
      expect(btn?.style.minHeight).toBe("48px");
    });

    it("カラム幅が狭くても戻るボタンの文言は改行されず1行で表示される", async () => {
      // left:50% の固定配置は縮小幅が画面幅の半分に制限されるため、
      // 幅を内容に合わせ、文言を折り返さないことで 1 行に収める。
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      const container = getContainer();
      expect(container?.style.width).toBe("max-content");
      expect(container?.style.maxWidth).toBe("calc(-16px + 100vw)");
      const btn = getButton();
      expect(btn?.style.whiteSpace).toBe("nowrap");
      expect(btn?.style.overflow).toBe("hidden");
      expect(btn?.style.textOverflow).toBe("ellipsis");
    });

    it("戻るボタンが表示されているときはその隣に閉じるボタンが表示される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
      const container = getContainer();
      const btn = getButton();
      const closeBtn = getCloseButton();
      expect(container).not.toBeNull();
      expect(closeBtn).not.toBeNull();
      expect(container?.contains(btn as Node)).toBe(true);
      expect(container?.contains(closeBtn as Node)).toBe(true);
      expect(btn?.nextElementSibling).toBe(closeBtn);
      expect(closeBtn?.style.display).not.toBe("none");
      expect(closeBtn?.getAttribute("aria-label")).toBe(
        "前回の続きへ戻るボタンを閉じる",
      );
    });

    it("閉じるボタンを押すと戻らずにボタンが消える", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      setScrollTop(42);
      const closeBtn = getCloseButton();
      closeBtn?.click();

      expect(document.scrollingElement?.scrollTop).toBe(42);
      expect(isButtonVisible()).toBe(false);
    });

    it("閉じるボタンで閉じた後の更新では新しい基準を記録する", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      getCloseButton()?.click();
      expect(isButtonVisible()).toBe(false);

      // 先頭が N1, N2, A, B, C の順になっている状態で更新する
      setScrollTop(0);
      setTimeline(section, ["n1", "n2", "1", "2", "3"]);
      window.dispatchEvent(new Event("scroll"));
      window.__multiColumnX.triggerReload?.();

      // 新しい基準（N1, N2, A, B, C）と完全一致する並びでは新着扱いされない
      // （もし基準が更新されておらず旧基準のままなら新着扱いされてしまう）
      setTimeline(section, ["n1", "n2", "1", "2", "3"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);
    });

    it("戻る位置を探している間は閉じるボタンを押せない", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);
      expect(getCloseButton()?.disabled).toBe(false);

      // 探索対象がどこにもヒットしないタイムラインへ変え、これ以上スクロールできない
      // 状態（仮想リスト終端）を模す。探索中は打ち切りまで待たずに disabled を確認する。
      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      vi.useFakeTimers();
      const btn = getButton();
      btn?.click();
      await vi.advanceTimersByTimeAsync(0);

      // 探索中は閉じるボタンを押せない
      expect(getCloseButton()?.disabled).toBe(true);

      // クリックしても消化されない（無効化されているため、実際のブラウザでは
      // クリックイベント自体が発火しないが、ここでは disabled 状態のみ検証する）
      await vi.advanceTimersByTimeAsync(3300);
    }, 15000);
  });

  describe("/home以外のパス", () => {
    it("/home以外のpathnameではボタンが表示されない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      history.replaceState(null, "", "/notifications");
      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });
  });

  describe("ユーザースクロールによる消化", () => {
    // extractArticleStatusId は href の数字部分しか status ID として拾わないため
    // （auto_reload.ts と同じ規則）、ここでは基準・新着とも数字文字列の ID を使う。
    // 基準: 11(A)〜16(F)、新着: 101(N1)。
    it("自分でスクロールして基準投稿を画面に表示すると戻るボタンが消える", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15", "16"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // 新着が先頭に入る
      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // ユーザーがキー操作でスクロールし、基準内で連続する2件 "11","12"（scanReturnTarget が
      // run と判定するための最小構成）が画面内（headerOffset=53 <= top < innerHeight）に入る。
      // "11" 単独では scanReturnTarget は "run" ではなく "none"（singles）を返し、
      // targetSeenByUser は run のときしか dispatch されない仕様のため、隣接する "12" も必要。
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      setScrollTop(200);
      setTimeline(section, ["101", "11", "12", "13", "14"], { topStep: 200 });
      const articles = section.querySelectorAll("article");
      setElementRect(articles[0], { top: -100 }); // 101: 画面外（上）
      setElementRect(articles[1], { top: 100 }); // 11: 画面内
      setElementRect(articles[2], { top: 300 }); // 12: 画面内

      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });

    it("ユーザー入力の無いスクロール（自前のscrollTop代入）では消化されない", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // ユーザー入力を発火させずに scrollTop だけ変え、基準先頭 "11" を画面内に置く
      setScrollTop(200);
      section.innerHTML = "";
      setTimeline(section, ["101", "11", "12", "13", "14"], { topStep: 200 });
      // "11" (index1) の top を viewport 内に上書き
      const articleA = section.querySelectorAll("article")[1];
      setElementRect(articleA, { top: 100 });
      window.dispatchEvent(new Event("scroll"));

      // ユーザー入力が無いため消化されず、ボタンは表示されたまま
      expect(isButtonVisible()).toBe(true);
    });

    it("自分でスクロールして基準投稿を画面に表示した後の更新では新しい基準を記録する", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // ユーザー操作で "11" を画面内に表示 → 消化される
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      setScrollTop(200);
      section.innerHTML = "";
      setTimeline(section, ["101", "11", "12", "13", "14"], { topStep: 200 });
      const articleA = section.querySelectorAll("article")[1];
      setElementRect(articleA, { top: 100 });
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);

      // 先頭に戻って更新すると、新しい基準（21〜25）が記録される
      setScrollTop(0);
      setTimeline(section, ["21", "22", "23", "24", "25"]);
      window.dispatchEvent(new Event("scroll"));
      window.__multiColumnX.triggerReload?.();

      // 新しい基準と完全一致する並びでは新着扱いされない
      // （もし基準が更新されておらず旧基準 11〜15 のままなら、21〜25 は新着扱いされてしまう）
      setTimeline(section, ["21", "22", "23", "24", "25"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);
    });
  });

  describe("モバイルスワイプ切替領域との重なり補正", () => {
    it("戻るボタンの下端位置にスワイプ切替領域分の余白が追加される", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({
        enabled: true,
        mobileSwipeAreaOffset: 28,
      });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
      expect(getContainer()?.style.bottom).toBe("52px");
    });

    it("mobileSwipeAreaOffset未指定のとき戻るボタンの位置は従来通り(24px)である", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
      expect(getContainer()?.style.bottom).toBe("24px");
    });

    it("mobileSwipeAreaOffsetが0のとき戻るボタンの位置は従来通り(24px)である", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true, mobileSwipeAreaOffset: 0 });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
      expect(getContainer()?.style.bottom).toBe("24px");
    });

    it("見つからなかった通知もスワイプ切替領域分の余白が追加される", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({
        enabled: true,
        mobileSwipeAreaOffset: 28,
      });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      vi.useFakeTimers();
      const btn = getButton();
      btn?.click();

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(3300);

      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast?.style.bottom).toBe("52px");
    }, 15000);
  });

  describe("トーストの見た目", () => {
    it("カラム幅が狭くても見つからなかったことの表示は改行されず1行で表示される", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));

      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      vi.useFakeTimers();
      getButton()?.click();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(3300);

      const toast = getToast();
      expect(toast?.style.width).toBe("max-content");
      expect(toast?.style.maxWidth).toBe("calc(-16px + 100vw)");
      expect(toast?.style.whiteSpace).toBe("nowrap");
      expect(toast?.style.overflow).toBe("hidden");
      expect(toast?.style.textOverflow).toBe("ellipsis");
    }, 15000);
  });

  describe("探索: 見つからない場合", () => {
    it("基準の投稿がすべて見つからないときは元の位置に戻して見つからなかったことを表示する", async () => {
      // vi.useFakeTimers() は import（vite-node の動的 import 解決）を巻き込むと
      // 内部の実タイマー待ちがフェイク化されて解決しなくなるため、
      // import・DOM構築等の実時間処理を終えたあと、クリック直前で切り替える。
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // 新着が入りボタンが表示される
      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // 探索対象（11〜15）がどこにもヒットしないタイムラインに変え、
      // スクロール可能範囲を現在位置（300）でクランプする（＝これ以上進めない仮想リスト終端）
      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      vi.useFakeTimers();
      const btn = getButton();
      btn?.click();

      // クリック直後は探索中表示になる
      await vi.advanceTimersByTimeAsync(0);
      expect(btn?.textContent).toBe("探しています…");
      expect(btn?.disabled).toBe(true);

      // 探索の所要時間（初回待ち80ms + ステップ80ms×2 + 末尾での追加読み込み待ち上限3000ms）
      // だけ進める。vi.runAllTimersAsync() だとトースト非表示用の3000msタイマーまで
      // 一緒に消化してしまい、「見つからない表示」の検証ができなくなるため使わない。
      await vi.advanceTimersByTimeAsync(3300);

      // 元の位置（300）に戻っている
      expect(document.scrollingElement?.scrollTop).toBe(300);
      // トーストが表示される
      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast?.getAttribute("role")).toBe("status");
      expect(toast?.textContent).toBe("前回の位置が見つかりませんでした");
      expect(toast?.style.display).not.toBe("none");
      // ボタンは消える
      expect(isButtonVisible()).toBe(false);

      // 3000ms 経過するとトーストも消える
      await vi.advanceTimersByTimeAsync(3000);
      expect(toast?.style.display).toBe("none");
    }, 15000);
  });

  describe("先頭スナップショット更新・目視判定の境界条件", () => {
    it("先頭から離れた位置にいるときは基準候補の読み直しを行わない", async () => {
      const tablist = addTablist();
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // 新着が入りボタンが表示される
      setTimeline(section, ["100", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // 先頭から離れた位置（scrollTop > 1）で、先頭の内容が基準と完全一致する状態に
      // 戻っても、基準候補の読み直しは行われないため表示状態は変わらない
      setScrollTop(50);
      setTimeline(section, ["1", "2", "3", "4", "5"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
    });

    it("DOM変化による呼び出しでは、戻り先が画面内にあっても目視済みにしない", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15", "16"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // 直前にユーザー操作があった状態を作り、戻り先（run一致する "11"）が
      // 画面内にある状況を用意する
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      setScrollTop(200);
      setTimeline(section, ["101", "11", "12", "13", "14"], { topStep: 200 });
      const articles = section.querySelectorAll("article");
      setElementRect(articles[0], { top: -100 }); // 101: 画面外（上）
      setElementRect(articles[1], { top: 100 }); // 11: 画面内
      setElementRect(articles[2], { top: 300 }); // 12: 画面内

      // scroll イベントは発火させず、差し替えた DOM の変化の通知（source="dom"）を待つ
      await new Promise((resolve) => setTimeout(resolve, 0));

      // DOM変化による呼び出しでは目視済みにしないため、ボタンは表示されたまま
      expect(isButtonVisible()).toBe(true);
    });

    it("ユーザーのスクロールでも、戻り先が画面外なら目視済みにしない", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15", "16"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // ユーザー操作直後に、run一致する戻り先（"11"）が画面外（上端未満）にある
      // 状態でスクロールする
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      setScrollTop(200);
      setTimeline(section, ["101", "11", "12", "13", "14"], { topStep: 200 });
      const articles = section.querySelectorAll("article");
      setElementRect(articles[0], { top: -300 }); // 101
      setElementRect(articles[1], { top: -100 }); // 11: 画面外（上）
      setElementRect(articles[2], { top: 100 }); // 12: 画面内

      window.dispatchEvent(new Event("scroll"));

      // "11" が画面外なので目視済みにならず、ボタンは表示されたまま
      expect(isButtonVisible()).toBe(true);
    });

    it("探索中は先頭の基準候補を読み直さない", async () => {
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({ enabled: true });
      window.__multiColumnX.triggerReload?.();

      // 新着（101）が入り、先頭スナップショットは [101,11,12,13,14] になる
      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      // 探索対象（11〜15）がどこにもヒットしないタイムラインに変え、
      // スクロール可能範囲を現在位置（300）でクランプする（＝仮想リスト終端）
      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      vi.useFakeTimers();
      const btn = getButton();
      btn?.click();
      await vi.advanceTimersByTimeAsync(0);

      // 探索中（scrollTopは探索開始により0）に scroll イベントが発生しても、
      // 探索中は先頭スナップショットの読み直しを行わないはず。
      // ここで読み直しが起きると、[901] のみの1件が誤って先頭スナップショットとして
      // 記録されてしまう。
      window.dispatchEvent(new Event("scroll"));

      // 探索を終わらせる（見つからず notFound で終了する）
      await vi.advanceTimersByTimeAsync(3300);
      expect(isButtonVisible()).toBe(false);

      // 探索終了後に更新すると、探索中に読み直されていなければ元の
      // 先頭スナップショット [101,11,12,13,14] が基準として記録される
      window.__multiColumnX.triggerReload?.();
      setScrollTop(0);
      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));

      // 新しい基準と完全一致する並びのため新着扱いされない
      // （探索中に [901] のみへ読み直されていた場合、101 が基準に無いため
      // 新着扱いされてボタンが表示されてしまう）
      expect(isButtonVisible()).toBe(false);
    }, 15000);
  });

  describe("写真閲覧後の位置復元", () => {
    // 写真ページへの遷移で jsdom が実ナビゲーションを試みないよう、クリックの既定動作を止める。
    function preventLinkNavigation(): void {
      document.addEventListener("click", (e) => e.preventDefault());
    }

    function addPhotoLink(section: HTMLElement, id: string): HTMLAnchorElement {
      const article = Array.from(
        section.querySelectorAll('[role="article"]'),
      ).find((a) =>
        a.querySelector(`a[href="/u/status/${id}"]`),
      ) as HTMLElement;
      const link = document.createElement("a");
      link.setAttribute("href", `/u/status/${id}/photo/1`);
      article.appendChild(link);
      return link;
    }

    /** scrollTop 書き込みのたびに onSet を呼ぶスクロール要素スタブ。 */
    function setHookedScrollingElement(
      initial: number,
      onSet: (value: number) => void,
    ): { readonly scrollTop: number } {
      let top = initial;
      const stub = {
        get scrollTop(): number {
          return top;
        },
        set scrollTop(value: number) {
          top = value;
          onSet(value);
        },
        scrollHeight: 100000,
      };
      Object.defineProperty(document, "scrollingElement", {
        value: stub,
        configurable: true,
      });
      return stub;
    }

    /** 写真リンクをクリックして写真ページへ遷移する（その後にタイムラインの状態を整える）。 */
    function openPhoto(link: HTMLAnchorElement): void {
      link.click();
      history.pushState(null, "", "/u/status/5/photo/1");
    }

    /** ホームへ戻る（フェイクタイマーは戻る直前に有効化）。 */
    function returnHome(): void {
      vi.useFakeTimers();
      history.pushState(null, "", "/home");
    }

    it("ホームで写真を開いて戻ると、開いたツイートが画面上端に合わされる", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({
        enabled: true,
        scrollPosRestoreEnabled: true,
      });
      openPhoto(link);

      // 開いたツイート(5)は、スクロールして読み込まれる範囲より下にある
      const scroller = setHookedScrollingElement(400, (value) => {
        if (value >= 500) setTimeline(section, ["4", "5", "6"]);
        else setTimeline(section, ["1", "2", "3"]);
      });
      setTimeline(section, ["1", "2", "3"]);

      returnHome();
      await vi.advanceTimersByTimeAsync(1000);

      // 5 は 2 番目(top=100)、ヘッダー下端(53)に合わせるため +47
      expect(scroller.scrollTop).toBe(window.innerHeight + 47);
      // ボタンは出さず、見つからない通知も出ない
      expect(isButtonVisible()).toBe(false);
      expect(getToast()).toBeNull();
    }, 15000);

    it("戻った直後にタイムラインが未表示のときは、表示されるまで待ってから復元する", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      const scroller = setHookedScrollingElement(400, () => {});
      // 戻った直後はツイートが1件も表示されていない
      section.innerHTML = "";

      returnHome();
      await vi.advanceTimersByTimeAsync(1500);
      // 表示されるまでは補正しない（探索の開始＝scrollTop 0 への移動も起きない）
      expect(scroller.scrollTop).toBe(400);

      // ツイートが表示される（5 は先頭付近にあり、探索開始後すぐ見つかる）
      setTimeline(section, ["5", "6", "7"]);
      await vi.advanceTimersByTimeAsync(1000);

      // 5 は先頭(top=0)。ヘッダー下端(53)に合わせるため 0 + (0 - 53) = -53
      expect(scroller.scrollTop).toBe(-53);
    }, 15000);

    it("復元中に戻り先が見つからないときは通知を表示する", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      // 開いたツイート(5)はどこにも現れず、これ以上スクロールできない
      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);

      returnHome();
      await vi.advanceTimersByTimeAsync(3500);

      const toast = getToast();
      expect(toast).not.toBeNull();
      expect(toast?.textContent).toBe("前回の位置が見つかりませんでした");
      expect(toast?.style.display).not.toBe("none");
      // 元の位置に戻っている
      expect(document.scrollingElement?.scrollTop).toBe(300);
    }, 15000);

    it("復元中にユーザーがスクロール操作をすると探索を中断する", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      // 開いたツイートが見つからないまま探索が長く続く状況
      setTimeline(section, ["901"]);
      setScrollTop(0);

      returnHome();
      await vi.advanceTimersByTimeAsync(400);
      expect(document.scrollingElement?.scrollTop).toBeGreaterThan(0);

      // ユーザーがスクロール操作
      document.body.dispatchEvent(new Event("wheel", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(200);
      const stoppedAt = document.scrollingElement?.scrollTop;

      // 以降は自動でスクロールされず、通知も出ない
      await vi.advanceTimersByTimeAsync(5000);
      expect(document.scrollingElement?.scrollTop).toBe(stoppedAt);
      expect(getToast()).toBeNull();
    }, 15000);

    it("写真閲覧後のスクロール位置を復元する設定がOFFのときは戻っても位置を補正しない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: false });
      openPhoto(link);

      const writes: number[] = [];
      const scroller = setHookedScrollingElement(400, (v) => writes.push(v));
      setTimeline(section, ["901"]);

      returnHome();
      await vi.advanceTimersByTimeAsync(6000);

      expect(writes).toEqual([]);
      expect(scroller.scrollTop).toBe(400);
      expect(getToast()).toBeNull();
    }, 15000);

    it("ぼかし切替ボタンを押しただけでは写真閲覧後の復元対象が記録されない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.setAttribute("data-mcx-blur-toggle", "");
      link.appendChild(toggle);

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      toggle.click();
      history.pushState(null, "", "/u/status/5/photo/1");

      const writes: number[] = [];
      setHookedScrollingElement(400, (v) => writes.push(v));
      setTimeline(section, ["901"]);

      returnHome();
      await vi.advanceTimersByTimeAsync(6000);

      expect(writes).toEqual([]);
      expect(getToast()).toBeNull();
    }, 15000);

    it("復元探索は前回の続きへ戻るボタンの表示状態に影響しない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["11", "12", "13", "14", "15"]);

      await importReturnToLastRead({
        enabled: true,
        scrollPosRestoreEnabled: true,
      });
      window.__multiColumnX.triggerReload?.();

      // 新着が入り、戻るボタンが表示されている
      setTimeline(section, ["101", "11", "12", "13", "14"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);
      const link = addPhotoLink(section, "12");

      // 開いたツイートは見つからない（探索に時間がかかる）状況にする
      link.click();
      history.pushState(null, "", "/u/status/12/photo/1");
      setTimeline(section, ["901"]);
      setClampedScrollingElement(300, 300);
      returnHome();

      // 復元の最中も「探しています…」にならず、ボタンは表示されたまま
      await vi.advanceTimersByTimeAsync(300);
      expect(isButtonVisible()).toBe(true);
      expect(getButton()?.textContent).toBe("↓ 前回の続きへ");
      expect(getButton()?.disabled).toBe(false);

      // 復元が終わっても表示状態は変わらない
      await vi.advanceTimersByTimeAsync(3500);
      expect(getToast()?.textContent).toBe("前回の位置が見つかりませんでした");
      expect(isButtonVisible()).toBe(true);
      expect(getButton()?.textContent).toBe("↓ 前回の続きへ");
    }, 15000);

    it("待機中にユーザーがスクロール操作をするとタイムライン表示後も位置を補正しない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      const writes: number[] = [];
      const scroller = setHookedScrollingElement(400, (v) => writes.push(v));
      section.innerHTML = "";

      returnHome();
      await vi.advanceTimersByTimeAsync(300);
      document.body.dispatchEvent(new Event("wheel", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(200);

      // ユーザー操作の後でタイムラインが表示される
      setTimeline(section, ["5", "6", "7"]);
      await vi.advanceTimersByTimeAsync(6000);

      expect(writes).toEqual([]);
      expect(scroller.scrollTop).toBe(400);
      expect(getToast()).toBeNull();
    }, 15000);

    it("待機中にホーム以外へ遷移したら復元しない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      const writes: number[] = [];
      const scroller = setHookedScrollingElement(400, (v) => writes.push(v));
      section.innerHTML = "";

      returnHome();
      await vi.advanceTimersByTimeAsync(300);
      // ホーム以外（通知ページ）へ移動してから、ホーム相当の一覧が表示される
      history.pushState(null, "", "/notifications");
      setTimeline(section, ["5", "6", "7"]);
      await vi.advanceTimersByTimeAsync(6000);

      expect(writes).toEqual([]);
      expect(scroller.scrollTop).toBe(400);
      expect(getToast()).toBeNull();
    }, 15000);

    it("5秒経ってもタイムラインが表示されなければ探索せず通知も出さない", async () => {
      preventLinkNavigation();
      const tablist = addTablist(53);
      addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["3", "4", "5"]);
      const link = addPhotoLink(section, "5");

      await importReturnToLastRead({ scrollPosRestoreEnabled: true });
      openPhoto(link);

      const writes: number[] = [];
      const scroller = setHookedScrollingElement(400, (v) => writes.push(v));
      section.innerHTML = "";

      returnHome();
      await vi.advanceTimersByTimeAsync(5500);

      // 上限を過ぎてからタイムラインが表示されても補正しない
      setTimeline(section, ["5", "6", "7"]);
      await vi.advanceTimersByTimeAsync(3000);

      expect(writes).toEqual([]);
      expect(scroller.scrollTop).toBe(400);
      expect(getToast()).toBeNull();
    }, 15000);
  });

  describe("直接の更新操作での基準の記録", () => {
    /** section の末尾に、投稿を含まないセル内の「新着ピル」ボタンを追加する。 */
    function addPill(section: HTMLElement): HTMLButtonElement {
      const cell = document.createElement("div");
      cell.dataset.testid = "cellInnerDiv";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "新しいポストを表示";
      cell.appendChild(button);
      section.appendChild(cell);
      return button;
    }

    function touch(
      clientX: number,
      clientY: number,
    ): { clientX: number; clientY: number } {
      return { clientX, clientY };
    }

    function dispatchTouch(
      type: "touchstart" | "touchend",
      touches: { clientX: number; clientY: number }[],
      changedTouches: { clientX: number; clientY: number }[] = touches,
    ): void {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, "touches", { value: touches });
      Object.defineProperty(event, "changedTouches", { value: changedTouches });
      window.dispatchEvent(event);
    }

    /** 先頭 A..E(1..5) を表示した状態で、おすすめタブ選択中のホームカラムを用意する。 */
    async function setupHome(options: { enabled?: boolean } = {}): Promise<{
      tablist: HTMLElement;
      tab: HTMLElement;
      section: HTMLElement;
    }> {
      const tablist = addTablist();
      const tab = addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);
      await importReturnToLastRead({ enabled: options.enabled ?? true });
      return { tablist, tab, section };
    }

    /** 更新で先頭が N1,N2,A,B になった状態を作り、scroll で反映する。 */
    // タッチ操作は直近のユーザー入力として扱われ、基準が画面内に見えると消化されて
    // しまうため、基準側の投稿が画面外になるよう topStep を大きくできるようにする。
    function showNewPosts(section: HTMLElement, topStep = 100): void {
      setTimeline(section, ["101", "102", "1", "2"], { topStep });
      window.dispatchEvent(new Event("scroll"));
    }

    it("新着ピルを直接クリックして更新すると更新前の先頭が基準として記録される", async () => {
      const { section } = await setupHome();
      const pill = addPill(section);

      pill.click();
      showNewPosts(section);

      expect(isButtonVisible()).toBe(true);
    });

    it("新着ピルをクリックして新しい投稿が入ると戻るボタンが表示される", async () => {
      const { section } = await setupHome();
      const pill = addPill(section);

      pill.click();
      showNewPosts(section);

      expect(getButton()?.textContent).toBe("↓ 前回の続きへ");
      expect(getButton()?.getAttribute("aria-label")).toBe("前回の続きへ戻る");
      expect(getContainer()?.style.display).not.toBe("none");
    });

    it("表示言語を英語にするとボタンの文言とaria-labelが英語になり日本語を含まない", async () => {
      const { section } = await setupHome();
      const pill = addPill(section);
      pill.click();
      showNewPosts(section);
      try {
        window.__mcxI18n?.setLang("en");

        const texts = [
          getButton()?.textContent ?? "",
          getButton()?.getAttribute("aria-label") ?? "",
          getCloseButton()?.getAttribute("aria-label") ?? "",
        ];
        expect(texts).toEqual([
          "↓ Where you left off",
          "Back to where you left off",
          "Close the back-to-where-you-left-off button",
        ]);
        expect(texts.some(containsJapanese)).toBe(false);
      } finally {
        window.__mcxI18n?.setLang("ja");
      }
    });

    it("ボタン表示中に表示言語を切り替えると表示済みのボタンの文言も切り替わる", async () => {
      const { section } = await setupHome();
      const pill = addPill(section);
      pill.click();
      showNewPosts(section);
      try {
        expect(getButton()?.textContent).toBe("↓ 前回の続きへ");

        window.__mcxI18n?.setLang("en");
        expect(getButton()?.textContent).toBe("↓ Where you left off");
        expect(getButton()?.getAttribute("aria-label")).toBe(
          "Back to where you left off",
        );

        window.__mcxI18n?.setLang("ja");
        expect(getButton()?.textContent).toBe("↓ 前回の続きへ");
        expect(getButton()?.getAttribute("aria-label")).toBe(
          "前回の続きへ戻る",
        );
      } finally {
        window.__mcxI18n?.setLang("ja");
      }
    });

    it("選択中のタブを直接クリックして更新すると更新前の先頭が基準として記録される", async () => {
      const { tab, section } = await setupHome();

      tab.click();
      showNewPosts(section);

      expect(isButtonVisible()).toBe(true);
    });

    it("選択されていない別のタブをクリックしても基準は記録されず切り替え前の基準は破棄される", async () => {
      const { tablist, tab, section } = await setupHome();
      const other = addTab(tablist, "フォロー中", false);

      tab.click();
      showNewPosts(section);
      expect(isButtonVisible()).toBe(true);

      // 未選択タブのクリックは更新ではない（キャプチャ時点ではまだ選択されていない）
      other.click();
      selectOnlyTab(tablist, "フォロー中");
      setTimeline(section, ["201", "202", "203"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);

      // 切り替え前の基準は破棄されており、基準に無い並びが先頭に来ても表示されない
      setTimeline(section, ["900", "201", "202", "203"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(false);
    });

    it("先頭でのプルダウンで更新すると更新前の先頭が基準として記録される", async () => {
      const { section } = await setupHome();

      setScrollTop(0);
      dispatchTouch("touchstart", [touch(100, 100)]);
      dispatchTouch("touchend", [], [touch(105, 300)]);
      showNewPosts(section, 1000);

      expect(isButtonVisible()).toBe(true);
    });

    it("複数指のタッチでは基準を記録しない", async () => {
      const { section } = await setupHome();

      dispatchTouch("touchstart", [touch(100, 100), touch(200, 100)]);
      dispatchTouch("touchend", [], [touch(100, 300)]);
      showNewPosts(section, 1000);

      expect(isButtonVisible()).toBe(false);
    });

    it("引き下げ量が足りないタッチでは基準を記録しない", async () => {
      const { section } = await setupHome();

      dispatchTouch("touchstart", [touch(100, 100)]);
      dispatchTouch("touchend", [], [touch(100, 110)]);
      showNewPosts(section, 1000);

      expect(isButtonVisible()).toBe(false);
    });

    it("先頭でないスクロール位置から始まったタッチでは基準を記録しない", async () => {
      const { section } = await setupHome();

      setScrollTop(500);
      dispatchTouch("touchstart", [touch(100, 100)]);
      setScrollTop(0);
      dispatchTouch("touchend", [], [touch(100, 300)]);
      showNewPosts(section, 1000);

      expect(isButtonVisible()).toBe(false);
    });

    it("更新のショートカットキーで更新すると更新前の先頭が基準として記録される", async () => {
      const { section } = await setupHome();

      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: ".", bubbles: true }),
      );
      showNewPosts(section);

      expect(isButtonVisible()).toBe(true);
    });

    it("入力欄にフォーカスがある間のショートカットキーは基準を記録しない", async () => {
      const { section } = await setupHome();
      const input = document.createElement("input");
      const textarea = document.createElement("textarea");
      document.body.append(input, textarea);

      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: ".", bubbles: true }),
      );
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: ".", bubbles: true }),
      );
      showNewPosts(section);

      expect(isButtonVisible()).toBe(false);
    });

    it("基準を消化していないうちに直接更新しても基準は変わらない", async () => {
      const { tab, section } = await setupHome();

      tab.click();
      // 1回目の更新: 先頭が N1,N2,A,B になる
      showNewPosts(section);
      expect(isButtonVisible()).toBe(true);

      // 先頭の並びが変わった状態でもう一度直接更新する
      tab.click();
      window.dispatchEvent(new Event("scroll"));

      // 基準が最初の A..E のままなら、N1,N2,A,B は引き続き新着扱いになる
      // （基準が N1,N2,A,B に置き換わっていたら表示されなくなる）
      expect(isButtonVisible()).toBe(true);
    });

    it("戻るボタンで基準へ戻った後の直接更新では新しい基準を記録する", async () => {
      const { tab, section } = await setupHome();
      // 戻り先は連続2件の一致で見つかる基準 A..E
      tab.click();
      setTimeline(section, ["101", "1", "2", "3", "4"]);
      window.dispatchEvent(new Event("scroll"));
      expect(isButtonVisible()).toBe(true);

      vi.useFakeTimers();
      getButton()?.click();
      await vi.advanceTimersByTimeAsync(500);
      vi.useRealTimers();
      expect(isButtonVisible()).toBe(false);

      // 先頭へ戻って新しい並びで更新する
      setScrollTop(0);
      setTimeline(section, ["21", "22", "23", "24", "25"]);
      window.dispatchEvent(new Event("scroll"));
      tab.click();
      setTimeline(section, ["900", "21", "22", "23", "24"]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
    });

    it("本アプリの自動更新が新着ピルや選択中タブを自動でクリックしても基準は1回だけ記録される", async () => {
      const tablist = addTablist();
      const tab = addTab(tablist, "おすすめ", true);
      const section = addSection();
      setTimeline(section, ["1", "2", "3", "4", "5"]);
      const triggerReload = vi.fn(() => {
        // 更新が走り、先頭が差し替わってから合成クリックが発生する状況を模す
        setTimeline(section, ["101", "102", "1", "2"]);
        window.dispatchEvent(new Event("scroll"));
        addPill(section).click();
        tab.click();
      });
      await importReturnToLastRead({ enabled: true, triggerReload });

      window.__multiColumnX.triggerReload?.();

      expect(triggerReload).toHaveBeenCalledTimes(1);
      // 基準が最初のスナップショット A..E のままなら新着として表示される
      expect(isButtonVisible()).toBe(true);
    });

    it("戻るボタンで基準を探している間の直接操作は基準を変えない", async () => {
      const { tab, section } = await setupHome();
      tab.click();
      showNewPosts(section);
      expect(isButtonVisible()).toBe(true);

      // 閉じて消化済みにする（基準は残るが新しい基準を記録できる状態）
      getCloseButton()?.click();
      expect(isButtonVisible()).toBe(false);

      // 探索を開始する（非表示のボタンを直接押す）。基準がどこにも見つからず末尾まで
      // 探索が続く状況にして、探索中に直接更新し、その後ユーザー操作で中断する。
      setClampedScrollingElement(300, 300);
      vi.useFakeTimers();
      getButton()?.click();
      await vi.advanceTimersByTimeAsync(0);
      setTimeline(section, ["901"]);
      await vi.advanceTimersByTimeAsync(10);
      expect(getButton()?.textContent).toBe("探しています…");
      tab.click();
      await vi.advanceTimersByTimeAsync(10);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      await vi.advanceTimersByTimeAsync(500);
      vi.useRealTimers();

      // 探索中の直接更新が基準として記録されていたら、以下の並びは新着として表示される
      setScrollTop(0);
      // 直前のキー操作がユーザー入力として扱われるため、基準側が画面内に見えて
      // 消化されないよう topStep を大きくして画面外に置く。
      setTimeline(section, ["900", "101", "102", "1", "2"], { topStep: 1000 });
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    }, 15000);

    it("ホーム以外のページで更新操作をしても基準は記録されない", async () => {
      const { tab, section } = await setupHome();

      history.replaceState(null, "", "/search");
      tab.click();
      history.replaceState(null, "", "/home");
      showNewPosts(section);

      expect(isButtonVisible()).toBe(false);
    });

    it("更新操作ではない要素をクリックしても基準は記録されない", async () => {
      const { section } = await setupHome();
      const postButton = document.createElement("button");
      postButton.type = "button";
      section.querySelector("article")?.appendChild(postButton);
      const plain = document.createElement("div");
      document.body.appendChild(plain);

      postButton.click();
      plain.click();
      showNewPosts(section, 1000);

      expect(isButtonVisible()).toBe(false);
    });

    it("設定がOFFのときは直接更新しても戻るボタンが表示されない", async () => {
      const { tab, section } = await setupHome({ enabled: false });

      tab.click();
      showNewPosts(section);

      expect(isButtonVisible()).toBe(false);
    });
  });

  describe("新しい X の画面", () => {
    /** 新 DOM のタイムライン（section ul > li > div[role=article]）を ids の並びで作り直す。 */
    function setNewTimeline(
      section: HTMLElement,
      ids: string[],
      options: { topStep?: number } = {},
    ): void {
      const ul = section.querySelector("ul") as HTMLElement;
      ul.innerHTML = "";
      const topStep = options.topStep ?? 100;
      ids.forEach((id, index) => {
        const fresh = buildTimelineSection([buildPost({ id })]);
        const li = fresh.querySelector("li") as HTMLElement;
        li.dataset.index = String(index);
        li.style.transform = `translateY(${index * 200}px)`;
        ul.appendChild(li);
        const post = li.querySelector('[role="article"]') as HTMLElement;
        setElementRect(li, { top: index * topStep });
        setElementRect(post, { top: index * topStep });
      });
    }

    function mountNewHome(ids: string[]): {
      section: HTMLElement;
      tab: HTMLElement;
    } {
      const tabs = buildTabList(["おすすめ", "フォロー中"], {
        followingIndex: 1,
      });
      setElementRect(tabs, { bottom: 53 });
      document.body.appendChild(tabs);
      const section = buildTimelineSection([]);
      document.body.appendChild(section);
      setNewTimeline(section, ids);
      return {
        section,
        tab: tabs.querySelector('[role="tab"]') as HTMLElement,
      };
    }

    const ID = (n: number): string => String(1900000000000000000n + BigInt(n));

    it("更新の後に新しい投稿が先頭に入ると戻るボタンが表示される", async () => {
      const { section } = mountNewHome([ID(5), ID(4), ID(3), ID(2), ID(1)]);
      await importReturnToLastRead({ enabled: true });

      window.__multiColumnX.triggerReload?.();
      setNewTimeline(section, [ID(9), ID(5), ID(4), ID(3), ID(2)]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(true);
    });

    it("先頭が基準と同じ並びなら戻るボタンを表示しない", async () => {
      const { section } = mountNewHome([ID(5), ID(4), ID(3)]);
      await importReturnToLastRead({ enabled: true });

      window.__multiColumnX.triggerReload?.();
      setNewTimeline(section, [ID(5), ID(4), ID(3)]);
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });

    it("広告と非表示にした投稿のセルは基準に含めない", async () => {
      const { section } = mountNewHome([ID(5), ID(4), ID(3)]);
      const ul = section.querySelector("ul") as HTMLElement;
      const adLi = buildTimelineSection([
        buildPost({ id: ID(6), promoted: true }),
      ]).querySelector("li") as HTMLElement;
      setElementRect(adLi, { top: -100 });
      ul.insertBefore(adLi, ul.firstChild);
      (ul.children[2] as HTMLElement).style.display = "none";
      await importReturnToLastRead({ enabled: true });

      window.__multiColumnX.triggerReload?.();
      // 広告・非表示のセルを除いた並び（5, 3）と先頭が同じなので新着ではない
      window.dispatchEvent(new Event("scroll"));

      expect(isButtonVisible()).toBe(false);
    });

    it("ホームで投稿の写真リンクを開いて戻ると、開いた投稿が画面上端に合わされる", async () => {
      document.addEventListener("click", (e) => e.preventDefault());
      const { section } = mountNewHome([ID(3), ID(4), ID(5)]);
      const post = section.querySelectorAll('[role="article"]')[2];
      const link = document.createElement("a");
      link.setAttribute("href", `/alice/status/${ID(5)}/photo/1`);
      post.appendChild(link);

      await importReturnToLastRead({
        enabled: true,
        scrollPosRestoreEnabled: true,
      });
      link.click();
      history.pushState(null, "", `/alice/status/${ID(5)}/photo/1`);

      let top = 400;
      Object.defineProperty(document, "scrollingElement", {
        value: {
          get scrollTop(): number {
            return top;
          },
          set scrollTop(value: number) {
            top = value;
            if (value >= 500) setNewTimeline(section, [ID(4), ID(5), ID(6)]);
            else setNewTimeline(section, [ID(1), ID(2), ID(3)]);
          },
          scrollHeight: 100000,
        },
        configurable: true,
      });
      setNewTimeline(section, [ID(1), ID(2), ID(3)]);

      vi.useFakeTimers();
      history.pushState(null, "", "/home");
      await vi.advanceTimersByTimeAsync(1000);

      // 開いた投稿は 2 番目(top=100)。ヘッダー下端(53)に合わせるため +47
      expect(top).toBe(window.innerHeight + 47);
      expect(getToast()).toBeNull();
    }, 15000);

    it("ダイアログ型の写真ビューアから戻ったとき、裏のタイムラインに開いた投稿が残っていれば位置を動かさない", async () => {
      document.addEventListener("click", (e) => e.preventDefault());
      const { section } = mountNewHome([ID(3), ID(4), ID(5)]);
      const post = section.querySelectorAll('[role="article"]')[2];
      const link = document.createElement("a");
      link.setAttribute("href", `/alice/status/${ID(5)}/photo/1`);
      post.appendChild(link);

      await importReturnToLastRead({
        enabled: true,
        scrollPosRestoreEnabled: true,
      });
      link.click();
      history.pushState(null, "", `/alice/status/${ID(5)}/photo/1`);
      // 新しい X のビューアはタイムラインの上に重なるダイアログで、裏のタイムラインはそのまま残る
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);

      const writes: number[] = [];
      let top = 400;
      Object.defineProperty(document, "scrollingElement", {
        value: {
          get scrollTop(): number {
            return top;
          },
          set scrollTop(value: number) {
            top = value;
            writes.push(value);
          },
          scrollHeight: 100000,
        },
        configurable: true,
      });

      vi.useFakeTimers();
      dialog.remove();
      history.pushState(null, "", "/home");
      await vi.advanceTimersByTimeAsync(5000);

      expect(writes).toEqual([]);
      expect(top).toBe(400);
      expect(getToast()).toBeNull();
    }, 15000);

    it("新しい画面の選択中のタブを押して更新すると、更新後に出た新着で戻るボタンが表示される", async () => {
      const { section, tab } = mountNewHome([ID(5), ID(4), ID(3)]);
      await importReturnToLastRead({ enabled: true });

      tab.click();
      setNewTimeline(section, [ID(9), ID(5), ID(4)]);
      window.dispatchEvent(new Event("scroll"));
      window.__multiColumnX.triggerReload?.();

      expect(isButtonVisible()).toBe(true);
    });
  });
});
