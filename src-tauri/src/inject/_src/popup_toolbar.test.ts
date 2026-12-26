// @vitest-environment-options {"url":"https://x.com/"}
// popup_toolbar.ts は IIFE のため、import 時にツールバーが DOM へ注入される。
// vi.resetModules で再 import し、Android ブリッジ有無それぞれの転送先を検証する。
// takePopupAccounts が hostname を検証するようになったため、location を明示的に
// 上書きしないテストでも X 系ホストとして扱われるよう、テスト環境の URL を
// https://x.com/ に固定する（jsdom のデフォルトは localhost で空配列になってしまうため）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatVideoDownloadProgressText } from "./popup_toolbar";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";
import "./x_dom";

// 共有DOM監視ハブ(dom_observer.ts)は自身の内部MutationObserverを明示的に
// disconnectしない常駐前提の設計のため、共有ハブ経由のテストではハブが作る
// MutationObserverを追跡し、テスト後に確実にdisconnectする
// （dom_observer.test.ts / mobile_area_hide.test.ts と同じ対策）。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const tauriInvokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

const postMessageMock = vi.fn();

type VideoDownloadProgressPayload = {
  fileIndex: number;
  fileCount: number;
  current: number;
  total: number | null;
  phase: "downloading" | "completed" | "failed";
};

const tauriListenMock = vi.fn(
  (
    _event: string,
    _handler: (
      payload: TauriEventPayload<VideoDownloadProgressPayload>,
    ) => void,
    _options?: { target?: string },
  ) => Promise.resolve<() => void>(() => undefined),
);

const accounts: Array<TvAccountInfo & { dataDirectory: string }> = [
  { id: "acc1", label: "アカウント1", color: "#fff", dataDirectory: "dir1" },
  { id: "acc2", label: "アカウント2", color: "#000", dataDirectory: "dir2" },
];

async function importToolbar(): Promise<void> {
  vi.resetModules();
  document.getElementById("tv-popup-toolbar")?.remove();
  await import("./popup_toolbar");
}

function selectAccount(accountId: string): void {
  const select = document.querySelector<HTMLSelectElement>(
    "#tv-popup-toolbar select",
  );
  if (!select) throw new Error("toolbar select not found");
  select.value = accountId;
  select.dispatchEvent(new Event("change"));
}

/** 要素に疑似 React fiber（__reactFiber$test）を直接セットする。 */
function attachFiber(el: Element, memoizedProps: unknown): void {
  (el as unknown as Record<string, unknown>)["__reactFiber$test"] = {
    memoizedProps,
    return: null,
  };
}

const PLAYER_PROPS = {
  videoId: { type: "tweet", id: "2083360318248378472", index: 0 },
  variants: [
    {
      type: "application/x-mpegURL",
      src: "https://video.twimg.com/amplify_video/1/pl/xxx.m3u8",
    },
    {
      bitrate: 632000,
      type: "video/mp4",
      src: "https://video.twimg.com/amplify_video/1/vid/avc1/320x568/xxx.mp4",
    },
  ],
};

function clickDownloadButton(): void {
  const button = document.querySelector<HTMLButtonElement>(
    "#tv-popup-download-button",
  );
  if (!button) throw new Error("download button not found");
  button.click();
}

describe("inject/popup_toolbar のアカウント切替", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    postMessageMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
  });

  it("Androidブリッジがある場合は種類と内容を含むメッセージをpostMessageで送りTauri invokeは呼ばない", async () => {
    window.__mcxPopupBridge = { postMessage: postMessageMock };
    await importToolbar();

    selectAccount("acc2");

    expect(postMessageMock).toHaveBeenCalledWith(
      JSON.stringify({
        type: "switchPopupSession",
        accountId: "acc2",
        url: window.location.href,
      }),
    );
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("Androidブリッジがない場合はswitch_popup_sessionコマンドにフォールバックする", async () => {
    await importToolbar();

    selectAccount("acc2");

    expect(tauriInvokeMock).toHaveBeenCalledWith("switch_popup_session", {
      accountId: "acc2",
      url: window.location.href,
    });
  });

  it("アカウント切替の要求にローカル保存先を含めない", async () => {
    await importToolbar();

    selectAccount("acc2");

    const [, args] = tauriInvokeMock.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(args).not.toHaveProperty("dataDirectory");
  });

  it("存在しないアカウントIDの場合はどこへも転送しない", async () => {
    window.__mcxPopupBridge = { postMessage: postMessageMock };
    await importToolbar();

    const select = document.querySelector<HTMLSelectElement>(
      "#tv-popup-toolbar select",
    );
    if (!select) throw new Error("toolbar select not found");
    const ghost = document.createElement("option");
    ghost.value = "ghost";
    select.appendChild(ghost);

    selectAccount("ghost");

    expect(postMessageMock).not.toHaveBeenCalled();
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });
});

describe("inject/popup_toolbar の動画ダウンロードボタン", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    document
      .querySelectorAll('[data-testid="videoComponent"]')
      .forEach((el) => el.remove());
  });

  it("ツールバーにDLボタンが追加される", async () => {
    await importToolbar();

    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );

    expect(button).not.toBeNull();
    expect(button?.textContent).toBe("動画をダウンロード");
  });

  it("variantsが取得できる場合、クリックでdownload_videoがinvokeされる", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();
    clickDownloadButton();

    expect(tauriInvokeMock).toHaveBeenCalledWith("download_video", {
      variants: [
        {
          contentType: "application/x-mpegURL",
          url: "https://video.twimg.com/amplify_video/1/pl/xxx.m3u8",
        },
        {
          contentType: "video/mp4",
          bitrate: 632000,
          url: "https://video.twimg.com/amplify_video/1/vid/avc1/320x568/xxx.mp4",
        },
      ],
      suggestedFileName: "2083360318248378472",
    });
  });

  it("動画の部品から投稿IDだけが取れないときは、動画プレイヤーの情報で補う", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    const video = document.createElement("video");
    videoComponent.appendChild(video);
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, { variants: PLAYER_PROPS.variants });
    attachFiber(video, {
      mediaPermalink: "https://x.com/alice/status/777/video/1",
    });

    await importToolbar();
    clickDownloadButton();

    expect(tauriInvokeMock).toHaveBeenCalledWith(
      "download_video",
      expect.objectContaining({ suggestedFileName: "777" }),
    );
  });

  it("variantsが取得できない場合（動画未再生等）はdownload_videoをinvokeしない", async () => {
    await importToolbar();

    clickDownloadButton();

    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("variantsが取得できない場合、フィードバックメッセージを表示する", async () => {
    await importToolbar();

    clickDownloadButton();

    const status = document.querySelector<HTMLSpanElement>(
      "#tv-popup-download-status",
    );
    expect(status?.textContent).toBe(
      "動画を再生してからダウンロードしてください",
    );
  });

  it("variantsが取得できる場合、クリック直後にボタンがdisabledになる", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");

    clickDownloadButton();

    expect(button.disabled).toBe(true);
  });

  it("download_videoのinvokeが成功した場合、ボタンが再度disabled=falseになる", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");

    clickDownloadButton();
    expect(button.disabled).toBe(true);

    // invoke().catch().finally() のマイクロタスクをflushする
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(button.disabled).toBe(false);
  });

  it("download_videoのinvokeが失敗した場合でも、ボタンが再度disabled=falseになる", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);
    tauriInvokeMock.mockRejectedValueOnce(new Error("dialog closed"));

    await importToolbar();
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");

    clickDownloadButton();
    expect(button.disabled).toBe(true);

    // invoke().catch().finally() のマイクロタスクをflushする
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(button.disabled).toBe(false);
  });

  it("variantsが取得できない場合、ボタンはdisabledにならない", async () => {
    await importToolbar();
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");

    clickDownloadButton();

    expect(button.disabled).toBe(false);
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("連続クリックしても1回目のinvoke呼び出し中は2回目が受け付けられない", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");

    // 1回目のクリック（disabledになりinvokeが呼ばれる）
    clickDownloadButton();
    // 2回目のクリック（disabled状態のためブラウザ標準の挙動でイベントが発火しない）
    clickDownloadButton();

    expect(tauriInvokeMock).toHaveBeenCalledTimes(1);
  });
});

describe("inject/popup_toolbar のAndroidでの動画ダウンロード", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    postMessageMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    window.__mcxPopupBridge = { postMessage: postMessageMock };
    document
      .querySelectorAll('[data-testid="videoComponent"]')
      .forEach((el) => el.remove());
  });

  afterEach(() => {
    delete window.__mcxPopupBridge;
  });

  function placePlayedVideo(): void {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);
  }

  it("Androidのポップアップで再生済みの動画のダウンロードボタンを押すと保存が始まる", async () => {
    placePlayedVideo();
    window.__TAURI__ = undefined;
    await importToolbar();

    clickDownloadButton();

    expect(postMessageMock).toHaveBeenCalledTimes(1);
    const message = JSON.parse(postMessageMock.mock.calls[0][0] as string);
    expect(message.type).toBe("downloadVideo");
    expect(JSON.parse(message.payload)).toEqual({
      variants: [
        {
          contentType: "application/x-mpegURL",
          url: "https://video.twimg.com/amplify_video/1/pl/xxx.m3u8",
        },
        {
          contentType: "video/mp4",
          bitrate: 632000,
          url: "https://video.twimg.com/amplify_video/1/vid/avc1/320x568/xxx.mp4",
        },
      ],
      suggestedFileName: "2083360318248378472",
    });
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("Androidのポップアップではデスクトップ用の保存処理が残っていても呼ばれない", async () => {
    placePlayedVideo();
    await importToolbar();

    clickDownloadButton();

    expect(postMessageMock).toHaveBeenCalledTimes(1);
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("Androidのポップアップでダウンロード要求を送るとボタンはすぐ押せる状態に戻る", async () => {
    placePlayedVideo();
    window.__TAURI__ = undefined;
    await importToolbar();

    clickDownloadButton();

    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    expect(button?.disabled).toBe(false);
  });

  it("Androidのポップアップで動画が未再生のときにボタンを押すと再生を促すメッセージが出る", async () => {
    window.__TAURI__ = undefined;
    await importToolbar();

    clickDownloadButton();

    const status = document.querySelector<HTMLSpanElement>(
      "#tv-popup-download-status",
    );
    expect(status?.textContent).toBe(
      "動画を再生してからダウンロードしてください",
    );
    expect(postMessageMock).not.toHaveBeenCalled();
    expect(tauriInvokeMock).not.toHaveBeenCalled();
  });

  it("保存処理へ要求を送る手段が無いポップアップではダウンロードボタンを表示しない", async () => {
    placePlayedVideo();
    window.__TAURI__ = undefined;
    delete window.__mcxPopupBridge;
    await importToolbar();

    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    expect(button?.style.display).toBe("none");
  });

  it("Androidのブリッジだけがあるポップアップでは動画があればダウンロードボタンを表示する", async () => {
    placePlayedVideo();
    window.__TAURI__ = undefined;
    await importToolbar();

    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    expect(button?.style.display).toBe("");
  });
});

describe("inject/popup_toolbar の各カラムに適用ボタン", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    postMessageMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
  });

  function getApplySettingsButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-apply-settings-button",
    );
    if (!button) throw new Error("apply settings button not found");
    return button;
  }

  describe("適用の結果の表示", () => {
    beforeEach(() => {
      const settings = { local: { themeColor: "blue" } };
      const respond = (result: unknown): object => {
        const request = { result, onsuccess: null as unknown };
        queueMicrotask(() =>
          (request.onsuccess as (e: unknown) => void)({ target: request }),
        );
        return request;
      };
      const objectStore = (): object => ({ get: () => respond(settings) });
      vi.stubGlobal("indexedDB", {
        open: () => respond({ transaction: () => ({ objectStore }) }),
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.stubGlobal("MutationObserver", TrackingMutationObserver);
    });

    async function applyAndReadStatus(): Promise<string | null | undefined> {
      await importToolbar();
      getApplySettingsButton().click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return document.getElementById("tv-popup-apply-settings-status")
        ?.textContent;
    }

    it("要求が拒否されたら適用できなかったことを表示し、ボタンを再び押せる", async () => {
      tauriInvokeMock.mockRejectedValueOnce(new Error("denied"));

      expect(await applyAndReadStatus()).toBe("各カラムに適用できませんでした");
      expect(getApplySettingsButton().disabled).toBe(false);
    });

    it("要求を送る手段が無ければ適用できなかったことを表示する", async () => {
      window.__TAURI__ = undefined;

      expect(await applyAndReadStatus()).toBe("各カラムに適用できませんでした");
    });

    it("要求が受け付けられたら適用したことを表示する", async () => {
      expect(await applyAndReadStatus()).toBe("各カラムに適用しました");
    });

    it("送信元のアカウントは申告しない", async () => {
      await applyAndReadStatus();

      const call = tauriInvokeMock.mock.calls.find(
        ([cmd]) => cmd === "report_official_settings",
      ) as [string, Record<string, unknown>] | undefined;
      expect(Object.keys(call?.[1] ?? {})).toEqual(["snapshot"]);
    });
  });

  it("ツールバーに各カラムに適用ボタンが追加される", async () => {
    await importToolbar();

    const button = getApplySettingsButton();
    expect(button).not.toBeNull();
    expect(button.textContent).toBe("各カラムに適用");
  });

  it("/settings で始まるパスの場合、各カラムに適用ボタンが表示される", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });

    await importToolbar();

    const button = getApplySettingsButton();
    expect(button.style.display).not.toBe("none");
  });

  it("/settings で始まらないパスの場合、各カラムに適用ボタンが非表示になる", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/home"),
    });

    await importToolbar();

    const button = getApplySettingsButton();
    expect(button.style.display).toBe("none");
  });
});

describe("inject/popup_toolbar の終了ボタン", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    postMessageMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
  });

  function getExitButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-exit-button",
    );
    if (!button) throw new Error("exit button not found");
    return button;
  }

  it("公式設定ページの場合、終了ボタンが表示される", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });

    await importToolbar();

    expect(getExitButton().style.display).toBe("");
  });

  it("公式設定ページでない場合、終了ボタンが非表示になる", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/home"),
    });

    await importToolbar();

    expect(getExitButton().style.display).toBe("none");
  });

  it("Androidブリッジがある場合、クリックでclosePopupメッセージをpostMessageで送りTauri invokeは呼ばない", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });
    window.__mcxPopupBridge = { postMessage: postMessageMock };

    await importToolbar();
    getExitButton().click();

    expect(postMessageMock).toHaveBeenCalledWith(
      JSON.stringify({ type: "closePopup" }),
    );
    expect(tauriInvokeMock).not.toHaveBeenCalledWith(
      "close_popup_window",
      expect.anything(),
    );
  });

  it("Androidブリッジがない場合、クリックでclose_popup_windowコマンドにフォールバックする", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });

    await importToolbar();
    getExitButton().click();

    expect(tauriInvokeMock).toHaveBeenCalledWith("close_popup_window", {
      label: "",
    });
    expect(postMessageMock).not.toHaveBeenCalled();
  });

  it("公式設定ページの場合、終了ボタンが各カラムに適用のステータス表示よりDOM上で前に配置される", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });

    await importToolbar();

    const exitButton = getExitButton();
    const applySettingsStatus = document.querySelector<HTMLSpanElement>(
      "#tv-popup-apply-settings-status",
    );
    if (!applySettingsStatus) {
      throw new Error("apply settings status not found");
    }

    // exitButton を基点に applySettingsStatus が「後方（DOCUMENT_POSITION_FOLLOWING）」に
    // あることを確認する。可変長メッセージが入る applySettingsStatus より終了ボタンが
    // 手前に配置されていれば、メッセージ表示による横幅の伸長で終了ボタンが
    // 画面外へ押し出されることはない。
    const position = exitButton.compareDocumentPosition(applySettingsStatus);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    const toolbar = document.getElementById("tv-popup-toolbar");
    if (!toolbar) throw new Error("toolbar not found");
    const children = Array.from(toolbar.children);
    const exitButtonIndex = children.indexOf(exitButton);
    const applySettingsStatusIndex = children.indexOf(applySettingsStatus);
    expect(exitButtonIndex).toBeGreaterThanOrEqual(0);
    expect(applySettingsStatusIndex).toBeGreaterThanOrEqual(0);
    expect(exitButtonIndex).toBeLessThan(applySettingsStatusIndex);
  });
});

describe("inject/popup_toolbar の動画ダウンロードボタンの表示切替", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    document
      .querySelectorAll('[data-testid="videoComponent"]')
      .forEach((el) => el.remove());
  });

  function getDownloadButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");
    return button;
  }

  // このdescribe内はdom_observer(共有ハブ)をimportしないため、popup_toolbar.ts
  // 側のsubscribeDomChangesはフォールバック（ローカルのMutationObserver）経路を
  // 使う。フォールバックはマイクロタスクでコールバックが呼ばれるため、
  // Promise.resolve()を複数回挟んで待つ。
  /** MutationObserver のコールバック（マイクロタスク）実行を待つ。 */
  async function flushMutationObserver(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }

  it("動画コンポーネントが存在しない状態でツールバーを注入すると初期状態でダウンロードボタンが非表示になる", async () => {
    await importToolbar();

    expect(getDownloadButton().style.display).toBe("none");
  });

  it("動画コンポーネントが存在する状態でツールバーを注入すると初期状態でダウンロードボタンが表示される", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();

    expect(getDownloadButton().style.display).not.toBe("none");
  });

  it("初期表示時は非表示だったが、後から動画コンポーネントをDOMに動的追加するとボタンが表示に切り替わる", async () => {
    await importToolbar();
    expect(getDownloadButton().style.display).toBe("none");

    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await flushMutationObserver();

    expect(getDownloadButton().style.display).not.toBe("none");
  });

  describe("投稿ウィンドウ", () => {
    afterEach(() => {
      window.__mcxComposeMode = undefined;
      window.__mcxComposeDom = undefined;
    });

    it.each([
      ["投稿欄のページでは動画があってもボタンを出さない", true, "none"],
      ["投稿欄以外のページでは動画があればボタンを出す", false, ""],
    ])("%s", async (_, onComposer, display) => {
      window.__mcxComposeMode = "window";
      window.__mcxComposeDom = {
        isComposerPage: () => onComposer,
      } as unknown as Window["__mcxComposeDom"];
      const videoComponent = document.createElement("div");
      videoComponent.dataset.testid = "videoComponent";
      document.body.appendChild(videoComponent);
      attachFiber(videoComponent, PLAYER_PROPS);

      await importToolbar();

      expect(getDownloadButton().style.display).toBe(display);
    });
  });

  it("表示されていた動画コンポーネント要素をDOMから削除するとボタンが非表示に戻る", async () => {
    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await importToolbar();
    expect(getDownloadButton().style.display).not.toBe("none");

    videoComponent.remove();

    await flushMutationObserver();

    expect(getDownloadButton().style.display).toBe("none");
  });
});

describe("inject/popup_toolbar の動画ダウンロードボタン表示切替(共有ハブ経由)", () => {
  beforeEach(async () => {
    tauriInvokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    document
      .querySelectorAll('[data-testid="videoComponent"]')
      .forEach((el) => el.remove());
    // popup_toolbar.tsのsubscribeDomChangesが共有ハブ経由になることを確認するため、
    // window.__mcxDomObserverを事前にセットアップする(build_popup_init_scriptが
    // 実際にpopup_toolbar.jsより先にdom_observer.jsを連結する経路を模す)。
    vi.resetModules();
    delete (window as unknown as { __mcxDomObserver?: unknown })
      .__mcxDomObserver;
    await import("./dom_observer");
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  function getDownloadButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(
      "#tv-popup-download-button",
    );
    if (!button) throw new Error("download button not found");
    return button;
  }

  /** requestAnimationFrame の発火を待つ（共有ハブはrAFで1フレームにまとめて通知する）。 */
  function waitForAnimationFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  it("共有ハブ経由でも、動画コンポーネントの動的追加でダウンロードボタンが表示に切り替わる", async () => {
    document.getElementById("tv-popup-toolbar")?.remove();
    await import("./popup_toolbar");
    expect(getDownloadButton().style.display).toBe("none");

    const videoComponent = document.createElement("div");
    videoComponent.dataset.testid = "videoComponent";
    document.body.appendChild(videoComponent);
    attachFiber(videoComponent, PLAYER_PROPS);

    await waitForAnimationFrame();

    expect(getDownloadButton().style.display).not.toBe("none");
  });
});

describe("isOfficialSettingsPagePath", () => {
  it("/settings で始まるパスは true を返す", async () => {
    const { isOfficialSettingsPagePath } = await import("./popup_toolbar");
    expect(isOfficialSettingsPagePath("/settings")).toBe(true);
    expect(isOfficialSettingsPagePath("/settings/display")).toBe(true);
    expect(isOfficialSettingsPagePath("/settings/privacy")).toBe(true);
  });

  it("/settings で始まらないパスは false を返す", async () => {
    const { isOfficialSettingsPagePath } = await import("./popup_toolbar");
    expect(isOfficialSettingsPagePath("/home")).toBe(false);
    expect(isOfficialSettingsPagePath("/explore")).toBe(false);
    expect(isOfficialSettingsPagePath("/messages")).toBe(false);
  });
});

describe("isXHostname", () => {
  it("x.comとそのサブドメインはtrueを返す", async () => {
    const { isXHostname } = await import("./popup_toolbar");
    expect(isXHostname("x.com")).toBe(true);
    expect(isXHostname("mobile.x.com")).toBe(true);
  });

  it("twitter.comとそのサブドメインはtrueを返す", async () => {
    const { isXHostname } = await import("./popup_toolbar");
    expect(isXHostname("twitter.com")).toBe(true);
    expect(isXHostname("mobile.twitter.com")).toBe(true);
  });

  it("x.comに似た別ドメインはfalseを返す", async () => {
    const { isXHostname } = await import("./popup_toolbar");
    expect(isXHostname("x.com.example.com")).toBe(false);
    expect(isXHostname("evilx.com")).toBe(false);
    expect(isXHostname("example.com")).toBe(false);
  });
});

describe("takePopupAccounts", () => {
  const popupAccounts: TvAccountInfo[] = [
    { id: "acc1", label: "アカウント1", color: "#fff" },
    { id: "acc2", label: "アカウント2", color: "#000" },
  ];

  function fakeWindow(initialAccounts?: TvAccountInfo[]): Window {
    return { __mcxAccounts: initialAccounts } as unknown as Window;
  }

  it("ポップアップのページがXのときはアカウント一覧が渡される", async () => {
    const { takePopupAccounts } = await import("./popup_toolbar");
    const win = fakeWindow(popupAccounts);

    expect(takePopupAccounts(win, "x.com")).toEqual(popupAccounts);
  });

  it("ポップアップのページがX以外のときはアカウント一覧が空になる", async () => {
    const { takePopupAccounts } = await import("./popup_toolbar");
    const win = fakeWindow(popupAccounts);

    expect(takePopupAccounts(win, "example.com")).toEqual([]);
  });

  it("Xに似た名前の別サイトではアカウント一覧が空になる", async () => {
    const { takePopupAccounts } = await import("./popup_toolbar");
    const win = fakeWindow(popupAccounts);

    expect(takePopupAccounts(win, "x.com.example.com")).toEqual([]);
  });

  it("呼び出し後はwindowからアカウント一覧が削除される", async () => {
    const { takePopupAccounts } = await import("./popup_toolbar");
    const win = fakeWindow(popupAccounts);

    takePopupAccounts(win, "example.com");

    expect(win.__mcxAccounts).toBeUndefined();
  });
});

describe("readNightModeCookie", () => {
  it("Cookie 文字列に night_mode=2 が含まれる場合は '2' を返す", async () => {
    const { readNightModeCookie } = await import("./popup_toolbar");
    expect(readNightModeCookie("night_mode=2")).toBe("2");
    expect(readNightModeCookie("other=1; night_mode=2; another=3")).toBe("2");
  });

  it("Cookie 文字列に night_mode が含まれない場合は null を返す", async () => {
    const { readNightModeCookie } = await import("./popup_toolbar");
    expect(readNightModeCookie("")).toBe(null);
    expect(readNightModeCookie("other=1; another=3")).toBe(null);
  });

  it("他の Cookie と混在していても正しく抽出できる", async () => {
    const { readNightModeCookie } = await import("./popup_toolbar");
    const cookieString =
      "auth_token=abc123; night_mode=0; user_id=xyz789; other=test";
    expect(readNightModeCookie(cookieString)).toBe("0");
  });
});

describe("formatVideoDownloadProgressText", () => {
  it("downloadingかつtotalありの場合パーセンテージを表示する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 45,
        total: 100,
        phase: "downloading",
      }),
    ).toBe("ダウンロード中 45%");
  });

  it("downloadingかつtotalなしの場合パーセンテージを省略する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 45,
        total: null,
        phase: "downloading",
      }),
    ).toBe("ダウンロード中");
  });

  it("completedの場合完了メッセージを表示する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 100,
        total: 100,
        phase: "completed",
      }),
    ).toBe("ダウンロード完了");
  });

  it("failedの場合失敗メッセージを表示する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 10,
        total: 100,
        phase: "failed",
      }),
    ).toBe("ダウンロード失敗");
  });

  it("fileCountが1より大きい場合ファイル番号ラベルを併記する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 2,
        current: 50,
        total: 100,
        phase: "downloading",
      }),
    ).toBe("ダウンロード中 (1/2) 50%");
  });

  it("fileCountが1の場合ファイル番号ラベルを付けない", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 50,
        total: 100,
        phase: "downloading",
      }),
    ).toBe("ダウンロード中 50%");
  });

  it("totalが0の場合ゼロ除算せず0%として扱う", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 1,
        fileCount: 1,
        current: 0,
        total: 0,
        phase: "downloading",
      }),
    ).toBe("ダウンロード中 0%");
  });

  it("completedかつfileCountが2の場合ファイル番号ラベルを併記する", () => {
    expect(
      formatVideoDownloadProgressText({
        fileIndex: 2,
        fileCount: 2,
        current: 30,
        total: 30,
        phase: "completed",
      }),
    ).toBe("ダウンロード完了 (2/2)");
  });
});

describe("inject/popup_toolbar の動画ダウンロード進捗イベント受信", () => {
  function getListenHandler(): (
    payload: TauriEventPayload<VideoDownloadProgressPayload>,
  ) => void {
    const call = tauriListenMock.mock.calls.find(
      (c) => c[0] === "video-download-progress",
    );
    if (!call) {
      throw new Error("listen not registered for video-download-progress");
    }
    return call[1];
  }

  function getStatus(): HTMLSpanElement {
    const status = document.querySelector<HTMLSpanElement>(
      "#tv-popup-download-status",
    );
    if (!status) throw new Error("status element not found");
    return status;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    tauriInvokeMock.mockClear();
    tauriListenMock.mockClear();
    window.__TAURI__ = {
      core: { invoke: tauriInvokeMock },
      event: { listen: tauriListenMock as TauriEvent["listen"] },
    };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    delete window.__TAURI_INTERNALS__;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete window.__TAURI_INTERNALS__;
  });

  it("自WebViewのラベルが取れるときはそのラベル宛てに限定してlistenする", async () => {
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "popup-1" } },
    } as typeof window.__TAURI_INTERNALS__;

    await importToolbar();

    const call = tauriListenMock.mock.calls.find(
      (c) => c[0] === "video-download-progress",
    );
    expect(call?.[2]).toEqual({ target: "popup-1" });
  });

  it("自WebViewのラベルが取れないときは従来どおりtarget指定なしでlistenし進捗表示が更新される", async () => {
    await importToolbar();

    const call = tauriListenMock.mock.calls.find(
      (c) => c[0] === "video-download-progress",
    );
    expect(call?.[2]).toBeUndefined();

    getListenHandler()({
      event: "video-download-progress",
      payload: {
        fileIndex: 1,
        fileCount: 1,
        current: 50,
        total: 100,
        phase: "downloading",
      },
    });
    expect(getStatus().textContent).toBe("ダウンロード中 50%");
  });

  it("進捗イベントを受信するとdownloadStatusのテキストが更新される", async () => {
    await importToolbar();
    const handler = getListenHandler();

    handler({
      event: "video-download-progress",
      payload: {
        fileIndex: 1,
        fileCount: 1,
        current: 50,
        total: 100,
        phase: "downloading",
      },
    });

    expect(getStatus().textContent).toBe("ダウンロード中 50%");
  });

  it("phaseがdownloadingの間はテキストが残り続ける（3秒消去が働かない）", async () => {
    await importToolbar();
    const handler = getListenHandler();

    handler({
      event: "video-download-progress",
      payload: {
        fileIndex: 1,
        fileCount: 1,
        current: 50,
        total: 100,
        phase: "downloading",
      },
    });

    vi.advanceTimersByTime(3000);

    expect(getStatus().textContent).toBe("ダウンロード中 50%");
  });

  describe("ダウンロードの要求が拒否されたとき", () => {
    beforeEach(async () => {
      const video = document.createElement("div");
      video.dataset.testid = "videoComponent";
      document.body.appendChild(video);
      attachFiber(video, PLAYER_PROPS);
      await importToolbar();
    });

    afterEach(() => {
      document.querySelector('[data-testid="videoComponent"]')?.remove();
    });

    async function failDownload(): Promise<void> {
      tauriInvokeMock.mockRejectedValueOnce(new Error("no variant"));
      clickDownloadButton();
      await vi.advanceTimersByTimeAsync(0);
    }

    it("開始前に失敗したら失敗を表示し、3秒後に消す", async () => {
      await failDownload();

      expect(getStatus().textContent).toBe("ダウンロード失敗");

      await vi.advanceTimersByTimeAsync(3000);
      expect(getStatus().textContent).toBe("");
    });

    it("失敗の進捗が表示済みなら上書きしない", async () => {
      let reject: (reason: unknown) => void = () => {};
      tauriInvokeMock.mockReturnValueOnce(
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
      );
      clickDownloadButton();
      getListenHandler()({
        event: "video-download-progress",
        payload: {
          fileIndex: 1,
          fileCount: 2,
          current: 0,
          total: null,
          phase: "failed",
        },
      });

      reject(new Error("failed"));
      await vi.advanceTimersByTimeAsync(0);

      expect(getStatus().textContent).toBe("ダウンロード失敗 (1/2)");
    });

    it("前の表示を消すタイマーが新しい表示を消さない", async () => {
      await failDownload();
      await vi.advanceTimersByTimeAsync(2000);
      await failDownload();

      await vi.advanceTimersByTimeAsync(2000);
      expect(getStatus().textContent).toBe("ダウンロード失敗");

      await vi.advanceTimersByTimeAsync(1000);
      expect(getStatus().textContent).toBe("");
    });

    it("前の表示を消すタイマーがダウンロード中の表示を消さない", async () => {
      await failDownload();
      getListenHandler()({
        event: "video-download-progress",
        payload: {
          fileIndex: 1,
          fileCount: 1,
          current: 0,
          total: null,
          phase: "downloading",
        },
      });

      await vi.advanceTimersByTimeAsync(3000);

      expect(getStatus().textContent).toBe("ダウンロード中");
    });
  });

  it("phaseがcompletedを受信すると一定時間後にテキストが消える", async () => {
    await importToolbar();
    const handler = getListenHandler();

    handler({
      event: "video-download-progress",
      payload: {
        fileIndex: 1,
        fileCount: 1,
        current: 100,
        total: 100,
        phase: "completed",
      },
    });

    expect(getStatus().textContent).toBe("ダウンロード完了");

    vi.advanceTimersByTime(3000);

    expect(getStatus().textContent).toBe("");
  });

  it("phaseがfailedを受信すると一定時間後にテキストが消える", async () => {
    await importToolbar();
    const handler = getListenHandler();

    handler({
      event: "video-download-progress",
      payload: {
        fileIndex: 1,
        fileCount: 1,
        current: 10,
        total: 100,
        phase: "failed",
      },
    });

    expect(getStatus().textContent).toBe("ダウンロード失敗");

    vi.advanceTimersByTime(3000);

    expect(getStatus().textContent).toBe("");
  });

  it("window.__TAURI__.eventが存在しない場合でもエラーにならない", async () => {
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };

    await expect(importToolbar()).resolves.not.toThrow();
    expect(tauriListenMock).not.toHaveBeenCalled();
  });
});

describe("inject/popup_toolbar の下端の領域確保", () => {
  const originalLocation = window.location;

  function openPage(url: string): void {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL(url),
    });
  }

  beforeEach(() => {
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    openPage("https://x.com/home");
  });

  // 残したままだと、以降の再 import でも領域確保が呼ばれてしまう。
  afterEach(() => {
    delete window.__mcxReserveToolbarSpace;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("Xのページで下部バーを表示すると、末尾の余白なしで高さ40pxの領域を空ける", async () => {
    const reserveMock = vi.fn(() => () => undefined);
    window.__mcxReserveToolbarSpace = reserveMock;

    await importToolbar();

    expect(reserveMock).toHaveBeenCalledTimes(1);
    expect(reserveMock).toHaveBeenCalledWith(
      document.getElementById("tv-popup-toolbar"),
      40,
      false,
    );
  });

  it("twitter.comとそのサブドメインのページでも末尾の余白は指定しない", async () => {
    for (const url of [
      "https://twitter.com/home",
      "https://mobile.twitter.com/home",
    ]) {
      openPage(url);
      window.__mcxAccounts = accounts;
      const reserveMock = vi.fn(() => () => undefined);
      window.__mcxReserveToolbarSpace = reserveMock;

      await importToolbar();

      expect(reserveMock).toHaveBeenCalledWith(
        document.getElementById("tv-popup-toolbar"),
        40,
        false,
      );
    }
  });

  it("アカウントが登録されていないときは下端の領域を空ける処理を呼ばない", async () => {
    window.__mcxAccounts = [];
    const reserveMock = vi.fn(() => () => undefined);
    window.__mcxReserveToolbarSpace = reserveMock;

    await importToolbar();

    expect(reserveMock).not.toHaveBeenCalled();
  });

  it("バーを表示しないページは何も変えない", async () => {
    // X のページはそもそも末尾の余白を足さないため、余白を足すホストで確認する。
    openPage("https://example.com/");
    window.__mcxAccounts = [];
    const el = document.createElement("div");
    el.style.cssText = "position: fixed; bottom: 0";
    document.body.appendChild(el);
    vi.resetModules();
    await import("./popup_toolbar_space");

    await importToolbar();

    expect(getComputedStyle(el).bottom).toBe("0px");
    const styles = Array.from(document.querySelectorAll("style"))
      .map((style) => style.textContent)
      .join("\n");
    expect(styles).not.toContain("body::after");
    el.remove();
  });
});

/** かな・カタカナ・漢字を1文字でも含むか（英語表示の検証用） */
function containsJapanese(text: string): boolean {
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(text);
}

describe("inject/popup_toolbar の表示言語", () => {
  beforeEach(() => {
    tauriInvokeMock.mockClear();
    window.__TAURI__ = { core: { invoke: tauriInvokeMock } };
    window.__mcxAccounts = accounts;
    window.__mcxCurrentAccountId = "acc1";
    window.__mcxTargetHref = "";
    window.__mcxEscCloseEnabled = false;
    delete window.__mcxPopupBridge;
    document
      .querySelectorAll('[data-testid="videoComponent"]')
      .forEach((el) => el.remove());
  });

  afterEach(() => {
    window.__mcxI18n?.setLang("ja");
  });

  function toolbarTexts(): string[] {
    const toolbar = document.getElementById("tv-popup-toolbar");
    if (!toolbar) throw new Error("toolbar not found");
    return [
      toolbar.querySelector("span")?.textContent ?? "",
      document.getElementById("tv-popup-download-button")?.textContent ?? "",
      document.getElementById("tv-popup-apply-settings-button")?.textContent ??
        "",
      document.getElementById("tv-popup-exit-button")?.textContent ?? "",
    ];
  }

  it("表示言語が英語のときダウンロード進捗の文言が英語になり日本語を含まない", () => {
    window.__mcxI18n?.setLang("en");
    const base = { fileIndex: 1, fileCount: 2, current: 45, total: 100 };

    const texts = [
      formatVideoDownloadProgressText({ ...base, phase: "completed" }),
      formatVideoDownloadProgressText({ ...base, phase: "failed" }),
      formatVideoDownloadProgressText({
        ...base,
        total: null,
        phase: "downloading",
      }),
      formatVideoDownloadProgressText({ ...base, phase: "downloading" }),
    ];

    expect(texts).toEqual([
      "Download complete (1/2)",
      "Download failed (1/2)",
      "Downloading (1/2)",
      "Downloading (1/2) 45%",
    ]);
    expect(texts.some(containsJapanese)).toBe(false);
  });

  it("表示言語が英語のときツールバーのラベルとボタンが英語になり日本語を含まない", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });
    window.__mcxI18n?.setLang("en");

    await importToolbar();

    const texts = toolbarTexts();
    expect(texts).toEqual([
      "Account: ",
      "Download video",
      "Apply to columns",
      "Exit",
    ]);
    expect(texts.some(containsJapanese)).toBe(false);
  });

  it("表示言語が英語のとき動画未再生のフィードバックが英語になり日本語を含まない", async () => {
    window.__mcxI18n?.setLang("en");
    await importToolbar();

    clickDownloadButton();

    const text =
      document.getElementById("tv-popup-download-status")?.textContent ?? "";
    expect(text).toBe("Play the video before downloading");
    expect(containsJapanese(text)).toBe(false);
  });

  it("ツールバー表示後に表示言語を切り替えると表示済みの文言も切り替わる", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL("https://x.com/settings/display"),
    });
    await importToolbar();
    expect(toolbarTexts()).toEqual([
      "アカウント: ",
      "動画をダウンロード",
      "各カラムに適用",
      "終了",
    ]);

    window.__mcxI18n?.setLang("en");

    expect(toolbarTexts()).toEqual([
      "Account: ",
      "Download video",
      "Apply to columns",
      "Exit",
    ]);
  });
});
