import { describe, expect, it } from "vitest";
import type { Column, PageType } from "@/types";
import { isAutoReloadSupported, isAutoReloadTarget } from "./autoReloadTarget";

describe("isAutoReloadSupported", () => {
  const cases: ReadonlyArray<[PageType, boolean]> = [
    ["home", true],
    ["search", true],
    ["notifications", true],
    ["custom", true],
    ["compose", false],
    ["list", false],
    ["external", false],
  ];

  it.each(cases)("pageTypeが%sの場合は%sを返す", (pageType, expected) => {
    expect(isAutoReloadSupported({ pageType })).toBe(expected);
  });

  it("ホームのリストタブのカラムでは自動更新が従来どおり動く", () => {
    const column: { pageType: PageType; homeTabName: string } = {
      pageType: "home",
      homeTabName: "main",
    };
    expect(isAutoReloadSupported(column)).toBe(true);
  });

  it("リスト詳細カラムでは自動更新の対象外になる", () => {
    expect(isAutoReloadSupported({ pageType: "list" })).toBe(false);
  });
});

describe("isAutoReloadTarget", () => {
  const settings = (autoReloadEnabled: boolean, autoReloadInterval: number) =>
    ({ autoReloadEnabled, autoReloadInterval }) as Column["settings"];

  it("対応カラムで自動更新がオンで周期が正なら対象になる", () => {
    expect(
      isAutoReloadTarget({ pageType: "home", settings: settings(true, 60) }),
    ).toBe(true);
  });

  it("自動更新がオフなら対象外になる", () => {
    expect(
      isAutoReloadTarget({ pageType: "home", settings: settings(false, 60) }),
    ).toBe(false);
  });

  it("周期が0以下なら対象外になる", () => {
    expect(
      isAutoReloadTarget({ pageType: "home", settings: settings(true, 0) }),
    ).toBe(false);
  });

  it("リスト詳細と外部サイトのカラムは対象外になる", () => {
    expect(
      isAutoReloadTarget({ pageType: "list", settings: settings(true, 60) }),
    ).toBe(false);
    expect(
      isAutoReloadTarget({
        pageType: "external",
        settings: settings(true, 60),
      }),
    ).toBe(false);
  });
});

describe("投稿カラムの自動更新", () => {
  it("自動更新がオンで保存された投稿カラムは自動更新されない", () => {
    const settings = {
      autoReloadEnabled: true,
      autoReloadInterval: 60,
    } as Column["settings"];
    expect(isAutoReloadTarget({ pageType: "compose", settings })).toBe(false);
  });
});
