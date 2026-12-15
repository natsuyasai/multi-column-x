import type { Column, GlobalSettings } from "@/types";
import { columnBuildSignature } from "./columnBuildSignature";

// カラムID -> WebView 構築時点の埋め込み設定の署名。
// 永続化しない（アプリ再起動で全カラムが作り直されるため）。
const builtSignatures = new Map<string, string>();

type ColumnBuildEvent = { type: "built" | "cleared"; columnId: string };
type ColumnBuildListener = (event: ColumnBuildEvent) => void;

const listeners = new Set<ColumnBuildListener>();

function notify(event: ColumnBuildEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // 購読者の例外で他の購読者や構築処理を止めない
    }
  }
}

/** カラム WebView の構築完了時に署名を記録する */
export function recordColumnBuild(columnId: string, signature: string): void {
  builtSignatures.set(columnId, signature);
  notify({ type: "built", columnId });
}

/** カラム WebView の破棄時に記録を消す */
export function clearColumnBuild(columnId: string): void {
  builtSignatures.delete(columnId);
  notify({ type: "cleared", columnId });
}

/** WebView が構築済みか */
export function isColumnBuilt(columnId: string): boolean {
  return builtSignatures.has(columnId);
}

/** 構築・破棄の通知を購読する。解除関数を返す */
export function subscribeColumnBuild(
  listener: ColumnBuildListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 構築後に埋め込み設定が変わり、WebView が古い設定のままか。
 * 構築記録が無いカラムは判定できないため false を返す。
 */
export function isColumnBuildStale(
  column: Column,
  global: GlobalSettings,
): boolean {
  const recorded = builtSignatures.get(column.id);
  if (recorded === undefined) return false;
  return recorded !== columnBuildSignature(column, global);
}

/** テスト用: 記録をすべて消す */
export function resetColumnBuildRegistry(): void {
  builtSignatures.clear();
}
