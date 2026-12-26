import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import styles from "./ColumnLayoutEditor.module.scss";

interface LayoutLaneProps {
  /** 1始まりの列番号 */
  col: number;
  isPending: boolean;
  canAssign: boolean;
  canRemove: boolean;
  onTogglePending: () => void;
  onRemove: () => void;
  children: React.ReactNode;
}

export const LayoutLane: React.FC<LayoutLaneProps> = ({
  col,
  isPending,
  canAssign,
  canRemove,
  onTogglePending,
  onRemove,
  children,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.lane} data-testid={`lane-${col}`}>
      <div className={styles.laneHeader}>
        <span className={styles.laneTitle}>
          {t("settings:layout.colHeader", { col })}
        </span>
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
