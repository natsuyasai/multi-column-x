// compose_toolbar_keeper.ts
//
// 投稿ウィンドウの下部バーを残す。X がページ全体を作り直すと body に足したバーも消えるため、
// DOM から外れたら同じ要素を付け直す（作り直すとピンの表示やイベントが失われる）。
// 共有の DOM 監視ハブ（dom_observer.ts）は最初の body しか監視せず、body の差し替えに
// 気付けないので使わない。

/** onDomChange は、付け直しの後も含めて DOM が変化するたびに呼ぶ。軽い処理にすること。 */
export function keepToolbarAttached(
  toolbar: HTMLElement,
  onDomChange: () => void,
): void {
  new MutationObserver(() => {
    // 付け直しで自分が起こす変化では接続済みになっているため、繰り返さない
    if (!toolbar.isConnected) document.body?.appendChild(toolbar);
    onDomChange();
  }).observe(document, { childList: true, subtree: true });
}
