# Linux カラム WebView 開発ノート

Linux 環境固有のカラム WebView 配置・クリッピング・WebProcess クラッシュ対策・AppImage のメディア対応に関する実装知見を記録する。配置・クリッピング・クラッシュ対策・GStreamer 同梱の正式仕様は `docs/development/linux-column-spec.md` に明記されているので、変更時は必ずそちらも参照・更新すること（仕様側を正とし、ここには重複させない）。

## Linux カラム WebView のクリッピング（デグレ注意）

仕様は `linux-column-spec.md` を参照。ここには仕様に書かれていない補足だけを残す。

- 非表示→表示時の当て直し中、`is_visible()` はイベントループ処理済みの状態を返すため、直前の `hide()` / `show()` が未処理だとずれうる。ただし当て直しが 1 回増減するだけで悪化はしない。
- 位置と幅は tao の `set_position` / `set_size` を使わず、メインスレッドで `gtk_window.resize` → `gtk_window.move_` → `GdkWindow::move_resize` の順に適用する（`linux_column_geometry` で整数化）。調査時は `xwininfo -root -tree` で実ウィンドウ位置を確認でき、Python GTK3（`GDK_BACKEND=x11`）で画面右端へ「移動＋縮小」するだけで再現する。
- **この挙動は過去にインライン実装・テスト無しで複数回デグレードしている。** テストは実装をなぞらず仕様をエンコードする（過去、実装に追従してテストが壊れていた案があった）。example・プロパティ（`x_offset>=0`）・左右の「全幅で居座らない」回帰テストで先に仕様を表現すること。

## Linux WebProcess クラッシュ対策

仕様（3 層の予防・復旧とガード、webkit2gtk のピン留め）は `linux-column-spec.md` を参照。webkit2gtk のバージョンを上げる際は wry 側のピンと同時に変更すること。

## AppImage の H.264/AAC コーデック対応

`docs/development/linux-column-spec.md`「AppImage への GStreamer 同梱（必須）」にあるとおり `bundle.linux.appimage.bundleMediaFramework` は `true` を維持し `gst-plugins-base`/`gst-plugins-good` を同梱している。H.264/AAC は以下の方式で対応している。

### 根本原因

X の動画は MP4（`video/x-h264, stream-format=avc`）で、同梱の `openh264dec` は `stream-format=byte-stream` しか受け付けない。両者をつなぐ `h264parse`（gst-plugins-bad の `videoparsersbad`）が AppImage に無かったため、デコーダが見つからず動画が再生できなかった（`avdec_h264` も未同梱で代替も無い）。deb 版は `gstreamer1.0-plugins-bad` / `gstreamer1.0-libav` に依存するため影響しない。AppImage 固有の問題。

### 同梱物の構成

`tauri.conf.json` の `bundle.linux.appimage.files` で `src-tauri/gstreamer-plugins/`（`.gitignore` 対象、`scripts/build-linux-codec-plugins.sh` が生成）の成果物を次のように配置する。

- **AppImage 直下（`usr/lib` 系。linuxdeploy が依存解決してよいもの）**: `libgstfdkaac.so` / `libfdk-aac.so.2`（AAC-LC）、`libgstvideoparsersbad.so`（`h264parse`）、`libgstcodecparsers-1.0.so.0`、`libgstcodecs-1.0.so.0`
- **`usr/share/multicolumnx/gst-optional/{plugins,lib}`**: `plugins/libgstopenh264.so`（OpenH264 のグルー）、`plugins/libgstva.so`（VA プラグイン）、`lib/libgstva-1.0.so.0`

`gst-optional` を `usr/lib` の外に置くのは、linuxdeploy の依存解決の対象外にするため。linuxdeploy は `usr/bin`・`usr/lib` 配下の ELF の依存ライブラリを自動で同梱するが、Tauri は linuxdeploy に `--exclude-library` を渡せない。`libgstopenh264.so` / `libgstva.so` を `usr/lib` 側に置くと `libopenh264.so.7` / `libva` が自動で同梱されてしまう（実際、以前の AppImage には CI ランナーの Ubuntu パッケージ由来の `libopenh264.so.7` が混入していた）。`usr/share` 配下は走査されないため、これらは同梱されずに済む。

`gst-optional` 配下の ELF は `scripts/build-linux-codec-plugins.sh` が patchelf で rpath を設定し、`usr/lib` の同梱 GStreamer ライブラリ（`libgstvideo` など）を解決させる（`plugins/*.so` は `$ORIGIN/../lib:$ORIGIN/../../../../lib`、`lib/*.so.0` は `$ORIGIN/../../../../lib`）。

### libopenh264 を同梱しない理由と取得方法

Cisco OpenH264 の特許ロイヤリティ負担は「Cisco 自身の配布チャネルから直接ダウンロードする」場合にのみ適用される（`openh264.org/faq.html`）。Ubuntu パッケージ由来のバイナリを同梱するのはこの条件の対象外のため、AppImage には同梱しない。実体の `libopenh264.so.7` は、ユーザーの同意を得たうえで `download_and_enable_h264` が Cisco 公式サーバーから直接ダウンロード・SHA256 検証して取得する（Firefox/Chromium と同じ方式）。

### libwayland-\* は同梱しない（Ubuntu 26.04 の灰色画面対策）

AppImage に同梱された古い `usr/lib/libwayland-{client,cursor,egl,server}` がホストの Mesa/EGL と不整合を起こし、Ubuntu 26.04 で `Could not create default EGL display: EGL_BAD_PARAMETER. Aborting...` となってウィンドウが灰色のままになる。`GDK_BACKEND=x11` や `WEBKIT_DISABLE_*` では直らず、これらを除く（ホスト側を使う）と直る。

- **除外はバンドル工程の内側で行う**。updater 署名（`.sig`）は bundler が AppImage 生成時に付けるため、`tauri-action` 後に AppImage を再パックすると署名が壊れる。`bundle.linux.appimage.files` は追加専用で除外には使えない。
- 方式: `scripts/strip-appimage-wayland-libs.sh` が、bundler がキャッシュする `linuxdeploy-plugin-appimage.AppImage`（linuxdeploy の出力プラグイン）の実体を `~/.cache/tauri/.real/` へ退避し、キャッシュ上の同名ファイルをラッパーに置き換える。ラッパーは linuxdeploy が渡す `--appdir <dir>`（無ければ環境変数 `APPDIR`）配下の `usr/lib/libwayland-*` を削除してから実体へ `exec` する。bundler は存在するキャッシュを再ダウンロード・上書きしない。
- **Tauri CLI のバージョンでキャッシュ配置が違う**（これを見落とすとラッパーが一度も実行されず libwayland が混入する。L-01 の原因）:
  - 旧（CLI 2.12.x 以前）: `~/.cache/tauri/linuxdeploy-plugin-appimage.AppImage`（直下）を linuxdeploy が直接使う。
  - 新（CLI 2.13.0 = tauri-bundler 2.11.0 以降）: `~/.cache/tauri/linuxdeploy-plugin-appimage-<arch>/linuxdeploy-plugin-appimage.AppImage` を参照し、`src-tauri/target/release/bundle/appimage/tools/` へ**コピー**して、そこの linuxdeploy から実行する。直下のファイルは見られない。
  - スクリプトは**両方の配置にラッパーを置く**（arch は `STRIP_WAYLAND_ARCH`、既定 `x86_64`）。ラッパーは `tools/` へコピーされても動くよう、実体を**絶対パスで埋め込む**（`HERE/.real` の相対参照だとコピー先で実体が見つからず `failed to run linuxdeploy` になる）。実体の調達順は既存 `.real` → 新配置 → 旧配置 → 旧 `*.AppImage.real` → ダウンロード。ラッパーは先頭の目印 `STRIP_APPIMAGE_WAYLAND_WRAPPER` で判定し、実体として退避しない。
  - Tauri CLI を更新したら、`bundle/appimage/tools/` に実行時にコピーされるプラグインがラッパーであること（`verify-appimage-media.sh` の検査 E が通ること）を確認する。bundler のソース（`src/bundle/linux/appimage/linuxdeploy.rs` の `prepare_tools`）でキャッシュ配置が変わっていないかも見る。
- **退避先をキャッシュ直下（`*.AppImage.real`）にしてはいけない**: linuxdeploy は直下の `linuxdeploy-plugin-*` を正規表現 `^linuxdeploy-plugin-([^\s\.-]+)(?:-[^\.]+)?(?:\..+)?$` でプラグイン名（`appimage`）に解決するため、`.real` も同名で重複登録され、どちらが呼ばれるかがディレクトリ走査順（ランナーごとに不定）で決まる。実体が呼ばれると libwayland が残り、検査 E が失敗する（直前まで成功していたのに急に落ちた原因）。旧方式（直下の `*.AppImage.real`）のキャッシュは再実行時に自動で移行する。
- `release.yml` の ubuntu ジョブで、`tauri-action` の**前**にこのスクリプトを実行する。
- `verify-appimage-media.sh` の検査 E が `usr/lib/libwayland-*` の混入を NG にする。
- ローカルで AppImage をビルドするときも、同じスクリプトを先に実行すれば再現できる（`~/.cache/tauri` を書き換える。戻し方は手順ファイル参照）。ホスト（新しい Ubuntu など）では `build-linux-codec-plugins.sh` が GStreamer の meson subprojects 解決で失敗することがあるため、フルビルドは CI 相当の Docker（ubuntu 24.04）で行う（手順: `.claude/skills/linux-wsl-test/appimage-procedures.md`）。

### libva はホストのものを使う

`libgstva.so` は同梱するが `libva` 本体は同梱せず、ホストの `libva` とドライバ（`/usr/lib/x86_64-linux-gnu/dri/*_drv_video.so` など）を使う。同梱 `libva` とホストのドライバの ABI が噛み合わなくなるのを避けるため。ホストに `libva` / ドライバが無い場合、GStreamer は VA プラグインを無効化し、`openh264dec` に自動でフォールバックする。

### 起動時の環境構築（`configure_gstreamer_env`）

`run()` 冒頭で `ensure_openh264_ld_library_path()`（`LD_LIBRARY_PATH` を整えて自プロセスを再実行）の**直後**に呼ぶ（再実行後のプロセスで実行する）。WebKit の WebProcess は起動時の環境変数を継承するため、Tauri 構築前の `set_var` で反映される。`hardwareVideoDecodeEnabled` が `false` のときだけ `GST_PLUGIN_FEATURE_RANK` に HW デコーダ群を `:NONE` で追加する。読めない・壊れている・キー欠落は有効扱い（既定 `true`）。

**冪等に作ってある理由**: 設定を変えて再起動すると、環境変数が子プロセスへ継承された状態でもう一度この関数が走る。パスは既に含まれていれば追加しない。ランクは継承された `HW_VIDEO_DECODERS` のエントリを毎回取り除いてから付け直す（HW デコードを無効から有効へ戻したとき、前回の `:NONE` が残って効かなくなるのを防ぐ）。ユーザー自身が設定した他のランク指定は保持する。

### H.264 可否判定（`check_media_codec_support`）

- **AppImage 起動**（`APPIMAGE` と `APPDIR` の両方が設定されている）では、ホストの `gst-inspect-1.0` は同梱環境と一致しないため使わず、パーサ（`libgstvideoparsersbad.so`）とデコーダ（ダウンロード先の `libopenh264.so.7`）のファイルの有無で判定する。AAC は fdkaac 同梱のため常に `true`。
- deb など非 AppImage の Linux は従来どおり `gst-inspect-1.0` で判定し、取得案内の対象外（`h264DownloadApplicable = false`）。`gst-inspect-1.0` はレジストリを作り直すと 1 回で数百ミリ秒以上かかり、候補の数だけ順に実行する。同期コマンドにするとメインスレッドがその間止まるため、`spawn_blocking` で実行する。
- デコーダの判定はファイルの有無だけなので、書きかけのファイルを残すと「利用可能」と誤判定し、再取得の案内も出ない。配置は必ず `atomic_write`（一時ファイル → rename）で行う。
- デコーダの判定はダウンロード先のファイル基準。ホストに `libopenh264-7` が入っていればダウンロード前でも再生できるが、案内は出る（許容している）。

### XDG の環境変数の扱い（データとキャッシュで規則が違う）

- **データ（`linux_codec_env::compute_app_data_dir`）は Tauri の `app_data_dir()` に合わせる。** `XDG_DATA_HOME` は絶対パスのときだけ採用し、空の `HOME` は無視して passwd のホームを使う。検査しないと、カレントにフォルダが作られ、相対パスが `LD_LIBRARY_PATH` の先頭に入って起動した場所の `.so` を読み込みうる。
- **キャッシュ（`openh264_fetch::compute_gstreamer_registry_cache_dir`）は GStreamer（GLib）に合わせる。** 目的は GStreamer が実際に使うキャッシュを消すことで、GLib は相対パスの `XDG_CACHE_HOME` も、空の `HOME` もそのまま使う（`gst-inspect-1.0` で実測）。無視するのは空の `XDG_CACHE_HOME` だけ。データ側と揃えると、別の場所を消して本物が残る。

### 取得案内の UI

- 状態は `useH264Setup` が持ち、`useAppStartup` で 1 インスタンスを生成して案内ダイアログと設定画面で共有する。案内は `h264DownloadApplicable && !h264Available && !h264DownloadPromptDismissed` のときだけ出す（HW デコードが使える環境でも出す）。判定の invoke が失敗したときは fail-open（案内しない）。
- **拒否は設定に記憶**: 「今はしない」で `h264DownloadPromptDismissed: true` を保存する。Escape・「後で」・失敗後の「閉じる」は拒否を保存しない（誤操作で案内が拒否扱いにならないようにするため）。ダウンロード失敗も拒否扱いにはせず、エラー表示と「再試行」を出す（次回起動で再び案内される）。
- **`anyDialogOpen` への追加が必須**: カラム WebView は OS ネイティブウィンドウで CSS の `z-index` が効かないため、`anyDialogOpen`（`src/hooks/useAppColumnEvacuation.ts` の `isAnyDialogOpen` に渡すオブジェクト）に `h264DialogOpen: startup.h264Setup.isDialogOpen` を含めないとダイアログがカラム WebView の下に隠れる（`docs/development/column-layout-notes.md` 参照）。新しいダイアログを足すときも同様。
- ダウンロード成功後に `download_and_enable_h264` が GStreamer のレジストリキャッシュを削除する。反映にはアプリの再起動が必要（「今すぐ再起動」は `relaunch_app`）。
- アプリ内にはインストールコマンドを表示しない。そのため `scripts/install.sh` の `print_codec_hint()` との文字列一致を保つ必要は無い。

### 設定項目（端末依存・バックアップ対象外）

`hardwareVideoDecodeEnabled`（既定 `true`）と `h264DownloadPromptDismissed`（既定 `false`）は端末の環境（GPU/ドライバ、取得済みの libopenh264）に依存するため、バックアップ対象外にしている（`EXCLUDED_GLOBAL_SETTINGS_KEYS` に含め、復元時は `apply_onto` で端末の現在値を保持する）。既定値は Rust `impl Default` / TS `DEFAULT_GLOBAL_SETTINGS` / `contracts/default-settings.json` の 3 箇所を同期させる。

### AAC

AAC-LC プロファイルのコア特許は失効済み（Fedora が2017年以降 `fdk-aac-free` として採用している判断に準拠）。`gst-plugins-bad`（GStreamer モノレポ `subprojects/gst-plugins-bad`）から `fdkaac` エレメントのみを自前ビルドし、AAC-LC 本体の `libfdk-aac.so.2`（Ubuntu universe の `libfdk-aac-dev` 由来）とともに AppImage 直下へ同梱する。**同梱するのは AAC-LC 限定ビルドのみ**（HE-AAC 等の拡張プロファイルは対象外）。

### deb 版

`bundle.linux.deb.depends` に `gstreamer1.0-plugins-{base,good,bad}` と `gstreamer1.0-libav` を明記しており、パッケージマネージャが依存解決するため利用者が追加作業をする必要はない。

### CI 検査（`scripts/verify-appimage-media.sh`）

`verify-appimage-media.sh <AppImage> <libopenh264.so.7 を含むディレクトリ>` は AppImage を展開して次を検査する。第 2 引数の `libopenh264.so.7` だけを一時ディレクトリへ複製して使う（ダウンロード後の状態の代用）。

- **A（含まれない）**: `libopenh264*` と `libva*.so*` が AppImage 内に無い。linuxdeploy が `gst-optional` を辿って再混入したことを検出する。
- **B（含まれる）**: `libgstvideoparsersbad.so` / `libgstcodecparsers-1.0.so.0` / `gst-optional/plugins/{libgstopenh264.so,libgstva.so}` が存在する。
- **C（デコード）**: 同梱環境のみで `scripts/fixtures/h264-high-aac.mp4`（High / I420 + AAC）を `decodebin3` で再生し、30 秒以内に `Got EOS` に到達する（`vah264dec` はランク NONE にして openh264 を使う）。progressive 経路のみの担保で、MSE 経路は手動確認が必要。
- **D（rpath）**: `gst-optional` 配下と `libgstvideoparsersbad.so` を `ldd` し、`libgst*` がすべて AppImage 内（`usr/`）に解決され、`not found` が無い（`libva*` はホスト依存のため許容）。C は `usr/lib` をパスに含むため rpath 自体は検証できず、D が `$ORIGIN/../../../../lib` を担保する。

リリースランナーは `ubuntu-24.04` に固定する。理由は、実行時に取得する Cisco 配布の OpenH264 2.4.1（`libopenh264.so.7`）と、ビルド環境の `libopenh264-7` の soname を一致させるため（`ubuntu-latest` = 26.04 は 2.6.0 / `.so.8`）。`ubuntu-latest` に戻す場合は、`OPENH264_VERSION`・`libopenh264-N` パッケージ名・`verify-appimage-media.sh` の `libopenh264.so.7` を同時に更新すること。

`release.yml` の `desktop` ジョブ（ubuntu のみ）では、tauri-action の**後**に、アップロードした AppImage そのもの（`src-tauri/target/release/bundle/appimage/`）を検査する（`Verify AppImage media bundle`）。

以前は tauri-action の前にも検査専用の AppImage をビルドしていた（事前ゲート）が、廃止した。同じアプリを 2 回フルビルドして約 4 分余計にかかるうえ、tauri-action が別途ビルドし直すため、事前に検査したものと出荷物が同一である保証も無かった。

その代わり、**検査に落ちた AppImage も下書きリリースには載る**。検査に失敗すると `desktop` ジョブが失敗し、`rewrite-updater-json` と `publish-release` も動かない。リリースは draft のままで自動公開はされないが、手動の公開操作は止められないため、公開前に全ジョブの成功を必ず確認する。

### ローカルでのフルビルド

`pnpm tauri:build` などで AppImage のフルビルドを試す場合は、事前に `./scripts/build-linux-codec-plugins.sh` で `src-tauri/gstreamer-plugins/` を生成する（未実行だと `Failed to copy custom files: "gstreamer-plugins/..." does not exist` で失敗する）。`pnpm tauri:dev` はこのディレクトリを参照しない。手順（依存の導入 → プラグインのビルド → AppImage ビルド → `verify-appimage-media.sh`）は`.claude/skills/linux-wsl-test/appimage-procedures.md` を参照。

`GSTREAMER_PLUGINS_DIR` を **CI 相当のプラグイン集合に固定**する手順が必要なのは、linuxdeploy-plugin-gstreamer が**システムのプラグインディレクトリ全部**を同梱するため。開発機には `gst-plugins-bad` / libav / vaapi などが入っていることが多く、そのままビルドすると CI と別物になり、検査 A が無関係な理由（システムの openh264 プラグイン経由の `libopenh264` など）で失敗する。CI 相当のディレクトリ（自作 3 種 `libgstfdkaac.so` / `libgstopenh264.so` / `libgstvideoparsersbad.so` を除いた、現行リリース AppImage と同じ `gstreamer-1.0/*.so` をシステムから複製したもの）を用意する。ビルドログの `Copying plugin: ...` がそのディレクトリ由来であることも確認する。

### 検証時の落とし穴

- 展開ツリー（`--appimage-extract` の `squashfs-root`）で実行する場合は `APPDIR` と `APPIMAGE` を手動で `export` する（AppRun のフックが `${APPDIR}` を使い、未設定だとプラグインパスが空になって検証が無効になる。`APPIMAGE` は AppImage 判定に使う）。実 `.AppImage` で検証してもよい。
- `GST_REGISTRY_1_0` を一時パスに分離する（`~/.cache/gstreamer-1.0` の共有レジストリを汚さない・古いレジストリに惑わされない）。
- `LD_LIBRARY_PATH` に**ホストの lib ディレクトリ（`/usr/lib/x86_64-linux-gnu` など）を入れない**。`LD_LIBRARY_PATH` は RUNPATH より優先されるため、ホスト版の `libgstcodecparsers` などに解決されて同梱側の欠落を見逃す。
- usr/lib 向けにソースビルドした `libgstcodecs` / `libgstcodecparsers` / `libgstvideoparsersbad` は、RUNPATH を AppDir 内の最終配置に合わせて patchelf する（`build-linux-codec-plugins.sh`）。ビルドツリー相対のままだと、システムに `libgstcodecparsers` が無い環境（CI ランナー）で linuxdeploy が `Could not find dependency` で失敗する。開発機にはシステム版があるため見逃しやすい。
- テスト素材は `format=I420` の High プロファイルにする。`x264enc` の既定（High 4:4:4）は openh264 が非対応で偽陰性になる。
- 検証用のホストの GStreamer と同梱側のバージョンは一致させる（CI は同一ランナーのため一致する）。

### HW デコード（VA-API）

VA プラグイン（`libgstva.so`）+ ホストの `libva` で `vah264dec` が選ばれ、`DMABuf` 出力でエラー無く再生できることを確認済み。`GST_PLUGIN_FEATURE_RANK=vah264dec:NONE` にすると `openh264dec` にフォールバックする（設定画面のチェックボックスと同じ仕組み）。

CPU 使用率の参考値（WebKitWebProcess 合計、5 秒間隔 12 サンプル平均、2026-10-09 の調査時の実測）: h264parse 無し（再生不可）33.5%、h264parse 追加＋ openh264 の SW デコード 52.5%。**参考値であり、同一動画・同一条件の比較ではない**（SW デコードでは、再生が成立して自動再生動画を実際にデコードする分だけ CPU が増える。HW デコードの効果は別途手動テストで確認する）。

### 動画タイムラインのスピナー・CPU 高止まり（解決済み）

**症状**: 動画を含むツイートを読み込むと、X のローディングスピナーが回り続け、`WebKitWebProcess` の CPU が高止まりする。動画を手動でクリックすると収まる。

**原因**: GStreamer のデコーダではなく、「動画の自動再生停止」（`videoAutoPlayStopEnabled`、`src-tauri/src/inject/_src/video_control.ts`）が X のプレイヤーと `play()` / `pause()` の無限ループを起こしていた。旧実装は `play` イベントのたびに `pause()` しており、X は pause されると `play()` を呼び直す。2026-10-09 の実測（Linux、動画 2 個、33 秒）で `play` 2614 回 / `pause` 2613 回（約 79 回/秒）。`readyState` は常に 4 でロードは完了、`waiting` / `stalled` は 0 回。

**対策（全 OS 共通）**: `HTMLMediaElement.prototype.play` を差し替え、未アンロックの `<video>`（mediaviewer 以外）について、(1) 最初の `play()` だけ本物を通す、(2) `playing` 直後に 1 回だけ `pause()` する、(3) 2 回目以降の `play()` は何もせず解決済みの Promise を返す。`play()` を経ない再生（`autoplay` 属性）には従来どおり `play` イベントでの `pause()` を保険として残し、最初の `play()` 通過中の動画だけ止めない。

**不採用案**:

- すべての `play()` を握りつぶす: ループは止まるが、X の期待する `playing` が来ず、スピナーが残った（実機確認済み）。
- `pause()` を 1 回だけにする: X の再試行が続く限りループが再発する見込みで、スクロールによる再マウントの再発防止（動画自動再生ブロックの無期限化）とも衝突する。
- Linux だけ機能を無効化する: 機能が Linux で効かなくなる。

**未確認**: Windows / Mac / Android での実機動作（手動テスト項目）。他 OS でも同じループは潜在的に起きうるが、実測していない。

### 取得（ダウンロード）の実装詳細

- アプリ起動時、ダウンロード先ディレクトリ（`$XDG_DATA_HOME` または `$HOME/.local/share` 配下の `com.natsuyasai.multicolumnx/gstreamer-openh264`）を `LD_LIBRARY_PATH` に含めた状態で自プロセスを再実行する（動的リンカが `LD_LIBRARY_PATH` を解釈するのはプロセス起動時一度きりのため、後から `set_var` しても反映されない）。
- `download_and_enable_h264` は main ウィンドウ以外からの呼び出しを拒否する。ファイル名 `libopenh264.so.7` は `OPENH264_LIB_FILENAME` を `media_codec.rs` と共有している。

**変更時の注意点**: Cisco OpenH264 のバージョン・SHA256（`openh264_fetch.rs` の定数）を更新する場合は、`apt-get download libopenh264-cisco7 && dpkg-deb -e` で実際の postinst スクリプトから最新値を取得して反映すること（憶測で埋めない）。

### AppImage の再起動（`relaunch_app`）

アプリの再起動は Rust コマンド `relaunch_app`（`src-tauri/src/commands/relaunch.rs`）経由で行う。`@tauri-apps/plugin-process` の `relaunch()` は使わない（plugin は削除済み。再起動を足すときは `relaunch_app` を使うこと）。

**背景**: tauri の再起動（`AppHandle::request_restart`）は `spawn` で子を作り、環境変数と fd を継承する。AppImage ではこれにより、新プロセスが旧マウント（`/tmp/.mount_*`）を指す `LD_LIBRARY_PATH` などのパス、`MULTI_COLUMN_X_LD_PATH_PRIMED`、旧マウントを開いたままの fd を引き継ぎ、旧 runtime と旧マウントが残ったままになる。自己更新後は新版が旧版のファイルを読みうる。実測で確認している。

**方針**:

- AppImage 実行中（`APPIMAGE` と `APPDIR` が非空で、`APPIMAGE` が絶対パス）のときだけ独自の経路を使う。それ以外（Windows / macOS / deb / 開発ビルド）は従来どおり tauri の再起動に委ねる。
- 環境の整理は汎用にする。`APPDIR` / `APPIMAGE` / `ARGV0` / `OWD` / `MULTI_COLUMN_X_LD_PATH_PRIMED` は丸ごと削除し、その他のコロン区切りの値は `APPDIR` 配下の要素を取り除く。判定はコンポーネント境界で行う（`/tmp/.mount_a` が `/tmp/.mount_ab` に一致しない）。値が空になったキーは削除する。`LD_LIBRARY_PATH` からは OpenH264 の配置先も除く。`MULTI_COLUMN_X_LD_PATH_PRIMED` が残ると新プロセスが再実行を省略してしまうため。UTF-8 でない値は旧マウントを指さないので無加工で渡す。
- 作業ディレクトリは `OWD` → `HOME` → `/` の順に、空でなく `APPDIR` 配下でなく実在するものを選ぶ。
- 子は `setsid` で親から切り離し、標準入力を閉じ、fd 3 以上のうち CLOEXEC が立っていないものだけを `/proc/self/fd` から列挙して `pre_exec` で `close` する。`close_range` による全閉じは使わない。std の `Command` が exec 失敗の報告に使う CLOEXEC のパイプまで閉じてしまい、起動失敗が成功に見えるため。`/proc/self/fd` が読めなければ fd を閉じずに続行する。
- 起動は `RunEvent::Exit` で行う。`relaunch_app` は計画（`PendingRelaunch`）を作ってアプリの終了を要求するだけにする。計画作成時に `APPIMAGE` が存在しなければ `Err` を返し、アプリは終了しない。`Exit` 時の spawn 失敗はログのみ。呼び出し元はメインウィンドウに限る。
- 起動の直前に二重起動の検出を解除する（`tauri_plugin_single_instance::destroy`）。tauri が解除するのは `RunEvent::Exit` のコールバックの後なので、解除しないと新プロセスが2つ目の起動と見なされてすぐ終わり、再起動にならない。
- `APPIMAGE` が存在しないとき（起動後に本体を移動・名前変更・削除した場合）のエラーは種別 `relaunch.appImageMissing`（`detail` は本体のパス）で返す。フロントは「今すぐ再起動」を押した場所（H.264 ダイアログ / 設定画面の動画再生の項目）のボタン近くに `role="alert"` で表示し、ボタンは残して再試行できるようにする（`useH264Setup` の `relaunchError`。押し直すと結果が出るまで前回の失敗を消す）。ログに出すだけでは画面に何も出ず、押しても反応が無いように見えるため。

**不採用案**:

- spawn してから exit する案: 新旧プロセスの生存期間が重なり、旧プロセスが開いている間に新プロセスが起動して、設定ファイルやロックを取り合う。
- `setenv` で自プロセスの環境を書き換えてから `request_restart` する案: 他スレッドが動いている最中の `setenv` は安全でなく、fd と作業ディレクトリも直せない。

**テスト方針**: 環境整理・起動方法の判定・作業ディレクトリ選択・fd 選別は純粋関数に切り出して単体テストとプロパティテスト（proptest）で検証する。`relaunch_app` の登録は ACL の契約テスト（`acl_contract.rs`）が検査する。実プロセスの再起動は自動化できないため手動で確認する。

**検証方法**: 実プロセスの再起動後、新プロセスの PID の環境変数・fd・maps に旧マウント（`/tmp/.mount_*`）が残っていないこと、旧 runtime が残っていないことを確認する（手順: `.claude/skills/linux-wsl-test/appimage-procedures.md`）。

## 二重起動時にウィンドウを前面に出す（`linux_window_focus`）

2つ目の起動の通知を受けた1つ目は、Linux では tao の `set_focus` ではなく `present_for_user_launch` でメインウィンドウを前面に出す。

- **`set_focus` では GNOME（X11 / XWayland）で前面に出ない。** tao は時刻 0 で `present_with_time` を呼び、GTK3 が X11 では「このアプリの最後の操作時刻」に置き換える。利用者が別のウィンドウを使っていると、その操作より古いのでフォーカス奪取防止で拒否され、「注意を求めている」印（`_NET_WM_STATE_DEMANDS_ATTENTION`）が付くだけになる。同じアプリへ `_NET_ACTIVE_WINDOW` を時刻だけ変えて送り、X サーバーの現在時刻なら前面に出ることを確かめた。
- **最小化中の `set_focus` は何もしない。** `unminimize` は非同期なので、直後に呼んでも最小化中と判定される。
- 2つ目の起動は利用者の操作なので、通知を受けた時点の X サーバーの時刻を使う。起動通知のトークン（`DESKTOP_STARTUP_ID` / `XDG_ACTIVATION_TOKEN`）は、`tauri-plugin-single-instance` が引数と作業フォルダしか渡さないため使えない。
- 前面に出すかを最後に決めるのはウィンドウマネージャーなので、拒否する環境では「注意を求めている」印だけになる（許容する）。確認済みなのは GNOME の XWayland だけ。Wayland ネイティブ（`GDK_BACKEND=wayland` 相当）では時刻を取れず、前面に出ないことがある。ネイティブ描画のときだけこの経路を通る。
- 前面化はウィンドウマネージャー次第で自動テストにできない。変更したら、**アプリを一度クリックしてから**別のウィンドウをクリックし、アプリが通常の状態と最小化した状態の両方で、2回目の起動を手で確かめる。起動後に一度も操作していないと GTK に操作時刻が無く、不具合があっても前面に出てしまう。

## ネイティブ描画（Wayland）

**背景**: X11（XWayland）では WebKitGTK（GTK3）が GPU のバッファを直接合成できず、毎フレーム CPU でコピーする（`webkit://gpu` の Buffer format が `[Mapping]`）。Wayland では `[Rendering]` になる。Wayland はトップレベルの絶対配置を許さないので、カラムをメインウィンドウの子にする。

試作での比較（480x1000 のページ 4 枚、1920x1200 / 60Hz、Intel の内蔵 GPU。CPU は WebProcess・アプリ・Xwayland・gnome-shell の合計、1 コア = 100%）:

| 負荷            | X11 独立ウィンドウ    | X11 埋め込み          | Wayland 埋め込み      |
| --------------- | --------------------- | --------------------- | --------------------- |
| 全面アニメ 4 枚 | 34〜43fps / 160〜198% | 25〜27fps / 152〜159% | 59〜60fps / 123〜182% |
| 720p 動画 3 本  | 30fps / 111〜115%     | 未計測                | 30fps / 69〜70%       |

**設計判断**:

- **X11 のまま速くする手段は無かった**: `GDK_GL=always` は `[Mapping]` のまま。`WEBKIT_DMABUF_RENDERER_DISABLE_GBM=1` は表示上 `[Rendering]` になるが、速さはほぼ変わらない。共有メモリ（`WEBKIT_DMABUF_RENDERER_FORCE_SHM=1`）は 55fps になるが CPU が増える。
- **子 WebView は `add_child` で座標どおりに置ける**: tauri-runtime-wry 2.13.0 は `unstable` のとき、WebView を `GtkFixed` の派生（`TauriWebviewContainer`）に入れる。以前の「GTK の VBox に積まれて位置が無視される」制約はもう無い。
- **`GDK_BACKEND` は起動のたびに上書きする**（`linux_display::configure_gdk_backend`）。再起動した子が前の値を引き継ぐため。`MULTI_COLUMN_X_DISPLAY_BACKEND` は読んだ直後に環境から消す。残すと、この変数で起動して設定を直し、アプリ内で再起動しても従来の描画のままになる。
- **ウィンドウの大きさは別のキーに記憶する**（`native_size.rs` の `nativeWindowSize` / `nativePopupSize`）。Wayland では位置が常に 0,0 で、`inner_size` に枠と影が含まれる（1000x700 が 1052x789）。従来のキーに書くと、位置が壊れて起動のたびに大きくなる。単位も、方式で表示倍率の扱いが違うため論理 px にする。
- **作成時にフォーカスを移さない**（`.focused(false)`）。同じウィンドウの中なので、自動復旧のたびに入力中のカラムからキー入力を奪い、未読の印も消してしまう。逆に、フォーカスのあるカラムを隠すときはメイン UI へ移す。
- **画面外に作るカラムは、隠す前に大きさを割り当てる**（`column_native::fix_initial_size`）。GTK は非表示のものを配置しないため、そのまま隠すとページがウィンドウ全体の幅で読み込まれ、表示したときに組み直しになる（必ずではなく、作り直し 12 回中 3 回で起きた）。

**変換候補の位置の補正**（`linux_ime_cursor.rs`）: WebKitGTK は変換候補の基準位置に WebView の位置を足して渡し、GTK3 の im-wayland も同じ分を足す。左上に無い WebView では、候補の窓がカラムの位置の分だけ離れて出る（実測: カラムが (380, 160) のとき、ちょうどその分ずれる）。公開の差し込み口が無いため `WebKitInputMethodContextClass` の `notify_cursor_area` を差し替えて 1 回分を引く。**WebKitGTK か GTK の側で直ると逆向きにずれる**ので、更新したら変換候補の位置を確かめる。

**既知の制限**:

- メディアの拡大表示はカラムでだけ出る（ポップアップウィンドウは対象外）。カーソルとウィンドウの画面上の位置を読めないため、メインウィンドウの中に重ねて表示し、ウィンドウの外へは出せない（[media-preview-notes.md](media-preview-notes.md)「ネイティブ描画（Linux の Wayland）」）。
- ウィンドウとポップアップの位置は記憶できない。大きさだけを記憶する。
- 最小化しているかを判定できない。最小化に連動する自動更新の見送りは、非アクティブの判定だけになる。
- 2 つ目の起動で前面に出ず、注意を求める通知だけになることがある。
- 接続できた後に描画だけが失敗しても、自動では戻らない。

**検証方法**: 隔離したヘッドレスの GNOME（`gnome-shell --headless --virtual-monitor …`）なら、利用者の画面に触れずに確かめられる。入力は `org.gnome.Mutter.RemoteDesktop` で送る。**`XDG_RUNTIME_DIR`・`XDG_CONFIG_HOME`・`XDG_DATA_HOME` と D-Bus を必ず分ける。** `XDG_RUNTIME_DIR` を共有すると、終了時に利用者の `at-spi/bus` のソケットが消え、新しく起動したアプリが支援機能に接続できなくなる（実際に起こした）。

## X のページの数字が絵文字フォントで描かれる（WebKitGTK）

**現象**: X のページの数字・`#`・半角スペースの字送りが約 1.25em に広がり、「3 5」のように見えていた。Chromium で x.com を開いたときは起きない。

**原因**: X のフォント指定（`XEmojiOverrides, "Segoe UI", Meiryo, system-ui, …, "Apple Color Emoji", "Noto Color Emoji", …, sans-serif`）のうち、Linux に実在するのは `Noto Color Emoji` と `sans-serif` だけ。WebKitGTK は ASCII の字形を持つ最初のフォントとして `Noto Color Emoji` を選ぶ。Chromium は ASCII を絵文字フォントで描かない。スタックから `"Noto Color Emoji"` だけを外すと幅が戻ることを実機で確かめた（13px の「35」が 32.4px → 14.4px）。

**対処**: Linux のときだけ、X のページ（カラム・ポップアップ・投稿ウィンドウ）に `inject/_src/emoji_font_fix.ts` を注入する。同名の `@font-face{font-family:"Noto Color Emoji";src:local("Noto Color Emoji");unicode-range:U+0080-10FFFF;}` で、ASCII を絵文字フォントの対象から外す。注入するかは Rust が `cfg!(target_os = "linux")` で決める（`InitScriptParams.emoji_font_fix_enabled`、`emoji_font_fix_script`）。外部サイトのカラム（最小注入）には入れない。

**副作用**: キーキャップ絵文字（`#️⃣` など、数字 + U+FE0F + U+20E3）は絵文字フォントで描かれなくなる。

**採らなかった案**:

- X の `font-family` を CSS で上書きする: X は各所でフォントを指定しているので上書き範囲が広く、X の変更で壊れやすい。
- スタック中の名前（`"Segoe UI"` など）に別名を定義して、数字だけ特定のフォントにする: フォント名の決め打ちになり、そのフォントが無い環境では効かない。
- WebKitGTK の既定フォント設定: ページがフォントを明示しているので効かない。
- アプリ専用の fontconfig（`FONTCONFIG_FILE`）で絵文字フォントの ASCII を除外する: メイン UI を含むアプリ全体のフォント解決が変わる。ユーザーの fontconfig の引き継ぎや AppImage の環境変数まで絡み、影響が大きい。

**検証方法**: WebKit インスペクタ（`autonomous-manual-test` の `wk.cjs`）でカラムに接続し、`document.fonts` とフォント指定ごとの文字幅を測る。数字の要素の幅が通常の文字幅（13px で 1 桁約 7px）になっていることを確認する。

## X の読み込み中の光る帯が待機中も CPU を使い続ける（WebKitGTK）

**現象**: 8 カラムを表示して何も操作していないのに、WebKitWebProcess・Xwayland・アプリ本体・gnome-shell の CPU 使用率の合計が 165〜195%（100% = 1 コア）になっていた。

**原因**: X は読み込み中の画像や項目の仮表示の `::after` に、光の帯が流れる無限アニメーション（`x-skeleton-shimmer`。RTL は `x-skeleton-shimmer-rtl`）を付ける。遅延読み込みの画像は画面外にある間ずっと「読み込み中」なので、見えない所で 20〜40 個が動き続ける。加えて、従来の描画では XWayland で動くため（`linux_display.rs`）、WebKitGTK（GTK3）は GPU のバッファを直接合成できず、毎フレーム CPU でコピーする（`webkit://gpu` の Buffer format が `[Mapping]`。Wayland では付かない）。1 つ動くだけで再描画が止まらない。

**対処**: Linux のときだけ、X のページ（カラム・ポップアップ・投稿ウィンドウ）に `inject/_src/skeleton_shimmer_stop.ts` を注入し、帯の `::after` を `content: none` と `animation: none` の両方で消す。灰色の枠は要素本体の背景なので残る。同じ画面での比較で、合計は約半分以下に下がった（計測値は画面の状態で変わる）。

**落とし穴**:

- `content: none` だけでは足りない。描画は消えて Xwayland の負荷は下がるが、`document.getAnimations()` に帯のアニメーションが残り、WebKitWebProcess の CPU が下がらないことがある（計算後の `content` は `none`）。`animation: none` を併用すると残らない。jsdom では再現しないので、変更したら実機で数える。
- 画像用のクラス（`has-[img[data-loading]]:x-skeleton-shimmer` / `x-image-shimmer`）は読み込み後も要素に残る。クラス名だけで `::after` を消すと、読み込み後に付く別の装飾まで消えうるため、X と同じ `:has(img[data-loading])` の条件に絞る。
- リンクのポップアップは外部サイトも開くので、ポップアップ側は X のページかを実行時に判定してから動かす（`popup_skeleton_shimmer_stop_script`）。
- X がクラス名を変えると効かなくなり、CPU 使用率が元に戻る（表示は壊れない）。

**採らなかった案**:

- 同名の空の `@keyframes` で上書きする: CPU は同じくらい下がるが、アニメーション自体は動き続け、後から読み込まれた X の CSS に負けうる。
- `animation: none` だけにする: 帯が静止した状態で残りうる。
- 画面外の帯だけ止める: 読み込みの終わらない画像が 1 つ見えているだけで負荷が下がらない。
- `WEBKIT_DISABLE_DMABUF_RENDERER=1`: 全面アニメーションは滑らかになるが、動画再生時の WebProcess の CPU が約 27% から 130〜164% に増えた（720p × 3、検証用の小さな窓で計測）。

**検証方法**: WebKit インスペクタでカラムに接続し、`document.getAnimations()` に `x-skeleton-shimmer` が無いことを確認する。CPU は、注入した style の `disabled` を切り替えて同じ画面で比べる（要素を消すと自己修復で戻る）。計測中にインスペクタから短い間隔で評価を繰り返すと、それ自体が負荷になる。
