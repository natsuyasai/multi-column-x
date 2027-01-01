// src/services/columnActivity.ts
import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS } from "@/constants/ipc";

export interface ColumnActivity {
  hasDraft: boolean;
  playingAudio: boolean;
}

/**
 * カラムのページが入力途中か、音を出して再生しているかを尋ねる。
 * 確かめられない場合（応答が無い・ページが無い・読み込み前・デスクトップ以外）は失敗する。
 */
export function queryColumnActivity(columnId: string): Promise<ColumnActivity> {
  return invoke<ColumnActivity>(IPC_COMMANDS.QUERY_COLUMN_ACTIVITY, {
    columnId,
  });
}
