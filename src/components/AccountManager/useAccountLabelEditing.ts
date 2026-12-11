import { useState } from "react";
import type { Account } from "@/types";

export type UpdateAccount = (
  id: string,
  patch: Partial<Pick<Account, "label" | "color">>,
) => void;

/** アカウント管理画面での表示名の編集状態（編集中のアカウントと入力中の名前） */
export function useAccountLabelEditing(onUpdateAccount: UpdateAccount) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState("");

  const startEditing = (account: Account) => {
    setEditingId(account.id);
    setDraftLabel(account.label);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setDraftLabel("");
  };

  const saveEditing = (id: string) => {
    const trimmed = draftLabel.trim();
    if (trimmed) {
      onUpdateAccount(id, { label: trimmed });
    }
    setEditingId(null);
    setDraftLabel("");
  };

  return {
    editingId,
    draftLabel,
    setDraftLabel,
    startEditing,
    cancelEditing,
    saveEditing,
  };
}
