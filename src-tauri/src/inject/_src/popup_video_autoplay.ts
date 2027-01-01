// src-tauri/src/inject/_src/popup_video_autoplay.ts
// mcx-video-autoplay: 動画ポップアップ (href に /video/ を含む) でのみ動画を自動再生する。

/**
 * 対象 href が動画ポップアップ (パスに /video/ を含む) かどうかを判定する純粋関数。
 */
export function shouldAutoplay(targetHref: string | undefined): boolean {
  return typeof targetHref === "string" && targetHref.includes("/video/");
}

(function () {
  // mcx-video-autoplay: 多重起動防止ガード (一意マーカーも兼ねる)。
  // この inject は document 生成時に走り、その時点では documentElement / body が
  // null のため DOM 属性には依存せず window 上のフラグで判定する。
  if (window.__mcxVideoAutoplayStarted) return;

  // 拡大表示のメディア領域。デスクトップでは X のメディアモーダル（aria-modal）の中、Android では
  // 全画面ページ（main）の中にある。デスクトップのポップアップには裏の投稿詳細ページ（main）も描画され、
  // そちらの再生ボタンを押すと音声が二重になるため、対象はこの領域の中に限る。
  // 新しい X の画面は、メディアビューアが [role=dialog]（URL が /video/N のとき）として描画される。
  // 再生ボタンは video の次の兄弟の中の button:not([tabindex="-1"]）（共有ハブの playButtonOf）
  const MEDIA_AREA_SELECTOR = '[data-testid="swipe-to-dismiss"]';
  const playButtonSelector = `${MEDIA_AREA_SELECTOR} button[data-testid="playButton"]`;
  const videoSelector = `${MEDIA_AREA_SELECTOR} video, [role="dialog"] video`;

  // GIF の表示ページでは、再生ボタンのクリックで video が現れて再生が始まった直後に
  // X が画面を再描画し、video が消えて再生ボタンが元に戻ることがある (Android 実測)。
  // この再試行は finish() の後も続け、video が無く再生ボタンがあるときだけ押し直す。
  const RETRY_INTERVAL_MS = 1000;
  const MAX_RETRIES = 8;

  // 共有DOM監視ハブ(dom_observer.ts, window.__mcxDomObserver)経由でDOM変化を購読する。
  // ハブは document.body を childList+subtree で監視し、MutationRecordの詳細に依存
  // しないコールバックをrequestAnimationFrameで1フレームにまとめて配る。ハブが無い
  // 環境（単体テストや、注入順序が変わった場合等）では、フォールバックとして従来と
  // 同じdocument.bodyのchildList+subtree監視をこのファイル単独で行う。
  function subscribeDomChanges(callback: () => void): () => void {
    if (window.__mcxDomObserver) {
      return window.__mcxDomObserver.subscribe(callback);
    }
    const observer = new MutationObserver(callback);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  /**
   * 1 つの対象に対する自動再生を始め、取り消す関数を返す。
   * isStale が true を返す要素は、切り替え前の表示の残りとして扱わない。
   */
  function startSession(isStale: (element: Element) => boolean): () => void {
    let stopped = false;
    let unsubscribe: () => void = () => {};
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
    // 同じ要素に対して再生操作を重ねない (トグルで一時停止になるのを防ぐ)
    const attemptedVideos = new WeakSet<HTMLVideoElement>();
    const clickedButtons = new WeakSet<HTMLButtonElement>();

    const firstCurrent = <T extends Element>(selector: string): T | null =>
      Array.from(document.querySelectorAll<T>(selector)).find(
        (element) => !isStale(element),
      ) ?? null;

    const findVideo = (): HTMLVideoElement | null =>
      firstCurrent<HTMLVideoElement>(videoSelector);

    // 画面内の再生ボタン: 旧 DOM は拡大表示領域の playButton、新しい画面は対象の動画の再生ボタン
    const findPlayButton = (
      video: HTMLVideoElement | null,
    ): HTMLButtonElement | null =>
      firstCurrent<HTMLButtonElement>(playButtonSelector) ??
      (video ? (window.__mcxXDom?.playButtonOf(video) ?? null) : null);

    // 再生が実際に始まったら購読を解除する (何度呼んでも安全)。
    // 以降の変化には反応しないため、ユーザーが一時停止しても再生し直さない。
    const finish = (): void => {
      unsubscribe();
      unsubscribe = () => {};
    };

    const tryPlayVideo = (video: HTMLVideoElement): void => {
      attemptedVideos.add(video);
      video.addEventListener("playing", finish);
      const result = video.play();
      if (result && typeof result.then === "function") {
        result.then(finish, () => {
          // 取り消した後に再生し直すと、閉じたポップアップで音が出る
          if (stopped) return;
          // autoplay ポリシーで音あり再生が拒否されたらミュートして再試行する
          video.muted = true;
          video.play().then(finish, () => {
            // ミュート再生も失敗した場合は諦める
          });
        });
      }
    };

    // 再生済みなら true。再生操作が必要なものにだけ操作を行う。
    const tryPlay = (): boolean => {
      const video = findVideo();
      if (video && !video.paused) return true;

      if (video && !attemptedVideos.has(video)) {
        tryPlayVideo(video);
      }
      const playButton = findPlayButton(video);
      if (playButton && !clickedButtons.has(playButton)) {
        clickedButtons.add(playButton);
        playButton.click();
      }
      return false;
    };

    // video が無く再生ボタンがあるときだけ押し直す。video が存在すれば、一時停止など
    // ユーザー操作を上書きしないよう何もしない。回数の上限で必ず終了する。
    const retryPlayButton = (): void => {
      if (findVideo()) return;
      firstCurrent<HTMLButtonElement>(playButtonSelector)?.click();
    };

    const scheduleRetry = (): void => {
      if (retries >= MAX_RETRIES) return;
      retryTimer = setTimeout(() => {
        retries += 1;
        retryPlayButton();
        scheduleRetry();
      }, RETRY_INTERVAL_MS);
    };

    // document.body が存在してから呼ぶこと。
    const begin = (): void => {
      // 起動済みマーカー属性 (documentElement が無い環境でも例外を出さない)
      (document.documentElement as HTMLElement | null)?.setAttribute(
        "data-mcx-video-autoplay",
        "1",
      );
      // すでに再生中なら購読せずに終了する
      if (tryPlay()) return;

      unsubscribe = subscribeDomChanges(() => {
        if (tryPlay()) finish();
      });
      scheduleRetry();

      // X のメディアモーダルが描画されない場合に備えてタイムアウトで打ち切る
      giveUpTimer = setTimeout(() => finish(), 10000);
    };

    if (document.body) {
      begin();
    } else {
      document.addEventListener("DOMContentLoaded", begin);
    }

    return () => {
      stopped = true;
      document.removeEventListener("DOMContentLoaded", begin);
      clearTimeout(retryTimer);
      clearTimeout(giveUpTimer);
      finish();
    };
  }

  let stopSession: () => void = () => {};

  function stop(): void {
    stopSession();
    stopSession = () => {};
    window.__mcxVideoAutoplayStarted = false;
  }

  function start(
    href: string | undefined,
    isStale: (element: Element) => boolean = () => false,
  ): void {
    stop();
    if (!shouldAutoplay(href)) return;
    window.__mcxVideoAutoplayStarted = true;
    stopSession = startSession(isStale);
  }

  window.__mcxPopupVideoAutoplay = { start, stop };
  start(window.__mcxTargetHref);
})();
