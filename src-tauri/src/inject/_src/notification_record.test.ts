import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createLocalStorageRecordStore } from "./notification_record";

function setWebviewLabel(label: string): void {
  window.__TAURI_INTERNALS__ = { metadata: { currentWebview: { label } } };
}

describe("inject/notification_record", () => {
  const RECORD = { maxTimeMs: 1000 };

  beforeEach(() => {
    localStorage.clear();
    setWebviewLabel("column-1");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete window.__TAURI_INTERNALS__;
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
      ["maxTimeMs が無い", '{"v":2}'],
      ["maxTimeMs が数値でない", '{"v":2,"maxTimeMs":"1"}'],
    ])("型が違う記録（%s）は記録なしとして扱う", (_, raw) => {
      localStorage.setItem("mcx-notification-record:column-1", raw);

      expect(createLocalStorageRecordStore().load()).toBeNull();
    });

    it("形式の版が違う記録は記録なしとして扱う", () => {
      localStorage.setItem(
        "mcx-notification-record:column-1",
        JSON.stringify({ v: 1, ...RECORD }),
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
