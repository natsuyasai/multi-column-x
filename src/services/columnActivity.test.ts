import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { queryColumnActivity } from "@/services/columnActivity";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("queryColumnActivity", () => {
  it("カラムIDを渡して状態を尋ね、回答を返す", async () => {
    vi.mocked(invoke).mockResolvedValue({
      hasDraft: true,
      playingAudio: false,
    });

    await expect(queryColumnActivity("c1")).resolves.toEqual({
      hasDraft: true,
      playingAudio: false,
    });
    expect(invoke).toHaveBeenCalledWith("query_column_activity", {
      columnId: "c1",
    });
  });

  it("状態を確かめられないときは失敗をそのまま返す", async () => {
    vi.mocked(invoke).mockRejectedValue({ code: "common.internal" });

    await expect(queryColumnActivity("c1")).rejects.toEqual({
      code: "common.internal",
    });
  });
});
