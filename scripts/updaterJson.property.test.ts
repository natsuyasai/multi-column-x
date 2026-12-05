import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  publicDownloadPrefix,
  REQUIRED_PLATFORMS,
  rewriteUpdaterJson,
} from "./updaterJson.mjs";

const REPO = { owner: "natsuyasai", repo: "multi-column-x" };
const API_ASSET_PREFIX =
  "https://api.github.com/repos/natsuyasai/multi-column-x/releases/assets/";

/**
 * 任意の非空のファイル名。単独サロゲートは encodeURIComponent が扱えず実在のアセット名にもならないため除き、
 * 「結果に api.github.com を含まない」性質を判定できるよう同じ文字列を含む名前も除く。
 */
const assetNameArb = fc
  .string({ minLength: 1, unit: "grapheme" })
  .filter((name) => !name.includes("api.github.com"));

/** 必須キー＋任意の追加キーを持つ v1 形式の latest.json と、対応するアセット一覧 */
const v1ReleaseArb = fc
  .uniqueArray(fc.string({ minLength: 1 }), { maxLength: 5 })
  .chain((extraKeys) => {
    const keys = [...new Set([...REQUIRED_PLATFORMS, ...extraKeys])];
    const size = { minLength: keys.length, maxLength: keys.length };
    return fc.record({
      keys: fc.constant(keys),
      ids: fc.uniqueArray(fc.nat(), size),
      names: fc.array(assetNameArb, size),
      signatures: fc.array(fc.string({ minLength: 1 }), size),
      version: fc.string(),
    });
  })
  .map(({ keys, ids, names, signatures, version }) => ({
    assets: ids.map((id, i) => ({ id, name: names[i] })),
    latestJson: {
      version,
      platforms: Object.fromEntries(
        keys.map((key, i) => [
          key,
          { signature: signatures[i], url: `${API_ASSET_PREFIX}${ids[i]}` },
        ]),
      ),
    },
  }));

describe("updaterJson プロパティテスト", () => {
  it("結果の url はすべて公開ダウンロード先になり api.github.com を含まず signature は変わらない", () => {
    fc.assert(
      fc.property(v1ReleaseArb, ({ latestJson, assets }) => {
        const result = rewriteUpdaterJson(latestJson, assets, REPO);

        expect(Object.keys(result.platforms)).toEqual(
          Object.keys(latestJson.platforms),
        );
        for (const [key, entry] of Object.entries(latestJson.platforms)) {
          const { url, signature } = result.platforms[key];
          expect(url.startsWith(publicDownloadPrefix(REPO))).toBe(true);
          expect(url).not.toContain("api.github.com");
          expect(signature).toBe(entry.signature);
        }
      }),
    );
  });

  it("書き換えは何度適用しても同じ結果になる", () => {
    fc.assert(
      fc.property(v1ReleaseArb, ({ latestJson, assets }) => {
        const once = rewriteUpdaterJson(latestJson, assets, REPO);

        expect(rewriteUpdaterJson(once, assets, REPO)).toEqual(once);
      }),
    );
  });

  it("入力を変更しない", () => {
    fc.assert(
      fc.property(v1ReleaseArb, ({ latestJson, assets }) => {
        const before = structuredClone({ latestJson, assets });

        rewriteUpdaterJson(latestJson, assets, REPO);

        expect({ latestJson, assets }).toEqual(before);
      }),
    );
  });
});
