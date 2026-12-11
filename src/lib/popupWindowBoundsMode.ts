/**
 * ポップアップ（メディア・リンク）を開くときの位置とサイズの決め方（PC のみ）。
 * - fixed: 従来どおり（メインウィンドウを基準に毎回計算する）
 * - restore: 前回閉じたときの位置とサイズを復元する
 * Rust の `PopupWindowBoundsMode`（src-tauri/src/commands/settings.rs）と同じ値にすること。
 */
export const POPUP_WINDOW_BOUNDS_MODES = ["fixed", "restore"] as const;

export type PopupWindowBoundsMode = (typeof POPUP_WINDOW_BOUNDS_MODES)[number];

/** 保存値などの不明な値を正規化する。fixed・restore のいずれでもない値は "fixed"（従来どおり）として扱う */
export function normalizePopupWindowBoundsMode(
  value: unknown,
): PopupWindowBoundsMode {
  return POPUP_WINDOW_BOUNDS_MODES.find((m) => m === value) ?? "fixed";
}
