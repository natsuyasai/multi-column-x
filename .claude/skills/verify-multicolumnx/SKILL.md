---
name: verify-multicolumnx
description: Multi Column X（Tauri v2 のデスクトップアプリ）の Windows ビルド版を起動し、ユーザーと同じ操作（実クリック・実キー入力）で機能を動かして証拠を残す。UI や設定の変更が実機で動くことを証明したいとき、不具合を実機で再現したいときに使う。
---

# verify-multicolumnx

対象の面は **Windows のデスクトップアプリのメイン UI**（`http://tauri.localhost/`。WebView2 の CDP で操作する）。
機能ごとの操作手順は [`features/README.md`](features/README.md) から辿る。

- 手動テスト項目（`integration-test.md`）をまとめて実施する場合と、Android / Linux は `.claude/skills/autonomous-manual-test` を使う。このスキルは同じスクリプト（`autonomous-manual-test/scripts/`）を土台にしている
- コマンドはすべて **リポジトリルートで PowerShell** から実行する

## 前提と安全ルール

- **実データ（ログイン済みアカウント・カラム）で試験する**（ユーザーの判断）。通常ビルドは identifier が同じため、データ（`%APPDATA%` / `%LOCALAPPDATA%` の `com.natsuyasai.multicolumnx`）をインストール版と共有する。identifier を差し替えたビルド（`tauri build --config`）なら分離できる可能性があるが、未検証。空のデータからの起動手順は用意していない
- **`multicolumnx.exe` が 1 つでも起動していたら始めない。** ユーザーに終了を頼む。自分が起動していないプロセスは終了させない。名前指定の kill はしない
- 起動前に必ずデータを退避し、終了後に比較する
- **X のアカウント状態を変える操作は禁止**（投稿・返信・いいね・リポスト・フォロー・ブロック・ミュート・DM・プロフィール変更）。カラムは閲覧だけ
- 追加・削除してよいのは、自分で `mcxtest-` ラベルを付けて作ったテスト用データだけ。復元の実行・データ削除・アカウント操作はしない
- 退避データには Cookie が、スクリーンショットにはアカウント名が含まれる。リポジトリ配下（`tmp/` も）に置かず、コミットしない

## Launch

```powershell
# 0. 起動中でないことを確認（何か出たら中止してユーザーに終了を頼む）
Get-Process multicolumnx -ErrorAction SilentlyContinue | Select-Object Id, Path

# 1. この実行の置き場（以降の手順はこの $run を使う。シェルをまたぐなら同じ値を入れ直す）
$run = Join-Path $env:TEMP "mcx-verify\$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force "$run\evidence" | Out-Null
$S = ".claude\skills\autonomous-manual-test\scripts"
$V = ".claude\skills\verify-multicolumnx\scripts"

# 2. ビルド（約 6 分。バックグラウンド実行を推奨。依存が無ければ先に pnpm install --frozen-lockfile）
pnpm tauri:build --no-bundle

# 3. データ退避（約 2.3GB。数分かかるのでタイムアウトを長めに）
pwsh -NoProfile -File $S\win-appdata.ps1 backup -Dir "$run\appdata-backup"

# 4. CDP を有効にして起動
pwsh -NoProfile -File $S\win-launch.ps1 -Exe src-tauri\target\release\multicolumnx.exe -PidFile "$run\app.pid"
```

**準備完了の条件**は、次の Doctor が終了コード 0 になること。起動直後は CDP がまだ応答しないことがある。その場合は数秒おいて Doctor を実行し直す。

## Doctor

読み取りだけ。起動直後と、何かおかしいと感じたときに最初に実行する。

```powershell
node $V\doctor.cjs "$run\app.pid"
```

確認内容: 起動中のプロセスがこの実行の PID 1 つだけ / このリポジトリの release exe / exe がソースの最終コミットより新しい / CDP ポートの所有者がこのプロセスの子孫 / メイン UI が応答 / 表示言語が `ja` / ダイアログが開いていない。

「未コミットのソース変更: あり」と出たら、ビルド後に変えていないか確認し、疑わしければビルドし直す。

## Drive

```powershell
node $V\ui.cjs state                                  # テーマ・言語・開いているダイアログ・カラム数
node $V\ui.cjs snapshot [出力ファイル]                  # 最前面のダイアログ（無ければ画面全体）の ARIA ツリー
node $V\ui.cjs click button "アプリ設定 (Ctrl+,)"        # role と名前の完全一致で 1 つだけ特定してクリック
node $V\ui.cjs click button "ライト" --group=テーマ       # グループで絞る
node $V\ui.cjs check "テーマを変更する"                   # チェックボックス
node $V\ui.cjs select "ページタイプ" "外部URL（アカウント非依存）"
node $V\ui.cjs fill "URL" "https://example.com/"
node $V\ui.cjs press Escape
node $V\ui.cjs close-column mcxtest-verify             # mcxtest- のカラムだけ削除できる
node $V\ui.cjs shot "$run\evidence\x.png"
```

- ハンドルは **role + アクセシブルネーム**を使う。座標やタブ順は使わない。名前が分からなければ `snapshot` で調べる
- ダイアログが開いている間、`click` などは最前面のダイアログ内だけを探す
- カラム（x.com）や外部サイトの中身は別の WebView。`node $S\cdp.cjs pages` / `cdp.cjs eval <accountId> "<式>"` で**読む**（クリックして X の状態を変えない）
- OS の保存ダイアログは `$S\win-dialog.ps1`（`info` / `dump` / `save -Path` / `cancel`、`-ProcId` はアプリの PID）
- `$S\col-add-ext.cjs` / `col-close.cjs` は DOM を直接操作する準備・後始末用。機能の証拠を取る操作は、実クリックになる `ui.cjs`（削除は `close-column`）で行う
- アプリのモーダルはネイティブ `<dialog>` で `role` 属性が無い。式で探すときは `[role=dialog]` ではなく `dialog[open]` を使う
- 子コマンドが返らないことに備え、各呼び出しにはツール側のタイムアウトを付ける

## Evidence

置き場は `$run\evidence\<機能名>\`（リポジトリ外）。

証拠の基準:

- **ユーザーの経路で操作する。** `invoke` の直接呼び出し、`settings.json` の書き換え、内部 setter で状態を作らない
- **操作と結果の両方を残す。** 操作前、操作中（下書き・入力済みフォーム）、操作後
- **副作用を別の目で確かめる。** `settings.json`（`node $S\settings-edit.cjs get <キー>`）、保存されたファイル、CDP のページ一覧など
- `ui.cjs shot` はメイン UI だけを撮る。カラムの領域が空白でも異常ではない
- 保存の反映には数秒かかることがある。読む前に待つ
- 実行できなかった経路は、試したコマンドと満たせなかった前提を書く。別の経路で代用して「確認済み」にしない
- 各証拠に機能 ID（例 `theme-apply`）と使った入口を添えて報告する

## Cleanup

失敗した実行でも必ず行う。

```powershell
$appPid = [int](Get-Content "$run\app.pid")
pwsh -NoProfile -File $S\win-closewait.ps1 -ProcId $appPid -TimeoutSec 30   # gone=True を確認
pwsh -NoProfile -File $S\win-appdata.ps1 diff -Dir "$run\appdata-backup"     # 「同一」を確認
```

- 差分があれば内容を確認し、意図しないものなら `win-appdata.ps1 restore-settings -Dir "$run\appdata-backup"`（アプリ終了後）。`windowBounds` だけの差は `-IgnoreWindowBounds` で除外し、除外したことを報告する
- 応答しない場合も、終了させてよいのは `$run\app.pid` のプロセスだけ
- `$run\appdata-backup` は Cookie を含む。diff が「同一」になったら削除してよいかユーザーに確認する。**`$run\evidence` は消さない**

## Helpers

| スクリプト           | 呼び出し                           | 役割                                     |
| -------------------- | ---------------------------------- | ---------------------------------------- |
| `scripts/doctor.cjs` | `node $V\doctor.cjs <pidファイル>` | 操作してよいインスタンスかの読み取り確認 |
| `scripts/ui.cjs`     | `node $V\ui.cjs <コマンド>`        | メイン UI の実クリック・実キー入力       |
