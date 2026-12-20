import React from "react";
import { useTranslation } from "react-i18next";
import type { AutoReloadPause } from "@/store/useAutoReloadStore";
import PauseIcon from "../../assets/icons/pause.svg?react";
import { pauseTitle } from "../ColumnHeader/pauseTitle";

interface AutoReloadCountdownProps {
  remaining: number;
  pause: AutoReloadPause | null;
  queued: boolean;
  className: string;
  /** 秒数の表示に「次の自動更新まで」の title を付ける */
  showNextReloadTitle?: boolean;
}

/** 自動更新のカウントダウン表示。優先順は 一時停止 → 順番待ち → 残り秒数 */
export const AutoReloadCountdown: React.FC<AutoReloadCountdownProps> = ({
  remaining,
  pause,
  queued,
  className,
  showNextReloadTitle = false,
}) => {
  const { t, i18n } = useTranslation();
  if (pause) {
    const title = pauseTitle(pause, t, i18n.language);
    return (
      <span
        className={className}
        role="img"
        title={title}
        aria-label={title}
        data-testid="auto-reload-paused"
      >
        <PauseIcon width={12} height={12} />
      </span>
    );
  }
  if (queued) {
    return (
      <span
        className={className}
        title={t("columns:header.queuedTitle")}
        data-testid="auto-reload-queued"
      >
        {t("columns:header.queued")}
      </span>
    );
  }
  return (
    <span
      className={className}
      title={showNextReloadTitle ? t("columns:header.nextReload") : undefined}
    >
      {remaining}s
    </span>
  );
};
