// 新しい X の画面（写真は a[href*="/photo/"] の中の img、動画は video の親、リンクカードは
// card_img の img）で、ぼかしと切替ボタンが付くことを検証する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import { buildPost } from "./x_dom_test_dom";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const BLURRED = "blur(10px)";
const TOGGLE = "[data-mcx-blur-toggle]";

function setConfig(config: Partial<MultiColumnXConfig> = {}): void {
  window.__multiColumnXConfig = {
    blurImageEnabled: true,
    blurImageAmount: "10px",
    ...config,
  } as MultiColumnXConfig;
}

async function importBlurImage(): Promise<void> {
  vi.resetModules();
  await import("./blur_image");
}

function mountPost(options: Parameters<typeof buildPost>[0]): HTMLElement {
  const post = buildPost(options);
  document.body.appendChild(post);
  return post;
}

function toggleOf(host: Element): HTMLElement | null {
  return host.querySelector<HTMLElement>(`:scope > ${TOGGLE}`);
}

describe("inject/blur_image 新しい X の画面", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("写真（a[href*=/photo/] の img）にぼかしと切替ボタンが付く", async () => {
    setConfig();
    const post = mountPost({ photos: 2 });

    await importBlurImage();

    const images = Array.from(post.querySelectorAll("a[href*='/photo/'] img"));
    expect(images).toHaveLength(2);
    for (const image of images as HTMLElement[]) {
      expect(image.style.filter).toBe(BLURRED);
      expect(toggleOf(image.parentElement!)).not.toBeNull();
    }
  });

  it("動画（video の親のプレイヤー）にぼかしと切替ボタンが付き、重ね表示の画像は二重にぼかさない", async () => {
    setConfig();
    const post = mountPost({ video: true });

    await importBlurImage();

    const player = post.querySelector("video")!.parentElement!;
    expect(player.style.filter).toBe(BLURRED);
    expect(toggleOf(player.parentElement!)).not.toBeNull();
    expect(
      post.querySelector<HTMLElement>("video + div img")!.style.filter,
    ).toBe("");
  });

  it("GIF の動画にもぼかしと切替ボタンが付く", async () => {
    setConfig();
    const post = mountPost({ gif: true });

    await importBlurImage();

    const player = post.querySelector("video")!.parentElement!;
    expect(player.style.filter).toBe(BLURRED);
    expect(toggleOf(player.parentElement!)).not.toBeNull();
  });

  it("リンクカードの画像（card_img の img）にぼかしと切替ボタンが付く", async () => {
    setConfig();
    const post = mountPost({ card: true });

    await importBlurImage();

    const image = post.querySelector<HTMLElement>("img[src*='/card_img/']")!;
    expect(image.style.filter).toBe(BLURRED);
    expect(toggleOf(image.parentElement!)).not.toBeNull();
  });

  it("動画プレイヤーの中にあるリンクカードの画像は二重にぼかさず、プレイヤーだけがぼかされる", async () => {
    setConfig();
    const post = mountPost({ video: true });
    const overlay = post.querySelector("video + div")!;
    const link = document.createElement("a");
    link.setAttribute("href", "https://t.co/abc");
    link.innerHTML =
      '<img src="https://pbs.twimg.com/card_img/1/k?format=jpg&name=medium">';
    overlay.appendChild(link);

    await importBlurImage();

    const player = post.querySelector("video")!.parentElement!;
    expect(player.style.filter).toBe(BLURRED);
    expect(link.querySelector("img")!.style.filter).toBe("");
  });

  it("引用の中の写真にもぼかしが付く", async () => {
    setConfig();
    const post = mountPost({
      quoted: { user: "bob", id: "1900000000000000050" },
    });

    await importBlurImage();

    const image = post.querySelector<HTMLElement>(
      "[role='link'] a[href*='/photo/'] img",
    )!;
    expect(image.style.filter).toBe(BLURRED);
  });

  it("切替ボタンを押すとぼかしが外れ、もう一度押すとかかる（写真のリンクは開かない）", async () => {
    setConfig();
    const post = mountPost({ photos: 1 });
    await importBlurImage();
    const image = post.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    const button = toggleOf(image.parentElement!)!;

    const first = new MouseEvent("click", { bubbles: true, cancelable: true });
    button.dispatchEvent(first);

    expect(first.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(image.style.filter).toBe(""));
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(image.style.filter).toBe(BLURRED));
  });

  it("プロフィール画像のリンクの img や、写真以外の img はぼかさない", async () => {
    setConfig();
    const post = mountPost({ photos: 1 });
    const avatar = document.createElement("a");
    avatar.setAttribute("href", "/alice");
    const avatarImage = document.createElement("img");
    avatarImage.setAttribute(
      "src",
      "https://pbs.twimg.com/profile_images/1/a.jpg",
    );
    avatar.appendChild(avatarImage);
    post.appendChild(avatar);

    await importBlurImage();

    expect(avatarImage.style.filter).toBe("");
    expect(toggleOf(avatar)).toBeNull();
  });

  it("無効時は新しい画面でもぼかさない", async () => {
    setConfig({ blurImageEnabled: false });
    const post = mountPost({ photos: 1, video: true, card: true });

    await importBlurImage();

    expect(
      post.querySelectorAll("img[style*='blur'], [style*='blur']"),
    ).toHaveLength(0);
    expect(post.querySelector(TOGGLE)).toBeNull();
  });

  it("DOM 追加後の写真にもぼかしが付く", async () => {
    setConfig();
    await importBlurImage();

    const post = mountPost({ photos: 1 });

    const image = post.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    await vi.waitFor(() => expect(image.style.filter).toBe(BLURRED));
  });

  it("ぼかしを外した写真と同じ画像は、別の投稿に再描画されても外れたままになる", async () => {
    setConfig();
    const post = mountPost({ photos: 1 });
    await importBlurImage();
    const image = post.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    toggleOf(image.parentElement!)!.click();
    await vi.waitFor(() => expect(image.style.filter).toBe(""));

    const again = mountPost({ photos: 1, id: "1900000000000000002" });

    const second = again.querySelector<HTMLElement>("a[href*='/photo/'] img")!;
    await vi.waitFor(() => expect(second.style.filter).toBe(""));
  });
});
