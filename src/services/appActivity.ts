import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";

interface AppActivityPayload {
  appActive: boolean;
  minimized: boolean;
}

/**
 * デスクトップ: アプリの前面・最小化を読み、スケジューラの入力（ストア）へ流す。
 * スケジューラの tick の直前に呼ばれる前提で、独立したポーラーは作らない。
 */
export async function refreshAppActivity(): Promise<void> {
  try {
    const { appActive, minimized } = await invoke<AppActivityPayload>(
      IPC_COMMANDS.GET_APP_ACTIVITY,
    );
    useAutoReloadStore.getState().setActivity({ appActive, minimized });
  } catch {
    // 観測に失敗したら前回の状態を保つ
  }
}

/**
 * Android: メイン UI の visibilitychange を最小化の代わりとみなす（非アクティブの区別は無い）。
 * 開始時に現在値を 1 回流し、解除関数を返す。
 */
export function startAndroidVisibilityWatcher(): () => void {
  const publish = (): void => {
    useAutoReloadStore.getState().setActivity({
      appActive: true,
      minimized: document.visibilityState === "hidden",
    });
  };
  publish();
  document.addEventListener("visibilitychange", publish);
  return () => document.removeEventListener("visibilitychange", publish);
}
