// 画面外のカラムの休止（Linux のデスクトップのみ）。useColumns の内部フック
import { platform } from "@tauri-apps/plugin-os";
import { useCallback, useEffect, useRef } from "react";
import type { ColumnBounds } from "@/lib/gridLayout";
import {
  startColumnSuspension,
  wakeColumn,
  type ColumnSuspension,
} from "@/services/columnSuspender";
import { useAppStore } from "@/store/useAppStore";
import { isColumnSuspended } from "@/store/useColumnSuspendStore";
import {
  isColumnRebuildRunning,
  subscribeColumnRebuildStart,
} from "./columnRebuildQueue";

interface ColumnSuspensionArgs {
  columnBounds: Readonly<Record<string, ColumnBounds>>;
  dialogOpenRef: React.RefObject<boolean>;
  recreateColumnWebview: (columnId: string) => Promise<void>;
}

function isLinuxDesktop(isMobile: boolean): boolean {
  try {
    return !isMobile && platform() === "linux";
  } catch {
    return false;
  }
}

/**
 * 設定の有効・無効は実行側が毎回読む（オフにした後も、休止中のカラムを順に開き直すため
 * 実行は止めない）。columnBounds の effect は表示中のカラム集合を更新する effect より後に置く。
 */
export function useColumnSuspension({
  columnBounds,
  dialogOpenRef,
  recreateColumnWebview,
}: ColumnSuspensionArgs) {
  const isMobile = useAppStore((s) => s.isMobile);
  const recreateRef = useRef(recreateColumnWebview);
  const suspensionRef = useRef<ColumnSuspension | null>(null);

  useEffect(() => {
    recreateRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  useEffect(() => {
    if (!isLinuxDesktop(isMobile)) return;
    const suspension = startColumnSuspension({
      recreate: (columnId) => recreateRef.current(columnId),
      isDialogOpen: () => dialogOpenRef.current,
      isRebuilding: isColumnRebuildRunning,
      subscribeRebuildStart: subscribeColumnRebuildStart,
    });
    suspensionRef.current = suspension;
    return () => {
      suspension.stop();
      suspensionRef.current = null;
    };
  }, [isMobile, dialogOpenRef]);

  useEffect(() => {
    suspensionRef.current?.notifyLayoutChanged();
  }, [columnBounds]);

  /** カラムの作り直し。休止中のカラムは、開き直しの状態を記録しながら作る */
  const openColumnWebview = useCallback(
    (columnId: string) =>
      isColumnSuspended(columnId)
        ? wakeColumn(columnId)
        : recreateColumnWebview(columnId),
    [recreateColumnWebview],
  );

  return { openColumnWebview, wakeColumn };
}
