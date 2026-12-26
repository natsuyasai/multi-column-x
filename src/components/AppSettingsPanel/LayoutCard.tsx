import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useCombinedRefs } from "@dnd-kit/utilities";
import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import type { AppTFunction } from "@/i18n/types";
import { joinClassNames } from "@/lib/joinClassNames";
import { getPageTypeLabel, type Account, type Column } from "@/types";
import { accountName, fullCardName } from "./cardLabel";
import { cardDndId } from "./columnLayoutDnd";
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
  isDropTarget: boolean;
  onPress: (columnId: string, element: HTMLElement) => void;
}

/** 読み上げの説明として参照する要素の id */
interface CardContentIds {
  height?: string;
  changed?: string;
  origin?: string;
}

type CardContentProps = Pick<
  LayoutCardProps,
  "column" | "accounts" | "height" | "change"
> & { ids?: CardContentIds };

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

/** カードの中身。ドラッグ中の写しでも使う */
export const CardContent: React.FC<CardContentProps> = ({
  column,
  accounts,
  height,
  change,
  ids,
}) => {
  const { t } = useTranslation();
  const heightText = fixedHeightText(height);
  const heightLabel = heightText && (
    <span id={ids?.height} className={styles.cardHeight}>
      {heightText}
    </span>
  );
  const badge = change && (
    <span id={ids?.changed} className={styles.cardBadge}>
      {t("settings:layout.changed")}
    </span>
  );

  return (
    <>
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
      {change?.moved && (
        <span
          id={ids?.origin}
          className={joinClassNames(styles.cardLine, styles.cardOrigin)}
        >
          {originLabel(change.origin, t)}
        </span>
      )}
    </>
  );
};

export const LayoutCard: React.FC<LayoutCardProps> = ({
  column,
  accounts,
  height,
  change,
  isDropTarget,
  onPress,
}) => {
  const { t } = useTranslation();
  const heightId = useId();
  const changedId = useId();
  const originId = useId();
  const dndId = cardDndId(column.id);
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({ id: dndId });
  const { setNodeRef: setDropRef } = useDroppable({ id: dndId });
  const setNodeRef = useCombinedRefs(setDragRef, setDropRef);
  const name = fullCardName(column, accounts, t);
  const describedBy = [
    fixedHeightText(height) && heightId,
    change && changedId,
    change?.moved && originId,
    // 移動の操作方法（dnd-kit が用意する要素）
    attributes["aria-describedby"],
  ].filter(Boolean);

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={joinClassNames(
        styles.card,
        change && styles.cardChanged,
        isDragging && styles.dragging,
        isDropTarget && styles.dropTarget,
      )}
      data-card-id={column.id}
      data-drop-target={isDropTarget || undefined}
      title={name}
      aria-label={name}
      aria-describedby={describedBy.join(" ") || undefined}
      {...listeners}
      // Space は移動の操作に使うので、離したときのボタンのクリックを止める
      onKeyUp={(e) => {
        if (e.key === " ") e.preventDefault();
      }}
      onClick={(e) => onPress(column.id, e.currentTarget)}
    >
      <CardContent
        column={column}
        accounts={accounts}
        height={height}
        change={change}
        ids={{ height: heightId, changed: changedId, origin: originId }}
      />
    </button>
  );
};
