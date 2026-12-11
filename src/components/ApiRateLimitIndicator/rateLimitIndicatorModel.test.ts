import { describe, expect, it } from "vitest";
import { getColumnRelatedBucketKeys } from "@/constants/apiRateLimitLabels";
import type { ApiRateLimitBucket } from "@/types";
import {
  buildBucketList,
  computeOverallSeverity,
} from "./rateLimitIndicatorModel";

const bucket = (
  bucketKey: string,
  remaining: number,
  limit = 100,
): ApiRateLimitBucket => ({
  bucketKey,
  remaining,
  limit,
  reset: 0,
  updatedAt: 0,
});

describe("computeOverallSeverity", () => {
  it("観測が無いときはnormalになる", () => {
    expect(computeOverallSeverity({})).toBe("normal");
  });

  it("複数アカウントのうち最も深刻な状態を返す", () => {
    expect(
      computeOverallSeverity({
        a: { HomeTimeline: bucket("HomeTimeline", 15) },
        b: { SearchTimeline: bucket("SearchTimeline", 1) },
      }),
    ).toBe("critical");
  });

  it("警告と正常だけならwarningを返す", () => {
    expect(
      computeOverallSeverity({
        a: {
          HomeTimeline: bucket("HomeTimeline", 90),
          SearchTimeline: bucket("SearchTimeline", 20),
        },
      }),
    ).toBe("warning");
  });

  it("カラムに関係しないbucketは深刻でも判定に含めない", () => {
    expect(
      computeOverallSeverity({
        a: { UnknownOperation: bucket("UnknownOperation", 0) },
      }),
    ).toBe("normal");
  });
});

describe("buildBucketList", () => {
  it("カラム関連のbucketを定義順に並べ未観測のものも含める", () => {
    const observed = bucket("SearchTimeline", 10);
    const list = buildBucketList({ SearchTimeline: observed });
    expect(list.map((item) => item.bucketKey)).toEqual(
      getColumnRelatedBucketKeys(),
    );
    expect(list.find((item) => item.bucketKey === "SearchTimeline")).toEqual({
      bucketKey: "SearchTimeline",
      observed: true,
      bucket: observed,
    });
    expect(list.find((item) => item.bucketKey === "HomeTimeline")).toEqual({
      bucketKey: "HomeTimeline",
      observed: false,
    });
  });

  it("カラムに関係しない観測済みbucketは一覧に含めない", () => {
    const list = buildBucketList({ Other: bucket("Other", 1) });
    expect(list.every((item) => !item.observed)).toBe(true);
    expect(list.some((item) => item.bucketKey === "Other")).toBe(false);
  });
});
