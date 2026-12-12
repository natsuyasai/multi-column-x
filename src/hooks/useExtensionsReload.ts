import { useCallback, useRef } from "react";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { evalInColumn } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";

/**
 * 拡張機能の追加・削除・有効無効の変更後に全カラムを再読込するコールバックを返す。
 * 拡張機能は次のナビゲーションから効くため、スクロール先頭＋更新ではなくページ自体を再読込する。
 * 再読込の送信中に重ねて呼ばれても二重には送らない。
 */
export function useExtensionsReload(): () => void {
  const extensionsReloadingRef = useRef(false);
  const handleExtensionsChanged = useCallback(async () => {
    if (extensionsReloadingRef.current) return;
    extensionsReloadingRef.current = true;
    try {
      const { columns: currentColumns } = useAppStore.getState();
      await Promise.all(
        currentColumns.map((col) =>
          evalInColumn(col.id, WEBVIEW_SCRIPTS.RELOAD_PAGE),
        ),
      );
    } finally {
      extensionsReloadingRef.current = false;
    }
  }, []);
  return useCallback(() => {
    void handleExtensionsChanged();
  }, [handleExtensionsChanged]);
}
