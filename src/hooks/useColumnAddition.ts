// src/hooks/useColumnAddition.ts
// カラムの追加（store への追加と WebView の作成）。useColumns の内部フック
import { useCallback } from "react";
import i18n from "@/i18n";
import { getTopBarHeight, type ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { isColumnLost } from "@/lib/lostColumnRegistry";
import { createColumnWebview } from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import { showAccountNotice } from "./accountNoticeChannel";
import { createOffscreenMobileColumnWebview } from "./columnWebviewPlacement";
import { desktopGridBounds } from "./useDesktopColumns";

function showColumnAddFailure(): void {
  showAccountNotice({
    title: i18n.t("columns:notice.addFailedTitle"),
    message: i18n.t("columns:notice.addFailedMessage"),
  });
}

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
      let dataDirectory: string | undefined;
      try {
        dataDirectory = await resolveColumnDataDirectory(column, accounts);
      } catch (e) {
        logError("handleAddColumn:resolveColumnDataDirectory")(e);
        showColumnAddFailure();
        return false;
      }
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
        // 作成の失敗は上の関数内でログに出るだけなので、失われた記録で判定する。
        // 通知は配置の後に出す（先に出すと配置が通知の上にカラムを描く）
        if (isColumnLost(column.id)) showColumnAddFailure();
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

      await createColumnWebview(column, dataDirectory, b).catch((e) => {
        logError("handleAddColumn:createColumnWebview")(e);
        showColumnAddFailure();
      });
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
