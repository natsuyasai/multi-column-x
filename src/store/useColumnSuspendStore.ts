// 休止しているカラムの状態（Linux のみ）。永続化しない（起動し直すとすべてのカラムを開く）。
import { create } from "zustand";

/**
 * - suspended: ページを閉じてメモリを空けている
 * - waking: 開き直しの順番待ち、または開き始めるところ
 * - failed: 開き始められなかった
 */
export type ColumnSuspendState = "suspended" | "waking" | "failed";

interface ColumnSuspendStore {
  states: Readonly<Record<string, ColumnSuspendState>>;
  setState: (columnId: string, state: ColumnSuspendState) => void;
  clear: (columnId: string) => void;
  clearAll: () => void;
}

export const useColumnSuspendStore = create<ColumnSuspendStore>((set) => ({
  states: {},
  setState: (columnId, state) =>
    set((s) => ({ states: { ...s.states, [columnId]: state } })),
  clear: (columnId) =>
    set((s) => {
      if (!(columnId in s.states)) return s;
      const states = { ...s.states };
      delete states[columnId];
      return { states };
    }),
  clearAll: () => set({ states: {} }),
}));

/** ページを閉じているカラムか（開き直しの途中と失敗も含む） */
export function isColumnSuspended(columnId: string): boolean {
  return columnId in useColumnSuspendStore.getState().states;
}
