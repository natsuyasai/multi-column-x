// src/hooks/useMobileColumnNativeEvents.ts
// ネイティブ（Android）からのカラム操作通知を購読する。useMobileColumns の内部フック
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { IPC_EVENTS } from "@/constants/ipc";

interface MobileColumnNativeEventHandlers {
  isMobile: boolean;
  handleColumnTouched: (columnId: string) => void;
  navigateColumn: (direction: "left" | "right") => void;
  setSwipeProgress: (direction: "left" | "right" | null) => void;
  handleSwipeAreaDoubleTap: () => void;
}

export function useMobileColumnNativeEvents({
  isMobile,
  handleColumnTouched,
  navigateColumn,
  setSwipeProgress,
  handleSwipeAreaDoubleTap,
}: MobileColumnNativeEventHandlers): void {
  useEffect(() => {
    if (!isMobile) return;
    const unlistenTouched = listen<string>(
      IPC_EVENTS.MOBILE_COLUMN_TOUCHED,
      (e) => {
        handleColumnTouched(e.payload);
      },
    );
    return () => {
      unlistenTouched.then((fn) => fn());
    };
  }, [isMobile, handleColumnTouched]);

  // ネイティブオーバーレイ（Android スワイプバー）からのジェスチャー通知を受信する。
  // desktop では Rust 側がこれらのイベントを emit しないため、isMobile のときのみ購読する。
  // mobile-swipe-progress の payload は "left" | "right" | ""（"" = 進捗なし）。
  useEffect(() => {
    if (!isMobile) return;
    const unlistenNavigate = listen<string>(
      IPC_EVENTS.MOBILE_SWIPE_NAVIGATE,
      (e) => {
        const direction = e.payload;
        if (direction === "left" || direction === "right") {
          navigateColumn(direction);
        }
      },
    );
    const unlistenProgress = listen<string>(
      IPC_EVENTS.MOBILE_SWIPE_PROGRESS,
      (e) => {
        const payload = e.payload;
        setSwipeProgress(payload === "" ? null : (payload as "left" | "right"));
      },
    );
    const unlistenDoubleTap = listen(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP, () => {
      handleSwipeAreaDoubleTap();
    });
    return () => {
      unlistenNavigate.then((fn) => fn());
      unlistenProgress.then((fn) => fn());
      unlistenDoubleTap.then((fn) => fn());
    };
  }, [isMobile, navigateColumn, setSwipeProgress, handleSwipeAreaDoubleTap]);
}
