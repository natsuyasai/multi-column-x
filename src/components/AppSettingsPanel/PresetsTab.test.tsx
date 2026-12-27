import { fireEvent, render, screen, within } from "@testing-library/react";
import type React from "react";
import { describe, it, expect, vi } from "vitest";
import { expectAccessibleControls } from "@/test-utils/a11y";
import {
  DEFAULT_COLUMN_SETTINGS,
  type Account,
  type Column,
  type ColumnPreset,
} from "../../types";
import { PresetsTab } from "./PresetsTab";

const mockPresets: ColumnPreset[] = [
  {
    id: "preset-1",
    name: "ホームレイアウト",
    columns: [],
  },
  {
    id: "preset-2",
    name: "通知レイアウト",
    columns: [],
  },
];

describe("PresetsTab", () => {
  it("プリセット名入力フィールドが表示される", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(
      screen.getByPlaceholderText("プリセット名を入力"),
    ).toBeInTheDocument();
  });

  it("プリセット名は100文字を超えて入力できない", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("textbox", { name: "プリセット名を入力" }),
    ).toHaveAttribute("maxlength", "100");
  });

  it("名前が空の場合は保存ボタンが無効", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const saveBtn = screen.getByRole("button", {
      name: "現在のレイアウトを保存",
    });
    expect(saveBtn).toBeDisabled();
  });

  it("名前を入力すると保存ボタンが有効になる", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("プリセット名を入力"), {
      target: { value: "マイレイアウト" },
    });
    expect(
      screen.getByRole("button", { name: "現在のレイアウトを保存" }),
    ).not.toBeDisabled();
  });

  it("保存ボタンクリックでonSaveが呼ばれる", () => {
    const onSave = vi.fn();
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={onSave}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("プリセット名を入力"), {
      target: { value: "マイレイアウト" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "現在のレイアウトを保存" }),
    );
    expect(onSave).toHaveBeenCalledWith("マイレイアウト");
  });

  it("プリセット一覧が表示される", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={mockPresets}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("ホームレイアウト")).toBeInTheDocument();
    expect(screen.getByText("通知レイアウト")).toBeInTheDocument();
  });

  it("削除ボタンクリックでonDeleteが呼ばれる", () => {
    const onDelete = vi.fn();
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={mockPresets}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={onDelete}
      />,
    );
    const deleteButtons = screen.getAllByRole("button", { name: "削除" });
    fireEvent.click(deleteButtons[0]);
    expect(onDelete).toHaveBeenCalledWith("preset-1");
  });

  it("プリセットがない場合はメッセージが表示される", () => {
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={[]}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(
      screen.getByText("保存済みプリセットはありません"),
    ).toBeInTheDocument();
  });
});

describe("PresetsTab デザイン原則（アクセシビリティ）", () => {
  const renderTab = (
    props: Partial<React.ComponentProps<typeof PresetsTab>> = {},
  ) =>
    render(
      <PresetsTab
        accounts={[]}
        columns={[]}
        presets={mockPresets}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
        {...props}
      />,
    );

  it("すべての入力欄とボタンにアクセシブルネームがある", () => {
    const { container } = renderTab();
    expectAccessibleControls(container);
  });

  it("プリセット名の入力欄に名前が付く", () => {
    renderTab();
    expect(
      screen.getByRole("textbox", { name: "プリセット名を入力" }),
    ).toBeInTheDocument();
  });

  it("名前が空白だけのとき保存ボタンは無効でクリックしても onSave が呼ばれない", () => {
    const onSave = vi.fn();
    renderTab({ onSave });
    fireEvent.change(
      screen.getByRole("textbox", { name: "プリセット名を入力" }),
      {
        target: { value: "   " },
      },
    );
    const save = screen.getByRole("button", { name: "現在のレイアウトを保存" });
    expect(save).toBeDisabled();

    fireEvent.click(save);

    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("PresetsTab の読み込みの確認", () => {
  const account: Account = {
    id: "acc-1",
    label: "アカウントA",
    dataDirectory: "/data/a",
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
  };
  const makeColumn = (id: string, patch: Partial<Column> = {}): Column => ({
    id,
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
    ...patch,
  });
  const orphan = (id: string) => makeColumn(id, { accountId: "removed" });

  const clickLoad = (columns: Column[], currentColumns: Column[] = []) => {
    const onLoad = vi.fn();
    render(
      <PresetsTab
        presets={[{ id: "preset-1", name: "仕事用", columns }]}
        columns={currentColumns}
        accounts={[account]}
        onSave={vi.fn()}
        onLoad={onLoad}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "読み込む" }));
    return onLoad;
  };

  it("確認で「読み込む」を押したときだけ読み込まれる", () => {
    const onLoad = clickLoad([makeColumn("c1")]);
    expect(onLoad).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("「仕事用」を読み込みますか？");
    expect(dialog).not.toHaveTextContent("読み込まれません");

    fireEvent.click(within(dialog).getByRole("button", { name: "読み込む" }));

    expect(onLoad).toHaveBeenCalledExactlyOnceWith("preset-1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("確認で「キャンセル」を押すと読み込まれない", () => {
    const onLoad = clickLoad([makeColumn("c1")]);
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(onLoad).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("削除済みアカウントのカラムがあると、読み込まれない件数が確認に出る", () => {
    clickLoad([
      makeColumn("c1"),
      orphan("c2"),
      orphan("c3"),
      makeColumn("e1", { pageType: "external", accountId: "e1" }),
    ]);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "削除済みのアカウントのカラム2件は読み込まれません。",
    );
  });

  it("読み込みで外れてデータも消える外部サイトのカラムがあると、その件数が確認に出る", () => {
    const external = (id: string) =>
      makeColumn(id, { pageType: "external", accountId: id });
    clickLoad(
      [makeColumn("c1"), external("kept")],
      [external("kept"), external("lost"), makeColumn("c2")],
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "どのプリセットにも無い外部サイトのカラム1件は、ログイン情報などのデータも削除されます。",
    );
  });

  it("読み込めるカラムが無いと、読み込めないことだけが表示される", () => {
    const onLoad = clickLoad([orphan("c1")]);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "「仕事用」には読み込めるカラムがありません",
    );
    expect(
      within(dialog).queryByRole("button", { name: "読み込む" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "OK" }));

    expect(onLoad).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
