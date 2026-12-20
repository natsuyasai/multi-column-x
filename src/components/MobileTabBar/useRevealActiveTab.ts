import { useLayoutEffect, useRef } from "react";
import { scrollDeltaToReveal } from "@/lib/tabScroll";

/**
 * 横スクロールするタブ一覧で、選択中のタブ（aria-current="true"）が見える位置までスクロールする。
 *
 * - activeColumnId / tabCount が変わったとき: 選択中タブを表示範囲に入れる
 * - 一覧のサイズが変わったとき（起動直後のレイアウト確定・回転など）: 同様にやり直す
 */
export function useRevealActiveTab(
  activeColumnId: string | null,
  tabCount: number,
) {
  const tabsRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const container = tabsRef.current;
    if (!container) return;

    const reveal = () => {
      const active = container.querySelector<HTMLElement>(
        '[aria-current="true"]',
      );
      if (!active) return;
      const delta = scrollDeltaToReveal(
        container.getBoundingClientRect(),
        active.getBoundingClientRect(),
      );
      if (delta !== 0) container.scrollLeft += delta;
    };

    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [activeColumnId, tabCount]);

  return tabsRef;
}
