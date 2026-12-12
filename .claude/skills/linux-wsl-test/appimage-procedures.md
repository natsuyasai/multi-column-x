# AppImage のビルド・検証手順

開発ノート `docs/development/linux-webview-notes.md` から移した手順。理由・落とし穴はノートを参照。

## ローカルでのフルビルド

元のノート: docs/development/linux-webview-notes.md「ローカルでのフルビルド」

AppImage をローカルでフルビルドし、verify-appimage-media.sh で同梱物を検査する（CI 相当の結果にするため GSTREAMER_PLUGINS_DIR を固定する）

`pnpm tauri:build` などで AppImage のフルビルドを試す場合は、事前に `./scripts/build-linux-codec-plugins.sh` で `src-tauri/gstreamer-plugins/` を生成する（未実行だと `Failed to copy custom files: "gstreamer-plugins/..." does not exist` で失敗する）。`pnpm tauri:dev` はこのディレクトリを参照しない。

1. 依存: `sudo apt install libfdk-aac-dev libopenh264-dev libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-tools meson ninja-build libva-dev libdrm-dev libgudev-1.0-dev patchelf`
2. `./scripts/build-linux-codec-plugins.sh`
3. `GSTREAMER_PLUGINS_DIR` を **CI 相当のプラグイン集合に固定**してから `pnpm build:inject && pnpm exec tauri build --bundles appimage -c '{"bundle":{"createUpdaterArtifacts":false}}'`
4. `./scripts/verify-appimage-media.sh src-tauri/target/release/bundle/appimage/*.AppImage /usr/lib/x86_64-linux-gnu`

手順 3 の CI 相当のディレクトリ: 自作 3 種（`libgstfdkaac.so` / `libgstopenh264.so` / `libgstvideoparsersbad.so`）を除いた、現行リリース AppImage と同じ `gstreamer-1.0/*.so` をシステムから複製したものを用意し、`GSTREAMER_PLUGINS_DIR` に指定する。ビルドログの `Copying plugin: ...` がそのディレクトリ由来であることも確認する。

## libwayland の除去をローカルで確かめる

元のノート: docs/development/linux-webview-notes.md「libwayland-* は同梱しない」

ローカルで AppImage をビルドするときに strip-appimage-wayland-libs.sh を先に実行して CI と同じ libwayland 除外を再現する

- ローカルで AppImage をビルドするときも、同じスクリプト（scripts/strip-appimage-wayland-libs.sh）を先に実行すれば再現できる（`~/.cache/tauri` を書き換えるため、戻すなら `.real/` 内の実体を、新旧両方の配置の元の名前へ戻す）。
- ホスト（新しい Ubuntu など）では `build-linux-codec-plugins.sh` が GStreamer の meson subprojects 解決で失敗することがあるため、フルビルドは CI 相当の Docker（ubuntu 24.04）で行う。

## AppImage の再起動（relaunch_app）の検証

元のノート: docs/development/linux-webview-notes.md「AppImage の再起動（relaunch_app）」の検証方法

AppImage の再起動後の新プロセスが旧マウントの環境変数・fd を引き継いでいないことを確認する

**検証方法**（再起動後の新プロセスの PID に対して）:

```bash
tr '\0' '\n' < /proc/<pid>/environ | grep .mount_   # 旧マウントを指す変数が無い
ls -l /proc/<pid>/fd                                  # 旧マウント配下を開いた fd が無い
grep .mount_ /proc/<pid>/maps                         # 新マウントのみ
ps -ef | grep -i appimage                             # 旧 runtime が残っていない
```
