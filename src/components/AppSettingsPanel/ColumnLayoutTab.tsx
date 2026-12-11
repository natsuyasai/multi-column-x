import React from "react";
import { useTranslation } from "react-i18next";
import type { AppTFunction } from "@/i18n/types";
import type { ColumnGroup } from "../../lib/columnOrder";
import { getPageTypeLabel, type Account, type Column } from "../../types";
import {
  ColumnOrderList,
  GridPreview,
  HeightSettings,
  UnassignedList,
} from "./ColumnLayoutParts";
import styles from "./ColumnLayoutTab.module.scss";
import { useColumnLayoutDraft } from "./useColumnLayoutDraft";

interface ColumnLayoutTabProps {
  columns: Column[];
  accounts: Account[];
  onApply: (columns: Column[]) => void;
  onCancel: () => void;
  isMobile?: boolean;
}

function getColumnLabel(
  col: Column,
  accounts: Account[],
  t: AppTFunction,
): string {
  const account = accounts.find((a) => a.id === col.accountId);
  return (
    col.label ||
    `${account?.label ?? col.accountId} - ${getPageTypeLabel(col, t)}`
  );
}

export const ColumnLayoutTab: React.FC<ColumnLayoutTabProps> = ({
  columns,
  accounts,
  onApply,
  onCancel,
  isMobile = false,
}) => {
  const { t } = useTranslation();
  const {
    draft,
    groups,
    cols,
    assigned,
    unassigned,
    selectedCellKey,
    pendingCell,
    selectedColumn,
    handleMoveGroupUp,
    handleMoveGroupDown,
    handleDragEnd,
    handleCellClick,
    handleAssign,
    handleRemove,
    handleHeightChange,
    handleColsChange,
  } = useColumnLayoutDraft(columns);

  const getLabel = (col: Column) => getColumnLabel(col, accounts, t);
  const getGroupLabel = (group: ColumnGroup) =>
    group.columns.map((c) => getLabel(c)).join(" / ");

  return (
    <div className={styles.container}>
      {!isMobile && (
        <>
          <label className={styles.gridSizeRow}>
            <span>{t("settings:layout.gridCols")}</span>
            <input
              type="number"
              className={styles.numberInput}
              min={1}
              value={cols}
              onChange={(e) => handleColsChange(e.target.value)}
            />
          </label>

          <div className={styles.body}>
            <GridPreview
              cols={cols}
              draft={draft}
              assigned={assigned}
              selectedCellKey={selectedCellKey}
              pendingCell={pendingCell}
              getLabel={getLabel}
              onCellClick={handleCellClick}
              onRemove={handleRemove}
            />

            <UnassignedList
              unassigned={unassigned}
              pendingCell={pendingCell}
              getLabel={getLabel}
              onAssign={handleAssign}
            />
          </div>

          {selectedColumn && (
            <HeightSettings
              column={selectedColumn}
              getLabel={getLabel}
              onHeightChange={handleHeightChange}
            />
          )}
        </>
      )}

      {isMobile && (
        <div
          className={styles.gridPreview}
          data-testid="grid-preview"
          style={{ display: "none" }}
        />
      )}

      <ColumnOrderList
        groups={groups}
        isMobile={isMobile}
        getGroupLabel={getGroupLabel}
        onMoveUp={handleMoveGroupUp}
        onMoveDown={handleMoveGroupDown}
        onDragEnd={handleDragEnd}
      />

      <div className={styles.actions}>
        <button type="button" className={styles.cancelBtn} onClick={onCancel}>
          {t("settings:panel.actions.cancel")}
        </button>
        <button
          type="button"
          className={styles.applyBtn}
          onClick={() => onApply(draft)}
        >
          {t("settings:panel.actions.apply")}
        </button>
      </div>
    </div>
  );
};
