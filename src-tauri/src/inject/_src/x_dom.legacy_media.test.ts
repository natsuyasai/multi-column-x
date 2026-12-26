// x_dom ハブの旧 DOM のメディア担当（動画の保存情報と動画のページの URL）を検証する。
import fc from "fast-check";
import { describe, it, expect, beforeEach } from "vitest";
import { shouldAutoplay } from "./popup_video_autoplay";
import "./x_dom";

const hub = window.__mcxXDom as McxXDom;

function add(parent: Element, tag: string, testid?: string): HTMLElement {
  const el = document.createElement(tag);
  if (testid) el.dataset.testid = testid;
  parent.appendChild(el);
  return el;
}

/** 時刻のリンク（time を子に持つ a）を備えた投稿。 */
function addArticle(statusHref: string, withTime = true): HTMLElement {
  const article = add(document.body, "article");
  const link = add(article, "a");
  link.setAttribute("href", statusHref);
  if (withTime) add(link, "time");
  return article;
}

function addQuote(article: HTMLElement): HTMLElement {
  const quote = add(article, "div");
  quote.setAttribute("role", "link");
  quote.setAttribute("tabindex", "0");
  return quote;
}

/** chain[0] が el の fiber、以降は return で上へ繋がる。 */
function attachFiber(el: Element, chain: unknown[]): void {
  const fiber = chain.reduceRight<unknown>(
    (parent, memoizedProps) => ({ memoizedProps, return: parent }),
    null,
  );
  (el as unknown as Record<string, unknown>)["__reactFiber$test"] = fiber;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("inject/x_dom 旧 DOM の動画のページの URL", () => {
  it.each([
    ["/alice/status/123", "https://x.com/alice/status/123/video/1"],
    ["/alice/status/123/photo/1", "https://x.com/alice/status/123/video/1"],
    [
      "https://x.com/alice/status/123",
      "https://x.com/alice/status/123/video/1",
    ],
  ])("時刻のリンク（%s）の投稿から組み立てる", (href, url) => {
    const photo = add(addArticle(href), "div", "tweetPhoto");

    expect(hub.legacyVideoPageUrlOf(add(photo, "button"))).toBe(url);
  });

  it("どのパーマリンクでも、自動再生の対象になる絶対 URL になる", () => {
    const id = fc.integer({ min: 1 }).map(String);
    const trailing = fc.constantFrom("", "/photo/1", "/analytics");
    fc.assert(
      fc.property(fc.stringMatching(/^\w+$/), id, trailing, (user, n, rest) => {
        document.body.innerHTML = "";
        const article = addArticle(`/${user}/status/${n}${rest}`);

        const url = hub.legacyVideoPageUrlOf(add(article, "button"));

        expect(url).toBe(`https://x.com/${user}/status/${n}/video/1`);
        expect(shouldAutoplay(url as string)).toBe(true);
      }),
    );
  });

  it("time の無い status リンクしか無い投稿では null を返す", () => {
    const article = addArticle("/alice/status/123", false);

    expect(hub.legacyVideoPageUrlOf(add(article, "button"))).toBeNull();
  });

  it("投稿の外では null を返す", () => {
    expect(hub.legacyVideoPageUrlOf(add(document.body, "button"))).toBeNull();
  });

  it("番号は、画像と、画像に包まれない動画を文書順に数える", () => {
    const article = addArticle("/alice/status/123");
    // 包まれた previewInterstitial は二重に数えない
    const inner = add(
      add(article, "div", "tweetPhoto"),
      "div",
      "previewInterstitial",
    );
    const bare = add(article, "div", "previewInterstitial");
    const last = add(article, "div", "tweetPhoto");

    const urls = [inner, bare, last].map((item) =>
      hub.legacyVideoPageUrlOf(add(item, "button")),
    );

    expect(urls.map((url) => url?.split("/video/")[1])).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("引用の中では、fiber の最も近い投稿の ID と、引用の中での番号を使う", () => {
    const article = addArticle("/alice/status/123");
    add(article, "div", "tweetPhoto");
    const quote = addQuote(article);
    attachFiber(quote, [
      null,
      { tweet: { id_str: "not-a-number" } },
      { tweet: { id_str: "2069216779545751868" } },
      { tweet: { id_str: "123" } },
    ]);
    const button = add(add(quote, "div", "tweetPhoto"), "button");

    expect(hub.legacyVideoPageUrlOf(button)).toBe(
      "https://x.com/i/status/2069216779545751868/video/1",
    );
  });

  it("引用元を特定できなければ、外側の投稿を使わず null を返す", () => {
    const quote = addQuote(addArticle("/alice/status/123"));

    expect(hub.legacyVideoPageUrlOf(add(quote, "button"))).toBeNull();
  });

  it("fiber は 50 段までしか辿らない", () => {
    const quote = addQuote(addArticle("/alice/status/123"));
    const target = { tweet: { id_str: "9" } };

    attachFiber(quote, [...Array(49).fill({}), target]);
    expect(hub.legacyVideoPageUrlOf(quote)).toBe(
      "https://x.com/i/status/9/video/1",
    );

    attachFiber(quote, [...Array(50).fill({}), target]);
    expect(hub.legacyVideoPageUrlOf(quote)).toBeNull();
  });
});

describe("inject/x_dom 旧 DOM の動画の保存情報", () => {
  it("props の variants と videoId を、形の合わないものを除いて取り出す", () => {
    const player = add(document.body, "div", "videoComponent");
    attachFiber(player, [
      {},
      { videoId: { id: "42" } },
      {
        variants: [
          { type: "video/mp4", src: "https://v/a.mp4", bitrate: 100 },
          { type: "application/x-mpegURL", src: "https://v/a.m3u8" },
          { type: "video/mp4" },
          null,
        ],
      },
    ]);

    expect(hub.legacyVideoInfoOf(player)).toEqual({
      variants: [
        { contentType: "video/mp4", url: "https://v/a.mp4", bitrate: 100 },
        { contentType: "application/x-mpegURL", url: "https://v/a.m3u8" },
      ],
      videoId: "42",
    });
  });

  it("fiber が無ければ空の情報を返す", () => {
    const player = add(document.body, "div", "videoComponent");

    expect(hub.legacyVideoInfoOf(player)).toEqual({
      variants: [],
      videoId: null,
    });
  });
});
