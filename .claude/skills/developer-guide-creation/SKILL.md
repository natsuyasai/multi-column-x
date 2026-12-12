---
name: developer-guide-creation
description: "開発者ガイド（docs/developer-guide/ の HTML）が必要になったときに、同等の構成・内容で作成する。普段のコード変更や PR では使わない"
user-invocable: true
argument-hint: "（省略可）作成範囲（all / index / react / rust / android / inject / howto）。省略時は全 6 ページ"
---

# 開発者ガイドの作成 (developer-guide-creation)

**このガイドは 2026-12 に一度作成し、保守コストのため削除した。今は `docs/developer-guide/` は存在しない。** コードの変更に追従し続けるコストが、読まれる価値に見合わなかったため。このスキルは、必要になったときに「同等の構成・内容」のガイドを作り直すための指示書であり、**普段のコード変更・PR・定期作業では起動しない**（追従の運用は、ガイドを作り直して運用を再開すると決めたときだけ始める。「作ったときにやること」参照）。

ガイドの正体: `docs/developer-guide/` は、プロジェクトを知らない人が全体像と各層（React / Rust / Android / inject）を理解し、手作業で機能追加できるようにする、ブラウザで直接開ける（file://）インタラクティブな HTML ドキュメント。6 ページ（index / react / rust / android / inject / howto）+ 共通部品（`assets/common.js` / `common.css`）+ データ（`assets/data/*.js`）で構成し、構成図・処理フローのステップ再生・検索可能な一覧・チェックリスト・全ページ横断検索・テーマ切替を持つ。外部ライブラリは使わない。

## 構成（このスキルのファイル）

| ファイル                           | 内容                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SKILL.md`（これ）                 | 作成の手順・原則・情報源（ソース対応表）・作成後にやること                                                              |
| [pages.md](pages.md)               | 6 ページそれぞれの目的・読者・h2 / h3 見出しアウトラインと各節の内容、データ（flows / catalogs / details）の id 一覧    |
| [reference.md](reference.md)       | 共通部品の仕様（マークアップ・挙動・キーボード・保存先）、データ形式（実例つき）、見出し索引、検査項目、スタイル        |
| git 履歴の `docs/developer-guide/` | 共通部品の実装（`assets/common.js` / `common.css`）と削除前のページ・データの原本。下の「削除前の原本の取り出し」を参照 |
| `templates/data-index.js`          | `assets/data/index.js` の雛形（データ初期化 + 見出し索引ブロックのマーカー）                                            |
| `templates/page-skeleton.html`     | 各ページ HTML の骨格                                                                                                    |
| `scripts/check-guide.mjs`          | 整合性検査（**作成時専用**。ガイドが無い状態では実行しない）                                                            |
| `scripts/build-index.mjs`          | 全ページ横断検索の見出し索引の生成（**作成時専用**。`assets/data/index.js` が無いとエラー終了）                         |

## 作成の手順

作る前に、ユーザーへ作成範囲（全 6 ページか一部か）と、作成後に追従運用を再開するか（下の「作ったときにやること」）を確認する。サブエージェントに委譲する場合は `CLAUDE.md` のモデル選択規則に従う（調査・執筆は sonnet、チェックスクリプトの実行や一覧収集だけなら haiku）。ページ単位で並行してよいが、`assets/common.*` と `assets/data/index.js` を複数が同時に編集しない（基盤は先に 1 人が作り終える）。

1. **調査（執筆前に全体像を固める）**
   - 下の「ソース対応表」の情報源と `pages.md` の節立てを突き合わせ、現在のコードに合わせて節・一覧の件数を確定する（削除時点の件数はあくまで目安）。
   - `.codegraph/` があれば `codegraph explore` を先に使い、grep / 全文読みは最小限にする。
   - 網羅一覧（コマンド・イベント・コンポーネント・フック・サービス・Kotlin ファイル・inject スクリプト）は、定義元（`build.rs`、`ipc_constants.rs`、ディレクトリ列挙）から**全件**を機械的に洗い出す。
2. **骨格と共通部品**
   - `docs/developer-guide/assets/` を作り、共通部品を用意する。削除前の `assets/common.js` / `assets/common.css` を git 履歴から取り出して使う（下の「削除前の原本の取り出し」）か、`reference.md` の仕様から実装し直す。`assets/data/` を作り、`templates/data-index.js` を `assets/data/index.js` としてコピーする。
   - 6 ページの HTML を `templates/page-skeleton.html` から作る（`data-page`、タイトル、読み込む data ファイル名（index ページは `index-page.js`）を変える）。`mcx-synced-commit` は `git rev-parse --short HEAD` の値を全ページ同値で入れる。
   - 1 ページ先に作って、ブラウザで開いてヘッダー・目次・テーマ切替が動くことを確認してから、他のページへ広げる。
3. **各ページ**（`pages.md` のアウトラインに従う。推奨順: index → rust → react → inject → android → howto）
   - 本文は HTML、一覧（catalog）・構成図の詳細（details）・フロー（flows）は `assets/data/<page>.js`。データ形式と部品のマークアップは `reference.md`。
   - 構成図 → details の id、HTML の `data-flow` / `data-catalog` → data の id、`related` の相互参照は、書いたそばから `check-guide.mjs` で確かめる。
   - **index の概要 → 各層ページ → howto** の順に具体化する（howto は各層ページと `CLAUDE.md` の同期ルールに依存するため最後）。
4. **索引生成**: 見出しを追加・変更・削除するたびに（最低でも最後に）`node .claude/skills/developer-guide-creation/scripts/build-index.mjs`。`assets/data/index.js` の索引ブロックは手で編集しない。
5. **検査**: `node .claude/skills/developer-guide-creation/scripts/check-guide.mjs`。エラー 0 件にし、警告（コマンド差分・h3 の索引漏れ）も 0 件にする。検査項目は `reference.md` の「検査」節。`--json` で機械可読な出力。
6. **ブラウザ確認**: 全 6 ページを `file://` で開き、赤い「執筆ミス」表示とコンソールエラーが無いこと、構成図ノードのクリック → 詳細パネル、フローの再生・コマ送り・← →、一覧の検索・チップ・行展開、チェックリストの保存、全体検索（他ページの見出しへ遷移）、テーマ切替、狭い幅（900px 未満）の目次・詳細パネルを確認する。
7. **整形**: `pnpm exec prettier --write docs/developer-guide`、続けて `pnpm exec prettier --check .`（build-index の出力は整形前なので、索引再生成のあとに毎回かける）。
8. **コミット**: `docs: 開発者ガイドを作成` のように。`CLAUDE.md` のコミット末尾のトレーラー規約に従う。

## 書き方の原則

- **外部設計と詳細設計を書き、コードをなぞる逐行説明はしない**。外部設計 = 責務・境界・IF（コマンド・イベント・ブリッジ・設定キー）。詳細設計 = 役割・状態・設計判断・落とし穴。実在を確認したパス・名前だけ書く。
- 詳細が `docs/development/*.md` にあるものは要約してリンクする（ガイドは入口、判断の経緯や落とし穴の詳細は開発ノートが一次資料）。ガイドに詳細を重複して書かない。
- 初学者を想定する。各層ページの先頭に「前提知識」節を置き、用語は初出で `<span class="term" data-term="…">` を付ける。
- desktop / mobile で実装が異なる箇所は両方を書き分ける（`tabs` 部品）。
- **`要確認` バッジの運用**: コードで確かめられなかった事項は、書かないか `<span class="badge warn">要確認</span>` を付けて残す（推測で書かない）。作成の最後に `grep -rn "要確認" docs/developer-guide` で残りを洗い、コードで確かめられたものは外す。外せないものは作成報告に列挙してユーザーに渡す。
- 日本語で書く。ファイルパスは `<code class="path">`（実在するもののみ。検査される）。

## ソース対応表（どのコード・資料を調べて書くか）

| ページ  | 調べる元（コード・資料）                                                                                                                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| index   | `README.md` `CLAUDE.md` `package.json` `src-tauri/src/lib.rs` `src-tauri/capabilities/` `docs/development/`（特に `project-structure.md` `tauri-commands.md` `architecture-overview.md`）                                                                                               |
| react   | `src/`（`src/locales/` の文言は対象外）、`docs/development/` の `column-layout-notes.md` `ui-scale-notes.md` `i18n-notes.md` `settings-file-crash-safety-notes.md` `backup-restore-notes.md` `api-rate-limit-operations-notes.md` `release-theme-reauth-notes.md` など                  |
| rust    | `src-tauri/src/`（`src-tauri/src/inject/` を除く）`src-tauri/build.rs` `src-tauri/capabilities/` `src-tauri/Cargo.toml`、`tauri-commands.md` `linux-webview-notes.md` `linux-column-spec.md` `browser-extensions-notes.md` `external-link-new-window-notes.md` `media-preview-notes.md` |
| android | `src-tauri/gen/android/app/src/` `src-tauri/gen/android/app/proguard-rules.pro` `src-tauri/gen/android/app/build.gradle.kts` `src-tauri/src/android_bridge.rs`、`android-notes.md`                                                                                                      |
| inject  | `src-tauri/src/inject/`（`_src/` と `mod.rs`）`src-tauri/src/ipc_constants.rs` `src-tauri/capabilities/column-webview.json` `vite.inject.config.ts`、`inject-ipc-shortcuts-notes.md`                                                                                                    |
| howto   | `CLAUDE.md`（「アーキテクチャ上の重要な制約」各節の同期ルール）`.claude/skills/` `src-tauri/build.rs` `src-tauri/capabilities/` `contracts/`、および各層ページの手順                                                                                                                    |

## 作ったときにやること（追従運用を再開する場合だけ）

ガイドを作り直しても、追従の仕組みが無ければまたすぐ古くなる。運用を再開すると決めたときだけ、次を足す（足さない場合はガイドが古くなる前提で、作成日と同期コミットを冒頭に明記して運用する）。

1. **`CLAUDE.md` の「プロジェクト概要」に追従ルールを書く**（削除前の記述の趣旨）: 「初めての人向けの全体像・各層の設計・機能追加レシピは `docs/developer-guide/index.html`（ブラウザで直接開くインタラクティブな HTML）にまとめている。コマンド・イベント・設定・ブリッジ・モジュール構成などを変えたら、ガイドを追従させること（`check-guide.mjs` がずれを検出する）」。追従のやり方（このスキルの検査スクリプト、`mcx-synced-commit` の更新）を同じ場所から辿れるようにする。
2. **追従手順を残す**: 追従用のスキル（例: `developer-guide-maintenance`。同期基準 `mcx-synced-commit` からの `git diff --stat` で影響ページを特定 → 検査 → 更新 → 同期基準を HEAD に更新 → 検査・prettier → コミット `docs: 開発者ガイドを <短縮ハッシュ> に追従`）を、上の「ソース対応表」を使って書く。起動条件は定期（リリースごと）と「ソース対応表の範囲を変える PR の完了前」。
3. **`docs/release/pre-release-checklist.md` に検査項目を足す**: 「`node .claude/skills/developer-guide-creation/scripts/check-guide.mjs`（追従スキルに移したら新しいパス）がエラー 0・警告 0 で通る」「ガイドの各ページが file:// で開いて、赤い執筆ミス表示が無い」。結果・実施日は書かない（チェックリストの規約）。
4. **`docs/development/README.md`** の冒頭に、初学者向けにガイドへ誘導する一文を置く（`docs/developer-guide/index.html` へのリンク。リンク先の存在は `pnpm docs:build` では見ないので手で確認）。`README.md` の開発者向けの導線にも入れる。
5. **スクリプトの置き場**: 運用を再開するなら `scripts/` のコメントの「作成時専用」注記を外す（またはスクリプトを追従用スキルへ移す）。

## 注意

- 外部 CDN・Web フォント・ES module・`fetch()` は使わない（file:// で開くため）。データは `assets/data/*.js` のクラシックスクリプトで渡す。
- `assets/common.*` を変更したら全ページの表示を確認する（全ページが依存する）。
- スクリプトのパスは `.claude/skills/developer-guide-creation/scripts/` に固定（`ROOT` はスクリプトの 4 階層上）。移動する場合は `ROOT` の算出も直す。

## 削除前の原本の取り出し

ガイド本体（6 ページの HTML・`assets/common.js`・`assets/common.css`・`assets/data/*.js`）は git 履歴に残っている。削除したコミットの親から取り出せる（リポジトリルートで実行）。

```bash
DEL=$(git log --diff-filter=D -1 --format=%H -- docs/developer-guide/index.html)
git show "$DEL^:docs/developer-guide/assets/common.js" > docs/developer-guide/assets/common.js
git show "$DEL^:docs/developer-guide/assets/common.css" > docs/developer-guide/assets/common.css
# 一式を戻して出発点にする場合
git checkout "$DEL^" -- docs/developer-guide
```

一式を戻した場合も、本文・データは削除時点のコードに基づくので、作り直す時点のコードと資料に合わせて書き直すこと（`check-guide.mjs` でずれを洗い出す）。
