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
  const [revision, setRevision] = useState(0);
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
    /** 元に戻すたびに増える。画面側の選択状態や吹き出しを作り直すための key */
    revision,
    reset: () => {
      setState(initial);
      setRevision((n) => n + 1);
    },
    merge: (latest: Column[]) => applyLayoutToColumns(state, latest),
  };
}

export type ColumnLayoutDraft = ReturnType<typeof useColumnLayoutDraft>;
