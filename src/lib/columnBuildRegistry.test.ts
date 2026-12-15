import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";
import {
  clearColumnBuild,
  isColumnBuilt,
  isColumnBuildStale,
  recordColumnBuild,
  resetColumnBuildRegistry,
  subscribeColumnBuild,
} from "./columnBuildRegistry";
import { columnBuildSignature } from "./columnBuildSignature";

const column: Column = {
  id: "c1",
  accountId: "a1",
  pageType: "home",
  width: 400,
  order: 0,
  settings: { ...DEFAULT_COLUMN_SETTINGS },
  gridRow: 0,
  gridCol: 0,
  heightMode: "auto",
};
const global = DEFAULT_GLOBAL_SETTINGS;

const changed: Column = {
  ...column,
  settings: {
    ...column.settings,
    blurImageEnabled: true,
    blurImageAmount: "9",
  },
};

describe("columnBuildRegistry", () => {
  beforeEach(() => resetColumnBuildRegistry());

  it("構築記録が無いカラムは stale にならない", () => {
    expect(isColumnBuildStale(column, global)).toBe(false);
  });

  it("構築した直後は stale にならない", () => {
    recordColumnBuild(column.id, columnBuildSignature(column, global));
    expect(isColumnBuildStale(column, global)).toBe(false);
  });

  it("構築後に埋め込み設定が変わると stale になる", () => {
    recordColumnBuild(column.id, columnBuildSignature(column, global));
    expect(isColumnBuildStale(changed, global)).toBe(true);
  });

  it("再構築した後は再び変更されるまで stale にならない", () => {
    recordColumnBuild(column.id, columnBuildSignature(column, global));
    expect(isColumnBuildStale(changed, global)).toBe(true);
    recordColumnBuild(changed.id, columnBuildSignature(changed, global));
    expect(isColumnBuildStale(changed, global)).toBe(false);
  });

  it("記録を消すと stale にならない", () => {
    recordColumnBuild(column.id, columnBuildSignature(column, global));
    clearColumnBuild(column.id);
    expect(isColumnBuildStale(changed, global)).toBe(false);
  });
});

describe("columnBuildRegistry の購読", () => {
  beforeEach(() => resetColumnBuildRegistry());

  it("構築を記録すると購読者へbuiltが通知され構築済みと判定される", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeColumnBuild(listener);
    recordColumnBuild("c1", "sig");
    expect(listener).toHaveBeenCalledWith({ type: "built", columnId: "c1" });
    expect(isColumnBuilt("c1")).toBe(true);
    unsubscribe();
  });

  it("破棄を記録すると購読者へclearedが通知され未構築と判定される", () => {
    const listener = vi.fn();
    recordColumnBuild("c1", "sig");
    const unsubscribe = subscribeColumnBuild(listener);
    clearColumnBuild("c1");
    expect(listener).toHaveBeenCalledWith({ type: "cleared", columnId: "c1" });
    expect(isColumnBuilt("c1")).toBe(false);
    unsubscribe();
  });

  it("解除した購読者には通知されない", () => {
    const listener = vi.fn();
    subscribeColumnBuild(listener)();
    recordColumnBuild("c1", "sig");
    expect(listener).not.toHaveBeenCalled();
  });

  it("購読者が例外を投げても他の購読者へ通知される", () => {
    const bad = vi.fn(() => {
      throw new Error("boom");
    });
    const good = vi.fn();
    const u1 = subscribeColumnBuild(bad);
    const u2 = subscribeColumnBuild(good);
    expect(() => recordColumnBuild("c1", "sig")).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    u1();
    u2();
  });

  it("テスト用のリセットでは購読者は消えない", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeColumnBuild(listener);
    resetColumnBuildRegistry();
    recordColumnBuild("c1", "sig");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
