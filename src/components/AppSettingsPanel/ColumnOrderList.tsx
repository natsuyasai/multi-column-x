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
import type { ColumnGroup } from "@/lib/columnOrder";
import { joinClassNames } from "@/lib/joinClassNames";
import styles from "./ColumnLayoutTab.module.scss";

/** ドラッグ開始とみなすポインタ移動距離（px） */
const DRAG_ACTIVATION_DISTANCE = 8;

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
