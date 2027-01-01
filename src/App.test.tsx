import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { platform } from "@tauri-apps/plugin-os";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { expectNoJapanese } from "@/test-utils/japanese";
import App from "./App";
import { WEBVIEW_SCRIPTS } from "./constants/ipc";
import { resetColumnRebuildQueue } from "./hooks/columnRebuildQueue";
import { resetColumnBuildRegistry } from "./lib/columnBuildRegistry";
import { getHeaderHeight, getTopBarHeight } from "./lib/gridLayout";
import { buildColumnScaleScript } from "./services/columnScaleSync";
import { useAppStore } from "./store/useAppStore";
import type { Column, GlobalSettings } from "./types";
import { DEFAULT_GLOBAL_SETTINGS, DEFAULT_COLUMN_SETTINGS } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "windows"),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

// 実フックを素通しし、配線の検証に必要な箇所だけ差し替える
const hookSpies = vi.hoisted(() => ({
  jumpToColumnWhenReady: vi.fn(),
  addColumnResult: { value: undefined as boolean | undefined },
}));

vi.mock("./hooks/useColumnNavigation", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./hooks/useColumnNavigation")>();
  return {
    ...actual,
    useColumnNavigation: (
      args: Parameters<typeof actual.useColumnNavigation>[0],
    ) => ({
      ...actual.useColumnNavigation(args),
      jumpToColumnWhenReady: hookSpies.jumpToColumnWhenReady,
    }),
  };
});

vi.mock("./hooks/useColumns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./hooks/useColumns")>();
  return {
    ...actual,
    useColumns: () => {
      const result = actual.useColumns();
      const forced = hookSpies.addColumnResult.value;
      if (forced === undefined) return result;
      return { ...result, handleAddColumn: async () => forced };
    },
  };
});

const mockInvoke = vi.mocked(invoke);
const mockPlatform = vi.mocked(platform);

type MatchMediaListener = (e: { matches: boolean }) => void;

function installMatchMedia(matches: boolean) {
  const listeners = new Set<MatchMediaListener>();
  const mql = {
    matches,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, cb: MatchMediaListener) => listeners.add(cb),
    removeEventListener: (_: string, cb: MatchMediaListener) =>
      listeners.delete(cb),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => mql),
  );
  return {
    emit: (next: boolean) => {
      mql.matches = next;
      listeners.forEach((cb) => cb({ matches: next }));
    },
    listenerCount: () => listeners.size,
  };
}

const account = {
  id: "acc-1",
  label: "アカウントA",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const column: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: { ...DEFAULT_COLUMN_SETTINGS },
};

// 既存テストは日本語表示を前提にするため、OS ロケールに依存しないよう言語を固定する
const globalSettings: GlobalSettings = {
  ...DEFAULT_GLOBAL_SETTINGS,
  language: "ja",
};

// App のマウント時に走る load_settings が、テストで setState した状態をそのまま返すようにする。
// （load_settings が失敗すると保存ブロック＋通知ダイアログが出て、カラム位置の検証に影響するため）
function mockInvokeWithCurrentSettings() {
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd !== "load_settings") return undefined;
    const { accounts, columns, globalSettings } = useAppStore.getState();
    return {
      settings: { accounts, columns, globalSettings },
      loadFailed: false,
      backupPath: null,
    };
  });
}

const removableExternalColumn: Column = {
  ...column,
  id: "col-external",
  accountId: "acc-missing",
  pageType: "external",
  customUrl: "https://example.com",
};

const getRemoveCalls = () =>
  mockInvoke.mock.calls.filter((c) => c[0] === "remove_column_webview");

async function findRemoveColumnDialog() {
  return screen.findByRole("dialog", { name: "カラムの削除" });
}

function expectColumnKept(columnId: string) {
  expect(useAppStore.getState().columns.map((c) => c.id)).toContain(columnId);
  expect(getRemoveCalls()).toHaveLength(0);
}

async function expectColumnRemoved(columnId: string) {
  await waitFor(() => {
    expect(useAppStore.getState().columns.map((c) => c.id)).not.toContain(
      columnId,
    );
  });
  expect(getRemoveCalls()).toHaveLength(1);
}

// 前のテストで作り終えていないカラムの復元を、次のテストの復元が待たないようにする
beforeEach(() => {
  resetColumnRebuildQueue();
  resetColumnBuildRegistry();
});

describe("App (desktop)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [account],
      columns: [],
      globalSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  it("TopBarの操作ボタンが表示される", () => {
    render(<App />);
    expect(screen.getByTitle("カラムを追加 (Ctrl+N)")).toBeInTheDocument();
    expect(screen.getByTitle("ツイートを作成 (Ctrl+T)")).toBeInTheDocument();
    expect(
      screen.getByTitle("アカウント管理 (Ctrl+Shift+A)"),
    ).toBeInTheDocument();
  });

  it("カラム追加ボタンでAddColumnDialogが開く", () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("カラムを追加 (Ctrl+N)"));
    expect(screen.getByText("アカウントA")).toBeInTheDocument();
  });

  describe("カラム削除の確認", () => {
    beforeEach(() => {
      useAppStore.setState({ columns: [column] });
    });

    it("カラムヘッダーの閉じるボタンを押すと、カラム名を含む確認ダイアログが表示されカラムはまだ削除されない", async () => {
      render(<App />);
      mockInvoke.mockClear();

      fireEvent.click(screen.getByTitle("カラムを閉じる"));

      const dialog = await findRemoveColumnDialog();
      expect(dialog).toHaveTextContent(
        "「アカウントA - ホーム」を削除しますか？",
      );
      expectColumnKept("col-1");
    });

    it("ツールバーのカラム一覧でカラムを閉じると、カラム名を含む確認ダイアログが表示されカラムはまだ削除されない", async () => {
      useAppStore.setState({ topBarExpanded: true });
      render(<App />);
      mockInvoke.mockClear();

      // TopBar はカラムヘッダーより先に描画されるため、先頭が一覧側の閉じるボタン
      const buttons = screen.getAllByTitle("カラムを閉じる");
      expect(buttons).toHaveLength(2);
      fireEvent.click(buttons[0]);

      const dialog = await findRemoveColumnDialog();
      expect(dialog).toHaveTextContent(
        "「アカウントA - ホーム」を削除しますか？",
      );
      expectColumnKept("col-1");
    });

    it("カラム削除の確認ダイアログでは削除ボタンが危険操作の見た目になる", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      const dialog = await findRemoveColumnDialog();
      const button = within(dialog).getByRole("button", { name: "削除する" });
      expect(button.className).toContain("dangerBtn");
      expect(button.className).not.toContain("confirmBtn");
    });

    it("確認ダイアログで削除を押すとカラムが削除されダイアログが閉じる", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      await findRemoveColumnDialog();
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "削除する" }));

      await expectColumnRemoved("col-1");
      expect(
        screen.queryByRole("dialog", { name: "カラムの削除" }),
      ).not.toBeInTheDocument();
    });

    it("確認ダイアログでキャンセルするとカラムは残りダイアログが閉じる", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      await findRemoveColumnDialog();
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "カラムの削除" }),
        ).not.toBeInTheDocument();
      });
      expectColumnKept("col-1");
    });

    it("確認ダイアログでEscを押すとカラムは残りダイアログが閉じる", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      await findRemoveColumnDialog();
      mockInvoke.mockClear();

      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "カラムの削除" }),
        ).not.toBeInTheDocument();
      });
      expectColumnKept("col-1");
    });

    it("確認ダイアログの表示中はショートカットが効かず閉じると再び効く", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      await findRemoveColumnDialog();

      fireEvent.keyDown(window, { key: "b", ctrlKey: true });
      expect(useAppStore.getState().topBarExpanded).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
      fireEvent.keyDown(window, { key: "b", ctrlKey: true });
      expect(useAppStore.getState().topBarExpanded).toBe(true);
    });

    it("外部サイトカラムの確認ダイアログにはログイン情報などデータも削除される旨が表示される", async () => {
      useAppStore.setState({ columns: [removableExternalColumn] });
      render(<App />);

      fireEvent.click(screen.getByTitle("カラムを閉じる"));

      const dialog = await findRemoveColumnDialog();
      expect(dialog).toHaveTextContent(
        "ログイン情報などこのカラムのデータも削除されます",
      );
    });

    it("ホームカラムの確認ダイアログにはデータ削除の注意が表示されない", async () => {
      render(<App />);

      fireEvent.click(screen.getByTitle("カラムを閉じる"));

      const dialog = await findRemoveColumnDialog();
      expect(dialog).not.toHaveTextContent("ログイン情報");
    });

    it("確認ダイアログ表示中は全カラムWebViewが画面外へ退避される", async () => {
      render(<App />);
      fireEvent.click(screen.getByTitle("カラムを閉じる"));
      await findRemoveColumnDialog();

      await waitFor(() => {
        const resizeCalls = mockInvoke.mock.calls.filter(
          (c) =>
            c[0] === "resize_column_webview" &&
            (c[1] as any).bounds?.columnId === "col-1" &&
            (c[1] as any).bounds?.x === -9999,
        );
        expect(resizeCalls.length).toBeGreaterThan(0);
      });
    });
  });

  it("ダイアログを開くと全カラムWebViewが画面外へ退避される", async () => {
    useAppStore.setState({ columns: [column] });
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("カラムを追加 (Ctrl+N)"));

    await waitFor(() => {
      const resizeCalls = mockInvoke.mock.calls.filter(
        (c) => c[0] === "resize_column_webview",
      );
      expect(resizeCalls.length).toBeGreaterThan(0);
      expect((resizeCalls[0][1] as any).bounds).toMatchObject({
        columnId: "col-1",
        x: -9999,
      });
    });
  });

  it("アプリUIの表示サイズを変更するとカラムの表示位置が新しい倍率のTopBarとヘッダーの直下に移動する", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: false });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });
    // 復元完了（columnsRestored）の反映を待つ
    await act(async () => {});
    mockInvoke.mockClear();

    act(() => {
      useAppStore.getState().updateGlobalSettings({ uiScale: "xLarge" });
    });

    // xLarge は 20px 基準: TopBar 2rem(40px) + ヘッダー 2.25rem(45px)
    await waitFor(() => {
      const resizeCalls = mockInvoke.mock.calls.filter(
        (c) => c[0] === "resize_column_webview",
      );
      expect(resizeCalls.length).toBeGreaterThan(0);
      expect((resizeCalls[resizeCalls.length - 1][1] as any).bounds.y).toBe(85);
    });
  });

  it("TopBarを展開するとカラムの表示位置が待ち時間なしで展開後のTopBarの直下に移動する", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: false });
    render(<App />);
    // 起動時のカラム復元（非同期）が完了するのを待ってから、TopBar操作の効果だけを検証する
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("ツールバーを展開 (Ctrl+B)"));

    const expectedY = getTopBarHeight(true) + getHeaderHeight();
    await waitFor(
      () => {
        const resizeCalls = mockInvoke.mock.calls.filter(
          (c) => c[0] === "resize_column_webview",
        );
        expect(resizeCalls.length).toBeGreaterThan(0);
        expect((resizeCalls[0][1] as any).bounds).toMatchObject({
          columnId: "col-1",
          y: expectedY,
        });
      },
      { timeout: 100 },
    );
  });

  it("TopBarを折りたたむとカラムの表示位置が待ち時間なしで折りたたみ後のTopBarの直下に移動する", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: true });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("ツールバーを折りたたむ (Ctrl+B)"));

    const expectedY = getTopBarHeight(false) + getHeaderHeight();
    await waitFor(
      () => {
        const resizeCalls = mockInvoke.mock.calls.filter(
          (c) => c[0] === "resize_column_webview",
        );
        expect(resizeCalls.length).toBeGreaterThan(0);
        expect((resizeCalls[0][1] as any).bounds).toMatchObject({
          columnId: "col-1",
          y: expectedY,
        });
      },
      { timeout: 100 },
    );
  });

  it("キーボードショートカットでTopBarを開閉してもカラムの表示位置が待ち時間なしで追従する", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: false });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });
    mockInvoke.mockClear();

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });

    const expectedY = getTopBarHeight(true) + getHeaderHeight();
    await waitFor(
      () => {
        const resizeCalls = mockInvoke.mock.calls.filter(
          (c) => c[0] === "resize_column_webview",
        );
        expect(resizeCalls.length).toBeGreaterThan(0);
        expect((resizeCalls[0][1] as any).bounds).toMatchObject({
          columnId: "col-1",
          y: expectedY,
        });
      },
      { timeout: 100 },
    );
  });

  it("ダイアログ表示中にTopBarを開閉してもカラムは退避したままで閉じると新しい位置に表示される", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: false });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByTitle("カラムを追加 (Ctrl+N)"));
    await waitFor(() => {
      const resizeCalls = mockInvoke.mock.calls.filter(
        (c) => c[0] === "resize_column_webview",
      );
      expect(resizeCalls.length).toBeGreaterThan(0);
      expect(
        (resizeCalls[resizeCalls.length - 1][1] as any).bounds,
      ).toMatchObject({ columnId: "col-1", x: -9999 });
    });

    mockInvoke.mockClear();
    fireEvent.click(screen.getByTitle("ツールバーを展開 (Ctrl+B)"));

    await new Promise((resolve) => setTimeout(resolve, 50));
    const resizeCallsDuringDialog = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    const expectedExpandedY = getTopBarHeight(true) + getHeaderHeight();
    expect(
      resizeCallsDuringDialog.some(
        (c) => (c[1] as any).bounds?.y === expectedExpandedY,
      ),
    ).toBe(false);

    fireEvent.click(screen.getByText("キャンセル"));

    await waitFor(() => {
      const resizeCalls = mockInvoke.mock.calls.filter(
        (c) => c[0] === "resize_column_webview",
      );
      expect(
        resizeCalls.some((c) => (c[1] as any).bounds?.y === expectedExpandedY),
      ).toBe(true);
    });
  });

  it("アプリ起動時にはTopBar開閉による再配置は行われない", async () => {
    useAppStore.setState({ columns: [column], topBarExpanded: false });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "create_column_webview",
        expect.anything(),
      );
    });

    // 観点: 起動時のカラム復元（create_column_webview）より前に resize_column_webview が
    // 発生しないこと。復元中は作成済みのカラムだけを配置するため、未作成の WebView へ
    // 配置を送る既存のダイアログ復元 effect（anyDialogOpen 初期値 false による 1 回分）も、
    // TopBar 開閉用 effect の余分な 1 回も、作成前には送られない。
    const firstCreateIndex = mockInvoke.mock.calls.findIndex(
      (c) => c[0] === "create_column_webview",
    );
    const resizeCallsBeforeCreate = mockInvoke.mock.calls
      .slice(0, firstCreateIndex)
      .filter((c) => c[0] === "resize_column_webview").length;

    expect(resizeCallsBeforeCreate).toBe(0);
  });

  it("ツイート作成ボタンでopen_compose_windowが呼ばれる", async () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("ツイートを作成 (Ctrl+T)"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("open_compose_window", {
        accountId: "acc-1",
        dataDirectory: "/data/acc-1",
      });
    });
  });

  it("アカウント管理を開くと各アカウント行に再認証ボタンが表示される", () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("アカウント管理 (Ctrl+Shift+A)"));
    expect(screen.getByLabelText("アカウントA を再認証")).toBeInTheDocument();
  });

  it("accountIdに一致するアカウントが見つからない通常カラムは描画されない", () => {
    const orphanColumn: Column = {
      ...column,
      id: "col-orphan",
      accountId: "acc-missing",
    };
    useAppStore.setState({ columns: [orphanColumn] });
    render(<App />);
    expect(screen.queryByText("フォロー中")).not.toBeInTheDocument();
  });

  it("externalカラムはアカウントが見つからなくても描画される", () => {
    const externalColumn: Column = {
      ...column,
      id: "col-external",
      accountId: "acc-missing",
      pageType: "external",
      customUrl: "https://example.com",
    };
    useAppStore.setState({ columns: [externalColumn] });
    render(<App />);
    expect(screen.getByText("外部: example.com")).toBeInTheDocument();
  });

  describe("H.264取得案内", () => {
    function mockCodecStatus(h264DownloadApplicable: boolean) {
      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === "check_media_codec_support") {
          return {
            h264Available: false,
            aacAvailable: true,
            h264DownloadApplicable,
          };
        }
        if (cmd !== "load_settings") return undefined;
        const { accounts, columns, globalSettings } = useAppStore.getState();
        return {
          settings: { accounts, columns, globalSettings },
          loadFailed: false,
          backupPath: null,
        };
      });
    }

    it("H.264が未取得でダウンロード対象の環境では起動時に案内ダイアログが表示される", async () => {
      mockCodecStatus(true);
      render(<App />);
      expect(
        await screen.findByRole("dialog", { name: /追加コンポーネント/ }),
      ).toBeInTheDocument();
    });

    it("案内ダイアログの表示中は全カラムWebViewが画面外へ退避される", async () => {
      mockCodecStatus(true);
      useAppStore.setState({ columns: [column] });
      render(<App />);
      await screen.findByRole("dialog", { name: /追加コンポーネント/ });

      await waitFor(() => {
        const offscreen = mockInvoke.mock.calls.filter(
          (c) =>
            c[0] === "resize_column_webview" &&
            (c[1] as any).bounds.columnId === "col-1" &&
            (c[1] as any).bounds.x === -9999,
        );
        expect(offscreen.length).toBeGreaterThan(0);
      });
    });

    it("案内で「今はしない」を選ぶとダイアログが閉じ拒否が保存される", async () => {
      mockCodecStatus(true);
      render(<App />);
      fireEvent.click(
        await screen.findByRole("button", { name: "今はしない" }),
      );

      expect(
        screen.queryByRole("dialog", { name: /追加コンポーネント/ }),
      ).toBeNull();
      expect(
        useAppStore.getState().globalSettings.h264DownloadPromptDismissed,
      ).toBe(true);
    });

    it("ダウンロード対象でない環境では案内ダイアログは表示されない", async () => {
      mockCodecStatus(false);
      render(<App />);
      await waitFor(() => {
        expect(mockInvoke).toHaveBeenCalledWith("check_media_codec_support");
      });
      expect(
        screen.queryByRole("dialog", { name: /追加コンポーネント/ }),
      ).toBeNull();
    });
  });

  it("アカウント削除の確認ダイアログでは削除ボタンが危険操作の見た目になる", () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("アカウント管理 (Ctrl+Shift+A)"));
    fireEvent.click(screen.getByLabelText(`${account.label} を削除`));

    const dialog = screen.getByRole("dialog", { name: "アカウントの削除" });
    const button = within(dialog).getByRole("button", { name: "削除する" });
    expect(button.className).toContain("dangerBtn");
    expect(button.className).not.toContain("confirmBtn");
  });

  it("設定読み込み失敗などのお知らせダイアログでは OK ボタンが主ボタンの見た目のままになる", () => {
    useAppStore.setState({
      settingsLoadNotice: "設定ファイルを読み込めませんでした",
    });
    render(<App />);

    const button = screen.getByRole("button", { name: "OK" });
    expect(button.className).toContain("confirmBtn");
    expect(button.className).not.toContain("dangerBtn");
  });

  it("設定読み込み失敗の通知があるとダイアログが表示され、OKを押すと消える", () => {
    useAppStore.setState({
      settingsLoadNotice:
        "設定ファイルを読み込めなかったため、初期設定で起動しました。元の設定は次の場所にバックアップしました: /data/settings.json.20260922-120000.bak",
    });
    render(<App />);
    expect(
      screen.getByText("設定の読み込みまたは保存に失敗しました"),
    ).toBeInTheDocument();
    expect(screen.getByText(/バックアップしました/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("OK"));

    expect(
      screen.queryByText("設定の読み込みまたは保存に失敗しました"),
    ).not.toBeInTheDocument();
  });
});

describe("App (mobile)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("android");
    useAppStore.setState({
      accounts: [account],
      columns: [column],
      globalSettings,
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  it("モバイルではMobileTabBarが表示されTopBarは表示されない", () => {
    render(<App />);
    expect(screen.getByTitle("ツイートを作成")).toBeInTheDocument();
    expect(
      screen.queryByTitle("カラムを追加 (Ctrl+N)"),
    ).not.toBeInTheDocument();
  });

  it("カラム復元完了後にupdate_mobile_swipe_barがvisible:trueで呼ばれる", async () => {
    installMatchMedia(true); // 既定テーマ system が OS ダークに解決される
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({
          visible: true,
          height: 28,
          opacity: 50,
          darkTheme: true, // DEFAULT_GLOBAL_SETTINGS.theme === "system"（OS ダーク）
        }),
      );
    });
  });

  it("mobileSwipeAreaOpacityが0のときupdate_mobile_swipe_barはvisible:falseで呼ばれる（透明タッチ吸収事故防止）", async () => {
    useAppStore.setState({
      accounts: [account],
      columns: [column],
      isMobile: true,
      isLoaded: true,
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileSwipeAreaOpacity: 0,
      },
    });
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({ visible: false, opacity: 0 }),
      );
    });
  });

  it("画面回転・ウィンドウリサイズ時は100msデバウンス後にupdate_mobile_swipe_barのyが再計算される", async () => {
    // jsdomのデフォルト innerHeight=768 → y = 768 - 56(タブバー) - 28(スワイプ領域) = 684
    vi.useFakeTimers();
    try {
      render(<App />);
      // columnsRestored への反映はタイマーを介さない Promise チェーンのみのため、
      // マイクロタスクを進めるために advanceTimersByTimeAsync(0) を挟む
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({ visible: true, y: 684 }),
      );
      mockInvoke.mockClear();

      // 回転/リサイズで innerHeight が変わったことをシミュレートする
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: 400,
      });
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      act(() => {
        vi.advanceTimersByTime(50);
      });
      // 50ms時点ではまだデバウンス中のため再同期されない
      expect(
        mockInvoke.mock.calls.filter((c) => c[0] === "update_mobile_swipe_bar"),
      ).toHaveLength(0);

      act(() => {
        vi.advanceTimersByTime(50);
      });
      // resizeイベントから100ms経過したので、新しい innerHeight を反映した y で再同期される
      // y = 400 - 56 - 28 = 316（古い y=684 のまま据え置かれるバグを検知する）
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({ visible: true, y: 316 }),
      );
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: 768,
      });
      vi.useRealTimers();
    }
  });

  it("ダイアログ表示中はupdate_mobile_swipe_barがvisible:falseで呼ばれる", async () => {
    render(<App />);
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({ visible: true }),
      );
    });
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("メニュー表示の切り替え"));
    fireEvent.click(screen.getByTitle("アカウント管理"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_mobile_swipe_bar",
        expect.objectContaining({ visible: false }),
      );
    });
  });

  describe("カラム削除の確認", () => {
    async function openRemoveConfirmFromTabAction(label: string) {
      render(<App />);
      fireEvent.contextMenu(screen.getByText(label));
      await screen.findByRole("dialog", { name: label });
      mockInvoke.mockClear();
      fireEvent.click(screen.getByRole("button", { name: /削除/ }));
      return findRemoveColumnDialog();
    }

    it("タブ操作ダイアログで削除を選ぶと、カラム名を含む確認ダイアログが表示されカラムはまだ削除されない", async () => {
      const dialog = await openRemoveConfirmFromTabAction("ホーム");

      expect(dialog).toHaveTextContent("「ホーム」を削除しますか？");
      expectColumnKept("col-1");
    });

    it("カラム削除の確認ダイアログでは削除ボタンが危険操作の見た目になる", async () => {
      const dialog = await openRemoveConfirmFromTabAction("ホーム");
      const button = within(dialog).getByRole("button", { name: "削除する" });
      expect(button.className).toContain("dangerBtn");
      expect(button.className).not.toContain("confirmBtn");
    });

    it("確認ダイアログで削除を押すとカラムが削除されダイアログが閉じる", async () => {
      await openRemoveConfirmFromTabAction("ホーム");
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "削除する" }));

      await expectColumnRemoved("col-1");
      expect(
        screen.queryByRole("dialog", { name: "カラムの削除" }),
      ).not.toBeInTheDocument();
    });

    it("確認ダイアログでキャンセルするとカラムは残りダイアログが閉じる", async () => {
      await openRemoveConfirmFromTabAction("ホーム");

      fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "カラムの削除" }),
        ).not.toBeInTheDocument();
      });
      expectColumnKept("col-1");
    });
  });

  it.each([
    {
      名前: "ラベル未設定のホームカラムでは、タブ操作ダイアログのタイトルがタブバーと同じホームのページ種別名になる",
      override: {},
      expected: "ホーム",
    },
    {
      名前: "ラベル未設定でホームのタブ名を設定したホームでは、タブ操作ダイアログのタイトルが設定したホームのタブ名になる",
      override: { homeTabName: "メインTL" },
      expected: "メインTL",
    },
    {
      名前: "ラベル「仕事」を設定したカラムでは、タブ操作ダイアログのタイトルが仕事になる",
      override: { label: "仕事" },
      expected: "仕事",
    },
  ])("$名前", async ({ override, expected }) => {
    useAppStore.setState({ columns: [{ ...column, ...override }] });
    render(<App />);

    fireEvent.contextMenu(screen.getByText(expected));

    const dialog = await screen.findByRole("dialog", { name: expected });
    expect(dialog).toBeInTheDocument();
    expect(screen.getAllByText(expected)).toHaveLength(2);
  });
});

describe("App (テーマ適用時のnight_mode Cookie反映)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [account],
      columns: [column],
      globalSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const openThemeAndApply = (themeLabel: string) => {
    fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
    const checkbox = screen
      .getByText("テーマを変更する")
      .closest("label")
      ?.querySelector("input");
    if (!checkbox) {
      throw new Error("テーマ変更チェックボックスが見つかりません");
    }
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByText(themeLabel));
    fireEvent.click(screen.getByText("適用"));
  };

  const getNightModeCalls = () =>
    mockInvoke.mock.calls.filter(
      (c) =>
        c[0] === "eval_in_webview" &&
        typeof (c[1] as { script?: unknown })?.script === "string" &&
        (c[1] as { script: string }).script.includes("night_mode"),
    );

  it("テーマを「ダーク」にして適用すると、全カラムのnight_modeを2にするスクリプトでevalInColumnが呼ばれる", () => {
    render(<App />);
    mockInvoke.mockClear();

    openThemeAndApply("ダーク");

    const calls = getNightModeCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0][1] as { script: string }).script).toContain('var n="2"');
  });

  it("テーマを「ライト」にして適用すると、night_modeを0にするスクリプトでevalInColumnが呼ばれる", () => {
    render(<App />);
    mockInvoke.mockClear();

    openThemeAndApply("ライト");

    const calls = getNightModeCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0][1] as { script: string }).script).toContain('var n="0"');
  });

  it("テーマを「システム」にして適用し、OSがダーク配色の場合はnight_modeが2になる", () => {
    installMatchMedia(true);
    render(<App />);
    mockInvoke.mockClear();

    openThemeAndApply("システム");

    const calls = getNightModeCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0][1] as { script: string }).script).toContain('var n="2"');
  });

  it("テーマを「システム」にして適用し、OSがライト配色の場合はnight_modeが0になる", () => {
    installMatchMedia(false);
    render(<App />);
    mockInvoke.mockClear();

    openThemeAndApply("システム");

    const calls = getNightModeCalls();
    expect(calls.length).toBeGreaterThan(0);
    expect((calls[0][1] as { script: string }).script).toContain('var n="0"');
  });

  it("「テーマを変更する」チェックボックスをONにせず他の設定のみ変更して適用した場合、night_mode関連のスクリプトは呼ばれない", () => {
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
    fireEvent.click(screen.getByText("適用"));

    expect(getNightModeCalls()).toHaveLength(0);
  });
});

describe("App (Linux向け動画再生設定の配線)", () => {
  const hwDecodeLabel = "ハードウェアデコードを使う（VA-API）";
  const restartNotice = "再起動後に反映されます";

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    // Linux ではメインウィンドウの移動監視（onMoved）が登録される
    vi.mocked(getCurrentWindow).mockReturnValue({
      onMoved: vi.fn().mockResolvedValue(() => {}),
    } as unknown as ReturnType<typeof getCurrentWindow>);
    useAppStore.setState({
      accounts: [account],
      columns: [],
      globalSettings: { ...globalSettings, hardwareVideoDecodeEnabled: true },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  /** アプリ設定を開いて「メディア」カテゴリ（動画再生の設定がある）を表示する */
  const openAppSettings = () => {
    fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "設定のカテゴリ" }),
      ).getByRole("button", { name: /^メディア/ }),
    );
  };

  it("linux以外ではアプリ設定にハードウェアデコードの項目が表示されない", () => {
    mockPlatform.mockReturnValue("windows");
    render(<App />);
    openAppSettings();
    expect(screen.queryByRole("checkbox", { name: hwDecodeLabel })).toBeNull();
  });

  it("linuxではアプリ設定にハードウェアデコードの項目が表示される", () => {
    mockPlatform.mockReturnValue("linux");
    render(<App />);
    openAppSettings();
    expect(
      screen.getByRole("checkbox", { name: hwDecodeLabel }),
    ).toBeInTheDocument();
  });

  it("ハードウェアデコード設定を切り替えて適用した後も再起動までは再起動の案内が表示され続ける", () => {
    mockPlatform.mockReturnValue("linux");
    render(<App />);
    openAppSettings();
    expect(screen.queryByText(restartNotice)).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: hwDecodeLabel }));
    expect(screen.getByText(restartNotice)).toBeInTheDocument();
    fireEvent.click(screen.getByText("適用"));
    expect(
      useAppStore.getState().globalSettings.hardwareVideoDecodeEnabled,
    ).toBe(false);

    // 保存後に設定画面を開き直しても、起動時の値と異なるため案内が残る
    openAppSettings();
    expect(
      screen.getByRole("checkbox", { name: hwDecodeLabel }),
    ).not.toBeChecked();
    expect(screen.getByText(restartNotice)).toBeInTheDocument();
  });
});

describe("App (Linux向けネイティブ描画設定の配線)", () => {
  const label = "ネイティブ描画（Wayland）";
  const restartNotice = "再起動後に反映されます";
  const inactiveNotice = "現在は従来の描画で動いています。";
  const positionNote =
    "現在のネイティブ描画では、位置を記憶できません。大きさだけを記憶します。";
  const previewNote =
    "ネイティブ描画では、カラムの画像・動画でだけ使えます。拡大表示はメインウィンドウの中に収まる大きさで出ます。";

  /** 設定値と、実際にネイティブ描画で動いているかを決めて起動する */
  const start = (enabled: boolean, active: boolean) => {
    useAppStore.setState({
      accounts: [account],
      columns: [],
      globalSettings: { ...globalSettings, linuxNativeWaylandEnabled: enabled },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
    mockInvokeWithCurrentSettings();
    const base = mockInvoke.getMockImplementation();
    mockInvoke.mockImplementation(async (cmd, args) =>
      cmd === "is_native_wayland_active" ? active : base?.(cmd, args),
    );
    render(<App />);
  };

  const openSettings = (category: RegExp) => {
    if (!screen.queryByRole("navigation", { name: "設定のカテゴリ" })) {
      fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
    }
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "設定のカテゴリ" }),
      ).getByRole("button", { name: category }),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatform.mockReturnValue("linux");
    vi.mocked(getCurrentWindow).mockReturnValue({
      onMoved: vi.fn().mockResolvedValue(() => {}),
    } as unknown as ReturnType<typeof getCurrentWindow>);
  });

  it("Linux のアプリ設定にネイティブ描画の項目が OFF で表示される", () => {
    start(DEFAULT_GLOBAL_SETTINGS.linuxNativeWaylandEnabled, false);
    openSettings(/^表示/);
    expect(screen.getByRole("checkbox", { name: label })).not.toBeChecked();
    expect(screen.queryByText(inactiveNotice)).toBeNull();
  });

  it("Linux 以外ではネイティブ描画の項目が表示されない", () => {
    mockPlatform.mockReturnValue("windows");
    start(false, false);
    openSettings(/^表示/);
    expect(screen.queryByRole("checkbox", { name: label })).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalledWith("is_native_wayland_active");
  });

  it("ネイティブ描画を変更すると再起動の案内が出る", async () => {
    start(false, false);
    openSettings(/^表示/);
    fireEvent.click(screen.getByRole("checkbox", { name: label }));
    expect(screen.getByText(restartNotice)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "今すぐ再起動" })).toBeNull();

    fireEvent.click(screen.getByText("適用"));
    openSettings(/^表示/);
    expect(screen.getByText(restartNotice)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "今すぐ再起動" }));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("relaunch_app"),
    );
  });

  it("ONでも従来の描画で動いているときは設定に表示される", async () => {
    start(true, false);
    openSettings(/^表示/);
    expect(await screen.findByText(inactiveNotice)).toBeInTheDocument();
    openSettings(/^メディア/);
    expect(screen.queryByText(positionNote)).toBeNull();
    expect(screen.queryByText(previewNote)).toBeNull();
  });

  it("ネイティブ描画では位置を記憶できないことが設定に表示される", async () => {
    start(true, true);
    openSettings(/^メディア/);
    expect(await screen.findByText(positionNote)).toBeInTheDocument();
    expect(screen.getByText(previewNote)).toBeInTheDocument();
  });
});

describe("App (手動更新のスクロール扱い)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [account],
      columns: [column],
      globalSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  const getEvalScripts = () =>
    mockInvoke.mock.calls
      .filter((c) => c[0] === "eval_in_webview")
      .map((c) => (c[1] as { label: string; script: string }).script);

  it("ヘッダーの更新ボタンはスクロール中でも先頭へ戻して更新する", () => {
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("更新"));

    expect(getEvalScripts()).toEqual([WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD]);
  });

  it("更新のキー操作はスクロール中でも先頭へ戻して更新する", () => {
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.keyDown(window, { key: "r" });

    expect(getEvalScripts()).toEqual([WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD]);
  });

  it("設定パネルからの更新はスクロール中でも先頭へ戻して更新する", () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("設定"));
    mockInvoke.mockClear();

    fireEvent.click(screen.getByText("再読み込み"));

    expect(getEvalScripts()).toEqual([WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD]);
  });
});

// 手順0: フック抽出前の特性テスト（既存の振る舞いを固定する。追加直後はGreenが正しい）
describe("App (フック抽出前の特性テスト)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [account],
      columns: [],
      globalSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
  });

  const createCallsOf = (columnId: string) =>
    mockInvoke.mock.calls.filter(
      (c) =>
        c[0] === "create_column_webview" &&
        (c[1] as any).args?.column?.id === columnId,
    );

  it("Ctrl+数字のジャンプは表示順（order）で数えたカラムへ移動する", async () => {
    // 配列上の並びと order フィールドの大小関係をあえて逆にする
    const columnB: Column = {
      ...column,
      id: "col-b",
      order: 1,
      gridCol: 2,
      width: 200,
    };
    const columnA: Column = {
      ...column,
      id: "col-a",
      order: 0,
      gridCol: 1,
      width: 100,
    };
    useAppStore.setState({ columns: [columnB, columnA] });
    const { container } = render(<App />);

    // 2 件目は 1 秒後に作られるため、既定の待ち時間（1 秒）では負荷で間に合わないことがある
    await waitFor(
      () => {
        expect(createCallsOf("col-a").length).toBeGreaterThan(0);
        expect(createCallsOf("col-b").length).toBeGreaterThan(0);
      },
      { timeout: 3000 },
    );
    const xOfColA = (createCallsOf("col-a")[0][1] as any).args.x;
    const xOfColB = (createCallsOf("col-b")[0][1] as any).args.x;
    expect(xOfColA).not.toBe(xOfColB);

    const scrollbar = container.querySelector(
      '[class*="_bottomScrollbar_"]',
    ) as HTMLDivElement;
    expect(scrollbar).toBeTruthy();

    fireEvent.keyDown(window, { key: "1", ctrlKey: true });

    // order が最小(0)の col-a（配列では2番目）へジャンプするはず
    expect(scrollbar.scrollLeft).toBe(xOfColA);
  });

  it("リンクを開くときに指定アカウントが見つからなければ先頭のアカウントで開く", async () => {
    useAppStore.setState({
      globalSettings: { ...globalSettings, defaultAccountId: "acc-missing" },
    });
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.click(screen.getByTitle("URLをポップアップで開く (Ctrl+L)"));
    fireEvent.change(screen.getByPlaceholderText("https://x.com/..."), {
      target: { value: "https://x.com/foo" },
    });
    fireEvent.click(screen.getByText("開く"));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "open_link_popup_window",
        expect.objectContaining({ accountId: "acc-1" }),
      );
    });
  });

  it("起動時に各カラムへ表示サイズの設定を適用する", async () => {
    useAppStore.setState({ columns: [column] });
    render(<App />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("eval_in_webview", {
        label: expect.stringContaining("col-1"),
        script: buildColumnScaleScript("default"),
      });
    });
  });

  describe("カラム追加後のジャンプ", () => {
    beforeEach(() => {
      hookSpies.addColumnResult.value = undefined;
    });

    afterEach(() => {
      hookSpies.addColumnResult.value = undefined;
    });

    const openDialogAndSubmit = (openTitle: string) => {
      fireEvent.click(screen.getByTitle(openTitle));
      fireEvent.click(screen.getByRole("button", { name: "追加" }));
    };

    it("デスクトップでAddColumnDialogからカラムを追加すると新カラムへジャンプする", async () => {
      useAppStore.setState({ columns: [column] });
      render(<App />);

      openDialogAndSubmit("カラムを追加 (Ctrl+N)");

      await waitFor(() => {
        expect(hookSpies.jumpToColumnWhenReady).toHaveBeenCalledTimes(1);
      });
      const addedId = useAppStore
        .getState()
        .columns.find((c) => c.id !== column.id)?.id;
      expect(addedId).toBeDefined();
      expect(hookSpies.jumpToColumnWhenReady).toHaveBeenCalledWith(addedId);
    });

    it("モバイルでカラムを追加してもデスクトップ用の横スクロールジャンプは行わない", async () => {
      mockPlatform.mockReturnValue("android");
      useAppStore.setState({ columns: [column], isMobile: true });
      render(<App />);

      fireEvent.click(screen.getByTitle("メニュー表示の切り替え"));
      openDialogAndSubmit("カラムを追加");

      await waitFor(() => {
        expect(useAppStore.getState().columns).toHaveLength(2);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(hookSpies.jumpToColumnWhenReady).not.toHaveBeenCalled();
    });

    it("カラム追加に失敗したときは新カラムへジャンプしない", async () => {
      hookSpies.addColumnResult.value = false;
      useAppStore.setState({ columns: [column] });
      render(<App />);

      openDialogAndSubmit("カラムを追加 (Ctrl+N)");

      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: "追加" }),
        ).not.toBeInTheDocument();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(hookSpies.jumpToColumnWhenReady).not.toHaveBeenCalled();
    });
  });

  it("アカウントが無いときに投稿のショートカットを押しても何も起きない", () => {
    useAppStore.setState({ accounts: [] });
    render(<App />);
    mockInvoke.mockClear();

    fireEvent.keyDown(window, { key: "t", ctrlKey: true });

    expect(mockInvoke).not.toHaveBeenCalledWith(
      "open_compose_window",
      expect.anything(),
    );
  });
});

describe("App (拡張機能の変更後の全カラム再読込)", () => {
  const secondColumn: Column = { ...column, id: "col-2", order: 1, gridCol: 2 };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [account],
      columns: [column, secondColumn],
      globalSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
    });
    mockInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "load_settings": {
          const { accounts, columns, globalSettings } = useAppStore.getState();
          return {
            settings: { accounts, columns, globalSettings },
            loadFailed: false,
            backupPath: null,
          };
        }
        case "list_extensions":
          return [];
        case "pick_extension_folder":
          return "C:/ext";
        default:
          return undefined;
      }
    });
  });

  const getReloadTargets = () =>
    mockInvoke.mock.calls
      .filter(
        (c) =>
          c[0] === "eval_in_webview" &&
          (c[1] as { script?: string })?.script === "location.reload();",
      )
      .map((c) => (c[1] as { label: string }).label);

  it("拡張機能を追加すると全カラムのページが再読込される", async () => {
    render(<App />);
    fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "設定のカテゴリ" }),
      ).getByRole("button", { name: /^拡張機能/ }),
    );
    mockInvoke.mockClear();

    fireEvent.click(
      await screen.findByRole("button", { name: "フォルダを指定して追加" }),
    );

    // 1 秒間隔で 1 件ずつ再読込するため、2 件目は 1 秒後になる
    await waitFor(() => expect(getReloadTargets()).toHaveLength(2), {
      timeout: 3000,
    });
    expect(getReloadTargets()).toEqual([
      expect.stringContaining("col-1"),
      expect.stringContaining("col-2"),
    ]);
  });
});

describe("App (表示言語)", () => {
  const englishSettings: GlobalSettings = {
    ...DEFAULT_GLOBAL_SETTINGS,
    language: "en",
  };
  const englishAccount = { ...account, label: "Main" };

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvokeWithCurrentSettings();
    mockPlatform.mockReturnValue("windows");
    useAppStore.setState({
      accounts: [englishAccount],
      columns: [],
      globalSettings: englishSettings,
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
      settingsLoadNotice: null,
    });
  });

  afterEach(() => {
    useAppStore.setState({ settingsLoadNotice: null });
  });

  it("表示言語が日本語のとき読み込み中の表示は従来どおりの文言になる", () => {
    useAppStore.setState({ isLoaded: false, globalSettings });
    render(<App />);
    expect(screen.getByText("読み込み中...")).toBeInTheDocument();
  });

  it("読み込み中の表示は status ロールで支援技術に伝わる", () => {
    useAppStore.setState({ isLoaded: false, globalSettings });
    render(<App />);
    expect(screen.getByRole("status")).toHaveTextContent("読み込み中...");
  });

  it("表示言語が英語のとき読み込み中の表示が英語になる", async () => {
    useAppStore.setState({ isLoaded: false });
    mockInvoke.mockImplementation(() => new Promise(() => {}));
    render(<App />);
    expect(await screen.findByText("Loading...")).toBeInTheDocument();
    expectNoJapanese(document.body);
  });

  it("表示言語が英語のとき設定読み込み失敗のダイアログに日本語が表示されない", async () => {
    useAppStore.setState({ isLoaded: false });
    mockInvoke.mockImplementation(async (cmd: string) =>
      cmd === "load_settings"
        ? {
            settings: {
              accounts: [englishAccount],
              columns: [],
              globalSettings: englishSettings,
            },
            loadFailed: true,
            backupPath: "/data/settings.json.bak",
          }
        : undefined,
    );
    render(<App />);
    expect(
      await screen.findByText("Failed to load or save settings"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/The original settings were backed up to/),
    ).toBeInTheDocument();
    expectNoJapanese(document.body);
  });

  it("表示言語が英語のときアカウント削除の確認ダイアログに日本語が表示されない", async () => {
    await act(async () => {
      render(<App />);
    });
    fireEvent.click(screen.getByTitle("Manage accounts (Ctrl+Shift+A)"));
    fireEvent.click(screen.getByLabelText("Delete Main"));

    expect(
      screen.getByText("Delete “Main”? Its session data will also be deleted."),
    ).toBeInTheDocument();
    expect(screen.getByText("Delete account")).toBeInTheDocument();
    expectNoJapanese(document.body);
  });

  it.each([
    {
      名前: "通常",
      columns: [{ ...column, label: "Main TL" }],
      message: "Delete “Main TL”?",
    },
    {
      名前: "外部サイト",
      columns: [{ ...removableExternalColumn, label: "Ext" }],
      message:
        "Delete “Ext”? Its data, such as login information, will also be deleted.",
    },
  ])(
    "表示言語が英語のときカラム削除の確認ダイアログ（$名前）の文言が英語になり日本語が表示されない",
    async ({ columns, message }) => {
      useAppStore.setState({ columns });
      await act(async () => {
        render(<App />);
      });

      fireEvent.click(screen.getByTitle("Close column"));

      const dialog = await screen.findByRole("dialog", {
        name: "Delete column",
      });
      expect(dialog).toHaveTextContent(message);
      expect(
        within(dialog).getByRole("button", { name: "Delete" }),
      ).toBeInTheDocument();
      expectNoJapanese(document.body);
    },
  );

  it("表示言語が日本語のときカラム削除の確認ダイアログの文言が日本語になる", async () => {
    useAppStore.setState({
      accounts: [account],
      columns: [{ ...removableExternalColumn, label: "外部A" }],
      globalSettings,
    });
    await act(async () => {
      render(<App />);
    });

    fireEvent.click(screen.getByTitle("カラムを閉じる"));

    const dialog = await findRemoveColumnDialog();
    expect(dialog).toHaveTextContent(
      "「外部A」を削除しますか？ログイン情報などこのカラムのデータも削除されます。",
    );
    expect(
      within(dialog).getByRole("button", { name: "削除する" }),
    ).toBeInTheDocument();
  });

  it("表示言語が英語のとき公式設定ポップアップのタイトルが英語になる", async () => {
    await act(async () => {
      render(<App />);
    });
    fireEvent.click(screen.getByTitle("App settings (Ctrl+,)"));
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Settings categories" }),
      ).getByRole("button", { name: /^Browsing & filters/ }),
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open official settings" })[0],
    );

    expect(
      screen.getByRole("heading", { name: "Open official settings" }),
    ).toBeInTheDocument();
  });
});

describe("App (コンポーネント分割前の特性テスト)", () => {
  const callsOf = (cmd: string) =>
    mockInvoke.mock.calls.filter((c) => c[0] === cmd);

  describe("デスクトップ", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockInvokeWithCurrentSettings();
      mockPlatform.mockReturnValue("windows");
      useAppStore.setState({
        accounts: [account],
        columns: [column],
        globalSettings,
        isLoaded: true,
        isMobile: false,
        topBarExpanded: false,
        unreadCounts: {},
      });
    });

    it("カラムヘッダーのページ再読み込みは軽量リロードせずWebViewを作り直す", async () => {
      await act(async () => {
        render(<App />);
      });
      mockInvoke.mockClear();

      fireEvent.click(
        screen.getByRole("button", { name: "ページを再読み込み" }),
      );

      await waitFor(() => {
        expect(callsOf("remove_column_webview")).toEqual([
          ["remove_column_webview", { columnId: "col-1" }],
        ]);
      });
      expect(
        callsOf("eval_in_webview").filter(
          (c) =>
            (c[1] as { script?: string }).script ===
            WEBVIEW_SCRIPTS.RELOAD_PAGE,
        ),
      ).toHaveLength(0);
    });

    it("アプリ設定の「既存の全カラムに適用」で編集中のカラム既定値が全カラムの設定に反映される", async () => {
      const secondColumn: Column = {
        ...column,
        id: "col-2",
        order: 1,
        gridCol: 2,
      };
      useAppStore.setState({ columns: [column, secondColumn] });
      await act(async () => {
        render(<App />);
      });
      fireEvent.click(screen.getByTitle("アプリ設定 (Ctrl+,)"));
      fireEvent.click(
        within(
          screen.getByRole("navigation", { name: "設定のカテゴリ" }),
        ).getByRole("button", { name: /^カラム既定値/ }),
      );
      const hideHeader = screen.getByRole("checkbox", {
        name: "ヘッダーを非表示にする",
      });
      const next = !(hideHeader as HTMLInputElement).checked;
      fireEvent.click(hideHeader);

      fireEvent.click(
        screen.getByRole("button", { name: "既存の全カラムに適用" }),
      );

      expect(
        useAppStore
          .getState()
          .columns.map((c) => [c.id, c.settings.hideHeaderEnabled]),
      ).toEqual([
        ["col-1", next],
        ["col-2", next],
      ]);
    });
  });

  describe("モバイルのタブ操作ダイアログ", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockInvokeWithCurrentSettings();
      mockPlatform.mockReturnValue("android");
      useAppStore.setState({
        accounts: [account],
        columns: [column],
        globalSettings,
        isLoaded: true,
        isMobile: true,
        topBarExpanded: false,
        unreadCounts: {},
      });
    });

    async function openTabAction() {
      await act(async () => {
        render(<App />);
      });
      fireEvent.contextMenu(screen.getByText("ホーム"));
      return screen.findByRole("dialog", { name: "ホーム" });
    }

    it("タブ操作ダイアログで再読み込みを選ぶとダイアログが閉じページが再読み込みされる", async () => {
      const dialog = await openTabAction();
      mockInvoke.mockClear();

      fireEvent.click(
        within(dialog).getByRole("button", { name: "再読み込み" }),
      );

      await waitFor(() => {
        expect(callsOf("eval_in_webview")).toEqual([
          [
            "eval_in_webview",
            { label: "column-col-1", script: WEBVIEW_SCRIPTS.RELOAD_PAGE },
          ],
        ]);
      });
      expect(callsOf("remove_column_webview")).toHaveLength(0);
      expect(
        screen.queryByRole("dialog", { name: "ホーム" }),
      ).not.toBeInTheDocument();
    });

    it("タブ操作ダイアログで設定を選ぶとダイアログが閉じカラム設定が開く", async () => {
      const dialog = await openTabAction();

      fireEvent.click(within(dialog).getByRole("button", { name: "設定" }));

      expect(
        screen.queryByRole("dialog", { name: "ホーム" }),
      ).not.toBeInTheDocument();
      expect(
        await screen.findByRole("dialog", { name: "カラム設定" }),
      ).toBeInTheDocument();
    });
  });
});
