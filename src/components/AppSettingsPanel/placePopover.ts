interface AnchorRect {
  left: number;
  top: number;
  bottom: number;
}

interface Size {
  width: number;
  height: number;
}

/**
 * 吹き出しの表示位置（viewport 座標）。アンカーの下に出し、入らなければ上に出す。
 * どちらにも入らない場合と左右は viewport 内へ丸める
 */
export function placePopover(
  anchor: AnchorRect,
  popover: Size,
  viewport: Size,
  gap: number,
): { left: number; top: number } {
  const clamp = (value: number, max: number) =>
    Math.max(0, Math.min(value, max));
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - popover.height;
  const fitsBelow = below + popover.height <= viewport.height;
  const top =
    !fitsBelow && above >= 0
      ? above
      : clamp(below, viewport.height - popover.height);
  return { left: clamp(anchor.left, viewport.width - popover.width), top };
}
