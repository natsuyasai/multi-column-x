// src-tauri/src/inject/_src/tab_selector.ts
(function () {
  function isHomeURL(): boolean {
    const href = location.href;
    return (
      href === "https://x.com" ||
      href === "https://x.com/" ||
      href.indexOf("https://x.com/home") === 0
    );
  }

  function getTabNameFromURL(): string | null {
    if (!isHomeURL()) return null;
    const search = location.search;
    if (!search || search.length <= 1) return null;
    const params = new URLSearchParams(search);
    const firstKey = Array.from(params.keys())[0];
    // URLSearchParams がデコード済みなので、ここではデコードしない
    if (firstKey && !params.get(firstKey)) return firstKey;
    return null;
  }

  // 同じタブを続けてクリックしない間隔（クリックが効くまで間があるため、早すぎるクリックは無視される）
  const CLICK_RETRY_INTERVAL_MS = 500;
  // 選択状態になってから、X が保存済みのタブへ戻す動きを見張る時間
  const STABLE_WAIT_MS = 2000;
  const POLLING_INTERVAL_MS = 300;
  const GIVE_UP_MS = 60000;

  // 前回の試行（observer・interval・timeout）を片付ける関数
  let cancelActiveAttempt: (() => void) | null = null;

  // タブ名は tabLabel で取る（新しい画面はラベルが二重の span で描かれ textContent が二重になる）
  function findTab(tabName: string): HTMLElement | null {
    const xdom = window.__mcxXDom as McxXDom;
    return xdom.tabsIn().find((tab) => xdom.tabLabel(tab) === tabName) ?? null;
  }

  function isSelected(tab: HTMLElement): boolean {
    return tab.getAttribute("aria-selected") === "true";
  }

  // 成功条件は「指定タブが選択状態になり、安定待ちの間それが続いた」こと
  function trySelectWithObserver(tabName: string): void {
    let lastClickAt = -Infinity;
    let selectedSince: number | null = null;

    // true を返したら終了
    function step(): boolean {
      const tab = findTab(tabName);
      const now = Date.now();
      if (tab && isSelected(tab)) {
        selectedSince ??= now;
        return now - selectedSince >= STABLE_WAIT_MS;
      }
      selectedSince = null;
      if (tab && now - lastClickAt >= CLICK_RETRY_INTERVAL_MS) {
        lastClickAt = now;
        tab.click();
      }
      return false;
    }

    function finish(): void {
      observer.disconnect();
      clearInterval(polling);
      clearTimeout(giveUp);
      if (cancelActiveAttempt === finish) cancelActiveAttempt = null;
    }

    function attempt(): void {
      if (step()) finish();
    }

    // DOM 変化のたびに試行（タブリスト出現・内容更新を検知）
    const observeTarget = document.body || document.documentElement;
    const observer = new MutationObserver(attempt);
    if (observeTarget) {
      observer.observe(observeTarget, { childList: true, subtree: true });
    }
    // MutationObserver が拾えないケースと、安定待ちの経過を見るためのポーリング
    const polling = setInterval(attempt, POLLING_INTERVAL_MS);
    // 60 秒経過で諦める
    const giveUp = setTimeout(finish, GIVE_UP_MS);

    cancelActiveAttempt?.();
    cancelActiveAttempt = finish;
    attempt();
  }

  function initializeTab(): void {
    cancelActiveAttempt?.();
    const tabName = getTabNameFromURL();
    if (!tabName) return;
    trySelectWithObserver(tabName);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeTab);
  } else {
    initializeTab();
  }

  let lastUrl = location.href;
  function startUrlObserver(): void {
    const root = document.documentElement || document.body;
    if (!root) {
      setTimeout(startUrlObserver, 100);
      return;
    }
    new MutationObserver(function () {
      const currentUrl = location.href;
      if (currentUrl !== lastUrl) {
        lastUrl = currentUrl;
        initializeTab();
      }
    }).observe(root, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      startUrlObserver();
    });
  } else {
    startUrlObserver();
  }
})();
