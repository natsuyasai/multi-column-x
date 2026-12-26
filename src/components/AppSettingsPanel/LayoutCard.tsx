import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import type { AppTFunction } from "@/i18n/types";
import { joinClassNames } from "@/lib/joinClassNames";
import { getPageTypeLabel, type Account, type Column } from "@/types";
import { accountName, fullCardName } from "./cardLabel";
import styles from "./ColumnLayoutEditor.module.scss";
import {
  DEFAULT_FIXED_HEIGHT_UNIT,
  DEFAULT_FIXED_HEIGHT_VALUE,
  type CardChange,
  type HeightSpec,
} from "./columnLayoutState";

interface LayoutCardProps {
  column: Column;
  accounts: Account[];
  height: HeightSpec;
  /** 開いた時点との違い。違いが無ければ undefined */
  change?: CardChange;
  onPress: (columnId: string, element: HTMLElement) => void;
}

function fixedHeightText(height: HeightSpec): string | null {
  if (height.heightMode !== "fixed") return null;
  const value = height.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE;
  return `${value}${height.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT}`;
}

/** 開いた時点の位置の表示。null は未割当だった */
function originLabel(origin: CardChange["origin"], t: AppTFunction): string {
  return origin
    ? t("settings:layout.origin", { ...origin })
    : t("settings:layout.unassigned");
}

export const LayoutCard: React.FC<LayoutCardProps> = ({
  column,
  accounts,
  height,
  change,
  onPress,
}) => {
  const { t } = useTranslation();
  const heightId = useId();
  const changedId = useId();
  const originId = useId();
  const name = fullCardName(column, accounts, t);
  const heightText = fixedHeightText(height);
  const heightLabel = heightText && (
    <span id={heightId} className={styles.cardHeight}>
      {heightText}
    </span>
  );

  const badge = change && (
    <span id={changedId} className={styles.cardBadge}>
      {t("settings:layout.changed")}
    </span>
  );
  const originText = change?.moved ? originLabel(change.origin, t) : null;
  const describedBy = [
    heightText && heightId,
    change && changedId,
    originText && originId,
  ].filter(Boolean);

  return (
    <button
      type="button"
      className={joinClassNames(styles.card, change && styles.cardChanged)}
      data-card-id={column.id}
      title={name}
      aria-label={name}
      aria-describedby={describedBy.join(" ") || undefined}
      onClick={(e) => onPress(column.id, e.currentTarget)}
    >
      {column.label ? (
        <span className={styles.cardRow}>
          <span className={joinClassNames(styles.cardText, styles.cardName)}>
            {column.label}
          </span>
          {heightLabel}
          {badge}
        </span>
      ) : (
        <>
          <span className={styles.cardRow}>
            <span className={joinClassNames(styles.cardText, styles.cardLine)}>
              {accountName(column, accounts)}
            </span>
            {badge}
          </span>
          <span className={styles.cardRow}>
            <span className={joinClassNames(styles.cardText, styles.cardLine)}>
              {getPageTypeLabel(column, t)}
            </span>
            {heightLabel}
          </span>
        </>
      )}
      {originText && (
        <span
          id={originId}
          className={joinClassNames(styles.cardLine, styles.cardOrigin)}
        >
          {originText}
        </span>
      )}
    </button>
  );
};
