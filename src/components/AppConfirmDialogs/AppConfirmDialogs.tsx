// src/components/AppConfirmDialogs/AppConfirmDialogs.tsx
// App 直下で出す確認・通知系ダイアログ（アカウント名入力 / アカウント削除 / カラム削除 / 通知）をまとめる。
// App の分岐数（複雑度）を抑えるために切り出した、状態を持たない表示専用コンポーネント。
import React from "react";
import { useTranslation } from "react-i18next";
import { isExternalColumn } from "@/lib/columnKind";
import type { Column } from "@/types";
import { AccountNameDialog } from "../AccountNameDialog/AccountNameDialog";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog";

interface Notice {
  title: string;
  message: string;
}

interface Props {
  pendingAccountName: { defaultValue: string } | null;
  onSubmitAccountName: (name: string) => void;
  onCancelAccountName: () => void;
  pendingRemoval: { label: string } | null;
  onConfirmRemoval: () => void;
  onCancelRemoval: () => void;
  pendingColumnRemoval: Column | undefined;
  /** カラム削除確認に表示するカラム名 */
  getColumnRemovalLabel: (column: Column) => string;
  onConfirmColumnRemoval: () => void;
  onCancelColumnRemoval: () => void;
  accountNotice: Notice | null;
  onDismissAccountNotice: () => void;
  settingsLoadNotice: string | null;
  onDismissSettingsLoadNotice: () => void;
}

export const AppConfirmDialogs: React.FC<Props> = ({
  pendingAccountName,
  onSubmitAccountName,
  onCancelAccountName,
  pendingRemoval,
  onConfirmRemoval,
  onCancelRemoval,
  pendingColumnRemoval,
  getColumnRemovalLabel,
  onConfirmColumnRemoval,
  onCancelColumnRemoval,
  accountNotice,
  onDismissAccountNotice,
  settingsLoadNotice,
  onDismissSettingsLoadNotice,
}) => {
  const { t } = useTranslation();
  return (
    <>
      {pendingAccountName && (
        <AccountNameDialog
          defaultValue={pendingAccountName.defaultValue}
          title={t("messages:app.accountNameTitle")}
          onSubmit={onSubmitAccountName}
          onCancel={onCancelAccountName}
        />
      )}

      {pendingRemoval && (
        <ConfirmDialog
          variant="danger"
          title={t("messages:app.removeAccount.title")}
          message={t("messages:app.removeAccount.message", {
            label: pendingRemoval.label,
          })}
          confirmLabel={t("messages:app.removeAccount.confirm")}
          onConfirm={onConfirmRemoval}
          onCancel={onCancelRemoval}
        />
      )}

      {pendingColumnRemoval && (
        <ConfirmDialog
          variant="danger"
          title={t("messages:app.removeColumn.title")}
          message={
            isExternalColumn(pendingColumnRemoval)
              ? t("messages:app.removeColumn.messageExternal", {
                  label: getColumnRemovalLabel(pendingColumnRemoval),
                })
              : t("messages:app.removeColumn.message", {
                  label: getColumnRemovalLabel(pendingColumnRemoval),
                })
          }
          confirmLabel={t("messages:app.removeColumn.confirm")}
          onConfirm={onConfirmColumnRemoval}
          onCancel={onCancelColumnRemoval}
        />
      )}

      {accountNotice && (
        <ConfirmDialog
          singleButton
          title={accountNotice.title}
          message={accountNotice.message}
          confirmLabel="OK"
          onConfirm={onDismissAccountNotice}
          onCancel={onDismissAccountNotice}
        />
      )}

      {settingsLoadNotice && (
        <ConfirmDialog
          singleButton
          title={t("messages:app.settingsLoadFailedTitle")}
          message={settingsLoadNotice}
          confirmLabel="OK"
          onConfirm={onDismissSettingsLoadNotice}
          onCancel={onDismissSettingsLoadNotice}
        />
      )}
    </>
  );
};
