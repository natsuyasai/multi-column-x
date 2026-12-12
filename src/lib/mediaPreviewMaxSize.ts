/** PC のメディアの拡大表示の最大サイズ（作業領域の幅・高さに対する上限）の選択肢（小さい順） */
export const MEDIA_PREVIEW_MAX_SIZES = ["small", "medium", "large"] as const;

export type MediaPreviewMaxSize = (typeof MEDIA_PREVIEW_MAX_SIZES)[number];

/**
 * 最大サイズごとの作業領域に対する割合（%）。表示ラベルに併記する。
 * Rust の `MediaPreviewMaxSize::ratio`（0.4 / 0.6 / 0.8）と同じ値にすること。
 */
export const MEDIA_PREVIEW_MAX_SIZE_PERCENT: Record<
  MediaPreviewMaxSize,
  number
> = {
  small: 40,
  medium: 60,
  large: 80,
};

/** 保存値などの不明な値を最大サイズへ正規化する。小・中・大のいずれでもない値は "large" として扱う */
export function normalizeMediaPreviewMaxSize(
  value: unknown,
): MediaPreviewMaxSize {
  return MEDIA_PREVIEW_MAX_SIZES.find((s) => s === value) ?? "large";
}
