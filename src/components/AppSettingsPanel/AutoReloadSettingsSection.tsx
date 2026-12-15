import React from "react";
import { useTranslation } from "react-i18next";
import { AUTO_RELOAD_TIMINGS } from "@/lib/autoReloadTiming";
import styles from "./AppSettingsPanel.module.scss";
import type { SettingsDraft, SetSettingsDraft } from "./settingsDraft";

interface SectionProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
}

/** 自動更新の動作（更新タイミング・見送る条件）。各見送り条件は ON = 自動更新を止める */
export const AutoReloadSettingsSection: React.FC<
  SectionProps & { isMobile: boolean }
> = ({ draft, set, isMobile }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{t("settings:autoReload.title")}</h3>
      <div className={styles.scaleRow}>
        <span className={styles.scaleLabel}>
          {t("settings:autoReload.timing.label")}
        </span>
        <div
          className={styles.scaleOptions}
          role="group"
          aria-label={t("settings:autoReload.timing.label")}
        >
          {AUTO_RELOAD_TIMINGS.map((value) => (
            <button
              key={value}
              type="button"
              className={`${styles.scaleBtn} ${draft.autoReloadTiming === value ? styles.scaleBtnActive : ""}`}
              aria-pressed={draft.autoReloadTiming === value}
              onClick={() => set("autoReloadTiming", value)}
            >
              {t(`settings:autoReload.timing.${value}`)}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.hint}>
        {t(`settings:autoReload.timing.${draft.autoReloadTiming}Hint`)}
      </p>
      <p className={styles.hint}>{t("settings:autoReload.timing.note")}</p>
      {isMobile && (
        <p className={styles.hint}>
          {t("settings:autoReload.skip.minimizedAlways")}
        </p>
      )}
      <p className={styles.hint}>{t("settings:autoReload.skip.legend")}</p>
      {!isMobile && (
        <>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={draft.autoReloadSkipWhenInactive}
              onChange={(e) =>
                set("autoReloadSkipWhenInactive", e.target.checked)
              }
            />
            {t("settings:autoReload.skip.inactive")}
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={draft.autoReloadSkipWhenMinimized}
              onChange={(e) =>
                set("autoReloadSkipWhenMinimized", e.target.checked)
              }
            />
            {t("settings:autoReload.skip.minimized")}
          </label>
        </>
      )}
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.autoReloadSkipHiddenColumns}
          onChange={(e) => set("autoReloadSkipHiddenColumns", e.target.checked)}
        />
        {t("settings:autoReload.skip.hidden")}
      </label>
      <p className={styles.hint}>{t("settings:autoReload.skip.hint")}</p>
    </section>
  );
};
