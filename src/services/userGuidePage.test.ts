import { openUrl } from "@tauri-apps/plugin-opener";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTO_RELOAD_TIMING_GUIDE_URL_EN,
  AUTO_RELOAD_TIMING_GUIDE_URL_JA,
  USER_GUIDE_TOP_URL_EN,
  USER_GUIDE_TOP_URL_JA,
} from "@/lib/userGuide";
import { openAutoReloadTimingGuide, openUserGuideTop } from "./userGuidePage";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

describe("openAutoReloadTimingGuide", () => {
  beforeEach(() => vi.clearAllMocks());

  it("日本語表示では日本語版のURLだけを1つの引数で1回だけ開く", async () => {
    vi.mocked(openUrl).mockResolvedValue(undefined);
    await openAutoReloadTimingGuide("ja");
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openUrl).mock.calls[0]).toEqual([
      AUTO_RELOAD_TIMING_GUIDE_URL_JA,
    ]);
  });

  it("英語表示では英語版のURLを開く", async () => {
    vi.mocked(openUrl).mockResolvedValue(undefined);
    await openAutoReloadTimingGuide("en");
    expect(vi.mocked(openUrl).mock.calls[0]).toEqual([
      AUTO_RELOAD_TIMING_GUIDE_URL_EN,
    ]);
  });

  it("ブラウザを開けなかった場合はその理由で拒否される", async () => {
    vi.mocked(openUrl).mockRejectedValue(new Error("開けない"));
    await expect(openAutoReloadTimingGuide("ja")).rejects.toThrow("開けない");
  });
});

describe("openUserGuideTop", () => {
  beforeEach(() => vi.clearAllMocks());

  it("日本語表示では日本語版のトップページのURLだけを1つの引数で1回だけ開く", async () => {
    vi.mocked(openUrl).mockResolvedValue(undefined);
    await openUserGuideTop("ja");
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openUrl).mock.calls[0]).toEqual([USER_GUIDE_TOP_URL_JA]);
  });

  it("英語表示では英語版のトップページのURLを開く", async () => {
    vi.mocked(openUrl).mockResolvedValue(undefined);
    await openUserGuideTop("en");
    expect(vi.mocked(openUrl).mock.calls[0]).toEqual([USER_GUIDE_TOP_URL_EN]);
  });

  it("ブラウザを開けなかった場合はその理由で拒否される", async () => {
    vi.mocked(openUrl).mockRejectedValue(new Error("開けない"));
    await expect(openUserGuideTop("ja")).rejects.toThrow("開けない");
  });
});
