import { describe, expect, it } from "vitest";
import {
  AUTO_RELOAD_TIMING_GUIDE_URL_EN,
  AUTO_RELOAD_TIMING_GUIDE_URL_JA,
  autoReloadTimingGuideUrl,
} from "./userGuide";

describe("利用ガイドのURL", () => {
  it("日本語版と英語版の自動更新のタイミングのページのURLである", () => {
    expect(AUTO_RELOAD_TIMING_GUIDE_URL_JA).toBe(
      "https://natsuyasai.github.io/multi-column-x/auto-reload-timing",
    );
    expect(AUTO_RELOAD_TIMING_GUIDE_URL_EN).toBe(
      "https://natsuyasai.github.io/multi-column-x/en/auto-reload-timing",
    );
  });

  it("表示言語が日本語なら日本語版、それ以外は英語版のURLを返す", () => {
    expect(autoReloadTimingGuideUrl("ja")).toBe(
      AUTO_RELOAD_TIMING_GUIDE_URL_JA,
    );
    expect(autoReloadTimingGuideUrl("en")).toBe(
      AUTO_RELOAD_TIMING_GUIDE_URL_EN,
    );
    expect(autoReloadTimingGuideUrl("fr")).toBe(
      AUTO_RELOAD_TIMING_GUIDE_URL_EN,
    );
  });
});
