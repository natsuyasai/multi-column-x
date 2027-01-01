import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppRelaunch } from "@/hooks/useAppRelaunch";
import { useStartupValue } from "@/hooks/useStartupValue";
import { logError } from "@/lib/log";

interface UseNativeWaylandArgs {
  /** Linux デスクトップか（それ以外では問い合わせない） */
  isLinux: boolean;
  isLoaded: boolean;
  enabled: boolean;
}

/**
 * ネイティブ描画（Wayland）の起動時の設定値と、実際に使われているか。
 * 設定が ON でも X11 で起動することがあるため、両方を持つ。
 */
export function useNativeWayland({
  isLinux,
  isLoaded,
  enabled,
}: UseNativeWaylandArgs) {
  const startupEnabled = useStartupValue(isLoaded, enabled);
  // 描画の方式は起動中に変わらないため 1 回だけ読む（確認できるまでは null）
  const [active, setActive] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isLinux) return;
    invoke<boolean>(IPC_COMMANDS.IS_NATIVE_WAYLAND_ACTIVE)
      .then((value) => setActive(value === true))
      .catch((e: unknown) => {
        setActive(false);
        logError("useNativeWayland:check")(e);
      });
  }, [isLinux]);
  const { relaunchError, relaunchApp } = useAppRelaunch();
  return { startupEnabled, active, relaunchError, relaunchApp };
}
