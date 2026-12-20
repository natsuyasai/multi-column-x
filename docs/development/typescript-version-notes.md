# TypeScript のバージョン（6 系と 7 系の同居）

## 構成

- `typescript` は `npm:@typescript/typescript6`（TypeScript 6.0 の互換パッケージ）への別名。実行ファイルは `tsc6`。
- `@typescript/native` は `npm:typescript@~7.1.x`（Go 製の TypeScript 7）への別名。実行ファイルは `tsc`。
- `pnpm typecheck` / `pnpm build` の `tsc` は TypeScript 7 で動く。`import "typescript"` するツール（typescript-eslint、knip、Storybook など）は 6.0 の API を使う。
- TypeScript 公式ブログ（TypeScript 7.0 の告知）が勧める同居の書き方に合わせている。

## 全面移行しなかった理由

- TypeScript 7 の `typescript` パッケージは 6.0 の JS API を公開しない（7.1 で入ったのは `typescript/sync` などの別 API）。
- typescript-eslint 8.76.0 は peer が `typescript >=4.8.4 <6.1.0` で、TypeScript 7 だと読み込み時に「typescript-eslint does not support TS 7.0」で落ちる（2026-12 時点で確認）。`pnpm lint` が全滅するため、`typescript` を 7 に置き換えるのは不可。

## 落とし穴

- `typescript` の別名を素の `typescript@7` に「直す」と ESLint が動かなくなる。typescript-eslint が TypeScript 7 の API に対応したら、全面移行を再検討する。
- `@typescript/typescript6` の最新は 6.0.2 で、中身の `typescript` は 6.0.3 が解決される（`require("typescript").version` で確認）。
- VS Code の「ワークスペースのバージョンを使用」は `node_modules/typescript`（6.0）を指す。7 のエディタ体験が欲しい場合は TypeScript Native Preview 拡張を使う。
- `tsconfig.inject.json` は CI で型チェックしておらず、6.0 でも 7.1 でも同数（75 件）のエラーが出る既存の状態（7 で新たに増えたものはない）。
