// 拡大表示のエントリが、設定と実行環境に応じてだけ働くことを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { postPhoto } from "./media_preview_test_dom";
import {
  disposeMediaPreview,
  hoverOver,
  invokeMock,
  resetScreen,
  setRect,
  showRequests,
  trackListeners,
  wait,
} from "./media_preview_test_harness";

let removeListeners: () => void = () => {};

async function load(
  config?: Partial<MultiColumnXConfig>,
  popupEnabled?: boolean,
): Promise<void> {
  if (config) window.__multiColumnXConfig = config as MultiColumnXConfig;
  if (popupEnabled !== undefined) {
    window.__mcxMediaPreviewEnabled = popupEnabled;
  }
  vi.resetModules();
  await import("./media_preview");
}

async function hoverPhoto(): Promise<void> {
  const { image, tweetPhoto } = postPhoto();
  setRect(tweetPhoto, 100, 100, 300, 200);
  hoverOver(image);
  await wait(1000);
}

describe("inject/media_preview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    resetScreen();
    removeListeners = trackListeners();
  });

  afterEach(() => {
    disposeMediaPreview();
    removeListeners();
    vi.useRealTimers();
  });

  describe("拡大表示がOFFのときはカーソルを乗せても拡大表示が出ない", () => {
    it.each([
      ["OFF", { mediaPreviewEnabled: false }],
      ["値が無い", {}],
    ])("カラムの設定が%s", async (_name, config) => {
      await load(config);

      await hoverPhoto();

      expect(invokeMock).not.toHaveBeenCalled();
      expect(window.__mcxMediaPreview).toBeUndefined();
    });

    it("起動時の設定が何も無い", async () => {
      await load();

      await hoverPhoto();

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });

  it("カラムの設定がONならカーソルを乗せると拡大表示を要求する", async () => {
    await load({ mediaPreviewEnabled: true });

    await hoverPhoto();

    expect(showRequests()).toHaveLength(1);
    expect(window.__mcxMediaPreview?.id).toBe("mcx-media-preview-hover");
  });

  it("ポップアップの目印があればカラムの設定が無くても拡大表示を要求する", async () => {
    await load(undefined, true);

    await hoverPhoto();

    expect(showRequests()).toHaveLength(1);
  });

  describe("Androidではホバーの拡大表示が一切動かない", () => {
    async function expectTouchOnly(): Promise<void> {
      await hoverPhoto();

      expect(invokeMock).not.toHaveBeenCalled();
      expect(window.__mcxMediaPreview).toBeUndefined();
      expect(window.__mcxMediaPreviewTouch?.id).toBe("mcx-media-preview-touch");
    }

    it("カラム", async () => {
      await load({
        mediaPreviewEnabled: true,
        mediaPopupRequiresMultiColumn: true,
      });

      await expectTouchOnly();
    });

    it("ポップアップの目印がある場合", async () => {
      window.__mcxMediaPreviewAndroid = true;
      await load(undefined, true);

      await expectTouchOnly();
    });
  });

  it("PCでは長押しの拡大表示を起動しない", async () => {
    await load({ mediaPreviewEnabled: true });

    expect(window.__mcxMediaPreviewTouch).toBeUndefined();
  });

  it("重ねて読み込んでも拡大表示の要求は1回である", async () => {
    await load({ mediaPreviewEnabled: true });
    await load({ mediaPreviewEnabled: true });

    await hoverPhoto();

    expect(showRequests()).toHaveLength(1);
  });
});
