// PC の拡大表示ウィンドウ（独自プロトコルの固定ページ）のスクリプト。
// 本体は window.__mcxPreviewPage を呼んで中身を指示し、読み込みの結果は document.title で受け取る
// （このページには IPC 権限を与えない）。他の inject とは連結せず、何も import しない。

export interface McxPreviewPagePayload {
  generation: number;
  kind: "photo" | "video" | "gif";
  thumbnailUrl: string;
  /** photo は高解像度画像、video / gif は mp4。無ければ null */
  sourceUrl: string | null;
  labels: { loading: string; loadFailed: string; playFailed: string };
  /** 動画を音ありで再生するか（設定「拡大表示の動画の音を出す」）。gif は値にかかわらず常に無音 */
  sound: boolean;
}

export interface McxPreviewPageApi {
  render(payload: McxPreviewPagePayload): void;
  clear(): void;
}

(function () {
  const MEDIA_CLASS = "mcx-preview-media";
  const PENDING_CLASS = "mcx-preview-pending";

  /** 同じ内容の通知でもタイトルが変わるように付ける連番。 */
  let sequence = 0;

  type Size = [width: number, height: number];

  /**
   * 描画 1 回分で起きたこと。本体は処理の時点のタイトルしか読めず、続けて変えた途中の値は
   * 失われうるため、毎回それまでの全部を知らせる。
   */
  interface McxPreviewPageReport {
    events: string[];
    thumbnailSize: Size;
    sourceSize: Size;
  }

  function mcxPreviewPageEmptyReport(): McxPreviewPageReport {
    return { events: [], thumbnailSize: [0, 0], sourceSize: [0, 0] };
  }

  function mcxPreviewPageNotify(
    generation: number,
    report: McxPreviewPageReport,
    event: string,
  ): void {
    if (!report.events.includes(event)) report.events.push(event);
    document.title = [
      "mcx",
      generation,
      report.events.join("+"),
      ...report.thumbnailSize,
      ...report.sourceSize,
      sequence++,
      document.visibilityState,
    ].join(":");
  }

  function mcxPreviewPageStopVideo(video: HTMLVideoElement): void {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }

  let currentGeneration: number | null = null;
  // 中身を作り直すたびに進め、消した要素から遅れて届く出来事を無視する
  let revision = 0;

  function clear(): void {
    revision += 1;
    currentGeneration = null;
    document.querySelectorAll("video").forEach(mcxPreviewPageStopVideo);
    document.body.replaceChildren();
  }

  function render(payload: McxPreviewPagePayload): void {
    // 準備完了の通知を受けた本体が同じ内容を送り直すことがある。再生はやり直さない
    if (payload.generation === currentGeneration) return;
    clear();
    currentGeneration = payload.generation;

    const startedRevision = revision;
    const isCurrent = (): boolean => startedRevision === revision;
    const report = mcxPreviewPageEmptyReport();
    const notify = (event: string): void =>
      mcxPreviewPageNotify(payload.generation, report, event);

    const thumbnail = document.createElement("img");
    thumbnail.className = MEDIA_CLASS;
    thumbnail.alt = "";
    let thumbnailFailed = false;

    const spinner = document.createElement("div");
    spinner.className = "mcx-preview-spinner";
    spinner.setAttribute("role", "status");
    spinner.setAttribute("aria-label", payload.labels.loading);

    const showFailure = (text: string): void => {
      spinner.remove();
      const message = document.createElement("p");
      message.className = "mcx-preview-message";
      message.textContent = text;
      document.body.append(message);
    };

    thumbnail.addEventListener("load", () => {
      if (!isCurrent()) return;
      report.thumbnailSize = [thumbnail.naturalWidth, thumbnail.naturalHeight];
      notify("thumb");
    });
    thumbnail.addEventListener("error", () => {
      if (!isCurrent()) return;
      thumbnailFailed = true;
      thumbnail.hidden = true;
      notify("thumbError");
    });
    thumbnail.src = payload.thumbnailUrl;
    document.body.append(thumbnail, spinner);

    function renderPhoto(sourceUrl: string): void {
      const full = document.createElement("img");
      full.className = `${MEDIA_CLASS} ${PENDING_CLASS}`;
      full.alt = "";
      full.addEventListener("load", () => {
        if (!isCurrent()) return;
        full.classList.remove(PENDING_CLASS);
        thumbnail.hidden = true;
        spinner.remove();
        report.sourceSize = [full.naturalWidth, full.naturalHeight];
        notify("full");
      });
      full.addEventListener("error", () => {
        if (!isCurrent()) return;
        full.remove();
        showFailure(payload.labels.loadFailed);
        notify("fullError");
      });
      full.src = sourceUrl;
      document.body.append(full);
    }

    function renderVideo(sourceUrl: string): void {
      const video = document.createElement("video");
      // 読み込み中も要素は表示領域に置き、見えないようにだけする
      video.className = `${MEDIA_CLASS} ${PENDING_CLASS}`;
      video.autoplay = true;
      video.loop = true;
      video.setAttribute("playsinline", "");
      video.muted = payload.kind === "gif" || !payload.sound;
      let started = false;
      let failed = false;
      const fail = (): void => {
        if (!isCurrent() || failed) return;
        failed = true;
        mcxPreviewPageStopVideo(video);
        video.remove();
        thumbnail.hidden = thumbnailFailed;
        showFailure(payload.labels.playFailed);
        notify("playError");
      };
      video.addEventListener("playing", () => {
        if (!isCurrent() || failed || started) return;
        started = true;
        video.classList.remove(PENDING_CLASS);
        thumbnail.hidden = true;
        spinner.remove();
        report.sourceSize = [video.videoWidth, video.videoHeight];
        notify("playing");
      });
      video.addEventListener("error", fail);
      video.src = sourceUrl;
      document.body.append(video);
      // 再生が拒否されても、ミュートにして再生し直さない
      video.play()?.catch(fail);
    }

    if (payload.sourceUrl === null) {
      showFailure(payload.labels.playFailed);
      notify("playError");
    } else if (payload.kind === "photo") {
      renderPhoto(payload.sourceUrl);
    } else {
      renderVideo(payload.sourceUrl);
    }
  }

  window.__mcxPreviewPage = { render, clear };
  mcxPreviewPageNotify(0, mcxPreviewPageEmptyReport(), "ready");
})();
