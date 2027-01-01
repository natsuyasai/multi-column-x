import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import type { Column } from "@/types";
import { ColumnSuspendPlaceholders } from "./ColumnSuspendPlaceholder";

const column = (id: string): Column => ({
  id,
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
    showCountdown: false,
    hideHeaderEnabled: true,
    hideTweetInputEnabled: true,
    showCustomMenu: false,
    scrollPosRestoreEnabled: true,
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
});

const columns = [column("col-1"), column("col-2")];
const columnBounds = {
  "col-1": { x: 10, y: 84, width: 350, height: 600 },
  "col-2": { x: 360, y: 84, width: 350, height: 600 },
};

const renderPlaceholders = (onWake = vi.fn().mockResolvedValue(undefined)) =>
  render(
    <ColumnSuspendPlaceholders
      columns={columns}
      columnBounds={columnBounds}
      topBarHeight={48}
      onWake={onWake}
    />,
  );

const setState = (state: "suspended" | "waking" | "failed") =>
  act(() => {
    useColumnSuspendStore.getState().setState("col-1", state);
  });

describe("ColumnSuspendPlaceholders", () => {
  beforeEach(() => {
    useColumnSuspendStore.getState().clearAll();
  });

  it("開いているカラムには何も出さない", () => {
    const { container } = renderPlaceholders();
    expect(container).toBeEmptyDOMElement();
  });

  it("休止しているカラムの位置にだけ休止中と表示する", () => {
    renderPlaceholders();
    setState("suspended");

    expect(screen.getByText("休止中")).toBeInTheDocument();
    expect(screen.getByTestId("suspend-placeholder-col-1")).toHaveStyle({
      left: "10px",
      top: "36px",
      width: "350px",
      height: "600px",
    });
    expect(
      screen.queryByTestId("suspend-placeholder-col-2"),
    ).not.toBeInTheDocument();
  });

  it("開き始めるまで読み込み中の表示が出る", () => {
    renderPlaceholders();
    setState("waking");

    expect(screen.getByRole("status")).toHaveTextContent("読み込み中…");
    expect(screen.queryByText("休止中")).not.toBeInTheDocument();
  });

  it("開き直しに失敗するともう一度開くボタンが出て、押すともう一度開き直す", () => {
    const onWake = vi.fn().mockResolvedValue(undefined);
    const { container } = renderPlaceholders(onWake);
    setState("failed");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "ページを開けませんでした。",
    );
    expectAccessibleControls(container);
    fireEvent.click(screen.getByRole("button", { name: "もう一度開く" }));

    expect(onWake).toHaveBeenCalledWith("col-1");
  });

  it("開き直されると表示が消える", () => {
    const { container } = renderPlaceholders();
    setState("waking");
    act(() => {
      useColumnSuspendStore.getState().clear("col-1");
    });

    expect(container).toBeEmptyDOMElement();
  });

  it.each(["suspended", "waking", "failed"] as const)(
    "英語表示の %s に日本語が残らない",
    async (state) => {
      await i18n.changeLanguage("en");
      try {
        renderPlaceholders();
        setState(state);
        expectNoJapanese(document.body);
      } finally {
        await i18n.changeLanguage("ja");
      }
    },
  );
});
