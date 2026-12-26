import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import { joinClassNames } from "@/lib/joinClassNames";
import { NAME_MAX_LENGTH } from "@/store/backupLimits";
import CloseIcon from "../../assets/icons/close.svg?react";
import StarOutlineIcon from "../../assets/icons/star-outline.svg?react";
import StarIcon from "../../assets/icons/star.svg?react";
import { ACCOUNT_COLORS } from "../../constants/accountColors";
import type { Account } from "../../types";
import styles from "./AccountManager.module.scss";
import {
  useAccountLabelEditing,
  type UpdateAccount,
} from "./useAccountLabelEditing";

/** 色の読み上げ名（辞書の accounts:manager.colorName）。ACCOUNT_COLORS に色を足すときはここと辞書にも追加する */
const ACCOUNT_COLOR_NAMES = {
  "#1d9bf0": "blue",
  "#e5c07b": "yellow",
  "#98c379": "green",
  "#c678dd": "purple",
  "#e06c75": "red",
  "#61afef": "lightBlue",
  "#56b6c2": "teal",
  "#abb2bf": "gray",
} as const;

interface AccountManagerProps {
  accounts: Account[];
  defaultAccountId?: string;
  onAddAccount: () => void;
  onRemoveAccount: (id: string) => void;
  onSetDefault: (id: string) => void;
  onUpdateAccount: UpdateAccount;
  onClose: () => void;
  onReauthAccount: (id: string) => void;
}

interface AccountEditItemProps {
  account: Account;
  inputId: string;
  draftLabel: string;
  onDraftLabelChange: (value: string) => void;
  onUpdateAccount: UpdateAccount;
  onCancel: () => void;
  onSave: (id: string) => void;
}

/** 編集中のアカウント（表示名の入力・色の選択・キャンセル／保存） */
const AccountEditItem: React.FC<AccountEditItemProps> = ({
  account,
  inputId,
  draftLabel,
  onDraftLabelChange,
  onUpdateAccount,
  onCancel,
  onSave,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.item}>
      <div className={styles.editForm}>
        <label className={styles.editLabel} htmlFor={inputId}>
          {t("accounts:manager.nameLabel")}
        </label>
        <input
          id={inputId}
          className={styles.editInput}
          value={draftLabel}
          onChange={(e) => onDraftLabelChange(e.target.value)}
          maxLength={NAME_MAX_LENGTH}
        />
        <div className={styles.colorSwatches}>
          {ACCOUNT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className={joinClassNames(
                styles.colorSwatch,
                account.color === color && styles.colorSwatchActive,
              )}
              style={{ backgroundColor: color }}
              onClick={() => onUpdateAccount(account.id, { color })}
              aria-pressed={account.color === color}
              aria-label={t("accounts:manager.changeColor", {
                color: t(
                  `accounts:manager.colorName.${ACCOUNT_COLOR_NAMES[color as keyof typeof ACCOUNT_COLOR_NAMES]}`,
                ),
              })}
            />
          ))}
        </div>
        <div className={styles.editActions}>
          <button
            type="button"
            className={styles.cancelEditBtn}
            onClick={onCancel}
          >
            {t("accounts:manager.cancel")}
          </button>
          <button
            type="button"
            className={styles.saveEditBtn}
            onClick={() => onSave(account.id)}
          >
            {t("accounts:manager.save")}
          </button>
        </div>
      </div>
    </div>
  );
};

interface AccountSummaryItemProps {
  account: Account;
  isDefault: boolean;
  onSetDefault: (id: string) => void;
  onStartEditing: (account: Account) => void;
  onReauthAccount: (id: string) => void;
  onRemoveAccount: (id: string) => void;
}

/** 編集していないアカウント（既定の切替・編集・再認証・削除） */
const AccountSummaryItem: React.FC<AccountSummaryItemProps> = ({
  account,
  isDefault,
  onSetDefault,
  onStartEditing,
  onReauthAccount,
  onRemoveAccount,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.item}>
      <div className={styles.summary}>
        <span
          className={styles.dot}
          style={{ backgroundColor: account.color }}
          aria-hidden="true"
        />
        <span className={styles.label}>{account.label}</span>
        <button
          type="button"
          className={joinClassNames(
            styles.defaultBtn,
            isDefault && styles.defaultBtnActive,
          )}
          onClick={() => onSetDefault(account.id)}
          aria-pressed={isDefault}
          title={t("accounts:manager.setDefaultTitle")}
          aria-label={t("accounts:manager.setDefault", {
            label: account.label,
          })}
        >
          {isDefault ? (
            <StarIcon
              width={16}
              height={16}
              aria-hidden="true"
              data-testid="icon-star"
            />
          ) : (
            <StarOutlineIcon
              width={16}
              height={16}
              aria-hidden="true"
              data-testid="icon-star-outline"
            />
          )}
        </button>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.editBtn}
          onClick={() => onStartEditing(account)}
          aria-label={t("accounts:manager.editAria", {
            label: account.label,
          })}
        >
          {t("accounts:manager.edit")}
        </button>
        <button
          type="button"
          className={styles.editBtn}
          onClick={() => onReauthAccount(account.id)}
          aria-label={t("accounts:manager.reauthAria", {
            label: account.label,
          })}
        >
          {t("accounts:manager.reauth")}
        </button>
        <button
          type="button"
          className={styles.removeBtn}
          onClick={() => onRemoveAccount(account.id)}
          aria-label={t("accounts:manager.removeAria", {
            label: account.label,
          })}
        >
          {t("accounts:manager.remove")}
        </button>
      </div>
    </div>
  );
};

export const AccountManager: React.FC<AccountManagerProps> = ({
  accounts,
  defaultAccountId,
  onAddAccount,
  onRemoveAccount,
  onSetDefault,
  onUpdateAccount,
  onClose,
  onReauthAccount,
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const editInputId = useId();

  const {
    editingId,
    draftLabel,
    setDraftLabel,
    startEditing,
    cancelEditing,
    saveEditing,
  } = useAccountLabelEditing(onUpdateAccount);

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={titleId}
      onEscape={onClose}
    >
      <div className={styles.panel}>
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {t("accounts:manager.title")}
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            data-autofocus=""
            onClick={onClose}
            aria-label={t("accounts:manager.close")}
          >
            <CloseIcon
              width={16}
              height={16}
              aria-hidden="true"
              data-testid="icon-close"
            />
          </button>
        </div>

        <div className={styles.list}>
          {accounts.length === 0 && (
            <p className={styles.empty}>{t("accounts:manager.empty")}</p>
          )}
          {accounts.map((account) => {
            if (editingId === account.id) {
              return (
                <AccountEditItem
                  key={account.id}
                  account={account}
                  inputId={editInputId}
                  draftLabel={draftLabel}
                  onDraftLabelChange={setDraftLabel}
                  onUpdateAccount={onUpdateAccount}
                  onCancel={cancelEditing}
                  onSave={saveEditing}
                />
              );
            }
            const isDefault =
              account.id === defaultAccountId ||
              (!defaultAccountId && accounts[0]?.id === account.id);
            return (
              <AccountSummaryItem
                key={account.id}
                account={account}
                isDefault={isDefault}
                onSetDefault={onSetDefault}
                onStartEditing={startEditing}
                onReauthAccount={onReauthAccount}
                onRemoveAccount={onRemoveAccount}
              />
            );
          })}
        </div>

        <button type="button" className={styles.addBtn} onClick={onAddAccount}>
          {t("accounts:manager.add")}
        </button>
      </div>
    </ModalDialog>
  );
};
