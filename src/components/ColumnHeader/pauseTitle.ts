import type { AppTFunction } from "@/i18n/types";
import type { AutoReloadPause } from "@/store/useAutoReloadStore";

/** 自動更新の一時停止の理由を、ツールチップ・読み上げ用の文言にする */
export function pauseTitle(
  pause: AutoReloadPause,
  t: AppTFunction,
  language: string,
): string {
  if (pause.reason === "autoStop") {
    const time = new Date(pause.until ?? 0).toLocaleTimeString(language, {
      hour: "2-digit",
      minute: "2-digit",
    });
    return t("columns:header.paused.autoStop", { time });
  }
  return t(`columns:header.paused.${pause.reason}`);
}
