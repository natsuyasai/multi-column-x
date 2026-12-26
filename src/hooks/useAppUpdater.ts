import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import i18n from "@/i18n";
import { STORAGE_KEYS } from "../constants/ipc";
import {
  clearInstallerLaunchFailure,
  hasInstallerLaunchFailure,
} from "../lib/installerLaunchFailure";
import { InstallError, type InstallErrorCode } from "../lib/installError";
import { logError } from "../lib/log";
import { shouldAutoPrompt, snoozeUntil } from "../lib/updatePrompt";
import { openReleasePage } from "../services/releasePage";
import {
  createUpdater,
  type AppUpdate,
  type Updater,
  type UpdateProgress,
} from "../services/updater";

// インストール失敗の原因ごとの案内文言のキー（messages.json の `update.` 配下）。
const INSTALL_ERROR_MESSAGE_KEYS = {
  install_permission_required: "installPermissionRequired",
  download_failed: "installDownloadFailed",
  hash_mismatch: "installHashMismatch",
  installer_launch_failed: "installLauncherFailed",
} as const satisfies Record<InstallErrorCode, string>;

/** ダウンロードの進捗がこの時間届かなければ、止まっているとみなす（ms） */
const DOWNLOAD_STALL_MS = 60_000;

type ManualResult = "idle" | "none" | "error";

function readRecord(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// 保存できなくてもダイアログは閉じる（次回起動時に再び表示されるだけ）
function writeRecord(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function useAppUpdater(isMobile: boolean, ready: boolean = true) {
  const updater = useMemo(() => createUpdater(isMobile), [isMobile]);
  const [available, setAvailable] = useState<AppUpdate | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [manualResult, setManualResult] = useState<ManualResult>("idle");
  const [installError, setInstallError] = useState<string | null>(null);

  // updater インスタンスごとに一度、起動時の自動チェックを行う。見送り済み（スキップ・しばらく表示しない期間中）は表示しない。
  // isMobile が確定して updater が mobile 実装へ切り替わった際にも確実にチェックするため、
  // started 判定は updater 単位で持つ（false→true 切替で再チェックされる）。
  // ready が false の間はチェックしない（設定の読み込み後に ready=true になってから初めてチェックする）。
  const checkedUpdaterRef = useRef<Updater | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (checkedUpdaterRef.current === updater) return;
    checkedUpdaterRef.current = updater;
    setChecking(true);
    updater
      .check()
      .then((upd) => {
        // インストーラを起動できずに起動し直した直後は、見送り中でも失敗を1回だけ知らせる。
        // 確認に失敗したときはここに来ないので、記録は次の起動まで残る
        const installerLaunchFailed = hasInstallerLaunchFailure();
        clearInstallerLaunchFailure();
        if (upd && installerLaunchFailed) {
          setInstallError(i18n.t("messages:update.installerLaunchFailed"));
          setAvailable(upd);
        } else if (
          upd &&
          shouldAutoPrompt(
            upd.version,
            {
              skippedVersion: readRecord(STORAGE_KEYS.SKIPPED_UPDATE_VERSION),
              snoozeUntilRecord: readRecord(STORAGE_KEYS.UPDATE_SNOOZE_UNTIL),
            },
            Date.now(),
          )
        ) {
          setAvailable(upd);
        }
      })
      .catch(logError("useAppUpdater:startupCheck"))
      .finally(() => setChecking(false));
  }, [updater, ready]);

  // 手動チェック。見送りの記録（スキップ・しばらく表示しない）を無視して結果を表示する。
  const checkManually = useCallback(async () => {
    setChecking(true);
    setManualResult("idle");
    try {
      const upd = await updater.check();
      if (upd) {
        // 前回のダイアログを閉じた後に届いた失敗を、新しいダイアログに出さない
        setInstallError(null);
        setAvailable(upd);
      } else {
        setManualResult("none");
      }
    } catch (e) {
      logError("useAppUpdater:checkManually")(e);
      setManualResult("error");
    } finally {
      setChecking(false);
    }
  }, [updater]);

  const installInApp = useCallback(async () => {
    setInstalling(true);
    setProgress(null);
    setInstallError(null);
    let lastPhase: string | null = null;
    // デスクトップのダウンロードは中止できず、データが来ないと終わりもしない。止まっている間は
    // ダイアログを閉じられるように知らせる。Android は途中の進捗が届かないので判定できない。
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const watchStall = (downloading: boolean) => {
      clearTimeout(stallTimer);
      if (!downloading || isMobile) return;
      stallTimer = setTimeout(
        () => setProgress({ phase: "stalled" }),
        DOWNLOAD_STALL_MS,
      );
    };
    watchStall(true);
    try {
      await updater.install((p) => {
        watchStall(p.phase === "downloading");
        setProgress(p);
        lastPhase = p.phase;
      });
      setInstalling(false);
      // インストーラを開いた後は、案内を残したままやり直しも中止もできるようにする
      // （インストーラでキャンセルして戻ってきたことは通知されない）
      if (lastPhase !== "awaitingInstall") setProgress(null);
    } catch (e) {
      logError("useAppUpdater:install")(e);
      setInstalling(false);
      setProgress(null);
      setInstallError(
        e instanceof InstallError
          ? i18n.t(`messages:update.${INSTALL_ERROR_MESSAGE_KEYS[e.code]}`)
          : i18n.t("messages:update.installFailed"),
      );
    } finally {
      clearTimeout(stallTimer);
    }
  }, [updater, isMobile]);

  // アプリ内で適用できない更新はリリースページを開くだけにし、ダイアログは残す
  const viaReleasePage = available?.viaReleasePage ?? false;
  const install = useCallback(async () => {
    if (!viaReleasePage) return installInApp();
    setInstallError(null);
    try {
      await openReleasePage();
    } catch (e) {
      logError("useAppUpdater:openReleasePage")(e);
      setInstallError(i18n.t("messages:update.openReleasePageFailed"));
    }
  }, [viaReleasePage, installInApp]);

  const close = useCallback(() => {
    setAvailable(null);
    setInstallError(null);
    setProgress((p) => (p?.phase === "awaitingInstall" ? null : p));
  }, []);

  // 「後で」: 何も記録せずに閉じる（次回起動時に再び表示される）。
  const dismiss = close;

  // 「しばらく表示しない」: 期間の終了時刻を記録して閉じる。
  const snooze = useCallback(() => {
    writeRecord(
      STORAGE_KEYS.UPDATE_SNOOZE_UNTIL,
      String(snoozeUntil(Date.now())),
    );
    close();
  }, [close]);

  // 「このバージョンをスキップ」: 該当バージョンを記録して閉じる。
  const skip = useCallback(() => {
    if (available) {
      writeRecord(STORAGE_KEYS.SKIPPED_UPDATE_VERSION, available.version);
    }
    close();
  }, [available, close]);

  return {
    available,
    checking,
    installing,
    progress,
    manualResult,
    installError,
    checkManually,
    install,
    dismiss,
    snooze,
    skip,
  };
}
