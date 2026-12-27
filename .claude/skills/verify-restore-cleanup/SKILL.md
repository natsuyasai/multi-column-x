---
name: verify-restore-cleanup
description: バックアップ復元の排他（restoreInProgress と保存チェーン・アカウント追加／再認証）とデータフォルダの削除予定（pendingDataDirectoryDeletions の再実行・使用中ガード・起動時削除）を Quint で、復元ペイロードの構造（buildRestorePayload / normalizeGridPositions と Rust の再検証の契約）を Alloy で形式検証する。useAppStore の saveSettings / 復元スライス、services/backup.ts の performRestore、backup/restore.rs・mod.rs、useAccountAddition / useAccounts / useAccountRemoval / useColumnRemoval / usePendingDataDirectoryCleanup、dataDirectoryGuard.ts、backupRestore.ts / columnOrder.ts を変更するとき、または復元後に設定やアカウントが消える・データフォルダが残る不具合を調べるときに使う。
---

# verify-restore-cleanup

道具は 2 つ。調べたいことの形で使い分ける。

- **Quint 0.35.0**（`quint verify` = Apalache による有界モデル検査）: 非同期の処理が「悪い順番」で重なるか。上限の手数以内のすべての順序を調べる。`quint run`（抜き取り）の結果を「成立」とは言わない。
- **Alloy 6.2.0**（SAT による有界検査）: 入力の形（手で編集されたバックアップを含む）に関する構造の約束。上限の個数以内のすべての入力を調べる。

必要なのは Java 17 以上と Node だけ。設定ファイルの永続化（Rust のストア層）は `verify-settings-persistence`（TLA+）の領域で、ここでは扱わない。

## 守りたい約束

| ID  | 道具  | 性質                          | 約束                                                                                                                                               | 破れたときの害                                                 | 現状   |
| --- | ----- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------ |
| R1  | Quint | `R1_RestoreNotOverwritten`    | 復元前に積まれた保存が、`apply_restore` の書いた内容を古い内容で上書きしない                                                                       | 復元したはずの設定が古い設定に戻る                             | 成立   |
| R2  | Quint | `R2_NoSilentDrop`             | 復元の直前に要求された保存が、黙って捨てられない                                                                                                   | 復元前の最後の変更が消える                                     | 成立   |
| R3  | Quint | `R3_QuiescentConsistent`      | 復元・保存・アカウント操作がすべて終わったら、ディスクとメモリが一致する                                                                           | アカウントの追加・再認証の結果が次の起動で消える               | 成立   |
| R4  | Quint | `R4_FlagReleased`             | 復元していなければ `restoreInProgress` は立っていない                                                                                              | 以後の保存・自動更新・アカウント追加がすべて止まる             | 成立   |
| D1  | Quint | `D1_NeverDeleteActive`        | 削除予定の再実行は、使用中のフォルダを削除しない                                                                                                   | 生きているアカウント・外部カラムのログイン情報が消える         | 成立   |
| D2  | Quint | `D2_NoLostPending`            | 持ち主を消したのにディスクに残るフォルダは、削除予定に必ず載っている                                                                               | Cookie を含むフォルダが二度と削除されない                      | 成立\* |
| D3  | Quint | `D3_StartupCleanupRuns`       | 起動の準備ができ、復元中でなければ、起動時の削除は済んでいる                                                                                       | 削除予定がその起動では処理されない                             | 成立   |
| D4  | Quint | `D4_AddingRecorded`           | 追加中（ログイン済みで未登録）の保存先は削除予定に載っている                                                                                       | 途中でアプリを閉じると Cookie を含むフォルダが残る             | 成立   |
| D5  | Quint | `D5_ActiveNotPending`         | 使用中のフォルダは削除予定に載っていない                                                                                                           | プリセットが参照しているログイン情報が、後の起動で消える       | 成立\* |
| D6  | Quint | `D6_NothingLeftBehind`        | 起動時の掃除が済んだ後は、使わないフォルダは消えているか、削除予定に載っている（以前の版が記録せずに残したもの、復元で使われなくなったものを含む） | 復元のたびにログイン情報が端末に残る                           | 成立   |
| D7  | Quint | `D7_NeverDeleteReferenced`    | 再認証での切り替えや、閉じたカラムを外した設定を保存できていない間は、ディスクの設定がまだ指しているフォルダを消さない                             | 次の起動で、そのアカウントやカラムのログイン情報が無くなる     | 成立   |
| A1  | Alloy | `A1_PayloadAcceptedByRust`    | TS が組み立てた復元内容は、Rust の再検証（`check_column_reference`）を必ず通る（`newId` が新しい id を返す前提）                                   | 正しい復元が拒否される                                         | 成立   |
| A2  | Alloy | `A2_CellsUnique`              | 同じ列（本体・各プリセット）の中で `(gridCol, gridRow)` が重ならない                                                                               | 2 つのカラムが同じセルに重なる                                 | 成立   |
| A3  | Alloy | `A3_Dense`                    | `gridCol` は 1..k、各 `gridCol` の中の `gridRow` は 1..m の連番                                                                                    | `buildGroups` から落ちて表示されないカラムが出る、空き列が残る | 成立   |
| A4  | Alloy | `A4_ExternalDataDirNotShared` | Rust の再検証を通った復元内容なら、外部カラムのデータフォルダ（`column-<id>`）を出力どうしでも既存カラムとも共有しない（id は縛らない）            | 別のカラムとログイン状態を共有する                             | 成立   |
| A5  | Alloy | `A5_RelativeOrderKept`        | 入力での左右・上下の関係を保つ                                                                                                                     | 復元後のカラムの並びが崩れる                                   | 成立   |

\* D2 と D5 は、起動時に読んだ予定に使用中のフォルダが紛れ込まない場合（`currentNoStray` など）のシナリオで調べている。紛れ込みがある場合（`current`）の D2 は、以前は 4 手で反例が出たが、再実行が 1 件ごとに予定から外すようになってからは 6 手以内に反例が無い（2026-12-26 に手で実行。シナリオには入れていない）。D5 は、紛れ込みがあれば定義上成り立たない。

既存の fast-check（`src/lib/backupRestore.property.test.ts`）が見ている「id の一意・危険文字なし」「紐づけ先だけを参照」「gridCol の連番と order の順列」は、Alloy では重ねて調べていない（A3 の gridCol 部分を除く）。A4 は Rust の検査内容をほぼそのまま言い直したもので、価値は `Mut_NoForbiddenCheck_A4`（`forbidden_ids` の検査を外すと共有が起きる）と組で、検査が効いていることを確かめる点にある。`NonEmpty` は前提が矛盾せず、外部カラムと通常のカラムが同じ列に並ぶ復元を作れること（成立が自明でないこと）を確かめる。

## 実行

リポジトリルートで:

```sh
node .claude/skills/verify-restore-cleanup/scripts/check.mjs                         # 全シナリオ（数分）
node .claude/skills/verify-restore-cleanup/scripts/check.mjs finding-lost-pending    # 1 つだけ
node .claude/skills/verify-restore-cleanup/scripts/check.mjs payload                 # Alloy だけ
```

Apalache はポート 8822 でサーバーを開くので、`check.mjs`（や `quint verify`）を同時に 2 つ動かさない。

初回は Quint を npm でリポジトリ外のキャッシュ（Windows は `%LOCALAPPDATA%\mcx-formal`、他は `~/.cache/mcx-formal`）へ入れ、Alloy の jar をダウンロードして SHA-256 を照合する。`quint verify` は初回に Apalache と評価器を `~/.quint` へ取得する。作業ファイル（`_apalache-out` など）は一時フォルダに出し、リポジトリには置かない。

| 終了コード | 意味                                                       |
| ---------- | ---------------------------------------------------------- |
| 0          | すべて記録どおり（成立は成立、違反は記録済みの違反）       |
| 1          | `UNEXPECTED`。記録と違う結果がある                         |
| 2          | 実行できない（Java・ダウンロード・モデルの文法）           |
| 3          | 記録どおりだが `STALE`。対象コードが変わったので確認が必要 |

**終了コード 0 は「コードが正しい」ではない。** 調べた手数と、下の「範囲と前提」の中での結果にすぎない。違反の手順は `check.mjs` が「状態ごとに変わった変数」の列で出す。

## 自分の変更が対象か

`coverage.json` の `files` を変えたら対象。`check.mjs` は `syncCommit` からの差分（未コミットを含む）を `STALE` として出す。**モデルはコードを読まない。** STALE が出たら、下の対応表で今のコードとモデルを突き合わせる。突き合わせずに「成立」と報告しない。

1. `git diff <syncCommit> -- <STALE のファイル>` を読む
2. 対応表の関数が変わっていなければ、モデルは変えなくてよい
3. 手順の追加・削除・順序・await の位置・ガードの条件が変わっていれば、モデルのアクションを**今のコードどおりに**直す
4. `check.mjs` を実行する
5. 突き合わせと実行が済んでから、コードをコミットし、`coverage.json` の `syncCommit` をそのコミットへ進める。確認していないコミットへは進めない

## コードとモデルの対応

### `model/Restore.qnt`（R1〜R4）

| コード（関数）                                                                                                                                             | アクション                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `useAppStore.ts` `saveSettings` の要求時点の `restoreInProgress` 判定（立っていれば積まずに、抑止したことを記録する）                                      | `requestSave`（`deferred`）                        |
| 同 `saveChain.then` の中の `get()`（写し）と `invoke(SAVE_SETTINGS)`。チェーンが空なら要求と同じ手で始まり、次の保存は前の invoke が返った手で続けて始まる | `requestSave` / `SaveFinish`                       |
| カラム・全体設定の変更（`updateColumn` / `updateGlobalSettings` など）                                                                                     | `UserEdit`（設定画面がモーダルなので復元中は無し） |
| `useAccountAddition.ts` `startAddAccount` / `useAccounts.ts` `startReauth` の開始時ガード                                                                  | `AccountOpStart`                                   |
| 同 完了時の `addAccount` / `updateAccount`（→ `saveSettings`）                                                                                             | `AccountOpComplete`                                |
| `backup.ts` `performRestore` の `beginRestore`                                                                                                             | `BeginRestore`                                     |
| 同 `await flushPendingSaves()`（実際は最後の保存が返った直後に続くが、モデルでは間に他の操作が入ることを許す。許す側なので成立の結論は弱まらない）         | `FlushDone`                                        |
| `backup/mod.rs` `apply_restore`（accounts はディスクの現行値を保つ）                                                                                       | `ApplyRestoreOk` / `ApplyRestoreRejected`          |
| `replaceColumnsAndRecreate(apply)` の `applyRestoredSettings` と `finally` の `finishRestore`                                                              | `RecreateAndFinish`                                |
| `finishRestore` の、`restoreInProgress` 解除後に抑止した保存を 1 回やり直す `saveSettings`（拒否の経路も同じ）                                             | `finishSave`                                       |

### `model/Cleanup.qnt`（D1〜D7）

| コード（関数）                                                                                                                                                                                                                                                                  | アクション                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `useColumnRemoval.ts` の WebView 破棄 → `deleteExternalColumnData` の await / `useAccountRemoval.ts` `confirmRemoval`                                                                                                                                                           | `RemoveOwnerStart`                                                       |
| `useColumnRemoval.ts` の `removeColumn` と `addPendingDataDirectoryDeletion`（削除の前。`deleteExternalData`）                                                                                                                                                                  | `ColumnDropStart`（`adding-*` のシナリオ）                               |
| 同 `deleteExternalColumnData` の結果（成功なら予定から外す）                                                                                                                                                                                                                    | `ColumnDropFinish`                                                       |
| 同 失敗時の `addPendingDataDirectoryDeletion` と、続く同期の `removeColumn` / `removeAccount`                                                                                                                                                                                   | `RemoveOwnerFinish`                                                      |
| `useAccountAddition.ts` `startAddAccount` の `beginAddingDataDirectory`（追加中の印と削除予定への登録）                                                                                                                                                                         | `AddStart`                                                               |
| 同 `submitAccountName` の `addAccount` → `commitAddingDataDirectory`                                                                                                                                                                                                            | `AddSubmit`                                                              |
| `accountWindowFlows.ts` `deleteUnusedDataDirectory`（名前入力の取りやめ・ログインウィンドウを閉じる）                                                                                                                                                                           | `AddCancelStart` / `AddCancelFinish`                                     |
| 同 `reauthOnDesktop` の `beginAddingDataDirectory`（新しい保存先）/ 取りやめ・失敗・不一致・アカウントが無いとき / `applyDesktopReauthResult` の `updateAccount` → `commitAddingDataDirectory` → `retireDataDirectory`（同じ同期の中） / 全カラムの作り直し後の古い保存先の削除 | `AddStart` / `AddCancel*` / `ReauthSwitch` / `AddCancel*`                |
| `useAppStore.ts` `loadPreset` の `withoutRestoredColumnDirectories`（`set…` / `add…` / `loadSettings` でも同じ関数で外す）                                                                                                                                                      | `ColumnRestore`（`revive-*` のシナリオ）                                 |
| `useAppStore.ts` `loadPreset` / `applyRestoredSettings` の `keepExternalColumnData` → `external_deletion.rs` `keep`。進行中の削除（`delete`）は `Kept` を返し、画面側は予定を変えない                                                                                           | `ColumnRestore` が `dropping` / `todo` から除く                          |
| `useAppStore.ts` `ensureSettingsSaved`（再認証の切り替え・カラムを閉じる操作・再実行。保存できていなければ消さず、予定を残す）                                                                                                                                                  | `diskRef`（`ReauthSwitch` / `ColumnDrop*` / `RetryStep`）/ `cancellable` |
| その後のどれかの保存の成功（ディスクも新しい保存先を指す）                                                                                                                                                                                                                      | `SaveLater`                                                              |
| `external_leftovers.rs` `collect_at_startup`（`setup` での候補の確定）                                                                                                                                                                                                          | `init` の `found`                                                        |
| `usePendingDataDirectoryCleanup.ts` の `scheduleUnreferencedExternalDirectories`（参照の再確認 → 前回の残りの印 → 削除予定。モデルは `take_…` の await を分けない）                                                                                                             | `startupEffect` の `swept`                                               |
| `useColumnAddition.ts` のフォルダの作成（`get_external_column_data_directory`）から `addColumn` まで                                                                                                                                                                            | `ColumnAddStart` / `ColumnAddFinish`                                     |
| `backup.ts` `performRestore` の置き換えと、完了後の `deleteUnreferencedExternalData`                                                                                                                                                                                            | `RestoreReplace` / `ColumnDropFinish`                                    |
| 再実行の `isAddingDataDirectory`（追加・再認証の途中は消さず予定に残す。コードは 1 件ごと、モデルは開始時にまとめて判定）                                                                                                                                                       | `startRetry` の `kept`                                                   |
| `useAccountRemoval.ts` `retryPendingDataDirectoryDeletions` の開始と、使用中で飛ばす判定（飛ばした分はその場で予定から外す）                                                                                                                                                    | `startRetry`（`ManualRetry`）                                            |
| 同 削除の `await` が返る手。消せたら、その 1 件だけをその場で予定から外す（`forget`。失敗と、作り直されうる分は何もしない）                                                                                                                                                     | `RetryStep`                                                              |
| `usePendingDataDirectoryCleanup.ts` の effect の本体（`ranRef` を立てる側）                                                                                                                                                                                                     | `startupEffect`                                                          |
| 同 `ready` が true になる時の評価（復元中なら `ranRef` を立てずに return）                                                                                                                                                                                                      | `Ready`                                                                  |
| `backup.ts` `performRestore` の `beginRestore` / `finally` の `finishRestore`（依存の `restoreInProgress` が変わり effect が再評価される）                                                                                                                                      | `RestoreBegin` / `RestoreFinish`                                         |
| `account.rs` `DELETED_DIR_MAY_REAPPEAR`（Linux だけ true。`delete_account_data` の戻り値、`delete_external_column_data` の `mayReappear`）と、true なら予定に残す各経路                                                                                                         | `REAPPEAR` / `forgetOnDelete`                                            |
| 終了処理中の WebKit が、消したフォルダを作り直す（コードには無い。Linux の実機で観測）                                                                                                                                                                                          | `Reappear`                                                               |
| `leftoverDataDirectories.ts` の記録（設定の読み込み時）と `takeLeftoverDataDirectory`（再実行で消せたとき・使用中で飛ばしたとき）                                                                                                                                               | `leftover`（`init` / `RetryStep` / `startRetry`）                        |
| `dataDirectoryGuard.ts` `isActiveDataDirectory`                                                                                                                                                                                                                                 | `startRetry` の `waits`（使用中を除く）                                  |

モデルに無い経路: アカウントの削除（`confirmRemoval`）の確認中・削除中に再認証が完了して、保存先が替わる場合。`removeAccount` の直前にストアの保存先を読み直し、替わっていれば削除予定へ載せてから登録を消し、その後に削除する。単体テスト（`useAccounts.test.ts`）で確かめている。

モデルに無い経路: プリセットの読み込み・削除で参照が無くなった外部カラムの削除（`useAppStore.ts` `deleteOrphanedExternalData`。復元の後に呼ぶ分は `RestoreReplace`）。`useColumnRemoval` と違い、持ち主を消して保存した**後に**フォルダを消すので、その間（最大で約 1 秒）にアプリが終了すると予定に載らずに残る（後の起動の掃除が見つけて消す）。順番を逆にすると、保存できなかったときに参照中のデータを失う。

### `model/RestorePayload.als`（A1〜A5）

| コード（関数）                                                 | モデル                         |
| -------------------------------------------------------------- | ------------------------------ |
| `backupRestore.ts` `remapColumns`（外部は `accountId = id`）   | `fact remap`                   |
| `normalizeGridPositions` の gridCol の詰め                     | `fact compactCols`             |
| 同 gridRow の詰め（安定ソート。同値は入力順）                  | `fact compactRows`             |
| `columnOrder.ts` `normalizeOrder`                              | `fact orders`                  |
| `restore.rs` `compute_new_settings` / `check_column_reference` | `pred rustAccepts`             |
| `crypto.randomUUID`（`newId`）                                 | `pred newIdFresh`（A1 の前提） |

## 記録済みの指摘

順序はモデル上で到達できることを示したもの。作成時に一時テストで順序を手で固定して実コード（実際のストア・フック。`invoke` だけを差し替え）を動かし、3 件とも再現した。実機では再現しておらず、起きる頻度も測っていない。R3・D2・D3 は直した（下記）。

1. **修正済み / R3 / 復元中に完了したアカウント追加・再認証が保存されない**（`finding-account-op-during-restore`。今は成立）
   修正: `saveSettings` が復元中に保存を抑止したら記録し、`finishRestore` が `restoreInProgress` を解除した後に 1 回だけ保存をやり直す（抑止が無ければ保存を足さない）。どの経路も `finally` の `finishRestore` を通り、その時点でメモリは最終状態（成功・recreateFailed は反映済み、拒否は未変更）なので、全経路を覆う。やり直しを外すと R3 が破れることを `mutation-no-deferred-save` で確かめている。復元中にクラッシュした場合（デスクトップ再認証なら旧フォルダの削除は済んでいる）は扱わない。以下は修正前の記録。
   アカウント追加（または再認証）を始める → ログイン画面が開いている間にメイン画面で復元を始める → 復元中にログインが完了し `addAccount` / `updateAccount` が呼ばれる → `saveSettings` は復元中なので何も積まない → `apply_restore` はディスクの accounts（操作前）を保つ（復元が拒否された場合も、ディスクはそのまま）→ 復元が終わるとメモリにだけ結果が残る。次に何かを保存するまでディスクに無く、その前にアプリを終了すると結果が消える。ガード（`startAddAccount` / `startReauth`）が開始時にしか `restoreInProgress` を見ないことが原因。最短の反例は復元が拒否される経路で、成功する経路でも同じことが起きる。
   - 到達しやすいのは**デスクトップの再認証**: 完了すると `applyDesktopReauthResult`（`accountWindowFlows.ts`）がそのまま `updateAccount({ dataDirectory: 新 })` → `reloadAllWebviews` → 旧フォルダの削除まで進む。ディスクには削除済みの旧フォルダを指す accounts が残り、次の起動でそのアカウントはログインし直しになり、新しいフォルダは孤立する（モデル外。コードを読んで導いた帰結で、テストでは確かめていない）
   - アカウント追加は、完了の前にメイン画面の名前入力ダイアログを通るので、復元中に完了しうるかは再認証より不確か。Android は追加・再認証の間 JS が止まるので起こりにくい
   - `restore-no-account-ops` は、アカウント操作が無ければ R1〜R4 がすべて成立することを示す
2. **修正済み / D2 / 再実行中に追加された削除予定が消える**（`finding-lost-pending`）
   削除予定の再実行（起動時または設定画面）が `getState()` で一覧を読み、1 件ずつ削除を await する → その await の間に外部カラムやアカウントの削除が失敗して `addPendingDataDirectoryDeletion` で一覧に足される → 再実行の終わりの `setPendingDataDirectoryDeletions(remaining)` が一覧を丸ごと置き換え、足された分が消える。Cookie を含むフォルダが予定から外れ、二度と削除されない。削除の再試行は 1 件あたり最大で約 1 秒かかるので窓は実在する。
   - 直し方: 一覧をまとめて書き換えず、1 件の判定が済んだ時点で、その 1 件だけを最新の一覧から外す。直す前の置き換えに戻す壊し `mutation-replace-all` で違反が出る
   - 途中の版は、最後に「開始時に読んだ分」をまとめて外していた。これには隙が残っていた。消し終えたフォルダの外部カラムが、ほかの削除を待つ間にプリセットで戻り、また閉じられて予定に載り直すと、最後の更新で外れて二度と消えなくなる（`revive-lost-pending` で見つけ、実コードのテストで再現した）
3. **直した / D3 / ready の時点で復元中だと、起動時の削除が走らない**（`finding-startup-skipped`）
   effect は `ranRef` を立てずに return するが、依存が `[ready]` だけだったので復元が終わっても再評価されなかった。設定画面は `isLoaded` 以降は押せ、`ready`（`columnsRestored`）はカラム復元の一巡後に立つので、起動直後（Android は 1 秒間隔でカラムを作る間）に復元を始めれば届く。`restoreInProgress` を購読して依存に加え（`ranRef` で 1 回に限る）、今は成立する。`mutation-ready-only-deps`（`stepReadyOnlyDeps`: 復元の終了で effect が走らない、直す前のコード）で違反が出ることを毎回確かめる。

関連（別スキルの領域）: `verify-settings-persistence` の P4（`save_window_bounds` が `appSettings` を読んで書き戻す）は、`apply_restore` の書いた `appSettings` も同じ形で巻き戻しうる。ここでは扱わない。

## 本物の不具合かモデルの誤りか

- `UNEXPECTED` が出たら、`check.mjs` が出す手順を対応表で関数に読み替え、**1 手ずつコード上で可能か**を確かめる
- ある手がコードでは起こせない（同期で続く処理、同じ await の中、UI が操作を許さない）なら、モデルの誤り。モデルをコードに合わせる
- すべての手が可能なら不具合。その順序を手で固定した一時テストで実コードを動かして再現し、経路をそのまま報告する
- 通すために性質を弱めたり、前提を足したり、上限を小さくしたりしない

## 検査できることを確かめる壊し

`mutation-*`（Quint）と `Mut_*`（Alloy）は、コードの守りを外した版で違反が出ることを毎回確かめる。これが違反を出さなくなったら、対応する「成立」は意味を持たない。

| シナリオ                          | 外した守り                                                                   | 違反 |
| --------------------------------- | ---------------------------------------------------------------------------- | ---- |
| `mutation-skip-flush`             | `performRestore` の `await flushPendingSaves()`                              | R1   |
| `mutation-check-in-chain`         | `saveSettings` の要求時点の判定（チェーン内で判定する）                      | R2   |
| `mutation-no-finally`             | 拒否の経路の `finishRestore`                                                 | R4   |
| `mutation-no-deferred-save`       | `finishRestore` で抑止した保存をやり直す処理                                 | R3   |
| `mutation-no-guard`               | 再実行の `isActiveDataDirectory`                                             | D1   |
| `mutation-no-adding-guard`        | 再実行の `isAddingDataDirectory`                                             | D1   |
| `mutation-column-drop-unrecorded` | 外部カラムの削除を予定に載せる処理                                           | D2   |
| `mutation-drop-adding`            | 飛ばした追加中の保存先を予定に残す処理                                       | D4   |
| `mutation-forget-on-delete`       | 作り直されうるフォルダを、消せても予定に残す処理                             | D2   |
| `mutation-forget-on-retry`        | 再実行で、この起動で手放したフォルダを予定に残す処理                         | D2   |
| `mutation-keep-revived`           | 戻った外部カラムのフォルダを予定から外す処理                                 | D5   |
| `mutation-keep-leftover`          | 戻った外部カラムのフォルダの「前回の残り」の印を消す処理                     | D2   |
| `mutation-keep-replaced`          | 復元で使われなくなったフォルダを消す処理                                     | D6   |
| `mutation-late-scan`              | 掃除の候補を、画面が動き始める前に決めること                                 | D1   |
| `mutation-no-keep`                | 戻った外部カラムの、進行中の削除を取りやめる処理                             | D1   |
| `mutation-ignore-unsaved`         | 切り替えを保存できていないとき、古い保存先を消さない処理                     | D7   |
| `mutation-drop-unsaved`           | 閉じたカラムを外した設定を保存できてからフォルダを消すこと（直す前のコード） | D7   |
| `mutation-retry-unsaved`          | 保存できていない間は再実行で消さないこと                                     | D7   |
| `mutation-replace-all`            | 再実行が、消せた 1 件ごとに予定から外すこと（最後に失敗した分で置き換える）  | D2   |
| `Mut_NoRowTiebreak_A2`            | gridRow が同値のときの入力順（安定ソート）                                   | A2   |
| `Mut_KeepExternalAccount_A1`      | 外部カラムの `accountId` を新しい id に合わせる処理                          | A1   |
| `Mut_SkipColCompaction_A3`        | gridCol を 1..k に詰める処理                                                 | A3   |
| `Mut_RowDescending_A5`            | gridRow を昇順で詰める処理（降順にする）                                     | A5   |
| `Mut_NoForbiddenCheck_A4`         | Rust の既存カラムとの id 衝突の検査（`forbidden_ids`）                       | A4   |

## 範囲と前提

調べた範囲（成立はこの範囲のモデルについての結果）:

- Restore: 14 手以内のすべての順序。cfg の変更 2 回、アカウント操作 2 回、復元は 1 回ずつ何度でも（手数の範囲で）
- Cleanup: フォルダ 3 個、10 手以内のすべての順序（アカウント追加・再認証・プリセットでの復活を含むシナリオ `adding-*` / `mutation-*-adding*` / `reappear-adding-*` / `mutation-forget-*` / `revive-*` / `sweep-*` / `mutation-keep-*` / `mutation-late-scan` / `mutation-no-keep` / `unsaved-*` / `mutation-*-unsaved` は 6 手以内。10 手では `verify` が 50 分でも終わらなかった）。削除の成否は毎回非決定。別の操作が割り込めるのは削除の await の間だけ
- RestorePayload: 本体＋プリセット 2 列、カラム 5 個、id 7 個、整数 4 ビット（-8..7、overflow する例は除く）。A3 は 1 列・4 カラム（列の連番は整数の個数の推論が重いため。列どうしは独立）

前提:

- 設定画面（復元の操作中）はモーダルで、復元中にカラム・全体設定は変わらない。アカウントの追加・再認証は別ウィンドウから復元中にも完了しうる
- 次の起動では、前の起動の WebKit は終わっていて、残ったフォルダは作り直されない（`init` の `leftover`）。手放した直後にアプリを閉じて起動し直す場合と `relaunch_app` の場合を、Linux の実機（デバッグ版）で 1 回ずつ確かめた
- 新しいフォルダの ID は毎回新しい。手放したフォルダが再び使われるのは、プリセットの読み込みで外部カラムが戻るときだけ（`ColumnRestore`。`revive-*` 以外のシナリオには含めない）。戻したことの知らせ（`keep`）は、カラムが戻るのと同時に届くものとする。実際は IPC の分だけ遅れ、削除の要求の直後（数ミリ秒）に戻すと順番が入れ替わりうる。そのときは、名前を変えるまでに届かなければ、閉じたときの指示どおりログイン状態が消える。起動時に読んだ予定には使用中のフォルダが紛れ込みうる（`current`。以前の版が残した場合への備え。外部カラムの分は、設定の読み込み時に外れる）
- `newId`（`crypto.randomUUID`）は既存とも互いとも重ならない（A1 の前提としてだけ置く。A4 は置かない）
- 起動時の effect と手動の再実行が同時に走る場合は扱わない（`Ready` は再実行中なら済んだものとする）
- 候補を受け取る await の間に復元が始まると、その起動では掃除しない（次の起動に回す）。D6 はこの場合を扱わない
- 保存が遅れるか失敗する場合は、再認証での切り替えとカラムを閉じる操作（`unsaved-*`）だけを扱う。`settingsSaveBlocked` は扱わない。Android のログイン状態は、フォルダと一緒に消えるものとして区別しない（消せないときに失敗を返すことは、単体テスト `external_leftovers.rs` で確かめている）
- 名前を変えた後に消せずに残ったフォルダ（`column-<ID>.deleting-*`）は、別のフォルダとして区別しない。同じフォルダの再実行と起動時の掃除が消すことは、単体テスト（`external_deletion.rs` / `external_leftovers.rs`）で確かめている

含まないもの: 自動リロード・カラム切り替えの `restoreInProgress` ガード、WebView の再生成の中身、Rust のストア層の並行保存（`verify-settings-persistence`）、退避ファイル（snapshot）の世代管理、ACL（`acl_contract.rs` の契約テストが実ファイルを全量検査している）
