import { useCallback, useId, useState } from "react";
import { useTabListKeyboard } from "@/hooks/useTabListKeyboard";
import type { Column } from "@/types";
import {
  columnSettingsTabs,
  INITIAL_COLUMN_SETTINGS_TAB,
  type ColumnSettingsTabId,
} from "./columnSettingsTabs";

/** カラム設定のタブ（選択中のタブ・要素 id・キーボード操作） */
export function useColumnSettingsTabs(column: Column) {
  const tabs = columnSettingsTabs(column);
  const [activeTab, setActiveTab] = useState<ColumnSettingsTabId>(
    INITIAL_COLUMN_SETTINGS_TAB,
  );
  const tabIdPrefix = useId();
  const panelId = `${tabIdPrefix}-panel`;
  const tabElementId = useCallback(
    (id: ColumnSettingsTabId) => `${tabIdPrefix}-tab-${id}`,
    [tabIdPrefix],
  );
  const onTabKeyDown = useTabListKeyboard({
    ids: tabs ?? [],
    current: activeTab,
    orientation: "horizontal",
    onSelect: setActiveTab,
    elementId: tabElementId,
  });

  return {
    tabs,
    activeTab,
    setActiveTab,
    panelId,
    tabElementId,
    onTabKeyDown,
  };
}
