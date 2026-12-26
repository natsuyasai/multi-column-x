// カラム配置の下書き（列ごとのカード並び）を扱う純粋関数（React 非依存）
import { normalizeOrder } from "@/lib/columnOrder";
import type { Column } from "@/types";

/** 固定高さで値・単位が未設定のときの既定値 */
export const DEFAULT_FIXED_HEIGHT_VALUE = 400;
export const DEFAULT_FIXED_HEIGHT_UNIT = "px";

export interface HeightSpec {
  heightMode: "auto" | "fixed";
  heightValue?: number;
  heightUnit?: "px" | "%";
}

export interface Lane {
  key: string;
  cardIds: string[];
}

export interface LayoutState {
  /** index 0 = 列1 */
  lanes: Lane[];
  unassigned: string[];
  heights: Record<string, HeightSpec>;
  /** 次に作る列の key の連番 */
  nextLaneSeq: number;
}

export function createLayoutState(columns: Column[]): LayoutState {
  const isAssigned = (c: Column) => c.gridCol >= 1 && c.gridRow >= 1;
  const assigned = columns.filter(isAssigned);
  const laneCount = Math.max(1, ...assigned.map((c) => c.gridCol));
  const lanes = Array.from({ length: laneCount }, (_, i) => ({
    key: `lane-${i}`,
    cardIds: assigned
      .filter((c) => c.gridCol === i + 1)
      .sort((a, b) => a.gridRow - b.gridRow || a.order - b.order)
      .map((c) => c.id),
  }));
  const unassigned = columns.filter((c) => !isAssigned(c)).map((c) => c.id);
  const heights = Object.fromEntries(
    columns.map(({ id, heightMode, heightValue, heightUnit }) => [
      id,
      { heightMode, heightValue, heightUnit },
    ]),
  );
  return { lanes, unassigned, heights, nextLaneSeq: laneCount };
}

export interface Position {
  col: number;
  row: number;
}

/** 1始まりの位置を返す。未割当は null */
export function positionOf(state: LayoutState, id: string): Position | null {
  for (const [index, lane] of state.lanes.entries()) {
    const row = lane.cardIds.indexOf(id);
    if (row >= 0) return { col: index + 1, row: row + 1 };
  }
  return null;
}

function canMove(length: number, from: number, to: number): boolean {
  const exists = (i: number) => i >= 0 && i < length;
  return from !== to && exists(from) && exists(to);
}

export function moveLane(
  state: LayoutState,
  fromIndex: number,
  toIndex: number,
): LayoutState {
  if (!canMove(state.lanes.length, fromIndex, toIndex)) return state;
  const lanes = [...state.lanes];
  const [moved] = lanes.splice(fromIndex, 1);
  lanes.splice(toIndex, 0, moved);
  return { ...state, lanes };
}

export function addLane(state: LayoutState): LayoutState {
  const lane = { key: `lane-${state.nextLaneSeq}`, cardIds: [] };
  return {
    ...state,
    lanes: [...state.lanes, lane],
    nextLaneSeq: state.nextLaneSeq + 1,
  };
}

export function removeLane(state: LayoutState, index: number): LayoutState {
  if (state.lanes.length <= 1 || !state.lanes[index]) return state;
  return {
    ...state,
    lanes: state.lanes.filter((_, i) => i !== index),
    unassigned: [...state.unassigned, ...state.lanes[index].cardIds],
  };
}

export function appendToLane(
  state: LayoutState,
  id: string,
  laneIndex: number,
): LayoutState {
  const target = state.lanes[laneIndex];
  if (
    !target ||
    !state.heights[id] ||
    target.cardIds[target.cardIds.length - 1] === id
  ) {
    return state;
  }
  const lanes = state.lanes.map((lane, i) => {
    const rest = lane.cardIds.filter((cardId) => cardId !== id);
    return { ...lane, cardIds: i === laneIndex ? [...rest, id] : rest };
  });
  const unassigned = state.unassigned.filter((cardId) => cardId !== id);
  return { ...state, lanes, unassigned };
}

export function swapCards(
  state: LayoutState,
  activeId: string,
  targetId: string,
): LayoutState {
  const bothUnassigned = [activeId, targetId].every((id) =>
    state.unassigned.includes(id),
  );
  const unknown = !state.heights[activeId] || !state.heights[targetId];
  if (activeId === targetId || bothUnassigned || unknown) return state;
  const swap = (id: string) => {
    if (id === activeId) return targetId;
    return id === targetId ? activeId : id;
  };
  const lanes = state.lanes.map((lane) => ({
    ...lane,
    cardIds: lane.cardIds.map(swap),
  }));
  return { ...state, lanes, unassigned: state.unassigned.map(swap) };
}

export function unassignCard(state: LayoutState, id: string): LayoutState {
  if (!positionOf(state, id)) return state;
  const lanes = state.lanes.map((lane) => ({
    ...lane,
    cardIds: lane.cardIds.filter((cardId) => cardId !== id),
  }));
  return { ...state, lanes, unassigned: [...state.unassigned, id] };
}

export function setCardHeight(
  state: LayoutState,
  id: string,
  spec: HeightSpec,
): LayoutState {
  const current = state.heights[id];
  if (!current || isSameHeight(current, spec)) return state;
  return { ...state, heights: { ...state.heights, [id]: spec } };
}

export interface CardChange {
  /** 開いた時点の位置（null = 未割当） */
  origin: Position | null;
  moved: boolean;
  heightChanged: boolean;
}

function isSameHeight(a: HeightSpec, b: HeightSpec): boolean {
  if (a.heightMode !== b.heightMode) return false;
  if (a.heightMode === "auto") return true;
  return (
    (a.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE) ===
      (b.heightValue ?? DEFAULT_FIXED_HEIGHT_VALUE) &&
    (a.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT) ===
      (b.heightUnit ?? DEFAULT_FIXED_HEIGHT_UNIT)
  );
}

/** 開いた時点と違うカードだけを返す */
export function diffLayout(
  initial: LayoutState,
  current: LayoutState,
): Record<string, CardChange> {
  const changes: Record<string, CardChange> = {};
  for (const id of Object.keys(current.heights)) {
    const origin = positionOf(initial, id);
    const now = positionOf(current, id);
    const moved = origin?.col !== now?.col || origin?.row !== now?.row;
    const heightChanged = !isSameHeight(
      initial.heights[id],
      current.heights[id],
    );
    if (moved || heightChanged) {
      changes[id] = { origin, moved, heightChanged };
    }
  }
  return changes;
}

/** 下書きの位置と高さだけを columns へ反映する（他の設定は columns の値を保つ） */
export function applyLayoutToColumns(
  state: LayoutState,
  columns: Column[],
): Column[] {
  return normalizeOrder(
    columns.map((c) => {
      if (!state.heights[c.id]) return c;
      const position = positionOf(state, c.id);
      return {
        ...c,
        ...state.heights[c.id],
        gridCol: position?.col ?? 0,
        gridRow: position?.row ?? 0,
      };
    }),
  );
}

/** 高さの入力値を返す。採用できない入力は null */
export function parseHeightInput(
  text: string,
  unit: "px" | "%",
): number | null {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (value < 1 || (unit === "%" && value > 100)) return null;
  return value;
}

/** カードのある列だけを対象に移動する（空の列の位置は保つ） */
export function moveFilledLane(
  state: LayoutState,
  fromIndex: number,
  toIndex: number,
): LayoutState {
  const filled = state.lanes.filter((lane) => lane.cardIds.length > 0);
  if (!canMove(filled.length, fromIndex, toIndex)) return state;
  const [moved] = filled.splice(fromIndex, 1);
  filled.splice(toIndex, 0, moved);
  let next = 0;
  const lanes = state.lanes.map((lane) =>
    lane.cardIds.length > 0 ? filled[next++] : lane,
  );
  return { ...state, lanes };
}
