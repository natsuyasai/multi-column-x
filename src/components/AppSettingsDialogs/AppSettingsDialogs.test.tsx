import { act, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginAddingDataDirectory,
  commitAddingDataDirectory,
} from "@/hooks/accountWindowFlows";
import { recordLeftoverDataDirectories } from "@/store/leftoverDataDirectories";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { AppSettingsDialogs } from "./AppSettingsDialogs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

// 設定画面そのものの表示は AppSettingsPanel のテストで確かめる。ここでは渡す件数だけを見る
vi.mock("@/components/AppSettingsPanel/AppSettingsPanel", () => ({
  AppSettingsPanel: (props: { pendingDataDirectoryDeletionCount: number }) => (
    <output>{props.pendingDataDirectoryDeletionCount}</output>
  ),
}));

type Props = ComponentProps<typeof AppSettingsDialogs>;

/** ストアの変化に追従する、アプリ設定を開いた状態の AppSettingsDialogs */
function OpenAppSettings({ isLinux = false }: { isLinux?: boolean }) {
  const globalSettings = useAppStore((s) => s.globalSettings);
  const props = {
    store: { globalSettings, accounts: [], isMobile: false },
    columnsApi: { columns: [] },
    accountsApi: {},
    startup: { updater: {}, h264Setup: {}, nativeWayland: {}, isLinux },
    dialogs: { showAppSettings: true },
    settingsHandlers: {},
    actions: {},
  } as unknown as Props;
  return <AppSettingsDialogs {...props} />;
}

describe("AppSettingsDialogs の削除できなかったフォルダの件数", () => {
  beforeEach(() => {
    useAppStore.setState({ globalSettings: { ...DEFAULT_GLOBAL_SETTINGS } });
  });

  it("アカウントを追加している間、その保存先は数えない", () => {
    render(<OpenAppSettings />);
    act(() => beginAddingDataDirectory("/data/accounts/account-adding"));
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual(["/data/accounts/account-adding"]);
    expect(screen.getByRole("status")).toHaveTextContent("0");
    act(() => commitAddingDataDirectory("/data/accounts/account-adding"));
  });

  it("追加中の保存先とは別に削除できなかったフォルダがあれば、その件数だけ渡す", () => {
    render(<OpenAppSettings />);
    act(() => {
      useAppStore
        .getState()
        .addPendingDataDirectoryDeletion("/data/accounts/account-old");
      beginAddingDataDirectory("/data/accounts/account-adding");
    });
    expect(screen.getByRole("status")).toHaveTextContent("1");
    act(() => commitAddingDataDirectory("/data/accounts/account-adding"));
    expect(screen.getByRole("status")).toHaveTextContent("1");
  });

  it("Linuxでは、この起動で手放したフォルダは次の起動で消すので数えず、前回の起動から残っている分だけ渡す", () => {
    recordLeftoverDataDirectories(["/data/accounts/account-left"], [], []);
    render(<OpenAppSettings isLinux />);
    act(() => {
      const { addPendingDataDirectoryDeletion } = useAppStore.getState();
      addPendingDataDirectoryDeletion("/data/accounts/account-released");
    });
    expect(screen.getByRole("status")).toHaveTextContent("0");
    act(() => {
      const { addPendingDataDirectoryDeletion } = useAppStore.getState();
      addPendingDataDirectoryDeletion("/data/accounts/account-left");
    });
    expect(screen.getByRole("status")).toHaveTextContent("1");
  });
});
