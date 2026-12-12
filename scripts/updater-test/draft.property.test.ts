import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DraftFetchError, redactSecrets, selectArtifacts } from "./draft.mjs";

/** 英数字 8 文字以上のトークン（`*` だけ等、置換後の `***` と紛れる境界ケースを除く） */
const tokenArb = fc.stringMatching(/^[A-Za-z0-9]{8,40}$/);
const tokenKeyArb = fc.constantFrom(
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
);

const versionPartsArb = fc.tuple(
  fc.integer({ min: 0, max: 99 }),
  fc.integer({ min: 0, max: 99 }),
  fc.integer({ min: 0, max: 99 }),
);

/** 別バージョン。完全に別の版に加え、前方一致・後方一致しやすい紛らわしい版も作る */
const otherVersionArb = fc.oneof(
  versionPartsArb.map((p) => () => p.join(".")),
  fc.constantFrom(
    (v: string) => `${v}0`,
    (v: string) => `${v}.0`,
    (v: string) => `0${v}`,
    (v: string) => `v${v}`,
    (v: string) => v.slice(0, -1),
  ),
);

const ZERO_DIGEST = `sha256:${"0".repeat(64)}`;

/** 指定バージョンの Windows インストーラと署名だけを持つアセット一覧 */
function windowsAssets(version: string) {
  const name = `MultiColumnX_${version}_x64-setup.exe`;
  return [
    { id: 1, name, state: "uploaded", digest: ZERO_DIGEST },
    { id: 2, name: `${name}.sig`, state: "uploaded", digest: ZERO_DIGEST },
  ];
}

describe("redactSecrets プロパティ", () => {
  it("出力にトークンの値は含まれず、トークンを含まない文字列はそのまま返る", () => {
    fc.assert(
      fc.property(
        fc.string(),
        tokenArb,
        tokenKeyArb,
        fc.string(),
        (head, token, key, tail) => {
          const env = { [key]: token };

          // 複数回出現しても全て置換される
          const redacted = redactSecrets(
            `${head}${token}${tail}${token}${head}`,
            env,
          );
          expect(redacted).not.toContain(token);

          const plain = `${head}${tail}`;
          fc.pre(!plain.includes(token));
          expect(redactSecrets(plain, env)).toBe(plain);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("selectArtifacts プロパティ", () => {
  it("版は完全一致のときだけ採用でき、異なる版では必ず DraftFetchError になる", () => {
    fc.assert(
      fc.property(versionPartsArb, otherVersionArb, (parts, makeOther) => {
        const version = parts.join(".");
        const other = makeOther(version);
        fc.pre(other !== version);
        const assets = windowsAssets(version);

        const picked = selectArtifacts({
          assets,
          version,
          platformKeys: ["windows-x86_64"],
        });
        expect(picked.windows?.installer.name).toBe(
          `MultiColumnX_${version}_x64-setup.exe`,
        );

        expect(() =>
          selectArtifacts({
            assets,
            version: other,
            platformKeys: ["windows-x86_64"],
          }),
        ).toThrow(DraftFetchError);
      }),
      { numRuns: 300 },
    );
  });
});
