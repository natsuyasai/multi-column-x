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

declare global {
  interface Window {
    /** ネイティブ（MainActivity の onPause / onResume）が evaluateJavascript で呼ぶ前面・背面の通知口 */
    __mcxSetAppForeground?: (foreground: boolean) => void;
  }
}

/**
 * Android: アプリの背面を最小化の代わりとみなす（非アクティブの区別は無い）。
 * メイン UI の WebView は背面でも visibilityState が変わらないため、主信号はネイティブからの通知
 * （window.__mcxSetAppForeground）で、visibilitychange は補助。どちらかが背面なら最小化。
 * 開始時に現在値を 1 回流し、解除関数を返す。
 */
export function startAndroidVisibilityWatcher(): () => void {
  let nativeForeground = true;
  const publish = (): void => {
    useAutoReloadStore.getState().setActivity({
      appActive: true,
      minimized: !nativeForeground || document.visibilityState === "hidden",
    });
  };
  const onNative = (foreground: boolean): void => {
    nativeForeground = foreground;
    publish();
  };
  publish();
  document.addEventListener("visibilitychange", publish);
  window.__mcxSetAppForeground = onNative;
  return () => {
    document.removeEventListener("visibilitychange", publish);
    if (window.__mcxSetAppForeground === onNative) {
      delete window.__mcxSetAppForeground;
    }
  };
}
