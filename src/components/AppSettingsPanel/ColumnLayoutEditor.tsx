import { DndContext } from "@dnd-kit/core";
import React, { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Account, Column } from "@/types";
import { fullCardName } from "./cardLabel";
import { CardPopover } from "./CardPopover";
import { cardDndId, laneDropId, UNASSIGNED_ID } from "./columnLayoutDnd";
import styles from "./ColumnLayoutEditor.module.scss";
import {
  addLane,
  appendToLane,
  removeLane,
  setCardHeight,
  unassignCard,
} from "./columnLayoutState";
import { LayoutCard } from "./LayoutCard";
import { LayoutDragOverlay } from "./LayoutDragOverlay";
import { LayoutLane } from "./LayoutLane";
import { UnassignedArea } from "./UnassignedArea";
import type { ColumnLayoutDraft } from "./useColumnLayoutDraft";
import { useLayoutDnd } from "./useLayoutDnd";

interface ColumnLayoutEditorProps {
  layout: ColumnLayoutDraft;
  columns: Column[];
  accounts: Account[];
  onDraggingChange?: (dragging: boolean) => void;
}

interface OpenPopover {
  cardId: string;
  anchor: HTMLElement;
}

export const ColumnLayoutEditor: React.FC<ColumnLayoutEditorProps> = ({
  layout,
  columns,
  accounts,
  onDraggingChange,
}) => {
  const { t } = useTranslation();
  const { state, update } = layout;
  const rootRef = useRef<HTMLDivElement>(null);
  const addLaneRef = useRef<HTMLButtonElement>(null);
  /** 次の描画の後でフォーカスを移すカード */
  const focusCardRef = useRef<string | null>(null);
  const [pendingLaneKey, setPendingLaneKey] = useState<string | null>(null);
  const [popover, setPopover] = useState<OpenPopover | null>(null);

  useLayoutEffect(() => {
    const cardId = focusCardRef.current;
    if (cardId === null) return;
    focusCardRef.current = null;
    Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [],
    )
      .find((el) => el.dataset.cardId === cardId)
      ?.focus();
  });

  const dnd = useLayoutDnd({
    layout,
    columns,
    accounts,
    onStart: () => {
      setPendingLaneKey(null);
      setPopover(null);
    },
    onDraggingChange,
  });

  const byId = new Map(columns.map((c) => [c.id, c]));
  const known = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const unassigned = known(state.unassigned);
  const pendingIndex = state.lanes.findIndex((l) => l.key === pendingLaneKey);
  const popoverColumn = popover && byId.get(popover.cardId);

  const openPopover = (cardId: string, anchor: HTMLElement) => {
    setPendingLaneKey(null);
    setPopover({ cardId, anchor });
  };

  const closePopover = (restoreFocus: boolean) => {
    if (restoreFocus) focusCardRef.current = popover?.cardId ?? null;
    setPopover(null);
  };

  const pressUnassigned = (cardId: string, anchor: HTMLElement) => {
    if (pendingIndex < 0) {
      openPopover(cardId, anchor);
      return;
    }
    focusCardRef.current = cardId;
    update((s) => appendToLane(s, cardId, pendingIndex));
    setPendingLaneKey(null);
  };

  const cardOf = (column: Column, onPress: typeof openPopover) => (
    <LayoutCard
      key={column.id}
      column={column}
      accounts={accounts}
      height={state.heights[column.id]}
      change={layout.changes[column.id]}
      isDropTarget={dnd.targetId === cardDndId(column.id)}
      onPress={onPress}
    />
  );

  return (
    <div className={styles.editor} ref={rootRef}>
      <DndContext {...dnd.contextProps}>
        <div className={styles.topRow}>
          <UnassignedArea isDropTarget={dnd.targetId === UNASSIGNED_ID}>
            {unassigned.map((column) => cardOf(column, pressUnassigned))}
            {unassigned.length === 0 && (
              <span className={styles.emptyNotice}>
                {t("settings:layout.none")}
              </span>
            )}
            {pendingIndex >= 0 && (
              <span className={styles.pendingHint} role="status">
                {t("settings:layout.pendingHint", { col: pendingIndex + 1 })}
              </span>
            )}
          </UnassignedArea>
          <button
            ref={addLaneRef}
            type="button"
            className={styles.textButton}
            onClick={() => update(addLane)}
          >
            {t("settings:layout.addLane")}
          </button>
        </div>

        <div className={styles.lanes}>
          {state.lanes.map((lane, index) => (
            <LayoutLane
              key={lane.key}
              col={index + 1}
              laneKey={lane.key}
              isDropTarget={dnd.targetId === laneDropId(lane.key)}
              isPending={index === pendingIndex}
              canAssign={unassigned.length > 0}
              canRemove={state.lanes.length > 1}
              onTogglePending={() =>
                setPendingLaneKey(index === pendingIndex ? null : lane.key)
              }
              onRemove={() => {
                // 押した×ボタンは消えるので、フォーカスを画面内に残す
                addLaneRef.current?.focus();
                if (index === pendingIndex) setPendingLaneKey(null);
                update((s) => removeLane(s, index));
              }}
            >
              {known(lane.cardIds).map((column) => cardOf(column, openPopover))}
            </LayoutLane>
          ))}
        </div>
        <LayoutDragOverlay
          activeId={dnd.activeId}
          state={state}
          columns={columns}
          accounts={accounts}
          changes={layout.changes}
        />
      </DndContext>
      <div className={styles.visuallyHidden} aria-live="assertive">
        {dnd.keyboardAnnouncement}
      </div>

      {popover && popoverColumn && (
        <CardPopover
          key={popover.cardId}
          name={fullCardName(popoverColumn, accounts, t)}
          anchor={popover.anchor}
          height={state.heights[popover.cardId]}
          onHeightChange={(height) =>
            update((s) => setCardHeight(s, popover.cardId, height))
          }
          onUnassign={
            state.unassigned.includes(popover.cardId)
              ? undefined
              : () => {
                  update((s) => unassignCard(s, popover.cardId));
                  closePopover(true);
                }
          }
          onClose={closePopover}
        />
      )}
    </div>
  );
};
