// src/hooks/useColumnRemoval.ts
// カラム削除（WebView 破棄・external カラムの保存先削除・削除後の再配置）。useColumns の内部フック
import { useCallback, useEffect } from "react";
import i18n from "@/i18n";
import { sortByOrder } from "@/lib/columnOrder";
import { currentPlatformName } from "@/lib/extensionsSupport";
import { logError } from "@/lib/log";
import { removeColumnWebview } from "@/services/columnWebview";
import {
  deleteExternalColumnData,
  isExternalColumn,
  needsLaterDeletion,
  resolveColumnDataDirectory,
} from "@/services/externalColumn";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { showAccountNotice } from "./accountNoticeChannel";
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

function showDeletionFailure(): void {
  showAccountNotice({
    title: i18n.t("columns:notice.removeFailedTitle"),
    // Linux の設定画面は、この起動で手放したフォルダを再実行の対象に出さない
    message:
      currentPlatformName() === "linux"
        ? i18n.t("columns:notice.removeFailedRetryOnLaunchMessage")
        : i18n.t("columns:notice.removeFailedMessage"),
  });
}

/**
 * external カラム専用の保存先ディレクトリを、WebView を破棄してから削除する
 * （WebView がフォルダを使用中のため）。消せなければ利用者に知らせる。
 * カラムは先にストアから外れているので、途中でアプリが終了しても次回起動時に削除できるよう、
 * 削除予定に載せてから始め、消せたら外す。
 * カラムを外した設定を保存できていなければ、次の起動で戻ってくるので消さない（予定に残し、後で消す）。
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
  if (!(await useAppStore.getState().ensureSettingsSaved())) return;
  // 待つ間にプリセットの読み込みで戻ったカラムのデータは消さない
  if (isColumnInStore(column.id)) return;
  try {
    const { directory: target, outcome } = await deleteExternalColumnData(
      column.id,
    );
    if (needsLaterDeletion(outcome)) addPendingDataDirectoryDeletion(target);
    if (outcome === "deleted") {
      setPendingDataDirectoryDeletions((dirs) =>
        dirs.filter((d) => d !== target),
      );
    }
    if (outcome === "failed") showDeletionFailure();
  } catch (e) {
    logError("handleRemoveColumn:deleteExternalColumnData")(e);
    showDeletionFailure();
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
