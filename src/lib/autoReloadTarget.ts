import { isComposeColumn, isExternalColumn } from "@/lib/columnKind";
import type { Column } from "@/types";

/**
 * 自動更新の対象にできるカラムか。external（外部サイト）・list（リスト詳細）・
 * compose（投稿フォームだけを表示し、更新する対象が無い）は対象外。
 */
export function isAutoReloadSupported(
  column: Pick<Column, "pageType">,
): boolean {
  return (
    !isExternalColumn(column) &&
    !isComposeColumn(column) &&
    column.pageType !== "list"
  );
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
