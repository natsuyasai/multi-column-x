import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import i18n from "@/i18n";
import {
  useAutoReloadStore,
  type AutoReloadPause,
} from "@/store/useAutoReloadStore";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import { useAutoReload } from "../../hooks/useAutoReload";
import type { Column, Account } from "../../types";
import { ColumnHeader } from "./ColumnHeader";
import styles from "./ColumnHeader.module.scss";

// 実装は素通しし、特定のテストだけ mockReturnValueOnce で remaining を強制できるようにする
vi.mock("../../hooks/useAutoReload", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../hooks/useAutoReload")>();
  return { ...actual, useAutoReload: vi.fn(actual.useAutoReload) };
});

const mockUseAutoReload = vi.mocked(useAutoReload);

const mockAccount: Account = {
  id: "acc-1",
  label: "テストアカウント",
  dataDirectory: "/path/to/data",
  color: "#1d9bf0",
  createdAt: "2026-05-02T00:00:00Z",
};

const mockColumn: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  homeTabName: "フォロー中",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: {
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
  },
};

const defaultProps = {
  column: mockColumn,
  account: mockAccount,
  onReload: vi.fn(),
  onReloadPage: vi.fn(),
  onSettings: vi.fn(),
  onClose: vi.fn(),
  onScrollTop: vi.fn(),
};

describe("ColumnHeader", () => {
  it("アカウント名を表示する", () => {
    render(<ColumnHeader {...defaultProps} />);
    expect(
      screen.getByText("テストアカウント - フォロー中"),
    ).toBeInTheDocument();
  });

  it("閉じるボタンクリックでonCloseが呼ばれる", () => {
    const onClose = vi.fn();
    render(<ColumnHeader {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("カラムを閉じる"));
    expect(onClose).toHaveBeenCalledWith("col-1");
  });

  it("更新ボタンクリックでonReloadが呼ばれる", () => {
    const onReload = vi.fn();
    render(<ColumnHeader {...defaultProps} onReload={onReload} />);
    fireEvent.click(screen.getByLabelText("更新"));
    expect(onReload).toHaveBeenCalledWith("col-1");
  });

  it("ページ再読み込みボタンクリックでonReloadPageが呼ばれる", () => {
    const onReloadPage = vi.fn();
    render(<ColumnHeader {...defaultProps} onReloadPage={onReloadPage} />);
    fireEvent.click(screen.getByLabelText("ページを再読み込み"));
    expect(onReloadPage).toHaveBeenCalledWith("col-1");
  });

  it("ページ再読み込みボタンは更新ボタンとは別に存在する", () => {
    render(<ColumnHeader {...defaultProps} />);
    expect(screen.getByLabelText("更新")).toBeInTheDocument();
    expect(screen.getByLabelText("ページを再読み込み")).toBeInTheDocument();
  });

  it("並び替えボタンが存在しない", () => {
    render(<ColumnHeader {...defaultProps} />);
    expect(screen.queryByLabelText("左に移動")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("右に移動")).not.toBeInTheDocument();
  });

  it("設定ボタンに settings SVG が表示される", () => {
    const { container } = render(<ColumnHeader {...defaultProps} />);
    expect(
      container
        .querySelector('[title="設定"]')
        ?.querySelector('[data-testid="icon-settings"]'),
    ).toBeInTheDocument();
  });

  it("閉じるボタンに close SVG が表示される", () => {
    const { container } = render(<ColumnHeader {...defaultProps} />);
    expect(
      container
        .querySelector('[title="カラムを閉じる"]')
        ?.querySelector('[data-testid="icon-close"]'),
    ).toBeInTheDocument();
  });

  it("アイコンだけのボタンを含むすべての操作要素がアクセシブルネームを持つ", () => {
    const { container } = render(
      <ColumnHeader {...defaultProps} unreadCount={2} />,
    );
    expectAccessibleControls(container);
    expect(screen.getAllByRole("button")).toHaveLength(6);
  });

  it("ヘッダー全体がカラム名で名前付けられたグループになる", () => {
    render(<ColumnHeader {...defaultProps} />);
    expect(
      screen.getByRole("group", { name: "テストアカウント - フォロー中" }),
    ).toBeInTheDocument();
  });

  it("操作ボタンはすべて type=button でフォーム送信を起こさない", () => {
    render(<ColumnHeader {...defaultProps} unreadCount={2} />);
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveAttribute("type", "button");
    }
  });

  it("unreadCount が 0 のとき未読バッジは表示されない", () => {
    render(<ColumnHeader {...defaultProps} unreadCount={0} />);
    expect(screen.queryByTestId("unread-badge")).not.toBeInTheDocument();
  });

  it("unreadCount が 1 以上のとき未読バッジが表示される", () => {
    render(<ColumnHeader {...defaultProps} unreadCount={5} />);
    expect(screen.getByTestId("unread-badge")).toBeInTheDocument();
    // バッジはドット表示のため、テキストは数字ではなく空
    expect(screen.getByTestId("unread-badge").textContent).toBe("");
  });

  it("未読バッジに未読ありを示す aria-label が付与される", () => {
    render(<ColumnHeader {...defaultProps} unreadCount={1} />);
    const badge = screen.getByTestId("unread-badge");
    expect(badge).toHaveAttribute("aria-label", "未読あり");
  });

  it("バッジをクリックすると onClearUnread が呼ばれる", async () => {
    const onClearUnread = vi.fn();
    render(
      <ColumnHeader
        {...defaultProps}
        unreadCount={3}
        onClearUnread={onClearUnread}
      />,
    );
    await userEvent.click(screen.getByTestId("unread-badge"));
    expect(onClearUnread).toHaveBeenCalledWith("col-1");
  });

  it("先頭までスクロールボタンクリックで onScrollTop が呼ばれる", () => {
    const onScrollTop = vi.fn();
    render(<ColumnHeader {...defaultProps} onScrollTop={onScrollTop} />);
    fireEvent.click(screen.getByLabelText("先頭までスクロール"));
    expect(onScrollTop).toHaveBeenCalledWith("col-1");
  });

  it("先頭までスクロールボタンに chevrons-up SVG が表示される", () => {
    const { container } = render(<ColumnHeader {...defaultProps} />);
    expect(
      container
        .querySelector('[title="先頭までスクロール"]')
        ?.querySelector('[data-testid="icon-chevrons-up"]'),
    ).toBeInTheDocument();
  });

  it("accountがundefinedの場合ラベルがページタイプのみになる", () => {
    render(<ColumnHeader {...defaultProps} account={undefined} />);
    expect(screen.getByText("フォロー中")).toBeInTheDocument();
    expect(
      screen.queryByText("テストアカウント - フォロー中"),
    ).not.toBeInTheDocument();
  });

  it("labelが空文字のときアカウント名とページ種別の既定表示になる", () => {
    const columnWithEmptyLabel = { ...mockColumn, label: "" };
    render(<ColumnHeader {...defaultProps} column={columnWithEmptyLabel} />);
    expect(
      screen.getByText("テストアカウント - フォロー中"),
    ).toBeInTheDocument();
  });

  it("labelが設定されていればそれが表示される", () => {
    const columnWithLabel = { ...mockColumn, label: "カスタムラベル" };
    render(<ColumnHeader {...defaultProps} column={columnWithLabel} />);
    expect(screen.getByText("カスタムラベル")).toBeInTheDocument();
    expect(
      screen.queryByText("テストアカウント - フォロー中"),
    ).not.toBeInTheDocument();
  });

  it("accountがundefinedの場合ドット色がフォールバック値になる", () => {
    const { container } = render(
      <ColumnHeader {...defaultProps} account={undefined} />,
    );
    const header = container.querySelector(`.${styles.header}`);
    const dot = container.querySelector(`.${styles.dot}`);
    expect(header).toHaveStyle({ borderTopColor: "#888" });
    expect(dot).toHaveStyle({ backgroundColor: "#888" });
  });

  describe("pageTypeがexternalの場合", () => {
    const externalColumn: Column = { ...mockColumn, pageType: "external" };

    it("unreadCountが1以上でも未読バッジが表示されない", () => {
      render(
        <ColumnHeader
          {...defaultProps}
          column={externalColumn}
          unreadCount={5}
        />,
      );
      expect(screen.queryByTestId("unread-badge")).not.toBeInTheDocument();
    });

    it("自動更新のカウントダウンが表示されない", () => {
      render(<ColumnHeader {...defaultProps} column={externalColumn} />);
      expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
    });

    it("先頭までスクロールボタンが表示されない", () => {
      render(<ColumnHeader {...defaultProps} column={externalColumn} />);
      expect(
        screen.queryByLabelText("先頭までスクロール"),
      ).not.toBeInTheDocument();
    });

    it("更新ボタンが表示されない", () => {
      render(<ColumnHeader {...defaultProps} column={externalColumn} />);
      expect(screen.queryByLabelText("更新")).not.toBeInTheDocument();
    });

    it("ページ再読み込みボタンは表示される", () => {
      render(<ColumnHeader {...defaultProps} column={externalColumn} />);
      expect(screen.getByLabelText("ページを再読み込み")).toBeInTheDocument();
    });

    it("設定ボタンと閉じるボタンは表示される", () => {
      render(<ColumnHeader {...defaultProps} column={externalColumn} />);
      expect(screen.getByLabelText("設定")).toBeInTheDocument();
      expect(screen.getByLabelText("カラムを閉じる")).toBeInTheDocument();
    });
  });
});

describe("ColumnHeader 自動更新の対象カラム", () => {
  const listDetailColumn: Column = { ...mockColumn, pageType: "list" };
  const homeListTabColumn: Column = {
    ...mockColumn,
    pageType: "home",
    homeTabName: "main",
  };

  beforeEach(() => {
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
  });

  it("リスト詳細カラムではカウントダウンが表示されない", () => {
    useAutoReloadStore.getState().setSnapshot(
      {
        [listDetailColumn.id]: { remaining: 30, pause: null, queued: false },
      },
      {},
    );
    render(<ColumnHeader {...defaultProps} column={listDetailColumn} />);
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
  });

  it("ホームのリストタブのカラムでは自動更新のカウントダウンが従来どおり表示される", () => {
    useAutoReloadStore.getState().setSnapshot(
      {
        [homeListTabColumn.id]: { remaining: 30, pause: null, queued: false },
      },
      {},
    );
    render(<ColumnHeader {...defaultProps} column={homeListTabColumn} />);
    expect(screen.getByTitle("次の自動更新まで")).toHaveTextContent("30s");
  });
});

describe("ColumnHeader 外部カラムでのカウントダウン非表示", () => {
  it("外部カラムでは自動更新のカウントダウンを表示しない", () => {
    // isAutoReloadSupported が external を弾くため remaining は本来 null になるが、
    // ここではフックを差し替えて remaining を強制し、isExternal 側の条件だけを検証する
    mockUseAutoReload.mockReturnValueOnce({
      remaining: 5,
      pause: null,
      queued: false,
    });
    const externalColumn: Column = {
      ...mockColumn,
      pageType: "external",
      settings: { ...mockColumn.settings, showCountdown: true },
    };
    render(<ColumnHeader {...defaultProps} column={externalColumn} />);
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
  });
});

describe("ColumnHeader 自動更新の残り時間と一時停止の表示", () => {
  const autoReloadColumn: Column = {
    ...mockColumn,
    settings: {
      ...mockColumn.settings,
      autoReloadEnabled: true,
      showCountdown: true,
      autoReloadInterval: 60,
    },
  };

  beforeEach(() => {
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
  });

  const setView = (view: {
    remaining: number;
    pause: AutoReloadPause | null;
    queued?: boolean;
  }) =>
    act(() => {
      useAutoReloadStore
        .getState()
        .setSnapshot({ [autoReloadColumn.id]: { queued: false, ...view } }, {});
    });

  it("順番待ちの間はカラムヘッダーに待機と説明が表示される", () => {
    setView({ remaining: 0, pause: null, queued: true });
    render(<ColumnHeader {...defaultProps} column={autoReloadColumn} />);
    const queued = screen.getByTestId("auto-reload-queued");
    expect(queued).toHaveTextContent("待機");
    expect(queued).toHaveAttribute(
      "title",
      "順番待ち（まもなく自動更新します）",
    );
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
    expect(screen.queryByText("0s")).not.toBeInTheDocument();
  });

  it("英語表示では順番待ちの間はWaitと英語の説明が表示される", async () => {
    await i18n.changeLanguage("en");
    setView({ remaining: 0, pause: null, queued: true });
    const { container } = render(
      <ColumnHeader
        {...defaultProps}
        column={{ ...autoReloadColumn, homeTabName: "Following" }}
        account={{ ...mockAccount, label: "Main account" }}
      />,
    );
    const queued = screen.getByTestId("auto-reload-queued");
    expect(queued).toHaveTextContent("Wait");
    expect(queued).toHaveAttribute(
      "title",
      "Queued (will auto-reload shortly)",
    );
    expectNoJapanese(container);
    await i18n.changeLanguage("ja");
  });

  it("一時停止中は待機ではなく一時停止の印が表示される", () => {
    setView({ remaining: 0, pause: { reason: "minimized" }, queued: true });
    render(<ColumnHeader {...defaultProps} column={autoReloadColumn} />);
    expect(screen.getByTestId("auto-reload-paused")).toBeInTheDocument();
    expect(screen.queryByTestId("auto-reload-queued")).not.toBeInTheDocument();
    expect(screen.queryByText("待機")).not.toBeInTheDocument();
  });

  it("カウントダウン表示が無効なら順番待ちでも待機は表示されない", () => {
    setView({ remaining: 0, pause: null, queued: true });
    const column: Column = {
      ...autoReloadColumn,
      settings: { ...autoReloadColumn.settings, showCountdown: false },
    };
    render(<ColumnHeader {...defaultProps} column={column} />);
    expect(screen.queryByTestId("auto-reload-queued")).not.toBeInTheDocument();
    expect(screen.queryByText("待機")).not.toBeInTheDocument();
  });

  it.each([
    [{ reason: "inactive" as const }, "一時停止中（アプリが非アクティブ）"],
    [{ reason: "minimized" as const }, "一時停止中（最小化中）"],
    [{ reason: "hidden" as const }, "一時停止中（画面に表示されていません）"],
  ])(
    "一時停止中は残り秒数の代わりに一時停止の表示と理由がtitleに出る（%j）",
    (pause, title) => {
      setView({ remaining: 12, pause });
      render(<ColumnHeader {...defaultProps} column={autoReloadColumn} />);
      expect(screen.getByTestId("auto-reload-paused")).toHaveAttribute(
        "title",
        title,
      );
      expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
    },
  );

  it("自動停止中は再開予定時刻つきの理由がtitleに出る", () => {
    const until = new Date(2026, 11, 13, 9, 5).getTime();
    setView({
      remaining: 0,
      pause: { reason: "autoStop", until },
      queued: false,
    });
    render(<ColumnHeader {...defaultProps} column={autoReloadColumn} />);
    const time = new Date(until).toLocaleTimeString("ja", {
      hour: "2-digit",
      minute: "2-digit",
    });
    expect(screen.getByTestId("auto-reload-paused")).toHaveAttribute(
      "title",
      `一時停止中（自動停止。${time} に再開予定）`,
    );
  });

  it("カウントダウン表示がオフなら残り時間も一時停止も表示しない", () => {
    setView({ remaining: 12, pause: { reason: "minimized" }, queued: false });
    const column: Column = {
      ...autoReloadColumn,
      settings: { ...autoReloadColumn.settings, showCountdown: false },
    };
    render(<ColumnHeader {...defaultProps} column={column} />);
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
    expect(screen.queryByTestId("auto-reload-paused")).not.toBeInTheDocument();
  });

  it("表示言語が英語のとき一時停止の表示に日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    setView({ remaining: 12, pause: { reason: "hidden" }, queued: false });
    const { container } = render(
      <ColumnHeader
        {...defaultProps}
        column={{ ...autoReloadColumn, homeTabName: "Following" }}
        account={{ ...mockAccount, label: "Main account" }}
      />,
    );
    expectNoJapanese(container);
    expect(screen.getByTestId("auto-reload-paused")).toHaveAttribute(
      "title",
      "Paused (not visible on screen)",
    );
    await i18n.changeLanguage("ja");
  });
});

describe("ColumnHeader 表示言語", () => {
  const englishAccount: Account = { ...mockAccount, label: "Main account" };

  it("表示言語が英語のときカラムヘッダーに日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    const column: Column = { ...mockColumn, homeTabName: "Following" };
    mockUseAutoReload.mockReturnValueOnce({
      remaining: 5,
      pause: null,
      queued: false,
    });
    const { container } = render(
      <ColumnHeader
        {...defaultProps}
        column={column}
        account={englishAccount}
        unreadCount={3}
        onClearUnread={vi.fn()}
      />,
    );
    expectNoJapanese(container);
    expect(screen.getByText("Main account - Following")).toBeInTheDocument();
    expect(screen.getByTitle("Clear unread")).toBeInTheDocument();
    expect(screen.getByLabelText("Has unread posts")).toBeInTheDocument();
    expect(screen.getByTitle("Until next auto-reload")).toBeInTheDocument();
    expect(screen.getByLabelText("Scroll to top")).toBeInTheDocument();
    expect(screen.getByLabelText("Refresh")).toBeInTheDocument();
    expect(screen.getByLabelText("Reload page")).toBeInTheDocument();
    expect(screen.getByLabelText("Settings")).toBeInTheDocument();
    expect(screen.getByLabelText("Close column")).toBeInTheDocument();
  });

  it("表示言語が英語のとき外部カラムのヘッダーに日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    const column: Column = {
      ...mockColumn,
      pageType: "external",
      customUrl: "https://example.com/a",
    };
    const { container } = render(
      <ColumnHeader {...defaultProps} column={column} account={undefined} />,
    );
    expectNoJapanese(container);
    expect(screen.getByText("External: example.com")).toBeInTheDocument();
  });
});

describe("ColumnHeader 投稿カラム", () => {
  const composeColumn: Column = { ...mockColumn, pageType: "compose" };

  beforeEach(() => {
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
  });

  it("投稿カラムにはカウントダウンが表示されない（カラムのヘッダー）", () => {
    useAutoReloadStore.getState().setSnapshot(
      {
        [composeColumn.id]: { remaining: 30, pause: null, queued: false },
      },
      {},
    );
    render(<ColumnHeader {...defaultProps} column={composeColumn} />);
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();
  });

  it("投稿カラムを手動で再読み込みできる（カラムのヘッダー）", () => {
    const onReload = vi.fn();
    const onReloadPage = vi.fn();
    render(
      <ColumnHeader
        {...defaultProps}
        column={composeColumn}
        onReload={onReload}
        onReloadPage={onReloadPage}
      />,
    );
    fireEvent.click(screen.getByLabelText("更新"));
    fireEvent.click(screen.getByLabelText("ページを再読み込み"));
    expect(onReload).toHaveBeenCalledWith("col-1");
    expect(onReloadPage).toHaveBeenCalledWith("col-1");
  });
});

describe("ColumnHeader の休止中の表示", () => {
  const title = "休止中（画面の外にあるためページを閉じています）";

  beforeEach(() => {
    useColumnSuspendStore.getState().clearAll();
  });

  it("見出しに休止中であることと、休止する前の新着の印が表示される", () => {
    render(<ColumnHeader {...defaultProps} unreadCount={2} />);
    expect(screen.queryByText("休止中")).not.toBeInTheDocument();

    act(() => {
      useColumnSuspendStore.getState().setState("col-1", "suspended");
    });

    expect(screen.getByRole("img", { name: title })).toHaveTextContent(
      "休止中",
    );
    expect(screen.getByTitle(title)).toBeInTheDocument();
    expect(screen.getByTestId("unread-badge")).toBeInTheDocument();
  });

  it("休止中は自動更新の残り時間を出さず、開き直すと出る", () => {
    const original = mockUseAutoReload.getMockImplementation()!;
    mockUseAutoReload.mockImplementation(() => ({
      remaining: 30,
      pause: null,
      queued: false,
    }));
    useColumnSuspendStore.getState().setState("col-1", "suspended");
    render(<ColumnHeader {...defaultProps} />);
    expect(screen.queryByTitle("次の自動更新まで")).not.toBeInTheDocument();

    act(() => {
      useColumnSuspendStore.getState().clear("col-1");
    });

    expect(screen.getByTitle("次の自動更新まで")).toBeInTheDocument();
    mockUseAutoReload.mockImplementation(original);
  });

  it.each(["waking", "failed"] as const)(
    "開き直しの状態（%s）では休止中の印を出さない",
    (state) => {
      useColumnSuspendStore.getState().setState("col-1", state);
      render(<ColumnHeader {...defaultProps} />);
      expect(screen.queryByText("休止中")).not.toBeInTheDocument();
    },
  );

  it("英語表示では休止中の印に日本語が残らない", async () => {
    await i18n.changeLanguage("en");
    try {
      useColumnSuspendStore.getState().setState("col-1", "suspended");
      render(
        <ColumnHeader
          {...defaultProps}
          account={{ ...mockAccount, label: "work" }}
          column={{ ...mockColumn, label: "Home" }}
        />,
      );
      expect(screen.getByText("Suspended")).toBeInTheDocument();
      expectNoJapanese(document.body);
    } finally {
      await i18n.changeLanguage("ja");
    }
  });
});
