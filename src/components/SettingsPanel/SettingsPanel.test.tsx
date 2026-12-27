import { act, render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { useAppStore } from "@/store/useAppStore";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import type { Column } from "../../types";
import { DEFAULT_GLOBAL_SETTINGS } from "../../types";
import { SettingsPanel } from "./SettingsPanel";

const baseSettings = {
  autoReloadEnabled: false,
  autoReloadInterval: 600,
  showCountdown: true,
  hideHeaderEnabled: false,
  hideTweetInputEnabled: false,
  showCustomMenu: false,
  scrollPosRestoreEnabled: false,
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

const mockColumn: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: baseSettings,
};

const defaultProps = {
  column: mockColumn,
  onApply: vi.fn(),
  onClose: vi.fn(),
  isMobile: false,
};

const openTab = (name: string) =>
  fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));

const renderOnTab = (tab: string) => (ui: ReactElement) => {
  const result = render(ui);
  openTab(tab);
  return result;
};
const renderFilter = renderOnTab("フィルタ");
const renderView = renderOnTab("表示");

describe("SettingsPanel", () => {
  it("EscキーでonCloseが呼ばれる", () => {
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ネイティブの閉じる要求(cancel)でもonCloseが呼ばれ、ダイアログは自動で閉じられない", () => {
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "カラム設定" });

    const notPrevented = fireEvent(
      dialog,
      new Event("cancel", { cancelable: true }),
    );

    expect(onClose).toHaveBeenCalledOnce();
    expect(notPrevented).toBe(false);
    expect(dialog).toHaveAttribute("open");
  });

  it("開くと選択中のタブにフォーカスが当たる", () => {
    render(<SettingsPanel {...defaultProps} />);
    const selected = screen.getByRole("tab", { selected: true });
    expect(selected).toHaveFocus();
    expect(selected).toHaveAttribute("tabindex", "0");
  });

  it("再読み込みボタンが表示される", () => {
    render(<SettingsPanel {...defaultProps} onReload={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: "再読み込み" }),
    ).toBeInTheDocument();
  });

  it("再読み込みボタンをクリックするとonReloadが列IDで呼ばれる", async () => {
    const onReload = vi.fn();
    render(<SettingsPanel {...defaultProps} onReload={onReload} />);
    await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(onReload).toHaveBeenCalledWith("col-1");
  });

  it("再読み込みボタンをクリックするとパネルが閉じてからリロードされる", async () => {
    const onClose = vi.fn();
    const onReload = vi.fn();
    render(
      <SettingsPanel {...defaultProps} onClose={onClose} onReload={onReload} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(onClose).toHaveBeenCalled();
    expect(onReload).toHaveBeenCalledWith("col-1");
  });
});

describe("SettingsPanel NGワード", () => {
  it("NGワードセクションが表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("NGワード")).toBeInTheDocument();
  });

  it("NGワード入力エリアが表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByPlaceholderText(
        "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
      ),
    ).toBeInTheDocument();
  });

  it("既存のngWordsが入力エリアに表示される", () => {
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, ngWords: ["スパム", "宣伝"] },
    };
    renderFilter(<SettingsPanel {...defaultProps} column={col} />);
    const textarea = screen.getByPlaceholderText(
      "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe("スパム\n宣伝");
  });

  it("適用するとngWordsが配列として渡される", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = screen.getByPlaceholderText(
      "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
    );
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "spam{Enter}bot");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ ngWords: ["spam", "bot"] }),
      350,
      undefined,
    );
  });

  it("空行は無視してngWordsに含めない", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = screen.getByPlaceholderText(
      "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
    );
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "spam{Enter}{Enter}bot");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ ngWords: ["spam", "bot"] }),
      350,
      undefined,
    );
  });

  it("NGワードの書き方ヘルプポップオーバーが表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("button", { name: "NGワードの書き方" }),
    ).toBeInTheDocument();
  });

  it("ヘルプのポップオーバーを開いているときにEscを押すとポップオーバーだけが閉じ、カラム設定は開いたままになる", () => {
    const onClose = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onClose={onClose} />);
    const trigger = screen.getByRole("button", { name: "NGワードの書き方" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "NGワードの書き方" }),
    ).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

    expect(
      screen.queryByRole("dialog", { name: "NGワードの書き方" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "カラム設定" })).toHaveAttribute(
      "open",
    );
  });

  it("不正な正規表現を入力して適用すると、エラーメッセージが表示されonApplyが呼ばれない", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = screen.getByPlaceholderText(
      "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
    );
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "/[[/");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(screen.getByText("正規表現が不正です: /[/")).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("有効なNGワード（通常文字列・正規表現）を入力して適用すると、エラーは表示されずonApplyが呼ばれる", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = screen.getByPlaceholderText(
      "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
    );
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "spam{Enter}/foo|bar/i");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(screen.queryByText(/正規表現が不正です/)).not.toBeInTheDocument();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ ngWords: ["spam", "/foo|bar/i"] }),
      350,
      undefined,
    );
  });
});

describe("SettingsPanel リポストを非表示にするユーザー", () => {
  const getTextarea = () =>
    screen.getByRole("textbox", { name: "リポストを非表示にするユーザー" });

  it("既存のrepostHiddenUserIdsが入力エリアに復元表示される", () => {
    const col = {
      ...mockColumn,
      settings: {
        ...baseSettings,
        repostHiddenUserIds: ["HAJIME_2001", "abc"],
      },
    };
    renderFilter(<SettingsPanel {...defaultProps} column={col} />);
    expect((getTextarea() as HTMLTextAreaElement).value).toBe(
      "HAJIME_2001\nabc",
    );
  });

  it("旧プリセット由来でrepostHiddenUserIdsが未定義でも空の入力エリアが表示される", () => {
    const legacySettings: Record<string, unknown> = { ...baseSettings };
    delete legacySettings.repostHiddenUserIds;
    const col = {
      ...mockColumn,
      settings: legacySettings as unknown as Column["settings"],
    };
    renderFilter(<SettingsPanel {...defaultProps} column={col} />);
    expect((getTextarea() as HTMLTextAreaElement).value).toBe("");
  });

  it("説明文が表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByText(
        "1行に1ユーザーID（@以降）。指定ユーザーがリポストした投稿を非表示にします",
      ),
    ).toBeInTheDocument();
  });

  it("入力は1行1IDで、空行・前後空白・先頭の@・重複は無視して正規化された一覧がonApplyに渡される", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = getTextarea();
    await userEvent.clear(textarea);
    await userEvent.type(
      textarea,
      "  @user_a  {Enter}{Enter}user_b{Enter}USER_A{Enter}@user_b",
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ repostHiddenUserIds: ["user_a", "user_b"] }),
      350,
      undefined,
    );
  });

  it("不正なID行があると保存できずエラーが表示される", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = getTextarea();
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "valid_id{Enter}bad-id!");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(
      screen.getByText(
        "`bad-id!` はXのユーザーIDとして正しくありません（英数字とアンダースコアの1〜15文字）",
      ),
    ).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("不正なID行を修正して再度適用するとエラーが消えてonApplyが呼ばれる", async () => {
    const onApply = vi.fn();
    renderFilter(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const textarea = getTextarea();
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "bad-id!");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "good_id");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(
      screen.queryByText(/ユーザーIDとして正しくありません/),
    ).not.toBeInTheDocument();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ repostHiddenUserIds: ["good_id"] }),
      350,
      undefined,
    );
  });

  it("外部URLカラムでは表示されない", () => {
    const col = { ...mockColumn, pageType: "external" as const };
    render(<SettingsPanel {...defaultProps} column={col} />);
    expect(
      screen.queryByRole("textbox", { name: "リポストを非表示にするユーザー" }),
    ).not.toBeInTheDocument();
  });
});

describe("SettingsPanel ホワイトリスト", () => {
  const whitelistPlaceholder =
    "1行に1ワードで入力（/正規表現/flags 形式も指定可、ホワイトリスト）";

  it("ホワイトリストセクションが表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("ホワイトリスト")).toBeInTheDocument();
  });

  it("チェックボックスが表示され初期状態はwhitelistEnabledの値を反映する(false)", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    ).not.toBeChecked();
  });

  it("チェックボックスが表示され初期状態はwhitelistEnabledの値を反映する(true)", () => {
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, whitelistEnabled: true },
    };
    renderFilter(<SettingsPanel {...defaultProps} column={col} />);
    expect(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    ).toBeChecked();
  });

  it("チェックボックスがOFFのときワード入力欄がdisabledになっている", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(screen.getByPlaceholderText(whitelistPlaceholder)).toBeDisabled();
  });

  it("チェックボックスをONにするとワード入力欄が編集可能になる", async () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    );
    expect(
      screen.getByPlaceholderText(whitelistPlaceholder),
    ).not.toBeDisabled();
  });

  it("既存のwhitelistWordsが入力エリアに改行区切りで表示される", () => {
    const col = {
      ...mockColumn,
      settings: {
        ...baseSettings,
        whitelistEnabled: true,
        whitelistWords: ["推し", "限定"],
      },
    };
    renderFilter(<SettingsPanel {...defaultProps} column={col} />);
    const textarea = screen.getByPlaceholderText(
      whitelistPlaceholder,
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe("推し\n限定");
  });

  it("適用するとwhitelistWordsが配列としてonApplyに渡される（空行は無視）", async () => {
    const onApply = vi.fn();
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, whitelistEnabled: true },
    };
    renderFilter(
      <SettingsPanel {...defaultProps} column={col} onApply={onApply} />,
    );
    const textarea = screen.getByPlaceholderText(whitelistPlaceholder);
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "推し{Enter}{Enter}限定");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ whitelistWords: ["推し", "限定"] }),
      350,
      undefined,
    );
  });

  it("不正な正規表現形式のワードを入力して適用すると、エラーメッセージが表示されonApplyが呼ばれない", async () => {
    const onApply = vi.fn();
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, whitelistEnabled: true },
    };
    renderFilter(
      <SettingsPanel {...defaultProps} column={col} onApply={onApply} />,
    );
    const textarea = screen.getByPlaceholderText(whitelistPlaceholder);
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "/[[/");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(screen.getByText("正規表現が不正です: /[/")).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("ホワイトリストの書き方ヘルプポップオーバーが表示される", () => {
    renderFilter(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("button", { name: "ホワイトリストの書き方" }),
    ).toBeInTheDocument();
  });
});

describe("SettingsPanel 表示設定", () => {
  it("ヘッダーを非表示にするチェックボックスが表示される", () => {
    renderView(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("checkbox", { name: "ヘッダーを非表示にする" }),
    ).toBeInTheDocument();
  });

  it("投稿欄を非表示にするチェックボックスが表示される", () => {
    renderView(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("checkbox", { name: "投稿欄を非表示にする" }),
    ).toBeInTheDocument();
  });

  it("hideHeaderEnabledがfalseの場合カスタムメニューボタンのチェックボックスは表示されない", () => {
    renderView(<SettingsPanel {...defaultProps} />);
    expect(
      screen.queryByRole("checkbox", {
        name: "カスタムメニューボタンを表示する",
      }),
    ).not.toBeInTheDocument();
  });

  it("hideHeaderEnabledがtrueの場合カスタムメニューボタンのチェックボックスが表示される", () => {
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, hideHeaderEnabled: true },
    };
    renderView(<SettingsPanel {...defaultProps} column={col} />);
    expect(
      screen.getByRole("checkbox", {
        name: "カスタムメニューボタンを表示する",
      }),
    ).toBeInTheDocument();
  });

  it("ヘッダーを非表示にするチェックボックスを操作すると設定に反映される", async () => {
    const onApply = vi.fn();
    renderView(<SettingsPanel {...defaultProps} onApply={onApply} />);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "ヘッダーを非表示にする" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        hideHeaderEnabled: true,
        hideTweetInputEnabled: false,
      }),
      350,
      undefined,
    );
  });

  it("投稿欄を非表示にするチェックボックスを操作すると設定に反映される", async () => {
    const onApply = vi.fn();
    renderView(<SettingsPanel {...defaultProps} onApply={onApply} />);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "投稿欄を非表示にする" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        hideHeaderEnabled: false,
        hideTweetInputEnabled: true,
      }),
      350,
      undefined,
    );
  });

  it("ヘッダーのみ非表示にした場合、投稿欄は非表示にならないこと", async () => {
    const onApply = vi.fn();
    renderView(<SettingsPanel {...defaultProps} onApply={onApply} />);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "ヘッダーを非表示にする" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    const appliedSettings = onApply.mock.calls[0][1];
    expect(appliedSettings.hideHeaderEnabled).toBe(true);
    expect(appliedSettings.hideTweetInputEnabled).toBe(false);
  });
});

describe("SettingsPanel pageTypeがexternalの場合", () => {
  const externalColumn: Column = {
    ...mockColumn,
    pageType: "external",
    customUrl: "https://example.com",
  };

  it("pageTypeがexternalの場合自動更新セクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("自動更新")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合表示セクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("表示")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合画像セクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("画像")).not.toBeInTheDocument();
  });

  it("画像ぼかし設定の説明は切替ボタンの操作を案内する", () => {
    renderView(<SettingsPanel {...defaultProps} />);

    expect(
      screen.getByText("各メディア左上のボタンでブラーを解除・再適用できます"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/長押し/)).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合画像ブラーセクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("画像ブラー")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合通知セクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("通知")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合ngワードセクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("NGワード")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合ホワイトリストセクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByText("ホワイトリスト")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合カスタムcssセクションは表示される", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.getByText("カスタム CSS")).toBeInTheDocument();
  });

  it("pageTypeがexternalの場合カラム幅セクションは表示される", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.getByText("カラム")).toBeInTheDocument();
  });

  it("pageTypeがexternal以外の場合すべてのセクションがいずれかのタブに表示される", () => {
    render(<SettingsPanel {...defaultProps} column={mockColumn} />);
    expect(screen.getByText("カラム")).toBeInTheDocument();
    expect(screen.getByText("自動更新")).toBeInTheDocument();
    expect(screen.getByText("通知")).toBeInTheDocument();
    openTab("表示");
    expect(screen.getByText("表示", { selector: "h3" })).toBeInTheDocument();
    expect(screen.getByText("画像")).toBeInTheDocument();
    expect(screen.getByText("画像ブラー")).toBeInTheDocument();
    openTab("フィルタ");
    expect(screen.getByText("NGワード")).toBeInTheDocument();
    expect(screen.getByText("ホワイトリスト")).toBeInTheDocument();
    openTab("カスタム CSS");
    expect(
      screen.getByText("カスタム CSS", { selector: "h3" }),
    ).toBeInTheDocument();
  });
});

describe("SettingsPanel 自動更新セクションの表示", () => {
  it("リスト詳細カラムの設定パネルに自動更新の設定が表示されない", () => {
    const listColumn: Column = { ...mockColumn, pageType: "list" };
    render(<SettingsPanel {...defaultProps} column={listColumn} />);
    expect(screen.queryByText("自動更新")).not.toBeInTheDocument();
    expect(screen.queryByText("自動更新を有効にする")).not.toBeInTheDocument();
  });

  it("ホームのカラムでは自動更新の設定が従来どおり表示される", () => {
    render(<SettingsPanel {...defaultProps} column={mockColumn} />);
    expect(screen.getByText("自動更新")).toBeInTheDocument();
    expect(screen.getByText("自動更新を有効にする")).toBeInTheDocument();
  });

  it.each<[string, Column["pageType"]]>([
    ["検索", "search"],
    ["通知", "notifications"],
  ])("%sのカラムでは自動更新の設定が従来どおり表示される", (_, pageType) => {
    const column: Column = { ...mockColumn, pageType };
    render(<SettingsPanel {...defaultProps} column={column} />);
    expect(screen.getByText("自動更新")).toBeInTheDocument();
  });
});

describe("SettingsPanel 更新周期欄の注意", () => {
  const targetColumn = (id: string, interval = 60): Column => ({
    ...mockColumn,
    id,
    settings: {
      ...baseSettings,
      autoReloadEnabled: true,
      autoReloadInterval: interval,
    },
  });
  const NOTICE = "実際の更新間隔が設定より長くなることがあります";

  const seedStore = (
    autoReloadTiming: "jitter" | "strict",
    columns: Column[],
  ) => {
    useAppStore.setState({
      columns,
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, autoReloadTiming },
    });
  };

  afterEach(() => {
    useAppStore.setState({
      columns: [],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    });
  });

  const fiveSameAccount = () =>
    ["c1", "c2", "c3", "c4", "c5"].map((id) => targetColumn(id));

  it("条件を満たすと更新周期欄に注意が表示される", () => {
    const columns = fiveSameAccount();
    seedStore("jitter", columns);
    render(<SettingsPanel {...defaultProps} column={columns[0]} />);
    expect(screen.getByRole("note").textContent).toContain(NOTICE);
  });

  it("周期を延ばして条件から外れると注意が消える", () => {
    const columns = fiveSameAccount();
    seedStore("jitter", columns);
    render(<SettingsPanel {...defaultProps} column={columns[0]} />);
    fireEvent.change(screen.getByLabelText(/更新間隔/), {
      target: { value: "300" },
    });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("設定した回数を増やすと同じアカウントの5つでは注意が表示されない", () => {
    const columns = fiveSameAccount();
    seedStore("jitter", columns);
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "jitter",
        autoReloadAccountMaxStarts: 5,
      },
    });
    render(<SettingsPanel {...defaultProps} column={columns[0]} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("厳密では注意が表示されない", () => {
    const columns = fiveSameAccount();
    seedStore("strict", columns);
    render(<SettingsPanel {...defaultProps} column={columns[0]} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("自動更新をオフにしたカラムは対象数に含めない", () => {
    const columns = [
      ...["c1", "c2", "c3", "c4"].map((id) => targetColumn(id)),
      {
        ...targetColumn("c5"),
        settings: { ...baseSettings, autoReloadEnabled: false },
      },
    ];
    seedStore("jitter", columns);
    render(<SettingsPanel {...defaultProps} column={columns[0]} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});

describe("SettingsPanel 新着デスクトップ通知", () => {
  it("新着通知トグルが表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(
      screen.getByRole("checkbox", { name: "新着をデスクトップ通知する" }),
    ).toBeInTheDocument();
  });

  it("既存のdesktopNotifyEnabledがトグルの初期状態に反映される", () => {
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, desktopNotifyEnabled: true },
    };
    render(<SettingsPanel {...defaultProps} column={col} />);
    expect(
      screen.getByRole("checkbox", { name: "新着をデスクトップ通知する" }),
    ).toBeChecked();
  });

  it("新着通知トグルが設定に反映される", async () => {
    const onApply = vi.fn();
    render(<SettingsPanel {...defaultProps} onApply={onApply} />);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "新着をデスクトップ通知する" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ desktopNotifyEnabled: true }),
      350,
      undefined,
    );
  });

  it("モバイル（isMobile: true）では通知セクションが表示されない", () => {
    render(<SettingsPanel {...defaultProps} isMobile={true} />);
    expect(
      screen.queryByRole("checkbox", { name: "新着をデスクトップ通知する" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "通知" }),
    ).not.toBeInTheDocument();
  });
});

describe("SettingsPanel 表示名", () => {
  it("既存のlabelが表示名欄の初期値に入る", () => {
    const col = {
      ...mockColumn,
      label: "仕事用",
    };
    render(<SettingsPanel {...defaultProps} column={col} />);
    const input = screen.getByRole("textbox", {
      name: "表示名",
    }) as HTMLInputElement;
    expect(input.value).toBe("仕事用");
  });

  it("labelが未設定のとき表示名欄は空", () => {
    render(<SettingsPanel {...defaultProps} />);
    const input = screen.getByRole("textbox", {
      name: "表示名",
    }) as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("表示名を変更して適用するとonApplyの第4引数が新しい表示名になる", async () => {
    const onApply = vi.fn();
    render(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const input = screen.getByRole("textbox", { name: "表示名" });
    await userEvent.clear(input);
    await userEvent.type(input, "新しい表示名");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.anything(),
      350,
      "新しい表示名",
    );
  });

  it("表示名を空にして適用すると第4引数がundefinedになる", async () => {
    const onApply = vi.fn();
    const col = {
      ...mockColumn,
      label: "旧表示名",
    };
    render(<SettingsPanel {...defaultProps} column={col} onApply={onApply} />);
    const input = screen.getByRole("textbox", { name: "表示名" });
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.anything(),
      350,
      undefined,
    );
  });

  it("前後空白のみの表示名は第4引数がundefinedになる", async () => {
    const onApply = vi.fn();
    render(<SettingsPanel {...defaultProps} onApply={onApply} />);
    const input = screen.getByRole("textbox", { name: "表示名" });
    await userEvent.type(input, "   ");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.anything(),
      350,
      undefined,
    );
  });

  it("モバイル（isMobile: true）でも表示名欄が表示され、幅（px）欄は表示されない", () => {
    render(<SettingsPanel {...defaultProps} isMobile={true} />);
    expect(screen.getByRole("textbox", { name: "表示名" })).toBeInTheDocument();
    expect(screen.queryByLabelText("幅（px）")).not.toBeInTheDocument();
  });

  it("デスクトップでは表示名欄と幅（px）欄の両方が表示される", () => {
    render(<SettingsPanel {...defaultProps} isMobile={false} />);
    expect(screen.getByRole("textbox", { name: "表示名" })).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: "幅（px）" }),
    ).toBeInTheDocument();
  });

  it("表示名欄のmaxLengthが30", () => {
    render(<SettingsPanel {...defaultProps} />);
    const input = screen.getByRole("textbox", {
      name: "表示名",
    }) as HTMLInputElement;
    expect(input.maxLength).toBe(30);
  });

  it("externalカラムでも表示名欄が表示される", () => {
    const externalColumn: Column = {
      ...mockColumn,
      pageType: "external",
      customUrl: "https://example.com",
    };
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.getByRole("textbox", { name: "表示名" })).toBeInTheDocument();
  });
});

describe("SettingsPanel 前回の境目へ戻るボタン設定", () => {
  it("ホームカラムの設定パネルに戻るボタンの設定項目が表示される", () => {
    renderView(<SettingsPanel {...defaultProps} column={mockColumn} />);
    expect(
      screen.getByRole("checkbox", {
        name: "更新後に前回の続きへ戻るボタンを表示する",
      }),
    ).toBeInTheDocument();
  });

  it.each<[string, Column["pageType"]]>([
    ["通知", "notifications"],
    ["検索", "search"],
    ["リスト", "list"],
    ["カスタム", "custom"],
  ])(
    "%sカラムの設定パネルには戻るボタンの設定項目が表示されない",
    (_, pageType) => {
      const column: Column = { ...mockColumn, pageType };
      renderView(<SettingsPanel {...defaultProps} column={column} />);
      expect(
        screen.queryByRole("checkbox", {
          name: "更新後に前回の続きへ戻るボタンを表示する",
        }),
      ).not.toBeInTheDocument();
    },
  );

  it("チェックして適用するとonApplyにreturnToLastReadEnabled: trueが渡る", async () => {
    const onApply = vi.fn();
    renderView(
      <SettingsPanel {...defaultProps} column={mockColumn} onApply={onApply} />,
    );
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "更新後に前回の続きへ戻るボタンを表示する",
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ returnToLastReadEnabled: true }),
      350,
      undefined,
    );
  });
});

describe("SettingsPanel onChangeキー対応の特性テスト", () => {
  /** 項目ごとの所属タブ（基本のものだけ列挙し、残りは表示タブ） */
  const tabOfLabel = (label: string) =>
    [
      "自動更新を有効にする",
      "カウントダウンを表示する",
      "更新間隔（秒）",
    ].includes(label)
      ? "基本"
      : "表示";

  it.each<[string, keyof typeof baseSettings, Partial<typeof baseSettings>]>([
    ["自動更新を有効にする", "autoReloadEnabled", {}],
    ["カウントダウンを表示する", "showCountdown", { autoReloadEnabled: true }],
    [
      "カスタムメニューボタンを表示する",
      "showCustomMenu",
      { hideHeaderEnabled: true },
    ],
    [
      "写真閲覧後のスクロール位置を復元する",
      "scrollPosRestoreEnabled",
      { smallImageEnabled: true },
    ],
    ["更新後に前回の続きへ戻るボタンを表示する", "returnToLastReadEnabled", {}],
    ["画像を縮小表示する", "smallImageEnabled", {}],
    ["画像をぼかして表示する", "blurImageEnabled", {}],
  ])(
    "%sのチェックボックスを操作すると%sが反転してonApplyに渡される",
    async (label, key, overrides) => {
      const onApply = vi.fn();
      const col = {
        ...mockColumn,
        settings: { ...baseSettings, ...overrides },
      };
      render(
        <SettingsPanel {...defaultProps} column={col} onApply={onApply} />,
      );
      openTab(tabOfLabel(label));
      const checkbox = screen.getByRole("checkbox", {
        name: label,
      }) as HTMLInputElement;
      const before = checkbox.checked;
      await userEvent.click(checkbox);
      await userEvent.click(screen.getByRole("button", { name: "適用" }));
      expect(onApply).toHaveBeenCalledWith(
        "col-1",
        expect.objectContaining({ [key]: !before }),
        350,
        undefined,
      );
    },
  );

  it.each<
    [
      string,
      keyof typeof baseSettings,
      Partial<typeof baseSettings>,
      string,
      string | number,
    ]
  >([
    [
      "更新間隔（秒）",
      "autoReloadInterval",
      { autoReloadEnabled: true },
      "120",
      120,
    ],
    [
      "幅（例: 50%, 200px）",
      "smallImageWidth",
      { smallImageEnabled: true },
      "80%",
      "80%",
    ],
    [
      "ブラー量（例: 10px）",
      "blurImageAmount",
      { blurImageEnabled: true },
      "5px",
      "5px",
    ],
  ])(
    "%sの入力欄を編集すると%sがonApplyに渡される",
    async (label, key, overrides, inputValue, expected) => {
      const onApply = vi.fn();
      const col = {
        ...mockColumn,
        settings: { ...baseSettings, ...overrides },
      };
      render(
        <SettingsPanel {...defaultProps} column={col} onApply={onApply} />,
      );
      openTab(tabOfLabel(label));
      const field = screen.getByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, inputValue);
      await userEvent.click(screen.getByRole("button", { name: "適用" }));
      expect(onApply).toHaveBeenCalledWith(
        "col-1",
        expect.objectContaining({ [key]: expected }),
        350,
        undefined,
      );
    },
  );

  it("カスタムCSS入力欄を編集するとcustomCSSがonApplyに渡される", async () => {
    const onApply = vi.fn();
    render(<SettingsPanel {...defaultProps} onApply={onApply} />);
    openTab("カスタム CSS");
    const textarea = screen.getByPlaceholderText("/* カスタムCSSを入力 */");
    await userEvent.clear(textarea);
    await userEvent.type(textarea, ".foo {{ color: red; }");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ customCSS: ".foo { color: red; }" }),
      350,
      undefined,
    );
  });
});

describe("SettingsPanel 写真閲覧後のスクロール位置を復元する設定と画像縮小の連動", () => {
  const label = "写真閲覧後のスクロール位置を復元する";
  const renderWith = (overrides: Partial<typeof baseSettings>) => {
    const onApply = vi.fn();
    const column = {
      ...mockColumn,
      settings: { ...baseSettings, ...overrides },
    };
    renderView(
      <SettingsPanel {...defaultProps} column={column} onApply={onApply} />,
    );
    return onApply;
  };
  const apply = () =>
    userEvent.click(screen.getByRole("button", { name: "適用" }));

  it("画像を縮小表示するがONのとき写真閲覧後のスクロール位置を復元する設定が表示される", () => {
    renderWith({ smallImageEnabled: true });
    expect(screen.getByRole("checkbox", { name: label })).toBeInTheDocument();
  });

  it("画像を縮小表示するがOFFのとき写真閲覧後のスクロール位置を復元する設定は表示されない", () => {
    renderWith({ smallImageEnabled: false });
    expect(
      screen.queryByRole("checkbox", { name: label }),
    ).not.toBeInTheDocument();
  });

  it("画像を縮小表示するをOFFにすると写真閲覧後のスクロール位置を復元する設定もOFFになる", async () => {
    const onApply = renderWith({
      smallImageEnabled: true,
      scrollPosRestoreEnabled: true,
    });
    await userEvent.click(
      screen.getByRole("checkbox", { name: "画像を縮小表示する" }),
    );
    expect(
      screen.queryByRole("checkbox", { name: label }),
    ).not.toBeInTheDocument();
    await apply();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        smallImageEnabled: false,
        scrollPosRestoreEnabled: false,
      }),
      350,
      undefined,
    );
  });

  it("画像を縮小表示するをOFFにしてから再度ONにしても復元設定はOFFのままである", async () => {
    const onApply = renderWith({
      smallImageEnabled: true,
      scrollPosRestoreEnabled: true,
    });
    const toggle = screen.getByRole("checkbox", { name: "画像を縮小表示する" });
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(screen.getByRole("checkbox", { name: label })).not.toBeChecked();
    await apply();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        smallImageEnabled: true,
        scrollPosRestoreEnabled: false,
      }),
      350,
      undefined,
    );
  });

  it("画像を縮小表示するをOFFにしても復元設定がもともとOFFならOFFのままである", async () => {
    const onApply = renderWith({
      smallImageEnabled: true,
      scrollPosRestoreEnabled: false,
    });
    await userEvent.click(
      screen.getByRole("checkbox", { name: "画像を縮小表示する" }),
    );
    await apply();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        smallImageEnabled: false,
        scrollPosRestoreEnabled: false,
      }),
      350,
      undefined,
    );
  });
});

describe("SettingsPanel の表示言語", () => {
  const allOnSettings = {
    ...baseSettings,
    autoReloadEnabled: true,
    hideHeaderEnabled: true,
    smallImageEnabled: true,
    blurImageEnabled: true,
    whitelistEnabled: true,
    desktopNotifyEnabled: true,
  };

  it("表示言語が英語のときカラム設定パネルに日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const { container, rerender } = render(
      <SettingsPanel
        {...defaultProps}
        column={{ ...mockColumn, settings: allOnSettings }}
        onReload={vi.fn()}
      />,
    );
    // 全タブを巡回して日本語が残っていないことを確認する
    expectNoJapanese(container);
    await user.click(screen.getByRole("tab", { name: "Display" }));
    expectNoJapanese(container);
    await user.click(screen.getByRole("tab", { name: "Filters" }));
    await user.click(
      screen.getByRole("button", { name: "How to write muted words" }),
    );
    await user.click(
      screen.getByRole("button", { name: "How to write the allowlist" }),
    );
    expectNoJapanese(container);
    expect(screen.getByText("Column settings")).toBeInTheDocument();
    expect(screen.getByText("Muted words")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Custom CSS" }));
    expectNoJapanese(container);
    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();

    // 条件分岐で出る文言も確認する（モバイル・外部サイト）
    rerender(
      <SettingsPanel
        {...defaultProps}
        isMobile
        column={{ ...mockColumn, settings: baseSettings }}
      />,
    );
    expectNoJapanese(container);
    rerender(
      <SettingsPanel
        {...defaultProps}
        column={{
          ...mockColumn,
          pageType: "external",
          settings: allOnSettings,
        }}
      />,
    );
    expectNoJapanese(container);
  });

  it("ダイアログを開いたまま表示言語を切り替えると開いている画面の文言も切り替わる", async () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByText("カラム設定")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "適用" })).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });

    expect(screen.getByText("Column settings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();
    expect(screen.queryByText("カラム設定")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Filters" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "フィルタ" }),
    ).not.toBeInTheDocument();
  });

  it("表示言語が英語のとき入力検証のエラーが英語で表示され日本語を含まない", async () => {
    await i18n.changeLanguage("en");
    const onApply = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <SettingsPanel {...defaultProps} onApply={onApply} />,
    );
    await user.click(screen.getByRole("tab", { name: "Filters" }));
    const ngWords = screen.getByPlaceholderText(
      "One word per line (/regex/flags is also supported)",
    );
    await user.clear(ngWords);
    await user.type(ngWords, "/[[/");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      screen.getByText("Invalid regular expression: /[/"),
    ).toBeInTheDocument();
    expectNoJapanese(container);

    await user.clear(ngWords);
    const userIds = screen.getByRole("textbox", {
      name: "Users whose reposts are hidden",
    });
    await user.clear(userIds);
    await user.type(userIds, "bad-id!");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      screen.getByText(
        "`bad-id!` is not a valid X username (1–15 letters, numbers, or underscores)",
      ),
    ).toBeInTheDocument();
    expectNoJapanese(container);
    expect(onApply).not.toHaveBeenCalled();
  });
});
describe("SettingsPanel デザイン原則（アクセシビリティ）", () => {
  it("見出しがダイアログの名前になり aria-modal が付く", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByRole("dialog", { name: "カラム設定" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
  });

  it("すべての入力欄とボタンにアクセシブルネームがある", () => {
    const { container } = render(
      <SettingsPanel {...defaultProps} onReload={vi.fn()} />,
    );
    for (const tab of ["基本", "表示", "フィルタ", "カスタム CSS"]) {
      openTab(tab);
      expectAccessibleControls(container);
    }
  });

  it("自動更新・通知など条件付きの項目を表示してもすべてにアクセシブルネームがある", async () => {
    const user = userEvent.setup();
    const col = {
      ...mockColumn,
      settings: {
        ...baseSettings,
        autoReloadEnabled: true,
        smallImageEnabled: true,
        blurImageEnabled: true,
        whitelistEnabled: true,
      },
    };
    const { container } = render(
      <SettingsPanel {...defaultProps} column={col} />,
    );
    expectAccessibleControls(container);
    for (const tab of ["表示", "フィルタ", "カスタム CSS"]) {
      openTab(tab);
      expectAccessibleControls(container);
    }
    openTab("フィルタ");
    await user.click(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    );
    expectAccessibleControls(container);
  });

  it("NGワード・ホワイトリスト・カスタムCSSの入力欄に名前が付く", () => {
    render(<SettingsPanel {...defaultProps} />);
    openTab("フィルタ");
    for (const name of [
      "NGワード",
      "リポストを非表示にするユーザー",
      "ホワイトリスト",
    ]) {
      expect(screen.getByRole("textbox", { name })).toBeInTheDocument();
    }
    openTab("カスタム CSS");
    expect(
      screen.getByRole("textbox", { name: "カスタム CSS" }),
    ).toBeInTheDocument();
  });

  it("モバイルでもすべての入力欄とボタンにアクセシブルネームがある", () => {
    const { container } = render(<SettingsPanel {...defaultProps} isMobile />);
    expectAccessibleControls(container);
  });

  it("閉じたあと開く前にフォーカスしていた要素へフォーカスが戻る", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();

    const { unmount } = render(<SettingsPanel {...defaultProps} />);
    screen.getByRole("button", { name: "キャンセル" }).focus();
    unmount();

    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("閉じるボタンとキャンセルボタンで onClose が呼ばれる", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);

    await user.click(screen.getByRole("button", { name: "閉じる" }));
    await user.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("ホワイトリストが無効の間は入力欄が無効で、有効にすると入力できる", async () => {
    const user = userEvent.setup();
    renderFilter(<SettingsPanel {...defaultProps} />);
    const textarea = screen.getByRole("textbox", { name: "ホワイトリスト" });
    expect(textarea).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    );

    expect(textarea).toBeEnabled();
  });

  describe("状態を色だけで伝えない", () => {
    const expectWarningMark = (message: HTMLElement) =>
      expect(
        message.querySelector('[aria-hidden="true"][data-kind="warning"]'),
      ).not.toBeNull();

    it("不正なNGワードのエラーには警告の記号が付く", async () => {
      const user = userEvent.setup();
      renderFilter(<SettingsPanel {...defaultProps} />);
      await user.type(
        screen.getByRole("textbox", { name: "NGワード" }),
        "/[[/",
      );
      await user.click(screen.getByRole("button", { name: "適用" }));
      expectWarningMark(screen.getByText("正規表現が不正です: /[/"));
    });

    it("不正なリポスト非表示ユーザーのエラーには警告の記号が付く", async () => {
      const user = userEvent.setup();
      renderFilter(<SettingsPanel {...defaultProps} />);
      await user.type(
        screen.getByRole("textbox", { name: "リポストを非表示にするユーザー" }),
        "bad-id!",
      );
      await user.click(screen.getByRole("button", { name: "適用" }));
      expectWarningMark(
        screen.getByText(/はXのユーザーIDとして正しくありません/),
      );
    });

    it("不正なホワイトリストのエラーには警告の記号が付く", async () => {
      const user = userEvent.setup();
      renderFilter(<SettingsPanel {...defaultProps} />);
      await user.click(
        screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
      );
      await user.type(
        screen.getByRole("textbox", { name: "ホワイトリスト" }),
        "/[[/",
      );
      await user.click(screen.getByRole("button", { name: "適用" }));
      expectWarningMark(screen.getByText("正規表現が不正です: /[/"));
    });
  });
});
describe("SettingsPanel タブ分割", () => {
  const tabNames = () =>
    screen.getAllByRole("tab").map((tab) => tab.textContent);
  const headings = () =>
    screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  const externalColumn: Column = {
    ...mockColumn,
    pageType: "external",
    customUrl: "https://example.com",
  };

  it("デスクトップでホームカラムの設定を開くと4つのタブが表示され基本タブが選ばれている", () => {
    render(<SettingsPanel {...defaultProps} isMobile={false} />);
    expect(tabNames()).toEqual(["基本", "表示", "フィルタ", "カスタム CSS"]);
    expect(screen.getByRole("tab", { name: "基本" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(headings()).toEqual(["カラム", "自動更新", "通知"]);
  });

  it("表示タブに表示・画像・画像ブラーが表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    openTab("表示");
    expect(headings()).toEqual(["表示", "画像", "画像ブラー"]);
    expect(
      screen.queryByRole("heading", { name: "自動更新" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "カラム" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "通知" }),
    ).not.toBeInTheDocument();
  });

  it("フィルタタブにNGワード・リポスト非表示・ホワイトリストが表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    openTab("フィルタ");
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual([
      expect.stringMatching(/^NGワード/),
      expect.stringMatching(/^リポストを非表示にするユーザー/),
      expect.stringMatching(/^ホワイトリスト/),
    ]);
  });

  it("カスタムCSSタブにカスタムCSSが表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    openTab("カスタム CSS");
    expect(headings()).toEqual(["カスタム CSS"]);
  });

  it("ホームカラムでは表示タブに前回の続きへ戻るボタンの設定が表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    openTab("表示");
    expect(
      screen.getByRole("checkbox", {
        name: "更新後に前回の続きへ戻るボタンを表示する",
      }),
    ).toBeInTheDocument();
  });

  it("ホーム以外のXカラムでは前回の続きへ戻るボタンの設定が表示されない", () => {
    render(
      <SettingsPanel
        {...defaultProps}
        column={{ ...mockColumn, pageType: "notifications" }}
      />,
    );
    openTab("表示");
    expect(
      screen.queryByRole("checkbox", {
        name: "更新後に前回の続きへ戻るボタンを表示する",
      }),
    ).not.toBeInTheDocument();
  });

  it("モバイルのカラム設定では基本タブに幅と通知が表示されない", () => {
    render(<SettingsPanel {...defaultProps} isMobile />);
    expect(screen.getByRole("tab", { name: "基本" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "表示名" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "自動更新" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("幅（px）")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "通知" }),
    ).not.toBeInTheDocument();
  });

  it("外部サイトカラムではタブを表示せず1ページで表示する", () => {
    render(<SettingsPanel {...defaultProps} column={externalColumn} />);
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(headings()).toEqual(["カラム", "カスタム CSS"]);
    expect(
      screen.queryByRole("heading", { name: "自動更新" }),
    ).not.toBeInTheDocument();
  });

  it("リストカラムでは基本タブに自動更新が表示されない", () => {
    render(
      <SettingsPanel
        {...defaultProps}
        isMobile
        column={{ ...mockColumn, pageType: "list" }}
      />,
    );
    expect(headings()).toEqual(["カラム"]);
  });

  it("カラム設定を開き直すと毎回基本タブから表示される", () => {
    const first = render(<SettingsPanel {...defaultProps} />);
    openTab("フィルタ");
    expect(screen.getByRole("tab", { name: "フィルタ" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    first.unmount();

    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByRole("tab", { name: "基本" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "フィルタ" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  // 欄が画面に無い間はブラウザの min / max の検証が働かない
  it("間隔と幅に範囲外の値を入れて別のタブから適用すると補正した値が渡される", async () => {
    const onApply = vi.fn();
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, autoReloadEnabled: true },
    };
    render(<SettingsPanel {...defaultProps} column={col} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText("更新間隔（秒）"), {
      target: { value: "60.5" },
    });
    fireEvent.change(screen.getByLabelText("幅（px）"), {
      target: { value: "5000" },
    });
    openTab("表示");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({ autoReloadInterval: 61 }),
      1200,
      undefined,
    );
  });

  it("タブを切り替えても編集中の値は保持され1回の適用でまとめて保存される", async () => {
    const onApply = vi.fn();
    const col = {
      ...mockColumn,
      settings: { ...baseSettings, autoReloadEnabled: true },
    };
    render(<SettingsPanel {...defaultProps} column={col} onApply={onApply} />);
    const interval = screen.getByLabelText("更新間隔（秒）");
    await userEvent.clear(interval);
    await userEvent.type(interval, "120");
    openTab("フィルタ");
    await userEvent.type(
      screen.getByRole("textbox", { name: "NGワード" }),
      "ネタバレ",
    );
    openTab("基本");
    expect(screen.getByLabelText("更新間隔（秒）")).toHaveValue(120);
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      expect.objectContaining({
        autoReloadInterval: 120,
        ngWords: ["ネタバレ"],
      }),
      350,
      undefined,
    );
  });

  it("カラム設定のタブはキーボードの左右矢印で切り替えられる", async () => {
    render(<SettingsPanel {...defaultProps} />);
    const basic = screen.getByRole("tab", { name: "基本" });
    basic.focus();
    await userEvent.keyboard("{ArrowRight}");
    const view = screen.getByRole("tab", { name: "表示" });
    expect(view).toHaveFocus();
    expect(view).toHaveAttribute("aria-selected", "true");
    expect(headings()).toEqual(["表示", "画像", "画像ブラー"]);
    await userEvent.keyboard("{ArrowLeft}");
    expect(basic).toHaveFocus();
    expect(basic).toHaveAttribute("aria-selected", "true");
  });

  it("別タブのNGワードに入力エラーがあると適用時にフィルタタブへ切り替わる", async () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <SettingsPanel {...defaultProps} onApply={onApply} onClose={onClose} />,
    );
    openTab("フィルタ");
    await userEvent.type(
      screen.getByRole("textbox", { name: "NGワード" }),
      "/[[/",
    );
    openTab("基本");
    expect(screen.getByRole("tab", { name: "基本" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: /^フィルタ/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("正規表現が不正です: /[/")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "フィルタ 入力エラーあり" }),
    ).toBeInTheDocument();
  });

  it("入力エラーがないときはフィルタタブにエラーの印が付かない", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getByRole("tab", { name: "フィルタ" })).toBeInTheDocument();
    expect(screen.queryByText("入力エラーあり")).not.toBeInTheDocument();
  });

  it("ホワイトリストの入力エラーでもフィルタタブへ切り替わる", async () => {
    const onApply = vi.fn();
    render(<SettingsPanel {...defaultProps} onApply={onApply} />);
    openTab("フィルタ");
    await userEvent.click(
      screen.getByRole("checkbox", { name: "ホワイトリストを有効にする" }),
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "ホワイトリスト" }),
      "/[[/",
    );
    openTab("表示");
    await userEvent.click(screen.getByRole("button", { name: "適用" }));
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: /^フィルタ/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("正規表現が不正です: /[/")).toBeInTheDocument();
  });
});

describe("SettingsPanel 未適用の変更があるときの確認メッセージ", () => {
  const autoReloadColumn: Column = {
    ...mockColumn,
    settings: { ...baseSettings, autoReloadEnabled: true },
  };
  const 確認メッセージ = () =>
    screen.queryByRole("dialog", { name: "未適用の変更があります" });
  const ヘッダーの閉じる = () => screen.getByText("✕");
  const 自動更新間隔を変更する = (value: string) =>
    fireEvent.change(screen.getByRole("spinbutton", { name: /更新間隔/ }), {
      target: { value },
    });

  it.each<[string, () => void, () => void]>([
    [
      "「基本」タブで自動更新間隔を変更した状態でヘッダーの ✕",
      () => 自動更新間隔を変更する("120"),
      () => fireEvent.click(ヘッダーの閉じる()),
    ],
    [
      "「基本」タブで表示名を変更した状態で Esc キー",
      () =>
        fireEvent.change(screen.getByRole("textbox", { name: "表示名" }), {
          target: { value: "仕事用" },
        }),
      () =>
        fireEvent.keyDown(document.activeElement as Element, {
          key: "Escape",
        }),
    ],
    [
      "「フィルタ」タブでNGワードを入力した状態でヘッダーの ✕",
      () => {
        openTab("フィルタ");
        fireEvent.change(
          screen.getByPlaceholderText(
            "1行に1ワードで入力（/正規表現/flags 形式も指定可）",
          ),
          { target: { value: "スパム" } },
        );
      },
      () => fireEvent.click(ヘッダーの閉じる()),
    ],
  ])(
    "カラム設定で未適用の変更があるときに閉じようとすると確認メッセージが表示される（%s）",
    (_name, change, close) => {
      const onClose = vi.fn();
      render(
        <SettingsPanel
          {...defaultProps}
          column={autoReloadColumn}
          onClose={onClose}
        />,
      );
      change();

      close();

      expect(確認メッセージ()).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("カラム設定の確認メッセージで破棄して閉じるを選ぶと変更を保存せずに閉じる", () => {
    const onClose = vi.fn();
    const onApply = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={autoReloadColumn}
        onClose={onClose}
        onApply={onApply}
      />,
    );
    自動更新間隔を変更する("120");
    fireEvent.click(ヘッダーの閉じる());

    fireEvent.click(screen.getByRole("button", { name: "破棄して閉じる" }));

    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("カラム設定の確認メッセージで戻るを選ぶと編集中の値を保ったまま設定に戻る", () => {
    const onClose = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={autoReloadColumn}
        onClose={onClose}
      />,
    );
    自動更新間隔を変更する("120");
    fireEvent.click(ヘッダーの閉じる());

    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(確認メッセージ()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("spinbutton", { name: /更新間隔/ })).toHaveValue(
      120,
    );
  });

  it("カラム設定の確認メッセージの表示中に Esc キーを押すと確認メッセージだけが閉じる", () => {
    const onClose = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={autoReloadColumn}
        onClose={onClose}
      />,
    );
    自動更新間隔を変更する("120");
    fireEvent.click(ヘッダーの閉じる());
    expect(確認メッセージ()).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

    expect(確認メッセージ()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("確認メッセージの表示中は、カラム設定本体が受けたEscキーでは何も起きない", () => {
    const onClose = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={autoReloadColumn}
        onClose={onClose}
      />,
    );
    自動更新間隔を変更する("120");
    fireEvent.click(ヘッダーの閉じる());
    expect(確認メッセージ()).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("dialog", { name: "カラム設定" }), {
      key: "Escape",
    });

    expect(確認メッセージ()).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("カラム設定で未適用の変更がないときは確認なしで閉じる", () => {
    const onClose = vi.fn();
    render(<SettingsPanel {...defaultProps} onClose={onClose} />);

    fireEvent.click(ヘッダーの閉じる());

    expect(確認メッセージ()).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("カラム設定でキャンセルを押したときは確認なしで変更を破棄して閉じる", () => {
    const onClose = vi.fn();
    const onApply = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={autoReloadColumn}
        onClose={onClose}
        onApply={onApply}
      />,
    );
    自動更新間隔を変更する("120");

    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(確認メッセージ()).not.toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

const ALL_SECTION_HEADINGS_BY_TAB: ReadonlyArray<[string, RegExp[]]> = [
  ["基本", [/^カラム$/, /^自動更新$/, /^通知$/]],
  ["表示", [/^表示$/, /^画像$/, /^画像ブラー$/]],
  [
    "フィルタ",
    [/^NGワード/, /^リポストを非表示にするユーザー/, /^ホワイトリスト/],
  ],
  ["カスタム CSS", [/^カスタム CSS$/]],
];

const composeColumn: Column = { ...mockColumn, pageType: "compose" };

const headingNames = () =>
  screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("SettingsPanel 投稿カラム", () => {
  const apply = () =>
    userEvent.click(screen.getByRole("button", { name: "適用" }));

  it("投稿カラムの設定を開くとカラムとカスタムCSSだけがタブなしで表示される", () => {
    render(<SettingsPanel {...defaultProps} column={composeColumn} />);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(headingNames()).toEqual(["カラム", "カスタム CSS"]);
  });

  it("投稿カラムの設定を適用しても非表示の設定値は変わらない", async () => {
    const onApply = vi.fn();
    const settings = {
      ...baseSettings,
      autoReloadEnabled: true,
      ngWords: ["スパム"],
      smallImageEnabled: true,
    };
    render(
      <SettingsPanel
        {...defaultProps}
        column={{ ...composeColumn, settings }}
        onApply={onApply}
      />,
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "表示名" }),
      "下書き",
    );
    await userEvent.type(
      screen.getByPlaceholderText("/* カスタムCSSを入力 */"),
      "body",
    );
    await apply();
    expect(onApply).toHaveBeenCalledWith(
      "col-1",
      { ...settings, customCSS: "body" },
      350,
      "下書き",
    );
  });

  it.each<[string, Column["pageType"]]>([
    ["投稿カラム", "compose"],
    ["外部サイトカラム", "external"],
  ])(
    "非表示のフィルタに不正な値があっても設定を適用できる（%s）",
    async (_name, pageType) => {
      const onApply = vi.fn();
      const settings = { ...baseSettings, ngWords: ["/[[/"] };
      render(
        <SettingsPanel
          {...defaultProps}
          column={{ ...mockColumn, pageType, settings }}
          onApply={onApply}
        />,
      );
      await userEvent.type(
        screen.getByRole("textbox", { name: "表示名" }),
        "変更後",
      );
      await apply();
      expect(onApply).toHaveBeenCalledWith("col-1", settings, 350, "変更後");
    },
  );

  it("投稿カラムを手動で再読み込みできる（カラムの設定画面）", async () => {
    const onReload = vi.fn();
    render(
      <SettingsPanel
        {...defaultProps}
        column={composeColumn}
        onReload={onReload}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(onReload).toHaveBeenCalledWith("col-1");
  });

  it("ホームカラムの設定にはこれまでどおりすべての項目が表示される", () => {
    render(<SettingsPanel {...defaultProps} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(
      ALL_SECTION_HEADINGS_BY_TAB.map(([tab]) => tab),
    );
    for (const [tab, headings] of ALL_SECTION_HEADINGS_BY_TAB) {
      openTab(tab);
      for (const name of headings) {
        expect(screen.getByRole("heading", { name })).toBeInTheDocument();
      }
    }
  });
});

describe("SettingsPanel 更新間隔の注意と投稿カラム", () => {
  const settings = {
    ...baseSettings,
    autoReloadEnabled: true,
    autoReloadInterval: 15,
  };
  const home: Column = { ...mockColumn, settings };
  const renderWithOther = (pageType: Column["pageType"]) => {
    useAppStore.setState({
      columns: [home, { ...home, id: "col-2", pageType }],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "jitter",
        autoReloadAccountMaxStarts: 4,
      },
    });
    render(<SettingsPanel {...defaultProps} column={home} />);
  };

  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
  });

  it("更新間隔の注意の判定に投稿カラムを含めない", () => {
    renderWithOther("compose");
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("同じ条件でもう1つが自動更新の対象カラムなら更新間隔の注意が表示される", () => {
    renderWithOther("home");
    expect(screen.getByRole("note")).toBeInTheDocument();
  });
});
