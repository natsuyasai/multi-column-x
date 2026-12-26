import { useMemo, useState } from "react";
import type { Column } from "@/types";
import {
  applyLayoutToColumns,
  createLayoutState,
  diffLayout,
} from "./columnLayoutState";

/** カラム配置の下書き。開いた時点の配置を保持し、位置と高さの変更だけを持つ */
export function useColumnLayoutDraft(columns: Column[]) {
  const [initial] = useState(() => createLayoutState(columns));
  const [state, setState] = useState(initial);
  const ids = useMemo(() => new Set(columns.map((c) => c.id)), [columns]);
  const changes = useMemo(() => diffLayout(initial, state), [initial, state]);
  const changedCount = Object.keys(changes).filter((id) => ids.has(id)).length;
  return {
    state,
    changes,
    changedCount,
    dirty: changedCount > 0,
    unassignedCount: state.unassigned.filter((id) => ids.has(id)).length,
    update: setState,
    reset: () => setState(initial),
    merge: (latest: Column[]) => applyLayoutToColumns(state, latest),
  };
}

export type ColumnLayoutDraft = ReturnType<typeof useColumnLayoutDraft>;
