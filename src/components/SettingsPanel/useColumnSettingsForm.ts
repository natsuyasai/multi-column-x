import type React from "react";
import { useCallback, useState } from "react";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import type { AppTFunction } from "@/i18n/types";
import { nextColumnSettingsOnSmallImageChange } from "@/lib/scrollRestoreSetting";
import {
  normalizeColumnLabel,
  type Column,
  type ColumnSettings,
} from "@/types";
import {
  AUTO_RELOAD_INTERVAL_RANGE,
  COLUMN_WIDTH_RANGE,
  toIntegerInRange,
} from "../AppSettingsPanel/numericRanges";
import {
  hasColumnSettingsChanges,
  type ColumnSettingsFormState,
} from "./columnSettingsChanges";
import { columnSettingsTabs } from "./columnSettingsTabs";
import {
  nextLineListErrors,
  validateLineListInputs,
  type LineListErrors,
  type LineListTexts,
} from "./lineListInputs";

export type UpdateSetting = <K extends keyof ColumnSettings>(
  key: K,
  value: ColumnSettings[K],
) => void;

interface UseColumnSettingsFormParams {
  column: Column;
  t: AppTFunction;
  onApply: (
    columnId: string,
    settings: ColumnSettings,
    width: number,
    label: string | undefined,
  ) => void;
  onClose: () => void;
  /** 行リスト入力の検証エラーで適用できなかったとき */
  onLineListInvalid: () => void;
}

/** マウント時のカラムからフォームの初期値を作る */
function initialFormOf(column: Column): ColumnSettingsFormState {
  return {
    settings: { ...column.settings },
    width: column.width,
    labelText: column.label ?? "",
    lineListTexts: {
      ngWords: (column.settings.ngWords ?? []).join("\n"),
      repostHiddenUserIds: (column.settings.repostHiddenUserIds ?? []).join(
        "\n",
      ),
      whitelistWords: (column.settings.whitelistWords ?? []).join("\n"),
    },
  };
}

/** カラム設定の編集中の値・未適用の変更の確認・適用 */
export function useColumnSettingsForm({
  column,
  t,
  onApply,
  onClose,
  onLineListInvalid,
}: UseColumnSettingsFormParams) {
  // マウント時の値を1回だけ保持し、未適用の変更の判定に使う
  const [initialForm] = useState<ColumnSettingsFormState>(() =>
    initialFormOf(column),
  );
  const [settings, setSettings] = useState<ColumnSettings>(
    initialForm.settings,
  );
  const [width, setWidth] = useState<number>(initialForm.width);
  const [labelText, setLabelText] = useState<string>(initialForm.labelText);
  const [lineListTexts, setLineListTexts] = useState<LineListTexts>(
    initialForm.lineListTexts,
  );
  const guard = useUnsavedChangesGuard(
    hasColumnSettingsChanges(initialForm, {
      settings,
      width,
      labelText,
      lineListTexts,
    }),
    onClose,
  );
  // 確認メッセージ自身が Esc を処理するため、表示中はパネル側の Esc を無効にする
  const noop = useCallback(() => {}, []);
  const [lineListErrors, setLineListErrors] = useState<LineListErrors>({
    ngWords: null,
    repostHiddenUserIds: null,
    whitelistWords: null,
  });

  const updateSetting: UpdateSetting = (key, value) =>
    setSettings((s) =>
      key === "smallImageEnabled"
        ? nextColumnSettingsOnSmallImageChange(s, value as boolean)
        : { ...s, [key]: value },
    );

  const setLineListText = (key: keyof LineListTexts, value: string) =>
    setLineListTexts((prev) => ({ ...prev, [key]: value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const apply = (next: ColumnSettings) =>
      onApply(
        column.id,
        {
          ...next,
          autoReloadInterval: toIntegerInRange(
            next.autoReloadInterval,
            AUTO_RELOAD_INTERVAL_RANGE,
          ),
        },
        toIntegerInRange(width, COLUMN_WIDTH_RANGE),
        normalizeColumnLabel(labelText),
      );
    // 行リスト欄を表示しないカラムは、保存値を検証せずそのまま残す
    if (columnSettingsTabs(column) === null) {
      apply(settings);
      return;
    }

    const result = validateLineListInputs(lineListTexts, t);
    setLineListErrors((prev) => nextLineListErrors(prev, result));
    if (result.kind === "invalid") {
      onLineListInvalid();
      return;
    }

    apply({ ...settings, ...result.values });
  };

  const hasLineListError = Object.values(lineListErrors).some(
    (e) => e !== null,
  );

  return {
    settings,
    updateSetting,
    width,
    setWidth,
    labelText,
    setLabelText,
    lineListTexts,
    setLineListText,
    lineListErrors,
    hasLineListError,
    guard,
    noop,
    handleSubmit,
  };
}
