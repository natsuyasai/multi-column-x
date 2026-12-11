import { describe, expect, it } from "vitest";
import { OFFSCREEN } from "@/constants/ipc";
import type { Column } from "@/types";
import { desktopOffscreenBounds } from "./columnWebviewPlacement";

const column = { id: "c1", width: 350 } as Column;

describe("desktopOffscreenBounds", () => {
  it("画面外の x とカラム幅・指定の y で退避位置を返す", () => {
    const bounds = desktopOffscreenBounds(column, 80, 500, 700);
    expect(bounds).toEqual({
      x: OFFSCREEN.DESKTOP_X,
      y: 80,
      width: 350,
      height: 500,
    });
  });

  it("直近の高さが無ければコンテナの高さを使う", () => {
    expect(desktopOffscreenBounds(column, 80, undefined, 700).height).toBe(700);
  });

  it("直近の高さもコンテナの高さも無ければ既定の高さ600を使う", () => {
    expect(
      desktopOffscreenBounds(column, 80, undefined, undefined).height,
    ).toBe(600);
  });

  it("直近の高さが0でも圧縮値として尊重しフォールバックしない", () => {
    expect(desktopOffscreenBounds(column, 80, 0, 700).height).toBe(0);
  });
});
