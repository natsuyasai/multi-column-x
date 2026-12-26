// src/hooks/useDesktopColumns.ts
// デスクトップのグリッド bounds 管理・リサイズ追従・起動時復元
import { getCurrentWindow } from "@tauri-apps/api/window";
import { platform } from "@tauri-apps/plugin-os";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { subscribeColumnBuild } from "../lib/columnBuildRegistry";
import { isCollapsed } from "../lib/elementSize";
import {
  getHeaderHeight,
  getScrollbarHeight,
  getTopBarHeight,
  calculateGridBounds,
  type ColumnBounds,
} from "../lib/gridLayout";
import { logError } from "../lib/log";
import { rafThrottle } from "../lib/rafThrottle";
import { serializeLatest } from "../lib/serializeLatest";
import { resizeColumnWebview } from "../services/columnWebview";
import { useAppStore } from "../store/useAppStore";
import type { Column } from "../types";
import { desktopOffscreenBounds } from "./columnWebviewPlacement";
import { createDesktopColumnsSerially } from "./desktopColumnRestore";

interface DesktopColumnsArgs {
  containerRef: React.RefObject<HTMLDivElement | null>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  /** ダイアログが開いている間はリサイズによる WebView 再配置を抑制する */
  dialogOpenRef: React.RefObject<boolean>;
  /** モバイル時の再計算はアクティブカラムの再配置に委譲する */
  activeColumnId: string | null;
  setActiveColumn: (
    id: string,
    options?: { keepWindow?: boolean | "sameCount" },
  ) => Promise<void>;
}

interface DesktopViewport {
  containerHeight: number;
  scrollLeft: number;
  topBarHeight: number;
}

// 直前に測れたコンテナの高さ。最小化の間は 0 になり、その値で作ると高さの無いカラムになる
let lastContainerHeight = 0;

/**
 * デスクトップの全カラム WebView 配置を計算する。
 * getHeaderHeight / getScrollbarHeight の取得元を一本化するためのラッパー。
 * コンテナの高さが 0 なら、直前に測れた高さで計算する。
 */
export function desktopGridBounds(
  columns: Column[],
  viewport: DesktopViewport,
): Record<string, ColumnBounds> {
  if (viewport.containerHeight > 0) {
    lastContainerHeight = viewport.containerHeight;
  }
  return calculateGridBounds(columns, {
    containerHeight: viewport.containerHeight || lastContainerHeight,
    scrollLeft: viewport.scrollLeft,
    headerHeight: getHeaderHeight(),
    scrollbarHeight: getScrollbarHeight(),
    topBarHeight: viewport.topBarHeight,
  });
}

/**
 * 作成し終えたカラムを置き直す。Linux は非表示で作成するため、配置しないと表示されない。
 * 作成中に開いたダイアログの退避は存在しない WebView に当たって空振りしているため、
 * ここで退避する。順次作成の途中の通常位置への配置は、順次作成の側が時機を見て行う。
 */
function useBuiltColumnPlacement({
  containerRef,
  dialogOpenRef,
  restoringRef,
  recalculate,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  dialogOpenRef: React.RefObject<boolean>;
  restoringRef: React.RefObject<Set<string> | null>;
  recalculate: () => Promise<void>;
}): void {
  useEffect(
    () =>
      subscribeColumnBuild(({ type, columnId }) => {
        const { isMobile, columns, topBarExpanded } = useAppStore.getState();
        if (type !== "built" || isMobile) return;
        const column = columns.find((c) => c.id === columnId);
        if (!column) return;
        if (dialogOpenRef.current) {
          const offscreen = desktopOffscreenBounds(
            column,
            getTopBarHeight(topBarExpanded) + getHeaderHeight(),
            undefined,
            containerRef.current?.clientHeight || undefined,
          );
          void resizeColumnWebview(columnId, offscreen).catch(
            logError("useDesktopColumns:evacuateBuiltColumn"),
          );
        } else if (!restoringRef.current) {
          void recalculate();
        }
      }),
    [containerRef, dialogOpenRef, restoringRef, recalculate],
  );
}

export function useDesktopColumns({
  containerRef,
  scrollbarRef,
  dialogOpenRef,
  activeColumnId,
  setActiveColumn,
}: DesktopColumnsArgs) {
  const isMobile = useAppStore((s) => s.isMobile);
  const [columnBounds, setColumnBounds] = useState<
    Record<string, ColumnBounds>
  >({});

  // 起動時・一斉読み込みの復元中に、作成済みのカラム ID を持つ（復元中以外は null）。
  // 復元は 1 件ずつ時間をかけて作るため、その間に再配置（リサイズ・スクロール）が走っても
  // 未作成の WebView へ resize を投げないよう、作成済みのカラムだけを配置する。
  const restoringRef = useRef<Set<string> | null>(null);

  // デスクトップの全カラム再配置（1 回分）。状態は実行開始時に読む。
  const recalculateDesktopBounds = useCallback(async () => {
    if (!containerRef.current) return;
    // Windows では最小化でコンテナの大きさが 0 になる。戻したときのリサイズで配置し直す
    if (isCollapsed(containerRef.current)) return;
    const containerHeight = containerRef.current.clientHeight;
    const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
    const { columns: currentColumns, topBarExpanded } = useAppStore.getState();
    const topBarHeight = getTopBarHeight(topBarExpanded);

    const bounds = desktopGridBounds(currentColumns, {
      containerHeight,
      scrollLeft,
      topBarHeight,
    });

    setColumnBounds(bounds);

    // 退避中のカラムを通常位置へ戻すとダイアログの前面に出る。閉じたときに再配置される。
    // 契機（スクロール・ウィンドウの移動・タイマー・保留分）によらず、送る直前に見る。
    if (dialogOpenRef.current) return;
    const restoring = restoringRef.current;
    await Promise.all(
      Object.entries(bounds)
        .filter(([columnId]) => !restoring || restoring.has(columnId))
        .map(([columnId, b]) =>
          resizeColumnWebview(columnId, b).catch(
            logError("recalculateAllBounds:resizeColumnWebview"),
          ),
        ),
    );
  }, [containerRef, scrollbarRef, dialogOpenRef]);

  // 再配置は直列化する（同時実行 1 件まで。実行中の要求は完了後に最新状態で 1 回だけ実行）。
  // 前回の resize_column_webview の完了前に次を投げると、Linux で古い位置指定が新しい位置指定を
  // 追い越して残り、横スクロール後に一部のカラムだけ位置が戻らないことがある。
  const recalculateDesktopRef = useRef(recalculateDesktopBounds);
  recalculateDesktopRef.current = recalculateDesktopBounds;
  const serializedRecalculate = useMemo(
    () => serializeLatest(() => recalculateDesktopRef.current()),
    [],
  );
  useEffect(
    () => () => serializedRecalculate.cancel(),
    [serializedRecalculate],
  );

  // 全カラムのboundsを再計算して更新
  const recalculateAllBounds = useCallback(async () => {
    const { isMobile } = useAppStore.getState();
    if (isMobile) {
      if (activeColumnId) {
        // 表示列数が変わらない限り、表示中のカラムの組を保ったまま配置し直す
        await setActiveColumn(activeColumnId, { keepWindow: "sameCount" });
      }
      return;
    }
    await serializedRecalculate();
  }, [activeColumnId, setActiveColumn, serializedRecalculate]);

  useBuiltColumnPlacement({
    containerRef,
    dialogOpenRef,
    restoringRef,
    recalculate: serializedRecalculate,
  });

  const restoreDesktopColumns = useCallback(
    async (
      currentColumns: Column[],
      currentAccounts: ReturnType<typeof useAppStore.getState>["accounts"],
      containerHeight: number,
      scrollLeft: number,
      topBarHeight: number,
    ) => {
      const bounds = desktopGridBounds(currentColumns, {
        containerHeight,
        scrollLeft,
        topBarHeight,
      });

      setColumnBounds(bounds);

      await createDesktopColumnsSerially({
        columns: currentColumns,
        accounts: currentAccounts,
        bounds,
        topBarHeight,
        containerHeight,
        isDialogOpen: () => dialogOpenRef.current,
        recalculate: recalculateAllBounds,
        restoringRef,
      });

      // 最後に全カラムを再配置する（Linux では最後の 1 件もここで配置・表示する）。
      // ダイアログ表示中は画面外のままにする（閉じたときの再配置で通常位置に並ぶ）。
      if (dialogOpenRef.current) return;
      await recalculateAllBounds();
    },
    [recalculateAllBounds, dialogOpenRef],
  );

  // ウィンドウリサイズ時に全カラムを再配置（ダイアログ表示中は仮想キーボード起因のリサイズを無視）
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const handleResize = () => {
      if (dialogOpenRef.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        recalculateAllBounds();
      }, 100);
    };
    window.addEventListener("resize", handleResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", handleResize);
    };
  }, [recalculateAllBounds, dialogOpenRef]);

  // Linux: カラム WebView は独立したウィンドウのため、メインウィンドウ移動時に位置を再計算する
  useEffect(() => {
    if (isMobile || platform() !== "linux") return;
    const unlistenPromise = getCurrentWindow().onMoved(() => {
      recalculateAllBounds();
    });
    return () => {
      void unlistenPromise
        .then((fn) => fn())
        .catch(logError("useDesktopColumns:onMoved"));
    };
  }, [isMobile, recalculateAllBounds]);

  // 下部スクロールバー操作 → WebView 追従。
  // scroll は高頻度で発火するため rAF で 1 フレーム 1 回に間引く。間引かないと
  // Linux で resize_column_webview（WebviewWindow 再配置）が連続発火し、
  // WebKitGTK WebProcess が高負荷でクラッシュする要因になる。
  const recalculateRef = useRef(recalculateAllBounds);
  recalculateRef.current = recalculateAllBounds;
  const handleScrollbarScroll = useMemo(
    () => rafThrottle(() => recalculateRef.current()),
    [],
  );
  useEffect(
    () => () => handleScrollbarScroll.cancel(),
    [handleScrollbarScroll],
  );

  return {
    columnBounds,
    setColumnBounds,
    recalculateAllBounds,
    restoreDesktopColumns,
    handleScrollbarScroll,
  };
}
