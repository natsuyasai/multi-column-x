# 領域別の検証・再現手順

開発ノートから移した、領域ごとの実機検証・再現の手順。理由・背景は各「元のノート」を参照。

## WebView2 + CDP での実機検証（外部リンクの新規ウィンドウ）

元のノート: docs/development/external-link-new-window-notes.md「実機での検証方法（WebView2 + CDP）」

WebView2 + CDP で iframe 内リンクのクリックから既定ブラウザが開くことを実機検証する（browser-extensions-notes.md からも CDP でのカラム観察に流用される）

### 実機での検証方法（WebView2 + CDP）

カラムはアカウントごとに別のデータディレクトリ（= 別の WebView2 環境）を使うため、固定ポートでは最初の環境しか掴めない。

1. アプリを終了し、`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=0` を設定して起動する（開発なら `pnpm tauri:dev`）。
2. 各データディレクトリ（`%APPDATA%\com.natsuyasai.multicolumnx\accounts\<account>\EBWebView\DevToolsActivePort` など）の 1 行目がポート番号。
3. `http://127.0.0.1:<port>/json` で各カラム（`type: page`）と YouTube の iframe（`type: iframe`）が列挙される。
4. `Input.dispatchMouseEvent` で本物のマウスクリックを送る。外部ブラウザが開いたかは、既定ブラウザのウィンドウタイトル変化で判定できる。

## 実アプリ（WebView2）での inject の検証

元のノート: inject-ipc-shortcuts-notes.md「実アプリ（WebView2）での検証手順」（自動更新の節の配下）

実アプリ（Windows / WebView2）のカラムへ CDP で接続し、カラム寸法など実アプリ固有の条件で inject の挙動を検証する。

Chrome 拡張だけでは、カラムの寸法など実アプリ固有の条件（例: 高さ 1424px）を再現できない。実アプリの検証は、`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=0 --remote-allow-origins=*"` を付けて `pnpm tauri:dev` し、アカウントごとのデータフォルダ（`%APPDATA%\com.natsuyasai.multicolumnx\accounts\<id>\EBWebView\DevToolsActivePort`）の 1 行目のポートに CDP（`http://127.0.0.1:<port>/json`）で接続する。ポートを固定（9222 等）にすると、アカウントごとに別の WebView2 環境が起動するため最初の 1 つしか取れない。inject を変更したら `pnpm build:inject` を実行すると、開発起動中のアプリが再ビルドされる。

（関連: 実機で CDP から検証するときは `Page.reload` しない。注入済みの設定が消えるため、アプリを再起動して確認する。）
（関連: 通知カラムの報告の確認は、メインウィンドウ（`http://localhost:1420/`、`%LOCALAPPDATA%\com.natsuyasai.multicolumnx\EBWebView\DevToolsActivePort`）の未読バッジ（`[data-testid="unread-badge"]`）で行う。`__TAURI_INTERNALS__.invoke` は書き換えられず、Tauri の IPC は CDP の Network にも出ない。）

## ブラウザ拡張機能の実機確認（PoC）

元のノート: docs/development/browser-extensions-notes.md「テスト方針」内の「実機 PoC 手順」

Windows 実機で拡張機能の追加・無効化・削除・再起動後の維持・複数アカウント適用を確認する（webview2.rs と reconcile の実動作は自動テストで担保できないため）

- **実機 PoC 手順**（Windows 実機。webview2.rs と reconcile の実動作は自動テストで担保できない）:
  1. `pnpm tauri:dev` で起動し、設定画面の「拡張機能」タブからフォルダ指定または「ブラウザから検出」（Chrome / Edge）で追加する。
  2. 追加後に全カラムが再読込され、content script が x.com のカラム上で動くことを確認する。
  3. 無効化 / 削除 / 再有効化を行い、全アカウントのカラムに反映されることを確認する。
  4. 「ポップアップを開く」「オプションを開く」で別ウィンドウが開き、選択中アカウントのデータで動作することを確認する。
  5. アプリを再起動して拡張一覧が維持されること、Chrome / Edge 側の拡張を更新 / 削除した後の再起動で追従する（または「見つかりません」表示になる）ことを確認する。
  6. 複数アカウントで共通に適用されること、新規アカウント追加直後のカラムで拡張が使えることを確認する。

## 狭い画面へ切り替えた後のレイアウトの再現（Android）

元のノート: inject-ipc-shortcuts-notes.md「狭い画面へ切り替えた後のレイアウト補正（`mobile_area_hide.ts`、Android）」の「再現手順」

広い幅で読み込んだ後に狭い幅へ切り替えたときのレイアウト崩れ（タイムライン先頭が固定タブの下に潜る）を Android エミュレータで再現する。

1. `adb shell "wm size 1968x2184; wm density 480"` を実行してからアプリを起動する。
2. アプリを起動したまま `adb shell wm size 1080x2520` で狭い画面へ切り替える。
3. 確認後は `adb shell "wm size reset; wm density reset"` で戻す。

密度 420（749dp）で起動した 1 回の試行では再現しなかった。

## メディアのポップアップ（複数カラム表示時）の確認（Android）

元のノート: docs/development/android-notes.md「メディアのポップアップ（複数カラム表示時）」>「検証手順」

複数カラム表示時のメディアのポップアップをエミュレータで確認する手順

- エミュレータ（タブレット AVD、幅 600dp 以上）で 2 列表示 → タイムラインの画像・動画をタップ → 全画面ポップアップが開く → 戻る → 回転（1 列）でカラム内表示に戻ることを確認する。X への外部影響のある操作はしない。
- **リリースビルド（R8）で `setMediaPopupActive` が呼べること**を必ず確認する。

## WebView レンダラーの異常終了の再現（Android）

元のノート: docs/development/android-notes.md「WebView レンダラーの異常終了」>「再現・検証方法」

カラム WebView の描画プロセスの異常終了を再現して復旧を確認する手順

CDP でカラムの WebView に `Page.crash` を送る（`chrome://crash` への遷移でも再現する）。エミュレータでは `adb forward` で WebView の devtools ソケットへ接続する。表示中・非表示のカラム、ホームキーでバックグラウンドにした状態、連続クラッシュ（上限で止まったカラムを再読み込みで戻せること）を確認する。

## 端末引き継ぎ（Auto Backup）のローカルトランスポート検証（Android）

元のノート: docs/development/android-notes.md「端末引き継ぎ（Auto Backup / 端末間転送）」>「実機/エミュレータでの検証手順（ローカルトランスポート）」

Google の実クラウドバックアップ・実機間 D2D 転送を使わずに、Auto Backup（`MultiColumnXBackupAgent`）の実装が機能していることを検証する手順

```bash
## バックアップ有効化・ローカルトランスポート選択
adb shell bmgr enable true
adb shell bmgr transport com.android.localtransport/.LocalTransport

## 重要: トランスポートに残っている過去のバックアップセットを必ず消してから検証すること。
## wipeを省略すると、backupnowが実質何もしなくても（K/Vへのフォールバック等で）
## 古いバックアップセットがrestoreで復元され、あたかも成功したかのように見える
## 誤検証（false positive）が発生する。
adb shell bmgr wipe com.android.localtransport/.LocalTransport com.natsuyasai.multicolumnx

## 復元検証用に主要ファイルのmd5を事前記録しておく（settings.jsonは空アプリでも
## 同一ハッシュになりうる＝復元有無を判別できないため、Cookies DBの方を主たる証拠とする）
adb shell "run-as com.natsuyasai.multicolumnx sh -c 'find /data/data/com.natsuyasai.multicolumnx/app_webview -name Cookies -exec md5sum {} \;'"

## バックアップ実行。Successであることに加え、adb logcatで
## 「Package <pkg> with progress: X/Y」が出力されることを必ず確認する
## （出ていなければonFullBackup()経由でデータ転送されていない疑いが強い。後述）
adb logcat -c
adb shell bmgr backupnow com.natsuyasai.multicolumnx
adb logcat -d | grep -i "with progress"

## 全データ消去→復元
adb shell bmgr list sets   # トークン確認（例: "1 : Local disk image"）
adb shell pm clear com.natsuyasai.multicolumnx
adb shell bmgr restore 1 com.natsuyasai.multicolumnx   # <トークン> <パッケージ名>の順。単に"restore <package>"はサポート外

## md5再取得してCookies DBが事前記録と一致すること、アプリを起動してクラッシュしないことを確認
adb shell am start -n com.natsuyasai.multicolumnx/.MainActivity
```

「除外ロジックが実際に機能しているか」を判別できる検証をすること。`bmgr backupnow` が `Success` を返すだけでは、鍵バリューAPI（空実装）が正常終了しただけの可能性を否定できない（`fullBackupOnly` 漏れのケース）。判別には以下が有効:

- `bmgr backupnow` / `bmgr fullbackup` 実行中のログに `Package <pkg> with progress: X/Y` が出力されることを確認する（`adb logcat` を都度 `-c` でクリアしてから実行）。これが出ていれば `onFullBackup()` 経由でデータが実際に転送されている証拠になる。出ない場合は鍵バリューAPIにフォールバックしている疑いが強い。
- 除外対象ディレクトリ配下（例 `app_webview/<Profile>/Service Worker/`）に `dd if=/dev/zero of=... bs=1M count=100` 等で25MBクォータを明確に超えるダミーファイルを作り、`bmgr backupnow` が `Size quota exceeded` にならず `Success` すること、かつ復元後（**`pm clear` → `bmgr restore` 直後、`am start` で起動する前**）に `run-as <pkg> sh -c 'find .../app_webview -iname "Service Worker"'` が空を返すことを確認する。**アプリを起動する前に確認すること**（起動するとWebViewが再初期化し、ディレクトリが自然に再生成されて判別できなくなる）。
- リリースビルド（`run-as` が使えない debuggable=false）では上記のファイル直接確認ができないため、`bmgr backupnow` の `progress` ログ出力の有無と、復元後にアプリがクラッシュせず起動できることの2点で代替確認する。

注意:

- `pm clear` 直後のアプリは OS 上「force-stopped 状態」として扱われ、その状態のまま `bmgr backupnow` を叩くと `Backup is not allowed` で失敗する。バックアップ対象アプリは事前に一度フォアグラウンド起動しておく（`adb shell am start` 等）。署名の異なるビルド（デバッグ版⇔リリース版）を入れ替えてインストールすると、インストール時の自動リストアが signature mismatch で失敗し、アプリが force-stopped 状態のままになる。ビルド種別を切り替えて検証する場合は、インストール直後に必ず `am start` で一度フォアグラウンド起動すること。
- `adb shell run-as <pkg> sh -c '...'` は、複数コマンドを一度に文字列連結して渡す場合、シェル呼び出しの引数分割でクォートが失われ空白を含むパス（`Service Worker` 等）が壊れることがある。コマンド全体を1つのダブルクォート文字列として `adb shell` に渡す（`adb shell "run-as pkg sh -c '...'"`）と正しく解釈される。
- リリース前に実機2台での端末移行フローを手動確認する際、実際にログイン済みの複数アカウントを持つ状態でのバックアップ→復元ラウンドトリップも併せて実施すること（これまでの検証は100MBダミーファイル・空マーカーファイルの合成データのみ）。
