// src/hooks/useColumns.ts
// モバイル/デスクトップ実装（useMobileColumns / useDesktopColumns）を組み合わせるファサード
import { useCallback, useEffect, useRef } from "react";
import { OFFSCREEN } from "../constants/ipc";
import { isColumnBuildStale } from "../lib/columnBuildRegistry";
import { moveGroup } from "../lib/columnOrder";
import { getHeaderHeight, getTopBarHeight } from "../lib/gridLayout";
import { logError } from "../lib/log";
import {
  createColumnWebview,
  removeColumnWebview,
  resizeColumnWebview,
} from "../services/columnWebview";
import {
  deleteExternalColumnData,
  isExternalColumn,
  resolveColumnDataDirectory,
} from "../services/externalColumn";
import { useAppStore } from "../store/useAppStore";
import type { Column } from "../types";
import { desktopGridBounds, useDesktopColumns } from "./useDesktopColumns";
import { mobileLayoutForViewport, useMobileColumns } from "./useMobileColumns";

// グリッド座標計算は src/lib/gridLayout.ts へ移動した。既存 import 互換のため re-export する。
export {
  getHeaderHeight,
  getScrollbarHeight,
  getMobileTabBarHeight,
  getTopBarHeight,
  calculateGridBounds,
} from "../lib/gridLayout";
export type { ColumnBounds } from "../lib/gridLayout";

// モバイルの新規カラム WebView を画面外（非表示）で作成する。
// handleAddColumn / recreateColumnWebview の mobile 分岐から共通利用する。
// logTag は呼び出し元ごとの logError タグ文字列（呼び出し元の識別を維持するため引数で渡す）。
async function createOffscreenMobileColumnWebview(
  column: Column,
  dataDirectory: string,
  logTag: string,
): Promise<void> {
  const offscreenLayout = mobileLayoutForViewport([column], null);
  await createColumnWebview(
    column,
    dataDirectory,
    offscreenLayout[column.id],
  ).catch(logError(logTag));
}

export function useColumns() {
  const { columns, accounts, addColumn, removeColumn, updateColumn } =
    useAppStore();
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

  const restoreColumns = useCallback(
    async (topBarHeight: number) => {
      if (!containerRef.current) return;
      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const {
        columns: currentColumns,
        accounts: currentAccounts,
        isMobile,
      } = useAppStore.getState();

      if (isMobile) {
        await restoreMobileColumns(currentColumns, currentAccounts);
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
  const handleAddColumn = useCallback(
    // store へ追加できたら true、追加前に中断したら false を返す
    async (column: Column): Promise<boolean> => {
      if (!containerRef.current) return false;
      const dataDirectory = await resolveColumnDataDirectory(column, accounts);
      if (dataDirectory === undefined) return false;

      addColumn(column);

      const { isMobile } = useAppStore.getState();
      if (isMobile) {
        // 追加カラムは非表示で作成する（activeColumnId: null なので必ず画面外 bounds になる）
        await createOffscreenMobileColumnWebview(
          column,
          dataDirectory,
          "handleAddColumn:createColumnWebview(mobile)",
        );
        // 追加したカラムを常にアクティブにする
        await setActiveColumn(column.id);
        return true;
      }

      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const { topBarExpanded, columns: updatedColumns } =
        useAppStore.getState();
      const topBarHeight = getTopBarHeight(topBarExpanded);

      const bounds = desktopGridBounds(updatedColumns, {
        containerHeight,
        scrollLeft,
        topBarHeight,
      });

      setColumnBounds(bounds);
      const b = bounds[column.id];
      if (!b) return true;

      await createColumnWebview(column, dataDirectory, b).catch(
        logError("handleAddColumn:createColumnWebview"),
      );
      return true;
    },
    [accounts, addColumn, setActiveColumn, setColumnBounds],
  );

  // ダイアログ表示時に全カラムWebViewをオフスクリーンへ退避（native WebViewはz-indexを無視するため）
  const hideColumnWebviews = useCallback(async () => {
    const { columns: currentColumns, isMobile } = useAppStore.getState();
    const mobileLayout = isMobile
      ? mobileLayoutForViewport(currentColumns, null)
      : null;
    await Promise.all(
      currentColumns.map((col) =>
        resizeColumnWebview(
          col.id,
          mobileLayout
            ? mobileLayout[col.id]
            : {
                x: OFFSCREEN.DESKTOP_X,
                y:
                  getTopBarHeight(useAppStore.getState().topBarExpanded) +
                  getHeaderHeight(),
                width: col.width,
                // height を極小値（1px 等）に圧縮すると、退避先が画面外(x=-9999)でも
                // X.com 側の仮想リストが復元後に再描画されなくなる副作用があるため、
                // 直近の実際の高さを維持したまま退避する。
                height:
                  columnBounds[col.id]?.height ??
                  containerRef.current?.clientHeight ??
                  600,
              },
        ).catch(() => {}),
      ),
    );
  }, [columnBounds]);

  // カラム削除
  const handleRemoveColumn = useCallback(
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
        // external カラム専用の保存先ディレクトリは WebView 破棄後に削除する
        // （WebView がフォルダを使用中のため）。失敗してもログのみ。
        const undeleted = await deleteExternalColumnData(columnId).catch(
          (e) => {
            logError("handleRemoveColumn:deleteExternalColumnData")(e);
            return null;
          },
        );
        if (undeleted) {
          // 再試行しても消せなかったフォルダは次回起動時に削除する
          useAppStore.getState().addPendingDataDirectoryDeletion(undeleted);
        }
      }
      removeColumn(columnId);
      const { columns: remainingColumns } = useAppStore.getState();
      if (isMobile) {
        if (activeColumnId === columnId) {
          const next = [...remainingColumns].sort(
            (a, b) => a.order - b.order,
          )[0];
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

  // TopBar の D&D による列グループの並び替え（gridCol の再配分・永続化・WebView 再配置）
  const handleMoveColumnGroup = useCallback(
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

  // 単一カラムの WebView を破棄して作り直す。WebKitGTK の WebProcess が
  // クラッシュ（白画面/フリーズ）した WebView を、ヘッダの再読み込みボタンや
  // クラッシュ検知イベントから復旧させるために使う。
  const recreateColumnWebview = useCallback(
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
          if (displayLayout[columnId] && displayLayout[columnId].x >= 0) {
            await setActiveColumn(latestActiveColumnId, { keepWindow: true });
          }
        }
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
      getActiveColumnId,
      setActiveColumn,
      getWindowStartId,
      recalculateAllBounds,
      hideColumnWebviews,
    ],
  );

  useEffect(() => {
    recreateColumnWebviewRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  useEffect(() => {
    recreateColumnWebviewRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  // 構築後に埋め込み設定が変わったカラムだけを、直列に作り直す。
  // 対象はループ開始時点で確定する（再構築中にレジストリが更新されるため）。
  const recreateStaleColumns = useCallback(async () => {
    const { columns: currentColumns, globalSettings } = useAppStore.getState();
    const staleColumns = currentColumns.filter((c) =>
      isColumnBuildStale(c, globalSettings),
    );
    for (const column of staleColumns) {
      await recreateColumnWebview(column.id);
    }
  }, [recreateColumnWebview]);

  // 指定カラム群の WebView をすべて破棄する（remove_column_webview の失敗は握りつぶす）
  const removeWebviewsOf = useCallback(async (cols: Column[]) => {
    for (const column of cols) {
      await removeColumnWebview(column.id).catch(
        logError("removeWebviewsOf:removeColumnWebview"),
      );
    }
  }, []);

  // store の現在の columns から WebView を作り直す（作成後の退避判定を含む）
  const rebuildWebviews = useCallback(async () => {
    const { topBarExpanded } = useAppStore.getState();
    await restoreColumns(getTopBarHeight(topBarExpanded));
    // ダイアログ表示中（再認証や GlobalSettings の全再読込など）に呼ばれた場合、
    // restoreColumns は列 WebView を通常座標に表示してしまう。native WebView は
    // z-index を無視するため、そのままだと TopBar やダイアログの前面に居座り操作
    // 不能になる。ダイアログを閉じた時点で App 側の anyDialogOpen effect が
    // recalculateAllBounds で正しく再表示するので、ここでは退避状態を維持する。
    if (dialogOpenRef.current) {
      await hideColumnWebviews();
    }
  }, [restoreColumns, hideColumnWebviews]);

  const recreateAllWebviews = useCallback(async () => {
    const { columns: currentColumns } = useAppStore.getState();
    await removeWebviewsOf(currentColumns);
    await rebuildWebviews();
  }, [removeWebviewsOf, rebuildWebviews]);

  // プリセットを読み込み、差し替え前の全カラムの WebView を破棄したうえで
  // プリセット側のカラムの WebView を作り直す。同じ id のカラムがあっても
  // 一度破棄してから作り直すため、プリセット側の設定で確実に再作成される。
  const loadPresetAndRecreateWebviews = useCallback(
    async (presetId: string) => {
      const { columns: before, globalSettings } = useAppStore.getState();
      if (!(globalSettings.presets ?? []).some((p) => p.id === presetId)) {
        return;
      }
      await removeWebviewsOf(before);
      useAppStore.getState().loadPreset(presetId);
      await rebuildWebviews();
    },
    [removeWebviewsOf, rebuildWebviews],
  );

  // バックアップ復元: 現在の全カラムの WebView を破棄し、apply でストアを置換（保存はしない）してから
  // 置換後のカラムの WebView を作り直す。置換前に旧 id の WebView を必ず破棄する（id が変わるため）。
  const replaceColumnsAndRecreateWebviews = useCallback(
    async (apply: () => void) => {
      const { columns: before } = useAppStore.getState();
      await removeWebviewsOf(before);
      apply();
      await rebuildWebviews();
    },
    [removeWebviewsOf, rebuildWebviews],
  );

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
    recreateColumnWebview,
    recreateStaleColumns,
    loadPresetAndRecreateWebviews,
    replaceColumnsAndRecreateWebviews,
  };
}
