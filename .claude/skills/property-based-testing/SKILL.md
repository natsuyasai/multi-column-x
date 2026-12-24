---
description: "アプリ開発フローのフェーズ4。実装完了後、仕様が明確かつ対応コードから実装可能ならプロパティベーステストを作成する（TS=fast-check / Rust=proptest / Kotlin=kotest-property）"
user-invocable: true
argument-hint: "プロパティテストの対象"
---

# プロパティベーステスト（フェーズ4）

満たすべき性質（往復で元に戻る、冪等、不変条件など）を言語化でき、かつコードで検証できる純粋関数がある場合だけ作成する。無ければ、その判断を明示してフェーズ5（`check-creation`）へ進む。実装をなぞるだけのテストは作らない。

| 言語       | ライブラリ                  | 配置・命名                                                                                       | 実行                                                     | 実装例                                                            |
| ---------- | --------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------- |
| TypeScript | `fast-check`                | 対象と同じディレクトリの `<name>.property.test.ts`（`test:property` がこの名前だけを対象にする） | `pnpm test:property`                                     | `src/lib/gridLayout.property.test.ts`                             |
| Rust       | `proptest`                  | 対象モジュールの `#[cfg(test)]` 内の `mod properties`                                            | `cargo test --manifest-path src-tauri/Cargo.toml`        | `src-tauri/src/commands/webview/column.rs` の `tests::properties` |
| Kotlin     | `kotest-property`（JUnit4） | `src-tauri/gen/android/app/src/test/java/…/<Name>PropertyTest.kt`                                | `:app:testUniversalDebugUnitTest`（`android-dev-setup`） | `UrlUtilsPropertyTest.kt`                                         |

- Kotlin は kotest のランナーを使わず、JUnit4 の `@Test` から `runBlocking { forAll(...) }` を呼ぶ。app の jvmTarget は 17
- 反例が出たら、仕様と実装のどちらが正しいかを先に判断する
