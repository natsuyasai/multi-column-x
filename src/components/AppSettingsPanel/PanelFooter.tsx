import React, { useRef } from "react";
import { useTranslation } from "react-i18next";
import styles from "./AppSettingsPanel.module.scss";

interface PanelFooterProps {
  /** false なら「閉じる」だけを出す */
  showApplyFooter: boolean;
  /** カラム配置の変更件数。変更が無ければ 0 */
  changedCount: number;
  /** 適用を妨げている未割当の件数。適用できるなら 0 */
  blockingUnassignedCount: number;
  /** カラム配置を表示しているときだけ渡す */
  revert?: { disabled: boolean; onRevert: () => void };
  onCancel: () => void;
  onApply: () => void;
  onRequestClose: () => void;
}

export const PanelFooter: React.FC<PanelFooterProps> = ({
  showApplyFooter,
  changedCount,
  blockingUnassignedCount,
  revert,
  onCancel,
  onApply,
  onRequestClose,
}) => {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement>(null);

  if (!showApplyFooter) {
    return (
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.cancelBtn}
          onClick={onRequestClose}
        >
          {t("settings:panel.actions.close")}
        </button>
      </div>
    );
  }
  return (
    <div className={styles.actions}>
      <div className={styles.footerStatus} role="status">
        {changedCount > 0 && (
          <span>
            {t("settings:panel.changedCount", { count: changedCount })}
          </span>
        )}
        {blockingUnassignedCount > 0 && (
          <span className={styles.footerBlocked}>
            {t("settings:panel.unassignedBlocked", {
              count: blockingUnassignedCount,
            })}
          </span>
        )}
      </div>
      {revert && (
        <button
          type="button"
          className={styles.cancelBtn}
          disabled={revert.disabled}
          onClick={() => {
            // このボタンは押せなくなるので、フォーカスを画面内に残す
            cancelRef.current?.focus();
            revert.onRevert();
          }}
        >
          {t("settings:panel.actions.revert")}
        </button>
      )}
      <button
        ref={cancelRef}
        type="button"
        className={styles.cancelBtn}
        onClick={onCancel}
      >
        {t("settings:panel.actions.cancel")}
      </button>
      <button
        type="button"
        className={styles.applyBtn}
        disabled={blockingUnassignedCount > 0}
        onClick={onApply}
      >
        {t("settings:panel.actions.apply")}
      </button>
    </div>
  );
};
