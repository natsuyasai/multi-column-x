---
name: updater-test
description: "リリースを作らずに、または公開前の下書きリリースで、アプリ更新を試験する（VITE_UPDATER_MOCK による UI モックと、scripts/updater-test/ のローカル配信 + cargo feature updater-test で本物の更新処理を試す。下書きリリースの本物の成果物は gh で取得して試す）。更新まわり（updater.ts / useAppUpdater.ts / update.rs / APK 自己更新）を変更したとき、リリース前試験の更新項目、下書きを公開する前の更新確認で使う"
---

# アプリ更新の試験 (updater-test)

仕組みと設計判断は `docs/development/updater-test-notes.md` を参照。

## (A) UI モック

元のノート: docs/development/updater-test-notes.md「(A) UI モック」

リリースを作らずに更新ダイアログの画面遷移（検知・進捗・失敗表示）を VITE_UPDATER_MOCK で試す手順

ビルド時の環境変数 `VITE_UPDATER_MOCK` を付けると、`createUpdater`（`src/services/updater.ts`）が偽の Updater（`src/services/mockUpdater.ts`）を返す。デスクトップ・Android 共通。

| 値              | 挙動                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `available`     | 更新 9.9.9 を検出。適用すると進捗 5 段 → インストール中 → 再起動中（実際には何もしない。「再起動中」は約 3 秒表示した後、初期表示へ戻る） |
| `none`          | 「最新です」                                                                                                                              |
| `check-error`   | 確認に失敗                                                                                                                                |
| `install-error` | 検出後、適用の途中で失敗                                                                                                                  |
| `slow-progress` | 進捗が 20 段 × 1 秒でゆっくり進む                                                                                                         |

```powershell
$env:VITE_UPDATER_MOCK="available"; pnpm tauri:dev
```

```bash
VITE_UPDATER_MOCK=available pnpm tauri:dev
```

- 起動時の自動チェックはカラム復元後（`useAppUpdater` の `ready`）に走る。「このバージョンをスキップ」「しばらく表示しない（3日間）」を押すと `localStorage` に記録され、次回起動時は表示されない（「後で」は記録しないので表示される）。手動チェック（設定画面）は記録を無視する。
- 未設定・未知の値では本物の更新処理が使われる。未設定ビルドではモック分岐ごとバンドルから除去される（`dist/` に目印文字列 `mcx-updater-mock` が含まれないことを確認済み）。

## (B) ローカル配信

元のノート: docs/development/updater-test-notes.md「(B) ローカル配信」（共通の準備・デスクトップ・Android・異常系）

ローカル配信サーバーで本物の更新処理（取得・署名/ハッシュ検証・インストール・再起動）を試験する手順

`scripts/updater-test/` の Node スクリプト（依存追加なし）で、試験用ビルドと配信を行う。作業データはすべて `tmp/updater-test/`（git 管理外）に置く。

| ファイル                       | 役割                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `setup.mjs`                    | 試験用の署名鍵を `tmp/updater-test/keys/` に生成（`tauri signer generate`、パスワード無し）                                        |
| `build.mjs`                    | 重ね設定（`--config`）を生成して試験用ビルド。`--role new` は成果物を `tmp/updater-test/artifacts/` に集めて `release.json` を書く |
| `server.mjs`                   | ポート 8787 で `latest.json`・偽 GitHub Releases API・成果物を配信                                                                 |
| `overlay.mjs` / `manifest.mjs` | 重ね設定・配信内容を作る純粋関数                                                                                                   |

#### 共通の準備

```bash
pnpm updater-test:setup
```

#### デスクトップ（Windows / Linux AppImage）

> **注意**: 試験用ビルドは本番と同じ `identifier`（`com.natsuyasai.multicolumnx`）で、普段使いのインストールを上書きし、設定・アカウントのデータも共有する。更新後のアプリは取得先が `localhost:8787`・公開鍵が試験用のままなので、GitHub からは二度と更新されない。試験後は GitHub Releases から正式版をインストールし直すこと。重ね設定で `identifier` を変えないのは、Android ではパッケージ名が変わってしまう（Kotlin のパッケージは固定）ため。

1. 旧版（現行バージョン）を試験設定でビルドしてインストールする。

   ```bash
   pnpm updater-test:build --target windows --role old
   ```

   Linux は `--target linux`。旧版は `src-tauri/target/release/bundle/{nsis,appimage}/` に出力される。

2. 新版（現行より大きいバージョン）をビルドして配信ディレクトリに集める。

   ```bash
   pnpm updater-test:build --target windows --role new --version <x.y.z>
   ```

3. 配信サーバーを起動する。

   ```bash
   pnpm updater-test:serve
   ```

4. 旧版を起動し、更新ダイアログから更新する（設定画面の手動チェックでも可）。

Windows と Linux の成果物は同じバージョンなら 1 つの `release.json` にマージされる（別マシンでビルドした場合は `tmp/updater-test/artifacts/` をコピーしてサーバーを起動する）。バージョンが変わると他プラットフォームの項目は破棄される。

#### Android

> **注意**: debug 署名の APK は、リリース署名でインストール済みのアプリに上書きできない。正式版が入っている端末では先にアンインストールが必要で、そのアプリのデータは失われる。試験後は正式版をインストールし直すこと。

1. 旧版の debug APK をビルドしてインストールする（試験用ビルドは cargo feature `updater-test` 付き・debug ビルドで行う。debug は平文 HTTP が許可されている）。

   ```bash
   pnpm updater-test:build --target android --role old
   ```

2. 新版をビルドする（同じマシンの debug 署名で、versionCode が上がる版にする必要がある）。

   ```bash
   pnpm updater-test:build --target android --role new --version <x.y.z>
   ```

3. サーバーを起動し、端末からつなぐ。
   - 実機: `adb reverse tcp:8787 tcp:8787`（端末の `localhost:8787` が PC に転送される）
   - エミュレータ: ビルド時に `--emulator` を付ける（取得先が `http://10.0.2.2:8787` になる）

   ```bash
   pnpm updater-test:serve
   ```

4. 旧版で更新を実行し、OS のインストーラが起動することを確認する。

`build.mjs` は Android ビルドの前に `src-tauri/gen/android/app/tauri.properties`（tauri-cli がバージョンから versionCode を書き戻す）を退避し、終了後に復元する。

#### 異常系

- **APK ハッシュ不一致**: `node scripts/updater-test/server.mjs --bad-digest` で、APK の digest を不一致値にして配信する → インストーラが起動しないこと。
- **署名不一致（デスクトップ）**: 別の鍵で署名した成果物を配信する。例: `tmp/updater-test/keys/` を退避して `updater-test:setup` で鍵を作り直し、新版だけビルドし直す（旧版は元の鍵の公開鍵を持つ）→ 適用失敗が表示され旧版のまま動作すること。

## (C) 下書きリリースでの更新試験

元のノート: docs/development/updater-test-notes.md「(C) 下書きリリースでの更新試験の設計判断」

公開前の下書きリリースの**本物の成果物（本番の署名鍵で署名済み）**に対して、更新の検知・取得・署名検証・インストール（Android はインストーラ起動まで）を自分の環境だけで試験する。アプリの更新確認は公開済みの最新リリース（`releases/latest`）しか見ないため、下書きは通常の経路では試せない。

| ファイル                                             | 役割                                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch-draft.mjs`（`pnpm updater-test:fetch-draft`） | `gh` で下書きの `latest.json` と成果物だけを取得し、ハッシュ・署名を検証して `tmp/updater-test/artifacts/` を入れ替える。失敗時は以前の内容を変えない |
| `build.mjs --role old --draft`                       | 更新の公開鍵は本番のまま、取得先だけローカル配信にした旧版を作る（署名鍵は不要）                                                                      |
| `server.mjs`                                         | (B) と同じ配信サーバー。`release.json` に `source: "draft"` があれば起動ログに下書き ID を出す                                                        |

#### 手順

1. 認証を確認する（GitHub は書き込み権限が無い利用者に下書きを返さないため、リポジトリへの書き込み権限のあるアカウントで認証されている必要がある）。

   ```bash
   gh auth status
   ```

2. 下書きを取得する。既定は作成日時が最も新しい下書き。複数ある場合は ID を指定する（ID は GitHub の下書きの URL 末尾または `gh api repos/natsuyasai/multi-column-x/releases` で分かる）。

   ```bash
   pnpm updater-test:fetch-draft
   pnpm updater-test:fetch-draft --release-id <ID>
   ```

   - バージョンは下書きの `latest.json` の `version` だけを正とする（リリース名・タグ名の `0.9.3-temp-5` のような表記は使わない）。
   - 取得するのは Windows のインストーラ・Linux の AppImage（と各 `.sig`）・Android の APK だけ。`.deb` と `install.sh` は取得しない。

3. 旧版をビルドしてインストールする。**`--version` は必須で、下書きより小さい版**にする（下書きと同じ版では更新が検知されない）。

   ```bash
   pnpm updater-test:build --target windows --role old --draft --version <下書きより小さい版>
   ```

   Linux は `--target linux`、Android は `--target android`（実機は `adb reverse tcp:8787 tcp:8787`、エミュレータは `--emulator`）。Android は端末に同じか新しい版が入っている場合 `adb install -r -d <apk>` かアンインストールが必要。

4. 配信サーバーを起動する（取得をやり直したらサーバーも起動し直す。サーバーは `release.json` を起動時に 1 回だけ読む）。

   ```bash
   pnpm updater-test:serve
   ```

5. 旧版を起動し、更新ダイアログまたは設定画面の手動チェックで更新する。

#### 確認できる範囲と注意

- **デスクトップ**: 検知 → 本番の公開鍵での署名検証 → インストール → 再起動まで本物の成果物で確認できる。更新後に起動するのは下書きの本物のビルド（CI が重ね設定なしで作ったもの）なので、取得先は本番の GitHub Releases に戻っている（(B) のように localhost に固定されない）。旧版は普段使いのインストールと同じ `identifier` で上書きされるため、データは共有される（旧版は現行ソースのバージョン表記だけを下げたもので、設定データの形式は現行と同じ）。
- **Android**: 下書きの APK はリリース署名、旧版は debug 署名のため、APK のダウンロード・SHA-256 検証・OS のインストーラ起動までが確認範囲で、最終的な上書きインストールは OS が署名不一致で拒否する。エミュレータで試すときの注意:
  - 旧版のビルドを短くするには `tauri android build --debug --apk --target x86_64 --features updater-test --config tmp/updater-test/tauri.updater-test.conf.json` を直接実行してもよい（`VITE_UPDATER_RELEASE_API_BASE=http://10.0.2.2:8787` を環境変数に渡し、`tauri.properties` を退避・復元する。重ね設定は `--draft` で一度ビルドして作る）。ビルドで `generated/*.kt` の import 順が書き換わることがあるので、`git checkout` で戻す（コミットしない）。
  - 初回の「更新する」は、OS の「不明なアプリのインストール」の許可が無いとその設定画面を開く。許可（端末側の設定。`adb shell appops set <package> REQUEST_INSTALL_PACKAGES allow`）してから、もう一度ダイアログの「更新する」を押す。試験後は `appops set … default` で戻す。
  - OS のインストーラが出た後に Google Play プロテクトが「アプリのスキャン」を促す場合がある。アプリを Google に送信しないよう「アプリをインストールしない」を選ぶ（インストーラの起動までで目的は果たしている）。
  - 既に開発ビルドが入っているエミュレータでは、試験前に `adb pull` で元の APK を退避しておき、試験後に `adb install -r -d` で戻す。Git Bash から `adb` に端末側のパス（`/sdcard/…`）を渡すときは `MSYS_NO_PATHCONV=1` が必要（ホスト側のパスは `D:\temp\…` の Windows 形式で渡す）。
- **署名不一致の異常系**: 下書き経由では作れない（取得時に弾く）。旧版（本番の公開鍵）に対して (B) の試験鍵署名の新版（`--role new`）を配信して確認する。`--role new` は下書き由来の配信情報を引き継がず作り直す。
- **取得エラー**: 下書きが 0 件のときは「認証と権限を確認」と表示される（認証不足と下書き無しは区別できない）。最新の下書きがまだ作成中（`latest.json` 無し）のときは他の下書きへ切り替えず失敗する。その場合は完成した下書きの ID を指定する。
