// auto_reload.ts は IIFE のため、import 時に実行されて window.__multiColumnX に
// triggerReload が公開される。
// 新着判定: ページ読み込みから見たことのある最新（status ID の最大値。通知ページは通知時刻の
// 最大値）を保持し、監視期間中にそれより新しいものが出現したら count=1 固定で報告する
// （DOM順先頭要素のinnerHTML比較や ID 集合の比較では、仮想化リストの入れ替えや
// 表示範囲の変化を誤検出するため）。
// 一定間隔でのリロード実行自体は src/hooks/useAutoReload.ts（呼び出し元）の責務であり、
// この inject スクリプトは triggerReload() の 1 回分の振る舞いのみを担う。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import {
  buildCell,
  buildLegacyWhoToFollowCell,
  buildMobileNewPostsPill,
  buildNotificationLink,
  buildPost,
  buildTabList,
  buildTimelineSection,
} from "./x_dom_test_dom";
import {
  createNotificationNewnessTracker,
  createSeenIdentifierTracker,
  notificationIdentifierOf,
  extractStatusId,
  compareStatusIds,
  maxStatusId,
  collectMaxStatusId,
  extractNotificationTimeMs,
  collectMaxNotificationTimeMs,
} from "./auto_reload";
import type {
  NotificationRecord,
  NotificationRecordStore,
} from "./notification_record";

const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

// jsdom はレイアウトエンジンを持たず document.scrollingElement が常に null を返すため、
// scrollTop を持つダミー要素で差し替えて isScrolling() / scrollToTop 分岐を検証する。
const scrollingElementStub: { scrollTop: number } = { scrollTop: 0 };

function setScrolling(scrollTop: number): void {
  scrollingElementStub.scrollTop = scrollTop;
  Object.defineProperty(document, "scrollingElement", {
    value: scrollingElementStub,
    configurable: true,
  });
}

function addTab(selected: boolean, expanded: boolean): HTMLElement {
  const tablist = document.createElement("div");
  tablist.setAttribute("role", "tablist");
  const tab = document.createElement("div");
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-selected", String(selected));
  if (expanded) {
    tab.setAttribute("aria-expanded", "true");
  }
  tablist.appendChild(tab);
  document.body.appendChild(tablist);
  return tab;
}

function addNewPostsButton(
  section: HTMLElement,
  label: string,
): HTMLButtonElement {
  const cell = document.createElement("div");
  cell.dataset.testid = "cellInnerDiv";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  cell.appendChild(btn);
  section.appendChild(cell);
  return btn;
}

function addSection(): HTMLElement {
  const section = document.createElement("section");
  section.setAttribute("aria-labelledby", "timeline");
  document.body.appendChild(section);
  return section;
}

/** 刷新前の DOM の投稿（article[role=article]）。 */
function buildBareArticle(): HTMLElement {
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  return article;
}

function addTweetTextElement(section: HTMLElement, text: string): HTMLElement {
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  section.appendChild(article);

  const tweetText = document.createElement("div");
  tweetText.dataset.testid = "tweetText";
  tweetText.innerHTML = text;
  article.appendChild(tweetText);

  return tweetText;
}

function triggerReload(scrollToTop?: boolean): void {
  window.__multiColumnX.triggerReload(scrollToTop);
}

/** timestamp リンク（time 子要素を持つ a）を備えた article を生成する。 */
function buildArticleWithStatusLink(statusHref: string): HTMLElement {
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  const timeLink = document.createElement("a");
  timeLink.setAttribute("href", statusHref);
  timeLink.appendChild(document.createElement("time"));
  article.appendChild(timeLink);
  return article;
}

/** section 配下に status ID 付きの article を追加する。 */
function addArticleWithStatusId(
  section: HTMLElement,
  statusId: string,
): HTMLElement {
  const article = buildArticleWithStatusLink(`/username/status/${statusId}`);
  section.appendChild(article);
  return article;
}

/** time[datetime] を持つ要素を生成する。datetime が null のときは属性を付けない。 */
function buildTimeElement(datetime: string | null): HTMLElement {
  const time = document.createElement("time");
  if (datetime !== null) time.setAttribute("datetime", datetime);
  return time;
}

/** 通知ページの notification 型 article（status リンク無し・time あり）を生成する。 */
function buildNotificationArticle(
  ...datetimes: (string | null)[]
): HTMLElement {
  const article = document.createElement("article");
  article.setAttribute("role", "article");
  article.dataset.testid = "notification";
  for (const datetime of datetimes) {
    article.appendChild(buildTimeElement(datetime));
  }
  return article;
}

describe("inject/auto_reload の純粋関数", () => {
  describe("extractStatusId", () => {
    it("time子要素を持つstatusリンクからIDを抽出できる", () => {
      const article = buildArticleWithStatusLink("/username/status/123456789");

      expect(extractStatusId(article)).toBe("123456789");
    });

    it("該当するリンクが無い場合はnullを返す", () => {
      const article = document.createElement("article");
      article.setAttribute("role", "article");
      const otherLink = document.createElement("a");
      otherLink.setAttribute("href", "/username");
      article.appendChild(otherLink);

      expect(extractStatusId(article)).toBeNull();
    });

    it("time子要素を持たないstatusリンクは対象外となる（いいねボタン等の誤検出防止）", () => {
      const article = document.createElement("article");
      article.setAttribute("role", "article");
      const likeLink = document.createElement("a");
      likeLink.setAttribute("href", "/username/status/123456789/likes");
      article.appendChild(likeLink);

      expect(extractStatusId(article)).toBeNull();
    });
  });

  describe("compareStatusIds", () => {
    it("桁数の異なる番号でも新旧が正しく比べられる", () => {
      expect(compareStatusIds("999", "1000")).toBe(-1);
      expect(compareStatusIds("1000", "999")).toBe(1);
    });

    it("番号が19桁の実際のポスト番号でも新旧が正しく比べられる", () => {
      expect(
        compareStatusIds("1836000000000000000", "1836000000000000001"),
      ).toBe(-1);
      expect(
        compareStatusIds("1836000000000000001", "1836000000000000000"),
      ).toBe(1);
    });

    it("同じ値は0を返す", () => {
      expect(compareStatusIds("12345", "12345")).toBe(0);
    });

    it("同じ桁数のときは文字列の辞書順で比べる", () => {
      expect(compareStatusIds("123", "124")).toBe(-1);
      expect(compareStatusIds("900", "899")).toBe(1);
    });
  });

  describe("maxStatusId", () => {
    it("大きい方の番号を返す", () => {
      expect(maxStatusId("999", "1000")).toBe("1000");
      expect(maxStatusId("1000", "999")).toBe("1000");
    });

    it("片方がnullならもう片方を返す", () => {
      expect(maxStatusId(null, "123")).toBe("123");
      expect(maxStatusId("123", null)).toBe("123");
    });

    it("両方nullならnullを返す", () => {
      expect(maxStatusId(null, null)).toBeNull();
    });
  });

  describe("collectMaxStatusId", () => {
    it("複数articleのstatus IDのうち最大のものを返す", () => {
      const section = document.createElement("section");
      section.appendChild(buildArticleWithStatusLink("/username/status/999"));
      section.appendChild(buildArticleWithStatusLink("/username/status/1000"));
      section.appendChild(buildArticleWithStatusLink("/username/status/500"));

      expect(collectMaxStatusId(section)).toBe("1000");
    });

    it("IDの取れないarticleは無視される", () => {
      const section = document.createElement("section");
      section.appendChild(buildBareArticle());
      section.appendChild(buildArticleWithStatusLink("/username/status/222"));

      expect(collectMaxStatusId(section)).toBe("222");
    });

    it("articleが0件ならnullを返す", () => {
      const section = document.createElement("section");

      expect(collectMaxStatusId(section)).toBeNull();
    });
  });

  describe("extractNotificationTimeMs", () => {
    it("通知ページでポストの識別番号がないいいね通知でも時刻が読み取れる", () => {
      const article = buildNotificationArticle("2026-09-19T00:45:55.510Z");

      expect(extractNotificationTimeMs(article)).toBe(
        Date.parse("2026-09-19T00:45:55.510Z"),
      );
    });

    it("statusリンクとtimeを持つtweet型のarticleからも時刻が読み取れる", () => {
      const article = buildArticleWithStatusLink("/username/status/123");
      article.dataset.testid = "tweet";
      article
        .querySelector("time")
        ?.setAttribute("datetime", "2026-09-19T01:00:00.000Z");

      expect(extractNotificationTimeMs(article)).toBe(
        Date.parse("2026-09-19T01:00:00.000Z"),
      );
    });

    it("timeが無いときはnullを返し例外にならない", () => {
      const article = document.createElement("article");
      article.setAttribute("role", "article");
      article.dataset.testid = "notification";

      expect(extractNotificationTimeMs(article)).toBeNull();
    });

    it("datetime属性が無い、または不正なときはnullを返し例外にならない", () => {
      expect(
        extractNotificationTimeMs(buildNotificationArticle(null)),
      ).toBeNull();
      expect(
        extractNotificationTimeMs(buildNotificationArticle("not-a-date")),
      ).toBeNull();
    });

    it("複数のtimeがあれば最大の時刻を返す", () => {
      const article = buildNotificationArticle(
        "2026-09-19T00:00:00.000Z",
        "2026-09-19T02:00:00.000Z",
        "2026-09-19T01:00:00.000Z",
      );

      expect(extractNotificationTimeMs(article)).toBe(
        Date.parse("2026-09-19T02:00:00.000Z"),
      );
    });

    it("不正なdatetimeのtimeは無視して有効なtimeの最大を返す", () => {
      const article = buildNotificationArticle(
        "invalid",
        "2026-09-19T01:00:00.000Z",
      );

      expect(extractNotificationTimeMs(article)).toBe(
        Date.parse("2026-09-19T01:00:00.000Z"),
      );
    });
  });

  describe("collectMaxNotificationTimeMs", () => {
    it("複数articleの時刻のうち最大のものを返す", () => {
      const section = document.createElement("section");
      section.appendChild(buildNotificationArticle("2026-09-19T00:00:00.000Z"));
      section.appendChild(buildNotificationArticle("2026-09-19T03:00:00.000Z"));
      section.appendChild(buildNotificationArticle("2026-09-19T01:00:00.000Z"));

      expect(collectMaxNotificationTimeMs(section)).toBe(
        Date.parse("2026-09-19T03:00:00.000Z"),
      );
    });

    it("時刻の読み取れないarticleは無視される", () => {
      const section = document.createElement("section");
      section.appendChild(buildBareArticle());
      section.appendChild(buildNotificationArticle("2026-09-19T01:00:00.000Z"));

      expect(collectMaxNotificationTimeMs(section)).toBe(
        Date.parse("2026-09-19T01:00:00.000Z"),
      );
    });

    it("articleが0件ならnullを返す", () => {
      const section = document.createElement("section");

      expect(collectMaxNotificationTimeMs(section)).toBeNull();
    });
  });
});

// 通知の記録（localStorage）をテストの間で持ち越さない。
beforeEach(() => {
  localStorage.clear();
  // 新着ピルの広い判定はホームとリストでだけ使うため、特に指定の無いテストはホームで行う
  history.replaceState({}, "", "/home");
});

describe("inject/auto_reload", () => {
  beforeEach(async () => {
    // 新着判定の基準（見たことのある最新）はページ読み込みごとにリセットされるため、
    // テストごとにモジュールを読み込み直して IIFE を再実行する。
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("拡大表示中は元のカラムの自動更新が持ち越される", () => {
    afterEach(() => {
      delete window.__mcxMediaPreviewHold;
    });

    /** 新着ボタンのあるフォロー中タブを用意し、ボタンのクリックを記録する。 */
    function addTimelineWithNewPosts() {
      addTab(true, true);
      const clickSpy = vi.fn();
      addNewPostsButton(addSection(), "新しいポストを見る").addEventListener(
        "click",
        clickSpy,
      );
      return clickSpy;
    }

    it("拡大表示中の自動更新の時刻では更新せず、閉じた後の次の周期で更新する", () => {
      const clickSpy = addTimelineWithNewPosts();
      window.__mcxMediaPreviewHold = true;

      triggerReload();

      expect(clickSpy).not.toHaveBeenCalled();

      window.__mcxMediaPreviewHold = false;
      triggerReload();

      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it("手動の更新は拡大表示中でも止めない", () => {
      const clickSpy = addTimelineWithNewPosts();
      window.__mcxMediaPreviewHold = true;

      triggerReload(true);

      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("スクロール中は監視自体を開始しない", () => {
    setScrolling(100);
    const tab = addTab(true, false);
    const clickSpy = vi.fn();
    tab.addEventListener("click", clickSpy);

    triggerReload();

    expect(clickSpy).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("フォロー中タブがアクティブで新着ボタンクリック後に未知のstatus IDのarticleが出現すると報告される", async () => {
    addTab(true, true);
    const section = addSection();
    addArticleWithStatusId(section, "111");
    const btn = addNewPostsButton(section, "新しいポストを見る");
    const clickSpy = vi.fn();
    btn.addEventListener("click", clickSpy);

    triggerReload();

    // ボタンクリック後に未知のstatus IDのarticleが出現
    addArticleWithStatusId(section, "222");

    // MutationObserver の callback 実行を待つ
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("投稿を含まないセル内のぼかし切替ボタンは新着ボタンとして押されない", async () => {
    addTab(true, true);
    const section = addSection();
    const toggle = addNewPostsButton(section, "");
    toggle.setAttribute("data-mcx-blur-toggle", "");
    const toggleSpy = vi.fn();
    toggle.addEventListener("click", toggleSpy);
    const btn = addNewPostsButton(section, "新しいポストを見る");
    const clickSpy = vi.fn();
    btn.addEventListener("click", clickSpy);

    triggerReload();
    await vi.runAllTimersAsync();

    expect(toggleSpy).not.toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  describe("おすすめタブのおすすめユーザー欄", () => {
    function addWhoToFollow(section: HTMLElement) {
      const { cell, follow } = buildLegacyWhoToFollowCell();
      const followSpy = vi.fn();
      follow.addEventListener("click", followSpy);
      section.appendChild(cell);
      return followSpy;
    }

    it("おすすめユーザーが表示されているとき更新してもフォローボタンは押されない", async () => {
      addTab(true, false);
      const followSpy = addWhoToFollow(addSection());

      triggerReload(true);
      await vi.runAllTimersAsync();

      expect(followSpy).not.toHaveBeenCalled();
    });

    it("おすすめユーザーが表示されているとき自動更新でもフォローボタンは押されない", async () => {
      addTab(true, false);
      const followSpy = addWhoToFollow(addSection());

      triggerReload();
      await vi.runAllTimersAsync();

      expect(followSpy).not.toHaveBeenCalled();
    });

    it("更新後におすすめユーザーが遅れて表示されてもフォローボタンは押されない", async () => {
      addTab(true, false);
      const section = addSection();

      triggerReload(true);
      const followSpy = addWhoToFollow(section);
      await vi.runAllTimersAsync();

      expect(followSpy).not.toHaveBeenCalled();
    });

    it("おすすめユーザーより後ろに新着ボタンがあるとき新着ボタンだけが押される", async () => {
      addTab(true, false);
      const section = addSection();
      const followSpy = addWhoToFollow(section);
      const clickSpy = vi.fn();
      addNewPostsButton(section, "新しいポストを見る").addEventListener(
        "click",
        clickSpy,
      );

      triggerReload(true);
      await vi.runAllTimersAsync();

      expect(followSpy).not.toHaveBeenCalled();
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it("新しい画面でユーザーの行が投稿の一覧の外にあってもフォローボタンは押されない", async () => {
      addTab(true, false);
      const section = buildTimelineSection([buildPost()]);
      document.body.appendChild(section);
      const row = document.createElement("div");
      row.dataset.testid = "UserCell";
      const follow = document.createElement("button");
      follow.type = "button";
      row.appendChild(follow);
      section.appendChild(row);
      const followSpy = vi.fn();
      follow.addEventListener("click", followSpy);

      triggerReload(true);
      await vi.runAllTimersAsync();

      expect(followSpy).not.toHaveBeenCalled();
    });
  });

  it("フォロー中タブがアクティブで新着ボタンクリック後に tweetText が変化しない場合は報告されない", async () => {
    addTab(true, true);
    const section = addSection();
    addTweetTextElement(section, "初期ツイート");
    const btn = addNewPostsButton(section, "新しいポストを見る");
    const clickSpy = vi.fn();
    btn.addEventListener("click", clickSpy);

    triggerReload();

    // tweetText を変更しない
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("通常タブ再選択後に未知のstatus IDのarticleが出現すると報告される", async () => {
    const tab = addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");
    const clickSpy = vi.fn();
    tab.addEventListener("click", clickSpy);

    triggerReload();

    // タブ再選択後に未知のstatus IDのarticleが出現
    addArticleWithStatusId(section, "222");

    // MutationObserver の callback 実行を待つ
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("通常タブ再選択後に tweetText が変化しない場合は報告されない", async () => {
    const tab = addTab(true, false);
    const section = addSection();
    addTweetTextElement(section, "初期ツイート");
    const clickSpy = vi.fn();
    tab.addEventListener("click", clickSpy);

    triggerReload();

    // tweetText を変更しない
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("更新前にarticleが存在しない場合更新後に最初に出現したarticleは基準になるだけで報告されない", async () => {
    addTab(true, false);
    const section = addSection();
    // 最初は article が無い
    const clickSpy = vi.fn();
    const tabs = document.querySelectorAll<HTMLElement>("div[role='tab']");
    tabs.forEach((t) => t.addEventListener("click", clickSpy));

    triggerReload();

    // 見たことのある最新がまだ無いので、最初に出現したarticleは基準になるだけ
    addArticleWithStatusId(section, "999");

    // MutationObserver の callback 実行を待つ
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("MutationObserver がタイムアウト（30秒）で打ち切られるとその後の変化は報告されない", async () => {
    addTab(true, false);
    const section = addSection();
    const tweetText = addTweetTextElement(section, "初期ツイート");
    const clickSpy = vi.fn();
    const tabs = document.querySelectorAll<HTMLElement>("div[role='tab']");
    tabs.forEach((t) => t.addEventListener("click", clickSpy));

    triggerReload();

    // 30秒経過（タイムアウト）
    vi.advanceTimersByTime(30000);

    // タイムアウト後に tweetText を変更
    tweetText.innerHTML = "新しいツイート";

    // これ以上時間を進めても報告されない
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("scrollToTop 指定時はスクロール位置を先頭に戻してから knownIds のスナップショットを取得する", async () => {
    setScrolling(300);
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");
    const clickSpy = vi.fn();
    const tabs = document.querySelectorAll<HTMLElement>("div[role='tab']");
    tabs.forEach((t) => t.addEventListener("click", clickSpy));

    triggerReload(true);

    // スクロール位置が先頭に戻っていること。
    // ここで scrollTop がリセットされないままだと、直後の isScrolling() チェックで
    // triggerReload が早期returnし監視自体が開始されないため、後続の report も発生しない。
    expect(scrollingElementStub.scrollTop).toBe(0);

    // knownIds スナップショット取得後に新しいstatus IDのarticleが出現
    addArticleWithStatusId(section, "222");
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("フォロー中タブがアクティブで新着ボタンが即座には存在せず後から非同期に追加された場合ボタン出現後クリックされ未知status IDのarticle出現で報告される", async () => {
    // ボタン待ちobserverとstatus ID差分監視observer（currentTweetObserver）が同じ変数を
    // 共有していると、triggerReload内でtriggerFollowingRefresh直後に呼ばれる
    // waitForNewTweetがボタン待ちobserverをdisconnectしてしまい、非同期出現ボタンを
    // 検知できなくなる回帰を防ぐ。
    addTab(true, true);
    const section = addSection();
    addArticleWithStatusId(section, "111");
    const clickSpy = vi.fn();

    triggerReload();
    expect(invokeMock).not.toHaveBeenCalled();

    // ボタンが即座には存在せず、後から非同期に追加される
    const btn = addNewPostsButton(section, "新しいポストを見る");
    btn.addEventListener("click", clickSpy);

    // ボタン出現検知のMutationObserverコールバック（マイクロタスク）のみをフラッシュする。
    // ここで vi.runAllTimersAsync() を使うと 30秒のタイムアウトまで一気に進んでしまい、
    // まだ役目を終えていない status ID差分監視observer側のタイムアウトも
    // 巻き込んで disconnect されてしまうため、advanceTimersByTimeAsync(0) を使う。
    await vi.advanceTimersByTimeAsync(0);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();

    // ボタンクリック後に未知のstatus IDのarticleが出現
    addArticleWithStatusId(section, "222");

    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("複数回 triggerReload が呼ばれても前回の MutationObserver が disconnect される", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");
    const clickSpy = vi.fn();
    const tabs = document.querySelectorAll<HTMLElement>("div[role='tab']");
    tabs.forEach((t) => t.addEventListener("click", clickSpy));

    // 1回目
    triggerReload();

    // 2回目（前回の observer が disconnect される）
    triggerReload();

    // 未知のstatus IDのarticleを追加
    addArticleWithStatusId(section, "222");
    await vi.runAllTimersAsync();

    // 最新の observer のみが報告する（重複報告なし）
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});

describe("inject/auto_reload の新着判定（見たことのある最新との比較）", () => {
  beforeEach(async () => {
    // 新着判定の基準（見たことのある最新）はページ読み込みごとにリセットされるため、
    // テストごとにモジュールを読み込み直して IIFE を再実行する。
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  it("監視開始後に未知のstatus IDを持つarticleが出現すると新着として報告される", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");

    triggerReload();

    // 既知IDに含まれない新しいarticleが追加される
    addArticleWithStatusId(section, "222");

    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("監視中にスクロールを検知すると新着報告せず判定を打ち切る", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");

    triggerReload();

    // 監視期間中にユーザーがスクロールする
    setScrolling(100);

    // 未知IDのarticleが追加され mutation が発火するが、スクロール中のため打ち切られる
    addArticleWithStatusId(section, "222");

    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("通常ページでは先頭へ戻した後でも、スクロール中は新着を報告せずスクロール位置も補正しない", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "111");

    // 先頭へ戻す指定つきで実行し、ユーザー操作は一切行わない
    triggerReload(true);

    setScrolling(100);
    addArticleWithStatusId(section, "222");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(scrollingElementStub.scrollTop).toBe(100);
  });

  it("スクロール中のDOM再構成（recycle相当のarticle入れ替え、IDは同じ）では新着報告されない", async () => {
    // 仮想化リストはスクロールに伴いビューポート外のarticleをDOMから削除し、
    // 別のarticle要素として再追加する（recycle）。この際 status ID 自体は
    // 既知のままであるため、childList mutation が発生しても新着として
    // 報告してはならない（DOM順先頭要素のinnerHTML比較方式で誤検出していた
    // 回帰の再発防止テスト）。
    addTab(true, false);
    const section = addSection();
    const article = addArticleWithStatusId(section, "111");

    triggerReload();

    // recycle相当: 既存articleを削除し、同じstatus IDのarticleを再追加する
    article.remove();
    addArticleWithStatusId(section, "111");

    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  /** 1 回分の triggerReload（通常タブの再選択経路）を実行する。 */
  function reloadOnNormalTab(): void {
    triggerReload();
  }

  function expectReportedOnce(): void {
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  }

  it("見たことのある最も新しいポストより新しいポストが現れると新着として報告される", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    reloadOnNormalTab();
    addArticleWithStatusId(section, "1001");
    await vi.runAllTimersAsync();

    expectReportedOnce();
  });

  it("見たことのある最も新しいポストより古いポストだけが現れても新着として報告されない", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    reloadOnNormalTab();
    addArticleWithStatusId(section, "900");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("表示が入れ替わっても見たことのある最新より新しいポストがなければ新着として報告されない", async () => {
    addTab(true, false);
    const section = addSection();
    for (const id of ["700", "800", "900", "1000"]) {
      addArticleWithStatusId(section, id);
    }

    reloadOnNormalTab();
    section.innerHTML = "";
    for (const id of ["500", "600", "700", "950"]) {
      addArticleWithStatusId(section, id);
    }
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("前回までに見たことのある最新の番号は更新をまたいで引き継がれる", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1200");

    // 1 回目の更新で 1200 を見たあと、表示が古いポストに入れ替わる
    reloadOnNormalTab();
    section.innerHTML = "";
    addArticleWithStatusId(section, "500");
    await vi.advanceTimersByTimeAsync(0);

    // 2 回目の更新で 1100 が現れても、1200 を見たことがあるので新着ではない
    reloadOnNormalTab();
    addArticleWithStatusId(section, "1100");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("前回までに見たことのある最新より新しいポストが次の更新で現れると新着として報告される", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1200");

    reloadOnNormalTab();
    section.innerHTML = "";
    addArticleWithStatusId(section, "500");
    await vi.advanceTimersByTimeAsync(0);

    reloadOnNormalTab();
    addArticleWithStatusId(section, "1201");
    await vi.runAllTimersAsync();

    expectReportedOnce();
  });

  it("同じ更新の中で新着は1回だけ報告される", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    reloadOnNormalTab();
    addArticleWithStatusId(section, "1001");
    await vi.advanceTimersByTimeAsync(0);
    addArticleWithStatusId(section, "1002");
    await vi.runAllTimersAsync();

    expectReportedOnce();
  });

  it("ユーザーがスクロールしているあいだは新着として報告されない", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    reloadOnNormalTab();
    setScrolling(100);
    section.innerHTML = "";
    addArticleWithStatusId(section, "500");
    addArticleWithStatusId(section, "1001");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("スクロール中に見えたポストも見たことのある最新として次の更新へ引き継がれる", async () => {
    addTab(true, false);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    reloadOnNormalTab();
    setScrolling(100);
    addArticleWithStatusId(section, "1001");
    await vi.advanceTimersByTimeAsync(0);

    // スクロールが戻ったあとの次の更新で、1001 は既に見たことがあるため新着ではない
    setScrolling(0);
    section.innerHTML = "";
    addArticleWithStatusId(section, "500");
    reloadOnNormalTab();
    addArticleWithStatusId(section, "1001");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("表示中のポストがないときは新着として報告されない", async () => {
    addTab(true, false);
    const section = addSection();

    reloadOnNormalTab();
    section.appendChild(document.createElement("div"));
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  describe("通知ページ", () => {
    beforeEach(() => {
      history.pushState({}, "", "/notifications");
    });

    it("見たことのある最新の通知時刻より新しい通知が現れると新着として報告される", async () => {
      addTab(true, false);
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      reloadOnNormalTab();
      section.appendChild(buildNotificationArticle("2026-09-19T01:00:00Z"));
      await vi.runAllTimersAsync();

      expectReportedOnce();
    });

    it("ポストの識別番号がないいいね通知でも新着として検知される", async () => {
      addTab(true, false);
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      reloadOnNormalTab();
      // status リンクを持たない通知（いいね通知）
      const likeNotification = buildNotificationArticle("2026-09-19T01:00:00Z");
      section.appendChild(likeNotification);
      await vi.runAllTimersAsync();

      expect(extractStatusId(likeNotification)).toBeNull();
      expectReportedOnce();
    });

    it("見たことのある最新の通知時刻より古い通知だけが現れても新着として報告されない", async () => {
      addTab(true, false);
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      reloadOnNormalTab();
      section.appendChild(buildNotificationArticle("2026-09-18T23:00:00Z"));
      await vi.runAllTimersAsync();

      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("通知の時刻が読み取れないときは新着として報告されない", async () => {
      addTab(true, false);
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      reloadOnNormalTab();
      section.appendChild(buildNotificationArticle(null));
      section.appendChild(buildNotificationArticle("不正な日時"));
      await expect(vi.runAllTimersAsync()).resolves.not.toThrow();

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });
});

/** scrollTop への代入（書き込み）を記録できるようにする。afterEach で restoreScrollTopRecorder を呼ぶこと。 */
function recordScrollTopWrites(): number[] {
  const writes: number[] = [];
  let value = scrollingElementStub.scrollTop;
  Object.defineProperty(scrollingElementStub, "scrollTop", {
    get: () => value,
    set: (next: number) => {
      value = next;
      writes.push(next);
    },
    configurable: true,
  });
  return writes;
}

function restoreScrollTopRecorder(): void {
  Object.defineProperty(scrollingElementStub, "scrollTop", {
    value: 0,
    writable: true,
    configurable: true,
  });
}

/** document の表示状態（visibilityState / hidden）を差し替える。afterEach で restoreDocumentVisibility を呼ぶこと。 */
function setDocumentVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => state === "hidden",
  });
}

function restoreDocumentVisibility(): void {
  for (const key of ["visibilityState", "hidden"]) {
    delete (document as unknown as Record<string, unknown>)[key];
  }
}

const visibilityChangeListeners: EventListener[] = [];

/** visibilitychange が発火した時点の表示状態を順に記録する。afterEach で removeVisibilityChangeListeners を呼ぶこと。 */
function recordVisibilityChanges(onChange?: () => void): string[] {
  const states: string[] = [];
  const listener: EventListener = () => {
    states.push(document.visibilityState);
    onChange?.();
  };
  document.addEventListener("visibilitychange", listener);
  visibilityChangeListeners.push(listener);
  return states;
}

function removeVisibilityChangeListeners(): void {
  for (const listener of visibilityChangeListeners.splice(0)) {
    document.removeEventListener("visibilitychange", listener);
  }
}

/** スクロール往復の待ち時間（ms）。 */
const ROUNDTRIP_WAIT_MS = 60;
/** スクロール往復で下へスクロールする最小距離（px）。 */
const ROUNDTRIP_MIN_DISTANCE_PX = 250;
/** ページを開いた直後・戻る/進む操作の直後とみなす時間（ms）。 */
const NAVIGATION_GRACE_MS = 2000;
/** ユーザー入力の直後とみなす時間（ms）。 */
const USER_INPUT_GRACE_MS = 1000;
/** 下限（250px）が効く低いビューポートの高さ（px）。既定で使う。 */
const LOW_VIEWPORT_HEIGHT_PX = 300;

const originalInnerHeight = window.innerHeight;

/** ビューポート高さ（window.innerHeight）を差し替える。afterEach で restoreViewportHeight を呼ぶこと。 */
function setViewportHeight(height: number): void {
  Object.defineProperty(window, "innerHeight", {
    value: height,
    configurable: true,
    writable: true,
  });
}

function restoreViewportHeight(): void {
  setViewportHeight(originalInnerHeight);
}

/** path のページを開いた直後の状態にする（SPA で移ってきたのではなく、そこから始まるカラム）。 */
async function setUpAutoReloadPage(path = "/home"): Promise<void> {
  history.replaceState({}, "", path);
  // 下へスクロールする距離はビューポート高さに比例するため、既定では下限が効く高さに固定する。
  setViewportHeight(LOW_VIEWPORT_HEIGHT_PX);
  // 新着判定の基準（見たことのある最新）と往復中フラグはページ読み込みごとにリセットされるため、
  // テストごとにモジュールを読み込み直して IIFE を再実行する。
  vi.resetModules();
  await import("./auto_reload");
  document.body.innerHTML = "";
  invokeMock.mockClear();
  setScrolling(0);
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWebview: { label: "column-1" } },
  };
  window.__TAURI__ = { core: { invoke: invokeMock } };
  vi.useFakeTimers();
}

// 各テストが読み込んだモジュールの常時監視を、テストの終了時に解除する。
afterEach(() => {
  window.__multiColumnX?.disposeAutoReloadWatchers?.();
  restoreDocumentVisibility();
  removeVisibilityChangeListeners();
});

/** スクロール位置を変え、scroll イベントで通知する（実環境では位置が変われば scroll イベントが出る）。 */
function scrollTo(scrollTop: number): void {
  setScrolling(scrollTop);
  window.dispatchEvent(new Event("scroll"));
}

function expectReportedNewPostOnce(): void {
  expect(invokeMock).toHaveBeenCalledTimes(1);
  expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
    count: 1,
  });
}

describe("inject/auto_reload 検索ページの更新", () => {
  let scrollWrites: number[];

  beforeEach(async () => {
    await setUpAutoReloadPage("/search?q=rust&f=live");
    scrollWrites = recordScrollTopWrites();
  });

  afterEach(() => {
    // 途中のスクロール往復が次のテストへ持ち越されないよう、保留中のタイマーを流し切る
    vi.runAllTimers();
    vi.useRealTimers();
    restoreScrollTopRecorder();
    restoreViewportHeight();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  /** 検索ページのタブ（a[role=tab]）を作る。クリックで選択状態が移る X の挙動を再現する。 */
  function addSearchTabs(
    names: string[],
    selectedIndex: number,
  ): HTMLAnchorElement[] {
    const tabs = names.map((name, i) => {
      const tab = document.createElement("a");
      tab.setAttribute("role", "tab");
      tab.setAttribute("href", `/search?q=rust&f=${name}`);
      tab.setAttribute("aria-selected", String(i === selectedIndex));
      document.body.appendChild(tab);
      return tab;
    });
    for (const tab of tabs) {
      tab.addEventListener("click", (event) => {
        // X の SPA 遷移を再現する（jsdom の実ナビゲーションを起こさない）
        event.preventDefault();
        for (const t of tabs)
          t.setAttribute("aria-selected", String(t === tab));
      });
    }
    return tabs;
  }

  /** 各タブのクリックを name の配列として記録する。 */
  function recordClicks(tabs: HTMLAnchorElement[], names: string[]): string[] {
    const clicks: string[] = [];
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => clicks.push(names[i]));
    });
    return clicks;
  }

  const TAB_NAMES = ["top", "live", "user", "media", "list"];

  it("検索カラムで自動更新が動くと下へスクロールしてから先頭へ戻る", async () => {
    addSearchTabs(TAB_NAMES, 1);
    addSection();
    expect(scrollingElementStub.scrollTop).toBe(0);

    triggerReload();
    expect(scrollingElementStub.scrollTop).toBeGreaterThanOrEqual(
      ROUNDTRIP_MIN_DISTANCE_PX,
    );

    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("背の高いビューポートでは高さに比例した距離まで下へスクロールしてから先頭へ戻る", async () => {
    setViewportHeight(1424);
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(Math.max(...scrollWrites)).toBeGreaterThanOrEqual(712);
    expect(scrollWrites[scrollWrites.length - 1]).toBe(0);
  });

  it("低いビューポートでは最小距離まで下へスクロールする", async () => {
    setViewportHeight(300);
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(scrollWrites).toEqual([250, 0]);
  });

  it("先頭へ戻す前には必ず待ち時間が置かれる", async () => {
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    expect(scrollingElementStub.scrollTop).toBeGreaterThanOrEqual(
      ROUNDTRIP_MIN_DISTANCE_PX,
    );

    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS - 1);
    expect(scrollingElementStub.scrollTop).toBeGreaterThanOrEqual(
      ROUNDTRIP_MIN_DISTANCE_PX,
    );

    await vi.advanceTimersByTimeAsync(1);
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("検索ページのどのタブが選択されていても同じスクロール往復で更新される", async () => {
    const tabs = addSearchTabs(TAB_NAMES, 0);
    const clicks = recordClicks(tabs, TAB_NAMES);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(clicks).toEqual([]);
    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX, 0]);
  });

  it("自動更新のあとも選択中のタブは実行前と同じである", async () => {
    const tabs = addSearchTabs(TAB_NAMES, 1);
    addSection();
    const urlBefore = location.href;

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000);

    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(location.href).toBe(urlBefore);
  });

  it("自動更新ではタブの切り替えは行われない", async () => {
    const tabs = addSearchTabs(TAB_NAMES, 1);
    const clicks = recordClicks(tabs, TAB_NAMES);
    const clickSpy = vi.spyOn(HTMLElement.prototype, "click");
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000);

    expect(clicks).toEqual([]);
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("ホームのカラムの自動更新は従来どおりの手順で行われる", async () => {
    history.replaceState({}, "", "/");
    const homeTab = addTab(true, false);
    const homeClickSpy = vi.fn();
    homeTab.addEventListener("click", homeClickSpy);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000);

    expect(homeClickSpy).toHaveBeenCalledTimes(1);
    expect(scrollWrites).toEqual([]);
  });

  it("通知・検索以外のページでは検索ページ専用のスクロール往復は行われない", async () => {
    history.replaceState({}, "", "/i/lists/123");
    const tabs = addSearchTabs(TAB_NAMES, 1);
    const clicks = recordClicks(tabs, TAB_NAMES);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000);

    expect(clicks).toEqual([]);
    expect(scrollWrites).toEqual([]);
  });

  it("ユーザーがスクロールしているときは検索カラムの自動更新を行わない", async () => {
    setScrolling(100);
    scrollWrites.length = 0;
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000);

    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(100);
  });

  it("先頭へ戻す指定つきの自動更新はスクロール中でも先頭へ戻してから更新する", async () => {
    setScrolling(100);
    scrollWrites.length = 0;
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload(true);

    expect(scrollWrites).toEqual([0, ROUNDTRIP_MIN_DISTANCE_PX]);
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);
    expect(scrollWrites).toEqual([0, ROUNDTRIP_MIN_DISTANCE_PX, 0]);
  });

  it("往復の途中でもう一度自動更新が実行されても二重に往復しない", async () => {
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX, 0]);
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("往復が完了したあとは次の自動更新を再び実行できる", async () => {
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);
    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(scrollWrites).toEqual([
      ROUNDTRIP_MIN_DISTANCE_PX,
      0,
      ROUNDTRIP_MIN_DISTANCE_PX,
      0,
    ]);
  });

  it("往復の途中でページが検索ページでなくなってもエラーにならず先頭へ戻す操作は行われない", async () => {
    addSearchTabs(TAB_NAMES, 1);
    addSection();

    triggerReload();
    history.pushState({}, "", "/home");

    await expect(
      vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS + 5000),
    ).resolves.not.toThrow();
    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX]);

    // 検索ページへ戻ると、再び自動更新が実行できる（往復中フラグが戻っている）
    history.pushState({}, "", "/search?q=rust&f=live");
    setScrolling(0);
    scrollWrites.length = 0;
    triggerReload();
    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX]);
  });

  it("スクロール往復のあとに見たことのある最新より新しいポストが現れると新着として報告される", async () => {
    addSearchTabs(TAB_NAMES, 1);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    addArticleWithStatusId(section, "1001");
    await vi.advanceTimersByTimeAsync(0);

    expectReportedNewPostOnce();
  });

  it("先頭固定の時間が過ぎた後に遅れて新着が挿入されてずれても、ユーザー操作が無ければ補正して新着を報告する", async () => {
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
    addSearchTabs(TAB_NAMES, 1);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);
    await vi.advanceTimersByTimeAsync(1500);

    setScrolling(120);
    addArticleWithStatusId(section, "1001");
    await vi.advanceTimersByTimeAsync(0);

    expect(scrollingElementStub.scrollTop).toBe(0);
    expectReportedNewPostOnce();
  });

  it("スクロール往復のあとに見たことのある最新より古いポストだけが現れても新着として報告されない", async () => {
    addSearchTabs(TAB_NAMES, 1);
    const section = addSection();
    addArticleWithStatusId(section, "1000");

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    addArticleWithStatusId(section, "900");
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("inject/auto_reload 検索ページの位置の読み出しによる更新", () => {
  /** 位置の読み出しを置き換える時間（ms）。 */
  const SHIFT_HOLD_MS = 100;
  /** 低いビューポート（300px）で上へずらす距離（px）。 */
  const SHIFT_DISTANCE_PX = ROUNDTRIP_MIN_DISTANCE_PX;
  let scrollWrites: number[];
  const scrollListeners: EventListener[] = [];

  beforeEach(async () => {
    await setUpAutoReloadPage("/search?q=rust&f=live");
    scrollWrites = recordScrollTopWrites();
  });

  afterEach(() => {
    for (const listener of scrollListeners.splice(0)) {
      window.removeEventListener("scroll", listener);
    }
    vi.runAllTimers();
    vi.useRealTimers();
    restoreScrollTopRecorder();
    restoreViewportHeight();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  interface Timeline {
    section: HTMLElement;
    root: HTMLElement;
    wrap: HTMLElement;
    cell: HTMLElement;
  }

  /** section > div(root) > div(wrap) > cell という、セルの親から section 直下まで祖先が続く構造を作る。 */
  function addTimeline(): Timeline {
    const section = addSection();
    const root = document.createElement("div");
    const wrap = document.createElement("div");
    const cell = document.createElement("div");
    cell.dataset.testid = "cellInnerDiv";
    section.appendChild(root);
    root.appendChild(wrap);
    wrap.appendChild(cell);
    return { section, root, wrap, cell };
  }

  /** scroll が発火するたびに onScroll の戻り値を順に記録する。afterEach で外される。 */
  function recordScrolls<T>(onScroll: () => T): T[] {
    const records: T[] = [];
    const listener: EventListener = () => {
      records.push(onScroll());
    };
    window.addEventListener("scroll", listener);
    scrollListeners.push(listener);
    return records;
  }

  function ownRectReader(el: Element): PropertyDescriptor | undefined {
    return Object.getOwnPropertyDescriptor(el, "getBoundingClientRect");
  }

  /** 更新の前後と途中で数える、画面（body 配下と html 直下）の要素数。 */
  function countPageElements(): [number, number] {
    return [
      document.body.querySelectorAll("*").length,
      document.documentElement.children.length,
    ];
  }

  it("検索ページの更新ではスクロールせずに先頭から離れて戻ったと認識させる", async () => {
    const { root, wrap } = addTimeline();
    const tops = recordScrolls(() => [
      root.getBoundingClientRect().top,
      wrap.getBoundingClientRect().top,
    ]);

    triggerReload();

    expect(tops).toEqual([[-SHIFT_DISTANCE_PX, -SHIFT_DISTANCE_PX]]);

    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS - 1);
    expect(tops).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(tops).toEqual([
      [-SHIFT_DISTANCE_PX, -SHIFT_DISTANCE_PX],
      [0, 0],
    ]);
    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("背の高いビューポートでは高さに比例した距離だけ上へずれて読める", async () => {
    setViewportHeight(1424);
    const { root } = addTimeline();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(tops).toEqual([-712, 0]);
  });

  it("検索の更新が終わると位置の読み出しの置き換えが残らない", async () => {
    const { root, wrap, cell } = addTimeline();

    triggerReload();
    expect(ownRectReader(root)).toBeDefined();
    expect(ownRectReader(wrap)).toBeDefined();

    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(ownRectReader(root)).toBeUndefined();
    expect(ownRectReader(wrap)).toBeUndefined();
    expect(ownRectReader(cell)).toBeUndefined();
  });

  it("検索の更新が終わると、もとから自前の位置の読み出しを持っていた要素はそれが残る", async () => {
    const { root, wrap } = addTimeline();
    const own = vi.fn(() => new DOMRect(0, 7, 0, 0));
    Object.defineProperty(root, "getBoundingClientRect", {
      configurable: true,
      value: own,
    });
    const original = ownRectReader(root);

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(ownRectReader(root)).toEqual(original);
    expect(root.getBoundingClientRect().top).toBe(7);
    expect(ownRectReader(wrap)).toBeUndefined();
  });

  it("検索の更新が失敗しても位置の読み出しの置き換えが残らない", async () => {
    const { root, wrap } = addTimeline();
    const spy = vi.spyOn(window, "dispatchEvent").mockImplementation(() => {
      throw new Error("発火に失敗");
    });

    expect(() => triggerReload()).not.toThrow();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS * 5);

    expect(ownRectReader(root)).toBeUndefined();
    expect(ownRectReader(wrap)).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);

    // 失敗のあとも次の更新を実行できる
    spy.mockRestore();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);
    triggerReload();
    expect(tops).toEqual([-SHIFT_DISTANCE_PX]);
  });

  it("検索の更新の途中でスクリプトが再読み込みされても加えた変更が残らない", async () => {
    const { root, wrap } = addTimeline();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);

    triggerReload();
    expect(ownRectReader(root)).toBeDefined();

    window.__multiColumnX.disposeAutoReloadWatchers?.();

    expect(ownRectReader(root)).toBeUndefined();
    expect(ownRectReader(wrap)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS * 5);
    expect(tops).toEqual([-SHIFT_DISTANCE_PX]);
    expect(scrollWrites).toEqual([]);
  });

  it("検索ページにポストが無いときは従来のスクロール往復で更新する", async () => {
    addSection();
    const tops = recordScrolls(() => scrollingElementStub.scrollTop);

    triggerReload();
    expect(scrollingElementStub.scrollTop).toBeGreaterThanOrEqual(
      ROUNDTRIP_MIN_DISTANCE_PX,
    );
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX, 0]);
    expect(scrollingElementStub.scrollTop).toBe(0);
    expect(tops).toEqual([]);
  });

  it("検索ページにタイムラインの枠が見つからないときは従来のスクロール往復で更新する", async () => {
    // セルの親が section そのもの（祖先が取れない）
    const section = addSection();
    const cell = document.createElement("div");
    cell.dataset.testid = "cellInnerDiv";
    section.appendChild(cell);

    triggerReload();
    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);

    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX, 0]);
    expect(scrollingElementStub.scrollTop).toBe(0);
    expect(ownRectReader(cell)).toBeUndefined();
  });

  it("検索の更新中にもう一度更新しても二重に実行しない", async () => {
    const { root } = addTimeline();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);

    triggerReload();
    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(tops).toEqual([-SHIFT_DISTANCE_PX, 0]);
    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("検索の更新が完了したあとは次の更新を再び実行できる", async () => {
    const { root } = addTimeline();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);
    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(tops).toEqual([-SHIFT_DISTANCE_PX, 0, -SHIFT_DISTANCE_PX, 0]);
  });

  it("更新のために操作を遮る要素を画面に加えない（検索）", async () => {
    addTimeline();
    const before = countPageElements();
    const during = recordScrolls(countPageElements);

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(during).toHaveLength(2);
    for (const counts of during) expect(counts).toEqual(before);
    expect(countPageElements()).toEqual(before);
  });

  it("先頭以外を表示している間の検索の自動更新は何もしない", async () => {
    const { root } = addTimeline();
    const tops = recordScrolls(() => root.getBoundingClientRect().top);
    setScrolling(100);
    scrollWrites.length = 0;

    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(tops).toEqual([]);
    expect(ownRectReader(root)).toBeUndefined();
    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(100);
  });

  it("先頭以外からの検索の手動更新は先頭へ戻してから更新する", async () => {
    const { root } = addTimeline();
    const scrollTopAtSignal = recordScrolls(
      () => scrollingElementStub.scrollTop,
    );
    const tops = recordScrolls(() => root.getBoundingClientRect().top);
    setScrolling(100);
    scrollWrites.length = 0;

    triggerReload(true);
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(scrollWrites).toEqual([0]);
    expect(scrollingElementStub.scrollTop).toBe(0);
    expect(scrollTopAtSignal).toEqual([0, 0]);
    expect(tops).toEqual([-SHIFT_DISTANCE_PX, 0]);
  });

  it("更新の直後に新着が先頭へ入ってずれても先頭へ戻される（検索）", async () => {
    const { cell } = addTimeline();
    addArticleWithStatusId(cell, "1000");

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    setScrolling(120);
    addArticleWithStatusId(cell, "1001");
    await vi.advanceTimersByTimeAsync(0);

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  for (const type of ["wheel", "touchstart", "keydown", "mousedown"]) {
    it(`更新の直後でも${type}の操作をした後にずれた表示位置は戻さない（検索）`, async () => {
      const { cell } = addTimeline();
      addArticleWithStatusId(cell, "1000");

      triggerReload();
      await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

      window.dispatchEvent(new Event(type));
      setScrolling(120);
      addArticleWithStatusId(cell, "1001");
      window.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(0);

      expect(scrollingElementStub.scrollTop).toBe(120);
    });
  }

  it("更新で現れた新着は未読として1回だけ報告する（検索）", async () => {
    const { cell } = addTimeline();
    addArticleWithStatusId(cell, "1000");

    triggerReload();
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    addArticleWithStatusId(cell, "1001");
    await vi.advanceTimersByTimeAsync(0);

    expectReportedNewPostOnce();
  });

  it("位置を置き換えている間に現れた新着も未読として1回だけ報告する（検索）", async () => {
    const { cell } = addTimeline();
    addArticleWithStatusId(cell, "1000");

    triggerReload();
    addArticleWithStatusId(cell, "1001");
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS + 5000);

    expectReportedNewPostOnce();
  });

  it("位置を置き換えている間にページが検索ページでなくなっても元へ戻り、先頭への固定はしない", async () => {
    const { root, wrap } = addTimeline();

    triggerReload();
    history.pushState({}, "", "/home");
    await vi.advanceTimersByTimeAsync(SHIFT_HOLD_MS);

    expect(ownRectReader(root)).toBeUndefined();
    expect(ownRectReader(wrap)).toBeUndefined();

    setScrolling(120);
    window.dispatchEvent(new Event("scroll"));
    expect(scrollingElementStub.scrollTop).toBe(120);
  });
});

describe("inject/auto_reload 通知ページの更新", () => {
  let scrollWrites: number[];

  beforeEach(async () => {
    await setUpAutoReloadPage();
    history.pushState({}, "", "/notifications");
    scrollWrites = recordScrollTopWrites();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    restoreScrollTopRecorder();
    restoreViewportHeight();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  describe("表示状態の切り替えによる更新", () => {
    /** 更新の前後と途中で数える、画面（body 配下と html 直下）の要素数。 */
    function countPageElements(): [number, number] {
      return [
        document.body.querySelectorAll("*").length,
        document.documentElement.children.length,
      ];
    }

    for (const viewportHeight of [300, 1424]) {
      it(`ビューポートの高さが${viewportHeight}pxでも、通知ページの更新ではスクロールしない`, async () => {
        setViewportHeight(viewportHeight);
        setDocumentVisibility("visible");
        addSection();

        triggerReload();
        await vi.advanceTimersByTimeAsync(5000);

        expect(scrollWrites).toEqual([]);
        expect(scrollingElementStub.scrollTop).toBe(0);
      });
    }

    const NOTIFICATION_PATHS = [
      ["通知（すべて）", "/notifications"],
      ["通知（@ポスト）", "/notifications/mentions"],
    ] as const;

    for (const [label, path] of NOTIFICATION_PATHS) {
      it(`通知ページの更新ではスクロールせずに取得を促す（${label}）`, async () => {
        history.replaceState({}, "", path);
        setDocumentVisibility("visible");
        const states = recordVisibilityChanges();
        addSection();

        triggerReload();
        await vi.advanceTimersByTimeAsync(5000);

        expect(scrollWrites).toEqual([]);
        expect(scrollingElementStub.scrollTop).toBe(0);
        expect(states).toEqual(["hidden", "visible"]);
      });
    }

    it("通知ページの更新の合図は window のリスナーにも届く", () => {
      setDocumentVisibility("visible");
      const received: string[] = [];
      const listener = (): void => {
        received.push(document.visibilityState);
      };
      window.addEventListener("visibilitychange", listener);
      addSection();

      try {
        triggerReload();
      } finally {
        window.removeEventListener("visibilitychange", listener);
      }

      expect(received).toEqual(["hidden", "visible"]);
    });

    it("通知ページの更新後は差し替えた表示状態が元に戻る", () => {
      const before = {
        visibilityState: document.visibilityState,
        hidden: document.hidden,
      };
      addSection();

      triggerReload();

      expect(
        Object.getOwnPropertyDescriptor(document, "visibilityState"),
      ).toBeUndefined();
      expect(
        Object.getOwnPropertyDescriptor(document, "hidden"),
      ).toBeUndefined();
      expect(document.visibilityState).toBe(before.visibilityState);
      expect(document.hidden).toBe(before.hidden);
    });

    it("通知ページの更新後は、もとから差し替えられていた表示状態もそのまま残る", () => {
      setDocumentVisibility("visible");
      const original = {
        visibilityState: Object.getOwnPropertyDescriptor(
          document,
          "visibilityState",
        ),
        hidden: Object.getOwnPropertyDescriptor(document, "hidden"),
      };
      addSection();

      triggerReload();

      expect(
        Object.getOwnPropertyDescriptor(document, "visibilityState"),
      ).toEqual(original.visibilityState);
      expect(Object.getOwnPropertyDescriptor(document, "hidden")).toEqual(
        original.hidden,
      );
      expect(document.visibilityState).toBe("visible");
    });

    it("ページが実際に非表示のときの通知の更新後は非表示として伝わる", () => {
      setDocumentVisibility("hidden");
      const states = recordVisibilityChanges();
      addSection();

      triggerReload();

      expect(states[states.length - 1]).toBe("hidden");
      expect(document.visibilityState).toBe("hidden");
    });

    it("通知ページの更新が失敗しても差し替えた表示状態が元に戻る", () => {
      addSection();
      vi.spyOn(document, "dispatchEvent").mockImplementation(() => {
        throw new Error("発火に失敗");
      });

      expect(() => triggerReload()).not.toThrow();

      expect(
        Object.getOwnPropertyDescriptor(document, "visibilityState"),
      ).toBeUndefined();
      expect(
        Object.getOwnPropertyDescriptor(document, "hidden"),
      ).toBeUndefined();
    });

    it("更新のために操作を遮る要素を画面に加えない（通知）", () => {
      setDocumentVisibility("visible");
      addSection();
      const before = countPageElements();
      const during: [number, number][] = [];
      recordVisibilityChanges(() => during.push(countPageElements()));

      triggerReload();

      expect(during).toHaveLength(2);
      for (const counts of during) expect(counts).toEqual(before);
      expect(countPageElements()).toEqual(before);
    });
  });

  it("通知ページの自動更新ではタブはクリックされない", async () => {
    const anchorTab = document.createElement("a");
    anchorTab.setAttribute("role", "tab");
    anchorTab.setAttribute("aria-selected", "true");
    const anchorTablist = document.createElement("div");
    anchorTablist.setAttribute("role", "tablist");
    anchorTablist.appendChild(anchorTab);
    document.body.appendChild(anchorTablist);
    const anchorClickSpy = vi.fn((event: Event) => event.preventDefault());
    anchorTab.addEventListener("click", anchorClickSpy);
    const divTab = addTab(false, false);
    const divClickSpy = vi.fn();
    divTab.addEventListener("click", divClickSpy);
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(anchorClickSpy).not.toHaveBeenCalled();
    expect(divClickSpy).not.toHaveBeenCalled();
    expect(anchorTab.getAttribute("aria-selected")).toBe("true");
    expect(divTab.getAttribute("aria-selected")).toBe("false");
  });

  it("先頭以外を表示している間の通知の自動更新は何もしない", async () => {
    setDocumentVisibility("visible");
    const states = recordVisibilityChanges();
    setScrolling(100);
    scrollWrites.length = 0;
    addSection();

    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(100);
    expect(states).toEqual([]);
  });

  it("通知ページで続けて自動更新が実行されても、スクロールせず表示状態も元に戻る", async () => {
    setDocumentVisibility("visible");
    const states = recordVisibilityChanges();
    addSection();

    triggerReload();
    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(scrollWrites).toEqual([]);
    expect(states).toEqual(["hidden", "visible", "hidden", "visible"]);
    expect(document.visibilityState).toBe("visible");
  });

  it("先頭以外からの通知の手動更新は先頭へ戻してから更新する", async () => {
    setDocumentVisibility("visible");
    const scrollTopAtSignal: number[] = [];
    const states = recordVisibilityChanges(() =>
      scrollTopAtSignal.push(scrollingElementStub.scrollTop),
    );
    setScrolling(100);
    scrollWrites.length = 0;
    addSection();

    triggerReload(true);

    expect(scrollWrites).toEqual([0]);
    expect(scrollingElementStub.scrollTop).toBe(0);
    expect(states).toEqual(["hidden", "visible"]);
    expect(scrollTopAtSignal).toEqual([0, 0]);
  });

  it("更新で現れた新着は未読として1回だけ報告する（通知）", async () => {
    const section = addSection();
    section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

    triggerReload();

    section.appendChild(buildNotificationArticle("2026-09-19T01:00:00Z"));
    await vi.advanceTimersByTimeAsync(0);

    expectReportedNewPostOnce();
  });

  describe("更新の開始時の新着判定", () => {
    /** 更新後の監視窓（30 秒）を流し切る。 */
    async function finishWindow(): Promise<void> {
      await vi.advanceTimersByTimeAsync(30000);
    }

    /** 更新を 1 回実行し、監視窓の完了まで進める。 */
    async function reloadAndFinish(): Promise<void> {
      triggerReload();
      await finishWindow();
    }

    it("更新の開始時に、基準より新しい通知が表示されていれば新着として報告する", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z"));
      await reloadAndFinish();
      expect(invokeMock).not.toHaveBeenCalled();

      // 更新の間に X が自前で取得して新しい通知が入る
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z"));
      triggerReload();

      expectReportedNewPostOnce();

      // 基準は 10:05 になっているので、次の更新では報告されない
      await finishWindow();
      await reloadAndFinish();
      expectReportedNewPostOnce();
    });

    it("更新の開始時に、基準より新しい通知が無ければ報告しない", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z"));
      await reloadAndFinish();

      await reloadAndFinish();

      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("最初に取り込んだ通知は基準になるだけで新着として報告しない（起動直後の取得分）", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z"));

      await reloadAndFinish();
      expect(invokeMock).not.toHaveBeenCalled();

      // 基準は 10:00 になっているので、10:05 は次の更新で新着になる
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z"));
      triggerReload();
      expectReportedNewPostOnce();
    });

    it("通知がまだ1件も表示されていない間は基準を作らず、その後の初回取得分を新着として報告しない", async () => {
      const section = addSection();

      await reloadAndFinish();
      expect(invokeMock).not.toHaveBeenCalled();

      // 初回取得で通知が表示される。基準が無かったので基準になるだけ
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z"));
      await reloadAndFinish();
      expect(invokeMock).not.toHaveBeenCalled();

      // 基準は表示中の最大時刻（10:00）になっているので、同じ時刻では報告されない
      await reloadAndFinish();
      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("ユーザーがスクロール中は更新自体を行わず、新着も報告しない", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z"));
      await reloadAndFinish();
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z"));
      // ユーザーがホイール操作でスクロールした
      window.dispatchEvent(new Event("wheel"));
      setScrolling(100);
      scrollWrites.length = 0;

      triggerReload();
      await finishWindow();

      expect(scrollWrites).toEqual([]);
      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("更新開始時に報告した新着を、続く監視窓で二重に報告しない", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z"));
      await reloadAndFinish();
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z"));

      triggerReload();
      expectReportedNewPostOnce();

      // 先頭へ戻した後の監視窓で新しい通知が現れないまま 30 秒経つ
      await finishWindow();

      expectReportedNewPostOnce();
    });
  });

  describe("先頭固定", () => {
    /** 先頭固定の時間（ms）。 */
    const PIN_MS = 1500;

    it("更新の直後にDOMが変化してscrollTopがずれても0に戻される（通知）", async () => {
      const section = addSection();

      triggerReload();

      setScrolling(120);
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));
      await vi.advanceTimersByTimeAsync(0);

      expect(scrollingElementStub.scrollTop).toBe(0);
    });

    it("先頭固定中にscrollイベントでずれた場合も0に戻される", async () => {
      addSection();

      triggerReload();

      setScrolling(80);
      window.dispatchEvent(new Event("scroll"));

      expect(scrollingElementStub.scrollTop).toBe(0);
    });

    for (const type of ["wheel", "touchstart", "keydown", "mousedown"]) {
      it(`先頭固定中に${type}のユーザー操作があったら以後は補正しない`, async () => {
        const section = addSection();

        triggerReload();

        window.dispatchEvent(new Event(type));
        setScrolling(120);
        section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));
        window.dispatchEvent(new Event("scroll"));
        await vi.advanceTimersByTimeAsync(0);

        expect(scrollingElementStub.scrollTop).toBe(120);
      });
    }

    it("先頭固定の時間経過後も、ユーザー操作が無ければX起因のずれは補正され新着が報告される", async () => {
      await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      triggerReload();
      await vi.advanceTimersByTimeAsync(PIN_MS);

      setScrolling(120);
      section.appendChild(buildNotificationArticle("2026-09-19T01:00:00Z"));
      await vi.advanceTimersByTimeAsync(0);

      expect(scrollingElementStub.scrollTop).toBe(0);
      expectReportedNewPostOnce();
    });

    for (const type of ["wheel", "touchstart", "keydown", "mousedown"]) {
      it(`先頭固定の時間経過後に${type}のユーザー操作があれば、遅れて新着が挿入されても報告せず補正しない`, async () => {
        const section = addSection();
        section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

        triggerReload();
        await vi.advanceTimersByTimeAsync(PIN_MS);

        window.dispatchEvent(new Event(type));
        setScrolling(120);
        section.appendChild(buildNotificationArticle("2026-09-19T01:00:00Z"));
        await vi.advanceTimersByTimeAsync(0);

        expect(invokeMock).not.toHaveBeenCalled();
        expect(scrollingElementStub.scrollTop).toBe(120);
      });
    }

    it("先頭固定の時間が過ぎた後にX起因でずれたままでも、次の自動更新は先頭へ補正してから更新する", async () => {
      await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
      setDocumentVisibility("visible");
      addSection();
      triggerReload();
      await vi.advanceTimersByTimeAsync(PIN_MS);

      setScrolling(30);
      scrollWrites.length = 0;
      const states = recordVisibilityChanges();
      triggerReload();

      expect(scrollWrites).toEqual([0]);
      expect(scrollingElementStub.scrollTop).toBe(0);
      expect(states).toEqual(["hidden", "visible"]);
    });

    it("ユーザーがキー操作でスクロールした位置では、次の自動更新を行わない", async () => {
      addSection();
      triggerReload();
      await vi.advanceTimersByTimeAsync(PIN_MS);

      window.dispatchEvent(new Event("keydown"));
      setScrolling(120);
      scrollWrites.length = 0;
      setDocumentVisibility("visible");
      const states = recordVisibilityChanges();
      triggerReload();
      await vi.advanceTimersByTimeAsync(5000);

      expect(scrollWrites).toEqual([]);
      expect(scrollingElementStub.scrollTop).toBe(120);
      expect(states).toEqual([]);
    });

    it("先頭固定中のずれ補正の後でも新着の通知は報告される", async () => {
      const section = addSection();
      section.appendChild(buildNotificationArticle("2026-09-19T00:45:55Z"));

      triggerReload();

      setScrolling(120);
      section.appendChild(buildNotificationArticle("2026-09-19T01:00:00Z"));
      await vi.advanceTimersByTimeAsync(0);

      expect(scrollingElementStub.scrollTop).toBe(0);
      expectReportedNewPostOnce();
    });
  });
});

/** 通知・検索ページごとの、基準となる記事・新しい記事の作り方。 */
const WATCHED_PAGES = [
  {
    label: "通知",
    path: "/notifications",
    addBaseline: (section: HTMLElement) =>
      section.appendChild(buildNotificationArticle("2026-09-19T10:00:00Z")),
    addNewer: (section: HTMLElement) =>
      section.appendChild(buildNotificationArticle("2026-09-19T10:05:00Z")),
  },
  {
    label: "検索",
    path: "/search?q=rust&f=live",
    addBaseline: (section: HTMLElement) =>
      addArticleWithStatusId(section, "1000"),
    addNewer: (section: HTMLElement) => addArticleWithStatusId(section, "1001"),
  },
] as const;

/** MutationObserver の通知（マイクロタスク）を流す。 */
async function flushDomChanges(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe("inject/auto_reload 通知・検索ページの常時監視", () => {
  let scrollWrites: number[];

  beforeEach(async () => {
    await setUpAutoReloadPage();
    history.pushState({}, "", "/notifications");
    scrollWrites = recordScrollTopWrites();
    // ページを開いた直後の猶予を抜けた状態から始める
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    restoreScrollTopRecorder();
    restoreViewportHeight();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  /** 基準となる記事を表示し、先頭を表示している状態にする。 */
  async function showBaseline(
    page: (typeof WATCHED_PAGES)[number] = WATCHED_PAGES[0],
  ): Promise<HTMLElement> {
    history.replaceState({}, "", page.path);
    const section = addSection();
    page.addBaseline(section);
    await flushDomChanges();
    // 別のページから移ってきた直後の猶予を抜けた状態から始める
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
    return section;
  }

  for (const page of WATCHED_PAGES) {
    it(`${page.label}ページで先頭を表示中にXが新着を挿入してずれたとき、ユーザー操作が無ければ先頭へ戻して新着を報告する`, async () => {
      const section = await showBaseline(page);

      setScrolling(136);
      page.addNewer(section);
      await flushDomChanges();

      expect(scrollingElementStub.scrollTop).toBe(0);
      expectReportedNewPostOnce();
    });
  }

  it("ページを開いてから最初の自動更新より前にずれても、先頭へ戻され自動更新は止まらない", async () => {
    const section = await showBaseline();
    setScrolling(136);
    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();
    expect(scrollingElementStub.scrollTop).toBe(0);

    scrollWrites.length = 0;
    setDocumentVisibility("visible");
    const states = recordVisibilityChanges();
    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(scrollWrites).toEqual([]);
    expect(states).toEqual(["hidden", "visible"]);
  });

  it("ページを開いてから最初の自動更新までに入った新着も報告される", async () => {
    const section = await showBaseline();
    expect(invokeMock).not.toHaveBeenCalled();

    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(0);
    expectReportedNewPostOnce();
  });

  it("ページを開いて最初に表示された通知は、新着として報告しない", async () => {
    history.replaceState({}, "", "/notifications");
    const section = addSection();
    await flushDomChanges();

    WATCHED_PAGES[0].addBaseline(section);
    await vi.advanceTimersByTimeAsync(30000);

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("前回の記録が無いとき、表示の途中で画面が組み立て直されても新着として知らせない", async () => {
    const cells = [unassembledCell(0, "A"), unassembledCell(1, "B")];
    const section = addSection();
    const ul = document.createElement("ul");
    cells.forEach((cell) => ul.appendChild(cell));
    section.appendChild(ul);
    await flushDomChanges();

    assembleCell(cells[0], "A");
    assembleCell(cells[1], "B");
    await flushDomChanges();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("同じ新着は 1 回だけ報告される", async () => {
    const section = await showBaseline();
    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();
    expectReportedNewPostOnce();

    triggerReload();
    await vi.advanceTimersByTimeAsync(30000);

    expectReportedNewPostOnce();
  });

  it("ユーザーがスクロール操作をした後に新着が挿入されても、先頭へ戻さず報告もしない", async () => {
    const section = await showBaseline();
    window.dispatchEvent(new Event("wheel"));
    scrollTo(100);
    // ユーザー入力の直後の猶予を超える
    await vi.advanceTimersByTimeAsync(USER_INPUT_GRACE_MS + 1);

    setScrolling(220);
    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(220);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  for (const type of ["mousedown", "touchstart"]) {
    it(`${type}で押したままのずれは、先頭へ戻さない`, async () => {
      await showBaseline();
      window.dispatchEvent(new Event(type));
      // 入力直後の猶予を超えても、押したまま（mouseup / touchend を送らない）
      await vi.advanceTimersByTimeAsync(USER_INPUT_GRACE_MS + 500);

      scrollTo(120);

      expect(scrollingElementStub.scrollTop).toBe(120);
    });
  }

  it("ユーザーが先頭へ戻した後は、再び X によるずれが補正される", async () => {
    const section = await showBaseline();
    window.dispatchEvent(new Event("wheel"));
    scrollTo(100);
    scrollTo(0);
    // 先頭へ戻ってからはユーザー操作が無いまま、入力直後の猶予を超える
    await vi.advanceTimersByTimeAsync(USER_INPUT_GRACE_MS + 1);

    setScrolling(136);
    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(0);
    expectReportedNewPostOnce();
  });

  it("下を読んでいる間に先頭へ入った新着は、先頭へ戻ったときに報告される", async () => {
    const section = await showBaseline();
    window.dispatchEvent(new Event("wheel"));
    scrollTo(100);

    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();
    expect(invokeMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(USER_INPUT_GRACE_MS + 1);
    scrollTo(0);

    expectReportedNewPostOnce();
  });

  it("カラム群の横スクロールは、カラムの操作として数えない", async () => {
    const section = await showBaseline();
    window.dispatchEvent(new WheelEvent("wheel", { deltaX: 100, deltaY: 0 }));

    setScrolling(136);
    WATCHED_PAGES[0].addNewer(section);
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(0);
    expectReportedNewPostOnce();
  });

  it("ユーザーが操作してスクロールした位置では、自動更新を行わない", async () => {
    await showBaseline();
    window.dispatchEvent(new Event("keydown"));
    scrollTo(120);
    await vi.advanceTimersByTimeAsync(USER_INPUT_GRACE_MS + 1);

    scrollWrites.length = 0;
    setDocumentVisibility("visible");
    const states = recordVisibilityChanges();
    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(120);
    expect(states).toEqual([]);
  });

  it("検索の自動更新のスクロール往復の途中では、下へのスクロールを先頭へ戻さない", async () => {
    await showBaseline(WATCHED_PAGES[1]);
    scrollWrites.length = 0;

    triggerReload();
    expect(scrollingElementStub.scrollTop).toBe(ROUNDTRIP_MIN_DISTANCE_PX);
    window.dispatchEvent(new Event("scroll"));
    // 往復の途中でもう一度自動更新が実行されても戻さない
    triggerReload();

    expect(scrollingElementStub.scrollTop).toBe(ROUNDTRIP_MIN_DISTANCE_PX);

    await vi.advanceTimersByTimeAsync(ROUNDTRIP_WAIT_MS);
    expect(scrollingElementStub.scrollTop).toBe(0);
    expect(scrollWrites).toEqual([ROUNDTRIP_MIN_DISTANCE_PX, 0]);
  });

  describe("通常ページ", () => {
    beforeEach(() => {
      history.replaceState({}, "", "/");
    });

    it("ホームでは新着の監視中にスクロール位置がずれても、報告せず位置も補正しない", async () => {
      const section = addSection();
      addArticleWithStatusId(section, "1000");
      await flushDomChanges();

      triggerReload();
      scrollTo(136);
      addArticleWithStatusId(section, "1001");
      await flushDomChanges();

      expect(scrollingElementStub.scrollTop).toBe(136);
      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("ホームでは先頭を表示中に基準より新しいポストが現れても、常時監視としては報告しない", async () => {
      const section = addSection();
      addArticleWithStatusId(section, "1000");
      await flushDomChanges();

      addArticleWithStatusId(section, "1001");
      await vi.advanceTimersByTimeAsync(30000);

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });
});

describe("inject/auto_reload 通知・検索ページを開いた直後と戻る/進む操作の直後", () => {
  let scrollWrites: number[];

  beforeEach(async () => {
    await setUpAutoReloadPage();
    history.pushState({}, "", "/notifications");
    scrollWrites = recordScrollTopWrites();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    restoreScrollTopRecorder();
    restoreViewportHeight();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  it("ページを開いた時点で先頭以外が表示されていたら、その位置はユーザーによるものとして扱う", async () => {
    const section = addSection();
    WATCHED_PAGES[0].addBaseline(section);
    await flushDomChanges();

    // ページを開いた直後に、X が先頭以外の位置を復元する（ユーザー操作は無い）
    scrollTo(30);
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
    expect(scrollingElementStub.scrollTop).toBe(30);

    scrollWrites.length = 0;
    setDocumentVisibility("visible");
    const states = recordVisibilityChanges();
    triggerReload();
    await vi.advanceTimersByTimeAsync(5000);

    expect(scrollWrites).toEqual([]);
    expect(scrollingElementStub.scrollTop).toBe(30);
    expect(states).toEqual([]);
  });

  it("戻る/進む操作の直後に X が表示位置を復元しても、先頭へ戻さない", async () => {
    const section = addSection();
    WATCHED_PAGES[0].addBaseline(section);
    await flushDomChanges();
    // ページを開いた直後の猶予を抜ける
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);

    window.dispatchEvent(new PopStateEvent("popstate"));
    scrollTo(300);

    expect(scrollingElementStub.scrollTop).toBe(300);
  });
});

describe("inject/auto_reload の更新ローディング表示", () => {
  const BAR_ID = "mcx-refresh-loading-bar";
  const TIMELINE_URL = "/i/api/graphql/abc123/HomeTimeline?variables=%7B%7D";
  const FLOW_TIMELINE_URL = "/i/api/1.1/flow/timeline.json";

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  function getBars(): NodeListOf<Element> {
    return document.querySelectorAll(`#${BAR_ID}`);
  }

  function getBar(): HTMLElement | null {
    return document.getElementById(BAR_ID);
  }

  /** 実通信を行わないフェイク XHR を open + send まで進める。 */
  function sendXhr(url: string): XMLHttpRequest {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.send();
    return xhr;
  }

  function finishXhr(xhr: XMLHttpRequest): void {
    xhr.dispatchEvent(new Event("loadend"));
  }

  beforeEach(async () => {
    // 実際の通信が起きないよう、パッチ対象の open/send をフェイクに差し替えてから読み込む。
    XMLHttpRequest.prototype.open =
      function () {} as typeof XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.send =
      function () {} as typeof XMLHttpRequest.prototype.send;
    window.__mcxLoadingXhrPatched = undefined;
    window.__mcxTimelineXhrListener = undefined;
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    setScrolling(0);
    history.replaceState({}, "", "/home");
    // jsdom 31 は style 要素の処理などを内部で setImmediate に積む。フェイク化すると
    // 実装由来ではないタイマーが getTimerCount に混ざるため、setImmediate は実物のままにする。
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    XMLHttpRequest.prototype.open = originalOpen;
    XMLHttpRequest.prototype.send = originalSend;
    window.__mcxLoadingXhrPatched = undefined;
    window.__mcxTimelineXhrListener = undefined;
    history.replaceState({}, "", "/");
  });

  it("手動更新を行うとカラム上部にローディングバーが表示される", () => {
    triggerReload(true);

    const bar = getBar();
    expect(bar).not.toBeNull();
    expect(bar?.parentElement).toBe(document.documentElement);
  });

  it("自動更新ではローディングバーは表示されない", () => {
    triggerReload();

    expect(getBar()).toBeNull();
  });

  it("スクロール中で更新がスキップされるときはローディングバーは表示されない", () => {
    // 先頭へ戻す操作が効かずスクロール位置が残る状況を再現する
    Object.defineProperty(document, "scrollingElement", {
      value: {
        get scrollTop() {
          return 100;
        },
        set scrollTop(_value: number) {},
      },
      configurable: true,
    });

    triggerReload(true);

    expect(getBar()).toBeNull();
  });

  it("取得中に再度手動更新を行ってもバーは1本のままで消える時刻が延長される", () => {
    triggerReload(true);
    vi.advanceTimersByTime(1000);
    triggerReload(true);
    vi.advanceTimersByTime(1000);

    // 最初の更新から 2000ms 経過（延長されなければ 1500ms で消えている）
    expect(getBars()).toHaveLength(1);

    vi.advanceTimersByTime(600);
    expect(getBars()).toHaveLength(0);
  });

  it("タイムライン取得が完了するとローディングバーが消える", () => {
    triggerReload(true);
    const xhr = sendXhr(TIMELINE_URL);

    vi.advanceTimersByTime(5000);
    expect(getBar()).not.toBeNull();

    finishXhr(xhr);
    // 最低表示時間（400ms）を過ぎた次のティックで消える
    vi.advanceTimersByTime(500);
    expect(getBar()).toBeNull();
  });

  it("タイムライン取得が一瞬で完了しても最低表示時間まではバーが残る", () => {
    triggerReload(true);
    finishXhr(sendXhr(TIMELINE_URL));

    vi.advanceTimersByTime(250);
    expect(getBar()).not.toBeNull();

    vi.advanceTimersByTime(250);
    expect(getBar()).toBeNull();
  });

  it("タイムライン以外の通信ではバーの表示は変わらない", () => {
    triggerReload(true);
    // 完了しない非対象の通信が残っていても、バーを延命しない
    sendXhr(FLOW_TIMELINE_URL);
    sendXhr("/i/api/graphql/abc123/UserByScreenName?variables=%7B%7D");

    vi.advanceTimersByTime(1500);

    expect(getBar()).toBeNull();
  });

  it("手動更新の前から進行中だった取得の完了ではバーは消えない", () => {
    const oldXhr = sendXhr(TIMELINE_URL);
    triggerReload(true);

    vi.advanceTimersByTime(100);
    finishXhr(oldXhr);
    vi.advanceTimersByTime(900);

    // 更新後に始まった取得は無いため、開始待ち時間（1500ms）までバーは残る
    expect(getBar()).not.toBeNull();

    vi.advanceTimersByTime(600);
    expect(getBar()).toBeNull();
  });

  const COLUMN_PATHS = [
    ["ホーム", "/home"],
    ["リスト", "/i/lists/123456"],
    ["検索", "/search"],
    ["通知", "/notifications"],
  ] as const;

  for (const [label, path] of COLUMN_PATHS) {
    it(`${label}カラムでも手動更新でバーが表示される`, () => {
      history.replaceState({}, "", path);

      triggerReload(true);

      expect(getBars()).toHaveLength(1);
    });
  }

  it("通知カラムで取得が起きなくても1.5秒でバーが消える", () => {
    history.replaceState({}, "", "/notifications");

    triggerReload(true);
    vi.advanceTimersByTime(1400);
    expect(getBar()).not.toBeNull();

    vi.advanceTimersByTime(100);
    expect(getBar()).toBeNull();
  });

  it("ローディングバーは操作を妨げない", () => {
    triggerReload(true);

    const bar = getBar() as HTMLElement;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(bar).pointerEvents).toBe("none");
    expect(getComputedStyle(bar).position).toBe("fixed");
  });

  it("ローディングバー表示中にページが切り替わっても残らない", () => {
    triggerReload(true);
    // 取得が未完了でも、ページが切り替わったら消える
    sendXhr(TIMELINE_URL);
    vi.advanceTimersByTime(500);
    expect(getBar()).not.toBeNull();

    history.pushState({}, "", "/search");
    vi.advanceTimersByTime(250);

    expect(getBar()).toBeNull();
  });

  it("消えた後は新しい手動更新で再びバーが表示される", () => {
    triggerReload(true);
    vi.advanceTimersByTime(1500);
    expect(getBar()).toBeNull();

    triggerReload(true);

    expect(getBars()).toHaveLength(1);
  });

  it("監視の解除でバーとタイマーも後始末される", () => {
    triggerReload(true);

    window.__multiColumnX.disposeAutoReloadWatchers?.();

    expect(getBar()).toBeNull();
    expect(window.__mcxTimelineXhrListener).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("モジュールを再読み込みしても通信のパッチは1回のままで通知先だけ更新される", async () => {
    const patchedSend = XMLHttpRequest.prototype.send;

    vi.resetModules();
    await import("./auto_reload");

    expect(XMLHttpRequest.prototype.send).toBe(patchedSend);
    triggerReload(true);
    const xhr = sendXhr(TIMELINE_URL);
    vi.advanceTimersByTime(5000);
    expect(getBar()).not.toBeNull();
    finishXhr(xhr);
    vi.advanceTimersByTime(500);
    expect(getBar()).toBeNull();
  });

  describe("タイムライン取得の応答の報告", () => {
    const RATE_HEADERS =
      "x-rate-limit-limit: 500\r\nx-rate-limit-remaining: 20\r\nx-rate-limit-reset: 1700000000\r\n";
    const bridgePostMessage = vi.fn();

    /** 応答の status とヘッダーを持つ XHR を完了させる。 */
    function respond(
      url: string,
      status: number,
      headersRaw: string,
    ): XMLHttpRequest {
      const xhr = sendXhr(url);
      Object.defineProperty(xhr, "status", { value: status });
      Object.defineProperty(xhr, "getAllResponseHeaders", {
        value: () => headersRaw,
      });
      finishXhr(xhr);
      return xhr;
    }

    beforeEach(() => {
      invokeMock.mockClear();
      bridgePostMessage.mockClear();
      window.__TAURI_INTERNALS__ = {
        invoke: invokeMock,
      } as unknown as typeof window.__TAURI_INTERNALS__;
      window.__TAURI__ = { core: { invoke: invokeMock } };
      window.__mcxApiRateLimitBridge = { postMessage: bridgePostMessage };
    });

    afterEach(() => {
      window.__TAURI_INTERNALS__ = undefined;
      window.__TAURI__ = undefined;
      window.__mcxApiRateLimitBridge = undefined;
      window.__multiColumnXConfig = undefined;
    });

    it("429のタイムライン取得はstatusを付けて報告する", () => {
      respond(TIMELINE_URL, 429, "");

      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
        status: 429,
      });
    });

    it("403のタイムライン取得はstatusを付けて報告する", () => {
      respond(TIMELINE_URL, 403, "");

      expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
        status: 403,
      });
    });

    it("レート制限ヘッダーが揃った200のタイムライン取得は値を付けて報告する", () => {
      respond(TIMELINE_URL, 200, RATE_HEADERS);

      expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
        status: 200,
        limit: 500,
        remaining: 20,
        reset: 1700000000,
      });
    });

    it("ヘッダーの無い通常の200のタイムライン取得は報告しない", () => {
      respond(TIMELINE_URL, 200, "content-type: application/json\r\n");

      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("通信エラーや中断（status 0）のタイムライン取得は報告しない", () => {
      respond(TIMELINE_URL, 0, "");

      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("タイムライン取得以外のレート制限では自動更新を止めるための報告をしない", () => {
      respond("/i/api/graphql/abc123/CreateTweet", 429, RATE_HEADERS);
      respond("/i/api/graphql/abc123/UserTweets?variables=%7B%7D", 429, "");
      respond(FLOW_TIMELINE_URL, 429, "");

      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("APIレート制限モニターが無効でもタイムライン取得の応答は報告する", () => {
      window.__multiColumnXConfig = {
        apiRateLimitMonitorEnabled: false,
      } as typeof window.__multiColumnXConfig;

      respond(TIMELINE_URL, 429, "");

      expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
        status: 429,
      });
    });

    it("報告の失敗はタイムライン取得の完了処理を壊さない", () => {
      invokeMock.mockImplementationOnce(() => Promise.reject(new Error("x")));
      triggerReload(true);

      expect(() => respond(TIMELINE_URL, 429, "")).not.toThrow();
      vi.advanceTimersByTime(500);
      expect(getBar()).toBeNull();
    });

    it("AndroidではTauriのIPCが無いので既存のブリッジへ種別付きで報告する", () => {
      window.__TAURI_INTERNALS__ = undefined;
      window.__TAURI__ = undefined;

      respond(TIMELINE_URL, 200, RATE_HEADERS);

      expect(invokeMock).not.toHaveBeenCalled();
      expect(bridgePostMessage).toHaveBeenCalledTimes(1);
      const message = JSON.parse(bridgePostMessage.mock.calls[0][0] as string);
      expect(message.type).toBe("reportApiRateLimit");
      expect(JSON.parse(message.payload)).toEqual({
        kind: "timelineResponse",
        status: 200,
        limit: 500,
        remaining: 20,
        reset: 1700000000,
      });
    });

    it("Androidでも通常の200は報告しない", () => {
      window.__TAURI_INTERNALS__ = undefined;
      window.__TAURI__ = undefined;

      respond(TIMELINE_URL, 200, "");

      expect(bridgePostMessage).not.toHaveBeenCalled();
    });

    it("モジュールを再読み込みしても同じ応答を二重に報告しない", async () => {
      vi.resetModules();
      await import("./auto_reload");

      respond(TIMELINE_URL, 429, "");

      expect(invokeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("X 自身の更新操作", () => {
    function clickOn(target: Element): void {
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }

    function pressKey(
      key: string,
      target: Element = document.body,
      init: KeyboardEventInit = {},
    ): void {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
      );
    }

    it("選択中のタブ名をクリックまたはタップして更新するとローディングバーが表示される", () => {
      clickOn(addTab(true, false));

      expect(getBars()).toHaveLength(1);
    });

    it("選択中でないタブを押して切り替えてもローディングバーは表示されない", () => {
      clickOn(addTab(false, false));

      expect(getBar()).toBeNull();
    });

    it("メニューが開くタイプのタブを押してもローディングバーは表示されない", () => {
      clickOn(addTab(true, true));

      expect(getBar()).toBeNull();
    });

    it("タイムラインの新着ポストのボタンを押して更新するとローディングバーが表示される", () => {
      const button = addNewPostsButton(addSection(), "新しいポストを表示");

      clickOn(button);

      expect(getBars()).toHaveLength(1);
    });

    it("新着ポストのボタン以外（ポスト内・UserCell 内のボタン）を押してもローディングバーは表示されない", () => {
      const section = addSection();
      const postButton = addNewPostsButton(section, "返信");
      postButton.closest("div")?.appendChild(document.createElement("article"));
      const userCellButton = addNewPostsButton(section, "フォロー");
      userCellButton.dataset.testid = "UserCell";

      clickOn(postButton);
      clickOn(userCellButton);

      expect(getBar()).toBeNull();
    });

    it("新しいポストを読み込むショートカットキー（.）で更新するとローディングバーが表示される", () => {
      pressKey(".");

      expect(getBars()).toHaveLength(1);
    });

    it("入力欄にフォーカスがあるときの.キーではローディングバーは表示されない", () => {
      const input = document.createElement("input");
      document.body.appendChild(input);

      pressKey(".", input);
      pressKey(".", document.body, { ctrlKey: true });

      expect(getBar()).toBeNull();
    });

    it("X 自身の更新操作でもタイムライン取得の完了でバーが消える", () => {
      clickOn(addTab(true, false));
      const xhr = sendXhr(TIMELINE_URL);

      vi.advanceTimersByTime(5000);
      expect(getBar()).not.toBeNull();

      finishXhr(xhr);
      vi.advanceTimersByTime(500);
      expect(getBar()).toBeNull();
    });

    it("X 自身の更新操作で取得が始まらなくても1.5秒でバーが消える", () => {
      clickOn(addTab(true, false));

      vi.advanceTimersByTime(1400);
      expect(getBar()).not.toBeNull();

      vi.advanceTimersByTime(100);
      expect(getBar()).toBeNull();
    });

    it("手動更新で表示中に更新操作を行ってもバーは1本のままである", () => {
      triggerReload(true);
      expect(getBars()).toHaveLength(1);

      clickOn(addTab(true, false));
      pressKey(".");

      expect(getBars()).toHaveLength(1);
    });

    it("監視の解除後はクリックやキー入力に反応しない", () => {
      const tab = addTab(true, false);
      window.__multiColumnX.disposeAutoReloadWatchers?.();

      clickOn(tab);
      pressKey(".");

      expect(getBar()).toBeNull();
    });
  });
});

/** React の fiber に通知 ID の context を持たせる（X の実 DOM と同じく親へ .return で辿る）。 */
function attachNotificationFiber(el: Element, id: string): void {
  const provider = {
    memoizedProps: { value: `notification-${id}` },
    return: null,
  };
  const inner = {
    memoizedProps: {},
    return: { memoizedProps: {}, return: provider },
  };
  (el as unknown as Record<string, unknown>)["__reactFiber$test"] = inner;
}

function notificationCell(
  index: number,
  id: string,
  options: { fiber?: boolean } = {},
): HTMLElement {
  const content = buildNotificationLink(id);
  if (options.fiber !== false) attachNotificationFiber(content, id);
  return buildCell(index, content);
}

/** 表示直後の通知（React が結び付く前。fiber が無い）。 */
function unassembledCell(index: number, id: string): HTMLElement {
  const cell = notificationCell(index, id, { fiber: false });
  setNotificationLabel(cell, `${id}さんがいいねしました`);
  return cell;
}

/** 画面の組み立ての完了。実機では fiber が付くのと同時に通知の文言も変わる。 */
function assembleCell(cell: HTMLElement, id: string): void {
  attachNotificationFiber(cell.firstElementChild as Element, id);
  setNotificationLabel(cell, `${id}さんがあなたのポストをいいねしました`);
}

function setNotificationLabel(cell: HTMLElement, label: string): void {
  (cell.querySelector("span[id]") as HTMLElement).textContent = label;
}

describe("inject/auto_reload 新しい X の画面の純粋関数", () => {
  function mountMain(section: HTMLElement): HTMLElement {
    const main = document.createElement("main");
    main.appendChild(section);
    document.body.appendChild(main);
    return section;
  }

  function mountNotifications(cells: HTMLElement[]): HTMLElement {
    const section = buildTimelineSection([]);
    const ul = section.querySelector("ul") as HTMLElement;
    cells.forEach((cell) => ul.appendChild(cell));
    return mountMain(section);
  }

  function replaceCells(section: HTMLElement, cells: HTMLElement[]): void {
    const ul = section.querySelector("ul") as HTMLElement;
    ul.innerHTML = "";
    cells.forEach((cell) => ul.appendChild(cell));
  }

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("status ID と時刻", () => {
    it("data-href を持つ新しい画面の投稿から status ID を取れる", () => {
      const post = buildPost({ id: "1900000000000000123" });

      expect(extractStatusId(post)).toBe("1900000000000000123");
    });

    it("新しい画面の投稿の最大の status ID を返し、引用元の ID は数えない", () => {
      const section = buildTimelineSection([
        buildPost({ id: "1900000000000000010" }),
        buildPost({
          id: "1900000000000000020",
          quoted: { user: "bob", id: "1900000000000000999" },
        }),
        buildPost({ id: "1900000000000000015" }),
      ]);

      expect(collectMaxStatusId(section)).toBe("1900000000000000020");
    });

    it("time 要素の無い新しい画面の投稿（メンション）は status ID の時刻から通知時刻を求める", () => {
      const post = buildPost({ id: "1900000000000000123" });
      const expected =
        Number(BigInt("1900000000000000123") >> 22n) + 1288834974657;

      expect(extractNotificationTimeMs(post)).toBe(expected);
    });

    it("新しい画面の通知の最大時刻は投稿の新しい方である", () => {
      const section = buildTimelineSection([
        buildPost({ id: "1900000000000000010" }),
        buildPost({ id: "1900000000000000999" }),
      ]);

      expect(collectMaxNotificationTimeMs(section)).toBe(
        Number(BigInt("1900000000000000999") >> 22n) + 1288834974657,
      );
    });
  });

  describe("notificationIdentifierOf", () => {
    it("fiber の notification-<id> を識別子にする", () => {
      const cell = notificationCell(0, "A1");

      expect(notificationIdentifierOf(cell)).toBe("notification-A1");
    });

    it("fiber が取れない通知は data-href と通知の文言の組を識別子にする", () => {
      const cell = notificationCell(0, "1900000000000000009", { fiber: false });

      const id = notificationIdentifierOf(cell);

      expect(id).toContain("/me/status/1900000000000000009");
      expect(id).toContain("いいね");
    });

    it("メンション（role=article）は status ID を識別子にする", () => {
      const cell = buildCell(0, buildPost({ id: "1900000000000000008" }));

      expect(notificationIdentifierOf(cell)).toBe("1900000000000000008");
    });

    it("識別できない li は null を返す", () => {
      const cell = buildCell(0, document.createElement("div"));

      expect(notificationIdentifierOf(cell)).toBeNull();
    });
  });

  describe("通知の新着（見たことのある識別子の集合）", () => {
    it("最初の取り込みは基準にするだけで新着にしない", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        notificationCell(1, "B"),
      ]);

      expect(createSeenIdentifierTracker().absorb(section)).toBe(false);
    });

    it("見たことのない識別子の通知が先頭の li に現れたら新着にする", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        notificationCell(1, "B"),
      ]);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      replaceCells(section, [
        notificationCell(0, "N"),
        notificationCell(1, "A"),
        notificationCell(2, "B"),
      ]);

      expect(tracker.absorb(section)).toBe(true);
      // 同じ新着は 1 回だけ数える
      expect(tracker.absorb(section)).toBe(false);
    });

    it("同じ識別子の通知が描き直されても新着にしない", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        notificationCell(1, "B"),
      ]);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      replaceCells(section, [
        notificationCell(0, "A"),
        notificationCell(1, "B"),
      ]);

      expect(tracker.absorb(section)).toBe(false);
    });

    it("スクロールで見たことのある通知が先頭に来ても新着にしない", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        notificationCell(1, "B"),
        notificationCell(2, "C"),
      ]);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      replaceCells(section, [
        notificationCell(2, "C"),
        notificationCell(3, "D"),
      ]);

      expect(tracker.absorb(section)).toBe(false);
    });

    it("先頭の通知が消えて 2 件目が先頭になっても新着にしない", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        notificationCell(1, "B"),
      ]);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      replaceCells(section, [notificationCell(0, "B")]);

      expect(tracker.absorb(section)).toBe(false);
    });

    it("DOM 順ではなく data-index が最小の li を先頭とみなす", () => {
      const section = mountNotifications([
        notificationCell(1, "B"),
        notificationCell(2, "C"),
      ]);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      // 新しい通知（data-index 0）が DOM の後ろに追加される
      const ul = section.querySelector("ul") as HTMLElement;
      ul.appendChild(notificationCell(0, "N"));

      expect(tracker.absorb(section)).toBe(true);
    });

    it("前回の記録が無いとき、表示の途中で画面が組み立て直されても新着として知らせない", () => {
      const cells = [unassembledCell(0, "A"), unassembledCell(1, "B")];
      const section = mountNotifications(cells);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);

      assembleCell(cells[0], "A");
      assembleCell(cells[1], "B");

      expect(tracker.absorb(section)).toBe(false);
    });

    it("先頭以外の通知から順に組み立てが完了しても新着として知らせない", () => {
      const ids = ["A", "B", "C", "D", "E"];
      const cells = ids.map((id, index) => unassembledCell(index, id));
      const section = mountNotifications(cells);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);
      // 実機で確認した順（4 件目以降 → 2・3 件目 → 先頭）
      const steps = [[3, 4], [1, 2], [0]];

      const results = steps.map((indexes) => {
        indexes.forEach((i) => assembleCell(cells[i], ids[i]));
        return tracker.absorb(section);
      });

      expect(results).toEqual([false, false, false]);
    });

    it("起動後に新しい通知が届くと新着として知らせる", () => {
      const cells = [unassembledCell(0, "A"), unassembledCell(1, "B")];
      const section = mountNotifications(cells);
      const tracker = createSeenIdentifierTracker();
      tracker.absorb(section);
      assembleCell(cells[0], "A");
      assembleCell(cells[1], "B");
      tracker.absorb(section);

      replaceCells(section, [notificationCell(0, "N"), ...cells]);

      expect(tracker.absorb(section)).toBe(true);
      expect(tracker.absorb(section)).toBe(false);
    });

    it("識別子の取れる li が無いときは基準を作らない", () => {
      const section = mountNotifications([
        buildCell(0, document.createElement("div")),
      ]);
      const tracker = createSeenIdentifierTracker();
      expect(tracker.absorb(section)).toBe(false);

      replaceCells(section, [notificationCell(0, "A")]);

      // 最初に識別子が取れたときが基準になる
      expect(tracker.absorb(section)).toBe(false);
    });
  });

  describe("通知ページの新着の合成", () => {
    it("時刻の無い通知（いいね等）の新着は識別子の集合で検知する", () => {
      const section = mountNotifications([notificationCell(0, "A")]);
      const tracker = createNotificationNewnessTracker();
      tracker.absorb(section);

      replaceCells(section, [
        notificationCell(0, "N"),
        notificationCell(1, "A"),
      ]);

      expect(tracker.absorb(section)).toBe(true);
    });

    it("メンションの新着は投稿の時刻でも識別子でも検知できる", () => {
      const section = mountNotifications([
        buildCell(1, buildPost({ id: "1900000000000000008" })),
      ]);
      const tracker = createNotificationNewnessTracker();
      tracker.absorb(section);

      replaceCells(section, [
        buildCell(0, buildPost({ id: "1900000000000000050" })),
        buildCell(1, buildPost({ id: "1900000000000000008" })),
      ]);

      expect(tracker.absorb(section)).toBe(true);
    });

    it("見たことのある通知の描き直しは新着にしない", () => {
      const section = mountNotifications([
        notificationCell(0, "A"),
        buildCell(1, buildPost({ id: "1900000000000000008" })),
      ]);
      const tracker = createNotificationNewnessTracker();
      tracker.absorb(section);

      replaceCells(section, [
        notificationCell(0, "A"),
        buildCell(1, buildPost({ id: "1900000000000000008" })),
      ]);

      expect(tracker.absorb(section)).toBe(false);
    });
  });

  describe("通知の前回の記録", () => {
    /** 記録をメモリに持つ store。次の起動は同じ store で tracker を作り直す。 */
    function memoryStore(
      initial: NotificationRecord | null,
    ): NotificationRecordStore {
      let record = initial;
      return {
        load: () => record,
        save: (next) => {
          record = next;
        },
      };
    }

    function recordOf(...ids: string[]): NotificationRecord {
      return { ids: ids.map((id) => `notification-${id}`), maxTimeMs: null };
    }

    it("前回見た通知から増えていないとき、起動しても新着として知らせない", () => {
      const ids = ["A", "B"];
      const cells = ids.map((id, index) => unassembledCell(index, id));
      const section = mountNotifications(cells);
      const tracker = createNotificationNewnessTracker(
        memoryStore(recordOf(...ids)),
      );

      const beforeAssembly = tracker.absorb(section);
      cells.forEach((cell, i) => assembleCell(cell, ids[i]));
      const afterAssembly = tracker.absorb(section);

      expect([beforeAssembly, afterAssembly]).toEqual([false, false]);
    });

    it("アプリを閉じている間にいいねの通知が増えたとき、起動時に1回だけ新着として知らせる", () => {
      const ids = ["N", "A", "B"];
      const cells = ids.map((id, index) => unassembledCell(index, id));
      const section = mountNotifications(cells);
      const tracker = createNotificationNewnessTracker(
        memoryStore(recordOf("A", "B")),
      );

      const beforeAssembly = tracker.absorb(section);
      cells.forEach((cell, i) => assembleCell(cell, ids[i]));
      const afterAssembly = tracker.absorb(section);

      expect([beforeAssembly, afterAssembly]).toEqual([false, true]);
      expect(tracker.absorb(section)).toBe(false);
    });

    it("アプリを閉じている間に返信の通知が増えたとき、起動時に1回だけ新着として知らせる", () => {
      // 返信は投稿の時刻（status ID）でも比べられるため、組み立て前に検知される
      const replyIds = ["1900000001000000000", "1900000000000000008"];
      const cells = replyIds.map((id, index) =>
        buildCell(index, buildPost({ id })),
      );
      const section = mountNotifications(cells);
      const tracker = createNotificationNewnessTracker(
        memoryStore({
          ids: ["notification-A"],
          maxTimeMs: extractNotificationTimeMs(
            buildPost({ id: "1900000000000000008" }),
          ),
        }),
      );

      const beforeAssembly = tracker.absorb(section);
      ["N", "A"].forEach((id, i) =>
        attachNotificationFiber(cells[i].firstElementChild as Element, id),
      );
      const afterAssembly = tracker.absorb(section);

      expect([beforeAssembly, afterAssembly]).toEqual([true, false]);
    });

    it("起動時に知らせた新着は、次の起動では知らせない", () => {
      const store = memoryStore(recordOf("A"));
      /** 起動して、組み立て前と後の一覧を取り込む。 */
      function startApp(): boolean[] {
        document.body.innerHTML = "";
        const ids = ["N", "A"];
        const cells = ids.map((id, index) => unassembledCell(index, id));
        const section = mountNotifications(cells);
        const tracker = createNotificationNewnessTracker(store);
        const beforeAssembly = tracker.absorb(section);
        cells.forEach((cell, i) => assembleCell(cell, ids[i]));
        return [beforeAssembly, tracker.absorb(section)];
      }

      expect(startApp()).toEqual([false, true]);
      expect(startApp()).toEqual([false, false]);
    });

    it("起動時に時刻で知らせた返信は、次の起動では知らせない", () => {
      const store = memoryStore({
        ids: ["notification-A"],
        maxTimeMs: extractNotificationTimeMs(
          buildPost({ id: "1900000000000000008" }),
        ),
      });
      function startApp(): boolean {
        document.body.innerHTML = "";
        const section = mountNotifications([
          buildCell(0, buildPost({ id: "1900000001000000000" })),
        ]);
        return createNotificationNewnessTracker(store).absorb(section);
      }

      expect(startApp()).toBe(true);
      expect(startApp()).toBe(false);
    });

    it("組み立て前の識別子は記録しない", () => {
      const store = memoryStore(null);
      const section = mountNotifications([
        notificationCell(0, "A"),
        unassembledCell(1, "B"),
      ]);

      createNotificationNewnessTracker(store).absorb(section);

      expect(store.load()?.ids).toEqual(["notification-A"]);
    });

    it("今は画面に見えていない以前の記録も残す", () => {
      const store = memoryStore(recordOf("A", "B"));
      const section = mountNotifications([notificationCell(0, "N")]);

      createNotificationNewnessTracker(store).absorb(section);

      expect(store.load()?.ids).toEqual([
        "notification-N",
        "notification-A",
        "notification-B",
      ]);
    });

    it("内容が変わったときだけ記録を保存する", () => {
      const save = vi.fn();
      const section = mountNotifications([notificationCell(0, "A")]);
      const tracker = createNotificationNewnessTracker({
        load: () => null,
        save,
      });

      tracker.absorb(section);
      tracker.absorb(section);

      expect(save).toHaveBeenCalledTimes(1);
    });

    it("前回の先頭の通知が消えていても新着として知らせない", () => {
      const cells = [unassembledCell(0, "B")];
      const section = mountNotifications(cells);
      const tracker = createNotificationNewnessTracker(
        memoryStore(recordOf("A", "B")),
      );

      const beforeAssembly = tracker.absorb(section);
      assembleCell(cells[0], "B");

      expect([beforeAssembly, tracker.absorb(section)]).toEqual([false, false]);
    });
  });
});

describe("inject/auto_reload 新しい X の画面の更新", () => {
  beforeEach(async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  function mountHome(options: {
    selectedIndex: number;
    pill: number | null;
    mobilePill?: number;
    posts: HTMLElement[];
  }): { tabs: HTMLElement[]; section: HTMLElement } {
    const list = buildTabList(["おすすめ", "フォロー中"], {
      selectedIndex: options.selectedIndex,
      followingIndex: 1,
    });
    const main = document.createElement("main");
    main.appendChild(list);
    const section = buildTimelineSection(options.posts, {
      pill: options.pill,
      mobilePill: options.mobilePill,
    });
    main.appendChild(section);
    document.body.appendChild(main);
    return {
      tabs: Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')),
      section,
    };
  }

  it("選択中がフォロー中（aria-haspopup=menu）のときはタブを押さず新着ピルを押す", async () => {
    const { tabs, section } = mountHome({
      selectedIndex: 1,
      pill: 7,
      posts: [buildPost({ id: "1900000000000000001" })],
    });
    const tabClick = vi.fn();
    tabs[1].addEventListener("click", tabClick);
    const pillClick = vi.fn();
    section
      .querySelector('button[aria-keyshortcuts="."]')!
      .addEventListener("click", pillClick);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(tabClick).not.toHaveBeenCalled();
    expect(pillClick).toHaveBeenCalledTimes(1);
  });

  it("おすすめで更新するとモバイル版の新着ピルを押す", async () => {
    const { section } = mountHome({
      selectedIndex: 0,
      pill: null,
      mobilePill: 35,
      posts: [buildPost({ id: "1900000000000000001" })],
    });
    const pillClick = vi.fn();
    section.querySelector("button")!.addEventListener("click", pillClick);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(pillClick).toHaveBeenCalledTimes(1);
  });

  it("フォロー中で更新するとモバイル版の新着ピルを押す", async () => {
    const { section } = mountHome({
      selectedIndex: 1,
      pill: null,
      mobilePill: 35,
      posts: [buildPost({ id: "1900000000000000001" })],
    });
    const pillClick = vi.fn();
    section.querySelector("button")!.addEventListener("click", pillClick);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(pillClick).toHaveBeenCalledTimes(1);
  });

  it("モバイル版の新着ピルが更新後に遅れて出ても押す", async () => {
    const { section } = mountHome({
      selectedIndex: 0,
      pill: null,
      posts: [buildPost({ id: "1900000000000000001" })],
    });
    const pill = buildMobileNewPostsPill(5);
    const pillClick = vi.fn();
    pill.querySelector("button")!.addEventListener("click", pillClick);

    window.__multiColumnX.triggerReload();
    section
      .querySelector(".rel")!
      .insertBefore(pill, section.querySelector(".rel")!.firstChild);
    await vi.runAllTimersAsync();

    expect(pillClick).toHaveBeenCalledTimes(1);
  });

  describe("遅れて現れる新着ピルの監視", () => {
    function mountAndWatch(): { showPill: () => void; clicks: () => number } {
      const { section } = mountHome({
        selectedIndex: 1,
        pill: null,
        posts: [buildPost({ id: "1900000000000000001" })],
      });
      const pillClick = vi.fn();
      return {
        showPill: () => {
          const pill = buildMobileNewPostsPill(5);
          pill
            .querySelector("button")!
            .addEventListener("click", () => pillClick());
          const root = section.querySelector(".rel")!;
          root.insertBefore(pill, root.firstChild);
        },
        clicks: () => pillClick.mock.calls.length,
      };
    }

    it("利用者がスクロールしている間は現れた新着ピルを押さず、先頭へ戻ったら押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      dispatchWheel({ deltaY: 100 });
      scrollTo(400);
      showPill();
      await vi.advanceTimersByTimeAsync(5000);
      expect(clicks()).toBe(0);

      // 先頭へ戻れば、DOM が変わらなくても押す
      scrollTo(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(clicks()).toBe(1);
      scrollTo(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(clicks()).toBe(1);
    });

    it.each<[string, () => void]>([
      [
        "監視を解除した",
        () => window.__multiColumnX.disposeAutoReloadWatchers?.(),
      ],
      ["30秒たった", () => vi.advanceTimersByTime(30_000)],
      ["取得に失敗した", () => finishTimelineRequest(429)],
    ])("スクロール中に%s後は、先頭へ戻っても押さない", async (_name, end) => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();
      dispatchWheel({ deltaY: 100 });
      scrollTo(400);
      showPill();
      await vi.advanceTimersByTimeAsync(0);

      end();
      scrollTo(0);
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(0);
    });

    /** 一覧の先頭の投稿が、いま画面上のどこにあるか */
    function placeFirstPost(y: number): void {
      const cell = document.querySelector<HTMLElement>("li[data-index='0']")!;
      cell.getBoundingClientRect = () => ({ top: y, height: 100 }) as DOMRect;
    }

    const operations: [string, () => void][] = [
      ["画面に触れた", () => dispatchTap("touchstart", "touchend")],
      [
        "指でなぞった",
        () => dispatchTap("touchstart", "touchmove", "touchend"),
      ],
      ["ボタンを押した", () => dispatchTap("mousedown", "mouseup")],
      ["キーを押した", () => dispatchKey("a")],
      ["ホイールを回した", () => dispatchWheel({ deltaY: 1 })],
    ];

    it.each(operations)(
      "%s後でも、先頭の投稿が同じ場所に残っていれば X の挿入とみなして押す",
      async (_name, operate) => {
        const { showPill, clicks } = mountAndWatch();
        placeFirstPost(100);
        window.__multiColumnX.triggerReload();

        operate();
        scrollTo(136);
        showPill();
        await vi.advanceTimersByTimeAsync(0);

        expect(clicks()).toBe(1);
      },
    );

    it.each([
      ...operations,
      [
        "戻る操作をした",
        () => window.dispatchEvent(new PopStateEvent("popstate")),
      ] as [string, () => void],
    ])(
      "%s後に先頭の投稿が動いていれば、スクリプトによるスクロールでも押さず、先頭へ戻ったら押す",
      async (_name, operate) => {
        const { showPill, clicks } = mountAndWatch();
        placeFirstPost(100);
        window.__multiColumnX.triggerReload();

        operate();
        await vi.advanceTimersByTimeAsync(1500);
        scrollTo(400);
        placeFirstPost(-300);
        showPill();
        await vi.advanceTimersByTimeAsync(0);
        expect(clicks()).toBe(0);

        scrollTo(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(clicks()).toBe(1);
      },
    );

    it("更新で一覧が入れ替わっても、新しい先頭の投稿で X の挿入と見分けて押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      placeFirstPost(100);
      window.__multiColumnX.triggerReload();

      const list = document.querySelector("section ul") as HTMLElement;
      list.replaceChildren(
        buildCell(0, buildPost({ id: "1900000000000000050" })),
      );
      placeFirstPost(100);
      await vi.advanceTimersByTimeAsync(5000);
      dispatchTap("touchstart", "touchend");
      scrollTo(136);
      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(1);
    });

    it("利用者が離れた後に、前の先頭の投稿が同じ場所へ来ても押さない", async () => {
      const { showPill, clicks } = mountAndWatch();
      placeFirstPost(100);
      window.__multiColumnX.triggerReload();
      showPill();
      dispatchWheel({ deltaY: 100 });
      scrollTo(400);
      placeFirstPost(-300);
      window.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(0);

      placeFirstPost(100);
      scrollTo(300);
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(0);
    });

    it("押す直前にピルが描き直されても、描き直されたピルを押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      showPill();
      await Promise.resolve();
      document.querySelector("section .rel > :first-child")!.remove();
      showPill();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(1);
    });

    it("監視中に投稿の詳細へ移ったら押さない", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      history.replaceState({}, "", "/user/status/1");
      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(0);
    });

    it("取得に失敗した後に現れたボタンは押さず、成功すれば次の更新で押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      finishTimelineRequest(429);
      showPill();
      await vi.advanceTimersByTimeAsync(0);
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(0);
      expect(clicks()).toBe(0);

      finishTimelineRequest(200);
      window.__multiColumnX.triggerReload();
      expect(clicks()).toBe(1);
    });

    it("ボタンの出現が失敗の通知より先でも押さない", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      showPill();
      // MutationObserver（マイクロタスク）の後、次のタスクの前に失敗が分かる
      await Promise.resolve();
      finishTimelineRequest(429);
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(0);
    });

    it("別のページで始まった取得の失敗では、ホームのピルを止めない", async () => {
      const { showPill, clicks } = mountAndWatch();
      history.replaceState({}, "", "/i/lists/1");
      window.__mcxTimelineXhrListener?.({ type: "start", id: 1 });
      history.replaceState({}, "", "/home");
      finishTimelineRequest(0);

      showPill();
      window.__multiColumnX.triggerReload();

      expect(clicks()).toBe(1);
    });

    it.each(["/user/status/1/mediaviewer", "/compose/post"])(
      "監視中に上に重なる画面（%s）を開いても、新しい投稿は報告する",
      async (path) => {
        mountAndWatch();
        window.__multiColumnX.triggerReload();
        invokeMock.mockClear();

        history.replaceState({}, "", path);
        document
          .querySelector("section ul > li")!
          .appendChild(buildPost({ id: "1900000000000000009" }));
        await vi.advanceTimersByTimeAsync(0);

        expect(invokeMock).toHaveBeenCalledTimes(1);
      },
    );

    it("取得に失敗した後も、新しい投稿は報告する", async () => {
      mountAndWatch();
      window.__multiColumnX.triggerReload();
      finishTimelineRequest(429);
      invokeMock.mockClear();

      document
        .querySelector("section ul > li")!
        .appendChild(buildPost({ id: "1900000000000000009" }));
      await vi.advanceTimersByTimeAsync(0);

      expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
        count: 1,
      });
    });

    it("更新を続けて行っても、先頭で現れた新着ピルは1回だけ押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();
      window.__multiColumnX.triggerReload();

      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(1);
    });

    it("前回の監視の期限が来ても、後から始めた監視は続く", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(20_000);
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(15_000);

      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(1);
    });

    it("利用者の操作によらず位置がずれたときは、現れた新着ピルを押す", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      setScrolling(400);
      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(1);
    });

    it("前回の監視の期限が過ぎた後に更新し直しても、新しい投稿の報告は1回だけになる", async () => {
      mountAndWatch();
      invokeMock.mockClear();
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(20_000);
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(15_000);
      window.__multiColumnX.triggerReload();

      document
        .querySelector("section ul > li")!
        .appendChild(buildPost({ id: "1900000000000000009" }));
      await vi.advanceTimersByTimeAsync(0);

      expect(invokeMock).toHaveBeenCalledTimes(1);
    });

    it("監視を解除した後に現れた新着ピルは押さない", async () => {
      const { showPill, clicks } = mountAndWatch();
      window.__multiColumnX.triggerReload();

      window.__multiColumnX.disposeAutoReloadWatchers?.();
      showPill();
      await vi.advanceTimersByTimeAsync(0);

      expect(clicks()).toBe(0);
    });

    it("監視を解除した後に現れた新しい投稿は報告しない", async () => {
      mountAndWatch();
      window.__multiColumnX.triggerReload();

      window.__multiColumnX.disposeAutoReloadWatchers?.();
      invokeMock.mockClear();
      document
        .querySelector("section ul > li")!
        .appendChild(buildPost({ id: "1900000000000000009" }));
      await vi.advanceTimersByTimeAsync(0);

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });

  it("選択中がおすすめのときは選択中のタブを押す", async () => {
    const { tabs } = mountHome({
      selectedIndex: 0,
      pill: null,
      posts: [buildPost({ id: "1900000000000000001" })],
    });
    const tabClick = vi.fn();
    tabs[0].addEventListener("click", tabClick);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(tabClick).toHaveBeenCalledTimes(1);
  });

  it("更新後に出た新しい投稿の status ID が見たことのある最新より大きければ新着として報告する", async () => {
    const { section } = mountHome({
      selectedIndex: 0,
      pill: null,
      posts: [buildPost({ id: "1900000000000000001" })],
    });

    window.__multiColumnX.triggerReload();
    (section.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("古い status ID の投稿が現れても新着として報告しない", async () => {
    const { section } = mountHome({
      selectedIndex: 0,
      pill: null,
      posts: [buildPost({ id: "1900000000000000010" })],
    });

    window.__multiColumnX.triggerReload();
    (section.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("通知ページでは新しい通知が先頭に現れると新着として報告する", async () => {
    history.pushState({}, "", "/notifications");
    const section = buildTimelineSection([]);
    const ul = section.querySelector("ul") as HTMLElement;
    const first = buildNotificationLink("1900000000000000009");
    ul.appendChild(buildCell(1, first));
    const main = document.createElement("main");
    main.appendChild(section);
    document.body.appendChild(main);

    window.__multiColumnX.triggerReload();
    ul.appendChild(buildCell(0, buildNotificationLink("1900000000000000010")));
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("通知ページで同じ通知が描き直されても新着として報告しない", async () => {
    history.pushState({}, "", "/notifications");
    const section = buildTimelineSection([]);
    const ul = section.querySelector("ul") as HTMLElement;
    ul.appendChild(buildCell(0, buildNotificationLink("1900000000000000009")));
    const main = document.createElement("main");
    main.appendChild(section);
    document.body.appendChild(main);

    window.__multiColumnX.triggerReload();
    ul.innerHTML = "";
    ul.appendChild(buildCell(0, buildNotificationLink("1900000000000000009")));
    await vi.runAllTimersAsync();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("新しい画面の新着ピルや選択中のタブを押すとローディングバーが出る", () => {
    const { tabs, section } = mountHome({
      selectedIndex: 0,
      pill: 3,
      posts: [buildPost({ id: "1900000000000000001" })],
    });

    tabs[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("mcx-refresh-loading-bar")).not.toBeNull();
    document.getElementById("mcx-refresh-loading-bar")?.remove();

    section
      .querySelector('button[aria-keyshortcuts="."]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("mcx-refresh-loading-bar")).not.toBeNull();
  });
});

describe("inject/auto_reload fetch によるタイムライン取得の観測", () => {
  const BAR_ID = "mcx-refresh-loading-bar";
  const HOME_URL = "/i/api/graphql/abc123/HomeTimeline?variables=%7B%7D";
  const FOLLOWING_URL =
    "/i/api/graphql/abc123/HomeLatestTimelineQuery?variables=%7B%7D";
  const SEARCH_URL = "/i/api/graphql/abc123/SearchByRawQuery?variables=%7B%7D";
  const RATE = {
    "x-rate-limit-limit": "500",
    "x-rate-limit-remaining": "20",
    "x-rate-limit-reset": "1700000000",
  };

  const originalFetch = window.fetch;
  let fakeFetch: ReturnType<typeof vi.fn>;

  function getBar(): HTMLElement | null {
    return document.getElementById(BAR_ID);
  }

  /** 解決を後から行える fetch の戻り値を作る。 */
  function deferredResponse(): {
    promise: Promise<Response>;
    resolve: (response: Response) => void;
    reject: (reason: unknown) => void;
  } {
    let resolve!: (response: Response) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<Response>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  beforeEach(async () => {
    fakeFetch = vi.fn();
    window.fetch = fakeFetch as unknown as typeof window.fetch;
    window.__mcxLoadingFetchPatched = undefined;
    window.__mcxLoadingXhrPatched = undefined;
    window.__mcxTimelineXhrListener = undefined;
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    history.replaceState({}, "", "/home");
    window.__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    } as unknown as typeof window.__TAURI_INTERNALS__;
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    window.fetch = originalFetch;
    window.__mcxLoadingFetchPatched = undefined;
    window.__mcxLoadingXhrPatched = undefined;
    window.__mcxTimelineXhrListener = undefined;
    window.__TAURI_INTERNALS__ = undefined;
    history.replaceState({}, "", "/");
  });

  it("fetch のタイムライン取得が終わるまでローディングバーが残り、終わると消える", async () => {
    const d = deferredResponse();
    fakeFetch.mockReturnValue(d.promise);
    window.__multiColumnX.triggerReload(true);

    void window.fetch(HOME_URL);
    vi.advanceTimersByTime(5000);
    expect(getBar()).not.toBeNull();

    d.resolve(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(500);
    expect(getBar()).toBeNull();
  });

  it.each([
    ["フォロー中", FOLLOWING_URL],
    ["検索", SEARCH_URL],
  ])(
    "%s の取得（新しい操作名）もローディングバーの対象になる",
    async (_name, url) => {
      const d = deferredResponse();
      fakeFetch.mockReturnValue(d.promise);
      window.__multiColumnX.triggerReload(true);

      void window.fetch(url);
      vi.advanceTimersByTime(5000);
      expect(getBar()).not.toBeNull();

      d.resolve(new Response("{}", { status: 200 }));
      await vi.advanceTimersByTimeAsync(500);
      expect(getBar()).toBeNull();
    },
  );

  it("タイムライン以外の fetch はローディングバーを延ばさない", () => {
    fakeFetch.mockReturnValue(new Promise(() => {}));
    window.__multiColumnX.triggerReload(true);

    void window.fetch("/i/api/graphql/abc123/CreateTweet");
    vi.advanceTimersByTime(1600);

    expect(getBar()).toBeNull();
  });

  it("Request オブジェクトで呼ばれたタイムライン取得も観測する", async () => {
    const d = deferredResponse();
    fakeFetch.mockReturnValue(d.promise);
    window.__multiColumnX.triggerReload(true);

    void window.fetch(new Request(`http://localhost${HOME_URL}`));
    vi.advanceTimersByTime(5000);
    expect(getBar()).not.toBeNull();

    d.resolve(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(500);
    expect(getBar()).toBeNull();
  });

  it("元の fetch の Promise をそのまま返す", () => {
    const promise = Promise.resolve(new Response("{}"));
    fakeFetch.mockReturnValue(promise);

    expect(window.fetch(HOME_URL)).toBe(promise);
  });

  it("取得が失敗してもバーは消え、元の拒否はそのまま呼び出し側へ伝わる", async () => {
    const d = deferredResponse();
    fakeFetch.mockReturnValue(d.promise);
    window.__multiColumnX.triggerReload(true);
    const caught = vi.fn();

    void window.fetch(HOME_URL).catch(caught);
    vi.advanceTimersByTime(5000);
    expect(getBar()).not.toBeNull();
    d.reject(new TypeError("network"));
    await vi.advanceTimersByTimeAsync(500);

    expect(caught).toHaveBeenCalledTimes(1);
    expect(getBar()).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("429 のタイムライン取得は status を付けて報告する", async () => {
    fakeFetch.mockResolvedValue(new Response("{}", { status: 429 }));

    await window.fetch(HOME_URL);
    await vi.advanceTimersByTimeAsync(0);

    expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
      status: 429,
    });
  });

  it("レート制限ヘッダーが揃った 200 の取得は値を付けて報告する", async () => {
    fakeFetch.mockResolvedValue(
      new Response("{}", { status: 200, headers: RATE }),
    );

    await window.fetch(FOLLOWING_URL);
    await vi.advanceTimersByTimeAsync(0);

    expect(invokeMock).toHaveBeenCalledWith("report_timeline_response", {
      status: 200,
      limit: 500,
      remaining: 20,
      reset: 1700000000,
    });
  });

  it("ヘッダーの無い通常の 200 の取得は報告しない", async () => {
    fakeFetch.mockResolvedValue(new Response("{}", { status: 200 }));

    await window.fetch(HOME_URL);
    await vi.advanceTimersByTimeAsync(0);

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("応答の本文は読まない", async () => {
    const response = new Response("{}", { status: 200, headers: RATE });
    fakeFetch.mockResolvedValue(response);

    await window.fetch(HOME_URL);
    await vi.advanceTimersByTimeAsync(0);

    expect(response.bodyUsed).toBe(false);
  });

  it("モジュールを再読み込みしても fetch のパッチは1回のままで二重に報告しない", async () => {
    const patched = window.fetch;
    vi.resetModules();
    await import("./auto_reload");
    fakeFetch.mockResolvedValue(new Response("{}", { status: 429 }));

    expect(window.fetch).toBe(patched);
    await window.fetch(HOME_URL);
    await vi.advanceTimersByTimeAsync(0);

    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("fetch が無い環境でも読み込める", async () => {
    window.fetch = undefined as unknown as typeof window.fetch;
    window.__mcxLoadingFetchPatched = undefined;
    vi.resetModules();

    await expect(import("./auto_reload")).resolves.toBeDefined();
  });
});

describe("inject/auto_reload 新しい X のリンクのタブ", () => {
  beforeEach(async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    setScrolling(0);
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  function mountTabs(tag: "a" | "button"): HTMLElement[] {
    const main = document.createElement("main");
    const list = buildTabList(["ニュース", "スポーツ"], {
      selectedIndex: 0,
      tag,
    });
    main.appendChild(list);
    main.appendChild(buildTimelineSection([buildPost({ id: "1" })]));
    document.body.appendChild(main);
    return Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
  }

  it("探索ページのように選択中のタブがリンク（a[role=tab]）のときは押さない", async () => {
    history.replaceState({}, "", "/explore/tabs/for-you");
    const tabs = mountTabs("a");
    const click = vi.fn();
    tabs[0].addEventListener("click", click);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(click).not.toHaveBeenCalled();
  });

  it("ホームのように選択中のタブがボタン（button[role=tab]）のときは押す", async () => {
    history.replaceState({}, "", "/home");
    const tabs = mountTabs("button");
    const click = vi.fn();
    tabs[0].addEventListener("click", click);

    window.__multiColumnX.triggerReload();
    await vi.runAllTimersAsync();

    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe("inject/auto_reload 新しい X のフォロー中の更新（新着ピルが無いとき）", () => {
  beforeEach(async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    setScrolling(0);
    history.replaceState({}, "", "/home");
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  function mountFollowing(tag: "button" | "div" = "button"): HTMLElement {
    const main = document.createElement("main");
    if (tag === "button") {
      main.appendChild(
        buildTabList(["おすすめ", "フォロー中"], {
          selectedIndex: 1,
          followingIndex: 1,
        }),
      );
    } else {
      const list = buildTabList(["おすすめ", "フォロー中"], {
        selectedIndex: 1,
        followingIndex: 1,
      });
      for (const old of Array.from(list.querySelectorAll('[role="tab"]'))) {
        const div = document.createElement("div");
        for (const attr of Array.from(old.attributes)) {
          div.setAttribute(attr.name, attr.value);
        }
        div.innerHTML = old.innerHTML;
        old.replaceWith(div);
      }
      main.appendChild(list);
    }
    main.appendChild(
      buildTimelineSection([buildPost({ id: "1900000000000000001" })]),
    );
    document.body.appendChild(main);
    return main;
  }

  function watchPeriodKey(): ReturnType<typeof vi.fn> {
    const spy = vi.fn();
    document.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === ".") spy(e);
    });
    return spy;
  }

  it("新しい X では取得のため「.」キーを送る（focus では取得が起きない）", async () => {
    mountFollowing();
    const spy = watchPeriodKey();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(spy).toHaveBeenCalledTimes(1);
    const event = spy.mock.calls[0][0] as KeyboardEvent;
    expect(event.ctrlKey || event.metaKey || event.altKey).toBe(false);
  });

  it("入力中のときはフォロー中でも「.」キーを送らない", async () => {
    const main = mountFollowing();
    const input = document.createElement("textarea");
    main.appendChild(input);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const spy = watchPeriodKey();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(spy).not.toHaveBeenCalled();
  });

  it("自動更新で送る「.」キーは更新ローディングバーを出さない", async () => {
    mountFollowing();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(document.getElementById("mcx-refresh-loading-bar")).toBeNull();
  });

  it("手動更新では「.」キーを送ってもローディングバーは1本だけ", async () => {
    mountFollowing();

    window.__multiColumnX.triggerReload(true);
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelectorAll("#mcx-refresh-loading-bar").length).toBe(
      1,
    );
  });

  it("旧 DOM のタブ（div[role=tab]）のときは従来どおり focus を送り「.」キーは送らない", async () => {
    mountFollowing("div");
    const spy = watchPeriodKey();
    const focus = vi.fn();
    window.addEventListener("focus", focus);

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);
    window.removeEventListener("focus", focus);

    expect(focus).toHaveBeenCalledTimes(1);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("inject/auto_reload 新しい X の検索ページの更新", () => {
  beforeEach(async () => {
    history.replaceState({}, "", "/search?q=test&f=live");
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  function mountSearch(): HTMLElement {
    const main = document.createElement("main");
    main.appendChild(
      buildTabList(["話題のポスト", "最新"], { selectedIndex: 1, tag: "a" }),
    );
    const section = buildTimelineSection([
      buildPost({ id: "1900000000000000001" }),
    ]);
    main.appendChild(section);
    document.body.appendChild(main);
    return section;
  }

  function watchPeriodKey(): ReturnType<typeof vi.fn> {
    const spy = vi.fn();
    document.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === ".") spy(e);
    });
    return spy;
  }

  it("検索で更新すると取得のため「.」キーを送る", async () => {
    mountSearch();
    const spy = watchPeriodKey();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("位置の読み出しの置き換えやスクロール往復はしない", async () => {
    const section = mountSearch();
    const cell = section.querySelector("li[data-index]") as HTMLElement;
    const parent = cell.parentElement as HTMLElement;
    const scroll = vi.fn();
    window.addEventListener("scroll", scroll);

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);
    window.removeEventListener("scroll", scroll);

    expect(
      Object.getOwnPropertyDescriptor(parent, "getBoundingClientRect"),
    ).toBeUndefined();
    expect(scroll).not.toHaveBeenCalled();
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("更新後に出た新しい投稿は新着として報告する", async () => {
    const section = mountSearch();

    window.__multiColumnX.triggerReload();
    (section.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    await vi.runAllTimersAsync();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("前回の監視の後に入っていた新着は、更新の開始時に見つけて報告する", async () => {
    const section = mountSearch();
    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(31000);
    (section.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    invokeMock.mockClear();

    window.__multiColumnX.triggerReload();

    expect(invokeMock).toHaveBeenCalledWith("report_new_posts_count", {
      count: 1,
    });
  });

  it("取得で新しい投稿が入ってずれても先頭へ戻す", async () => {
    const section = mountSearch();

    window.__multiColumnX.triggerReload();
    scrollingElementStub.scrollTop = 300;
    (section.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("入力中のときは「.」キーを送らない", async () => {
    const section = mountSearch();
    const input = document.createElement("input");
    section.parentElement?.appendChild(input);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const spy = watchPeriodKey();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(spy).not.toHaveBeenCalled();
  });

  it("手動更新でなければ更新ローディングバーは出ない", async () => {
    mountSearch();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    expect(document.getElementById("mcx-refresh-loading-bar")).toBeNull();
  });
});

describe("inject/auto_reload デスクトップの通知ページの更新", () => {
  let keyCount: number;
  const countPeriodKey = (e: Event): void => {
    if ((e as KeyboardEvent).key === ".") keyCount++;
  };

  beforeEach(async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
    setDocumentVisibility("visible");
    keyCount = 0;
    document.addEventListener("keydown", countPeriodKey);
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    document.removeEventListener("keydown", countPeriodKey);
    vi.useRealTimers();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  function mountNotifications(
    path = "/notifications",
    posts = [buildPost({ id: "1900000000000000001" })],
  ): HTMLElement {
    history.replaceState({}, "", path);
    const main = document.createElement("main");
    main.appendChild(
      buildTabList(["すべて", "@ポスト"], { selectedIndex: 0, tag: "a" }),
    );
    main.appendChild(buildTimelineSection(posts));
    document.body.appendChild(main);
    return main;
  }

  for (const path of ["/notifications", "/notifications/mentions"]) {
    it(`手動更新は「.」キーで取得を促し、表示状態は偽装しない（${path}）`, async () => {
      mountNotifications(path);
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(2000);

      expect(keyCount).toBe(1);
      expect(states).toEqual([]);
    });

    it(`自動更新は従来どおり表示状態の偽装で促し、「.」キーは送らない（${path}）`, async () => {
      mountNotifications(path);
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expect(keyCount).toBe(0);
      expect(states).toEqual(["hidden", "visible"]);
    });
  }

  it("入力中の手動更新は「.」キーを送らず、表示状態の偽装で促す", async () => {
    const input = document.createElement("textarea");
    mountNotifications().appendChild(input);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const states = recordVisibilityChanges();

    window.__multiColumnX.triggerReload(true);
    await vi.advanceTimersByTimeAsync(2000);

    expect(keyCount).toBe(0);
    expect(states).toEqual(["hidden", "visible"]);
  });

  it("旧画面の手動更新は「.」キーを送らず、表示状態の偽装で促す", async () => {
    const cell = document.createElement("div");
    cell.dataset.testid = "cellInnerDiv";
    mountNotifications("/notifications", []).appendChild(cell);
    const states = recordVisibilityChanges();

    window.__multiColumnX.triggerReload(true);
    await vi.advanceTimersByTimeAsync(2000);

    expect(keyCount).toBe(0);
    expect(states).toEqual(["hidden", "visible"]);
  });

  it("一覧が0件で新旧の画面を見分けられない手動更新は、「.」キーと偽装の両方で促す", async () => {
    mountNotifications("/notifications", []);
    const states = recordVisibilityChanges();

    window.__multiColumnX.triggerReload(true);
    await vi.advanceTimersByTimeAsync(2000);

    expect(keyCount).toBe(1);
    expect(states).toEqual(["hidden", "visible"]);
  });

  it("手動更新で届いた新着が X の挿入でずれても先頭へ戻す", async () => {
    const main = mountNotifications();
    window.__multiColumnX.triggerReload(true);

    scrollingElementStub.scrollTop = 136;
    (main.querySelector("ul") as HTMLElement).appendChild(
      buildCell(1, buildPost({ id: "1900000000000000002" })),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(scrollingElementStub.scrollTop).toBe(0);
  });
});

describe("inject/auto_reload Android の新しい X の更新（プルして更新）", () => {
  class FakeTouch {
    identifier: number;
    target: EventTarget;
    clientX: number;
    clientY: number;
    constructor(init: {
      identifier: number;
      target: EventTarget;
      clientX: number;
      clientY: number;
    }) {
      this.identifier = init.identifier;
      this.target = init.target;
      this.clientX = init.clientX;
      this.clientY = init.clientY;
    }
  }
  class FakeTouchEvent extends Event {
    touches: FakeTouch[];
    changedTouches: FakeTouch[];
    constructor(
      type: string,
      init: {
        bubbles?: boolean;
        cancelable?: boolean;
        touches?: FakeTouch[];
        targetTouches?: FakeTouch[];
        changedTouches?: FakeTouch[];
      },
    ) {
      super(type, init);
      this.touches = init.touches ?? [];
      this.changedTouches = init.changedTouches ?? [];
    }
  }

  let touchLog: { type: string; y: number | null }[];
  let keyLog: string[];
  const logTouch = (e: Event): void => {
    const event = e as unknown as FakeTouchEvent;
    touchLog.push({
      type: e.type,
      y: event.changedTouches[0]?.clientY ?? null,
    });
  };
  const logKey = (e: Event): void => {
    if ((e as KeyboardEvent).key === ".") keyLog.push(e.type);
  };

  beforeEach(async () => {
    vi.stubGlobal("Touch", FakeTouch);
    vi.stubGlobal("TouchEvent", FakeTouchEvent);
    window.__multiColumnXConfig = {
      mediaPopupRequiresMultiColumn: true,
    } as typeof window.__multiColumnXConfig;
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    history.replaceState({}, "", "/home");
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "column-1" } },
    };
    window.__TAURI__ = { core: { invoke: invokeMock } };
    touchLog = [];
    keyLog = [];
    for (const type of ["touchstart", "touchmove", "touchend"]) {
      document.addEventListener(type, logTouch);
    }
    document.addEventListener("keydown", logKey);
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.__multiColumnXConfig = undefined;
    for (const type of ["touchstart", "touchmove", "touchend"]) {
      document.removeEventListener(type, logTouch);
    }
    document.removeEventListener("keydown", logKey);
    history.replaceState({}, "", "/");
  });

  function mountFollowing(): void {
    const main = document.createElement("main");
    main.appendChild(
      buildTabList(["おすすめ", "フォロー中"], {
        selectedIndex: 1,
        followingIndex: 1,
      }),
    );
    main.appendChild(
      buildTimelineSection([buildPost({ id: "1900000000000000001" })]),
    );
    document.body.appendChild(main);
  }

  function mountSearch(): void {
    history.replaceState({}, "", "/search?q=test&f=live");
    const main = document.createElement("main");
    main.appendChild(
      buildTabList(["話題のポスト", "最新"], { selectedIndex: 1, tag: "a" }),
    );
    main.appendChild(
      buildTimelineSection([buildPost({ id: "1900000000000000001" })]),
    );
    document.body.appendChild(main);
  }

  function expectPullGesture(): void {
    const types = touchLog.map((t) => t.type);
    expect(types[0]).toBe("touchstart");
    expect(types[types.length - 1]).toBe("touchend");
    const moves = touchLog.filter((t) => t.type === "touchmove");
    expect(moves.length).toBeGreaterThan(3);
    const ys = touchLog.filter((t) => t.y !== null).map((t) => t.y as number);
    // 下へ引き下ろす（y が増え続ける）
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]);
    }
    expect(ys[ys.length - 1] - ys[0]).toBeGreaterThanOrEqual(300);
  }

  it("フォロー中ではタッチ操作でプルして更新し「.」キーは送らない", async () => {
    mountFollowing();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expectPullGesture();
    expect(keyLog).toEqual([]);
  });

  describe("通知ページ", () => {
    function mountNotifications(path: string, empty = false): void {
      history.replaceState({}, "", path);
      const main = document.createElement("main");
      main.appendChild(
        buildTabList(["すべて", "@ポスト"], { selectedIndex: 0, tag: "a" }),
      );
      if (!empty) {
        main.appendChild(
          buildTimelineSection([buildPost({ id: "1900000000000000001" })]),
        );
      }
      document.body.appendChild(main);
      setDocumentVisibility("visible");
    }

    for (const path of ["/notifications", "/notifications/mentions"]) {
      it(`手動更新はプルで取得を促し、表示状態は偽装しない（${path}）`, async () => {
        mountNotifications(path);
        const states = recordVisibilityChanges();

        window.__multiColumnX.triggerReload(true);
        await vi.advanceTimersByTimeAsync(2000);

        expectPullGesture();
        expect(states).toEqual([]);
        expect(keyLog).toEqual([]);
      });

      it(`自動更新は従来どおり表示状態の偽装で促し、プルは送らない（${path}）`, async () => {
        mountNotifications(path);
        const states = recordVisibilityChanges();

        window.__multiColumnX.triggerReload();
        await vi.advanceTimersByTimeAsync(2000);

        expect(states).toEqual(["hidden", "visible"]);
        expect(touchLog).toEqual([]);
      });
    }

    it("続けて手動更新しても、プルは1回だけで偽装もしない", async () => {
      mountNotifications("/notifications");
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(100);
      window.__multiColumnX.triggerReload(true);
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(3000);

      expect(touchLog.filter(({ type }) => type === "touchstart")).toHaveLength(
        1,
      );
      expect(states).toEqual([]);
    });

    it("裏のカラムではプルを予約せず、すぐ偽装する", async () => {
      mountNotifications("/notifications");
      setDocumentVisibility("hidden");
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload(true);
      expect(states).toEqual(["hidden", "visible", "hidden"]);

      setDocumentVisibility("visible");
      await vi.advanceTimersByTimeAsync(2000);
      expect(touchLog).toEqual([]);
    });

    it("プルが途中で取り消されたら、偽装で1回だけ促す", async () => {
      mountNotifications("/notifications");
      const states = recordVisibilityChanges();
      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(400);

      window.dispatchEvent(new Event("touchstart"));
      await vi.advanceTimersByTimeAsync(2000);

      expect(states).toEqual(["hidden", "visible"]);
    });

    it("タッチのイベントを作れなければ、偽装で1回だけ促す", async () => {
      mountNotifications("/notifications");
      const states = recordVisibilityChanges();
      vi.stubGlobal(
        "Touch",
        class {
          constructor() {
            throw new TypeError("Illegal constructor");
          }
        },
      );

      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(2000);

      expect(states).toEqual(["hidden", "visible"]);
    });

    it("始める前に別のページへ移ったら、プルも偽装もしない", async () => {
      mountNotifications("/notifications");
      const states = recordVisibilityChanges();
      window.__multiColumnX.triggerReload(true);

      history.replaceState({}, "", "/home");
      await vi.advanceTimersByTimeAsync(2000);

      expect(touchLog).toEqual([]);
      expect(states).toEqual([]);
    });

    it("止まっていたカラムで遅れて動き出したプルは捨てる", async () => {
      mountNotifications("/notifications");
      window.__multiColumnX.triggerReload(true);

      vi.setSystemTime(Date.now() + 60_000);
      await vi.advanceTimersByTimeAsync(2000);

      expect(touchLog).toEqual([]);
    });

    it("一覧が無くてプルを始められなければ、表示状態の偽装で促す", async () => {
      mountNotifications("/notifications", true);
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(2000);

      expect(touchLog).toEqual([]);
      expect(states).toEqual(["hidden", "visible"]);
    });

    it("旧画面の通知では、手動更新も表示状態の偽装で促す", async () => {
      mountNotifications("/notifications", true);
      const section = addSection();
      const cell = document.createElement("div");
      cell.dataset.testid = "cellInnerDiv";
      cell.appendChild(buildBareArticle());
      section.appendChild(cell);
      const states = recordVisibilityChanges();

      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(2000);

      expect(touchLog).toEqual([]);
      expect(states).toEqual(["hidden", "visible"]);
    });

    it("プルで届いた新着が X の挿入でずれても、先頭へ戻す", async () => {
      mountNotifications("/notifications");
      window.__multiColumnX.triggerReload(true);
      await vi.advanceTimersByTimeAsync(1000);

      setScrolling(136);
      (document.querySelector("section ul") as HTMLElement).appendChild(
        buildCell(1, buildPost({ id: "1900000000000000002" })),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(scrollingElementStub.scrollTop).toBe(0);
    });
  });

  it("非表示のページではプルを始めない", async () => {
    mountFollowing();
    setDocumentVisibility("hidden");

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expect(touchLog).toEqual([]);
  });

  describe("タイムラインを操作できないとき", () => {
    let target: Element | null;

    beforeEach(() => {
      mountFollowing();
      target = document.querySelector("section li");
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: () => target,
      });
      document.addEventListener("touchcancel", logTouch);
    });

    afterEach(() => {
      Reflect.deleteProperty(document, "elementFromPoint");
      document.removeEventListener("touchcancel", logTouch);
    });

    function addDialog(): Element {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      return dialog;
    }

    const touchTypes = (): string[] => touchLog.map(({ type }) => type);

    it("ダイアログが指の位置を覆っていれば始めない", async () => {
      target = addDialog();

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expect(touchLog).toEqual([]);
    });

    it("指を離したことが届かなくても、しばらくすれば更新する", async () => {
      window.dispatchEvent(new Event("touchstart"));
      touchLog = [];
      await vi.advanceTimersByTimeAsync(10_000);

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expectPullGesture();
    });

    it("隠れたダイアログがあるだけなら更新する", async () => {
      addDialog();

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expectPullGesture();
    });

    it("引き下げの途中で指の位置に X の更新表示が来ても、最後まで続ける", async () => {
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(400);
      const indicator = document.createElement("div");
      document.querySelector("main")!.prepend(indicator);
      target = indicator;
      await vi.advanceTimersByTimeAsync(2000);

      expectPullGesture();
    });

    it.each([
      [900, 400],
      [600, 300],
    ])(
      "高さ %ipx のカラムでは、上から %ipx の要素へ送る",
      async (height, y) => {
        vi.stubGlobal("innerHeight", height);
        const points: number[] = [];
        Object.defineProperty(document, "elementFromPoint", {
          configurable: true,
          value: (_x: number, at: number) => {
            points.push(at);
            return target;
          },
        });

        window.__multiColumnX.triggerReload();
        await vi.advanceTimersByTimeAsync(2000);

        expectPullGesture();
        expect(new Set(points)).toEqual(new Set([y]));
      },
    );

    it.each([
      ["一覧が短い", 110, 180, 200],
      ["一覧が十分に長い", 110, 3000, 395],
    ])("%sとき、指の位置を一覧の中に収める", async (_name, top, height, y) => {
      vi.stubGlobal("innerHeight", 789);
      const section = document.querySelector("section") as HTMLElement;
      section.getBoundingClientRect = () =>
        ({ top, height, bottom: top + height }) as DOMRect;
      const points: number[] = [];
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: (_x: number, at: number) => {
          points.push(at);
          return target;
        },
      });

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expectPullGesture();
      expect(points[0]).toBe(y);
    });

    it("一覧が短く指の位置が余白でも、タイムラインを含む要素へ送って更新する", async () => {
      target = document.querySelector("main");

      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(2000);

      expectPullGesture();
    });

    it.each<[string, () => void]>([
      ["ダイアログが開いた", () => (target = addDialog())],
      ["下へスクロールした", () => setScrolling(300)],
      ["別のページへ移った", () => history.replaceState({}, "", "/user")],
      ["利用者が触れた", () => window.dispatchEvent(new Event("touchstart"))],
      ["拡大表示が始まった", () => (window.__mcxMediaPreviewHold = true)],
    ])("途中で%sら touchcancel でやめる", async (_name, interrupt) => {
      window.__multiColumnX.triggerReload();
      await vi.advanceTimersByTimeAsync(400);
      expect(touchTypes()).toContain("touchmove");

      interrupt();
      await vi.advanceTimersByTimeAsync(2000);
      window.__mcxMediaPreviewHold = undefined;

      expect(touchTypes().pop()).toBe("touchcancel");
      expect(touchTypes()).not.toContain("touchend");
    });
  });

  it("検索の結果が0件でも、プルして更新する", async () => {
    mountSearch();
    document.querySelector("section ul")!.replaceChildren();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expectPullGesture();
  });

  it("検索ではタッチ操作でプルして更新し「.」キーは送らない", async () => {
    mountSearch();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expectPullGesture();
    expect(keyLog).toEqual([]);
  });

  it("実行中の再要求ではプルを重ねない", async () => {
    mountFollowing();

    window.__multiColumnX.triggerReload();
    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expect(touchLog.filter((t) => t.type === "touchstart").length).toBe(1);
  });

  it("入力中のときはプルしない", async () => {
    mountFollowing();
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expect(touchLog).toEqual([]);
  });

  it("自前のタッチをユーザーの押下とみなさず、更新後に X が挿入したずれを補正する", async () => {
    mountSearch();
    await vi.advanceTimersByTimeAsync(2500);

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(3000);
    scrollingElementStub.scrollTop = 300;
    window.dispatchEvent(new Event("scroll"));

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("Touch が使えない環境では何もせず、更新も壊さない", async () => {
    vi.stubGlobal("Touch", undefined);
    mountFollowing();

    expect(() => window.__multiColumnX.triggerReload()).not.toThrow();
    await vi.advanceTimersByTimeAsync(2000);

    expect(touchLog).toEqual([]);
  });

  it("Android でも旧 DOM のタブ（div[role=tab]）は従来どおり focus を送る", async () => {
    const list = buildTabList(["おすすめ", "フォロー中"], {
      selectedIndex: 1,
      followingIndex: 1,
    });
    for (const old of Array.from(list.querySelectorAll('[role="tab"]'))) {
      const div = document.createElement("div");
      for (const attr of Array.from(old.attributes)) {
        div.setAttribute(attr.name, attr.value);
      }
      div.innerHTML = old.innerHTML;
      old.replaceWith(div);
    }
    document.body.appendChild(list);
    const focus = vi.fn();
    window.addEventListener("focus", focus);

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);
    window.removeEventListener("focus", focus);

    expect(focus).toHaveBeenCalledTimes(1);
    expect(touchLog).toEqual([]);
  });

  it("デスクトップ（設定の目印なし）ではタッチを送らず「.」キーを送る", async () => {
    window.__multiColumnXConfig = undefined;
    mountFollowing();

    window.__multiColumnX.triggerReload();
    await vi.advanceTimersByTimeAsync(2000);

    expect(touchLog).toEqual([]);
    expect(keyLog).toEqual(["keydown"]);
  });
});

describe("inject/auto_reload 通知の前回の記録（起動をまたぐ）", () => {
  afterEach(() => {
    vi.useRealTimers();
    history.replaceState({}, "", "/");
  });

  /**
   * アプリを起動して通知カラムを表示し、画面の組み立てが完了するまで進める。
   * モジュールの読み込み直しを起動とみなし、localStorage は起動をまたいで残る。
   * 戻り値はこの起動で新着を報告した回数。
   */
  async function launch(ids: string[], label = "column-1"): Promise<number> {
    await setUpAutoReloadPage();
    window.__TAURI_INTERNALS__ = { metadata: { currentWebview: { label } } };
    history.replaceState({}, "", "/notifications");
    const cells = ids.map((id, index) => unassembledCell(index, id));
    const section = addSection();
    const ul = document.createElement("ul");
    cells.forEach((cell) => ul.appendChild(cell));
    section.appendChild(ul);
    await flushDomChanges();

    cells.forEach((cell, i) => assembleCell(cell, ids[i]));
    await flushDomChanges();

    return invokeMock.mock.calls.filter(
      ([cmd]) => cmd === "report_new_posts_count",
    ).length;
  }

  it("アプリを閉じている間に通知が増えたとき、起動時に1回だけ新着として知らせる", async () => {
    expect(await launch(["A", "B"])).toBe(0);

    expect(await launch(["N", "A", "B"])).toBe(1);
  });

  it("前回見た通知から増えていないとき、起動しても新着として知らせない", async () => {
    await launch(["A", "B"]);

    expect(await launch(["A", "B"])).toBe(0);
  });

  it("起動時に知らせた新着は、次の起動では知らせない", async () => {
    await launch(["A"]);
    expect(await launch(["N", "A"])).toBe(1);

    expect(await launch(["N", "A"])).toBe(0);
  });

  it("前回の先頭の通知が消えていても新着として知らせない", async () => {
    await launch(["A", "B"]);

    expect(await launch(["B"])).toBe(0);
  });

  it("前回の記録が読み取れないとき、初回と同じく新着として知らせない", async () => {
    localStorage.setItem("mcx-notification-record:column-1", "{壊れている");

    expect(await launch(["N", "A"])).toBe(0);
  });

  it("通知カラムが複数あるとき、記録は互いに影響しない", async () => {
    await launch(["A"], "column-1");

    expect(await launch(["N", "A"], "column-2")).toBe(0);
    expect(await launch(["N", "A"], "column-1")).toBe(1);
  });
});

function dispatchTap(...types: string[]): void {
  for (const type of types) {
    document.body.dispatchEvent(new Event(type, { bubbles: true }));
  }
}

function dispatchWheel(init: WheelEventInit): void {
  window.dispatchEvent(new WheelEvent("wheel", init));
}

function dispatchKey(key: string): void {
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true }),
  );
}

/** タイムラインの取得が終わったことを、観測した通信として知らせる。 */
function finishTimelineRequest(status: number): void {
  window.__mcxTimelineXhrListener?.({
    type: "finish",
    id: 1,
    status,
    headersRaw: "",
  });
}

describe("inject/auto_reload ページと状態による更新の可否", () => {
  beforeEach(async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    invokeMock.mockClear();
    setScrolling(0);
    window.__TAURI__ = { core: { invoke: invokeMock } };
    vi.useFakeTimers();
  });

  afterEach(() => {
    window.__multiColumnX?.disposeAutoReloadWatchers?.();
    vi.useRealTimers();
    vi.restoreAllMocks();
    history.replaceState({}, "", "/");
  });

  it.each([
    ["/home", 1],
    ["/i/lists/1", 1],
    ["/user/status/1", 0],
    ["/user", 0],
  ])("%s で、投稿の無いセルのボタンを押す回数は %i", (path, expected) => {
    history.replaceState({}, "", path);
    const click = vi.fn();
    addNewPostsButton(addSection(), "ボタン").addEventListener("click", () =>
      click(),
    );

    triggerReload();

    expect(click).toHaveBeenCalledTimes(expected);
  });

  it("更新のショートカットを示すボタンは、どのページでも押す", () => {
    history.replaceState({}, "", "/i/communities/1");
    const main = document.createElement("main");
    const section = buildTimelineSection(
      [buildPost({ id: "1900000000000000001" })],
      { pill: 3 },
    );
    main.appendChild(section);
    document.body.appendChild(main);
    const click = vi.fn();
    section
      .querySelector('button[aria-keyshortcuts="."]')!
      .addEventListener("click", () => click());

    triggerReload();

    expect(click).toHaveBeenCalledTimes(1);
  });

  describe("入力欄にフォーカスがあるとき", () => {
    /** フォロー中のタブと入力欄を置いて更新し、「.」キーの合図が送られたかを返す。 */
    function mount(field: HTMLElement): { isRefreshed: () => boolean } {
      document.body.appendChild(
        buildTabList(["おすすめ", "フォロー中"], {
          selectedIndex: 1,
          followingIndex: 1,
        }),
      );
      document.body.appendChild(field);
      field.focus();
      return {
        isRefreshed: () => {
          let sent = false;
          const listener = (e: Event): void => {
            if ((e as KeyboardEvent).key === ".") sent = true;
          };
          document.addEventListener("keydown", listener);
          triggerReload();
          document.removeEventListener("keydown", listener);
          return sent;
        },
      };
    }

    const fire = (field: HTMLElement, type: string): void => {
      // X が伝播を止めても検知できることも合わせて確かめる
      field.addEventListener(type, (e) => e.stopPropagation(), { once: true });
      field.dispatchEvent(new Event(type, { bubbles: true }));
    };

    it("入力が10秒止まっていれば更新する", async () => {
      const field = document.createElement("input");
      const { isRefreshed } = mount(field);
      fire(field, "input");

      await vi.advanceTimersByTimeAsync(9999);
      expect(isRefreshed()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(isRefreshed()).toBe(true);
    });

    it("合図を送る間だけ、入力欄にフォーカスが無いように見せる", () => {
      // X は document.activeElement が入力欄のとき「.」キーを無視する（実測）
      const field = document.createElement("input");
      mount(field);
      const seen: (Element | null)[] = [];
      const listener = (): void => {
        seen.push(document.activeElement);
      };
      document.addEventListener("keydown", listener);

      triggerReload();

      document.removeEventListener("keydown", listener);
      expect(seen[0] === document.body).toBe(true);
      expect(document.activeElement).toBe(field);
    });

    describe("取得の後に X が入力欄からフォーカスを外したとき", () => {
      async function blurAfterRefresh(before: () => void): Promise<Element> {
        const field = document.createElement("input");
        mount(field);
        triggerReload();
        await vi.advanceTimersByTimeAsync(500);
        before();
        field.blur();
        await vi.advanceTimersByTimeAsync(0);
        return field;
      }

      it("入力欄へ戻す", async () => {
        const field = await blurAfterRefresh(() => {});
        expect(document.activeElement).toBe(field);
      });

      it("利用者が操作した後なら戻さない", async () => {
        const field = await blurAfterRefresh(() =>
          window.dispatchEvent(new MouseEvent("mousedown")),
        );
        expect(document.activeElement).not.toBe(field);
      });

      it("取得からしばらくたった後なら戻さない", async () => {
        const field = await blurAfterRefresh(() =>
          vi.advanceTimersByTime(3000),
        );
        expect(document.activeElement).not.toBe(field);
      });
    });

    it("文字の変換中は、時間がたっても更新しない", async () => {
      const field = document.createElement("input");
      const { isRefreshed } = mount(field);
      fire(field, "compositionstart");

      await vi.advanceTimersByTimeAsync(60_000);
      expect(isRefreshed()).toBe(false);

      fire(field, "compositionend");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(isRefreshed()).toBe(true);
    });

    it("下書きのある投稿欄では更新しない", () => {
      const field = document.createElement("textarea");
      const { isRefreshed } = mount(field);
      expect(isRefreshed()).toBe(true);

      field.value = "下書き";
      expect(isRefreshed()).toBe(false);
    });

    it("ダイアログの中の入力欄では更新しない", () => {
      const field = document.createElement("input");
      const { isRefreshed } = mount(field);
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      dialog.appendChild(field);
      field.focus();

      expect(isRefreshed()).toBe(false);
    });

    it("カラムにフォーカスが無ければ、下書きが残っていても更新する", () => {
      const field = document.createElement("textarea");
      field.value = "下書き";
      const { isRefreshed } = mount(field);
      vi.spyOn(document, "hasFocus").mockReturnValue(false);

      expect(isRefreshed()).toBe(true);
    });
  });

  it("自動更新で選択中のタブを押してもローディングバーは出ない", () => {
    const tab = addTab(true, false);
    const click = vi.fn();
    tab.addEventListener("click", () => click());

    triggerReload();

    expect(click).toHaveBeenCalledTimes(1);
    expect(document.getElementById("mcx-refresh-loading-bar")).toBeNull();
  });

  it("利用者が選択中のタブを押したときはローディングバーが出る", () => {
    addTab(true, false).click();

    expect(document.getElementById("mcx-refresh-loading-bar")).not.toBeNull();
  });

  it("対象外のページでは、DOM の変化でスクロール位置を読まない", async () => {
    const read = vi.fn(() => 0);
    Object.defineProperty(document, "scrollingElement", {
      configurable: true,
      value: Object.defineProperty({}, "scrollTop", { get: read }),
    });

    document.body.appendChild(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(0);

    expect(read).not.toHaveBeenCalled();
  });

  it("ホームから検索へ移ったとき、最初の検索結果を新着として報告しない", async () => {
    const section = addSection();
    addArticleWithStatusId(section, "100");
    triggerReload();
    await vi.advanceTimersByTimeAsync(0);

    history.pushState({}, "", "/search?q=a");
    document.body.appendChild(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(5000);
    section.replaceChildren(buildArticleWithStatusLink("/u/status/900"));
    await vi.advanceTimersByTimeAsync(0);
    expect(invokeMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2000);
    addArticleWithStatusId(section, "901");
    await vi.advanceTimersByTimeAsync(0);
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  describe("ドラッグの後", () => {
    async function driftAfter(release: () => void): Promise<number> {
      history.replaceState({}, "", "/notifications");
      addSection();
      await vi.advanceTimersByTimeAsync(3000);
      window.dispatchEvent(new MouseEvent("mousedown", { buttons: 1 }));
      release();
      await vi.advanceTimersByTimeAsync(1500);
      setScrolling(200);
      document.body.appendChild(document.createElement("div"));
      await vi.advanceTimersByTimeAsync(0);
      return scrollingElementStub.scrollTop;
    }

    it("dragend で、X によるずれを先頭へ補正するようになる", async () => {
      expect(
        await driftAfter(() => window.dispatchEvent(new Event("dragend"))),
      ).toBe(0);
    });

    it("dragend が届かなくても、ボタンを押していない移動で補正するようになる", async () => {
      expect(
        await driftAfter(() =>
          window.dispatchEvent(new MouseEvent("mousemove", { buttons: 0 })),
        ),
      ).toBe(0);
    });

    it("押したままの移動やタッチの pointercancel では補正しない", async () => {
      expect(
        await driftAfter(() => {
          window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1 }));
          window.dispatchEvent(new Event("pointercancel"));
        }),
      ).toBe(200);
    });
  });
});

describe("inject/auto_reload 通知の更新での表示状態の偽装", () => {
  it("偽装した合図の間だけ印を立て、実際の状態を伝え直すときは立てない", async () => {
    vi.resetModules();
    await import("./auto_reload");
    document.body.innerHTML = "";
    setScrolling(0);
    history.replaceState({}, "", "/notifications");
    const real = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const flags: unknown[] = [];
    const listener = (): void => {
      flags.push(window.__mcxFakingVisibility === true);
    };
    document.addEventListener("visibilitychange", listener);

    triggerReload();

    document.removeEventListener("visibilitychange", listener);
    real.mockRestore();
    window.__multiColumnX.disposeAutoReloadWatchers?.();
    history.replaceState({}, "", "/");
    expect(flags).toEqual([true, true, false]);
  });
});

describe("inject/auto_reload X の挿入と利用者のスクロールの見分け", () => {
  /** 一覧の先頭の項目が画面上のどこにあるか（data-index 順、上から高さ 100px ずつ） */
  const LIST_TOP = 60;
  let section: HTMLElement;

  beforeEach(async () => {
    await setUpAutoReloadPage("/notifications");
    section = buildTimelineSection([]);
    document.body.appendChild(section);
    insertAtTop("1900000000000000001");
    layout();
    await flushDomChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
    restoreViewportHeight();
    history.replaceState({}, "", "/");
  });

  /** 位置とスクロール量に合わせて、各項目の矩形を決める */
  function layout(offset = 0): void {
    section
      .querySelectorAll<HTMLElement>("li[data-index]")
      .forEach((cell, index) => {
        cell.dataset.index = String(index);
        const y = LIST_TOP + index * 100 - scrollingElementStub.scrollTop;
        cell.getBoundingClientRect = () =>
          ({ top: y + offset, height: 100 }) as DOMRect;
      });
  }

  function insertAtTop(id: string): void {
    section.querySelector("ul")!.prepend(buildCell(0, buildPost({ id })));
  }

  /** X が新着を1件挿入し、見ている位置を保つ（scrollTop が 100 増える） */
  function insertKeepingPosition(id = "1900000000000000002"): void {
    insertAtTop(id);
    setScrolling(scrollingElementStub.scrollTop + 100);
    layout();
    window.dispatchEvent(new Event("scroll"));
  }

  function userScroll(top: number): void {
    setScrolling(top);
    layout();
    window.dispatchEvent(new Event("scroll"));
  }

  it("ページを開いた直後に挿入されても、先頭へ戻す", async () => {
    insertKeepingPosition();
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("指を離した直後に挿入されても、先頭へ戻す", async () => {
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
    dispatchTap("touchstart", "touchend");

    insertKeepingPosition();
    await flushDomChanges();

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("位置の変化が DOM の変化より後に見えても、先頭へ戻す", async () => {
    insertAtTop("1900000000000000002");
    layout();
    await flushDomChanges();

    setScrolling(100);
    layout();
    window.dispatchEvent(new Event("scroll"));

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("触れている間は戻さず、離したら戻す", async () => {
    dispatchTap("touchstart");
    insertKeepingPosition();
    await flushDomChanges();
    expect(scrollingElementStub.scrollTop).toBe(100);

    dispatchTap("touchend");
    await flushDomChanges();
    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it("離したことが届かなくても、10秒たてば次の更新で先頭へ戻す", async () => {
    dispatchTap("touchstart");
    insertKeepingPosition();
    await vi.advanceTimersByTimeAsync(10_000);

    triggerReload();

    expect(scrollingElementStub.scrollTop).toBe(0);
  });

  it.each([3, 8, 39, 60, 400])(
    "利用者が %ipx スクロールした位置は保つ",
    (top) => {
      dispatchTap("touchstart", "touchmove", "touchend");

      userScroll(top);

      expect(scrollingElementStub.scrollTop).toBe(top);
    },
  );

  it("戻る操作で復元された位置は保つ", async () => {
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS);
    window.dispatchEvent(new PopStateEvent("popstate"));

    userScroll(500);
    await vi.advanceTimersByTimeAsync(NAVIGATION_GRACE_MS * 2);
    window.dispatchEvent(new Event("scroll"));

    expect(scrollingElementStub.scrollTop).toBe(500);
  });

  it("挿入の直後に、挿入された分だけ利用者がスクロールした位置は保つ", async () => {
    insertAtTop("1900000000000000002");
    layout();
    await flushDomChanges();

    dispatchKey("j");
    userScroll(100);

    expect(scrollingElementStub.scrollTop).toBe(100);
  });

  it("読み進めた後に元の先頭の項目が同じ場所へ来ても、先頭へ飛ばさない", async () => {
    dispatchTap("touchstart", "touchmove", "touchend");
    userScroll(300);
    insertKeepingPosition();
    dispatchTap("touchstart", "touchmove", "touchend");

    userScroll(100);

    expect(scrollingElementStub.scrollTop).toBe(100);
  });
});
