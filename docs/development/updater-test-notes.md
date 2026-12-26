# アプリ更新の試験（リリースを作らずに更新を試す）

実際の GitHub Release を作らずに、または公開前の下書きリリースで、更新の検知・取得・適用を試験するための仕組み。目的に応じて次の 3 段階を使い分ける（手順: `.claude/skills/updater-test`）。

| 方式               | 何を確かめられるか                                                                  | ネットワーク                    | 実インストール |
| ------------------ | ----------------------------------------------------------------------------------- | ------------------------------- | -------------- |
| (A) UI モック      | 起動時・手動チェック → ダイアログ → 進捗 → 失敗表示の画面遷移                       | 不要                            | しない         |
| (B) ローカル配信   | 本物の更新処理（取得・署名/ハッシュ検証・インストール・再起動）。成果物は試験鍵署名 | ローカルのみ                    | する           |
| (C) 下書きリリース | (B) と同じ処理を、公開前の下書きの本物の成果物（本番鍵署名）で確かめる              | 取得時だけ GitHub（`gh`・読取） | する           |

## 仕組みの概要

- **(A) UI モック**: ビルド時の環境変数 `VITE_UPDATER_MOCK` を付けると、`createUpdater`（`src/services/updater.ts`）が偽の Updater（`src/services/mockUpdater.ts`）を返す。デスクトップ・Android 共通。差し替えるのは Updater 実装だけで、ネットワーク・署名検証・インストールは行わない。未設定・未知の値では本物の更新処理が使われ、未設定ビルドではモック分岐ごとバンドルから除去される（`dist/` に目印文字列 `mcx-updater-mock` が含まれないことを確認済み）。「このバージョンをスキップ」（9.9.9 を記録）と「しばらく表示しない（3日間）」（終了時刻を記録）は `localStorage` に残り、次回起動時は表示されない（手動チェックは記録を無視する）。「後で」は何も記録しないので次回起動時にまた表示される。記録を消すには、メイン UI の `localStorage` から `mcx_dismissedUpdateVersion` / `mcx_updateSnoozeUntil` を削除する。
- **(B) ローカル配信**: `scripts/updater-test/` の Node スクリプト（依存追加なし）が、試験用ビルドと配信を行う。本物のままなのは更新処理（取得・署名/ハッシュ検証・インストール・再起動）で、差し替えるのは取得先・公開鍵・CSP・（Android の）リリース情報取得先だけ。作業データはすべて `tmp/updater-test/`（git 管理外）に置く。
- **試験後は正式版へ戻す**: 試験用ビルドは本番と同じ `identifier`（`com.natsuyasai.multicolumnx`）で、普段使いのインストールを上書きし、設定・アカウントのデータも共有する。更新後のアプリは取得先が `localhost:8787`・公開鍵が試験用のままなので、GitHub からは二度と更新されない。重ね設定で `identifier` を変えないのは、Android ではパッケージ名が変わってしまう（Kotlin のパッケージは固定）ため。Android の debug 署名の APK はリリース署名でインストール済みのアプリに上書きできず、正式版が入っている端末では先にアンインストールが必要（データは失われる）。

## 設計判断

- **本番に影響しない構成**: 本番の `tauri.conf.json`（pubkey / endpoints / CSP）は変更せず、試験用の値は `tmp/updater-test/tauri.updater-test.conf.json`（`--config` の JSON Merge Patch）でだけ差し替える。重ね設定の内容は次のとおり。
  - endpoints: `http://localhost:8787/latest.json`
  - pubkey: 試験用の鍵
  - `dangerousInsecureTransportProtocol: true`（tauri-plugin-updater は既定で http の取得先を拒否するため）
  - CSP の `connect-src` に 8787 のオリジン 3 つを追加
- **`requireSignedVersion` は試験ビルドにも効く**: 重ね設定は `plugins.updater` のうち上に挙げたキーだけを差し替えるため、本番と同じ検証になる。署名の版は tauri-cli が書き込み、`latest.json` の `version` と違う場合や署名に版が無い場合は適用に失敗する。v0.8.6 以前の署名には版が無いので、それらの成果物を更新先として配信する試験はできない。この設定が無いと、`latest.json` の `version` だけを上げて v0.8.6 以前の正規の成果物を渡す巻き戻しを防げない。
- **本番鍵を使わない**: (B) の試験用の鍵は使い捨てで、本番の鍵（`.tauri-keys/`）は参照しない。成果物の署名は `TAURI_SIGNING_PRIVATE_KEY` で試験用の鍵を渡す。(C) は本番の**公開鍵**で本物の署名を検証するだけで、秘密鍵はどこにも要らない。
- **Android の APK URL 許可はコンパイル時に決める**: `install_apk_update` は自リポジトリの GitHub Releases の URL だけを許可する（`src-tauri/src/commands/update.rs`）。ローカル配信の `http://{localhost,127.0.0.1,10.0.2.2}:8787/download/` は cargo feature `updater-test`（既定は無効）のときだけ追加で許可する。実行時の切り替えにしないのは、本番バイナリに許可経路を残さないため。main ウィンドウ限定と sha256 検証はそのまま。
- **リリース情報の取得先**: Android は JS から GitHub Releases API を fetch するため、`VITE_UPDATER_RELEASE_API_BASE` で取得先を差し替える（`src/lib/githubRelease.ts` の `releasesApiBase()`）。Android WebView（`http://tauri.localhost`）からのクロスオリジン fetch になるため、サーバーは全応答に `Access-Control-Allow-Origin: *` を付ける。偽 GitHub Releases API は `releases/latest`（1 件）と `releases?per_page=30`（一覧。試験版 1 件だけの配列で、`draft` / `prerelease` は `false`）を返す。更新後ダイアログ（前回から今回までのリリースノート）は一覧を使う。バージョン指定の `releases/tags/v<version>` は呼び元が無くなったため配信しない（404）。
- **サーバーは LAN に公開しない**: `127.0.0.1` と `::1` だけで待ち受ける（`localhost` が IPv6 に解決される環境に対応するため）。`/download/` は成果物ディレクトリ直下のファイル名だけを受け付け、区切り文字・`..` を拒否する。
- **契約テスト**: `scripts/updater-test/productionConfig.contract.test.ts` で次の 5 点を固定している。
  - 本番の pubkey / endpoints が変わっていない
  - 平文 HTTP を許可していない
  - 署名に版が入っていることを必須にしている（`requireSignedVersion`）
  - `updater-test` が既定で無効
  - `release.yml` がモック・取得先差し替え・feature・重ね設定のいずれも使わない
- **CI の `latest.json` 書き換えは対象外**: ローカル配信は `latest.json` を `manifest.mjs` で作るため、リリース CI の書き換え（`scripts/updaterJson.mjs`。URL と、リリース本文を入れる `notes`）は通らない。(C) も `notes` より下書きの本文を優先するため、`notes` の抜けは更新ダイアログの見た目では分からない。書き換えは単体テストと、`scripts/releaseWorkflow.contract.test.ts` のワークフロー検査で確認する。

## (C) 下書きリリースでの更新試験の設計判断

- **なぜ必要か**: アプリの更新確認は `releases/latest`（デスクトップの endpoint は `releases/latest/download/latest.json`、Android は API の `latest`）だけを見るため、下書きは `latest` にならず参照できない。下書きの成果物は認証なしでは取得できない。そこで開発者の `gh` の認証で下書きを取得し、(B) のローカル配信へ載せる。
- **本番の公開鍵のまま試験する**: 下書きの成果物は本番の鍵で署名済みなので、旧版の `pubkey` を本番のまま（`tauri.conf.json` の値）にして、署名検証まで本物で確かめる。重ね設定が差し替えるのは取得先・CSP・平文 HTTP 許可だけ。旧版は成果物（`.sig`）を配布しないため、重ね設定で `bundle.createUpdaterArtifacts: false` にして**署名鍵なしでビルドできる**ようにしている（`release.yml` の AppImage ビルドに同形の前例がある）。
- **バージョンは `latest.json` の `version` だけを正とする**: 下書きのリリース名・タグ名は `0.9.3-temp-5` や `untagged-…` で、`src/lib/version.ts` の `isNewerVersion` は `-` で分割するため `0.9.3-temp-5` を 0.9.3 より新しい扱いにする。リリース名・タグ名から版を読まない。
- **`latest.json` の `url` は使わない**: 下書きの `latest.json` の `url` は CI（`rewrite-updater-json`）が公開済みの最新を指す `releases/latest/download/…` に書き換えている。そのまま使うと公開済みの版を取りに行く。ローカル配信が `release.json` から URL を自前で作る。取得した `latest.json` は配信フォルダに残さない。
- **取得の原子性**: 一時フォルダ（`tmp/updater-test/draft-staging/`）へダウンロード → 各ファイルの SHA-256 を GitHub の `digest` と照合 → `.sig` の内容を `latest.json` の署名と照合 → 配信フォルダ（`artifacts/`）をバックアップへ退避して入れ替える。どこかで失敗したら以前の配信フォルダに戻る（一時フォルダは成功・失敗とも削除）。入れ替え対象は作業フォルダ内に限る。従来の試験用成果物（`--role new`）も置き換わり、`release.json` に `source: "draft"` と `draftId` を書く。**下書き由来の配信情報は、`--role new` のビルドが引き継がない**（試験鍵署名の成果物と本番鍵署名の成果物を 1 つの配信情報に混ぜない）。
- **fail-closed**: `digest` が無い・sha256 形式でない・アップロード未完了・同じプラットフォームの成果物が複数・`latest.json` に項目があるのに成果物が無い・`.sig` が無い・署名の内容不一致・採用できる成果物が 0 件、のいずれも取得を失敗にする。成果物名のバージョン部分（`_<version>_`）は完全一致で比較する（`10.9.3` や `0.9.30` を `0.9.3` と誤認しない）。
- **最新の下書きに `latest.json` が無い場合は他の下書きへ切り替えない**: CI の作成途中の下書きを誤って掴んだのか、意図した下書きなのかを自動では判断できないため、失敗して `--release-id` の指定を案内する。
- **下書きが 0 件のときの案内**: GitHub は書き込み権限が無い利用者に下書きを返さないため、「下書きが無い」と「権限・認証が足りない」は区別できない。0 件のメッセージは認証と書き込み権限の両方の確認を案内する。
- **`gh` は読み取りだけ**: `gh api` の GET（一覧とアセットのダウンロード）しか実行しない。トークン（`GH_TOKEN` / `GITHUB_TOKEN` / `GH_ENTERPRISE_TOKEN`）の値は、エラー表示に出す前にマスクする。成果物名は `[A-Za-z0-9._-]` のみ採用し、配信フォルダ外へ書かない。
- **Android の限界**: 下書きの APK はリリース署名、旧版は debug 署名のため、上書きインストールは OS が拒否する。APK の取得・SHA-256 検証・OS のインストーラ起動までを確認範囲とする。端末に同じか新しい版が入っている場合、旧版の導入は `adb install -r -d` かアンインストールが必要。
- **更新後の取得先**: デスクトップは更新後に起動するのが下書きの本物のビルド（重ね設定なし）なので、取得先は本番に戻る。(B) では更新後も localhost に固定される点が異なる。
- **契約テスト**: 本番の `createUpdaterArtifacts` が `true` のままであること、`release.yml` が `fetch-draft` / `draft-staging` を使わないことを `productionConfig.contract.test.ts` が検査する。
