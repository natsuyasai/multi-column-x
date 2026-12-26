// src-tauri/src/inject/_src/return_to_last_read.ts
//
// ホームタイムライン「前回の境目へ戻る」ボタンの DOM グルー（副作用 IIFE）。
// 純粋ロジックは return_to_last_read_logic.ts から import する（ロジックの再実装はしない）。
// 更新の検知は window.__multiColumnX.triggerReload をラップして行う。
// auto_reload.ts は変更しない（開放閉鎖）。ここでは auto_reload.ts を import しない
// （IIFE の二重実行を避けるため）。
import {
  INITIAL_RETURN_STATE,
  USER_INPUT_WINDOW_MS,
  extractArticleStatusId,
  isListTopRendered,
  isPullRefreshGesture,
  isRefreshClickTarget,
  isRefreshShortcut,
  readTimelineIds,
  reduceReturnState,
  scanReturnTarget,
  searchReturnTarget,
  selectAnchorIds,
  waitForTimelineReady,
  type PullGesture,
  type ReturnEvent,
  type ReturnState,
  type SearchDeps,
} from "./return_to_last_read_logic";

// 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で取得する。ハブ未ロード時はキー文字列を返す。
function tr(key: string, params?: Record<string, string | number>): string {
  return window.__mcxI18n?.t(key, params) ?? key;
}

(function () {
  const CONTAINER_ID = "mcx-return-to-last-read-container";
  const BUTTON_ID = "mcx-return-to-last-read";
  const CLOSE_BUTTON_ID = "mcx-return-to-last-read-close";
  const TOAST_ID = "mcx-return-to-last-read-toast";
  const TOAST_DURATION_MS = 3000;
  const PHOTO_PATH_PATTERN = /^\/[^/]+\/status\/\d+\/photo\/\d+/;
  const SCROLL_KEYS = new Set([
    "PageDown",
    "PageUp",
    "ArrowDown",
    "ArrowUp",
    "Home",
    "End",
    " ",
    "j",
    "k",
  ]);

  let state: ReturnState = INITIAL_RETURN_STATE;
  const enabled = window.__multiColumnXConfig?.returnToLastReadEnabled ?? false;
  // 先頭に表示中の投稿（次の更新で基準になる）と、それを読んだタブ。
  let topSnapshot: string[] = [];
  let snapshotTab: string | null = null;
  // タブを切り替えた直後は、前のタブの一覧がまだ DOM に残っている。その並びを覚えておき、
  // 一覧が入れ替わるまで取り込まない。2 つのタブの先頭が同じこともあるので、時間でも打ち切る。
  const STALE_LIST_MAX_MS = 5000;
  let staleList: { tab: string | null; ids: string[]; until: number } | null =
    null;
  let searching = false;
  // 写真閲覧後の位置復元中（待機＋探索）。render() の可視判定には混ぜない
  // （「探しています…」ボタンを出さないため）。他機能との排他にだけ使う。
  let photoRestoring = false;
  // 写真リンクをクリックしたツイートの ID（SPA 遷移を跨いで保持するモジュール内変数）。
  let pendingPhotoReturnId: string | null = null;
  // 写真を開いた投稿の要素。戻ったときにまだ DOM に残っていれば（新しい X のダイアログ型ビューア）位置を動かさない
  let pendingPhotoReturnPost: HTMLElement | null = null;
  let lastUserInputAt = 0;
  let searchStartedAt = 0;
  let containerEl: HTMLElement | null = null;
  let buttonEl: HTMLButtonElement | null = null;
  let closeButtonEl: HTMLButtonElement | null = null;
  let toastEl: HTMLElement | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  function dispatch(event: ReturnEvent): void {
    state = reduceReturnState(state, event);
  }

  function isHomePath(): boolean {
    return location.pathname === "/home";
  }

  function isAnySearching(): boolean {
    return searching || photoRestoring;
  }

  function isPhotoPath(pathname: string): boolean {
    return PHOTO_PATH_PATTERN.test(pathname);
  }

  // 共有ハブで選択中のタブのラベルを取る（新しい画面はラベルが二重の span で描かれる）
  function currentTabName(): string | null {
    const hub = window.__mcxXDom as McxXDom;
    const tab = hub.selectedTab();
    return tab ? hub.tabLabel(tab) : null;
  }

  function timelineSection(): Element | null {
    return (window.__mcxXDom as McxXDom).timelineSection();
  }

  function headerOffset(): number {
    const tablist = (window.__mcxXDom as McxXDom).tablistOf();
    if (!tablist) return 0;
    const bottom = tablist.getBoundingClientRect().bottom;
    return bottom < 0 ? 0 : bottom;
  }

  function findArticleById(section: Element, id: string): Element | null {
    const hub = window.__mcxXDom as McxXDom;
    return hub.postsIn(section).find((p) => hub.statusIdOf(p) === id) ?? null;
  }

  function isInViewport(el: Element): boolean {
    const rect = (el as HTMLElement).getBoundingClientRect();
    const offset = headerOffset();
    return rect.top >= offset && rect.top < window.innerHeight;
  }

  // --- ボタン / トースト ---

  // ボタン・トーストを置く下端の基準オフセット（px）。ナビ領域などはこれに加算する。
  const BOTTOM_OFFSET_BASE_PX = 24;
  // 先頭表示中とみなす scrollTop の上限（px）。これを超えると先頭ではない。
  const TOP_SCROLL_TOLERANCE_PX = 1;

  function bottomOffset(): number {
    const navInset = window.__mobileBottomInset ?? 0;
    const swipeAreaOffset =
      window.__multiColumnXConfig?.mobileSwipeAreaOffset ?? 0;
    return BOTTOM_OFFSET_BASE_PX + navInset + swipeAreaOffset;
  }

  // left:50% の固定配置は、幅を指定しないと縮小幅が「画面幅 − left」＝画面幅の半分に
  // 制限される。PC の 1 カラムは幅が狭く、文言が常に折り返されていたため、
  // 幅は内容に合わせ（max-content）、画面からはみ出さない上限だけを付ける。
  const ONE_LINE_WIDTH_STYLE = `width:max-content; max-width:calc(100vw - 16px);`;
  // 文言を折り返さず、上限を超える極端に狭い幅では末尾を省略して 1 行に収める。
  const ONE_LINE_TEXT_STYLE = `white-space:nowrap; overflow:hidden; text-overflow:ellipsis;`;

  function containerStyle(): string {
    return `position:fixed; left:50%; transform:translateX(-50%); bottom: ${bottomOffset()}px; z-index:2147483000; display:flex; gap:8px; align-items:center; ${ONE_LINE_WIDTH_STYLE}`;
  }

  function buttonStyle(): string {
    return `background:#1d9bf0; color:#fff; border:none; border-radius:9999px; min-height:48px; padding:12px 24px; font:bold 16px/1.2 system-ui, sans-serif; box-shadow:0 2px 8px rgba(0,0,0,.3); cursor:pointer; min-width:0; ${ONE_LINE_TEXT_STYLE}`;
  }

  function closeButtonStyle(): string {
    return `width:48px; height:48px; border-radius:9999px; background:rgba(0,0,0,.6); color:#fff; border:none; font:bold 24px/1 system-ui, sans-serif; cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0; line-height:1; flex-shrink:0;`;
  }

  function toastStyle(): string {
    return `position:fixed; left:50%; transform:translateX(-50%); bottom: ${bottomOffset()}px; z-index:2147483000; background:rgba(0,0,0,.8); color:#fff; border-radius:9999px; padding:8px 16px; font:bold 14px/1.2 system-ui, sans-serif; ${ONE_LINE_WIDTH_STYLE} box-sizing:border-box; ${ONE_LINE_TEXT_STYLE}`;
  }

  function ensureContainer(): HTMLElement {
    if (containerEl) return containerEl;
    const container = document.createElement("div");
    container.id = CONTAINER_ID;
    container.style.cssText = containerStyle();
    document.body.appendChild(container);
    containerEl = container;
    return container;
  }

  // コンテナ内に置くボタンを作る（aria-label・見た目・クリック処理を付けてコンテナへ追加する）。
  function createContainerButton(options: {
    id: string;
    ariaKey: string;
    text?: string;
    style: string;
    onClick: () => void;
  }): HTMLButtonElement {
    const container = ensureContainer();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = options.id;
    if (window.__mcxI18n) {
      window.__mcxI18n.apply(btn, options.ariaKey, { attr: "aria-label" });
    }
    if (options.text !== undefined) btn.textContent = options.text;
    btn.style.cssText = options.style;
    btn.addEventListener("click", options.onClick);
    container.appendChild(btn);
    return btn;
  }

  function ensureButton(): HTMLButtonElement {
    if (buttonEl) return buttonEl;
    buttonEl = createContainerButton({
      id: BUTTON_ID,
      ariaKey: "lastRead.aria",
      style: buttonStyle(),
      onClick: () => {
        handleClick().catch((e) => {
          console.error("[return_to_last_read]", e);
        });
      },
    });
    return buttonEl;
  }

  function ensureCloseButton(): HTMLButtonElement {
    if (closeButtonEl) return closeButtonEl;
    closeButtonEl = createContainerButton({
      id: CLOSE_BUTTON_ID,
      ariaKey: "lastRead.ariaClose",
      text: "×",
      style: closeButtonStyle(),
      onClick: () => {
        dispatch({ type: "dismissed" });
        render();
      },
    });
    return closeButtonEl;
  }

  function showToast(message: string): void {
    if (!toastEl) {
      const el = document.createElement("div");
      el.id = TOAST_ID;
      el.setAttribute("role", "status");
      el.style.cssText = toastStyle();
      document.body.appendChild(el);
      toastEl = el;
    }
    // textContent への代入は値が同じでも DOM ミューテーション（子ノードの再構築）を
    // 起こす。共有 DOM 監視ハブ／フォールバック MutationObserver が document.body を
    // childList+subtree で監視しているため、無条件に代入すると
    // 「自分の描画がミューテーションを発生させ、それを観測して再描画する」という
    // 無限ループになる（探索中の描画で実際に発生し、テストがハングした）。
    // 値が変化したときだけ代入することでループを断ち切る。
    if (toastEl.textContent !== message) toastEl.textContent = message;
    if (toastEl.style.display !== "") toastEl.style.display = "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl && toastEl.style.display !== "none") {
        toastEl.style.display = "none";
      }
    }, TOAST_DURATION_MS);
  }

  // 表示言語が切り替わったら、ボタンの文言（動的に設定している部分）を描画し直す
  window.__mcxI18n?.onChange(() => render());

  function render(): void {
    const visible =
      enabled && isHomePath() && (state.buttonVisible || searching);
    if (visible) {
      const container = ensureContainer();
      // showToast と同じ理由で、値が変化したときだけ代入する
      // （textContent の無条件代入は MutationObserver との無限ループを引き起こす）。
      if (container.style.display !== "flex") container.style.display = "flex";
      const btn = ensureButton();
      const text = tr(searching ? "lastRead.searching" : "lastRead.label");
      if (btn.textContent !== text) btn.textContent = text;
      if (btn.disabled !== searching) btn.disabled = searching;
      const closeBtn = ensureCloseButton();
      if (closeBtn.disabled !== searching) closeBtn.disabled = searching;
    } else if (containerEl && containerEl.style.display !== "none") {
      containerEl.style.display = "none";
    }
  }

  // --- 更新検知・ユーザースクロール検知 ---

  // 先頭表示中（探索中でなく、スクロール位置が先頭付近で、仮想リストの先頭セルが
  // 描画済み）なら、基準候補（topSnapshot）を読み直して topUpdated を dispatch する。
  function refreshTopSnapshot(
    section: Element | null,
    scrollTop: number,
  ): void {
    if (
      !section ||
      isAnySearching() ||
      scrollTop > TOP_SCROLL_TOLERANCE_PX ||
      !isListTopRendered(section)
    ) {
      return;
    }
    const ids = selectAnchorIds(readTimelineIds(section));
    if (staleList) {
      const isStale = ids.join() === staleList.ids.join();
      if (isStale && Date.now() < staleList.until) return;
      staleList = null;
    }
    topSnapshot = ids;
    dispatch({ type: "topUpdated", topIds: topSnapshot });
  }

  // ユーザー操作によるスクロール（source === "scroll" かつ直近のユーザー入力から
  // USER_INPUT_WINDOW_MS 以内）で、戻り先（run 一致する基準）が画面内に入ったら
  // targetSeenByUser を dispatch する。
  function detectTargetSeenByUser(
    section: Element | null,
    source: "dom" | "scroll",
  ): void {
    if (
      !section ||
      source !== "scroll" ||
      isAnySearching() ||
      state.anchorIds === null ||
      Date.now() - lastUserInputAt >= USER_INPUT_WINDOW_MS
    ) {
      return;
    }
    const scan = scanReturnTarget(readTimelineIds(section), state.anchorIds);
    if (scan.kind !== "run") return;
    const article = findArticleById(section, scan.id);
    if (article && isInViewport(article)) {
      dispatch({ type: "targetSeenByUser" });
    }
  }

  /** 選択中のタブの変化を反映し、タブ名を返す。 */
  function syncSelectedTab(): string | null {
    const tabName = currentTabName();
    // タブバーが再描画中などで一時的に見つからない（null になる）ときに反映すると、実際には
    // タブが変わっていないのに基準が破棄されてしまう。
    if (tabName === null) return null;
    dispatch({ type: "tabChanged", tabName });
    if (snapshotTab !== null && tabName !== snapshotTab) {
      const until = Date.now() + STALE_LIST_MAX_MS;
      if (topSnapshot.length > 0) {
        staleList = { tab: snapshotTab, ids: topSnapshot, until };
      } else if (staleList?.tab === tabName) {
        // 一覧が入れ替わる前に元のタブへ戻った。残っているのはこのタブの一覧
        staleList = null;
      } else if (staleList) {
        staleList.until = until;
      }
      topSnapshot = [];
    }
    snapshotTab = tabName;
    return tabName;
  }

  function onDomOrScroll(source: "dom" | "scroll"): void {
    if (!enabled || !isHomePath()) {
      render();
      return;
    }

    syncSelectedTab();

    const section = timelineSection();
    const scrollingElement = document.scrollingElement;
    const scrollTop = scrollingElement ? scrollingElement.scrollTop : 0;

    refreshTopSnapshot(section, scrollTop);
    detectTargetSeenByUser(section, source);

    render();
  }

  function isFromButton(target: EventTarget | null): boolean {
    return (
      !!containerEl && target instanceof Node && containerEl.contains(target)
    );
  }

  function handleUserInput(event: Event): void {
    // 自動更新が送るタッチ（プルの再現）は利用者の操作ではない
    if (window.__mcxOwnInput || isFromButton(event.target)) return;
    lastUserInputAt = Date.now();
  }

  function handleRefreshClick(event: MouseEvent): void {
    if (isRefreshClickTarget(event.target)) recordReload();
  }

  // プルダウン更新の検知（touchstart で起点を保持し touchend で判定）
  let pullStart: { x: number; y: number; scrollTop: number } | null = null;

  function handlePullStart(event: TouchEvent): void {
    // 複数指・ボタン上の操作は対象外
    if (event.touches.length !== 1 || isFromButton(event.target)) {
      pullStart = null;
      return;
    }
    const t = event.touches[0];
    pullStart = {
      x: t.clientX,
      y: t.clientY,
      scrollTop: document.scrollingElement?.scrollTop ?? 0,
    };
  }

  function handlePullEnd(event: TouchEvent): void {
    const start = pullStart;
    pullStart = null;
    const t = event.changedTouches[0];
    if (!start || !t) return;
    const gesture: PullGesture = {
      startX: start.x,
      startY: start.y,
      endX: t.clientX,
      endY: t.clientY,
      startScrollTop: start.scrollTop,
      endScrollTop: document.scrollingElement?.scrollTop ?? 0,
    };
    if (isPullRefreshGesture(gesture)) recordReload();
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (isRefreshShortcut(event)) recordReload();
    if (!SCROLL_KEYS.has(event.key)) return;
    handleUserInput(event);
  }

  function subscribeDomChanges(callback: () => void): () => void {
    if (window.__mcxDomObserver) {
      return window.__mcxDomObserver.subscribe(callback);
    }
    const observer = new MutationObserver(callback);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  // --- 探索 ---

  function hasUserInputSinceSearch(): boolean {
    return lastUserInputAt > searchStartedAt;
  }

  function buildSearchDeps(isInterrupted: () => boolean): SearchDeps {
    const getSection = (): Element | null => timelineSection();
    const getScroller = (): Element | null => document.scrollingElement;
    return {
      readIds: () => {
        const section = getSection();
        return section ? readTimelineIds(section) : [];
      },
      getScrollTop: () => getScroller()?.scrollTop ?? 0,
      setScrollTop: (value: number) => {
        const scroller = getScroller();
        if (scroller) scroller.scrollTop = value;
      },
      getViewportHeight: () => window.innerHeight,
      getScrollHeight: () => getScroller()?.scrollHeight ?? 0,
      wait: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
      isInterrupted,
      scrollIdToTop: (id: string) => {
        const section = getSection();
        const scroller = getScroller();
        if (!section || !scroller) return false;
        const article = findArticleById(section, id);
        if (!article) return false;
        const rect = (article as HTMLElement).getBoundingClientRect();
        scroller.scrollTop += rect.top - headerOffset();
        return true;
      },
    };
  }

  async function handleClick(): Promise<void> {
    if (isAnySearching() || state.anchorIds === null) return;

    searching = true;
    searchStartedAt = Date.now();
    render();

    const anchorIds = state.anchorIds;
    let searchTab = currentTabName();
    // 移った先のページやタブを動かさないよう、利用者の操作のほかにページ・タブ・表示の変化でも止める
    const deps = buildSearchDeps(() => {
      const tab = currentTabName();
      searchTab ??= tab;
      return (
        hasUserInputSinceSearch() ||
        !isHomePath() ||
        document.hidden ||
        (tab !== null && tab !== searchTab)
      );
    });

    try {
      const result = await searchReturnTarget(anchorIds, deps);
      if (result.kind === "found") {
        dispatch({ type: "returnFinished" });
      } else if (result.kind === "notFound") {
        showToast(tr("lastRead.notFound"));
        dispatch({ type: "returnFinished" });
      }
      // interrupted: 何もしない（ボタンは残す）
    } catch (e) {
      console.error("[return_to_last_read]", e);
    } finally {
      searching = false;
      render();
    }
  }

  // --- 写真閲覧後の位置復元 ---

  function isPhotoRestoreEnabled(): boolean {
    return window.__multiColumnXConfig?.scrollPosRestoreEnabled ?? false;
  }

  function isTimelineReady(): boolean {
    if (!isHomePath()) return false;
    const section = timelineSection();
    return (
      !!section &&
      readTimelineIds(section).length > 0 &&
      isListTopRendered(section)
    );
  }

  function isPhotoOriginPostStillShown(id: string): boolean {
    const post = pendingPhotoReturnPost;
    return (
      post !== null && post.isConnected && extractArticleStatusId(post) === id
    );
  }

  async function restoreAfterPhoto(): Promise<void> {
    const id = pendingPhotoReturnId;
    if (id === null || isAnySearching()) return;
    // 新しい X の写真ビューアはタイムラインの上に重なるダイアログで、裏のタイムラインは残ったまま
    // （位置は失われていない）。元の投稿がそのまま残っているなら、動かさない
    if (isPhotoOriginPostStillShown(id)) {
      pendingPhotoReturnId = null;
      pendingPhotoReturnPost = null;
      return;
    }

    photoRestoring = true;
    searchStartedAt = Date.now();
    const isInterrupted = (): boolean =>
      hasUserInputSinceSearch() || !isHomePath();
    try {
      const ready = await waitForTimelineReady({
        isReady: isTimelineReady,
        shouldAbort: isInterrupted,
        wait: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
      if (ready !== "ready") return;
      const result = await searchReturnTarget(
        [id],
        buildSearchDeps(isInterrupted),
      );
      if (result.kind === "notFound") {
        showToast(tr("lastRead.notFound"));
      }
    } catch (e) {
      console.error("[return_to_last_read]", e);
    } finally {
      pendingPhotoReturnId = null;
      pendingPhotoReturnPost = null;
      photoRestoring = false;
    }
  }

  function startPhotoRestore(): void {
    restoreAfterPhoto().catch((e) => {
      console.error("[return_to_last_read]", e);
    });
  }

  function handlePhotoLinkClick(event: MouseEvent): void {
    if (!isPhotoRestoreEnabled() || !isHomePath()) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    // ぼかし切替ボタンは写真リンクの内側にあるが、押しても写真は開かない
    if (target.closest("[data-mcx-blur-toggle]")) return;
    const link = target.closest("a");
    if (!link || link.origin !== location.origin) return;
    if (!isPhotoPath(link.pathname)) return;
    const article = (window.__mcxXDom as McxXDom).postOf(link);
    if (!article) return;
    const id = extractArticleStatusId(article);
    if (id !== null) {
      pendingPhotoReturnId = id;
      pendingPhotoReturnPost = article;
    }
  }

  function observeNavigation(): void {
    let previousPath = location.pathname;

    const onNavigated = (): void => {
      const returnedFromPhoto = isPhotoPath(previousPath) && isHomePath();
      previousPath = location.pathname;
      if (returnedFromPhoto && isPhotoRestoreEnabled()) startPhotoRestore();
    };

    window.addEventListener("popstate", onNavigated);

    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;
    history.pushState = function (...args) {
      originalPushState.apply(history, args);
      onNavigated();
    };
    history.replaceState = function (...args) {
      originalReplaceState.apply(history, args);
      previousPath = location.pathname;
    };
  }

  // --- 更新の記録 / triggerReload のラップ ---

  function recordReload(): void {
    if (!enabled || !isHomePath() || isAnySearching()) return;
    const tabName = syncSelectedTab();
    dispatch({ type: "reload", snapshot: topSnapshot, tabName });
    render();
  }

  window.__multiColumnX =
    window.__multiColumnX || ({} as Window["__multiColumnX"]);

  const originalTriggerReload = window.__multiColumnX.triggerReload;
  if (originalTriggerReload) {
    window.__multiColumnX.triggerReload = function (
      scrollToTop?: boolean,
    ): void {
      recordReload();
      originalTriggerReload(scrollToTop);
    };
  }

  // --- セットアップ ---

  function setup(): void {
    subscribeDomChanges(() => onDomOrScroll("dom"));
    const captureOptions = { capture: true } as const;
    const passiveCaptureOptions = { capture: true, passive: true } as const;
    // 登録順は挙動に影響しうるため、この表の順を保つ。click の 2 つは passive の指定が異なる。
    const listeners: ReadonlyArray<
      readonly [
        string,
        EventListenerOrEventListenerObject,
        AddEventListenerOptions,
      ]
    > = [
      ["scroll", () => onDomOrScroll("scroll"), passiveCaptureOptions],
      ["wheel", handleUserInput, passiveCaptureOptions],
      ["touchstart", handleUserInput, passiveCaptureOptions],
      ["touchmove", handleUserInput, passiveCaptureOptions],
      ["mousedown", handleUserInput, passiveCaptureOptions],
      ["keydown", handleKeydown as EventListener, passiveCaptureOptions],
      ["click", handlePhotoLinkClick as EventListener, captureOptions],
      ["click", handleRefreshClick as EventListener, passiveCaptureOptions],
      ["touchstart", handlePullStart as EventListener, passiveCaptureOptions],
      ["touchend", handlePullEnd as EventListener, passiveCaptureOptions],
    ];
    for (const [type, handler, options] of listeners) {
      window.addEventListener(type, handler, options);
    }
    observeNavigation();
    onDomOrScroll("dom");
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
