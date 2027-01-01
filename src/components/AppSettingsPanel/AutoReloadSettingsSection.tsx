import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX,
  AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN,
} from "@/lib/autoReloadScheduler";
import { AUTO_RELOAD_TIMINGS } from "@/lib/autoReloadTiming";
import { logError } from "@/lib/log";
import { autoReloadTimingGuideUrl } from "@/lib/userGuide";
import { openAutoReloadTimingGuide } from "@/services/userGuidePage";
import styles from "./AppSettingsPanel.module.scss";
import type { SettingsDraft, SetSettingsDraft } from "./settingsDraft";

const ACCOUNT_MAX_STARTS_OPTIONS = Array.from(
  {
    length:
      AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX -
      AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN +
      1,
  },
  (_, i) => AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN + i,
);

interface SectionProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
}

/** 自動更新の動作（更新タイミング・見送る条件）。各見送り条件は ON = 自動更新を止める */
export const AutoReloadSettingsSection: React.FC<
  SectionProps & { isMobile: boolean; isLinux: boolean }
> = ({ draft, set, isMobile, isLinux }) => {
  const { t, i18n } = useTranslation();
  const accountMaxStartsHintId = useId();
  const suspendHintId = useId();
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
      <p className={styles.hintLinkRow}>
        <a
          className={styles.hintLink}
          href={autoReloadTimingGuideUrl(i18n.language)}
          onClick={(e) => {
            // WebView 内での遷移を防ぎ、既定ブラウザで開く（設定画面と未適用の変更はそのまま）
            e.preventDefault();
            openAutoReloadTimingGuide(i18n.language).catch(
              logError("AutoReloadSettings:openGuide"),
            );
          }}
        >
          {t("settings:autoReload.timing.guideLink")}
        </a>
      </p>
      {draft.autoReloadTiming === "jitter" && (
        <>
          <label className={styles.fieldLabel}>
            {t("settings:autoReload.accountMaxStarts.label")}
            <select
              className={styles.selectInput}
              value={draft.autoReloadAccountMaxStarts}
              aria-describedby={accountMaxStartsHintId}
              onChange={(e) =>
                set("autoReloadAccountMaxStarts", Number(e.target.value))
              }
            >
              {ACCOUNT_MAX_STARTS_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {t("settings:autoReload.accountMaxStarts.option", {
                    count: n,
                  })}
                </option>
              ))}
            </select>
          </label>
          <p id={accountMaxStartsHintId} className={styles.hint}>
            {t("settings:autoReload.accountMaxStarts.hint")}
          </p>
        </>
      )}
      <p className={styles.hint}>{t("settings:autoReload.skip.legend")}</p>
      {!isMobile && (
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
      )}
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.autoReloadSkipWhenMinimized}
          onChange={(e) => set("autoReloadSkipWhenMinimized", e.target.checked)}
        />
        {t(
          `settings:autoReload.skip.minimized.${isMobile ? "mobile" : "desktop"}`,
        )}
      </label>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.autoReloadSkipHiddenColumns}
          onChange={(e) => set("autoReloadSkipHiddenColumns", e.target.checked)}
        />
        {t("settings:autoReload.skip.hidden")}
      </label>
      <p className={styles.hint}>{t("settings:autoReload.skip.hint")}</p>
      {isLinux && !isMobile && (
        <>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={draft.columnSuspendEnabled}
              aria-describedby={suspendHintId}
              onChange={(e) => set("columnSuspendEnabled", e.target.checked)}
            />
            {t("settings:autoReload.suspend.label")}
          </label>
          <p id={suspendHintId} className={styles.hint}>
            {t("settings:autoReload.suspend.hint")}
          </p>
        </>
      )}
    </section>
  );
};
