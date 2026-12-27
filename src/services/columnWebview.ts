// src/services/columnWebview.ts
// カラム WebView に対する Tauri IPC 呼び出しを集約するサービス層
import { invoke } from "@tauri-apps/api/core";
import {
  clearColumnBuild,
  isColumnBuilt,
  recordColumnBuild,
} from "@/lib/columnBuildRegistry";
import { columnBuildSignature } from "@/lib/columnBuildSignature";
import {
  clearColumnLost,
  isColumnLost,
  markColumnLost,
} from "@/lib/lostColumnRegistry";
import { serializeByKey } from "@/lib/serializeByKey";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import {
  IPC_COMMANDS,
  WEBVIEW_LABELS,
  WEBVIEW_SCRIPTS,
} from "../constants/ipc";
import type { ColumnBounds } from "../lib/gridLayout";
import { logError } from "../lib/log";
import type { Column, GlobalSettings } from "../types";

/** Tauri が返す「同じラベルの WebView が既にある」エラーか */
function isWebviewAlreadyExists(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /webview with label .* already exists/.test(message);
}

// 作成中の WebView は Tauri に未登録で、その間の破棄は何も閉じずに成功し、次の作成は重複検査を通る。
// 重ねると同じラベルの WebView が 2 枚できて片方を消せなくなるため、カラムごとに 1 件ずつ実行する。
const runInTurn = serializeByKey();

/**
 * カラム WebView を作成する（同じカラムの作成・破棄が実行中なら、その完了後に始める）。
 * 作成を待つ間に削除されたカラムは作らず、作成中に削除されたカラムは作成後に破棄する。
 * 全体設定は Rust が永続化済みの settings.json から読むため、作成前に保存完了を待つ。
 * カラムの設定は、要求時ではなく自分の番が来た時点のストアの値を埋め込む。
 * 作成に成功したら、埋め込んだ設定の署名を記録する（失敗時は記録しない）。
 * 作成を要求する時点で失われた記録を消し、モバイルで失敗したら付け直す。
 * 成功時には消さない（応答待ちの間に届いたクラッシュの記録を守るため）。
 */
export function createColumnWebview(
  column: Column,
  dataDirectory: string,
  bounds: ColumnBounds,
): Promise<void> {
  return runInTurn(column.id, () => createNow(column, dataDirectory, bounds));
}

async function createNow(
  requested: Column,
  requestedDirectory: string,
  bounds: ColumnBounds,
): Promise<void> {
  // 待つ間に変わった全体設定は、Rust が読む時点で保存されているとは限らない。
  // 署名には待つ前の値を使い、ずれたら「古い」側に倒す（作り直しで直る）。
  const { globalSettings, flushPendingSaves } = useAppStore.getState();
  await flushPendingSaves();
  const { columns, accounts, isMobile } = useAppStore.getState();
  const column = columns.find((c) => c.id === requested.id);
  // アカウントが変わったカラムは保存先が合わない。差し替えた側が作り直す
  if (!column || column.accountId !== requested.accountId) return;
  // 待つ間に再認証が終わると保存先が変わる。前の保存先で作ると古いログインのまま残る
  const dataDirectory =
    accounts.find((a) => a.id === column.accountId)?.dataDirectory ??
    requestedDirectory;
  // Android は既にある WebView への作成を何もせずに成功とするため、記録を書き換えないよう送らない
  if (isMobile && isColumnBuilt(column.id) && !isColumnLost(column.id)) return;
  const signature = columnBuildSignature(column, globalSettings);
  clearColumnLost(column.id);
  try {
    await invoke(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, {
      args: { column, dataDirectory, ...bounds },
    });
  } catch (error) {
    // メイン UI だけが読み直されると、作成済みの記録は消えるが WebView は残る。
    // 既にある WebView は作成済みとして記録し直す（記録が無いと自動更新が延期され続ける）
    if (isMobile || !isWebviewAlreadyExists(error)) {
      if (isMobile && isColumnInStore(column.id)) markColumnLost(column.id);
      throw error;
    }
    // 記録があるなら、今ある WebView を作ったときの署名が正しい。今回の設定では作っていない
    if (isColumnBuilt(column.id)) return;
  }
  if (!isColumnInStore(column.id)) {
    await removeNow(column.id);
    return;
  }
  recordColumnBuild(column.id, signature);
}

/** カラム WebView の位置・サイズを更新する */
export async function resizeColumnWebview(
  columnId: string,
  bounds: ColumnBounds,
): Promise<void> {
  await invoke(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW, {
    bounds: { columnId, ...bounds },
  });
}

/** カラム WebView を削除する（同じカラムの作成が実行中なら、その完了後に始める） */
export function removeColumnWebview(columnId: string): Promise<void> {
  return runInTurn(columnId, () => removeNow(columnId));
}

/**
 * ストアから外れたのに WebView が残っているカラムを破棄する。
 * 自分の番が来るまでに破棄された・ストアに戻されたカラムには何もしない。
 */
export function discardOrphanedColumnWebview(columnId: string): Promise<void> {
  return runInTurn(columnId, async () => {
    if (!isColumnBuilt(columnId) || isColumnInStore(columnId)) return;
    await removeNow(columnId);
  });
}

async function removeNow(columnId: string): Promise<void> {
  // invoke の結果によらず、失われた状態は解消する（失敗しても消えた状態でよい）
  clearColumnLost(columnId);
  await invoke(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, { columnId });
  clearColumnBuild(columnId);
}

/** アクティブカラムのアカウントに Cookie を切り替える（Android のみ実体動作） */
export async function setColumnCookies(accountId: string): Promise<void> {
  await invoke(IPC_COMMANDS.SET_COLUMN_COOKIES, { accountId });
}

/**
 * モバイルスワイプバー（ネイティブオーバーレイ）の表示状態を更新する（Android のみ実体動作）。
 * y/height はカラム WebView と同じ絶対座標系（mobileColumnLayout と同じ計算式）で渡す。
 */
export async function updateMobileSwipeBar(
  visible: boolean,
  y: number,
  height: number,
  opacity: number,
  darkTheme: boolean,
): Promise<void> {
  await invoke(IPC_COMMANDS.UPDATE_MOBILE_SWIPE_BAR, {
    visible,
    y,
    height,
    opacity,
    darkTheme,
  });
}

/**
 * モバイルスワイプバーの遷移確定フラッシュ演出をトリガーする（Android のみ実体動作）。
 * カラム遷移が実際に確定したとき（navigateColumn 側）にのみ呼ぶこと。
 */
export async function flashMobileSwipeBar(
  direction: "left" | "right",
): Promise<void> {
  await invoke(IPC_COMMANDS.FLASH_MOBILE_SWIPE_BAR, { direction });
}

/** カラム WebView 内でスクリプトを評価する（失敗は握りつぶす） */
export async function evalInColumn(
  columnId: string,
  script: string,
): Promise<void> {
  await invoke(IPC_COMMANDS.EVAL_IN_WEBVIEW, {
    label: WEBVIEW_LABELS.column(columnId),
    script,
  }).catch(logError("evalInColumn"));
}

/**
 * 全体設定の patch から、全カラムへ送る applyNgWords スクリプト列を組み立てる。
 * ngWords / repostHiddenUserIds のどちらも含まない patch では空配列を返す。
 * 片方だけの patch のときは、もう一方を現在の全体設定から補う（空で上書きしない）。
 */
export function buildGlobalNgScripts(
  patch: Partial<GlobalSettings>,
  currentGlobal: GlobalSettings,
  columns: Column[],
): { columnId: string; script: string }[] {
  if (!("ngWords" in patch) && !("repostHiddenUserIds" in patch)) return [];
  const globalNgWords =
    ("ngWords" in patch ? patch.ngWords : currentGlobal.ngWords) ?? [];
  const globalRepostHiddenUserIds =
    ("repostHiddenUserIds" in patch
      ? patch.repostHiddenUserIds
      : currentGlobal.repostHiddenUserIds) ?? [];
  return columns.map((col) => ({
    columnId: col.id,
    script: WEBVIEW_SCRIPTS.applyNgWords(
      col.settings.ngWords,
      globalNgWords,
      col.settings.repostHiddenUserIds ?? [],
      globalRepostHiddenUserIds,
    ),
  }));
}
