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
    xdom().collapseCell(cell, "ad");
  }

  // 隠し済みか。新 DOM のセルは印の属性で判定する（畳んだ li には矩形が残るので rect では判定できない）。
  // 印があるのに高さの指定が欠けていたら（li の使い回しなど）付け直す
  function isAlreadyHidden(el: HTMLElement): boolean {
    if (el.style.display === "none") return true;
    const cell = xdom().cellOf(el);
    if (!cell) return false;
    if (cell.style.display === "none") return true;
    if (!xdom().isCellHidden(cell)) return false;
    if (cell.hasAttribute(AD_HIDDEN_ATTR)) xdom().collapseCell(cell, "ad");
    return true;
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
