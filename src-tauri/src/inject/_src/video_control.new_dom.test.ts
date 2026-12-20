// 新しい X の画面（動画プレイヤーは video の親、メディアビューアは URL が /photo/N・/video/N の
// [role=dialog]）で、動画の自動再生停止の対象とアンロック・対象外の判定を検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import {
  buildMediaViewer,
  buildPost,
  buildStatusDetail,
} from "./x_dom_test_dom";

describe("inject/video_control 新しい X の画面", () => {
  let playMock: ReturnType<typeof vi.fn>;
  let pauseMock: ReturnType<typeof vi.fn>;
  const createdObservers: MutationObserver[] = [];
  const OriginalMutationObserver = globalThis.MutationObserver;
  const methodNames = ["play", "pause"] as const;
  let savedMedia: Partial<
    Record<(typeof methodNames)[number], PropertyDescriptor>
  >;
  let savedVideo: Partial<
    Record<(typeof methodNames)[number], PropertyDescriptor>
  >;

  async function importVideoControl(): Promise<void> {
    vi.resetModules();
    await import("./video_control");
  }

  function save(proto: object) {
    return {
      play: Object.getOwnPropertyDescriptor(proto, "play"),
      pause: Object.getOwnPropertyDescriptor(proto, "pause"),
    };
  }

  function restore(
    proto: object,
    saved: Partial<Record<(typeof methodNames)[number], PropertyDescriptor>>,
  ): void {
    for (const name of methodNames) {
      const descriptor = saved[name];
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete (proto as Record<string, unknown>)[name];
    }
  }

  beforeEach(() => {
    globalThis.MutationObserver = class extends OriginalMutationObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        createdObservers.push(this);
      }
    };
    document.body.innerHTML = "";
    playMock = vi.fn().mockResolvedValue(undefined);
    pauseMock = vi.fn();
    savedMedia = save(HTMLMediaElement.prototype);
    savedVideo = save(HTMLVideoElement.prototype);
    delete (HTMLVideoElement.prototype as unknown as Record<string, unknown>)
      .play;
    delete (HTMLVideoElement.prototype as unknown as Record<string, unknown>)
      .pause;
    HTMLMediaElement.prototype.play =
      playMock as unknown as () => Promise<void>;
    HTMLMediaElement.prototype.pause = pauseMock as unknown as () => void;
  });

  afterEach(() => {
    createdObservers.splice(0).forEach((observer) => observer.disconnect());
    globalThis.MutationObserver = OriginalMutationObserver;
    restore(HTMLMediaElement.prototype, savedMedia);
    restore(HTMLVideoElement.prototype, savedVideo);
    history.pushState({}, "", "/");
  });

  function mountPost(options: Parameters<typeof buildPost>[0]): HTMLElement {
    const post = buildPost(options);
    document.body.appendChild(post);
    return post;
  }

  it("新しい画面の動画プレイヤーの重ね表示をクリックした動画は、以降 play() を止めない", async () => {
    const post = mountPost({ video: true });
    const video = post.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    post
      .querySelector("video + div button")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    void video.play();
    void video.play();
    video.dispatchEvent(new Event("play"));
    video.dispatchEvent(new Event("playing"));

    expect(playMock).toHaveBeenCalledTimes(2);
    expect(pauseMock).not.toHaveBeenCalled();
  });

  it("動画プレイヤーの外（本文や別の投稿）をクリックしても解除されない", async () => {
    const post = mountPost({ video: true });
    const other = mountPost({ id: "1900000000000000002", text: "別の投稿" });
    const video = post.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    other
      .querySelector("[id$='-text']")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    video.dispatchEvent(new Event("play"));

    expect(pauseMock).toHaveBeenCalled();
  });

  it("最初の play() だけ通り、playing の直後に一度だけ止める", async () => {
    const post = mountPost({ video: true });
    const video = post.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    void video.play();
    expect(pauseMock).not.toHaveBeenCalled();
    video.dispatchEvent(new Event("playing"));
    expect(pauseMock).toHaveBeenCalledTimes(1);
    playMock.mockClear();
    void video.play();

    expect(playMock).not.toHaveBeenCalled();
  });

  it("メディアビューア（URL が /video/N で dialog の中）の動画は止めない", async () => {
    history.pushState({}, "", "/alice/status/1900000000000000001/video/1");
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const video = viewer.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    void video.play();
    void video.play();
    void video.play();
    video.dispatchEvent(new Event("play"));
    video.dispatchEvent(new Event("playing"));

    expect(playMock).toHaveBeenCalledTimes(3);
    expect(pauseMock).not.toHaveBeenCalled();
  });

  it("メディアビューアが開いている間も、裏の投稿詳細の動画は止める", async () => {
    history.pushState({}, "", "/alice/status/1900000000000000001/video/1");
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    const behind = document.createElement("video");
    detail.querySelector("article")!.appendChild(behind);
    document.body.appendChild(buildMediaViewer("video"));
    await importVideoControl();
    pauseMock.mockClear();

    void behind.play();
    behind.dispatchEvent(new Event("playing"));
    playMock.mockClear();
    void behind.play();
    behind.dispatchEvent(new Event("play"));

    expect(pauseMock).toHaveBeenCalled();
    expect(playMock).not.toHaveBeenCalled();
  });

  it("URL がメディアビューアでなければ dialog の中の動画も止める", async () => {
    history.pushState({}, "", "/compose/post");
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const video = viewer.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    video.dispatchEvent(new Event("play"));

    expect(pauseMock).toHaveBeenCalled();
  });

  it("Android の動画ビューア（URL が /mediaviewer で dialog あり）では、dialog の中の動画は止めず裏のタイムラインの動画は止める", async () => {
    history.pushState({}, "", "/u/status/1/mediaviewer?source=home");
    const back = mountPost({ video: true });
    const behind = back.querySelector("video")!;
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const inDialog = viewer.querySelector("video")!;
    await importVideoControl();
    pauseMock.mockClear();

    void inDialog.play();
    void inDialog.play();
    inDialog.dispatchEvent(new Event("play"));
    expect(playMock).toHaveBeenCalledTimes(2);
    expect(pauseMock).not.toHaveBeenCalled();

    playMock.mockClear();
    void behind.play();
    behind.dispatchEvent(new Event("playing"));
    playMock.mockClear();
    void behind.play();
    behind.dispatchEvent(new Event("play"));
    expect(pauseMock).toHaveBeenCalled();
    expect(playMock).not.toHaveBeenCalled();
  });
});
