(function () {
  // TopNavBar 配下で DashButton を含む div を非表示にする
  function applyTopNavHide(): void {
    const navBar = document.querySelector<HTMLElement>(
      "div[data-testid='TopNavBar']",
    );
    if (!navBar) return;

    const dashButton = navBar.querySelector<HTMLElement>(
      'button[data-testid="DashButton_ProfileIcon_Link"]',
    );
    if (!dashButton) return;

    // BFS で TopNavBar 直下から探索し、div が複数並ぶ最初の階層を見つける
    const queue: HTMLElement[] = [navBar];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const divChildren = Array.from(current.children).filter(
        (el) => el.tagName === "DIV",
      ) as HTMLElement[];

      if (divChildren.length >= 2) {
        // div が並んでいる階層が見つかった。dashButton を含む方を非表示にする
        const target = divChildren.find((div) => div.contains(dashButton));
        if (target && target.style.display !== "none") {
          target.style.setProperty("display", "none", "important");
        }
        return;
      }

      for (const child of divChildren) {
        queue.push(child);
      }
    }
  }

  const COMPOSE_LINK_SELECTOR = 'a[href="/compose/post"]';

  // #layers 配下の div のうち position:absolute の子要素を複数持つものを探し、
  // 子要素ごとに「投稿ボタン（a[href="/compose/post"]を含む）」か「ヘッダー要素（それ以外）」かを
  // 判定し、hideTweetInputEnabled / hideHeaderEnabled に応じて個別に非表示にする。
  // 要素の表示・非表示を切り替える。値が変わるときだけ style を書き換える。
  function setHidden(el: HTMLElement, shouldHide: boolean): void {
    if (shouldHide) {
      if (el.style.display !== "none") {
        el.style.setProperty("display", "none", "important");
      }
    } else if (el.style.display === "none") {
      el.style.removeProperty("display");
    }
  }

  // position:absolute の子要素を 2 つ以上持つ最初の div の、それらの子要素を返す
  function findLayerAbsoluteChildren(
    layers: HTMLElement,
  ): HTMLElement[] | null {
    for (const child of Array.from(layers.children)) {
      if (child.tagName !== "DIV") continue;
      const absoluteChildren = Array.from(child.children).filter(
        (c) => getComputedStyle(c as HTMLElement).position === "absolute",
      ) as HTMLElement[];
      if (absoluteChildren.length >= 2) return absoluteChildren;
    }
    return null;
  }

  function applyLayersHide(): void {
    const layers = document.getElementById("layers");
    if (!layers) return;

    const hideTweetInputEnabled =
      window.__multiColumnXConfig?.hideTweetInputEnabled ?? true;
    const hideHeaderEnabled =
      window.__multiColumnXConfig?.hideHeaderEnabled ?? true;

    const absoluteChildren = findLayerAbsoluteChildren(layers);
    if (!absoluteChildren) return;

    for (const absChild of absoluteChildren) {
      const isComposeButton = !!absChild.querySelector(COMPOSE_LINK_SELECTOR);
      setHidden(
        absChild,
        isComposeButton ? hideTweetInputEnabled : hideHeaderEnabled,
      );
    }
  }

  // header[role='banner'] の高さを div[role='tablist'] の高さに同期する
  function applyHeaderHeightSync(): void {
    const header = document.querySelector<HTMLElement>("header[role='banner']");
    if (!header) return;

    const tablist = document.querySelector<HTMLElement>("div[role='tablist']");
    if (!tablist) return;

    const tablistHeight = tablist.offsetHeight;
    if (tablistHeight <= 0) return;

    const heightPx = `${tablistHeight}px`;
    if (header.style.height !== heightPx) {
      header.style.setProperty("height", heightPx, "important");
    }
  }

  const NARROW_LAYOUT_STYLE_ID = "multi-column-x-narrow-layout-style";

  // 広い幅で読み込んだ x.com を狭い幅へ切り替えると、header と main の親要素に横並びが残り、
  // main を押し下げる役目の header が幅0になってタイムライン先頭が固定タブの下に潜る。
  // BottomBar にナビゲーションがある（狭い画面の表示の）間だけ縦並びに戻す。
  function applyNarrowLayoutFix(): void {
    if (document.getElementById(NARROW_LAYOUT_STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = NARROW_LAYOUT_STYLE_ID;
    style.textContent = `body:has([data-testid="BottomBar"] [role="navigation"]) div:has(> header[role="banner"]):has(> main) { flex-direction: column !important; }`;
    document.head.appendChild(style);
  }

  const SAFE_AREA_STYLE_ID = "multi-column-x-safe-area-reset-style";

  // 刷新後の X は viewport-fit=cover と env(safe-area-inset-*) の変数（--safe-area-*）を
  // body の余白・ヘッダの上余白・ページ高さに使う。Android の WebView はカラムが画面端に
  // 無くてもステータスバー等の inset を報告するため、タブ列の上に空白が残る。
  // 旧 X はこの変数を使っていなかった（事実上 0）ので、0 に上書きして旧版の位置へ戻す。
  function applySafeAreaReset(): void {
    if (document.getElementById(SAFE_AREA_STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = SAFE_AREA_STYLE_ID;
    style.textContent = `:root { --safe-area-top:0px !important; --safe-area-right:0px !important; --safe-area-bottom:0px !important; --safe-area-left:0px !important; }`;
    document.head.appendChild(style);
  }

  function apply(): void {
    applyNarrowLayoutFix();
    applySafeAreaReset();
    applyTopNavHide();
    applyLayersHide();
    applyHeaderHeightSync();
  }

  const APPLY_DELAY_MS = 100;
  // DOM の変化が続いて後ろへ延び続けるときも、最初の変化からこの時間で必ず適用する
  const APPLY_MAX_WAIT_MS = 500;
  let applyTimer: ReturnType<typeof setTimeout> | undefined;
  let applyDeadline: number | null = null;

  function scheduleApply(): void {
    const now = Date.now();
    applyDeadline ??= now + APPLY_MAX_WAIT_MS;
    clearTimeout(applyTimer);
    applyTimer = setTimeout(
      () => {
        applyDeadline = null;
        apply();
      },
      Math.max(0, Math.min(APPLY_DELAY_MS, applyDeadline - now)),
    );
  }

  // 共有DOM監視ハブ(dom_observer.ts, window.__mcxDomObserver)経由でDOM変化を購読する。
  // ハブは document.body を childList+subtree で監視し、MutationRecordの詳細に依存
  // しないコールバック（毎回scheduleApply経由でapply()を再実行するだけ）を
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

  function setup(): void {
    apply();
    subscribeDomChanges(scheduleApply);
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
