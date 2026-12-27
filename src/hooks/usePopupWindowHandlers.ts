// src/hooks/usePopupWindowHandlers.ts
// リンクポップアップ・公式設定ポップアップ・投稿ウィンドウの起動処理をまとめたフック。
import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import i18n from "@/i18n";
import { resolveLinkPopupUrl } from "@/lib/linkPopupUrl";
import { logError } from "@/lib/log";
import type { Account } from "@/types";
import { showAccountNotice } from "./accountNoticeChannel";

function showNoAccountsNotice(title: string): void {
  showAccountNotice({
    title,
    message: i18n.t("accounts:noAccounts.message"),
  });
}

/** リンクポップアップ・公式設定ポップアップを開く。失敗（URL が不正など）は通知する */
async function openLinkPopup(
  account: Account | undefined,
  url: string,
  logTag: string,
): Promise<void> {
  const title = i18n.t("messages:popupNotice.linkTitle");
  if (!account) {
    showNoAccountsNotice(title);
    return;
  }
  // webviewLabelCaller は渡さない。実際の送信元 WebView（呼び出し元）は
  // Rust 側が caller.label() で判定するため、JS が自己申告する必要も権限も無い。
  await invoke(IPC_COMMANDS.OPEN_LINK_POPUP_WINDOW, {
    accountId: account.id,
    url,
  }).catch((e) => {
    logError(logTag)(e);
    showAccountNotice({
      title,
      message: i18n.t("messages:popupNotice.linkFailed"),
    });
  });
}

/**
 * 指定 accountId のアカウントを返す。見つからなければ先頭のアカウントにフォールバックする。
 * accounts が空の場合は実行時に undefined になり得るが、既存の呼び出し側と同じく
 * 型上は Account を返す（呼び出し側の undefined チェックの有無を変えないため）。
 */
function resolveAccount(accounts: Account[], accountId: string): Account {
  return accounts.find((a) => a.id === accountId) ?? accounts[0];
}

interface UsePopupWindowHandlersArgs {
  accounts: Account[];
  defaultAccountId: string | undefined;
  setShowLinkPopupDialog: (v: boolean) => void;
  setShowAppSettings: (v: boolean) => void;
  setShowOfficialSettingsDialog: (v: boolean) => void;
}

interface UsePopupWindowHandlersResult {
  handleSubmitLinkPopup: (url: string, accountId: string) => Promise<void>;
  handleOpenOfficialSettings: () => void;
  handleSubmitOfficialSettings: (
    url: string,
    accountId: string,
  ) => Promise<void>;
  handleComposeTweet: () => void;
}

export function usePopupWindowHandlers({
  accounts,
  defaultAccountId,
  setShowLinkPopupDialog,
  setShowAppSettings,
  setShowOfficialSettingsDialog,
}: UsePopupWindowHandlersArgs): UsePopupWindowHandlersResult {
  const handleSubmitLinkPopup = useCallback(
    async (url: string, accountId: string) => {
      setShowLinkPopupDialog(false);
      const trimmedUrl = url.trim();
      if (!trimmedUrl) return;
      const resolved = resolveLinkPopupUrl(trimmedUrl);
      await openLinkPopup(
        resolveAccount(accounts, accountId),
        resolved,
        "handleSubmitLinkPopup:openLinkPopupWindow",
      );
    },
    [accounts, setShowLinkPopupDialog],
  );

  const handleOpenOfficialSettings = useCallback(() => {
    setShowAppSettings(false);
    setShowOfficialSettingsDialog(true);
  }, [setShowAppSettings, setShowOfficialSettingsDialog]);

  const handleSubmitOfficialSettings = useCallback(
    async (url: string, accountId: string) => {
      setShowOfficialSettingsDialog(false);
      await openLinkPopup(
        resolveAccount(accounts, accountId),
        url,
        "handleSubmitOfficialSettings:openLinkPopupWindow",
      );
    },
    [accounts, setShowOfficialSettingsDialog],
  );

  const handleComposeTweet = useCallback(() => {
    const title = i18n.t("messages:popupNotice.composeTitle");
    if (accounts.length === 0) {
      showNoAccountsNotice(title);
      return;
    }
    const defaultId = defaultAccountId ?? accounts[0].id;
    const account = resolveAccount(accounts, defaultId);
    invoke(IPC_COMMANDS.OPEN_COMPOSE_WINDOW, {
      accountId: account.id,
      dataDirectory: account.dataDirectory,
    }).catch((e) => {
      logError("handleComposeTweet:openComposeWindow")(e);
      showAccountNotice({
        title,
        message: i18n.t("messages:popupNotice.composeFailed"),
      });
    });
  }, [accounts, defaultAccountId]);

  return {
    handleSubmitLinkPopup,
    handleOpenOfficialSettings,
    handleSubmitOfficialSettings,
    handleComposeTweet,
  };
}
