// src-tauri/src/inject/_src/popup_toolbar_space.ts
// ビルド出力は他の inject スクリプトと素の連結になるため、全体を IIFE で包み
// トップレベル名の衝突を避ける。
(function () {
  const MARK = "data-mcx-toolbar-space";
  const MEASURING = "data-mcx-toolbar-measuring";

  function toPx(value: string): number | null {
    const px = Number(value.replace(/px$/, ""));
    return value !== "" && Number.isFinite(px) ? px : null;
  }

  function isRoot(el: Element): boolean {
    return el === document.documentElement || el === document.body;
  }

  function findInnerScrollArea(el: Element): Element | null {
    // html / body の overflow は画面のスクロールに使われるため、内側の領域に含めない。
    for (
      let area = el.parentElement;
      area && !isRoot(area);
      area = area.parentElement
    ) {
      const { overflowY } = getComputedStyle(area);
      if (["auto", "scroll", "hidden"].includes(overflowY)) return area;
    }
    return null;
  }

  function reserve(
    toolbar: Element,
    height: number,
    addEndSpace: boolean,
  ): () => void {
    const style = document.createElement("style");
    style.textContent = [
      `[${MARK}="full"]{bottom:${height}px !important;max-height:calc(100% - ${height}px) !important}`,
      `[${MARK}="bottom"]{bottom:${height}px !important}`,
      // transition:none は実行中のアニメーションを打ち切るため、時間を 0 にする。
      `[${MEASURING}]{transition-duration:0s !important;transition-delay:0s !important;scroll-behavior:auto !important}`,
      // 末尾の余白は疑似要素で足し、サイト自身の body の padding は上書きしない。
      // body が画面の高さに固定されたページでは末尾に効かず余分なスクロールだけが増えるため、
      // 足すかどうかは呼び出し側が決める。
      addEndSpace
        ? `body::after{content:"";display:block;height:${height}px}`
        : "",
      `html{scroll-padding-bottom:${height}px}`,
    ].join("\n");
    (document.head ?? document.documentElement).appendChild(style);

    function isNearBottomEdge(value: string): boolean {
      const px = toPx(value);
      return px !== null && px >= 0 && px < height;
    }

    function reachesUnderToolbar(area: Element): boolean {
      // innerHeight は整数に丸められ、表示倍率によって同じ位置でも 1px 未満の差が出る。
      const barTop = window.innerHeight - height;
      return area.getBoundingClientRect().bottom - barTop >= 1;
    }

    function judge(el: Element): "full" | "bottom" | null {
      // html / body はスクロールロックで全高の固定表示になることがあるため対象外にする。
      if (isRoot(el) || toolbar.contains(el)) return null;
      const computed = getComputedStyle(el);
      const fixed = computed.position === "fixed";
      if (!fixed && computed.position !== "sticky") return null;
      // offsetParent を持つ固定要素は、ビューポート以外を基準に配置されている。
      if (fixed && (el as HTMLElement).offsetParent) return null;
      if (!isNearBottomEdge(computed.bottom)) return null;
      if (fixed && isNearBottomEdge(computed.top)) return "full";
      // fixed の bottom:auto は getComputedStyle だと実寸の px になるため、指定値で見分ける。
      if (el.computedStyleMap?.().get("bottom")?.toString() === "auto") {
        return null;
      }
      // sticky の bottom は画面ではなく、最も近いスクロール領域の下端が基準になる。
      const area = fixed ? null : findInnerScrollArea(el);
      if (area && !reachesUnderToolbar(area)) return null;
      return "bottom";
    }

    function applyMark(el: Element): void {
      const mark = judge(el);
      if (mark) el.setAttribute(MARK, mark);
    }

    function update(el: Element): void {
      if (!el.hasAttribute(MARK)) {
        applyMark(el);
        return;
      }
      // 印を外す間に要素の高さが伸びると、末尾まで送ったスクロールが戻されるため控えておく。
      const scrollTop = el.scrollTop;
      const scrollLeft = el.scrollLeft;
      el.setAttribute(MEASURING, "");
      // 印が付いたままだと computed が持ち上げ後の値になるため、外してから判定する。
      el.removeAttribute(MARK);
      applyMark(el);
      // 測定用の指定が効いているうちにスタイルを確定させ、遷移が始まらないようにする。
      // eslint-disable-next-line sonarjs/void-use -- 強制リフロー（読み取りの副作用）が目的のため
      void getComputedStyle(el).bottom;
      // 測定用の属性は、スクロール位置を戻してから外す。
      if (el.scrollTop !== scrollTop) el.scrollTop = scrollTop;
      if (el.scrollLeft !== scrollLeft) el.scrollLeft = scrollLeft;
      el.removeAttribute(MEASURING);
    }

    function allElements(): NodeListOf<Element> {
      return document.body.querySelectorAll("*");
    }

    // 変化のあった要素は1フレームにまとめて再判定する。
    const pending = new Set<Element>();
    let fullScan = false;
    let scheduled = false;
    let frame = 0;

    function flush(): void {
      scheduled = false;
      if (fullScan) allElements().forEach((el) => pending.add(el));
      fullScan = false;
      pending.forEach(update);
      pending.clear();
    }

    function schedule(): void {
      if (scheduled) return;
      scheduled = true;
      frame = requestAnimationFrame(flush);
    }

    function enqueue(el: Element): void {
      pending.add(el);
      schedule();
    }

    function enqueueAll(): void {
      fullScan = true;
      schedule();
    }

    function enqueueSubtree(root: Element): void {
      enqueue(root);
      root.querySelectorAll("*").forEach(enqueue);
    }

    // 隠れたページでは rAF が止まり pending が空にならない。取り除かれた要素を
    // 抱え続けないよう、溜めずに「全体を調べ直す」印だけを付ける（再開時に1回調べ直す）。
    function deferWhileHidden(): boolean {
      if (!document.hidden) return false;
      pending.clear();
      enqueueAll();
      return true;
    }

    // 投稿ウィンドウは、X がページ全体を作り直しても下部バーを残す（compose_toolbar_keeper.ts）。
    // 余白のスタイルも一緒に消えるので付け直す。
    function restoreStyleInComposeWindow(): void {
      if (window.__mcxComposeMode !== "window" || style.isConnected) return;
      (document.head ?? document.documentElement).appendChild(style);
    }

    // 自分の data 属性は監視しない（自己発火を防ぐ）。
    const observer = new MutationObserver((mutations) => {
      restoreStyleInComposeWindow();
      if (deferWhileHidden()) return;
      mutations.forEach((mutation) => {
        if (mutation.type === "attributes") {
          const target = mutation.target as Element;
          // html / body のクラスは、ページ全体の配置を切り替える指定に使われる。
          if (isRoot(target)) {
            enqueueAll();
            return;
          }
          enqueue(target);
          target.querySelectorAll(`[${MARK}]`).forEach(enqueue);
          return;
        }
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Element) enqueueSubtree(node);
        });
      });
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    // 開閉アニメーションで配置が変わる部品は、終了時点の位置で判定し直す。
    function onMotionEnd(event: Event): void {
      if (deferWhileHidden()) return;
      if (event.target instanceof Element) enqueueSubtree(event.target);
    }
    document.addEventListener("transitionend", onMotionEnd, true);
    document.addEventListener("animationend", onMotionEnd, true);

    window.addEventListener("resize", enqueueAll);

    allElements().forEach(update);

    return () => {
      observer.disconnect();
      document.removeEventListener("transitionend", onMotionEnd, true);
      document.removeEventListener("animationend", onMotionEnd, true);
      window.removeEventListener("resize", enqueueAll);
      cancelAnimationFrame(frame);
      style.remove();
      allElements().forEach((el) => el.removeAttribute(MARK));
    };
  }

  window.__mcxReserveToolbarSpace = reserve;
})();
