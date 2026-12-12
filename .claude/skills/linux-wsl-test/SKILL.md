---
description: "Windows 開発機の WSL2（Ubuntu）で Linux 向けの試験（cargo fmt/clippy/test、AppImage のビルドと検査、Xvfb / WSLg 上の GUI 自律試験）をエージェント自身が行う。Linux 実機が無い・使えないときの一次確認に使い、実機でしか確かめられない項目は実機試験へ引き継ぐ"
user-invocable: true
argument-hint: "試験するブランチ名（省略時は現在のブランチ）と範囲（check / appimage / gui）"
---

# WSL での Linux 試験

Windows の開発機にある WSL2 の Ubuntu で、Linux 向けの試験をエージェントが自分で行うための手順。**実機（Ubuntu 26.04 + GNOME の Linux 端末）での試験とは別物**で、WSL で通ったことは「実機で通った」ことを意味しない。WSL は実機試験の前の一次確認として使い、WSL では確かめられない項目は「実機で確認する項目」として必ず引き継ぐ（下の「WSL と実機の違い」）。

スクリプトは `scripts/`、環境構築の詳細・確認済みの挙動・落とし穴は `reference.md` にある。GUI の操作そのもの（`linux-launch.sh` / `wk.cjs` / `linux-window.py` など）と安全ルールは `autonomous-manual-test` の「Linux」をそのまま使う。

## 使うタイミング

- Linux 固有のコード（`#[cfg(target_os = "linux")]`、`linux_column_layout`、AppImage・GStreamer まわり、WebKitGTK 固有の挙動）を変えたとき、PR 前に Linux で fmt / clippy / test を通す
- AppImage の同梱物（codec プラグイン、libwayland の除去）に関わる変更で、CI と同じ検査を手元で回す
- `autonomous-manual-test` の Linux 項目のうち、WSL で確かめられるものを先に実施する

## 試験の範囲

| 範囲       | 内容                                                                                     | スクリプト                      |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------- |
| `check`    | Linux ターゲットで `cargo fmt --check` / `clippy --all-targets -D warnings` / `test`     | `wsl-check.sh`                  |
| `appimage` | CI（release.yml）と同じ手順で AppImage をビルドし `verify-appimage-media.sh` で検査      | `wsl-build-appimage.sh`         |
| `gui`      | Xvfb（既定）または WSLg 上でアプリを起動し、`autonomous-manual-test` の Linux 項目を実施 | `wsl-display.sh` / `wsl-run.sh` |

## 手順

PowerShell からは常に `wsl -d Ubuntu -- bash <スクリプトの WSL パス> 引数...` の形で呼ぶ（`bash -c '...'` に式を書くと `$変数` が先に展開されて壊れる。`reference.md`「落とし穴」）。以下 `$S` は `/mnt/<ドライブ>/<チェックアウト>/.claude/skills/linux-wsl-test/scripts`（試験するブランチにスキルが無ければこのスキルがあるチェックアウトのもの）、`$A` は `autonomous-manual-test/scripts` の WSL パス。

0. **環境の確認**（初回・久しぶりのとき）: `reference.md`「環境構築」の確認コマンドで WSL・パッケージ・Rust・pnpm が揃っているか見る。足りなければ同節の手順で入れる（apt は `wsl -d Ubuntu -u root` で実行してよいかユーザーに確認してから）
1. **取り込み**: Windows 側で試験対象をコミットする（未コミットは取り込まれない。WIP コミットでよい）→ `wsl-sync.sh <ブランチ>`。WSL の ext4 上のクローン（既定 `~/work/multi-column-x`）を detached HEAD で更新し、`pnpm install` と `build:inject` まで行う
2. **check**: `wsl-check.sh`（個別は `wsl-check.sh clippy` など）。時間がかかるのでバックグラウンド実行してログに出す
3. **appimage**: `wsl-build-appimage.sh`。最終行の `APPIMAGE=<パス>` を控える。初回は codec プラグインの生成で数分余計にかかる
4. **gui**:
   1. `wsl-display.sh start`（Xvfb `:99` + openbox + D-Bus + AT-SPI）
   2. データの退避・起動・観察・後片付けは `autonomous-manual-test` の「Linux」の手順どおり。各スクリプトは `wsl-run.sh` 経由で呼ぶ（例: `wsl-run.sh bash $A/linux-launch.sh <AppImage> --pid-file ... --log ...`、`wsl-run.sh node $A/wk.cjs targets`）
   3. 窓の見た目を人の目で確かめたいときだけ `MCX_WSL_DISPLAY_MODE=wslg` で起動する（窓がユーザーの Windows デスクトップに出るので、出す前にユーザーに伝える）
   4. 終わったら `linux-closewait.sh` でアプリを正常終了し、`wsl-display.sh stop`
5. **記録**: 結果は `Linux(WSL): OK（根拠）` の形で書き、実機の結果 `Linux(実機): …` と区別する（下の「結果の書き方」）

AppImage のフルビルド・libwayland の除去・`relaunch_app` の検証手順は `appimage-procedures.md` を参照。

## WSL と実機の違い（実機に引き継ぐ項目）

WSL で確かめた結果は次の差の分だけ実機と違いうる。**次に当たる項目は WSL で OK でも `Linux(実機): 未実施` として残し、実機試験に回す。**

| 観点                         | WSL（この手順）                                                | 実機（autonomous-manual-test の確認環境）       |
| ---------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| OS / WebKitGTK               | Ubuntu 24.04 / WebKitGTK は apt の版（`wsl-doctor.sh` で確認） | Ubuntu 26.04 / WebKitGTK 2.52                   |
| 表示・WM                     | Xvfb + openbox、または WSLg（Weston + XWayland）               | GNOME（mutter）の Wayland セッション + XWayland |
| GPU / EGL                    | Xvfb はソフトウェア描画。WSLg は WSL の GPU 仮想化             | 実 GPU の Mesa/EGL                              |
| ポータル・ファイルダイアログ | xdg-desktop-portal 無し（GTK 自前のダイアログ）                | GNOME のポータル                                |
| AppImage                     | FUSE で起動（`libfuse2t64`）                                   | 同じ                                            |
| アカウント                   | WSL 側のデータフォルダは別。X へのログインは未設定             | 実際の利用データ                                |

実機に回す項目（WSL では判断しない）:

- **灰色画面・EGL まわり**（`Could not create default EGL display` など）。WSL の EGL は実機の Mesa と別物
- **GNOME（mutter）固有の窓の挙動**: 窓の配置・最小化・フォーカス・タイル化、マルチモニタ、HiDPI の倍率
- **ポータル経由の操作**: スクリーンショット許可、ファイルダイアログ（ポータル版）、通知
- **ネイティブ Wayland の表示**（現行ビルドは XWayland で動くが、その前提が崩れる変更をしたとき）
- **X へのログインが要る項目**（タイムライン・動画など）。WSL でログインしていなければ実施できない。ログイン済みにする場合は `reference.md`「アカウント」
- **性能・メモリ**（カラム多数での OOM など）。WSL の VM のメモリ上限で結果が変わる

WSL で確かめてよいもの: Rust の Linux 分岐の単体テスト、AppImage の同梱物、アプリの起動とメイン UI の表示、設定画面などアプリ内 UI の操作、カラム窓のクリップ・座標の計算（`linux_column_layout` の結果を `xwininfo` で見る）、WebProcess の強制終了からの復旧、`relaunch_app` 後の旧マウント非参照、設定ファイルの永続化。

## 結果の書き方

- `integration-test.md` やレポートでは `Linux(WSL): OK（根拠）` / `Linux(WSL): NG（現象）` / `Linux(WSL): 要実機確認（現象）` / `Linux(WSL): 対象外（実機で確認: 理由）` と書く。実機の結果は `Linux(実機): …`（従来の `Linux:` は実機の意味で使われてきたので、WSL の結果に `Linux:` だけを書かない）
- **WSL で問題が出ても、すぐ NG にしない**。カラムの表示（位置・幅・クリップ・重なり・ずれ）は WSL の表示環境（Xvfb + openbox / WSLg）でずれが出やすく、実機と同じとは限らない。WSL で問題を観察したら、次のように判定する:
  - **コードから問題が確実に分かる場合だけ `NG`**: 原因箇所を特定でき、実機でも同じ結果になると説明できる（例: `linux_column_layout` の計算が仕様 `docs/development/linux-column-spec.md` に反する値を返す、単体テストで再現する、条件分岐の漏れが読める）。根拠にファイルと行、または再現テストを書く
  - **それ以外は `要実機確認`**: 環境差で説明がつく、原因が特定できない、一度しか出ない。観察した現象（数値・スクショのパス）を書き、「実機で確認する項目」に入れる
  - 迷ったら `要実機確認` にする（WSL の結果だけで NG にしない）
- 根拠には表示先（`xvfb` / `wslg`）、AppImage のコミット、WebKitGTK の版（`pkg-config --modversion webkit2gtk-4.1`）を含める
- 最後に「実機で確認する項目」を一覧にして報告する（上の表に当たった項目と、WSL で NG / 不明だった項目）
