import { describe, expect, it } from "vitest";
import { ACCOUNT_COLORS } from "@/constants/accountColors";
import { buildAccount, parseAccountWindowResult } from "./accountWindowFlows";

const pending = { accountId: "acc-1", dataDirectory: "/data/acc-1" };
const createdAt = "2026-01-01T00:00:00.000Z";

describe("buildAccount", () => {
  it("入力した名前と保存先でアカウントを組み立てる", () => {
    expect(buildAccount(pending, "メイン", 0, createdAt)).toEqual({
      id: "acc-1",
      label: "メイン",
      dataDirectory: "/data/acc-1",
      color: ACCOUNT_COLORS[0],
      createdAt,
    });
  });

  it("色は登録済みアカウント数で順に割り当て、一巡したら先頭に戻る", () => {
    expect(buildAccount(pending, "a", 1, createdAt).color).toBe(
      ACCOUNT_COLORS[1],
    );
    expect(
      buildAccount(pending, "a", ACCOUNT_COLORS.length, createdAt).color,
    ).toBe(ACCOUNT_COLORS[0]);
  });

  it("XユーザーIDがあれば保存し、無ければ項目自体を持たない", () => {
    expect(
      buildAccount({ ...pending, xUserId: "123" }, "a", 0, createdAt).xUserId,
    ).toBe("123");
    expect(buildAccount(pending, "a", 0, createdAt)).not.toHaveProperty(
      "xUserId",
    );
  });
});

describe("parseAccountWindowResult", () => {
  it("JSON文字列を追加ウィンドウの結果として読み取る", () => {
    const raw = JSON.stringify({
      accountId: "acc-1",
      dataDirectory: "/data/acc-1",
      windowLabel: "add-account",
      xUserId: "123",
    });
    expect(parseAccountWindowResult(raw)).toEqual({
      accountId: "acc-1",
      dataDirectory: "/data/acc-1",
      windowLabel: "add-account",
      xUserId: "123",
    });
  });

  it("JSONとして読めないときはエラーにする", () => {
    expect(() => parseAccountWindowResult("not json")).toThrow(
      "Failed to parse account window response",
    );
  });
});
