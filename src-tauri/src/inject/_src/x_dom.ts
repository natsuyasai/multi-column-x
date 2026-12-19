// src-tauri/src/inject/_src/x_dom.ts
//
// X の要素（投稿・セル・タブ・ナビの枝など）を特定する共有ハブ。
// X の画面刷新で data-testid・header[role=banner]・time 要素・article[role=article] などが無くなったため、
// 新 DOM（role・aria の構造・data-href・aria-labelledby の ID 接尾辞・href・nav と main の位置関係）と
// 旧 DOM（data-testid など）の差をこのファイルに閉じ込め、各 inject スクリプトはここを経由して要素を特定する。
//
// 各 inject エントリは独立した IIFE のため、ES import で共有すると Rollup の共有チャンクが生成され
// include_str! 連結が壊れる。そのため window.__mcxXDom を公開し、他のスクリプトは参照だけする。
// （dom_observer.ts / i18n.ts と同じ方式。build_init_script / build_popup_init_script で
//  i18n の直後・他のどのスクリプトよりも前に連結される。minimal_injection には含まれない）
//
// ここの関数は純粋で、引数の要素（省略時は document）を起点に判定するだけで副作用を持たない。
// 1 つの IIFE を 150 行以内に保つため、担当（投稿とセル・タブと新着ピル・レイアウト）ごとに
// IIFE を分け、同じ window.__mcxXDom に自分の担当を足していく。多重注入では各担当を再登録しない。

// ---------------------------------------------------------------------------
// 投稿・セル・タイムライン・URL
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.postsIn) return;

  const POST_SELECTOR = '[role="article"]';
  // 新: section 内の ul > li[data-index]（仮想リストのセル）。旧: cellInnerDiv
  const CELL_SELECTOR =
    'section ul > li[data-index], [data-testid="cellInnerDiv"]';
  const TWITTER_EPOCH_MS = 1288834974657;
  const STATUS_ID_RE = /\/status\/(\d+)/;
  const STATUS_PATH_RE = /(\/[^/?#]+\/status\/\d+)/;
  const STATUS_PAGE_RE = /^\/[^/]+\/status\/(\d+)(?:\/|$)/;
  const MEDIA_VIEWER_RE = /^\/[^/]+\/status\/\d+\/(?:photo|video)\/\d+\/?$/;

  function postsIn(root: ParentNode): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(POST_SELECTOR)).filter(
      (post) => {
        // 引用などの入れ子は外側の投稿に含まれるので数えない
        const outer = post.parentElement?.closest(POST_SELECTOR);
        const nested =
          outer !== null &&
          outer !== undefined &&
          (root as Node).contains(outer);
        return !nested;
      },
    );
  }

  function postOf(el: Element): HTMLElement | null {
    return el.closest<HTMLElement>(POST_SELECTOR);
  }

  function labelledPart(
    post: Element,
    suffix: McxPostPart,
  ): HTMLElement | null {
    const ids = (post.getAttribute("aria-labelledby") ?? "").split(/\s+/);
    for (const id of ids) {
      if (!id.endsWith(`-${suffix}`)) continue;
      const found =
        post.ownerDocument.getElementById(id) ??
        Array.from(post.querySelectorAll<HTMLElement>("[id]")).find(
          (el) => el.id === id,
        );
      if (found) return found;
    }
    return null;
  }

  function hrefOfTimeLink(post: Element): string | null {
    const part = labelledPart(post, "time");
    if (part) {
      const href =
        part.getAttribute("href") ??
        part.querySelector("a[href]")?.getAttribute("href");
      if (href) return href;
    }
    return null;
  }

  function hrefOfLegacyTimeLink(post: Element): string | null {
    for (const a of Array.from(
      post.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'),
    )) {
      if (a.querySelector("time")) return a.getAttribute("href");
    }
    return null;
  }

  // status ID を含む出典を順に探す: data-href → -time の href → 旧 time を持つ a
  function statusLinkOf(post: Element): string | null {
    const sources = [
      post.getAttribute("data-href"),
      hrefOfTimeLink(post),
      hrefOfLegacyTimeLink(post),
    ];
    return sources.find((s) => s !== null && STATUS_ID_RE.test(s)) ?? null;
  }

  function statusIdOf(post: Element): string | null {
    const link = statusLinkOf(post);
    return link === null ? null : (STATUS_ID_RE.exec(link)?.[1] ?? null);
  }

  function statusPathOf(post: Element): string | null {
    const link = statusLinkOf(post);
    return link === null ? null : (STATUS_PATH_RE.exec(link)?.[1] ?? null);
  }

  function isPromoted(post: Element): boolean {
    return (
      labelledPart(post, "promoted") !== null ||
      post.querySelector('[data-testid="placementTracking"]') !== null
    );
  }

  function hrefsOf(root: Element): string[] {
    const anchors = Array.from(root.querySelectorAll("a[href]"));
    if (root.matches("a[href]")) anchors.unshift(root);
    return anchors
      .map((a) => a.getAttribute("href"))
      .filter((href): href is string => !!href);
  }

  // リポストした人へのリンクは socialContext の親 <a>（旧 DOM の実測）。子 <a> はフォールバック。
  // 親側の探索が post の外側の <a> まで遡らないよう post 内に限定する
  function legacySocialContextHrefs(post: Element): string[] {
    const hrefs: string[] = [];
    post.querySelectorAll('[data-testid="socialContext"]').forEach((ctx) => {
      const parentAnchor = ctx.closest("a[href]");
      const anchor =
        parentAnchor && post.contains(parentAnchor)
          ? parentAnchor
          : ctx.querySelector("a[href]");
      const href = anchor?.getAttribute("href");
      if (href) hrefs.push(href);
    });
    return hrefs;
  }

  function socialContextHrefs(post: Element): string[] {
    const part = labelledPart(post, "social");
    return part ? hrefsOf(part) : legacySocialContextHrefs(post);
  }

  function cellOf(el: Element): HTMLElement | null {
    return el.closest<HTMLElement>(CELL_SELECTOR);
  }

  function cellsIn(root: ParentNode): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(CELL_SELECTOR));
  }

  function timelineSection(doc: Document = document): HTMLElement | null {
    return (
      doc.querySelector<HTMLElement>("main section[aria-labelledby]") ??
      doc.querySelector<HTMLElement>("section[aria-labelledby]")
    );
  }

  // snowflake の上位ビット（右 22 ビットを除く）が Twitter epoch からのミリ秒
  function snowflakeToTimeMs(id: string): number | null {
    if (!/^\d+$/.test(id)) return null;
    return Number(BigInt(id) >> 22n) + TWITTER_EPOCH_MS;
  }

  function statusIdFromLocation(
    loc: { pathname: string } = window.location,
  ): string | null {
    return STATUS_PAGE_RE.exec(loc.pathname)?.[1] ?? null;
  }

  function isMediaViewerPathname(pathname: string): boolean {
    return MEDIA_VIEWER_RE.test(pathname);
  }

  function isMediaViewerOpen(
    doc: Document = document,
    loc: { pathname: string } = window.location,
  ): boolean {
    return (
      isMediaViewerPathname(loc.pathname) &&
      doc.querySelector('[role="dialog"]') !== null
    );
  }

  const part: McxXDomPosts = {
    POST_SELECTOR,
    postsIn,
    postOf,
    statusIdOf,
    statusPathOf,
    labelledPart,
    isPromoted,
    socialContextHrefs,
    cellOf,
    cellsIn,
    timelineSection,
    snowflakeToTimeMs,
    statusIdFromLocation,
    isMediaViewerPathname,
    isMediaViewerOpen,
  };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();

// ---------------------------------------------------------------------------
// タブと新着ピル
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.tabsIn) return;

  const TAB_SELECTOR = '[role="tablist"] [role="tab"]';

  function tabsIn(root: ParentNode = document): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(TAB_SELECTOR));
  }

  function selectedTab(root: ParentNode = document): HTMLElement | null {
    return (
      tabsIn(root).find(
        (tab) => tab.getAttribute("aria-selected") === "true",
      ) ?? null
    );
  }

  function ownText(el: Element): string {
    return Array.from(el.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join("");
  }

  // 新 DOM のタブは見えない複製の span があり textContent が二重になる（「おすすめおすすめ」）。
  // aria-hidden の span の直下の text ノードだけを連結すると 1 回分のラベルになる。
  // 無ければ旧 DOM の最初の span の textContent（span も無ければ要素全体の textContent）。
  function tabLabel(tab: Element): string {
    for (const span of Array.from(
      tab.querySelectorAll('span[aria-hidden="true"]'),
    )) {
      const text = ownText(span).trim();
      if (text !== "") return text;
    }
    return (
      tab.querySelector("span")?.textContent ??
      tab.textContent ??
      ""
    ).trim();
  }

  // フォロー中のタブはメニューを開く（aria-haspopup="menu"）。旧 DOM は aria-expanded だけを持つ。
  function isFollowingTab(tab: Element): boolean {
    return (
      tab.getAttribute("aria-haspopup") === "menu" ||
      tab.hasAttribute("aria-expanded")
    );
  }

  function tablistOf(root: ParentNode = document): HTMLElement | null {
    return (
      root.querySelector<HTMLElement>('main [role="tablist"]') ??
      root.querySelector<HTMLElement>('[role="tablist"]')
    );
  }

  // 新 DOM の新着ピルは section 内の sticky な role=status の中の button[aria-keyshortcuts="."]。
  // 旧 DOM（article を含まないセルの button）の判定は利用側に残っている
  function newPostsButtonIn(section: ParentNode): HTMLButtonElement | null {
    return section.querySelector<HTMLButtonElement>(
      '[role="status"] button[aria-keyshortcuts="."]',
    );
  }

  const LEGACY_CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
  const TIMELINE_SECTION_SELECTOR = "section[aria-labelledby]";
  const EDITABLE_SELECTOR =
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]';

  // 旧 DOM の新着ピル: 投稿を含まないセル内の button[type=button]（UserCell・ぼかし切替は除く）
  function isLegacyPillButton(button: Element): boolean {
    if (button.getAttribute("data-testid") === "UserCell") return false;
    if (button.hasAttribute("data-mcx-blur-toggle")) return false;
    const cell = button.closest(LEGACY_CELL_SELECTOR);
    if (!cell || cell.querySelector('article, [role="article"]')) return false;
    return cell.closest(TIMELINE_SECTION_SELECTOR) !== null;
  }

  // 新着ピルを探す。新: sticky な role=status の中の button[aria-keyshortcuts="."]、旧: 投稿を含まないセルの button
  function findNewPostsButton(section: ParentNode): HTMLButtonElement | null {
    const pill = newPostsButtonIn(section);
    if (pill) return pill;
    const buttons = section.querySelectorAll<HTMLButtonElement>(
      `${LEGACY_CELL_SELECTOR} button[type="button"]`,
    );
    return Array.from(buttons).find(isLegacyPillButton) ?? null;
  }

  // 更新操作となるクリック対象か（X 自身が新着を読み込む操作）。
  // (1) 選択中でフォロー中でないタブ（2) 新着ピル（新旧）
  function isRefreshClickTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    const tab = target.closest<HTMLElement>('[role="tab"]');
    if (tab) {
      return (
        tab.getAttribute("aria-selected") === "true" && !isFollowingTab(tab)
      );
    }
    const pill = target.closest<HTMLElement>(
      '[role="status"] button[aria-keyshortcuts="."]',
    );
    if (pill?.closest(TIMELINE_SECTION_SELECTOR)) return true;
    const button = target.closest<HTMLElement>('button[type="button"]');
    return button !== null && isLegacyPillButton(button);
  }

  // 入力欄（編集可能要素）か
  function isEditableTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element && target.closest(EDITABLE_SELECTOR) !== null
    );
  }

  const part: McxXDomTabs = {
    TAB_SELECTOR,
    tabsIn,
    selectedTab,
    tabLabel,
    isFollowingTab,
    tablistOf,
    newPostsButtonIn,
    findNewPostsButton,
    isRefreshClickTarget,
    isEditableTarget,
  };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();

// ---------------------------------------------------------------------------
// レイアウト（ナビの枝・トップバー行・投稿欄・右サイドバー）
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.navBranches) return;

  const TABLIST_SELECTOR = '[role="tablist"]';

  // メインナビ: a[href="/home"] を含む nav（main の外にあるもの）。
  // 左カラム（幅 >=512）と下部ナビ（幅 <512）のどちらも該当する
  function mainNavs(doc: Document = document): HTMLElement[] {
    return Array.from(doc.querySelectorAll<HTMLElement>("nav")).filter(
      (nav) => nav.querySelector('a[href="/home"]') && !nav.closest("main"),
    );
  }

  // nav から祖先へ辿り、親が main を含む手前の要素をナビの枝とする
  function branchOf(nav: Element, main: Element): HTMLElement | null {
    let current: HTMLElement = nav as HTMLElement;
    for (
      let parent = current.parentElement;
      parent && parent !== nav.ownerDocument.body;
      parent = current.parentElement
    ) {
      if (parent.contains(main)) return current;
      current = parent;
    }
    return null;
  }

  function navBranches(doc: Document = document): HTMLElement[] {
    const main = doc.querySelector("main");
    if (!main) return [];
    const branches = new Set<HTMLElement>();
    for (const nav of mainNavs(doc)) {
      const branch = branchOf(nav, main);
      if (branch) branches.add(branch);
    }
    return Array.from(branches);
  }

  // main を含む兄弟より DOM 順で後ろにある枝は下部ナビ（X は幅に応じて左カラムと下部の片方を
  // display:none にするので、表示状態や計測ではなく DOM 順で区別する）
  function isBottomNavBranch(branch: Element): boolean {
    const main = branch.ownerDocument.querySelector("main");
    const sibling = Array.from(branch.parentElement?.children ?? []).find(
      (child) => child !== branch && main !== null && child.contains(main),
    );
    if (!sibling) return false;
    return (
      (sibling.compareDocumentPosition(branch) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    );
  }

  function hasLegacyBottomBar(doc: Document = document): boolean {
    return (
      doc.querySelector('[data-testid="BottomBar"] [role="navigation"]') !==
      null
    );
  }

  // 枝の中で nav の外にある button / 投稿リンク。狭い幅の枝の FAB（button）
  function fabIn(branch: Element): HTMLElement | null {
    const candidates = branch.querySelectorAll<HTMLElement>(
      'button, a[href="/compose/post"]',
    );
    return Array.from(candidates).find((el) => !el.closest("nav")) ?? null;
  }

  function hasTablist(el: Element): boolean {
    return (
      el.matches(TABLIST_SELECTOR) ||
      el.querySelector(TABLIST_SELECTOR) !== null
    );
  }

  // main header の直下の子のうち tablist を含まない行（同じ header の別の子に tablist があるときだけ）。
  // sr-only の見出し（h1 など）は行ではない
  function headerTopRows(doc: Document = document): HTMLElement[] {
    const rows: HTMLElement[] = [];
    doc.querySelectorAll("main header").forEach((header) => {
      const children = Array.from(header.children) as HTMLElement[];
      if (!children.some(hasTablist)) return;
      for (const child of children) {
        if (!hasTablist(child) && !/^H[1-6]$/.test(child.tagName)) {
          rows.push(child);
        }
      }
    });
    return rows;
  }

  // main 内の form で textarea を含むものの外枠（投稿詳細の返信欄も含む）
  function inlineComposers(doc: Document = document): HTMLElement[] {
    const outers = new Set<HTMLElement>();
    doc.querySelectorAll("main form").forEach((form) => {
      if (form.querySelector("textarea") && form.parentElement) {
        outers.add(form.parentElement);
      }
    });
    return Array.from(outers);
  }

  function rightSidebar(doc: Document = document): HTMLElement | null {
    const siblings = Array.from(
      doc.querySelector("main")?.parentElement?.children ?? [],
    );
    const aside = siblings.find((el) => el.tagName === "ASIDE");
    return (
      (aside as HTMLElement | undefined) ??
      doc.querySelector<HTMLElement>('[data-testid="sidebarColumn"]')
    );
  }

  function primaryColumn(doc: Document = document): HTMLElement | null {
    return (
      doc.querySelector<HTMLElement>('[data-testid="primaryColumn"]') ??
      doc.querySelector<HTMLElement>("main")
    );
  }

  const part: McxXDomLayout = {
    mainNavs,
    navBranches,
    isBottomNavBranch,
    hasLegacyBottomBar,
    fabIn,
    headerTopRows,
    inlineComposers,
    rightSidebar,
    primaryColumn,
  };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();
