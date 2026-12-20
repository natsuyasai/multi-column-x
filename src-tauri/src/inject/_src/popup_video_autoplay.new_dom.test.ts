// 新しい X の画面の動画ポップアップ（/video/ を開いたページ）で、[role=dialog] の中の動画だけを
// 自動再生し、裏に残る投稿詳細の動画は再生しないことを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import { buildMediaViewer, buildStatusDetail } from "./x_dom_test_dom";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const VIDEO_HREF = "https://x.com/alice/status/1900000000000000001/video/1";

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

async function importAutoplay(): Promise<void> {
  vi.resetModules();
  await import("./popup_video_autoplay");
}

describe("inject/popup_video_autoplay 新しい X の画面", () => {
  let playMock: ReturnType<typeof vi.fn>;
  let played: Element[];

  beforeEach(() => {
    delete window.__mcxVideoAutoplayStarted;
    document.body.innerHTML = "";
    played = [];
    playMock = vi.fn(function (this: Element) {
      played.push(this);
      return Promise.resolve();
    });
    HTMLMediaElement.prototype.play =
      playMock as unknown as () => Promise<void>;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.__mcxTargetHref = VIDEO_HREF;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete window.__mcxTargetHref;
    delete window.__mcxVideoAutoplayStarted;
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("dialog の中の video を再生し、再生ボタンも押す", async () => {
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const button = viewer.querySelector<HTMLButtonElement>(
      "video + div button:not([tabindex='-1'])",
    )!;
    const clickSpy = vi.fn();
    button.addEventListener("click", clickSpy);

    await importAutoplay();
    await flushMicrotasks();

    expect(played).toEqual([viewer.querySelector("video")]);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("dialog の動画だけを再生し、裏の投稿詳細の動画は再生しない", async () => {
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    const behind = document.createElement("video");
    detail.querySelector("article")!.appendChild(behind);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);

    await importAutoplay();
    await flushMicrotasks();

    expect(played).toEqual([viewer.querySelector("video")]);
  });

  it("dialog が現れる前の裏の動画は再生せず、dialog が現れてから再生する", async () => {
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    detail
      .querySelector("article")!
      .appendChild(document.createElement("video"));

    await importAutoplay();
    await flushMicrotasks();
    expect(playMock).not.toHaveBeenCalled();

    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    await flushMicrotasks();

    expect(played).toEqual([viewer.querySelector("video")]);
  });

  it("画像ポップアップでは新しい画面でも動画の自動再生は動作しない", async () => {
    window.__mcxTargetHref = "https://x.com/alice/status/1/photo/1";
    document.body.appendChild(buildMediaViewer("video"));

    await importAutoplay();
    await flushMicrotasks();

    expect(playMock).not.toHaveBeenCalled();
  });
});
