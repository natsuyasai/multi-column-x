// 新しい X の画面のメディアビューア（URL が /status/<id>/(photo|video)/N で [role=dialog] がある）で、
// dialog の中の動画だけを自動再生し、裏に残る投稿詳細の動画は再生しないことを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import {
  buildMediaViewer,
  buildPost,
  buildStatusDetail,
} from "./x_dom_test_dom";

vi.hoisted(() => {
  window.__mcxMediaviewerAutoplayStarted = true;
});

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const popstateListeners: EventListener[] = [];
const originalAddEventListener = window.addEventListener.bind(window);
window.addEventListener = ((
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions,
) => {
  if (type === "popstate" && typeof listener === "function") {
    popstateListeners.push(listener as EventListener);
  }
  originalAddEventListener(type, listener, options);
}) as typeof window.addEventListener;

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

async function importAutoplay(): Promise<void> {
  vi.resetModules();
  await import("./mediaviewer_autoplay");
}

const VIDEO_VIEWER_PATH = "/alice/status/1900000000000000001/video/1";

describe("inject/mediaviewer_autoplay 新しい X の画面", () => {
  let playMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    delete window.__mcxMediaviewerAutoplayStarted;
    window.history.pushState({}, "", "/home");
    document.body.innerHTML = "";
    playMock = vi.fn(() => Promise.resolve());
    HTMLMediaElement.prototype.play =
      playMock as unknown as () => Promise<void>;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete window.__mcxMediaviewerAutoplayStarted;
    popstateListeners.forEach((l) => window.removeEventListener("popstate", l));
    popstateListeners.length = 0;
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("URL が /video/N で dialog の中に video と再生ボタンがあれば、動画を再生し再生ボタンも押す", async () => {
    window.history.pushState({}, "", VIDEO_VIEWER_PATH);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const button = viewer.querySelector<HTMLButtonElement>(
      "video + div button:not([tabindex='-1'])",
    )!;
    const clickSpy = vi.fn();
    button.addEventListener("click", clickSpy);

    await importAutoplay();

    expect(playMock).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("タイムラインから開いて URL が変わり dialog が現れたときに再生する", async () => {
    await importAutoplay();
    expect(playMock).not.toHaveBeenCalled();

    window.history.pushState({}, "", VIDEO_VIEWER_PATH);
    document.body.appendChild(buildMediaViewer("video"));
    await flushMicrotasks();

    expect(playMock).toHaveBeenCalledTimes(1);
  });

  it("裏の投稿詳細の動画は再生せず、dialog の中の動画だけを再生する", async () => {
    window.history.pushState({}, "", VIDEO_VIEWER_PATH);
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    const behind = document.createElement("video");
    detail.querySelector("article")!.appendChild(behind);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const played: Element[] = [];
    playMock.mockImplementation(function (this: Element) {
      played.push(this);
      return Promise.resolve();
    });

    await importAutoplay();

    expect(played).toEqual([viewer.querySelector("video")]);
    expect(played).not.toContain(behind);
  });

  it("dialog の中に動画が無い写真のビューアでは、裏の動画を再生しない", async () => {
    window.history.pushState(
      {},
      "",
      "/alice/status/1900000000000000001/photo/1",
    );
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    detail
      .querySelector("article")!
      .appendChild(document.createElement("video"));
    document.body.appendChild(buildMediaViewer("photo"));

    await importAutoplay();

    expect(playMock).not.toHaveBeenCalled();
  });

  it("URL がメディアビューアでなければ dialog の中の動画も再生しない", async () => {
    window.history.pushState({}, "", "/compose/post");
    document.body.appendChild(buildMediaViewer("video"));

    await importAutoplay();

    expect(playMock).not.toHaveBeenCalled();
  });

  it("メディアビューアの URL でも dialog が無ければ再生しない", async () => {
    window.history.pushState({}, "", VIDEO_VIEWER_PATH);
    const detail = buildStatusDetail("alice", "190000000000000000");
    document.body.appendChild(detail);
    detail
      .querySelector("article")!
      .appendChild(document.createElement("video"));

    await importAutoplay();

    expect(playMock).not.toHaveBeenCalled();
  });

  it("Android の動画ビューア（URL が /mediaviewer で dialog あり）では、裏のタイムラインの動画を再生せず dialog の中の動画だけを再生する", async () => {
    window.history.pushState({}, "", "/u/status/1/mediaviewer?source=home");
    const back = buildPost({ video: true });
    document.body.appendChild(back);
    const viewer = buildMediaViewer("video");
    document.body.appendChild(viewer);
    const played: Element[] = [];
    playMock.mockImplementation(function (this: Element) {
      played.push(this);
      return Promise.resolve();
    });

    await importAutoplay();

    expect(played).toEqual([viewer.querySelector("video")]);
    expect(played).not.toContain(back.querySelector("video"));
  });
});
