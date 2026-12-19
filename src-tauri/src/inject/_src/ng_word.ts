import { shouldHideTweetText } from "./ng_word_matcher";
import { shouldHideByRepostUser } from "./repost_hide_matcher";

(function () {
  // 新: div[role=article]、旧: article[role=article]。どちらも [role="article"] に一致する
  const TWEET_SELECTOR = '[role="article"]';
  // main の role は新しい画面では無い。main[role=main] も main に一致する
  const TIMELINE_SELECTOR = "main";
  const NG_HIDDEN_ATTR = "data-mcx-ng-hidden";
  const AD_HIDDEN_ATTR = "data-mcx-ad-hidden";

  function xdom(): McxXDom {
    return window.__mcxXDom as McxXDom;
  }

  // WebView 起動後に設定が変わった場合も反映されるよう毎回動的に参照する
  // 大小文字の無視は matchesNgWord 側で行うため、ここでは lowerCase 化しない
  // (正規表現パターンの大文字が失われてしまうため)
  function getNgWords(): string[] {
    const config = window.__multiColumnXConfig;
    return [...(config?.ngWords ?? []), ...(config?.globalNgWords ?? [])];
  }

  function containsNgWord(el: HTMLElement): boolean {
    const config = window.__multiColumnXConfig;
    const ngWords = getNgWords();
    const whitelistEnabled = config?.whitelistEnabled ?? false;
    const whitelistWords = config?.whitelistWords ?? [];
    const text = el.textContent ?? "";
    return shouldHideTweetText(text, ngWords, whitelistEnabled, whitelistWords);
  }

  // 隠す単位。旧: 仮想リストのセル（cellInnerDiv）ごと取り除く（取り除いたものは戻せない）。
  // 新: li は取り除かず高さ 1px に畳む（display:none だと X が高さを測り直さず空白が残る）。
  // 戻せるよう印を付ける
  function hideTweet(el: HTMLElement): void {
    const cell = xdom().cellOf(el);
    if (cell?.dataset.testid === "cellInnerDiv") {
      if (cell.style.transform !== "" && cell.style.position === "absolute") {
        cell.remove();
        return;
      }
    } else if (cell) {
      xdom().collapseCell(cell, "ng");
      return;
    }
    el.setAttribute(NG_HIDDEN_ATTR, "");
    el.style.setProperty("display", "none", "important");
  }

  // 設定を変えて再チェックしたとき、このスクリプトが隠したものだけを元へ戻す。
  // 新 DOM のセルは expandCell（広告の印が残っていれば畳んだまま）、それ以外は display を外す
  function showTweet(el: HTMLElement): void {
    const cell = xdom().cellOf(el);
    if (cell?.hasAttribute(NG_HIDDEN_ATTR)) xdom().expandCell(cell, "ng");
    if (!el.hasAttribute(NG_HIDDEN_ATTR)) return;
    el.removeAttribute(NG_HIDDEN_ATTR);
    if (!el.hasAttribute(AD_HIDDEN_ATTR)) el.style.removeProperty("display");
  }

  function getRepostHiddenUserIds(): string[] {
    const config = window.__multiColumnXConfig;
    return [
      ...(config?.repostHiddenUserIds ?? []),
      ...(config?.globalRepostHiddenUserIds ?? []),
    ];
  }

  function isRepostedByHiddenUser(el: HTMLElement): boolean {
    const ids = getRepostHiddenUserIds();
    if (ids.length === 0) return false; // 設定なし時のオーバーヘッドをゼロにする
    return shouldHideByRepostUser(xdom().socialContextHrefs(el), ids);
  }

  function checkTweet(tweetEl: Element): void {
    const el = tweetEl as HTMLElement;
    if (containsNgWord(el) || isRepostedByHiddenUser(el)) hideTweet(el);
    else showTweet(el);
  }

  function handleMutations(mutations: MutationRecord[]): void {
    for (const mutation of mutations) {
      if (mutation.type !== "childList" || mutation.addedNodes.length === 0)
        continue;
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node as Element;
        if (el.matches?.(TWEET_SELECTOR)) {
          checkTweet(el);
        } else {
          el.querySelectorAll(TWEET_SELECTOR).forEach(checkTweet);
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
    document.querySelectorAll(TWEET_SELECTOR).forEach(checkTweet);
    new MutationObserver(handleMutations).observe(target, {
      childList: true,
      subtree: true,
    });
  }

  // eval 経由で既存ツイートを再チェックできるよう公開する
  window.__multiColumnX = window.__multiColumnX || ({} as MultiColumnXAPI);
  window.__multiColumnX.recheckNgWords = function () {
    document.querySelectorAll(TWEET_SELECTOR).forEach(checkTweet);
  };

  if (document.body) {
    setTimeout(startObserver, 1000);
  } else {
    document.addEventListener("DOMContentLoaded", () =>
      setTimeout(startObserver, 1000),
    );
  }
})();
