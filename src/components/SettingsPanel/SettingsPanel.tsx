import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import type { Column, ColumnSettings } from "../../types";
import { UnsavedChangesDialog } from "../UnsavedChangesDialog/UnsavedChangesDialog";
import { LINE_LIST_ERROR_TAB } from "./columnSettingsTabs";
import styles from "./SettingsPanel.module.scss";
import {
  ColumnSection,
  ColumnSettingsTabContent,
  ColumnSettingsTabList,
  SettingsPanelActions,
} from "./SettingsPanelParts";
import { CustomCssSection } from "./SettingsSections";
import { useColumnSettingsForm } from "./useColumnSettingsForm";
import { useColumnSettingsTabs } from "./useColumnSettingsTabs";

interface SettingsPanelProps {
  column: Column;
  onApply: (
    columnId: string,
    settings: ColumnSettings,
    width: number,
    label: string | undefined,
  ) => void;
  onClose: () => void;
  onReload?: (columnId: string) => void;
  isMobile: boolean;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  column,
  onApply,
  onClose,
  onReload,
  isMobile,
}) => {
  const { t } = useTranslation();
  const titleId = useId();

  const { tabs, activeTab, setActiveTab, panelId, tabElementId, onTabKeyDown } =
    useColumnSettingsTabs(column);
  const form = useColumnSettingsForm({
    column,
    t,
    onApply,
    onClose,
    onLineListInvalid: () => setActiveTab(LINE_LIST_ERROR_TAB),
  });
  const { settings, updateSetting, guard } = form;

  const columnSection = (
    <ColumnSection
      labelText={form.labelText}
      onLabelTextChange={form.setLabelText}
      width={form.width}
      onWidthChange={form.setWidth}
      isMobile={isMobile}
    />
  );

  const customCssSection = (
    <CustomCssSection settings={settings} updateSetting={updateSetting} />
  );

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={titleId}
      onEscape={guard.confirmOpen ? form.noop : guard.requestClose}
    >
      <div className={styles.panel}>
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {t("columnSettings:title")}
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={guard.requestClose}
            aria-label={t("columnSettings:close")}
          >
            ✕
          </button>
        </div>

        {tabs !== null && (
          <ColumnSettingsTabList
            tabs={tabs}
            activeTab={activeTab}
            panelId={panelId}
            tabElementId={tabElementId}
            onSelect={setActiveTab}
            onKeyDown={onTabKeyDown}
            hasLineListError={form.hasLineListError}
          />
        )}

        <form onSubmit={form.handleSubmit} className={styles.form}>
          <div className={styles.body}>
            {tabs === null ? (
              <>
                {columnSection}
                {customCssSection}
              </>
            ) : (
              <div
                role="tabpanel"
                id={panelId}
                aria-labelledby={tabElementId(activeTab)}
              >
                <ColumnSettingsTabContent
                  id={activeTab}
                  column={column}
                  isMobile={isMobile}
                  settings={settings}
                  updateSetting={updateSetting}
                  columnSection={columnSection}
                  customCssSection={customCssSection}
                  lineListTexts={form.lineListTexts}
                  lineListErrors={form.lineListErrors}
                  onLineListTextChange={form.setLineListText}
                />
              </div>
            )}
          </div>

          <SettingsPanelActions
            columnId={column.id}
            onClose={onClose}
            onReload={onReload}
          />
        </form>
      </div>
      {guard.confirmOpen && (
        <UnsavedChangesDialog
          onDiscard={guard.confirmDiscard}
          onBack={guard.cancelConfirm}
        />
      )}
    </ModalDialog>
  );
};
