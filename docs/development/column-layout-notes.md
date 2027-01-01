# カラムレイアウト・ナビゲーション 開発ノート

グリッドレイアウト・カラム並べ替え・モバイルのカラム切り替えに関する設計判断・落とし穴を記録する。

## グリッドレイアウト・カラム WebView の座標計算

- Tauri v2 の子 WebView は OS ネイティブウィンドウのため、CSS の `z-index` は機能しない。ダイアログ表示中は `hideColumnWebviews()` で全 WebView を画面外に退避し、閉じると `recalculateAllBounds()` で復元する。この挙動は `src/hooks/useColumnWebviewEvacuation.ts` の `dialogOpen` effect が制御する。
  - `dialogOpen` effect は `anyDialogOpen` の変化のみで発火し、他の依存では再実行しない設計。App から `useAppColumnEvacuation` 経由で呼ぶ位置で effect の実行順が決まるため、呼び出し位置を動かさないこと。
  - 位置を native へ送る直前にも `dialogOpenRef` を見る（`recalculateDesktopBounds`）。契機ごとに見ると、スクロール・ウィンドウの移動・リサイズの待ち時間・直列化の保留分のどれかが漏れ、カラムがダイアログの前面に出る。
  - 作成中に開いたダイアログの退避は、存在しない WebView に当たって空振りする。`useDesktopColumns` が作成の完了の通知を受けて、退避（表示中）か配置（それ以外）をする。Linux は非表示で作成するため、この配置が無いと表示されない。
  - 新しいダイアログ・ポップアップ系 UI を追加する際は、`anyDialogOpen` の条件に追加する必要がある。条件は `src/hooks/useAppColumnEvacuation.ts` で `isAnyDialogOpen({ ... })` に渡すオブジェクトで、いずれかが true なら退避する。新しいダイアログはこのオブジェクトにキーを足す。
- Windows の最小化では、主窓の中身のネイティブの大きさは 0 になるが、メイン UI のページの大きさは変わらず `resize` も届かない（実測）。カラムの再配置は起きないため、最小化のための対処は要らない。

## 配置エディタ（アプリ設定の「カラム配置」）

用語は、画面の「カラム」が `Column`、配置上の「列」はコードでは lane と呼ぶ。

- **下書きは `Column[]` ではなく lane のモデル**（`columnLayoutState.ts`）。`lanes`（列ごとのカード id の配列）・`unassigned`・`heights` だけを持つ。行詰め・空き列・位置の重複・列の移動や削除が配列操作だけで書け、位置と高さ以外を持たないので適用が他の設定を巻き戻さない。lane には安定した `key` を持たせる（列を移動しても React の要素とドラッグ後のフォーカスが移動先に付いていく）。
- **適用は、最新の `columns` へ id 単位で位置・高さだけをマージする。** 設定画面を開いている間に `columns` が変わり得る（「カラム既定値」の全カラムへの適用）ため、開いた時点の `Column` を書き戻さない。下書きの初期値は開いた時点で固定する。
- **未割当があると適用できない（デスクトップ）。** 未割当（`gridRow` / `gridCol` = 0）は保存しても、再起動時に `migrateColumn` がどこかの列へ割り当て、位置が重なることもある。
- **ドラッグの衝突判定は `pointerWithin` だけにし、近い落とし先へのフォールバックをしない。** closest 系を足すと、置けない場所で離しても移動してしまい、取り消せなくなる。
- **キーボードの移動先は矩形の衝突判定ではなく純粋関数（`nextKeyboardTarget`）で決める。** 列が折り返しても結果が変わらず、jsdom でもテストできる。移動の開始は Space だけ（Enter は吹き出しを開く）。
- ポインタのドラッグは jsdom で検証できないので、Story の play で確認する。
- Android は並び順のリストのままで、列（カードのある列）単位の入れ替えだけを行う。

## モバイルのカラム切り替え（スワイプバー）

- 当初は `MobileTabBar` 自体への横フリック検出で実装していたが、タブバーは `.tabs` が `overflow-x: auto` かつ各タブ `min-width: 100px` のため、カラムが増えて横スクロールが必要になる場面（＝フリック機能が最も欲しい場面）で横スクロールと操作が衝突し、この方式は破棄した。次にタブバー直上に専用の非スクロール帯 `MobileSwipeBar`（React/DOM 実装、帯の高さ分だけカラム WebView の bounds を縮めて隙間に露出させる方式）を作ったが、後述の理由でネイティブオーバーレイへ置き換えた。
- **現在の実装（ネイティブオーバーレイ化）**: Android のカラム WebView は `contentRoot.addView()`（`ColumnWebViewManager.kt`）で追加された素の Android View であり、CSS の `z-index` が効かず Z順は View 階層への追加順で決まる。DOM 実装のままでは「スワイプ領域をカラムより手前に表示する」「透過時にカラムの中身を透けさせる（`View.alpha`）」の2点を満たせないため、スワイプバーの視覚描画・タッチ検知を丸ごと Android ネイティブ（Kotlin）の `SwipeBarOverlayView` へ移植し、カラム WebView の `addView` 後（＝最前面）に重ねるオーバーレイにした。React 側の `MobileSwipeBar` は削除し、カラム WebView の高さもスワイプ領域分を含むよう変更した（＝画面下部の「隙間」は無くなった）。
- オーバーレイの座標は `Gravity.BOTTOM + bottomMargin` のような相対配置ではなく、カラム WebView と同じ絶対 `y`（`viewportHeight - MOBILE_TAB_BAR_HEIGHT - swipeAreaHeight`。JS 側 `mobileColumnLayout` と同じ計算元）を Rust 経由で `MainActivity.setSwipeBarOverlay` に渡し、`topMargin` で配置する（`showColumnWebView` と同じ流儀）。相対配置にしないのは、IME 表示時や画面回転時に `WindowInsetsCompat` リスナーが `contentRoot` の実効高さを変える一方、カラム WebView は JS 側で計算した絶対座標のまま追従しないため、座標系が別ソースだとズレるからである。**回転・リサイズでは `columnsRestored` や設定・テーマ・ダイアログ開閉のいずれも変化しないため、`window.addEventListener("resize", ...)`（`useDesktopColumns.ts` の `handleResize` と同じ 100ms デバウンスパターン）で明示的に `syncMobileSwipeBar()`（`useMobileSwipeBarSync.ts`）を呼び直す必要がある**（呼び忘れるとカラムだけ再配置されオーバーレイが古い位置に残り、`View.alpha` は CSS `pointer-events` と異なり透明でもタッチを吸収するため誤タップの原因になる）。
- **View の重なり順（Z順）の不変条件「拡大表示 > popup > overlay(スワイプバー) > column > main」は `MainActivity.restoreOverlayOrder()` に集約している（拡大表示は `android-notes.md`「メディアの拡大表示（長押し）」）。** `bringToFront()` を個別の箇所に散在させず、`createColumnWebView` / `createPopupWebView` の両方（`contentRoot.addView` 直後）から呼ぶことで、`recreateAllWebviews`（再認証・全再読込）でポップアップ表示中に新しい column/overlay が追加されても順序が崩れない。**将来 `contentRoot.addView()` する新しい View 種別を追加する場合は、この不変条件を意識し、必要なら `restoreOverlayOrder()` の呼び出しを追加すること。**
- タッチ判定は `SwipeGestureResolver`（純粋関数、Android 非依存）に切り出し、`SwipeBarOverlayView.onTouchEvent` から呼ぶ。しきい値は移動量 `40dp` 以上・`|dx| > |dy|`（縦移動が横移動以上＝斜め方向優勢なら無効）の2条件で、時間制限は無い（旧 DOM 実装にも時間条件は無かった）。`progress`（指の移動方向の強調表示）は `SwipeBarOverlayView` がローカルで即座に描画し、`switching`（遷移確定フラッシュ）は自前判定せず、React 側の `navigateColumn` が実際に遷移を決定したときだけ `flashMobileSwipeBar` 経由で明示的にトリガーする（`navigateColumn` の早期return時にフラッシュしてしまう退行を防ぐため。遷移可否の権威は常に React 側に置く）。
- 過去に見つかった不整合: モバイル column WebView の bounds が、作成時は `y: 0` なのに `setActiveColumn` / `restoreMobileColumns` でのリサイズ時だけ `y: 56`（当時のタブバー高さ）になる不整合があった。アプリが動作していたのは作成時の `y: 0` がそのまま効いていたためで、たまたま表面化していなかった。正しくは常に `y: 0` とし、`mobileColumnLayout` という単一の純粋関数に一本化している。同種のレイアウト計算を追加する際は、作成時とリサイズ時で bounds 計算ロジックが分岐していないか確認すること。
- 却下した代替案: ボリュームキーでの切り替え（メディア音量操作と競合するため）、2本指スワイプ（片手操作に不向きなため）。
- **複数列表示でタブ選択しても表示窓を動かさない**: `mobileColumnLayout` は窓の先頭を毎回アクティブ index から導出していたため、表示中のカラムをタブで選ぶとそれが左端へ来て並びがずれていた。`windowStartId`（任意入力）を渡すと窓を維持し、アクティブが窓外に出るときだけ最小限（1 カラム分）ずらす。窓先頭は `useMobileColumns` の `windowStartIdRef` に保持し（永続化しない）、`setActiveColumn(id, { keepWindow: true })` のときだけレイアウトへ渡す。維持するのはタブ選択（表示中のカラム。`selectColumn`）・スワイプ（`navigateColumn`）・WebView 再作成のみで、非表示カラムのタブ選択・カラム追加・削除・起動時復元は従来どおりアクティブ基準で再計算する。窓先頭が削除済み ID の場合は従来導出へフォールバックする。ストア保存にしなかったのは、再起動時はアクティブ基準で復元する仕様のため。

## グリッドレイアウトの割り切り仕様

- 縦積みで `heightMode: "fixed"` の合計が `containerHeight` を超える／下回るケースは明示的に未対応。オーバーフロー時のクリップや自動圧縮ロジックは存在せず、「空きスペースはそのまま空白になる」という割り切り仕様になっている。
- `order` フィールドは `gridRow` で代替可能になった後も、後方互換のためあえて残す設計判断をしている。
- 新規カラムはグリッドの空きセルを探すのではなく、常に「既存カラムの最大 `gridCol` + 1」（同一行に横積み）へ配置される。行方向への自動積み増しは行わない。
- ヘッダーをスクロールコンテナ内蔵の `headerRow` から、各カラム個別の `position: absolute` 要素に変更した経緯があり、`recalculateAllBounds` 実行時にヘッダーの DOM 位置も同時に更新しないとスクロール追従が壊れる。ヘッダー関連のレイアウト変更をする際は、この2つの更新が必ずセットであることに注意する。

## 設定の埋め込みとカラム WebView の再構築

- 画像ぼかし・小さい画像・カスタム CSS・広告非表示などの設定値は、カラム WebView の作成時に `initialization_script` へ埋め込まれる（`build_column_init_script`）。個別設定は `create_column_webview` に渡す `column.settings`、全体設定は永続化済みの `settings.json` から Rust が読む。そのため、`eval` で上書きしても `location.reload` しても、埋め込み済みの値は WebView を作り直すまで変わらない（Issue #253）。
- **古さの判定は「構築時の署名」で行う。** `createColumnWebview` が成功したとき、埋め込まれる項目だけから作る署名（`src/lib/columnBuildSignature.ts`）を `columnBuildRegistry.ts` に記録し、`isColumnBuildStale` が現在の設定との差で判定する。永続化はしない（アプリ再起動で全カラムが作り直されるため）。署名に含める項目は `build_column_init_script` に渡す項目と対応させること。位置・幅・自動更新間隔・テーマなど埋め込まれない項目を含めると、無駄な再構築が起きる。
- 再構築の入口: カラム個別設定の「適用」は当該カラムを必ず再構築、全体設定の「適用」と「全カラムに適用」は `recreateStaleColumns`（古いカラムだけを直列に再構築）、手動の再読み込みは古い場合だけ再構築し、そうでなければ従来の軽量リロード（`columnReload.ts`）。再構築後の URL・スクロールは設定上の初期状態に戻る。
- **`createColumnWebview` は作成前に `flushPendingSaves()` を待つ。** 全体設定は Rust が `settings.json` から読むため、`updateGlobalSettings` 直後に作ると保存前の古い値が埋め込まれる。この待ちは service 側に置いて全呼び出し元に効かせている。
- ダイアログ表示中に `recreateColumnWebview` が走ると新 WebView が通常座標で前面に残るため、末尾で `dialogOpenRef` を見て `hideColumnWebviews()` する。
- **全カラムの作り直し（起動時の復元・再認証・プリセット・バックアップ復元・全再読み込み）は `columnRebuildQueue.ts` で直列にする。** 1 秒間隔で作る途中に別の作り直しが並走すると、破棄の後に古いループが同じ id を古い定義で作り、新しいループの作成が「already exists」で空振りする。次の要求が来たら古いループは作成だけを打ち切り、破棄とストアの置換（プリセット・バックアップの適用）は必ず行う。キューの中から `restoreColumns` を呼ぶと自分の完了を待って止まるので、内部では `createAllColumns` を使う。
  - 途中での打ち切りはデスクトップだけ。モバイルは実行中のループが終わってから次が始まる。
  - 単一カラムの作り直し（`recreateColumnWebview` / `recreateStaleColumns`）はキューの対象外。重なりは次項のカラムごとの直列化で防ぐ。
- **同じカラムの作成と破棄は、カラムごとに 1 件ずつ実行する**（TS は `services/columnWebview.ts`、Rust は `AppState::column_operations`）。Tauri は WebView を作成の完了後に表へ登録するため、作成中の `get_webview` は None になる。重ねると、破棄は何も閉じずに成功し、次の作成は重複検査を通り、同じラベルの WebView が 2 枚できて片方を消せなくなる。
  - 作成は自分の番が来た時点のストアの定義で行い、ストアに無いカラムは作らない。作成中に外れたら作成後に破棄する。**カラムを消す処理は、先にストアから外してから破棄する**（破棄を待つ間に作り直されないため）。逆の順の経路のために、ストアから外れた構築済みのカラムは `useColumnWebviewRebuild` が破棄する。
  - 作成が終わる前に来た作り直しの要求は 1 回にまとめる。作成の後（配置の途中）の要求は、新しい WebView の異常終了かもしれないので捨てない。
- **署名は、保存の完了を待つ前の全体設定から作る。** 待つ間の変更は、Rust が読む `settings.json` に入っているとは限らない。ずれたら「古い」側に倒し、作成の完了時に古ければ `useColumnRecreation` が作り直す。
- 不採用案: 各更新経路で dirty フラグを立てる方式。`onApplyColumnDefaults` のように `replaceColumns` で直接設定を書き換える経路が既にあり、経路が増えるたびに漏れるため、署名比較に一本化した。

## 画面外のカラムの休止（Linux のみ、設定 `columnSuspendEnabled`）

**理由**: カラムは 1 つあたり 約 300MB のメモリを使い、横スクロールで画面外にあっても読み込んだまま残る。5 分画面外にあるカラムの WebView を破棄し、画面に入ったときに作り直す。8 カラムのうち画面外の 2 つを休止すると、全体の 約 3.2GB から 約 600MB 減った。画面に入ってから内容が表示されるまでは中央値 約 5 秒（1 秒に 1 つずつ開き直すため、2 つ目は遅れる）。

**構成**: 判定は `src/lib/columnSuspend.ts`（純関数）、実行は `src/services/columnSuspender.ts`（1 秒の tick で、休止か開き直しのどちらかを 1 つだけ行う）、状態は `src/store/useColumnSuspendStore.ts`。

**ルール**:

- 休止は `columnBuildRegistry` とは別の記録で表す。「まだ作っていない」と「休止している」を区別するため。どの経路で作られても、作成の通知で休止の記録を消す。
- 破棄する**前**に記録する。破棄の直後に遅れて届く異常終了の通知を、自動復旧が拾って作り直さないようにするため。
- カラムの WebView へ `eval` する処理を足すときは、休止中を考える。宛先が無くても `eval_in_webview` は成功するので、無言で効かない。更新は `reloadColumnOrRecreate` を通せば開き直す。アカウントごとに 1 つのカラムへ書けばよいもの（公式設定・テーマの Cookie）は、全カラムが休止中なら `wakeColumnAndWaitForPage` で 1 つ開いてから書く。
- 破棄してよいかは、ページに尋ねてから決める（`query_column_activity`）。入力途中・音を出して再生中・3 秒以内に答えない場合は見送り、30 秒は尋ね直さない。尋ねている間に画面に入る、ダイアログが開くことがあるので、破棄の直前に条件を見直す。
- 起動時から画面外にあるカラムは、従来の描画では幅が 0 になる。ページ側の判定に要素の大きさを使わない。
- ダイアログを開いている間は、画面外の時間も進めない。
- 一斉の作り直しが始まったら、休止の記録と時間をすべて捨てる。

**採らなかった案**:

- ページを `about:blank` にして WebView は残す: 描画プロセスが残る。
- 開き直した後もメイン画面の「読み込み中」を出し続ける: Linux のカラムは、独立したウィンドウ（従来の描画）でも子 WebView（ネイティブ描画）でも、メイン画面の表示を上に重ねられない。開き始めるまでだけ出す。
- 「画面に表示されていないカラムは自動更新しない」と連動させる: 更新だけを止めて表示は残したい場合に選べなくなる。
- 既定でオンにする: 新着の検知が止まり、開いていた投稿や読んでいた位置が失われるため。

**検証方法**: 5 分待つ代わりに、メイン画面の `Date.now` を進めると休止する。メモリは `/proc/<pid>/smaps_rollup` の PSS の合計で比べる。

## 描画プロセスの異常終了からの復旧

- Linux は `web-process-terminated`、Windows は WebView2 の `ProcessFailed`、Android は `onRenderProcessGone` を、共通の `column-webview-crashed` に流す。上限とクールダウンは `linux-column-spec.md`「自動復旧」。
- Windows で復旧の対象にするのは、描画プロセスとブラウザプロセスの終了だけ。応答なしは自然に戻りうるので作り直さない。iframe・GPU などのプロセスの終了では、カラムの表示は失われない。
- 同じアカウントのカラムは描画プロセスを共有しうるため、1 回の異常終了でカラムの数だけ通知が届く。作り直しは `crashRecoveryQueue.ts` で表示中のカラムから 1 秒間隔で行う。先に届いた非表示のカラムを先頭にしないよう、表示中のカラムが無いときは短時間だけ続きの通知を待つ。
- **既知の制約（PC）: 作り直しの作成の応答より先に、その新しい WebView の異常終了が届くと、復旧しないことがある。** 作成中に来た作り直しの要求は実行中のものにまとめるため（`useColumnRecreation.ts`）。「失われた」記録（`lostColumnRegistry.ts`）があれば続けて作り直すが、記録するのは Android だけ。PC でも記録する案は見送った。自動復旧で作り直した直後（5 秒以内）の通知はもともと無視するので、効くのは手動の再読み込みの直後に限られ、起きる幅も作成の応答を待つ間だけ。もう一度再読み込みすれば直る。
