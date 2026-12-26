import { remToPx } from "./uiScale";

/** 設定画面の左ナビを畳む境目。これより狭い幅ではヘッダーのカテゴリボタンに替える */
const NAV_COLLAPSE_WIDTH_REM = 56;

export function isNavCollapsed(widthPx: number): boolean {
  return widthPx < remToPx(NAV_COLLAPSE_WIDTH_REM);
}
