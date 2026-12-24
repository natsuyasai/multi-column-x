import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createLocalStorageRecordStore,
  mergeNotificationIds,
} from "./notification_record";

function setWebviewLabel(label: string): void {
  window.__TAURI_INTERNALS__ = { metadata: { currentWebview: { label } } };
}

describe("inject/notification_record", () => {
  const RECORD = { ids: ["notification-A"], maxTimeMs: 1000 };

  beforeEach(() => {
    localStorage.clear();
    setWebviewLabel("column-1");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete window.__TAURI_INTERNALS__;
  });

  describe("mergeNotificationIds", () => {
    it("今見えている ID を先頭にし、以前の分を重複を除いて後ろにつなぐ", () => {
      expect(mergeNotificationIds(["N", "A"], ["A", "B"])).toEqual([
        "N",
        "A",
        "B",
      ]);
    });

    it("200 件を超える分は古いものから捨てる", () => {
      const previous = Array.from({ length: 200 }, (_, i) => `old-${i}`);

      const merged = mergeNotificationIds(["N"], previous);

      expect(merged).toHaveLength(200);
      expect(merged[0]).toBe("N");
      expect(merged).not.toContain("old-199");
    });
  });

  describe("createLocalStorageRecordStore", () => {
    it("保存した記録を読み戻せる", () => {
      createLocalStorageRecordStore().save(RECORD);

      expect(createLocalStorageRecordStore().load()).toEqual(RECORD);
    });

    it("WebView のラベルが違う記録は読まない", () => {
      createLocalStorageRecordStore().save(RECORD);
      setWebviewLabel("column-2");

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it("壊れた JSON は記録なしとして扱う", () => {
      localStorage.setItem("mcx-notification-record:column-1", "{壊れている");

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it.each([
      ["null", "null"],
      ["ids が配列でない", '{"v":1,"ids":"a","maxTimeMs":null}'],
      ["ids に文字列以外がある", '{"v":1,"ids":[1],"maxTimeMs":null}'],
      ["maxTimeMs が数値でない", '{"v":1,"ids":[],"maxTimeMs":"1"}'],
    ])("型が違う記録（%s）は記録なしとして扱う", (_, raw) => {
      localStorage.setItem("mcx-notification-record:column-1", raw);

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it("形式の版が違う記録は記録なしとして扱う", () => {
      localStorage.setItem(
        "mcx-notification-record:column-1",
        JSON.stringify({ v: 2, ...RECORD }),
      );

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it("WebView のラベルが取れないときは読み書きしない", () => {
      delete window.__TAURI_INTERNALS__;
      const getItem = vi.spyOn(Storage.prototype, "getItem");
      const setItem = vi.spyOn(Storage.prototype, "setItem");
      const store = createLocalStorageRecordStore();

      store.save(RECORD);

      expect(store.load()).toBeNull();
      expect(getItem).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
    });

    it("localStorage の読み出しが例外を投げるときは記録なしとして扱う", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it("localStorage の書き込みが例外を投げても呼び出し元へ伝えない", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("quota");
      });

      expect(() => createLocalStorageRecordStore().save(RECORD)).not.toThrow();
    });
  });
});
