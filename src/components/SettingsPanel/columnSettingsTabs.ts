import { isComposeColumn, isExternalColumn } from "@/lib/columnKind";
import type { Column } from "@/types";

export type ColumnSettingsTabId = "basic" | "view" | "filter" | "css";

const COLUMN_SETTINGS_TABS: readonly ColumnSettingsTabId[] = [
  "basic",
  "view",
  "filter",
  "css",
];

/** カラム設定を開いたときに選ばれているタブ（前回の位置は記憶しない） */
export const INITIAL_COLUMN_SETTINGS_TAB: ColumnSettingsTabId = "basic";

/** 行リスト入力（NGワード・リポスト非表示・ホワイトリスト）の検証エラーが属するタブ */
export const LINE_LIST_ERROR_TAB: ColumnSettingsTabId = "filter";

/** 表示するタブ。外部サイトカラムと投稿カラムは項目が少ないためタブを出さない（null） */
export function columnSettingsTabs(
  column: Pick<Column, "pageType">,
): readonly ColumnSettingsTabId[] | null {
  return isExternalColumn(column) || isComposeColumn(column)
    ? null
    : COLUMN_SETTINGS_TABS;
}
