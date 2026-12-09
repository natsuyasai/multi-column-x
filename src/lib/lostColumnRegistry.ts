// カラムID -> WebView を失った（描画プロセスの異常終了で破棄された）状態の記録。
// Android では死んだ WebView をネイティブ側で破棄するため、自動復旧が止まった後も
// 手動の再読み込みで作り直せるよう、TS 側で「失われた」ことを覚えておく。
// 永続化しない（アプリ再起動で全カラムが作り直されるため）。
// 構築署名の判定（columnBuildRegistry）には混ぜない。設定適用で無関係に作り直されてしまうため。
const lostColumns = new Set<string>();

/** カラムが WebView を失ったことを記録する */
export function markColumnLost(columnId: string): void {
  lostColumns.add(columnId);
}

/** 記録を消す（カラムの削除時、作成の要求時） */
export function clearColumnLost(columnId: string): void {
  lostColumns.delete(columnId);
}

/** カラムが WebView を失ったままか */
export function isColumnLost(columnId: string): boolean {
  return lostColumns.has(columnId);
}

/** テスト用: 記録をすべて消す */
export function resetLostColumnRegistry(): void {
  lostColumns.clear();
}
