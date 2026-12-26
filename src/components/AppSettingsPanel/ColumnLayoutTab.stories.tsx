import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps, ReactNode } from "react";
import { useEffect } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { ColumnLayoutTab } from "@/components/AppSettingsPanel/ColumnLayoutTab";
import { useColumnLayoutDraft } from "@/components/AppSettingsPanel/useColumnLayoutDraft";
import { installThemeTokens } from "@/test-utils/storyTheme";
import {
  expectAdjacentGap,
  expectTapTargets,
  setPlatform,
} from "@/test-utils/tapTargets";
import type { Account, Column } from "@/types";

const columnSettings = {
  autoReloadEnabled: true,
  autoReloadInterval: 60,
  showCountdown: true,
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

const accounts: Account[] = [
  {
    id: "acc-1",
    label: "テストアカウント",
    dataDirectory: "/data/1",
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
  },
];

const columns: Column[] = [
  {
    id: "col-1",
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: columnSettings,
  },
  {
    id: "col-2",
    accountId: "acc-1",
    pageType: "notifications",
    width: 350,
    order: 1,
    gridRow: 1,
    gridCol: 2,
    heightMode: "auto",
    settings: columnSettings,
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

// 下書きはパネルが持つので、Story では hook を呼ぶ側を用意する
function StoryTab({
  columns,
  accounts,
  isMobile,
}: Omit<ComponentProps<typeof ColumnLayoutTab>, "layout">) {
  const layout = useColumnLayoutDraft(columns);
  return (
    <ColumnLayoutTab
      columns={columns}
      accounts={accounts}
      isMobile={isMobile}
      layout={layout}
    />
  );
}

const meta: Meta<typeof StoryTab> = {
  title: "Components/AppSettingsPanel/ColumnLayoutTab",
  component: StoryTab,
  parameters: { layout: "fullscreen" },
  // Storybook は index.css を読まないため、--mcx-* のテーマ変数を Story 側で有効にする
  decorators: [
    (Story) => {
      installThemeTokens();
      return <Story />;
    },
  ],
  args: {
    columns,
    accounts,
  },
};

export default meta;
type Story = StoryObj<typeof StoryTab>;

export const Default: Story = {
  name: "デフォルト",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("lane-1")).toBeVisible();
    await expect(canvas.getByTestId("lane-2")).toBeVisible();
    await expect(canvas.getByTestId("unassigned-area")).toHaveTextContent(
      "なし",
    );
  },
};

const openPopover = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement);
  await userEvent.click(
    canvas.getByRole("button", { name: "テストアカウント - ホーム" }),
  );
  return canvas.getByRole("dialog");
};

export const Popover: Story = {
  name: "吹き出しで高さを固定にする",
  play: async ({ canvasElement }) => {
    const dialog = await openPopover(canvasElement);
    await userEvent.click(within(dialog).getByRole("radio", { name: "固定" }));
    await expect(
      within(dialog).getByRole("spinbutton", { name: "高さの値" }),
    ).toHaveValue(400);
    // 吹き出しは画面内に収まる
    const rect = dialog.getBoundingClientRect();
    await expect(rect.left).toBeGreaterThanOrEqual(0);
    await expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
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

// gridCol=1 に2カラム（縦積み）、gridCol=2 に1カラム
const stackedColumns: Column[] = [
  {
    id: "col-1",
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: columnSettings,
  },
  {
    id: "col-2",
    accountId: "acc-1",
    pageType: "notifications",
    width: 350,
    order: 1,
    gridRow: 2,
    gridCol: 1,
    heightMode: "auto",
    settings: columnSettings,
  },
  {
    id: "col-3",
    accountId: "acc-1",
    pageType: "search",
    width: 350,
    order: 2,
    gridRow: 1,
    gridCol: 2,
    heightMode: "auto",
    settings: columnSettings,
  },
];

export const StackedColumns: Story = {
  name: "縦積みレイアウト",
  args: {
    columns: stackedColumns,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cards = within(canvas.getByTestId("lane-1")).getAllByRole("button", {
      name: /テストアカウント/,
    });
    await expect(cards).toHaveLength(2);
    // 上の行から順に積まれる
    await expect(cards[0].getBoundingClientRect().bottom).toBeLessThanOrEqual(
      cards[1].getBoundingClientRect().top,
    );
  },
};

export const Mobile: Story = {
  name: "モバイル",
  args: {
    isMobile: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("表示順序")).toBeVisible();

    const orderList = canvas.getByTestId("order-list");
    const handles = within(orderList).getAllByLabelText("ドラッグして並び替え");
    await expect(handles.length).toBeGreaterThan(0);
  },
};

export const ReorderByButton: Story = {
  name: "ボタンで並び替え",
  args: { isMobile: true, columns: stackedColumns },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const orderList = canvas.getByTestId("order-list");

    const getItemTexts = () =>
      within(orderList)
        .getAllByRole("listitem")
        .map((item) => item.textContent ?? "");

    // 列グループ単位なので、縦積み2カラム+単独1カラムで2件になる
    const before = getItemTexts();
    await expect(before).toHaveLength(2);
    await expect(before[0]).toContain("ホーム");

    const upButtons = within(orderList).getAllByLabelText("上へ");
    const downButtons = within(orderList).getAllByLabelText("下へ");
    await expect(upButtons[0]).toBeDisabled();
    await expect(downButtons[downButtons.length - 1]).toBeDisabled();
    await userEvent.click(downButtons[0]);

    const after = getItemTexts();
    await expect(after[0]).toContain("検索");
    await expect(after[1]).toContain("ホーム");
  },
};

// 表示順序リストのカラム名を2行表示にする改修の検証用データ。
// - グループ1（gridCol=1 に縦積み2カラム）は「A / B」連結で長くなるケース
// - グループ2（gridCol=2 の単独カラム）は区切りの無い長い文字列（overflow-wrap の検証）
const longNameColumns: Column[] = [
  {
    id: "long-col-1",
    accountId: "acc-1",
    pageType: "home",
    label: "テストアカウント（プライベート運用・通知多め）- ホームタイムライン",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: columnSettings,
  },
  {
    id: "long-col-2",
    accountId: "acc-1",
    pageType: "notifications",
    label: "テストアカウント（プライベート運用・通知多め）- 通知一覧",
    width: 350,
    order: 1,
    gridRow: 2,
    gridCol: 1,
    heightMode: "auto",
    settings: columnSettings,
  },
  {
    id: "long-col-3",
    accountId: "acc-1",
    pageType: "search",
    label:
      "検索カラム-とても長いキーワードを含む検索条件でカラム名が非常に長くなるケースのサンプルテキストです",
    width: 350,
    order: 2,
    gridRow: 1,
    gridCol: 2,
    heightMode: "auto",
    settings: columnSettings,
  },
];

// グループ1（縦積み）は "A / B" 連結後のラベル、グループ2（単独）はそのままのラベル。
// ColumnLayoutTab 内の getGroupLabel と同じ連結ルール（" / " join）に合わせている。
const longGroup1Label = `${longNameColumns[0].label} / ${longNameColumns[1].label}`;
const longGroup2Label = longNameColumns[2].label ?? "";

export const LongColumnNames: Story = {
  name: "長いカラム名",
  args: {
    columns: longNameColumns,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const { label } of longNameColumns) {
      const card = canvas.getByRole("button", { name: label });
      // 収まらない文字は省略し、カードの外へはみ出さない
      await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      await expect(card).toHaveAttribute("title", label);
    }
  },
};

export const MobileLongColumnNames: Story = {
  name: "モバイル・長いカラム名",
  args: {
    columns: longNameColumns,
    isMobile: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const orderList = canvas.getByTestId("order-list");

    const nameEl1 = within(orderList).getByText(longGroup1Label);
    const nameEl2 = within(orderList).getByText(longGroup2Label);
    await expect(nameEl1).toBeInTheDocument();
    await expect(nameEl2).toBeInTheDocument();
  },
};

export const AndroidTapTargets: Story = {
  name: "Android（モバイル）・並び替えと操作ボタンが44px以上で間隔があり横にはみ出さない",
  args: { isMobile: true },
  play: async ({ canvasElement }) => {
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
  },
};

export const PendingLaneShownBeyondColor: Story = {
  name: "割当先に選んだ列は押下状態と記号でも示される",
  args: {
    columns: [
      ...columns,
      { ...columns[0], id: "col-3", label: "検索", gridRow: 0, gridCol: 0 },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const plus = canvas.getByRole("button", { name: "列1に割り当て" });
    await userEvent.click(plus);
    await expect(plus).toHaveAttribute("aria-pressed", "true");
    await expect(plus.querySelector('[data-kind="selected"]')).not.toBeNull();
  },
};

export const KeyboardFocusShowsRing: Story = {
  name: "キーボードでフォーカスしたカードにはフォーカスリングが出る",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("button", {
      name: "テストアカウント - ホーム",
    });
    // キーボードの Tab 送りで到達させる（プログラムからの focus() では focus-visible にならないことがある）
    for (let i = 0; i < 20 && document.activeElement !== card; i++) {
      await userEvent.tab();
    }
    await expect(document.activeElement).toBe(card);
    await expect(getComputedStyle(card).outlineStyle).not.toBe("none");
  },
};

export const KeyboardFocusRingOnRadioRow: Story = {
  name: "キーボードでラジオボタンにフォーカスすると行全体にフォーカスリングが出る",
  play: async ({ canvasElement }) => {
    const dialog = await openPopover(canvasElement);
    const radio = within(dialog).getByRole("radio", { name: "固定" });
    await userEvent.keyboard("{ArrowRight}");
    await expect(document.activeElement).toBe(radio);
    const label = radio.closest("label") as HTMLElement;
    await expect(getComputedStyle(label).outlineStyle).not.toBe("none");
  },
};

export const Changed: Story = {
  name: "変更したカードには「変更」の印と元の位置が出る",
  play: async ({ canvasElement }) => {
    installThemeTokens();
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "列1を削除" }));

    const moved = canvas.getByRole("button", {
      name: "テストアカウント - 通知",
    });
    await expect(moved).toHaveTextContent("変更");
    await expect(moved).toHaveTextContent("列2 1行目");
    // 枠の色でも強調し、カードの外へはみ出さない
    const unchangedBorder = getComputedStyle(
      canvas.getByRole("button", { name: "列を追加" }),
    ).borderTopColor;
    await expect(getComputedStyle(moved).borderTopColor).not.toBe(
      unchangedBorder,
    );
    await expect(moved.scrollWidth).toBeLessThanOrEqual(moved.clientWidth);
  },
};

export const Unassigned: Story = {
  name: "未割当のカラムは列の上の帯に表示される",
  args: {
    columns: [
      ...columns,
      { ...columns[0], id: "col-3", label: "検索", gridRow: 0, gridCol: 0 },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const area = within(canvas.getByTestId("unassigned-area"));
    const card = area.getByRole("button", { name: "検索" });
    await expect(card).toBeVisible();
    await expect(card).not.toHaveTextContent("変更");
  },
};

// 列1「ホーム」、列2に上から「main」「通知（高さ30%）」、列3に「IT」、未割当「検索」
const dragColumns: Column[] = (
  [
    ["home", "ホーム", 1, 1],
    ["main", "main", 2, 1],
    ["notice", "通知", 2, 2],
    ["it", "IT", 3, 1],
    ["search", "検索", 0, 0],
  ] as const
).map(([id, label, gridCol, gridRow], order) => ({
  ...columns[0],
  id,
  label,
  gridCol,
  gridRow,
  order,
  ...(id === "notice" && {
    heightMode: "fixed" as const,
    heightValue: 30,
    heightUnit: "%" as const,
  }),
}));

interface Point {
  clientX: number;
  clientY: number;
}

const centerOf = (element: Element): Point => {
  const rect = element.getBoundingClientRect();
  return {
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
};

/** 列の中の、カードの下の空いた部分 */
const emptyPartOf = (lane: Element): Point => {
  const rect = lane.getBoundingClientRect();
  return { clientX: rect.left + rect.width / 2, clientY: rect.bottom - 2 };
};

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** 実ブラウザの座標でポインタを押して運び、離す */
async function pointerDrag(source: Element, to: Point) {
  const from = centerOf(source);
  const pointer = { pointerId: 1, isPrimary: true, button: 0 };
  await fireEvent.pointerDown(source, { ...pointer, ...from });
  // ドラッグ開始とみなす距離を超える
  await fireEvent.pointerMove(document, {
    ...pointer,
    clientX: from.clientX + 10,
    clientY: from.clientY,
  });
  await nextFrame();
  await fireEvent.pointerMove(document, { ...pointer, ...to });
  await nextFrame();
  await fireEvent.pointerUp(document, { ...pointer, ...to });
  await nextFrame();
}

const cardNamesIn = (area: Element) =>
  Array.from(area.querySelectorAll("[data-card-id]")).map((el) =>
    el.getAttribute("aria-label"),
  );

function dragTargets(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  return {
    canvas,
    lane: (col: number) => canvas.getByTestId(`lane-${col}`),
    area: () => canvas.getByTestId("unassigned-area"),
    card: (name: string) => canvas.getByRole("button", { name }),
    expectLanes: (expected: string[][]) =>
      waitFor(() =>
        expect(canvas.getAllByTestId(/^lane-\d+$/).map(cardNamesIn)).toEqual(
          expected,
        ),
      ),
  };
}

export const DragLane: Story = {
  name: "列の見出しをドラッグすると列がカラムごと移動する",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { canvas, lane, expectLanes } = dragTargets(canvasElement);

    await pointerDrag(
      canvas.getByRole("button", { name: "列 3" }),
      centerOf(lane(1)),
    );

    await expectLanes([["IT"], ["ホーム"], ["main", "通知"]]);
  },
};

export const DragCardToLane: Story = {
  name: "カードを別の列の空きへドラッグするとその列の一番下へ移動する",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { card, lane, expectLanes } = dragTargets(canvasElement);

    await pointerDrag(card("ホーム"), emptyPartOf(lane(3)));

    await expectLanes([[], ["main", "通知"], ["IT", "ホーム"]]);
    // ドラッグの後に吹き出しは開かない
    await expect(
      within(canvasElement).queryByRole("dialog"),
    ).not.toBeInTheDocument();
  },
};

export const DragCardOntoCard: Story = {
  name: "カードを別のカードへドラッグすると位置が入れ替わる",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { card, expectLanes } = dragTargets(canvasElement);

    await pointerDrag(card("通知"), centerOf(card("IT")));

    await expectLanes([["ホーム"], ["main", "IT"], ["通知"]]);
    await expect(card("通知")).toHaveTextContent("30%");
  },
};

export const DragToUnassigned: Story = {
  name: "カードを未割当の帯へドラッグすると未割当になる",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { card, area, expectLanes } = dragTargets(canvasElement);

    await pointerDrag(card("IT"), centerOf(area()));

    await expectLanes([["ホーム"], ["main", "通知"], []]);
    await expect(cardNamesIn(area())).toEqual(["検索", "IT"]);
  },
};

export const DragUnassignedToLane: Story = {
  name: "未割当のカードを列の空きへドラッグすると割り当てられる",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { card, lane, area, expectLanes } = dragTargets(canvasElement);

    await pointerDrag(card("検索"), emptyPartOf(lane(1)));

    await expectLanes([["ホーム", "検索"], ["main", "通知"], ["IT"]]);
    await expect(area()).toHaveTextContent("なし");
  },
};

export const DragOutside: Story = {
  name: "置けない場所で離すと配置は変わらない",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    const { card, expectLanes } = dragTargets(canvasElement);
    const bottom = canvasElement.getBoundingClientRect().bottom;

    await pointerDrag(card("IT"), {
      clientX: centerOf(card("ホーム")).clientX,
      clientY: bottom + 100,
    });

    await expectLanes([["ホーム"], ["main", "通知"], ["IT"]]);
  },
};

export const DragHighlight: Story = {
  name: "ドラッグ中は落とし先が太い枠で示される",
  args: { columns: dragColumns },
  play: async ({ canvasElement }) => {
    installThemeTokens();
    const { card, lane } = dragTargets(canvasElement);
    const from = centerOf(card("IT"));
    const to = emptyPartOf(lane(1));
    const pointer = { pointerId: 1, isPrimary: true, button: 0 };

    await fireEvent.pointerDown(card("IT"), { ...pointer, ...from });
    await fireEvent.pointerMove(document, {
      ...pointer,
      clientX: from.clientX + 10,
      clientY: from.clientY,
    });
    await nextFrame();
    await fireEvent.pointerMove(document, { ...pointer, ...to });

    await waitFor(() =>
      expect(lane(1)).toHaveAttribute("data-drop-target", "true"),
    );
    await expect(getComputedStyle(lane(1)).outlineStyle).toBe("solid");
    await fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    await waitFor(() =>
      expect(lane(1)).not.toHaveAttribute("data-drop-target"),
    );
  },
};
