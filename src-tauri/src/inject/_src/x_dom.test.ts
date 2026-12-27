// x_dom.ts は IIFE のため import 時に実行され、window.__mcxXDom を公開する。
// 新 DOM（刷新後の X）と旧 DOM の両方の合成 DOM で、要素の特定が同じ結果になることを検証する。
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildAppFrame,
  buildCell,
  buildHomeNarrow,
  buildHomeWide,
  buildHomeWithAside,
  buildLegacyCell,
  buildLegacyHome,
  buildLegacyPost,
  buildLegacyTabList,
  buildLegacyWhoToFollowCell,
  buildNotificationLink,
  buildNotificationsNarrow,
  buildPost,
  buildStatusDetail,
  buildTabList,
  buildTimelineSection,
  collapseBottomNav,
} from "./x_dom_test_dom";

type Win = { __mcxXDom?: McxXDom };

async function loadHub(): Promise<McxXDom> {
  vi.resetModules();
  delete (window as unknown as Win).__mcxXDom;
  await import("./x_dom");
  return (window as unknown as Win).__mcxXDom as McxXDom;
}

let hub: McxXDom;

beforeEach(async () => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/home");
  hub = await loadHub();
});

function mount<T extends HTMLElement>(el: T): T {
  document.body.appendChild(el);
  return el;
}

describe("inject/x_dom ハブの公開", () => {
  it("window.__mcxXDom に全部の担当の API が公開される", () => {
    const names: Array<keyof McxXDom> = [
      "postsIn",
      "screenedPostsIn",
      "postOf",
      "statusIdOf",
      "statusPathOf",
      "labelledPart",
      "isPromoted",
      "socialContextHrefs",
      "cellOf",
      "cellsIn",
      "timelineSection",
      "snowflakeToTimeMs",
      "statusIdFromLocation",
      "isMediaViewerPathname",
      "isMediaViewerOpen",
      "tabsIn",
      "selectedTab",
      "tabLabel",
      "isFollowingTab",
      "tablistOf",
      "newPostsButtonIn",
      "findNewPostsButton",
      "isRefreshClickTarget",
      "isEditableTarget",
      "mainNavs",
      "navBranches",
      "isBottomNavBranch",
      "hasLegacyBottomBar",
      "fabIn",
      "headerTopRows",
      "inlineComposers",
      "rightSidebar",
      "primaryColumn",
      "legacyVideoInfoOf",
      "legacyVideoPageUrlOf",
      "isPhotoLink",
      "photoLinksIn",
      "photoIndexOf",
      "videoPlayerOf",
      "playButtonOf",
      "overlayButtonOf",
      "isPrePlay",
      "playButtonFromTarget",
      "playButtonForTap",
      "isOnPlayerControl",
      "isMediaViewerVideo",
      "quoteContainerOf",
      "quotedStatusIdOf",
      "statusPathFor",
      "mediaIndexOf",
      "videoInfoOf",
      "videoPageUrlFor",
      "isCardImage",
      "cardImagesIn",
      "isInDock",
    ];
    for (const name of names) {
      expect(typeof hub[name], name).toBe("function");
    }
    expect(hub.POST_SELECTOR).toBe('[role="article"]');
    expect(hub.TAB_SELECTOR).toBe('[role="tablist"] [role="tab"]');
  });

  it("多重に読み込んでも既存のハブを上書きしない", async () => {
    const first = (window as unknown as Win).__mcxXDom;
    vi.resetModules();
    await import("./x_dom");
    expect((window as unknown as Win).__mcxXDom).toBe(first);
  });
});

describe("inject/x_dom 投稿", () => {
  it("新 DOM では div[role=article] だけを投稿として列挙し、内側の article[role=none] は含めない", () => {
    const root = mount(
      buildTimelineSection([
        buildPost({ id: "1900000000000000003" }),
        buildPost({ id: "1900000000000000002", photos: 1 }),
        buildPost({ id: "1900000000000000001" }),
      ]),
    );

    const posts = hub.postsIn(root);

    expect(posts).toHaveLength(3);
    expect(posts.every((p) => p.tagName === "DIV")).toBe(true);
    expect(hub.statusIdOf(posts[0])).toBe("1900000000000000003");
  });

  it("引用の中に入れ子の role=article があっても別の投稿として列挙しない", () => {
    const root = mount(
      buildTimelineSection([
        buildPost({
          id: "1900000000000000001",
          quoted: { user: "bob", id: "1" },
        }),
      ]),
    );
    const quote = root.querySelector('[role="link"]') as HTMLElement;
    const nested = document.createElement("div");
    nested.setAttribute("role", "article");
    quote.appendChild(nested);

    expect(hub.postsIn(root)).toHaveLength(1);
  });

  it("旧 DOM の article[role=article] も投稿として列挙する", () => {
    const root = mount(document.createElement("div"));
    root.appendChild(
      buildLegacyCell(buildLegacyPost({ id: "1800000000000000005" })),
    );
    root.appendChild(
      buildLegacyCell(buildLegacyPost({ id: "1800000000000000006" }), 1),
    );

    expect(hub.postsIn(root)).toHaveLength(2);
  });

  it("投稿の中の要素から最寄りの投稿を引ける", () => {
    const post = mount(
      buildPost({ photos: 1, quoted: { user: "bob", id: "2" } }),
    );
    const photo = post.querySelector("img") as HTMLElement;
    const inner = post.querySelector("article") as HTMLElement;

    expect(hub.postOf(photo)).toBe(post);
    expect(hub.postOf(inner)).toBe(post);
    expect(hub.postOf(document.body)).toBeNull();
  });

  it("新 DOM の投稿から data-href で status ID を取る（time 要素は無い）", () => {
    const post = mount(buildPost({ id: "1900000000000000007" }));

    expect(post.querySelector("time")).toBeNull();
    expect(hub.statusIdOf(post)).toBe("1900000000000000007");
  });

  it("data-href が無ければ -time の要素の href から status ID を取る", () => {
    const post = mount(buildPost({ id: "1900000000000000008", user: "carol" }));
    post.removeAttribute("data-href");

    expect(hub.statusIdOf(post)).toBe("1900000000000000008");
    expect(hub.statusPathOf(post)).toBe("/carol/status/1900000000000000008");
  });

  it("旧 DOM の投稿から time を子に持つ status リンクで ID を取る", () => {
    const post = mount(
      buildLegacyPost({ id: "1800000000000000009", user: "dave" }),
    );

    expect(hub.statusIdOf(post)).toBe("1800000000000000009");
    expect(hub.statusPathOf(post)).toBe("/dave/status/1800000000000000009");
  });

  it("status ID を取れない要素では null を返す", () => {
    const el = mount(document.createElement("div"));

    expect(hub.statusIdOf(el)).toBeNull();
    expect(hub.statusPathOf(el)).toBeNull();
  });

  it("data-href の permalink が写真の URL でも投稿の status ID と path だけを返す", () => {
    const post = mount(buildPost({ id: "1900000000000000010", user: "erin" }));
    post.setAttribute("data-href", "/erin/status/1900000000000000010/photo/2");

    expect(hub.statusIdOf(post)).toBe("1900000000000000010");
    expect(hub.statusPathOf(post)).toBe("/erin/status/1900000000000000010");
  });

  it("aria-labelledby の接尾辞で部品の要素を引く", () => {
    const post = mount(
      buildPost({ id: "1900000000000000011", reposter: "frank", photos: 1 }),
    );

    expect(hub.labelledPart(post, "author")?.id).toBe(
      "p1900000000000000011-author",
    );
    expect(hub.labelledPart(post, "social")).not.toBeNull();
    expect(hub.labelledPart(post, "attachments")).not.toBeNull();
    expect(hub.labelledPart(post, "counts")).not.toBeNull();
  });

  it("存在しない部品は null になる", () => {
    const post = mount(buildPost({ id: "1900000000000000012" }));

    expect(hub.labelledPart(post, "promoted")).toBeNull();
    expect(hub.labelledPart(post, "social")).toBeNull();
    expect(hub.labelledPart(post, "attachments")).toBeNull();
  });

  it("aria-labelledby が無い要素では部品は null になる", () => {
    const el = mount(document.createElement("div"));

    expect(hub.labelledPart(el, "author")).toBeNull();
  });

  it("新 DOM の -promoted を持つ投稿を広告と判定する", () => {
    const ad = mount(buildPost({ promoted: true }));
    const normal = mount(buildPost({ id: "1900000000000000013" }));

    expect(hub.isPromoted(ad)).toBe(true);
    expect(hub.isPromoted(normal)).toBe(false);
  });

  it("旧 DOM の placementTracking を持つ投稿を広告と判定する", () => {
    const ad = mount(buildLegacyPost({ promoted: true }));
    const normal = mount(buildLegacyPost());

    expect(hub.isPromoted(ad)).toBe(true);
    expect(hub.isPromoted(normal)).toBe(false);
  });

  it("新 DOM のリポストした人へのリンクを -social から集める", () => {
    const post = mount(buildPost({ reposter: "grace" }));

    expect(hub.socialContextHrefs(post)).toEqual(["/grace"]);
  });

  it("旧 DOM のリポストした人へのリンクを socialContext から集める", () => {
    const post = mount(buildLegacyPost({ reposter: "heidi" }));

    expect(hub.socialContextHrefs(post)).toEqual(["/heidi"]);
  });

  it("リポストでない投稿のリポストした人へのリンクは空になる", () => {
    expect(hub.socialContextHrefs(mount(buildPost()))).toEqual([]);
    expect(hub.socialContextHrefs(mount(buildLegacyPost()))).toEqual([]);
  });
});

describe("inject/x_dom NG ワード・広告の対象の投稿", () => {
  it("投稿詳細の対象投稿（role の無い article）と返信を含める", () => {
    mount(buildStatusDetail("alice", "1900000000000000001"));

    const posts = hub.screenedPostsIn(document);

    expect(posts).toHaveLength(2);
    expect(posts[0].tagName).toBe("ARTICLE");
    expect(posts[0].hasAttribute("role")).toBe(false);
    expect(posts[1].getAttribute("role")).toBe("article");
  });

  it("通知カード（role の無い article）を含める", () => {
    mount(
      buildAppFrame({
        title: "通知",
        tabTag: "a",
        contents: [
          buildNotificationLink("1900000000000000009"),
          buildPost({ id: "1900000000000000008" }),
        ],
      }),
    );

    const posts = hub.screenedPostsIn(document);

    expect(posts).toHaveLength(2);
    expect(posts[0].textContent).toContain("いいね");
  });

  it("引用や内側の article[role=none] は別の投稿として数えない", () => {
    mount(
      buildAppFrame({
        contents: [
          buildPost({
            id: "1900000000000000003",
            quoted: { user: "bob", id: "1900000000000000004" },
          }),
        ],
      }),
    );

    const posts = hub.screenedPostsIn(document);

    expect(posts).toHaveLength(1);
    expect(posts[0].getAttribute("role")).toBe("article");
  });

  it("追加されたノード自身が投稿のときもそれを返す", () => {
    const post = buildPost({ id: "1900000000000000005" });

    expect(hub.screenedPostsIn(post)).toEqual([post]);
  });

  it("旧 DOM の article[role=article] も含める", () => {
    const post = buildLegacyPost();
    mount(buildLegacyCell(post));

    expect(hub.screenedPostsIn(document)).toEqual([post]);
  });

  it("セルの外の role の無い article は含めない", () => {
    document.body.innerHTML = "<main><article>固定の記事</article></main>";

    expect(hub.screenedPostsIn(document)).toEqual([]);
  });

  it("自動更新などが使う postsIn は通知カードを含めない", () => {
    mount(
      buildAppFrame({
        contents: [buildNotificationLink("1900000000000000009")],
      }),
    );

    expect(hub.postsIn(document)).toEqual([]);
  });
});

describe("inject/x_dom セルとタイムライン", () => {
  it("新 DOM の投稿から所属するセル（section 内の ul > li）を引く", () => {
    const section = mount(
      buildTimelineSection([buildPost(), buildPost({ id: "2" })]),
    );
    const post = section.querySelectorAll('[role="article"]')[1] as HTMLElement;

    const cell = hub.cellOf(post);

    expect(cell?.tagName).toBe("LI");
    expect(cell?.getAttribute("data-index")).toBe("1");
  });

  it("投稿の本文中の ul > li や data-index の無い li はセルとして扱わない", () => {
    const section = mount(buildTimelineSection([buildPost()]));
    const post = section.querySelector('[role="article"]') as HTMLElement;
    const list = document.createElement("ul");
    const item = document.createElement("li");
    list.appendChild(item);
    post.appendChild(list);

    expect(hub.cellOf(item)?.getAttribute("data-index")).toBe("0");
    expect(hub.cellOf(item)).not.toBe(item);
  });

  it("section の外の ul > li はセルではない", () => {
    const outside = mount(document.createElement("ul"));
    const li = document.createElement("li");
    li.setAttribute("data-index", "0");
    outside.appendChild(li);

    expect(hub.cellOf(li)).toBeNull();
  });

  it("旧 DOM の投稿から cellInnerDiv を引く", () => {
    const post = buildLegacyPost();
    const cell = mount(buildLegacyCell(post));

    expect(hub.cellOf(post)).toBe(cell);
  });

  it("新 DOM のセルを DOM 順に列挙する", () => {
    const section = mount(
      buildTimelineSection([
        buildPost({ id: "1" }),
        buildPost({ id: "2" }),
        buildPost({ id: "3" }),
      ]),
    );

    const cells = hub.cellsIn(section);

    expect(cells.map((c) => c.getAttribute("data-index"))).toEqual([
      "0",
      "1",
      "2",
    ]);
  });

  it("旧 DOM の cellInnerDiv を列挙する", () => {
    const root = mount(document.createElement("div"));
    root.appendChild(buildLegacyCell(buildLegacyPost(), 0));
    root.appendChild(
      buildLegacyCell(buildLegacyPost({ id: "1800000000000000002" }), 1),
    );

    expect(hub.cellsIn(root)).toHaveLength(2);
  });

  it("タイムラインの section を main 内から引く", () => {
    const frame = mount(buildHomeNarrow());

    const section = hub.timelineSection();

    expect(section).toBe(frame.querySelector("main section"));
  });

  it("section が無ければ null を返す", () => {
    expect(hub.timelineSection()).toBeNull();
  });

  it("status ID（snowflake）から投稿時刻のミリ秒を算出する", () => {
    // 2010-11-04T01:42:54.657Z が Twitter の epoch（ID が 0 のとき）
    expect(hub.snowflakeToTimeMs("0")).toBe(1288834974657);
    expect(hub.snowflakeToTimeMs("1346889436626259968")).toBe(
      Number(BigInt("1346889436626259968") >> 22n) + 1288834974657,
    );
  });

  it("数字列以外の ID からは時刻を算出しない", () => {
    expect(hub.snowflakeToTimeMs("")).toBeNull();
    expect(hub.snowflakeToTimeMs("12a")).toBeNull();
    expect(hub.snowflakeToTimeMs("-1")).toBeNull();
  });

  it("投稿詳細の URL から対象投稿の status ID を取る", () => {
    expect(
      hub.statusIdFromLocation({
        pathname: "/alice/status/1900000000000000001",
      }),
    ).toBe("1900000000000000001");
  });

  it("写真・動画の拡大表示の URL からも status ID を取る", () => {
    expect(
      hub.statusIdFromLocation({
        pathname: "/alice/status/1900000000000000001/photo/2",
      }),
    ).toBe("1900000000000000001");
    expect(
      hub.statusIdFromLocation({
        pathname: "/alice/status/1900000000000000001/video/1",
      }),
    ).toBe("1900000000000000001");
  });

  it("投稿詳細でない URL からは status ID を取らない", () => {
    expect(hub.statusIdFromLocation({ pathname: "/home" })).toBeNull();
    expect(hub.statusIdFromLocation({ pathname: "/alice" })).toBeNull();
  });

  it("メディアビューアの URL（/status/<id>/photo|video/N）を判定する", () => {
    expect(hub.isMediaViewerPathname("/alice/status/1/photo/1")).toBe(true);
    expect(hub.isMediaViewerPathname("/alice/status/1/video/3")).toBe(true);
    expect(hub.isMediaViewerPathname("/alice/status/1")).toBe(false);
    expect(hub.isMediaViewerPathname("/alice/status/1/photo")).toBe(false);
    expect(hub.isMediaViewerPathname("/home")).toBe(false);
  });

  it("メディアビューアは URL に加えて role=dialog があるときだけ開いていると判定する", () => {
    const loc = { pathname: "/alice/status/1/photo/1" };
    expect(hub.isMediaViewerOpen(document, loc)).toBe(false);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    mount(dialog);

    expect(hub.isMediaViewerOpen(document, loc)).toBe(true);
    expect(hub.isMediaViewerOpen(document, { pathname: "/compose/post" })).toBe(
      false,
    );
  });
});

describe("inject/x_dom タブと新着ピル", () => {
  it("新 DOM の button[role=tab] と通知の a[role=tab] を列挙する", () => {
    const home = mount(buildTabList(["おすすめ", "フォロー中"]));
    expect(hub.tabsIn()).toHaveLength(2);
    home.remove();

    mount(buildTabList(["すべて", "@ツイート"], { tag: "a" }));
    expect(hub.tabsIn()).toHaveLength(2);
  });

  it("旧 DOM の div[role=tab] も列挙する", () => {
    mount(buildLegacyTabList(["おすすめ", "フォロー中"]));

    expect(hub.tabsIn()).toHaveLength(2);
  });

  it("選択中のタブを aria-selected で引く", () => {
    mount(
      buildTabList(["おすすめ", "フォロー中", "リスト"], { selectedIndex: 2 }),
    );

    expect(hub.tabLabel(hub.selectedTab() as HTMLElement)).toBe("リスト");
  });

  it("選択中のタブが無ければ null を返す", () => {
    expect(hub.selectedTab()).toBeNull();
  });

  it("二重描画のラベル（textContent は「おすすめおすすめ」）から正しいタブ名を取る", () => {
    const list = mount(buildTabList(["おすすめ", "フォロー中"]));
    const tabs = hub.tabsIn(list);

    expect(tabs[0].textContent).toBe("おすすめおすすめ");
    expect(hub.tabLabel(tabs[0])).toBe("おすすめ");
    expect(hub.tabLabel(tabs[1])).toBe("フォロー中");
  });

  it("aria-hidden の span の入れ子の文字は混ぜず直下の text ノードだけを取る", () => {
    const tab = mount(document.createElement("div"));
    tab.innerHTML =
      '<span aria-hidden="true">フォロー中<span>(新着)</span></span><span>フォロー中</span>';

    expect(hub.tabLabel(tab)).toBe("フォロー中");
  });

  it("旧 DOM のタブ名は最初の span から取る", () => {
    const list = mount(buildLegacyTabList(["おすすめ", "フォロー中"]));

    expect(hub.tabLabel(hub.tabsIn(list)[1])).toBe("フォロー中");
  });

  it("aria-haspopup=menu を持つタブをフォロー中と判定する", () => {
    const list = mount(
      buildTabList(["おすすめ", "フォロー中"], { followingIndex: 1 }),
    );
    const [forYou, following] = hub.tabsIn(list);

    expect(hub.isFollowingTab(forYou)).toBe(false);
    expect(hub.isFollowingTab(following)).toBe(true);
  });

  it("aria-expanded だけを持つ旧 DOM のタブもフォロー中と判定する", () => {
    const list = mount(
      buildLegacyTabList(["おすすめ", "フォロー中"], { followingIndex: 1 }),
    );
    const [forYou, following] = hub.tabsIn(list);

    expect(hub.isFollowingTab(forYou)).toBe(false);
    expect(hub.isFollowingTab(following)).toBe(true);
  });

  it("span の無い旧 DOM のタブは要素全体の textContent をラベルにする", () => {
    const tab = document.createElement("div");
    tab.setAttribute("role", "tab");
    tab.textContent = " フォロー中 ";

    expect(hub.tabLabel(tab)).toBe("フォロー中");
  });

  it("tablist を引く", () => {
    const list = mount(buildTabList(["おすすめ"]));

    expect(hub.tablistOf()).toBe(list);
  });

  it("新着ピルが無いときは null を返す", () => {
    const section = mount(buildTimelineSection([buildPost()], { pill: null }));

    expect(hub.newPostsButtonIn(section)).toBeNull();
  });

  it("section の role=status の中の button[aria-keyshortcuts=.] を新着ピルとして見つける", () => {
    const section = mount(buildTimelineSection([buildPost()], { pill: 103 }));

    const pill = hub.newPostsButtonIn(section);

    expect(pill?.textContent).toContain("103");
  });

  it("role=status が無くても aria-keyshortcuts のあるリスト外の button を新着ピルとして見つける", () => {
    const section = mount(
      buildTimelineSection([buildPost()], {
        mobilePill: 6,
        mobilePillShortcut: true,
      }),
    );

    expect(hub.newPostsButtonIn(section)?.textContent).toContain("6");
    expect(hub.isRefreshClickTarget(hub.newPostsButtonIn(section))).toBe(true);
  });

  it("aria-keyshortcuts のあるボタンでも投稿の中にあれば新着ピルではない", () => {
    const section = mount(buildTimelineSection([buildPost()]));
    const inList = document.createElement("button");
    inList.setAttribute("aria-keyshortcuts", ".");
    section.querySelector("li")?.appendChild(inList);

    expect(hub.newPostsButtonIn(section)).toBeNull();
  });

  it("モバイル版の形（リストの外の button）の新着ピルを見つける", () => {
    const section = mount(
      buildTimelineSection([buildPost()], { mobilePill: 35 }),
    );

    const pill = hub.newPostsButtonIn(section);

    expect(pill?.textContent).toContain("35");
  });

  it("モバイル版の判定で ul の中の button・article の中の button・ぼかし切替は新着ピルではない", () => {
    const section = mount(buildTimelineSection([buildPost()]));
    const li = section.querySelector("li") as HTMLElement;
    const inList = document.createElement("button");
    li.appendChild(inList);
    const blur = document.createElement("button");
    blur.setAttribute("data-mcx-blur-toggle", "");
    section.querySelector(".rel")?.appendChild(blur);

    expect(hub.newPostsButtonIn(section)).toBeNull();
  });

  it("リストの外でもリンクの行の中のボタンは新着ピルではない", () => {
    const section = mount(buildTimelineSection([buildPost()]));
    const row = document.createElement("div");
    row.setAttribute("role", "link");
    row.appendChild(document.createElement("button"));
    section.appendChild(row);

    expect(hub.newPostsButtonIn(section)).toBeNull();
  });

  it("PC 版の新着ピルがあればモバイル版の判定より優先する", () => {
    const section = mount(
      buildTimelineSection([buildPost()], { pill: 4, mobilePill: 9 }),
    );

    expect(hub.newPostsButtonIn(section)?.textContent).toContain("4");
  });

  it("セルの li の中にある投稿は新着ピルの対象外である", () => {
    const section = mount(buildTimelineSection([buildPost()], { pill: null }));
    const cell = buildCell(1, buildPost({ id: "5" }));

    section.querySelector("ul")?.appendChild(cell);

    expect(hub.newPostsButtonIn(section)).toBeNull();
  });
});

describe("inject/x_dom 更新操作の判定", () => {
  function legacyPillCell(
    section: HTMLElement,
    options: { article?: boolean; userCell?: boolean; blur?: boolean } = {},
  ): HTMLButtonElement {
    const cell = document.createElement("div");
    cell.dataset.testid = "cellInnerDiv";
    if (options.article) {
      cell.appendChild(buildLegacyPost());
    }
    const button = document.createElement("button");
    button.type = "button";
    if (options.userCell) button.dataset.testid = "UserCell";
    if (options.blur) button.setAttribute("data-mcx-blur-toggle", "");
    cell.appendChild(button);
    section.appendChild(cell);
    return button;
  }

  function legacySection(): HTMLElement {
    const section = document.createElement("section");
    section.setAttribute("aria-labelledby", "timeline");
    document.body.appendChild(section);
    return section;
  }

  describe("findNewPostsButton", () => {
    it("新しい画面では role=status の中の新着ピルを返す", () => {
      const section = mount(buildTimelineSection([buildPost()], { pill: 5 }));

      expect(hub.findNewPostsButton(section)).toBe(
        hub.newPostsButtonIn(section),
      );
    });

    it("モバイル版の新着ピルを返す", () => {
      const section = mount(
        buildTimelineSection([buildPost()], { mobilePill: 8 }),
      );

      expect(hub.findNewPostsButton(section)?.textContent).toContain("8");
    });

    it("新しい画面で li の中のボタンは新着ピルとして返さない", () => {
      const section = mount(
        buildTimelineSection([buildPost()], { pill: null }),
      );
      const li = section.querySelector("li") as HTMLElement;
      const follow = document.createElement("button");
      follow.type = "button";
      li.appendChild(follow);

      expect(hub.findNewPostsButton(section)).toBeNull();
    });

    it("刷新前の画面では投稿を含まないセルの button を返す", () => {
      const section = legacySection();
      legacyPillCell(section, { article: true });
      const pill = legacyPillCell(section);

      expect(hub.findNewPostsButton(section)).toBe(pill);
    });

    it("刷新前の画面で UserCell とぼかし切替ボタンは返さない", () => {
      const section = legacySection();
      legacyPillCell(section, { userCell: true });
      legacyPillCell(section, { blur: true });

      expect(hub.findNewPostsButton(section)).toBeNull();
    });
  });

  describe("おすすめユーザーのフォローボタン", () => {
    it("data-testid が -follow で終わるボタンは新着ピルとして返さない", () => {
      const section = legacySection();
      legacyPillCell(section).dataset.testid = "123-follow";

      expect(hub.findNewPostsButton(section)).toBeNull();
    });

    it("data-testid が -unfollow で終わるボタンは新着ピルとして返さない", () => {
      const section = legacySection();
      legacyPillCell(section).dataset.testid = "123-unfollow";

      expect(hub.findNewPostsButton(section)).toBeNull();
    });

    it("UserCell を含むセルの別のボタンは新着ピルとして返さない", () => {
      const section = legacySection();
      const { cell } = buildLegacyWhoToFollowCell();
      const other = document.createElement("button");
      other.type = "button";
      cell.appendChild(other);
      section.appendChild(cell);

      expect(hub.findNewPostsButton(section)).toBeNull();
    });
  });

  describe("isRefreshClickTarget", () => {
    it("新しい画面の選択中のタブ（button / a）は更新操作である", () => {
      const list = mount(buildTabList(["おすすめ", "フォロー中"]));
      const [forYou, following] = hub.tabsIn(list);
      const notifications = mount(
        buildTabList(["すべて", "メンション"], { tag: "a" }),
      );
      const [all] = hub.tabsIn(notifications);

      expect(hub.isRefreshClickTarget(forYou.querySelector("span"))).toBe(true);
      expect(hub.isRefreshClickTarget(following)).toBe(false);
      expect(hub.isRefreshClickTarget(all)).toBe(true);
    });

    it("フォロー中（aria-haspopup=menu）の選択中のタブは更新操作ではない", () => {
      const list = mount(
        buildTabList(["おすすめ", "フォロー中"], {
          selectedIndex: 1,
          followingIndex: 1,
        }),
      );
      const [, following] = hub.tabsIn(list);

      expect(hub.isRefreshClickTarget(following)).toBe(false);
    });

    it("新しい画面の新着ピル（内側の要素を含む）は更新操作である", () => {
      const section = mount(buildTimelineSection([buildPost()], { pill: 3 }));
      const pill = hub.newPostsButtonIn(section) as HTMLElement;

      expect(hub.isRefreshClickTarget(pill)).toBe(true);
      expect(hub.isRefreshClickTarget(pill.querySelector("span"))).toBe(true);
    });

    it("モバイル版の新着ピル（内側の img を含む）は更新操作である", () => {
      const section = mount(
        buildTimelineSection([buildPost()], { mobilePill: 3 }),
      );
      const pill = hub.newPostsButtonIn(section) as HTMLElement;

      expect(hub.isRefreshClickTarget(pill)).toBe(true);
      expect(hub.isRefreshClickTarget(pill.querySelector("img"))).toBe(true);
    });

    it("モバイル版の判定で投稿の中のボタンとぼかし切替は更新操作ではない", () => {
      const section = mount(buildTimelineSection([buildPost()]));
      const blur = document.createElement("button");
      blur.setAttribute("data-mcx-blur-toggle", "");
      section.querySelector(".rel")?.appendChild(blur);

      expect(
        hub.isRefreshClickTarget(
          section.querySelector('[role="group"] button'),
        ),
      ).toBe(false);
      expect(hub.isRefreshClickTarget(blur)).toBe(false);
    });

    it("新しい画面の投稿の中のボタンは更新操作ではない", () => {
      const section = mount(
        buildTimelineSection([buildPost()], { pill: null }),
      );
      const counts = section.querySelector('[role="group"] button');

      expect(hub.isRefreshClickTarget(counts)).toBe(false);
    });

    it("フォローボタンを自分で押しても更新操作として扱われない", () => {
      const section = legacySection();
      const { cell, follow } = buildLegacyWhoToFollowCell();
      section.appendChild(cell);

      expect(hub.isRefreshClickTarget(follow)).toBe(false);
    });

    it("刷新前の画面の新着ピルは更新操作である", () => {
      const section = legacySection();
      expect(hub.isRefreshClickTarget(legacyPillCell(section))).toBe(true);
    });

    it("刷新前の画面で投稿を含むセル・UserCell・ぼかし切替・section の外のボタンは更新操作ではない", () => {
      const section = legacySection();
      expect(
        hub.isRefreshClickTarget(legacyPillCell(section, { article: true })),
      ).toBe(false);
      expect(
        hub.isRefreshClickTarget(legacyPillCell(section, { userCell: true })),
      ).toBe(false);
      expect(
        hub.isRefreshClickTarget(legacyPillCell(section, { blur: true })),
      ).toBe(false);
      const outside = document.createElement("div");
      document.body.appendChild(outside);
      expect(hub.isRefreshClickTarget(legacyPillCell(outside))).toBe(false);
    });

    it("Element でない対象は更新操作ではない", () => {
      expect(hub.isRefreshClickTarget(null)).toBe(false);
      expect(hub.isRefreshClickTarget(document)).toBe(false);
    });
  });

  describe("isEditableTarget", () => {
    it("入力欄・textarea・contenteditable・role=textbox は編集可能な対象である", () => {
      const input = document.createElement("input");
      const wrap = document.createElement("div");
      wrap.setAttribute("contenteditable", "true");
      const inner = document.createElement("span");
      wrap.appendChild(inner);
      const textbox = document.createElement("div");
      textbox.setAttribute("role", "textbox");

      expect(hub.isEditableTarget(input)).toBe(true);
      expect(hub.isEditableTarget(inner)).toBe(true);
      expect(hub.isEditableTarget(textbox)).toBe(true);
      expect(hub.isEditableTarget(document.createElement("textarea"))).toBe(
        true,
      );
    });

    it("その他の要素や Element でない対象は編集可能ではない", () => {
      expect(hub.isEditableTarget(document.createElement("div"))).toBe(false);
      expect(hub.isEditableTarget(null)).toBe(false);
    });
  });
});

describe("inject/x_dom レイアウト", () => {
  it("幅 700 のホームでは左カラムの nav が左カラムの枝として特定される", () => {
    const frame = mount(buildHomeWide());

    const branches = hub.navBranches();

    expect(hub.mainNavs()).toHaveLength(1);
    expect(branches).toHaveLength(1);
    expect(branches[0]).toBe(frame.querySelector(".hidden"));
    expect(hub.isBottomNavBranch(branches[0])).toBe(false);
  });

  it("幅 350 のホームでは下部の枝（nav と FAB）が特定され下部と判定される", () => {
    const frame = mount(buildHomeNarrow());

    const branches = hub.navBranches();

    expect(branches).toHaveLength(1);
    expect(branches[0]).toBe(frame.querySelector(".contents"));
    expect(hub.isBottomNavBranch(branches[0])).toBe(true);
  });

  it("左カラムと下部の枝の両方が DOM にあれば両方を返し DOM 順で区別する", () => {
    mount(buildAppFrame({ leftColumn: true, bottomBranch: true }));

    const branches = hub.navBranches();

    expect(branches).toHaveLength(2);
    expect(branches.map((b) => hub.isBottomNavBranch(b))).toEqual([
      false,
      true,
    ]);
  });

  it("下へスクロールして縮んだ下部ナビ（リンクが button になる）も下部の枝として特定される", () => {
    const frame = mount(buildHomeNarrow());
    collapseBottomNav(frame);

    const branches = hub.navBranches();

    expect(hub.mainNavs()).toHaveLength(1);
    expect(branches).toHaveLength(1);
    expect(branches[0]).toBe(frame.querySelector(".contents"));
    expect(hub.isBottomNavBranch(branches[0])).toBe(true);
  });

  it("main が無ければナビの枝は空になる", () => {
    document.body.innerHTML = '<div><nav><a href="/home"></a></nav></div>';

    expect(hub.navBranches()).toEqual([]);
  });

  it("a[href=/home] を持たない nav はメインナビではない", () => {
    mount(buildHomeWithAside());
    const footer = document.createElement("nav");
    footer.innerHTML = '<a href="/tos">利用規約</a>';
    document.querySelector("aside")?.appendChild(footer);

    expect(hub.mainNavs()).toHaveLength(1);
  });

  it("main の中の nav はメインナビに含めない", () => {
    mount(buildHomeNarrow());
    const nav = document.createElement("nav");
    nav.innerHTML = '<a href="/home"></a>';
    document.querySelector("main")?.appendChild(nav);

    expect(hub.mainNavs()).toHaveLength(1);
  });

  it("下部の枝の FAB は nav の外の button として特定される", () => {
    const frame = mount(buildHomeNarrow());
    const branch = hub.navBranches()[0];

    const fab = hub.fabIn(branch);

    expect(fab?.tagName).toBe("BUTTON");
    expect(fab?.closest("nav")).toBeNull();
    expect(frame.contains(fab)).toBe(true);
  });

  it("FAB が無い枝では null を返す", () => {
    mount(buildHomeWide());
    const left = hub.navBranches()[0];
    left
      .querySelectorAll('a[href="/compose/post"], button')
      .forEach((el) => el.remove());

    expect(hub.fabIn(left)).toBeNull();
  });

  it("旧 DOM の BottomBar を検出する", () => {
    mount(buildLegacyHome());
    expect(hub.hasLegacyBottomBar()).toBe(false);
    document.body.innerHTML = "";
    mount(buildLegacyHome({ bottomBar: true }));
    expect(hub.hasLegacyBottomBar()).toBe(true);
  });

  it("ホームのトップバー行（アバター/ロゴ/購入する）を tablist の行と見分けて特定する", () => {
    const frame = mount(buildHomeNarrow());

    const rows = hub.headerTopRows();

    expect(rows).toHaveLength(1);
    expect(rows[0].classList.contains("topbar")).toBe(true);
    expect(rows[0].querySelector('[role="tablist"]')).toBeNull();
    expect(frame.querySelector("header h1")?.tagName).toBe("H1");
  });

  it("sr-only の h1 はトップバー行に含めない", () => {
    mount(buildHomeNarrow());

    const rows = hub.headerTopRows();

    expect(rows.some((r) => r.tagName === "H1")).toBe(false);
  });

  it("通知のトップバー行（アバター/見出し/設定リンク）を特定する", () => {
    window.history.replaceState(null, "", "/notifications");
    mount(buildNotificationsNarrow());

    const rows = hub.headerTopRows();

    expect(rows).toHaveLength(1);
    expect(
      rows[0].querySelector('a[href="/settings/notifications"]'),
    ).not.toBeNull();
  });

  it("通知の配下のページ（メンション）でもトップバー行を特定する", () => {
    window.history.replaceState(null, "", "/notifications/mentions");
    mount(buildNotificationsNarrow());

    expect(hub.headerTopRows()).toHaveLength(1);
  });

  it("検索ページの tablist を持つ header は検索ボックスの行を隠さない", () => {
    window.history.replaceState(null, "", "/search?q=test");
    mount(buildHomeNarrow());

    expect(hub.headerTopRows()).toEqual([]);
  });

  it("ブックマークの見出し行は隠さない", () => {
    window.history.replaceState(null, "", "/i/bookmarks");
    mount(buildHomeNarrow());

    expect(hub.headerTopRows()).toEqual([]);
  });

  it("ホームと通知のどちらでもないページ（プロフィール・リスト）では行を隠さない", () => {
    for (const path of [
      "/alice",
      "/i/lists/1",
      "/homework",
      "/notificationsx",
    ]) {
      window.history.replaceState(null, "", path);
      document.body.innerHTML = "";
      mount(buildHomeNarrow());

      expect(hub.headerTopRows(), path).toEqual([]);
    }
  });

  it("tablist の無いページ見出し（投稿詳細・検索）は対象にならない", () => {
    mount(buildStatusDetail("alice", "1900000000000000001"));

    expect(hub.headerTopRows()).toEqual([]);
  });

  it("tablist の無い header は対象にならない", () => {
    document.body.innerHTML =
      '<main><header><div id="a">back</div><div id="b">title</div></header></main>';

    expect(hub.headerTopRows()).toEqual([]);
  });

  it("ホーム（/home）の main 内の textarea を含む form の外枠をインライン投稿欄として特定する", () => {
    mount(buildHomeWide());

    const composers = hub.inlineComposers(document, { pathname: "/home" });

    expect(composers).toHaveLength(1);
    expect(composers[0].querySelector("form textarea")).not.toBeNull();
    expect(composers[0].tagName).toBe("DIV");
  });

  it("投稿詳細の返信欄もインライン投稿欄に含める", () => {
    mount(buildStatusDetail("alice", "1900000000000000001"));

    expect(
      hub.inlineComposers(document, {
        pathname: "/alice/status/1900000000000000001",
      }),
    ).toHaveLength(1);
  });

  it("ホームと投稿詳細以外（DM・Grok・検索・リスト）の入力欄は投稿欄として隠さない", () => {
    mount(buildHomeWide());

    for (const pathname of [
      "/messages/123",
      "/i/grok",
      "/search",
      "/i/lists/1",
      "/alice",
      "/home/extra",
      "/alice/status/1900000000000000001/photo/1",
    ]) {
      expect(hub.inlineComposers(document, { pathname })).toEqual([]);
    }
  });

  it("textarea を持たない form（検索欄）や main の外の form は投稿欄ではない", () => {
    mount(buildAppFrame({ noHeader: true }));
    const outside = document.createElement("form");
    outside.innerHTML = "<textarea></textarea>";
    document.body.appendChild(outside);

    expect(hub.inlineComposers(document, { pathname: "/home" })).toEqual([]);
  });

  it("右サイドバーを main の兄弟の aside として特定する", () => {
    const frame = mount(buildHomeWithAside());

    expect(hub.rightSidebar()).toBe(frame.querySelector("aside"));
  });

  it("aside が無ければ右サイドバーは null になる", () => {
    mount(buildHomeWide());

    expect(hub.rightSidebar()).toBeNull();
  });

  it("旧 DOM では sidebarColumn を右サイドバーとし primaryColumn をメイン列とする", () => {
    const legacy = mount(buildLegacyHome());

    expect(hub.rightSidebar()).toBe(
      legacy.querySelector('[data-testid="sidebarColumn"]'),
    );
    expect(hub.primaryColumn()).toBe(
      legacy.querySelector('[data-testid="primaryColumn"]'),
    );
  });

  it("新 DOM では main をメイン列とする", () => {
    const frame = mount(buildHomeWide());

    expect(hub.primaryColumn()).toBe(frame.querySelector("main"));
  });
});

describe("inject/x_dom 隠したセルの高さを詰める", () => {
  function newCell(): HTMLElement {
    const section = mount(buildTimelineSection([buildPost({ id: "100" })]));
    return section.querySelector("li") as HTMLElement;
  }

  function prop(el: HTMLElement, name: string): [string, string] {
    return [
      el.style.getPropertyValue(name),
      el.style.getPropertyPriority(name),
    ];
  }

  it("collapseCell は display を使わず高さ 1px・overflow・visibility を important で付ける", () => {
    const cell = newCell();

    hub.collapseCell(cell, "ad");

    expect(prop(cell, "height")).toEqual(["1px", "important"]);
    expect(prop(cell, "overflow")).toEqual(["hidden", "important"]);
    expect(prop(cell, "visibility")).toEqual(["hidden", "important"]);
    expect(cell.style.display).not.toBe("none");
  });

  it("collapseCell は理由ごとの印の属性を付け、isCellHidden が印で判定する", () => {
    const ad = newCell();
    hub.collapseCell(ad, "ad");
    expect(ad.hasAttribute("data-mcx-ad-hidden")).toBe(true);
    expect(hub.isCellHidden(ad)).toBe(true);

    document.body.innerHTML = "";
    const ng = newCell();
    hub.collapseCell(ng, "ng");
    expect(ng.hasAttribute("data-mcx-ng-hidden")).toBe(true);
    expect(hub.isCellHidden(ng)).toBe(true);
  });

  it("印の無いセルは隠し済みと判定しない（display:none や矩形は見ない）", () => {
    const cell = newCell();
    cell.style.display = "none";

    expect(hub.isCellHidden(cell)).toBe(false);
  });

  it("expandCell は印と 3 つのプロパティを外す", () => {
    const cell = newCell();
    hub.collapseCell(cell, "ng");

    hub.expandCell(cell, "ng");

    expect(cell.hasAttribute("data-mcx-ng-hidden")).toBe(false);
    expect(cell.style.getPropertyValue("height")).toBe("");
    expect(cell.style.getPropertyValue("overflow")).toBe("");
    expect(cell.style.getPropertyValue("visibility")).toBe("");
    expect(hub.isCellHidden(cell)).toBe(false);
  });

  it("広告と NG ワードの両方の印があるとき片方を戻しても隠したままにする", () => {
    const cell = newCell();
    hub.collapseCell(cell, "ad");
    hub.collapseCell(cell, "ng");

    hub.expandCell(cell, "ng");

    expect(hub.isCellHidden(cell)).toBe(true);
    expect(prop(cell, "height")).toEqual(["1px", "important"]);

    hub.expandCell(cell, "ad");
    expect(hub.isCellHidden(cell)).toBe(false);
    expect(cell.style.getPropertyValue("height")).toBe("");
  });

  it("印があるのにプロパティが欠けているセルに collapseCell をもう一度呼ぶと付け直す", () => {
    const cell = newCell();
    hub.collapseCell(cell, "ad");
    cell.style.removeProperty("height");

    hub.collapseCell(cell, "ad");

    expect(prop(cell, "height")).toEqual(["1px", "important"]);
  });

  it("X が付けた transform や位置は触らない", () => {
    const cell = newCell();
    cell.style.transform = "translateY(300px)";

    hub.collapseCell(cell, "ad");
    hub.expandCell(cell, "ad");

    expect(cell.style.transform).toBe("translateY(300px)");
  });
});
