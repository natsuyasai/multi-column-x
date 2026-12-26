import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { joinClassNames } from "@/lib/joinClassNames";
import { getPageTypeLabel, type Account, type Column } from "@/types";
import { accountName, fullCardName } from "./cardLabel";
import styles from "./ColumnLayoutEditor.module.scss";
import {
  DEFAULT_FIXED_HEIGHT_UNIT,
  DEFAULT_FIXED_HEIGHT_VALUE,
  type HeightSpec,
} from "./columnLayoutState";

interface LayoutCardProps {
  column: Column;
  accounts: Account[];
  height: HeightSpec;
  onPress: (columnId: string, element: HTMLElement) => void;
}

function fixedHeightText(height: HeightSpec): string | null {
  if (height.heightMode !== "fixed") return null;
  const value = height.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE;
  return `${value}${height.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT}`;
}

export const LayoutCard: React.FC<LayoutCardProps> = ({
  column,
  accounts,
  height,
  onPress,
}) => {
  const { t } = useTranslation();
  const heightId = useId();
  const name = fullCardName(column, accounts, t);
  const heightText = fixedHeightText(height);
  const heightLabel = heightText && (
    <span id={heightId} className={styles.cardHeight}>
      {heightText}
    </span>
  );

  return (
    <button
      type="button"
      className={styles.card}
      data-card-id={column.id}
      title={name}
      aria-label={name}
      aria-describedby={heightText ? heightId : undefined}
      onClick={(e) => onPress(column.id, e.currentTarget)}
    >
      {column.label ? (
        <span className={styles.cardRow}>
          <span className={joinClassNames(styles.cardText, styles.cardName)}>
            {column.label}
          </span>
          {heightLabel}
        </span>
      ) : (
        <>
          <span className={joinClassNames(styles.cardText, styles.cardLine)}>
            {accountName(column, accounts)}
          </span>
          <span className={styles.cardRow}>
            <span className={joinClassNames(styles.cardText, styles.cardLine)}>
              {getPageTypeLabel(column, t)}
            </span>
            {heightLabel}
          </span>
        </>
      )}
    </button>
  );
};
