// @vitest-environment-options {"url":"https://example.com/"}
// ポップアップが X 系以外のホストを表示している状態を検証する。
// アカウント一覧の取り扱いは popup_toolbar.test.ts（jsdom URL は https://x.com/ 固定）で
// 検証済みのため、このファイルでは「X 以外のホストでのツールバー表示」に絞る。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";

const accounts: Array<TvAccountInfo & { dataDirectory: string }> = [
  { id: "acc1", label: "アカウント1", color: "#fff", dataDirectory: "dir1" },
  { id: "acc2", label: "アカウント2", color: "#000", dataDirectory: "dir2" },
];

const tauriInvokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

async function importToolbar(): Promise<void> {
  vi.resetModules();
  document.getElementById("tv-popup-toolbar")?.remove();
  await import("./popup_toolbar");
}

describe("inject/popup_toolbar のX以外のホストでの表示", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
  });

  // 残したままだと、以降の再 import でも領域確保が呼ばれてしまう。
  afterEach(() => {
    delete window.__mcxReserveToolbarSpace;
  });

  it("X以外のページで下部バーを表示すると、末尾の余白も指定して高さ40pxの領域を空ける", async () => {
    const reserveMock = vi.fn(() => () => undefined);
    window.__mcxReserveToolbarSpace = reserveMock;

    await importToolbar();

    expect(reserveMock).toHaveBeenCalledWith(
      document.getElementById("tv-popup-toolbar"),
      40,
      true,
    );
  });

  it("アカウントが2件登録されている状態でX以外のページが読み込まれてもツールバーは表示される", async () => {
    await importToolbar();

    expect(document.getElementById("tv-popup-toolbar")).not.toBeNull();
  });

  it("アカウントが2件登録されている状態でX以外のページが読み込まれるとツールバーにアカウント切替とアカウント名は表示されない", async () => {
    await importToolbar();

    const toolbar = document.getElementById("tv-popup-toolbar");
    if (!toolbar) throw new Error("toolbar not found");

    expect(toolbar.querySelector("select")).toBeNull();
    expect(toolbar.textContent).not.toContain("アカウント1");
    expect(toolbar.textContent).not.toContain("アカウント2");
  });
});
