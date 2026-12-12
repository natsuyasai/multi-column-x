import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { IPC_COMMANDS } from "@/constants/ipc";
import { fetchLatestRelease } from "../lib/githubRelease";
import {
  INSTALL_PERMISSION_REQUIRED_CODE,
  InstallPermissionRequiredError,
} from "../lib/installPermissionError";
import { isNewerVersion } from "../lib/version";
import { createMockUpdater, parseMockUpdaterKind } from "./mockUpdater";
import { requestAppRelaunch } from "./relaunch";

export interface AppUpdate {
  version: string;
  notes?: string;
}

/** 更新適用中の処理状態。UI で進捗表示するために通知する。 */
export type UpdateProgress =
  | { phase: "downloading"; downloaded: number; total: number | null }
  | { phase: "installing" }
  | { phase: "restarting" }
  // Android: OSがAPKダウンロードを引き継いだ後の待機状態
  | { phase: "awaitingInstall" };

export type UpdateProgressCallback = (progress: UpdateProgress) => void;

export interface Updater {
  /** 更新があれば情報を返す。無ければ null。 */
  check(): Promise<AppUpdate | null>;
  /** 直近の check() で見つかった更新を適用する。進捗は onProgress で通知する。 */
  install(onProgress?: UpdateProgressCallback): Promise<void>;
}

function createDesktopUpdater(): Updater {
  let pending: Update | null = null;
  return {
    async check() {
      pending = await check();
      if (!pending) return null;
      return { version: pending.version, notes: pending.body || undefined };
    },
    async install(onProgress) {
      if (!pending) return;
      let total: number | null = null;
      let downloaded = 0;
      await pending.downloadAndInstall((event) => {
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
      if (!release || !isNewerVersion(release.version, current)) return null;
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
        // 端末の「不明なアプリのインストール」が未許可のときは設定画面が開かれ、
        // 更新は開始されない。呼び出し側が許可を促して再試行できるよう専用のエラーにする。
        if (e === INSTALL_PERMISSION_REQUIRED_CODE) {
          throw new InstallPermissionRequiredError();
        }
        throw e;
      }
      // invoke はバックグラウンド Thread を起動して即 return する fire-and-forget。
      // OS がダウンロードを引き継いだことを UI に伝え、ボタン再押下を防ぐ。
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
