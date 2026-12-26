// @vitest-environment-options { "url": "https://x.com/" }
//
// tab_selector.ts は IIFE のため import 時に実行され、URL のクエリ（例:
// https://x.com/home?Following）からタブ名を読み取ってタブをクリックする。
// 公開 API は無く、実際の選択処理は import 時の initializeTab() と
// URL 変化検知（MutationObserver）が担う。そのため各テストは
// 「特定の URL で import したときの副作用」として検証する（vi.resetModules）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import { buildLegacyTabList, buildTabList } from "./x_dom_test_dom";

// tab_selector.ts は「URL 変更を検知し続ける」ための MutationObserver を
// import のたびに新規登録し、それ自身を disconnect する手段を公開しない
// （ページに常駐する前提の設計）。vi.resetModules で再 import するテストでは
// 前のテストの observer が残り続け、後続テストの DOM 操作をきっかけに
// テスト終了後まで発火してエラーになる。そのため生成された observer を
// 追跡し、各テスト後に確実に disconnect する。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

function buildTabs(names: string[]): HTMLElement[] {
  const tablist = document.createElement("div");
  tablist.setAttribute("role", "tablist");
  document.body.appendChild(tablist);
  return names.map((name) => {
    const tab = document.createElement("div");
    tab.setAttribute("role", "tab");
    const span = document.createElement("span");
    span.textContent = name;
    tab.appendChild(span);
    tablist.appendChild(tab);
    return tab;
  });
}

async function importTabSelector(): Promise<void> {
  vi.resetModules();
  await import("./tab_selector");
}

describe("inject/tab_selector", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    // 常駐する再試行のタイマーが後続のテストへ漏れないよう、全テストで偽タイマーを使う
    vi.useFakeTimers();
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("指定タブ名に一致するタブをクリックする", async () => {
    history.pushState({}, "", "/home?Following");
    const [followingTab, forYouTab] = buildTabs(["Following", "For you"]);
    const followingClick = vi.fn();
    const forYouClick = vi.fn();
    followingTab.addEventListener("click", followingClick);
    forYouTab.addEventListener("click", forYouClick);

    await importTabSelector();

    expect(followingClick).toHaveBeenCalledTimes(1);
    expect(forYouClick).not.toHaveBeenCalled();
  });

  it("一致するタブがなければ何もしない", async () => {
    vi.useFakeTimers();
    try {
      history.pushState({}, "", "/home?Following");
      const [forYouTab] = buildTabs(["For you"]);
      const clickSpy = vi.fn();
      forYouTab.addEventListener("click", clickSpy);

      await importTabSelector();
      expect(clickSpy).not.toHaveBeenCalled();

      // ポーリング（300ms間隔）・10秒タイムアウトを経過しても一致しないため発火しない
      vi.advanceTimersByTime(10_000);

      expect(clickSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("名前に単独の%を含むタブを選べる", async () => {
    history.pushState({}, "", "/home?" + encodeURIComponent("100% news"));
    const [tab] = buildTabs(["100% news"]);
    const clickSpy = vi.fn();
    tab.addEventListener("click", clickSpy);

    await importTabSelector();

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("ホームURL以外では何もしない", async () => {
    history.pushState({}, "", "/bob?Following");
    const [followingTab] = buildTabs(["Following"]);
    const clickSpy = vi.fn();
    followingTab.addEventListener("click", clickSpy);

    await importTabSelector();

    expect(clickSpy).not.toHaveBeenCalled();
  });

  describe("新しい X の画面", () => {
    // ラベルが二重の span で描かれ、タブは button[role=tab]（通知は a）
    function mountTabs(
      labels: string[],
      tag: "button" | "a" = "button",
    ): HTMLElement[] {
      const list = buildTabList(labels, { tag });
      document.body.appendChild(list);
      return Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    }

    it("二重描画のラベルでも名前が一致するタブをクリックする", async () => {
      history.pushState({}, "", "/home?" + encodeURIComponent("フォロー中"));
      const [forYou, following] = mountTabs(["おすすめ", "フォロー中"]);
      const forYouClick = vi.fn();
      const followingClick = vi.fn();
      forYou.addEventListener("click", forYouClick);
      following.addEventListener("click", followingClick);

      await importTabSelector();

      expect(followingClick).toHaveBeenCalledTimes(1);
      expect(forYouClick).not.toHaveBeenCalled();
    });

    it("後からタブ列が描画されても名前が一致するタブをクリックする", async () => {
      vi.useFakeTimers();
      try {
        history.pushState({}, "", "/home?" + encodeURIComponent("フォロー中"));
        await importTabSelector();
        const [, following] = mountTabs(["おすすめ", "フォロー中"]);
        const click = vi.fn();
        following.addEventListener("click", click);

        vi.advanceTimersByTime(300);

        expect(click).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("クリックが効くまで間がある画面", () => {
    // 読み込みから effectiveAfterMs 経つまでは、クリックしても選択が変わらない（X の描画直後の挙動）
    function armTabs(tabs: HTMLElement[], effectiveAfterMs: number) {
      const start = Date.now();
      const clicks = tabs.map(() => vi.fn());
      tabs.forEach((tab, i) => {
        tab.addEventListener("click", () => {
          clicks[i]();
          if (Date.now() - start < effectiveAfterMs) return;
          select(tabs, i);
        });
      });
      return clicks;
    }
    function select(tabs: HTMLElement[], index: number): void {
      tabs.forEach((tab, i) =>
        tab.setAttribute("aria-selected", String(i === index)),
      );
    }
    function isSelected(tab: HTMLElement): boolean {
      return tab.getAttribute("aria-selected") === "true";
    }

    const doms = [
      {
        name: "新しい画面",
        mount: (selectedIndex: number) =>
          buildTabList(["おすすめ", "フォロー中", "main"], { selectedIndex }),
      },
      {
        name: "旧画面",
        mount: (selectedIndex: number) =>
          buildLegacyTabList(["おすすめ", "フォロー中", "main"], {
            selectedIndex,
          }),
      },
    ];

    describe.each(doms)("$name", ({ mount }) => {
      function setup(selectedIndex = 1) {
        history.pushState({}, "", "/home?main");
        const list = mount(selectedIndex);
        document.body.appendChild(list);
        return Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
      }

      it("最初のクリックで選択が変わらなくても、後のクリックで指定タブが選択される", async () => {
        const tabs = setup();
        const clicks = armTabs(tabs, 1500);

        await importTabSelector();
        expect(clicks[2]).toHaveBeenCalledTimes(1);
        expect(isSelected(tabs[2])).toBe(false);

        vi.advanceTimersByTime(5000);

        expect(isSelected(tabs[2])).toBe(true);
        expect(clicks[2].mock.calls.length).toBeLessThan(5);
      });

      it("指定タブがすでに選択状態ならクリックしない", async () => {
        const tabs = setup(2);
        const clicks = armTabs(tabs, 0);

        await importTabSelector();
        vi.advanceTimersByTime(5000);

        clicks.forEach((click) => expect(click).not.toHaveBeenCalled());
      });

      it("選択後の安定待ちの間に別タブへ戻されたら再クリックして指定タブに戻す", async () => {
        const tabs = setup();
        armTabs(tabs, 0);

        await importTabSelector();
        expect(isSelected(tabs[2])).toBe(true);

        vi.advanceTimersByTime(1000);
        select(tabs, 1);
        vi.advanceTimersByTime(1500);

        expect(isSelected(tabs[2])).toBe(true);
      });

      it("安定した後は監視をやめ、ユーザーが別タブを選んでもクリックし直さない", async () => {
        const tabs = setup();
        const clicks = armTabs(tabs, 0);

        await importTabSelector();
        vi.advanceTimersByTime(5000);
        const before = clicks[2].mock.calls.length;

        select(tabs, 0);
        vi.advanceTimersByTime(5000);

        expect(clicks[2]).toHaveBeenCalledTimes(before);
        expect(isSelected(tabs[0])).toBe(true);
      });
    });
  });
});
