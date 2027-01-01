import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Column, GlobalSettings } from "../../types";
import { AppSettingsPanel } from "./AppSettingsPanel";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => "windows",
}));

const mockStoreState = {
  isMobile: false,
  accounts: [] as Account[],
  settingsSaveBlocked: false,
  savePreset: vi.fn(),
  loadPreset: vi.fn(),
  deletePreset: vi.fn(),
};

vi.mock("../../store/useAppStore", () => ({
  useAppStore: vi.fn((selector?: (s: unknown) => unknown) =>
    selector ? selector(mockStoreState) : mockStoreState,
  ),
}));

const baseGlobalSettings: GlobalSettings = {
  theme: "dark",
  customCSS: "",
  windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
  defaultAutoReloadEnabled: true,
  defaultAutoReloadInterval: 600,
  defaultShowCountdown: true,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: true,
  defaultShowCustomMenu: false,
  defaultScrollPosRestoreEnabled: false,
  defaultColumnCustomCSS: "",
  popupEscCloseEnabled: true,
  composeKeepOpen: true,
  videoAutoPlayStopEnabled: true,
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
  hideAdEnabled: true,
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
const columns: Column[] = [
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

const defaultProps = {
  settings: baseGlobalSettings,
  columns,
  accounts: [],
  onApply: vi.fn(),
  onApplyLayout: vi.fn(),
  onApplyColumnDefaults: vi.fn(),
  onReloadAllWebviews: vi.fn(),
  onLoadPreset: vi.fn().mockResolvedValue(undefined),
  onReplaceColumnsAndRecreate: vi.fn().mockResolvedValue(undefined),
  onExtensionsChanged: vi.fn(),
  extensionPageAccountId: "acc-1" as string | null,
  appVersion: "0.1.1",
  updateChecking: false,
  updateManualResult: "idle" as const,
  onCheckUpdate: vi.fn(),
  onOpenOfficialSettings: vi.fn(),
  onClose: vi.fn(),
  pendingDataDirectoryDeletionCount: 0,
  onRetryDataDirectoryDeletion: vi.fn().mockResolvedValue({ remaining: 0 }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockStoreState.isMobile = false;
});

describe("AppSettingsPanel カラム配置の吹き出し", () => {
  const openPopover = () => {
    render(<AppSettingsPanel {...defaultProps} />);
    fireEvent.click(
      within(screen.getByRole("navigation")).getByRole("button", {
        name: /^カラム配置/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "IT" }));
    return screen.getByRole("dialog", { name: "ITの設定" });
  };

  const expectOnlyPopoverClosed = () => {
    expect(
      screen.queryByRole("dialog", { name: "ITの設定" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "アプリ設定" }),
    ).toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  };

  it("Esc を押すと吹き出しだけが閉じ、設定画面は開いたままになる", () => {
    openPopover();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expectOnlyPopoverClosed();
  });

  it("吹き出しの外を押すと吹き出しだけが閉じ、開いたカードへフォーカスが戻る", () => {
    openPopover();

    fireEvent.click(screen.getByTestId("popover-backdrop"));

    expectOnlyPopoverClosed();
    expect(screen.getByRole("button", { name: "IT" })).toHaveFocus();
  });
});

type PanelProps = Partial<React.ComponentProps<typeof AppSettingsPanel>>;

const renderPanel = (props: PanelProps = {}) =>
  render(<AppSettingsPanel {...defaultProps} {...props} />);

const categoryItem = (label: string) =>
  (mockStoreState.isMobile
    ? screen
    : within(screen.getByRole("navigation"))
  ).getByRole("button", { name: new RegExp(`^${label}`) });
const openCategory = (label: string) => fireEvent.click(categoryItem(label));
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const button = (name: string) => screen.getByRole("button", { name });
const card = (name: string) => screen.getByRole("button", { name });
const lane = (col: number) => screen.getByTestId(`lane-${col}`);
const cardNames = (area: HTMLElement) =>
  Array.from(area.querySelectorAll("[data-card-id]")).map((el) =>
    el.getAttribute("aria-label"),
  );
const confirmDialog = () =>
  screen.queryByRole("dialog", { name: "未適用の変更があります" });
const appliedColumns = () => {
  const applied = defaultProps.onApplyLayout.mock.calls[0][0] as Column[];
  return (id: string) => applied.find((c) => c.id === id)!;
};

/** 「ホーム」を割り当て解除してから、列3の「＋」で列3の一番下へ移す */
const moveHomeToLane3 = () => {
  press("ホーム");
  press("割り当て解除");
  press("列3に割り当て");
  press("ホーム");
};

const changeThemeToLight = () => {
  openCategory("表示");
  fireEvent.click(screen.getByRole("checkbox", { name: "テーマを変更する" }));
  press("ライト");
};

const expectNoUnappliedChanges = () => {
  expect(categoryItem("カラム配置")).not.toHaveAccessibleName(
    /未適用の変更あり/,
  );
  expect(screen.queryByText(/^変更 \d+件$/)).not.toBeInTheDocument();
  expect(button("元に戻す")).toBeDisabled();
};

describe("AppSettingsPanel カラム配置の未適用表示", () => {
  beforeEach(() => {
    renderPanel();
    openCategory("カラム配置");
  });

  it("変更が無いときは未適用の印と件数が無く、元に戻すは押せず、キャンセルと適用が表示される", () => {
    expectNoUnappliedChanges();
    expect(button("キャンセル")).toBeEnabled();
    expect(button("適用")).toBeEnabled();
    expect(screen.queryByText("変更")).not.toBeInTheDocument();
  });

  it("変更したカラムには印と元の位置が表示され、件数とナビの印が出る", () => {
    moveHomeToLane3();

    expect(cardNames(lane(3))).toEqual(["IT", "ホーム"]);
    expect(card("ホーム")).toHaveTextContent("変更");
    expect(card("ホーム")).toHaveTextContent("列1 1行目");
    expect(card("ホーム")).toHaveAccessibleDescription(/^変更 列1 1行目 /);
    expect(card("IT")).not.toHaveTextContent("変更");
    expect(screen.getByText("変更 1件")).toBeInTheDocument();
    expect(categoryItem("カラム配置")).toHaveAccessibleName(/未適用の変更あり/);
  });

  it("開いた時点で未割当だったカラムを割り当てると元の位置は「未割当」になる", () => {
    cleanup();
    renderPanel({
      columns: [...columns, column("search", 0, 0, { label: "検索" })],
    });
    openCategory("カラム配置");

    press("列1に割り当て");
    press("検索");

    expect(card("検索")).toHaveAccessibleDescription(/^変更 未割当 /);
  });

  it("高さだけを変えたカラムには印を付けるが元の位置は表示しない", () => {
    press("通知");
    fireEvent.change(screen.getByRole("spinbutton", { name: "高さの値" }), {
      target: { value: "40" },
    });

    expect(card("通知")).toHaveAccessibleDescription(/^40% 変更 /);
    expect(screen.getByText("変更 1件")).toBeInTheDocument();
  });

  it("空の列を追加しただけでは変更にならない", () => {
    press("列を追加");

    expectNoUnappliedChanges();
  });

  it("元に戻すを押すと開いた時点の配置に戻り、印が消えて画面は開いたままになる", () => {
    moveHomeToLane3();

    press("元に戻す");

    expect(cardNames(lane(1))).toEqual(["ホーム"]);
    expect(cardNames(lane(3))).toEqual(["IT"]);
    expectNoUnappliedChanges();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "アプリ設定" }),
    ).toBeInTheDocument();
  });

  it("元に戻すを押すと割当先の選択も解除される", () => {
    press("ホーム");
    press("割り当て解除");
    press("列3に割り当て");

    press("元に戻す");

    expect(
      screen.queryByText(/に割り当てるカラムを選んでください/),
    ).not.toBeInTheDocument();
    expect(button("列3に割り当て")).toHaveAttribute("aria-pressed", "false");
  });

  it("別のカテゴリへ切り替えて戻っても編集が残り、その間もキャンセルと適用が表示される", () => {
    moveHomeToLane3();

    openCategory("このアプリについて");

    expect(button("キャンセル")).toBeInTheDocument();
    expect(button("適用")).toBeInTheDocument();
    expect(screen.getByText("変更 1件")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "元に戻す" }),
    ).not.toBeInTheDocument();

    openCategory("カラム配置");

    expect(cardNames(lane(3))).toEqual(["IT", "ホーム"]);
  });
});

describe("AppSettingsPanel カラム配置の適用", () => {
  it("適用すると配置と他のカテゴリの変更がまとめて反映され、画面が閉じる", () => {
    renderPanel();
    openCategory("カラム配置");
    moveHomeToLane3();
    changeThemeToLight();

    press("適用");

    expect(appliedColumns()("home")).toMatchObject({ gridCol: 3, gridRow: 2 });
    expect(defaultProps.onApply).toHaveBeenCalledWith(
      expect.objectContaining({ theme: "light" }),
    );
    expect(defaultProps.onApplyLayout.mock.invocationCallOrder[0]).toBeLessThan(
      defaultProps.onApply.mock.invocationCallOrder[0],
    );
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });

  it("配置だけの変更では全体設定を適用しない", () => {
    renderPanel();
    openCategory("カラム配置");
    moveHomeToLane3();

    press("適用");

    expect(defaultProps.onApplyLayout).toHaveBeenCalledTimes(1);
    expect(defaultProps.onApply).not.toHaveBeenCalled();
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });

  it("適用は位置と高さだけを反映し、適用時点のカラムの他の設定は保たれる", () => {
    const { rerender } = renderPanel();
    openCategory("カラム配置");
    moveHomeToLane3();
    const defaults = { ...baseSettings, autoReloadInterval: 600 };

    rerender(
      <AppSettingsPanel
        {...defaultProps}
        columns={columns.map((c) => ({ ...c, settings: defaults }))}
      />,
    );
    press("適用");

    expect(appliedColumns()("home")).toMatchObject({
      gridCol: 3,
      gridRow: 2,
      settings: defaults,
    });
    expect(appliedColumns()("it").settings).toEqual(defaults);
  });

  it("配置に変更が無ければ適用してもカラムは書き換わらない", () => {
    renderPanel();
    changeThemeToLight();

    press("適用");

    expect(defaultProps.onApply).toHaveBeenCalledTimes(1);
    expect(defaultProps.onApplyLayout).not.toHaveBeenCalled();
  });

  it("未割当があると適用できず、どのカテゴリでも理由が表示される", () => {
    renderPanel();
    openCategory("カラム配置");

    press("列3を削除");

    const reason = "未割当が1件あるため適用できません";
    expect(button("適用")).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();

    openCategory("表示");

    expect(button("適用")).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  it("未割当がある間は入力欄の Enter でも何も反映されない", () => {
    renderPanel();
    openCategory("カラム配置");
    press("列3を削除");
    changeThemeToLight();

    fireEvent.submit(
      screen
        .getByRole("checkbox", { name: "テーマを変更する" })
        .closest("form")!,
    );

    expect(defaultProps.onApply).not.toHaveBeenCalled();
    expect(defaultProps.onApplyLayout).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("他のカテゴリに入力エラーがあると何も反映されず、そのカテゴリが表示される", () => {
    renderPanel();
    openCategory("カラム配置");
    moveHomeToLane3();
    openCategory("閲覧・フィルタ");
    fireEvent.change(
      screen.getByRole("textbox", { name: "グローバルNGワード" }),
      { target: { value: "/(/" } },
    );
    openCategory("カラム配置");

    press("適用");

    expect(categoryItem("閲覧・フィルタ")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(defaultProps.onApply).not.toHaveBeenCalled();
    expect(defaultProps.onApplyLayout).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("キャンセルは確認せず、何も反映せずに閉じる", () => {
    renderPanel();
    openCategory("カラム配置");
    moveHomeToLane3();

    press("キャンセル");

    expect(confirmDialog()).not.toBeInTheDocument();
    expect(defaultProps.onApplyLayout).not.toHaveBeenCalled();
    expect(defaultProps.onApply).not.toHaveBeenCalled();
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("AppSettingsPanel カラム配置の変更がある状態で閉じる", () => {
  it.each([
    ["✕ を押す", () => press("閉じる"), defaultProps.onClose],
    [
      "Esc を押す",
      () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }),
      defaultProps.onClose,
    ],
    [
      "「公式設定を開く」を押す",
      () => {
        openCategory("閲覧・フィルタ");
        press("公式設定を開く");
      },
      defaultProps.onOpenOfficialSettings,
    ],
  ])(
    "%sと確認が表示され、破棄を選ぶと元の操作が行われる",
    (_name, leave, expected) => {
      renderPanel();
      openCategory("カラム配置");
      moveHomeToLane3();

      leave();

      expect(confirmDialog()).toBeInTheDocument();
      expect(defaultProps.onClose).not.toHaveBeenCalled();
      expect(defaultProps.onOpenOfficialSettings).not.toHaveBeenCalled();

      press("破棄して閉じる");

      expect(expected).toHaveBeenCalledTimes(1);
      expect(defaultProps.onApplyLayout).not.toHaveBeenCalled();
    },
  );

  it("配置に変更が無ければ「公式設定を開く」は確認せずに開く", () => {
    renderPanel();
    openCategory("閲覧・フィルタ");

    press("公式設定を開く");

    expect(confirmDialog()).not.toBeInTheDocument();
    expect(defaultProps.onOpenOfficialSettings).toHaveBeenCalledTimes(1);
  });
});

describe("AppSettingsPanel Android のカラム配置", () => {
  it("並び順を入れ替えると下部の欄と未適用の印が出て、戻って開き直しても順序が残る", () => {
    mockStoreState.isMobile = true;
    renderPanel();
    openCategory("カラム配置");

    fireEvent.click(screen.getAllByRole("button", { name: "下へ" })[0]);

    expect(screen.getByText(/^変更 \d+件$/)).toBeInTheDocument();
    expect(button("元に戻す")).toBeEnabled();
    expect(button("キャンセル")).toBeInTheDocument();
    expect(button("適用")).toBeEnabled();

    press("戻る");

    expect(categoryItem("カラム配置")).toHaveAccessibleName(/未適用の変更あり/);
    expect(button("適用")).toBeInTheDocument();

    openCategory("カラム配置");

    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("main / 通知");
  });
});

describe("AppSettingsPanel カラム配置のドラッグ中の Esc", () => {
  const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
  const keyDown = (element: Element, code: string) =>
    fireEvent.keyDown(element, {
      code,
      key: code === "Space" ? " " : code,
    });

  /** 「IT」を掴んで左の列へ運んでいる状態にする */
  const startDragging = async () => {
    renderPanel();
    openCategory("カラム配置");
    card("IT").focus();
    keyDown(card("IT"), "Space");
    await tick();
    keyDown(card("IT"), "ArrowLeft");
  };

  it("ドラッグだけが取り消され、設定画面は開いたままになる", async () => {
    await startDragging();

    keyDown(card("IT"), "Escape");
    await tick();

    expect(cardNames(lane(3))).toEqual(["IT"]);
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(confirmDialog()).not.toBeInTheDocument();
  });

  it("ドラッグ中に届く cancel イベントでも閉じない", async () => {
    await startDragging();

    fireEvent(
      screen.getByRole("dialog", { name: "アプリ設定" }),
      new Event("cancel", { cancelable: true }),
    );

    expect(defaultProps.onClose).not.toHaveBeenCalled();
    keyDown(card("IT"), "Escape");
    await tick();
  });

  it("ドラッグを終えた後の Esc は設定画面を閉じる", async () => {
    await startDragging();
    keyDown(card("IT"), "Escape");
    await tick();

    keyDown(card("IT"), "Escape");

    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("AppSettingsPanel ナビの畳み込み", () => {
  const originalWidth = window.innerWidth;
  const setWidth = (value: number) => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value,
    });
  };
  const resizeTo = (value: number) => {
    act(() => {
      setWidth(value);
      window.dispatchEvent(new Event("resize"));
    });
  };
  const WIDE = 56 * 16;
  const NARROW = 55.9 * 16;

  beforeEach(() => setWidth(NARROW));
  afterEach(() => setWidth(originalWidth));

  const menuButton = () =>
    screen.getByRole("button", { expanded: false, name: /^表示/ });
  const openMenu = () => {
    fireEvent.click(
      screen
        .getAllByRole("button")
        .find((b) => b.getAttribute("aria-haspopup") === "dialog")!,
    );
    return screen.getByRole("dialog", { name: "設定のカテゴリ" });
  };
  const menu = () => screen.queryByRole("dialog", { name: "設定のカテゴリ" });
  const menuItem = (name: RegExp) =>
    within(menu()!).getByRole("button", { name });
  const triggerButton = () =>
    screen
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-haspopup") === "dialog")!;

  it("幅が 56rem なら左側のナビを表示し、カテゴリボタンは出さない", () => {
    setWidth(WIDE);
    renderPanel();

    expect(
      screen.getByRole("navigation", { name: "設定のカテゴリ" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { expanded: false }),
    ).not.toBeInTheDocument();
  });

  it("幅が 55.9rem ならナビを隠し、ヘッダーに現在のカテゴリ名のボタンを出して初期フォーカスを当てる", () => {
    renderPanel();

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
    expect(screen.getByRole("region", { name: "表示" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 3, name: "表示" }),
    ).not.toBeInTheDocument();
  });

  it("カテゴリボタンから分類付きの一覧を開き、選ぶと切り替わって一覧が閉じる", () => {
    renderPanel();

    const list = openMenu();
    expect(within(list).getByRole("navigation")).toBeInTheDocument();
    expect(menuItem(/^表示/)).toHaveFocus();
    fireEvent.click(menuItem(/^メディア/));

    expect(menu()).not.toBeInTheDocument();
    expect(triggerButton()).toHaveAccessibleName("メディア");
    expect(triggerButton()).toHaveFocus();
    expect(
      screen.getByRole("region", { name: "メディア" }),
    ).toBeInTheDocument();
  });

  it("一覧で矢印キーを使うとカテゴリが切り替わるが一覧は開いたままになる", () => {
    renderPanel();
    openMenu();

    fireEvent.keyDown(menuItem(/^表示/), { key: "ArrowDown" });

    expect(menu()).toBeInTheDocument();
    expect(menuItem(/^閲覧・フィルタ/)).toHaveFocus();
    expect(triggerButton()).toHaveAccessibleName("閲覧・フィルタ");
  });

  it("Esc を押すと一覧だけが閉じ、ボタンへフォーカスが戻る", () => {
    renderPanel();
    openMenu();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(menu()).not.toBeInTheDocument();
    expect(triggerButton()).toHaveFocus();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("一覧の外を押すと一覧が閉じる", () => {
    renderPanel();
    openMenu();

    fireEvent.mouseDown(screen.getByRole("region"));

    expect(menu()).not.toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it("配置を変更するとカテゴリボタンと一覧のカラム配置に未適用の印が付く", () => {
    renderPanel();
    openMenu();
    fireEvent.click(menuItem(/^カラム配置/));
    expect(triggerButton()).not.toHaveAccessibleName(/未適用の変更あり/);

    moveHomeToLane3();

    expect(triggerButton()).toHaveAccessibleName(/未適用の変更あり/);
    openMenu();
    expect(menuItem(/^カラム配置/)).toHaveAccessibleName(/未適用の変更あり/);
  });

  it("入力エラーがあるとカテゴリボタンと一覧にエラーの印が付く", () => {
    renderPanel();
    openMenu();
    fireEvent.click(menuItem(/^閲覧・フィルタ/));
    fireEvent.change(
      screen.getByRole("textbox", { name: "グローバルNGワード" }),
      { target: { value: "/(/" } },
    );

    press("適用");

    expect(triggerButton()).toHaveAccessibleName(/入力エラーあり/);
    openMenu();
    expect(menuItem(/^閲覧・フィルタ/)).toHaveAccessibleName(/入力エラーあり/);
  });

  it("幅が変わって切り替わったとき、消えた要素のフォーカスは代わりの操作へ移る", () => {
    setWidth(WIDE);
    renderPanel();
    expect(categoryItem("表示")).toHaveFocus();

    resizeTo(NARROW);
    expect(menuButton()).toHaveFocus();

    resizeTo(WIDE);
    expect(categoryItem("表示")).toHaveFocus();
  });

  it("Android では幅が狭くてもカテゴリボタンを出さない", () => {
    mockStoreState.isMobile = true;
    renderPanel();

    expect(
      screen.queryByRole("button", { expanded: false }),
    ).not.toBeInTheDocument();
    expect(categoryItem("表示")).toBeInTheDocument();
  });
});
