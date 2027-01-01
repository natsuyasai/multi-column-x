import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import {
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import { columnBuildSignature } from "@/lib/columnBuildSignature";
import {
  markColumnLost,
  resetLostColumnRegistry,
} from "@/lib/lostColumnRegistry";
import { useAppStore } from "@/store/useAppStore";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Column } from "@/types";
import { autoReloadScheduler } from "./autoReloadScheduler";
import { reloadColumnOrRecreate } from "./columnReload";
import { evalInColumn } from "./columnWebview";

vi.mock("./autoReloadScheduler", () => ({
  autoReloadScheduler: { resetColumn: vi.fn() },
}));

vi.mock("./columnWebview", () => ({
  evalInColumn: vi.fn().mockResolvedValue(undefined),
}));

const column = {
  id: "c1",
  order: 0,
  accountId: "acc-1",
  pageType: "home",
  settings: { ...DEFAULT_COLUMN_SETTINGS },
} as Column;

describe("reloadColumnOrRecreate（モバイルのページ再読み込みを含む）", () => {
  beforeEach(() => {
    vi.mocked(evalInColumn).mockClear();
    vi.mocked(autoReloadScheduler.resetColumn).mockClear();
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      columns: [column],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    });
  });

  it("設定が変わったカラムはモバイルのページ再読み込みでも再構築される", async () => {
    recordColumnBuild(
      column.id,
      columnBuildSignature(column, DEFAULT_GLOBAL_SETTINGS),
    );
    useAppStore.setState({
      columns: [
        { ...column, settings: { ...column.settings, blurImageEnabled: true } },
      ],
    });
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE, recreate);

    expect(recreate).toHaveBeenCalledWith("c1");
    expect(evalInColumn).not.toHaveBeenCalled();
  });

  it("設定が変わっていないカラムはモバイルのページ再読み込みで再構築されない", async () => {
    recordColumnBuild(
      column.id,
      columnBuildSignature(column, DEFAULT_GLOBAL_SETTINGS),
    );
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE, recreate);

    expect(recreate).not.toHaveBeenCalled();
    expect(evalInColumn).toHaveBeenCalledWith(
      "c1",
      WEBVIEW_SCRIPTS.RELOAD_PAGE,
    );
  });

  it("再構築関数が無い場合は設定が古くても従来どおり再読み込みされる", async () => {
    recordColumnBuild(column.id, "古い署名");

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE);

    expect(evalInColumn).toHaveBeenCalledWith(
      "c1",
      WEBVIEW_SCRIPTS.RELOAD_PAGE,
    );
  });

  it("WebView を失ったカラムの再読み込みは作り直される", async () => {
    markColumnLost("c1");
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE, recreate);

    expect(recreate).toHaveBeenCalledWith("c1");
    expect(evalInColumn).not.toHaveBeenCalled();
  });

  it("WebView を失っていないカラムの再読み込みは作り直されない", async () => {
    markColumnLost("c2");
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE, recreate);

    expect(recreate).not.toHaveBeenCalled();
    expect(evalInColumn).toHaveBeenCalledWith(
      "c1",
      WEBVIEW_SCRIPTS.RELOAD_PAGE,
    );
  });

  it("再構築関数が無い場合は WebView を失っていても再読み込みの eval に落ちる", async () => {
    markColumnLost("c1");

    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.RELOAD_PAGE);

    expect(evalInColumn).toHaveBeenCalledWith(
      "c1",
      WEBVIEW_SCRIPTS.RELOAD_PAGE,
    );
  });
});

describe("reloadColumnOrRecreate（手動更新と自動更新の待ち時間）", () => {
  beforeEach(() => {
    vi.mocked(evalInColumn).mockClear();
    vi.mocked(autoReloadScheduler.resetColumn).mockClear();
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      columns: [column],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    });
  });

  it("手動更新を行うとそのカラムの次の自動更新までの待ち時間が決め直される", async () => {
    await reloadColumnOrRecreate("c1", WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD);

    expect(autoReloadScheduler.resetColumn).toHaveBeenCalledWith("c1");
  });

  it("WebView を作り直す手動更新でも待ち時間が決め直される", async () => {
    markColumnLost("c1");
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate(
      "c1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
      recreate,
    );

    expect(recreate).toHaveBeenCalledWith("c1");
    expect(autoReloadScheduler.resetColumn).toHaveBeenCalledWith("c1");
  });
});

describe("reloadColumnOrRecreate（休止中のカラム）", () => {
  beforeEach(() => {
    vi.mocked(evalInColumn).mockClear();
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      columns: [column],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    });
    useColumnSuspendStore.getState().setState("c1", "suspended");
  });

  afterEach(() => {
    useColumnSuspendStore.getState().clearAll();
  });

  it("休止中のカラムの更新は eval ではなく開き直しになる", async () => {
    const recreate = vi.fn().mockResolvedValue(undefined);

    await reloadColumnOrRecreate(
      "c1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
      recreate,
    );

    expect(recreate).toHaveBeenCalledWith("c1");
    expect(evalInColumn).not.toHaveBeenCalled();
  });
});
