// compose_spotlight.ts
/// <reference path="./types.d.ts" />
//
// PC の投稿カラムと投稿ウィンドウで、投稿欄以外を隠すスポットライト。
// 投稿欄から <body> までの各階層で経路外の兄弟を隠すが、X の通知と付属の画面
// （body 直下のポータル、旧 DOM の #layers）は後から開くので入れ物ごと残す。
// 投稿欄や付属の画面の特定は compose_dom.ts のハブを使う。
// 投稿ウィンドウでは、読み込み中の覆いと投稿欄へのフォーカスも受け持つ。
(function () {
  if (!window.__mcxComposeMode) return;

  const HIDDEN_ATTR = "data-mcx-compose-hidden";
  const STYLE_ID = "mcx-compose-spotlight";
  const FAB_SELECTOR = '[data-testid="FloatingActionButtons_Tweet_Button"]';
  const COMPOSE_POST_PATH = "/compose/post";
  const LOADING_ATTR = "data-mcx-compose-loading";
  const LOADING_TIMEOUT_MS = 10000;
  const THROTTLE_MS = 250;
  // X は <script> 等を高頻度で付け外しするため、対象にすると属性の付け外しが続く
  const NON_RENDERING_TAGS = new Set([
    "SCRIPT",
    "NOSCRIPT",
    "STYLE",
    "LINK",
    "META",
    "TEMPLATE",
    "HEAD",
    "TITLE",
    "BASE",
  ]);
  const LEGACY_SUBMIT_SELECTOR =
    '[data-testid="tweetButtonInline"], [data-testid="tweetButton"]';
  // 投稿欄の領域に含めないもの（タイムライン・タブ・メニュー・サイドバー）
  const OUTSIDE_COMPOSER_SELECTOR =
    'section, [role="tablist"], nav, aside, [data-testid="cellInnerDiv"]';
  // タイムラインの枝。新 DOM の通知の section[aria-live] は含めない
  const TIMELINE_SELECTOR =
    'section:not([aria-live]), [role="tablist"], [data-testid="cellInnerDiv"]';
  // このアプリの inject が body 直下に足す要素。下部バー（#tv-popup-toolbar）は残す
  const APP_ELEMENT_IDS = new Set([
    "multi-column-x-header-customizer-root",
    "mcx-return-to-last-read-container",
    "mcx-return-to-last-read-toast",
  ]);
  const DRAWER_SELECTOR =
    '#layers [data-testid="DMDrawer"], #layers [data-testid="GrokDrawer"]';

  window.__multiColumnX = window.__multiColumnX || ({} as MultiColumnXAPI);

  // textContent を再代入すると MutationObserver を自己再発火させるため、一度だけ作る
  function ensureStyle(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    // 覆いを display:none にすると、投稿欄が表示中と判定できなくなる
    style.textContent = [
      `[${HIDDEN_ATTR}]{display:none !important;}`,
      `html[${LOADING_ATTR}] body > *:not(#tv-popup-toolbar){visibility:hidden !important;}`,
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  function matchesOrContains(el: Element, selector: string): boolean {
    return el.matches(selector) || el.querySelector(selector) !== null;
  }

  function hasTimelineCell(el: Element): boolean {
    return (window.__mcxXDom?.cellsIn(el).length ?? 0) > 0;
  }

  // タイムラインのセルを持つ兄弟がある階層の、投稿欄側の子
  function findKeepBesideTimeline(textarea: Element): Element | null {
    let node: Element = textarea;
    while (node.parentElement && node !== document.body) {
      const kids = Array.from(node.parentElement.children);
      if (kids.some((kid) => kid !== node && hasTimelineCell(kid))) return node;
      node = node.parentElement;
    }
    return null;
  }

  // 投稿欄と投稿ボタンの両方を含む最小の範囲。旧 DOM の投稿欄の操作列は <nav> なので、
  // この内側は OUTSIDE_COMPOSER_SELECTOR の判定に使わない
  function composerCore(textarea: Element): Element {
    let node: Element | null = textarea;
    while (node && node.tagName !== "MAIN") {
      if (node.tagName === "FORM" || node.querySelector(LEGACY_SUBMIT_SELECTOR))
        return node;
      node = node.parentElement;
    }
    return textarea;
  }

  // タイムラインのセルが無いとき（投稿 0 件・読み込み失敗）の投稿欄の領域
  function findKeepWithoutTimeline(textarea: Element): Element {
    let node = composerCore(textarea);
    while (node.parentElement && node.parentElement.tagName !== "MAIN") {
      const parent: Element = node.parentElement;
      const reachesOutside =
        parent.matches(OUTSIDE_COMPOSER_SELECTOR) ||
        Array.from(parent.children).some(
          (kid) =>
            kid !== node && matchesOrContains(kid, OUTSIDE_COMPOSER_SELECTOR),
        );
      if (reachesOutside) break;
      node = parent;
    }
    return node;
  }

  // 残す要素。投稿欄がどこにも無ければ null
  function findKeep(): Element | null {
    const hub = window.__mcxComposeDom;
    if (!hub) return null;
    const inline = hub.inlineTextarea();
    if (!inline) return hub.dialogComposer();
    return findKeepBesideTimeline(inline) ?? findKeepWithoutTimeline(inline);
  }

  // DM・チャット・Grok のドック（新 DOM）。ポータルと取り違えないよう、開閉ボタンと
  // region の組を持ち、ダイアログや候補を持たないものに限る
  function isDock(el: Element): boolean {
    return (
      el.querySelector('button[aria-expanded] + [role="region"]') !== null &&
      !matchesOrContains(el, '[role="dialog"], [role="listbox"]')
    );
  }

  // body 直下の兄弟は、中身が後から入るポータルの入れ物を含むため原則として残す
  function shouldHideBodyChild(el: Element): boolean {
    return (
      APP_ELEMENT_IDS.has(el.id) || matchesOrContains(el, "main") || isDock(el)
    );
  }

  function isNotice(el: Element): boolean {
    if (matchesOrContains(el, '[data-testid="toast"]')) return true;
    // タイムラインの読み込み失敗の表示（role=alert）は通知ではないので隠す
    return (
      matchesOrContains(el, '[role="alert"]') &&
      !matchesOrContains(el, TIMELINE_SELECTOR)
    );
  }

  function shouldHideSibling(el: Element, parent: Element): boolean {
    if (NON_RENDERING_TAGS.has(el.tagName)) return false;
    if (parent === document.body) return shouldHideBodyChild(el);
    return el.id !== "layers" && !isNotice(el);
  }

  function computeHiddenSet(keep: Element): Set<Element> {
    // 旧 DOM の DM・Grok の引き出しは、残す #layers の中にあるため個別に隠す
    const hidden = new Set<Element>(document.querySelectorAll(DRAWER_SELECTOR));
    let node: Element = keep;
    while (node.parentElement && node !== document.body) {
      const parent: Element = node.parentElement;
      // #layers の中の別の層（確認ダイアログや通知）は隠さない
      if (!parent.closest("#layers")) {
        for (const sibling of Array.from(parent.children)) {
          if (sibling !== node && shouldHideSibling(sibling, parent))
            hidden.add(sibling);
        }
      }
      node = parent;
    }
    return hidden;
  }

  const observer = new MutationObserver(() => onDomChange());

  function observeDom(): void {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  // 差分だけ反映し、監視を止めて自己再発火を防ぐ
  function applyHidden(hidden: Set<Element>): void {
    observer.disconnect();
    try {
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach((el) => {
        if (!hidden.has(el)) el.removeAttribute(HIDDEN_ATTR);
      });
      hidden.forEach((el) => {
        if (!el.hasAttribute(HIDDEN_ATTR)) el.setAttribute(HIDDEN_ATTR, "");
      });
    } finally {
      observeDom();
    }
  }

  // 狭い幅ではインライン投稿欄が無いため、FAB を押して投稿画面へ移る
  function navigateToComposePost(): void {
    if (location.pathname === COMPOSE_POST_PATH) return;
    findFab()?.click();
  }

  function findFab(): HTMLElement | null {
    const legacy = document.querySelector<HTMLElement>(FAB_SELECTOR);
    if (legacy) return legacy;
    const hub = window.__mcxXDom;
    if (!hub) return null;
    for (const branch of hub.navBranches()) {
      if (!hub.isBottomNavBranch(branch)) continue;
      const fab = hub.fabIn(branch);
      if (fab) return fab;
    }
    return null;
  }

  // ダイアログだけを残した後に閉じられると、裏の投稿欄は自分が隠したままになる
  function hidesComposer(): boolean {
    return (
      document.querySelector(
        `[${HIDDEN_ATTR}] textarea, [${HIDDEN_ATTR}] [data-testid="tweetTextarea_0"]`,
      ) !== null
    );
  }

  function isComposerPage(): boolean {
    return window.__mcxComposeDom?.isComposerPage() === true;
  }

  function uncover(): void {
    document.documentElement.removeAttribute(LOADING_ATTR);
  }

  // 読み込み中にホーム画面の全体が一瞬見えないようにする
  function coverWhileLoading(): void {
    if (!isComposerPage()) return;
    ensureStyle();
    document.documentElement.setAttribute(LOADING_ATTR, "");
    // 投稿欄が見つからないまま覆い続けると、X の画面を操作できない
    setTimeout(uncover, LOADING_TIMEOUT_MS);
  }

  // 絵文字の検索欄など、利用者が操作中の場所からはフォーカスを奪わない
  function focusComposer(): void {
    const hub = window.__mcxComposeDom;
    if (!hub || !isComposerPage() || hub.hasOpenLayer()) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    hub.inlineTextarea()?.focus();
  }

  let composerShown = false;
  function showComposer(): void {
    uncover();
    if (composerShown) return;
    composerShown = true;
    focusComposer();
  }

  function showWholePage(): void {
    uncover();
    applyHidden(new Set());
  }

  function applyComposeSpotlight(): void {
    const isWindow = window.__mcxComposeMode === "window";
    if (isWindow && !isComposerPage()) {
      showWholePage();
      return;
    }
    const keep = findKeep();
    // 投稿欄が一時的に無いときは、点滅させないよう前回の状態を保つ
    if (!keep) {
      if (!isWindow) {
        navigateToComposePost();
      } else if (hidesComposer()) {
        applyHidden(new Set());
        applyComposeSpotlight();
      } else if (window.__mcxComposeDom?.isAttachedPage()) {
        // GIF の検索や予約の日時には投稿欄が無い。隠したままだと操作できない
        showWholePage();
      }
      return;
    }
    ensureStyle();
    applyHidden(computeHiddenSet(keep));
    if (isWindow) showComposer();
  }

  window.__multiColumnX.applyComposeSpotlight = applyComposeSpotlight;

  let lastApply = 0;
  let trailingTimer: ReturnType<typeof setTimeout> | null = null;
  function schedule(): void {
    const elapsed = Date.now() - lastApply;
    if (elapsed >= THROTTLE_MS) {
      lastApply = Date.now();
      applyComposeSpotlight();
    } else if (trailingTimer === null) {
      trailingTimer = setTimeout(() => {
        trailingTimer = null;
        lastApply = Date.now();
        applyComposeSpotlight();
      }, THROTTLE_MS - elapsed);
    }
  }

  // 投稿ウィンドウでは、X が作り直して印が失われた要素を描画の前に隠し直す。
  // 隠れている間は rAF が止まり、予約は表示したときに走る
  let frameRequested = false;
  function scheduleBeforePaint(): void {
    if (frameRequested) return;
    frameRequested = true;
    requestAnimationFrame(() => {
      frameRequested = false;
      applyComposeSpotlight();
    });
  }

  // 投稿カラムは X の描画が続く中で常時動くため、間隔を空ける
  function onDomChange(): void {
    if (window.__mcxComposeMode === "window") scheduleBeforePaint();
    else schedule();
  }

  function start(): void {
    applyComposeSpotlight();
    observeDom();
  }

  // document-start では <html> がまだ無いことがある
  function whenRootExists(callback: () => void): void {
    if (document.documentElement) {
      callback();
      return;
    }
    const waiter = new MutationObserver(() => {
      if (!document.documentElement) return;
      waiter.disconnect();
      callback();
    });
    waiter.observe(document, { childList: true });
  }

  if (window.__mcxComposeMode === "window") {
    whenRootExists(coverWhileLoading);
    window.addEventListener("focus", focusComposer);
  }

  if (document.body) {
    start();
  } else {
    document.addEventListener("DOMContentLoaded", start);
  }
})();
