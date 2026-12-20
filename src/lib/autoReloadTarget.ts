import { isExternalColumn } from "@/lib/columnKind";
import type { Column } from "@/types";

/** 自動更新の対象にできるカラムか。external（外部サイト）と list（リスト詳細）は対象外。 */
export function isAutoReloadSupported(
  column: Pick<Column, "pageType">,
): boolean {
  return !isExternalColumn(column) && column.pageType !== "list";
}

/** 自動更新の対象か（対応カラムで、自動更新オンで、周期が正）。 */
export function isAutoReloadTarget(
  column: Pick<Column, "pageType" | "settings">,
): boolean {
  return (
    isAutoReloadSupported(column) &&
    column.settings.autoReloadEnabled &&
    column.settings.autoReloadInterval > 0
  );
}
