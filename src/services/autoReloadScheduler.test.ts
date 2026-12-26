import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import {
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";
import {
  autoReloadScheduler,
  createAutoReloadScheduler,
  startAutoReloadRuntime,
} from "./autoReloadScheduler";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

type Deps = Parameters<typeof createAutoReloadScheduler>[0];
type Env = ReturnType<Deps["getEnv"]>;
type View = Parameters<Deps["publish"]>[0];

const T0 = 1_000_000;

function setup(envOverride: Partial<Env> = {}) {
  let now = T0;
  let random = 0.5;
  const built = new Set<string>();
  let allBuilt = true;
  const env: Env = {
    timing: "jitter",
    accountMaxStarts: 4,
    settings: {
      skipWhenInactive: false,
      skipWhenMinimized: false,
      skipHidden: false,
    },
    activity: { appActive: true, minimized: false },
    visibleColumnIds: null,
    restoreInProgress: false,
    ...envOverride,
  };
  const fires: { columnId: string; at: number }[] = [];
  let lastView: View = {};
  let lastStops: Parameters<Deps["publish"]>[1] = {};
  const scheduler = createAutoReloadScheduler({
    now: () => now,
    random: () => random,
    fire: (columnId) => fires.push({ columnId, at: now }),
    isBuilt: (id) => allBuilt || built.has(id),
    getEnv: () => env,
    publish: (view, stops) => {
      lastView = view;
      lastStops = stops;
    },
  });
  return {
    scheduler,
    stops: () => lastStops,
    env,
    fires,
    firedIds: () => fires.map((f) => f.columnId),
    view: () => lastView,
    setNow: (sec: number) => {
      now = T0 + sec * 1000;
    },
    setRandom: (r: number) => {
      random = r;
    },
    setAllBuilt: (v: boolean) => {
      allBuilt = v;
    },
    built,
    /** 0 秒から sec 秒まで 1 秒ずつ tick する */
    tickEachSecond: (fromSec: number, toSec: number) => {
      for (let s = fromSec; s <= toSec; s += 1) {
        now = T0 + s * 1000;
        scheduler.tick();
      }
    },
    tickAt: (sec: number) => {
      now = T0 + sec * 1000;
      scheduler.tick();
    },
  };
}

const spec = (columnId: string, accountId: string, intervalSec = 60) => ({
  columnId,
  accountId,
  intervalSec,
});

describe("自動更新スケジューラ（揺らぎあり）", () => {
  it("揺らぎありは起動直後の最初の待ち時間もカラムごとに乱数で決まる", () => {
    const h = setup();
    h.setRandom(0);
    h.scheduler.setTargets([spec("c1", "a1")]);
    h.setRandom(0.9999);
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);

    h.tickAt(47);
    expect(h.fires).toHaveLength(0);
    h.tickAt(48);
    expect(h.firedIds()).toEqual(["c1"]);
    h.tickAt(71);
    expect(h.firedIds()).toEqual(["c1"]);
    h.tickAt(72);
    expect(h.firedIds()).toEqual(["c1", "c2"]);
  });

  it("別アカウントのカラムの時刻が重なると5秒以上空けて時刻順に更新される", () => {
    const h = setup();
    h.scheduler.setTargets([
      spec("c1", "a1"),
      spec("c2", "a2"),
      spec("c3", "a3"),
    ]);

    h.tickEachSecond(0, 80);

    expect(h.fires.map((f) => [f.columnId, f.at - T0])).toEqual([
      ["c1", 60_000],
      ["c2", 65_000],
      ["c3", 70_000],
    ]);
  });

  it("同じアカウントの自動更新は60秒間に4回までで5つ目は60秒経つまで順番待ちになる", () => {
    const h = setup();
    h.scheduler.setTargets(
      ["c1", "c2", "c3", "c4", "c5"].map((id) => spec(id, "a1")),
    );

    h.tickEachSecond(0, 119);
    expect(h.firedIds()).toEqual(["c1", "c2", "c3", "c4"]);

    h.tickAt(120);
    expect(h.firedIds()).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(h.fires[4].at - T0).toBe(120_000);
  });

  it.each([
    { count: 1, columns: 2 },
    { count: 4, columns: 5 },
    { count: 8, columns: 9 },
  ])(
    "同じアカウントの自動更新は設定した回数までで次は順番待ちになる（回数$count カラム数$columns）",
    ({ count, columns }) => {
      const h = setup({ accountMaxStarts: count });
      h.scheduler.setTargets(
        Array.from({ length: columns }, (_, i) => spec(`c${i + 1}`, "a1")),
      );

      // 最初の開始（60 秒）から 60 秒経つ直前まで
      h.tickEachSecond(0, 119);

      expect(h.fires).toHaveLength(count);
      expect(h.view()[`c${columns}`].remaining).toBe(0);
    },
  );

  it("回数を12にすると5秒間隔だけで順に更新される", () => {
    const h = setup({ accountMaxStarts: 12 });
    h.scheduler.setTargets(
      Array.from({ length: 12 }, (_, i) => spec(`c${i + 1}`, "a1")),
    );

    h.tickEachSecond(0, 119);

    expect(h.fires).toHaveLength(12);
    for (let i = 1; i < h.fires.length; i += 1) {
      expect(h.fires[i].at - h.fires[i - 1].at).toBeGreaterThanOrEqual(5000);
    }
  });

  it("回数を増やすと順番待ちのカラムが再起動なしで更新される", () => {
    const h = setup({ accountMaxStarts: 4 });
    h.scheduler.setTargets(
      ["c1", "c2", "c3", "c4", "c5"].map((id) => spec(id, "a1")),
    );
    h.tickEachSecond(0, 100);
    expect(h.firedIds()).toEqual(["c1", "c2", "c3", "c4"]);

    h.env.accountMaxStarts = 5;
    h.tickAt(101);

    expect(h.firedIds()).toEqual(["c1", "c2", "c3", "c4", "c5"]);
  });

  it("回数を減らすと直近60秒の開始が新しい回数を下回るまで更新が始まらない", () => {
    const h = setup({ accountMaxStarts: 4 });
    h.scheduler.setTargets([
      spec("c1", "a1", 60),
      spec("c2", "a1", 60),
      spec("c3", "a1", 60),
      spec("c4", "a1", 100),
    ]);
    h.tickEachSecond(0, 71);
    expect(h.firedIds()).toEqual(["c1", "c2", "c3"]);

    h.env.accountMaxStarts = 2;
    // c4 は 100 秒に時刻になる。直近 60 秒の開始（60・65・70 秒）が 2 回を下回るのは 65 秒の開始が窓から落ちる 125 秒
    h.tickEachSecond(72, 124);
    expect(h.firedIds()).not.toContain("c4");

    h.tickAt(125);
    expect(h.firedIds()).toContain("c4");
  });

  it("同じカラムは順番待ちに2件入らず1回だけ更新される", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);

    h.tickEachSecond(0, 64);
    expect(h.firedIds()).toEqual(["c1"]);
    h.tickEachSecond(65, 70);

    expect(h.firedIds()).toEqual(["c1", "c2"]);
  });

  it("順番待ちのカラムのビューは残り0になる", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);

    h.tickEachSecond(0, 62);

    expect(h.view().c1.remaining).toBe(58);
    expect(h.view().c2.remaining).toBe(0);
    expect(h.view().c2.queued).toBe(true);
  });

  it("手動更新はキューの同じカラムの要求を取り除く", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);
    h.tickEachSecond(0, 62);
    expect(h.firedIds()).toEqual(["c1"]);

    h.setNow(63);
    h.scheduler.resetColumn("c2");
    h.tickEachSecond(63, 70);

    expect(h.firedIds()).toEqual(["c1"]);
  });

  it("揺らぎありの手動更新の後は待ち時間が80%から120%で決め直される", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1")]);
    h.tickEachSecond(0, 10);

    h.setNow(10);
    h.setRandom(0);
    h.scheduler.resetColumn("c1");

    h.tickAt(10 + 47);
    expect(h.fires).toHaveLength(0);
    h.tickAt(10 + 48);
    expect(h.firedIds()).toEqual(["c1"]);
  });
});

describe("自動更新スケジューラ（順番待ちの扱い）", () => {
  const minimizedSettings = {
    skipWhenInactive: false,
    skipWhenMinimized: true,
    skipHidden: false,
  };

  /** c1 が更新された直後で、c2 が順番待ちになっている状態（62 秒時点） */
  function setupQueued(envOverride: Partial<Env> = {}) {
    const h = setup(envOverride);
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);
    h.tickEachSecond(0, 62);
    expect(h.view().c2.queued).toBe(true);
    return h;
  }

  it("更新時刻が重なり順番待ちになったカラムは順番待ちとして扱われる", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);

    h.tickEachSecond(0, 60);

    expect(h.firedIds()).toEqual(["c1"]);
    expect(h.view().c1).toMatchObject({ remaining: 60, queued: false });
    expect(h.view().c2).toMatchObject({ remaining: 0, queued: true });
  });

  it("同じアカウントの回数制限で待つカラムは更新が始まるまで順番待ちとして扱われ続ける", () => {
    const h = setup();
    h.scheduler.setTargets(
      ["c1", "c2", "c3", "c4", "c5"].map((id) => spec(id, "a1")),
    );

    h.tickEachSecond(0, 119);
    expect(h.firedIds()).toEqual(["c1", "c2", "c3", "c4"]);
    expect(h.view().c5.queued).toBe(true);

    h.tickAt(120);
    expect(h.firedIds()).toContain("c5");
    expect(h.view().c5).toMatchObject({ remaining: 60, queued: false });
  });

  it("順番待ちの間に更新周期を変えると順番待ちではなく新しい残り秒数になる", () => {
    const h = setupQueued();

    h.setNow(63);
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2", 120)]);

    expect(h.view().c2).toMatchObject({ remaining: 120, queued: false });
  });

  it("枠が空いていてすぐ更新されるカラムは順番待ちにならない", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1")]);

    h.tickEachSecond(0, 59);
    expect(h.view().c1.queued).toBe(false);
    h.tickAt(60);

    expect(h.firedIds()).toEqual(["c1"]);
    expect(h.view().c1).toMatchObject({ remaining: 60, queued: false });
  });

  it("順番待ちのカラムの自動更新が始まると順番待ちでなくなる", () => {
    const h = setupQueued();

    h.tickEachSecond(63, 65);

    expect(h.firedIds()).toEqual(["c1", "c2"]);
    expect(h.view().c2).toMatchObject({ remaining: 60, queued: false });
  });

  it("順番待ちのカラムを手動で更新すると順番待ちでなくなる", () => {
    const h = setupQueued();

    h.setNow(63);
    h.scheduler.resetColumn("c2");

    expect(h.view().c2).toMatchObject({ remaining: 60, queued: false });
  });

  it("順番待ちの間に更新を見送る条件に当てはまると一時停止として扱われ順番待ちではなくなる", () => {
    const h = setupQueued({ settings: minimizedSettings });

    h.env.activity = { appActive: true, minimized: true };
    h.tickAt(63);

    expect(h.view().c2.pause).toEqual({ reason: "minimized" });
    expect(h.view().c2.queued).toBe(false);
  });

  it("順番待ちの間に自動停止になると一時停止として扱われ順番待ちではなくなる", () => {
    const h = setupQueued();

    h.setNow(63);
    h.scheduler.ingestTimelineResponse("a2", { status: 429 });
    h.tickAt(63);

    expect(h.view().c2.pause?.reason).toBe("autoStop");
    expect(h.view().c2.queued).toBe(false);
  });

  it("厳密では更新時刻が重なっても順番待ちにならない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a1")]);

    h.setNow(60);
    h.scheduler.ingestTimelineResponse("x", { status: 429 });
    expect(h.view().c1.queued).toBe(false);
    expect(h.view().c2.queued).toBe(false);

    h.tickAt(60);

    expect(h.firedIds()).toEqual(["c1", "c2"]);
    expect(h.view().c1.queued).toBe(false);
    expect(h.view().c2.queued).toBe(false);
  });
});

describe("自動更新スケジューラ（厳密）", () => {
  it("厳密は時刻が重なったカラムを間隔を空けず同時に更新し次の待ち時間は周期ちょうどになる", () => {
    const h = setup({ timing: "strict" });
    h.setRandom(0);
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a1")]);

    h.tickAt(59);
    expect(h.fires).toHaveLength(0);
    h.tickAt(60);
    expect(h.fires.map((f) => [f.columnId, f.at - T0])).toEqual([
      ["c1", 60_000],
      ["c2", 60_000],
    ]);
    h.tickAt(119);
    expect(h.fires).toHaveLength(2);
    h.tickAt(120);
    expect(h.fires).toHaveLength(4);
  });
});

describe("自動更新スケジューラ（共通）", () => {
  it("復元中は更新せずカウントを振り直し復元が終われば次の時刻に更新する", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 3)]);
    h.env.restoreInProgress = true;

    h.tickEachSecond(0, 3);
    expect(h.fires).toHaveLength(0);
    expect(h.view().c1.remaining).toBe(3);

    h.env.restoreInProgress = false;
    h.tickEachSecond(4, 6);
    expect(h.fires).toHaveLength(1);
  });

  it("WebViewが未作成のカラムは更新せず作成後から待ち時間を数え始める", () => {
    const h = setup({ timing: "strict" });
    h.setAllBuilt(false);
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    expect(h.view().c1.remaining).toBe(10);

    h.tickEachSecond(0, 30);
    expect(h.fires).toHaveLength(0);

    h.setAllBuilt(true);
    h.setNow(30);
    h.scheduler.markBuilt("c1");
    h.tickAt(39);
    expect(h.fires).toHaveLength(0);
    h.tickAt(40);
    expect(h.firedIds()).toEqual(["c1"]);
  });

  it("WebViewが破棄されたカラムは待ち時間を数えるのをやめる", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.markGone("c1");
    h.tickEachSecond(0, 30);
    expect(h.fires).toHaveLength(0);
  });

  it("対象の一覧を二重に設定しても二重に更新されない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.tickEachSecond(0, 10);
    expect(h.fires).toHaveLength(1);
  });

  it("周期もアカウントも変わらないカラムの待ち時間は対象の再設定で振り直されない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.setNow(5);
    h.scheduler.setTargets([spec("c1", "a1", 10), spec("c2", "a1", 10)]);
    h.tickAt(10);
    expect(h.firedIds()).toEqual(["c1"]);
  });

  it("周期が変わったカラムは待ち時間が決め直される", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.setNow(5);
    h.scheduler.setTargets([spec("c1", "a1", 30)]);
    h.tickAt(10);
    expect(h.fires).toHaveLength(0);
    h.tickAt(35);
    expect(h.firedIds()).toEqual(["c1"]);
  });

  it("全カラムの待ち時間を決め直すと順番待ちも空になる", () => {
    const h = setup();
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);
    h.tickEachSecond(0, 62);
    h.setNow(63);
    h.scheduler.resetAll();
    h.tickEachSecond(63, 100);
    expect(h.firedIds()).toEqual(["c1"]);
    h.tickEachSecond(101, 130);
    expect(h.firedIds()).toEqual(["c1", "c1", "c2"]);
  });
});

describe("自動更新スケジューラ（見送り）", () => {
  const settings = (skipWhenMinimized: boolean) => ({
    skipWhenInactive: false,
    skipWhenMinimized,
    skipHidden: false,
  });

  it("最小化中に3回周期を過ぎても元に戻すと1回だけ更新する", () => {
    const h = setup({
      timing: "strict",
      settings: settings(true),
      activity: { appActive: true, minimized: true },
    });
    h.scheduler.setTargets([spec("c1", "a1", 60)]);

    h.tickEachSecond(0, 200);
    expect(h.fires).toHaveLength(0);

    h.env.activity = { appActive: true, minimized: false };
    h.tickAt(201);
    expect(h.fires).toHaveLength(1);
    h.tickAt(202);
    expect(h.fires).toHaveLength(1);
  });

  it("残り20秒で最小化し10秒後に戻してもすぐには更新せず残り時間が来たら更新する", () => {
    const h = setup({ timing: "strict", settings: settings(true) });
    h.scheduler.setTargets([spec("c1", "a1", 60)]);
    h.tickEachSecond(0, 39);

    h.env.activity = { appActive: true, minimized: true };
    h.tickEachSecond(40, 49);
    h.env.activity = { appActive: true, minimized: false };
    h.tickAt(50);
    expect(h.fires).toHaveLength(0);

    h.tickAt(59);
    expect(h.fires).toHaveLength(0);
    h.tickAt(60);
    expect(h.fires).toHaveLength(1);
  });

  it("揺らぎありで最小化から戻ると別アカウントのカラムが5秒以上空けて1回ずつ更新される", () => {
    const h = setup({
      settings: settings(true),
      activity: { appActive: true, minimized: true },
    });
    h.scheduler.setTargets([spec("c1", "a1"), spec("c2", "a2")]);
    h.tickEachSecond(0, 200);
    expect(h.fires).toHaveLength(0);

    h.env.activity = { appActive: true, minimized: false };
    h.tickEachSecond(201, 215);

    expect(h.fires.map((f) => [f.columnId, f.at - T0])).toEqual([
      ["c1", 201_000],
      ["c2", 206_000],
    ]);
  });

  it("非表示カラムの見送りが有効なら外れたカラムだけ更新を止める", () => {
    const h = setup({
      timing: "strict",
      settings: { ...settings(false), skipHidden: true },
      visibleColumnIds: new Set(["c1"]),
    });
    h.scheduler.setTargets([spec("c1", "a1", 10), spec("c2", "a1", 10)]);

    h.tickEachSecond(0, 10);

    expect(h.firedIds()).toEqual(["c1"]);
    expect(h.view().c2.pause).toEqual({ reason: "hidden" });
  });

  it("非表示カラムの見送りが無効なら外れたカラムも更新する", () => {
    const h = setup({
      timing: "strict",
      settings: { ...settings(false), skipHidden: false },
      visibleColumnIds: new Set(["c1"]),
    });
    h.scheduler.setTargets([spec("c1", "a1", 10), spec("c2", "a1", 10)]);

    h.tickEachSecond(0, 10);

    expect(h.firedIds().sort()).toEqual(["c1", "c2"]);
  });

  it("見送り中のカラムは時刻前でも一時停止を表示し残り時間は0になる", () => {
    const h = setup({
      timing: "strict",
      settings: settings(true),
      activity: { appActive: true, minimized: true },
    });
    h.scheduler.setTargets([spec("c1", "a1", 60)]);
    h.tickAt(10);
    expect(h.view().c1.pause).toEqual({ reason: "minimized" });
    expect(h.view().c1.remaining).toBe(50);
    h.tickAt(70);
    expect(h.view().c1.remaining).toBe(0);
  });
});

describe("自動更新スケジューラ（自動停止）", () => {
  it("停止対象のアカウントのカラムだけ更新が止まり別アカウントは止まらない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10), spec("c2", "a2", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });

    h.tickEachSecond(0, 10);

    expect(h.firedIds()).toEqual(["c2"]);
    expect(h.view().c1.pause).toEqual({
      reason: "autoStop",
      until: T0 + 15 * 60_000,
    });
  });

  it("残りが5%未満のタイムライン応答はリセット時刻まで同じアカウントのカラムだけ止める", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([
      spec("a", "x", 10),
      spec("b", "x", 10),
      spec("c", "y", 10),
    ]);
    h.scheduler.ingestTimelineResponse("x", {
      status: 200,
      limit: 500,
      remaining: 10,
      reset: (T0 + 600_000) / 1000,
    });

    h.tickEachSecond(0, 599);

    expect(h.firedIds().every((id) => id === "c")).toBe(true);
    expect(h.view().a.pause).toEqual({
      reason: "autoStop",
      until: T0 + 600_000,
    });
    expect(h.view().b.pause?.reason).toBe("autoStop");
    expect(h.view().c.pause).toBeNull();
  });

  it("403でも15分間停止する", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 403 });

    h.tickEachSecond(0, 899);

    expect(h.fires).toHaveLength(0);
    expect(h.view().c1.pause?.until).toBe(T0 + 900_000);
  });

  it("レート制限モニターの設定に関係なく自動停止する", () => {
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        apiRateLimitMonitorEnabled: false,
      },
    });
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);

    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.tickEachSecond(0, 20);

    expect(h.fires).toHaveLength(0);
    expect(h.view().c1.pause?.reason).toBe("autoStop");
  });

  it("停止中の再検知では再開予定時刻が遅い方になる", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.tickAt(300);

    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.tickAt(301);

    expect(h.view().c1.pause?.until).toBe(T0 + 300_000 + 900_000);
  });

  it("早い再開予定の検知では再開予定時刻が早まらない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });

    h.scheduler.ingestTimelineResponse("a1", {
      status: 200,
      limit: 500,
      remaining: 1,
      reset: (T0 + 60_000) / 1000,
    });
    h.tickAt(1);

    expect(h.view().c1.pause?.until).toBe(T0 + 900_000);
  });

  it("揺らぎありは停止期間が終わると順番待ちを経て別アカウントのカラムを5秒以上空けて1回ずつ更新する", () => {
    const h = setup({ timing: "jitter" });
    h.scheduler.setTargets([spec("c1", "a1", 60), spec("c2", "a2", 60)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.scheduler.ingestTimelineResponse("a2", { status: 429 });

    h.tickEachSecond(0, 899);
    expect(h.fires).toHaveLength(0);

    h.tickEachSecond(900, 920);

    expect(h.firedIds()).toEqual(["c1", "c2"]);
    expect(h.fires[1].at - h.fires[0].at).toBeGreaterThanOrEqual(5000);
  });

  it("停止期間が終わると再開し停止中に時刻を過ぎたカラムを1回だけ更新する", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });

    h.tickEachSecond(0, 899);
    expect(h.fires).toHaveLength(0);

    h.tickAt(900);
    expect(h.firedIds()).toEqual(["c1"]);
    h.tickAt(901);
    expect(h.fires).toHaveLength(1);
    expect(h.view().c1.pause).toBeNull();
  });

  it("停止期間が終わると公開される自動停止の一覧から外れる", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.tickAt(899);
    expect(Object.keys(h.stops())).toEqual(["a1"]);

    h.tickAt(900);

    expect(h.stops()).toEqual({});
  });

  it("停止期間が終わった後は新しい応答が無い限り再び停止しない", () => {
    const h = setup({ timing: "strict" });
    h.scheduler.setTargets([spec("c1", "a1", 10)]);
    h.scheduler.ingestTimelineResponse("a1", { status: 429 });
    h.tickEachSecond(0, 900);

    h.tickEachSecond(901, 1000);

    expect(h.view().c1.pause).toBeNull();
    expect(h.fires.length).toBeGreaterThan(5);
  });
});

describe("自動更新スケジューラの実運用の起動", () => {
  const column = (id: string, accountId: string): Column => ({
    id,
    accountId,
    pageType: "home",
    width: 400,
    order: 0,
    gridRow: 0,
    gridCol: 0,
    heightMode: "auto",
    settings: {
      ...DEFAULT_COLUMN_SETTINGS,
      autoReloadEnabled: true,
      autoReloadInterval: 60,
    },
  });
  const evalCalls = () =>
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "eval_in_webview");

  // スケジューラはモジュール内の単一インスタンスで、直前の開始時刻を持ち越す。
  // テストごとに時刻を 1 日ずつ進め、前のテストの開始時刻に引っかからないようにする
  let testSeq = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2030, 0, 1) + testSeq * 86_400_000);
    testSeq += 1;
    vi.mocked(invoke).mockClear();
    resetColumnBuildRegistry();
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
    useAppStore.setState({
      columns: [column("c1", "a1")],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "strict",
        autoReloadSkipWhenInactive: false,
        autoReloadSkipWhenMinimized: false,
      },
      restoreInProgress: false,
    });
    recordColumnBuild("c1", "sig");
  });

  afterEach(() => {
    autoReloadScheduler.setTargets([]);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("起動すると周期が来たカラムへ先頭へ戻さない更新を送る", () => {
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(60_000);
    expect(evalCalls()).toEqual([
      [
        "eval_in_webview",
        { label: "column-c1", script: WEBVIEW_SCRIPTS.TRIGGER_RELOAD },
      ],
    ]);
    stop();
  });

  it("リスト詳細と外部サイトのカラムは周期が来ても更新されない", () => {
    useAppStore.setState({
      columns: [
        { ...column("c1", "a1"), pageType: "list" },
        { ...column("c2", "a1"), pageType: "external" },
      ],
    });
    recordColumnBuild("c2", "sig");
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(120_000);
    expect(evalCalls()).toHaveLength(0);
    stop();
  });

  it("自動更新がオンで保存された投稿カラムは自動更新されない", () => {
    useAppStore.setState({
      columns: [{ ...column("c1", "a1"), pageType: "compose" }],
    });
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(120_000);
    expect(evalCalls()).toHaveLength(0);
    stop();
  });

  it("起動が二重に呼ばれても更新は1回だけ送られる", () => {
    const stopA = startAutoReloadRuntime();
    const stopB = startAutoReloadRuntime();
    vi.advanceTimersByTime(60_000);
    expect(evalCalls()).toHaveLength(1);
    stopA();
    stopB();
  });

  it("解除すると更新が送られなくなる", () => {
    const stop = startAutoReloadRuntime();
    stop();
    vi.advanceTimersByTime(120_000);
    expect(evalCalls()).toHaveLength(0);
  });

  it("StrictModeのように解除してすぐ再起動しても更新は1回だけ送られる", () => {
    startAutoReloadRuntime()();
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(60_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  it("他の項目を変えるカラム設定の編集では待ち時間が振り直されない", () => {
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(30_000);
    useAppStore.getState().updateColumn("c1", { label: "変更" });
    vi.advanceTimersByTime(30_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  it("保存された回数がスケジューラの判定に使われる", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    useAppStore.setState({
      columns: ["c1", "c2", "c3", "c4", "c5"].map((id) => column(id, "a1")),
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "jitter",
        autoReloadSkipWhenMinimized: false,
        autoReloadAccountMaxStarts: 5,
      },
    });
    ["c2", "c3", "c4", "c5"].forEach((id) => recordColumnBuild(id, "sig"));
    const stop = startAutoReloadRuntime();

    vi.advanceTimersByTime(110_000);

    expect(evalCalls()).toHaveLength(5);
    stop();
  });

  it("保存された回数が不正なときは4回として判定される", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    useAppStore.setState({
      columns: ["c1", "c2", "c3", "c4", "c5"].map((id) => column(id, "a1")),
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "jitter",
        autoReloadSkipWhenMinimized: false,
        autoReloadAccountMaxStarts: "文字列" as unknown as number,
      },
    });
    ["c2", "c3", "c4", "c5"].forEach((id) => recordColumnBuild(id, "sig"));
    const stop = startAutoReloadRuntime();

    vi.advanceTimersByTime(110_000);

    expect(evalCalls()).toHaveLength(4);
    stop();
  });

  it("回数を変えても次の更新までの待ち時間は変わらない", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        autoReloadTiming: "jitter",
        autoReloadSkipWhenMinimized: false,
      },
    });
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(30_000);

    useAppStore
      .getState()
      .updateGlobalSettings({ autoReloadAccountMaxStarts: 8 });

    vi.advanceTimersByTime(29_000);
    expect(evalCalls()).toHaveLength(0);
    vi.advanceTimersByTime(1_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  it("更新タイミングを厳密から揺らぎありへ変えると待ち時間が80%から120%で決め直される", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(10_000);

    useAppStore.getState().updateGlobalSettings({ autoReloadTiming: "jitter" });

    vi.advanceTimersByTime(47_000);
    expect(evalCalls()).toHaveLength(0);
    vi.advanceTimersByTime(1_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  it("見送り条件の設定を変えても全カラムの待ち時間が決め直される", () => {
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(50_000);

    useAppStore
      .getState()
      .updateGlobalSettings({ autoReloadSkipHiddenColumns: true });

    vi.advanceTimersByTime(10_000);
    expect(evalCalls()).toHaveLength(0);
    vi.advanceTimersByTime(50_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  it("WebViewの作成が通知されてから待ち時間を数え始める", () => {
    resetColumnBuildRegistry();
    const stop = startAutoReloadRuntime();
    vi.advanceTimersByTime(100_000);
    expect(evalCalls()).toHaveLength(0);

    recordColumnBuild("c1", "sig");
    vi.advanceTimersByTime(59_000);
    expect(evalCalls()).toHaveLength(0);
    vi.advanceTimersByTime(1_000);
    expect(evalCalls()).toHaveLength(1);
    stop();
  });

  describe("活動状態の観測", () => {
    const activityCalls = () =>
      vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === "get_app_activity");
    const mockActivity = (appActive: boolean, minimized: boolean) =>
      vi
        .mocked(invoke)
        .mockImplementation((cmd) =>
          Promise.resolve(
            cmd === "get_app_activity" ? { appActive, minimized } : undefined,
          ),
        );

    it("最小化を観測した反復ではその周期の更新を送らない", async () => {
      mockActivity(true, true);
      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenMinimized: true,
      });
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(evalCalls()).toHaveLength(0);
      stop();
    });

    it("観測が終わるまで次の反復を始めず終わった反復で判定する", async () => {
      let resolveActivity: (v: unknown) => void = () => {};
      vi.mocked(invoke).mockImplementation((cmd) =>
        cmd === "get_app_activity"
          ? new Promise((resolve) => {
              resolveActivity = resolve;
            })
          : Promise.resolve(undefined),
      );
      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenMinimized: true,
      });
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(90_000);
      expect(activityCalls()).toHaveLength(1);
      expect(evalCalls()).toHaveLength(0);

      resolveActivity({ appActive: true, minimized: false });
      await vi.advanceTimersByTimeAsync(0);
      expect(evalCalls()).toHaveLength(1);
      stop();
    });

    it("見送り設定が両方オフなら観測しない", async () => {
      mockActivity(true, true);
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(activityCalls()).toHaveLength(0);
      expect(evalCalls().length).toBeGreaterThan(0);
      stop();
    });

    it("非アクティブを観測している間は更新せず戻ると1回だけ更新する", async () => {
      mockActivity(false, false);
      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenInactive: true,
      });
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(200_000);
      expect(evalCalls()).toHaveLength(0);

      mockActivity(true, false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(evalCalls()).toHaveLength(1);
      stop();
    });

    it("見送り設定を両方オフにすると活動状態が既定へ戻る", async () => {
      mockActivity(false, true);
      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenInactive: true,
      });
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(useAutoReloadStore.getState().activity).toEqual({
        appActive: false,
        minimized: true,
      });

      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenInactive: false,
        autoReloadSkipWhenMinimized: false,
      });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(useAutoReloadStore.getState().activity).toEqual({
        appActive: true,
        minimized: false,
      });
      stop();
    });

    it("Androidでは観測コマンドを呼ばず画面が隠れている間は更新しない", async () => {
      useAppStore.setState({ isMobile: true });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      useAppStore.getState().updateGlobalSettings({
        autoReloadSkipWhenMinimized: true,
      });
      const stop = startAutoReloadRuntime();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(activityCalls()).toHaveLength(0);
      expect(evalCalls()).toHaveLength(0);
      stop();
      useAppStore.setState({ isMobile: false });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
    });
  });
});

describe("端末の時計が戻ったとき", () => {
  const target = { columnId: "a", accountId: "acc", intervalSec: 60 };

  it("戻った分だけ待たされず、残りの待ち時間を保って自動更新が続く", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    s.setNow(50);
    s.scheduler.tick();

    // 1 時間戻る。残りは 10 秒のまま
    s.setNow(50 - 3600);
    s.scheduler.tick();
    expect(s.view().a.remaining).toBe(10);
    s.setNow(61 - 3600);
    s.scheduler.tick();
    expect(s.firedIds()).toEqual(["a"]);
  });

  it("戻る前の更新の記録で次の更新が止まらない", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    s.setNow(60);
    s.scheduler.tick();
    expect(s.fires).toHaveLength(1);

    s.setNow(60 - 3600);
    s.scheduler.tick();
    s.setNow(121 - 3600);
    s.scheduler.tick();
    expect(s.fires).toHaveLength(2);
  });

  it("自動停止は解除されず、残りの停止時間を保つ", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    s.scheduler.ingestTimelineResponse("acc", { status: 429 });
    s.setNow(60);
    s.scheduler.tick();

    s.setNow(60 - 3600);
    s.scheduler.tick();
    expect(s.view().a.pause?.reason).toBe("autoStop");
    // 停止は 15 分。戻る前に 1 分過ぎているので、残りは 14 分
    s.setNow(60 - 3600 + 14 * 60 + 1);
    s.scheduler.tick();
    expect(s.stops()).toEqual({});
  });

  it("レート制限による停止は、解除時刻より早く再開しない", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    // 解除は T0 の 15 分後。端末の時計は 10 分進んでいた
    s.setNow(600);
    const resetAt = T0 / 1000 + 900;
    s.scheduler.ingestTimelineResponse("acc", {
      status: 200,
      limit: 100,
      remaining: 1,
      reset: resetAt,
    });
    s.setNow(0);
    s.scheduler.tick();
    expect(s.stops().acc.until).toBe(resetAt * 1000);
  });

  it("レート制限による停止は、時計が大きく戻っても60分を超えて続かない", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    s.scheduler.ingestTimelineResponse("acc", {
      status: 200,
      limit: 100,
      remaining: 1,
      reset: T0 / 1000 + 900,
    });
    s.setNow(-86_400);
    s.scheduler.tick();
    expect(s.stops().acc.until).toBe(T0 + (-86_400 + 3600) * 1000);
  });

  it("戻った直後に作られたカラムの待ち時間は短くならない", () => {
    const s = setup();
    s.scheduler.setTargets([target]);
    s.setNow(50);
    s.scheduler.tick();

    s.setNow(50 - 3600);
    s.scheduler.markBuilt("a");
    s.scheduler.tick();
    expect(s.view().a.remaining).toBe(60);
  });
});
