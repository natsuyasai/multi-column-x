import type { DragEndEvent } from "@dnd-kit/core";
import { useState, useCallback, useMemo } from "react";
import {
  buildGroups,
  moveGroup,
  normalizeOrder,
  resolveGroupMove,
} from "@/lib/columnOrder";
import type { Column } from "@/types";
import {
  assignToCell,
  findColumnAtCell,
  isAssignedWithin,
  setHeight,
  unassign,
  unassignBeyond,
} from "./columnLayoutDraft";
import type { CellKey } from "./ColumnLayoutParts";

function initialGridCols(columns: Column[]): number {
  return Math.max(...columns.map((c) => c.gridCol).filter((g) => g >= 1), 1);
}

/** 「カラム配置」タブの下書き（並び順・グリッド配置・高さ）と選択状態を管理する */
export function useColumnLayoutDraft(columns: Column[]) {
  const [draft, setDraft] = useState<Column[]>(() =>
    normalizeOrder(columns.map((c) => ({ ...c }))),
  );

  // draft 変更は必ずここを通す（order の再正規化漏れを防ぐ）
  const updateDraft = useCallback((updater: (prev: Column[]) => Column[]) => {
    setDraft((prev) => normalizeOrder(updater(prev)));
  }, []);

  const groups = useMemo(() => buildGroups(draft), [draft]);

  const handleMoveGroupUp = useCallback((groupIdx: number) => {
    setDraft((prev) => moveGroup(prev, groupIdx, groupIdx - 1));
  }, []);

  const handleMoveGroupDown = useCallback((groupIdx: number) => {
    setDraft((prev) => moveGroup(prev, groupIdx, groupIdx + 1));
  }, []);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    setDraft((prev) => {
      const move = resolveGroupMove(prev, String(active.id), String(over.id));
      return move ? moveGroup(prev, move.fromIdx, move.toIdx) : prev;
    });
  }, []);

  const [cols, setCols] = useState(() => initialGridCols(columns));
  const [selectedCellKey, setSelectedCellKey] = useState<CellKey | null>(null);
  const [pendingCell, setPendingCell] = useState<CellKey | null>(null);

  const assigned = draft.filter((c) => isAssignedWithin(c, cols));
  const unassigned = draft.filter((c) => !isAssignedWithin(c, cols));

  const selectedColumn = selectedCellKey
    ? (assigned.find(
        (c) =>
          c.gridRow === selectedCellKey.row &&
          c.gridCol === selectedCellKey.col,
      ) ?? null)
    : null;

  const handleCellClick = useCallback(
    (row: number, col: number) => {
      const colAtCell = findColumnAtCell(draft, row, col);
      if (colAtCell) {
        setSelectedCellKey({ row, col });
        setPendingCell(null);
      } else {
        setPendingCell({ row, col });
        setSelectedCellKey(null);
      }
    },
    [draft],
  );

  const handleAssign = useCallback(
    (columnId: string) => {
      if (!pendingCell) return;
      updateDraft((prev) => assignToCell(prev, columnId, pendingCell));
      setPendingCell(null);
    },
    [pendingCell, updateDraft],
  );

  const handleRemove = useCallback(
    (columnId: string) => {
      updateDraft((prev) => unassign(prev, columnId));
      setSelectedCellKey(null);
    },
    [updateDraft],
  );

  const handleHeightChange = useCallback(
    (
      columnId: string,
      mode: "auto" | "fixed",
      value?: number,
      unit?: "px" | "%",
    ) => {
      updateDraft((prev) => setHeight(prev, columnId, mode, value, unit));
    },
    [updateDraft],
  );

  const handleColsChange = (value: string) => {
    const newCols = Math.max(1, Number(value));
    setCols(newCols);
    updateDraft((prev) => unassignBeyond(prev, newCols));
    setSelectedCellKey(null);
    setPendingCell(null);
  };

  return {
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
  };
}
