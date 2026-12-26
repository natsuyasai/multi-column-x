# CLAUDE.md

## プロジェクト概要

Multi Column X — TweetDeck スタイルの Twitter/X クライアント（Tauri v2 製）。React 19 + TypeScript フロントエンドと Rust バックエンドで構成し、デスクトップ（Windows/Linux。macOS は配布対象外で、コードに条件分岐が残るのみ）と Android に対応する。

- 概要は `README.md`、コードだけでは判断できない設計判断・落とし穴は `docs/development/`（索引は `docs/development/README.md`）を参照。コードから分かることはコードを正とし、docs には書かない
- **着手前（計画時）に索引から変更領域のノートを選んで読む。** 領域ごとの必須ルールは `.claude/rules/*.md` にあり、対象ファイルを Read / Edit / Write したときに読み込まれる。CodeGraph やシェル経由で見ただけでは読み込まれないことがあるため、計画時は該当するルールも直接読む
- コード調査は CodeGraph を先に使う

## 実装ガイドライン

- 必ず日本語で回答する。テストケース名も日本語にする
- **Rust のテスト関数名に ASCII 大文字を含めない**（例: `ngWordsは…` は NG → `ngwordsは…`）。`non_snake_case` 警告が `cargo clippy -- -D warnings` でエラーになる。日本語部分は対象外
- 設計は Robert C. Martin、TDD は t-wada、リファクタリングは Martin Fowler の進め方に従う（確定した Gherkin 仕様から導出するテストの例外は `subagent-tdd-implementation` スキル）
- 新規コードで警告を増やさない。`eslint-disable` は理由を必ず書く
- 繰り返し使う手順は `.claude/skills/` にスキルとして保存する
- 同じミスの指摘が2回出たら、一般化した再発防止ルールを書く。全体に効くものは CLAUDE.md、領域固有のものは `.claude/rules/` か `docs/development/`、手順は該当スキルに書き、ユーザーに伝える

## サブエージェント運用（実装委譲の基本ルール）

- 実装作業（フェーズ3）は必ずサブエージェントに委譲し、メインエージェントは統括（レビュー・進行管理・コミット・品質チェック実行・ドキュメント整備）に徹する。メインが自分で実装を書かない
- **使用モデル**（ユーザーがモデルを明示指定した場合はその指定を優先する）
  - メインエージェント: ユーザーの設定のまま。こちらから変更しない
  - サブエージェント: 調査・設計・実装・レビューなど知力が必要な作業は `sonnet`、コマンド実行や単なるファイル走査など判断を要しない作業は `haiku`。迷ったら `sonnet`
  - 例外: ギャップ分析（フェーズ1.3）と仕様の自律検証（フェーズ1.7）は、メインが規模と難度で都度モデルを選ぶ
- `Agent` 委譲の前に「メイン=<モデル名> / サブエージェント=<モデル名>」を必ずテキスト出力する
- Sonnet では対応が難しい作業が出た場合は、**ユーザーの承認を得てから**メインが対応する
- **コミット末尾のトレーラー（`Co-Authored-By` / `Claude-Session`）は、メインが委譲プロンプトに明記し、サブエージェントはそれをそのまま使う。** サブエージェント側のセッションリマインダーの表記と異なっていても上書きせず、`--amend` での書き換えもしない
- サブエージェントは、プランに記載の無い判断で迷っても作業を止めずに進め、報告に「要確認」として記載する。メインは次の委譲からプランに反映する

## 作業手順

- **機能追加・挙動変更は `feature-development-flow`、バグ修正は `bug-fix-flow` スキルに従う。** セッション最初に承認モード（承認あり / 自律検証）を確認する。仕様（EARS・不具合メモ・Gherkin）、テストの作り方、手動テスト、PR の手順は各スキルが定める。挙動不変のリファクタ・docs・CI 設定のみの変更は仕様の作成対象外
- 仕様ファイル（`docs/specs/` の `.ears.md` / `.bug.md` / `.feature`）はコミットせず、テストコード・コメント・コミットからも参照しない
- ブランチ: 最新の develop から作業ブランチを作成 → push → develop に対する PR。新規ブランチを作るかは着手前にユーザーへ確認する（自律検証モードでは、最初に確認した方針に従い再確認しない）
- 1度には1つのことだけを行い、作業毎にコミットする。必ずテストを作成する
- 要求が曖昧・不完全なら、明確になるまで `AskUserQuestion` で質問する。明確になったら最終的な内容を提示し、**明示的な承認を得てから**着手する（自律検証モードでは、仕様の承認をサブエージェントの検証に置き換える）
- 完了時は `check-creation` スキルの品質チェックをオールグリーンにする
- リリース前に毎回確認すべき観点は `docs/release/pre-release-checklist.md` に項目として追加・修正・削除する（結果・実施日・実施回数は書かない）。試験は `pre-release-test` スキルで行い、結果はリリース PR（develop → main）の本文に記載する

## アーキテクチャ上の重要な制約

領域をまたぐもの、または漏れても検査で見つからないものだけを書く。領域別のルールは `.claude/rules/` を参照。

- **desktop / mobile の条件コンパイル**: Rust は `#[cfg(desktop)]` / `#[cfg(mobile)]` で分岐し、同一コマンド名でも実装が異なることがある。変更時は両方を確認する
- **serde のフィールド命名**: Tauri v2 は JS→Rust のケース変換を行わない。JS 側 camelCase のフィールドには `#[serde(rename = "...")]` が必要
- **Tauri コマンドの追加・削除（ACL）**: `src-tauri/build.rs` の `AppManifest`、capability（`src-tauri/capabilities/default.json` / `column-webview.json`）、`lib.rs` の `generate_handler!` を同時に更新する（漏れは `acl_contract.rs` が検出する）。`column-webview.json` は inject が実際に使うコマンドだけを許可する。メインウィンドウ専用コマンドは `require_main_caller`（`src-tauri/src/commands/mod.rs`）で呼び出し元を検証する
- **設定の既定値**: Rust の `impl Default` が唯一の定義。Rust / TS / `contracts/default-settings.json` の3箇所を同時に更新する
- **WebView と z-index**: カラムの子 WebView は OS ネイティブウィンドウのため、親の CSS `z-index` が効かない
- **WebView builder**: カラム / ポップアップ / コンポーズは `src-tauri/src/commands/webview/builder.rs` のヘルパー経由で生成する。契約テストは決まったファイルしか見ないため、別のファイルで builder を新設するときは `.claude/rules/webview.md` の必須設定を自分で確認する
- **常駐ウィンドウ**: `prevent_close()` を使うウィンドウに `close()` は効かない。新設したらメインウィンドウの `CloseRequested`（`lib.rs`）に明示 `destroy()` を追加する
- **アプリの再起動**: Rust コマンド `relaunch_app` を使う。`@tauri-apps/plugin-process` の `relaunch()` は使わない（AppImage で旧マウントの環境変数・fd を引き継ぐため）
- **`MainActivity.kt`**: メソッドを追加・変更したら `proguard-rules.pro` も同時に更新する（漏れるとリリースビルドでだけ壊れる。契約テストは既存の keep 対象しか照合しない）
- **グリッドレイアウト**: カラムは `gridRow` / `gridCol` でマトリクス配置する（`src/lib/gridLayout.ts`）
- **エラーと文言**: 画面の文言は辞書（`src/locales/{ja,en}/`）を経由する。Rust は文章を返さず `AppError`（種別コード＋詳細）を返し、開発者向けログは固定の英語にする

## フロントエンドの品質ツール（ESLint / Storybook / プロパティテスト）

- 規約は `eslint.config.js`・`knip.json`・`src-tauri/Cargo.toml` の `[lints.clippy]`・`src-tauri/clippy.toml` を正とする。**閾値は現状を上限とするラチェットなので緩めない**
- import は `@/`（→ `src/`）を使い、順序は `pnpm lint:fix` で整列する
- inject のエントリを追加したら `knip.json` と `vite.inject.config.ts` を同期する
- テスト・Story は対象と**同じディレクトリ**に置く（`<name>.test.ts(x)` / `<name>.property.test.ts` / `<Name>.stories.tsx`）。バレル（`index.ts`）は作らない

## コマンドの注意点

コマンドは `package.json` の `scripts` を参照。名前から分からない点だけを書く。

- `cargo test` / `pnpm lint:rust` / inject の成果物を読む `pnpm test` は、先に `pnpm build:inject` が必要（成果物の `.js` は gitignore 済み）
- Rust テスト: `cargo test --manifest-path src-tauri/Cargo.toml`
- Android 単体テスト: `cd src-tauri/gen/android && ./gradlew.bat :app:testUniversalDebugUnitTest`（`testDebugUnitTest` では app のテストが実行されない）。新しい worktree での準備は `android-dev-setup` スキル
- `pnpm docs:build` はユーザーガイドのリンク切れ検出を兼ねる
- CI の Rust ジョブは Ubuntu のみ。Windows / macOS 限定コードはローカルでの確認が唯一の検証になる
