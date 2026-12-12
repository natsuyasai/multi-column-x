/**
 * ポップアップ（メディア・リンク）を開くときの位置とサイズの決め方（PC のみ）。
 * - fixed: メインウィンドウに合わせる（メインウィンドウを基準に四方 50px 内側へ毎回計算する。既定）
 * - restore: 前回閉じたときの位置とサイズを復元する
 * Rust の `PopupWindowBoundsMode`（src-tauri/src/commands/settings.rs）と同じ値にすること。
 */
export const POPUP_WINDOW_BOUNDS_MODES = ["fixed", "restore"] as const;

export type PopupWindowBoundsMode = (typeof POPUP_WINDOW_BOUNDS_MODES)[number];

/** 保存値などの不明な値を正規化する。fixed・restore のいずれでもない値は "fixed"（メインウィンドウに合わせる）として扱う */
export function normalizePopupWindowBoundsMode(
  value: unknown,
): PopupWindowBoundsMode {
  return POPUP_WINDOW_BOUNDS_MODES.find((m) => m === value) ?? "fixed";
}
