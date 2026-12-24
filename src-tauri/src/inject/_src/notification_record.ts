// src-tauri/src/inject/_src/notification_record.ts
//
// 通知ページの「前回見た通知」の記録。起動（ページ読み込み）をまたいで新着を判定するために使う。

const MAX_RECORDED_IDS = 200;

export interface NotificationRecord {
  ids: string[];
  maxTimeMs: number | null;
}

export interface NotificationRecordStore {
  load(): NotificationRecord | null;
  save(record: NotificationRecord): void;
}

/** 今見えている ID を先頭にし、以前の分を後ろにつなぐ（重複は除く）。 */
export function mergeNotificationIds(
  current: string[],
  previous: string[],
): string[] {
  return [...new Set([...current, ...previous])].slice(0, MAX_RECORDED_IDS);
}

const RECORD_VERSION = 1;
const STORAGE_KEY_PREFIX = "mcx-notification-record:";

/** 保存してある値の形と型が合えば記録にする。合わなければ null。 */
function toRecord(value: unknown): NotificationRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { v, ids, maxTimeMs } = value as Record<string, unknown>;
  if (v !== RECORD_VERSION) return null;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    return null;
  }
  if (maxTimeMs !== null && typeof maxTimeMs !== "number") return null;
  return { ids, maxTimeMs };
}

/** ラベルが取れないとき（カラムの区別が付かないとき）は null。 */
function storageKey(): string | null {
  const label = window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label;
  return label ? `${STORAGE_KEY_PREFIX}${label}` : null;
}

export function createLocalStorageRecordStore(): NotificationRecordStore {
  return {
    load(): NotificationRecord | null {
      try {
        const key = storageKey();
        if (key === null) return null;
        const raw = localStorage.getItem(key);
        if (raw === null) return null;
        return toRecord(JSON.parse(raw));
      } catch {
        // 読めない記録は初回と同じ扱いにする（ページの処理は止めない）。
        return null;
      }
    },
    save(record: NotificationRecord): void {
      const key = storageKey();
      if (key === null) return;
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ v: RECORD_VERSION, ...record }),
        );
      } catch {
        // 保存できなければ次の起動が初回扱いになるだけなので、ページの処理は止めない。
      }
    },
  };
}
