# CLAUDE.md

## プロジェクト概要

Multi Column X — TweetDeck スタイルの Twitter/X クライアント（Tauri v2 製）。  
React 19 + TypeScript フロントエンドと Rust バックエンドで構成。  
デスクトップ（Windows/Mac/Linux）と Android に対応。

詳細は `README.md`（概要）と `docs/development/`（コードだけでは判断できない設計判断・責務・ルール・落とし穴のノート。索引は `docs/development/README.md`）を参照。ファイル構成・コマンド一覧などコードから分かることはコードを正とし、docs には書かない。

このプロジェクトではCodeGraphを利用しています。

コード調査では、grep / glob / Read を多用する前に、まずCodeGraphで以下を確認してください。

- 対象シンボルの定義
- 呼び出し元
- 呼び出し先
- 影響範囲
- 関連テスト

その後、必要最小限のファイルだけを読んでください。

## 実装ガイドライン

- 必ず日本語で回答してください。
- テストケース名は日本語で作成してください。
  - **Rust のテスト関数名には ASCII 大文字を含めないこと**（例: `ngWordsは…` は NG → `ngwordsは…`）。テスト関数名に大文字が入ると `non_snake_case` 警告が発生し、`cargo clippy -- -D warnings`（CI / `pnpm lint:rust`）がビルドエラーになる。日本語（非 ASCII）部分は snake_case 判定の対象外なのでそのまま使ってよい。英単語を含める場合はすべて小文字にする。
- Robert C. Martinが提唱する原則に従ってコードを作成してください。
- TDDおよびテスト駆動開発で実装する際は、すべてt-wadaの推奨する進め方に従ってください（確定したGherkin仕様から導出するテストの例外は「作業手順」のGherkin項を参照）。
- リファクタリングはMartin Fowlerが推奨する進め方に従ってください。
- セキュリティルールに従うこと。
- エラーや警告が発生する場合は、必ず修正してください。
- SKILLとして定義が必要なものが出てきた場合は、`.claude/skills/` フォルダに専用のskillとして保存してください

## サブエージェント運用（実装委譲の基本ルール）

- 実装作業（フェーズ3）は必ずサブエージェントに委譲し、メインエージェントは統括（レビュー・進行管理・コミット・品質チェック実行・ドキュメント整備）に徹する。メインが自分で実装を書かない
- **使用モデルの決め方（ユーザーが明示的にモデルを変更しない限りこの規則に従う）**
  - メインエージェント: ユーザーの設定（`/model` 等）のまま。こちらから変更しない
  - サブエージェント: 作業の性質で `model` を選ぶ
    - 調査・設計・実装・レビューなど知力が必要な作業 → `sonnet`
    - コマンドの実行（フォーマッター・テスト・ビルドの実行と結果の要約など）や単なるファイル走査・一覧収集など機械的な作業 → `haiku`
    - 迷ったら `sonnet`（haiku は判断を要しない作業に限る）
    - 例外: ギャップ分析（フェーズ1.3）と仕様の自律検証（フェーズ1.7）のサブエージェントは、メインが規模と難度で都度モデルを選ぶ
  - ユーザーがモデルを明示指定した場合はその指定を優先する
- `Agent` 委譲の前に「メイン=<モデル名> / サブエージェント=<モデル名>」を必ずテキスト出力する
- Sonnet では対応が難しい作業が出た場合は、**ユーザーの承認を得てから**メインが対応する
- 実装指示書（フェーズ2の `plan.md`）はエージェント向けで、人の可読性は考慮せず、人のレビューも求めない。Sonnet が単独で実行できる詳細度で書く（自己完結・現状コードの引用・変更後のコード断片・正確なファイルパス・落とし穴チェックリスト）
- **コミット末尾のトレーラー（`Co-Authored-By` / `Claude-Session`）は、委譲元（メイン）がプランや委譲プロンプトで指定したものをそのまま使う。** サブエージェント側のセッションリマインダーの表記（例: `Claude Sonnet 5`）が異なっていても上書きせず、`--amend` での書き換えもしない。メインは委譲プロンプトにトレーラーを明記する（未記載だとサブエージェントごとに判断がばらけ、同一 PR 内でも表記が混在する）
- サブエージェントは、プランに記載の無い判断（トレーラーの表記など）で迷っても作業を止めずに進め、報告に「要確認」として記載する。メインは報告を受けたら、次の委譲からプランに反映する

## 作業手順

- ブランチ運用の基本フロー: developを最新化 → developから作業ブランチを作成 → 作業完了後にpush → developに対するPRを作成
  - 新規ブランチを作成するべきかは、着手前にまずユーザーへ確認すること（開発フローの自律検証モードでは、セッション最初に確認したブランチ戦略と PR 作成の要否に従い、再確認しない）
- **開発フローは、機能追加・挙動変更などは `.claude/skills/feature-development-flow`、バグ修正は `.claude/skills/bug-fix-flow` に従う**。機能追加・挙動変更・バグ修正では、セッション最初に承認モード（承認あり / 自律検証）を確認する。人が目を通すのは最低限 EARS 要求仕様（バグ修正は不具合メモ）と Gherkin 仕様のみ
- 必ず1度には1つのことだけを行うこと
- 作業毎にコミットすること
- 必ずテストを作成すること
- **機能追加・挙動変更では、EARS要求仕様とGherkin仕様を定義する**（`docs/specs/<機能名>.ears.md` と `.feature`、日本語。バグ修正は不具合メモ `docs/specs/<名前>.bug.md` と再現シナリオの `.feature`。承認モードに従いユーザー承認または自律検証で確定。挙動不変のリファクタ・docs・CI設定のみの変更は対象外）。EARS 作成後はサブエージェントでギャップ分析する。詳細は `.claude/skills/ears-requirements` / `gherkin-spec` / `bug-fix-flow`
  - 確定したシナリオごとに単体テスト（`@unit`）・結合テスト（`@integration`）を必ず作る。テスト名はシナリオ名に対応させるが、**テストコード・コメント・コミットに `.feature` への参照は書かない**。`.ears.md` / `.bug.md` / `.feature` 自体もコミットしない
  - **Gherkin由来のテストは、TDD（Red先行）に従わず実装後に作成してよい**（確定したシナリオが期待結果の正になるため）。その場合もコミット前のミューテーション確認（主要な分岐を一時的に壊して Red になるか）は必須。どちらで進めるかはフェーズ2の実装指示書に明記する。バグ修正の再現テストは必ず先に書いて Red を確認する。Gherkin対象外の変更やシナリオに無い追加テスト（プロパティテスト等）は従来どおりTDD。詳細は `tdd` スキル「進め方の選択」
  - 手動テストは対応内容とその影響範囲だけに絞る。自動化できないシナリオ（`@manual`）は手動テスト項目として `integration-test.md` に必ず出力する（`integration-test-viewpoints`、フェーズ6は必須）
  - `integration-test.md` の項目のうちエージェントが安全に実施できるものは `.claude/skills/autonomous-manual-test` に従って実施し、結果を記録する（X への外部影響操作・OS 設定変更は禁止、データ・端末設定は退避して復元）
- リリース前に毎回確認すべき観点は `docs/release/pre-release-checklist.md` に項目として追加・削除・修正する（結果・実施日・実施回数は書かない）。リリース時は `.claude/skills/pre-release-test` でチェックリストの項目を試験し、項目と結果をリリースPR（develop → main）の本文に記載する
- 対応完了時にはフォーマッターとテストを実行してオールグリーンとなること
- 設計内容や実装内容に関して不明慮な点があれば必ず確認すること
  - ユーザーの依頼内容が曖昧・不完全な場合、そのまま着手せず、明確になるまで質問を繰り返して掘り下げる
  - 明確になったら、最終的な内容（仕様・方針・対応範囲など）をユーザーに提示し、**明示的な承認を得てから**実装・処理を続行する（開発フローの自律検証モードでは、仕様の承認をサブエージェントの検証に置き換える。要求の不明点は引き続き質問する）
  - 確認・質問は `AskUserQuestion` ツールを使う（選択肢の提示と「その他（自由記載）」の用意はツールが自動的に行うため、手動で連番・選択肢を組み立てる必要はない）

## アーキテクチャ上の重要な制約

### desktop / mobile の条件コンパイル

Rust コードは `#[cfg(desktop)]` / `#[cfg(mobile)]` で分岐する。同一コマンド名でも実装が異なる場合があるため、変更時は両方の実装を確認すること。

### inject スクリプトのビルド

`src-tauri/src/inject/_src/**` を変更する場合の詳細（ビルドフロー・実 DOM 検証ルール）は `docs/development/inject-ipc-shortcuts-notes.md` を参照。

### カラム WebView と z-index

Tauri v2 の子 WebView は OS ネイティブウィンドウのため、CSS `z-index` が機能しない。`src/App.tsx` を変更する場合の詳細は `docs/development/column-layout-notes.md` を参照。

### UI の寸法は rem で書く（アプリUI表示サイズ）

アプリ UI の倍率は `<html>` の font-size で変えるため、UI の寸法は `rem` で書く（`px` 禁止。1px 以下のヘアラインと media query を除く）。ネイティブ bounds に使う高さ定数は `src/lib/gridLayout.ts` の rem 定数 + `remToPx` を使い、SCSS の同値と一致させる（`gridLayout.contract.test.ts` が検証する）。詳細は `docs/development/ui-scale-notes.md` を参照。
パネル型ダイアログを新設するときは `src/styles/_dialog-fullscreen.scss` のミキシンで Android 全画面化すること（詳細は `docs/development/ui-scale-notes.md`）。モーダルダイアログは素の `div` + `role="dialog"` ではなく `src/components/ModalDialog/ModalDialog.tsx`（ネイティブ `<dialog>`）で作り、`.overlay` に `_dialog-modal.scss` のミキシン `modal-overlay` を `@include` すること（詳細は `docs/development/ui-design-principles-notes.md` §7）。

### UI のデザイン原則

UI（React / SCSS）を新規作成・変更するときは `.claude/skills/ui-design-principles` と `docs/development/ui-design-principles-notes.md` に従う。要点: 余白は 0.25rem の倍数・最小文字 12px・hover / active / focus-visible / disabled の定義・操作要素の 44px は Android のみ（固定バー高さは変えない）。契約テスト `src/lib/uiDesign.contract.test.ts` が検査する。

### serde のフィールド命名

Tauri v2 は JS→Rust のケース変換を行わない。JS 側 camelCase フィールドには `#[serde(rename = "...")]` が必要。

### グリッドレイアウト

カラムは `gridRow` / `gridCol` でマトリクス配置する。`src/lib/gridLayout.ts` / `src/services/columnWebview.ts` を変更する場合の詳細は `docs/development/column-layout-notes.md` を参照。

### Linux カラム WebView のクリッピング・WebProcess クラッシュ対策（デグレ注意）

Linux ではカラムが独立 `WebviewWindow`（親クリップが効かない）ため、横スクロール時のはみ出し表示を `linux_column_layout`（`src-tauri/src/commands/webview/column.rs`）で制御する。正式仕様は **`docs/development/linux-column-spec.md`** に明記。実装ファイル・落とし穴・テスト方針の詳細は `docs/development/linux-webview-notes.md` を参照。**過去にインライン実装・テスト無しで複数回デグレードしている領域のため、変更する場合は必ず参照ノートのテスト方針に従うこと。**

### アプリの再起動

アプリの再起動は Rust コマンド `relaunch_app` 経由で行う。`@tauri-apps/plugin-process` の `relaunch()` は使わない（plugin は削除済み。AppImage では旧マウントの環境変数・fd を新プロセスが引き継ぐため）。詳細は `docs/development/linux-webview-notes.md`「AppImage の再起動」を参照。

### Tauri ウィンドウの close() と destroy()（常駐ウィンドウの破棄）

`WebviewWindow::close()` は `prevent_close()` + `hide()` で閉じる操作を握っている常駐ウィンドウ（例: 常駐コンポーズ `compose-`）には効かない。`src-tauri/src/lib.rs` を変更する場合の詳細は `docs/development/compose-popup-topbar-notes.md` を参照。`prevent_close` を使う常駐ウィンドウを新設したら、メインウィンドウの `CloseRequested`（`lib.rs`）に明示 `destroy()` を必ず追加すること。

### 外部リンクの新規ウィンドウ処理（`on_new_window`）

デスクトップでは新規ウィンドウ要求を `on_new_window`（`src-tauri/src/commands/webview/external_link.rs`）で受け、http/https/mailto/tel だけ既定ブラウザで開いて常に Deny する（opener の自動クリックスクリプトはデスクトップでは無効）。**カラム / ポップアップ / コンポーズの WebView builder は `src-tauri/src/commands/webview/builder.rs` のヘルパー（`account_webview_window` / `account_child_webview`）経由で生成し、`Builder::new` を直接書かないこと**（ヘルパーが `.on_new_window(external_link::new_window_handler(app.clone()))`・`.disable_drag_drop_handler()`・`data_directory`・Windows の拡張機能フラグをまとめて付ける。例外は Linux のカラム独立ウィンドウだけ。契約テストが検査する）。それ以外のファイルで builder を新設するなら `.on_new_window(external_link::new_window_handler(app.clone()))` を必ず付けること。理由・実機 CDP 検証手順は `docs/development/external-link-new-window-notes.md` を参照。**WebView builder を新設・変更したら `.disable_drag_drop_handler()` も付けること**（Windows で Tauri 既定のファイルドロップ処理が X ページの HTML5 DnD を横取りするため。契約テストが検査する）。

### Tauri コマンドの追加・削除（ACL）

アプリ独自コマンドは ACL で制御している。コマンドを追加・削除したら、**`src-tauri/build.rs` の `AppManifest` と capability（`src-tauri/capabilities/default.json` / `column-webview.json`）を必ず同時に更新すること**。漏れると実行時に ACL 拒否される（`src-tauri/src/acl_contract.rs` の契約テストが `cargo test` で検出する）。`column-webview.json` の許可集合は inject が実際に使うコマンド集合と厳密一致で検証される。メインウィンドウ専用コマンドは `require_main_caller`（`src-tauri/src/commands/mod.rs`）で呼び出し元を検証する。

### アカウントログイン検出（desktop vs mobile）

- **desktop**: tokio タスクが URL を 500ms ポーリング → `account-login-complete` イベントを emit
- **mobile**: `open_add_account_window` が tokio でセンチネルファイルをポーリングしてブロック。AddAccount.kt が `add_account_login_complete` ファイルを書き込んで通知する。

### Android の単体テスト実行・ProGuard keep ルールの同期

`src-tauri/gen/android/**` を変更する場合の詳細（`MainActivity.kt` とのシグネチャ同期ルール）は `docs/development/android-notes.md` を参照。単体テストの実行・新しい worktree での準備・CARGO_HOME の移行は `.claude/skills/android-dev-setup` に従う。**`MainActivity.kt` のメソッドシグネチャを変更したら、必ず `proguard-rules.pro` も同時に更新すること**（リリースビルドでしか症状が出ないため注意）。

### Android の生成コード（`generated/*.kt`）

`src-tauri/gen/android/app/src/main/java/**/generated/*.kt` は wry / Tauri の生成物なので直接編集しない。差し込みが必要なときは wry の class extension（`.cargo/config.toml` の `WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION`）で拡張し、変えたら再生成した生成物も一緒にコミットする（CI は cargo を通さない。契約テストが一致を検査する）。詳細は `docs/development/android-notes.md`「メイン UI の描画プロセスの異常終了」を参照。

### Android のメディアのポップアップ（複数カラム表示時のみ）

複数カラム表示フラグ（`__mcxMultiColumnActive`）の保持者は Kotlin の `MediaPopupFlagSync` だけ。**init script への埋め込みや `columnBuildSignature` への列数追加はしないこと**（リロードで作成時の値が復活する／回転で全カラムが再構築される）。ポップアップ要求は `__mcxMediaPopupBridge` → JNI → `open_media_popup_from_android` で、送信元は JS に申告させず Rust で URL を再検証する。詳細は `docs/development/android-notes.md`「メディアのポップアップ（複数カラム表示時）」を参照。

### 設定画面（アプリ設定・カラム設定）のカテゴリ・タブ

`AppSettingsPanel`（サイドナビ / Android は一覧→詳細）と `SettingsPanel`（カラム設定のタブ）のカテゴリ・タブを変更する場合は `docs/development/settings-panel-navigation-notes.md` を参照。カテゴリ定義は `settingsCategories.ts` が唯一の場所で、**アプリ設定の下書き（`SettingsDraft`）に項目を足したら `DRAFT_KEY_CATEGORY` に割当が必要**（`Record` なので型で強制される）。Android の端末の戻る操作を画面側で処理するときは `useAndroidBackHandler` で登録する（`MainActivity` は触らない）。

### API レート制限モニター

X内部APIのレート制限ヘッダをツールバーのポップオーバーに表示する機能。`src/constants/apiRateLimitLabels.ts` / `src/components/ApiRateLimitIndicator/` / `src/lib/apiRateLimit.ts` を変更する場合の詳細（bucketKeyの対応表・severity判定ロジック）は `docs/development/api-rate-limit-operations-notes.md` を参照。

### 自動更新の頻度抑制（スケジューラ）

自動更新は `src/services/autoReloadScheduler.ts`（判定は `src/lib/autoReloadScheduler.ts` の純関数）が全カラムを 1 か所で管理する。変更する場合は `docs/development/auto-reload-throttle-notes.md` を参照。要点: 数値は `src/lib/autoReloadScheduler.ts` の定数 1 か所。**手動更新の入口は `reloadColumnOrRecreate`（`src/services/columnReload.ts`）を必ず通す**（待ち時間の振り直しがここにある）。毎秒変わる表示用の状態は `useAutoReloadStore` に置き、`useAppStore` には置かない。自動停止の入力は inject の `report_timeline_response`（レート制限モニターの設定とは独立）。カラムを一斉に作成・読み込み直す処理は 1 秒間隔の直列で行う。

### リリースCI・テーマ切替・再認証

`src/lib/theme.ts` / `src/hooks/useTheme.ts`（テーマ切替）、`src/lib/reauthIdentity.ts` / `src-tauri/src/commands/account.rs`（既存アカウントの再認証・Cookie上書き）、`src/services/updater.ts` / `src/hooks/useAppUpdater.ts` / `src-tauri/src/commands/update.rs`（自動更新・進捗表示）を変更する場合の詳細（設計判断・未確定事項・落とし穴）は `docs/development/release-theme-reauth-notes.md` を参照。リリースを作らずに更新を試験する仕組み（`VITE_UPDATER_MOCK` の UI モック、`scripts/updater-test/` のローカル配信、cargo feature `updater-test`）は `docs/development/updater-test-notes.md` を参照（本番の updater 設定は契約テストで固定している）。設定の既定値は Rust の `impl Default`（構造体レベル `#[serde(default)]`）を唯一の定義とし、TS の既定値と `contracts/default-settings.json` の契約テストで一致を保証している。**既定値を変更するときは Rust / TS / fixture の3箇所を同時に更新すること。** `src/index.css` の配色トークンを変更するときは、`themeContrast.contract.test.ts`（コントラスト基準）と `swipeBarColors.contract.test.ts`（Android `SwipeBarOverlayView.kt` の色同期）を通すこと。**白文字を載せる塗り背景は `--mcx-accent-fill` を使うこと**（`--mcx-accent` を背景にすると白文字が読めない）。

### 設定ファイル（settings.json）の永続化

`src-tauri/src/commands/settings_file.rs` / `settings.rs` / `lib.rs` の `setup`、`src/store/useAppStore.ts` の保存まわりを変更する場合は `docs/development/settings-file-crash-safety-notes.md` を参照。`Store::save` を直接呼ばず `save_store_atomically` を使い、`setup` 冒頭の「復旧 → 自動保存無効のストア登録」の順序を崩さないこと。

### バックアップ／リストア

`src-tauri/src/commands/backup/`、`src/lib/backupRestore.ts`、`src/services/backup.ts`、`src/hooks/useBackupFlow.ts`、`src/components/AppSettingsPanel/BackupTab.tsx`、`MainActivity.kt` の `startBackupExport` / `startBackupImport` / `detectXUserId` を変更する場合は `docs/development/backup-restore-notes.md` を参照。出力は `BackupGlobalSettings` のホワイトリスト（`GlobalSettingsData` に項目を足すとキー集合テストが失敗し、取捨の判断を強制する）。復元は `apply_restore`（退避 → 置換 → `save_store_atomically` 1 回）で、復元中は `restoreInProgress` が自動保存・自動更新・アカウント追加／再認証を止める。

### データフォルダの削除予定（外部サイトカラム・アカウント）

`delete_external_column_data`（`commands/webview/column.rs`）、`delete_account_data` の許可パス（`account.rs` の `is_safe_deletable_data_dir`）、`src/hooks/usePendingDataDirectoryCleanup.ts` / `src/lib/dataDirectoryGuard.ts` を変更する場合は `docs/development/external-column-data-cleanup-notes.md` を参照。許可パスを広げるときは拒否パターンのテストを必ず足すこと。

### ブラウザ拡張機能（Windows のみ）

Windows の WebView2 に Chrome 拡張を読み込む機能。`src-tauri/src/commands/extensions/`、`src/components/AppSettingsPanel/ExtensionsTab.tsx`、`src/lib/extensionsSupport.ts`、`commands/webview/{column,compose,popup}.rs` を変更する場合は `docs/development/browser-extensions-notes.md` を参照（macOS / Linux を見送った理由もそこ）。**アカウントの data_directory を使う全 WebView builder に `#[cfg(windows)]` で `.browser_extensions_enabled(true)` が必須**（食い違うと `ERROR_INVALID_STATE`。カラム / ポップアップ / コンポーズは `commands/webview/builder.rs` のヘルパーが付ける。契約テストが検査する）。コマンドの追加・削除は `build.rs` / `default.json` / `lib.rs` の `generate_handler!` の 3 点同時更新（上節の ACL）で、`column-webview.json` には足さない。状態は `settings.json` の `browserExtensions` キー（`appSettings` とは別。バックアップ対象外）に持ち、保存は `save_store_atomically` を使う。

### 多言語対応（i18n）

- 画面文言は `src/locales/{ja,en}/<名前空間>.json` に集約し、`t("ns:key")` の名前空間付き完全キーで参照する（`useTranslation()` は引数なし）。React 外は `i18n.t` を呼び出し時に評価、純粋関数は `t` を引数で受ける。
- ja と en のキー集合・補間変数は契約テストで一致を保証。辞書の未使用キーも `src/i18n/unusedKeys.contract.test.ts` が失敗にする。
- 画面コードへの日本語直書きは oxlint の独自ルール（`mcx/no-japanese-literal`）の **error** で検出する（`oxlint-disable` を使う場合は理由必須）。React UI（`src`）の文言は辞書化済み。**Rust は文章を返さない**: エラーは `AppError`（種別コード＋詳細。`codes` に集約し `messages:rustError.*` で翻訳。契約テストあり）、ウィンドウタイトル等は `src-tauri/src/commands/ui_language.rs` の `ui_text`、開発者向けログは固定の英語（契約テストあり）。inject の文言は `window.__mcxI18n` 経由（ES import しない）で辞書化済みで、X の画面と照合する日本語は契約テストの許可リストで明示する。Android ネイティブの文言（動画ダウンロード通知）は `res/values{,-ja}/strings.xml` の文字列リソースで、アプリ設定ではなく端末の言語に従う（詳細は `docs/development/android-notes.md`）。
- 設定 `language`（auto/ja/en）の既定値は Rust `impl Default`・TS・`contracts/default-settings.json` の3点同期（上記の既定値ルールに従う）。
- 規約・名前空間・用語集・追加手順の詳細は `docs/development/i18n-notes.md` を参照。

### フロントエンドの品質ツール（oxlint / oxfmt / Storybook / プロパティテスト）

- **oxlint**（設定: `.oxlintrc.json`）はフロント `src` の TS/TSX と inject ソース `src-tauri/src/inject/_src` を対象にする（inject には react 系・i18n 直書き禁止は適用しない）。oxlint に無い sonarjs・storybook・import-x の `order` は ESLint プラグインを JS プラグイン（`jsPlugins`）として読み込み、ESLint の `no-restricted-syntax` は独自プラグイン `tools/oxlint-plugin-mcx.js` で置き換えている。`import-x-js/order` で import 順を統一し、`@/` は internal グループ。`pnpm lint` / 自動整列は `pnpm lint:fix`。抑止コメントは `// oxlint-disable-next-line <ルール> -- <理由>`。
- **oxfmt**（設定: `.oxfmtrc.json`。Prettier の既定に合わせて printWidth 80）で TS / JS / JSON / MD / SCSS / YAML を整形する。CI は `pnpm exec oxfmt --check`。ESLint・Prettier・typescript-eslint を外した理由は `docs/development/typescript-version-notes.md`。
  - **構造系ルール（error）**: `no-nested-ternary`・`max-depth`(4)・`complexity`(20)・`max-params`(5)・`no-else-return`・`no-lonely-if`、`eslint-plugin-sonarjs`（一部 warn/off。理由は `.oxlintrc.json` のコメント）。`pageType` と `"external"` の直接比較は禁止で `isExternalColumn`（`src/lib/columnKind.ts`）を使う。
  - **ラチェット（error）**: `max-lines-per-function`(150行)・`sonarjs/cognitive-complexity`(15)。現状の超過は 0 件で、超えるとエラーになる。
  - **未使用検出**: `pnpm lint:unused`（knip。`knip.json` に inject のエントリを列挙しているので、inject エントリを追加したら `vite.inject.config.ts` と同期する）。
- **Rust の clippy**: `src-tauri/Cargo.toml` の `[lints.clippy]` と `src-tauri/clippy.toml`（`too_many_lines`・`cognitive_complexity`・`excessive_nesting` の閾値）で、クリーンコード系の lint を有効化している。閾値は現状を上限とするラチェットなので緩めないこと。CI の clippy は Linux で実行されるため、Linux 限定コードも新ルールに従う。
  - **import順**: 外部パッケージ → vitest/storybook → `@/`（internal）→ 相対パスの順。同グループ内はアルファベット昇順。グループ間の空行は入れない（`newlines-between: "never"`）。`pnpm lint:fix` で自動整列できる。
  - 既存コード由来の a11y 等は段階解消のため **warn**。新規コードでは警告を残さないこと。
- **import エイリアス**: `@/*` → `src/*`（tsconfig / vite / vitest に設定）。新規コードは `@/` を使う。
- **Storybook**（`.storybook/`）はコンポーネントと**同じディレクトリ**に `<Name>.stories.tsx` をコロケーション配置する。バレル（`index.ts`）は作らない。play function は `pnpm test:story` で chromium ブラウザ実行される。テーマは `document.documentElement` の `data-theme` で切り替える（`MobileTabBar.stories.tsx` 参照）。
- **プロパティテスト**: TS=`fast-check`（`<name>.property.test.ts`）/ Rust=`proptest`（`#[cfg(test)]` 内に `mod properties`）/ Kotlin=`kotest-property`（app の jvmTarget は 17）。配置・書き方は `.claude/skills/property-based-testing` を参照。
- 開発フロー全体は `.claude/skills/feature-development-flow` を参照。

## ビルドコマンド早見表

```bash
pnpm build:inject          # inject スクリプトのみビルド
pnpm tauri:dev             # 開発起動（build:inject を前段実行）
pnpm tauri:build           # リリースビルド
pnpm tauri:build:debug     # デバッグビルド
pnpm tauri:android:build   # Android ビルド
pnpm format                # フォーマット（TS/Rust/Kotlin。TS のみは format:ts）
pnpm typecheck             # 型チェック（tsc --noEmit）
pnpm lint                  # oxlint（src と inject の _src）/ pnpm lint:fix で自動修正
pnpm docs:dev              # ユーザーガイド（VitePress）の開発サーバー
pnpm docs:build            # ユーザーガイド（VitePress）のビルド。リンク切れ検出を兼ねる
pnpm lint:unused           # knip（未使用の export / ファイル / 依存の検出。設定は knip.json）
pnpm lint:rust             # Rust 静的解析（cargo clippy --all-targets -- -D warnings）
pnpm test                  # Vitest 単体テスト（unit プロジェクト）
pnpm test:story            # Storybook play function（chromium ブラウザ実行）
pnpm test:property         # fast-check プロパティテスト
pnpm storybook             # Storybook 起動（目視確認）
cargo test --manifest-path src-tauri/Cargo.toml   # Rust テスト（事前に build:inject が必要）
cd src-tauri/gen/android && ./gradlew.bat :app:testUniversalDebugUnitTest   # Android 単体テスト
```
