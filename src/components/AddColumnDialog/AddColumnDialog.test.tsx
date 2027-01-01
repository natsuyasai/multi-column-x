import { act, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type React from "react";
import { describe, it, expect, vi } from "vitest";
import i18n from "@/i18n";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import type { Account, Column, GlobalSettings } from "../../types";
import { DEFAULT_COLUMN_SETTINGS } from "../../types";
import { AddColumnDialog } from "./AddColumnDialog";

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    label: "アカウントA",
    dataDirectory: "/data/a",
    color: "#1d9bf0",
    createdAt: "2026-05-02T00:00:00Z",
  },
];

const mockGlobalSettings: GlobalSettings = {
  theme: "dark",
  customCSS: "",
  windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
  defaultAutoReloadEnabled: true,
  defaultAutoReloadInterval: 60,
  defaultShowCountdown: true,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: true,
  defaultShowCustomMenu: false,
  defaultScrollPosRestoreEnabled: true,
  defaultColumnCustomCSS: "",
  popupEscCloseEnabled: true,
  composeKeepOpen: true,
  videoAutoPlayStopEnabled: false,
  imagePopupEnabled: true,
  videoPopupEnabled: true,
  mediaPreviewEnabled: false,
  mediaPreviewMaxSize: "large",
  mediaPreviewWhileInactive: false,
  mediaPreviewSound: true,
  popupWindowBoundsMode: "fixed",
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  hideAdEnabled: false,
  hideGrokButtonEnabled: false,
  apiRateLimitMonitorEnabled: true,
  autoReloadTiming: "jitter",
  autoReloadSkipWhenInactive: false,
  autoReloadSkipWhenMinimized: true,
  autoReloadSkipHiddenColumns: false,
  autoReloadAccountMaxStarts: 4,
  columnSuspendEnabled: false,
  columnScale: "default",
  uiScale: "auto",
  language: "auto",
  useXAppForCompose: false,
  mobileSwipeAreaEnabled: true,
  mobileSwipeAreaHeight: 28,
  mobileSwipeAreaOpacity: 50,
  mobileTwoColumnEnabled: true,
  mobileColumnCount: 2,
  presets: [],
  ngWords: [],
  repostHiddenUserIds: [],
  pendingDataDirectoryDeletions: [],
  hardwareVideoDecodeEnabled: true,
  h264DownloadPromptDismissed: false,
  linuxNativeWaylandEnabled: false,
};

describe("AddColumnDialog", () => {
  it("アカウント一覧が表示される", () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("アカウントA")).toBeInTheDocument();
  });

  it("homeを選択するとタブ名入力欄が表示される", () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // デフォルトはhomeなのでタブ名欄がすでに表示されているはず
    expect(
      screen.getByRole("textbox", { name: /タブ名（任意）/ }),
    ).toBeInTheDocument();
  });

  it("EscキーでonCancelが呼ばれる", () => {
    const onCancel = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("ネイティブの閉じる要求(cancel)でもonCancelが呼ばれ、ダイアログは自動で閉じられない", () => {
    const onCancel = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={onCancel}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const notPrevented = fireEvent(
      dialog,
      new Event("cancel", { cancelable: true }),
    );
    expect(onCancel).toHaveBeenCalledOnce();
    expect(notPrevented).toBe(false);
    expect(dialog).toHaveAttribute("open");
  });

  it("ダイアログを開くと先頭の選択欄(アカウント)にフォーカスが当たる", () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("アカウント")).toHaveFocus();
  });

  it("投稿を選んで追加するとpageTypeがcomposeのカラムが作られる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "投稿",
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({ pageType: "compose" }),
    );
  });

  it("検索を選んで追加すると最新タブ指定つきの検索カラムが作られる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "検索",
    );
    await userEvent.type(screen.getByLabelText("検索クエリ"), "rust");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({
        pageType: "search",
        searchQuery: "rust",
        searchLiveTab: true,
      }),
    );
  });

  it("検索以外を選んで追加すると最新タブ指定は付かない", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const added = onAdd.mock.calls[0][0] as Column;
    expect(added.pageType).toBe("home");
    expect(added.searchLiveTab).toBeUndefined();
  });

  it("グローバル設定のdefaultHideHeaderEnabledとdefaultHideTweetInputEnabledがそれぞれ独立して新規カラムの設定にコピーされる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={{
          ...mockGlobalSettings,
          defaultHideHeaderEnabled: true,
          defaultHideTweetInputEnabled: false,
        }}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({
        settings: expect.objectContaining({
          hideHeaderEnabled: true,
          hideTweetInputEnabled: false,
        }) as Column["settings"],
      }),
    );
  });

  it("キャンセルボタンでonCancelが呼ばれる", () => {
    const onCancel = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByText("キャンセル"));
    expect(onCancel).toHaveBeenCalled();
  });

  it("外部urlを選択するとアカウント選択欄が非表示になる", async () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("アカウント")).toBeInTheDocument();
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    expect(screen.queryByLabelText("アカウント")).not.toBeInTheDocument();
  });

  it("外部urlを選択するとurl入力欄が表示される", async () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    expect(screen.getByLabelText("URL")).toBeInTheDocument();
  });

  it("外部urlで追加するとaccountIdがcolumn自身のidと一致する", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalled();
    const column = onAdd.mock.calls[0][0] as Column;
    expect(column.accountId).toBe(column.id);
  });

  it("外部urlで追加するとcustomcss以外の設定項目が無効値になる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({
        settings: {
          ...DEFAULT_COLUMN_SETTINGS,
          customCSS: mockGlobalSettings.defaultColumnCustomCSS,
        },
      }),
    );
  });

  it("外部urlで追加するとcustomurlが設定される", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    await userEvent.type(screen.getByLabelText("URL"), "https://example.com/");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({
        customUrl: "https://example.com/",
      }),
    );
  });

  describe("アカウントが0件のとき", () => {
    function renderWithoutAccounts(onAdd = vi.fn()) {
      render(
        <AddColumnDialog
          accounts={[]}
          globalSettings={mockGlobalSettings}
          existingColumns={[]}
          onAdd={onAdd}
          onCancel={vi.fn()}
        />,
      );
      return onAdd;
    }

    it("外部URLが選ばれた状態で開き、URL欄にフォーカスが当たる", () => {
      renderWithoutAccounts();
      expect(screen.getByLabelText("ページタイプ")).toHaveDisplayValue(
        "外部URL（アカウント非依存）",
      );
      expect(screen.getByLabelText("URL")).toHaveFocus();
    });

    it("アカウントが要る種類は選べず、理由が選択欄の説明になる", () => {
      renderWithoutAccounts();
      const enabled = screen
        .getAllByRole("option")
        .filter((option) => !(option as HTMLOptionElement).disabled);
      expect(enabled.map((option) => option.textContent)).toEqual([
        "外部URL（アカウント非依存）",
      ]);
      expect(screen.getByLabelText("ページタイプ")).toHaveAccessibleDescription(
        "ほかの種類は、アカウントを追加すると選べます。",
      );
    });

    it("開いている間にアカウントが登録されたら、そのアカウントのカラムを追加できる", async () => {
      const onAdd = vi.fn();
      const dialog = (accounts: Account[]) => (
        <AddColumnDialog
          accounts={accounts}
          globalSettings={mockGlobalSettings}
          existingColumns={[]}
          onAdd={onAdd}
          onCancel={vi.fn()}
        />
      );
      const { rerender } = render(dialog([]));
      rerender(dialog(mockAccounts));
      await userEvent.selectOptions(
        screen.getByLabelText("ページタイプ"),
        "ホーム",
      );
      expect(screen.getByLabelText("アカウント")).toHaveValue(
        mockAccounts[0].id,
      );
      await userEvent.click(screen.getByRole("button", { name: "追加" }));
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          pageType: "home",
          accountId: mockAccounts[0].id,
        }),
      );
    });

    it("URLを入力して追加すると、アカウントに紐付かないカラムになる", async () => {
      const onAdd = renderWithoutAccounts();
      await userEvent.type(
        screen.getByLabelText("URL"),
        "https://example.com/",
      );
      await userEvent.click(screen.getByRole("button", { name: "追加" }));
      const column = onAdd.mock.calls[0][0] as Column;
      expect(column).toMatchObject({
        pageType: "external",
        customUrl: "https://example.com/",
      });
      expect(column.accountId).toBe(column.id);
    });
  });

  it("アカウントがあれば、すべての種類を選べて理由は出ない", () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    screen
      .getAllByRole("option")
      .forEach((option) => expect(option).toBeEnabled());
    expect(
      screen.getByLabelText("ページタイプ"),
    ).not.toHaveAccessibleDescription();
  });

  it("表示名を入力して追加するとonAddに渡るcolumn.labelがその値になる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    const labelInput = screen.getByRole("textbox", { name: /表示名（任意）/ });
    await userEvent.type(labelInput, "仕事用");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({ label: "仕事用" }),
    );
  });

  it("表示名を入力しない場合column.labelはundefinedになる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({ label: undefined }),
    );
  });

  it("空白のみの表示名はcolumn.labelがundefinedになる", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    const labelInput = screen.getByRole("textbox", { name: /表示名（任意）/ });
    await userEvent.type(labelInput, "   ");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({ label: undefined }),
    );
  });

  it("前後の空白は除去される", async () => {
    const onAdd = vi.fn();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    const labelInput = screen.getByRole("textbox", { name: /表示名（任意）/ });
    await userEvent.type(labelInput, "  仕事用  ");
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining<Partial<Column>>({ label: "仕事用" }),
    );
  });

  it("ページタイプが外部URLのときも表示名欄が表示される", async () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "外部URL（アカウント非依存）",
    );
    expect(
      screen.getByRole("textbox", { name: /表示名（任意）/ }),
    ).toBeInTheDocument();
  });

  it("ページタイプが投稿（compose）のときも表示名欄が表示される", async () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByLabelText("ページタイプ"),
      "投稿",
    );
    expect(
      screen.getByRole("textbox", { name: /表示名（任意）/ }),
    ).toBeInTheDocument();
  });

  it("表示名欄にmaxLengthが30で設定されている", () => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const labelInput = screen.getByRole("textbox", { name: /表示名（任意）/ });
    expect(labelInput).toHaveAttribute("maxLength", "30");
  });

  describe("追加されるカラムの内容", () => {
    const renderWith = (
      props: Partial<React.ComponentProps<typeof AddColumnDialog>> = {},
    ) => {
      const onAdd = vi.fn();
      render(
        <AddColumnDialog
          accounts={mockAccounts}
          globalSettings={mockGlobalSettings}
          existingColumns={[]}
          onAdd={onAdd}
          onCancel={vi.fn()}
          {...props}
        />,
      );
      return onAdd;
    };
    const submit = () =>
      userEvent.click(screen.getByRole("button", { name: "追加" }));
    const added = (onAdd: ReturnType<typeof vi.fn>) =>
      onAdd.mock.calls[0][0] as Column;

    it("既存カラムが無いときは1列目の1行目に配置される", async () => {
      const onAdd = renderWith();
      await submit();
      expect(added(onAdd)).toEqual(
        expect.objectContaining<Partial<Column>>({
          gridRow: 1,
          gridCol: 1,
          width: 350,
          order: 9999,
          heightMode: "auto",
          accountId: "acc-1",
        }),
      );
    });

    it("既存カラムの最大の列番号の次の列に配置され0以下の列番号は無視される", async () => {
      const existingColumns = [
        { gridCol: 3 },
        { gridCol: 0 },
        { gridCol: 2 },
      ] as Column[];
      const onAdd = renderWith({ existingColumns });
      await submit();
      expect(added(onAdd).gridCol).toBe(4);
    });

    it("既存カラムの列番号がすべて0以下なら1列目に配置される", async () => {
      const onAdd = renderWith({
        existingColumns: [{ gridCol: 0 }] as Column[],
      });
      await submit();
      expect(added(onAdd).gridCol).toBe(1);
    });

    it("ホームでタブ名を入力するとhomeTabNameが設定される", async () => {
      const onAdd = renderWith();
      await userEvent.type(
        screen.getByRole("textbox", { name: "タブ名（任意）" }),
        "フォロー中",
      );
      await submit();
      expect(added(onAdd).homeTabName).toBe("フォロー中");
    });

    it("ホームでタブ名が空のときhomeTabNameはundefinedになる", async () => {
      const onAdd = renderWith();
      await submit();
      expect(added(onAdd).homeTabName).toBeUndefined();
    });

    it("リストを選んでリストIDを入力するとlistIdだけが設定される", async () => {
      const onAdd = renderWith();
      await userEvent.selectOptions(
        screen.getByLabelText("ページタイプ"),
        "リスト",
      );
      await userEvent.type(screen.getByLabelText("リストID"), "12345");
      await submit();
      expect(added(onAdd)).toEqual(
        expect.objectContaining<Partial<Column>>({
          pageType: "list",
          listId: "12345",
          searchQuery: undefined,
          customUrl: undefined,
          homeTabName: undefined,
        }),
      );
    });

    it("カスタムURLを選んでURLを入力するとcustomUrlが設定され外部向けの注意書きは出ない", async () => {
      const onAdd = renderWith();
      await userEvent.selectOptions(
        screen.getByLabelText("ページタイプ"),
        "カスタムURL",
      );
      expect(
        screen.queryByText(/アカウントに依存しない専用セッション/),
      ).not.toBeInTheDocument();
      await userEvent.type(screen.getByLabelText("URL"), "https://x.com/a");
      await submit();
      expect(added(onAdd)).toEqual(
        expect.objectContaining<Partial<Column>>({
          pageType: "custom",
          customUrl: "https://x.com/a",
          accountId: "acc-1",
        }),
      );
    });

    it("外部URL以外ではグローバル設定の既定値が新規カラムの設定にコピーされる", async () => {
      const onAdd = renderWith({
        globalSettings: {
          ...mockGlobalSettings,
          defaultAutoReloadEnabled: false,
          defaultAutoReloadInterval: 120,
          defaultShowCountdown: false,
          defaultShowCustomMenu: true,
          defaultScrollPosRestoreEnabled: false,
          defaultColumnCustomCSS: "a{}",
          smallImageEnabled: true,
          smallImageWidth: "30%",
          blurImageEnabled: true,
          blurImageAmount: "5px",
        },
      });
      await submit();
      expect(added(onAdd).settings).toEqual({
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: false,
        autoReloadInterval: 120,
        showCountdown: false,
        hideHeaderEnabled: true,
        hideTweetInputEnabled: true,
        showCustomMenu: true,
        scrollPosRestoreEnabled: false,
        customCSS: "a{}",
        smallImageEnabled: true,
        smallImageWidth: "30%",
        blurImageEnabled: true,
        blurImageAmount: "5px",
      });
    });
  });

  describe("ダイアログのアクセシビリティ", () => {
    const renderDialog = (
      props: Partial<React.ComponentProps<typeof AddColumnDialog>> = {},
    ) =>
      render(
        <AddColumnDialog
          accounts={mockAccounts}
          globalSettings={mockGlobalSettings}
          existingColumns={[]}
          onAdd={vi.fn()}
          onCancel={vi.fn()}
          {...props}
        />,
      );

    it("見出しがダイアログの名前になり aria-modal が付く", () => {
      renderDialog();
      expect(
        screen.getByRole("dialog", { name: "カラムを追加" }),
      ).toHaveAttribute("aria-modal", "true");
    });

    it("ページタイプごとにすべての入力欄とボタンにアクセシブルネームがある", async () => {
      const user = userEvent.setup();
      const { container } = renderDialog();
      for (const type of ["home", "search", "list", "custom", "external"]) {
        await user.selectOptions(screen.getByLabelText("ページタイプ"), type);
        expectAccessibleControls(container);
      }
    });

    it("ページタイプ選択は選択中の項目を支援技術へ伝えるコンボボックスである", async () => {
      const user = userEvent.setup();
      renderDialog();
      const select = screen.getByRole("combobox", { name: "ページタイプ" });
      await user.selectOptions(select, "search");
      expect(
        screen.getByRole("option", { name: "検索", selected: true }),
      ).toBeInTheDocument();
    });

    it("閉じたあと開く前にフォーカスしていた要素へフォーカスが戻る", () => {
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      opener.focus();

      const { unmount } = renderDialog();
      screen.getByRole("button", { name: "キャンセル" }).focus();
      unmount();

      expect(opener).toHaveFocus();
      opener.remove();
    });
  });
});

describe("AddColumnDialog の表示言語", () => {
  const englishAccounts: Account[] = [
    { ...mockAccounts[0], label: "Account A" },
  ];
  const renderDialog = () =>
    render(
      <AddColumnDialog
        accounts={englishAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

  it("表示言語が英語のときカラム追加ダイアログに日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const { container } = renderDialog();
    expectNoJapanese(container);
    expect(screen.getByText("Add column")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Tab name (optional)" }),
    ).toBeInTheDocument();

    for (const pageType of [
      "notifications",
      "search",
      "list",
      "custom",
      "external",
      "compose",
      "home",
    ]) {
      await user.selectOptions(screen.getByLabelText("Page type"), pageType);
      expectNoJapanese(container);
    }
    await user.selectOptions(screen.getByLabelText("Page type"), "external");
    expect(
      screen.getByText(/Opens in a dedicated session/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("ダイアログを開いたまま表示言語を切り替えると開いている画面の文言も切り替わる", async () => {
    renderDialog();
    expect(screen.getByText("カラムを追加")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "追加" })).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });

    expect(screen.getByText("Add column")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(screen.queryByText("カラムを追加")).not.toBeInTheDocument();
  });
});

describe("AddColumnDialog の URL の検証", () => {
  const renderWithUrl = async (pageType: string, url: string) => {
    const onAdd = vi.fn<(column: Column) => void>();
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={onAdd}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "ページタイプ" }),
      pageType,
    );
    fireEvent.change(screen.getByLabelText("URL"), { target: { value: url } });
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    return onAdd;
  };

  it.each(["custom", "external"])(
    "%s でスキームの無い URL を入れると https を補って追加される",
    async (pageType) => {
      const onAdd = await renderWithUrl(pageType, "example.com");
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({ customUrl: "https://example.com" }),
      );
    },
  );

  it.each(["custom", "external"])(
    "%s で使えない URL を入れると追加されずエラーが表示される",
    async (pageType) => {
      const onAdd = await renderWithUrl(pageType, "javascript:alert(1)");
      expect(onAdd).not.toHaveBeenCalled();
      const input = screen.getByLabelText("URL");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "http または https の URL",
      );
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveAccessibleDescription(/http または https の URL/);
    },
  );

  it("エラーの後に入力を変えるとエラーが消える", async () => {
    await renderWithUrl("external", "tauri");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "tauri.app" },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("URL のエラーがあってもほかのページタイプに変えれば追加できる", async () => {
    const onAdd = await renderWithUrl("external", "tauri");
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "ページタイプ" }),
      "home",
    );
    await userEvent.click(screen.getByRole("button", { name: "追加" }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it.each([
    ["home", "タブ名（任意）"],
    ["search", "検索クエリ"],
    ["list", "リストID"],
  ])("%s の入力欄は500文字を超えて入力できない", async (pageType, label) => {
    render(
      <AddColumnDialog
        accounts={mockAccounts}
        globalSettings={mockGlobalSettings}
        existingColumns={[]}
        onAdd={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "ページタイプ" }),
      pageType,
    );
    expect(screen.getByRole("textbox", { name: label })).toHaveAttribute(
      "maxlength",
      "500",
    );
  });
});
