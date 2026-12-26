import { describe, expect, it } from "vitest";
import { normalizeCustomUrl } from "./normalizeCustomUrl";

describe("normalizeCustomUrl", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["example.com/a?b=c", "https://example.com/a?b=c"],
    ["example.com:8080", "https://example.com:8080"],
    ["localhost:3000/a", "https://localhost:3000/a"],
    ["//example.com/a", "https://example.com/a"],
    ["[::1]:3000", "https://[::1]:3000"],
    [" https://a.example/ ", "https://a.example/"],
    ["http://example.com", "http://example.com"],
    ["HTTPS://x.com/home", "HTTPS://x.com/home"],
    ["http://localhost", "http://localhost"],
    ["example.com/?u=https://a", "https://example.com/?u=https://a"],
  ])("「%s」は「%s」になる", (input, expected) => {
    expect(normalizeCustomUrl(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "tauri",
    // URL の解析は数字だけのホストを IP アドレスに変える
    "12345",
    "1234567890/a.b",
    "not a url",
    "javascript:alert(1)",
    "mailto:a@b.com",
    "data:text/html,x",
    "ftp://example.com",
    "file:///etc/passwd",
    "/etc/passwd",
    "about:blank",
    "https://",
  ])("「%s」は使えない", (input) => {
    expect(normalizeCustomUrl(input)).toBeNull();
  });

  it("2048文字までの URL だけを受け付ける", () => {
    const base = "https://example.com/";
    const longest = base + "a".repeat(2048 - base.length);
    expect(normalizeCustomUrl(longest)).toBe(longest);
    expect(normalizeCustomUrl(`${longest}a`)).toBeNull();
  });
});
