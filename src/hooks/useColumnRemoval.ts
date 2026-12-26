// src/hooks/useColumnRemoval.ts
// カラム削除（WebView 破棄・external カラムの保存先削除・削除後の再配置）。useColumns の内部フック
import { useCallback, useEffect } from "react";
import { sortByOrder } from "@/lib/columnOrder";
import { logError } from "@/lib/log";
import { removeColumnWebview } from "@/services/columnWebview";
import {
  deleteExternalColumnData,
  isExternalColumn,
} from "@/services/externalColumn";
import { useAppStore } from "@/store/useAppStore";
import { mobileLayoutForViewport } from "./useMobileColumns";

type ColumnsRemovingListener = (removedIds: string[]) => void;
const columnsRemovingListeners = new Set<ColumnsRemovingListener>();

/**
 * このフックを通さずにカラムをまとめて削除するとき（アカウント削除）に、削除の前に呼ぶ。
 * 選択中カラムは useColumns 側の state で、呼び出し元の useAccounts からは届かないため。
 */
export function notifyColumnsRemoving(removedIds: string[]): void {
  columnsRemovingListeners.forEach((listener) => listener(removedIds));
}

/**
 * モバイルで選択中カラムがまとめて削除されるときに、次のカラムを選ぶ。
 * アカウント管理ダイアログが開いたままなので配置はしない（閉じたときの再配置に任せる）。
 */
function useReselectOnColumnsRemoving(
  activeColumnId: string | null,
  setActiveColumnIdState: (id: string | null) => void,
): void {
  useEffect(() => {
    const listener: ColumnsRemovingListener = (removedIds) => {
      const { isMobile, columns } = useAppStore.getState();
      if (!isMobile || !activeColumnId) return;
      if (!removedIds.includes(activeColumnId)) return;
      const remaining = columns.filter((c) => !removedIds.includes(c.id));
      setActiveColumnIdState(sortByOrder(remaining)[0]?.id ?? null);
    };
    columnsRemovingListeners.add(listener);
    return () => {
      columnsRemovingListeners.delete(listener);
    };
  }, [activeColumnId, setActiveColumnIdState]);
}

interface ColumnRemovalDeps {
  removeColumn: (id: string) => void;
  recalculateAllBounds: () => Promise<void>;
  activeColumnId: string | null;
  setActiveColumn: (id: string) => Promise<void>;
  setActiveColumnIdState: (id: string | null) => void;
  getWindowStartId: () => string | null;
}

/**
 * external カラム専用の保存先ディレクトリを削除する（WebView 破棄後に呼ぶこと。
 * WebView がフォルダを使用中のため）。失敗してもログのみ。
 */
async function deleteExternalColumnDataOf(columnId: string): Promise<void> {
  const undeleted = await deleteExternalColumnData(columnId).catch((e) => {
    logError("handleRemoveColumn:deleteExternalColumnData")(e);
    return null;
  });
  if (undeleted) {
    // 再試行しても消せなかったフォルダは次回起動時に削除する
    useAppStore.getState().addPendingDataDirectoryDeletion(undeleted);
  }
}

export function useColumnRemoval({
  removeColumn,
  recalculateAllBounds,
  activeColumnId,
  setActiveColumn,
  setActiveColumnIdState,
  getWindowStartId,
}: ColumnRemovalDeps) {
  useReselectOnColumnsRemoving(activeColumnId, setActiveColumnIdState);

  return useCallback(
    async (columnId: string) => {
      const { isMobile, columns: columnsBeforeRemoval } =
        useAppStore.getState();

      const removedColumn = columnsBeforeRemoval.find((c) => c.id === columnId);

      // 削除カラムが現在の表示ペア（アクティブ or その隣）に含まれていたかを、
      // 削除前のカラム構成で判定する。removeColumn 後だと右隣の判定基準が
      // ずれるため、必ず removeColumn 呼び出し前に計算する（recreateColumnWebview
      // と同じ判定パターン）。
      const wasInDisplayPair =
        isMobile &&
        activeColumnId != null &&
        activeColumnId !== columnId &&
        mobileLayoutForViewport(
          columnsBeforeRemoval,
          activeColumnId,
          getWindowStartId(),
        )[columnId]?.x >= 0;

      await removeColumnWebview(columnId).catch(
        logError("handleRemoveColumn:removeColumnWebview"),
      );
      if (removedColumn && isExternalColumn(removedColumn)) {
        await deleteExternalColumnDataOf(columnId);
      }
      removeColumn(columnId);
      const { columns: remainingColumns } = useAppStore.getState();
      if (isMobile) {
        if (activeColumnId === columnId) {
          const next = sortByOrder(remainingColumns)[0];
          if (next) {
            await setActiveColumn(next.id);
          } else {
            setActiveColumnIdState(null);
          }
        } else if (wasInDisplayPair && activeColumnId) {
          // 削除したのは非アクティブな表示ペア相手（2カラム時の右隣）。
          // アクティブ列はそのまま、新しい隣を表示させるため再配置する。
          await setActiveColumn(activeColumnId);
        }
        return;
      }
      await recalculateAllBounds();
    },
    [
      removeColumn,
      recalculateAllBounds,
      activeColumnId,
      setActiveColumn,
      setActiveColumnIdState,
      getWindowStartId,
    ],
  );
}
