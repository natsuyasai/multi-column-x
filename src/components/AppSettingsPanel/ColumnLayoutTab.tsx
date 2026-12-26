import type { DragEndEvent } from "@dnd-kit/core";
import React from "react";
import { useTranslation } from "react-i18next";
import type { ColumnGroup } from "@/lib/columnOrder";
import { joinClassNames } from "@/lib/joinClassNames";
import type { Account, Column } from "@/types";
import { fullCardName } from "./cardLabel";
import { ColumnLayoutEditor } from "./ColumnLayoutEditor";
import { moveFilledLane } from "./columnLayoutState";
import styles from "./ColumnLayoutTab.module.scss";
import { ColumnOrderList } from "./ColumnOrderList";
import type { ColumnLayoutDraft } from "./useColumnLayoutDraft";

interface ColumnLayoutTabProps {
  columns: Column[];
  accounts: Account[];
  /** 下書きはカテゴリを切り替えても消えないよう、パネルが持つ */
  layout: ColumnLayoutDraft;
  isMobile?: boolean;
  /** ドラッグ中かどうかの通知（デスクトップのみ） */
  onDraggingChange?: (dragging: boolean) => void;
}

interface MobileOrderListProps {
  layout: ColumnLayoutDraft;
  columns: Column[];
  accounts: Account[];
}

/** 列（カードのある列だけ）の並び順を変える Android 向けのリスト */
const MobileOrderList: React.FC<MobileOrderListProps> = ({
  layout,
  columns,
  accounts,
}) => {
  const { t } = useTranslation();
  const byId = new Map(columns.map((c) => [c.id, c]));
  const filled = layout.state.lanes
    .filter((lane) => lane.cardIds.length > 0)
    .map((lane, filledIndex) => ({
      filledIndex,
      gridCol: filledIndex + 1,
      columns: lane.cardIds.flatMap((id) => byId.get(id) ?? []),
    }))
    .filter((group) => group.columns.length > 0);

  const move = (from: number, to: number) => {
    if (!filled[from] || !filled[to]) return;
    layout.update((s) =>
      moveFilledLane(s, filled[from].filledIndex, filled[to].filledIndex),
    );
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const indexOf = (id: unknown) =>
      filled.findIndex((group) => group.columns[0].id === id);
    move(indexOf(active.id), indexOf(over?.id));
  };

  const getGroupLabel = (group: ColumnGroup) =>
    group.columns.map((c) => fullCardName(c, accounts, t)).join(" / ");

  return (
    <ColumnOrderList
      groups={filled}
      isMobile
      getGroupLabel={getGroupLabel}
      onMoveUp={(index) => move(index, index - 1)}
      onMoveDown={(index) => move(index, index + 1)}
      onDragEnd={handleDragEnd}
    />
  );
};

export const ColumnLayoutTab: React.FC<ColumnLayoutTabProps> = ({
  columns,
  accounts,
  layout,
  isMobile = false,
  onDraggingChange,
}) => {
  const contentProps = { layout, columns, accounts };

  return (
    <div
      className={joinClassNames(
        styles.container,
        !isMobile && styles.containerDesktop,
      )}
    >
      {isMobile ? (
        <MobileOrderList key={layout.revision} {...contentProps} />
      ) : (
        <ColumnLayoutEditor
          key={layout.revision}
          {...contentProps}
          onDraggingChange={onDraggingChange}
        />
      )}
    </div>
  );
};
