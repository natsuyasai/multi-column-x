// src/hooks/useColumnRecreation.ts
// 単一カラムの WebView の作り直し。useColumns の内部フック
import { useCallback, useEffect, useRef } from "react";
import {
  isColumnBuildStale,
  subscribeColumnBuild,
} from "@/lib/columnBuildRegistry";
import { getTopBarHeight } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { isColumnLost } from "@/lib/lostColumnRegistry";
import {
  createColumnWebview,
  removeColumnWebview,
} from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { createOffscreenMobileColumnWebview } from "./columnWebviewPlacement";
import { desktopGridBounds } from "./useDesktopColumns";
import { mobileLayoutForViewport } from "./useMobileColumns";

interface MobileSelection {
  getActiveColumnId: () => string | null;
  getWindowStartId: () => string | null;
  setActiveColumn: (
    id: string,
    options?: { keepWindow?: boolean | "sameCount" },
  ) => Promise<void>;
}

/** モバイル: 画面外に作り直し、表示ペアに含まれるなら再配置して可視化する */
async function recreateMobileColumnWebview(
  column: Column,
  dataDirectory: string,
  { getActiveColumnId, getWindowStartId, setActiveColumn }: MobileSelection,
  onCreated: () => void,
): Promise<void> {
  await createOffscreenMobileColumnWebview(
    column,
    dataDirectory,
    "recreateColumnWebview:createColumnWebview(mobile)",
  );
  onCreated();
  // 再作成したカラムが現在の表示ペア（アクティブ or その隣）に含まれるなら
  // setActiveColumn で再配置して可視化する（2カラム時、右隣カラムの再作成でも必要）。
  // 作成の待機中に選択やカラム構成が変わりうるため、開始時ではなくこの時点の値で判定する。
  const latestActiveColumnId = getActiveColumnId();
  if (latestActiveColumnId) {
    const displayLayout = mobileLayoutForViewport(
      useAppStore.getState().columns,
      latestActiveColumnId,
      getWindowStartId(),
    );
    if (displayLayout[column.id] && displayLayout[column.id].x >= 0) {
      await setActiveColumn(latestActiveColumnId, { keepWindow: true });
    }
  }
}

/** 構築後に埋め込み設定が変わったままか（ストアに無ければ false） */
function isStaleNow(columnId: string): boolean {
  const { columns, globalSettings } = useAppStore.getState();
  const column = columns.find((c) => c.id === columnId);
  return column !== undefined && isColumnBuildStale(column, globalSettings);
}

interface ColumnRecreationDeps extends MobileSelection {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  dialogOpenRef: React.RefObject<boolean>;
  recalculateAllBounds: () => Promise<void>;
  hideColumnWebviews: () => Promise<void>;
}

// 単一カラムの WebView を破棄して作り直す。WebKitGTK の WebProcess が
// クラッシュ（白画面/フリーズ）した WebView を、ヘッダの再読み込みボタンや
// クラッシュ検知イベントから復旧させるために使う。
export function useColumnRecreation({
  containerRef,
  scrollbarRef,
  dialogOpenRef,
  getActiveColumnId,
  setActiveColumn,
  getWindowStartId,
  recalculateAllBounds,
  hideColumnWebviews,
}: ColumnRecreationDeps) {
  const recreateNow = useCallback(
    async (columnId: string, onCreated: () => void) => {
      const {
        columns: currentColumns,
        accounts: currentAccounts,
        isMobile,
        topBarExpanded,
      } = useAppStore.getState();
      const column = currentColumns.find((c) => c.id === columnId);
      if (!column) return;
      const dataDirectory = await resolveColumnDataDirectory(
        column,
        currentAccounts,
      );
      if (dataDirectory === undefined) return;

      await removeColumnWebview(columnId).catch(
        logError("recreateColumnWebview:removeColumnWebview"),
      );

      // ダイアログ表示中に作り直すと新 WebView が通常座標で前面に残るため退避する。
      // ダイアログを閉じた時点で App 側の effect が正しく再配置する。
      const hideIfDialogOpen = async () => {
        if (dialogOpenRef.current) {
          await hideColumnWebviews();
        }
      };

      if (isMobile) {
        await recreateMobileColumnWebview(
          column,
          dataDirectory,
          { getActiveColumnId, getWindowStartId, setActiveColumn },
          onCreated,
        );
        await hideIfDialogOpen();
        return;
      }

      if (!containerRef.current) {
        await hideIfDialogOpen();
        return;
      }
      const containerHeight = containerRef.current.clientHeight;
      const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
      const bounds = desktopGridBounds(currentColumns, {
        containerHeight,
        scrollLeft,
        topBarHeight: getTopBarHeight(topBarExpanded),
      });
      const b = bounds[columnId];
      if (!b) {
        await hideIfDialogOpen();
        return;
      }

      await createColumnWebview(column, dataDirectory, b).catch(
        logError("recreateColumnWebview:createColumnWebview"),
      );
      onCreated();
      // Linux ではカラムを非表示で作成するため、作成後に recalculateAllBounds で
      // 正しい座標に配置・表示する。
      await recalculateAllBounds();
      await hideIfDialogOpen();
    },
    [
      containerRef,
      scrollbarRef,
      dialogOpenRef,
      getActiveColumnId,
      setActiveColumn,
      getWindowStartId,
      recalculateAllBounds,
      hideColumnWebviews,
    ],
  );

  // 作成がまだ終わっていない作り直し（カラム ID → 作り直し全体の完了）
  const creatingRef = useRef(new Map<string, Promise<void>>());
  // 作成が終わる前に来た要求は、実行中のものにまとめる（⟳ の連打で何度も読み込み直さない）。
  // 作成の後（配置の途中など）に来た要求は、新しい WebView の異常終了かもしれないため作り直す。
  const recreate = useCallback(
    async (columnId: string) => {
      const creating = creatingRef.current;
      const current = creating.get(columnId);
      if (current) {
        // 応答より先に異常終了の通知が届いていれば、実行中のものでは直らない
        const lostAfterCreation = isColumnLost(columnId);
        await current;
        if (!lostAfterCreation || !isColumnLost(columnId)) return;
      }
      const joined = creating.get(columnId);
      if (joined) return joined;
      const onCreated = () => creating.delete(columnId);
      const run = recreateNow(columnId, onCreated).finally(() => {
        if (creating.get(columnId) === run) creating.delete(columnId);
      });
      creating.set(columnId, run);
      await run;
    },
    [recreateNow],
  );

  // 作成中に設定が変わると、設定の適用側の「古いカラムの作り直し」は未作成のこのカラムを
  // 対象にできない。作成し終えた時点で古ければ、ここで作り直す。
  const recreateRef = useRef(recreate);
  useEffect(() => {
    recreateRef.current = recreate;
  }, [recreate]);
  useEffect(
    () =>
      subscribeColumnBuild(({ type, columnId }) => {
        if (type !== "built" || !isStaleNow(columnId)) return;
        const current = creatingRef.current.get(columnId) ?? Promise.resolve();
        void current
          .then(() => {
            if (isStaleNow(columnId)) return recreateRef.current(columnId);
          })
          .catch(logError("recreateColumnWebview:staleAfterCreation"));
      }),
    [],
  );

  return recreate;
}
