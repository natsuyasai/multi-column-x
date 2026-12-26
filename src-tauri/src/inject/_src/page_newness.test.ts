import { describe, it, expect, beforeEach } from "vitest";
import { createPageNewness, newnessPageKey } from "./page_newness";

let now = 0;
let ids: string[] = [];
const section = document.createElement("section");

/** 数値の ID の最大値を基準にする、最小の判定器 */
function createMaxTracker() {
  let max: number | null = null;
  return {
    absorb: () => {
      const current = Math.max(...ids.map(Number));
      const newer = max !== null && current > max;
      max = Math.max(max ?? current, current);
      return newer;
    },
  };
}

function setUp() {
  const pages = createPageNewness({
    readIds: () => ids,
    createTracker: createMaxTracker,
    now: () => now,
  });
  const see = (...visible: number[]): boolean => {
    ids = visible.map(String);
    return pages.absorb(section);
  };
  return { pages, see };
}

beforeEach(() => {
  now = 0;
  ids = [];
});

describe("ページごとの新着の基準", () => {
  it("最初に開いたページでは、2件目以降の取り込みで新しいものを報告する", () => {
    const { pages, see } = setUp();
    pages.enter("/search");

    expect(see(1, 2)).toBe(false);
    expect(see(3, 2)).toBe(true);
  });

  it("移った先で前のページの投稿が残っていても、遅れて届いた一覧を新着としない", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    see(10, 9);

    pages.enter("/search");
    expect(see(10, 9)).toBe(false);
    now = 5000;
    expect(see(30, 29)).toBe(false);
  });

  it("移った先の一覧が落ち着いた後に現れた新しいものは報告する", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    see(10);
    pages.enter("/search");
    see(30, 29);

    now = 1999;
    expect(see(31, 30)).toBe(false);
    now = 2000;
    expect(see(32, 31)).toBe(true);
  });

  it("別のページの新しい投稿で、元のページの基準は変わらない", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    see(10);
    pages.enter("/user/status/1");
    see(50);

    pages.enter("/home");

    expect(see(11, 10)).toBe(true);
  });

  it("前に見たページへ戻った直後に残っている別のページの投稿は、基準にも新着にもしない", () => {
    const { pages, see } = setUp();
    pages.enter("/search");
    see(10, 9);
    pages.enter("/home");
    see(50);

    pages.enter("/search");
    expect(see(50)).toBe(false);
    expect(see(12, 10)).toBe(true);
  });

  it("最初のページ以外を開き直したときは、前に見てから増えた分も新着としない", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    see(10);
    pages.enter("/search");
    see(30, 29);
    pages.enter("/home");
    see(10);

    pages.enter("/search");
    now = 60_000;
    expect(see(40, 30)).toBe(false);
    now = 62_000;
    expect(see(41, 40)).toBe(true);
  });

  it("戻ったページの一覧がすべて入れ替わっていても、3秒たてば判定を再開する", () => {
    const { pages, see } = setUp();
    pages.enter("/search");
    see(10);
    pages.enter("/home");
    pages.enter("/search");

    now = 2999;
    expect(see(60)).toBe(false);
    now = 3000;
    expect(see(60)).toBe(true);
  });

  it("戻った直後に残っている一覧が元の一覧と一部重なっていても、新着としない", () => {
    const { pages, see } = setUp();
    pages.enter("話題");
    see(50, 40);
    pages.enter("最新");
    see(90, 80, 50);

    pages.enter("話題");
    now = 60_000;
    expect(see(90, 80, 50)).toBe(false);
    expect(see(70, 50, 40)).toBe(true);
  });

  it("移った先の一覧が前の一覧と一部重なり、遅れて届いても新着としない", () => {
    const { pages, see } = setUp();
    pages.enter("話題");
    see(50, 40);

    pages.enter("最新");
    see(50, 40);
    now = 3000;
    expect(see(90, 80, 50)).toBe(false);
  });

  it("前の一覧が分からなくても、空になってから届いた一覧は新着としない", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    pages.enter("最新");
    see(50, 40);
    see();
    now = 3000;

    expect(see(90, 80, 50)).toBe(false);
  });

  it("移ってから30秒たった後は、一覧が丸ごと入れ替わっても報告する", () => {
    const { pages, see } = setUp();
    pages.enter("/home");
    pages.enter("/search");
    see(10);
    now = 30_000;
    see(10);

    expect(see(80, 79)).toBe(true);
  });

  it("投稿が1件も無ければ何もしない", () => {
    const { pages, see } = setUp();
    pages.enter("/search");

    expect(see()).toBe(false);
    expect(see(1)).toBe(false);
  });
});

describe("newnessPageKey", () => {
  const key = (url: string): string => newnessPageKey(new URL(url));

  it("検索は語とタブだけで区別する", () => {
    const base = key("https://x.com/search?q=a&f=live");
    expect(key("https://x.com/search?f=live&src=typed&q=a")).toBe(base);
    expect(key("https://x.com/search?q=b&f=live")).not.toBe(base);
    expect(key("https://x.com/search?q=a")).not.toBe(base);
  });

  it("検索以外はパスで区別する", () => {
    expect(key("https://x.com/home?a=1")).toBe("/home");
  });
});
