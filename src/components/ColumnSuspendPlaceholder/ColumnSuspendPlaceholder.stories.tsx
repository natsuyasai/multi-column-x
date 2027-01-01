import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { ColumnSuspendPlaceholders } from "@/components/ColumnSuspendPlaceholder/ColumnSuspendPlaceholder";
import {
  useColumnSuspendStore,
  type ColumnSuspendState,
} from "@/store/useColumnSuspendStore";
import { installThemeTokens } from "@/test-utils/storyTheme";
import type { Column } from "@/types";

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
};

// アプリは documentElement の data-theme でテーマを切り替えるため、Story でもそれに合わせる
function Frame({
  theme,
  state,
  children,
}: {
  theme: "light" | "dark";
  state: ColumnSuspendState;
  children: ReactNode;
}) {
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.getAttribute("data-theme");
    el.setAttribute("data-theme", theme);
    useColumnSuspendStore.getState().setState(column.id, state);
    return () => {
      useColumnSuspendStore.getState().clearAll();
      if (prev === null) el.removeAttribute("data-theme");
      else el.setAttribute("data-theme", prev);
    };
  }, [theme, state]);
  return (
    <div style={{ position: "relative", height: "20rem" }}>{children}</div>
  );
}

const meta: Meta<typeof ColumnSuspendPlaceholders> = {
  title: "Components/ColumnSuspendPlaceholder",
  component: ColumnSuspendPlaceholders,
  args: {
    columns: [column],
    columnBounds: { "col-1": { x: 0, y: 0, width: 350, height: 320 } },
    topBarHeight: 0,
    onWake: fn(async () => {}),
  },
};

export default meta;
type Story = StoryObj<typeof ColumnSuspendPlaceholders>;

function story(
  state: ColumnSuspendState,
  stateName: string,
  theme: "light" | "dark",
  play: NonNullable<Story["play"]>,
): Story {
  return {
    name: `${stateName}（${theme === "light" ? "ライト" : "ダーク"}）`,
    // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
    decorators: [
      (Story) => {
        installThemeTokens();
        return (
          <Frame theme={theme} state={state}>
            <Story />
          </Frame>
        );
      },
    ],
    play,
  };
}

const playSuspended: NonNullable<Story["play"]> = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(await canvas.findByText("休止中")).toBeVisible();
};

const playWaking: NonNullable<Story["play"]> = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(await canvas.findByRole("status")).toHaveTextContent(
    "読み込み中…",
  );
};

const playFailed: NonNullable<Story["play"]> = async ({
  canvasElement,
  args,
}) => {
  const canvas = within(canvasElement);
  await expect(await canvas.findByRole("alert")).toBeVisible();
  await userEvent.tab();
  const retry = canvas.getByRole("button", { name: "もう一度開く" });
  await expect(retry).toHaveFocus();
  await expect(getComputedStyle(retry).outlineStyle).not.toBe("none");
  await userEvent.click(retry);
  await expect(args.onWake).toHaveBeenCalledWith("col-1");
};

export const SuspendedLight: Story = story(
  "suspended",
  "休止中",
  "light",
  playSuspended,
);
export const SuspendedDark: Story = story(
  "suspended",
  "休止中",
  "dark",
  playSuspended,
);
export const WakingLight: Story = story(
  "waking",
  "読み込み中",
  "light",
  playWaking,
);
export const WakingDark: Story = story(
  "waking",
  "読み込み中",
  "dark",
  playWaking,
);
export const FailedLight: Story = story(
  "failed",
  "開けなかった",
  "light",
  playFailed,
);
export const FailedDark: Story = story(
  "failed",
  "開けなかった",
  "dark",
  playFailed,
);
