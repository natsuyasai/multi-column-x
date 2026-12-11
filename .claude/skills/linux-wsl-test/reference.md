# WSL での Linux 試験 — 詳細

## 環境構築

前提: WSL2（WSLg あり）の Ubuntu 24.04。CI の Linux ジョブと同じ版で、下の apt の一覧はこの版のパッケージ名。実際の版は `wsl-doctor.sh` で確認し、結果の根拠に書く。

### 確認コマンド

PowerShell から（`wsl -l -v` の出力は UTF-16 なので文字化けして見える。名前と状態が読めればよい）:

```powershell
wsl -l -v
```

```powershell
wsl -d Ubuntu -- bash /mnt/<ドライブ>/<チェックアウト>/.claude/skills/linux-wsl-test/scripts/wsl-doctor.sh
```

### 導入（初回のみ）

1. **apt**（root。ユーザーの許可を得てから `wsl -d Ubuntu -u root` で実行する。WSL 側の sudo はパスワードが要るため）。CI（`release.yml` の Linux 依存）と同じ一式に、GUI 試験用のツールを足したもの:

   ```
   DEBIAN_FRONTEND=noninteractive apt-get install -y build-essential curl wget file git pkg-config libssl-dev \
     libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libbz2-dev \
     libfdk-aac-dev libopenh264-dev libopenh264-7 libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
     gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good meson ninja-build \
     libva-dev libdrm-dev libgudev-1.0-dev patchelf libfuse2t64 \
     xvfb openbox x11-utils x11-xserver-utils xdotool imagemagick ffmpeg \
     python3-gi gir1.2-atspi-2.0 at-spi2-core dbus-x11 fonts-noto-cjk
   ```

   `release.yml` の apt 一覧を変えたら、ここも合わせる。

2. **Rust**（ユーザー権限。sudo 不要）: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal -c rustfmt,clippy`
3. **pnpm**（ユーザー権限）: クローン内で `corepack enable --install-directory ~/.local/bin pnpm`（`package.json` の `packageManager` の版が入る）。node は WSL 側に入っているもの（v24）を使う
4. **試験用クローン**: `wsl-sync.sh` が初回に Windows 側リポジトリから作る（`~/work/multi-column-x`）

## スクリプト（`scripts/`）

| スクリプト              | 役割                                                                                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wsl-env.sh`            | 共通環境（`source` 専用）。PATH から Windows 側を除外、`MCX_WSL_REPO`（既定 `~/work/multi-column-x`）、`MCX_WSL_DISPLAY_MODE`（`xvfb` 既定 / `wslg`）、`mcx_wsl_apply_display`                                                                                                     |
| `wsl-doctor.sh`         | 環境の確認（OS・WebKitGTK・Rust・pnpm・必要コマンド・クローン・ディスプレイ）。足りないものを列挙して exit 1                                                                                                                                                                       |
| `wsl-sync.sh`           | `<ブランチ/コミット> [--no-install]`。`MCX_WIN_REPO`（既定はスクリプトがあるチェックアウトの本体リポジトリ。worktree なら `.git` ファイルの gitdir から求める）から fetch して detached HEAD で checkout、`pnpm install` と `build:inject`。クローンに未コミットの変更があれば拒否 |
| `wsl-check.sh`          | `[fmt\|clippy\|test ...]`。CI の rust ジョブ相当。各ステップの `=== <名前> exit=<n>` を出す                                                                                                                                                                                        |
| `wsl-build-appimage.sh` | `[--skip-verify]`。codec プラグイン（無ければ生成）→ libwayland 除去 → `tauri build --bundles appimage`（updater 署名なし）→ `verify-appimage-media.sh`。最終行 `APPIMAGE=<パス>`                                                                                                  |
| `wsl-display.sh`        | `start\|stop\|status`。Xvfb（`MCX_XVFB_DISPLAY` 既定 `:99`、`MCX_XVFB_SCREEN` 既定 `1920x1080x24`）+ D-Bus セッション + openbox + AT-SPI。PID を記録し、stop はその PID だけ止める                                                                                                 |
| `wsl-run.sh`            | `<コマンド> [引数...]`。共通環境と表示先を設定して実行する。`autonomous-manual-test` の `linux-*.sh` / `wk.cjs` / `linux-window.py` を呼ぶ入口                                                                                                                                     |

状態ファイル（PID・D-Bus のアドレス・ログ）は `~/.cache/mcx-wsl-test/`（`MCX_WSL_STATE_DIR`）。

## 確認済みの挙動

| 範囲       | 結果                                                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| check      | `cargo fmt --check` / `clippy --all-targets -D warnings` / `cargo test` が CI と同様に通る                                                                                                                       |
| appimage   | `verify-appimage-media.sh` の検査 A〜E すべて成功（H.264 + AAC のデコードで `Got EOS`、libwayland 非同梱）                                                                                                       |
| 起動       | `linux-launch.sh` → インスペクタ応答・X11 主窓あり（Xvfb / WSLg の両方）。`wk.cjs targets / eval / shot` が動く                                                                                                  |
| 窓         | `linux-window.py info / resize`（リサイズ後の `innerWidth x innerHeight` も一致）、`linux-shot.sh`（主窓の撮影）                                                                                                 |
| 終了       | `linux-closewait.sh` で 1 秒以内に正常終了。`linux-procs.sh mounts` で `/tmp/.mount_*` が残らない                                                                                                                |
| プロセス   | `linux-procs.sh tree / kill` が動く。メイン UI の WebKitWebProcess を落とすと、5 秒後も WebProcess は 0 のまま（ターゲットは残る）。実機 L-12 はカラムの WebProcess での確認なので条件が違い、WSL 固有かは未判断 |
| ダイアログ | Xvfb + AT-SPI で `linux-dialog.py info / dump / cancel` が動く（設定 → Backup → Export backup の GTK 保存ダイアログ）                                                                                            |
| WSLg       | 窓は Windows デスクトップに出る。ログに `libEGL warning: DRI3 error` が出るが描画は正常                                                                                                                          |

## アカウント（X へのログイン）

WSL のアプリのデータは `~/.local/share/com.natsuyasai.multicolumnx`（Windows 側・実機とは別）。X の閲覧が要る項目のために、**ユーザーに一度ログインしてもらう**:

1. `wsl-display.sh` は不要。`MCX_WSL_DISPLAY_MODE=wslg` で `linux-launch.sh` を実行して窓を Windows デスクトップに出す
2. ユーザーが「Manage accounts」からアカウントを追加し、ログイン画面で自分で認証する（パスワードはエージェントが入力しない）
3. ユーザーが終わったと言ったら `linux-closewait.sh` で正常終了する。以後は Xvfb でもログイン済みのデータで試験できる
4. ログイン済みのデータは試験前に `linux-appdata.sh backup` で退避し、試験後に戻す（`autonomous-manual-test` の手順）

## 落とし穴

- **`wsl -- bash -c '<式>'` の `$変数` や `$(...)` は WSL の既定シェルで先に展開される**（`for f in ...; do ... $f` が空になった）。式はスクリプトファイルに書いて `wsl -d Ubuntu -- bash <ファイル>` で渡す
- **WSL の PATH に Windows の PATH が混ざる**（`/mnt/<ドライブ>/...` の pnpm・node・cargo など）。`wsl-env.sh` が除外する。スクリプトを通さずに `pnpm` / `cargo` を呼ばない
- **`nohup cmd &` で起動したプロセスは wsl.exe の終了と同時に消える**（`sleep` で確認）。デーモンやアプリは `setsid cmd </dev/null >log 2>&1 &` で起動する（`linux-launch.sh` と `wsl-display.sh` は対応済み）。標準入出力をつないだままだと、wsl.exe が子の終了を待って返ってこない
- **AT-SPI のロール名が版で違う**: Ubuntu 24.04 はボタンが `push button`、「名前」欄の入れ物が `panel`（26.04 は `button` / `filler`）。`linux-dialog.py` は両方を受け付ける
- **UI 言語**: WSL のロケールが C/en なので、アプリの言語が `auto` だと英語 UI になる。DOM の文言で要素を探すときは英語で探すか、アプリ設定で日本語にする（OS のロケールは変えない）
- **起動時に OpenH264 の取得ダイアログが出る**（データフォルダに `gstreamer-openh264` が無い初回）。外部からのダウンロードになるので「Not now」を押す。動画の項目で必要なときはユーザーに確認する
- **ソースを `/mnt/<ドライブ>` に置いてビルドしない**（9P 経由で極端に遅い）。`wsl-sync.sh` が ext4 上のクローンへ取り込む
- `verify-appimage-media.sh` は `/tmp/appimage_extracted_*` を残す（`linux-launch.sh` の残骸表示に出る）。自分の実行のものなら消してよい
- DOM でボタンを探すときは `button` に絞る（`li` などを含めると、設定のサイドナビで親要素に当たってタブが切り替わらなかった）
