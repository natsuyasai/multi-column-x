import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import i18n from "@/i18n";
import { STORAGE_KEYS } from "../constants/ipc";
import { InstallError, type InstallErrorCode } from "../lib/installError";
import { logError } from "../lib/log";
import { shouldAutoPrompt } from "../lib/updatePrompt";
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

type ManualResult = "idle" | "none" | "error";

function readDismissed(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.DISMISSED_UPDATE_VERSION);
  } catch {
    return null;
  }
}

export function useAppUpdater(isMobile: boolean, ready: boolean = true) {
  const updater = useMemo(() => createUpdater(isMobile), [isMobile]);
  const [available, setAvailable] = useState<AppUpdate | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [manualResult, setManualResult] = useState<ManualResult>("idle");
  const [installError, setInstallError] = useState<string | null>(null);

  // updater インスタンスごとに一度、起動時の自動チェックを行う。見送り済みバージョンは表示しない。
  // isMobile が確定して updater が mobile 実装へ切り替わった際にも確実にチェックするため、
  // started 判定は updater 単位で持つ（false→true 切替で再チェックされる）。
  // ready が false の間はチェックしない（カラム復元前に UpdateDialog がネイティブ WebView の裏へ
  // 隠れるのを防ぐため、復元完了で ready=true になってから初めてチェックする）。
  const checkedUpdaterRef = useRef<Updater | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (checkedUpdaterRef.current === updater) return;
    checkedUpdaterRef.current = updater;
    setChecking(true);
    updater
      .check()
      .then((upd) => {
        if (upd && shouldAutoPrompt(upd.version, readDismissed())) {
          setAvailable(upd);
        }
      })
      .catch(logError("useAppUpdater:startupCheck"))
      .finally(() => setChecking(false));
  }, [updater, ready]);

  // 手動チェック。見送り記録を無視して結果を表示する。
  const checkManually = useCallback(async () => {
    setChecking(true);
    setManualResult("idle");
    try {
      const upd = await updater.check();
      if (upd) {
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

  const install = useCallback(async () => {
    setInstalling(true);
    setProgress(null);
    setInstallError(null);
    let lastPhase: string | null = null;
    try {
      await updater.install((p) => {
        setProgress(p);
        lastPhase = p.phase;
      });
      // awaitingInstall: OSがAPKダウンロードを継続中のため状態を維持してボタン再押下を防ぐ
      if (lastPhase !== "awaitingInstall") {
        setInstalling(false);
        setProgress(null);
      }
    } catch (e) {
      logError("useAppUpdater:install")(e);
      setInstalling(false);
      setProgress(null);
      setInstallError(
        e instanceof InstallError
          ? i18n.t(`messages:update.${INSTALL_ERROR_MESSAGE_KEYS[e.code]}`)
          : i18n.t("messages:update.installFailed"),
      );
    }
  }, [updater]);

  // 「後で」: 該当バージョンを見送り記録し、ダイアログを閉じる。
  const dismiss = useCallback(() => {
    if (available) {
      try {
        localStorage.setItem(
          STORAGE_KEYS.DISMISSED_UPDATE_VERSION,
          available.version,
        );
      } catch {}
    }
    setAvailable(null);
    setInstallError(null);
  }, [available]);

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
  };
}
