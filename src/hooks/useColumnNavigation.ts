// src/hooks/useColumnNavigation.ts
// カラムへのジャンプ・スクロールバー追従・手動更新（先頭スクロール＋リロード）を
// まとめたフック。「フォーカスカラム」の状態もここに閉じ込める。
import { useCallback, useEffect, useState } from "react";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { RELOAD_ALL_START_GAP_MS } from "@/lib/autoReloadScheduler";
import { normalizeAutoReloadTiming } from "@/lib/autoReloadTiming";
import { isExternalColumn } from "@/lib/columnKind";
import { sortByOrder } from "@/lib/columnOrder";
import type { ColumnBounds } from "@/lib/gridLayout";
import { runSeriallyWithInterval } from "@/lib/serialRunner";
import { autoReloadScheduler } from "@/services/autoReloadScheduler";
import { reloadColumnOrRecreate } from "@/services/columnReload";
import { endReloadAll, tryBeginReloadAll } from "@/services/reloadAllGate";
import { useAppStore } from "@/store/useAppStore";
import { isColumnSuspended } from "@/store/useColumnSuspendStore";
import type { Column } from "@/types";

interface UseColumnNavigationArgs {
  columns: Column[];
  columnBounds: Record<string, ColumnBounds>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  dialogOpen: boolean;
  recreateColumnWebview: (columnId: string) => Promise<void>;
}

interface UseColumnNavigationResult {
  handleJumpToColumn: (columnId: string) => void;
  jumpToColumnWhenReady: (columnId: string) => void;
  handleJumpToColumnByIndex: (index: number) => void;
  handleReload: (columnId: string) => Promise<void>;
  handleReloadAll: () => Promise<void>;
  handleReloadFocusedColumn: () => void;
  handleDoubleTapColumn: (columnId: string) => void;
}

export function useColumnNavigation({
  columns,
  columnBounds,
  scrollbarRef,
  dialogOpen,
  recreateColumnWebview,
}: UseColumnNavigationArgs): UseColumnNavigationResult {
  // 「フォーカスカラム」= 最後に 1-9 ジャンプ／TopBar クリックでジャンプしたカラム。
  // r キーでのリロード対象を決めるために使う（無ければ order 最小の先頭カラムにフォールバック）。
  const [lastFocusedColumnId, setLastFocusedColumnId] = useState<string | null>(
    null,
  );

  const handleJumpToColumn = useCallback(
    (columnId: string) => {
      setLastFocusedColumnId(columnId);
      const el = scrollbarRef.current;
      if (!el) return;
      const bounds = columnBounds[columnId];
      if (!bounds) return;
      const currentScroll = el.scrollLeft ?? 0;
      el.scrollLeft = currentScroll + bounds.x;
    },
    [columnBounds, scrollbarRef],
  );

  // カラム追加直後など、bounds がまだ無いカラムへのジャンプ予約。
  // bounds が揃い、かつダイアログが閉じた時点で 1 回だけジャンプする。
  const [pendingJumpId, setPendingJumpId] = useState<string | null>(null);
  const jumpToColumnWhenReady = useCallback((columnId: string) => {
    setPendingJumpId(columnId);
  }, []);

  useEffect(() => {
    if (pendingJumpId === null || dialogOpen) return;
    if (!columnBounds[pendingJumpId]) return;
    handleJumpToColumn(pendingJumpId);
    setPendingJumpId(null);
  }, [pendingJumpId, dialogOpen, columnBounds, handleJumpToColumn]);

  const handleJumpToColumnByIndex = useCallback(
    (index: number) => {
      const sorted = sortByOrder(columns);
      const col = sorted[index];
      if (col) handleJumpToColumn(col.id);
    },
    [columns, handleJumpToColumn],
  );

  // 手動更新（ヘッダー・設定パネル・r キー・ダブルタップ）の共通処理:
  // 埋め込み設定が構築時から変わっていれば WebView を再構築し、
  // そうでなければスクロール位置にかかわらず先頭へ戻して更新する。
  const reloadOrRecreate = useCallback(
    (columnId: string) =>
      reloadColumnOrRecreate(
        columnId,
        WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
        recreateColumnWebview,
      ),
    [recreateColumnWebview],
  );

  const handleReload = reloadOrRecreate;

  // 全カラム再読み込み: external と休止中以外を並列に更新し、自動更新カウントダウンを振り直させる。
  // 復元中・対象 0 件のときは何もしない。個々の失敗は他カラムの更新を止めない。
  const handleReloadAll = useCallback(async () => {
    if (useAppStore.getState().restoreInProgress) return;
    // 休止中のカラムは開き直さない（画面に入ったときに最新の内容が表示される）
    const targets = columns.filter(
      (c) => !isExternalColumn(c) && !isColumnSuspended(c.id),
    );
    if (targets.length === 0) return;
    if (
      normalizeAutoReloadTiming(
        useAppStore.getState().globalSettings.autoReloadTiming,
      ) === "strict"
    ) {
      // 厳密は従来どおり並列・受付制限なし
      await Promise.allSettled(targets.map((c) => handleReload(c.id)));
      autoReloadScheduler.resetAll();
      return;
    }
    if (!tryBeginReloadAll()) return;
    try {
      await runSeriallyWithInterval(
        targets,
        async (c) => {
          // 実行中に削除・休止されたカラムは飛ばす（待たずに次へ進む）
          if (
            isColumnSuspended(c.id) ||
            !useAppStore.getState().columns.some((x) => x.id === c.id)
          ) {
            return false;
          }
          await handleReload(c.id).catch(() => {});
        },
        RELOAD_ALL_START_GAP_MS,
      );
      autoReloadScheduler.resetAll();
    } finally {
      endReloadAll();
    }
  }, [columns, handleReload]);

  // タブバーのダブルタップ／カラムヘッダーの先頭スクロールボタン共通: 対象カラムを先頭スクロール＋リロードする
  const handleDoubleTapColumn = useCallback(
    (columnId: string) => {
      void reloadOrRecreate(columnId);
    },
    [reloadOrRecreate],
  );

  // r キー用: フォーカスカラム（無ければ order 最小の先頭カラム）をリロードする
  const handleReloadFocusedColumn = useCallback(() => {
    const sorted = sortByOrder(columns);
    const target =
      columns.find((c) => c.id === lastFocusedColumnId) ?? sorted[0];
    if (target) handleReload(target.id);
  }, [columns, lastFocusedColumnId, handleReload]);

  return {
    handleJumpToColumn,
    jumpToColumnWhenReady,
    handleJumpToColumnByIndex,
    handleReload,
    handleReloadAll,
    handleReloadFocusedColumn,
    handleDoubleTapColumn,
  };
}
