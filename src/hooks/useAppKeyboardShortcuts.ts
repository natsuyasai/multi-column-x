// App のキーボードショートカットの配線
import type { AppColumnActions } from "@/hooks/useAppColumnActions";
import type { AppDialogHandlers } from "@/hooks/useAppDialogHandlers";
import type { useColumnNavigation } from "@/hooks/useColumnNavigation";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import type { usePopupWindowHandlers } from "@/hooks/usePopupWindowHandlers";

interface UseAppKeyboardShortcutsArgs {
  popup: Pick<ReturnType<typeof usePopupWindowHandlers>, "handleComposeTweet">;
  dialogHandlers: Pick<
    AppDialogHandlers,
    | "handleOpenLinkPopup"
    | "handleOpenAddColumnDialog"
    | "handleOpenAccountManager"
    | "handleOpenAppSettings"
    | "handleToggleShortcutHelp"
  >;
  actions: Pick<AppColumnActions, "handleToggleTopBar">;
  navigation: Pick<
    ReturnType<typeof useColumnNavigation>,
    "handleJumpToColumnByIndex" | "handleReloadFocusedColumn"
  >;
  /** ダイアログ表示中は無効にする */
  disabled: boolean;
}

export function useAppKeyboardShortcuts({
  popup,
  dialogHandlers,
  actions,
  navigation,
  disabled,
}: UseAppKeyboardShortcutsArgs): void {
  useKeyboardShortcuts({
    onComposeTweet: popup.handleComposeTweet,
    onOpenLinkPopup: dialogHandlers.handleOpenLinkPopup,
    onAddColumn: dialogHandlers.handleOpenAddColumnDialog,
    onAccountManager: dialogHandlers.handleOpenAccountManager,
    onAppSettings: dialogHandlers.handleOpenAppSettings,
    onToggleTopBar: actions.handleToggleTopBar,
    onJumpToColumn: navigation.handleJumpToColumnByIndex,
    onReloadColumn: navigation.handleReloadFocusedColumn,
    onToggleHelp: dialogHandlers.handleToggleShortcutHelp,
    disabled,
  });
}
