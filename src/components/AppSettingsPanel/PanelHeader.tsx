import React from "react";
import { useTranslation } from "react-i18next";
import styles from "./AppSettingsPanel.module.scss";
import { CategoryMenuButton } from "./CategoryMenuButton";
import type { SettingsCategoryId } from "./settingsCategories";

interface PanelHeaderProps {
  titleId: string;
  /** Android の詳細画面で表示中のカテゴリ。指定するとタイトルがカテゴリ名になり戻るボタンを出す */
  detailCategory?: SettingsCategoryId;
  onBack: () => void;
  onRequestClose: () => void;
  /** 左ナビを畳んだときのカテゴリボタンの内容 */
  categoryMenu?: React.ComponentProps<typeof CategoryMenuButton>;
}

export const PanelHeader: React.FC<PanelHeaderProps> = ({
  titleId,
  detailCategory,
  onBack,
  onRequestClose,
  categoryMenu,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        {detailCategory && (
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
          {detailCategory
            ? t(`settings:panel.categories.${detailCategory}.label`)
            : t("settings:panel.title")}
        </h2>
        {categoryMenu && <CategoryMenuButton {...categoryMenu} />}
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
