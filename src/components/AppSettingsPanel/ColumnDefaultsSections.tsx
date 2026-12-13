import React from "react";
import { useTranslation } from "react-i18next";
import { IntervalNotice } from "@/components/IntervalNotice/IntervalNotice";
import {
  countTargetColumns,
  maxTargetColumnsPerAccount,
  shouldShowIntervalNotice,
} from "@/lib/autoReloadScheduler";
import { AUTO_RELOAD_TIMINGS } from "@/lib/autoReloadTiming";
import type { Column } from "@/types";
import styles from "./AppSettingsPanel.module.scss";
import type { SettingsDraft, SetSettingsDraft } from "./settingsDraft";

interface ColumnDefaultsSectionsProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
  onApplyToAllColumns: () => void;
  isMobile: boolean;
  columns: readonly Column[];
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

const AutoReloadSection: React.FC<
  SectionProps & { columns: readonly Column[] }
> = ({ draft, set, columns }) => {
  const { t } = useTranslation();
  // 更新タイミングは未適用の下書きで判定する（切り替えた時点で注意が出入りする）
  const noticeVisible = shouldShowIntervalNotice({
    timing: draft.autoReloadTiming,
    intervalSec: draft.defaultAutoReloadInterval,
    targetCount: countTargetColumns(columns),
    sameAccountCount: maxTargetColumnsPerAccount(columns),
  });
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
          <IntervalNotice visible={noticeVisible} />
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

/** 自動更新の動作（更新タイミング・見送る条件）。各見送り条件は ON = 自動更新を止める */
const AutoReloadBehaviorSection: React.FC<
  SectionProps & { isMobile: boolean }
> = ({ draft, set, isMobile }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:columnDefaults.autoReloadBehavior.title")}
      </h3>
      <div className={styles.scaleRow}>
        <span className={styles.scaleLabel}>
          {t("settings:columnDefaults.autoReloadBehavior.timing.label")}
        </span>
        <div
          className={styles.scaleOptions}
          role="group"
          aria-label={t(
            "settings:columnDefaults.autoReloadBehavior.timing.label",
          )}
        >
          {AUTO_RELOAD_TIMINGS.map((value) => (
            <button
              key={value}
              type="button"
              className={`${styles.scaleBtn} ${draft.autoReloadTiming === value ? styles.scaleBtnActive : ""}`}
              aria-pressed={draft.autoReloadTiming === value}
              onClick={() => set("autoReloadTiming", value)}
            >
              {t(`settings:columnDefaults.autoReloadBehavior.timing.${value}`)}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.hint}>
        {t(
          `settings:columnDefaults.autoReloadBehavior.timing.${draft.autoReloadTiming}Hint`,
        )}
      </p>
      <p className={styles.hint}>
        {t("settings:columnDefaults.autoReloadBehavior.skip.legend")}
      </p>
      {!isMobile && (
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={draft.autoReloadSkipWhenInactive}
            onChange={(e) =>
              set("autoReloadSkipWhenInactive", e.target.checked)
            }
          />
          {t("settings:columnDefaults.autoReloadBehavior.skip.inactive")}
        </label>
      )}
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.autoReloadSkipWhenMinimized}
          onChange={(e) => set("autoReloadSkipWhenMinimized", e.target.checked)}
        />
        {t(
          `settings:columnDefaults.autoReloadBehavior.skip.minimized.${isMobile ? "mobile" : "desktop"}`,
        )}
      </label>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.autoReloadSkipHiddenColumns}
          onChange={(e) => set("autoReloadSkipHiddenColumns", e.target.checked)}
        />
        {t("settings:columnDefaults.autoReloadBehavior.skip.hidden")}
      </label>
      <p className={styles.hint}>
        {t("settings:columnDefaults.autoReloadBehavior.skip.hint")}
      </p>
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
  isMobile,
  columns,
}) => (
  <>
    <ApplyAllSection onApplyToAllColumns={onApplyToAllColumns} />
    <AutoReloadSection draft={draft} set={set} columns={columns} />
    <AutoReloadBehaviorSection draft={draft} set={set} isMobile={isMobile} />
    <DisplaySection draft={draft} set={set} />
    <ImageSection draft={draft} set={set} />
    <ImageBlurSection draft={draft} set={set} />
    <CustomCssSection draft={draft} set={set} />
  </>
);
