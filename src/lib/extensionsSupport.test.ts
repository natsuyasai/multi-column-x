import { describe, expect, it } from "vitest";
import {
  deriveExtensionPageAccountId,
  isExtensionsSupported,
  resolveExtensionPageAccountId,
} from "@/lib/extensionsSupport";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Account, Column } from "@/types";

describe("isExtensionsSupported", () => {
  it("Windowsでは設定画面に拡張機能の管理が表示される", () => {
    expect(isExtensionsSupported("windows", false)).toBe(true);
  });

  it("Windows以外とモバイルでは拡張機能の管理が表示されない", () => {
    expect(isExtensionsSupported("linux", false)).toBe(false);
    expect(isExtensionsSupported("macos", false)).toBe(false);
    expect(isExtensionsSupported("android", true)).toBe(false);
    expect(isExtensionsSupported("windows", true)).toBe(false);
  });
});

describe("resolveExtensionPageAccountId", () => {
  it("ポップアップを開くときは現在選択中のアカウントのデータで開かれる", () => {
    expect(resolveExtensionPageAccountId("acc-2", ["acc-1", "acc-2"])).toBe(
      "acc-2",
    );
  });

  it("選択中のアカウントが無ければ先頭カラムのアカウントを使う", () => {
    expect(resolveExtensionPageAccountId(null, ["acc-1", "acc-2"])).toBe(
      "acc-1",
    );
  });

  it("選択中のアカウントも先頭カラムも無ければ null を返す", () => {
    expect(resolveExtensionPageAccountId(null, [])).toBeNull();
  });

  it("選択中のアカウントIDが空文字のときは未選択として先頭カラムのアカウントを使う", () => {
    expect(resolveExtensionPageAccountId("", ["acc-1"])).toBe("acc-1");
    expect(resolveExtensionPageAccountId("", [])).toBeNull();
  });
});

function makeAccount(id: string): Account {
  return {
    id,
    label: id,
    dataDirectory: `/data/${id}`,
    color: "#000000",
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function makeColumn(id: string, accountId: string, order: number): Column {
  return {
    id,
    accountId,
    pageType: "home",
    width: 350,
    order,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

describe("deriveExtensionPageAccountId", () => {
  const accounts = [makeAccount("acc-1"), makeAccount("acc-2")];

  it("アクティブカラムのアカウントが優先される", () => {
    const columns = [
      makeColumn("c1", "acc-1", 0),
      makeColumn("c2", "acc-2", 1),
    ];
    expect(deriveExtensionPageAccountId(accounts, columns, "c2")).toBe("acc-2");
  });

  it("アクティブカラムのアカウントが未登録ならorder順で先頭の既知カラムのアカウントを使う", () => {
    const columns = [
      makeColumn("c3", "acc-2", 2),
      makeColumn("c1", "acc-unknown", 0),
      makeColumn("c2", "acc-1", 1),
    ];
    expect(deriveExtensionPageAccountId(accounts, columns, "c1")).toBe("acc-1");
  });

  it("activeColumnIdがnullならorder順の先頭カラムのアカウントを使う", () => {
    const columns = [
      makeColumn("c2", "acc-2", 1),
      makeColumn("c1", "acc-1", 0),
    ];
    expect(deriveExtensionPageAccountId(accounts, columns, null)).toBe("acc-1");
  });

  it("カラムが無ければnullを返す", () => {
    expect(deriveExtensionPageAccountId(accounts, [], null)).toBeNull();
  });

  it("未登録アカウントのカラムしか無ければnullを返す", () => {
    const columns = [makeColumn("c1", "acc-unknown", 0)];
    expect(deriveExtensionPageAccountId(accounts, columns, "c1")).toBeNull();
  });

  it("入力配列を変更しない", () => {
    const columns = [
      makeColumn("c2", "acc-2", 1),
      makeColumn("c1", "acc-1", 0),
    ];
    const accountsCopy = [...accounts];
    const columnsCopy = [...columns];
    deriveExtensionPageAccountId(accounts, columns, "c1");
    expect(columns).toEqual(columnsCopy);
    expect(accounts).toEqual(accountsCopy);
  });
});
