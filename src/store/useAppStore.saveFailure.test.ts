import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { useAppStore } from "./useAppStore";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const store = () => useAppStore.getState();
const save = async (result: "ok" | "fail") => {
  if (result === "ok") mockInvoke.mockResolvedValueOnce(undefined);
  else mockInvoke.mockRejectedValueOnce("disk full");
  await store().saveSettings();
};

describe("設定の保存に失敗したときの通知", () => {
  beforeEach(async () => {
    mockInvoke.mockReset();
    useAppStore.setState({
      globalSettings: DEFAULT_GLOBAL_SETTINGS,
      settingsSaveBlocked: false,
      restoreInProgress: false,
    });
    await save("ok");
    store().dismissSettingsLoadNotice();
  });

  it("保存に失敗すると通知が出る", async () => {
    await save("fail");
    expect(store().settingsLoadNotice).toBe(
      i18n.t("messages:settings.saveFailed"),
    );
    expect(store().settingsSaveFailed).toBe(true);
  });

  it("保存に成功したときは通知を出さない", async () => {
    await save("ok");
    expect(store().settingsLoadNotice).toBeNull();
    expect(store().settingsSaveFailed).toBe(false);
  });

  it("失敗が続いている間は通知を閉じても繰り返し出ない", async () => {
    await save("fail");
    store().dismissSettingsLoadNotice();
    await save("fail");
    expect(store().settingsLoadNotice).toBeNull();
    expect(store().settingsSaveFailed).toBe(true);
  });

  it("保存に成功した後に再び失敗するともう一度通知が出る", async () => {
    await save("fail");
    store().dismissSettingsLoadNotice();
    await save("ok");
    expect(store().settingsSaveFailed).toBe(false);
    await save("fail");
    expect(store().settingsLoadNotice).not.toBeNull();
  });

  it("読み込み失敗の通知は上書きせず、閉じた後の次の失敗で保存失敗の通知が出る", async () => {
    useAppStore.setState({ settingsLoadNotice: "読み込みに失敗しました" });
    await save("fail");
    expect(store().settingsLoadNotice).toBe("読み込みに失敗しました");

    store().dismissSettingsLoadNotice();
    await save("fail");
    expect(store().settingsLoadNotice).toBe(
      i18n.t("messages:settings.saveFailed"),
    );
  });

  it("保存に失敗しても保留中の保存を待つ処理は失敗しない", async () => {
    mockInvoke.mockRejectedValueOnce("disk full");
    void store().saveSettings();
    await expect(store().flushPendingSaves()).resolves.toBeUndefined();
  });
});
