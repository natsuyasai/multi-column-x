import React, { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isAutoReloadSupported } from "@/lib/autoReloadTarget";
import {
  COLUMN_LABEL_MAX_LENGTH,
  type Column,
  type ColumnSettings,
} from "@/types";
import { COLUMN_WIDTH_RANGE } from "../AppSettingsPanel/numericRanges";
import {
  LINE_LIST_ERROR_TAB,
  type ColumnSettingsTabId,
} from "./columnSettingsTabs";
import type { LineListErrors, LineListTexts } from "./lineListInputs";
import styles from "./SettingsPanel.module.scss";
import {
  AutoReloadSection,
  DisplaySection,
  ImageBlurSection,
  ImageSection,
  NgWordsSection,
  NotificationSection,
  RepostHiddenUsersSection,
  WhitelistSection,
} from "./SettingsSections";
import type { UpdateSetting } from "./useColumnSettingsForm";

interface ColumnSectionProps {
  labelText: string;
  onLabelTextChange: (value: string) => void;
  width: number;
  onWidthChange: (value: number) => void;
  isMobile: boolean;
}

/** 「カラム」セクション（表示名・幅。幅は Android では出さない） */
export const ColumnSection: React.FC<ColumnSectionProps> = ({
  labelText,
  onLabelTextChange,
  width,
  onWidthChange,
  isMobile,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("columnSettings:column.title")}
      </h3>
      <label className={styles.fieldLabelBlock}>
        {t("columnSettings:column.label")}
        <input
          type="text"
          className={styles.labelInput}
          value={labelText}
          onChange={(e) => onLabelTextChange(e.target.value)}
          maxLength={COLUMN_LABEL_MAX_LENGTH}
          placeholder={t("columnSettings:column.labelPlaceholder")}
        />
      </label>
      {!isMobile && (
        <label className={styles.fieldLabel}>
          {t("columnSettings:column.width")}
          <input
            type="number"
            className={styles.numberInput}
            min={COLUMN_WIDTH_RANGE.min}
            max={COLUMN_WIDTH_RANGE.max}
            value={width}
            onChange={(e) => onWidthChange(Number(e.target.value))}
          />
        </label>
      )}
    </section>
  );
};

interface ColumnSettingsTabListProps {
  tabs: readonly ColumnSettingsTabId[];
  activeTab: ColumnSettingsTabId;
  panelId: string;
  tabElementId: (id: ColumnSettingsTabId) => string;
  onSelect: (id: ColumnSettingsTabId) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  hasLineListError: boolean;
}

/** カラム設定のタブ一覧（行リスト入力のエラーがあるタブには印を付ける） */
export const ColumnSettingsTabList: React.FC<ColumnSettingsTabListProps> = ({
  tabs,
  activeTab,
  panelId,
  tabElementId,
  onSelect,
  onKeyDown,
  hasLineListError,
}) => {
  const { t } = useTranslation();
  return (
    <div
      className={styles.tabs}
      role="tablist"
      aria-label={t("columnSettings:tabs.label")}
    >
      {tabs.map((id) => {
        const selected = id === activeTab;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={tabElementId(id)}
            aria-selected={selected}
            aria-controls={selected ? panelId : undefined}
            tabIndex={selected ? 0 : -1}
            data-autofocus={selected ? "" : undefined}
            className={`${styles.tab} ${selected ? styles.tabActive : ""}`}
            onClick={() => onSelect(id)}
            onKeyDown={onKeyDown}
          >
            {t(`columnSettings:tabs.${id}`)}
            {id === LINE_LIST_ERROR_TAB && hasLineListError && (
              <>
                {" "}
                <span aria-hidden="true" className={styles.tabError}>
                  !
                </span>
                <span className={styles.visuallyHidden}>
                  {t("columnSettings:tabs.hasError")}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
};

interface ColumnSettingsTabContentProps {
  id: ColumnSettingsTabId;
  column: Column;
  isMobile: boolean;
  settings: ColumnSettings;
  updateSetting: UpdateSetting;
  columnSection: ReactNode;
  customCssSection: ReactNode;
  lineListTexts: LineListTexts;
  lineListErrors: LineListErrors;
  onLineListTextChange: (key: keyof LineListTexts, value: string) => void;
}

/** 選択中のタブの中身 */
export const ColumnSettingsTabContent: React.FC<
  ColumnSettingsTabContentProps
> = ({
  id,
  column,
  isMobile,
  settings,
  updateSetting,
  columnSection,
  customCssSection,
  lineListTexts,
  lineListErrors,
  onLineListTextChange,
}) => {
  switch (id) {
    case "basic":
      return (
        <>
          {columnSection}
          {isAutoReloadSupported(column) && (
            <AutoReloadSection
              column={column}
              settings={settings}
              updateSetting={updateSetting}
            />
          )}
          {!isMobile && (
            <NotificationSection
              settings={settings}
              updateSetting={updateSetting}
            />
          )}
        </>
      );
    case "view":
      return (
        <>
          <DisplaySection
            settings={settings}
            updateSetting={updateSetting}
            showReturnToLastRead={column.pageType === "home"}
          />
          <ImageSection settings={settings} updateSetting={updateSetting} />
          <ImageBlurSection settings={settings} updateSetting={updateSetting} />
        </>
      );
    case "filter":
      return (
        <>
          <NgWordsSection
            text={lineListTexts.ngWords}
            error={lineListErrors.ngWords}
            onChange={(value) => onLineListTextChange("ngWords", value)}
          />
          <RepostHiddenUsersSection
            text={lineListTexts.repostHiddenUserIds}
            error={lineListErrors.repostHiddenUserIds}
            onChange={(value) =>
              onLineListTextChange("repostHiddenUserIds", value)
            }
          />
          <WhitelistSection
            text={lineListTexts.whitelistWords}
            error={lineListErrors.whitelistWords}
            onChange={(value) => onLineListTextChange("whitelistWords", value)}
            settings={settings}
            updateSetting={updateSetting}
          />
        </>
      );
    case "css":
      return customCssSection;
  }
};

interface SettingsPanelActionsProps {
  columnId: string;
  onClose: () => void;
  onReload?: (columnId: string) => void;
}

/** フォーム下部のボタン（再読み込み・キャンセル・適用） */
export const SettingsPanelActions: React.FC<SettingsPanelActionsProps> = ({
  columnId,
  onClose,
  onReload,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.actions}>
      {onReload && (
        <button
          type="button"
          className={styles.reloadBtn}
          onClick={() => {
            onClose();
            onReload(columnId);
          }}
        >
          {t("columnSettings:actions.reload")}
        </button>
      )}
      <button type="button" className={styles.cancelBtn} onClick={onClose}>
        {t("columnSettings:actions.cancel")}
      </button>
      <button type="submit" className={styles.applyBtn}>
        {t("columnSettings:actions.apply")}
      </button>
    </div>
  );
};
