import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { expect, userEvent, within } from "storybook/test";
import { AutoReloadPauseIndicator } from "@/components/AutoReloadPauseIndicator/AutoReloadPauseIndicator";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { installThemeTokens } from "@/test-utils/storyTheme";
import { expectTapTargets, setPlatform } from "@/test-utils/tapTargets";
import type { Account } from "@/types";

const accounts: Account[] = [
  {
    id: "acc-1",
    label: "アカウント1",
    dataDirectory: "/data/1",
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "acc-2",
    label: "アカウント2",
    dataDirectory: "/data/2",
    color: "#e0245e",
    createdAt: "2026-01-01T00:00:00Z",
  },
];

type Stops = ReturnType<typeof useAutoReloadStore.getState>["autoStops"];

/** Story の表示前にストアへ自動停止の状態を入れる */
function StoreSeed({ stops, children }: { stops: Stops; children: ReactNode }) {
  useAutoReloadStore.getState().setSnapshot({}, stops);
  useEffect(() => () => useAutoReloadStore.getState().setSnapshot({}, {}), []);
  return <>{children}</>;
}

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

const one: Stops = {
  "acc-1": { until: Date.now() + 15 * 60_000, reason: "denied" },
};
const many: Stops = {
  "acc-1": { until: Date.now() + 15 * 60_000, reason: "denied" },
  "acc-2": { until: Date.now() + 40 * 60_000, reason: "rateLimit" },
};

const meta: Meta<typeof AutoReloadPauseIndicator> = {
  title: "Components/AutoReloadPauseIndicator",
  component: AutoReloadPauseIndicator,
  parameters: { layout: "centered" },
  // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
  decorators: [
    (Story) => {
      installThemeTokens();
      return <Story />;
    },
  ],
  args: { accounts },
};

export default meta;
type Story = StoryObj<typeof AutoReloadPauseIndicator>;

const withStops = (stops: Stops): Decorator => {
  const Seeded: Decorator = (Story) => (
    <StoreSeed stops={stops}>
      <Story />
    </StoreSeed>
  );
  return Seeded;
};

export const None: Story = {
  name: "停止なし（何も表示しない）",
  decorators: [withStops({})],
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button"),
    ).not.toBeInTheDocument();
  },
};

export const OneAccount: Story = {
  name: "1 アカウント停止中（通信の拒否）",
  decorators: [withStops(one)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    const dialog = canvas.getByRole("dialog");
    await expect(dialog).toHaveTextContent("アカウント1");
    await expect(dialog).toHaveTextContent("通信の拒否");
    await expect(dialog).toHaveTextContent("に再開予定");
  },
};

export const MultipleAccounts: Story = {
  name: "複数アカウント停止中（両方の理由）",
  decorators: [withStops(many)],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    const dialog = canvas.getByRole("dialog");
    await expect(dialog).toHaveTextContent("通信の拒否");
    await expect(dialog).toHaveTextContent("レート制限");
    await expect(dialog).toHaveTextContent("アカウント2");
  },
};

export const LightTheme: Story = {
  name: "ライトテーマ（開いた状態）",
  decorators: [
    withStops(many),
    (Story) => (
      <ThemeRoot theme="light">
        <Story />
      </ThemeRoot>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    await expect(canvas.getByText("アカウント1")).toBeInTheDocument();
  },
};

export const DarkTheme: Story = {
  name: "ダークテーマ（開いた状態）",
  decorators: [
    withStops(many),
    (Story) => (
      <ThemeRoot theme="dark">
        <Story />
      </ThemeRoot>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    await expect(canvas.getByText("アカウント1")).toBeInTheDocument();
  },
};

export const MobileOverlay: Story = {
  name: "Android・44px のトリガーとオーバーレイが画面内に収まる",
  args: { isMobile: true },
  decorators: [withStops(many)],
  play: async ({ canvasElement }) => {
    const restorePlatform = setPlatform("android");
    try {
      await expectTapTargets(canvasElement, 44);
      const canvas = within(canvasElement);
      await userEvent.click(
        canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
      );
      const rect = canvas.getByRole("dialog").getBoundingClientRect();
      await expect(rect.left).toBeGreaterThanOrEqual(0);
      await expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    } finally {
      restorePlatform();
    }
  },
};

export const KeyboardFocusShowsRing: Story = {
  name: "キーボードでフォーカスしたトリガーにはフォーカスリングが出る",
  decorators: [withStops(one)],
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "自動更新の停止中の内容",
    });
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await expect(getComputedStyle(trigger).outlineStyle).not.toBe("none");
  },
};

export const OpensInsideFromLeftEdge: Story = {
  name: "画面の左側で開いても一覧が画面内に収まる",
  parameters: { layout: "fullscreen" },
  decorators: [
    withStops(many),
    (Story) => (
      <div style={{ paddingLeft: "3rem" }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    const rect = canvas.getByRole("dialog").getBoundingClientRect();
    await expect(rect.left).toBeGreaterThanOrEqual(0);
    await expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
  },
};
