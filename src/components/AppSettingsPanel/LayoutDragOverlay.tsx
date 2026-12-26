import { DragOverlay } from "@dnd-kit/core";
import React from "react";
import { useTranslation } from "react-i18next";
import { joinClassNames } from "@/lib/joinClassNames";
import type { Account, Column } from "@/types";
import { cardDndId, laneDragId } from "./columnLayoutDnd";
import styles from "./ColumnLayoutEditor.module.scss";
import type { CardChange, LayoutState } from "./columnLayoutState";
import { CardContent } from "./LayoutCard";

interface LayoutDragOverlayProps {
  activeId: string | null;
  state: LayoutState;
  columns: Column[];
  accounts: Account[];
  changes: Record<string, CardChange>;
}

/** ドラッグ中のカード・列の写し。<dialog> の外へ出さないため portal しない */
export const LayoutDragOverlay: React.FC<LayoutDragOverlayProps> = ({
  activeId,
  state,
  columns,
  accounts,
  changes,
}) => {
  const { t } = useTranslation();
  const laneIndex = state.lanes.findIndex(
    (l) => laneDragId(l.key) === activeId,
  );
  const lane = state.lanes[laneIndex];
  const card = columns.find((c) => cardDndId(c.id) === activeId);
  const cardOf = (column: Column, className: string) => (
    <div key={column.id} className={className}>
      <CardContent
        column={column}
        accounts={accounts}
        height={state.heights[column.id]}
        change={changes[column.id]}
      />
    </div>
  );

  return (
    <DragOverlay dropAnimation={null}>
      {card && cardOf(card, joinClassNames(styles.card, styles.dragPreview))}
      {lane && (
        <div className={joinClassNames(styles.lane, styles.dragPreview)}>
          <span>{t("settings:layout.colHeader", { col: laneIndex + 1 })}</span>
          {lane.cardIds
            .flatMap((id) => columns.find((c) => c.id === id) ?? [])
            .map((column) => cardOf(column, styles.card))}
        </div>
      )}
    </DragOverlay>
  );
};
