# 設定ファイルの破損耐性ノート

Android でアプリ起動直後〜ページ読み込み中に kill すると、アカウント・カラム・設定がすべて初期状態に戻る問題への対策（`settings.json` のアトミック書き込み・起動時の検査と復旧）に関する設計判断・不採用案・落とし穴を記録する。

## 原因

1. アカウント・カラム・設定は `tauri-plugin-store` の `settings.json` の `appSettings` 1キーに入っている。
2. プラグインの `Store::save` は `fs::write`（truncate してから書く非アトミック書き込み）。書き込み中に kill されると空/途中で切れた JSON が残る。
3. プラグインはストア生成時の読み込みエラーを握りつぶす（空のキャッシュになる）。
4. `load_settings` は `appSettings` キーが無ければ初回起動扱い。壊れたファイルは通知も退避もなく初期状態で起動し、次の保存で空設定が正式データとして上書きされていた。

## 設計

プラグインの `Store` はメモリ上のキャッシュ/リーダーとして残し、ディスクへの書き込みだけを自前のアトミック書き込みに置き換える。読み出し側（`app.store("settings.json")`）は無変更。

- `setup` 冒頭で `recover_settings_file` → `SettingsRecoveryState` を manage → `settings_store_builder(...).build()` の順に実行する。**順序が重要**: ストア生成前に直さないと、壊れたファイルをプラグインが握りつぶして読む。
- **プラグインからの書き込みは2経路とも止める**（`lib.rs` の `settings_store_builder`）。止めないとアトミック化と `SAVE_LOCK` をすり抜ける。
  - 自動保存: `disable_auto_save()`。
  - 終了時の保存: プラグインは `RunEvent::Exit` で登録済みの全ストアに `save()`（`fs::write`）を呼び、`disable_auto_save()` では止まらない。必ず `Err` を返す `serialize` を渡し、書き込みの手前で失敗させる。読み込み（`deserialize`）と自前の保存（`entries()`）は `serialize` を使わないので影響しない。プラグインは終了のたびに保存の失敗を `tracing` へ出すが、異常ではない（Windows のデバッグビルドで確かめた範囲では、アプリのログには出ない）。
- 保存は `write_settings_atomically`: 現在の main が正常な JSON オブジェクトなら `settings.json.prev` へコピー（直前世代）→ `settings.json.tmp` へ書き込み → `sync_all` → `rename`。
- `save_settings` と desktop の `save_window_bounds`、拡張機能の保存などが並行しても一時ファイルが衝突しないよう、`save_store_atomically` が `SAVE_LOCK` を取る。`Store::save` を直接呼ぶ箇所を作らないこと。
- **ストアの写し（`store.entries()`）は `SAVE_LOCK` の内側で取る**。外で取ると「A が写しを取る → B が値を入れて写しを取り、書き込む → A があとからロックして古い写しで上書きする」という順序が起こり、B の変更（拡張機能の設定・ウィンドウ位置など、別キーの値）がディスクから消える。TLA+ モデル（`.claude/skills/verify-settings-persistence`）の `finding-stale-ext` / `finding-stale-bounds` で見つかった。ロック内で取れば、後からロックした側は先に書いた側の変更を含む最新の写しを書く。写しの取得はメモリ上の複製だけなのでロック保持時間はほぼ変わらない。`settings_file.rs` の契約テスト（`ストアの写しは排他の内側だけで取る`）が検査する。
- **`appSettings` の読み取りと `store.set` は `change_and_save_store` の `change` の中（`SAVE_LOCK` の内側）で行う**。設定の保存・終了時のウィンドウ位置・復元が同じキーを丸ごと置き換えるので、外で行うと、読んでから書き戻すまでに入った保存を巻き戻す（`finding-bounds-reverts-user`）。保存に失敗したときの巻き戻し（`apply_restore`）も同じ排他の中で行う。外だと、失敗して取り消すはずの復元内容を、並行した別の保存がディスクへ書いてしまう。
  - 書き手が 1 つだけの別キー（拡張機能・ポップアップの位置）の `store.set` は、ロックの外でよい（入れた後に必ず `save_store_atomically` を呼ぶので、その保存かそれより後の保存が最新を書く）。
  - `save_settings` は保存に失敗してもストアを巻き戻さない。利用者の最新の設定なので、次に成功した保存で書かれるほうがよい。
- **二重起動を防ぐ**（デスクトップ。`tauri-plugin-single-instance`）。`SAVE_LOCK` はプロセス内の排他なので、2つ起動すると、後から保存した方が古い設定全体で上書きし、追加したアカウントやカラムが消える。2つ目のプロセスは既存のメインウィンドウを前面に出して終わる。
  - **最初のプラグインとして登録する**。2つ目のプロセスはプラグインの初期化で終わるため、`setup`（復旧・ストア生成）には到達しない。
  - 判定は identifier 単位。開発ビルドや試験ビルドもインストール版と同じ identifier とデータを使うので、**同時には起動できない**（後から起動した方は、起動中のウィンドウを前面に出して終わる）。
  - メインを閉じた後にほかのウィンドウが残ると、プロセスが残って起動し直せなくなる。独立ウィンドウを新設したら `windows_to_close_on_main_exit`（`lib.rs`）の対象に加える。
  - 再起動: tauri の再起動は、検出を解除してから新プロセスを起動する。AppImage の再起動だけは自前で解除する（[linux-webview-notes.md](linux-webview-notes.md) の「AppImage の再起動」）。
  - Linux で D-Bus のセッションバスに接続できない環境では検出できず、従来どおり起動する。
- 復旧結果は `load_settings` が1回だけ `take()` する。`Unrecoverable` のときだけ既定値＋`loadFailed: true`＋`backupPath` を返し、フロントの既存通知（`useAppStore` の `settingsLoadNotice`。文言は `messages:settings.loadFailed.*`）を流用する。退避ファイル名は既存の `backup_file_name` を再利用する。

### 復旧ロジック

| main                 | prev            | 動作                                               | 結果            |
| -------------------- | --------------- | -------------------------------------------------- | --------------- |
| 存在しない           | -               | 何もしない（初回起動。意図的な削除もリセット扱い） | `Healthy`       |
| 正常                 | -               | 何もしない                                         | `Healthy`       |
| 壊れている（空含む） | 正常            | main を退避 → prev を main へコピー                | `Restored`      |
| 壊れている（空含む） | 無い/壊れている | main を退避。main は触らない                       | `Unrecoverable` |
| 読み取れない         | -               | 何もしない                                         | `Unreadable`    |
| 壊れている（空含む） | 読み取れない    | 何もしない                                         | `Unreadable`    |

「正常」= JSON としてパースでき、トップレベルがオブジェクト。退避に失敗しても起動は継続する（`backup_path: None`）。

「読み取れない」= 短い再試行（合計 1 秒以内）の後も `NotFound` 以外のエラー（他のプロセスの占有など）。中身は正常かもしれないので「壊れている」とは区別する（以前は同じ扱いで、正常な設定を `.prev` で上書きしえた）。このときは次の 2 つで上書きを防ぐ。

- `load_settings` が Err を返し、フロントの保存ガード（`settingsSaveBlocked`）が働く。画面の再読み込みでも同じ結果になるよう、復旧結果を取り出す前に判定する。
- `save_store_atomically` / `change_and_save_store` が保存を断る（`block_writes_if_unreadable`）。このときのストアは空なので、書き出すと正常なファイルを失う。終了時のプラグインの保存は、上記のとおり登録時の `serialize` で常に止めている。`block_writes_if_unreadable` はさらに、同じ止め方のストアへ差し替える（登録のしかたが変わっても、空の内容で上書きしないための二重の守り）。`Store::close_resource` は使えない（登録も消え、次の `app.store()` が自動保存つきのストアを作り直す）。

## 判断記録

- **親ディレクトリの fsync は unix のみ best-effort**: `rename` 後に親ディレクトリを `sync_all` する（Android は unix 扱い）。失敗しても保存は成功扱い（`log::warn!` のみ）。Windows はディレクトリを開いて同期できないため cfg で除外。目的はプロセス kill への耐性で、電源断までの完全な耐性は目的外。
- **`.prev` 復元は通知しない**: 直前世代からの復元（`Restored`）は `log::warn!` のみ。ユーザーのデータは直前の保存時点まで残っており、通知しても取れる行動が無いため。
- **フロントの保存ガード**: `load_settings` の IPC 自体が例外を投げた場合、既定状態のまま進んで保存すると保存済みの設定を空で上書きしてしまう。`settingsSaveBlocked` を立てて保存を止め、通知を出す（再起動まで解除しない）。`loadFailed: true`（バックエンドが退避済み）は保存してよい。`saveSettings` は実行時点のフラグで判定する。
- **ウィンドウ位置だけの `appSettings` は新規インストールとして読む**: デスクトップで新規インストール後に操作せず閉じると、終了時の `save_window_bounds` だけが走り、`{"globalSettings":{"windowBounds":{x,y,width,height}}}` だけが残る。`parse_stored_settings` はこの形を、旧設定の移行・補完より**前**に厳密に（キーが 1 つでも違えば対象外）判定し、`AppSettingsData::default()` に位置だけを入れて返す。移行・補完の後に判定すると、「保存済みの設定にキーが無い = 以前の版からの更新」とみなす補完が新規インストールに混ざる。それ以外の欠けた設定は従来どおり退避して通知する。

## 不採用案

- `.bak` コピーのみで `fs::write` は残す案: 自動保存の書き込みが非アトミックのまま残り、壊れる頻度自体が下がらない。
- 終了時に既定値の全体を保存する案（ウィンドウ位置だけの設定を作らない）: すでにこの形のファイルを持つ環境を直せない。その版の既定値が固定されて残り、後の版が新規インストールを「以前の版からの更新」と誤認するもとにもなる。
- `AppSettingsData` の `accounts` / `columns` に serde の既定値を付ける案: 壊れて項目が欠けた設定まで読み込み成功になり、退避と通知が行われない。
- プラグインを捨てて自前ストアへ全面移行する案: 読み出し側の変更範囲が大きく、目的に対して過剰。

## 落とし穴

- 保存済みの `appSettings` を `AppSettingsData` へ変換するときは必ず `parse_stored_settings` を通す（直接変換すると、上記のウィンドウ位置だけの設定を扱えない）。
- `StoreBuilder` の登録を `recover_settings_file` より前、または他の `app.store("settings.json")` より後にしない。
- `store.set` の後は必ず `save_store_atomically` を呼ぶ（自動保存も終了時の保存も止めてある）。呼び忘れた変更は次の起動で消える。
- `tauri-plugin-store` を更新したら、テスト `終了イベントが起きても設定ファイルは書き換わらない` が通ることを確かめる（`serialize` の失敗で書き込みに進まないことは、プラグインの実装に依存している）。
- `write_store` の `store.entries()` を `SAVE_LOCK` の外で呼ばない（並行保存で別キーの変更が消える。上記「設計」参照）。
- Android でも `tauri::Manager` が必要（`lib.rs` で cfg 無しに import している）。
- Rust のテスト関数名に ASCII 大文字を含めない（clippy `non_snake_case`）。
- 実機（Android）での kill 耐性は手動確認が必要（起動直後〜ページ読み込み中の強制終了を繰り返し、設定が残ること）。
