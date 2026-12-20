import { useEffect, useState, useCallback, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { NavLink } from "./headerCustomizerTypes";
import {
  NAV_VISIBLE_KEY,
  TWEET_INPUT_HIDE_STYLE_ID,
  HEADER_HIDE_STYLE_ID,
  HIDE_HEADER_ATTR,
  HIDE_TWEET_INPUT_ATTR,
  BOTTOM_BAR_NAVIGATION_SELECTOR,
  CLOSE_ICON_PATH,
  COMPOSE_ICON_PATH,
  DEFAULT_NAV_LINKS,
  canonicalLinkLabel,
  defaultComposeLink,
} from "./headerCustomizerTypes";

// 共有DOM監視ハブ(dom_observer.ts, window.__mcxDomObserver)経由でDOM変化を購読する。
// ハブは document.body を childList+subtree で監視し、MutationRecordの詳細に依存
// しないコールバック（毎回applyHeaderVisibility/extractLinksを再実行・再試行するだけ）を
// requestAnimationFrameで1フレームにまとめて配る。ハブが無い環境（単体テストや、
// 注入順序が変わった場合等）では、フォールバックとして従来と同じdocument.bodyの
// childList+subtree監視をこのファイル単独で行う。
function subscribeDomChanges(callback: () => void): () => void {
  if (window.__mcxDomObserver) {
    return window.__mcxDomObserver.subscribe(callback);
  }
  const observer = new MutationObserver(callback);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

// 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で取得する。ハブ未ロード時はキー文字列を返す。
function tr(key: string): string {
  return window.__mcxI18n?.t(key) ?? key;
}

// 旧 DOM は :has() で投稿欄を、header[role=banner] でヘッダーを特定する。新 DOM は X の要素特定を
// 共有ハブ（x_dom.ts）で行い、対象に付けた印の属性（data-mcx-hide-*）を隠す。
// style 要素の有無が「隠す / 隠さない」のスイッチで、印は対象を示すだけ（トグルは style の付け外しで効く）。
const TWEET_INPUT_HIDE_CSS = `div:has(> [role="progressbar"] + * div[data-testid*="tweetTextarea"]) { display: none !important; }
[${HIDE_TWEET_INPUT_ATTR}] { display: none !important; }`;
const HEADER_HIDE_CSS = `header[role="banner"] { display: none !important; }
[${HIDE_HEADER_ATTR}] { display: none !important; }`;

/** 印（属性）を desired の要素だけに付ける。差分だけ反映し、変わらない要素の属性は書き換えない。 */
function syncMarks(attr: string, desired: Set<HTMLElement>): void {
  document.querySelectorAll(`[${attr}]`).forEach((el) => {
    if (!desired.has(el as HTMLElement)) el.removeAttribute(attr);
  });
  desired.forEach((el) => {
    if (!el.hasAttribute(attr)) el.setAttribute(attr, "");
  });
}

function clearMarks(attr: string): void {
  syncMarks(attr, new Set());
}

/** 左カラムの枝・下部ナビの nav・トップバー行（「ヘッダーを非表示」の対象）。 */
function headerTargets(): Set<HTMLElement> {
  const targets = new Set<HTMLElement>();
  const hub = window.__mcxXDom;
  if (!hub) return targets;
  const branches = hub.navBranches();
  for (const branch of branches) {
    if (!hub.isBottomNavBranch(branch)) {
      // 左カラムの枝は左カラム内の投稿ボタンも含めて丸ごと隠す
      targets.add(branch);
      continue;
    }
    // 下部の枝は枝ごとは隠さず nav だけ（FAB は投稿欄の印で別に扱う）
    hub.mainNavs().forEach((nav) => {
      if (branch.contains(nav)) targets.add(nav);
    });
  }
  hub.headerTopRows().forEach((row) => targets.add(row));
  return targets;
}

/** インライン投稿欄と下部の枝の FAB（「ツイート入力欄を非表示」の対象）。 */
function tweetInputTargets(): Set<HTMLElement> {
  const targets = new Set<HTMLElement>();
  const hub = window.__mcxXDom;
  if (!hub) return targets;
  hub.inlineComposers().forEach((composer) => targets.add(composer));
  for (const branch of hub.navBranches()) {
    if (!hub.isBottomNavBranch(branch)) continue;
    const fab = hub.fabIn(branch);
    if (fab) targets.add(fab);
  }
  return targets;
}

/** 投稿欄を隠す style を head に追加する。 */
function appendTweetInputHideStyle(): void {
  const style = document.createElement("style");
  style.id = TWEET_INPUT_HIDE_STYLE_ID;
  style.textContent = TWEET_INPUT_HIDE_CSS;
  document.head.appendChild(style);
}

/**
 * 旧 DOM: 下部固定ヘッダー表示でなければヘッダーを隠し、そうであれば隠すのをやめる。
 * 新 DOM の対象（左カラム・下部ナビ・トップバー行）は印の属性で、毎回差分だけ付け直す。
 */
function applyHeaderVisibility(): void {
  syncMarks(HIDE_HEADER_ATTR, headerTargets());
  const hasBottomBarNavigation =
    document.querySelector(BOTTOM_BAR_NAVIGATION_SELECTOR) !== null;
  const existingStyle = document.getElementById(HEADER_HIDE_STYLE_ID);
  if (hasBottomBarNavigation) {
    existingStyle?.remove();
    return;
  }
  if (!existingStyle) {
    const style = document.createElement("style");
    style.id = HEADER_HIDE_STYLE_ID;
    style.textContent = HEADER_HIDE_CSS;
    document.head.appendChild(style);
  }
}

/** 表示対象（visibleLinks が空なら X 以外すべて）に当たるリンクか。ダイレクトメッセージとチャットは同一視する。 */
function isVisibleLink(ariaLabel: string, visibleLinks: string[]): boolean {
  if (visibleLinks.length === 0) return true;
  const canonical = canonicalLinkLabel(ariaLabel);
  return visibleLinks.some((label) => canonicalLinkLabel(label) === canonical);
}

/** ヘッダー（旧）またはメインナビ（新）の中のリンクのうち表示対象のものを返す。 */
function collectHeaderLinks(
  root: HTMLElement,
  visibleLinks: string[],
): NavLink[] {
  const anchorElements = root.querySelectorAll<HTMLAnchorElement>(
    'a[role="link"], a[href][aria-label]',
  );
  const links: NavLink[] = [];
  anchorElements.forEach((anchor) => {
    const href = anchor.getAttribute("href");
    const ariaLabel = anchor.getAttribute("aria-label");
    const svg = anchor.querySelector("svg");
    if (ariaLabel === "X") return;
    if (!href || !svg || !ariaLabel) return;
    if (links.some((link) => link.href === href)) return;
    if (isVisibleLink(ariaLabel, visibleLinks)) {
      links.push({
        href,
        ariaLabel,
        svgContent: svg.outerHTML,
        label: ariaLabel,
      });
    }
  });
  return links;
}

/** 表示されている要素か（祖先の display:none も反映される）。 */
function isRendered(el: Element): boolean {
  return el.getClientRects().length > 0;
}

/** 新 DOM のメインナビ。DOM 順で最初の描画されている nav（無ければ DOM 順で最初の nav）。 */
function pickMainNav(): HTMLElement | null {
  const navs = window.__mcxXDom?.mainNavs() ?? [];
  return navs.find(isRendered) ?? navs[0] ?? null;
}

/** 新 DOM で nav から抽出できなかった表示対象を既定リンクで補う（幅によって nav のリンクが欠けるため）。 */
function supplementLinks(links: NavLink[], visibleLinks: string[]): NavLink[] {
  const compose = defaultComposeLink();
  const defaults =
    visibleLinks.length === 0
      ? [compose]
      : visibleLinks.map((label) => DEFAULT_NAV_LINKS[label]);
  const result = [...links];
  for (const fallback of defaults) {
    if (!fallback) continue;
    if (result.some((link) => isSameLink(link, fallback))) continue;
    result.push(fallback);
  }
  return result;
}

function isSameLink(a: NavLink, b: NavLink): boolean {
  return (
    a.href === b.href ||
    canonicalLinkLabel(a.ariaLabel) === canonicalLinkLabel(b.ariaLabel)
  );
}

/** カスタムメニューのリンクを取り出す。旧 DOM は header[role=banner]、新 DOM はメインナビ。 */
function extractNavLinks(visibleLinks: string[]): NavLink[] {
  const header = document.querySelector<HTMLElement>("header[role='banner']");
  if (header) return collectHeaderLinks(header, visibleLinks);
  const nav = pickMainNav();
  if (!nav) return [];
  const links = collectHeaderLinks(nav, visibleLinks);
  return links.length > 0 ? supplementLinks(links, visibleLinks) : links;
}

/** ヘッダーから抽出できなかったときに使う既定のリンク。 */
export function fallbackNavLinks(visibleLinks: string[]): NavLink[] {
  return visibleLinks.length === 0
    ? Object.values(DEFAULT_NAV_LINKS)
    : visibleLinks.map((label) => DEFAULT_NAV_LINKS[label]).filter(Boolean);
}

/** 投稿ボタンのアイコンと aria-label を差し替える。 */
function updateComposeButton(
  button: HTMLAnchorElement | null,
  iconPath: string,
  labelKey: string,
): void {
  if (!button) return;
  const svg = button.querySelector("svg");
  if (svg) {
    svg.innerHTML = `<path d="${iconPath}"></path>`;
    button.setAttribute("aria-label", tr(labelKey));
  }
}

// ヘッダーを非表示にする（下部固定ヘッダー表示のレイアウトでは header[role="banner"] が
// タイムライン全体を内包するランドマーク要素になっており、非表示にすると表示が重なるため
// 対象外とする。data-testid="BottomBar" 要素はレイアウトに関わらず常に1つ存在するため、
// 下部固定ヘッダー表示時のみ追加される「role="navigation" の nav を含む BottomBar 要素」の
// 有無で判定する）
function useHeaderHide(): void {
  useEffect(() => {
    const hideHeaderEnabled =
      window.__multiColumnXConfig?.hideHeaderEnabled ?? true;
    if (!hideHeaderEnabled) return;

    // マウントごとに別の関数にして、購読・解除をこのマウントだけに閉じる
    const apply = () => applyHeaderVisibility();
    apply();

    const unsubscribe = subscribeDomChanges(apply);
    window.addEventListener("resize", apply);

    return () => {
      unsubscribe();
      window.removeEventListener("resize", apply);
      document.getElementById(HEADER_HIDE_STYLE_ID)?.remove();
      clearMarks(HIDE_HEADER_ATTR);
    };
  }, []);
}

// ツイート入力エリアを非表示にする
function useTweetInputHide(
  setIsTweetInputVisible: Dispatch<SetStateAction<boolean>>,
): void {
  useEffect(() => {
    const hideTweetInputEnabled =
      window.__multiColumnXConfig?.hideTweetInputEnabled ?? true;
    if (!hideTweetInputEnabled) return;
    const existingStyle = document.getElementById(TWEET_INPUT_HIDE_STYLE_ID);
    if (!existingStyle) {
      appendTweetInputHideStyle();
      setIsTweetInputVisible(false);
    }
    // 新 DOM の投稿欄・FAB は DOM が変わるたびに印を付け直す（幅の変化・再描画に追従）
    const apply = () => syncMarks(HIDE_TWEET_INPUT_ATTR, tweetInputTargets());
    apply();
    const unsubscribe = subscribeDomChanges(apply);
    return () => {
      unsubscribe();
      document.getElementById(TWEET_INPUT_HIDE_STYLE_ID)?.remove();
      clearMarks(HIDE_TWEET_INPUT_ATTR);
    };
  }, []);
}

// ヘッダーからリンクを抽出する。navLinks は初回描画時の値（空配列）を参照する
function useNavLinkExtraction(
  visibleLinks: string[],
  navLinks: NavLink[],
  setNavLinks: Dispatch<SetStateAction<NavLink[]>>,
): void {
  useEffect(() => {
    const extractLinks = () => {
      const links = extractNavLinks(visibleLinks);
      if (links.length > 0) {
        setNavLinks(links);
        return true;
      }
      return false;
    };

    const applyFallbackLinks = () => {
      const links = fallbackNavLinks(visibleLinks);
      if (links.length > 0) setNavLinks(links);
    };

    let retryCount = 0;
    const maxRetries = 10;
    let retryTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe: (() => void) | null = null;

    const tryExtractLinks = () => {
      if (extractLinks()) {
        if (retryTimer) clearInterval(retryTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        unsubscribe?.();
        return true;
      }
      return false;
    };

    const startInitialDelay = setTimeout(() => {
      if (tryExtractLinks()) return;
      retryTimer = setInterval(() => {
        retryCount++;
        if (tryExtractLinks()) return;
        if (retryCount >= maxRetries) {
          if (retryTimer) clearInterval(retryTimer);
          unsubscribe = subscribeDomChanges(() => {
            if (extractLinks()) {
              unsubscribe?.();
              if (timeoutTimer) clearTimeout(timeoutTimer);
            }
          });
        }
      }, 200);
      timeoutTimer = setTimeout(() => {
        if (retryTimer) clearInterval(retryTimer);
        unsubscribe?.();
        if (navLinks.length === 0) applyFallbackLinks();
      }, 5000);
    }, 100);

    return () => {
      clearTimeout(startInitialDelay);
      if (retryTimer) clearInterval(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      unsubscribe?.();
    };
  }, []); // visibleLinks は初期化時に一度だけ読む
}

/** 投稿欄の表示切り替え。非表示にするときは投稿ボタンを「ポストする」に戻す。 */
function useTweetInputToggle(
  isTweetInputVisible: boolean,
  setIsTweetInputVisible: Dispatch<SetStateAction<boolean>>,
  composeButtonRef: RefObject<HTMLAnchorElement | null>,
): () => void {
  return useCallback(() => {
    const existingStyle = document.getElementById(TWEET_INPUT_HIDE_STYLE_ID);
    if (isTweetInputVisible) {
      if (!existingStyle) appendTweetInputHideStyle();
      setIsTweetInputVisible(false);
      updateComposeButton(
        composeButtonRef.current,
        COMPOSE_ICON_PATH,
        "header.compose",
      );
    } else {
      existingStyle?.remove();
      setIsTweetInputVisible(true);
      updateComposeButton(
        composeButtonRef.current,
        CLOSE_ICON_PATH,
        "header.close",
      );
    }
  }, [isTweetInputVisible]);
}

export function useHeaderCustomizer() {
  // visibleLinks は window.__multiColumnXConfig から取得（空配列 = 全リンク表示）
  const visibleLinks: string[] =
    window.__multiColumnXConfig?.visibleLinks ?? [];

  const [navLinks, setNavLinks] = useState<NavLink[]>([]);
  const [isNavVisible, setIsNavVisible] = useState<boolean>(() => {
    const stored = localStorage.getItem(NAV_VISIBLE_KEY);
    return stored === null ? false : stored === "true";
  });
  const [isTweetInputVisible, setIsTweetInputVisible] =
    useState<boolean>(false);
  const composeButtonRef = useRef<HTMLAnchorElement | null>(null);

  useHeaderHide();
  useTweetInputHide(setIsTweetInputVisible);
  useNavLinkExtraction(visibleLinks, navLinks, setNavLinks);

  const toggleNavVisibility = useCallback(() => {
    const newVisibility = !isNavVisible;
    setIsNavVisible(newVisibility);
    localStorage.setItem(NAV_VISIBLE_KEY, newVisibility.toString());
  }, [isNavVisible]);

  const toggleTweetInputArea = useTweetInputToggle(
    isTweetInputVisible,
    setIsTweetInputVisible,
    composeButtonRef,
  );

  return {
    navLinks,
    isNavVisible,
    isTweetInputVisible,
    toggleNavVisibility,
    toggleTweetInputArea,
    composeButtonRef,
  };
}
