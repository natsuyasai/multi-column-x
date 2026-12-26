import { useLayoutEffect } from "react";

interface HorizontalRange {
  left: number;
  right: number;
}

/** 画面と、はみ出しを切り取る祖先（スクロールする設定パネルなど）の内側に共通する横の範囲 */
function visibleRange(element: HTMLElement): HorizontalRange {
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (
    let ancestor = element.parentElement;
    ancestor && ancestor !== document.body;
    ancestor = ancestor.parentElement
  ) {
    if (getComputedStyle(ancestor).overflowX === "visible") continue;
    // スクロールバーと枠線を除いた内側
    const innerLeft =
      ancestor.getBoundingClientRect().left + ancestor.clientLeft;
    left = Math.max(left, innerLeft);
    right = Math.min(right, innerLeft + ancestor.clientWidth);
  }
  return { left, right };
}

/**
 * 吹き出しを、見える範囲に横幅が収まる位置へずらす（範囲のほうが狭ければ幅も縮める）。
 * 収まるときはコンテナの左端に揃えたままにする。
 */
export function usePopoverFit(
  containerRef: React.RefObject<HTMLElement | null>,
  popoverRef: React.RefObject<HTMLElement | null>,
  isOpen: boolean,
): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    const fit = () => {
      const container = containerRef.current;
      const popover = popoverRef.current;
      if (!container || !popover) return;
      const range = visibleRange(container);
      popover.style.maxWidth = `${range.right - range.left}px`;
      const anchorLeft = container.getBoundingClientRect().left;
      const { width } = popover.getBoundingClientRect();
      const left = Math.max(
        range.left,
        Math.min(anchorLeft, range.right - width),
      );
      popover.style.left = `${left - anchorLeft}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [containerRef, popoverRef, isOpen]);
}
