import { act, render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type React from "react";
import { describe, it, expect, vi } from "vitest";
import { expectAccessibleControls } from "@/test-utils/a11y";
import type { Account, Column } from "../../types";
import { ColumnLayoutTab } from "./ColumnLayoutTab";
import { useColumnLayoutDraft } from "./useColumnLayoutDraft";

const baseSettings = {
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

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    label: "テストアカウント",
    dataDirectory: "/data",
    color: "#1d9bf0",
    createdAt: "2026-05-03T00:00:00Z",
  },
];

const mockColumns: Column[] = [
  {
    id: "c1",
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: baseSettings,
  },
  {
    id: "c2",
    accountId: "acc-1",
    pageType: "notifications",
    width: 350,
    order: 1,
    gridRow: 1,
    gridCol: 2,
    heightMode: "auto",
    settings: baseSettings,
  },
];

// 縦積みグループのテスト用データ: c1, c2 が gridCol=1 に縦積み、c3 が gridCol=2
const mockColumnsWithStack: Column[] = [
  {
    id: "c1",
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: baseSettings,
  },
  {
    id: "c2",
    accountId: "acc-1",
    pageType: "notifications",
    width: 350,
    order: 1,
    gridRow: 2,
    gridCol: 1,
    heightMode: "auto",
    settings: baseSettings,
  },
  {
    id: "c3",
    accountId: "acc-1",
    pageType: "search",
    searchQuery: "test",
    width: 350,
    order: 2,
    gridRow: 1,
    gridCol: 2,
    heightMode: "auto",
    settings: baseSettings,
  },
];

function assertOrderMatchesGrid(columns: Column[]) {
  const assigned = columns.filter((c) => c.gridCol >= 1 && c.gridRow >= 1);
  const byGrid = [...assigned].sort((a, b) =>
    a.gridCol !== b.gridCol ? a.gridCol - b.gridCol : a.gridRow - b.gridRow,
  );
  const byOrder = [...assigned].sort((a, b) => a.order - b.order);
  expect(byOrder.map((c) => c.id)).toEqual(byGrid.map((c) => c.id));
}

function column(
  id: string,
  gridCol: number,
  gridRow: number,
  extra: Partial<Column> = {},
): Column {
  return {
    id,
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow,
    gridCol,
    heightMode: "auto",
    settings: baseSettings,
    ...extra,
  };
}

// 列1「ホーム」、列2に上から「main」「通知（高さ30%）」、列3に「IT」
const background: Column[] = [
  column("home", 1, 1, { label: "ホーム" }),
  column("main", 2, 1, { label: "main" }),
  column("notice", 2, 2, {
    label: "通知",
    heightMode: "fixed",
    heightValue: 30,
    heightUnit: "%",
  }),
  column("it", 3, 1, { label: "IT" }),
];
const search = column("search", 0, 0, { label: "検索" });

interface TabProps {
  columns?: Column[];
  isMobile?: boolean;
  onApply?: (columns: Column[]) => void;
}

/** 下書きはパネルが持つので、テストでは hook を呼ぶ側と適用ボタンを用意する */
function Harness({
  columns = background,
  isMobile,
  onApply,
}: TabProps): React.ReactNode {
  const layout = useColumnLayoutDraft(columns);
  return (
    <>
      <ColumnLayoutTab
        columns={columns}
        accounts={mockAccounts}
        isMobile={isMobile}
        layout={layout}
      />
      <button type="button" onClick={() => onApply?.(layout.merge(columns))}>
        適用
      </button>
    </>
  );
}

const renderTab = (props: TabProps = {}) => render(<Harness {...props} />);

const lane = (col: number) => screen.getByTestId(`lane-${col}`);
const unassignedArea = () => screen.getByTestId("unassigned-area");
const cardNames = (area: HTMLElement) =>
  Array.from(area.querySelectorAll("[data-card-id]")).map((el) =>
    el.getAttribute("aria-label"),
  );
const card = (name: string) => screen.getByRole("button", { name });
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const popover = () => screen.getByRole("dialog");
const heightInput = () => screen.getByRole("spinbutton", { name: "高さの値" });
const unitSelect = () => screen.getByRole("combobox", { name: "高さの単位" });
const inputValue = (value: string) =>
  fireEvent.change(heightInput(), { target: { value } });
const apply = (onApply: ReturnType<typeof vi.fn>) => {
  press("適用");
  const applied = onApply.mock.calls[0][0] as Column[];
  return (id: string) => applied.find((c) => c.id === id)!;
};

describe("ColumnLayoutTab 配置の表示", () => {
  it("表示順序のリストと列数の入力は表示されず、列が番号順に上の行から並ぶ", () => {
    renderTab();

    expect(screen.queryByText("表示順序")).not.toBeInTheDocument();
    expect(screen.queryByTestId("order-list")).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.getAllByTestId(/^lane-\d+$/).map((el) => el.dataset.testid),
    ).toEqual(["lane-1", "lane-2", "lane-3"]);
    expect(cardNames(lane(1))).toEqual(["ホーム"]);
    expect(cardNames(lane(2))).toEqual(["main", "通知"]);
    expect(cardNames(lane(3))).toEqual(["IT"]);
  });

  it("カードの1行目にアカウント名、2行目にページ種別が表示され、高さと全体名の説明が付く", () => {
    renderTab({
      columns: [
        column("c1", 1, 1),
        column("c2", 2, 1, {
          pageType: "notifications",
          heightMode: "fixed",
          heightValue: 30,
          heightUnit: "%",
        }),
      ],
    });

    const home = card("テストアカウント - ホーム");
    expect(home.children[0]).toHaveTextContent(/^テストアカウント$/);
    expect(home.children[1]).toHaveTextContent(/^ホーム$/);
    expect(home).toHaveAttribute("title", "テストアカウント - ホーム");
    const notice = card("テストアカウント - 通知");
    expect(notice.children[0]).toHaveTextContent(/^テストアカウント$/);
    expect(notice.children[1]).toHaveTextContent("通知30%");
    expect(notice).toHaveAccessibleDescription(/^30% /);
  });

  it("表示名を付けたカラムのカードには表示名が表示される", () => {
    renderTab({ columns: [column("it", 1, 1, { label: "技術" })] });

    expect(card("技術")).toHaveTextContent(/^技術$/);
    expect(card("技術")).toHaveAttribute("title", "技術");
  });

  it("未割当のカラムは未割当の帯に表示され、無いときは「なし」になる", () => {
    renderTab({ columns: [...background, search] });
    expect(cardNames(unassignedArea())).toEqual(["検索"]);
  });
});

describe("ColumnLayoutTab 配置の操作", () => {
  it("列の「＋」を押してから未割当を押すと、その列の一番下に割り当てられる", () => {
    const onApply = vi.fn();
    renderTab({ columns: [...background, search], onApply });

    press("列1に割り当て");
    const plus = screen.getByRole("button", { name: "列1に割り当て" });
    expect(plus).toHaveAttribute("aria-pressed", "true");
    expect(plus.querySelector('[data-kind="selected"]')).not.toBeNull();
    expect(
      screen.getByText("列1に割り当てるカラムを選んでください"),
    ).toBeInTheDocument();
    press("検索");

    expect(cardNames(lane(1))).toEqual(["ホーム", "検索"]);
    expect(cardNames(unassignedArea())).toEqual([]);
    expect(unassignedArea()).toHaveTextContent("なし");
    expect(card("検索")).toHaveFocus();
    expect(apply(onApply)("search")).toMatchObject({ gridCol: 1, gridRow: 2 });
  });

  it("「＋」をもう一度押すと割当先の選択が解除され、未割当を押すと解除ボタンの無い吹き出しが開く", () => {
    renderTab({ columns: [...background, search] });

    press("列1に割り当て");
    press("列1に割り当て");
    press("検索");

    expect(popover()).toHaveAccessibleName("検索の設定");
    expect(
      within(popover()).queryByRole("button", { name: "割り当て解除" }),
    ).not.toBeInTheDocument();
    expect(cardNames(unassignedArea())).toEqual(["検索"]);
  });

  it("未割当が無いときは「＋」を押せない", () => {
    renderTab();
    expect(
      screen.getByRole("button", { name: "列1に割り当て" }),
    ).toBeDisabled();
  });

  it("カードを押すと吹き出しで高さを固定にでき、カードに値が表示される", () => {
    const onApply = vi.fn();
    renderTab({ onApply });

    press("IT");
    fireEvent.click(screen.getByRole("radio", { name: "固定" }));
    inputValue("500");

    expect(card("IT")).toHaveTextContent("500px");
    expect(apply(onApply)("it")).toMatchObject({
      heightMode: "fixed",
      heightValue: 500,
      heightUnit: "px",
    });
  });

  it("均等に戻すとカードの高さの表示が消える", () => {
    renderTab();

    press("通知");
    fireEvent.click(screen.getByRole("radio", { name: "均等（自動）" }));

    expect(card("通知")).toHaveTextContent(/^通知変更$/);
  });

  it("吹き出しから割り当てを解除すると未割当になり、フォーカスが移った先のカードへ戻る", () => {
    renderTab();

    press("IT");
    press("割り当て解除");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cardNames(unassignedArea())).toEqual(["IT"]);
    expect(cardNames(lane(3))).toEqual([]);
    expect(card("IT")).toHaveFocus();
  });

  it("吹き出しを開くと選択中のラジオにフォーカスし、Escで閉じるとカードへ戻る", () => {
    renderTab();

    press("通知");
    expect(screen.getByRole("radio", { name: "固定" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(card("通知")).toHaveFocus();
  });

  it("フォーカスが吹き出しの外へ移ると閉じ、移った先のフォーカスを保つ", () => {
    renderTab();

    press("IT");
    const addButton = screen.getByRole("button", { name: "列を追加" });
    addButton.focus();
    fireEvent.blur(screen.getByRole("radio", { name: "均等（自動）" }), {
      relatedTarget: addButton,
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(addButton).toHaveFocus();
  });

  it.each([
    [
      "ウィンドウの大きさが変わる",
      () => fireEvent(window, new Event("resize")),
    ],
    ["外側がスクロールする", () => fireEvent.scroll(document)],
  ])("%sと吹き出しは閉じる", (_name, act) => {
    renderTab();
    press("IT");

    act();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["空欄", "", "%"],
    ["0", "0", "%"],
    ["-5", "-5", "%"],
    ["1.5", "1.5", "%"],
    ["101 (%)", "101", "%"],
  ])("不正な高さ %s は採用されず30%%のままになる", (_name, value) => {
    const onApply = vi.fn();
    renderTab({ onApply });

    press("通知");
    inputValue(value);

    expect(heightInput()).toHaveAttribute("aria-invalid", "true");
    expect(heightInput()).toHaveAccessibleDescription(
      "1以上の整数を入力してください（%は100まで）",
    );
    expect(card("通知")).toHaveTextContent("30%");
    expect(apply(onApply)("notice")).toMatchObject({
      heightValue: 30,
      heightUnit: "%",
    });
  });

  it("100を超える値のまま単位を%にしても採用せず、100以下を入力した時点で反映する", () => {
    renderTab();
    press("IT");
    fireEvent.click(screen.getByRole("radio", { name: "固定" }));
    inputValue("500");

    fireEvent.change(unitSelect(), { target: { value: "%" } });
    expect(unitSelect()).toHaveValue("%");
    expect(card("IT")).toHaveTextContent("500px");

    inputValue("40");
    expect(card("IT")).toHaveTextContent("40%");
  });

  it("「列を追加」を押すと右端に空の列4ができる", () => {
    renderTab();

    press("列を追加");

    expect(cardNames(lane(4))).toEqual([]);
    expect(screen.queryByTestId("lane-5")).not.toBeInTheDocument();
  });

  it("列2の「×」を押すと中のカラムは未割当になり右側の列が詰まる", () => {
    renderTab();

    press("列2を削除");

    expect(cardNames(unassignedArea())).toEqual(["main", "通知"]);
    expect(cardNames(lane(2))).toEqual(["IT"]);
    expect(screen.queryByTestId("lane-3")).not.toBeInTheDocument();
  });

  it("列が1つだけのときは削除できない", () => {
    renderTab({ columns: [column("c1", 1, 1)] });

    expect(screen.getByRole("button", { name: "列1を削除" })).toBeDisabled();
  });

  it("割当先を選択中の列を削除すると選択が解除される", () => {
    renderTab({ columns: [...background, search] });

    press("列2に割り当て");
    press("列2を削除");

    expect(
      screen.queryByText(/に割り当てるカラムを選んでください/),
    ).not.toBeInTheDocument();
  });
});

describe("ColumnLayoutTab Android の並び順", () => {
  const renderMobile = (props: TabProps = {}) =>
    renderTab({ columns: mockColumns, isMobile: true, ...props });
  it("表示順序セクションが存在する", () => {
    renderTab({ columns: mockColumns, isMobile: true });
    expect(screen.getByText("表示順序")).toBeInTheDocument();
  });

  it("縦積みのないケースでは各カラムが個別エントリとして表示される", () => {
    renderTab({ columns: mockColumns, isMobile: true });
    const list = screen.getByTestId("order-list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });

  it("縦積みグループが1エントリとして表示される", () => {
    // c1, c2 が gridCol=1 に縦積み → グループ1、c3 が gridCol=2 → グループ2
    renderTab({ columns: mockColumnsWithStack, isMobile: true });
    const list = screen.getByTestId("order-list");
    // グループ数 = 2（gridCol=1 のグループ、gridCol=2 のグループ）
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });

  it("先頭グループの上へボタンは無効", () => {
    renderTab({ columns: mockColumns, isMobile: true });
    const upButtons = screen.getAllByLabelText("上へ");
    expect(upButtons[0]).toBeDisabled();
  });

  it("末尾グループの下へボタンは無効", () => {
    renderTab({ columns: mockColumns, isMobile: true });
    const downButtons = screen.getAllByLabelText("下へ");
    expect(downButtons[downButtons.length - 1]).toBeDisabled();
  });

  it("下へボタンでgridCol値が入れ替わり適用するとonApplyに反映される", () => {
    const onApply = vi.fn();
    renderTab({ columns: mockColumns, isMobile: true, onApply });
    const downButtons = screen.getAllByLabelText("下へ");
    fireEvent.click(downButtons[0]);
    fireEvent.click(screen.getByText("適用"));
    const calledWith = onApply.mock.calls[0][0] as Column[];
    const c1 = calledWith.find((c) => c.id === "c1")!;
    const c2 = calledWith.find((c) => c.id === "c2")!;
    // c1 が後ろに移動 → c1.gridCol > c2.gridCol
    expect(c1.gridCol).toBeGreaterThan(c2.gridCol);
  });

  it("上へボタンでgridCol値が入れ替わり適用するとonApplyに反映される", () => {
    const onApply = vi.fn();
    renderTab({ columns: mockColumns, isMobile: true, onApply });
    const upButtons = screen.getAllByLabelText("上へ");
    fireEvent.click(upButtons[1]);
    fireEvent.click(screen.getByText("適用"));
    const calledWith = onApply.mock.calls[0][0] as Column[];
    const c1 = calledWith.find((c) => c.id === "c1")!;
    const c2 = calledWith.find((c) => c.id === "c2")!;
    // c2 が前に移動 → c2.gridCol < c1.gridCol
    expect(c2.gridCol).toBeLessThan(c1.gridCol);
  });

  it("グループ移動後にorder値がgridCol順に正規化される", () => {
    const onApply = vi.fn();
    renderTab({ columns: mockColumns, isMobile: true, onApply });
    const downButtons = screen.getAllByLabelText("下へ");
    fireEvent.click(downButtons[0]);
    fireEvent.click(screen.getByText("適用"));
    const calledWith = onApply.mock.calls[0][0] as Column[];
    const c1 = calledWith.find((c) => c.id === "c1")!;
    const c2 = calledWith.find((c) => c.id === "c2")!;
    // c2 が先頭 → order が小さい
    expect(c2.order).toBeLessThan(c1.order);
    assertOrderMatchesGrid(calledWith);
  });

  it("縦積みグループを下へ移動すると全メンバーのgridColが変わる", () => {
    const onApply = vi.fn();
    renderTab({ columns: mockColumnsWithStack, isMobile: true, onApply });
    // グループ1（gridCol=1, c1+c2）を下へ移動
    const downButtons = screen.getAllByLabelText("下へ");
    fireEvent.click(downButtons[0]);
    fireEvent.click(screen.getByText("適用"));
    const calledWith = onApply.mock.calls[0][0] as Column[];
    const c1 = calledWith.find((c) => c.id === "c1")!;
    const c2 = calledWith.find((c) => c.id === "c2")!;
    const c3 = calledWith.find((c) => c.id === "c3")!;
    // c1, c2 はグループとして一緒に移動 → c1, c2 の gridCol > c3 の gridCol
    expect(c1.gridCol).toBeGreaterThan(c3.gridCol);
    expect(c2.gridCol).toBeGreaterThan(c3.gridCol);
    // c1 と c2 は同じ gridCol
    expect(c1.gridCol).toBe(c2.gridCol);
  });

  it("各表示順序項目にドラッグハンドルが表示される", () => {
    renderTab({ columns: mockColumns, isMobile: true });
    expect(screen.getAllByLabelText("ドラッグして並び替え")).toHaveLength(2);
  });

  it("縦積みグループでもドラッグハンドルはグループごとに1つ表示される", () => {
    renderTab({ columns: mockColumnsWithStack, isMobile: true });
    expect(screen.getAllByLabelText("ドラッグして並び替え")).toHaveLength(2);
  });

  it("アカウント名-ページ種別で表示される", () => {
    renderMobile();
    expect(screen.getByTestId("order-list")).toHaveTextContent(
      "テストアカウント - ホーム",
    );
  });

  it("配置の編集画面は表示されない", () => {
    renderMobile();
    expect(screen.queryByTestId("unassigned-area")).not.toBeInTheDocument();
    expect(screen.queryByTestId("lane-1")).not.toBeInTheDocument();
  });
});

/** dnd-kit はキーの監視を次のタスクで始め、フォーカスの復帰も遅れて行う */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const keyDown = (element: Element, code: string) =>
  fireEvent.keyDown(element, { code, key: code === "Space" ? " " : code });

/** 対象にフォーカスして Space で掴み、矢印キーで運んで Space で置く */
async function moveByKeyboard(element: HTMLElement, arrows: string[]) {
  element.focus();
  keyDown(element, "Space");
  await tick();
  for (const code of arrows) keyDown(document.body, code);
  keyDown(document.body, "Space");
  await tick();
}

const laneHeader = (col: number) =>
  screen.getByRole("button", { name: `列 ${col}` });
const laneNames = () =>
  screen.getAllByTestId(/^lane-\d+$/).map((el) => cardNames(el));

describe("ColumnLayoutTab キーボードでの移動", () => {
  it("列の見出しを列1の位置へ運ぶと、列が中のカラムごと移動する", async () => {
    renderTab();

    await moveByKeyboard(laneHeader(3), ["ArrowLeft", "ArrowLeft"]);

    expect(laneNames()).toEqual([["IT"], ["ホーム"], ["main", "通知"]]);
  });

  it("カードを列1へ運ぶと、その列の一番下へ移動する", async () => {
    renderTab();

    await moveByKeyboard(card("IT"), ["ArrowLeft", "ArrowLeft"]);

    expect(laneNames()).toEqual([["ホーム", "IT"], ["main", "通知"], []]);
  });

  it("未割当のカラムを列へ入れられる", async () => {
    renderTab({ columns: [...background, search] });

    await moveByKeyboard(card("検索"), ["ArrowDown"]);

    expect(cardNames(lane(1))).toEqual(["ホーム", "検索"]);
    expect(cardNames(unassignedArea())).toEqual([]);
  });

  it("カードを未割当の領域へ運ぶと未割当になる", async () => {
    renderTab();

    await moveByKeyboard(card("IT"), ["ArrowUp"]);

    expect(cardNames(unassignedArea())).toEqual(["IT"]);
    expect(cardNames(lane(3))).toEqual([]);
  });

  it("移動した後もフォーカスは移動したカードに残り、吹き出しは開かない", async () => {
    renderTab();
    const user = userEvent.setup();
    card("IT").focus();

    await user.keyboard("[Space]");
    await tick();
    keyDown(document.body, "ArrowLeft");
    await user.keyboard("[Space]");
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));

    expect(cardNames(lane(2))).toEqual(["main", "通知", "IT"]);
    expect(card("IT")).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Escで取り消すと配置は変わらない", async () => {
    renderTab();
    card("IT").focus();

    keyDown(card("IT"), "Space");
    await tick();
    keyDown(document.body, "ArrowLeft");
    keyDown(document.body, "Escape");
    await tick();

    expect(laneNames()).toEqual([["ホーム"], ["main", "通知"], ["IT"]]);
  });

  it("移動先は読み上げと落とし先の強調で分かる", async () => {
    renderTab();
    card("IT").focus();

    keyDown(card("IT"), "Space");
    await tick();
    keyDown(document.body, "ArrowLeft");

    expect(screen.getByText("移動先: 列 2")).toBeInTheDocument();
    expect(lane(2)).toHaveAttribute("data-drop-target", "true");
    // ドラッグを終えないと、dnd-kit のキー監視が次のテストに残る
    keyDown(document.body, "Escape");
    await tick();
  });

  it("移動の操作方法が日本語で説明される", () => {
    renderTab();

    expect(card("IT")).toHaveAccessibleDescription(
      /Spaceで移動を開始し、矢印キーで移動先を選び/,
    );
    expect(laneHeader(1)).toHaveAccessibleDescription(/Spaceで移動を開始し/);
  });

  it("カードで Enter を押すと吹き出しが開き、移動は始まらない", async () => {
    renderTab();
    const user = userEvent.setup();
    card("IT").focus();

    await user.keyboard("{Enter}");

    expect(screen.getByRole("dialog", { name: "ITの設定" })).toBeVisible();
    expect(screen.queryByText(/^移動先:/)).not.toBeInTheDocument();
  });

  it("移動を始めると割当先の選択は解除される", async () => {
    renderTab({ columns: [...background, search] });
    press("列1に割り当て");
    card("IT").focus();

    keyDown(card("IT"), "Space");
    await tick();

    expect(
      screen.queryByText("列1に割り当てるカラムを選んでください"),
    ).not.toBeInTheDocument();
    keyDown(document.body, "Escape");
    await tick();
  });
});

describe("ColumnLayoutTab デザイン原則（アクセシビリティ）", () => {
  it("デスクトップのすべての入力欄とボタンにアクセシブルネームがある", () => {
    const { container } = renderTab({ columns: [...background, search] });
    expectAccessibleControls(container);
  });

  it("モバイルのすべてのボタンにアクセシブルネームがある", () => {
    const { container } = renderTab({ isMobile: true });
    expectAccessibleControls(container);
  });

  it("高さ設定（固定）の吹き出しを開いた状態でもすべての入力欄にアクセシブルネームがある", () => {
    const { container } = renderTab();
    press("通知");

    expect(heightInput()).toBeVisible();
    expect(unitSelect()).toBeVisible();
    expectAccessibleControls(container);
  });
});
