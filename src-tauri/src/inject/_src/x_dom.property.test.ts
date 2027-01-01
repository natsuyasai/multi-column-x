// x_dom の純粋な変換（status ID の抽出）の性質を検証する。
import { describe, it, expect, vi, beforeAll } from "vitest";
import fc from "fast-check";
import { buildPost } from "./x_dom_test_dom";

type Win = { __mcxXDom?: McxXDom };

let hub: McxXDom;

beforeAll(async () => {
  vi.resetModules();
  delete (window as unknown as Win).__mcxXDom;
  await import("./x_dom");
  hub = (window as unknown as Win).__mcxXDom as McxXDom;
});

const idArb = fc
  .bigInt({ min: 1n, max: (1n << 63n) - 1n })
  .map((n) => n.toString());

describe("inject/x_dom プロパティ", () => {
  it("投稿の data-href がどんなユーザー名・ID でも status ID と path をそのまま取り出せる", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\w{1,15}$/), idArb, (user, id) => {
        const post = buildPost({ user, id });

        expect(hub.statusIdOf(post)).toBe(id);
        expect(hub.statusPathOf(post)).toBe(`/${user}/status/${id}`);
      }),
    );
  });

  it("URL から取る status ID は /photo/N や /video/N が付いても同じになる", () => {
    fc.assert(
      fc.property(
        idArb,
        fc.constantFrom("", "/photo/1", "/video/2", "/photo/4"),
        (id, suffix) => {
          expect(
            hub.statusIdFromLocation({
              pathname: `/someone/status/${id}${suffix}`,
            }),
          ).toBe(id);
        },
      ),
    );
  });
});
