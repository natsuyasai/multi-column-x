import { act, render } from "@testing-library/react";
import { Profiler } from "react";
import { expect, it, vi } from "vitest";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { AppSettingsPanel } from "./AppSettingsPanel";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => "windows",
}));

it("設定画面に関係しない未読数が変わっても再描画されない", () => {
  const onRender = vi.fn();
  render(
    <Profiler id="panel" onRender={onRender}>
      <AppSettingsPanel
        settings={DEFAULT_GLOBAL_SETTINGS}
        columns={[]}
        accounts={[]}
        onApply={vi.fn()}
        onApplyLayout={vi.fn()}
        onApplyColumnDefaults={vi.fn()}
        onReloadAllWebviews={vi.fn()}
        onLoadPreset={vi.fn()}
        onReplaceColumnsAndRecreate={vi.fn()}
        onExtensionsChanged={vi.fn()}
        extensionPageAccountId={null}
        appVersion="1.0.0"
        updateChecking={false}
        updateManualResult="idle"
        onCheckUpdate={vi.fn()}
        onOpenOfficialSettings={vi.fn()}
        onClose={vi.fn()}
        pendingDataDirectoryDeletionCount={0}
        onRetryDataDirectoryDeletion={vi.fn()}
      />
    </Profiler>,
  );
  onRender.mockClear();

  act(() => {
    useAppStore.getState().setUnreadCount("col-1", 3);
  });
  expect(onRender).not.toHaveBeenCalled();
});
