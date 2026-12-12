# アプリ更新の試験（リリースを作らずに更新を試す）

実際の GitHub Release を作らずに、更新の検知・取得・適用を試験するための仕組み。目的に応じて次の 2 段階を使い分ける（手順: `.claude/skills/updater-test`）。

| 方式             | 何を確かめられるか                                              | ネットワーク | 実インストール |
| ---------------- | --------------------------------------------------------------- | ------------ | -------------- |
| (A) UI モック    | 起動時・手動チェック → ダイアログ → 進捗 → 失敗表示の画面遷移   | 不要         | しない         |
| (B) ローカル配信 | 本物の更新処理（取得・署名/ハッシュ検証・インストール・再起動） | ローカルのみ | する           |

## 仕組みの概要

- **(A) UI モック**: ビルド時の環境変数 `VITE_UPDATER_MOCK` を付けると、`createUpdater`（`src/services/updater.ts`）が偽の Updater（`src/services/mockUpdater.ts`）を返す。デスクトップ・Android 共通。差し替えるのは Updater 実装だけで、ネットワーク・署名検証・インストールは行わない。未設定・未知の値では本物の更新処理が使われ、未設定ビルドではモック分岐ごとバンドルから除去される（`dist/` に目印文字列 `mcx-updater-mock` が含まれないことを確認済み）。「後で」を押したバージョン（9.9.9）は `localStorage` に見送り記録され、次回起動時は表示されない（手動チェックは見送り記録を無視する）。
- **(B) ローカル配信**: `scripts/updater-test/` の Node スクリプト（依存追加なし）が、試験用ビルドと配信を行う。本物のままなのは更新処理（取得・署名/ハッシュ検証・インストール・再起動）で、差し替えるのは取得先・公開鍵・CSP・（Android の）リリース情報取得先だけ。作業データはすべて `tmp/updater-test/`（git 管理外）に置く。
- **試験後は正式版へ戻す**: 試験用ビルドは本番と同じ `identifier`（`com.natsuyasai.multicolumnx`）で、普段使いのインストールを上書きし、設定・アカウントのデータも共有する。更新後のアプリは取得先が `localhost:8787`・公開鍵が試験用のままなので、GitHub からは二度と更新されない。重ね設定で `identifier` を変えないのは、Android ではパッケージ名が変わってしまう（Kotlin のパッケージは固定）ため。Android の debug 署名の APK はリリース署名でインストール済みのアプリに上書きできず、正式版が入っている端末では先にアンインストールが必要（データは失われる）。

## 設計判断

- **本番に影響しない構成**: 本番の `tauri.conf.json`（pubkey / endpoints / CSP）は変更せず、試験用の値は `tmp/updater-test/tauri.updater-test.conf.json`（`--config` の JSON Merge Patch）でだけ差し替える。重ね設定の内容は次のとおり。
  - endpoints: `http://localhost:8787/latest.json`
  - pubkey: 試験用の鍵
  - `dangerousInsecureTransportProtocol: true`（tauri-plugin-updater は既定で http の取得先を拒否するため）
  - CSP の `connect-src` に 8787 のオリジン 3 つを追加
- **本番鍵を使わない**: 試験用の鍵は使い捨てで、本番の鍵（`.tauri-keys/`）は参照しない。成果物の署名は `TAURI_SIGNING_PRIVATE_KEY` で試験用の鍵を渡す。
- **Android の APK URL 許可はコンパイル時に決める**: `install_apk_update` は自リポジトリの GitHub Releases の URL だけを許可する（`src-tauri/src/commands/update.rs`）。ローカル配信の `http://{localhost,127.0.0.1,10.0.2.2}:8787/download/` は cargo feature `updater-test`（既定は無効）のときだけ追加で許可する。実行時の切り替えにしないのは、本番バイナリに許可経路を残さないため。main ウィンドウ限定と sha256 検証はそのまま。
- **リリース情報の取得先**: Android は JS から GitHub Releases API を fetch するため、`VITE_UPDATER_RELEASE_API_BASE` で取得先を差し替える（`src/lib/githubRelease.ts` の `releasesApiBase()`）。Android WebView（`http://tauri.localhost`）からのクロスオリジン fetch になるため、サーバーは全応答に `Access-Control-Allow-Origin: *` を付ける。偽 GitHub Releases API は `releases/latest`（1 件）と `releases?per_page=30`（一覧。試験版 1 件だけの配列で、`draft` / `prerelease` は `false`）を返す。更新後ダイアログ（前回から今回までのリリースノート）は一覧を使う。バージョン指定の `releases/tags/v<version>` は呼び元が無くなったため配信しない（404）。
- **サーバーは LAN に公開しない**: `127.0.0.1` と `::1` だけで待ち受ける（`localhost` が IPv6 に解決される環境に対応するため）。`/download/` は成果物ディレクトリ直下のファイル名だけを受け付け、区切り文字・`..` を拒否する。
- **契約テスト**: `scripts/updater-test/productionConfig.contract.test.ts` で次の 4 点を固定している。
  - 本番の pubkey / endpoints が変わっていない
  - 平文 HTTP を許可していない
  - `updater-test` が既定で無効
  - `release.yml` がモック・取得先差し替え・feature・重ね設定のいずれも使わない
- **CI の `latest.json` 書き換えは対象外**: ローカル配信は `latest.json` を `manifest.mjs` で作るため、リリース CI の URL 書き換え（`scripts/updaterJson.mjs`）は通らない。書き換えは単体テストと、`scripts/releaseWorkflow.contract.test.ts` のワークフロー検査で確認する。
