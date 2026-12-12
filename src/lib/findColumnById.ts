import type { Column } from "@/types";

/** id が未指定（null）なら undefined、指定ありなら該当カラムを返す */
export function findColumnById(
  columns: Column[],
  id: string | null,
): Column | undefined {
  return id ? columns.find((c) => c.id === id) : undefined;
}
