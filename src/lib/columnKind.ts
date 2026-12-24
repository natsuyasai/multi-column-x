// src/lib/columnKind.ts
// カラムの種別判定。services / lib の双方から使えるよう lib に置く（services/externalColumn が再エクスポートする）
import type { Column } from "@/types";

/** カラムが external（アカウント非依存の任意URLカラム）かどうかを判定する */
export function isExternalColumn(column: Pick<Column, "pageType">): boolean {
  return column.pageType === "external";
}

/** カラムが compose（投稿フォームだけを表示するカラム）かどうかを判定する */
export function isComposeColumn(column: Pick<Column, "pageType">): boolean {
  return column.pageType === "compose";
}
