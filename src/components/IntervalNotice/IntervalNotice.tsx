import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import styles from "./IntervalNotice.module.scss";

interface IntervalNoticeProps {
  visible: boolean;
}

/** 更新周期欄の注意。実際の更新間隔が設定の周期より延びうるときだけ表示する */
export const IntervalNotice: React.FC<IntervalNoticeProps> = ({ visible }) => {
  const { t } = useTranslation();
  if (!visible) return null;
  return (
    <p className={styles.notice} role="note">
      <StatusMark kind="warning" />
      {t("settings:intervalNotice")}
    </p>
  );
};
