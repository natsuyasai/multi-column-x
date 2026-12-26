// hide_ad.ts は IIFE のため import 時に実行されるが、実際の広告検出処理は
// import から1秒後（setTimeout）に main[role="main"] を見つけてから開始される。
// window.__multiColumnXConfig はトップレベルで一度だけ読まれるため、
// 設定値ごとに vi.resetModules で再 import して検証する。
//
// 対象4モジュール（hide_ad / sidebar_hide / mobile_area_hide / context_menu）のうち、
// 実際に window.__multiColumnXConfig の有効/無効フラグを参照するのは hide_ad.ts のみ。
// sidebar_hide.ts / mobile_area_hide.ts / context_menu.ts はスクリプト内に
// 有効/無効の分岐を持たず、注入するかどうか自体を Rust 側 InitScriptParams
// （is_mobile 等）で制御している（scroll_pos_restore.ts と同様の構成）。
// そのため「フラグ無効時に何もしない」を検証できるのは hide_ad.ts のみであり、
// 他の3モジュールに同種のテストを追加することは実装に存在しない分岐を
// テストすることになるため見送った（詳細はタスク報告を参照）。
import { describe, it, expect, vi, beforeEach } from "vitest";
import "./x_dom";
import {
  buildAppFrame,
  buildLegacyCell,
  buildNotificationLink,
  buildLegacyPost,
  buildPost,
  buildTimelineSection,
} from "./x_dom_test_dom";

function setConfig(config: Partial<MultiColumnXConfig>): void {
  window.__multiColumnXConfig = config as MultiColumnXConfig;
}

function addAdArticle(): HTMLElement {
  const main = document.createElement("main");
  main.setAttribute("role", "main");
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  const adMarker = document.createElement("div");
  adMarker.dataset.testid = "placementTracking";
  article.appendChild(adMarker);
  main.appendChild(article);
  document.body.appendChild(main);
  return article;
}

// jsdom は offsetParent が常に null のため、可視状態を再現する
function makeVisible(el: HTMLElement): void {
  Object.defineProperty(el, "offsetParent", { get: () => document.body });
}

function addArticleWith(build: (article: HTMLElement) => void): HTMLElement {
  const main = document.createElement("main");
  main.setAttribute("role", "main");
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  build(article);
  main.appendChild(article);
  document.body.appendChild(main);
  return article;
}

function addLabel(article: HTMLElement, tag: "span" | "a", text: string): void {
  const label = document.createElement(tag);
  if (tag === "a") label.setAttribute("role", "link");
  label.textContent = text;
  makeVisible(label);
  article.appendChild(label);
}

function addLink(article: HTMLElement, href: string): void {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  a.textContent = "リンク";
  article.appendChild(a);
}

async function runHideAd(enabled = true): Promise<void> {
  vi.useFakeTimers();
  try {
    setConfig({ hideAdEnabled: enabled });
    await importHideAd();
    vi.advanceTimersByTime(1000);
  } finally {
    vi.useRealTimers();
  }
}

async function importHideAd(): Promise<void> {
  vi.resetModules();
  await import("./hide_ad");
}

describe("inject/hide_ad", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  it("設定が無効なら何もしない", async () => {
    vi.useFakeTimers();
    try {
      setConfig({ hideAdEnabled: false });
      const article = addAdArticle();

      await importHideAd();
      vi.advanceTimersByTime(1000);

      expect(article.style.display).not.toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("設定が無い場合は何もしない", async () => {
    vi.useFakeTimers();
    try {
      const article = addAdArticle();

      await importHideAd();
      vi.advanceTimersByTime(1000);

      expect(article.style.display).not.toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("設定が有効なら広告ツイートを非表示にする", async () => {
    vi.useFakeTimers();
    try {
      setConfig({ hideAdEnabled: true });
      const article = addAdArticle();

      await importHideAd();
      vi.advanceTimersByTime(1000);

      expect(article.style.display).toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ポスト下部に「Ad from starlink.com」と表示された広告は非表示になる", async () => {
    const article = addArticleWith((a) =>
      addLabel(a, "a", "Ad from starlink.com"),
    );
    await runHideAd();
    expect(article.style.display).toBe("none");
  });

  it("広告ラベルが無くても twclid 付き外部リンクを持つポストは非表示になる", async () => {
    const article = addArticleWith((a) =>
      addLink(a, "https://www.starlink.com/?utm_medium=paid&twclid=xxx"),
    );
    await runHideAd();
    expect(article.style.display).toBe("none");
  });

  it.each(["Ad", "Promoted", "広告"])(
    "従来の「%s」ラベルのポストも引き続き非表示になる",
    async (label) => {
      const article = addArticleWith((a) => addLabel(a, "span", label));
      await runHideAd();
      expect(article.style.display).toBe("none");
    },
  );

  it("本文に「Ad from」を含むだけの通常のポストは非表示にならない", async () => {
    const article = addArticleWith((a) =>
      addLabel(a, "span", "I got Ad from my boss"),
    );
    await runHideAd();
    expect(article.style.display).not.toBe("none");
  });

  it("twclid の付かない外部リンクのポストは非表示にならない", async () => {
    const article = addArticleWith((a) =>
      addLink(a, "https://example.com/?utm_medium=social"),
    );
    await runHideAd();
    expect(article.style.display).not.toBe("none");
  });

  it("設定が無効のとき「Ad from」広告は表示されたままである", async () => {
    const article = addArticleWith((a) =>
      addLabel(a, "a", "Ad from starlink.com"),
    );
    await runHideAd(false);
    expect(article.style.display).not.toBe("none");
  });

  describe("新しい X の画面", () => {
    function expectCollapsed(cell: HTMLElement): void {
      // 空白を残さないよう display:none ではなく高さ 1px に畳む
      expect(cell.style.display).not.toBe("none");
      expect(cell.style.getPropertyValue("height")).toBe("1px");
      expect(cell.style.getPropertyPriority("height")).toBe("important");
      expect(cell.hasAttribute("data-mcx-ad-hidden")).toBe(true);
    }

    function expectNotCollapsed(cell: HTMLElement): void {
      expect(cell.style.getPropertyValue("height")).toBe("");
      expect(cell.hasAttribute("data-mcx-ad-hidden")).toBe(false);
    }

    // 新 DOM の main は role 属性を持たない
    function mountNewTimeline(posts: HTMLElement[]): {
      main: HTMLElement;
      cells: HTMLElement[];
    } {
      const main = document.createElement("main");
      const section = buildTimelineSection(posts);
      main.appendChild(section);
      document.body.appendChild(main);
      const cells = Array.from(
        section.querySelectorAll<HTMLElement>("ul > li"),
      );
      return { main, cells };
    }

    it("main に role が無くても広告の監視が始まり、-promoted を持つ投稿のセルが非表示になる", async () => {
      const ad = buildPost({ id: "1900000000000000010", promoted: true });
      const normal = buildPost({ id: "1900000000000000011" });
      const { cells } = mountNewTimeline([ad, normal]);

      await runHideAd();

      expectCollapsed(cells[0]);
      expectNotCollapsed(cells[1]);
      // 仮想リストの li は取り除かない
      expect(document.body.contains(cells[0])).toBe(true);
    });

    it("-promoted が無くても広告の文言を持つ新しい画面の投稿のセルが非表示になる", async () => {
      const post = buildPost({ id: "1900000000000000012" });
      const label = document.createElement("a");
      label.textContent = "Ad from starlink.com";
      makeVisible(label);
      post.appendChild(label);
      const { cells } = mountNewTimeline([post]);

      await runHideAd();

      expectCollapsed(cells[0]);
    });

    it("twclid 付きリンクを持つ新しい画面の投稿のセルが非表示になる", async () => {
      const post = buildPost({ id: "1900000000000000013" });
      const a = document.createElement("a");
      a.setAttribute("href", "https://example.com/?twclid=abc");
      post.appendChild(a);
      const { cells } = mountNewTimeline([post]);

      await runHideAd();

      expectCollapsed(cells[0]);
    });

    it("通知カード（role の無い article）の広告リンクもセルごと非表示になる", async () => {
      const card = buildNotificationLink("1900000000000000015");
      const a = document.createElement("a");
      a.setAttribute("href", "https://example.com/?twclid=abc");
      card.querySelector("article")!.appendChild(a);
      document.body.appendChild(
        buildAppFrame({
          title: "通知",
          tabTag: "a",
          contents: [card, buildPost({ id: "1900000000000000016" })],
        }),
      );

      await runHideAd();

      const cells = document.querySelectorAll<HTMLElement>("ul > li");
      expectCollapsed(cells[0]);
      expectNotCollapsed(cells[1]);
    });

    it("監視の開始後に追加された広告の投稿のセルも非表示になる", async () => {
      const { main, cells } = mountNewTimeline([
        buildPost({ id: "1900000000000000014" }),
      ]);
      vi.useFakeTimers();
      try {
        setConfig({ hideAdEnabled: true });
        await importHideAd();
        vi.advanceTimersByTime(1000);
      } finally {
        vi.useRealTimers();
      }
      const ul = main.querySelector("ul") as HTMLElement;
      const added = buildTimelineSection([
        buildPost({ id: "1900000000000000015", promoted: true }),
      ]).querySelector("li") as HTMLElement;
      ul.appendChild(added);
      await Promise.resolve();

      expectCollapsed(added);
      expectNotCollapsed(cells[0]);
    });

    it("NG ワードで隠したセルは広告判定で隠し済みとして扱い、印を増やさない", async () => {
      const ad = buildPost({ id: "1900000000000000017", promoted: true });
      const { cells } = mountNewTimeline([ad]);
      (window.__mcxXDom as McxXDom).collapseCell(cells[0], "ng");

      await runHideAd();

      expect(cells[0].hasAttribute("data-mcx-ad-hidden")).toBe(false);
      expect(cells[0].style.getPropertyValue("height")).toBe("1px");
    });

    it("印があるのに高さの指定が欠けたセルは、投稿が描き直されたときに付け直す", async () => {
      const ad = buildPost({ id: "1900000000000000018", promoted: true });
      const { cells } = mountNewTimeline([ad]);
      vi.useFakeTimers();
      try {
        setConfig({ hideAdEnabled: true });
        await importHideAd();
        vi.advanceTimersByTime(1000);
      } finally {
        vi.useRealTimers();
      }
      expectCollapsed(cells[0]);
      cells[0].style.removeProperty("height");

      cells[0].removeChild(ad);
      cells[0].appendChild(ad);
      await Promise.resolve();

      expectCollapsed(cells[0]);
    });

    describe("畳んだセルの中身が変わったとき", () => {
      const NORMAL_ID = "1900000000000000021";

      async function mountCollapsedAd(
        extra: HTMLElement[] = [],
      ): Promise<{ cell: HTMLElement; ad: HTMLElement }> {
        const ad = buildPost({ id: "1900000000000000020" });
        const link = document.createElement("a");
        link.setAttribute("href", "https://example.com/?twclid=abc");
        ad.appendChild(link);
        const { cells } = mountNewTimeline([ad]);
        cells[0].append(...extra);
        await runHideAd();
        expectCollapsed(cells[0]);
        return { cell: cells[0], ad };
      }

      it("通常の投稿に置き換わったら展開する", async () => {
        const { cell } = await mountCollapsedAd();

        cell.replaceChildren(buildPost({ id: NORMAL_ID }));
        await Promise.resolve();

        expectNotCollapsed(cell);
        expect(cell.style.getPropertyValue("visibility")).toBe("");
      });

      it("投稿の要素は同じまま中の子だけが差し替わって広告でなくなったら展開する", async () => {
        const { cell, ad } = await mountCollapsedAd();

        ad.replaceChildren(document.createElement("p"));
        await Promise.resolve();

        expectNotCollapsed(cell);
      });

      it("広告の手がかりが一時的に消えても、戻れば畳み直す", async () => {
        const { cell, ad } = await mountCollapsedAd();
        const link = ad.querySelector('a[href*="twclid"]')!;

        link.remove();
        await Promise.resolve();
        expectNotCollapsed(cell);
        ad.appendChild(link);
        await Promise.resolve();

        expectCollapsed(cell);
      });

      it("高さの指定が欠けたままセルごと入れ直されても畳み直す", async () => {
        const { cell } = await mountCollapsedAd();
        const list = cell.parentElement!;
        cell.style.removeProperty("height");

        cell.remove();
        list.appendChild(cell);
        await Promise.resolve();

        expectCollapsed(cell);
      });

      it("広告と通常の投稿が同じセルにあれば畳んだままにする", async () => {
        const { cell, ad } = await mountCollapsedAd([
          buildPost({ id: NORMAL_ID }),
        ]);

        ad.appendChild(document.createElement("p"));
        await Promise.resolve();

        expectCollapsed(cell);
      });

      it("別の広告に置き換わっても畳んだままにする", async () => {
        const { cell } = await mountCollapsedAd();

        cell.replaceChildren(buildPost({ id: NORMAL_ID, promoted: true }));
        await Promise.resolve();

        expectCollapsed(cell);
      });

      it("NG ワードの印も付いていれば広告の印だけを外して畳んだままにする", async () => {
        const { cell } = await mountCollapsedAd();
        (window.__mcxXDom as McxXDom).collapseCell(cell, "ng");

        cell.replaceChildren(buildPost({ id: NORMAL_ID }));
        await Promise.resolve();

        expect(cell.hasAttribute("data-mcx-ad-hidden")).toBe(false);
        expect(cell.style.getPropertyValue("height")).toBe("1px");
      });
    });

    it("通常の新しい画面の投稿は隠さない", async () => {
      const { cells } = mountNewTimeline([
        buildPost({ id: "1900000000000000016", text: "I got Ad from my boss" }),
      ]);

      await runHideAd();

      expectNotCollapsed(cells[0]);
    });
  });

  describe("刷新前の画面", () => {
    it("cellInnerDiv ごと DOM から取り除く", async () => {
      const main = document.createElement("main");
      main.setAttribute("role", "main");
      const cell = buildLegacyCell(
        buildLegacyPost({ id: "1800000000000000020", promoted: true }),
      );
      main.appendChild(cell);
      document.body.appendChild(main);

      await runHideAd();

      expect(document.body.contains(cell)).toBe(false);
    });
  });
});
