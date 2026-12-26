import { BundleType, getBundleType, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { IPC_COMMANDS } from "@/constants/ipc";
import { fetchLatestRelease } from "../lib/githubRelease";
import { recordInstallerLaunchFailure } from "../lib/installerLaunchFailure";
import { InstallError, isInstallErrorCode } from "../lib/installError";
import { logError } from "../lib/log";
import { isNewerVersion } from "../lib/version";
import { createMockUpdater, parseMockUpdaterKind } from "./mockUpdater";
import { requestAppRelaunch } from "./relaunch";

export interface AppUpdate {
  version: string;
  notes?: string;
  /** アプリ内では適用できず、リリースページから利用者が自分で入れる更新（deb 版） */
  viaReleasePage?: true;
}

/** 更新適用中の処理状態。UI で進捗表示するために通知する。 */
export type UpdateProgress =
  | { phase: "downloading"; downloaded: number; total: number | null }
  | { phase: "installing" }
  | { phase: "restarting" }
  // デスクトップ: ダウンロードの進捗が一定時間届いていない（useAppUpdater が判定する）
  | { phase: "stalled" }
  // Android: ダウンロードと検証を終え、OS のインストーラを開いた後
  | { phase: "awaitingInstall" };

export type UpdateProgressCallback = (progress: UpdateProgress) => void;

export interface Updater {
  /** 更新があれば情報を返す。無ければ null。 */
  check(): Promise<AppUpdate | null>;
  /** 直近の check() で見つかった更新を適用する。進捗は onProgress で通知する。 */
  install(onProgress?: UpdateProgressCallback): Promise<void>;
}

/** 更新確認の上限（ms）。プラグインはこの値をダウンロードには引き継がない */
const CHECK_TIMEOUT_MS = 30_000;

/**
 * ウィンドウの位置を保存する。Windows はインストーラの起動と同時にプロセスが終わるため、
 * インストールの直前に呼ぶ。位置が残らないだけなので、失敗しても更新は続ける。
 */
async function saveWindowState(): Promise<void> {
  try {
    await invoke(IPC_COMMANDS.SAVE_WINDOW_STATE);
  } catch (e) {
    console.warn("failed to save the window state before updating", e);
  }
}

/**
 * Windows のプラグインは、インストーラを起動する直前に全ウィンドウを隠し、設定ストアも閉じる。
 * 起動に失敗しても元に戻さないため、隠れていたらアプリを起動し直す。
 * 署名の検証など、その前の失敗ではウィンドウが残っているので何もしない。
 */
async function relaunchIfWindowsWereHidden(): Promise<void> {
  try {
    if (await getCurrentWindow().isVisible()) return;
    recordInstallerLaunchFailure();
    await requestAppRelaunch();
  } catch (e) {
    logError("updater:relaunchIfWindowsWereHidden")(e);
  }
}

function createDesktopUpdater(): Updater {
  let pending: Update | null = null;
  return {
    async check() {
      pending = null;
      const found = await check({ timeout: CHECK_TIMEOUT_MS });
      if (!found) return null;
      const update = {
        version: found.version,
        notes: found.body || undefined,
      };
      // deb 版はアプリ内更新の対象外。プラグインは deb でも `pkexec dpkg -i` まで進めてしまうため、
      // 適用対象として残さない。
      if ((await getBundleType()) === BundleType.Deb) {
        return { ...update, viaReleasePage: true };
      }
      pending = found;
      return update;
    },
    async install(onProgress) {
      if (!pending) return;
      let total: number | null = null;
      let downloaded = 0;
      const update = pending;
      await update.download((event) => {
        switch (event.event) {
          case "Started":
            total = event.data.contentLength ?? null;
            downloaded = 0;
            onProgress?.({ phase: "downloading", downloaded, total });
            break;
          case "Progress":
            downloaded += event.data.chunkLength;
            onProgress?.({ phase: "downloading", downloaded, total });
            break;
          case "Finished":
            onProgress?.({ phase: "installing" });
            break;
        }
      });
      // ダウンロード中に動かした位置も残るよう、終わってから保存する
      await saveWindowState();
      try {
        await update.install();
      } catch (e) {
        await relaunchIfWindowsWereHidden();
        throw e;
      }
      onProgress?.({ phase: "restarting" });
      await requestAppRelaunch();
    },
  };
}

// Android: GitHub Releases API で最新版を検出し、APK をインストーラ経由で適用する。
function createMobileUpdater(): Updater {
  let apkUrl: string | null = null;
  let apkSha256: string | null = null;
  return {
    async check() {
      const current = await getVersion();
      const release = await fetchLatestRelease();
      if (!isNewerVersion(release.version, current)) return null;
      if (!release.apkUrl) {
        throw new Error(`release ${release.version} has no APK asset`);
      }
      apkUrl = release.apkUrl;
      apkSha256 = release.apkSha256 ?? null;
      return { version: release.version, notes: release.notes };
    },
    async install(onProgress) {
      if (!apkUrl) return;
      // Android はネイティブ側にダウンロードを委ねるため進捗チャネルが無い。
      // 不確定のダウンロード状態を通知してフリーズに見えないようにする。
      onProgress?.({ phase: "downloading", downloaded: 0, total: null });
      // fail-closed: APIのdigestから得た期待ハッシュが無ければインストールしない（改ざん・欠落を fail-closed に倒す）
      if (!apkSha256) throw new Error("update rejected: apk digest not found");
      try {
        await invoke(IPC_COMMANDS.INSTALL_APK_UPDATE, {
          url: apkUrl,
          expectedSha256: apkSha256,
        });
      } catch (e) {
        // 許可なし・ダウンロード失敗・ハッシュ不一致・インストーラ起動失敗は、
        // 呼び出し側が原因に応じた案内を出して再試行できるよう専用のエラーにする。
        if (isInstallErrorCode(e)) {
          throw new InstallError(e);
        }
        throw e;
      }
      // invoke はダウンロード・検証・インストーラ起動までが終わってから返る。
      // インストーラの結果は届かないので、開いたことだけを UI に伝える。
      onProgress?.({ phase: "awaitingInstall" });
    },
  };
}

export function createUpdater(isMobile: boolean): Updater {
  // 更新試験ビルド専用。未設定なら分岐ごとビルド時に除去される。
  if (import.meta.env.VITE_UPDATER_MOCK) {
    const kind = parseMockUpdaterKind(import.meta.env.VITE_UPDATER_MOCK);
    if (kind) return createMockUpdater(kind);
  }
  return isMobile ? createMobileUpdater() : createDesktopUpdater();
}
