import { beforeEach, describe, expect, it } from "vitest";
import { useAutoReloadStore } from "./useAutoReloadStore";

describe("useAutoReloadStore", () => {
  beforeEach(() => {
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
  });

  it("スナップショットを設定するとカラムごとのビューと自動停止が保持される", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { c1: { remaining: 5, pause: null, queued: false } },
        { a1: { until: 1000, reason: "denied" } },
      );
    expect(useAutoReloadStore.getState().view.c1).toEqual({
      remaining: 5,
      pause: null,
      queued: false,
    });
    expect(useAutoReloadStore.getState().autoStops.a1.until).toBe(1000);
  });

  it("内容が同じスナップショットではstateの参照が変わらない", () => {
    const { setSnapshot } = useAutoReloadStore.getState();
    setSnapshot(
      { c1: { remaining: 5, pause: { reason: "hidden" }, queued: false } },
      { a1: { until: 1000, reason: "denied" } },
    );
    const before = useAutoReloadStore.getState();
    setSnapshot(
      { c1: { remaining: 5, pause: { reason: "hidden" }, queued: false } },
      { a1: { until: 1000, reason: "denied" } },
    );
    const after = useAutoReloadStore.getState();
    expect(after.view).toBe(before.view);
    expect(after.autoStops).toBe(before.autoStops);
  });

  it("残り秒数が変わったカラムだけビューの参照が変わる", () => {
    const { setSnapshot } = useAutoReloadStore.getState();
    setSnapshot(
      {
        c1: { remaining: 5, pause: null, queued: false },
        c2: { remaining: 9, pause: null, queued: false },
      },
      {},
    );
    const before = useAutoReloadStore.getState().view;
    setSnapshot(
      {
        c1: { remaining: 4, pause: null, queued: false },
        c2: { remaining: 9, pause: null, queued: false },
      },
      {},
    );
    const after = useAutoReloadStore.getState().view;
    expect(after.c1).not.toBe(before.c1);
    expect(after.c2).toBe(before.c2);
  });

  it("順番待ちかどうかだけが変わったカラムはビューの参照が変わる", () => {
    const { setSnapshot } = useAutoReloadStore.getState();
    setSnapshot({ c1: { remaining: 0, pause: null, queued: false } }, {});
    const before = useAutoReloadStore.getState().view;

    setSnapshot({ c1: { remaining: 0, pause: null, queued: true } }, {});
    const after = useAutoReloadStore.getState().view;

    expect(after.c1).not.toBe(before.c1);
    expect(after.c1.queued).toBe(true);
  });

  it("一時停止の理由や再開予定時刻が変わるとビューが更新される", () => {
    const { setSnapshot } = useAutoReloadStore.getState();
    setSnapshot(
      {
        c1: {
          remaining: 0,
          pause: { reason: "autoStop", until: 10 },
          queued: false,
        },
      },
      {},
    );
    setSnapshot(
      {
        c1: {
          remaining: 0,
          pause: { reason: "autoStop", until: 20 },
          queued: false,
        },
      },
      {},
    );
    expect(useAutoReloadStore.getState().view.c1.pause).toEqual({
      reason: "autoStop",
      until: 20,
    });
  });

  it("対象から外れたカラムのビューは消える", () => {
    const { setSnapshot } = useAutoReloadStore.getState();
    setSnapshot({ c1: { remaining: 5, pause: null, queued: false } }, {});
    setSnapshot({}, {});
    expect(useAutoReloadStore.getState().view.c1).toBeUndefined();
  });

  it("活動状態と表示カラム集合と全カラム更新の受付状態を設定できる", () => {
    const s = useAutoReloadStore.getState();
    s.setActivity({ appActive: false, minimized: true });
    s.setVisibleColumnIds(new Set(["c1"]));
    s.setReloadAllPhase("cooldown");
    const after = useAutoReloadStore.getState();
    expect(after.activity).toEqual({ appActive: false, minimized: true });
    expect(after.visibleColumnIds?.has("c1")).toBe(true);
    expect(after.reloadAllPhase).toBe("cooldown");
  });
});
