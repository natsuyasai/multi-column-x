import { beforeEach, describe, expect, it } from "vitest";
import {
  clearColumnLost,
  isColumnLost,
  markColumnLost,
  resetLostColumnRegistry,
} from "./lostColumnRegistry";

describe("lostColumnRegistry", () => {
  beforeEach(() => {
    resetLostColumnRegistry();
  });

  it("記録していないカラムは失われていない", () => {
    expect(isColumnLost("c1")).toBe(false);
  });

  it("記録したカラムは失われた状態になる", () => {
    markColumnLost("c1");
    expect(isColumnLost("c1")).toBe(true);
    expect(isColumnLost("c2")).toBe(false);
  });

  it("記録を消すと失われていない状態に戻る", () => {
    markColumnLost("c1");
    clearColumnLost("c1");
    expect(isColumnLost("c1")).toBe(false);
  });

  it("全消去で全カラムの記録が消える", () => {
    markColumnLost("c1");
    markColumnLost("c2");
    resetLostColumnRegistry();
    expect(isColumnLost("c1")).toBe(false);
    expect(isColumnLost("c2")).toBe(false);
  });
});
