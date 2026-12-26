# 外部サイトカラムのデータフォルダ削除（再試行・削除予定・起動時削除）

## 背景

Windows の WebView2 は WebView 破棄直後もブラウザプロセスがデータフォルダ（`<app_data>/external_columns/column-<id>`、Cookie 等を含む）を掴んでおり、1回の `remove_dir_all` では消せないことがあった。消えないとログイン情報が残る。

## 方針

- 外部サイトカラムのみ対象（それ以外のカラムではアカウントのデータを消さない）。WebView 破棄後に Rust `delete_external_column_data` が最大5回・200ms 間隔（アカウント削除と共通の `DELETE_RETRY_*`）で再試行し、消せなければパスを返して TS が既存の `pendingDataDirectoryDeletions`（削除予定）に登録する。
- カラムは WebView の破棄より先にストアから外れるため、途中で終了してもフォルダが残らないよう、削除の前に削除予定へ載せ、消せたら外す（`useColumnRemoval.ts`）。
- 起動時（カラム復元完了後に1回）`usePendingDataDirectoryCleanup` が自動で再実行し、削除できた分を予定から外す。失敗分は予定に残る（次回起動または設定画面の手動再実行で再試行）。

- プリセットの読み込み・削除で、現在の配置とどのプリセットからも参照されなくなった外部サイトカラムのフォルダも消す（`orphanedExternalColumns.ts`）。ID が失われると、利用者がそのフォルダを開く手段も消す手段も無くなるため。**設定の保存に成功してから消す**（保存できていないと、次回起動時の設定はまだそのカラムを参照している）。消せなければ同じく削除予定に登録する。

## 許可パス（セキュリティ）

保留の再実行は `delete_account_data` にパス文字列を渡すため、Rust 側 `is_safe_deletable_data_dir` で次のみ許可する。

- `<app_data>/accounts` 配下（ルート自体は不可）
- `<app_data>/external_columns/column-<安全なID>`（`is_external_column_data_dir`。`..` を含むパス、深い階層、prefix 無し、`parent()` が `external_columns` でないものは拒否）

許可範囲を広げる場合は、拒否パターンのテスト（`account.rs` / `column.rs`）を必ず足すこと。

## 使用中ガード

再実行時、登録中アカウントの `dataDirectory`、または現存する外部サイトカラム（`column-<id>`）のフォルダと一致するパスは、削除せず予定から外す（`src/lib/dataDirectoryGuard.ts`）。

## 起動時削除の対象

起動時の自動削除は、外部カラム由来だけでなく、アカウント削除で消せずに保留になった分も対象にする（設定画面の手動再実行でも同じ処理を呼ぶ）。`pendingDataDirectoryDeletions` はバックアップ対象外。

## 不採用案

- TS 側ループ再試行: タイマーのモックが必要でテストが複雑、IPC 往復が増える。
- 外部カラム ID 用の新フィールド: Rust / TS / `contracts/default-settings.json` の3点同期やバックアップ除外などの変更が大きく、UI も二重化する。
- Rust `setup` での起動時削除: 保留リストは TS ストア（`appSettings`）が所有しており、Rust から書くと保存と競合する。

## 注意

- Windows の大文字小文字・UNC 表記差で `parent()` 比較が一致しないパスは削除されず保留に残る（安全側）。
- 復元中（`restoreInProgress`）は起動時削除を実行しない。

## 形式検証

削除予定の再実行・使用中ガード・起動時削除を Quint で検証している。手順・記録済みの指摘（再実行中に追加された削除予定が一覧の置き換えで消える、`ready` の時点で復元中だと起動時削除が走らない）は `.claude/skills/verify-restore-cleanup` を参照。
