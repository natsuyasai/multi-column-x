/** 「しばらく表示しない」の日数 */
export const UPDATE_SNOOZE_DAYS = 3;
const UPDATE_SNOOZE_MS = UPDATE_SNOOZE_DAYS * 24 * 60 * 60 * 1000;

/** 「しばらく表示しない」を押した時刻 now からの期間の終了時刻。 */
export function snoozeUntil(now: number): number {
  return now + UPDATE_SNOOZE_MS;
}

/** 期間中か。読めない記録と、期間の長さより先の記録（時計が戻された場合）は期間外とみなす。 */
export function isUpdateSnoozed(record: string | null, now: number): boolean {
  if (record === null) return false;
  const until = Number(record);
  return until > now && until <= snoozeUntil(now);
}

interface UpdatePromptRecords {
  skippedVersion: string | null;
  snoozeUntilRecord: string | null;
}

/** 起動時の自動チェックでダイアログを表示すべきか。期間中とスキップ済みバージョンは抑制する。 */
export function shouldAutoPrompt(
  version: string,
  records: UpdatePromptRecords,
  now: number,
): boolean {
  return (
    !isUpdateSnoozed(records.snoozeUntilRecord, now) &&
    version !== records.skippedVersion
  );
}
