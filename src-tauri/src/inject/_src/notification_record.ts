// src-tauri/src/inject/_src/notification_record.ts
//
// 通知ページの「前回見た通知」の記録。起動（ページ読み込み）をまたいで新着を判定するために使う。

export interface NotificationRecord {
  /** 見たことのある最新の通知の時刻（ms）。 */
  maxTimeMs: number;
}

export interface NotificationRecordStore {
  load(): NotificationRecord | null;
  save(record: NotificationRecord): void;
}

// 1 は通知の ID と、画面に表示された時刻の記録。今の時刻とは比べられないため読まない。
const RECORD_VERSION = 2;
const STORAGE_KEY_PREFIX = "mcx-notification-record:";

/** 保存してある値の形と型が合えば記録にする。合わなければ null。 */
function toRecord(value: unknown): NotificationRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { v, maxTimeMs } = value as Record<string, unknown>;
  if (v !== RECORD_VERSION || typeof maxTimeMs !== "number") return null;
  return { maxTimeMs };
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
