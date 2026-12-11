import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { parseScss, readScss } from "@/test-utils/scssBlocks";
import type { Column } from "../../types";
import { SettingsPanel } from "./SettingsPanel";

const column: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: {
    autoReloadEnabled: false,
    autoReloadInterval: 600,
    showCountdown: true,
    hideHeaderEnabled: false,
    hideTweetInputEnabled: false,
    showCustomMenu: false,
    scrollPosRestoreEnabled: false,
    customCSS: "",
    visibleLinks: [],
    smallImageEnabled: false,
    smallImageWidth: "50%",
    blurImageEnabled: false,
    blurImageAmount: "10px",
    ngWords: [],
    repostHiddenUserIds: [],
    whitelistEnabled: false,
    whitelistWords: [],
    returnToLastReadEnabled: false,
  },
};

const blocks = parseScss(
  readScss("src/components/SettingsPanel/SettingsPanel.module.scss"),
  "SettingsPanel.module.scss",
);

const declared = (selector: string, prop: string): string | undefined =>
  blocks
    .find((b) => b.selector === selector)
    ?.declarations.find((d) => d.prop === prop)?.value;

describe("カラム設定のフッター固定", () => {
  it("どのタブでも適用ボタンはスクロールする本文の外（フッター側）にある", () => {
    render(
      <SettingsPanel
        column={column}
        onApply={vi.fn()}
        onClose={vi.fn()}
        isMobile={false}
      />,
    );
    for (const tab of screen.getAllByRole("tab")) {
      fireEvent.click(tab);
      const body = screen.getByRole("tabpanel").parentElement as HTMLElement;
      const apply = screen.getByRole("button", { name: /^適用/ });
      expect(body.contains(apply)).toBe(false);
    }
  });

  it("フォーム自体はスクロールせず、本文だけが縦スクロールする", () => {
    // フォーム全体をスクロールさせるとフッターが本文と一緒に流れ、
    // 本文の長いタブ（フィルタ）で Android の全画面時にフッターが画面外へ押し出される
    expect(declared(".form", "overflow-y")).not.toBe("auto");
    expect(declared(".form", "min-height")).toBe("0");
    expect(declared(".body", "overflow-y")).toBe("auto");
    expect(declared(".body", "min-height")).toBe("0");
    expect(declared(".body", "flex")).toBe("1");
  });
});
