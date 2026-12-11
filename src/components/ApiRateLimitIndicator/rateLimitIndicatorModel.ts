import {
  getColumnRelatedBucketKeys,
  isColumnRelatedApiBucket,
} from "@/constants/apiRateLimitLabels";
import { getRateLimitSeverity } from "@/lib/apiRateLimit";
import type { ApiRateLimitBucket } from "@/types";

export type BucketListItem =
  | { bucketKey: string; observed: true; bucket: ApiRateLimitBucket }
  | { bucketKey: string; observed: false };

export type Severity = "normal" | "warning" | "critical";

const SEVERITY_ORDER: Record<Severity, number> = {
  normal: 0,
  warning: 1,
  critical: 2,
};

/** カラム関連の bucket のうち最も深刻な状態（観測済みの bucket だけで判定する） */
export function computeOverallSeverity(
  apiRateLimits: Record<string, Record<string, ApiRateLimitBucket>>,
): Severity {
  let worst: Severity = "normal";
  for (const buckets of Object.values(apiRateLimits)) {
    for (const bucket of Object.values(buckets)) {
      if (!isColumnRelatedApiBucket(bucket.bucketKey)) continue;
      const severity = getRateLimitSeverity(bucket.remaining, bucket.limit);
      if (SEVERITY_ORDER[severity] > SEVERITY_ORDER[worst]) {
        worst = severity;
      }
    }
  }
  return worst;
}

/** カラム関連の bucket を固定順に並べ、未観測のものも行として含める */
export function buildBucketList(
  observedBuckets: Record<string, ApiRateLimitBucket>,
): BucketListItem[] {
  return getColumnRelatedBucketKeys().map((bucketKey) => {
    const observed = observedBuckets[bucketKey];
    return observed
      ? { bucketKey, observed: true as const, bucket: observed }
      : { bucketKey, observed: false as const };
  });
}
