import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import i18n from "@/i18n";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import type { Column, Account } from "../../types";
import apiRateLimitIndicatorStyles from "../ApiRateLimitIndicator/ApiRateLimitIndicator.module.scss";
import { MobileTabBar } from "./MobileTabBar";

const baseSettings = {
  autoReloadEnabled: true,
  autoReloadInterval: 600,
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

const acc1: Account = {
  id: "acc-1",
  label: "アカウント1",
  dataDirectory: "/data/1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const col1: Column = {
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

const col2: Column = {
  id: "col-2",
  accountId: "acc-1",
  pageType: "notifications",
  width: 350,
  order: 1,
  gridRow: 1,
  gridCol: 2,
  heightMode: "auto",
  settings: baseSettings,
};

const defaultProps = {
  accounts: [acc1],
  activeColumnId: "col-1",
  onSelectColumn: vi.fn(),
  onAddColumn: vi.fn(),
  onAccountManager: vi.fn(),
  onAppSettings: vi.fn(),
  onOpenLinkPopup: vi.fn(),
  onComposeTweet: vi.fn(),
  onTabAction: vi.fn(),
  onDoubleTapColumn: vi.fn(),
  apiRateLimitMonitorEnabled: true,
  apiRateLimits: {},
  onApiRateLimitPopoverOpenChange: vi.fn(),
  onAutoReloadPausePopoverOpenChange: vi.fn(),
};

beforeEach(() => {
  useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
});

const setColumnView = (
  columnId: string,
  view: Parameters<
    ReturnType<typeof useAutoReloadStore.getState>["setSnapshot"]
  >[0][string],
) => useAutoReloadStore.getState().setSnapshot({ [columnId]: view }, {});

describe("MobileTabBar", () => {
  it("各列のタブが表示される", () => {
    render(<MobileTabBar {...defaultProps} columns={[col1, col2]} />);
    expect(screen.getByText("ホーム")).toBeInTheDocument();
    expect(screen.getByText("通知")).toBeInTheDocument();
  });

  it("タブをタップすると onSelectColumn が列 ID で呼ばれる", async () => {
    const onSelect = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1, col2]}
        onSelectColumn={onSelect}
      />,
    );
    await userEvent.click(screen.getByText("通知"));
    expect(onSelect).toHaveBeenCalledWith("col-2");
  });

  it("カスタムラベルがある場合は pageType 名の代わりに表示される", () => {
    const colWithLabel: Column = { ...col1, label: "マイホーム" };
    render(<MobileTabBar {...defaultProps} columns={[colWithLabel]} />);
    expect(screen.getByText("マイホーム")).toBeInTheDocument();
    expect(screen.queryByText("ホーム")).not.toBeInTheDocument();
  });

  it("長押しすると onTabAction が列 ID で呼ばれる", () => {
    const onTabAction = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        onTabAction={onTabAction}
      />,
    );
    fireEvent.contextMenu(screen.getByText("ホーム"));
    expect(onTabAction).toHaveBeenCalledWith("col-1");
  });

  it("長押し時には onSelectColumn が呼ばれない", () => {
    const onSelect = vi.fn();
    const onTabAction = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        onSelectColumn={onSelect}
        onTabAction={onTabAction}
      />,
    );
    fireEvent.contextMenu(screen.getByText("ホーム"));
    expect(onTabAction).toHaveBeenCalledWith("col-1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("長押しの直後に来た click ではカラムは選ばれない", () => {
    const onSelect = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        onSelectColumn={onSelect}
      />,
    );
    const tab = screen.getByText("ホーム");
    fireEvent.touchStart(tab, { touches: [{ clientX: 0, clientY: 0 }] });
    fireEvent.contextMenu(tab);
    fireEvent.touchEnd(tab);
    fireEvent.click(tab);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("長押しの後に click が来なかったときでも次のタップでカラムが選ばれる", () => {
    const onSelect = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        onSelectColumn={onSelect}
      />,
    );
    const tab = screen.getByText("ホーム");
    const touch = { touches: [{ clientX: 0, clientY: 0 }] };
    fireEvent.touchStart(tab, touch);
    fireEvent.contextMenu(tab);
    fireEvent.touchEnd(tab);

    fireEvent.touchStart(tab, touch);
    fireEvent.touchEnd(tab);
    fireEvent.click(tab);

    expect(onSelect).toHaveBeenCalledExactlyOnceWith("col-1");
  });

  it("pageTypeがcomposeの場合は投稿を表示する", () => {
    const composeCol: Column = { ...col1, pageType: "compose" };
    render(<MobileTabBar {...defaultProps} columns={[composeCol]} />);
    expect(screen.getByText("投稿")).toBeInTheDocument();
  });

  it("pageTypeがexternalでcustomUrlがある場合ホスト名を含むラベルを表示する", () => {
    const externalCol: Column = {
      ...col1,
      pageType: "external",
      customUrl: "https://example.com/path",
    };
    render(<MobileTabBar {...defaultProps} columns={[externalCol]} />);
    expect(screen.getByText("外部: example.com")).toBeInTheDocument();
  });

  it("pageTypeがexternalでcustomUrlがない場合外部サイトを表示する", () => {
    const externalCol: Column = { ...col1, pageType: "external" };
    render(<MobileTabBar {...defaultProps} columns={[externalCol]} />);
    expect(screen.getByText("外部サイト")).toBeInTheDocument();
  });

  it("pageTypeがexternalでcustomUrlが不正な形式の場合外部サイトを表示する", () => {
    const externalCol: Column = {
      ...col1,
      pageType: "external",
      customUrl: "not-a-url",
    };
    render(<MobileTabBar {...defaultProps} columns={[externalCol]} />);
    expect(screen.getByText("外部サイト")).toBeInTheDocument();
  });

  it("pageTypeがhomeでアクティブかつ自動更新有効な場合カウントダウンが表示される", () => {
    setColumnView("col-1", {
      remaining: baseSettings.autoReloadInterval,
      pause: null,
      queued: false,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        activeColumnId="col-1"
      />,
    );
    expect(
      screen.getByText(`${baseSettings.autoReloadInterval}s`),
    ).toBeInTheDocument();
  });

  it("選ばれているタブで自動停止中は残り秒数の代わりに一時停止が表示される", () => {
    setColumnView("col-1", {
      remaining: 0,
      pause: {
        reason: "autoStop",
        until: new Date(2026, 11, 13, 9, 5).getTime(),
      },
      queued: false,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        activeColumnId="col-1"
      />,
    );
    expect(screen.getByTestId("auto-reload-paused")).toHaveAttribute(
      "title",
      expect.stringContaining("一時停止中（自動停止"),
    );
    expect(screen.queryByText("0s")).not.toBeInTheDocument();
  });

  it("順番待ちの間は選択中のタブに待機と説明が表示される", () => {
    setColumnView("col-1", { remaining: 0, pause: null, queued: true });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        activeColumnId="col-1"
      />,
    );
    const queued = screen.getByTestId("auto-reload-queued");
    expect(queued).toHaveTextContent("待機");
    expect(queued).toHaveAttribute(
      "title",
      "順番待ち（まもなく自動更新します）",
    );
    expect(screen.queryByText("0s")).not.toBeInTheDocument();
  });

  it("一時停止中は待機ではなく一時停止の印が表示される", () => {
    setColumnView("col-1", {
      remaining: 0,
      pause: { reason: "minimized" },
      queued: true,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        activeColumnId="col-1"
      />,
    );
    expect(screen.getByTestId("auto-reload-paused")).toBeInTheDocument();
    expect(screen.queryByTestId("auto-reload-queued")).not.toBeInTheDocument();
    expect(screen.queryByText("待機")).not.toBeInTheDocument();
  });

  it("カウントダウン表示が無効なら順番待ちでも待機は表示されない", () => {
    setColumnView("col-1", { remaining: 0, pause: null, queued: true });
    const noCountdown: Column = {
      ...col1,
      settings: { ...baseSettings, showCountdown: false },
    };
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[noCountdown]}
        activeColumnId="col-1"
      />,
    );
    expect(screen.queryByTestId("auto-reload-queued")).not.toBeInTheDocument();
    expect(screen.queryByText("待機")).not.toBeInTheDocument();
  });

  it("カウントダウン表示がオフなら残り時間も一時停止も表示しない", () => {
    setColumnView("col-1", {
      remaining: 0,
      pause: { reason: "minimized" },
      queued: false,
    });
    const noCountdown: Column = {
      ...col1,
      settings: { ...baseSettings, showCountdown: false },
    };
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[noCountdown]}
        activeColumnId="col-1"
      />,
    );
    expect(screen.queryByTestId("auto-reload-paused")).not.toBeInTheDocument();
    expect(screen.queryByText("0s")).not.toBeInTheDocument();
  });

  it("pageTypeがexternalの場合アクティブかつ自動更新有効でもカウントダウンが表示されない", () => {
    const externalCol: Column = { ...col1, pageType: "external" };
    setColumnView("col-1", {
      remaining: baseSettings.autoReloadInterval,
      pause: null,
      queued: false,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[externalCol]}
        activeColumnId="col-1"
      />,
    );
    expect(
      screen.queryByText(`${baseSettings.autoReloadInterval}s`),
    ).not.toBeInTheDocument();
  });

  it("投稿カラムにはカウントダウンが表示されない（Android のカラム切替タブ）", () => {
    const composeCol: Column = { ...col1, pageType: "compose" };
    setColumnView("col-1", {
      remaining: baseSettings.autoReloadInterval,
      pause: null,
      queued: false,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[composeCol]}
        activeColumnId="col-1"
      />,
    );
    expect(
      screen.queryByText(`${baseSettings.autoReloadInterval}s`),
    ).not.toBeInTheDocument();
  });

  it("モバイルのタブバーでもリスト詳細カラムは自動更新されない", () => {
    const listCol: Column = { ...col1, pageType: "list" };
    setColumnView("col-1", {
      remaining: baseSettings.autoReloadInterval,
      pause: null,
      queued: false,
    });
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[listCol]}
        activeColumnId="col-1"
      />,
    );
    expect(
      screen.queryByText(`${baseSettings.autoReloadInterval}s`),
    ).not.toBeInTheDocument();
  });

  it("homeTabName がある場合はそれを表示する", () => {
    const colWithTabName: Column = { ...col1, homeTabName: "フォロー中" };
    render(<MobileTabBar {...defaultProps} columns={[colWithTabName]} />);
    expect(screen.getByText("フォロー中")).toBeInTheDocument();
    expect(screen.queryByText("ホーム")).not.toBeInTheDocument();
  });

  it("タブに並び替えボタンが存在しない", () => {
    render(<MobileTabBar {...defaultProps} columns={[col1, col2]} />);
    expect(screen.queryByLabelText("左に移動")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("右に移動")).not.toBeInTheDocument();
  });

  it("アカウント管理ボタンをクリックすると onAccountManager が呼ばれる", async () => {
    const onAccountManager = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        onAccountManager={onAccountManager}
      />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    await userEvent.click(
      screen.getByRole("button", { name: "アカウント管理" }),
    );
    expect(onAccountManager).toHaveBeenCalled();
  });

  it("カラム追加ボタンをクリックすると onAddColumn が呼ばれる", async () => {
    const onAddColumn = vi.fn();
    render(
      <MobileTabBar {...defaultProps} columns={[]} onAddColumn={onAddColumn} />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    await userEvent.click(screen.getByRole("button", { name: "カラムを追加" }));
    expect(onAddColumn).toHaveBeenCalled();
  });

  it("apiRateLimitMonitorEnabledがtrueのとき展開後にAPIレート制限インジケータが表示される", async () => {
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        apiRateLimitMonitorEnabled={true}
      />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    expect(screen.getByLabelText("APIレート制限")).toBeInTheDocument();
  });

  it("apiRateLimitMonitorEnabledがfalseのとき展開後もAPIレート制限インジケータが表示されない", async () => {
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        apiRateLimitMonitorEnabled={false}
      />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    expect(screen.queryByLabelText("APIレート制限")).not.toBeInTheDocument();
  });

  it("APIレート制限インジケータの開閉状態が変化するとonApiRateLimitPopoverOpenChangeが呼ばれる", async () => {
    const onApiRateLimitPopoverOpenChange = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        onApiRateLimitPopoverOpenChange={onApiRateLimitPopoverOpenChange}
      />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    await userEvent.click(screen.getByLabelText("APIレート制限"));
    expect(onApiRateLimitPopoverOpenChange).toHaveBeenCalledWith(true);
  });

  it("APIレート制限インジケータがモバイル表示（isMobile）で開かれる", async () => {
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        apiRateLimitMonitorEnabled={true}
      />,
    );
    await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    await userEvent.click(screen.getByLabelText("APIレート制限"));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // isMobileがtrueとしてApiRateLimitIndicatorへ伝搬していれば
    // オーバーレイ要素が描画され、クリックで閉じるはず
    const overlay = document.querySelector(
      `.${apiRateLimitIndicatorStyles.overlay}`,
    );
    expect(overlay).not.toBeNull();
    await userEvent.click(overlay as Element);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  describe("アクションボタンの SVG アイコン", () => {
    it("ツイートボタンに pencil SVG が表示される", () => {
      const { container } = render(
        <MobileTabBar {...defaultProps} columns={[]} />,
      );
      expect(
        container
          .querySelector('[title="ツイートを作成"]')
          ?.querySelector('[data-testid="icon-pencil"]'),
      ).toBeInTheDocument();
    });

    it("展開後の URL ポップアップボタンに link SVG が表示される", async () => {
      const { container } = render(
        <MobileTabBar {...defaultProps} columns={[]} />,
      );
      await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      expect(
        container
          .querySelector('[title="URLをポップアップで開く"]')
          ?.querySelector('[data-testid="icon-link"]'),
      ).toBeInTheDocument();
    });

    it("展開後の設定ボタンに settings SVG が表示される", async () => {
      const { container } = render(
        <MobileTabBar {...defaultProps} columns={[]} />,
      );
      await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      expect(
        container
          .querySelector('[title="アプリ設定"]')
          ?.querySelector('[data-testid="icon-settings"]'),
      ).toBeInTheDocument();
    });

    it("展開後のアカウント管理ボタンに person SVG が表示される", async () => {
      const { container } = render(
        <MobileTabBar {...defaultProps} columns={[]} />,
      );
      await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      expect(
        container
          .querySelector('[title="アカウント管理"]')
          ?.querySelector('[data-testid="icon-person"]'),
      ).toBeInTheDocument();
    });

    it("展開後のカラム追加ボタンに plus SVG が表示される", async () => {
      const { container } = render(
        <MobileTabBar {...defaultProps} columns={[]} />,
      );
      await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      expect(
        container
          .querySelector('[title="カラムを追加"]')
          ?.querySelector('[data-testid="icon-plus"]'),
      ).toBeInTheDocument();
    });
  });

  describe("開閉ボタンの SVG アイコン", () => {
    it("折りたたみ時は開閉ボタンに chevron-left SVG が表示され chevron-right は無い", () => {
      render(<MobileTabBar {...defaultProps} columns={[]} />);
      const toggle = screen.getByTitle("メニュー表示の切り替え");
      expect(
        toggle.querySelector('[data-testid="icon-chevron-left"]'),
      ).toBeInTheDocument();
      expect(
        toggle.querySelector('[data-testid="icon-chevron-right"]'),
      ).not.toBeInTheDocument();
    });

    it("開閉ボタンをクリックすると chevron-right SVG に切り替わり chevron-left は無くなる", async () => {
      render(<MobileTabBar {...defaultProps} columns={[]} />);
      await userEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      const toggle = screen.getByTitle("メニュー表示の切り替え");
      expect(
        toggle.querySelector('[data-testid="icon-chevron-right"]'),
      ).toBeInTheDocument();
      expect(
        toggle.querySelector('[data-testid="icon-chevron-left"]'),
      ).not.toBeInTheDocument();
    });

    it("開閉ボタンに文字の « » が含まれない", async () => {
      render(<MobileTabBar {...defaultProps} columns={[]} />);
      const toggle = screen.getByTitle("メニュー表示の切り替え");
      expect(toggle).not.toHaveTextContent(/[«»]/);
      await userEvent.click(toggle);
      expect(toggle).not.toHaveTextContent(/[«»]/);
    });
  });

  describe("タブのダブルタップ検出", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("同一タブを300ms以内に2回クリックすると onDoubleTapColumn が列IDで呼ばれる", () => {
      vi.useFakeTimers();
      const onDoubleTapColumn = vi.fn();
      render(
        <MobileTabBar
          {...defaultProps}
          columns={[col1]}
          onDoubleTapColumn={onDoubleTapColumn}
        />,
      );
      const tab = screen.getByText("ホーム");
      fireEvent.click(tab);
      vi.advanceTimersByTime(100);
      fireEvent.click(tab);
      expect(onDoubleTapColumn).toHaveBeenCalledWith("col-1");
    });

    it("同一タブを300ms以内に2回クリックしたとき、2回目では onSelectColumn は呼ばれない", () => {
      vi.useFakeTimers();
      const onSelect = vi.fn();
      render(
        <MobileTabBar
          {...defaultProps}
          columns={[col1]}
          onSelectColumn={onSelect}
        />,
      );
      const tab = screen.getByText("ホーム");
      fireEvent.click(tab);
      vi.advanceTimersByTime(100);
      fireEvent.click(tab);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("300ms以上間隔を空けて2回クリックしても onDoubleTapColumn は呼ばれない（通常の2回の選択として扱われる）", () => {
      vi.useFakeTimers();
      const onDoubleTapColumn = vi.fn();
      const onSelect = vi.fn();
      render(
        <MobileTabBar
          {...defaultProps}
          columns={[col1]}
          onDoubleTapColumn={onDoubleTapColumn}
          onSelectColumn={onSelect}
        />,
      );
      const tab = screen.getByText("ホーム");
      fireEvent.click(tab);
      vi.advanceTimersByTime(400);
      fireEvent.click(tab);
      expect(onDoubleTapColumn).not.toHaveBeenCalled();
      expect(onSelect).toHaveBeenCalledTimes(2);
    });

    it("異なるタブを連続でクリックしてもダブルタップとして扱われない", () => {
      vi.useFakeTimers();
      const onDoubleTapColumn = vi.fn();
      render(
        <MobileTabBar
          {...defaultProps}
          columns={[col1, col2]}
          onDoubleTapColumn={onDoubleTapColumn}
        />,
      );
      fireEvent.click(screen.getByText("ホーム"));
      vi.advanceTimersByTime(50);
      fireEvent.click(screen.getByText("通知"));
      expect(onDoubleTapColumn).not.toHaveBeenCalled();
    });
  });
});

describe("MobileTabBar アクセシビリティ", () => {
  it("折りたたみ時も展開後もすべての操作要素がアクセシブルネームを持つ", async () => {
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1, col2]} />,
    );
    expectAccessibleControls(container);

    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    expectAccessibleControls(container);
    expect(screen.getByRole("button", { name: "APIレート制限" })).toBeVisible();
  });

  it("タブバーが名前付きのナビゲーションランドマークになる", () => {
    render(<MobileTabBar {...defaultProps} columns={[col1, col2]} />);
    expect(
      screen.getByRole("navigation", { name: "カラムのタブ" }),
    ).toBeInTheDocument();
  });

  it("選択中のタブだけが aria-current で現在地として伝わる", () => {
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1, col2]}
        activeColumnId="col-2"
      />,
    );
    const current = screen
      .getAllByRole("button")
      .filter((el) => el.getAttribute("aria-current") === "true");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("通知");
    expect(
      screen.getByText("ホーム").closest("[role=button]"),
    ).not.toHaveAttribute("aria-current");
  });

  it("メニューの開閉ボタンが開閉状態を aria-expanded で伝える", async () => {
    render(<MobileTabBar {...defaultProps} columns={[col1]} />);
    const toggle = screen.getByRole("button", {
      name: "メニュー表示の切り替え",
    });
    expect(toggle).toHaveAttribute("aria-label", "メニュー表示の切り替え");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("操作ボタンはすべて type=button でフォーム送信を起こさない", async () => {
    render(<MobileTabBar {...defaultProps} columns={[col1]} />);
    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    const buttons = screen
      .getAllByRole("button")
      .filter((el) => el.tagName === "BUTTON");
    expect(buttons.length).toBeGreaterThan(4);
    for (const button of buttons) {
      expect(button).toHaveAttribute("type", "button");
    }
  });

  it("スワイプの矢印は装飾なので支援技術から隠される", () => {
    const { container } = render(
      <MobileTabBar
        {...defaultProps}
        columns={[col1]}
        swipeState={{ direction: "left", phase: "progress" }}
      />,
    );
    const arrow = container.querySelector('[aria-hidden="true"]');
    expect(arrow).toHaveTextContent("›");
  });
});

// jsdom にはレイアウトが無いため、メニュー列の寸法とスクロール位置をモックする
function mockMenuLayout(scrollWidth: number, clientWidth: number) {
  const scrollLefts = new WeakMap<Element, number>();
  const isMenu = (el: Element) =>
    el.className.includes("menu") && !el.className.includes("menuWrap");
  const original = {
    scrollWidth: Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollWidth",
    ),
    clientWidth: Object.getOwnPropertyDescriptor(
      Element.prototype,
      "clientWidth",
    ),
    scrollLeft: Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollLeft",
    ),
  };
  Object.defineProperty(Element.prototype, "scrollWidth", {
    configurable: true,
    get(this: Element) {
      return isMenu(this) ? scrollWidth : 0;
    },
  });
  Object.defineProperty(Element.prototype, "clientWidth", {
    configurable: true,
    get(this: Element) {
      return isMenu(this) ? clientWidth : 0;
    },
  });
  Object.defineProperty(Element.prototype, "scrollLeft", {
    configurable: true,
    get(this: Element) {
      return scrollLefts.get(this) ?? 0;
    },
    set(this: Element, value: number) {
      scrollLefts.set(this, value);
    },
  });
  return () => {
    for (const [key, desc] of Object.entries(original)) {
      if (desc) Object.defineProperty(Element.prototype, key, desc);
      else
        delete (Element.prototype as unknown as Record<string, unknown>)[key];
    }
  };
}

function getMenu(container: HTMLElement): HTMLElement {
  const menu = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.className.includes("menu") && !el.className.includes("menuWrap"),
  );
  if (!menu) throw new Error("メニュー列が見つかりません");
  return menu;
}

describe("MobileTabBar メニューの溢れ表示", () => {
  let restoreLayout: (() => void) | null = null;
  afterEach(() => {
    restoreLayout?.();
    restoreLayout = null;
  });

  it("展開するとメニューが末尾までスクロールされる", async () => {
    restoreLayout = mockMenuLayout(600, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    const menu = getMenu(container);
    expect(menu.scrollLeft).toBe(0);
    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    expect(menu.scrollLeft).toBe(600);
  });

  it("折りたたむとメニューが先頭へ戻る", async () => {
    restoreLayout = mockMenuLayout(600, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    const toggle = screen.getByRole("button", {
      name: "メニュー表示の切り替え",
    });
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(getMenu(container).scrollLeft).toBe(0);
  });

  it("隠れているボタンがある側にだけフェードが表示される", async () => {
    restoreLayout = mockMenuLayout(600, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    // 展開前は先頭にいて続きがあるので右端のみ
    expect(container.querySelector('[data-fade="end"]')).not.toBeNull();
    expect(container.querySelector('[data-fade="start"]')).toBeNull();
    // 展開すると末尾までスクロールされ、左端のみになる
    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    expect(container.querySelector('[data-fade="start"]')).not.toBeNull();
    expect(container.querySelector('[data-fade="end"]')).toBeNull();
  });

  it("ボタンが収まるときはフェードが表示されない", async () => {
    restoreLayout = mockMenuLayout(300, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    expect(container.querySelector("[data-fade]")).toBeNull();
  });

  it("スクロールするとフェードの表示側が切り替わる", async () => {
    restoreLayout = mockMenuLayout(600, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "メニュー表示の切り替え" }),
    );
    const menu = getMenu(container);
    menu.scrollLeft = 0;
    fireEvent.scroll(menu);
    await waitFor(() => {
      expect(container.querySelector('[data-fade="start"]')).toBeNull();
      expect(container.querySelector('[data-fade="end"]')).not.toBeNull();
    });
  });

  it("フェードは装飾なので支援技術から隠される", () => {
    restoreLayout = mockMenuLayout(600, 300);
    const { container } = render(
      <MobileTabBar {...defaultProps} columns={[col1]} />,
    );
    expect(container.querySelector("[data-fade]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });
});

describe("MobileTabBar 表示言語", () => {
  const englishAccount: Account = { ...acc1, label: "Main account" };
  const englishColumns: Column[] = [
    col1,
    col2,
    { ...col1, id: "col-3", order: 2, pageType: "search" },
    { ...col1, id: "col-4", order: 3, pageType: "list" },
    { ...col1, id: "col-5", order: 4, pageType: "custom" },
    { ...col1, id: "col-6", order: 5, pageType: "compose" },
    {
      ...col1,
      id: "col-7",
      order: 6,
      pageType: "external",
      customUrl: "https://example.com/x",
    },
  ];

  it("表示言語が英語のときモバイルのタブバーに日本語の文言が表示されない", async () => {
    await i18n.changeLanguage("en");
    const props = {
      ...defaultProps,
      accounts: [englishAccount],
      columns: englishColumns,
      // APIレート制限表示の文言は別領域の移行対象のため、ここでは描画しない
      apiRateLimitMonitorEnabled: false,
      swipeState: { direction: "left", phase: "progress" } as const,
    };
    const { container } = render(<MobileTabBar {...props} />);
    expectNoJapanese(container);
    expect(screen.getByText("Notifications")).toBeInTheDocument();
    expect(screen.getByText("External: example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("Compose post")).toBeInTheDocument();

    await userEvent.click(screen.getByTitle("Toggle menu"));
    expectNoJapanese(container);
    expect(screen.getByLabelText("Open URL in popup")).toBeInTheDocument();
    expect(screen.getByLabelText("App settings")).toBeInTheDocument();
    expect(screen.getByLabelText("Manage accounts")).toBeInTheDocument();
    expect(screen.getByLabelText("Add column")).toBeInTheDocument();
  });

  it("タブバーを開いたまま表示言語を切り替えると開いている画面の文言も切り替わる", async () => {
    render(<MobileTabBar {...defaultProps} columns={[col1, col2]} />);
    expect(screen.getByText("通知")).toBeInTheDocument();
    expect(screen.getByLabelText("ツイートを作成")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });

    expect(screen.getByText("Notifications")).toBeInTheDocument();
    expect(screen.getByLabelText("Compose post")).toBeInTheDocument();
    expect(screen.queryByText("通知")).not.toBeInTheDocument();
  });

  it("自動更新の停止中のアカウントが無いときは停止中の表示が出ない", () => {
    render(<MobileTabBar {...defaultProps} columns={[]} />);
    expect(
      screen.queryByRole("button", { name: "自動更新の停止中の内容" }),
    ).not.toBeInTheDocument();
  });

  it("自動停止中のアカウントがあるとメニューを展開しなくても停止中の表示が出て開閉が通知される", async () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 60_000, reason: "denied" } },
      );
    const onAutoReloadPausePopoverOpenChange = vi.fn();
    render(
      <MobileTabBar
        {...defaultProps}
        columns={[]}
        apiRateLimitMonitorEnabled={false}
        onAutoReloadPausePopoverOpenChange={onAutoReloadPausePopoverOpenChange}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "自動更新の停止中の内容" }),
    );
    expect(onAutoReloadPausePopoverOpenChange).toHaveBeenCalledWith(true);
  });
});

// jsdom にはレイアウトが無いため、タブ一覧とタブの位置・スクロール位置をモックする
function mockTabsLayout() {
  const scrollLefts = new WeakMap<Element, number>();
  const originalRect = Element.prototype.getBoundingClientRect;
  const originalScrollLeft = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollLeft",
  );
  const rect = (left: number, right: number): DOMRect =>
    ({
      left,
      right,
      top: 0,
      bottom: 40,
      width: right - left,
      height: 40,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.className.includes("tabs")) return rect(0, 300);
    const parent = this.parentElement;
    const index = parent ? Array.from(parent.children).indexOf(this) : 0;
    const scrollLeft = parent ? (scrollLefts.get(parent) ?? 0) : 0;
    return rect(index * 150 - scrollLeft, index * 150 + 150 - scrollLeft);
  };
  Object.defineProperty(Element.prototype, "scrollLeft", {
    configurable: true,
    get(this: Element) {
      return scrollLefts.get(this) ?? 0;
    },
    set(this: Element, value: number) {
      scrollLefts.set(this, value);
    },
  });
  return () => {
    Element.prototype.getBoundingClientRect = originalRect;
    if (originalScrollLeft)
      Object.defineProperty(
        Element.prototype,
        "scrollLeft",
        originalScrollLeft,
      );
    else
      delete (Element.prototype as unknown as Record<string, unknown>)
        .scrollLeft;
  };
}

function getTabs(container: HTMLElement): HTMLElement {
  const tabs = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.className.includes("tabs"),
  );
  if (!tabs) throw new Error("タブ一覧が見つかりません");
  return tabs;
}

describe("MobileTabBar 選択中タブの表示", () => {
  const col3: Column = {
    ...col1,
    id: "col-3",
    pageType: "search",
    order: 2,
    gridCol: 3,
  };
  const columns = [col1, col2, col3];
  let restoreLayout: (() => void) | null = null;
  afterEach(() => {
    restoreLayout?.();
    restoreLayout = null;
  });

  it("起動時に画面外の選択中タブが見える位置までスクロールされる", () => {
    restoreLayout = mockTabsLayout();
    const { container } = render(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-3"
      />,
    );
    expect(getTabs(container).scrollLeft).toBe(150);
  });

  it("選択中のカラムが画面外のタブに変わるとスクロールされる", () => {
    restoreLayout = mockTabsLayout();
    const { container, rerender } = render(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-1"
      />,
    );
    expect(getTabs(container).scrollLeft).toBe(0);
    rerender(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-3"
      />,
    );
    expect(getTabs(container).scrollLeft).toBe(150);
  });

  it("選択中のタブが左側に隠れているときは左へスクロールされる", () => {
    restoreLayout = mockTabsLayout();
    const { container, rerender } = render(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-2"
      />,
    );
    getTabs(container).scrollLeft = 150;
    rerender(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-1"
      />,
    );
    expect(getTabs(container).scrollLeft).toBe(0);
  });

  it("選択中のタブがすでに見えているときはスクロールしない", () => {
    restoreLayout = mockTabsLayout();
    const { container } = render(
      <MobileTabBar
        {...defaultProps}
        columns={columns}
        activeColumnId="col-2"
      />,
    );
    expect(getTabs(container).scrollLeft).toBe(0);
  });
});
