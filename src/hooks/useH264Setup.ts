import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import { isAppError, type AppErrorInfo } from "@/lib/appError";
import { logError } from "@/lib/log";
import { requestAppRelaunch } from "@/services/relaunch";
import { useAppStore } from "@/store/useAppStore";

export type H264DownloadState = "idle" | "downloading" | "success" | "error";

/**
 * 取得失敗の内容。Rust 由来の AppError はコードのまま保持し、表示時に翻訳する（言語切替に追従するため）。
 * それ以外（Error・string）は文字列に正規化する。
 */
export type H264DownloadError = AppErrorInfo | string;

/** 「今すぐ再起動」の失敗内容。扱いは H264DownloadError と同じ。 */
export type H264RelaunchError = AppErrorInfo | string;

/** invoke の失敗値を表示用の失敗内容に正規化する。 */
function toErrorInfo(e: unknown): AppErrorInfo | string {
  if (isAppError(e)) return e;
  return e instanceof Error ? e.message : String(e);
}

/** Rust 側 `check_media_codec_support` の戻り値（camelCase） */
interface MediaCodecStatus {
  h264Available: boolean;
  aacAvailable: boolean;
  h264DownloadApplicable: boolean;
}

interface H264PromptConditions {
  /** H.264 をダウンロードして有効化できる環境（Linux の AppImage）か */
  downloadApplicable: boolean;
  h264Available: boolean;
  /** ユーザーが案内を拒否済みか */
  dismissed: boolean;
}

/** 起動時の H.264 取得案内を表示するかの判定（ハードウェアデコード可否は影響しない） */
export function shouldShowH264Prompt({
  downloadApplicable,
  h264Available,
  dismissed,
}: H264PromptConditions): boolean {
  return downloadApplicable && !h264Available && !dismissed;
}

/**
 * H.264 デコーダの取得案内と取得操作の状態管理。
 * `ready`（設定の読み込み後）が true になってから一度だけ判定する。
 */
export function useH264Setup(ready: boolean) {
  const dismissed = useAppStore(
    (s) => s.globalSettings.h264DownloadPromptDismissed,
  );
  const updateGlobalSettings = useAppStore((s) => s.updateGlobalSettings);

  const [downloadApplicable, setDownloadApplicable] = useState(false);
  const [h264Available, setH264Available] = useState(true);
  const [downloadState, setDownloadState] = useState<H264DownloadState>("idle");
  const [downloadError, setDownloadError] = useState<H264DownloadError | null>(
    null,
  );
  const [relaunchError, setRelaunchError] = useState<H264RelaunchError | null>(
    null,
  );
  // 案内ダイアログを閉じた（または設定画面から開始した）後に再表示しないための状態
  const [closed, setClosed] = useState(false);

  const checkedRef = useRef(false);
  const downloadingRef = useRef(false);

  useEffect(() => {
    if (!ready) return;
    if (checkedRef.current) return;
    checkedRef.current = true;
    invoke<MediaCodecStatus>(IPC_COMMANDS.CHECK_MEDIA_CODEC_SUPPORT)
      .then((status) => {
        setDownloadApplicable(status.h264DownloadApplicable);
        setH264Available(status.h264Available);
      })
      // 判定失敗時は fail-open（案内を表示しない）
      .catch(logError("useH264Setup:check"));
  }, [ready]);

  const startDownload = useCallback(async (viaDialog: boolean) => {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    if (!viaDialog) setClosed(true);
    setDownloadState("downloading");
    setDownloadError(null);
    try {
      await invoke(IPC_COMMANDS.DOWNLOAD_AND_ENABLE_H264);
      setH264Available(true);
      setDownloadState("success");
    } catch (e) {
      setDownloadState("error");
      setDownloadError(toErrorInfo(e));
      logError("useH264Setup:download")(e);
    } finally {
      downloadingRef.current = false;
    }
  }, []);

  const download = useCallback(() => startDownload(true), [startDownload]);

  const openFromSettings = useCallback(() => {
    void startDownload(false);
  }, [startDownload]);

  const dismiss = useCallback(() => {
    updateGlobalSettings({ h264DownloadPromptDismissed: true });
    setClosed(true);
  }, [updateGlobalSettings]);

  const close = useCallback(() => setClosed(true), []);

  const relaunchApp = useCallback(() => {
    // 押し直したときは結果が出るまで前回の失敗を出さない
    setRelaunchError(null);
    requestAppRelaunch().catch((e: unknown) => {
      setRelaunchError(toErrorInfo(e));
      logError("useH264Setup:relaunch")(e);
    });
  }, []);

  const isDialogOpen =
    !closed &&
    (downloadState !== "idle" ||
      shouldShowH264Prompt({ downloadApplicable, h264Available, dismissed }));

  return {
    downloadApplicable,
    h264Available,
    isDialogOpen,
    downloadState,
    downloadError,
    relaunchError,
    download,
    dismiss,
    close,
    relaunchApp,
    openFromSettings,
  };
}
