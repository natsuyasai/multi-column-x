import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnBounds } from "@/lib/gridLayout";
import { createColumnWebview } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Account, Column } from "@/types";
import {
  createMobileColumnCreator,
  publishMobileVisibleColumns,
  resolveRestoreTarget,
  splitByVisibility,
} from "./mobileColumnActivation";

vi.mock("@/services/columnWebview", () => ({
  createColumnWebview: vi.fn(async () => {}),
  resizeColumnWebview: vi.fn(async () => {}),
}));

vi.mock("@/services/externalColumn", () => ({
  resolveColumnDataDirectory: vi.fn(async () => "/data/acc"),
}));

function column(id: string): Column {
  return { id } as Column;
}

function bounds(x: number): ColumnBounds {
  return { x, y: 0, width: 100, height: 100 };
}

describe("splitByVisibility", () => {
  it("x が負のカラムは非表示に、0 以上のカラムは表示に分けられる", () => {
    const columns = [column("a"), column("b"), column("c")];
    const layout = { a: bounds(-99999), b: bounds(0), c: bounds(200) };

    const { hidden, shown } = splitByVisibility(columns, layout, "b");

    expect(hidden.map((c) => c.id)).toEqual(["a"]);
    expect(shown.map((c) => c.id)).toEqual(["c", "b"]);
  });

  it("表示カラムではアクティブカラムが最後になり、他の相対順は保たれる", () => {
    const columns = [column("a"), column("b"), column("c")];
    const layout = { a: bounds(0), b: bounds(100), c: bounds(200) };

    const { shown } = splitByVisibility(columns, layout, "a");

    expect(shown.map((c) => c.id)).toEqual(["b", "c", "a"]);
  });

  it("アクティブカラムが表示対象に無いときは並び順を変えない", () => {
    const columns = [column("a"), column("b")];
    const layout = { a: bounds(0), b: bounds(100) };

    const { hidden, shown } = splitByVisibility(columns, layout, "z");

    expect(hidden).toEqual([]);
    expect(shown.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("resolveRestoreTarget", () => {
  it("保存済みIDのカラムがあればそのカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, "b")?.id).toBe("b");
  });

  it("保存済みIDのカラムが無ければ先頭のカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, "missing")?.id).toBe("a");
  });

  it("保存済みIDが無ければ先頭のカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, null)?.id).toBe("a");
  });

  it("カラムが無ければ undefined を返す", () => {
    expect(resolveRestoreTarget([], "a")).toBeUndefined();
  });
});

describe("publishMobileVisibleColumns", () => {
  it("レイアウト結果のx座標が0以上のカラムだけを表示中としてストアへ書く", () => {
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    publishMobileVisibleColumns({
      a: bounds(0),
      b: bounds(-9999),
      c: bounds(450),
    });
    expect([...useAutoReloadStore.getState().visibleColumnIds!].sort()).toEqual(
      ["a", "c"],
    );
  });
});

describe("createMobileColumnCreator", () => {
  const OFFSCREEN_X = -99999;
  const ids = ["c1", "c2", "c3", "c4", "c5"];
  const columns = ids.map((id) => column(id));
  const accounts: Account[] = [];
  let created: { id: string; x: number; at: number }[];

  /** 指定カラムだけが表示される（x >= 0）レイアウト */
  function layoutShowing(...shown: string[]): Record<string, ColumnBounds> {
    return Object.fromEntries(
      ids.map((id) => [
        id,
        bounds(shown.includes(id) ? 10 * (shown.indexOf(id) + 1) : OFFSCREEN_X),
      ]),
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    useAppStore.setState({ columns });
    created = [];
    vi.mocked(createColumnWebview).mockImplementation(async (col, _dir, b) => {
      created.push({ id: col.id, x: b.x, at: Date.now() });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(createColumnWebview).mockReset();
  });

  /** run を開始し、全カラムの作成が終わるまで時間を進める */
  async function runAll(creator: ReturnType<typeof createMobileColumnCreator>) {
    const running = creator.run();
    await vi.advanceTimersByTimeAsync(10_000);
    await running;
  }

  describe("作成に失敗したとき（UI スレッドの詰まりなど）", () => {
    /** 最初の `failures` 回だけ失敗する作成 */
    function failFirst(failures: number) {
      const attempts: { id: string; x: number; at: number }[] = [];
      vi.mocked(createColumnWebview).mockImplementation(
        async (col, _dir, b) => {
          attempts.push({ id: col.id, x: b.x, at: Date.now() });
          if (attempts.length <= failures) throw new Error("timeout");
        },
      );
      return attempts;
    }

    it("1秒後に1回だけ作り直し、続けて残りのカラムを作る", async () => {
      const attempts = failFirst(1);
      const layout = layoutShowing("c1");
      await runAll(
        createMobileColumnCreator({
          sortedByOrder: columns,
          accounts,
          orderLayout: layout,
          getLayout: () => layout,
        }),
      );

      expect(attempts.map((a) => a.id)).toEqual([
        "c1",
        "c1",
        "c2",
        "c3",
        "c4",
        "c5",
      ]);
      expect(attempts[1].at - attempts[0].at).toBe(1000);
    });

    it("作り直しにも失敗したら諦めて次のカラムへ進む", async () => {
      const attempts = failFirst(2);
      const layout = layoutShowing("c1");
      await runAll(
        createMobileColumnCreator({
          sortedByOrder: columns,
          accounts,
          orderLayout: layout,
          getLayout: () => layout,
        }),
      );

      expect(attempts.filter((a) => a.id === "c1")).toHaveLength(2);
      expect(attempts[attempts.length - 1].id).toBe("c5");
    });

    it("待つ間に選択が変わったら、作り直す時点の配置で作る", async () => {
      const attempts = failFirst(1);
      let layout = layoutShowing("c1");
      const creator = createMobileColumnCreator({
        sortedByOrder: columns,
        accounts,
        orderLayout: layout,
        getLayout: () => layout,
      });
      const creating = creator.ensureCreated("c1", layout.c1);
      await vi.advanceTimersByTimeAsync(500);
      layout = layoutShowing("c2");
      await vi.advanceTimersByTimeAsync(500);
      await creating;

      expect(attempts.map((a) => a.x)).toEqual([10, OFFSCREEN_X]);
    });

    it("待つ間に削除されたカラムは作り直さない", async () => {
      const attempts = failFirst(1);
      const layout = layoutShowing("c1");
      const creator = createMobileColumnCreator({
        sortedByOrder: columns,
        accounts,
        orderLayout: layout,
        getLayout: () => layout,
      });
      const creating = creator.ensureCreated("c1");
      await vi.advanceTimersByTimeAsync(500);
      useAppStore.setState({ columns: columns.slice(1) });
      await vi.advanceTimersByTimeAsync(500);
      await creating;

      expect(attempts).toHaveLength(1);
    });
  });

  it("表示されるカラムを先に作成し残りはタブの並び順で1秒間隔になる", async () => {
    const layout = layoutShowing("c3");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    const start = Date.now();

    await runAll(creator);

    expect(created.map((c) => [c.id, c.at - start])).toEqual([
      ["c3", 0],
      ["c1", 1000],
      ["c2", 2000],
      ["c4", 3000],
      ["c5", 4000],
    ]);
  });

  it("複数列表示では表示中の列のカラムを先に作成し残りはタブの並び順に作成する", async () => {
    const layout = layoutShowing("c2", "c3");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });

    await runAll(creator);

    expect(created.map((c) => c.id)).toEqual(["c2", "c3", "c1", "c4", "c5"]);
  });

  it("作成中に選択が変わったときは作成時点のレイアウトのx座標で作成する", async () => {
    let layout = layoutShowing("c1");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    const running = creator.run();
    await vi.advanceTimersByTimeAsync(0);
    // c1 の作成後に c4 が選ばれた
    layout = layoutShowing("c4");
    await vi.advanceTimersByTimeAsync(10_000);
    await running;

    const byId = Object.fromEntries(created.map((c) => [c.id, c.x]));
    expect(byId.c1).toBe(10);
    expect(byId.c4).toBe(10);
    expect(byId.c2).toBe(OFFSCREEN_X);
  });

  it("表示されるカラムの作成が終わった時点で残りの作成を待たずに解決する", async () => {
    const layout = layoutShowing("c1", "c2");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    let shownDone = false;
    void creator.shownCreated.then(() => {
      shownDone = true;
    });
    const running = creator.run();

    await vi.advanceTimersByTimeAsync(0);
    expect(shownDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(shownDone).toBe(true);
    expect(created.map((c) => c.id)).toEqual(["c1", "c2"]);

    await vi.advanceTimersByTimeAsync(10_000);
    await running;
    expect(created).toHaveLength(5);
  });

  it("まだ作成していないカラムへ切り替えたときは順番を待たずに作成し二重には作成しない", async () => {
    const layout = layoutShowing("c1");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    const start = Date.now();
    const running = creator.run();
    await vi.advanceTimersByTimeAsync(0);

    // 起動の順次作成の途中（c1 のみ作成済み）で c4 へ切り替える
    await creator.ensureCreated("c4", bounds(5));
    expect(created.map((c) => [c.id, c.x, c.at - start])).toEqual([
      ["c1", 10, 0],
      ["c4", 5, 0],
    ]);
    // 作成済みのカラムを再度切り替えても作成しない
    await creator.ensureCreated("c4", bounds(5));
    await creator.ensureCreated("c1", bounds(5));
    expect(created).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(10_000);
    await running;
    // 残りは引き続きタブの並び順で 1 秒間隔。c4 は作り直さない
    expect(created.map((c) => [c.id, c.at - start])).toEqual([
      ["c1", 0],
      ["c4", 0],
      ["c2", 1000],
      ["c3", 2000],
      ["c5", 3000],
    ]);
  });

  it("作成中のカラムへ切り替えたときは二重に作成せずその作成の完了を待つ", async () => {
    let release: () => void = () => {};
    vi.mocked(createColumnWebview).mockImplementation(async (col, _dir, b) => {
      created.push({ id: col.id, x: b.x, at: Date.now() });
      if (col.id === "c1") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    });
    const layout = layoutShowing("c1");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    const running = creator.run();
    await vi.advanceTimersByTimeAsync(0);

    let ensured = false;
    void creator.ensureCreated("c1", bounds(5)).then(() => {
      ensured = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ensured).toBe(false);
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    await running;

    expect(ensured).toBe(true);
    expect(created.filter((c) => c.id === "c1")).toHaveLength(1);
  });

  it("ダイアログ表示中の起動復元は全カラムを画面外のレイアウトで作成する", async () => {
    const orderLayout = layoutShowing("c3");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout,
      // ダイアログ表示中は全カラムが画面外のレイアウトを返す
      getLayout: () => layoutShowing(),
    });

    await runAll(creator);

    expect(created.every((c) => c.x === OFFSCREEN_X)).toBe(true);
    // 作成の順序は表示カラム優先のまま
    expect(created[0].id).toBe("c3");
  });

  it("順番が来るまでに削除されたカラムは作成せず待たずに次のカラムを作成する", async () => {
    const layout = layoutShowing("c1");
    const creator = createMobileColumnCreator({
      sortedByOrder: columns,
      accounts,
      orderLayout: layout,
      getLayout: () => layout,
    });
    const start = Date.now();
    const running = creator.run();
    await vi.advanceTimersByTimeAsync(500);
    // c2 が起動中に削除された
    useAppStore.setState({ columns: columns.filter((c) => c.id !== "c2") });
    await vi.advanceTimersByTimeAsync(10_000);
    await running;

    expect(created.map((c) => [c.id, c.at - start])).toEqual([
      ["c1", 0],
      ["c3", 1000],
      ["c4", 2000],
      ["c5", 3000],
    ]);
  });
});
