import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { useAndroidBackHandler } from "@/hooks/useAndroidBackHandler";
import { useEscapeKey } from "@/hooks/useEscapeKey";
import styles from "./NoAccountsPrompt.module.scss";

interface NoAccountsPromptProps {
  onOpenAccountManager: () => void;
  /** アカウントが要らない、外部サイトのカラムの追加へ進む */
  onAddExternalColumn: () => void;
  onClose: () => void;
}

// アカウント未登録のままカラム追加を開いたときに、アカウント管理へ誘導する案内。
// 背景を覆わない非モーダルのカードなので dialog ではなく、案内文を名前にした region として公開する
export const NoAccountsPrompt: React.FC<NoAccountsPromptProps> = ({
  onOpenAccountManager,
  onAddExternalColumn,
  onClose,
}) => {
  const { t } = useTranslation();
  const messageId = useId();
  useEscapeKey(onClose);
  useAndroidBackHandler(true, () => {
    onClose();
    return true;
  });
  return (
    <div className={styles.prompt} role="region" aria-labelledby={messageId}>
      <p id={messageId}>{t("accounts:noAccounts.message")}</p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.openBtn}
          onClick={onOpenAccountManager}
        >
          {t("accounts:noAccounts.openManager")}
        </button>
        <button
          type="button"
          className={styles.subBtn}
          onClick={onAddExternalColumn}
        >
          {t("accounts:noAccounts.addExternalColumn")}
        </button>
        <button type="button" className={styles.subBtn} onClick={onClose}>
          {t("accounts:noAccounts.close")}
        </button>
      </div>
    </div>
  );
};
