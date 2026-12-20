interface Span {
  left: number;
  right: number;
}

/**
 * item を container の表示範囲に収めるために必要な横スクロール量を返す。
 * 負は左へ、正は右へ。すでに見えているときは 0。
 * item が container より広いときは左端合わせを優先する。
 */
export function scrollDeltaToReveal(container: Span, item: Span): number {
  if (item.left < container.left) return item.left - container.left;
  if (item.right > container.right) {
    const fitsInContainer =
      item.right - item.left <= container.right - container.left;
    return fitsInContainer
      ? item.right - container.right
      : item.left - container.left;
  }
  return 0;
}
