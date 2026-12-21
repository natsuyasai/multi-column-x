// 日本語の直書きを検出する lint ルール（mcx/no-japanese-literal）が、実際の .oxlintrc.json の設定で
// 期待どおりのファイルに効くことの契約テスト。
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @types/node を入れていないため、型なしの動的 import で Node の API を読み込む（Vitest は Node 上で動く）
const nodeChildProcess = "node:child_process";
const nodeFs = "node:fs";
const { execFileSync } = (await import(
  /* @vite-ignore */ nodeChildProcess
)) as {
  execFileSync: (
    file: string,
    args: string[],
    options: { encoding: "utf8"; maxBuffer: number },
  ) => string;
};
const { mkdirSync, rmSync, writeFileSync } = (await import(
  /* @vite-ignore */ nodeFs
)) as {
  mkdirSync: (path: string, options: { recursive: true }) => void;
  rmSync: (path: string, options: { recursive: true; force: true }) => void;
  writeFileSync: (path: string, data: string) => void;
};

const RULE = "mcx(no-japanese-literal)";
const MESSAGE = "画面の文言は辞書（t()）を経由してください";
// 実際の .oxlintrc.json の files パターンで判定させるため、リポジトリ内の一時ディレクトリに置いて lint する
const PROBE_DIRS = [
  "src/__i18nLintProbe__",
  "src/locales/__i18nLintProbe__",
  "src/i18n/__i18nLintProbe__",
];
// oxlint の初回起動は JS プラグインの読み込みがあるため余裕を持たせる
const TIMEOUT = 120_000;

type Diagnostic = {
  code: string;
  severity: string;
  message: string;
  filename: string;
  labels: { span: { line: number } }[];
};

const probes = {
  jsxText: [
    "src/__i18nLintProbe__/JsxText.tsx",
    `export const A = () => <p>保存する</p>;`,
  ],
  literal: [
    "src/__i18nLintProbe__/Literal.tsx",
    `export const label = "保存する";`,
  ],
  template: [
    "src/__i18nLintProbe__/Template.tsx",
    "export const label = (n: number) => `${n}件の保存`;",
  ],
  jsxAttr: [
    "src/__i18nLintProbe__/JsxAttr.tsx",
    `export const A = () => <button aria-label="保存する" />;`,
  ],
  dictionary: [
    "src/__i18nLintProbe__/Dictionary.tsx",
    `declare function t(key: string): string;
export const A = () => <p>{t("common:language.auto")}</p>;`,
  ],
  comment: [
    "src/__i18nLintProbe__/Comment.tsx",
    `// 保存ボタン
/* 日本語のコメント */
export const value = 1;`,
  ],
  english: [
    "src/__i18nLintProbe__/English.tsx",
    `export const label = "Save";
export const A = () => <p>Save</p>;`,
  ],
  testFile: [
    "src/__i18nLintProbe__/Sample.test.tsx",
    `export const label = "保存する";`,
  ],
  storyFile: [
    "src/__i18nLintProbe__/Sample.stories.tsx",
    `export const label = "保存する";`,
  ],
  locales: [
    "src/locales/__i18nLintProbe__/sample.ts",
    `export const label = "保存する";`,
  ],
  i18n: [
    "src/i18n/__i18nLintProbe__/sample.ts",
    `export const label = "保存する";`,
  ],
} as const satisfies Record<string, readonly [string, string]>;

function runOxlint(paths: string[]): Diagnostic[] {
  let stdout: string;
  try {
    stdout = execFileSync("pnpm", ["exec", "oxlint", "-f", "json", ...paths], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // 指摘があると終了コードが 1 になるので、出力だけ取り出す
    stdout = (error as { stdout: string }).stdout;
  }
  return (JSON.parse(stdout) as { diagnostics: Diagnostic[] }).diagnostics;
}

let probeDiagnostics: Diagnostic[] = [];

/** 指定した一時ファイルについての、日本語直書き検出ルールの指摘だけを返す */
function warningsFor(key: keyof typeof probes) {
  const [path] = probes[key];
  return probeDiagnostics.filter((d) => d.code === RULE && d.filename === path);
}

beforeAll(() => {
  for (const [path, code] of Object.values(probes)) {
    mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    writeFileSync(path, code);
  }
  probeDiagnostics = runOxlint(PROBE_DIRS);
}, TIMEOUT);

afterAll(() => {
  for (const dir of PROBE_DIRS) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("画面の文言に日本語を直接書いた箇所がlintで検出される", () => {
  it.each([
    ["JSXText", "jsxText"],
    ["文字列リテラル", "literal"],
    ["テンプレートリテラル", "template"],
    ["JSX属性の文字列", "jsxAttr"],
  ] as const)("%s の日本語はエラーとして報告される", (_name, key) => {
    const warnings = warningsFor(key);

    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(warnings.every((d) => d.severity === "error")).toBe(true);
    expect(warnings[0].message).toBe(MESSAGE);
  });
});

describe("プロジェクト全体のlint", () => {
  it(
    "日本語直書きの指摘(エラー・警告)が残っていない",
    () => {
      const remaining = runOxlint(["src"])
        .filter(
          (d) => d.code === RULE && !d.filename.includes("__i18nLintProbe__"),
        )
        .map((d) => `${d.filename}:${d.labels[0]?.span.line}`);

      expect(remaining).toEqual([]);
    },
    TIMEOUT,
  );
});

describe("辞書を経由して表示する文言はlintで検出されない", () => {
  it("辞書のキー経由で表示するコードは警告0である", () => {
    expect(warningsFor("dictionary")).toEqual([]);
  });

  it("コメント内の日本語は警告0である", () => {
    expect(warningsFor("comment")).toEqual([]);
  });

  it("英語のみの文字列は警告0である", () => {
    expect(warningsFor("english")).toEqual([]);
  });

  it.each([
    ["テストファイル", "testFile"],
    ["Storyファイル", "storyFile"],
    ["辞書ディレクトリ", "locales"],
    ["i18nディレクトリ", "i18n"],
  ] as const)("%s では日本語を書いても警告0である", (_name, key) => {
    expect(warningsFor(key)).toEqual([]);
  });
});
