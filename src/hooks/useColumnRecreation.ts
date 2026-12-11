// src/hooks/useColumnRecreation.ts
// 単一カラムの WebView の作り直し。useColumns の内部フック
import { useCallback } from "react";
import { getTopBarHeight } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import {
  createColumnWebview,
  removeColumnWebview,
} from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { createOffscreenMobileColumnWebview } from "./columnWebviewPlacement";
import { desktopGridBounds } from "./useDesktopColumns";
import { mobileLayoutForViewport } from "./useMobileColumns";

interface MobileSelection {
  getActiveColumnId: () => string | null;
  getWindowStartId: () => string | null;
  setActiveColumn: (
    id: string,
    options?: { keepWindow?: boolean | "sameCount" },
  ) => Promise<void>;
}

/** モバイル: 画面外に作り直し、表示ペアに含まれるなら再配置して可視化する */
async function recreateMobileColumnWebview(
  column: Column,
  dataDirectory: string,
  { getActiveColumnId, getWindowStartId, setActiveColumn }: MobileSelection,
): Promise<void> {
  await createOffscreenMobileColumnWebview(
    column,
    dataDirectory,
    "recreateColumnWebview:createColumnWebview(mobile)",
  );
  // 再作成したカラムが現在の表示ペア（アクティブ or その隣）に含まれるなら
  // setActiveColumn で再配置して可視化する（2カラム時、右隣カラムの再作成でも必要）。
  // 作成の待機中に選択やカラム構成が変わりうるため、開始時ではなくこの時点の値で判定する。
  const latestActiveColumnId = getActiveColumnId();
  if (latestActiveColumnId) {
    const displayLayout = mobileLayoutForViewport(
      useAppStore.getState().columns,
      latestActiveColumnId,
      getWindowStartId(),
    );
    if (displayLayout[column.id] && displayLayout[column.id].x >= 0) {
      await setActiveColumn(latestActiveColumnId, { keepWindow: true });
    }
  }
}

interface ColumnRecreationDeps extends MobileSelection {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  dialogOpenRef: React.RefObject<boolean>;
  recalculateAllBounds: () => Promise<void>;
  hideColumnWebviews: () => Promise<void>;
}

// 単一カラムの WebView を破棄して作り直す。WebKitGTK の WebProcess が
// クラッシュ（白画面/フリーズ）した WebView を、ヘッダの再読み込みボタンや
// クラッシュ検知イベントから復旧させるために使う。
export function useColumnRecreation({
  containerRef,
  scrollbarRef,
  dialogOpenRef,
  getActiveColumnId,
  setActiveColumn,
  getWindowStartId,
  recalculateAllBounds,
  hideColumnWebviews,
}: ColumnRecreationDeps) {
  return useCallback(
    async (columnId: string) => {
      const {
        columns: currentColumns,
        accounts: currentAccounts,
        isMobile,
        topBarExpanded,
      } = useAppStore.getState();
      const column = currentColumns.find((c) => c.id === columnId);
      if (!column) return;
      const dataDirectory = await resolveColumnDataDirectory(
        column,
        currentAccounts,
      );
      if (dataDirectory === undefined) return;

      await removeColumnWebview(columnId).catch(
        logError("recreateColumnWebview:removeColumnWebview"),
      );

      // ダイアログ表示中に作り直すと新 WebView が通常座標で前面に残るため退避する。
      // ダイアログを閉じた時点で App 側の effect が正しく再配置する。
      const hideIfDialogOpen = async () => {
        if (dialogOpenRef.current) {
          await hideColumnWebviews();
        }
      };

      if (isMobile) {
        await recreateMobileColumnWebview(column, dataDirectory, {
          getActiveColumnId,
          getWindowStartId,
          setActiveColumn,
        });
        await hideIfDialogOpen();
        return;
      }

      if (!containerRef.current) {
        await hideIfDialogOpen();
        return;
      }
      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const bounds = desktopGridBounds(currentColumns, {
        containerHeight,
        scrollLeft,
        topBarHeight: getTopBarHeight(topBarExpanded),
      });
      const b = bounds[columnId];
      if (!b) {
        await hideIfDialogOpen();
        return;
      }

      await createColumnWebview(column, dataDirectory, b).catch(
        logError("recreateColumnWebview:createColumnWebview"),
      );
      // Linux ではカラムを非表示で作成するため、作成後に recalculateAllBounds で
      // 正しい座標に配置・表示する。
      await recalculateAllBounds();
      await hideIfDialogOpen();
    },
    [
      containerRef,
      scrollbarRef,
      dialogOpenRef,
      getActiveColumnId,
      setActiveColumn,
      getWindowStartId,
      recalculateAllBounds,
      hideColumnWebviews,
    ],
  );
}
