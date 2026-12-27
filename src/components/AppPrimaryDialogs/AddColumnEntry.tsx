// カラム追加を開いたときの入口。アカウントが無ければ案内を先に出し、
// アカウントが要らない外部サイトのカラムだけは案内から追加へ進める。
import React, { useState } from "react";
import { AddColumnDialog } from "@/components/AddColumnDialog/AddColumnDialog";
import { NoAccountsPrompt } from "@/components/NoAccountsPrompt/NoAccountsPrompt";

type AddColumnEntryProps = React.ComponentProps<typeof AddColumnDialog> & {
  onOpenAccountManager: () => void;
};

export const AddColumnEntry: React.FC<AddColumnEntryProps> = ({
  onOpenAccountManager,
  ...dialogProps
}) => {
  const [addingExternal, setAddingExternal] = useState(false);
  if (dialogProps.accounts.length === 0 && !addingExternal) {
    return (
      <NoAccountsPrompt
        onOpenAccountManager={onOpenAccountManager}
        onAddExternalColumn={() => setAddingExternal(true)}
        onClose={dialogProps.onCancel}
      />
    );
  }
  return <AddColumnDialog {...dialogProps} />;
};
