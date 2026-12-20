// src-tauri/src/inject/_src/scroll_event.ts
// コマンド名定数の一覧は constants.ts を参照
const REPORT_WEBVIEW_SCROLL = "report_webview_scroll";

/** その方向（delta の符号）へまだ横スクロールできる要素か。 */
function canScrollX(el: Element, delta: number): boolean {
  if (el.scrollWidth <= el.clientWidth) return false;
  const overflowX = getComputedStyle(el).overflowX;
  if (overflowX !== "auto" && overflowX !== "scroll") return false;
  const max = el.scrollWidth - el.clientWidth;
  return delta > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 0;
}

/** ホイールの対象から祖先へ辿り、その方向に横スクロールできる要素（写真のカルーセルなど）があるか。 */
function hasScrollableXAncestor(target: EventTarget | null, delta: number) {
  for (let el = target instanceof Element ? target : null; el;) {
    if (canScrollX(el, delta)) return true;
    el = el.parentElement;
  }
  return false;
}

(function () {
  let accumulatedDelta = 0;
  let ticking = false;

  window.addEventListener(
    "wheel",
    function (e: WheelEvent) {
      const deltaX = e.deltaX;
      const deltaY = e.deltaY;

      let delta: number;
      if (e.shiftKey) {
        // Shift+縦スクロールを横スクロールとして扱う
        delta = Math.abs(deltaY) > Math.abs(deltaX) ? deltaY : deltaX;
      } else {
        delta = Math.abs(deltaX) >= Math.abs(deltaY) ? deltaX : 0;
      }
      if (delta === 0) return;
      // 横にスクロールできる要素の上では奪わず X に任せる
      if (hasScrollableXAncestor(e.target, delta)) return;

      e.preventDefault();
      accumulatedDelta += delta;

      if (!ticking) {
        ticking = true;
        requestAnimationFrame(function () {
          const d = accumulatedDelta;
          accumulatedDelta = 0;
          ticking = false;
          const invoke =
            window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
          if (invoke) {
            invoke(REPORT_WEBVIEW_SCROLL, { delta: d }).catch(function () {});
          }
        });
      }
    },
    { capture: true, passive: false },
  );
})();
