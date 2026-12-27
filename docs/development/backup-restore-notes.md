# バックアップ／リストア ノート

設定のバックアップ作成・読み込み・アカウント紐づけ・復元に関する設計判断・不採用案・落とし穴を記録する。対象は Windows / macOS / Linux / Android。

## ファイル形式

- UTF-8 JSON 1 ファイル。拡張子 `.mcxbackup.json`（保存ダイアログの既定名）。先頭の UTF-8 BOM は除いて受理する。
- エンベロープ: `format`（`multi-column-x-backup`）、`schemaVersion`（初版 1）、`appVersion`、`exportedAt`（RFC 3339 UTC）。
- `accounts[]` は `backupAccountId` / `label` / `color` / `xUserId?` のみ。`backupAccountId` は元の `account.id` を再利用する（ファイル内の参照用で、復元先には引き継がれない）。
- 読み込みの順序（崩すと将来版が「壊れたファイル」扱いになる）: サイズ → BOM 除去 → JSON → `format` → `schemaVersion`（`as_u64` で 1 以上の整数。それ以外は形式エラー、現行より大きければ `FutureVersion`）→ 移行 → 型へ変換 → 上限・URL 検証。
- 移行の枠は `migrate_to_current`。スキーマを上げるときは版ごとに「1 つ上へ変換する」処理をここに足す。
- ファイル選択フィルタは `json` のみ（二重拡張子が全 OS で効く保証が無いため）。受理は内容（`format`）で判定する。

## ホワイトリスト出力

- 出力は `BackupGlobalSettings`（端末依存項目を持たない専用型）へ変換する。`windowBounds` と `pendingDataDirectoryDeletions` は型に存在しない。アカウントの `dataDirectory` / `createdAt`、Cookie、プロファイルも出力しない。
- `GlobalSettingsData` に項目を足すと `format_tests.rs` の「キー集合 ＝ 出力キー ∪ 除外リスト」テストが失敗する。新項目は `BackupGlobalSettings`（`From` と `apply_onto`）に足すか、`EXCLUDED_GLOBAL_SETTINGS_KEYS` に追加して端末依存として扱うかを決めること。
- `mediaPreviewSound` は既定が `true` のため、キーを持たない旧バックアップを復元すると ON になる（既定 `false` の他の真偽値とは違う点）。値が真偽値でない場合は、既存の真偽値と同じくバックアップ全体を拒否する。
- `defaultAccountId` は `null` でも出力する（キー集合テストのため）。TS 側（`normalizeBackupFile`）で `undefined` に正規化する。

## 上限

ファイル 5 MiB / アカウント 50 / カラム 200 / プリセット 50 / ラベル 100 文字 / `customUrl` 2048 文字 / `customCSS` 100,000 文字 / 文字列配列 1000 件 × 各 500 文字。`external` と `custom` カラムの `customUrl` は http/https のみ（同じ `resolve_url` に流れるため両方に適用）。NG ワード（正規表現構文）とリポスト非表示ユーザー ID は JS の `RegExp` 依存のため TS（`validateBackupLists`）で既存と同じ基準で検証する。

### 書き出しの補正と検証

- 読み込みは 1 件でも上限・URL の検証を通らないとファイル全体を拒否する。入力欄に検証や文字数の制限が無かった版で保存された設定でも読み込めるよう、`build_export` が補正してから書き出す: スキームの無い URL は `https://` を補い、直せない URL は省く（カラムは残す）。アカウント名・プリセット名は 100 文字に切る。
- 補正しきれない内容（件数の超過など）は、`encode_export` が生成したバイト列を `parse_backup` に通してエラーにする。復元しようとして初めて使えないと分かるファイルを作らないため。読み込み側に検証を足せば、書き出し側にも自動で効く。
- 入力欄の上限は `src/store/backupLimits.ts`（`format.rs` の `MAX_*` との一致をテストで検査）。URL の判定手順は `normalizeCustomUrl`（TS）と `exportable_url`（Rust）で同じにする。
- 直前の保存に失敗しているときは一度だけ保存し直し、それでも失敗なら書き出しを中止する（`exportBackup`）。Rust は保存済みの設定を書き出すので、そのまま続けると古い内容のバックアップが成功に見える。

## 復元の手順と責務分担

- 流れ: TS が `restoreInProgress` を立てて自動保存・自動更新・アカウント追加／再認証を止め、積まれた保存の完了を待ってから、ペイロードを組み立てる（`accountId` / プリセット内 / `defaultAccountId` の差し替え、全カラム `id` の再採番、グリッド正規化）。Rust `apply_restore` は現在の `appSettings` を読み、再検証（上限・URL・`id` の安全性・アカウント参照）→ **退避** → `store.set` → `save_store_atomically`（1 回）の順で、保存失敗時はメモリ上のストアも元に戻す。失敗なら旧 WebView に触れずに終了、成功なら旧 WebView 破棄 → `applyRestoredSettings`（保存しない）→ WebView 再生成。`restoreInProgress` の解除は `finally`。
- `saveSettings` は **要求時点**で `restoreInProgress` を判定する（チェーン内で判定すると、復元直前に積んだ保存が黙って捨てられる）。`settingsSaveBlocked` の判定は従来どおりチェーン内。復元中に抑止した保存があれば、`finishRestore` で `restoreInProgress` を解除した後に1回発行する（復元中に完了したアカウント追加・再認証の結果を保存するため。`apply_restore` は accounts をディスクの現行値のまま保つ）。
- `accounts`・`windowBounds`・削除待ち一覧は Rust が現行値を保つ（ペイロードの同名項目は型に無いので無視される）。
- 外部カラム（`pageType === "external"`）は `accountId == id`。再採番で `accountId` も新 `id` に合わせる。使われなくなった旧外部カラムのデータディレクトリは、復元の完了後に削除する（下記）。
- 復元先の既存カラムと同じ `id` はペイロード検証で拒否する（外部カラムのデータディレクトリ共有を防ぐ）。

### 使われなくなった外部カラムのデータフォルダ

- 復元は全カラムの `id` を採番し直すので、以前の外部カラムのフォルダ（ログイン情報を含む）は必ず参照されなくなる。`performRestore` が、置き換え前の配置と全プリセットの外部カラムを控え、`restoreInProgress` を解除した後に、参照の無いものを消す（プリセットの読み込み・削除と同じ `deleteOrphanedExternalData`）。復元が拒否されたら何も消さない。削除の完了は待たない。消せなければ削除予定に載せる。
- 控えは、開始時と置換の直前の 2 回取る。先に始まっていたプリセットの読み込みが、その間に配置を変えうるため。
- **退避（snapshot）から手で戻すと、外部サイトのカラムはログアウトした状態になる。** 以前は、そのためにフォルダを残していた。戻す操作はアプリ内に無く、残したフォルダを消す手段も無かったので、消す方を選んだ（ユーザー判断、2026-12-27）。
- 以前の版の復元で残ったフォルダと、復元の直後の終了などで消せなかったフォルダは、起動時の掃除で消す（`external-column-data-cleanup-notes.md`）。

## 退避（snapshot）

- 場所: `app_data_dir/restore_snapshots/appsettings-YYYYMMDD-HHMMSS[-n].json`（UTC）。破損復旧用の `settings.json.*.bak` / `settings.json.prev` とは名前空間を共有しない。
- 内容は復元前の `AppSettingsData`（JSON）。`create_new` で書くため同一秒でも上書きしない。保持 5 世代。直前に書いた 1 件は削除せず、接頭辞が一致するファイルだけを削除対象にする。世代の並びは (タイムスタンプ, 連番) の数値順で判定する（ファイル名の辞書順だと `-1.json` が `.json` より前に並ぶ）。
- アプリ内で退避を再適用する UI は無い（要件外）。Android では退避ファイルを直接取り出せない。再生成に失敗したときは退避フォルダの場所を案内するだけ。

## ファイル入出力（4 プラットフォーム）

- desktop は Rust のファイル I/O（`read_limited` で上限 + 1 バイト打ち切り）。書き出しは同じフォルダの一時ファイル（`.mcx-*.part`）に書き終えてから置き換える（`video/staged_file.rs`。動画の保存と共用）。`settings_file::atomic_write` は一時ファイル名が固定なので、利用者が選んだフォルダには使わない。
- Android: Kotlin の SAF（`CreateDocument` / `OpenDocument`）。`registerForActivityResult` は Activity 生成前に呼ぶ必要があるためプロパティ初期化子で登録する。読込は Kotlin が上限を超えた時点でコピーを打ち切り（`copyWithLimit`）、Rust が `read_limited` で再検査する（二重防御）。完了は `AppBridge.onBackupFileResult(status, detail)` → `file_io::deliver_bridge_result` → 待受（oneshot、10 分でタイムアウト）。
  - 画面（Activity）の作り直しと要求が重なると、破棄済みの画面でランチャーを起動して例外になりアプリが落ちる。`startBackupExport` / `startBackupImport` は `runOnUiThread` の中で `BackupRequestStarter` を通し、画面が破棄済み・終了中、または `launch` が例外のときは、保留中の要求（一時ファイルのパス・コピー先と上限）を戻して `onBackupFileResult("interrupted", "")` を 1 回だけ通知する。Rust は `BridgeResult::Interrupted` を `into_wait_outcome` で「ファイル選択が中断された」エラー（`selectionCancelled`）にして待ちを終える。利用者のキャンセル（`cancelled`）はエラーにしない。起動に成功した後の通知は各ランチャーのコールバックだけが担う（二重に通知しない）。
  - 同じ理由で、WebView の `onShowFileChooser`（`startFileChooser`）も `launch` の例外すべてを受け止め、コールバックを null で解決する。自分で解決したときは `true` を返す（以前の `ActivityNotFoundException` の分岐は `false` だったが、`false` だと WebView 側でも解決されて二重になるおそれがあるため揃えた）。
- `MainActivity.kt` の `startBackupExport` / `startBackupImport` / `detectXUserId` は `proguard-rules.pro` に keep がある。シグネチャを変えたら同時に更新する（リリースビルドでしか症状が出ない）。`AppBridge` の native は `proguard-wry.pro` の `native <methods>` で保護される。

## ACL

`export_backup` / `read_backup` / `apply_restore` / `detect_account_user_ids` は `column-webview.json` に**追加しない**（inject が使うコマンド集合との厳密一致テストがある）。すべて `require_main_caller` で呼び出し元を検証する。

## X ユーザー ID（`xUserId`）の取得

- 追加時: desktop は `/home` 到達時に `twid` Cookie を読み、`ACCOUNT_LOGIN_COMPLETE` の payload `{ xUserId }` で渡す（再認証と同じ `read_x_user_id`）。Android は `AddAccount.kt` がアカウントのプロファイルの `CookieManager` から読み、センチネル本文に書く（`x_user_id_from_sentinel` が数字のみを許可）。
- 既存アカウントの後追い補完（`detect_account_user_ids`）: desktop は生きているカラム WebView の `cookies_for_url`、Android は JNI `detectXUserId`（プロファイル API 非対応端末は共有 `CookieManager` でアカウントを特定できないため取得しない）。取得できなければ紐づけ画面に「再認証すると自動候補が効く」旨のヒントを出す。カラムを 1 つも持たないアカウントは補完できない。
- 自動候補は双方に `xUserId` があり一致するときだけ。同じ ID の復元先が複数あれば一覧順の先頭。

## 落とし穴

- Rust のテスト関数名に ASCII 大文字を含めない（clippy `non_snake_case`）。
- `ColumnData` は必須項目が多く serde の既定値が無いので、読み込みには専用の `BackupColumn`（欠落を既定値で補う）を使う。`ColumnData` に `#[serde(default)]` を足すと起動時の読み込み契約が変わるので足さない。
- 本機能は設定項目を持たない（`contracts/default-settings.json` の 3 箇所同期の対象外）。`GlobalSettingsData` に項目を足すときは上記ホワイトリストのテストが取捨を強制する。
- Android Auto Backup（`MultiColumnXBackupAgent` / `BackupFileSelector`）は本機能と別物。

## 形式検証

復元の排他（`restoreInProgress`・保存チェーン・アカウント追加／再認証）を Quint、復元内容の組み立てと Rust の再検証の契約を Alloy で検証している。手順・記録済みの指摘（復元中に完了したアカウント追加が保存されない）は `.claude/skills/verify-restore-cleanup` を参照。
