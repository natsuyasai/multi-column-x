import { hasAdTrackingHref, isAdLabelText } from "./hide_ad_matcher";

(function () {
  const config = window.__multiColumnXConfig;
  if (!config?.hideAdEnabled) return;

  // 新: div[role=article]、旧: article[role=article]。どちらも [role="article"] に一致する
  const TWEET_CONTAINER_SELECTOR = '[role="article"]';
  // main の role は新しい画面では無い。main[role=main] も main に一致する
  const TIMELINE_SELECTOR = "main";
  const AD_HIDDEN_ATTR = "data-mcx-ad-hidden";

  function xdom(): McxXDom {
    return window.__mcxXDom as McxXDom;
  }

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

  // 新: 仮想リストの li は取り除かず display:none にする（X の再描画との不整合を避ける。
  // X は隠した li の高さを測り直して後続を詰めないため、空白が残る点は旧 DOM の remove と同じ）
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
    hideElement(cell);
  }

  function isAlreadyHidden(el: HTMLElement): boolean {
    if (el.style.display === "none") return true;
    return xdom().cellOf(el)?.style.display === "none";
  }

  function checkAndHideAd(tweetElement: Element): void {
    const el = tweetElement as HTMLElement;
    if (isAlreadyHidden(el)) return;

    if (xdom().isPromoted(el)) {
      removeAdCell(el);
      return;
    }

    for (const node of el.querySelectorAll<HTMLElement>("span, a")) {
      if (isAdLabelText(node.textContent ?? "") && node.offsetParent !== null) {
        removeAdCell(el);
        return;
      }
    }

    const hrefs = Array.from(el.querySelectorAll("a[href]")).map(
      (a) => a.getAttribute("href") ?? "",
    );
    if (hasAdTrackingHref(hrefs)) {
      removeAdCell(el);
    }
  }

  function handleMutations(mutations: MutationRecord[]): void {
    for (const mutation of mutations) {
      if (mutation.type !== "childList" || mutation.addedNodes.length === 0)
        continue;
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node as Element;
        if (el.matches?.(TWEET_CONTAINER_SELECTOR)) {
          checkAndHideAd(el);
        } else {
          el.querySelectorAll(TWEET_CONTAINER_SELECTOR).forEach(checkAndHideAd);
        }
      });
    }
  }

  function startObserver(): void {
    const target = document.querySelector(TIMELINE_SELECTOR);
    if (!target) {
      setTimeout(startObserver, 500);
      return;
    }
    document.querySelectorAll(TWEET_CONTAINER_SELECTOR).forEach(checkAndHideAd);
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
