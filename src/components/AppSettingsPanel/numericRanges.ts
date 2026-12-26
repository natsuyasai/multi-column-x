// 設定画面の数値欄の範囲と、確定時の補正（React 非依存）
// Rust 側の対応定義: src-tauri/src/commands/settings.rs の *_RANGE（幅は画面側だけ）
import { DEFAULT_COLUMN_SETTINGS } from "@/types";

interface NumericRange {
  min: number;
  max: number;
}

/** 自動更新の間隔（秒） */
export const AUTO_RELOAD_INTERVAL_RANGE: NumericRange = { min: 10, max: 3600 };
/** カラムの幅（px） */
export const COLUMN_WIDTH_RANGE: NumericRange = { min: 200, max: 1200 };
/** スワイプ領域の高さ（px） */
export const SWIPE_AREA_HEIGHT_RANGE: NumericRange = { min: 16, max: 56 };

/**
 * 入力値を範囲内の整数にする。数値でなければ最小値。
 * 欄の min / max は、フォーム送信以外の適用や欄が画面に無いときに働かないので、
 * 値を確定するときは必ずこれを通す（整数でない値は Rust で設定全体の保存を失敗させる）。
 */
export function toIntegerInRange(value: number, range: NumericRange): number {
  if (Number.isNaN(value)) return range.min;
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/**
 * 自動更新の間隔を確定する。空欄（0 になる）や 0 以下は既定値にする。
 * 最小値にすると、欄を空にしただけで最短の間隔で更新し続けてしまう。
 */
export function toAutoReloadInterval(value: number): number {
  return value > 0
    ? toIntegerInRange(value, AUTO_RELOAD_INTERVAL_RANGE)
    : DEFAULT_COLUMN_SETTINGS.autoReloadInterval;
}
