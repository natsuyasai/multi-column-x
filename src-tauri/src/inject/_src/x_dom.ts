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
  if (window.__mcxXDom?.postsIn !== undefined) return;

  const POST_SELECTOR = '[role="article"]';
  // 新: section 内の ul > li[data-index]（仮想リストのセル）。旧: cellInnerDiv
  const CELL_SELECTOR =
    'section ul > li[data-index], [data-testid="cellInnerDiv"]';
  const TWITTER_EPOCH_MS = 1288834974657;
  const STATUS_ID_RE = /\/status\/(\d+)/;
  const STATUS_PATH_RE = /(\/[^/?#]+\/status\/\d+)/;
  const STATUS_PAGE_RE = /^\/[^/]+\/status\/(\d+)(?:\/|$)/;
  const MEDIA_VIEWER_RE = /^\/[^/]+\/status\/\d+\/(?:photo|video)\/\d+\/?$/;
  // 実機の Android（モバイル版）の動画ビューアは今も /<user>/status/<id>/mediaviewer。
  // X は遷移直後に /mediaViewer に書き換えるので大文字小文字は区別しない
  const LEGACY_MEDIA_VIEWER_RE = /\/mediaviewer\/?$/i;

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

  // NG ワード・広告の対象にする投稿。POST_SELECTOR の投稿に加え、セル（li）の中の role の無い article
  // （投稿詳細の対象投稿・通知ページのいいね等のカード）。postsIn は自動更新などの新着判定にも使うので広げず、
  // この列挙を別にしている。引用などの入れ子は外側の投稿に含まれるので数えない
  const SCREENED_POST_SELECTOR = `${POST_SELECTOR}, section ul > li[data-index] article:not([role])`;
  const POST_OR_ARTICLE_SELECTOR = `${POST_SELECTOR}, article`;

  // root 自身が投稿ならそれも含める（MutationObserver の追加ノード用）
  function screenedPostsIn(root: ParentNode): HTMLElement[] {
    const found = Array.from(
      root.querySelectorAll<HTMLElement>(SCREENED_POST_SELECTOR),
    );
    if (root instanceof Element && root.matches(SCREENED_POST_SELECTOR)) {
      found.unshift(root as HTMLElement);
    }
    return found.filter(
      (post) => post.parentElement?.closest(POST_OR_ARTICLE_SELECTOR) == null,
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
      (isMediaViewerPathname(loc.pathname) ||
        LEGACY_MEDIA_VIEWER_RE.test(loc.pathname)) &&
      doc.querySelector('[role="dialog"]') !== null
    );
  }

  // 隠したセルの高さを詰める。X の仮想リストは li の高さを測って後続の translateY を決めるが、
  // 高さ 0 の測定結果は採用しない（display:none や height:0 では空白が残る）。li を 1px に畳むと
  // X が測り直して後続を詰める。rect では隠しを判定できないので、理由ごとの印の属性で判定する
  const HIDDEN_ATTRS: Record<McxHideReason, string> = {
    ad: "data-mcx-ad-hidden",
    ng: "data-mcx-ng-hidden",
  };
  const COLLAPSE_STYLES: Array<[string, string]> = [
    ["height", "1px"],
    ["overflow", "hidden"],
    ["visibility", "hidden"],
  ];

  function collapseCell(cell: HTMLElement, reason: McxHideReason): void {
    cell.setAttribute(HIDDEN_ATTRS[reason], "");
    for (const [name, value] of COLLAPSE_STYLES) {
      // 付与済みなら書き換えない（自分の変更で監視を再発火させない）
      if (
        cell.style.getPropertyValue(name) === value &&
        cell.style.getPropertyPriority(name) === "important"
      ) {
        continue;
      }
      cell.style.setProperty(name, value, "important");
    }
  }

  function isCellHidden(el: Element): boolean {
    return Object.values(HIDDEN_ATTRS).some((attr) => el.hasAttribute(attr));
  }

  // この理由の印を外す。別の理由の印が残るあいだは畳んだままにする
  function expandCell(cell: HTMLElement, reason: McxHideReason): void {
    cell.removeAttribute(HIDDEN_ATTRS[reason]);
    if (isCellHidden(cell)) return;
    for (const [name] of COLLAPSE_STYLES) cell.style.removeProperty(name);
  }

  const part: McxXDomPosts = {
    POST_SELECTOR,
    postsIn,
    screenedPostsIn,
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
    collapseCell,
    expandCell,
    isCellHidden,
  };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();

// ---------------------------------------------------------------------------
// タブと新着ピル
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.tabsIn !== undefined) return;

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

  const LEGACY_CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
  const TIMELINE_SECTION_SELECTOR = "section[aria-labelledby]";
  const EDITABLE_SELECTOR =
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]';

  // 旧 DOM の新着ピル: 投稿を含まないセル内の button[type=button]（UserCell・ぼかし切替は除く）
  function isLegacyPillButton(button: Element): boolean {
    const testId = button.getAttribute("data-testid") ?? "";
    if (testId === "UserCell" || /-(un)?follow$/.test(testId)) return false;
    if (button.hasAttribute("data-mcx-blur-toggle")) return false;
    const cell = button.closest(LEGACY_CELL_SELECTOR);
    if (!cell || cell.querySelector('article, [role="article"]')) return false;
    // おすすめユーザー欄は投稿を持たないので、行（UserCell）の中のフォローボタンを除く
    if (cell.querySelector('[data-testid="UserCell"]')) return false;
    return cell.closest(TIMELINE_SECTION_SELECTOR) !== null;
  }

  // 投稿のリスト（セル li[data-index] を直接の子に持つ ul）の中か
  function isInPostList(el: Element): boolean {
    let ul = el.closest("ul");
    while (ul) {
      if (ul.querySelector(":scope > li[data-index]")) return true;
      ul = ul.parentElement?.closest("ul") ?? null;
    }
    return false;
  }

  // 新 DOM の新着ピルの候補: 投稿のリスト・投稿・旧 DOM のセルの外にある、アプリ自身のボタンではない button
  function isNewPillCandidate(button: Element): boolean {
    if (button.hasAttribute("data-mcx-blur-toggle")) return false;
    if (button.closest('[role="article"], article')) return false;
    if (button.closest(LEGACY_CELL_SELECTOR)) return false;
    // ユーザーの行の中のボタンはフォローなので、押すと意図しないフォローになる
    if (button.closest('[data-testid="UserCell"], [role="link"]')) return false;
    return !isInPostList(button);
  }

  // 新 DOM の新着ピル。PC 版は role=status 内の button[aria-keyshortcuts="."]、狭い幅では role=status が無いこともあるため、
  // (1) aria-keyshortcuts="." の button、(2) 無ければ section 内でリストの外にある最初の button（言語非依存）
  function newPostsButtonIn(section: ParentNode): HTMLButtonElement | null {
    const withShortcut = section.querySelectorAll<HTMLButtonElement>(
      'button[aria-keyshortcuts="."]',
    );
    const found = Array.from(withShortcut).find(isNewPillCandidate);
    if (found) return found;
    // 旧 DOM（リストの無い section）のセル外ボタンを誤検出しないよう、新 DOM のリストがあるときだけ
    if (!section.querySelector("ul > li[data-index]")) return null;
    const buttons = section.querySelectorAll<HTMLButtonElement>("button");
    return Array.from(buttons).find(isNewPillCandidate) ?? null;
  }

  // 新着ピルを探す。新: リストの外の button、旧: 投稿を含まないセルの button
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
    const anyButton = target.closest<HTMLButtonElement>("button");
    const pillSection = anyButton?.closest(TIMELINE_SECTION_SELECTOR);
    if (anyButton && pillSection && newPostsButtonIn(pillSection) === anyButton)
      return true;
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
  if (window.__mcxXDom?.navBranches !== undefined) return;

  const TABLIST_SELECTOR = '[role="tablist"]';

  // ホームを指す要素。下部ナビは下へスクロールすると縮み、リンク（a[href]）が button に
  // 置き換わるので、ホームのアイコン（svg[data-icon]）でも判定する
  const HOME_ITEM_SELECTOR =
    'a[href="/home"], svg[data-icon="icon-home"], svg[data-icon="icon-home-fill"]';

  // メインナビ: ホームを指す要素を含む nav（main の外にあるもの）。
  // 左カラム（幅 >=512）と下部ナビ（幅 <512）のどちらも該当する
  function mainNavs(doc: Document = document): HTMLElement[] {
    return Array.from(doc.querySelectorAll<HTMLElement>("nav")).filter(
      (nav) => nav.querySelector(HOME_ITEM_SELECTOR) && !nav.closest("main"),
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

  // トップバー行（アバター・ロゴ・設定リンクの行）を隠してよいのは、ホームと通知だけ。
  // 検索・プロフィール・ブックマークなどの header にも tablist と他の行があり、構造だけで判定すると
  // 検索ボックスや戻るボタン、見出しの行まで隠れる
  function hasHideableTopBar(pathname: string): boolean {
    return (
      pathname === "/home" ||
      pathname === "/notifications" ||
      pathname.startsWith("/notifications/")
    );
  }

  // main header の直下の子のうち tablist を含まない行（同じ header の別の子に tablist があるときだけ）。
  // sr-only の見出し（h1 など）は行ではない
  function headerTopRows(
    doc: Document = document,
    loc: { pathname: string } = window.location,
  ): HTMLElement[] {
    const rows: HTMLElement[] = [];
    if (!hasHideableTopBar(loc.pathname)) return rows;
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

  const STATUS_DETAIL_RE = /^\/[^/]+\/status\/\d+\/?$/;

  // main 内の form で textarea を含むものの外枠。隠す対象はホームの投稿欄と投稿詳細の返信欄だけで、
  // DM・Grok・検索・リストなど他のページの入力欄は含めない
  function inlineComposers(
    doc: Document = document,
    loc: { pathname: string } = window.location,
  ): HTMLElement[] {
    const outers = new Set<HTMLElement>();
    const hidesComposer =
      loc.pathname === "/home" || STATUS_DETAIL_RE.test(loc.pathname);
    if (!hidesComposer) return [];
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

// ---------------------------------------------------------------------------
// 旧 DOM のメディア（data-testid の部品と React fiber。動画の保存・ポップアップの対象の特定）
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.legacyVideoInfoOf !== undefined) return;

  const PHOTO_SELECTOR = 'div[data-testid="tweetPhoto"]';
  const INTERSTITIAL_SELECTOR = 'div[data-testid="previewInterstitial"]';
  const QUOTE_SELECTOR = 'div[role="link"][tabindex="0"]';
  // 引用の入れ物から引用元の投稿までは実測で 12 段ほど。動画の部品（再生ボタン）から始めると
  // 70 段を超えて届かないので、入れ物から始める
  const FIBER_DEPTH = 50;

  interface Fiber {
    memoizedProps?: unknown;
    return?: Fiber | null;
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
  }

  // el の fiber から上へ辿り、pick が値を返した最初の props の値
  function pickFromFiber<T>(
    el: Element,
    pick: (props: Record<string, unknown>) => T | null,
  ): T | null {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let fiber = key ? (el as unknown as Record<string, Fiber>)[key] : null;
    for (let depth = 0; fiber && depth < FIBER_DEPTH; depth++) {
      const props = fiber.memoizedProps;
      const picked = isRecord(props) ? pick(props) : null;
      if (picked !== null) return picked;
      fiber = fiber.return ?? null;
    }
    return null;
  }

  function toVariants(raw: unknown[]): McxVideoVariant[] {
    return raw.filter(isRecord).flatMap(({ type, src, bitrate }) => {
      if (typeof type !== "string" || typeof src !== "string") return [];
      const variant: McxVideoVariant = { contentType: type, url: src };
      if (typeof bitrate === "number") variant.bitrate = bitrate;
      return [variant];
    });
  }

  // 動画の部品（videoComponent）の props から、保存に使う variants と投稿 ID を取る
  function legacyVideoInfoOf(player: Element): McxLegacyVideoInfo {
    const variants = pickFromFiber(player, (props) =>
      Array.isArray(props.variants) ? (props.variants as unknown[]) : null,
    );
    const videoId = pickFromFiber(player, ({ videoId: id }) =>
      isRecord(id) && typeof id.id === "string" ? id.id : null,
    );
    return { variants: toVariants(variants ?? []), videoId };
  }

  // 引用は DOM に引用元の status リンクが無いので、fiber の tweet.id_str だけが手がかりになる
  function quotedPathOf(quote: Element): string | null {
    const id = pickFromFiber(quote, ({ tweet }) =>
      isRecord(tweet) &&
      typeof tweet.id_str === "string" &&
      /^\d+$/.test(tweet.id_str)
        ? tweet.id_str
        : null,
    );
    // /i/ の形なら、X が投稿者名を解決する
    return id === null ? null : `/i/status/${id}`;
  }

  function permalinkPathOf(article: Element): string | null {
    const link = Array.from(
      article.querySelectorAll('a[href*="/status/"]'),
    ).find((a) => a.querySelector("time"));
    const href = link?.getAttribute("href") ?? "";
    return /^(.*\/status\/\d+)/.exec(href)?.[1] ?? null;
  }

  // el を含むメディア項目の container の中での 1 始まりの番号。取れなければ 1。
  // 項目は tweetPhoto と、それに包まれない previewInterstitial（Android のタイムライン動画）
  function mediaIndexIn(container: Element, el: Element): number {
    const item =
      el.closest(PHOTO_SELECTOR) ?? el.closest(INTERSTITIAL_SELECTOR);
    if (!item) return 1;
    const items = Array.from(
      container.querySelectorAll(`${PHOTO_SELECTOR}, ${INTERSTITIAL_SELECTOR}`),
    ).filter(
      (node) =>
        !node.matches(INTERSTITIAL_SELECTOR) || !node.closest(PHOTO_SELECTOR),
    );
    return Math.max(items.indexOf(item), 0) + 1;
  }

  // el（再生ボタンや動画の部品）の動画のページの絶対 URL。投稿を特定できなければ null
  function legacyVideoPageUrlOf(el: Element): string | null {
    const quote = el.closest(QUOTE_SELECTOR);
    const container =
      quote ?? el.closest('[role="article"]') ?? el.closest("article");
    if (!container) return null;
    const path = quote ? quotedPathOf(quote) : permalinkPathOf(container);
    if (path === null) return null;
    return new URL(
      `${path}/video/${mediaIndexIn(container, el)}`,
      "https://x.com",
    ).href;
  }

  const part: McxXDomLegacyMedia = { legacyVideoInfoOf, legacyVideoPageUrlOf };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();

// ---------------------------------------------------------------------------
// メディア（写真・動画プレイヤー・引用・fiber・ドック）
// ---------------------------------------------------------------------------
(function () {
  if (window.__mcxXDom?.videoPlayerOf !== undefined) return;

  const PHOTO_HREF_RE = /\/status\/\d+\/photo\/(\d+)/;
  const STATUS_PATH_RE = /(\/[^/?#]+\/status\/\d+)/;
  const STATUS_ID_RE = /\/status\/(\d+)/;
  const STATUS_LOCATION_RE = /^(\/[^/]+\/status\/\d+)(?:\/|$)/;
  // 引用の入れ物。通知カードやメディアタブの項目も同じ role=link だが、引用だけが
  // data-slot="embedded-tweet-frame" を持つか、投稿の -attachments の中にある
  // （aria-labelledby は引用も自分の ID を指すので区別に使えない。実機で確認）
  const QUOTE_SELECTOR = 'div[role="link"][tabindex="0"][data-href]';
  const QUOTE_SLOT = "embedded-tweet-frame";
  // 操作部の要素。全面の透明ボタン（tabindex=-1）は映像全体を覆うので含めない
  const CONTROL_SELECTOR =
    'button:not([tabindex="-1"]), [role="slider"], [role="progressbar"], [role="menu"], input';
  const CARD_IMAGE_SELECTOR = 'a[href^="https://t.co/"] img[src*="/card_img/"]';
  const FIBER_DEPTH = 80;
  const MP4_TYPE = "video/mp4";

  function hub(): McxXDom {
    return window.__mcxXDom as McxXDom;
  }

  // 写真のリンク: /<user>/status/<id>/photo/<n>（プロフィール画像の /<user>/photo は含めない）
  function isPhotoLink(el: Element): boolean {
    return (
      el.tagName === "A" && PHOTO_HREF_RE.test(el.getAttribute("href") ?? "")
    );
  }

  function photoLinksIn(root: ParentNode): HTMLAnchorElement[] {
    return Array.from(
      root.querySelectorAll<HTMLAnchorElement>('a[href*="/photo/"]'),
    ).filter(isPhotoLink);
  }

  function photoIndexOf(link: Element): number {
    const index = PHOTO_HREF_RE.exec(link.getAttribute("href") ?? "")?.[1];
    return index === undefined ? 1 : Number(index);
  }

  function videoOf(player: Element): HTMLVideoElement | null {
    const video = Array.from(player.children).find(
      (c) => c.tagName === "VIDEO",
    );
    return (video as HTMLVideoElement | undefined) ?? null;
  }

  // 動画プレイヤーのルート: video を直下に持つ最寄りの祖先（video 自身から始めると親）。
  // 動画・GIF・メディアビューアで共通に「video + 操作の重ね表示（兄弟）」の形になる
  function videoPlayerOf(node: Element): HTMLElement | null {
    const body = node.ownerDocument.body;
    for (
      let cur: Element | null = node;
      cur && cur !== body;
      cur = cur.parentElement
    ) {
      if (videoOf(cur)) return cur as HTMLElement;
    }
    return null;
  }

  function overlayOf(video: Element): Element | null {
    return video.nextElementSibling;
  }

  // 再生位置のバー（role=slider）から上へ辿り、映像を含まずボタンを含む最初の祖先 = 操作の帯
  function controlBandOf(slider: Element, player: Element): Element | null {
    let current = slider.parentElement;
    while (current && current !== player && !current.querySelector("video")) {
      if (current.querySelector("button")) return current;
      current = current.parentElement;
    }
    return null;
  }

  function controlBandsOf(video: Element): Element[] {
    const overlay = overlayOf(video);
    const player = video.parentElement;
    if (!overlay || !player) return [];
    return Array.from(overlay.querySelectorAll('[role="slider"]'))
      .map((slider) => controlBandOf(slider, player))
      .filter((band): band is Element => band !== null);
  }

  function overlayButtonsOutsideBands(video: Element): HTMLButtonElement[] {
    const overlay = overlayOf(video);
    if (!overlay) return [];
    const bands = controlBandsOf(video);
    return Array.from(
      overlay.querySelectorAll<HTMLButtonElement>("button"),
    ).filter((b) => !bands.some((band) => band.contains(b)));
  }

  // 再生ボタン: video の次の兄弟の中で、操作の帯の外にあり、tabindex=-1 でなく、アイコン（svg）を持つ button。
  // 全面の透明ボタンは svg を持たない（PC は tabindex=-1、モバイル版は tabindex 無しで表示）ので取り違えない。
  // 再生中の一時停止・ミュート・設定・全画面は帯の中にあるので含めない
  function playButtonOf(video: Element): HTMLButtonElement | null {
    return (
      overlayButtonsOutsideBands(video).find(
        (b) => b.getAttribute("tabindex") !== "-1" && b.querySelector("svg"),
      ) ?? null
    );
  }

  // 全面の透明ボタン（svg を持たない button）。tabindex=-1 でないもの（モバイル版の表示されている方）を優先し、
  // 無ければ tabindex=-1 のもの（PC）。Android のサムネイルのタップ判定に使う
  function overlayButtonOf(video: Element): HTMLButtonElement | null {
    const bare = overlayButtonsOutsideBands(video).filter(
      (b) => b.querySelector("svg") === null,
    );
    return (
      bare.find((b) => b.getAttribute("tabindex") !== "-1") ??
      bare.find((b) => b.getAttribute("tabindex") === "-1") ??
      null
    );
  }

  // 再生前か: 再生ボタンがあり、再生位置のバー（role=slider）がまだ無い
  function isPrePlay(video: Element): boolean {
    return (
      playButtonOf(video) !== null &&
      overlayOf(video)?.querySelector('[role="slider"]') === null
    );
  }

  // node が動画の再生ボタンそのもの（またはその中）なら、その button
  function playButtonFromTarget(node: Element): HTMLButtonElement | null {
    const button = node.closest("button");
    if (!button) return null;
    const player = videoPlayerOf(button);
    const video = player ? videoOf(player) : null;
    return video && playButtonOf(video) === button ? button : null;
  }

  // Android のサムネイルのタップ: 再生前の動画の映像・全面ボタン・サムネイルを押したとき、その動画の再生ボタンを返す
  function playButtonForTap(node: Element): HTMLButtonElement | null {
    const player = videoPlayerOf(node);
    const video = player ? videoOf(player) : null;
    if (!video || !isPrePlay(video)) return null;
    return playButtonOf(video);
  }

  // 動画の操作部の上か（再生ボタン・再生位置のバー・操作の帯）。全面の透明ボタンは含めない
  function isOnPlayerControl(node: Element): boolean {
    const player = videoPlayerOf(node);
    const video = player ? videoOf(player) : null;
    const overlay = video ? overlayOf(video) : null;
    if (!video || !overlay || !overlay.contains(node)) return false;
    const control = node.closest(CONTROL_SELECTOR);
    if (
      control &&
      overlay.contains(control) &&
      control !== overlayButtonOf(video) &&
      !control.querySelector("video")
    ) {
      return true;
    }
    return controlBandsOf(video).some((band) => band.contains(node));
  }

  function isMediaViewerVideo(video: Element): boolean {
    return (
      hub().isMediaViewerOpen() && video.closest('[role="dialog"]') !== null
    );
  }

  function isQuoteContainer(el: Element): boolean {
    return (
      el.getAttribute("data-slot") === QUOTE_SLOT ||
      el.closest('[id$="-attachments"]') !== null
    );
  }

  // 引用の入れ物（div[role=link][tabindex=0][data-href]。通知カード・メディアタブの項目は含めない）
  function quoteContainerOf(el: Element): HTMLElement | null {
    for (
      let cur = el.closest<HTMLElement>(QUOTE_SELECTOR);
      cur;
      cur = cur.parentElement?.closest<HTMLElement>(QUOTE_SELECTOR) ?? null
    ) {
      if (isQuoteContainer(cur)) return cur;
    }
    return null;
  }

  // 引用元の status リンク: data-href、無ければ中の a[tabindex="-1"][href*="/status/"]
  function quoteLinkOf(container: Element): string | null {
    const sources = [
      container.getAttribute("data-href"),
      container
        .querySelector('a[tabindex="-1"][href*="/status/"]')
        ?.getAttribute("href"),
    ];
    return sources.find((s) => s && STATUS_ID_RE.test(s)) ?? null;
  }

  function quotedStatusIdOf(container: Element): string | null {
    const link = quoteLinkOf(container);
    return link ? (STATUS_ID_RE.exec(link)?.[1] ?? null) : null;
  }

  // el が属する投稿の /<user>/status/<id>。引用の中は引用元、投稿詳細の対象投稿
  // （role の無い article。data-href も無い）は現在の URL から取る
  function statusPathFor(el: Element): string | null {
    const quote = quoteContainerOf(el);
    if (quote) {
      const link = quoteLinkOf(quote);
      return link ? (STATUS_PATH_RE.exec(link)?.[1] ?? null) : null;
    }
    const post = hub().postOf(el);
    if (post) return hub().statusPathOf(post);
    if (el.closest("article")) {
      return STATUS_LOCATION_RE.exec(window.location.pathname)?.[1] ?? null;
    }
    return null;
  }

  // 投稿（引用の中なら引用）の中のメディアの並び: 写真のリンクと動画プレイヤーを文書順に。
  // 外側の投稿の数え方には、引用の中のメディアを含めない
  function mediaItemsIn(container: Element): Element[] {
    const quote = quoteContainerOf(container);
    const items = [
      ...photoLinksIn(container),
      ...Array.from(container.querySelectorAll("video")).flatMap((v) =>
        v.parentElement ? [v.parentElement] : [],
      ),
    ];
    return items
      .filter((item) => quoteContainerOf(item) === quote)
      .sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      );
  }

  // el を含むメディア項目の 1 始まりの番号（/photo/N・/video/N の N）。取れなければ 1
  function mediaIndexOf(el: Element): number {
    const container =
      quoteContainerOf(el) ?? hub().postOf(el) ?? el.closest("article");
    const item = el.closest('a[href*="/photo/"]') ?? videoPlayerOf(el);
    if (!container || !item) return 1;
    const index = mediaItemsIn(container).indexOf(item);
    return index >= 0 ? index + 1 : 1;
  }

  interface Fiber {
    memoizedProps?: unknown;
    return?: Fiber | null;
  }

  function fiberOf(el: Element): Fiber | null {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    return key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
  }

  function dig(value: unknown, ...path: string[]): unknown {
    return path.reduce<unknown>(
      (current, name) =>
        typeof current === "object" && current !== null
          ? (current as Record<string, unknown>)[name]
          : undefined,
      value,
    );
  }

  function str(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
  }

  function toVariants(raw: unknown): McxVideoVariant[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      const contentType = dig(item, "content_type") ?? dig(item, "type");
      const url = dig(item, "url") ?? dig(item, "src");
      const bitrate = dig(item, "bitrate");
      if (typeof contentType !== "string" || typeof url !== "string") return [];
      const variant: McxVideoVariant = { contentType, url };
      if (typeof bitrate === "number") variant.bitrate = bitrate;
      return [variant];
    });
  }

  interface VideoFound {
    permalink: string | null;
    tweetId: string | null;
    progressiveSrc: string | null;
    downloadUrl: string | null;
    poster: string | null;
    variants: McxVideoVariant[];
  }

  // 1 つの props（fiber の props と、その children.props）から、まだ見つかっていないものを拾う
  function pickVideoProps(props: unknown, found: VideoFound): void {
    found.permalink ??= str(dig(props, "mediaPermalink"));
    found.tweetId ??= str(dig(props, "content", "tweetId"));
    found.progressiveSrc ??= str(dig(props, "progressiveSrc"));
    found.downloadUrl ??= str(dig(props, "downloadUrl"));
    found.poster ??= str(dig(props, "poster"));
    if (found.variants.length === 0) {
      found.variants = toVariants(
        dig(
          props,
          "controlBarTopContent",
          "props",
          "media",
          "video_info",
          "variants",
        ) ?? dig(props, "media", "video_info", "variants"),
      );
    }
  }

  function walkVideoFibers(start: Element, found: VideoFound): void {
    let fiber = fiberOf(start);
    for (let depth = 0; fiber && depth < FIBER_DEPTH; depth++) {
      const props = fiber.memoizedProps;
      pickVideoProps(props, found);
      pickVideoProps(dig(props, "children", "props"), found);
      if (found.permalink && found.variants.length > 0) return;
      fiber = fiber.return ?? null;
    }
  }

  function toVideoInfo(
    found: VideoFound,
    elementSrc: string | null,
  ): McxVideoInfo | null {
    const mp4 = found.downloadUrl ?? found.progressiveSrc ?? elementSrc;
    let variants = found.variants;
    if (variants.length === 0 && mp4) {
      variants = [{ contentType: MP4_TYPE, url: mp4 }];
    }
    const videoId =
      found.tweetId ??
      (found.permalink ? STATUS_ID_RE.exec(found.permalink)?.[1] : null) ??
      null;
    if (variants.length === 0 && !found.permalink) return null;
    return {
      variants,
      videoId,
      permalink: found.permalink,
      poster: found.poster,
    };
  }

  // GIF の video は fiber に variants を持たず、src が mp4 を直接指す。blob や m3u8 は対象外
  function mp4SrcOf(video: HTMLVideoElement | null): string | null {
    const src = video?.currentSrc || video?.src || "";
    return /^https?:\/\/[^?#]*\.mp4(?:[?#]|$)/i.test(src) ? src : null;
  }

  // 動画の fiber の props から、再生と保存に必要な情報を取る。
  // start は動画プレイヤーのルート（video の親）や、その親（動画のグループ）。見つかるまで
  // start・中の video・親の順に fiber を上へ辿る
  function videoInfoOf(start: Element): McxVideoInfo | null {
    const found: VideoFound = {
      permalink: null,
      tweetId: null,
      progressiveSrc: null,
      downloadUrl: null,
      poster: null,
      variants: [],
    };
    const video = videoOf(start);
    for (const el of [start, video, start.parentElement]) {
      if (el) walkVideoFibers(el, found);
      if (found.permalink && found.variants.length > 0) break;
    }
    return toVideoInfo(found, mp4SrcOf(video));
  }

  // 動画のページの絶対 URL（https://x.com/<user>/status/<id>/video/<n>）。DOM から投稿を特定できないときは
  // fiber の mediaPermalink を使う。分からなければ null
  function videoPageUrlFor(el: Element): string | null {
    const path = statusPathFor(el);
    if (path) return `https://x.com${path}/video/${mediaIndexOf(el)}`;
    const player = videoPlayerOf(el);
    return (player ? videoInfoOf(player)?.permalink : null) ?? null;
  }

  function isCardImage(el: Element): boolean {
    return el.matches(CARD_IMAGE_SELECTOR);
  }

  function cardImagesIn(root: ParentNode): HTMLImageElement[] {
    return Array.from(
      root.querySelectorAll<HTMLImageElement>(CARD_IMAGE_SELECTOR),
    );
  }

  // DM・チャット・Grok のドック: main を含む枝（body 直下の要素）の外にある [role=region]
  function isInDock(node: Element): boolean {
    const region = node.closest('[role="region"]');
    if (!region) return false;
    const doc = node.ownerDocument;
    let top: Element = region;
    while (top.parentElement && top.parentElement !== doc.body) {
      top = top.parentElement;
    }
    const main = doc.querySelector("main");
    return main !== null && !top.contains(main);
  }

  const part: McxXDomMedia = {
    isPhotoLink,
    photoLinksIn,
    photoIndexOf,
    videoPlayerOf,
    playButtonOf,
    overlayButtonOf,
    isPrePlay,
    playButtonFromTarget,
    playButtonForTap,
    isOnPlayerControl,
    isMediaViewerVideo,
    quoteContainerOf,
    quotedStatusIdOf,
    statusPathFor,
    mediaIndexOf,
    videoInfoOf,
    videoPageUrlFor,
    isCardImage,
    cardImagesIn,
    isInDock,
  };
  window.__mcxXDom = Object.assign(window.__mcxXDom ?? {}, part) as McxXDom;
})();
