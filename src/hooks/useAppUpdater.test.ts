import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { recordInstallerLaunchFailure } from "../lib/installerLaunchFailure";
import { InstallError } from "../lib/installError";
import { createUpdater } from "../services/updater";
import { useAppUpdater } from "./useAppUpdater";

vi.mock("../services/updater", () => ({ createUpdater: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn().mockResolvedValue("1.0.0"),
}));

describe("useAppUpdater", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("起動時に更新があればavailableに反映する", async () => {
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn(),
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() =>
      expect(result.current.available).toEqual({ version: "1.2.0" }),
    );
  });

  it("readyがfalseの間は起動チェックせず、trueになってから1度だけチェックする", async () => {
    const check = vi.fn().mockResolvedValue({ version: "1.2.0" });
    vi.mocked(createUpdater).mockReturnValue({ check, install: vi.fn() });
    const { result, rerender } = renderHook(
      ({ ready }: { ready: boolean }) => useAppUpdater(false, ready),
      { initialProps: { ready: false } },
    );
    // ready=false の間はチェックされない（カラム復元前）
    await Promise.resolve();
    expect(check).not.toHaveBeenCalled();
    expect(result.current.available).toBeNull();
    // ready=true（カラム復元完了）になって初めてチェックする
    rerender({ ready: true });
    await waitFor(() =>
      expect(result.current.available).toEqual({ version: "1.2.0" }),
    );
    expect(check).toHaveBeenCalledOnce();
  });

  it("見送り済みバージョンは起動時に表示しない", async () => {
    localStorage.setItem("mcx_dismissedUpdateVersion", "1.2.0");
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn(),
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.available).toBeNull();
  });

  it("dismiss（後で）はavailableを消し、何も保存しない", async () => {
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn(),
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    act(() => result.current.dismiss());
    expect(result.current.available).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("checkManualは見送り済みでも更新を表示する", async () => {
    localStorage.setItem("mcx_dismissedUpdateVersion", "1.2.0");
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn(),
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.checking).toBe(false));
    await act(async () => await result.current.checkManually());
    expect(result.current.available).toEqual({ version: "1.2.0" });
  });

  it("isMobileがfalse→trueに切り替わると新しいupdaterで再チェックする", async () => {
    const desktop = {
      check: vi.fn().mockResolvedValue(null),
      install: vi.fn(),
    };
    const mobile = {
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn(),
    };
    vi.mocked(createUpdater).mockImplementation((isMobile: boolean) =>
      isMobile ? mobile : desktop,
    );
    const { result, rerender } = renderHook(
      ({ m }: { m: boolean }) => useAppUpdater(m),
      { initialProps: { m: false } },
    );
    await waitFor(() => expect(desktop.check).toHaveBeenCalledOnce());
    rerender({ m: true });
    await waitFor(() =>
      expect(result.current.available).toEqual({ version: "1.2.0" }),
    );
    expect(mobile.check).toHaveBeenCalledOnce();
  });

  it("install中は通知されたprogressを公開し完了でnullに戻す", async () => {
    // install を任意のタイミングで解決できるよう deferred にする。
    let resolveInstall!: () => void;
    let report!: (p: unknown) => void;
    const install = vi.fn().mockImplementation((onProgress) => {
      report = onProgress;
      return new Promise<void>((resolve) => {
        resolveInstall = resolve;
      });
    });
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());

    // install 実行中（未解決）に進捗を通知すると progress に反映される。
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.install();
    });
    act(() => report({ phase: "downloading", downloaded: 500, total: 1000 }));
    expect(result.current.progress).toEqual({
      phase: "downloading",
      downloaded: 500,
      total: 1000,
    });
    expect(result.current.installing).toBe(true);

    act(() => report({ phase: "installing" }));
    expect(result.current.progress).toEqual({ phase: "installing" });

    // 解決後は片付けられて null に戻る。
    await act(async () => {
      resolveInstall();
      await pending;
    });
    expect(result.current.progress).toBeNull();
    expect(result.current.installing).toBe(false);
  });

  it("インストーラへ引き継いだ後は案内を残したまま操作できる状態に戻り、閉じると案内も消える", async () => {
    let resolveInstall!: () => void;
    let report!: (p: unknown) => void;
    const install = vi.fn().mockImplementation((onProgress) => {
      report = onProgress;
      return new Promise<void>((resolve) => {
        resolveInstall = resolve;
      });
    });
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.install();
    });
    act(() => report({ phase: "awaitingInstall" }));
    await act(async () => {
      resolveInstall();
      await pending;
    });
    // インストーラでキャンセルして戻ってきたときに、やり直しも中止もできる
    expect(result.current.progress).toEqual({ phase: "awaitingInstall" });
    expect(result.current.installing).toBe(false);

    act(() => result.current.dismiss());
    expect(result.current.progress).toBeNull();
  });

  it("installが失敗してもprogressはnullに戻る", async () => {
    const install = vi.fn().mockRejectedValue(new Error("boom"));
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.progress).toBeNull();
    expect(result.current.installing).toBe(false);
  });

  it("インストールに失敗したときはエラーが設定される", async () => {
    const install = vi.fn().mockRejectedValue(new Error("boom"));
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.installError).toBe(
      "更新のインストールに失敗しました。時間をおいて再度お試しください。",
    );
  });

  it("表示言語が英語のときインストール失敗のエラーが英語で設定される", async () => {
    await i18n.changeLanguage("en");
    const install = vi.fn().mockRejectedValue(new Error("boom"));
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.installError).toBe(
      "Failed to install the update. Please try again later.",
    );
  });

  it("提供元不明アプリの許可が無いときは許可を促すエラーが設定される", async () => {
    const install = vi
      .fn()
      .mockRejectedValue(new InstallError("install_permission_required"));
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "9.9.9" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.installError).toBe(
      "更新するには、端末の設定でこのアプリの「不明なアプリのインストール」を許可してから、もう一度「更新する」を押してください。",
    );
    expect(result.current.installing).toBe(false);
  });

  it.each([
    [
      "download_failed",
      "更新のダウンロードに失敗しました。通信環境を確認して、もう一度「更新する」を押してください。",
    ],
    [
      "hash_mismatch",
      "ダウンロードしたファイルが壊れていた（または想定と異なっていた）ため、インストールを中止しました。もう一度「更新する」を押してください。",
    ],
    [
      "installer_launch_failed",
      "インストール画面を開けませんでした。もう一度「更新する」を押してください。",
    ],
  ] as const)(
    "ダウンロード失敗やハッシュ不一致（%s）のときは原因を伝えるエラーが設定されインストール中が解除される",
    async (code, message) => {
      const install = vi.fn().mockRejectedValue(new InstallError(code));
      vi.mocked(createUpdater).mockReturnValue({
        check: vi.fn().mockResolvedValue({ version: "9.9.9" }),
        install,
      });
      const { result } = renderHook(() => useAppUpdater(false));
      await waitFor(() => expect(result.current.available).not.toBeNull());
      await act(async () => await result.current.install());
      expect(result.current.installError).toBe(message);
      expect(result.current.installing).toBe(false);
    },
  );

  it("再度インストールを開始したときは前回のエラーが消える", async () => {
    let resolveInstall!: () => void;
    const install = vi.fn();
    install.mockRejectedValueOnce(new Error("boom"));
    install.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveInstall = resolve;
        }),
    );
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.installError).not.toBeNull();

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.install();
    });
    expect(result.current.installError).toBeNull();

    await act(async () => {
      resolveInstall();
      await pending;
    });
  });

  it("見送り（dismiss）したときは前回のエラーが消える", async () => {
    const install = vi.fn().mockRejectedValue(new Error("boom"));
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install,
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.available).not.toBeNull());
    await act(async () => await result.current.install());
    expect(result.current.installError).not.toBeNull();

    act(() => result.current.dismiss());
    expect(result.current.installError).toBeNull();
  });

  it("checkManualで更新が無ければmanualResultがnoneになる", async () => {
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue(null),
      install: vi.fn(),
    });
    const { result } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.checking).toBe(false));
    await act(async () => await result.current.checkManually());
    expect(result.current.manualResult).toBe("none");
  });
});

describe("useAppUpdater 更新ダイアログの選択と起動時の表示", () => {
  const HOUR = 60 * 60 * 1000;
  const T0 = new Date("2026-12-16T00:00:00Z").getTime();

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // 公開中の最新バージョンを version とし、起動して起動時チェックの完了を待つ
  async function launch(version: string, mobile = false) {
    const check = vi.fn().mockResolvedValue({ version });
    vi.mocked(createUpdater).mockReturnValue({ check, install: vi.fn() });
    const hook = renderHook(() => useAppUpdater(mobile));
    await waitFor(() => expect(check).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current.checking).toBe(false));
    return hook;
  }

  it("後でを押すと閉じ、起動し直すと再び表示される", async () => {
    const first = await launch("1.2.0");
    expect(first.result.current.available).toEqual({ version: "1.2.0" });
    act(() => first.result.current.dismiss());
    expect(first.result.current.available).toBeNull();
    first.unmount();

    const second = await launch("1.2.0");
    expect(second.result.current.available).toEqual({ version: "1.2.0" });
  });

  it("しばらく表示しないを押すと閉じ、71時間59分後の起動では表示されない", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.snooze());
    expect(first.result.current.available).toBeNull();
    first.unmount();

    vi.setSystemTime(T0 + 71 * HOUR + 59 * 60 * 1000);
    const second = await launch("1.2.0");
    expect(second.result.current.available).toBeNull();
  });

  it("しばらく表示しないを押してからちょうど72時間後の起動では表示される", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.snooze());
    first.unmount();

    vi.setSystemTime(T0 + 72 * HOUR);
    const second = await launch("1.2.0");
    expect(second.result.current.available).toEqual({ version: "1.2.0" });
  });

  it("しばらく表示しない期間中は、さらに新しい1.3.0が公開されても起動時に表示されない", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.snooze());
    first.unmount();

    vi.setSystemTime(T0 + 25 * HOUR);
    const second = await launch("1.3.0");
    expect(second.result.current.available).toBeNull();
  });

  it("スキップを押すと閉じ、100日後の起動でも表示されない", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.skip());
    expect(first.result.current.available).toBeNull();
    first.unmount();

    vi.setSystemTime(T0 + 100 * 24 * HOUR);
    const second = await launch("1.2.0");
    expect(second.result.current.available).toBeNull();
  });

  it("スキップした後に1.3.0が出ると起動時に表示される", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.skip());
    first.unmount();

    const second = await launch("1.3.0");
    expect(second.result.current.available).toEqual({ version: "1.3.0" });
  });

  it("期間が終わってもスキップしたバージョンは起動時に表示されない", async () => {
    localStorage.setItem("mcx_dismissedUpdateVersion", "1.2.0");
    localStorage.setItem("mcx_updateSnoozeUntil", String(T0 - HOUR));
    const { result } = await launch("1.2.0");
    expect(result.current.available).toBeNull();
  });

  it.each([
    ["1.2.0をスキップした記録", "mcx_dismissedUpdateVersion", "1.2.0"],
    [
      "終了していないしばらく表示しない期間",
      "mcx_updateSnoozeUntil",
      String(T0 + HOUR),
    ],
  ])(
    "更新を確認を押すと%sがあっても更新ダイアログが表示される",
    async (_name, key, value) => {
      localStorage.setItem(key, value);
      const { result } = await launch("1.2.0");
      expect(result.current.available).toBeNull();
      await act(async () => await result.current.checkManually());
      expect(result.current.available).toEqual({ version: "1.2.0" });
    },
  );

  it.each([
    ["1.2.0をスキップした記録", "mcx_dismissedUpdateVersion", "1.2.0"],
    [
      "終了していないしばらく表示しない期間",
      "mcx_updateSnoozeUntil",
      String(T0 + HOUR),
    ],
  ])(
    "更新を確認から開いて後でを押しても%sは変わらない",
    async (_name, key, value) => {
      localStorage.setItem(key, value);
      const first = await launch("1.2.0");
      await act(async () => await first.result.current.checkManually());
      act(() => first.result.current.dismiss());
      expect(first.result.current.available).toBeNull();
      first.unmount();

      const second = await launch("1.2.0");
      expect(second.result.current.available).toBeNull();
      expect(localStorage.getItem(key)).toBe(value);
    },
  );

  it("しばらく表示しない期間中に押し直すと押し直した時刻から72時間になる", async () => {
    const first = await launch("1.2.0");
    act(() => first.result.current.snooze());
    first.unmount();

    vi.setSystemTime(T0 + 48 * HOUR);
    const second = await launch("1.2.0");
    expect(second.result.current.available).toBeNull();
    await act(async () => await second.result.current.checkManually());
    act(() => second.result.current.snooze());
    second.unmount();

    // 最初に押した時刻からは119時間後（押し直しから71時間後）
    vi.setSystemTime(T0 + 48 * HOUR + 71 * HOUR);
    const third = await launch("1.2.0");
    expect(third.result.current.available).toBeNull();
  });

  it("以前の版で後でを押して見送ったバージョンは起動時に表示されない", async () => {
    localStorage.setItem("mcx_dismissedUpdateVersion", "1.2.0");
    const { result } = await launch("1.2.0");
    expect(result.current.available).toBeNull();
  });

  it.each([
    ["空文字", ""],
    ["日時として読めない文字列", "あした"],
    ["現在時刻から72時間より先", String(T0 + 72 * HOUR + 1)],
  ])(
    "しばらく表示しない記録が%sのとき起動時に更新ダイアログが表示される",
    async (_name, record) => {
      localStorage.setItem("mcx_updateSnoozeUntil", record);
      const { result } = await launch("1.2.0");
      expect(result.current.available).toEqual({ version: "1.2.0" });
    },
  );

  describe("記録を保存できない環境", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      [
        "しばらく表示しない",
        (r: ReturnType<typeof useAppUpdater>) => r.snooze(),
      ],
      [
        "このバージョンをスキップ",
        (r: ReturnType<typeof useAppUpdater>) => r.skip(),
      ],
    ])(
      "%sを押すとダイアログが閉じて、起動し直すと再び表示される",
      async (_name, choose) => {
        const spy = vi
          .spyOn(Storage.prototype, "setItem")
          .mockImplementation(() => {
            throw new Error("quota");
          });
        try {
          const first = await launch("1.2.0");
          expect(first.result.current.available).toEqual({ version: "1.2.0" });
          act(() => choose(first.result.current));
          expect(first.result.current.available).toBeNull();
          first.unmount();

          const second = await launch("1.2.0");
          expect(second.result.current.available).toEqual({ version: "1.2.0" });
        } finally {
          spy.mockRestore();
        }
      },
    );
  });
});

describe("useAppUpdater（Android の更新情報の取得失敗）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([403, 500])(
    "更新情報の取得先が %i を返したとき手動の確認は更新なしではなく失敗になる",
    async (status) => {
      const actual = await vi.importActual<
        typeof import("../services/updater")
      >("../services/updater");
      vi.mocked(createUpdater).mockImplementation(actual.createUpdater);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status }));
      const { result } = renderHook(() => useAppUpdater(true, false));

      await act(() => result.current.checkManually());

      expect(result.current.manualResult).toBe("error");
      expect(result.current.checking).toBe(false);
    },
  );
});

describe("useAppUpdater（ダウンロードが進まないとき）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function startInstall(isMobile: boolean) {
    let report!: (p: unknown) => void;
    let fail!: (e: Error) => void;
    vi.mocked(createUpdater).mockReturnValue({
      check: vi.fn().mockResolvedValue({ version: "1.2.0" }),
      install: vi.fn().mockImplementation((onProgress) => {
        report = onProgress;
        return new Promise<void>((_resolve, reject) => {
          fail = reject;
        });
      }),
    });
    const { result } = renderHook(() => useAppUpdater(isMobile));
    await act(async () => {});
    act(() => {
      void result.current.install();
    });
    return {
      result,
      report: (p: unknown) => act(() => report(p)),
      fail: () => act(async () => fail(new Error("boom"))),
      wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
    };
  }

  const downloading = { phase: "downloading", downloaded: 1, total: 10 };

  it("一定時間進まなければ止まっていることを知らせ、再開したら進捗に戻る", async () => {
    const { result, report, wait } = await startInstall(false);
    report(downloading);
    wait(59_000);
    expect(result.current.progress).toEqual(downloading);
    wait(1_000);
    expect(result.current.progress).toEqual({ phase: "stalled" });
    expect(result.current.installing).toBe(true);

    report(downloading);
    expect(result.current.progress).toEqual(downloading);
  });

  it("最初のデータが届かないときも止まっていることを知らせる", async () => {
    const { result, wait } = await startInstall(false);
    wait(60_000);
    expect(result.current.progress).toEqual({ phase: "stalled" });
  });

  it("ダウンロードの後のインストール中は止まっているとみなさない", async () => {
    const { result, report, wait } = await startInstall(false);
    report({ phase: "installing" });
    wait(120_000);
    expect(result.current.progress).toEqual({ phase: "installing" });
  });

  it("失敗した後に止まっている表示へ変わらない", async () => {
    const { result, fail, wait } = await startInstall(false);
    await fail();
    wait(120_000);
    expect(result.current.progress).toBeNull();
    expect(result.current.installing).toBe(false);
  });

  it("閉じた後に失敗したエラーは、次に見つけた更新のダイアログへ持ち越さない", async () => {
    const { result, fail, wait } = await startInstall(false);
    wait(60_000);
    act(() => result.current.dismiss());
    await fail();
    await act(() => result.current.checkManually());
    expect(result.current.available).not.toBeNull();
    expect(result.current.installError).toBeNull();
  });

  it("進捗が届かないAndroidでは止まっているとみなさない", async () => {
    const { result, report, wait } = await startInstall(true);
    const unknown = { phase: "downloading", downloaded: 0, total: null };
    report(unknown);
    wait(120_000);
    expect(result.current.progress).toEqual(unknown);
  });
});

describe("useAppUpdater（インストーラを起動できずにアプリを起動し直した後）", () => {
  const FAILURE =
    "更新のインストーラを起動できなかったため、アプリを起動し直しました。もう一度「更新する」を押してください。";

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    recordInstallerLaunchFailure();
  });

  async function launch(check: () => Promise<{ version: string } | null>) {
    vi.mocked(createUpdater).mockReturnValue({ check, install: vi.fn() });
    const { result, unmount } = renderHook(() => useAppUpdater(false));
    await waitFor(() => expect(result.current.checking).toBe(false));
    const shown = {
      version: result.current.available?.version,
      error: result.current.installError,
    };
    unmount();
    return shown;
  }

  it("見送り中のバージョンでも失敗の文言付きで表示し、次の起動では繰り返さない", async () => {
    localStorage.setItem("mcx_dismissedUpdateVersion", "1.2.0");
    const found = async () => ({ version: "1.2.0" });
    expect(await launch(found)).toEqual({ version: "1.2.0", error: FAILURE });
    expect(await launch(found)).toEqual({ version: undefined, error: null });
  });

  it("更新を確認できなかったときは、確認できた次の起動で知らせる", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await launch(async () => Promise.reject(new Error("offline")));
    error.mockRestore();
    expect(await launch(async () => ({ version: "1.2.0" }))).toEqual({
      version: "1.2.0",
      error: FAILURE,
    });
  });

  it("更新が無くなっていれば記録を消し、後の更新で失敗を出さない", async () => {
    await launch(async () => null);
    expect(await launch(async () => ({ version: "1.3.0" }))).toEqual({
      version: "1.3.0",
      error: null,
    });
  });
});
