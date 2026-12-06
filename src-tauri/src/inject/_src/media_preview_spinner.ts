// ホバー拡大表示の待ち時間中にカーソルの近くへ出すスピナー。
// このファイルを import してよいのは media_preview_desktop だけ。

/** スピナーの一辺（px）。 */
export const MCX_PREVIEW_SPINNER_SIZE_PX = 20;
/** カーソルの位置からスピナーの左上角までのずれ（右・下に同じだけ、px）。 */
export const MCX_PREVIEW_SPINNER_OFFSET_PX = 16;
export const MCX_PREVIEW_SPINNER_ID = "mcx-preview-dwell-spinner";
export const MCX_PREVIEW_SPINNER_STYLE_ID = "mcx-preview-dwell-spinner-style";

// 見た目は拡大表示の中のスピナー（page.css）に合わせる
const MCX_PREVIEW_SPINNER_CSS = `
#${MCX_PREVIEW_SPINNER_ID} { position: fixed; top: 0; left: 0; box-sizing: border-box; width: ${MCX_PREVIEW_SPINNER_SIZE_PX}px; height: ${MCX_PREVIEW_SPINNER_SIZE_PX}px; border: 3px solid rgb(255 255 255 / 35%); border-top-color: #fff; border-radius: 50%; box-shadow: 0 0 0 2px rgb(0 0 0 / 50%); pointer-events: none; z-index: 2147483647; animation: mcx-preview-dwell-spin 1s linear infinite; }
@keyframes mcx-preview-dwell-spin { from { rotate: 0deg; } to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) { #${MCX_PREVIEW_SPINNER_ID} { animation: none; } }
`;

interface McxPreviewSize {
  width: number;
  height: number;
}

/** カーソルの右下にスピナーの左上角を置く。画面からはみ出す場合は収める。 */
export function mcxPreviewSpinnerPosition(
  pointer: { x: number; y: number },
  viewport: McxPreviewSize,
  size = MCX_PREVIEW_SPINNER_SIZE_PX,
  offset = MCX_PREVIEW_SPINNER_OFFSET_PX,
): { left: number; top: number } {
  return {
    left: Math.max(0, Math.min(pointer.x + offset, viewport.width - size)),
    top: Math.max(0, Math.min(pointer.y + offset, viewport.height - size)),
  };
}

export interface McxPreviewSpinner {
  /** 表示する。表示中なら消さずに位置だけ移す。 */
  show(x: number, y: number): void;
  /** 同期で消す。 */
  hide(): void;
  /** 要素とスタイルを取り除く。 */
  dispose(): void;
}

export function mcxPreviewCreateSpinner(): McxPreviewSpinner {
  let element: HTMLElement | null = null;

  function ensure(): HTMLElement {
    const root = document.documentElement;
    if (!document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)) {
      const style = document.createElement("style");
      style.id = MCX_PREVIEW_SPINNER_STYLE_ID;
      style.textContent = MCX_PREVIEW_SPINNER_CSS;
      root.appendChild(style);
    }
    // 要素は1つを使い回す
    if (!element || !element.isConnected) {
      element = document.getElementById(MCX_PREVIEW_SPINNER_ID);
    }
    if (!element) {
      element = document.createElement("div");
      element.id = MCX_PREVIEW_SPINNER_ID;
      element.setAttribute("aria-hidden", "true");
      root.appendChild(element);
    }
    return element;
  }

  return {
    show(x, y) {
      const spinner = ensure();
      const { left, top } = mcxPreviewSpinnerPosition(
        { x, y },
        { width: window.innerWidth, height: window.innerHeight },
      );
      // 位置は left/top で指定する。transform で指定すると個別プロパティ rotate と合成され公転する
      spinner.style.left = `${left}px`;
      spinner.style.top = `${top}px`;
      spinner.style.display = "";
    },
    hide() {
      if (element) element.style.display = "none";
    },
    dispose() {
      document.getElementById(MCX_PREVIEW_SPINNER_ID)?.remove();
      document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)?.remove();
      element = null;
    },
  };
}
