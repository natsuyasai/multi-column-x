---
name: verify-settings-persistence
description: settings.json の永続化（アトミック書き込み・直前世代 .prev・起動時の復旧・並行保存）を TLA+ モデルで形式検証する。settings_file.rs / settings.rs / lib.rs の setup と save_window_bounds / backup / extensions / ポップアップ位置の記憶（webview/popup_bounds.rs）の保存、useAppStore の saveChain を変更するとき、または設定が消える・古い値に戻る不具合を調べるときに使う。
---

# verify-settings-persistence

道具は TLA+ のモデル検査器 TLC（1.7.4、SHA-256 固定）。調べたいのが「悪い順番で処理や強制終了が起きるか」なので、コードの手順を写した小さなモデルの全順序を調べる。必要なのは Java 11 以上と Node だけ。

## 守りたい約束

| ID  | 性質                  | 約束                                                                  | 破れたときの害                             | 現状 |
| --- | --------------------- | --------------------------------------------------------------------- | ------------------------------------------ | ---- |
| P1  | `BootKeepsSettings`   | 起動時に、最後に完了した保存が読める（外的破損のあとは 1 世代前まで） | アカウント・カラム・設定が初期状態に戻る   | 成立 |
| P2  | `KillNeverBreaksMain` | 強制終了だけでは `settings.json` は壊れない                           | 起動のたびに復旧に頼ることになる           | 成立 |
| P3  | `NoStaleDisk`         | 保存がすべて終わったら、ディスクはメモリのストアと一致する            | 完了したはずの変更が、次の起動で消えている | 成立 |
| P4  | `UserSaveKept`        | 保存を受け付けたユーザーの設定は、別の書き手に巻き戻されない          | 直前の設定変更が元に戻る                   | 成立 |

## 実行

リポジトリルートで:

```sh
node .claude/skills/verify-settings-persistence/scripts/check.mjs            # 全シナリオ（2 分程度）
node .claude/skills/verify-settings-persistence/scripts/check.mjs crash-safety
```

初回は `tla2tools.jar` をリポジトリ外のキャッシュ（Windows は `%LOCALAPPDATA%\mcx-tla`、他は `~/.cache/mcx-tla`）へダウンロードする。

| 終了コード | 意味                                                       |
| ---------- | ---------------------------------------------------------- |
| 0          | すべて記録どおり（P1〜P4 は成立）                          |
| 1          | `UNEXPECTED`。記録と違う結果がある                         |
| 2          | 実行できない（Java・ダウンロード・モデルの文法）           |
| 3          | 記録どおりだが `STALE`。対象コードが変わったので確認が必要 |

**終了コード 0 は「コードが正しい」ではない。** モデルの範囲で成立しただけで、含まないものは下記「範囲と前提」にある。

TLC の結果は、毎回 pstack の `/statechart` で読む。違反は最短の経路が平易な言葉で示され、成立した場合は状態の移り変わりが図になる。入力に使う spec / cfg と TLC の jar の場所は、`check.mjs` の出力の末尾に出る。

## 自分の変更が対象か

`coverage.json` の `files` を変えたら対象。`check.mjs` は `syncCommit` からの差分（未コミットを含む）を `STALE` として出す。**モデルはコードを読まない。** STALE が出たら、下の対応表で今のコードとモデルを突き合わせる。突き合わせずに「成立」と報告しない。

1. `git diff <syncCommit> -- <STALE のファイル>` を読む
2. 対応表の関数が変わっていなければ、モデルは変えなくてよい
3. 手順の追加・削除・順序・ロックの範囲・条件が変わっていれば、`model/SettingsPersistence.tla` のアクションを**今のコードどおりに**直す。新しい書き手が増えたら `Writers` に足す
4. `check.mjs` を実行し、結果を `/statechart` で読む
5. 突き合わせと実行が済んでから、コードをコミットし、`coverage.json` の `syncCommit` をそのコミットへ進める。確認していないコミットへは進めない

## コードとモデルの対応

| コード（関数）                                              | アクション                                             |
| ----------------------------------------------------------- | ------------------------------------------------------ |
| `settings_file.rs` `change_then_save` の `SAVE_LOCK.lock()` | `Lock`（解放は `Commit`）                              |
| `settings.rs` `save_settings` の `change`（`store.set`）    | `UserStoreSet`（`SAVE_LOCK` の**内側**）               |
| `src/store/useAppStore.ts` `saveSettings` の `saveChain`    | `user` の書き手が 1 つだけであること                   |
| `lib.rs` `save_window_bounds` の `change`（`store.get`）    | `BoundsStoreGet`（同上）                               |
| 同（`merge_window_bounds` と `store.set`）                  | `BoundsStoreSet`（同上）                               |
| `extensions/store.rs` `save` の `store.set`                 | `ExtStoreSet`（ロックの外。書き手が 1 つだけの別キー） |
| `webview/popup_bounds.rs` の記憶の `store.set`              | `PopupStoreSet`（同上）                                |
| `settings_file.rs` `write_store` の `store.entries()`       | `Entries`（`SAVE_LOCK` の**内側**）                    |
| `write_settings_atomically` の `is_valid_settings_bytes`    | `CheckMain`                                            |
| 同 `fs::copy(main, prev)`                                   | `CopyPrevTruncate` → `CopyPrevFinish`                  |
| `atomic_write_with` の作成・書き込み・`sync_all`            | `WriteTmp`                                             |
| 同 `fs::rename`                                             | `Rename`                                               |
| `recover_settings_file` の検査                              | `Inspect`                                              |
| 同 `fs::copy(prev, main)`                                   | `RestoreTruncate` → `RestoreFinish`                    |
| `lib.rs` `setup`（復旧 → ストア生成）と `load_settings`     | `BuildStore`                                           |
| `lib.rs` `settings_store_builder`（終了時の保存を止める）   | `Exit`（何も書かずに終わる）                           |

## 記録済みの指摘

順序はモデル上で到達できることを示したもの。作成時に一時テストで、順序を手で固定して実関数（`write_settings_atomically`、`merge_window_bounds`。ストアは JSON 値で代用）を呼び、古い内容がディスクに残ること・ユーザーの設定が戻ることを再現した。実機では再現しておらず、起きる頻度も測っていない。書き手は別々のスレッドで動きうる（`save_settings` と拡張機能の保存は async コマンド、`save_window_bounds` とポップアップ位置の記憶はウィンドウイベント）。

1. **修正済み / P3 / 拡張機能の保存と通常の保存**（`finding-stale-ext`。今は `expect: null`）
   修正前は、`save_settings` がストアの写し（`entries()`）を取る → 拡張機能の保存が値を入れ、写しを取り、ロックしてファイルを書く → `save_settings` があとからロックし、古い写しで上書きする、という順序で拡張機能の変更がディスクから消えた。`save_store_atomically` が写しを `SAVE_LOCK` の内側で取るよう直した（`settings_file.rs` の契約テスト `ストアの写しは排他の内側だけで取る` が検査する）。シナリオは同じ定数のまま、直ったことの確認として残す。
2. **修正済み / P3 / ウィンドウ位置の保存と通常の保存**（`finding-stale-bounds`。今は `expect: null`）
   同じ形で、`save_window_bounds` の書いた内容が古い写しで上書きされていた。1 と同じ修正で直った。
3. **修正済み / P4 / ウィンドウ位置の保存がユーザーの設定を巻き戻す**（`finding-bounds-reverts-user`。今は `expect: null`）
   修正前は、`save_window_bounds` が `appSettings` を読む → `save_settings` が新しい設定をストアへ入れる → `save_window_bounds` が読んだ古い設定にウィンドウ位置を足して書き戻す、という順序で起こりえた。`appSettings` の読み取りと変更を `change_and_save_store` の `change` に入れ、`SAVE_LOCK` の内側で行うよう直した（`settings_file.rs` の `設定を読んで書き戻す間に保存された変更は巻き戻されない` が、割り込みを固定して確かめる）。

当てはまる OS: P4 はデスクトップだけで、ウィンドウ位置を保存する場面（メインウィンドウを閉じるときの `CloseRequested`・再起動の `relaunch_app`・更新のインストール前の `save_window_state`）が対象（Android の書き手はユーザー設定の保存だけをこのモデルで扱う）。P1・P2 は全 OS が対象。

`concurrent-popup` は、ポップアップの位置とサイズの記憶（トップレベルの別キー `popupWindowBounds` へ `store.set` → `save_store_atomically`。`appSettings` は読まない。デスクトップだけ）とユーザー設定の保存が並行しても P3・P4 が成立することを確かめる。

`all-properties` は、障害も含めて P1〜P4 がすべて成立することを確かめる。

4. **修正済み / P2 / 終了時のプラグインの書き込み**（`mutation-plugin-exit-save`）
   ストアプラグインは `RunEvent::Exit` で `settings.json` を `fs::write` し直していた。当初のモデルにこの書き手が無く、見逃していた。`serialize` を必ず失敗させて止めた。テスト `終了イベントが起きても設定ファイルは書き換わらない`（`lib.rs`）が実際の終了イベントで確かめる。

## 本物の不具合かモデルの誤りか

- `UNEXPECTED` が出たら、`check.mjs` が出す手順を対応表で関数に読み替え、**1 手ずつコード上で可能か**を確かめる
- ある手がコードでは起こせない（同じロックの中、同じスレッド、呼ばれる順が固定）なら、モデルの誤り。モデルをコードに合わせる
- すべての手が可能なら不具合。強制的にその順で実関数を呼ぶ一時テストか実機で再現し、経路をそのまま報告する
- 通すために性質を弱めたり、前提を足したり、定数を小さくしたりしない

## 検査できることを確かめる壊し

`mutation-*` は、コードの守りを外した版で違反が出ることを毎回確かめる。

| シナリオ                    | 外した守り                                           | 違反 |
| --------------------------- | ---------------------------------------------------- | ---- |
| `mutation-skip-valid-check` | `prev` へコピーする前の main の正常性チェック        | P1   |
| `mutation-direct-write`     | tmp + rename（main へ直接書く）                      | P2   |
| `mutation-no-prev-restore`  | 復旧での `prev` からのコピー                         | P1   |
| `mutation-unlocked-change`  | `appSettings` の読み取りと変更を排他の内側で行うこと | P4   |
| `mutation-plugin-exit-save` | 終了時のストアプラグインの書き込みの停止             | P2   |

## 範囲と前提

調べた範囲: ユーザー設定の保存 3 回（直列）、拡張機能の保存 1 回、ウィンドウ位置の保存 1 回、ポップアップ位置の記憶 1 回、強制終了 2 回、通常の終了 1 回、外的破損 1 回のあらゆる順序（`hypothetical-fix` は通常の終了を除く）。`finding-*` はより小さい定数。成立はこの範囲のモデルについての結果。

前提:

- `fs::rename` は不可分。ファイルシステムの実挙動は確認していない
- 電源断は扱わない（プロセスの強制終了だけ）
- 通常の終了では、途中だった保存はその時点で打ち切られる
- 読み取り・書き込み・コピーはエラーにならない（容量不足や、他のプロセスによる占有などは扱わない。起動時に読み取れないときの `Unreadable` と書き込みの停止は `settings_file.rs` のテストで確かめる）
- 外的破損は、`prev` が無事で保存の最中でないときだけ起きる。破損と強制終了が重なって両方失う場合は扱わない

含まないもの:

- `apply_restore`（保存失敗時のメモリの巻き戻しを含む）、`extensions::store::load` の破損値退避
- `backup_broken_file` の退避ファイル、スキーマが合わないときの `backup_invalid_settings`、`settingsSaveBlocked`
- `save_settings` がフロントの持つ古い `windowBounds` を書き戻す順序（P4 はユーザーの設定だけを見る）
- Android の Kotlin 側
