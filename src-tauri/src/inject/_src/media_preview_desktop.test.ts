// PC のホバーの拡大表示の配線（イベント、待ち時間、本体への要求と監視、閉じ方）を検証する。
// 画像ぼかし、画像のポップアップ、右クリックのメニューは実際の inject を import して組み合わせる。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GIF_THUMBNAIL,
  MP4_HIGH,
  PHOTO_THUMBNAIL,
  VIDEO_THUMBNAIL,
  article,
  attachFiber,
  element,
  makePlayable,
  photo,
  postPhoto,
  postPlayingVideo,
  postVideo,
  tweetMedia,
} from "./media_preview_test_dom";
import {
  closedIds,
  disposeMediaPreview,
  hoverOver,
  invokeMock,
  keptIds,
  moveTo,
  placeUnderPointer,
  pointer,
  resetScreen,
  setRect,
  showRequests,
  trackListeners,
  wait,
} from "./media_preview_test_harness";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}

const NOW = new Date("2026-01-01T00:00:00Z").getTime();

let removeListeners: () => void = () => {};

interface LoadOptions {
  config?: Partial<MultiColumnXConfig>;
  /** 一緒に読み込む inject（連結順に先） */
  scripts?: (keyof typeof SCRIPTS)[];
}

const SCRIPTS = {
  blur_image: () => import("./blur_image"),
  image_popup: () => import("./image_popup"),
  context_menu: () => import("./context_menu"),
};

async function load(options: LoadOptions = {}): Promise<void> {
  window.__multiColumnXConfig = {
    mediaPreviewEnabled: true,
    ...options.config,
  } as MultiColumnXConfig;
  vi.resetModules();
  for (const name of options.scripts ?? []) await SCRIPTS[name]();
  await import("./media_preview");
}

/** 元のメディアの箱の位置を (x, 100) 300x200 にする。 */
function place<T extends { tweetPhoto: HTMLElement }>(media: T, x = 100): T {
  setRect(media.tweetPhoto, x, 100, 300, 200);
  return media;
}

/** 画像の上でカーソルを止めて、拡大表示を要求した状態にする。 */
async function showPhoto() {
  const media = place(postPhoto());
  await load();
  hoverOver(media.image);
  await wait(500);
  expect(showRequests()).toHaveLength(1);
  return { ...media, requestId: showRequests()[0].requestId };
}

function expectClosed(requestId: number): void {
  expect(closedIds()).toEqual([requestId]);
  expect(window.__mcxMediaPreviewHold).toBe(false);
}

describe("inject/media_preview_desktop", () => {
  beforeEach(() => {
    vi.stubGlobal("MutationObserver", TrackingMutationObserver);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    resetScreen();
    removeListeners = trackListeners();
  });

  afterEach(() => {
    disposeMediaPreview();
    removeListeners();
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
    document.getElementById("tv-context-menu")?.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("カーソルを止めて0.5秒たつと拡大表示が出る", () => {
    it("0.5秒たった時点で、元のメディアと高解像度の画像を本体へ要求する", async () => {
      const media = place(postPhoto());
      Object.defineProperty(media.image, "naturalWidth", { value: 680 });
      Object.defineProperty(media.image, "naturalHeight", { value: 453 });
      await load();

      hoverOver(media.image, 150, 170);
      await wait(499);
      expect(showRequests()).toHaveLength(0);
      await wait(1);

      expect(showRequests()).toEqual([
        {
          requestId: NOW + 500,
          kind: "photo",
          thumbnailUrl: PHOTO_THUMBNAIL,
          sourceUrl: "https://pbs.twimg.com/media/PhotoA?format=jpg&name=large",
          pointerX: 150,
          pointerY: 170,
          mediaX: 100,
          mediaY: 100,
          mediaWidth: 300,
          mediaHeight: 200,
          devicePixelRatio: window.devicePixelRatio,
          naturalWidth: 680,
          naturalHeight: 453,
          waitStartedAt: NOW,
        },
      ]);
    });

    it("表示している間は200ミリ秒ごとに生存を知らせる", async () => {
      const { requestId } = await showPhoto();

      await wait(400);

      expect(keptIds()).toEqual([requestId, requestId]);
    });

    it("待ち時間を数え始めた時刻は数え直すたびに更新し、送る時刻にはしない", async () => {
      const media = place(postPhoto());
      await load();
      hoverOver(media.image, 150, 150);
      await wait(300);

      moveTo(media.image, 170, 150);
      await wait(500);

      expect(showRequests()[0].waitStartedAt).toBe(NOW + 300);
    });

    it("画面からはみ出す分を除いた見えている部分を送る", async () => {
      const media = postPhoto();
      setRect(media.tweetPhoto, -50, window.innerHeight - 80, 300, 200);
      await load();

      hoverOver(media.image, 150, window.innerHeight - 40);
      await wait(500);

      expect(showRequests()[0]).toMatchObject({
        mediaX: 0,
        mediaY: window.innerHeight - 80,
        mediaWidth: 250,
        mediaHeight: 80,
      });
    });

    it("見えている部分が無ければ要求しない", async () => {
      const media = postPhoto();
      setRect(media.tweetPhoto, 100, -200, 300, 200);
      await load();

      hoverOver(media.image);
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });

    it("待っている間にカーソルの下の内容が入れ替わっていたら要求しない", async () => {
      const media = place(postPhoto());
      const other = place(postPhoto("https://pbs.twimg.com/media/PhotoB"));
      await load();
      hoverOver(media.image);

      placeUnderPointer(other.image);
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });

    it("要求の番号は時刻以上で、時計が戻っても必ず増える", async () => {
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(500);
      const first = showRequests()[0].requestId;
      vi.setSystemTime(NOW - 60_000);

      hoverOver(media.image);
      await wait(500);

      expect(first).toBe(NOW + 500);
      expect(showRequests()[1].requestId).toBe(first + 1);
    });
  });

  it("対象メディアは拡大表示できる（投稿の動画はmp4を要求する）", async () => {
    const media = place(postVideo());
    attachFiber(media.tweetPhoto, { 31: { tweet: tweetMedia() } });
    await load();

    hoverOver(media.image);
    await wait(500);

    expect(showRequests()[0]).toMatchObject({
      kind: "video",
      thumbnailUrl: VIDEO_THUMBNAIL,
      sourceUrl: MP4_HIGH,
    });
  });

  it("再生用データが取得できない動画は動画のURLを持たずに要求する", async () => {
    const media = place(postVideo());
    await load();

    hoverOver(media.image);
    await wait(500);

    expect(showRequests()[0]).toMatchObject({ kind: "video", sourceUrl: null });
  });

  it("GIFの拡大表示は無音の動画のURLを要求する", async () => {
    const media = place(postVideo(GIF_THUMBNAIL));
    await load();

    hoverOver(media.image);
    await wait(500);

    expect(showRequests()[0]).toMatchObject({
      kind: "gif",
      sourceUrl: "https://video.twimg.com/tweet_video/GifA.mp4",
    });
  });

  it("0.5秒たつ前にカーソルが離れると拡大表示は出ない", async () => {
    const media = place(postPhoto());
    await load();
    hoverOver(media.image);
    await wait(400);

    moveTo(document.body, 600, 600);
    await wait(1000);

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("複数枚の画像では操作した1枚だけが拡大される", async () => {
    const photos = [1, 2, 3, 4].map((n) =>
      photo(`https://pbs.twimg.com/media/Multi${n}?format=jpg&name=small`, n),
    );
    article(...photos.map((p) => p.link));
    photos.forEach((p, i) => setRect(p.tweetPhoto, 100 + i * 100, 100, 90, 90));
    await load();

    hoverOver(photos[1].image, 230, 130);
    await wait(1000);

    expect(showRequests().map((r) => r.sourceUrl)).toEqual([
      "https://pbs.twimg.com/media/Multi2?format=jpg&name=large",
    ]);
    expect(showRequests()[0].mediaX).toBe(200);
  });

  describe("ぼかし", () => {
    const BLUR = { blurImageEnabled: true, blurImageAmount: "10px" };

    it("PCではぼかしがかかっている間は拡大表示が出ない", async () => {
      const media = place(postPhoto());
      await load({ config: BLUR, scripts: ["blur_image"] });
      expect(media.background.style.filter).toBe("blur(10px)");

      hoverOver(media.image);
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });

    it("PCでもぼかしを解除した画像は拡大表示が出る", async () => {
      const media = place(postPhoto());
      await load({ config: BLUR, scripts: ["blur_image"] });
      const toggle = document.querySelector("[data-mcx-blur-toggle]")!;
      hoverOver(toggle);
      for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
        pointer(type, toggle);
      }
      expect(media.background.style.filter).toBe("");

      moveTo(media.image, 200, 200);
      await wait(500);

      expect(showRequests()).toHaveLength(1);
    });
  });

  describe("カーソルを動かさず下にメディアが来ただけでは出ない", () => {
    /** 同じ位置のままの合成された移動では出ず、動かして止めると出る。 */
    async function expectShownOnlyAfterMove(media: {
      image: HTMLImageElement;
    }): Promise<void> {
      moveTo(media.image, 150, 150);
      await wait(1000);
      expect(showRequests()).toHaveLength(0);

      moveTo(media.image, 170, 150);
      await wait(500);
      expect(showRequests()).toHaveLength(1);
    }

    /** メディアの無い所でカーソルを止めた状態にする。 */
    function restOnBlank(): void {
      moveTo(document.body, 10, 10);
      moveTo(document.body, 150, 150);
    }

    it("スクロールで待ちを取り消し、止まったあと下にメディアが無ければ出ない", async () => {
      const media = place(postVideo());
      await load();
      hoverOver(media.image);

      window.dispatchEvent(new Event("scroll"));
      placeUnderPointer(document.body);

      await wait(2000);
      expect(showRequests()).toHaveLength(0);
    });

    describe("スクロールの後は、カーソルを動かさなくても下にメディアが来たら出る", () => {
      it("スクロールが止まったあと0.5秒で出る（合成の移動が来ない場合）", async () => {
        await load();
        restOnBlank();
        const media = place(postVideo());

        window.dispatchEvent(new Event("scroll"));
        placeUnderPointer(media.image);

        await wait(649);
        expect(showRequests()).toHaveLength(0);
        await wait(1);
        expect(showRequests()).toHaveLength(1);
        // カーソルの画面座標は最後の移動のものを使う
        expect(showRequests()[0].pointerX).toBe(150);
      });

      it("スクロールの後に同じ位置の合成の移動が来ても0.5秒で出る", async () => {
        await load();
        restOnBlank();
        const media = place(postVideo());

        window.dispatchEvent(new Event("scroll"));
        moveTo(media.image, 150, 150);

        await wait(500);
        expect(showRequests()).toHaveLength(1);
      });

      it("要素の中のスクロールでも同じように出る", async () => {
        const media = place(postVideo());
        await load();
        hoverOver(media.image);
        await wait(500);
        expect(showRequests()).toHaveLength(1);

        media.tweetPhoto.dispatchEvent(new Event("scroll"));
        const other = place(postPhoto("https://pbs.twimg.com/media/Other"));
        placeUnderPointer(other.image);

        await wait(650);
        expect(showRequests()).toHaveLength(2);
      });

      it("スクロールが続く間は出さず、止まってから数える", async () => {
        await load();
        restOnBlank();
        const media = place(postVideo());
        placeUnderPointer(media.image);

        for (let i = 0; i < 5; i++) {
          window.dispatchEvent(new Event("scroll"));
          await wait(100);
        }
        expect(showRequests()).toHaveLength(0);

        await wait(549);
        expect(showRequests()).toHaveLength(0);
        await wait(1);
        expect(showRequests()).toHaveLength(1);
      });

      it("カーソルが一度も動いていなければ何もしない", async () => {
        await load();
        const media = place(postVideo());
        window.dispatchEvent(new Event("scroll"));
        placeUnderPointer(media.image);

        await wait(2000);

        expect(showRequests()).toHaveLength(0);
      });

      it("ページの外へ出たあとは何もしない", async () => {
        await load();
        restOnBlank();
        const media = place(postVideo());
        window.dispatchEvent(new Event("scroll"));
        placeUnderPointer(media.image);
        pointer("pointerout", document.body, 150, 150);

        await wait(2000);

        expect(showRequests()).toHaveLength(0);
      });

      it("後始末すると、待っていた確認を取り消す", async () => {
        await load();
        restOnBlank();
        const media = place(postVideo());
        window.dispatchEvent(new Event("scroll"));
        placeUnderPointer(media.image);

        disposeMediaPreview();

        await wait(2000);
        expect(showRequests()).toHaveLength(0);
      });
    });

    it("新着の挿入", async () => {
      await load();
      restOnBlank();

      const media = place(postVideo());

      await expectShownOnlyAfterMove(media);
    });

    it("カラムの再読み込み", async () => {
      const media = place(postVideo());

      await load();

      await expectShownOnlyAfterMove(media);
    });

    it("アプリがアクティブになること", async () => {
      const media = place(postVideo());
      await load();
      hoverOver(media.image);
      const state = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      state.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));

      // 隠れている間にカーソルは別の位置へ移っている
      moveTo(media.image, 300, 150);
      await wait(1000);
      expect(showRequests()).toHaveLength(0);
      moveTo(media.image, 320, 150);
      await wait(500);
      expect(showRequests()).toHaveLength(1);
    });

    it("ダイアログが閉じること", async () => {
      const media = place(postVideo());
      await load();
      hoverOver(media.image);

      pointer("pointerout", media.image, 150, 150, { relatedTarget: null });

      moveTo(media.image, 300, 150);
      await wait(1000);
      expect(showRequests()).toHaveLength(0);
      moveTo(media.image, 320, 150);
      await wait(500);
      expect(showRequests()).toHaveLength(1);
    });
  });

  it("ページ内の別の要素へ移るだけの出入りでは待ちを取り消さない", async () => {
    const media = place(postPhoto());
    await load();
    hoverOver(media.image);

    pointer("pointerout", media.image, 150, 150, {
      relatedTarget: media.background,
    });
    await wait(500);

    expect(showRequests()).toHaveLength(1);
  });

  describe("アプリが非アクティブの間は拡大表示を出さない", () => {
    it.each([
      ["受け付けられない", () => Promise.resolve(false)],
      ["要求が失敗する", () => Promise.reject(new Error("denied"))],
    ])("%s場合は再試行せず、次に動かすまで待つ", async (_name, answer) => {
      invokeMock.mockImplementation(answer);
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(500);

      moveTo(media.image, 152, 150);
      await wait(2000);

      expect(showRequests()).toHaveLength(1);
      expect(keptIds()).toHaveLength(0);
      expect(closedIds()).toHaveLength(0);
      expect(window.__mcxMediaPreviewHold).toBe(false);

      moveTo(media.image, 200, 150);
      await wait(500);
      expect(showRequests()).toHaveLength(2);
    });

    it("受け付けられる前の生存通知の結果では閉じない", async () => {
      let accept: (value: boolean) => void = () => {};
      invokeMock.mockImplementation((cmd) =>
        cmd === "show_media_preview"
          ? new Promise((resolve) => {
              accept = resolve;
            })
          : Promise.resolve(false),
      );
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(900);
      expect(keptIds().length).toBeGreaterThan(0);
      expect(window.__mcxMediaPreviewHold).toBe(true);

      accept(true);
      await wait(200);

      // 受け付けられた後の false は、本体の側で閉じたことを表す
      expect(window.__mcxMediaPreviewHold).toBe(false);
      expect(closedIds()).toHaveLength(0);
      const kept = keptIds().length;
      await wait(1000);
      expect(keptIds()).toHaveLength(kept);
    });

    it("前の要求の受け付けの結果で次の要求を受け付け済みにしない", async () => {
      const answers: ((value: boolean) => void)[] = [];
      invokeMock.mockImplementation((cmd) =>
        cmd === "show_media_preview"
          ? new Promise((resolve) => answers.push(resolve))
          : Promise.resolve(false),
      );
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(500);
      moveTo(document.body, 600, 600);
      moveTo(media.image, 150, 150);
      await wait(500);

      answers[0](true);
      await wait(400);

      expect(window.__mcxMediaPreviewHold).toBe(true);
    });

    it("前の要求の結果が後から届いても次の要求は閉じない", async () => {
      const answers: ((value: boolean) => void)[] = [];
      invokeMock.mockImplementation((cmd) =>
        cmd === "show_media_preview"
          ? new Promise((resolve) => answers.push(resolve))
          : Promise.resolve(true),
      );
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(500);
      moveTo(document.body, 600, 600);
      moveTo(media.image, 150, 150);
      await wait(500);

      answers[0](false);
      await wait(200);

      expect(window.__mcxMediaPreviewHold).toBe(true);
    });
  });

  describe("視聴を邪魔する場面では拡大表示を出さない", () => {
    async function expectNoPreview(target: Element): Promise<void> {
      await load();
      hoverOver(target);
      await wait(1000);
      expect(showRequests()).toHaveLength(0);
    }

    it("音ありで視聴中の動画", async () => {
      const video = place(postPlayingVideo());

      await expectNoPreview(video.surface);
    });

    it("動画の再生コントロール", async () => {
      const video = place(postPlayingVideo(VIDEO_THUMBNAIL, { paused: true }));

      await expectNoPreview(video.time);
    });

    it("再生前の動画の中央の再生ボタン", async () => {
      const media = place(postVideo());

      await expectNoPreview(media.playButton);
    });

    it("ぼかし切替ボタン", async () => {
      const media = place(postPhoto());
      const toggle = element("button", { "data-mcx-blur-toggle": "" });
      media.box.append(toggle);

      await expectNoPreview(toggle);
    });
  });

  describe("ボタンを押している間やメニューを開いている間は出ない", () => {
    it("マウスのボタンを押している", async () => {
      const media = place(postPhoto());
      await load();

      hoverOver(media.image, 150, 150, { buttons: 1 });
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });

    it.each(["tv-context-menu", "tv-video-long-press-menu"])(
      "右クリックのメニューが開いている（%s）",
      async (id) => {
        const media = place(postPhoto());
        const menu = element("div", { id });
        await load();
        document.body.append(menu);

        hoverOver(media.image);
        await wait(1000);
        expect(showRequests()).toHaveLength(0);

        menu.remove();
        moveTo(media.image, 200, 150);
        await wait(500);
        expect(showRequests()).toHaveLength(1);
      },
    );

    it("メニューを開いている間の移動では待ち時間を数え始めない", async () => {
      const media = place(postPhoto());
      const menu = element("div", { id: "tv-context-menu" });
      await load();
      document.body.append(menu);
      hoverOver(media.image);

      menu.remove();
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });

    it("待っている間にメニューが開いたら要求しない", async () => {
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);

      document.body.append(element("div", { id: "tv-context-menu" }));
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });
  });

  it("無音で自動再生中の動画では拡大表示が出る", async () => {
    const video = place(postPlayingVideo(VIDEO_THUMBNAIL, { muted: true }));
    await load();

    hoverOver(video.surface);
    await wait(500);

    expect(showRequests()).toHaveLength(1);
  });

  describe("タッチ操作では拡大表示が出ない", () => {
    it.each(["touch", "pen"])("%s", async (pointerType) => {
      const media = place(postPhoto());
      await load();

      hoverOver(media.image, 150, 150, { pointerType });
      moveTo(media.image, 170, 150, { pointerType });
      await wait(1000);

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });

  describe("閉じ方", () => {
    it("カーソルがメディアから離れると拡大表示が閉じる", async () => {
      const { requestId } = await showPhoto();

      moveTo(document.body, 600, 600);

      expectClosed(requestId);
      const kept = keptIds().length;
      await wait(1000);
      expect(keptIds()).toHaveLength(kept);
    });

    it.each(["動画の再生コントロール", "ぼかし切替ボタン"])(
      "表示中に%sの上へ移ると閉じる",
      async (part) => {
        const video = place(postPlayingVideo(VIDEO_THUMBNAIL, { muted: true }));
        const toggle = element("button", { "data-mcx-blur-toggle": "" });
        video.tweetPhoto.append(toggle);
        await load();
        hoverOver(video.surface);
        await wait(500);

        moveTo(
          part === "ぼかし切替ボタン" ? toggle : video.playPause,
          160,
          160,
        );

        expectClosed(showRequests()[0].requestId);
      },
    );

    it("隣の画像へ移ると閉じて改めて0.5秒後に出る", async () => {
      const first = photo("https://pbs.twimg.com/media/First", 1);
      const second = photo("https://pbs.twimg.com/media/Second", 2);
      article(first.link, second.link);
      setRect(first.tweetPhoto, 100, 100, 90, 90);
      setRect(second.tweetPhoto, 200, 100, 90, 90);
      await load();
      hoverOver(first.image, 150, 150);
      await wait(500);

      moveTo(second.image, 230, 150);

      expectClosed(showRequests()[0].requestId);
      await wait(499);
      expect(showRequests()).toHaveLength(1);
      await wait(1);
      expect(showRequests()[1].thumbnailUrl).toBe(
        "https://pbs.twimg.com/media/Second",
      );
    });

    it("スクロールすると閉じ、止まったあと下にメディアがあれば出し直す", async () => {
      const { requestId } = await showPhoto();
      const other = place(postPhoto("https://pbs.twimg.com/media/Other"));

      window.dispatchEvent(new Event("scroll"));
      placeUnderPointer(other.image);

      expectClosed(requestId);
      await wait(649);
      expect(showRequests()).toHaveLength(1);
      await wait(1);
      expect(showRequests()).toHaveLength(2);
    });

    it.each(["resize", "pagehide"])("%s が起きると閉じる", async (type) => {
      const { requestId } = await showPhoto();

      window.dispatchEvent(new Event(type));

      expectClosed(requestId);
    });

    describe("元のメディアが画面から消えると拡大表示が閉じる", () => {
      it("カーソルの下から無くなる", async () => {
        const { requestId, link } = await showPhoto();

        link.remove();
        placeUnderPointer(document.body);
        await wait(200);

        expectClosed(requestId);
      });

      it("別のメディアに入れ替わる", async () => {
        const { requestId } = await showPhoto();
        const other = place(postPhoto("https://pbs.twimg.com/media/Other"));

        placeUnderPointer(other.image);
        await wait(200);

        expectClosed(requestId);
      });

      it.each([
        ["左右の位置", 109, 100, 300, 200],
        ["上下の位置", 100, 91, 300, 200],
        ["幅", 100, 100, 309, 200],
        ["高さ", 100, 100, 300, 191],
      ])("%sが8pxを超えて変わる", async (_name, x, y, width, height) => {
        const { requestId, tweetPhoto } = await showPhoto();

        setRect(tweetPhoto, x, y, width, height);
        await wait(200);

        expectClosed(requestId);
      });

      it("8px以内の変化では閉じない", async () => {
        const { tweetPhoto } = await showPhoto();

        setRect(tweetPhoto, 108, 92, 308, 192);
        await wait(1000);

        expect(closedIds()).toHaveLength(0);
      });

      it("表示中にメニューが開くと閉じる", async () => {
        const { requestId } = await showPhoto();

        document.body.append(element("div", { id: "tv-context-menu" }));
        await wait(200);

        expectClosed(requestId);
      });
    });

    it("本体の側で閉じた場合は閉じる要求を送らず、カラムはそのまま操作できる", async () => {
      const { requestId, image } = await showPhoto();

      window.__mcxMediaPreview?.onClosed(requestId - 1);
      expect(window.__mcxMediaPreviewHold).toBe(true);
      window.__mcxMediaPreview?.onClosed(requestId);

      expect(window.__mcxMediaPreviewHold).toBe(false);
      expect(closedIds()).toHaveLength(0);
      const kept = keptIds().length;
      await wait(1000);
      expect(keptIds()).toHaveLength(kept);
      expect(showRequests()).toHaveLength(1);
      expect(pointer("click", image).defaultPrevented).toBe(false);
      moveTo(image, 200, 150);
      await wait(500);
      expect(showRequests()).toHaveLength(2);
    });

    it("生存通知の結果が閉じたことを示したら閉じた扱いにする", async () => {
      await showPhoto();

      invokeMock.mockImplementation(() => Promise.resolve(false));
      await wait(200);

      expect(window.__mcxMediaPreviewHold).toBe(false);
      expect(closedIds()).toHaveLength(0);
    });
  });

  describe("表示前に押しても待ち時間が取り消される", () => {
    it.each([
      ["クリック", ["pointerdown", "mousedown", "mouseup", "click"]],
      ["右クリック", ["pointerdown", "mousedown", "contextmenu", "mouseup"]],
    ])("%s", async (_name, types) => {
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);
      await wait(300);
      const received: Event[] = [];
      types.forEach((type) =>
        media.image.addEventListener(type, (e) => received.push(e)),
      );

      types.forEach((type) => pointer(type, media.image));
      moveTo(media.image, 200, 150);
      await wait(2000);

      expect(showRequests()).toHaveLength(0);
      expect(received.map((e) => e.type)).toEqual(types);
      expect(received.every((e) => !e.defaultPrevented)).toBe(true);
    });

    it("右クリックの合図だけでも取り消す（操作の種類を問わない）", async () => {
      const media = place(postPhoto());
      await load();
      hoverOver(media.image);

      pointer("contextmenu", media.image, 150, 150, { pointerType: "touch" });
      await wait(1000);

      expect(showRequests()).toHaveLength(0);
    });
  });

  describe("マウスのボタンを押すと閉じて元の操作はそのまま行われる", () => {
    it("クリックでは画像のポップアップが開く", async () => {
      const media = place(postPhoto());
      await load({
        config: { imagePopupEnabled: true },
        scripts: ["image_popup"],
      });
      hoverOver(media.image);
      await wait(500);

      pointer("pointerdown", media.image);
      pointer("click", media.image);

      expectClosed(showRequests()[0].requestId);
      expect(
        invokeMock.mock.calls.filter(([cmd]) => cmd === "open_popup_window"),
      ).toHaveLength(1);
    });

    it("右クリックでは右クリックのメニューが出る", async () => {
      const media = place(postPhoto());
      await load({ scripts: ["context_menu"] });
      hoverOver(media.image);
      await wait(500);

      pointer("pointerdown", media.image, 150, 150, { button: 2, buttons: 2 });
      pointer("contextmenu", media.image, 150, 150, { button: 2 });

      expectClosed(showRequests()[0].requestId);
      expect(document.getElementById("tv-context-menu")).not.toBeNull();
    });
  });

  it("クリックで閉じた後はカーソルが一度離れるまで出さない", async () => {
    const { image } = await showPhoto();
    pointer("pointerdown", image);
    pointer("click", image);

    moveTo(image, 200, 180);
    await wait(2000);
    expect(showRequests()).toHaveLength(1);

    moveTo(document.body, 600, 600);
    moveTo(image, 150, 150);
    await wait(500);
    expect(showRequests()).toHaveLength(2);
  });

  it("拡大表示を要求してから閉じるまで自動更新の持ち越しの目印が立つ", async () => {
    const media = place(postPhoto());
    await load();
    hoverOver(media.image);
    await wait(499);
    expect(window.__mcxMediaPreviewHold).toBeUndefined();

    await wait(1);
    expect(window.__mcxMediaPreviewHold).toBe(true);

    moveTo(document.body, 600, 600);
    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  describe("拡大表示の再生中の元の画面の動画", () => {
    /** 動画の上でカーソルを止めて、拡大表示を要求した状態にする。 */
    async function showVideo(
      thumbnail = VIDEO_THUMBNAIL,
      state: { paused?: boolean } = {},
    ) {
      const media = place(postPlayingVideo(thumbnail));
      const player = makePlayable(media.video, { muted: true, ...state });
      await load();
      hoverOver(media.surface);
      await wait(500);
      return { ...media, ...player, requestId: showRequests()[0].requestId };
    }

    /** 同じ画面で音ありの別の動画を再生している状態を作る。 */
    function addOtherVideoWithSound() {
      const other = postPlayingVideo(
        "https://pbs.twimg.com/amplify_video_thumb/2/img/Other.jpg",
      );
      return makePlayable(other.video);
    }

    it("拡大表示で動画を再生するとカラムの同じ動画が一時停止し閉じると再開する", async () => {
      const { video, play, requestId } = await showVideo();
      expect(video.paused).toBe(false);

      window.__mcxMediaPreview?.onPlaying(requestId);

      expect(video.paused).toBe(true);
      await wait(1000);
      expect(closedIds()).toHaveLength(0);
      moveTo(document.body, 600, 600);
      expect(video.paused).toBe(false);
      expect(play).toHaveBeenCalledTimes(1);
    });

    it("拡大表示の再生中は同じカラムの音が出ているほかの動画が一時停止する", async () => {
      const other = addOtherVideoWithSound();
      const { requestId } = await showVideo();

      window.__mcxMediaPreview?.onPlaying(requestId);
      expect(other.video.paused).toBe(true);

      moveTo(document.body, 600, 600);
      expect(other.video.paused).toBe(false);
    });

    it("GIFの拡大表示ではカラムの音ありの動画は止まらない", async () => {
      const other = addOtherVideoWithSound();
      const { requestId, pause } = await showVideo(GIF_THUMBNAIL);

      window.__mcxMediaPreview?.onPlaying(requestId);

      expect(other.video.paused).toBe(false);
      expect(other.pause).not.toHaveBeenCalled();
      expect(pause).not.toHaveBeenCalled();
    });

    it("停止していた動画は拡大表示を閉じても再生されない", async () => {
      const { video, play, requestId } = await showVideo(VIDEO_THUMBNAIL, {
        paused: true,
      });
      window.__mcxMediaPreview?.onPlaying(requestId);

      moveTo(document.body, 600, 600);

      expect(video.paused).toBe(true);
      expect(play).not.toHaveBeenCalled();
    });

    it("拡大表示の再生が始まらなければ何も止めない", async () => {
      const { pause, play } = await showVideo();

      moveTo(document.body, 600, 600);

      expect(pause).not.toHaveBeenCalled();
      expect(play).not.toHaveBeenCalled();
    });

    it("ほかの要求の再生の開始では止めない", async () => {
      const { pause, requestId } = await showVideo();

      window.__mcxMediaPreview?.onPlaying(requestId - 1);

      expect(pause).not.toHaveBeenCalled();
    });

    it("再生の開始が重ねて知らされても一度だけ止めて一度だけ再開する", async () => {
      const { pause, play, requestId } = await showVideo();

      window.__mcxMediaPreview?.onPlaying(requestId);
      window.__mcxMediaPreview?.onPlaying(requestId);
      moveTo(document.body, 600, 600);

      expect(pause).toHaveBeenCalledTimes(1);
      expect(play).toHaveBeenCalledTimes(1);
    });

    it("クリックで閉じる場合は元の画面がクリックを受ける時点で再生中に戻っている", async () => {
      const { video, surface, requestId } = await showVideo();
      window.__mcxMediaPreview?.onPlaying(requestId);
      let pausedAtClick: boolean | null = null;
      surface.addEventListener("click", () => {
        pausedAtClick = video.paused;
      });

      pointer("pointerdown", surface);
      pointer("click", surface);

      expect(pausedAtClick).toBe(false);
    });

    it("本体の側で閉じた場合も再開する", async () => {
      const { video, requestId } = await showVideo();
      window.__mcxMediaPreview?.onPlaying(requestId);

      window.__mcxMediaPreview?.onClosed(requestId);

      expect(video.paused).toBe(false);
    });

    it("再描画で動画が作り直された後の再生の開始は新しい動画を止める", async () => {
      const media = await showVideo();
      const replaced = place(postPlayingVideo());
      const next = makePlayable(replaced.video, { muted: true });
      media.tweetPhoto.remove();
      placeUnderPointer(replaced.surface);
      await wait(200);

      window.__mcxMediaPreview?.onPlaying(media.requestId);

      expect(next.video.paused).toBe(true);
    });
  });
});
