// src/hooks/useColumns.ts
// モバイル/デスクトップ実装（useMobileColumns / useDesktopColumns）を組み合わせるファサード
import { useCallback, useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { moveGroup } from "../lib/columnOrder";
import { useAppStore } from "../store/useAppStore";
import type { Column } from "../types";
import type { AppStoreState } from "./appControllerTypes";
import { evacuateColumnWebviews } from "./columnWebviewPlacement";
import { useColumnAddition } from "./useColumnAddition";
import { useColumnRecreation } from "./useColumnRecreation";
import { useColumnRemoval } from "./useColumnRemoval";
import { useColumnSuspension } from "./useColumnSuspension";
import { useDesktopColumnVisibility } from "./useColumnVisibility";
import { useColumnWebviewRebuild } from "./useColumnWebviewRebuild";
import { useDesktopColumns } from "./useDesktopColumns";
import { useMobileColumns } from "./useMobileColumns";

/** 未読数など、カラムの操作に使わない状態の変化で再描画しないよう、使う項目だけを選ぶ */
const selectColumnsState = (s: AppStoreState) => ({
  columns: s.columns,
  accounts: s.accounts,
  addColumn: s.addColumn,
  removeColumn: s.removeColumn,
  updateColumn: s.updateColumn,
});

/** TopBar の D&D による列グループの並び替え（gridCol の再配分・永続化・WebView 再配置） */
function useMoveColumnGroup(recalculateAllBounds: () => Promise<void>) {
  return useCallback(
    async (fromIdx: number, toIdx: number) => {
      const { columns: current, replaceColumns } = useAppStore.getState();
      const next = moveGroup(current, fromIdx, toIdx);
      // 同一位置・範囲外は moveGroup が入力をそのまま返す
      if (next === current) return;
      replaceColumns(next);
      await recalculateAllBounds();
    },
    [recalculateAllBounds],
  );
}

export function useColumns() {
  const { columns, accounts, addColumn, removeColumn, updateColumn } =
    useAppStore(useShallow(selectColumnsState));
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<HTMLDivElement>(null); // 下部スクロールバーコンテナ
  // ダイアログが開いている間はリサイズによる WebView 再配置を抑制するためのフラグ
  const dialogOpenRef = useRef(false);
  // useMobileColumns は recreateColumnWebview より先に呼ぶ必要があるため ref 経由で渡す
  const recreateColumnWebviewRef = useRef<
    ((columnId: string) => Promise<void>) | null
  >(null);

  const {
    activeColumnId,
    getActiveColumnId,
    setActiveColumnIdState,
    swipeState,
    setActiveColumn,
    selectColumn,
    getWindowStartId,
    navigateColumn,
    setSwipeProgress,
    restoreMobileColumns,
  } = useMobileColumns(dialogOpenRef, recreateColumnWebviewRef);

  const {
    columnBounds,
    setColumnBounds,
    recalculateAllBounds,
    restoreDesktopColumns,
    handleScrollbarScroll,
  } = useDesktopColumns({
    containerRef,
    scrollbarRef,
    dialogOpenRef,
    activeColumnId,
    setActiveColumn,
  });

  useDesktopColumnVisibility({ columnBounds, containerRef, dialogOpenRef });

  // 全カラムの作成。作り直しのキューの中から呼ぶ
  const createAllColumns = useCallback(
    async (topBarHeight: number, onReady?: () => void) => {
      if (!containerRef.current) return;
      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const {
        columns: currentColumns,
        accounts: currentAccounts,
        isMobile,
      } = useAppStore.getState();

      if (isMobile) {
        await restoreMobileColumns(currentColumns, currentAccounts, onReady);
        return;
      }

      await restoreDesktopColumns(
        currentColumns,
        currentAccounts,
        containerHeight,
        scrollLeft,
        topBarHeight,
      );
    },
    [restoreMobileColumns, restoreDesktopColumns],
  );

  // カラム追加
  const handleAddColumn = useColumnAddition({
    containerRef,
    scrollbarRef,
    accounts,
    addColumn,
    setActiveColumn,
    setColumnBounds,
  });

  // ダイアログ表示時に全カラムWebViewをオフスクリーンへ退避（native WebViewはz-indexを無視するため）
  const hideColumnWebviews = useCallback(
    () => evacuateColumnWebviews(columnBounds, containerRef),
    [columnBounds],
  );

  // カラム削除
  const handleRemoveColumn = useColumnRemoval({
    removeColumn,
    recalculateAllBounds,
    activeColumnId,
    setActiveColumn,
    setActiveColumnIdState,
    getWindowStartId,
  });

  const handleMoveColumnGroup = useMoveColumnGroup(recalculateAllBounds);

  // カラム更新（設定変更）
  const handleUpdateColumn = useCallback(
    (id: string, patch: Partial<Column>) => {
      updateColumn(id, patch);
    },
    [updateColumn],
  );

  const setDialogOpen = useCallback((open: boolean) => {
    dialogOpenRef.current = open;
  }, []);

  const recreateColumnWebview = useColumnRecreation({
    containerRef,
    scrollbarRef,
    dialogOpenRef,
    getActiveColumnId,
    setActiveColumn,
    getWindowStartId,
    recalculateAllBounds,
    hideColumnWebviews,
  });

  useEffect(() => {
    recreateColumnWebviewRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  const { openColumnWebview, wakeColumn } = useColumnSuspension({
    columnBounds,
    dialogOpenRef,
    recreateColumnWebview,
  });

  const {
    restoreColumns,
    recreateStaleColumns,
    recreateAllWebviews,
    loadPresetAndRecreateWebviews,
    replaceColumnsAndRecreateWebviews,
  } = useColumnWebviewRebuild({
    dialogOpenRef,
    createAllColumns,
    hideColumnWebviews,
    recreateColumnWebview,
  });

  return {
    columns,
    columnBounds,
    containerRef,
    scrollbarRef,
    restoreColumns,
    handleAddColumn,
    handleRemoveColumn,
    handleMoveColumnGroup,
    handleUpdateColumn,
    recalculateAllBounds,
    hideColumnWebviews,
    handleScrollbarScroll,
    activeColumnId,
    swipeState,
    setActiveColumn,
    selectColumn,
    navigateColumn,
    setSwipeProgress,
    setDialogOpen,
    recreateAllWebviews,
    recreateColumnWebview: openColumnWebview,
    wakeColumn,
    recreateStaleColumns,
    loadPresetAndRecreateWebviews,
    replaceColumnsAndRecreateWebviews,
  };
}
