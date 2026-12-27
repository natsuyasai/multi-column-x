import React, { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import { COLUMN_TEXT_MAX_LENGTH, URL_MAX_LENGTH } from "@/store/backupLimits";
import type { Account, Column, GlobalSettings, PageType } from "../../types";
import { COLUMN_LABEL_MAX_LENGTH } from "../../types";
import styles from "./AddColumnDialog.module.scss";
import { buildNewColumn } from "./buildNewColumn";
import { normalizeCustomUrl } from "./normalizeCustomUrl";

interface AddColumnDialogProps {
  accounts: Account[];
  globalSettings: GlobalSettings;
  existingColumns: Column[];
  onAdd: (column: Column) => void;
  onCancel: () => void;
}

interface TextFieldState {
  value: string;
  onChange: (value: string) => void;
}

interface CustomUrlFieldProps extends TextFieldState {
  id: string;
  invalid: boolean;
  /** 外部サイト向けの注意書きを出す */
  isExternal: boolean;
  /** ダイアログを開いたときにフォーカスする */
  autoFocus: boolean;
}

/** カスタム URL・外部サイトの URL の入力欄 */
const CustomUrlField: React.FC<CustomUrlFieldProps> = ({
  id,
  value,
  onChange,
  invalid,
  isExternal,
  autoFocus,
}) => {
  const { t } = useTranslation();
  const errorId = `${id}-error`;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {t("columns:addDialog.url")}
      </label>
      <input
        id={id}
        className={styles.input}
        data-autofocus={autoFocus ? "" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("columns:addDialog.urlPlaceholder")}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        required
      />
      {invalid && (
        <p id={errorId} role="alert" className={styles.error}>
          {t("columns:addDialog.urlInvalid", { max: URL_MAX_LENGTH })}
        </p>
      )}
      {isExternal && (
        <p className={styles.hint}>{t("columns:addDialog.externalHint")}</p>
      )}
    </div>
  );
};

interface PageTypeFieldsProps {
  pageType: PageType;
  isExternal: boolean;
  fieldId: (name: string) => string;
  homeTabName: TextFieldState;
  searchQuery: TextFieldState;
  listId: TextFieldState;
  customUrl: TextFieldState & { invalid: boolean; autoFocus: boolean };
}

/** ページタイプごとの入力欄（ホームのタブ名・検索クエリ・リストID・URL） */
const PageTypeFields: React.FC<PageTypeFieldsProps> = ({
  pageType,
  isExternal,
  fieldId,
  homeTabName,
  searchQuery,
  listId,
  customUrl,
}) => {
  const { t } = useTranslation();
  return (
    <>
      {pageType === "home" && (
        <div className={styles.field}>
          <label
            className={styles.label}
            htmlFor={fieldId("tab-name")}
            aria-label={t("columns:addDialog.homeTabName")}
          >
            {t("columns:addDialog.homeTabName")}
          </label>
          <input
            id={fieldId("tab-name")}
            aria-label={t("columns:addDialog.homeTabName")}
            className={styles.input}
            value={homeTabName.value}
            onChange={(e) => homeTabName.onChange(e.target.value)}
            placeholder={t("columns:addDialog.homeTabNamePlaceholder")}
            maxLength={COLUMN_TEXT_MAX_LENGTH}
          />
        </div>
      )}

      {pageType === "search" && (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={fieldId("search-query")}>
            {t("columns:addDialog.searchQuery")}
          </label>
          <input
            id={fieldId("search-query")}
            className={styles.input}
            value={searchQuery.value}
            onChange={(e) => searchQuery.onChange(e.target.value)}
            placeholder={t("columns:addDialog.searchQueryPlaceholder")}
            maxLength={COLUMN_TEXT_MAX_LENGTH}
            required
          />
        </div>
      )}

      {pageType === "list" && (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={fieldId("list-id")}>
            {t("columns:addDialog.listId")}
          </label>
          <input
            id={fieldId("list-id")}
            className={styles.input}
            value={listId.value}
            onChange={(e) => listId.onChange(e.target.value)}
            placeholder={t("columns:addDialog.listIdPlaceholder")}
            maxLength={COLUMN_TEXT_MAX_LENGTH}
            required
          />
        </div>
      )}

      {(pageType === "custom" || isExternal) && (
        <CustomUrlField
          id={fieldId("custom-url")}
          {...customUrl}
          isExternal={isExternal}
        />
      )}
    </>
  );
};

interface PageTypeSelectFieldProps {
  id: string;
  value: PageType;
  /** アカウントが1件も無い（アカウントが要る種類を選べない） */
  noAccounts: boolean;
  onChange: (value: PageType) => void;
}

/** ページタイプの選択欄 */
const PageTypeSelectField: React.FC<PageTypeSelectFieldProps> = ({
  id,
  value,
  noAccounts,
  onChange,
}) => {
  const { t } = useTranslation();
  const hintId = `${id}-hint`;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {t("columns:addDialog.pageType")}
      </label>
      <select
        id={id}
        className={styles.select}
        value={value}
        onChange={(e) => onChange(e.target.value as PageType)}
        aria-describedby={noAccounts ? hintId : undefined}
      >
        <option value="home" disabled={noAccounts}>
          {t("columns:pageType.home")}
        </option>
        <option value="notifications" disabled={noAccounts}>
          {t("columns:pageType.notifications")}
        </option>
        <option value="search" disabled={noAccounts}>
          {t("columns:pageType.search")}
        </option>
        <option value="list" disabled={noAccounts}>
          {t("columns:pageType.list")}
        </option>
        <option value="custom" disabled={noAccounts}>
          {t("columns:addDialog.pageTypeOption.custom")}
        </option>
        <option value="external">
          {t("columns:addDialog.pageTypeOption.external")}
        </option>
        <option value="compose" disabled={noAccounts}>
          {t("columns:pageType.compose")}
        </option>
      </select>
      {noAccounts && (
        <p id={hintId} className={styles.hint}>
          {t("columns:addDialog.accountRequiredHint")}
        </p>
      )}
    </div>
  );
};

export const AddColumnDialog: React.FC<AddColumnDialogProps> = ({
  accounts,
  globalSettings,
  existingColumns,
  onAdd,
  onCancel,
}) => {
  const { t } = useTranslation();
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;

  // 開いている間にアカウントが登録・削除されうるので、選択が一覧に無ければ先頭を使う
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const accountId = accounts.some((a) => a.id === selectedAccountId)
    ? selectedAccountId
    : (accounts[0]?.id ?? "");
  // 外部サイトのカラムだけは、アカウントが無くても追加できる
  const noAccounts = accounts.length === 0;
  const [pageType, setPageType] = useState<PageType>(
    noAccounts ? "external" : "home",
  );
  const [homeTabName, setHomeTabName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [listId, setListId] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customUrlInvalid, setCustomUrlInvalid] = useState(false);
  const [label, setLabel] = useState("");

  // Column ではなく選択中の pageType 文字列だけを扱うため isExternalColumn は使えない
  // eslint-disable-next-line no-restricted-syntax -- フォームの選択値（Column 未作成）の判定のため
  const isExternal = pageType === "external";

  const needsUrl = pageType === "custom" || isExternal;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const url = needsUrl ? normalizeCustomUrl(customUrl) : "";
    if (url === null) {
      setCustomUrlInvalid(true);
      return;
    }
    onAdd(
      buildNewColumn({
        id: crypto.randomUUID(),
        form: {
          accountId,
          pageType,
          homeTabName,
          searchQuery,
          listId,
          customUrl: url,
          label,
        },
        isExternal,
        globalSettings,
        existingColumns,
      }),
    );
  };

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={fieldId("title")}
      onEscape={onCancel}
    >
      <form className={styles.dialog} onSubmit={handleSubmit}>
        <h2 id={fieldId("title")} className={styles.title}>
          {t("columns:addDialog.title")}
        </h2>

        {!isExternal && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor={fieldId("account")}>
              {t("columns:addDialog.account")}
            </label>
            <select
              id={fieldId("account")}
              className={styles.select}
              data-autofocus=""
              value={accountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <PageTypeSelectField
          id={fieldId("page-type")}
          value={pageType}
          noAccounts={noAccounts}
          onChange={setPageType}
        />

        <PageTypeFields
          pageType={pageType}
          isExternal={isExternal}
          fieldId={fieldId}
          homeTabName={{ value: homeTabName, onChange: setHomeTabName }}
          searchQuery={{ value: searchQuery, onChange: setSearchQuery }}
          listId={{ value: listId, onChange: setListId }}
          customUrl={{
            value: customUrl,
            onChange: (value) => {
              setCustomUrl(value);
              setCustomUrlInvalid(false);
            },
            invalid: customUrlInvalid,
            autoFocus: noAccounts,
          }}
        />

        <div className={styles.field}>
          <label className={styles.label} htmlFor={fieldId("column-label")}>
            {t("columns:addDialog.label")}
          </label>
          <input
            id={fieldId("column-label")}
            aria-label={t("columns:addDialog.label")}
            className={styles.input}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t("columns:addDialog.labelPlaceholder")}
            maxLength={COLUMN_LABEL_MAX_LENGTH}
          />
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.cancelBtn} onClick={onCancel}>
            {t("columns:addDialog.cancel")}
          </button>
          <button type="submit" className={styles.submitBtn}>
            {t("columns:addDialog.submit")}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
};
