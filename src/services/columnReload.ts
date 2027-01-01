// src/services/columnReload.ts
// ユーザーが手動で起こす再読み込みの共通処理。
// 最後の構築以降に埋め込み設定が変わったカラムだけ WebView を再構築し、
// 変更が無ければ従来どおり eval による軽量な再読み込みで済ませる。
import { isColumnBuildStale } from "@/lib/columnBuildRegistry";
import { isColumnLost } from "@/lib/lostColumnRegistry";
import { useAppStore } from "@/store/useAppStore";
import { isColumnSuspended } from "@/store/useColumnSuspendStore";
import { autoReloadScheduler } from "./autoReloadScheduler";
import { evalInColumn } from "./columnWebview";

/** 対象カラムの埋め込み設定が構築時から変わっているか（カラムが無ければ false） */
function isColumnStaleNow(columnId: string): boolean {
  const { columns, globalSettings } = useAppStore.getState();
  const column = columns.find((c) => c.id === columnId);
  if (!column) return false;
  return isColumnBuildStale(column, globalSettings);
}

/**
 * 休止中、stale、または WebView を失っている（Android で描画プロセスが落ちて破棄された）なら
 * WebView を再構築し、そうでなければ reloadScript を eval する。
 * recreateColumnWebview が未提供の場合は常に eval にフォールバックする。
 */
export async function reloadColumnOrRecreate(
  columnId: string,
  reloadScript: string,
  recreateColumnWebview?: (columnId: string) => Promise<void>,
): Promise<void> {
  // 手動更新は自動更新の待ち時間を決め直す（自動更新の fire からは呼ばないこと）
  autoReloadScheduler.resetColumn(columnId);
  if (
    recreateColumnWebview &&
    (isColumnSuspended(columnId) ||
      isColumnLost(columnId) ||
      isColumnStaleNow(columnId))
  ) {
    await recreateColumnWebview(columnId);
    return;
  }
  await evalInColumn(columnId, reloadScript);
}
