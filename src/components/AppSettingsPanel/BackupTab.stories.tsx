import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { BackupTab } from "@/components/AppSettingsPanel/BackupTab";
import i18n from "@/i18n";
import type { BackupContent, RestoreMapping } from "@/lib/backupRestore";
import { installThemeTokens } from "@/test-utils/storyTheme";
import {
  expectAdjacentGap,
  expectTapTargets,
  setPlatform,
} from "@/test-utils/tapTargets";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Account, Column } from "@/types";

function column(
  id: string,
  accountId: string,
  pageType: Column["pageType"] = "home",
): Column {
  return {
    id,
    accountId,
    pageType,
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

const {
  windowBounds: _windowBounds,
  pendingDataDirectoryDeletions: _pending,
  hardwareVideoDecodeEnabled: _hardwareVideoDecode,
  h264DownloadPromptDismissed: _h264Dismissed,
  linuxNativeWaylandEnabled: _linuxNativeWayland,
  ...portableSettings
} = DEFAULT_GLOBAL_SETTINGS;

const content: BackupContent = {
  accounts: [
    {
      backupAccountId: "A",
      label: "メインアカウント",
      color: "#1d9bf0",
      xUserId: "100",
    },
    { backupAccountId: "B", label: "サブアカウント", color: "#e0245e" },
  ],
  columns: [
    column("a1", "A"),
    column("a2", "A", "notifications"),
    column("b1", "B"),
    column("ext", "ext", "external"),
  ],
  globalSettings: portableSettings,
};

const accounts: Account[] = [
  {
    id: "t1",
    label: "端末のアカウント1",
    dataDirectory: "/data/t1",
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
    xUserId: "100",
  },
  {
    id: "t2",
    label: "端末のアカウント2",
    dataDirectory: "/data/t2",
    color: "#e0245e",
    createdAt: "2026-01-02T00:00:00Z",
  },
];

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

// 紐づけの選択に応じて表示が変わることを確認するため、状態を持つラッパーで描画する
function StatefulMapping(
  props: React.ComponentProps<typeof BackupTab> & {
    initialMapping: RestoreMapping;
  },
) {
  const { initialMapping, onChangeMapping, ...rest } = props;
  const [mapping, setMapping] = useState(initialMapping);
  return (
    <BackupTab
      {...rest}
      mapping={mapping}
      onChangeMapping={(backupId, targetId) => {
        onChangeMapping(backupId, targetId);
        setMapping((prev) => ({ ...prev, [backupId]: targetId }));
      }}
    />
  );
}

// 狭い画面（スマホ幅）を再現するため、vitest の browser 実行時だけ viewport を絞る。戻す関数を返す。
// Storybook の画面上で開いた場合は viewport を変えられないので何もしない
async function narrowViewport(width: number, height: number) {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  try {
    const { page } = await import("vitest/browser");
    await page.viewport(width, height);
    return () => page.viewport(originalWidth, originalHeight);
  } catch {
    return async () => {};
  }
}

// Android の 360x640 で操作要素の大きさ・間隔・横はみ出しを検査する
async function expectAndroidUsable(canvasElement: HTMLElement) {
  const restorePlatform = setPlatform("android");
  const restoreViewport = await narrowViewport(360, 640);
  try {
    await expectTapTargets(canvasElement, 44);
    await expectAdjacentGap(canvasElement, 8);
    const root = document.documentElement;
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  } finally {
    await restoreViewport();
    restorePlatform();
  }
}

const meta: Meta<typeof BackupTab> = {
  title: "Components/AppSettingsPanel/BackupTab",
  component: BackupTab,
  parameters: { layout: "fullscreen" },
  // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
  decorators: [
    (Story) => {
      installThemeTokens();
      return <Story />;
    },
  ],
  args: {
    accounts,
    step: "idle",
    content: null,
    mapping: {},
    busy: false,
    saveBlocked: false,
    message: null,
    onExport: fn(),
    onPickFile: fn(),
    onChangeMapping: fn(),
    onCancel: fn(),
    onProceedToConfirm: fn(),
    onBackToMapping: fn(),
    onExecute: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof BackupTab>;

export const Default: Story = {
  name: "初期表示",
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(i18n.t("settings:backup.exportPrivacy")),
    ).toBeInTheDocument();
    await expect(
      canvas.getAllByText(i18n.t("settings:backup.noCredentials")).length,
    ).toBeGreaterThan(0);
    await userEvent.click(
      canvas.getByRole("button", { name: "バックアップを書き出す" }),
    );
    await expect(args.onExport).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "バックアップファイルを選択" }),
    );
    await expect(args.onPickFile).toHaveBeenCalled();
  },
};

export const MappingNothingSelected: Story = {
  name: "紐づけ画面（紐づけなしでは進めない）",
  args: { step: "mapping", content },
  render: (args) => (
    <StatefulMapping {...args} initialMapping={{ A: null, B: null }} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("メインアカウント")).toBeInTheDocument();
    await expect(canvas.getByText("カラム 2 件")).toBeInTheDocument();
    await expect(canvas.getByText("カラム 1 件")).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "確認へ進む" }),
    ).toBeDisabled();
    // 紐づけると進めるようになる
    await userEvent.selectOptions(
      canvas.getByLabelText("メインアカウント の復元先"),
      "t1",
    );
    await expect(
      canvas.getByRole("button", { name: "確認へ進む" }),
    ).toBeEnabled();
    // 端末のアカウント2はXユーザー IDが未取得のため、再認証のヒントが出る
    await expect(
      canvas.getByText(i18n.t("settings:backup.reauthHint")),
    ).toBeInTheDocument();
  },
};

export const MappingSharedTarget: Story = {
  name: "紐づけ画面（同じ復元先の重複を警告）",
  args: { step: "mapping", content },
  render: (args) => (
    <StatefulMapping {...args} initialMapping={{ A: "t1", B: "t1" }} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(/同じ復元先に複数のバックアップ内アカウント/),
    ).toBeInTheDocument();
    // 重複を解消すると警告が消える
    await userEvent.selectOptions(
      canvas.getByLabelText("サブアカウント の復元先"),
      "",
    );
    await expect(
      canvas.queryByText(/同じ復元先に複数のバックアップ内アカウント/),
    ).not.toBeInTheDocument();
  },
};

export const MappingAutoSuggested: Story = {
  name: "紐づけ画面（Xユーザー IDの一致で初期選択）",
  args: { step: "mapping", content },
  render: (args) => (
    <StatefulMapping {...args} initialMapping={{ A: "t1", B: null }} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByLabelText("メインアカウント の復元先"),
    ).toHaveValue("t1");
    await expect(canvas.getByLabelText("サブアカウント の復元先")).toHaveValue(
      "",
    );
  },
};

export const Confirm: Story = {
  name: "確認画面",
  args: { step: "confirm", content, mapping: { A: "t1", B: null } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("復元されるカラム 3 件 / スキップ 1 件"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(i18n.t("settings:backup.replaceWarning")),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(i18n.t("settings:backup.noCredentials")),
    ).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "置き換えて復元" }),
    );
    await expect(args.onExecute).toHaveBeenCalled();
  },
};

export const SaveBlocked: Story = {
  name: "設定の読み込み失敗（読み込みを無効化）",
  args: { saveBlocked: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "バックアップファイルを選択" }),
    ).toBeDisabled();
  },
};

export const ErrorMessage: Story = {
  name: "読み込み失敗のメッセージ",
  args: {
    message: {
      kind: "error",
      text: "このバックアップは新しいバージョンのアプリで作成されています。アプリを更新してください。",
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "アプリを更新してください",
    );
  },
};

export const LightTheme: Story = {
  name: "ライトテーマ",
  args: { step: "mapping", content },
  render: (args) => (
    <ThemeRoot theme="light">
      <StatefulMapping {...args} initialMapping={{ A: "t1", B: "t1" }} />
    </ThemeRoot>
  ),
};

export const DarkTheme: Story = {
  name: "ダークテーマ",
  args: { step: "mapping", content },
  render: (args) => (
    <ThemeRoot theme="dark">
      <StatefulMapping {...args} initialMapping={{ A: "t1", B: "t1" }} />
    </ThemeRoot>
  ),
};

export const AndroidTapTargetsIdle: Story = {
  name: "Android・初期表示の操作要素が44px以上で横にはみ出さない",
  args: {
    message: { kind: "error", text: "読み込めませんでした" },
  },
  play: async ({ canvasElement }) => {
    await expectAndroidUsable(canvasElement);
  },
};

export const AndroidTapTargetsMapping: Story = {
  name: "Android・紐づけ画面の操作要素が44px以上で横にはみ出さない",
  args: { step: "mapping", content, mapping: { A: "t1", B: "t1" } },
  play: async ({ canvasElement }) => {
    await expectAndroidUsable(canvasElement);
  },
};

export const AndroidTapTargetsConfirm: Story = {
  name: "Android・確認画面の操作要素が44px以上で横にはみ出さない",
  args: { step: "confirm", content, mapping: { A: "t1" } },
  play: async ({ canvasElement }) => {
    await expectAndroidUsable(canvasElement);
  },
};

export const KeyboardFocusShowsRing: Story = {
  name: "キーボードでフォーカスしたボタンにはフォーカスリングが出る",
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    const focused = document.activeElement as HTMLElement;
    await expect(focused).toBe(
      within(canvasElement).getByRole("button", {
        name: "バックアップを書き出す",
      }),
    );
    await expect(getComputedStyle(focused).outlineStyle).not.toBe("none");
  },
};
