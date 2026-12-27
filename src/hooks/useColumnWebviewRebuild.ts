// src/hooks/useColumnWebviewRebuild.ts
// 複数カラムの WebView をまとめて破棄・作り直す操作。useColumns の内部フック
import { useCallback, useEffect } from "react";
import { isColumnBuildStale, isColumnBuilt } from "@/lib/columnBuildRegistry";
import { getTopBarHeight } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import {
  discardOrphanedColumnWebview,
  removeColumnWebview,
} from "@/services/columnWebview";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import {
  enqueueColumnRebuild,
  isColumnRebuildSuperseded,
  waitForColumnRebuilds,
} from "./columnRebuildQueue";

interface ColumnWebviewRebuildDeps {
  dialogOpenRef: React.RefObject<boolean>;
  /** store の現在の全カラムの作成（破棄はしない）。必ずキューの中から呼ぶ */
  createAllColumns: (
    topBarHeight: number,
    onReady?: () => void,
  ) => Promise<void>;
  hideColumnWebviews: () => Promise<void>;
  recreateColumnWebview: (columnId: string) => Promise<void>;
}

export function useColumnWebviewRebuild({
  dialogOpenRef,
  createAllColumns,
  hideColumnWebviews,
  recreateColumnWebview,
}: ColumnWebviewRebuildDeps) {
  // 構築後に埋め込み設定が変わったカラムだけを、直列に作り直す。
  // 対象はループ開始時点で確定する（再構築中にレジストリが更新されるため）。
  const recreateStaleColumns = useCallback(async () => {
    const { columns: currentColumns, globalSettings } = useAppStore.getState();
    const staleColumns = currentColumns.filter((c) =>
      isColumnBuildStale(c, globalSettings),
    );
    for (const column of staleColumns) {
      await recreateColumnWebview(column.id);
    }
  }, [recreateColumnWebview]);

  // 指定カラム群の WebView をすべて破棄する（remove_column_webview の失敗は握りつぶす）
  const removeWebviewsOf = useCallback(async (cols: Column[]) => {
    for (const column of cols) {
      await removeColumnWebview(column.id).catch(
        logError("removeWebviewsOf:removeColumnWebview"),
      );
    }
  }, []);

  // 破棄してからストアを外す経路（アカウント削除など）では、その間に順次作成や作り直しが
  // 作ったカラムの WebView が残る。ストアから外れた時点で構築済みのものを破棄する。
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (state.columns === previous.columns) return;
        for (const { id } of previous.columns) {
          if (!isColumnBuilt(id) || isColumnInStore(id)) continue;
          void discardOrphanedColumnWebview(id).catch(
            logError("useColumnWebviewRebuild:discardOrphanedColumnWebview"),
          );
        }
      }),
    [],
  );

  // ストアの置換で同じ id が残るカラムのうち、破棄してから置換までの間に古い定義で
  // 作り直されたものを破棄する（残すと、次の作成が「既にある」で空振りする）。
  const removeRebuiltWebviews = useCallback(
    () =>
      removeWebviewsOf(
        useAppStore.getState().columns.filter((c) => isColumnBuilt(c.id)),
      ),
    [removeWebviewsOf],
  );

  // store の現在の columns から WebView を作り直す（作成後の退避判定を含む）。
  // 次の作り直しが待っているなら作らない（破棄とストアの置換は呼び出し側で済ませてある）。
  const rebuildWebviews = useCallback(async () => {
    if (isColumnRebuildSuperseded()) return;
    const { topBarExpanded } = useAppStore.getState();
    await createAllColumns(getTopBarHeight(topBarExpanded));
    // ダイアログ表示中（再認証や GlobalSettings の全再読込など）に呼ばれた場合、
    // createAllColumns は列 WebView を通常座標に表示してしまう。native WebView は
    // z-index を無視するため、そのままだと TopBar やダイアログの前面に居座り操作
    // 不能になる。ダイアログを閉じた時点で App 側の anyDialogOpen effect が
    // recalculateAllBounds で正しく再表示するので、ここでは退避状態を維持する。
    if (dialogOpenRef.current) {
      await hideColumnWebviews();
    }
  }, [createAllColumns, hideColumnWebviews, dialogOpenRef]);

  // 起動時の復元。途中で別の作り直しに追い越されたら、その完了までを復元とみなす
  // （完了はデータフォルダの削除などの開始条件になるため、作成の途中で完了にしない）。
  const restoreColumns = useCallback(
    async (topBarHeight: number, onReady?: () => void) => {
      await enqueueColumnRebuild(async () => {
        if (isColumnRebuildSuperseded()) return;
        await createAllColumns(topBarHeight, onReady);
      });
      await waitForColumnRebuilds();
    },
    [createAllColumns],
  );

  // 以下の作り直しは、待っている間に columns が変わりうるため、自分の番が来てからストアを読む。
  const recreateAllWebviews = useCallback(
    () =>
      enqueueColumnRebuild(async () => {
        const { columns: currentColumns } = useAppStore.getState();
        await removeWebviewsOf(currentColumns);
        await rebuildWebviews();
      }),
    [removeWebviewsOf, rebuildWebviews],
  );

  // プリセットを読み込み、差し替え前の全カラムの WebView を破棄したうえで
  // プリセット側のカラムの WebView を作り直す。同じ id のカラムがあっても
  // 一度破棄してから作り直すため、プリセット側の設定で確実に再作成される。
  const loadPresetAndRecreateWebviews = useCallback(
    async (presetId: string) => {
      const hasPreset = () =>
        (useAppStore.getState().globalSettings.presets ?? []).some(
          (p) => p.id === presetId,
        );
      // 存在しないプリセットの要求で、進行中の作り直しを打ち切らない
      if (!hasPreset()) return;
      await enqueueColumnRebuild(async () => {
        // 待っている間に消えたプリセットは適用できない。打ち切った作り直しの分は作り直す
        await removeWebviewsOf(useAppStore.getState().columns);
        if (hasPreset()) useAppStore.getState().loadPreset(presetId);
        await removeRebuiltWebviews();
        await rebuildWebviews();
      });
    },
    [removeWebviewsOf, removeRebuiltWebviews, rebuildWebviews],
  );

  // バックアップ復元: 現在の全カラムの WebView を破棄し、apply でストアを置換（保存はしない）してから
  // 置換後のカラムの WebView を作り直す。置換前に旧 id の WebView を必ず破棄する（id が変わるため）。
  const replaceColumnsAndRecreateWebviews = useCallback(
    (apply: () => void) =>
      enqueueColumnRebuild(async () => {
        const { columns: before } = useAppStore.getState();
        await removeWebviewsOf(before);
        apply();
        await removeRebuiltWebviews();
        await rebuildWebviews();
      }),
    [removeWebviewsOf, removeRebuiltWebviews, rebuildWebviews],
  );

  return {
    restoreColumns,
    recreateStaleColumns,
    recreateAllWebviews,
    loadPresetAndRecreateWebviews,
    replaceColumnsAndRecreateWebviews,
  };
}
