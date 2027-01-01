import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { ColumnHeader } from "@/components/ColumnHeader/ColumnHeader";
import {
  useAutoReloadStore,
  type AutoReloadPause,
} from "@/store/useAutoReloadStore";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { installAppReset, installThemeTokens } from "@/test-utils/storyTheme";
import { setPlatform } from "@/test-utils/tapTargets";
import type { Account, Column } from "@/types";

const settings = {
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
};

const account: Account = {
  id: "acc-1",
  label: "アカウント1",
  dataDirectory: "/data/1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const column: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  homeTabName: "フォロー中",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings,
};

// アプリは documentElement の data-theme でテーマを切り替えるため、Story でもそれに合わせる
function ThemeRoot({
  theme,
  children,
}: {
  theme: "light" | "dark";
  children: ReactNode;
}) {
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.getAttribute("data-theme");
    el.setAttribute("data-theme", theme);
    return () => {
      if (prev === null) el.removeAttribute("data-theme");
      else el.setAttribute("data-theme", prev);
    };
  }, [theme]);
  return <>{children}</>;
}

const meta: Meta<typeof ColumnHeader> = {
  title: "Components/ColumnHeader",
  component: ColumnHeader,
  // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
  decorators: [
    (Story) => {
      installThemeTokens();
      return <Story />;
    },
  ],
  args: {
    column,
    account,
    unreadCount: 3,
    onReload: fn(),
    onReloadPage: fn(),
    onScrollTop: fn(),
    onSettings: fn(),
    onClose: fn(),
    onClearUnread: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof ColumnHeader>;

export const Default: Story = {
  name: "デフォルト",
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("アカウント1 - フォロー中"),
    ).toBeInTheDocument();
    // 閉じるボタンを押すとカラム ID で onClose が呼ばれる
    await userEvent.click(canvas.getByLabelText("カラムを閉じる"));
    await expect(args.onClose).toHaveBeenCalledWith("col-1");
  },
};

export const ExternalWithoutAccount: Story = {
  name: "外部カラム（アカウントなし）",
  args: {
    column: {
      ...column,
      id: "col-external",
      accountId: "",
      pageType: "external",
      customUrl: "https://example.com",
    },
    account: undefined,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("外部: example.com")).toBeInTheDocument();
  },
};

export const LightTheme: Story = {
  name: "ライトテーマ",
  decorators: [
    (Story) => (
      <ThemeRoot theme="light">
        <Story />
      </ThemeRoot>
    ),
  ],
};

export const DarkTheme: Story = {
  name: "ダークテーマ",
  decorators: [
    (Story) => (
      <ThemeRoot theme="dark">
        <Story />
      </ThemeRoot>
    ),
  ],
};

export const DesktopButtonsFitFixedHeader: Story = {
  name: "デスクトップ・操作要素が固定高さのヘッダー内に収まる",
  play: async ({ canvasElement }) => {
    const restorePlatform = setPlatform("desktop");
    const removeReset = installAppReset();
    try {
      const header = canvasElement.querySelector<HTMLElement>('[role="group"]');
      await expect(header).not.toBeNull();
      const headerRect = header!.getBoundingClientRect();
      // 2.25rem（16px 基準で 36px）。ネイティブ WebView の bounds と連動するため増やさない
      await expect(headerRect.height).toBeCloseTo(36, 0);
      const buttons = Array.from(canvasElement.querySelectorAll("button"));
      await expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        const rect = button.getBoundingClientRect();
        await expect(rect.height).toBeLessThanOrEqual(headerRect.height);
        await expect(rect.top).toBeGreaterThanOrEqual(headerRect.top);
        await expect(rect.bottom).toBeLessThanOrEqual(headerRect.bottom);
      }
    } finally {
      removeReset();
      restorePlatform();
    }
  },
};

export const KeyboardFocusShowsRing: Story = {
  name: "キーボードでフォーカスした操作ボタンにフォーカスリングが出る",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    const first = canvas.getByLabelText("未読あり");
    await expect(first).toHaveFocus();
    await expect(getComputedStyle(first).outlineStyle).not.toBe("none");
    await userEvent.tab();
    const scrollTop = canvas.getByLabelText("先頭までスクロール");
    await expect(scrollTop).toHaveFocus();
    await expect(getComputedStyle(scrollTop).outlineStyle).not.toBe("none");
  },
};

const countdownColumn: Column = {
  ...column,
  settings: { ...settings, autoReloadEnabled: true, showCountdown: true },
};

function seedView(
  remaining: number,
  pause: AutoReloadPause | null,
  queued = false,
) {
  useAutoReloadStore
    .getState()
    .setSnapshot({ [countdownColumn.id]: { remaining, pause, queued } }, {});
}

function queuedStory(theme: "light" | "dark"): Story {
  return {
    name: `順番待ちの間は待機と表示される（${theme === "light" ? "ライト" : "ダーク"}）`,
    args: { column: countdownColumn },
    decorators: [
      (Story) => {
        seedView(0, null, true);
        return (
          <ThemeRoot theme={theme}>
            <Story />
          </ThemeRoot>
        );
      },
    ],
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement);
      const queued = canvas.getByTestId("auto-reload-queued");
      await expect(queued).toHaveTextContent("待機");
      await expect(queued).toHaveAttribute(
        "title",
        "順番待ち（まもなく自動更新します）",
      );
      await expect(canvas.queryByTitle("次の自動更新まで")).toBeNull();
    },
  };
}

export const Queued: Story = queuedStory("light");
export const QueuedDark: Story = queuedStory("dark");

const pauseCases: ReadonlyArray<[string, AutoReloadPause, string]> = [
  [
    "非アクティブ",
    { reason: "inactive" },
    "一時停止中（アプリが非アクティブ）",
  ],
  ["最小化", { reason: "minimized" }, "一時停止中（最小化中）"],
  ["非表示", { reason: "hidden" }, "一時停止中（画面に表示されていません）"],
];

function pausedStory(
  name: string,
  pause: AutoReloadPause,
  title: string,
  theme: "light" | "dark" = "light",
): Story {
  return {
    name: `一時停止の表示（${name}・${theme === "light" ? "ライト" : "ダーク"}）`,
    args: { column: countdownColumn },
    decorators: [
      (Story) => {
        seedView(0, pause);
        return (
          <ThemeRoot theme={theme}>
            <Story />
          </ThemeRoot>
        );
      },
    ],
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement);
      await expect(canvas.getByTestId("auto-reload-paused")).toHaveAttribute(
        "title",
        title,
      );
      await expect(canvas.queryByTitle("次の自動更新まで")).toBeNull();
    },
  };
}

export const PausedInactive: Story = pausedStory(...pauseCases[0]);
export const PausedMinimized: Story = pausedStory(...pauseCases[1]);
export const PausedHiddenDark: Story = pausedStory(...pauseCases[2], "dark");

export const PausedAutoStop: Story = {
  name: "一時停止の表示（自動停止・再開予定時刻つき）",
  args: { column: countdownColumn },
  decorators: [
    (Story) => {
      seedView(0, {
        reason: "autoStop",
        until: new Date(2026, 11, 13, 9, 5).getTime(),
      });
      return <Story />;
    },
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByTestId("auto-reload-paused").getAttribute("title"),
    ).toContain("一時停止中（自動停止。");
  },
};

function suspendedStory(theme: "light" | "dark"): Story {
  return {
    name: `休止中は休止の印と新着の印が出る（${theme === "light" ? "ライト" : "ダーク"}）`,
    args: { column: countdownColumn },
    decorators: [
      (Story) => {
        seedView(30, null);
        useColumnSuspendStore
          .getState()
          .setState(countdownColumn.id, "suspended");
        useEffect(() => () => useColumnSuspendStore.getState().clearAll(), []);
        return (
          <ThemeRoot theme={theme}>
            <Story />
          </ThemeRoot>
        );
      },
    ],
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement);
      await expect(canvas.getByText("休止中")).toBeVisible();
      await expect(canvas.getByLabelText("未読あり")).toBeVisible();
      await expect(canvas.queryByTitle("次の自動更新まで")).toBeNull();
    },
  };
}

export const Suspended: Story = suspendedStory("light");
export const SuspendedDark: Story = suspendedStory("dark");
