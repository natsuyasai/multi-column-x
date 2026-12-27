import { describe, expect, it } from "vitest";
import {
  COLUMN_TEXT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  URL_MAX_LENGTH,
} from "./backupLimits";

// @types/node を入れていないため、型なしの動的 import で fs を読み込む（Vitest は Node 上で動く）
const nodeFs = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as {
  readFileSync: (path: string, encoding: "utf-8") => string;
};
const formatRs = readFileSync(
  "src-tauri/src/commands/backup/format.rs",
  "utf-8",
);
const rustLimit = (name: string) =>
  Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(formatRs)?.[1]);

describe("バックアップの読み込み側の上限との一致", () => {
  it.each([
    ["MAX_LABEL_CHARS", NAME_MAX_LENGTH],
    ["MAX_URL_CHARS", URL_MAX_LENGTH],
    ["MAX_LIST_ITEM_CHARS", COLUMN_TEXT_MAX_LENGTH],
  ])("%s が画面側の %i と一致する", (name, value) => {
    expect(rustLimit(name)).toBe(value);
  });
});
