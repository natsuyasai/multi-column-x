// src/hooks/useColumnRemoval.ts
// カラム削除（WebView 破棄・external カラムの保存先削除・削除後の再配置）。useColumns の内部フック
import { useCallback } from "react";
import { sortByOrder } from "@/lib/columnOrder";
import { logError } from "@/lib/log";
import { removeColumnWebview } from "@/services/columnWebview";
import {
  deleteExternalColumnData,
  isExternalColumn,
  resolveColumnDataDirectory,
} from "@/services/externalColumn";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { mobileLayoutForViewport } from "./useMobileColumns";

interface ColumnRemovalDeps {
  removeColumn: (id: string) => void;
  recalculateAllBounds: () => Promise<void>;
  activeColumnId: string | null;
  setActiveColumn: (id: string) => Promise<void>;
  setActiveColumnIdState: (id: string | null) => void;
  getWindowStartId: () => string | null;
}

/**
 * external カラム専用の保存先ディレクトリを、WebView を破棄してから削除する
 * （WebView がフォルダを使用中のため）。失敗してもログのみ。
 * カラムは先にストアから外れているので、途中でアプリが終了しても次回起動時に削除できるよう、
 * 削除予定に載せてから始め、消せたら外す。
 */
async function deleteExternalData(
  column: Column,
  webviewDestroyed: Promise<void>,
): Promise<void> {
  const { addPendingDataDirectoryDeletion, setPendingDataDirectoryDeletions } =
    useAppStore.getState();
  const directory = await resolveColumnDataDirectory(column, []).catch((e) => {
    logError("handleRemoveColumn:resolveColumnDataDirectory")(e);
    return undefined;
  });
  if (directory) addPendingDataDirectoryDeletion(directory);
  await webviewDestroyed;
  try {
    const undeleted = await deleteExternalColumnData(column.id);
    if (undeleted) {
      // 再試行しても消せなかったフォルダは次回起動時に削除する
      addPendingDataDirectoryDeletion(undeleted);
    } else if (directory) {
      setPendingDataDirectoryDeletions((dirs) =>
        dirs.filter((d) => d !== directory),
      );
    }
  } catch (e) {
    logError("handleRemoveColumn:deleteExternalColumnData")(e);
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

      // 破棄（作成中なら作成の完了）を待たずにストアから外す。ストアに無いカラムは作成されないので、
      // 待つ間に順次作成や作り直しがこのカラムを作り直すことも無い。
      const webviewDestroyed = removeColumnWebview(columnId).catch(
        logError("handleRemoveColumn:removeColumnWebview"),
      );
      removeColumn(columnId);
      const { columns: remainingColumns } = useAppStore.getState();
      const placeRemainingMobileColumns = async () => {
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
      };
      // フォルダの削除は再試行に時間がかかりうるため、残りのカラムの配置を待たせない。
      const destroyed =
        removedColumn && isExternalColumn(removedColumn)
          ? deleteExternalData(removedColumn, webviewDestroyed)
          : webviewDestroyed;
      if (isMobile) {
        await placeRemainingMobileColumns();
      } else {
        await recalculateAllBounds();
      }
      await destroyed;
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
