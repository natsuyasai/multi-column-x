// mediaviewer（X の全画面メディアビューア）ではユーザーが明示的に再生を望んでいるため、
// オートプレイ抑制を行わない。Android で動画再生時にこの URL へ遷移する。
// 例: /ANIMA_info/status/2070703676067635303/mediaviewer
// X は遷移直後に /mediaviewer を /mediaViewer に書き換えるため、大文字小文字は区別しない。
export function isMediaViewerPath(pathname: string): boolean {
  return /\/mediaviewer\/?$/i.test(pathname);
}

const VIDEO_CONTROL_PLAYER_SELECTOR = '[data-testid="videoComponent"]';

// 自動再生停止の対象外にする動画か。ビューアが開いている（[role=dialog] がある）ときは dialog の中の動画だけで、
// 裏に残っているタイムライン・投稿詳細の動画は止める。dialog が無い旧 DOM のときだけ URL（/mediaviewer）で判定する
function isMediaViewerVideo(video: Element): boolean {
  const hub = window.__mcxXDom;
  if (hub?.isMediaViewerOpen()) return hub.isMediaViewerVideo(video);
  return isMediaViewerPath(window.location.pathname);
}

(function () {
  // ユーザーが動画コンテナを明示的にクリックして再生操作を行った動画は、以降
  // タイムライン仮想リストの再マウントでXが自動 play() を呼んでも止めない。
  const unlockedVideos = new WeakSet<HTMLVideoElement>();

  // X のプレイヤーは pause されると play() を再試行する。毎回 pause で応じると
  // play/pause が無限ループしてスピナーと CPU が張り付くため、未アンロックの動画は
  // 最初の play() だけ通し（playing を出してスピナーを消させ）、直後に 1 回だけ止める。
  // 以降の play() は何もせず解決済みの Promise を返す。
  const firstPlayDone = new WeakSet<HTMLVideoElement>();
  const firstPlayPassing = new WeakSet<HTMLVideoElement>();
  const originalPlay = HTMLMediaElement.prototype.play;

  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (
      this instanceof HTMLVideoElement &&
      !isMediaViewerVideo(this) &&
      !unlockedVideos.has(this)
    ) {
      if (firstPlayDone.has(this)) {
        return Promise.resolve();
      }
      firstPlayDone.add(this);
      firstPlayPassing.add(this);
      pauseAfterFirstPlaying(this);
    }
    return originalPlay.call(this);
  };

  // 最初の playing を迎えたら一度だけ止める（未アンロックの場合）。
  function pauseAfterFirstPlaying(video: HTMLVideoElement): void {
    video.addEventListener(
      "playing",
      () => {
        firstPlayPassing.delete(video);
        if (!unlockedVideos.has(video)) {
          video.pause();
        }
      },
      { once: true },
    );
  }

  function blockFirstAutoplay(video: HTMLVideoElement): void {
    // mediaviewer ではブロックしない（処理時点の URL でその都度判定する）
    if (isMediaViewerVideo(video)) {
      return;
    }
    if (!firstPlayPassing.has(video)) {
      video.pause();
    }
    video.addEventListener(
      "play",
      (e) => {
        const target = e.target as HTMLVideoElement;
        if (!unlockedVideos.has(target) && !firstPlayPassing.has(target)) {
          target.pause();
        }
      },
      { capture: true },
    );
  }

  function findVideoInPlayerContainer(
    target: EventTarget | null,
  ): HTMLVideoElement | null {
    if (!(target instanceof Element)) {
      return null;
    }
    // 新しい X の画面は video を直下に持つ祖先が動画プレイヤー
    const container =
      target.closest(VIDEO_CONTROL_PLAYER_SELECTOR) ??
      window.__mcxXDom?.videoPlayerOf(target);
    if (!container) {
      return null;
    }
    return container.querySelector("video");
  }

  function unlockOnContainerClick(e: MouseEvent): void {
    const video = findVideoInPlayerContainer(e.target);
    if (video) {
      unlockedVideos.add(video);
    }
  }

  function stopVideosIn(node: Node): void {
    if ((node as HTMLElement).tagName === "VIDEO") {
      blockFirstAutoplay(node as HTMLVideoElement);
    }
    if (node instanceof Element) {
      node.querySelectorAll("video").forEach(blockFirstAutoplay);
    }
  }

  function setup(): void {
    document.querySelectorAll("video").forEach(blockFirstAutoplay);

    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            stopVideosIn(node);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });

    document.addEventListener("click", unlockOnContainerClick, {
      capture: true,
    });
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
