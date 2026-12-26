import { useCallback, useRef } from "react";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { BULK_LOAD_GAP_MS } from "@/lib/autoReloadScheduler";
import { runSeriallyWithInterval } from "@/lib/serialRunner";
import { evalInColumn } from "@/services/columnWebview";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";

/**
 * 拡張機能の追加・削除・有効無効の変更後に全カラムを再読込するコールバックを返す。
 * 拡張機能は次のナビゲーションから効くため、スクロール先頭＋更新ではなくページ自体を再読込する。
 * 再読込の途中で重ねて呼ばれたら、同時には送らず、終わった後にまとめて 1 周だけやり直す
 * （既に再読込したカラムには、後からの変更が効いていないため）。
 */
export function useExtensionsReload(): () => void {
  const extensionsReloadingRef = useRef(false);
  const requestedAgainRef = useRef(false);
  const handleExtensionsChanged = useCallback(async () => {
    if (extensionsReloadingRef.current) {
      requestedAgainRef.current = true;
      return;
    }
    extensionsReloadingRef.current = true;
    try {
      // 1 件の失敗で残りのカラムの再読込を止めない。最初の失敗は最後に投げ直す。
      const failures: unknown[] = [];
      const reloadAll = () =>
        runSeriallyWithInterval(
          useAppStore.getState().columns,
          async (col) => {
            // 順番が来るまでに削除されたカラムには送らない（待たずに次へ）
            if (!isColumnInStore(col.id)) return false;
            await evalInColumn(col.id, WEBVIEW_SCRIPTS.RELOAD_PAGE).catch(
              (e) => {
                failures.push(e);
              },
            );
          },
          BULK_LOAD_GAP_MS,
        );
      await reloadAll();
      while (requestedAgainRef.current) {
        // 周の間も一斉読み込みの間隔を保つ
        await new Promise((resolve) => setTimeout(resolve, BULK_LOAD_GAP_MS));
        requestedAgainRef.current = false;
        await reloadAll();
      }
      if (failures.length > 0) throw failures[0];
    } finally {
      extensionsReloadingRef.current = false;
    }
  }, []);
  return useCallback(() => {
    void handleExtensionsChanged();
  }, [handleExtensionsChanged]);
}
