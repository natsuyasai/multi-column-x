import React from "react";
import { useTranslation } from "react-i18next";
import styles from "./AppSettingsPanel.module.scss";
import {
  groupCategories,
  type DraftCategoryId,
  type SettingsCategoryDef,
  type SettingsCategoryId,
} from "./settingsCategories";
import { CategoryStatusMark } from "./SettingsCategoryNav";

interface SettingsCategoryListProps {
  categories: readonly SettingsCategoryDef[];
  dirty: ReadonlySet<DraftCategoryId>;
  errorCategory: SettingsCategoryId | null;
  onOpen: (id: SettingsCategoryId) => void;
  /** カテゴリの行のラベルの横に出す注記（例: 通知オフ）。一覧は注記の意味を知らない */
  notices?: Partial<Record<SettingsCategoryId, string>>;
}

/** Android 用のカテゴリ一覧。分類ごとに、内容の説明つきで並べる */
export const SettingsCategoryList: React.FC<SettingsCategoryListProps> = ({
  categories,
  dirty,
  errorCategory,
  onOpen,
  notices,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.categoryList}>
      {groupCategories(categories).map((g, groupIndex) => (
        <section key={g.group} className={styles.categoryGroup}>
          <h3 className={styles.navGroupTitle}>
            {t(`settings:panel.nav.groups.${g.group}`)}
          </h3>
          <ul className={styles.navList}>
            {g.categories.map((c, index) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={styles.categoryRow}
                  data-autofocus={
                    groupIndex === 0 && index === 0 ? "" : undefined
                  }
                  onClick={() => onOpen(c.id)}
                >
                  <span className={styles.categoryRowText}>
                    <span className={styles.categoryRowLabel}>
                      {t(`settings:panel.categories.${c.id}.label`)}
                      <CategoryStatusMark
                        error={errorCategory === c.id}
                        unapplied={dirty.has(c.id as DraftCategoryId)}
                      />
                      {notices?.[c.id] && (
                        <span className={styles.categoryRowNotice}>
                          {notices[c.id]}
                        </span>
                      )}
                    </span>
                    <span className={styles.categoryRowDesc}>
                      {t(`settings:panel.categories.${c.id}.desc`)}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={styles.categoryRowChevron}
                  >
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};
