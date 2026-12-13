// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import js from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import importX from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";
import tseslint from "typescript-eslint";

// lint 対象のソース。inject は X の画面に注入するスクリプトのソース（ビルド成果物は対象外）。
const SRC_FILES = ["src/**/*.{ts,tsx}"];
const INJECT_FILES = ["src-tauri/src/inject/_src/**/*.{ts,tsx}"];

// 構造（複雑さ・ネスト・引数）に関するルール。src と inject の両方に適用する。
const structureRules = {
  "no-nested-ternary": "error",
  "max-depth": ["error", 4],
  complexity: ["error", 20],
  "max-params": ["error", 5],
  "no-else-return": "error",
  "no-lonely-if": "error",
  // 関数は 150 行以内に収める（超過は error。現状の超過は 0 件のためラチェットとして固定している）
  "max-lines-per-function": [
    "error",
    { max: 150, skipBlankLines: true, skipComments: true },
  ],
};

// pageType と "external" の直接比較を禁止する（isExternalColumn を使わせる）。
// 左右どちらにリテラルがあっても、=== / !== / == / != のいずれでも検出する。
const EXTERNAL_PAGE_TYPE_MESSAGE =
  'pageType と "external" の直接比較ではなく isExternalColumn（@/lib/columnKind）を使ってください';
const restrictExternalPageType = [
  {
    selector:
      "BinaryExpression[operator=/^[=!]==?$/][left.property.name='pageType'][right.value='external']",
    message: EXTERNAL_PAGE_TYPE_MESSAGE,
  },
  {
    selector:
      "BinaryExpression[operator=/^[=!]==?$/][left.value='external'][right.property.name='pageType']",
    message: EXTERNAL_PAGE_TYPE_MESSAGE,
  },
  {
    selector:
      "BinaryExpression[operator=/^[=!]==?$/][left.name='pageType'][right.value='external']",
    message: EXTERNAL_PAGE_TYPE_MESSAGE,
  },
  {
    selector:
      "BinaryExpression[operator=/^[=!]==?$/][left.value='external'][right.name='pageType']",
    message: EXTERNAL_PAGE_TYPE_MESSAGE,
  },
];

export default tseslint.config(
  {
    // Rust / Android / ビルド成果物 / 設定ファイルは対象外（フロントの src と inject のソースを lint する）
    ignores: [
      "dist",
      "node_modules",
      "**/*.config.{js,ts}",
      // Rust / Android / ビルド成果物（inject のビルド成果物 *.js 含む）。ソースの inject/_src は対象にする
      "src-tauri/target/**",
      "src-tauri/gen/**",
      "src-tauri/src/inject/*.js",
      ".storybook/**",
    ],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "jsx-a11y": jsxA11y,
      "import-x": importX,
    },
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: {
      // @/ から始まる import を internal グループ扱いにする
      "import-x/internal-regex": "^@/",
    },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      // 意図的に握りつぶす catch（クリーンアップ失敗を無視する箇所）は許可する
      "no-empty": ["error", { allowEmptyCatch: true }],
      ...structureRules,
      // 既存コードに多数存在する a11y 指摘は段階的に解消するため警告に留める（新規コードでは解消すること）
      "jsx-a11y/click-events-have-key-events": "warn",
      "jsx-a11y/no-static-element-interactions": "warn",
      "jsx-a11y/no-autofocus": "warn",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "import-x/order": [
        "error",
        {
          groups: [
            "builtin",
            "external",
            "internal",
            "parent",
            "sibling",
            "index",
          ],
          "newlines-between": "never",
          alphabetize: { order: "asc", caseInsensitive: true },
        },
      ],
    },
  },
  {
    // inject スクリプト（X の画面に注入）。React 向け・i18n 直書き禁止のルールは適用しない
    // （X の画面と照合する日本語が意図的に含まれるため）。
    files: INJECT_FILES,
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      // 日本語コメントに全角スペースを含めるため、コメントは対象外にする
      "no-irregular-whitespace": ["error", { skipComments: true }],
      // inject は共有の型定義（types.d.ts）を /// <reference> で取り込む（連結スクリプトのため import できない）
      "@typescript-eslint/triple-slash-reference": "off",
      ...structureRules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // SonarJS（バグ・コードスメル検出）。recommended を土台に、プロジェクト方針に合わせて調整する。
    ...sonarjs.configs.recommended,
    files: [...SRC_FILES, ...INJECT_FILES],
  },
  {
    files: [...SRC_FILES, ...INJECT_FILES],
    rules: {
      // 認知的複雑度は 15 以内に収める（超過は error。現状の超過は 0 件のためラチェットとして固定している）
      "sonarjs/cognitive-complexity": "error",
      // 他のルールと重複するものは off（二重に報告されるため）
      "sonarjs/no-unused-vars": "off", // @typescript-eslint/no-unused-vars と重複
      "sonarjs/unused-import": "off", // 同上（TS の noUnusedLocals でも検出される）
      "sonarjs/no-fallthrough": "off", // ESLint 標準 no-fallthrough と重複
      "sonarjs/no-empty-character-class": "off", // ESLint 標準と重複
      "sonarjs/no-control-regex": "off", // ESLint 標準と重複
      "sonarjs/no-regex-spaces": "off", // ESLint 標準と重複
      "sonarjs/no-misleading-character-class": "off", // ESLint 標準と重複
      "sonarjs/no-invalid-regexp": "off", // ESLint 標準と重複
      "sonarjs/no-delete-var": "off", // ESLint 標準 no-delete-var と重複
      "sonarjs/no-useless-catch": "off", // ESLint 標準と重複
      "sonarjs/no-nested-conditional": "off", // no-nested-ternary と重複
      // TODO / FIXME コメントはプロジェクトとして禁止しない
      "sonarjs/todo-tag": "off",
      "sonarjs/fixme-tag": "off",
      // React のコールバック（useCallback / イベントハンドラ）で深くなりやすく誤検知が多い
      "sonarjs/no-nested-functions": "off",
    },
  },
  {
    // 同じルールキー（no-restricted-syntax）は後勝ちで上書きされるため、
    // 全体に適用する本ブロックを先に置き、i18n 用ブロックでセレクタを足し合わせる。
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.{test,stories}.{ts,tsx}", "src/lib/columnKind.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...restrictExternalPageType],
    },
  },
  {
    // 画面の文言（日本語）の直書きを検出する。辞書（t()）を経由させるため。
    // 移行は完了しているため error。disable する場合は理由を `--` で明記する。
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.{test,stories}.{ts,tsx}",
      "src/lib/columnKind.ts",
      "src/locales/**",
      "src/i18n/**",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXText[value=/[\\u3040-\\u30ff\\u4e00-\\u9fff]/]",
          message: "画面の文言は辞書（t()）を経由してください",
        },
        {
          selector: "Literal[value=/[\\u3040-\\u30ff\\u4e00-\\u9fff]/]",
          message: "画面の文言は辞書（t()）を経由してください",
        },
        {
          selector:
            "TemplateElement[value.raw=/[\\u3040-\\u30ff\\u4e00-\\u9fff]/]",
          message: "画面の文言は辞書（t()）を経由してください",
        },
        ...restrictExternalPageType,
      ],
    },
  },
  {
    // テスト・Story はインタラクション記述の都合上ルールを一部緩める
    files: [
      "src/**/*.{test,stories}.{ts,tsx}",
      "src/test-utils/**/*.ts",
      "src-tauri/src/inject/_src/**/*.test.{ts,tsx}",
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      // テストのヘルパーは引数が多くなりがちなため対象外にする
      "max-params": "off",
      // describe ブロックは長くなるのが自然なため対象外にする
      "max-lines-per-function": "off",
      // テストでは次の SonarJS ルールを使わない（ヘルパー経由のアサーション・重複するセットアップ・
      // 検証用の複雑な正規表現などが自然に現れ、誤検知や過剰な指摘になるため）
      "sonarjs/assertions-in-tests": "off",
      "sonarjs/no-identical-functions": "off",
      "sonarjs/prefer-specific-assertions": "off",
      "sonarjs/no-floating-point-equality": "off",
      "sonarjs/void-use": "off",
      "sonarjs/parameterized-tests": "off",
      "sonarjs/no-unused-collection": "off",
      "sonarjs/super-linear-regex": "off",
      "sonarjs/regex-complexity": "off",
      "sonarjs/cognitive-complexity": "off",
      "sonarjs/no-nested-template-literals": "off",
      "sonarjs/no-clear-text-protocols": "off", // 無効な URL を使ったテストデータ
      "sonarjs/code-eval": "off", // 連結済みスクリプトの評価を検証する契約テストで eval を使う
    },
  },
  storybook.configs["flat/recommended"],
);
