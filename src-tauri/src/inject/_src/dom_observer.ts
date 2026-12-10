// src-tauri/src/inject/_src/dom_observer.ts
//
// カラム WebView に注入される多数の inject スクリプトが、それぞれ独自に
// document.body を { childList: true, subtree: true } で監視する MutationObserver を
// 持っており、X の DOM 変化のたびに全部が同期的に走っていた。
//
// このファイルは「document.body の childList+subtree 監視だけで済み、コールバックが
// MutationRecord の詳細に依存しない（毎回 DOM を再スキャンするだけ）」スクリプトのために、
// 単一の MutationObserver を共有するハブを提供する。変化の記録（MutationRecord）は読まず・
// 溜めず、「変化があった」ことだけを覚えて requestAnimationFrame で1フレーム1回、全購読者へ
// 引数なしで通知する（rAF はペイント前に実行されるため、非表示処理等がちらつかない）。
// 記録を溜めないのは、隠れたページでは rAF が止まり、溜めた記録が（取り除かれた要素への
// 強参照ごと）解放されなくなるため。
//
// 移行しないスクリプト（attributes監視・document.body以外を監視・addedNodesを個別処理・
// 自身のobserverをdisconnect/reconnectする等、MutationRecordの詳細やタイミングに依存する
// もの）は、このハブを使わず従来どおり独自の MutationObserver を保持し続ける。
//
// このハブは build_init_script / build_popup_init_script の両方で他のどのスクリプトより
// 先に連結されるため、購読側は基本的に window.__mcxDomObserver が存在する前提で書ける。
// ただし単体テストや将来の注入順序変更でハブが無い場合に備え、購読側は
// window.__mcxDomObserver が無いときローカルの MutationObserver（同じ
// document.body の childList+subtree 監視）にフォールバックする実装にすること。
(function () {
  // 多重注入に備えて冪等にする。既にハブが存在する場合は何もしない。
  if (window.__mcxDomObserver) return;

  const subscribers = new Set<() => void>();
  // 「変化があった」印を兼ねる（立っている間は rAF が予約済み）。
  let rafScheduled = false;
  let observer: MutationObserver | null = null;

  function flush(): void {
    // 通知より前に下ろす（通知中に起きた変化を次のフレームで拾うため）。
    rafScheduled = false;
    // 購読者の例外は個別に握りつぶし、他の購読者への通知を止めない。
    subscribers.forEach((callback) => {
      try {
        callback();
      } catch (e) {
        console.error("[dom_observer]", e);
      }
    });
  }

  function scheduleFlush(): void {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(flush);
  }

  function startObserving(): void {
    if (observer) return;
    observer = new MutationObserver(scheduleFlush);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function subscribe(callback: () => void): () => void {
    subscribers.add(callback);
    return function unsubscribe(): void {
      subscribers.delete(callback);
    };
  }

  window.__mcxDomObserver = { subscribe };

  if (document.body) {
    startObserving();
  } else {
    document.addEventListener("DOMContentLoaded", startObserving);
  }
})();
