// 前回までの起動から残っている、削除予定のデータフォルダ
import { isActiveDataDirectory } from "@/lib/dataDirectoryGuard";
import type { Account, Column } from "@/types";

/**
 * 設定を読み込んだ時点で削除予定に載っていたフォルダ。
 * この起動の WebView は使っていないので、削除した後に作り直されることが無い。
 */
let leftovers = new Set<string>();

/** 設定の読み込み時に記録する。紛れ込んだ使用中のフォルダは、この起動で使うので含めない */
export function recordLeftoverDataDirectories(
  pendingDeletions: string[],
  accounts: Account[],
  columns: Column[],
): void {
  leftovers = new Set(
    pendingDeletions.filter(
      (dir) => !isActiveDataDirectory(dir, accounts, columns),
    ),
  );
}

/** 設定に記録が無いまま、前回までの起動から残っていたフォルダを足す（起動時の掃除で見つけたもの） */
export function addLeftoverDataDirectories(dataDirectories: string[]): void {
  dataDirectories.forEach((dir) => leftovers.add(dir));
}

/** 前回までの起動から残っていて、まだ処理していないフォルダか */
export function isLeftoverDataDirectory(dataDirectory: string): boolean {
  return leftovers.has(dataDirectory);
}

/**
 * 前回までの起動から残っているフォルダかを返し、その印を消す。削除か使用中の判定が済んだときに呼ぶ。
 * 外部サイトのカラムはプリセットの読み込みで同じフォルダのまま復活しうるので、
 * 印を残すと、この起動で使って手放したフォルダを前回の残りと取り違える。
 */
export function takeLeftoverDataDirectory(dataDirectory: string): boolean {
  return leftovers.delete(dataDirectory);
}
