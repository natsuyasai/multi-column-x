import { useEffect } from "react";
import { startAutoReloadRuntime } from "@/services/autoReloadScheduler";

/** 自動更新のスケジューラ（購読と 1 秒の tick）を App の存続期間だけ動かす */
export function useAutoReloadRuntime(): void {
  useEffect(() => startAutoReloadRuntime(), []);
}
