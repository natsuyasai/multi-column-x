import { useDroppable } from "@dnd-kit/core";
import React from "react";
import { useTranslation } from "react-i18next";
import { joinClassNames } from "@/lib/joinClassNames";
import { UNASSIGNED_ID } from "./columnLayoutDnd";
import styles from "./ColumnLayoutEditor.module.scss";

interface UnassignedAreaProps {
  isDropTarget: boolean;
  children: React.ReactNode;
}

/** 未割当のカードを並べる帯。カードの落とし先にもなる */
export const UnassignedArea: React.FC<UnassignedAreaProps> = ({
  isDropTarget,
  children,
}) => {
  const { t } = useTranslation();
  const { setNodeRef } = useDroppable({ id: UNASSIGNED_ID });
  return (
    <div
      ref={setNodeRef}
      className={joinClassNames(
        styles.unassigned,
        isDropTarget && styles.dropTarget,
      )}
      data-testid="unassigned-area"
      data-drop-target={isDropTarget || undefined}
    >
      <span className={styles.unassignedLabel}>
        {t("settings:layout.unassigned")}
      </span>
      {children}
    </div>
  );
};
