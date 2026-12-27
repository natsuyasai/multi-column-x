// src/services/externalColumn.ts
// account に紐付かない external カラム（アカウント非依存の任意URLカラム）向けの
// データディレクトリ解決ロジックを集約するサービス層
import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS } from "../constants/ipc";
import { isExternalColumn } from "../lib/columnKind";
import { logError } from "../lib/log";
import type { Account, Column } from "../types";

// 判定関数は lib/columnKind に置く（lib から services への逆依存を避けるため）。既存 import 互換のため再エクスポートする。
export { isExternalColumn };

/**
 * カラムに対応する WebView データディレクトリを解決する。
 * external カラムはアカウント非依存のため、カラムIDから導出した専用ディレクトリを
 * Rust側コマンドで都度取得する。それ以外のカラムは、紐付くアカウントの
 * dataDirectory をそのまま返す（該当アカウントが見つからない場合は undefined を返し、
 * 呼び出し側は従来どおりそのカラムの処理をスキップする）。
 */
export async function resolveColumnDataDirectory(
  column: Column,
  accounts: Account[],
): Promise<string | undefined> {
  if (isExternalColumn(column)) {
    return invoke<string>(IPC_COMMANDS.GET_EXTERNAL_COLUMN_DATA_DIRECTORY, {
      columnId: column.id,
    });
  }
  return accounts.find((a) => a.id === column.accountId)?.dataDirectory;
}

/**
 * - deleted: 消した
 * - mayReappear: 消したが作り直されうるので、次の起動でもう一度消す（Linux）
 * - kept: 途中でカラムが戻った。その後にまた閉じられていることもあるので、削除予定を変えてはいけない
 * - failed: 消せなかった
 */
export type ExternalDataOutcome = "deleted" | "mayReappear" | "kept" | "failed";

export interface ExternalDataDeletion {
  directory: string;
  outcome: ExternalDataOutcome;
}

/**
 * external カラム専用のデータディレクトリを削除する。
 * column_id から Rust 側でパスを組み立てるため、呼び出し側は任意パスを渡さない。
 */
export async function deleteExternalColumnData(
  columnId: string,
): Promise<ExternalDataDeletion> {
  return invoke<ExternalDataDeletion>(
    IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA,
    { columnId },
  );
}

/** 消し残りがあるか、消しても作り直されうるので、削除予定に載せるべきか */
export function needsLaterDeletion(outcome: ExternalDataOutcome): boolean {
  return outcome === "failed" || outcome === "mayReappear";
}

/**
 * 配置に戻ってきた external カラムのデータを使うことを知らせる。閉じたときの削除が続いていれば取りやめになる。
 * WebView の作成でも知らせるが、順番に作るため、それを待つと間に合わないことがある。
 */
export function keepExternalColumnData(
  before: Column[],
  columns: Column[],
): void {
  const existing = new Set(before.map((c) => c.id));
  for (const column of columns) {
    if (!isExternalColumn(column) || existing.has(column.id)) continue;
    void resolveColumnDataDirectory(column, []).catch(
      logError("keepExternalColumnData"),
    );
  }
}
