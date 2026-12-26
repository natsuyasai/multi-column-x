import { hasAdTrackingHref, isAdLabelText } from "./hide_ad_matcher";

(function () {
  const config = window.__multiColumnXConfig;
  if (!config?.hideAdEnabled) return;

  // main の role は新しい画面では無い。main[role=main] も main に一致する
  const TIMELINE_SELECTOR = "main";
  const AD_HIDDEN_ATTR = "data-mcx-ad-hidden";

  function xdom(): McxXDom {
    return window.__mcxXDom as McxXDom;
  }

  // 広告として畳んだことのある新 DOM のセル。描き直しの途中で広告の手がかりが一時的に消えて
  // 展開しても、戻ったときに畳み直せるよう、展開した後も覚えておく
  const adCells = new WeakSet<HTMLElement>();

  function hideElement(el: HTMLElement): void {
    el.setAttribute(AD_HIDDEN_ATTR, "");
    el.style.setProperty("display", "none", "important");
  }

  // 旧: 仮想リストのセル（cellInnerDiv）ごと取り除く
  function isLegacyAbsoluteCell(cell: HTMLElement): boolean {
    return (
      cell.dataset.testid === "cellInnerDiv" &&
      cell.style.transform !== "" &&
      cell.style.position === "absolute"
    );
  }

  // 新: 仮想リストの li は取り除かず、高さ 1px に畳む（display:none だと X が高さを測り直さず空白が残る。
  // 畳むと X が測り直して後続を詰める）。旧 DOM の remove とセル以外の display:none は従来どおり
  function removeAdCell(el: HTMLElement): void {
    const cell = xdom().cellOf(el);
    if (!cell) {
      hideElement(el);
      return;
    }
    if (cell.dataset.testid === "cellInnerDiv") {
      if (isLegacyAbsoluteCell(cell)) cell.remove();
      else hideElement(el);
      return;
    }
    adCells.add(cell);
    xdom().collapseCell(cell, "ad");
  }

  // 隠し済みか。新 DOM のセルは印の属性で判定する（畳んだ li には矩形が残るので rect では判定できない）
  function isAlreadyHidden(el: HTMLElement): boolean {
    if (el.style.display === "none") return true;
    const cell = xdom().cellOf(el);
    if (!cell) return false;
    return cell.style.display === "none" || xdom().isCellHidden(cell);
  }

  function isAd(el: HTMLElement): boolean {
    if (xdom().isPromoted(el)) return true;

    for (const node of el.querySelectorAll<HTMLElement>("span, a")) {
      if (isAdLabelText(node.textContent ?? "") && node.offsetParent !== null) {
        return true;
      }
    }

    const hrefs = Array.from(el.querySelectorAll("a[href]")).map(
      (a) => a.getAttribute("href") ?? "",
    );
    return hasAdTrackingHref(hrefs);
  }

  function checkAndHideAd(el: HTMLElement): void {
    if (!isAlreadyHidden(el) && isAd(el)) removeAdCell(el);
  }

  // 広告として畳んだセルは、中身が変わったら判定し直す（li が別の投稿に使い回されると、
  // 通常の投稿が畳まれたままになるため）。広告なら、欠けた高さの指定もここで付け直る
  function recheckAdCell(cell: HTMLElement): void {
    if (xdom().screenedPostsIn(cell).some(isAd)) {
      xdom().collapseCell(cell, "ad");
    } else {
      xdom().expandCell(cell, "ad");
    }
  }

  function adCellOf(node: Node): HTMLElement | null {
    const cell = node instanceof Element ? xdom().cellOf(node) : null;
    return cell && adCells.has(cell) ? cell : null;
  }

  function handleMutations(mutations: MutationRecord[]): void {
    const changed = new Set(
      mutations
        .flatMap(({ target, addedNodes }) => [target, ...addedNodes])
        .map(adCellOf),
    );
    changed.forEach((cell) => {
      if (cell) recheckAdCell(cell);
    });

    for (const mutation of mutations) {
      if (mutation.type !== "childList" || mutation.addedNodes.length === 0)
        continue;
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        // 新: div[role=article]・詳細と通知の role の無い article、旧: article[role=article]
        xdom()
          .screenedPostsIn(node as Element)
          .forEach(checkAndHideAd);
      });
    }
  }

  function startObserver(): void {
    const target = document.querySelector(TIMELINE_SELECTOR);
    if (!target) {
      setTimeout(startObserver, 500);
      return;
    }
    xdom().screenedPostsIn(document).forEach(checkAndHideAd);
    new MutationObserver(handleMutations).observe(target, {
      childList: true,
      subtree: true,
    });
  }

  if (document.body) {
    setTimeout(startObserver, 1000);
  } else {
    document.addEventListener("DOMContentLoaded", () =>
      setTimeout(startObserver, 1000),
    );
  }
})();
