/**
 * 自動更新のタイミング。
 * - jitter: 周期に ±20% の揺らぎを入れ、時刻が重なったカラムは順番待ちで間隔を空けて更新する（既定）
 * - strict: 設定周期どおり、時刻が重なったカラムも同時に更新する
 * Rust の `AutoReloadTiming`（src-tauri/src/commands/settings.rs）と同じ値にすること。
 */
export const AUTO_RELOAD_TIMINGS = ["jitter", "strict"] as const;

export type AutoReloadTiming = (typeof AUTO_RELOAD_TIMINGS)[number];

/** 保存値などの不明な値を正規化する。jitter・strict のいずれでもない値は "jitter" として扱う */
export function normalizeAutoReloadTiming(value: unknown): AutoReloadTiming {
  return AUTO_RELOAD_TIMINGS.find((t) => t === value) ?? "jitter";
}
