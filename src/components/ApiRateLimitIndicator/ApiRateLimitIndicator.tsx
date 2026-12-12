import React, { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import {
  getApiRateLimitDescription,
  getApiRateLimitLabel,
} from "@/constants/apiRateLimitLabels";
import type { AppTFunction } from "@/i18n/types";
import { getRateLimitSeverity } from "@/lib/apiRateLimit";
import { joinClassNames } from "@/lib/joinClassNames";
import type { Account, ApiRateLimitBucket } from "@/types";
import styles from "./ApiRateLimitIndicator.module.scss";
import {
  buildBucketList,
  computeOverallSeverity,
  type Severity,
} from "./rateLimitIndicatorModel";
import { useRateLimitPopover } from "./useRateLimitPopover";

type ApiRateLimits = Record<string, Record<string, ApiRateLimitBucket>>;

interface ApiRateLimitIndicatorProps {
  accounts: Account[];
  apiRateLimits: ApiRateLimits;
  onOpenChange?: (isOpen: boolean) => void;
  isMobile?: boolean;
}

/**
 * reset（Unix秒）から「あとN分」形式のラベルを作る。
 * 0分以下（既に経過済み・まもなく解除）の場合は「まもなく」と表示する。
 */
function formatResetLabel(resetUnixSeconds: number, t: AppTFunction): string {
  const minutes = Math.max(
    0,
    Math.round((resetUnixSeconds * 1000 - Date.now()) / 60000),
  );
  return minutes <= 0
    ? t("rateLimit:indicator.soon")
    : t("rateLimit:indicator.resetInMinutes", { count: minutes });
}

/** 色に頼らず、警告・危険を支援技術へ伝える文言 */
function severityText(
  severity: Exclude<Severity, "normal">,
  t: AppTFunction,
): string {
  return severity === "critical"
    ? t("rateLimit:indicator.severityCritical")
    : t("rateLimit:indicator.severityWarning");
}

/** まだ一度も観測していない bucket の行 */
const UnobservedBucketRow: React.FC<{ bucketKey: string }> = ({
  bucketKey,
}) => {
  const { t } = useTranslation();
  const description = getApiRateLimitDescription(bucketKey, t);
  return (
    <li className={styles.bucketRow}>
      <div className={styles.bucketMain}>
        <span className={styles.bucketLabel}>
          {getApiRateLimitLabel(bucketKey, t)}
        </span>
        <span className={styles.bucketRemaining}>-/-</span>
        <span className={styles.bucketReset}>-</span>
      </div>
      <p className={styles.bucketDescription}>
        {description
          ? t("rateLimit:indicator.unobservedWithDescription", {
              description,
            })
          : t("rateLimit:indicator.unobserved")}
      </p>
    </li>
  );
};

/** 観測済みの bucket の行（残り回数・解除までの時間・深刻度） */
const ObservedBucketRow: React.FC<{ bucket: ApiRateLimitBucket }> = ({
  bucket,
}) => {
  const { t } = useTranslation();
  const severity = getRateLimitSeverity(bucket.remaining, bucket.limit);
  const rowClassName = joinClassNames(
    styles.bucketRow,
    severity === "warning" && styles.warning,
    severity === "critical" && styles.critical,
  );
  const description = getApiRateLimitDescription(bucket.bucketKey, t);

  return (
    <li className={rowClassName}>
      <div className={styles.bucketMain}>
        {severity !== "normal" && (
          <>
            <StatusMark kind="warning" />
            <span className={styles.visuallyHidden}>
              {severityText(severity, t)}
            </span>
          </>
        )}
        <span className={styles.bucketLabel}>
          {getApiRateLimitLabel(bucket.bucketKey, t)}
        </span>
        <span className={styles.bucketRemaining}>
          {bucket.remaining}/{bucket.limit}
        </span>
        <span className={styles.bucketReset}>
          {formatResetLabel(bucket.reset, t)}
        </span>
      </div>
      {description && <p className={styles.bucketDescription}>{description}</p>}
    </li>
  );
};

interface AccountBucketSectionProps {
  account: Account;
  observedBuckets: Record<string, ApiRateLimitBucket>;
}

/** アカウント1件分の bucket 一覧 */
const AccountBucketSection: React.FC<AccountBucketSectionProps> = ({
  account,
  observedBuckets,
}) => (
  <div className={styles.accountSection}>
    <div className={styles.accountHeader}>
      <span className={styles.dot} style={{ backgroundColor: account.color }} />
      <span className={styles.accountLabel}>{account.label}</span>
    </div>
    <ul className={styles.bucketList}>
      {buildBucketList(observedBuckets).map((item) =>
        item.observed ? (
          <ObservedBucketRow key={item.bucket.bucketKey} bucket={item.bucket} />
        ) : (
          <UnobservedBucketRow
            key={item.bucketKey}
            bucketKey={item.bucketKey}
          />
        ),
      )}
    </ul>
  </div>
);

interface PopoverContentProps {
  accounts: Account[];
  apiRateLimits: ApiRateLimits;
}

/** ポップオーバーの中身（アカウントごとの bucket 一覧） */
const PopoverContent: React.FC<PopoverContentProps> = ({
  accounts,
  apiRateLimits,
}) => {
  const { t } = useTranslation();
  return (
    <>
      {accounts.length === 0 && (
        <p className={styles.empty}>{t("rateLimit:indicator.noData")}</p>
      )}
      {accounts.map((account) => (
        <AccountBucketSection
          key={account.id}
          account={account}
          observedBuckets={apiRateLimits[account.id] ?? {}}
        />
      ))}
    </>
  );
};

export const ApiRateLimitIndicator: React.FC<ApiRateLimitIndicatorProps> = ({
  accounts,
  apiRateLimits,
  onOpenChange,
  isMobile = false,
}) => {
  const { t } = useTranslation();
  const { isOpen, containerRef, triggerRef, close, toggle } =
    useRateLimitPopover(onOpenChange);
  const popoverId = useId();
  const severityId = useId();

  const overallSeverity = useMemo(
    () => computeOverallSeverity(apiRateLimits),
    [apiRateLimits],
  );

  const triggerClassName = joinClassNames(
    styles.trigger,
    overallSeverity === "critical" && styles.triggerCritical,
    overallSeverity === "warning" && styles.triggerWarning,
  );

  const popoverContent = (
    <PopoverContent accounts={accounts} apiRateLimits={apiRateLimits} />
  );

  return (
    <div className={styles.container} ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        onClick={toggle}
        aria-label={t("rateLimit:indicator.triggerLabel")}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-controls={isOpen ? popoverId : undefined}
        aria-describedby={overallSeverity === "normal" ? undefined : severityId}
        title={t("rateLimit:indicator.triggerLabel")}
      >
        {overallSeverity !== "normal" && <StatusMark kind="warning" />}
        API
      </button>
      {overallSeverity !== "normal" && (
        <span id={severityId} className={styles.visuallyHidden}>
          {severityText(overallSeverity, t)}
        </span>
      )}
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
            aria-label={t("rateLimit:indicator.listLabel")}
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
          aria-label={t("rateLimit:indicator.listLabel")}
        >
          {popoverContent}
        </div>
      )}
    </div>
  );
};
