// App の設定画面まわりの配線（拡張機能の変更後の再読込・拡張機能ページを開くアカウント・設定の「適用」）
import type {
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import type { DialogState } from "@/hooks/useDialogState";
import { useExtensionPageAccountId } from "@/hooks/useExtensionPageAccountId";
import { useExtensionsReload } from "@/hooks/useExtensionsReload";
import { useSettingsApplyHandlers } from "@/hooks/useSettingsApplyHandlers";

interface UseAppSettingsHandlersArgs {
  store: Pick<AppStoreState, "accounts" | "updateGlobalSettings">;
  columnsApi: Pick<
    ColumnsController,
    | "columns"
    | "activeColumnId"
    | "handleUpdateColumn"
    | "recreateColumnWebview"
    | "recreateStaleColumns"
  >;
  setSettingsColumnId: DialogState["setSettingsColumnId"];
}

/** 設定画面から呼ぶハンドラと値。effect を持たない */
export function useAppSettingsHandlers({
  store,
  columnsApi,
  setSettingsColumnId,
}: UseAppSettingsHandlersArgs) {
  // 拡張機能の追加・削除・有効無効の変更後に全カラムを再読込する。
  const handleExtensionsChanged = useExtensionsReload();

  // 拡張機能のポップアップ / オプションを開くアカウント（アクティブカラム → 先頭カラム）
  const extensionPageAccountId = useExtensionPageAccountId(
    store.accounts,
    columnsApi.columns,
    columnsApi.activeColumnId,
  );

  // カラム個別設定・全体設定の「適用」処理をまとめたフック。
  const { handleApplySettings, handleApplyGlobalSettings } =
    useSettingsApplyHandlers({
      handleUpdateColumn: columnsApi.handleUpdateColumn,
      setSettingsColumnId,
      updateGlobalSettings: store.updateGlobalSettings,
      recreateColumnWebview: columnsApi.recreateColumnWebview,
      recreateStaleColumns: columnsApi.recreateStaleColumns,
    });

  return {
    handleExtensionsChanged,
    extensionPageAccountId,
    handleApplySettings,
    handleApplyGlobalSettings,
  };
}

export type AppSettingsHandlers = ReturnType<typeof useAppSettingsHandlers>;
