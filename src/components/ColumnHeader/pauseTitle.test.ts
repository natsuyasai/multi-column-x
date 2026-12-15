import { beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { pauseTitle } from "./pauseTitle";

describe("pauseTitle", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ja");
  });

  it.each([
    ["inactive", "一時停止中（アプリが非アクティブ）"],
    ["minimized", "一時停止中（最小化中）"],
    ["hidden", "一時停止中（画面に表示されていません）"],
  ] as const)("理由が%sのときは理由を含む文言になる", (reason, expected) => {
    expect(pauseTitle({ reason }, i18n.t, i18n.language)).toBe(expected);
  });

  it("自動停止のときは再開予定時刻を含む文言になる", () => {
    const until = new Date(2026, 11, 13, 9, 5).getTime();
    const title = pauseTitle({ reason: "autoStop", until }, i18n.t, "ja");
    expect(title).toBe(
      `一時停止中（自動停止。${new Date(until).toLocaleTimeString("ja", {
        hour: "2-digit",
        minute: "2-digit",
      })} に再開予定）`,
    );
  });

  it("表示言語が英語のときは英語の文言になる", async () => {
    await i18n.changeLanguage("en");
    expect(pauseTitle({ reason: "hidden" }, i18n.t, "en")).toBe(
      "Paused (not visible on screen)",
    );
  });
});
