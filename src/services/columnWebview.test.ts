import { invoke } from "@tauri-apps/api/core";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isColumnBuildStale,
  isColumnBuilt,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import {
  isColumnLost,
  markColumnLost,
  resetLostColumnRegistry,
} from "@/lib/lostColumnRegistry";
import { useAppStore } from "@/store/useAppStore";
import { WEBVIEW_SCRIPTS } from "../constants/ipc";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "../types";
import type { Account, Column } from "../types";
import {
  buildGlobalNgScripts,
  createColumnWebview,
  flashMobileSwipeBar,
  removeColumnWebview,
  resizeColumnWebview,
  setColumnCookies,
  updateMobileSwipeBar,
} from "./columnWebview";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

/** ストアにあるカラムとして作成する（ストアに無いカラムは作成されない） */
function createStored(...args: Parameters<typeof createColumnWebview>) {
  useAppStore.setState({ columns: [args[0]] });
  return createColumnWebview(...args);
}

describe("columnWebview service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.mocked(invoke).mockResolvedValue(undefined);
    resetColumnBuildRegistry();
    useAppStore.setState({ globalSettings: { ...DEFAULT_GLOBAL_SETTINGS } });
  });

  it("createColumnWebviewはcolumnとdataDirectoryとboundsをargsにまとめて送る", async () => {
    const column = {
      id: "col-1",
      accountId: "acc-1",
      pageType: "home",
      width: 350,
      order: 0,
      gridRow: 1,
      gridCol: 1,
      heightMode: "auto",
      settings: DEFAULT_COLUMN_SETTINGS,
    } as Column;
    await createStored(column, "/data/acc-1", {
      x: 0,
      y: 36,
      width: 350,
      height: 800,
    });
    expect(invoke).toHaveBeenCalledWith("create_column_webview", {
      args: {
        column,
        dataDirectory: "/data/acc-1",
        x: 0,
        y: 36,
        width: 350,
        height: 800,
      },
    });
  });

  it("resizeColumnWebviewはcolumnIdとboundsをまとめて送る", async () => {
    await resizeColumnWebview("col-1", {
      x: 0,
      y: 36,
      width: 400,
      height: 800,
    });
    expect(invoke).toHaveBeenCalledWith("resize_column_webview", {
      bounds: { columnId: "col-1", x: 0, y: 36, width: 400, height: 800 },
    });
  });

  it("removeColumnWebviewはcolumnIdを送る", async () => {
    await removeColumnWebview("col-1");
    expect(invoke).toHaveBeenCalledWith("remove_column_webview", {
      columnId: "col-1",
    });
  });

  it("setColumnCookiesはaccountIdを送る", async () => {
    await setColumnCookies("acc-1");
    expect(invoke).toHaveBeenCalledWith("set_column_cookies", {
      accountId: "acc-1",
    });
  });

  it("updateMobileSwipeBarはvisible/y/height/opacity/darkThemeをまとめて送る", async () => {
    await updateMobileSwipeBar(true, 700, 28, 50, true);
    expect(invoke).toHaveBeenCalledWith("update_mobile_swipe_bar", {
      visible: true,
      y: 700,
      height: 28,
      opacity: 50,
      darkTheme: true,
    });
  });

  it("updateMobileSwipeBarはvisible:falseや透過度0もそのまま送る", async () => {
    await updateMobileSwipeBar(false, 800, 28, 0, false);
    expect(invoke).toHaveBeenCalledWith("update_mobile_swipe_bar", {
      visible: false,
      y: 800,
      height: 28,
      opacity: 0,
      darkTheme: false,
    });
  });

  it("flashMobileSwipeBarはdirectionを送る", async () => {
    await flashMobileSwipeBar("left");
    expect(invoke).toHaveBeenCalledWith("flash_mobile_swipe_bar", {
      direction: "left",
    });
    await flashMobileSwipeBar("right");
    expect(invoke).toHaveBeenCalledWith("flash_mobile_swipe_bar", {
      direction: "right",
    });
  });

  describe("埋め込み設定の署名記録", () => {
    const makeColumn = (blur = false): Column =>
      ({
        id: "col-1",
        accountId: "acc-1",
        pageType: "home",
        width: 350,
        order: 0,
        gridRow: 1,
        gridCol: 1,
        heightMode: "auto",
        settings: {
          ...DEFAULT_COLUMN_SETTINGS,
          blurImageEnabled: blur,
          blurImageAmount: "9",
        },
      }) as Column;
    const bounds = { x: 0, y: 36, width: 350, height: 800 };

    it("カラム個別設定の適用後は再作成時にぼかし有効の設定が渡される", async () => {
      const column = makeColumn(true);
      await createStored(column, "/data/acc-1", bounds);
      const args = vi.mocked(invoke).mock.calls[0][1] as {
        args: { column: Column };
      };
      expect(args.args.column.settings.blurImageEnabled).toBe(true);
      expect(args.args.column.settings.blurImageAmount).toBe("9");
    });

    it("作成した直後は stale にならない", async () => {
      const column = makeColumn();
      await createStored(column, "/data/acc-1", bounds);
      expect(
        isColumnBuildStale(column, useAppStore.getState().globalSettings),
      ).toBe(false);
    });

    it("作成後にカラム設定が変わると stale になる", async () => {
      await createStored(makeColumn(), "/data/acc-1", bounds);
      expect(
        isColumnBuildStale(
          makeColumn(true),
          useAppStore.getState().globalSettings,
        ),
      ).toBe(true);
    });

    it("作成後に全体設定が変わると stale になる", async () => {
      const column = makeColumn();
      await createStored(column, "/data/acc-1", bounds);
      expect(
        isColumnBuildStale(column, {
          ...DEFAULT_GLOBAL_SETTINGS,
          hideAdEnabled: !DEFAULT_GLOBAL_SETTINGS.hideAdEnabled,
        }),
      ).toBe(true);
    });

    it("作成時点の全体設定で署名が記録される", async () => {
      const changedGlobal = {
        ...DEFAULT_GLOBAL_SETTINGS,
        hideAdEnabled: !DEFAULT_GLOBAL_SETTINGS.hideAdEnabled,
      };
      useAppStore.setState({ globalSettings: changedGlobal });
      const column = makeColumn();
      await createStored(column, "/data/acc-1", bounds);
      expect(isColumnBuildStale(column, changedGlobal)).toBe(false);
      expect(isColumnBuildStale(column, DEFAULT_GLOBAL_SETTINGS)).toBe(true);
    });

    it("同じラベルの WebView が既にあるとき(メイン UI だけ読み直した後)は作成済みとして記録する", async () => {
      useAppStore.setState({ isMobile: false });
      const column = makeColumn();
      vi.mocked(invoke).mockRejectedValueOnce(
        "a webview with label `column-col-1` already exists",
      );
      await expect(
        createStored(column, "/data/acc-1", bounds),
      ).resolves.toBeUndefined();
      expect(isColumnBuilt(column.id)).toBe(true);
    });

    it("構築の記録がある WebView が既にあるときは記録を書き換えない", async () => {
      useAppStore.setState({ isMobile: false });
      await createStored(makeColumn(), "/data/acc-1", bounds);
      const changed = makeColumn(true);
      vi.mocked(invoke).mockRejectedValueOnce(
        "a webview with label `column-col-1` already exists",
      );
      await createStored(changed, "/data/acc-1", bounds);

      expect(
        isColumnBuildStale(changed, useAppStore.getState().globalSettings),
      ).toBe(true);
    });

    it("作成が失敗したら記録されない", async () => {
      const failing = makeColumn(true);
      vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
      await expect(
        createStored(failing, "/data/acc-1", bounds),
      ).rejects.toThrow("失敗");
      // 失敗した構築の署名が記録されていれば stale ではなくなる。記録が無い状態では stale 扱いにならないため、
      // 先に別設定で構築済みにしてから同じ失敗を起こし、旧署名のまま残ることで確認する
      await createStored(makeColumn(), "/data/acc-1", bounds);
      vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
      await expect(
        createStored(failing, "/data/acc-1", bounds),
      ).rejects.toThrow("失敗");
      expect(
        isColumnBuildStale(failing, useAppStore.getState().globalSettings),
      ).toBe(true);
    });

    it("破棄すると記録が消える", async () => {
      await createStored(makeColumn(), "/data/acc-1", bounds);
      await removeColumnWebview("col-1");
      expect(
        isColumnBuildStale(
          makeColumn(true),
          useAppStore.getState().globalSettings,
        ),
      ).toBe(false);
    });

    it("破棄が失敗したら記録は消えない", async () => {
      await createStored(makeColumn(), "/data/acc-1", bounds);
      vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
      await expect(removeColumnWebview("col-1")).rejects.toThrow("失敗");
      expect(
        isColumnBuildStale(
          makeColumn(true),
          useAppStore.getState().globalSettings,
        ),
      ).toBe(true);
    });

    it("作成の前に保存完了を待つ", async () => {
      let release: () => void = () => {};
      // スパイが setState で写し取られて残らないよう、ストアは先に用意する
      useAppStore.setState({ columns: [makeColumn()] });
      const flush = vi.spyOn(useAppStore.getState(), "flushPendingSaves");
      flush.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const pending = createColumnWebview(makeColumn(), "/data/acc-1", bounds);
      await Promise.resolve();
      await Promise.resolve();
      expect(flush).toHaveBeenCalledTimes(1);
      expect(invoke).not.toHaveBeenCalled();
      release();
      await pending;
      expect(invoke).toHaveBeenCalledTimes(1);
    });
  });
});

describe("columnWebview service（失われたカラムの記録）", () => {
  const column = {
    id: "col-1",
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  } as Column;
  const bounds = { x: 0, y: 36, width: 350, height: 800 };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.mocked(invoke).mockResolvedValue(undefined);
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isMobile: true,
    });
  });

  it("削除したカラムの失われた記録は消える", async () => {
    markColumnLost("col-1");
    await removeColumnWebview("col-1");
    expect(isColumnLost("col-1")).toBe(false);
  });

  it("削除の呼び出しが失敗しても失われた記録は消える", async () => {
    markColumnLost("col-1");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
    await expect(removeColumnWebview("col-1")).rejects.toThrow("失敗");
    expect(isColumnLost("col-1")).toBe(false);
  });

  it("作成を要求した時点で失われた記録は消える", async () => {
    markColumnLost("col-1");
    let seen: boolean | null = null;
    vi.mocked(invoke).mockImplementationOnce(async () => {
      seen = isColumnLost("col-1");
    });
    await createStored(column, "/data/acc-1", bounds);
    expect(seen).toBe(false);
  });

  it("作成に失敗したモバイルのカラムは失われた状態になる", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
    await expect(createStored(column, "/data/acc-1", bounds)).rejects.toThrow(
      "失敗",
    );
    expect(isColumnLost("col-1")).toBe(true);
  });

  it("作成に失敗してもデスクトップでは失われた状態にならない", async () => {
    useAppStore.setState({ isMobile: false });
    vi.mocked(invoke).mockRejectedValueOnce(new Error("失敗"));
    await expect(createStored(column, "/data/acc-1", bounds)).rejects.toThrow(
      "失敗",
    );
    expect(isColumnLost("col-1")).toBe(false);
  });

  it("作成の応答を待つ間に記録された失われた状態は作成の成功で消えない", async () => {
    let resolveInvoke: () => void = () => {};
    vi.mocked(invoke).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveInvoke = resolve;
        }),
    );
    const pending = createStored(column, "/data/acc-1", bounds);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    markColumnLost("col-1");
    resolveInvoke();
    await pending;
    expect(isColumnLost("col-1")).toBe(true);
  });
});

describe("buildGlobalNgScripts", () => {
  const columns = [
    {
      id: "c1",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        ngWords: ["colng1"],
        repostHiddenUserIds: ["col1"],
      },
    },
    {
      id: "c2",
      settings: { ...DEFAULT_COLUMN_SETTINGS, ngWords: ["colng2"] },
    },
  ] as Column[];
  const current = {
    ...DEFAULT_GLOBAL_SETTINGS,
    ngWords: ["gng"],
    repostHiddenUserIds: ["guser"],
  };

  it("全体のリポスト非表示ユーザーIDの変更が全カラムへ反映される", () => {
    const result = buildGlobalNgScripts(
      { repostHiddenUserIds: ["newuser"] },
      current,
      columns,
    );
    expect(result).toEqual([
      {
        columnId: "c1",
        script: WEBVIEW_SCRIPTS.applyNgWords(
          ["colng1"],
          ["gng"],
          ["col1"],
          ["newuser"],
        ),
      },
      {
        columnId: "c2",
        script: WEBVIEW_SCRIPTS.applyNgWords(
          ["colng2"],
          ["gng"],
          [],
          ["newuser"],
        ),
      },
    ]);
  });

  it("全体のngWordsだけのpatchでも全体のリポスト非表示ユーザーIDが空で上書きされない", () => {
    const result = buildGlobalNgScripts({ ngWords: ["new"] }, current, columns);
    expect(result[0].script).toBe(
      WEBVIEW_SCRIPTS.applyNgWords(["colng1"], ["new"], ["col1"], ["guser"]),
    );
  });

  it("全体のIDだけのpatchでも全体のngWordsが空で上書きされない", () => {
    const result = buildGlobalNgScripts(
      { repostHiddenUserIds: [] },
      current,
      columns,
    );
    expect(result[0].script).toBe(
      WEBVIEW_SCRIPTS.applyNgWords(["colng1"], ["gng"], ["col1"], []),
    );
  });

  it("ngWordsとIDの両方を含むpatchは両方の新しい値で反映される", () => {
    const result = buildGlobalNgScripts(
      { ngWords: ["n"], repostHiddenUserIds: ["u"] },
      current,
      columns,
    );
    expect(result[1].script).toBe(
      WEBVIEW_SCRIPTS.applyNgWords(["colng2"], ["n"], [], ["u"]),
    );
  });

  it("どちらも含まないpatchでは何も送らない", () => {
    expect(buildGlobalNgScripts({ theme: "dark" }, current, columns)).toEqual(
      [],
    );
  });

  it("現在の全体設定に値が無い旧データでも空配列として補う", () => {
    const legacy = { ...current } as Partial<typeof current>;
    delete legacy.repostHiddenUserIds;
    const result = buildGlobalNgScripts(
      { ngWords: ["n"] },
      legacy as typeof current,
      columns,
    );
    expect(result[0].script).toBe(
      WEBVIEW_SCRIPTS.applyNgWords(["colng1"], ["n"], ["col1"], []),
    );
  });
});

describe("columnWebview service（作成と破棄の直列化）", () => {
  const column = (id: string) =>
    ({
      id,
      accountId: "acc-1",
      pageType: "home",
      settings: DEFAULT_COLUMN_SETTINGS,
    }) as Column;
  const bounds = { x: 0, y: 36, width: 350, height: 800 };
  const commands = () => vi.mocked(invoke).mock.calls.map(([name]) => name);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  let finishCreate: () => void;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    resetLostColumnRegistry();
    useAppStore.setState({
      columns: [column("col-1"), column("col-2")],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isMobile: false,
    });
    vi.mocked(invoke).mockImplementation((name) =>
      name === "create_column_webview"
        ? new Promise((resolve) => {
            finishCreate = () => resolve(undefined);
          })
        : Promise.resolve(undefined),
    );
  });

  it("作成中のカラムの破棄は作成の完了後に要求する", async () => {
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    const removing = removeColumnWebview("col-1");
    await flush();
    expect(commands()).toEqual(["create_column_webview"]);

    finishCreate();
    await Promise.all([creating, removing]);
    expect(commands()).toEqual([
      "create_column_webview",
      "remove_column_webview",
    ]);
    expect(isColumnBuilt("col-1")).toBe(false);
  });

  it("別のカラムの破棄は作成の完了を待たない", async () => {
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    await removeColumnWebview("col-2");
    expect(commands()).toContain("remove_column_webview");
    finishCreate();
    await creating;
  });

  it("作成中にストアから外れたカラムは作成後に破棄し、構築済みにしない", async () => {
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    await flush();
    useAppStore.setState({ columns: [column("col-2")] });
    finishCreate();
    await creating;
    expect(commands()).toEqual([
      "create_column_webview",
      "remove_column_webview",
    ]);
    expect(isColumnBuilt("col-1")).toBe(false);
  });

  it("ストアに無いカラムは作成しない", async () => {
    await createColumnWebview(column("col-x"), "/data", bounds);
    expect(invoke).not.toHaveBeenCalled();
    expect(isColumnBuilt("col-x")).toBe(false);
  });

  it("作成中に全体設定を変えると、作成した WebView は古いものとして記録される", async () => {
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    await flush();
    const changed = { ...DEFAULT_GLOBAL_SETTINGS, ngWords: ["追加"] };
    useAppStore.setState({ globalSettings: changed });
    finishCreate();
    await creating;
    expect(isColumnBuildStale(column("col-1"), changed)).toBe(true);
  });

  it("保存の完了を待つ間に全体設定を変えても、最新とは記録されない", async () => {
    // Rust は待った分までしか保存されていない settings.json を読みうる
    let saved: () => void = () => {};
    const original = useAppStore.getState().flushPendingSaves;
    useAppStore.setState({
      flushPendingSaves: () => new Promise<void>((r) => (saved = r)),
    });
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    const changed = { ...DEFAULT_GLOBAL_SETTINGS, ngWords: ["追加"] };
    useAppStore.setState({ globalSettings: changed });
    saved();
    await flush();
    finishCreate();
    await creating;
    useAppStore.setState({ flushPendingSaves: original });
    expect(isColumnBuildStale(column("col-1"), changed)).toBe(true);
  });

  it("要求の後に変わったカラムの設定で作成する", async () => {
    const latest = { ...column("col-1"), searchQuery: "変更後" };
    useAppStore.setState({ columns: [latest] });
    const creating = createColumnWebview(column("col-1"), "/data", bounds);
    await flush();
    finishCreate();
    await creating;
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({
      args: { column: latest },
    });
    expect(isColumnBuildStale(latest, DEFAULT_GLOBAL_SETTINGS)).toBe(false);
  });

  it("要求の後にアカウントが変わったカラムは、前のアカウントの保存先では作成しない", async () => {
    useAppStore.setState({
      columns: [{ ...column("col-1"), accountId: "acc-2" }],
    });
    await createColumnWebview(column("col-1"), "/data/acc-1", bounds);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("要求の後に再認証で保存先が変わったら、新しい保存先で作成する", async () => {
    useAppStore.setState({
      accounts: [{ id: "acc-1", dataDirectory: "/data/new" } as Account],
    });
    const creating = createColumnWebview(column("col-1"), "/data/old", bounds);
    await flush();
    finishCreate();
    await creating;
    useAppStore.setState({ accounts: [] });
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({
      args: { dataDirectory: "/data/new" },
    });
  });

  it("モバイルで既にある WebView への作成の要求では、記録を書き換えない", async () => {
    // Android は同じ id の作成を何もせずに成功として返す
    useAppStore.setState({ isMobile: true });
    const first = createColumnWebview(column("col-1"), "/data", bounds);
    await flush();
    finishCreate();
    await first;
    const latest = { ...column("col-1"), searchQuery: "変更後" };
    useAppStore.setState({ columns: [latest] });

    await createColumnWebview(latest, "/data", bounds);

    expect(commands()).toEqual(["create_column_webview"]);
    expect(isColumnBuildStale(latest, DEFAULT_GLOBAL_SETTINGS)).toBe(true);
  });
});
