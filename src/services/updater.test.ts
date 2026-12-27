import { BundleType, getBundleType, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check } from "@tauri-apps/plugin-updater";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { fetchLatestRelease } from "../lib/githubRelease";
import { hasInstallerLaunchFailure } from "../lib/installerLaunchFailure";
import { InstallError } from "../lib/installError";
import { createUpdater } from "./updater";

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/api/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/app")>()),
  getBundleType: vi.fn(),
  getVersion: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("../lib/githubRelease", () => ({
  fetchLatestRelease: vi.fn(),
}));

const DUMMY_SHA256 = "0123456789abcdef".repeat(4);

type DownloadEvents = Parameters<
  NonNullable<Awaited<ReturnType<typeof check>>>["download"]
>[0];

/** 確認すると見つかる、プラグインの更新（ダウンロードとインストールは既定で成功する） */
function foundUpdate(
  overrides: {
    download?: (onEvent: DownloadEvents) => Promise<void>;
    install?: () => Promise<void>;
  } = {},
) {
  const update = {
    version: "1.2.0",
    body: "",
    download: vi.fn(overrides.download ?? (async () => {})),
    install: vi.fn(overrides.install ?? (async () => {})),
  };
  vi.mocked(check).mockResolvedValue(update as never);
  return update;
}

function invokedCommands() {
  return vi.mocked(invoke).mock.calls.map(([command]) => command);
}

describe("desktop updater", () => {
  beforeEach(() => vi.clearAllMocks());

  it("更新があればversionとnotesを返す", async () => {
    vi.mocked(check).mockResolvedValue({
      version: "1.2.0",
      body: "fixes",
    } as never);
    const u = createUpdater(false);
    expect(await u.check()).toEqual({ version: "1.2.0", notes: "fixes" });
  });

  it("更新が無ければnullを返す", async () => {
    vi.mocked(check).mockResolvedValue(null as never);
    const u = createUpdater(false);
    expect(await u.check()).toBeNull();
  });

  it("応答が無いまま待ち続けないよう時間の上限を付けて確認する", async () => {
    vi.mocked(check).mockResolvedValue(null as never);
    await createUpdater(false).check();
    expect(check).toHaveBeenCalledWith({ timeout: 30_000 });
  });

  it("ダウンロード・ウィンドウの位置の保存・インストール・再起動の順に行う", async () => {
    // 位置の保存は、ダウンロード中に動かした位置が残り、かつプロセスが終わる
    // （Windows のインストーラの起動）より前でなければならない
    const steps: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command) => {
      await Promise.resolve();
      steps.push(command);
    });
    foundUpdate({
      download: async () => {
        await Promise.resolve();
        steps.push("download");
      },
      install: async () => {
        await Promise.resolve();
        steps.push("install");
      },
    });
    const u = createUpdater(false);
    await u.check();
    await u.install((p) => {
      if (p.phase === "restarting") steps.push(p.phase);
    });
    expect(steps).toEqual([
      "download",
      IPC_COMMANDS.SAVE_WINDOW_STATE,
      "install",
      "restarting",
      IPC_COMMANDS.RELAUNCH_APP,
    ]);
  });

  it("ダウンロードに失敗したら、位置の保存もインストールも再起動もしない", async () => {
    const update = foundUpdate({
      download: async () => Promise.reject(new Error("network")),
    });
    const u = createUpdater(false);
    await u.check();
    await expect(u.install()).rejects.toThrow("network");
    expect(update.install).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("ウィンドウの状態の保存に失敗しても更新を続ける", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValueOnce("save failed");
    const update = foundUpdate();
    const u = createUpdater(false);
    await u.check();
    await u.install();
    expect(update.install).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenLastCalledWith(IPC_COMMANDS.RELAUNCH_APP);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  describe("インストールに失敗したとき", () => {
    beforeEach(() => localStorage.clear());

    async function installFailing(isVisible: () => Promise<boolean>) {
      vi.mocked(getCurrentWindow).mockReturnValue({ isVisible } as never);
      foundUpdate({ install: async () => Promise.reject("install failed") });
      const u = createUpdater(false);
      await u.check();
      await expect(u.install()).rejects.toBe("install failed");
    }

    it("プラグインが終了の準備でウィンドウを隠した後なら、失敗を記録してアプリを起動し直す", async () => {
      await installFailing(async () => false);
      expect(invokedCommands()).toEqual([
        IPC_COMMANDS.SAVE_WINDOW_STATE,
        IPC_COMMANDS.RELAUNCH_APP,
      ]);
      expect(hasInstallerLaunchFailure()).toBe(true);
    });

    it("ウィンドウが表示されたままなら、起動し直さない", async () => {
      await installFailing(async () => true);
      expect(invokedCommands()).toEqual([IPC_COMMANDS.SAVE_WINDOW_STATE]);
      expect(hasInstallerLaunchFailure()).toBe(false);
    });

    it("ウィンドウの状態を調べられなくても、元の失敗を伝える", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await installFailing(async () => Promise.reject(new Error("no window")));
      expect(invokedCommands()).toEqual([IPC_COMMANDS.SAVE_WINDOW_STATE]);
      error.mockRestore();
    });
  });

  it("installはダウンロードイベントを進捗通知へ変換する", async () => {
    // download に渡された onEvent を呼び出してイベント列を再現する。
    foundUpdate({
      download: async (onEvent) => {
        onEvent?.({ event: "Started", data: { contentLength: 1000 } });
        onEvent?.({ event: "Progress", data: { chunkLength: 400 } });
        onEvent?.({ event: "Progress", data: { chunkLength: 600 } });
        onEvent?.({ event: "Finished" });
      },
    });
    const u = createUpdater(false);
    await u.check();
    const progress = vi.fn();
    await u.install(progress);
    expect(progress.mock.calls.map((c) => c[0])).toEqual([
      { phase: "downloading", downloaded: 0, total: 1000 },
      { phase: "downloading", downloaded: 400, total: 1000 },
      { phase: "downloading", downloaded: 1000, total: 1000 },
      { phase: "installing" },
      { phase: "restarting" },
    ]);
  });

  it("contentLengthが無い場合はtotalをnullで通知する", async () => {
    foundUpdate({
      download: async (onEvent) => {
        onEvent?.({ event: "Started", data: {} });
        onEvent?.({ event: "Progress", data: { chunkLength: 400 } });
        onEvent?.({ event: "Finished" });
      },
    });
    const u = createUpdater(false);
    await u.check();
    const progress = vi.fn();
    await u.install(progress);
    expect(progress.mock.calls[0][0]).toEqual({
      phase: "downloading",
      downloaded: 0,
      total: null,
    });
  });
});

describe("mobile updater", () => {
  beforeEach(() => vi.clearAllMocks());

  it("新しいバージョンがあればversion/notesを返す", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      notes: "n",
      apkUrl: "u",
    });
    const u = createUpdater(true);
    expect(await u.check()).toEqual({ version: "1.2.0", notes: "n" });
  });

  it("同一バージョンならnull", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.2.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "u",
    });
    const u = createUpdater(true);
    expect(await u.check()).toBeNull();
  });

  it("新しいリリースにAPKが無いとき更新なしと区別できるよう確認の失敗にする", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({ version: "1.2.0" });
    await expect(createUpdater(true).check()).rejects.toThrow("APK");
  });

  it("APKの無いリリースでも現在より新しくなければ更新なしになる", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.2.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({ version: "1.2.0" });
    expect(await createUpdater(true).check()).toBeNull();
  });

  it("installはcheckで得たapkUrlとdigest由来のsha256でinstall_apk_updateを呼ぶ", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
      apkSha256: DUMMY_SHA256,
    });
    const u = createUpdater(true);
    await u.check();
    await u.install();
    expect(invoke).toHaveBeenCalledWith("install_apk_update", {
      url: "https://x/app.apk",
      expectedSha256: DUMMY_SHA256,
    });
  });

  it("installは進捗チャネルが無いため不確定のダウンロード状態を通知する", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
      apkSha256: DUMMY_SHA256,
    });
    const u = createUpdater(true);
    await u.check();
    const progress = vi.fn();
    await u.install(progress);
    expect(progress).toHaveBeenCalledWith({
      phase: "downloading",
      downloaded: 0,
      total: null,
    });
  });

  it("installは端末の提供元不明アプリの許可が無いとき許可要求のエラーで失敗しawaitingInstallを通知しない", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
      apkSha256: DUMMY_SHA256,
    });
    vi.mocked(invoke).mockRejectedValueOnce("install_permission_required");
    const u = createUpdater(true);
    await u.check();
    const progress = vi.fn();
    await expect(u.install(progress)).rejects.toEqual(
      new InstallError("install_permission_required"),
    );
    expect(progress).not.toHaveBeenCalledWith({ phase: "awaitingInstall" });
  });

  it.each(["download_failed", "hash_mismatch", "installer_launch_failed"])(
    "installはネイティブが%sで失敗を返したとき原因付きのエラーで失敗しawaitingInstallを通知しない",
    async (code) => {
      vi.mocked(getVersion).mockResolvedValue("1.0.0");
      vi.mocked(fetchLatestRelease).mockResolvedValue({
        version: "1.2.0",
        apkUrl: "https://x/app.apk",
        apkSha256: DUMMY_SHA256,
      });
      vi.mocked(invoke).mockRejectedValueOnce(code);
      const u = createUpdater(true);
      await u.check();
      const progress = vi.fn();
      await expect(u.install(progress)).rejects.toEqual(
        new InstallError(code as never),
      );
      expect(progress).not.toHaveBeenCalledWith({ phase: "awaitingInstall" });
    },
  );

  it("installは許可以外のinvoke失敗をそのまま投げる", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
      apkSha256: DUMMY_SHA256,
    });
    vi.mocked(invoke).mockRejectedValueOnce("boom");
    const u = createUpdater(true);
    await u.check();
    await expect(u.install()).rejects.toBe("boom");
  });

  it("installはinvoke完了後にawaitingInstallを通知する", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
      apkSha256: DUMMY_SHA256,
    });
    const u = createUpdater(true);
    await u.check();
    const progress = vi.fn();
    await u.install(progress);
    expect(progress.mock.calls.map((c) => c[0])).toEqual([
      { phase: "downloading", downloaded: 0, total: null },
      { phase: "awaitingInstall" },
    ]);
  });

  it("apkSha256が無ければinstallはエラーを投げる", async () => {
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({
      version: "1.2.0",
      apkUrl: "https://x/app.apk",
    });
    const u = createUpdater(true);
    await u.check();
    await expect(u.install()).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("配布形式ごとの更新方法", () => {
  const download = vi.fn();
  const install = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(check).mockResolvedValue({
      version: "1.2.0",
      body: "fixes",
      download,
      install,
    } as never);
  });

  it("deb 版で更新があるときリリースページから入れる更新として返す", async () => {
    vi.mocked(getBundleType).mockResolvedValue(BundleType.Deb);
    expect(await createUpdater(false).check()).toEqual({
      version: "1.2.0",
      notes: "fixes",
      viaReleasePage: true,
    });
  });

  it("deb 版では適用を呼んでもダウンロードもインストールも再起動もしない", async () => {
    vi.mocked(getBundleType).mockResolvedValue(BundleType.Deb);
    const u = createUpdater(false);
    await u.check();
    await u.install();
    expect(download).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([BundleType.AppImage, BundleType.Nsis])(
    "%s 版では従来どおりアプリ内で更新する",
    async (bundleType) => {
      vi.mocked(getBundleType).mockResolvedValue(bundleType);
      const u = createUpdater(false);
      expect(await u.check()).toEqual({ version: "1.2.0", notes: "fixes" });
      await u.install();
      expect(download).toHaveBeenCalledOnce();
      expect(install).toHaveBeenCalledOnce();
    },
  );

  it("配布形式を調べられないとき確認の失敗になり適用もできない", async () => {
    vi.mocked(getBundleType).mockRejectedValue(new Error("no bundle type"));
    const u = createUpdater(false);
    await expect(u.check()).rejects.toThrow("no bundle type");
    await u.install();
    expect(download).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });
});

describe("モック指定の切り替え", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("モック種別を指定しないときデスクトップは本物の更新確認を使う", async () => {
    vi.stubEnv("VITE_UPDATER_MOCK", "");
    vi.mocked(check).mockResolvedValue(null as never);
    await createUpdater(false).check();
    expect(check).toHaveBeenCalledOnce();
  });

  it("モック種別を指定しないときモバイルは本物のリリース取得を使う", async () => {
    vi.stubEnv("VITE_UPDATER_MOCK", "");
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({ version: "1.0.0" });
    await createUpdater(true).check();
    expect(fetchLatestRelease).toHaveBeenCalledOnce();
  });

  it("未知のモック種別を指定したとき本物の更新確認を使う", async () => {
    vi.stubEnv("VITE_UPDATER_MOCK", "unknown");
    vi.mocked(check).mockResolvedValue(null as never);
    await createUpdater(false).check();
    expect(check).toHaveBeenCalledOnce();
  });

  it("未知のモック種別を指定したときモバイルは本物のリリース取得を使う", async () => {
    vi.stubEnv("VITE_UPDATER_MOCK", "unknown");
    vi.mocked(getVersion).mockResolvedValue("1.0.0");
    vi.mocked(fetchLatestRelease).mockResolvedValue({ version: "1.0.0" });
    await createUpdater(true).check();
    expect(fetchLatestRelease).toHaveBeenCalledOnce();
  });
});
