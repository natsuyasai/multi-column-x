import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeCustomUrl } from "./normalizeCustomUrl";

const input = fc.oneof(
  fc.string(),
  fc.webUrl(),
  fc.domain(),
  fc
    .tuple(
      fc.constantFrom("javascript:", "data:", "file://", "mailto:", "//", "/"),
      fc.string(),
    )
    .map(([prefix, rest]) => prefix + rest),
);

describe("normalizeCustomUrl の性質", () => {
  it("どんな入力でも、結果は null か http/https の URL になる", () => {
    fc.assert(
      fc.property(input, (text) => {
        const url = normalizeCustomUrl(text);
        if (url === null) return;
        expect(["http:", "https:"]).toContain(new URL(url).protocol);
      }),
    );
  });

  it("結果をもう一度通しても変わらない", () => {
    fc.assert(
      fc.property(input, (text) => {
        const url = normalizeCustomUrl(text);
        if (url === null) return;
        expect(normalizeCustomUrl(url)).toBe(url);
      }),
    );
  });

  it("http/https の URL はそのまま受け付ける", () => {
    fc.assert(
      fc.property(fc.webUrl(), (url) => {
        expect(normalizeCustomUrl(url)).toBe(url);
      }),
    );
  });
});
