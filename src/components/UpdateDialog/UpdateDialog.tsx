import React, { useCallback, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import type { AppTFunction } from "@/i18n/types";
import { UPDATE_SNOOZE_DAYS } from "@/lib/updatePrompt";
import type { AppUpdate, UpdateProgress } from "../../services/updater";
import styles from "./UpdateDialog.module.scss";

interface Props {
  update: AppUpdate;
  installing: boolean;
  progress?: UpdateProgress | null;
  installError?: string | null;
  onInstall: () => void;
  onLater: () => void;
  onSnooze: () => void;
  onSkip: () => void;
}

/** 進捗のフェーズから表示文言とパーセント（不確定なら null。バーを出さないなら undefined）を導出する。 */
function describeProgress(
  progress: UpdateProgress,
  t: AppTFunction,
): {
  label: string;
  percent?: number | null;
} {
  switch (progress.phase) {
    case "downloading": {
      if (progress.total && progress.total > 0) {
        const percent = Math.min(
          100,
          Math.round((progress.downloaded / progress.total) * 100),
        );
        return {
          label: t("dialogs:update.downloadingPercent", { percent }),
          percent,
        };
      }
      return { label: t("dialogs:update.downloading"), percent: null };
    }
    case "installing":
      return { label: t("dialogs:update.installing"), percent: null };
    case "restarting":
      return { label: t("dialogs:update.restarting"), percent: null };
    case "awaitingInstall":
      return { label: t("dialogs:update.awaitingInstall") };
    case "stalled":
      return { label: t("dialogs:update.stalled"), percent: null };
  }
}

function describeInstallButton(
  update: AppUpdate,
  progress: UpdateProgress | null | undefined,
  t: AppTFunction,
): string {
  if (update.viaReleasePage) return t("dialogs:update.openReleasePage");
  return progress?.phase === "awaitingInstall"
    ? t("dialogs:update.reinstall")
    : t("dialogs:update.install");
}

export const UpdateDialog: React.FC<Props> = ({
  update,
  installing,
  progress,
  installError,
  onInstall,
  onLater,
  onSnooze,
  onSkip,
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  // 更新中は閉じられない。ダウンロードが止まっているときだけ「後で」と Esc で閉じられる
  const canClose = !installing || progress?.phase === "stalled";
  const handleEscape = useCallback(() => {
    if (canClose) onLater();
  }, [canClose, onLater]);
  // インストールを始めると全ボタンが disabled になりフォーカスが body へ落ちるので、ダイアログ本体へ戻す
  useEffect(() => {
    if (installing) dialogRef.current?.focus();
  }, [installing]);
  const status = progress ? describeProgress(progress, t) : null;
  const installLabel = describeInstallButton(update, progress, t);
  return (
    <ModalDialog
      ref={dialogRef}
      className={styles.overlay}
      aria-labelledby={titleId}
      onEscape={handleEscape}
    >
      <div className={styles.dialog}>
        <h2 id={titleId} className={styles.title}>
          {t("dialogs:update.title")}
        </h2>
        <p className={styles.version}>
          {t("dialogs:update.version", { version: update.version })}
        </p>
        {update.notes && <pre className={styles.notes}>{update.notes}</pre>}
        {update.viaReleasePage && (
          <p className={styles.manualNote}>
            {t("dialogs:update.viaReleasePage")}
          </p>
        )}
        {status && (
          <div className={styles.progress}>
            <p className={styles.progressLabel}>{status.label}</p>
            {status.percent !== undefined && (
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label={t("dialogs:update.progressAria")}
                aria-valuemin={0}
                aria-valuemax={100}
                {...(status.percent !== null
                  ? { "aria-valuenow": status.percent }
                  : {})}
              >
                <div
                  className={
                    status.percent !== null
                      ? styles.progressFill
                      : styles.progressIndeterminate
                  }
                  style={
                    status.percent !== null
                      ? { width: `${status.percent}%` }
                      : undefined
                  }
                />
              </div>
            )}
          </div>
        )}
        {installError && (
          <p className={styles.error} role="alert">
            <span aria-hidden="true">⚠</span>
            <strong className={styles.errorPrefix}>
              {t("dialogs:update.errorPrefix")}
            </strong>
            <span className={styles.errorMessage}>{installError}</span>
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.secondaryBtn} ${styles.fullRowBtn}`}
            onClick={onSkip}
            disabled={installing}
          >
            {t("dialogs:update.skip")}
          </button>
          <button
            type="button"
            className={`${styles.secondaryBtn} ${styles.fullRowBtn}`}
            onClick={onSnooze}
            disabled={installing}
          >
            {t("dialogs:update.snooze", { days: UPDATE_SNOOZE_DAYS })}
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onLater}
            disabled={!canClose}
          >
            {t("dialogs:update.later")}
          </button>
          <button
            type="button"
            className={styles.installBtn}
            data-autofocus
            onClick={onInstall}
            disabled={installing}
          >
            {installing ? t("dialogs:update.installingButton") : installLabel}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
