import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOutsideClick } from "@/hooks/useOutsideClick";
import styles from "./AppSettingsPanel.module.scss";
import { CategoryStatusMark, SettingsCategoryNav } from "./SettingsCategoryNav";

type CategoryMenuButtonProps = Omit<
  React.ComponentProps<typeof SettingsCategoryNav>,
  "onItemClick" | "itemId"
>;

/** 左ナビを畳んだときにヘッダーへ出すボタン。押すと左ナビと同じ一覧を開く */
export const CategoryMenuButton: React.FC<CategoryMenuButtonProps> = (
  navProps,
) => {
  const { current, dirty, errorCategory } = navProps;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useOutsideClick(rootRef, () => setOpen(false), open);

  useLayoutEffect(() => {
    if (!open) return;
    menuRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.focus();
  }, [open]);

  const closeToButton = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- ボタンと一覧から届く Esc を受けるだけで、この要素自体は操作対象ではない
    <div
      ref={rootRef}
      className={styles.categoryMenu}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        // 一覧だけを閉じ、ダイアログには閉じさせない
        e.preventDefault();
        closeToButton();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={styles.categoryMenuButton}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-autofocus=""
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.categoryMenuLabel}>
          {t(`settings:panel.categories.${current}.label`)}
        </span>
        <CategoryStatusMark
          error={errorCategory !== null}
          unapplied={dirty.size > 0}
        />
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          className={styles.categoryMenuList}
          role="dialog"
          aria-label={t("settings:panel.nav.label")}
        >
          <SettingsCategoryNav
            {...navProps}
            itemId={(id) => `${menuId}-${id}`}
            onItemClick={closeToButton}
          />
        </div>
      )}
    </div>
  );
};
