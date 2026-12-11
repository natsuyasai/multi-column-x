import React from "react";
import { useTranslation } from "react-i18next";
import styles from "./AppSettingsPanel.module.scss";
import type { SettingsDraft, SetSettingsDraft } from "./settingsDraft";

interface ColumnDefaultsSectionsProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
  onApplyToAllColumns: () => void;
}

interface SectionProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
}

const ApplyAllSection: React.FC<{ onApplyToAllColumns: () => void }> = ({
  onApplyToAllColumns,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <p className={styles.hint}>
        {t("settings:columnDefaults.applyAll.hint")}
      </p>
      <button
        type="button"
        className={styles.applyAllBtn}
        onClick={onApplyToAllColumns}
      >
        {t("settings:columnDefaults.applyAll.button")}
      </button>
    </section>
  );
};

const AutoReloadSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.autoReload.title")}
      </h3>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.defaultAutoReloadEnabled}
          onChange={(e) => set("defaultAutoReloadEnabled", e.target.checked)}
        />
        {t("settings:columnDefaults.autoReload.enable")}
      </label>
      {draft.defaultAutoReloadEnabled && (
        <>
          <label className={styles.fieldLabel}>
            {t("settings:columnDefaults.autoReload.interval")}
            <input
              type="number"
              className={styles.numberInput}
              min={10}
              max={3600}
              value={draft.defaultAutoReloadInterval}
              onChange={(e) =>
                set("defaultAutoReloadInterval", Number(e.target.value))
              }
            />
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={draft.defaultShowCountdown}
              onChange={(e) => set("defaultShowCountdown", e.target.checked)}
            />
            {t("settings:columnDefaults.autoReload.countdown")}
          </label>
        </>
      )}
    </section>
  );
};

const DisplaySection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.display.title")}
      </h3>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.defaultHideHeaderEnabled}
          onChange={(e) => set("defaultHideHeaderEnabled", e.target.checked)}
        />
        {t("settings:columnDefaults.display.hideHeader")}
      </label>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.defaultHideTweetInputEnabled}
          onChange={(e) =>
            set("defaultHideTweetInputEnabled", e.target.checked)
          }
        />
        {t("settings:columnDefaults.display.hideTweetInput")}
      </label>
      {draft.defaultHideHeaderEnabled && (
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={draft.defaultShowCustomMenu}
            onChange={(e) => set("defaultShowCustomMenu", e.target.checked)}
          />
          {t("settings:columnDefaults.display.showCustomMenu")}
        </label>
      )}
      {draft.smallImageEnabled && (
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={draft.defaultScrollPosRestoreEnabled}
            onChange={(e) =>
              set("defaultScrollPosRestoreEnabled", e.target.checked)
            }
          />
          {t("settings:columnDefaults.display.restoreScroll")}
        </label>
      )}
    </section>
  );
};

const ImageSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.image.title")}
      </h3>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.smallImageEnabled}
          onChange={(e) => set("smallImageEnabled", e.target.checked)}
        />
        {t("settings:columnDefaults.image.smallImage")}
      </label>
      {draft.smallImageEnabled && (
        <label className={styles.fieldLabel}>
          {t("settings:columnDefaults.image.width")}
          <input
            type="text"
            className={styles.textInput}
            value={draft.smallImageWidth}
            onChange={(e) => set("smallImageWidth", e.target.value)}
            placeholder="50%"
          />
        </label>
      )}
    </section>
  );
};

const ImageBlurSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.imageBlur.title")}
      </h3>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.blurImageEnabled}
          onChange={(e) => set("blurImageEnabled", e.target.checked)}
        />
        {t("settings:columnDefaults.imageBlur.enable")}
      </label>
      {draft.blurImageEnabled && (
        <label className={styles.fieldLabel}>
          {t("settings:columnDefaults.imageBlur.amount")}
          <input
            type="text"
            className={styles.textInput}
            value={draft.blurImageAmount}
            onChange={(e) => set("blurImageAmount", e.target.value)}
            placeholder="10px"
          />
        </label>
      )}
    </section>
  );
};

const CustomCssSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.customCss.title")}
      </h3>
      <textarea
        className={styles.cssTextarea}
        value={draft.defaultColumnCustomCSS}
        onChange={(e) => set("defaultColumnCustomCSS", e.target.value)}
        aria-label={t("settings:columnDefaults.customCss.title")}
        placeholder={t("settings:columnDefaults.customCss.placeholder")}
        spellCheck={false}
      />
      <p className={styles.hint}>
        {t("settings:columnDefaults.customCss.hint")}
      </p>
    </section>
  );
};

/** 「カラムデフォルト」セクション群（全カラム適用・自動更新・表示・画像・画像ブラー・カスタムCSS） */
export const ColumnDefaultsSections: React.FC<ColumnDefaultsSectionsProps> = ({
  draft,
  set,
  onApplyToAllColumns,
}) => (
  <>
    <ApplyAllSection onApplyToAllColumns={onApplyToAllColumns} />
    <AutoReloadSection draft={draft} set={set} />
    <DisplaySection draft={draft} set={set} />
    <ImageSection draft={draft} set={set} />
    <ImageBlurSection draft={draft} set={set} />
    <CustomCssSection draft={draft} set={set} />
  </>
);
