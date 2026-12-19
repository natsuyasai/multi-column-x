// x_dom の純粋な変換（status ID の抽出・snowflake の時刻）の性質を検証する。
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

const TWITTER_EPOCH_MS = 1288834974657;

const idArb = fc
  .bigInt({ min: 1n, max: (1n << 63n) - 1n })
  .map((n) => n.toString());

describe("inject/x_dom プロパティ", () => {
  it("snowflake の時刻部分から元のミリ秒を復元できる", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 41 - 1 }),
        fc.integer({ min: 0, max: (1 << 22) - 1 }),
        (ms, low) => {
          const id = ((BigInt(ms) << 22n) | BigInt(low)).toString();

          expect(hub.snowflakeToTimeMs(id)).toBe(ms + TWITTER_EPOCH_MS);
        },
      ),
    );
  });

  it("より新しい ID ほど時刻は単調に増える", () => {
    fc.assert(
      fc.property(idArb, idArb, (a, b) => {
        const [small, large] = BigInt(a) <= BigInt(b) ? [a, b] : [b, a];

        expect(hub.snowflakeToTimeMs(small) as number).toBeLessThanOrEqual(
          hub.snowflakeToTimeMs(large) as number,
        );
      }),
    );
  });

  it("数字以外を含む文字列からは時刻を算出しない", () => {
    fc.assert(
      fc.property(
        fc.string().filter((s) => !/^\d+$/.test(s)),
        (s) => {
          expect(hub.snowflakeToTimeMs(s)).toBeNull();
        },
      ),
    );
  });

  it("投稿の data-href がどんなユーザー名・ID でも status ID と path をそのまま取り出せる", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^\w{1,15}$/),
        idArb,
        (user, id) => {
          const post = buildPost({ user, id });

          expect(hub.statusIdOf(post)).toBe(id);
          expect(hub.statusPathOf(post)).toBe(`/${user}/status/${id}`);
        },
      ),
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
