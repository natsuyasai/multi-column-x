// ポップアップに先出しする画像の選択を、クリックから確かめる。image_popup.ts は import 時に
// document へ capture の click リスナーを登録するため import は一度だけ行う。
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import "./x_dom";
import { buildPost, buildTimelineSection } from "./x_dom_test_dom";

const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

const media = (name: string) =>
  `https://pbs.twimg.com/media/${name}?format=jpg&name=small`;
const POSTER =
  "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/poster.jpg?name=small";
const ICON = "https://pbs.twimg.com/profile_images/1/icon_normal.jpg";

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function find(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} が無い`);
  return element;
}

const click = (element: Element) =>
  element.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );

const sentArgs = () => invokeMock.mock.lastCall?.[1];

const photo = (index: number, src: string, id = "1") =>
  `<a href="/alice/status/${id}/photo/${index}"><div data-testid="tweetPhoto"><img src="${src}"></div></a>`;

const legacyVideo = (inner: string) =>
  `<article><a href="/alice/status/1"><time></time></a><div data-testid="tweetPhoto"><div data-testid="videoPlayer">${inner}<button data-testid="playButton"></button></div></div></article>`;

/** 指定した大きさで表示されているようにする（jsdom はレイアウトしない）。 */
function place(element: Element, width: number, height: number): void {
  element.getBoundingClientRect = () => ({ width, height }) as DOMRect;
}

describe("inject/image_popup 先出しする画像の選択", () => {
  beforeAll(async () => {
    window.__TAURI__ = { core: { invoke: invokeMock } };
    await import("./image_popup");
  });

  beforeEach(() => {
    invokeMock.mockClear();
    delete window.__mcxMediaPopupBridge;
    window.__multiColumnXConfig = {
      imagePopupEnabled: true,
      videoPopupEnabled: true,
    } as MultiColumnXConfig;
  });

  describe("クリックしたものから先出しする画像を選ぶ", () => {
    it("画像", () => {
      mount(`<article>${photo(1, media("one"))}</article>`);

      click(find("img"));

      expect(sentArgs()).toEqual({
        url: "https://x.com/alice/status/1/photo/1",
        previewImage: media("one"),
      });
    });

    it("複数の画像の 2 枚目", () => {
      mount(
        `<article>${photo(1, media("one"))}${photo(2, media("two"))}</article>`,
      );

      click(find('a[href$="/photo/2"] img'));

      expect(sentArgs()).toMatchObject({ previewImage: media("two") });
    });

    it("引用した投稿の画像", () => {
      mount(
        `<article>${photo(1, media("outer"))}<div role="link" tabindex="0">${photo(1, media("quoted"), "2")}</div></article>`,
      );

      click(find('div[role="link"] img'));

      expect(sentArgs()).toMatchObject({ previewImage: media("quoted") });
    });

    it("動画", () => {
      mount(legacyVideo(`<video poster="${POSTER}"></video>`));

      click(find("button"));

      expect(sentArgs()).toEqual({
        url: "https://x.com/alice/status/1/video/1",
        previewImage: POSTER,
      });
    });

    it("GIF", () => {
      const post = buildPost({ user: "alice", id: "1", video: true });
      document.body.replaceChildren(buildTimelineSection([post]));
      const gif = "https://pbs.twimg.com/tweet_video_thumb/gif.jpg?name=small";
      find("video").setAttribute("poster", gif);

      click(
        find("video").nextElementSibling?.querySelector(
          'button:not([tabindex="-1"])',
        ) as Element,
      );

      expect(sentArgs()).toMatchObject({ previewImage: gif });
    });
  });

  it("画像が複数あるリンクでは、最も大きく表示されているものを選び、アイコンと絵文字は除く", () => {
    mount(
      `<a href="/alice/status/1/photo/1"><img id="icon" src="${ICON}"><img id="emoji" src="https://pbs.twimg.com/emoji/v2/1.png"><img id="small" src="${media("small")}"><img id="large" src="${media("large")}"></a>`,
    );
    place(find("#icon"), 900, 900);
    place(find("#emoji"), 900, 900);
    place(find("#small"), 100, 100);
    place(find("#large"), 500, 300);

    click(find("a"));

    expect(sentArgs()).toMatchObject({ previewImage: media("large") });
  });

  it("画像は実際に表示している URL（currentSrc）を優先する", () => {
    mount(photo(1, media("fallback")));
    Object.defineProperty(find("img"), "currentSrc", {
      value: media("current"),
    });

    click(find("img"));

    expect(sentArgs()).toMatchObject({ previewImage: media("current") });
  });

  it("img が無ければ背景画像を使う", () => {
    mount(
      `<a href="/alice/status/1/photo/1"><div style='background-image: url("${media("bg")}")'></div></a>`,
    );

    click(find("a div"));

    expect(sentArgs()).toMatchObject({ previewImage: media("bg") });
  });

  it("X の画像配信ではない画像は先出ししない", () => {
    mount(photo(1, "https://example.com/media/a.jpg"));

    click(find("img"));

    expect(sentArgs()).toStrictEqual({
      url: "https://x.com/alice/status/1/photo/1",
    });
  });

  it("video の poster が無ければ、プレイヤーの部品が持つ poster を使う", () => {
    mount(legacyVideo(`<img src="${media("overlay")}">`));
    const player = find('[data-testid="videoPlayer"]');
    (player as unknown as Record<string, unknown>)["__reactFiber$test"] = {
      memoizedProps: {
        poster: POSTER,
        mediaPermalink: "https://x.com/alice/status/1/video/1",
      },
      return: null,
    };

    click(find("button"));

    expect(sentArgs()).toMatchObject({ previewImage: POSTER });
  });

  it("poster がどこにも無ければ、プレイヤー内の画像を使う", () => {
    mount(legacyVideo(`<img src="${media("overlay")}">`));

    click(find("button"));

    expect(sentArgs()).toMatchObject({ previewImage: media("overlay") });
  });

  it("再生前の箱が背景画像だけでも静止画を使う", () => {
    mount(
      `<article><a href="/alice/status/1"><time></time></a><div data-testid="previewInterstitial"><div style='background-image: url("${POSTER}")'></div><button data-testid="playButton"></button></div></article>`,
    );

    click(find("button"));

    expect(sentArgs()).toMatchObject({ previewImage: POSTER });
  });

  describe("ぼかし設定のカラムから開いてもぼかさずに先出しする", () => {
    it("画像に付いたぼかし", () => {
      mount(`<article>${photo(1, media("one"))}</article>`);
      find("img").style.filter = "blur(10px)";

      click(find("img"));

      expect(sentArgs()).toMatchObject({ previewImage: media("one") });
    });

    it("動画プレイヤーに付いたぼかし", () => {
      mount(
        legacyVideo(
          `<div data-testid="previewInterstitial"><img src="${POSTER}"></div>`,
        ),
      );
      find('[data-testid="videoPlayer"]').style.filter = "blur(10px)";

      click(find("button"));

      expect(sentArgs()).toMatchObject({ previewImage: POSTER });
    });
  });

  describe("X の警告で隠れている画像は先出しせず、ポップアップは開く", () => {
    it("画像", () => {
      mount(
        `<article><div style="filter: blur(30px)">${photo(1, media("one"))}</div></article>`,
      );

      click(find("img"));

      expect(sentArgs()).toStrictEqual({
        url: "https://x.com/alice/status/1/photo/1",
      });
    });

    it("動画", () => {
      mount(legacyVideo(`<video poster="${POSTER}"></video>`));
      (
        find('[data-testid="videoPlayer"]').parentElement as HTMLElement
      ).style.filter = "blur(30px)";

      click(find("button"));

      expect(sentArgs()).toStrictEqual({
        url: "https://x.com/alice/status/1/video/1",
      });
    });

    it("投稿より外側のぼかしは警告とみなさない", () => {
      mount(
        `<div style="filter: blur(30px)"><article>${photo(1, media("one"))}</article></div>`,
      );

      click(find("img"));

      expect(sentArgs()).toMatchObject({ previewImage: media("one") });
    });

    it("内側の article（role=none）より外側の警告も数える", () => {
      mount(
        `<div role="article"><div style="filter: blur(30px)"><article role="none">${photo(1, media("one"))}</article></div></div>`,
      );

      click(find("img"));

      expect(sentArgs()).not.toHaveProperty("previewImage");
    });
  });

  it("Android のブリッジへ送る内容は変えない", () => {
    const postMessage = vi.fn();
    window.__mcxMediaPopupBridge = { postMessage };
    mount(photo(1, media("one")));

    click(find("img"));

    expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)).toStrictEqual({
      type: "openMediaPopup",
      url: "https://x.com/alice/status/1/photo/1",
    });
  });
});
