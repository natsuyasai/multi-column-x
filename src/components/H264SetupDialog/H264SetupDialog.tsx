import React, { useCallback, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import type { AppRelaunchError } from "@/hooks/useAppRelaunch";
import type {
  H264DownloadError,
  H264DownloadState,
} from "@/hooks/useH264Setup";
import { describeAppError } from "@/lib/appError";
import styles from "./H264SetupDialog.module.scss";

interface Props {
  downloadState: H264DownloadState;
  downloadError: H264DownloadError | null;
  /** 「今すぐ再起動」の失敗内容（無ければ null） */
  relaunchError: AppRelaunchError | null;
  onDownload: () => void;
  /** 「今はしない」: 案内の拒否を保存して閉じる */
  onDismiss: () => void;
  /** 拒否を保存せずに閉じる（Escape・「後で」・失敗後の「閉じる」） */
  onClose: () => void;
  onRelaunch: () => void;
}

export const H264SetupDialog: React.FC<Props> = ({
  downloadState,
  downloadError,
  relaunchError,
  onDownload,
  onDismiss,
  onClose,
  onRelaunch,
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const downloading = downloadState === "downloading";

  // Escape は拒否を保存しない閉じる操作に統一する（誤操作で案内が拒否されないように）。
  // ダウンロード中は閉じても処理が止まらず状態だけ見えなくなるため無視する。
  const handleEscape = useCallback(() => {
    if (!downloading) onClose();
  }, [downloading, onClose]);

  // 状態が変わるたびに主操作ボタンへ（無ければダイアログ自身へ）フォーカスを移す
  useEffect(() => {
    (primaryRef.current ?? dialogRef.current)?.focus();
  }, [downloadState]);

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={titleId}
      aria-busy={downloading}
      onEscape={handleEscape}
    >
      <div ref={dialogRef} className={styles.dialog} tabIndex={-1}>
        <h2 id={titleId} className={styles.title}>
          {t("dialogs:h264.title")}
        </h2>

        {(downloadState === "idle" || downloading) && (
          <>
            <p className={styles.description}>
              {t("dialogs:h264.description")}
            </p>
            <p className={styles.note}>{t("dialogs:h264.note")}</p>
            {downloading && (
              <p className={styles.status} role="status">
                {t("dialogs:h264.downloading")}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={onDismiss}
                disabled={downloading}
              >
                {t("dialogs:h264.dismiss")}
              </button>
              <button
                ref={primaryRef}
                type="button"
                className={styles.primaryBtn}
                onClick={onDownload}
                disabled={downloading}
              >
                {t("dialogs:h264.download")}
              </button>
            </div>
          </>
        )}

        {downloadState === "success" && (
          <>
            <p className={styles.status} role="status">
              <span aria-hidden="true">✓</span>
              <span>{t("dialogs:h264.success")}</span>
            </p>
            {relaunchError && (
              <p className={styles.error} role="alert">
                <span aria-hidden="true">⚠</span>
                <strong className={styles.errorPrefix}>
                  {t("dialogs:h264.errorPrefix")}
                </strong>
                <span className={styles.errorMessage}>
                  {describeAppError(relaunchError, t)}
                </span>
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={onClose}
              >
                {t("dialogs:h264.later")}
              </button>
              <button
                ref={primaryRef}
                type="button"
                className={styles.primaryBtn}
                onClick={onRelaunch}
              >
                {t("dialogs:h264.relaunch")}
              </button>
            </div>
          </>
        )}

        {downloadState === "error" && (
          <>
            <p className={styles.error} role="alert">
              <span aria-hidden="true">⚠</span>
              <strong className={styles.errorPrefix}>
                {t("dialogs:h264.errorPrefix")}
              </strong>
              <span className={styles.errorMessage}>
                {downloadError
                  ? describeAppError(downloadError, t)
                  : t("dialogs:h264.fallbackError")}
              </span>
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={onClose}
              >
                {t("dialogs:h264.close")}
              </button>
              <button
                ref={primaryRef}
                type="button"
                className={styles.primaryBtn}
                onClick={onDownload}
              >
                {t("dialogs:h264.retry")}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
};
