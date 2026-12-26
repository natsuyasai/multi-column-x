// small_image.ts は IIFE のため import 時に実行される。
// window.__multiColumnXConfig はモジュールのトップレベルで一度だけ読み取られるため、
// 設定値ごとに vi.resetModules で再 import して検証する（ng_word.ts のように
// 実行のたびに再評価される API 呼び出し方式ではない点に注意）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import { buildPost, buildStatusDetail } from "./x_dom_test_dom";

// small_image.ts は DOM 変化を監視し続ける MutationObserver を import のたびに
// 新規登録し、自身を disconnect する手段を公開しない（ページ常駐前提）。
// vi.resetModules で再 import するテストでは前のテストの observer が残り、
// 後続テストの DOM 変更にも反応してしまう（例: 無効化テストなのに前のテストの
// 有効設定で幅が適用される）ため、生成された observer を追跡し各テスト後に
// 確実に disconnect する。
const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

function setConfig(config: Partial<MultiColumnXConfig>): void {
  window.__multiColumnXConfig = config as MultiColumnXConfig;
}

function addTweetPhoto(): { root: HTMLElement; photo: HTMLElement } {
  const root = document.createElement("div");
  root.setAttribute("aria-labelledby", "tweet-1");
  const photo = document.createElement("div");
  photo.dataset.testid = "tweetPhoto";
  root.appendChild(photo);
  document.body.appendChild(root);
  return { root, photo };
}

async function importSmallImage(): Promise<void> {
  vi.resetModules();
  await import("./small_image");
}

describe("inject/small_image", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  afterEach(() => {
    createdObservers.forEach((observer) => observer.disconnect());
    createdObservers.clear();
  });

  it("設定幅がCSSとして適用される", async () => {
    setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
    const { root } = addTweetPhoto();

    await importSmallImage();

    expect(root.style.width).toBe("30%");
  });

  it("幅未指定の場合はデフォルトの50%を適用する", async () => {
    setConfig({ smallImageEnabled: true, smallImageWidth: "" });
    const { root } = addTweetPhoto();

    await importSmallImage();

    expect(root.style.width).toBe("50%");
  });

  it("無効時はスタイルを注入しない", async () => {
    setConfig({ smallImageEnabled: false });
    const { root } = addTweetPhoto();

    await importSmallImage();

    expect(root.style.width).toBe("");
  });

  it("設定が無い場合はスタイルを注入しない", async () => {
    const { root } = addTweetPhoto();

    await importSmallImage();

    expect(root.style.width).toBe("");
  });

  it("有効時はDOM追加後の画像にも幅を適用する", async () => {
    setConfig({ smallImageEnabled: true, smallImageWidth: "40%" });

    await importSmallImage();

    const { root } = addTweetPhoto();

    await vi.waitFor(() => {
      expect(root.style.width).toBe("40%");
    });
  });

  it("1回の通知に複数の追加が含まれても走査は1回だけ行い、すべて縮小する", async () => {
    setConfig({ smallImageEnabled: true, smallImageWidth: "40%" });
    await importSmallImage();
    const scan = vi.spyOn(document.body, "querySelectorAll");

    const roots = [addTweetPhoto(), addTweetPhoto(), addTweetPhoto()].map(
      ({ root }) => root,
    );
    await Promise.resolve();

    const photoScans = scan.mock.calls.filter(([selector]) =>
      selector.includes("tweetPhoto"),
    );
    scan.mockRestore();
    expect(photoScans).toHaveLength(1);
    expect(roots.map((root) => root.style.width)).toEqual([
      "40%",
      "40%",
      "40%",
    ]);
  });

  describe("新しい X の画面（-attachments と写真のリンク）", () => {
    function attachmentsOf(post: HTMLElement): HTMLElement {
      return post.querySelector('[id$="-attachments"]') as HTMLElement;
    }

    it("投稿の -attachments の直下で写真のリンクを含む外枠に幅が設定される", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const post = buildPost({ photos: 2 });
      document.body.appendChild(post);

      await importSmallImage();

      const block = attachmentsOf(post).firstElementChild as HTMLElement;
      expect(block.style.width).toBe("30%");
      expect(attachmentsOf(post).style.width).toBe("");
    });

    it("幅未指定の場合は新しい画面でもデフォルトの50%を適用する", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "" });
      const post = buildPost({ photos: 1 });
      document.body.appendChild(post);

      await importSmallImage();

      const block = attachmentsOf(post).firstElementChild as HTMLElement;
      expect(block.style.width).toBe("50%");
    });

    it("写真の carousel と引用が同居していても carousel だけに幅が設定され、引用は縮めない", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const post = buildPost({
        photos: 1,
        quoted: { user: "bob", id: "1900000000000000050" },
      });
      document.body.appendChild(post);

      await importSmallImage();

      const [carousel, quote] = Array.from(
        attachmentsOf(post).children,
      ) as HTMLElement[];
      expect(carousel.style.width).toBe("30%");
      expect(quote.getAttribute("role")).toBe("link");
      expect(quote.style.width).toBe("");
      expect(
        (
          quote.querySelector("a[href*='/photo/']")!.closest("div")
            ?.parentElement as HTMLElement
        ).style.width,
      ).toBe("");
    });

    it("リンクカードや動画には幅を設定しない", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const post = buildPost({ card: true, video: true });
      document.body.appendChild(post);

      await importSmallImage();

      for (const child of Array.from(attachmentsOf(post).children)) {
        expect((child as HTMLElement).style.width).toBe("");
      }
    });

    it("有効時は DOM 追加後の投稿の写真にも幅を適用する", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "40%" });
      await importSmallImage();
      const post = buildPost({ photos: 1 });
      document.body.appendChild(post);

      await vi.waitFor(() => {
        expect(
          (attachmentsOf(post).firstElementChild as HTMLElement).style.width,
        ).toBe("40%");
      });
    });

    it("無効時は新しい画面でも幅を設定しない", async () => {
      setConfig({ smallImageEnabled: false });
      const post = buildPost({ photos: 1 });
      document.body.appendChild(post);

      await importSmallImage();

      expect(
        (attachmentsOf(post).firstElementChild as HTMLElement).style.width,
      ).toBe("");
    });
  });
  describe("投稿詳細の対象投稿（role の無い article。-attachments が無い）", () => {
    function widthTargets(root: HTMLElement): HTMLElement[] {
      return Array.from(root.querySelectorAll<HTMLElement>("*")).filter(
        (el) => el.style.width !== "",
      );
    }

    function detailTarget(frame: HTMLElement): HTMLElement {
      return frame.querySelector("article:not([role])") as HTMLElement;
    }

    it("対象投稿の写真の外枠に幅が設定される", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const frame = buildStatusDetail("alice", "1900000000000000001", {
        photos: 2,
      });
      document.body.appendChild(frame);

      await importSmallImage();

      const targets = widthTargets(detailTarget(frame));
      expect(targets).toHaveLength(1);
      expect(targets[0].style.width).toBe("30%");
      expect(targets[0].querySelector("a[href*='/photo/']")).not.toBeNull();
      expect(targets[0].textContent?.trim()).toBe("");
    });

    it("対象投稿の引用の写真は縮めず、写真の外枠だけに幅を設定する", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const frame = buildStatusDetail("alice", "1900000000000000001", {
        photos: 1,
        quoted: { user: "bob", id: "1900000000000000050" },
      });
      document.body.appendChild(frame);

      await importSmallImage();

      const targets = widthTargets(detailTarget(frame));
      expect(targets).toHaveLength(1);
      expect(targets[0].classList.contains("block")).toBe(true);
      expect(targets[0].closest("[role='link']")).toBeNull();
    });

    it("写真の無い対象投稿には何も設定しない", async () => {
      setConfig({ smallImageEnabled: true, smallImageWidth: "30%" });
      const frame = buildStatusDetail("alice", "1900000000000000001");
      document.body.appendChild(frame);

      await importSmallImage();

      expect(widthTargets(detailTarget(frame))).toEqual([]);
    });

    it("無効時は対象投稿の写真にも幅を設定しない", async () => {
      setConfig({ smallImageEnabled: false });
      const frame = buildStatusDetail("alice", "1900000000000000001", {
        photos: 1,
      });
      document.body.appendChild(frame);

      await importSmallImage();

      expect(widthTargets(detailTarget(frame))).toEqual([]);
    });
  });
});
