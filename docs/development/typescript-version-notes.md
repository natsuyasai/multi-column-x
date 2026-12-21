# TypeScript 7 と lint / 整形ツール（oxlint・oxfmt）

## 構成

- `typescript` は TypeScript 7（Go 製）だけ。`pnpm typecheck` / `pnpm build` の `tsc` も 7。
- lint は oxlint（`.oxlintrc.json`）、整形は oxfmt（`.oxfmtrc.json`）。ESLint・Prettier・typescript-eslint は使わない。

## ESLint を外した理由

- TypeScript 7 の `typescript` パッケージは 6.0 の JS API を公開しない（7.1 で入ったのは `typescript/sync` などの別 API）。
- typescript-eslint 8.76.0 は peer が `typescript >=4.8.4 <6.1.0` で、TypeScript 7 だと読み込み時に「typescript-eslint does not support TS 7.0」で落ちる（2026-12 時点）。いったん `@typescript/typescript6` の別名で 6.0 と同居させたが、oxlint は TypeScript の JS API に依存しないため、ESLint ごと置き換えて 7 だけにした。
- Prettier は lint とは無関係だが、ツールを oxc にそろえるため oxfmt に移した。

## oxlint への移行で決めたこと

- 設定は ESLint の旧設定（`eslint.config.js`）を `@oxlint/migrate` で変換したもの。ブロックの順序と対象は旧設定と同じで、ルールの重大度もそのまま。
- oxlint に無い sonarjs・storybook・import-x の `order` は、ESLint プラグインを `jsPlugins` で読み込む。JS プラグインは oxlint では alpha で、型情報を使うルールは動かない（旧設定も型情報なしで動かしていたので同じ）。
- ESLint の `no-restricted-syntax`（`pageType` と `"external"` の直接比較・日本語の直書き）は oxlint に無いため、`tools/oxlint-plugin-mcx.js` に同じ判定のルールを書いた。単体テストは `tools/oxlint-plugin-mcx.test.ts`、実際の設定で効くことの契約テストは `src/lib/i18nLint.contract.test.ts`。
- `no-unsafe-optional-chaining` は oxlint の方が厳しく、`(x?.[1] as any).y` のように型アサーションを挟んだ形も検出する（ESLint は見逃していた）。テスト側を `x![1]` に直した。

## 落とし穴

- oxlint の `overrides` では `ignores`（除外パターン）が使えない。除外したいファイルは、後ろの override で同じルールを `off` にする。
- `files` のパターンは extglob（`@(ts|tsx)`）を解釈しない。`{ts,tsx}` で書く。
- JS プラグインへの `settings` は ESLint と同じ平坦なキーで渡す（例: `"import-x/internal-regex"`）。
- 同名のネイティブプラグインがある JS プラグイン（import-x）は別名が必要（`import-x-js`）。
- eslint-plugin-storybook が依存する `@typescript-eslint/utils` は peer に TypeScript 6 未満を要求するため、`pnpm install` で peer の警告が出る。ルールは型情報を使わず動作するので実害はない。
- oxfmt は TOML も整形するが、Prettier では整形していなかったので `.oxfmtrc.json` で除外している。union 型の改行位置など、一部の整形結果は Prettier と異なる。
- VS Code では ESLint / Prettier 拡張の代わりに oxc 拡張を使う。
