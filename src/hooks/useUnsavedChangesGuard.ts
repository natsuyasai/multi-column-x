import { useCallback, useRef, useState } from "react";

export function useUnsavedChangesGuard(
  hasUnsavedChanges: boolean,
  onClose: () => void,
) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** 確認で破棄を選んだときの行き先 */
  const leaveRef = useRef(onClose);
  const requestClose = useCallback(() => {
    if (hasUnsavedChanges) {
      leaveRef.current = onClose;
      setConfirmOpen(true);
    } else onClose();
  }, [hasUnsavedChanges, onClose]);
  /** 閉じる以外の方法で画面を離れるときも確認する */
  const requestLeave = useCallback((leave: () => void) => {
    leaveRef.current = leave;
    setConfirmOpen(true);
  }, []);
  const confirmDiscard = useCallback(() => {
    setConfirmOpen(false);
    leaveRef.current();
  }, []);
  const cancelConfirm = useCallback(() => setConfirmOpen(false), []);
  return {
    confirmOpen,
    requestClose,
    requestLeave,
    confirmDiscard,
    cancelConfirm,
  };
}
