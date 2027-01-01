import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Column } from "@/types";
import {
  EMPTY_OFFSCREEN_TRACKER,
  isClosedBySuspension,
  pickSuspendCandidate,
  pickWakeTarget,
  SUSPEND_AFTER_OFFSCREEN_MS,
  SUSPEND_RETRY_MS,
  trackOffscreen,
  type OffscreenTracker,
} from "./columnSuspend";

const MIN = 60_000;

const column = (
  id: string,
  pageType: Column["pageType"] = "home",
  desktopNotifyEnabled = false,
): Column =>
  ({
    id,
    pageType,
    settings: { ...DEFAULT_COLUMN_SETTINGS, desktopNotifyEnabled },
  }) as Column;

function track(
  prev: OffscreenTracker,
  now: number,
  {
    visible = [] as string[] | null,
    dialogOpen = false,
    built = true,
    columnIds = ["a"],
  } = {},
): OffscreenTracker {
  return trackOffscreen(prev, {
    now,
    columnIds,
    visibleColumnIds: visible === null ? null : new Set(visible),
    dialogOpen,
    isBuilt: () => built,
  });
}

function candidate(
  columns: Column[],
  since: Record<string, number>,
  now = SUSPEND_AFTER_OFFSCREEN_MS,
  skippedAt = new Map<string, number>(),
): string | null {
  return pickSuspendCandidate({
    now,
    columns,
    since,
    isSuspended: () => false,
    skippedAt,
  });
}

describe("画面外に 5 分あると休止する", () => {
  it.each([
    ["ホームのカラム", column("a", "home"), "a"],
    ["通知のカラム", column("a", "notifications"), "a"],
    ["検索のカラム", column("a", "search"), "a"],
    ["投稿のカラム", column("a", "compose"), null],
    ["外部サイトのカラム", column("a", "external"), null],
    ["デスクトップ通知がオンのカラム", column("a", "home", true), null],
    ["デスクトップ通知がオフの通知のカラム", column("a", "notifications"), "a"],
  ])("%s", (_name, target, expected) => {
    expect(candidate([target], { a: 0 })).toBe(expected);
  });

  it("5 分に満たないカラムは休止の対象にしない", () => {
    expect(
      candidate([column("a")], { a: 0 }, SUSPEND_AFTER_OFFSCREEN_MS - 1),
    ).toBeNull();
  });

  it("画面外になったのが早いカラムから休止する", () => {
    expect(
      candidate([column("a"), column("b")], { a: 2_000, b: 1_000 }, 10 * MIN),
    ).toBe("b");
  });

  it("見送ったカラムは 30 秒たつまで尋ね直さない", () => {
    const now = 10 * MIN;
    const skipped = (at: number) => new Map([["a", at]]);
    expect(
      candidate(
        [column("a")],
        { a: 0 },
        now,
        skipped(now - SUSPEND_RETRY_MS + 1),
      ),
    ).toBeNull();
    expect(
      candidate([column("a")], { a: 0 }, now, skipped(now - SUSPEND_RETRY_MS)),
    ).toBe("a");
  });

  it("時計が戻って見送りの時刻が未来になっても止まり続けない", () => {
    expect(
      candidate([column("a")], { a: 0 }, 10 * MIN, new Map([["a", 60 * MIN]])),
    ).toBe("a");
  });
});

describe("画面外になった時刻の記録", () => {
  it("途中で画面に入ると時間を数え直す", () => {
    let t = track(EMPTY_OFFSCREEN_TRACKER, 0);
    t = track(t, 4 * MIN, { visible: ["a"] });
    expect(t.since).toEqual({});
    t = track(t, 5 * MIN);
    expect(t.since).toEqual({ a: 5 * MIN });
  });

  it("作り終えていないカラムは数えない", () => {
    expect(track(EMPTY_OFFSCREEN_TRACKER, 0, { built: false }).since).toEqual(
      {},
    );
  });

  it("表示中のカラムが分からないときは画面内として扱う", () => {
    expect(track(EMPTY_OFFSCREEN_TRACKER, 0, { visible: null }).since).toEqual(
      {},
    );
  });

  it("ダイアログを開いている間は画面外の時間を進めず、新たに数え始めない", () => {
    let t = track(EMPTY_OFFSCREEN_TRACKER, 0);
    t = track(t, MIN);
    t = track(t, 11 * MIN, { dialogOpen: true, columnIds: ["a", "b"] });
    expect(t.since).toEqual({ a: 10 * MIN });
  });

  it("時計が戻っても画面外の経過時間は保たれる", () => {
    let t = track(EMPTY_OFFSCREEN_TRACKER, 60 * MIN);
    t = track(t, 64 * MIN);
    t = track(t, 10 * MIN);
    expect(t.since).toEqual({ a: 6 * MIN });
  });

  it("無くなったカラムの記録は消える", () => {
    const t = track(track(EMPTY_OFFSCREEN_TRACKER, 0), 1, { columnIds: [] });
    expect(t.since).toEqual({});
  });
});

describe("開き直す順番", () => {
  it("画面に入っているカラムを先にする", () => {
    expect(pickWakeTarget(["a", "b"], new Set(["b"]))).toBe("b");
  });

  it("画面に入っているカラムが無ければ順番待ちの先頭にする", () => {
    expect(pickWakeTarget(["a", "b"], new Set())).toBe("a");
    expect(pickWakeTarget([], new Set())).toBeNull();
  });

  it("開き直しの途中のカラムは閉じたままのカラムに含めない", () => {
    expect(isClosedBySuspension("suspended")).toBe(true);
    expect(isClosedBySuspension("failed")).toBe(true);
    expect(isClosedBySuspension("waking")).toBe(false);
    expect(isClosedBySuspension(undefined)).toBe(false);
  });
});
