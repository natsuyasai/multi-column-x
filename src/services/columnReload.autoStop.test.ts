import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS, WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { resetColumnBuildRegistry } from "@/lib/columnBuildRegistry";
import { resetLostColumnRegistry } from "@/lib/lostColumnRegistry";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Column } from "@/types";
import { autoReloadScheduler } from "./autoReloadScheduler";
import { reloadColumnOrRecreate } from "./columnReload";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

const column = {
  id: "c1",
  order: 0,
  accountId: "acc-1",
  pageType: "home",
  settings: { ...DEFAULT_COLUMN_SETTINGS },
} as Column;

describe("手動更新と自動停止", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      columns: [column],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    });
  });

  afterEach(() => {
    autoReloadScheduler.setTargets([]);
  });

  it("自動停止中でも手動更新はすぐにevalされる", async () => {
    autoReloadScheduler.setTargets([
      { columnId: "c1", accountId: "acc-1", intervalSec: 60 },
    ]);
    autoReloadScheduler.ingestTimelineResponse("acc-1", { status: 429 });

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD);

    expect(invoke).toHaveBeenCalledWith(
      IPC_COMMANDS.EVAL_IN_WEBVIEW,
      expect.objectContaining({
        script: WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
      }),
    );
  });
});
