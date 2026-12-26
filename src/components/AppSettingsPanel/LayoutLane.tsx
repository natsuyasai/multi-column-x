import { useDraggable, useDroppable } from "@dnd-kit/core";
import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import { joinClassNames } from "@/lib/joinClassNames";
import { laneDragId, laneDropId } from "./columnLayoutDnd";
import styles from "./ColumnLayoutEditor.module.scss";

interface LayoutLaneProps {
  /** 1始まりの列番号 */
  col: number;
  laneKey: string;
  isDropTarget: boolean;
  isPending: boolean;
  canAssign: boolean;
  canRemove: boolean;
  onTogglePending: () => void;
  onRemove: () => void;
  children: React.ReactNode;
}

export const LayoutLane: React.FC<LayoutLaneProps> = ({
  col,
  laneKey,
  isDropTarget,
  isPending,
  canAssign,
  canRemove,
  onTogglePending,
  onRemove,
  children,
}) => {
  const { t } = useTranslation();
  const { setNodeRef: setDropRef } = useDroppable({ id: laneDropId(laneKey) });
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({ id: laneDragId(laneKey) });
  return (
    <div
      ref={setDropRef}
      className={joinClassNames(
        styles.lane,
        isDragging && styles.dragging,
        isDropTarget && styles.dropTarget,
      )}
      data-testid={`lane-${col}`}
      data-drop-target={isDropTarget || undefined}
    >
      <div className={styles.laneHeader}>
        <button
          ref={setDragRef}
          type="button"
          className={styles.laneTitle}
          aria-describedby={attributes["aria-describedby"]}
          {...listeners}
        >
          {t("settings:layout.colHeader", { col })}
        </button>
        <button
          type="button"
          className={styles.laneButton}
          aria-label={t("settings:layout.addToLane", { col })}
          aria-pressed={isPending}
          disabled={!canAssign}
          onClick={onTogglePending}
        >
          {isPending ? <StatusMark kind="selected" /> : "+"}
        </button>
        <button
          type="button"
          className={styles.laneButton}
          aria-label={t("settings:layout.removeLane", { col })}
          disabled={!canRemove}
          onClick={onRemove}
        >
          ×
        </button>
      </div>
      {children}
    </div>
  );
};
