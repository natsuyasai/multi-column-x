import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import React from "react";
import { useTranslation } from "react-i18next";
import { rowCountForCol } from "@/components/AppSettingsPanel/columnLayoutDraft";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import type { ColumnGroup } from "@/lib/columnOrder";
import { joinClassNames } from "@/lib/joinClassNames";
import type { Column } from "@/types";
import styles from "./ColumnLayoutTab.module.scss";

export interface CellKey {
  row: number;
  col: number;
}

/** 固定高さに切り替えたときの既定値（未設定のカラム用） */
const DEFAULT_FIXED_HEIGHT_VALUE = 400;
const DEFAULT_FIXED_HEIGHT_UNIT = "px";
/** ドラッグ開始とみなすポインタ移動距離（px） */
const DRAG_ACTIVATION_DISTANCE = 8;

/** Enter / Space キーでボタン相当の操作を実行する onKeyDown ハンドラを作る（Space はスクロールを抑止する） */
function activateOnEnterOrSpace(
  onActivate: () => void,
): (e: React.KeyboardEvent) => void {
  return (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.key === " ") e.preventDefault();
      onActivate();
    }
  };
}

interface GridPreviewProps {
  cols: number;
  draft: Column[];
  assigned: Column[];
  selectedCellKey: CellKey | null;
  pendingCell: CellKey | null;
  getLabel: (col: Column) => string;
  onCellClick: (row: number, col: number) => void;
  onRemove: (columnId: string) => void;
}

export const GridPreview: React.FC<GridPreviewProps> = ({
  cols,
  draft,
  assigned,
  selectedCellKey,
  pendingCell,
  getLabel,
  onCellClick,
  onRemove,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.gridPreview} data-testid="grid-preview">
      {Array.from({ length: cols }, (_, cIdx) => {
        const colNum = cIdx + 1;
        const rows = rowCountForCol(draft, colNum);
        return (
          <div key={cIdx} className={styles.gridColumn}>
            <div className={styles.gridColHeader}>
              {t("settings:layout.colHeader", { col: colNum })}
            </div>
            <div className={styles.gridColCells}>
              {Array.from({ length: rows }, (_, rIdx) => {
                const r = rIdx + 1;
                const colAtCell =
                  assigned.find(
                    (col) => col.gridRow === r && col.gridCol === colNum,
                  ) ?? null;
                const isSelected =
                  selectedCellKey?.row === r && selectedCellKey?.col === colNum;
                const isPending =
                  pendingCell?.row === r && pendingCell?.col === colNum;

                if (colAtCell) {
                  return (
                    <div
                      key={rIdx}
                      className={`${styles.cell} ${styles.cellAssigned} ${isSelected ? styles.cellSelected : ""}`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      aria-label={t("settings:layout.cellLabel", {
                        col: colNum,
                        row: r,
                      })}
                      onClick={() => onCellClick(r, colNum)}
                      onKeyDown={activateOnEnterOrSpace(() =>
                        onCellClick(r, colNum),
                      )}
                    >
                      <span className={styles.cellName}>
                        {isSelected && <StatusMark kind="selected" />}
                        {getLabel(colAtCell)}
                      </span>
                      <span className={styles.cellHeight}>
                        {colAtCell.heightMode === "fixed"
                          ? `${colAtCell.heightValue}${colAtCell.heightUnit}`
                          : t("settings:layout.heightEven")}
                      </span>
                      <button
                        type="button"
                        className={styles.removeBtn}
                        aria-label={t("settings:layout.unassign")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemove(colAtCell.id);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  );
                }
                return (
                  <div
                    key={rIdx}
                    className={`${styles.cell} ${isPending ? styles.cellPending : ""}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isPending}
                    aria-label={t("settings:layout.cellLabel", {
                      col: colNum,
                      row: r,
                    })}
                    onClick={() => onCellClick(r, colNum)}
                    onKeyDown={activateOnEnterOrSpace(() =>
                      onCellClick(r, colNum),
                    )}
                  >
                    {isPending && <StatusMark kind="selected" />}
                    {pendingCell ? t("settings:layout.placeHere") : "+"}
                  </div>
                );
              })}
              <button
                type="button"
                className={styles.addRowBtn}
                onClick={() => onCellClick(rows + 1, colNum)}
              >
                {t("settings:layout.addRow")}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface UnassignedListProps {
  unassigned: Column[];
  pendingCell: CellKey | null;
  getLabel: (col: Column) => string;
  onAssign: (columnId: string) => void;
}

export const UnassignedList: React.FC<UnassignedListProps> = ({
  unassigned,
  pendingCell,
  getLabel,
  onAssign,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.unassigned}>
      <div className={styles.unassignedLabel}>
        {t("settings:layout.unassigned")}
      </div>
      {unassigned.map((col) => (
        <button
          key={col.id}
          type="button"
          className={`${styles.unassignedItem} ${pendingCell ? styles.unassignedItemActive : ""}`}
          disabled={!pendingCell}
          onClick={() => pendingCell && onAssign(col.id)}
        >
          <div className={styles.unassignedName}>{getLabel(col)}</div>
        </button>
      ))}
      {unassigned.length === 0 && (
        <div className={styles.emptyNotice}>{t("settings:layout.none")}</div>
      )}
      {pendingCell && (
        <div className={styles.pendingHint}>
          {t("settings:layout.pendingHint", {
            col: pendingCell.col,
            row: pendingCell.row,
          })}
        </div>
      )}
    </div>
  );
};

interface HeightSettingsProps {
  column: Column;
  getLabel: (col: Column) => string;
  onHeightChange: (
    columnId: string,
    mode: "auto" | "fixed",
    value?: number,
    unit?: "px" | "%",
  ) => void;
}

export const HeightSettings: React.FC<HeightSettingsProps> = ({
  column,
  getLabel,
  onHeightChange,
}) => {
  const { t } = useTranslation();
  const heightValue = column.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE;
  const heightUnit = column.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT;
  return (
    <div className={styles.heightSettings}>
      <div className={styles.heightSettingsTitle}>
        {t("settings:layout.heightTitle", { label: getLabel(column) })}
      </div>
      <div className={styles.heightRow}>
        <label className={styles.radioLabel}>
          <input
            type="radio"
            name="heightMode"
            checked={column.heightMode === "auto"}
            onChange={() => onHeightChange(column.id, "auto")}
          />
          {t("settings:layout.heightAuto")}
        </label>
        <label className={styles.radioLabel}>
          <input
            type="radio"
            name="heightMode"
            checked={column.heightMode === "fixed"}
            onChange={() =>
              onHeightChange(column.id, "fixed", heightValue, heightUnit)
            }
          />
          {t("settings:layout.heightFixed")}
        </label>
        {column.heightMode === "fixed" && (
          <div className={styles.fixedInputGroup}>
            <input
              type="number"
              className={styles.numberInput}
              aria-label={t("settings:layout.heightValue")}
              min={1}
              value={heightValue}
              onChange={(e) =>
                onHeightChange(
                  column.id,
                  "fixed",
                  Number(e.target.value),
                  heightUnit,
                )
              }
            />
            <select
              className={styles.unitSelect}
              aria-label={t("settings:layout.heightUnit")}
              value={heightUnit}
              onChange={(e) =>
                onHeightChange(
                  column.id,
                  "fixed",
                  heightValue,
                  e.target.value as "px" | "%",
                )
              }
            >
              <option value="px">px</option>
              <option value="%">%</option>
            </select>
          </div>
        )}
      </div>
    </div>
  );
};

interface SortableOrderItemProps {
  id: string;
  label: string;
  isFirst: boolean;
  isLast: boolean;
  isMobile: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

const SortableOrderItem: React.FC<SortableOrderItemProps> = ({
  id,
  label,
  isFirst,
  isLast,
  isMobile,
  onMoveUp,
  onMoveDown,
}) => {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const btnClass = joinClassNames(
    styles.orderBtn,
    isMobile && styles.orderBtnMobile,
  );

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={joinClassNames(
        styles.orderItem,
        isMobile && styles.orderItemMobile,
        isDragging && styles.orderItemDragging,
      )}
    >
      <button
        type="button"
        className={joinClassNames(
          styles.dragHandle,
          isMobile && styles.dragHandleMobile,
        )}
        aria-label={t("settings:layout.dragReorder")}
        title={t("settings:layout.dragReorder")}
        {...attributes}
        {...listeners}
      >
        ≡
      </button>
      <span className={styles.orderItemName}>{label}</span>
      <div className={styles.orderBtns}>
        <button
          type="button"
          className={btnClass}
          aria-label={t("settings:layout.moveUp")}
          disabled={isFirst}
          onClick={onMoveUp}
        >
          ▲
        </button>
        <button
          type="button"
          className={btnClass}
          aria-label={t("settings:layout.moveDown")}
          disabled={isLast}
          onClick={onMoveDown}
        >
          ▼
        </button>
      </div>
    </li>
  );
};

interface ColumnOrderListProps {
  groups: ColumnGroup[];
  isMobile: boolean;
  getGroupLabel: (group: ColumnGroup) => string;
  onMoveUp: (groupIdx: number) => void;
  onMoveDown: (groupIdx: number) => void;
  onDragEnd: (event: DragEndEvent) => void;
}

export const ColumnOrderList: React.FC<ColumnOrderListProps> = ({
  groups,
  isMobile,
  getGroupLabel,
  onMoveUp,
  onMoveDown,
  onDragEnd,
}) => {
  const { t } = useTranslation();
  const sensors = useSensors(
    // 8px 動かすまでドラッグ開始しない → ▲▼ボタンのクリックと競合しない
    useSensor(PointerSensor, {
      activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  return (
    <div className={styles.orderSection}>
      <div className={styles.orderLabel}>{t("settings:layout.orderLabel")}</div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={groups.map((g) => g.columns[0].id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className={styles.orderList} data-testid="order-list">
            {groups.map((group, idx) => (
              <SortableOrderItem
                key={group.columns[0].id}
                id={group.columns[0].id}
                label={getGroupLabel(group)}
                isFirst={idx === 0}
                isLast={idx === groups.length - 1}
                isMobile={isMobile}
                onMoveUp={() => onMoveUp(idx)}
                onMoveDown={() => onMoveDown(idx)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </div>
  );
};
