// カラム内の表示サイズ（x.com の IndexedDB に保存される設定）を、作られた WebView へ適用する。
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { subscribeColumnBuild } from "@/lib/columnBuildRegistry";
import { evalInColumn } from "@/services/columnWebview";
import type { ColumnScale } from "@/types";

/**
 * 作成の完了から適用を送るまでの時間（ms）。
 * 作成の完了はページへの遷移より前で、ページの準備ができたことを知る通知も無い。
 * 準備ができていないページと適用済みのページでは何も起きないので、間隔を広げて数回送る。
 */
const APPLY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000];

/** 最後にアプリが表示サイズを書き込んだ時刻。同じアカウントのカラムが共有する localStorage に置く */
const WRITTEN_AT_KEY = "mcx_columnScaleWrittenAt";

/**
 * 表示サイズを適用するスクリプト。何度送っても、再読み込みはページごとに必要な 1 回だけになる。
 *
 * - x.com が保存領域を作る前は何もしない。先に開くと空の DB ができ、x.com の初期化を妨げうる。
 * - 保存値は同じアカウントのカラムで共有される。別のカラムが書き込むより前に読み込みを始めた
 *   ページは、保存値が同じでも古いサイズで表示しているため再読み込みする。
 */
export function buildColumnScaleScript(scale: ColumnScale): string {
  const s = JSON.stringify(scale);
  const key = JSON.stringify(WRITTEN_AT_KEY);
  return `(function(){
if(!/(^|\\.)(x|twitter)\\.com$/.test(location.hostname)||!indexedDB.databases)return;
indexedDB.databases().then(function(dbs){
if(!dbs.some(function(d){return d.name==='localforage';}))return;
var r=indexedDB.open('localforage');
r.onsuccess=function(){
var db=r.result;
if(!db.objectStoreNames.contains('keyvaluepairs')){db.close();return;}
var g=db.transaction('keyvaluepairs','readonly').objectStore('keyvaluepairs').get('device:rweb.settings');
g.onsuccess=function(){
db.close();
var d=g.result;
if(d&&d.local&&d.local.scale===${s}){
if(Number(localStorage.getItem(${key}))>performance.timeOrigin)location.reload();
return;
}
localStorage.setItem(${key},Date.now());
${WEBVIEW_SCRIPTS.applyColumnScale(scale)}
};
};
}).catch(function(){});
})();`;
}

/** 表示サイズの適用をカラムへ送る */
export function sendColumnScale(columnId: string, scale: ColumnScale): void {
  void evalInColumn(columnId, buildColumnScaleScript(scale));
}

/**
 * カラムの WebView が作られるたびに表示サイズを適用する。解除関数を返す。
 * getScale は送る時点の値を返す。null なら送らない。
 */
export function syncColumnScaleOnBuild(
  getScale: () => ColumnScale | null,
): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  const cancel = (columnId: string) => {
    timers.get(columnId)?.forEach(clearTimeout);
    timers.delete(columnId);
  };
  const unsubscribe = subscribeColumnBuild(({ type, columnId }) => {
    cancel(columnId);
    if (type !== "built") return;
    timers.set(
      columnId,
      APPLY_DELAYS_MS.map((delay) =>
        setTimeout(() => {
          const scale = getScale();
          if (scale !== null) sendColumnScale(columnId, scale);
        }, delay),
      ),
    );
  });
  return () => {
    unsubscribe();
    [...timers.keys()].forEach(cancel);
  };
}
