import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { UpdateDialog } from "@/components/UpdateDialog/UpdateDialog";
import i18n from "@/i18n";
import type { AppUpdate } from "@/services/updater";
import { installThemeTokens } from "@/test-utils/storyTheme";
import {
  expectAdjacentGap,
  expectTapTargets,
  setPlatform,
} from "@/test-utils/tapTargets";

const update: AppUpdate = {
  version: "1.2.0",
  notes: "・不具合を修正しました\n・パフォーマンスを改善しました",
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

// Android 向けスタイルは documentElement の data-platform で切り替わるため、Story でもそれに合わせる。
// fontSize を渡すと html の font-size を上書きし（アプリUIの表示サイズ拡大の再現）、アンマウント時に元へ戻す
function AndroidRoot({
  fontSize,
  children,
}: {
  fontSize?: string;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const el = document.documentElement;
    const prevPlatform = el.getAttribute("data-platform");
    const prevFontSize = el.style.fontSize;
    el.setAttribute("data-platform", "android");
    if (fontSize !== undefined) el.style.fontSize = fontSize;
    return () => {
      if (prevPlatform === null) el.removeAttribute("data-platform");
      else el.setAttribute("data-platform", prevPlatform);
      el.style.fontSize = prevFontSize;
    };
  }, [fontSize]);
  return <>{children}</>;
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

function queryDialog(canvasElement: HTMLElement): HTMLElement {
  const dialog = canvasElement.querySelector<HTMLElement>('[class*="dialog"]');
  if (!dialog) throw new Error("ダイアログ要素が見つかりません");
  return dialog;
}

// 幅・高さが画面内に収まり、縦に溢れるときは内部スクロールで末尾のボタンへ到達できる
async function expectFitsAndScrollable(dialog: HTMLElement) {
  const rect = dialog.getBoundingClientRect();
  await expect(rect.left).toBeGreaterThanOrEqual(0);
  await expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
  await expect(rect.top).toBeGreaterThanOrEqual(0);
  await expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
  if (dialog.scrollHeight > dialog.clientHeight) {
    await expect(getComputedStyle(dialog).overflowY).toMatch(/auto|scroll/);
  }
  // 4つの選択肢のどれにもスクロールで到達でき、画面内に表示できる
  const buttons = dialog.querySelectorAll<HTMLElement>("button");
  await expect(buttons.length).toBe(4);
  for (const button of buttons) {
    button.scrollIntoView({ block: "end" });
    const buttonRect = button.getBoundingClientRect();
    await expect(buttonRect.top).toBeGreaterThanOrEqual(0);
    await expect(buttonRect.bottom).toBeLessThanOrEqual(window.innerHeight);
  }
  await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    document.documentElement.clientWidth,
  );
}

const meta: Meta<typeof UpdateDialog> = {
  title: "Components/UpdateDialog",
  component: UpdateDialog,
  parameters: { layout: "fullscreen" },
  // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
  decorators: [
    (Story) => {
      installThemeTokens();
      return <Story />;
    },
  ],
  args: {
    update,
    installing: false,
    progress: null,
    onInstall: fn(),
    onLater: fn(),
    onSnooze: fn(),
    onSkip: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof UpdateDialog>;

export const ViaReleasePage: Story = {
  name: "リリースページから入れる更新（deb 版）",
  args: { update: { ...update, viaReleasePage: true } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("更新する")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByText("リリースページを開く"));
    await expect(args.onInstall).toHaveBeenCalled();
    await expectFitsAndScrollable(queryDialog(canvasElement));
  },
};

export const Default: Story = {
  name: "デフォルト",
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("バージョン 1.2.0")).toBeInTheDocument();
    // 「更新する」で onInstall が呼ばれる
    await userEvent.click(canvas.getByText("更新する"));
    await expect(args.onInstall).toHaveBeenCalled();
    // 「しばらく表示しない」「このバージョンをスキップ」で各コールバックが呼ばれる
    await userEvent.click(canvas.getByText("しばらく表示しない（3日間）"));
    await expect(args.onSnooze).toHaveBeenCalled();
    await userEvent.click(canvas.getByText("このバージョンをスキップ"));
    await expect(args.onSkip).toHaveBeenCalled();
  },
};

export const Downloading: Story = {
  name: "ダウンロード中",
  args: {
    installing: true,
    progress: { phase: "downloading", downloaded: 4_000_000, total: 8_000_000 },
  },
};

export const InstallFailed: Story = {
  name: "インストール失敗",
  args: {
    installError:
      "更新のインストールに失敗しました。時間をおいて再度お試しください。",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = canvas.getByRole("alert");
    await expect(alert).toHaveTextContent(
      "更新のインストールに失敗しました。時間をおいて再度お試しください。",
    );
    // 色だけでなくアイコンと接頭ラベルでもエラーだと分かる
    await expect(within(alert).getByText("エラー:")).toBeInTheDocument();
    await expect(alert.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // 失敗表示中も更新ボタンは押せる状態
    await expect(canvas.getByText("更新する")).toBeEnabled();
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

export const AndroidFitsLargeScale: Story = {
  name: "Android・大きな表示サイズでも更新ダイアログが画面内に収まりスクロールできる",
  decorators: [
    (Story) => (
      <AndroidRoot fontSize="20px">
        <Story />
      </AndroidRoot>
    ),
  ],
  play: async ({ canvasElement }) => {
    const restoreViewport = await narrowViewport(300, 260);
    try {
      const dialog = queryDialog(canvasElement);
      await expectFitsAndScrollable(dialog);
    } finally {
      await restoreViewport();
    }
  },
};

export const InstallingLooksDisabled: Story = {
  name: "更新中は4つの選択肢が無効で見た目でも無効だと分かる",
  args: { installing: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of [
      "このバージョンをスキップ",
      "しばらく表示しない（3日間）",
      "後で",
      "更新中...",
    ]) {
      const button = canvas.getByRole("button", { name });
      await expect(button).toBeDisabled();
      await expect(Number(getComputedStyle(button).opacity)).toBeLessThan(1);
      await expect(getComputedStyle(button).cursor).toBe("not-allowed");
    }
  },
};

export const AndroidTapTargets: Story = {
  name: "Android・すべての操作要素が44px以上で隣り合うボタンに間隔がある",
  play: async ({ canvasElement }) => {
    const restorePlatform = setPlatform("android");
    try {
      await expectTapTargets(canvasElement, 44);
      await expectAdjacentGap(canvasElement, 8);
    } finally {
      restorePlatform();
    }
  },
};

export const KeyboardFocusShowsRing: Story = {
  name: "キーボードでフォーカスしたボタンにはフォーカスリングが出る",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    const focused = document.activeElement as HTMLElement;
    await expect(focused).toBe(
      canvas.getByRole("button", { name: "このバージョンをスキップ" }),
    );
    await expect(getComputedStyle(focused).outlineStyle).not.toBe("none");
  },
};

// 上からスキップ・しばらく表示しない・（後で | 更新する）の3行に並ぶことを検査する
async function expectThreeRows(canvasElement: HTMLElement, names: string[]) {
  const canvas = within(canvasElement);
  const [skip, snooze, later, install] = names.map((name) =>
    canvas.getByRole("button", { name }).getBoundingClientRect(),
  );
  await expect(skip.bottom).toBeLessThanOrEqual(snooze.top);
  await expect(snooze.bottom).toBeLessThanOrEqual(later.top);
  await expect(later.top).toBe(install.top);
  await expect(later.right).toBeLessThanOrEqual(install.left);
}

export const ThreeRowsOrder: Story = {
  name: "選択肢がスキップ・しばらく表示しない・後でと更新するの順に3行で並ぶ",
  play: async ({ canvasElement }) => {
    await expectThreeRows(canvasElement, [
      "このバージョンをスキップ",
      "しばらく表示しない（3日間）",
      "後で",
      "更新する",
    ]);
  },
};

export const ThreeRowsOrderInEnglish: Story = {
  name: "英語表示でも選択肢の3行の並びが崩れない",
  decorators: [
    (Story) => {
      // グローバル decorator が適用する locale より後に評価されるため、ここで英語を強制する
      void i18n.changeLanguage("en");
      return <Story />;
    },
  ],
  play: async ({ canvasElement }) => {
    await expectThreeRows(canvasElement, [
      "Skip this version",
      "Don't show for 3 days",
      "Later",
      "Update",
    ]);
  },
};

export const AwaitingInstall: Story = {
  name: "Android・インストーラを開いた後はやり直しも中止もできる",
  args: { progress: { phase: "awaitingInstall" } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("progressbar")).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "もう一度インストール" }),
    );
    await expect(args.onInstall).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "後で" }));
    await expect(args.onLater).toHaveBeenCalled();
  },
};

export const Stalled: Story = {
  name: "ダウンロードが進まないときは「後で」で閉じられる",
  args: { installing: true, progress: { phase: "stalled" } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "更新中..." }),
    ).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "後で" }));
    await expect(args.onLater).toHaveBeenCalled();
  },
};
