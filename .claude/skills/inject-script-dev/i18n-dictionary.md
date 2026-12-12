# inject の辞書の追加手順

開発ノート `docs/development/inject-ipc-shortcuts-notes.md`「多言語（`__mcxI18n`）」から移した手順。

## 辞書の追加

元のノート: inject-ipc-shortcuts-notes.md「多言語（`__mcxI18n`）」の「辞書の追加手順」

inject の自前 UI 文言を追加するときの辞書への登録手順。

① `src-tauri/src/inject/_src/i18n.ts` の `ja` と `en` に同じキーを追加（ja は現行文言を一字一句変えない。補間変数名も揃える）
② 呼び出し側で `t` / `apply` を使う（動的テキストは呼び出しごとに `t`、静的な要素は `apply` で `data-mcx-i18n*` を付けると `setLang` で自動再適用される。React 描画などは `onChange` で追従）
③ `i18n.contract.test.ts`（キー集合・補間変数名の一致、日本語直書きの検出）を通す。

X の画面（DOM）と照合する日本語の値を足すときは、`i18n.contract.test.ts` の許可リストに（ファイル＋部分文字列＋理由）を追加する。
