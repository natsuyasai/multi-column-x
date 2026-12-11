import {
  DEFAULT_COLUMN_SETTINGS,
  normalizeColumnLabel,
  type Column,
  type ColumnSettings,
  type GlobalSettings,
  type PageType,
} from "@/types";

/** カラム追加ダイアログの入力値 */
export interface AddColumnFormValues {
  accountId: string;
  pageType: PageType;
  homeTabName: string;
  searchQuery: string;
  listId: string;
  customUrl: string;
  label: string;
}

interface BuildNewColumnParams {
  id: string;
  form: AddColumnFormValues;
  isExternal: boolean;
  globalSettings: GlobalSettings;
  existingColumns: Column[];
}

/** 既存カラムの最大の列番号の次の列（0 以下の列番号は無視する） */
function nextGridCol(existingColumns: Column[]): number {
  const occupiedCols = existingColumns
    .map((c) => c.gridCol)
    .filter((g) => g >= 1);
  return occupiedCols.length > 0 ? Math.max(...occupiedCols) + 1 : 1;
}

/** 新規カラムの設定。外部サイトはカスタム CSS 以外を引き継がない */
function newColumnSettings(
  isExternal: boolean,
  globalSettings: GlobalSettings,
): ColumnSettings {
  if (isExternal) {
    return {
      ...DEFAULT_COLUMN_SETTINGS,
      customCSS: globalSettings.defaultColumnCustomCSS,
    };
  }
  return {
    ...DEFAULT_COLUMN_SETTINGS,
    autoReloadEnabled: globalSettings.defaultAutoReloadEnabled,
    autoReloadInterval: globalSettings.defaultAutoReloadInterval,
    showCountdown: globalSettings.defaultShowCountdown,
    hideHeaderEnabled: globalSettings.defaultHideHeaderEnabled,
    hideTweetInputEnabled: globalSettings.defaultHideTweetInputEnabled,
    showCustomMenu: globalSettings.defaultShowCustomMenu,
    scrollPosRestoreEnabled: globalSettings.defaultScrollPosRestoreEnabled,
    customCSS: globalSettings.defaultColumnCustomCSS,
    smallImageEnabled: globalSettings.smallImageEnabled,
    smallImageWidth: globalSettings.smallImageWidth,
    blurImageEnabled: globalSettings.blurImageEnabled,
    blurImageAmount: globalSettings.blurImageAmount,
  };
}

/** カラム追加ダイアログの入力値から新規カラムを作る */
export function buildNewColumn({
  id,
  form,
  isExternal,
  globalSettings,
  existingColumns,
}: BuildNewColumnParams): Column {
  const { pageType } = form;
  return {
    id,
    accountId: isExternal ? id : form.accountId,
    pageType,
    homeTabName:
      pageType === "home" && form.homeTabName ? form.homeTabName : undefined,
    searchQuery: pageType === "search" ? form.searchQuery : undefined,
    searchLiveTab: pageType === "search" ? true : undefined,
    listId: pageType === "list" ? form.listId : undefined,
    customUrl: pageType === "custom" || isExternal ? form.customUrl : undefined,
    label: normalizeColumnLabel(form.label),
    width: 350,
    order: 9999,
    gridRow: 1,
    gridCol: nextGridCol(existingColumns),
    heightMode: "auto",
    settings: newColumnSettings(isExternal, globalSettings),
  };
}
