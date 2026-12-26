import React from "react";
import { useTranslation } from "react-i18next";
import styles from "./AppSettingsPanel.module.scss";

interface PanelHeaderProps {
  titleId: string;
  title: string;
  /** Android の詳細画面表示中なら戻るボタンを出す */
  showBack: boolean;
  onBack: () => void;
  onRequestClose: () => void;
}

export const PanelHeader: React.FC<PanelHeaderProps> = ({
  titleId,
  title,
  showBack,
  onBack,
  onRequestClose,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        {showBack && (
          <button
            type="button"
            className={styles.backBtn}
            onClick={onBack}
            aria-label={t("settings:panel.actions.back")}
          >
            ‹
          </button>
        )}
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
      </div>
      <button
        type="button"
        className={styles.closeBtn}
        onClick={onRequestClose}
        aria-label={t("settings:panel.close")}
      >
        ✕
      </button>
    </div>
  );
};
