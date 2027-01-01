import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import {
  LinuxNativeRenderingSection,
  type NativeWaylandSettingsInfo,
} from "./LinuxNativeRenderingSection";
import { createSettingsDraft } from "./settingsDraft";

const LABEL = "ネイティブ描画（Wayland）";
const NOTICE = "再起動後に反映されます";
const RELAUNCH = { name: "今すぐ再起動" };
const INACTIVE = "現在は従来の描画で動いています。";

function Harness({
  savedEnabled,
  nativeWayland,
}: {
  savedEnabled: boolean;
  nativeWayland?: NativeWaylandSettingsInfo;
}) {
  const [draft, setDraft] = useState(() =>
    createSettingsDraft({
      ...DEFAULT_GLOBAL_SETTINGS,
      linuxNativeWaylandEnabled: savedEnabled,
    }),
  );
  return (
    <LinuxNativeRenderingSection
      draft={draft}
      set={(key, value) => setDraft((prev) => ({ ...prev, [key]: value }))}
      isLinux
      savedEnabled={savedEnabled}
      nativeWayland={nativeWayland}
    />
  );
}

function setup(
  savedEnabled: boolean,
  info: Partial<NativeWaylandSettingsInfo> = {},
) {
  const nativeWayland = {
    startupEnabled: false,
    active: false,
    relaunchError: null,
    onRelaunch: vi.fn(),
    ...info,
  };
  render(<Harness savedEnabled={savedEnabled} nativeWayland={nativeWayland} />);
  return nativeWayland;
}

describe("LinuxNativeRenderingSection", () => {
  it("適用前は再起動の案内だけを出し、元の値に戻すと消える", () => {
    setup(false);
    const checkbox = screen.getByRole("checkbox", { name: LABEL });
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.click(checkbox);
    expect(screen.getByRole("status")).toHaveTextContent(NOTICE);
    expect(screen.queryByRole("button", RELAUNCH)).toBeNull();

    fireEvent.click(checkbox);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("適用後は再起動ボタンも出し、元の値に戻すと案内もボタンも消える", () => {
    const info = setup(true);
    expect(screen.getByRole("status")).toHaveTextContent(NOTICE);
    fireEvent.click(screen.getByRole("button", RELAUNCH));
    expect(info.onRelaunch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("checkbox", { name: LABEL }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", RELAUNCH)).toBeNull();
  });

  it("再起動に失敗するとボタンの近くにエラーが表示される", () => {
    setup(true, {
      relaunchError: {
        code: "relaunch.appImageMissing",
        detail: "/opt/app.AppImage",
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("/opt/app.AppImage");
    expect(screen.getByRole("button", RELAUNCH)).toBeInTheDocument();
  });

  it.each([
    { startupEnabled: true, active: false, shown: true },
    { startupEnabled: true, active: true, shown: false },
    { startupEnabled: true, active: null, shown: false },
    { startupEnabled: false, active: false, shown: false },
  ])(
    "起動時の値: $startupEnabled 、実際の状態: $active のとき、従来の描画で動いている旨の表示: $shown",
    ({ startupEnabled, active, shown }) => {
      setup(startupEnabled, { startupEnabled, active });
      expect(screen.queryByText(INACTIVE) !== null).toBe(shown);
    },
  );

  it("起動時の値が渡されないときは保存済みの値と比べる", () => {
    render(<Harness savedEnabled />);
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: LABEL }));
    expect(screen.getByRole("status")).toHaveTextContent(NOTICE);
  });
});
