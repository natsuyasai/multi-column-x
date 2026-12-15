import React, { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import PauseIcon from "@/assets/icons/pause.svg?react";
import { useRateLimitPopover } from "@/components/ApiRateLimitIndicator/useRateLimitPopover";
import { joinClassNames } from "@/lib/joinClassNames";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Account } from "@/types";
import styles from "./AutoReloadPauseIndicator.module.scss";

interface AutoReloadPauseIndicatorProps {
  accounts: Account[];
  isMobile?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
}

/** 再開予定時刻（端末のローカル時刻の HH:MM） */
function formatResumeTime(until: number, language: string): string {
  return new Date(until).toLocaleTimeString(language, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * ツールバーの「自動更新の停止中」表示。自動停止しているアカウントがあるときだけ出る。
 * 押すとポップオーバーで停止アカウント・理由・再開予定時刻を示す。停止の発生時に自動では開かない。
 * 開いている間はカラム WebView が退避する（ApiRateLimitIndicator と同じ。onOpenChange で App へ伝える）。
 */
export const AutoReloadPauseIndicator: React.FC<
  AutoReloadPauseIndicatorProps
> = ({ accounts, isMobile = false, onOpenChange }) => {
  const { t, i18n } = useTranslation();
  const autoStops = useAutoReloadStore((s) => s.autoStops);
  const { isOpen, containerRef, triggerRef, close, toggle } =
    useRateLimitPopover(onOpenChange);
  const popoverId = useId();
  const stopIds = Object.keys(autoStops);
  const hasStops = stopIds.length > 0;

  // 開いている間に停止が無くなったら閉じる（閉じないとカラムの退避が解除されない）
  useEffect(() => {
    if (isOpen && !hasStops) close();
  });

  // 開いたままアンマウントされたときも退避を解除する
  const openRef = useRef(false);
  openRef.current = isOpen;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(
    () => () => {
      if (openRef.current) onOpenChangeRef.current?.(false);
    },
    [],
  );

  if (!hasStops) return null;

  const popoverContent = (
    <ul className={styles.list}>
      {stopIds.map((accountId) => {
        const account = accounts.find((a) => a.id === accountId);
        const stop = autoStops[accountId];
        return (
          <li key={accountId} className={styles.row}>
            <div className={styles.account}>
              <span
                className={styles.dot}
                style={{ backgroundColor: account?.color }}
              />
              <span className={styles.accountLabel}>
                {account?.label ?? accountId}
              </span>
            </div>
            <div className={styles.detail}>
              <span>{t(`topbar:autoReloadPause.reason.${stop.reason}`)}</span>
              <span>
                {t("topbar:autoReloadPause.resumeAt", {
                  time: formatResumeTime(stop.until, i18n.language),
                })}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className={styles.container} ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        aria-label={t("topbar:autoReloadPause.triggerLabel")}
        title={t("topbar:autoReloadPause.triggerLabel")}
      >
        <PauseIcon width={12} height={12} aria-hidden="true" />
        {t("topbar:autoReloadPause.trigger")}
      </button>
      {isOpen && isMobile && (
        <div
          className={styles.overlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
          role="presentation"
        >
          <div
            id={popoverId}
            className={joinClassNames(styles.popover, styles.popoverMobile)}
            role="dialog"
            aria-label={t("topbar:autoReloadPause.listLabel")}
          >
            {popoverContent}
          </div>
        </div>
      )}
      {isOpen && !isMobile && (
        <div
          id={popoverId}
          className={styles.popover}
          role="dialog"
          aria-label={t("topbar:autoReloadPause.listLabel")}
        >
          {popoverContent}
        </div>
      )}
    </div>
  );
};
