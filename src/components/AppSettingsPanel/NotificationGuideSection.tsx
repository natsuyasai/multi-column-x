import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import styles from "./AppSettingsPanel.module.scss";

interface NotificationGuideSectionProps {
  /** 端末の通知の設定画面を開けなかった */
  openFailed: boolean;
  onOpenSettings: () => void;
}

/** 動画ダウンロードの通知を表示できないときの案内（Android専用の先頭に出す）。設定値ではない */
export const NotificationGuideSection: React.FC<
  NotificationGuideSectionProps
> = ({ openFailed, onOpenSettings }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.android.notificationsTitle")}
      </h3>
      <p className={styles.hint}>
        {t("settings:general.android.notificationsOff")}
      </p>
      <div className={styles.inlineRow}>
        {/* form の中にあるため type="button" 必須（送信させない） */}
        <button
          type="button"
          className={styles.applyAllBtn}
          onClick={onOpenSettings}
        >
          {t("settings:general.android.openNotificationSettings")}
        </button>
      </div>
      {openFailed && (
        <p className={styles.errorText} role="alert">
          <StatusMark kind="warning" />
          {t("settings:general.android.openNotificationSettingsFailed")}
        </p>
      )}
    </section>
  );
};
