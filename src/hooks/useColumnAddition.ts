// src/hooks/useColumnAddition.ts
// カラムの追加（store への追加と WebView の作成）。useColumns の内部フック
import { useCallback } from "react";
import { getTopBarHeight, type ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { createColumnWebview } from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import { createOffscreenMobileColumnWebview } from "./columnWebviewPlacement";
import { desktopGridBounds } from "./useDesktopColumns";

interface ColumnAdditionDeps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  accounts: Account[];
  addColumn: (column: Column) => void;
  setActiveColumn: (id: string) => Promise<void>;
  setColumnBounds: (bounds: Record<string, ColumnBounds>) => void;
}

export function useColumnAddition({
  containerRef,
  scrollbarRef,
  accounts,
  addColumn,
  setActiveColumn,
  setColumnBounds,
}: ColumnAdditionDeps) {
  return useCallback(
    // store へ追加できたら true、追加前に中断したら false を返す
    async (column: Column): Promise<boolean> => {
      if (!containerRef.current) return false;
      const dataDirectory = await resolveColumnDataDirectory(column, accounts);
      if (dataDirectory === undefined) return false;

      addColumn(column);

      const { isMobile } = useAppStore.getState();
      if (isMobile) {
        // 追加カラムは非表示で作成する（activeColumnId: null なので必ず画面外 bounds になる）
        await createOffscreenMobileColumnWebview(
          column,
          dataDirectory,
          "handleAddColumn:createColumnWebview(mobile)",
        );
        // 作成を待つ間に削除されたカラムは選択しない
        if (!isColumnInStore(column.id)) return true;
        // 追加したカラムを常にアクティブにする
        await setActiveColumn(column.id);
        return true;
      }

      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const { topBarExpanded, columns: updatedColumns } =
        useAppStore.getState();
      const topBarHeight = getTopBarHeight(topBarExpanded);

      const bounds = desktopGridBounds(updatedColumns, {
        containerHeight,
        scrollLeft,
        topBarHeight,
      });

      setColumnBounds(bounds);
      const b = bounds[column.id];
      if (!b) return true;

      await createColumnWebview(column, dataDirectory, b).catch(
        logError("handleAddColumn:createColumnWebview"),
      );
      return true;
    },
    [
      containerRef,
      scrollbarRef,
      accounts,
      addColumn,
      setActiveColumn,
      setColumnBounds,
    ],
  );
}
