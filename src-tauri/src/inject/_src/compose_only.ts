// compose_only.ts
//
// 投稿カラム（page_type == "compose"）は /home を表示する。この inject は /home 上で
// 「インライン投稿フォーム」以外をスポットライトCSSで隠し、投稿専用の見た目にする。
// インライン投稿はページ遷移を起こさないため、URL遷移ロックや beforeunload の
// 確認ダイアログが発生しない。
//
// 投稿フォームの特定（locale 非依存）:
//   ホームタイムラインのコンテナ = 直接の子の一方が投稿フォーム（表示されている textarea を含む）、
//   別の子がタイムライン（セルを含む）である要素。その投稿フォーム側の子を "keep" ノードとする。
//   textarea は旧 DOM が tweetTextarea_0、新 DOM が main 内の form と投稿画面の dialog 内の form。
//   幅が狭いと新 DOM ではインライン投稿の form が DOM に残ったまま非表示になるため、
//   「表示されている（getClientRects が空でない）」ものだけを対象にする。
// スポットライト:
//   keep ノードから <body> までの各階層で、経路外の兄弟を非表示化する。
//   これによりサイドバー・ヘッダー・タイムライン・右カラム等が自然に隠れる。
// 例外（whitelist）:
//   投稿完了トーストを含む枝は隠さない（投稿成功フィードバックを残す）。旧 DOM は [data-testid="toast"]、
//   新 DOM は未観測のため main を含む枝の外にある [role=alert] / [role=status] を候補にする
//   （タイムラインの section の中の新着ピルなど、main の中の role=status は保護しない）。
// 狭幅フォールバック（モバイル）:
//   モバイル狭幅レイアウトでは /home にインライン投稿フォームが存在しない。
//   その場合はコンポーズFAB（FAB_SELECTOR）を自動タップし、/compose/post への
//   フルページ遷移（モーダルではない）でフォームを表示させる。/compose/post にも
//   同じ tweetTextarea_0 があるため、同じスポットライトロジックがそのまま適用される。
//   投稿完了等で textarea が消えたときも、再適用時に同じ条件でFABを再タップし
//   常に投稿画面へ戻す（詳細は tryNavigateToComposePost 関数のコメント参照）。
(function () {
  const HIDDEN_ATTR = "data-mcx-compose-hidden";
  const STYLE_ID = "mcx-compose-only";
  // 旧: tweetTextarea_0。新: 投稿画面の dialog 内、main 内の form の textarea（この順に表示されているものを探す）
  const TEXTAREA_SELECTORS = [
    '[data-testid="tweetTextarea_0"]',
    '[role="dialog"] form textarea',
    "main form textarea",
  ];
  const LEGACY_TIMELINE_CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
  const TOAST_SELECTOR = '[data-testid="toast"]';
  // 新 DOM の投稿完了通知の候補（未観測）
  const NEW_TOAST_SELECTOR = '[role="alert"], [role="status"]';
  const FAB_SELECTOR = '[data-testid="FloatingActionButtons_Tweet_Button"]';
  const COMPOSE_POST_PATH = "/compose/post";
  // MutationObserver の再適用スロットル（X の連続DOM変異での過剰再適用を抑制）。
  const THROTTLE_MS = 250;
  // 非描画要素。X は <script> 等を高頻度で付け外しするため、これらを非表示対象に
  // 含めると差分が毎回発生して属性の付け外しが延々と繰り返される。描画もされないので
  // そもそも隠す必要がなく、対象から除外する。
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

  window.__multiColumnX = window.__multiColumnX || ({} as MultiColumnXAPI);

  // 非表示用スタイルは一度だけ生成する。
  // 重要: textContent を再代入すると <style> 配下の childList が変化し、
  // subtree を監視している MutationObserver を自己再発火させて無限ループになる。
  // そのため既に存在する場合は一切触らない。
  function ensureStyle(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `[${HIDDEN_ATTR}]{display:none !important;}`;
    (document.head || document.documentElement).appendChild(style);
  }

  // 表示されている要素か。祖先の display:none も反映される。表示判定はここに 1 つだけ持つ
  // （jsdom のテストでは getClientRects をスタブにして切り替える）。
  function isShown(el: Element): boolean {
    return el.getClientRects().length > 0;
  }

  // 表示されている投稿欄の textarea（無ければ null）。
  function findTextarea(): Element | null {
    for (const selector of TEXTAREA_SELECTORS) {
      const shown = Array.from(document.querySelectorAll(selector)).find(
        isShown,
      );
      if (shown) return shown;
    }
    return null;
  }

  // タイムラインのセルを含むか（新: section ul > li[data-index]、旧: cellInnerDiv）。
  function hasTimelineCell(el: Element): boolean {
    return window.__mcxXDom
      ? window.__mcxXDom.cellsIn(el).length > 0
      : el.querySelector(LEGACY_TIMELINE_CELL_SELECTOR) !== null;
  }

  // 投稿フォーム領域（keep ノード）を特定する。見つからなければ null。
  function findKeepNode(textarea: Element): Element | null {
    let node: Element = textarea;
    while (node.parentElement && node !== document.body) {
      const parent = node.parentElement;
      const kids = Array.from(parent.children);
      const composerKid = kids.find((k) => k.contains(textarea));
      const timelineKid = kids.find(hasTimelineCell);
      if (composerKid && timelineKid && composerKid !== timelineKid) {
        return composerKid;
      }
      node = parent;
    }
    return null;
  }

  // 新 DOM のトースト候補を含む枝か。main の中（タイムラインの section の新着ピルなど）と
  // main を含む枝は対象外で、main の外の枝だけを保護する。
  function hasNewToast(el: Element): boolean {
    if (el.closest("main") || el.querySelector("main")) return false;
    return (
      el.matches(NEW_TOAST_SELECTOR) || !!el.querySelector(NEW_TOAST_SELECTOR)
    );
  }

  // トースト（投稿完了通知）を含む枝は隠さない。
  function isProtected(el: Element): boolean {
    return (
      el.matches(TOAST_SELECTOR) ||
      !!el.querySelector(TOAST_SELECTOR) ||
      hasNewToast(el)
    );
  }

  // 非表示にすべき兄弟要素の集合を算出する（keep パス上の各階層の、経路外・
  // 非描画でない・非トースト兄弟）。
  function computeHiddenSet(keep: Element): Set<Element> {
    const shouldHide = new Set<Element>();
    let node: Element = keep;
    while (node.parentElement && node !== document.body) {
      const parent = node.parentElement;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue;
        if (NON_RENDERING_TAGS.has(sibling.tagName)) continue;
        if (isProtected(sibling)) continue;
        shouldHide.add(sibling);
      }
      node = parent;
    }
    return shouldHide;
  }

  const observer = new MutationObserver(() => schedule());

  function observeDom(): void {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  // インライン投稿フォームがない狭幅レイアウトでは、コンポーズFABをタップして
  // `/compose/post` のフルページ投稿画面に遷移する（FABタップは通常のSPAルート
  // 遷移でモーダルではなく、遷移先にも同じ tweetTextarea_0 が存在する）。
  // 投稿完了等で離脱して textarea が消えた場合も、次回の再適用でこの関数が
  // 再度呼ばれ、同じ条件でFABを再タップして `/compose/post` に戻る
  // （＝常に投稿画面を維持する）。既に `/compose/post` にいる間は、画面構築待ちの
  // 状態で再タップしてしまわないよう何もしない。
  function tryNavigateToComposePost(): void {
    if (location.pathname === COMPOSE_POST_PATH) return;
    findFab()?.click();
  }

  // 旧: FloatingActionButtons_Tweet_Button。新: 下部の枝（main を含む兄弟より後ろ）の FAB（button）。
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

  // スポットライトを（再）適用する。テストからも呼べるよう公開する。
  function applyComposeOnly(): void {
    const textarea = findTextarea();
    if (!textarea) {
      tryNavigateToComposePost();
      return;
    }
    const keep = findKeepNode(textarea);
    // 投稿フォーム領域を特定できないとき（タイムライン読込中で cellInnerDiv が
    // 一時的に無い等）は前回の適用状態を保持する（ここでクリアすると点滅するため）。
    if (!keep) return;
    ensureStyle();
    const shouldHide = computeHiddenSet(keep);
    // 差分だけ反映する。既に正しい状態なら DOM を一切変更しない。これにより、
    // X が背面を再描画し続けても不要な属性の付け外し（churn）や再適用ループを防ぐ。
    // 属性変更で MutationObserver を再発火させないよう、変更中は監視を止める。
    observer.disconnect();
    try {
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach((el) => {
        if (!shouldHide.has(el)) el.removeAttribute(HIDDEN_ATTR);
      });
      shouldHide.forEach((el) => {
        if (!el.hasAttribute(HIDDEN_ATTR)) el.setAttribute(HIDDEN_ATTR, "");
      });
    } finally {
      observeDom();
    }
  }

  window.__multiColumnX.applyComposeOnly = applyComposeOnly;

  // React 再描画・SPA 更新に追従して再適用する。leading + trailing のスロットルで、
  // X の連続DOM変異でも最大 1 回 / THROTTLE_MS に抑える。
  let lastApply = 0;
  let trailingTimer: ReturnType<typeof setTimeout> | null = null;
  function schedule(): void {
    const elapsed = Date.now() - lastApply;
    if (elapsed >= THROTTLE_MS) {
      lastApply = Date.now();
      applyComposeOnly();
    } else if (trailingTimer === null) {
      trailingTimer = setTimeout(() => {
        trailingTimer = null;
        lastApply = Date.now();
        applyComposeOnly();
      }, THROTTLE_MS - elapsed);
    }
  }

  function start(): void {
    applyComposeOnly();
    observeDom();
  }

  if (document.body) {
    start();
  } else {
    document.addEventListener("DOMContentLoaded", start);
  }
})();
