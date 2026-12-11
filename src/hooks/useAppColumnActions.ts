// App のカラム・アカウント操作ハンドラ（ページ再読み込み・タブ操作・カラム追加・配置／既定値の適用など）
import { useCallback } from "react";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import type {
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import type { DialogState } from "@/hooks/useDialogState";
import { reloadColumnOrRecreate } from "@/services/columnReload";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";

interface UseAppColumnActionsArgs {
  store: AppStoreState;
  columnsApi: ColumnsController;
  dialogs: DialogState;
  jumpToColumnWhenReady: (columnId: string) => void;
}

function useReloadPage(
  recreateColumnWebview: ColumnsController["recreateColumnWebview"],
) {
  return useCallback(
    async (columnId: string) => {
      // デスクトップ（特に Linux）では WebProcess クラッシュで location.reload が
      // 効かない白画面に陥るため、WebView 自体を作り直して復旧する。
      // モバイル（Android ネイティブ WebView）は通常ページ再読み込みで十分だが、
      // location.reload は構築時の init script を再実行するため、埋め込み設定が
      // 変わっている（stale）場合と、描画プロセスの異常終了で WebView を失った
      // カラム（eval の宛先が無い）は WebView を再構築する。
      if (useAppStore.getState().isMobile) {
        await reloadColumnOrRecreate(
          columnId,
          WEBVIEW_SCRIPTS.RELOAD_PAGE,
          recreateColumnWebview,
        );
      } else {
        await recreateColumnWebview(columnId);
      }
    },
    [recreateColumnWebview],
  );
}

function useAddColumnConfirmed(
  handleAddColumn: ColumnsController["handleAddColumn"],
  setShowAddColumn: DialogState["setShowAddColumn"],
  jumpToColumnWhenReady: (columnId: string) => void,
) {
  return useCallback(
    (column: Column) => {
      const added = handleAddColumn(column);
      setShowAddColumn(false);
      // デスクトップでは追加成功後に新カラムへ横スクロールする（mobile は追加時にアクティブ化済み）
      void added.then((ok) => {
        if (ok && !useAppStore.getState().isMobile) {
          jumpToColumnWhenReady(column.id);
        }
      });
    },
    [handleAddColumn, setShowAddColumn, jumpToColumnWhenReady],
  );
}

function useColumnLayoutActions(
  columns: Column[],
  replaceColumns: AppStoreState["replaceColumns"],
  columnsApi: ColumnsController,
) {
  const { recalculateAllBounds, recreateStaleColumns } = columnsApi;
  const handleApplyLayout = useCallback(
    (updatedColumns: Column[]) => {
      replaceColumns(updatedColumns);
      recalculateAllBounds();
    },
    [replaceColumns, recalculateAllBounds],
  );

  const handleApplyColumnDefaults = useCallback(
    (patch: Partial<Column["settings"]>) => {
      replaceColumns(
        columns.map((col) => ({
          ...col,
          settings: { ...col.settings, ...patch },
        })),
      );
      void recreateStaleColumns();
    },
    [columns, replaceColumns, recreateStaleColumns],
  );
  return { handleApplyLayout, handleApplyColumnDefaults };
}

/** カラム・アカウント操作のハンドラ。effect を持たない */
export function useAppColumnActions({
  store,
  columnsApi,
  dialogs,
  jumpToColumnWhenReady,
}: UseAppColumnActionsArgs) {
  const { topBarExpanded, setTopBarExpanded, updateGlobalSettings } = store;
  const { hideColumnWebviews, recreateColumnWebview } = columnsApi;
  const { setTabActionColumnId } = dialogs;

  const handleToggleTopBar = useCallback(() => {
    setTopBarExpanded(!topBarExpanded);
  }, [topBarExpanded, setTopBarExpanded]);

  const handleReloadPage = useReloadPage(recreateColumnWebview);

  const handleTabAction = useCallback(
    async (columnId: string) => {
      await hideColumnWebviews();
      setTabActionColumnId(columnId);
    },
    [hideColumnWebviews, setTabActionColumnId],
  );

  const handleSetDefaultAccount = useCallback(
    (id: string) => {
      updateGlobalSettings({ defaultAccountId: id });
    },
    [updateGlobalSettings],
  );

  const handleAddColumnConfirmed = useAddColumnConfirmed(
    columnsApi.handleAddColumn,
    dialogs.setShowAddColumn,
    jumpToColumnWhenReady,
  );

  const { handleApplyLayout, handleApplyColumnDefaults } =
    useColumnLayoutActions(
      columnsApi.columns,
      store.replaceColumns,
      columnsApi,
    );

  return {
    handleToggleTopBar,
    handleReloadPage,
    handleTabAction,
    handleSetDefaultAccount,
    handleAddColumnConfirmed,
    handleApplyLayout,
    handleApplyColumnDefaults,
  };
}

export type AppColumnActions = ReturnType<typeof useAppColumnActions>;
