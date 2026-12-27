---
description: "品質チェック（format, prettier --check, typecheck, lint, lint:unused, test, story, property, build, docs:build）をまとめて実行する"
user-invocable: true
argument-hint: "（省略可）絞り込みたいチェック対象。省略時は下記手順を上から順にすべて実行する"
---

# 品質チェック (check-creation)

アプリ開発フローのフェーズ5（完了処理）。`$ARGUMENTS` で絞り込みがあればその項目だけ、無ければすべて実行する。エラーと、今回の変更で増えた警告は修正し、修正後に再実行してグリーンを確認する。

## 常に実行

```bash
pnpm format                      # TS / Rust / Kotlin。TS だけなら format:ts
pnpm exec prettier --check .     # CI と同じ。docs・md だけの変更でも必ず実行する
pnpm typecheck                   # src/ と inject（tsconfig.inject.json。テストも含む）
pnpm lint
pnpm lint:unused
pnpm build:inject                # pnpm test と Rust のビルドが成果物を読むため先に実行する
pnpm test                        # プロパティテストを含む
pnpm build
```

- PostToolUse フックが整形するのは Edit / Write したファイルだけ。`git mv` などの変更は漏れるので `prettier --check .` を省かない（整形漏れで CI が落ちた実績あり）

## 変更した領域に応じて実行

| 変更                     | コマンド                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| コンポーネント・Story    | `pnpm test:story`                                                                                                                                                    |
| `docs/guide/`            | `pnpm docs:build`                                                                                                                                                    |
| `src-tauri/`（Rust）     | `pnpm lint:rust` と `cargo test --manifest-path src-tauri/Cargo.toml`（どちらも `build:inject` の後）。必要なら `pnpm tauri:build`                                   |
| `src-tauri/gen/android/` | `cd src-tauri/gen/android && ./gradlew.bat ktlintCheck :app:testUniversalDebugUnitTest`。`MainActivity` の変更はリリースビルド（`pnpm tauri:android:build`）でも確認 |

- CI は Ubuntu と Windows で clippy / cargo test、Android ターゲット（`aarch64-linux-android`）でテストも含めた clippy を実行する（警告で失敗する。テストの実行は対象外）。`#[cfg(target_os = "macos")]` を変えたら、ローカルの clippy / cargo test が唯一の検証になる
- Linux 限定のコードを Windows で確認するときは `linux-wsl-test` スキル
