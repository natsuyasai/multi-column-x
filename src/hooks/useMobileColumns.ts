// src/hooks/useMobileColumns.ts
// モバイル（Android）のアクティブカラム管理・スワイプナビゲーション・起動時復元
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { IPC_EVENTS, STORAGE_KEYS, WEBVIEW_SCRIPTS } from "../constants/ipc";
import { sortByOrder } from "../lib/columnOrder";
import {
  isMultiColumnLayout,
  mobileColumnLayout,
  mobileWindowStartId,
  type ColumnBounds,
} from "../lib/gridLayout";
import { logError } from "../lib/log";
import { reloadColumnOrRecreate } from "../services/columnReload";
import {
  createColumnWebview,
  flashMobileSwipeBar,
  resizeColumnWebview,
  setColumnCookies,
} from "../services/columnWebview";
import { resolveColumnDataDirectory } from "../services/externalColumn";
import { syncMobileMediaPopupActive } from "../services/mediaPopup";
import { useAppStore } from "../store/useAppStore";
import type { Column } from "../types";

export interface SwipeState {
  direction: "left" | "right";
  phase: "progress" | "switching";
}

/** 設定 ON && Profile API 対応（Android）を合成した2カラム有効判定 */
function resolveTwoColumnEnabled(): boolean {
  const { globalSettings, profileApiSupported } = useAppStore.getState();
  return globalSettings.mobileTwoColumnEnabled && profileApiSupported;
}

/**
 * 現在のビューポート・2カラム設定から、モバイルの全カラム WebView 配置を計算する。
 * twoColumnEnabled / viewportWidth / viewportHeight の取得元を一本化するためのラッパー。
 */
export function mobileLayoutForViewport(
  columns: Column[],
  activeColumnId: string | null,
  windowStartId?: string | null,
): Record<string, ColumnBounds> {
  return mobileColumnLayout({
    columns,
    activeColumnId,
    windowStartId,
    twoColumnEnabled: resolveTwoColumnEnabled(),
    columnCount: useAppStore.getState().globalSettings.mobileColumnCount,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
}

/** スワイプ遷移の演出（swipeState）を表示し続ける時間（ms） */
const SWIPE_SWITCHING_DURATION_MS = 400;

/** バックグラウンド復帰後の復元用に、アクティブカラム ID を保存する（保存失敗は無視する） */
function saveActiveColumnId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, id);
  } catch {}
}

/** 保存済みのアクティブカラム ID を読む（未保存・読み取り失敗は null） */
function loadActiveColumnId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.ACTIVE_COLUMN_ID);
  } catch {
    return null;
  }
}

/**
 * アクティブカラムを末尾に並べ替えた配列を返す（他の相対順は保つ）。
 * Kotlin 側 activeColumnWebViewId は最後の showColumnWebView で決まるため、
 * アクティブカラムを必ず最後に送るために使う。
 */
function orderActiveLast(columns: Column[], activeId: string): Column[] {
  const sortKey = (column: Column) => (column.id === activeId ? 1 : 0);
  return [...columns].sort((a, b) => sortKey(a) - sortKey(b));
}

/** レイアウト結果のうち画面内に表示されるカラム数 */
function countShown(layout: Record<string, ColumnBounds>): number {
  return Object.values(layout).filter((b) => b.x >= 0).length;
}

export function useMobileColumns(
  dialogOpenRef: React.RefObject<boolean>,
  // カラム WebView の再構築関数への参照。useColumns 内で後から定義されるため ref で受け取る。
  recreateColumnWebviewRef?: React.RefObject<
    ((columnId: string) => Promise<void>) | null
  >,
) {
  const isMobile = useAppStore((s) => s.isMobile);
  const [activeColumnId, setActiveColumnIdState] = useState<string | null>(
    null,
  );
  const [swipeState, setSwipeState] = useState<SwipeState | null>(null);
  // 短時間に連続で setActiveColumn が呼ばれたとき、古い呼び出しの残りの
  // await 後処理を打ち切るための世代番号（最新の呼び出しのみ完走させる）。
  const generationRef = useRef(0);
  // 複数列表示で現在の窓の先頭カラム ID。タブ選択・スワイプで窓を動かさないために保持する。
  const windowStartIdRef = useRef<string | null>(null);
  // 直近のレイアウトで表示したカラム数。配置し直しで窓を保てるかの判定に使う。
  const shownCountRef = useRef(0);
  // selectColumn が最新のアクティブカラムを参照するための ref（state の反映待ちを避ける）
  const activeColumnIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeColumnIdRef.current = activeColumnId;
  }, [activeColumnId]);

  // keepWindow: true は表示窓を維持する。"sameCount" は表示列数が変わらないときだけ維持する。
  const setActiveColumn = useCallback(
    async (id: string, options?: { keepWindow?: boolean | "sameCount" }) => {
      const generation = ++generationRef.current;
      const isStale = () => generation !== generationRef.current;

      setActiveColumnIdState(id);
      activeColumnIdRef.current = id;
      // バックグラウンド復帰後に React がリロードされても復元できるよう保存する
      saveActiveColumnId(id);
      const { columns: currentColumns, isMobile } = useAppStore.getState();

      // モバイル: resize_column_webview より先にアクティブカラムのクッキーを切り替える。
      // CookieManager は共有のため、WebView が表示される前に正しいアカウントを設定する必要がある。
      if (isMobile) {
        const activeCol = currentColumns.find((c) => c.id === id);
        if (activeCol) {
          await setColumnCookies(activeCol.accountId).catch(
            logError("setActiveColumn:setColumnCookies"),
          );
        }
      }
      // Cookie 切替を待っている間に別のカラムへ切り替えられていたら、
      // この呼び出しの表示位置更新はもう不要（新しい呼び出しに委ねる）。
      if (isStale()) return;

      let layout = mobileLayoutForViewport(
        currentColumns,
        id,
        options?.keepWindow ? windowStartIdRef.current : null,
      );
      if (
        options?.keepWindow === "sameCount" &&
        countShown(layout) !== shownCountRef.current
      ) {
        layout = mobileLayoutForViewport(currentColumns, id, null);
      }
      windowStartIdRef.current = mobileWindowStartId(layout);
      shownCountRef.current = countShown(layout);
      // 実効列数（レイアウト結果）から導いた複数カラム表示フラグをネイティブへ同期する。
      // デスクトップでは呼ばない。値が変わったときだけ送られる。
      if (isMobile) {
        void syncMobileMediaPopupActive(isMultiColumnLayout(layout)).catch(
          logError("setActiveColumn:syncMobileMediaPopupActive"),
        );
      }
      // 非表示（hide）分は並列でよい。表示（show）分は Kotlin 側
      // activeColumnWebViewId（戻るボタン/ダブルタップ対象）が最後の
      // showColumnWebView で決まるため、アクティブカラムを必ず最後に送る。
      const hidden = currentColumns.filter((c) => layout[c.id].x < 0);
      const shown = orderActiveLast(
        currentColumns.filter((c) => layout[c.id].x >= 0),
        id,
      );
      await Promise.all(
        hidden.map((col) =>
          resizeColumnWebview(col.id, layout[col.id]).catch(
            logError("setActiveColumn:resizeColumnWebview"),
          ),
        ),
      );
      if (isStale()) return;
      for (const col of shown) {
        if (isStale()) return;
        await resizeColumnWebview(col.id, layout[col.id]).catch(
          logError("setActiveColumn:resizeColumnWebview"),
        );
      }
    },
    [],
  );

  // 全カラムのWebViewを作成（起動時に呼ぶ）
  const restoreMobileColumns = useCallback(
    async (
      currentColumns: Column[],
      currentAccounts: ReturnType<typeof useAppStore.getState>["accounts"],
    ) => {
      const sortedByOrder = sortByOrder(currentColumns);
      const firstColumn = sortedByOrder[0];
      // バックグラウンド復帰後の React リロード時に以前のアクティブカラムを復元する
      const savedId = loadActiveColumnId();
      const targetColumn =
        (savedId ? sortedByOrder.find((c) => c.id === savedId) : null) ??
        firstColumn;
      const layout = mobileLayoutForViewport(
        sortedByOrder,
        targetColumn?.id ?? null,
      );
      windowStartIdRef.current = mobileWindowStartId(layout);
      shownCountRef.current = countShown(layout);
      // 復元中に届く指の操作の通知を受けられるよう、作成前に選択中カラムを確定させる。
      activeColumnIdRef.current = targetColumn?.id ?? null;
      const generation = generationRef.current;
      // 復元中に選択が切り替わっていたら、その選択で配置し直して復元を打ち切る。
      const handOverIfSwitched = async () => {
        if (generationRef.current === generation) return false;
        const switchedId = activeColumnIdRef.current;
        if (switchedId) {
          await setActiveColumn(switchedId, { keepWindow: true });
        }
        return true;
      };
      // カラム作成前にネイティブの複数カラム表示フラグを確定させる
      // （新規カラムが正しい初期値を受け取れるようにする）。
      void syncMobileMediaPopupActive(isMultiColumnLayout(layout)).catch(
        logError("restoreMobileColumns:syncMobileMediaPopupActive"),
      );
      // 全カラムを並列作成して loadUrl を一斉に開始する。mobile の
      // create_column_webview は visible = args.x >= 0.0 で可視判定するため、
      // 表示ペア（1〜2枚）が visible で作成される。
      await Promise.all(
        sortedByOrder.map(async (column) => {
          const dataDirectory = await resolveColumnDataDirectory(
            column,
            currentAccounts,
          );
          if (dataDirectory === undefined) return;
          await createColumnWebview(
            column,
            dataDirectory,
            layout[column.id],
          ).catch(logError("restoreMobileColumns:createColumnWebview"));
        }),
      );
      if (await handOverIfSwitched()) return;
      if (targetColumn) {
        // activeColumnId を保存（バックグラウンド復帰後の復元用）
        setActiveColumnIdState(targetColumn.id);
        saveActiveColumnId(targetColumn.id);
        // Cookie 設定（認証に必要）
        await setColumnCookies(targetColumn.accountId).catch(
          logError("restoreMobileColumns:setColumnCookies"),
        );
        // 表示ペアのみ resize する（アクティブを最後に送る。理由は setActiveColumn と同じ）。
        // 非表示カラムには従来どおり resize を送らず、onPause() を呼ばせないことで
        // バックグラウンド読み込みを継続させる。
        const shown = orderActiveLast(
          sortedByOrder.filter((col) => layout[col.id].x >= 0),
          targetColumn.id,
        );
        for (const col of shown) {
          if (await handOverIfSwitched()) return;
          await resizeColumnWebview(col.id, layout[col.id]).catch(
            logError("restoreMobileColumns:resizeColumnWebview"),
          );
        }
      }
    },
    [setActiveColumn],
  );

  // 前後カラムへの切替（ネイティブジェスチャー経路・タブバーフリック経路の両方から呼ぶ）
  const navigateColumn = useCallback(
    (direction: "left" | "right") => {
      if (dialogOpenRef.current) return;
      const { columns: cols } = useAppStore.getState();
      const sorted = sortByOrder(cols);
      const currentIdx = sorted.findIndex((c) => c.id === activeColumnId);
      if (currentIdx < 0) return;
      const targetIdx = direction === "left" ? currentIdx + 1 : currentIdx - 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) return;
      setSwipeState({ direction, phase: "switching" });
      setTimeout(() => setSwipeState(null), SWIPE_SWITCHING_DURATION_MS);
      // 遷移確定時のみネイティブオーバーレイへフラッシュ演出を明示的に push する
      // （Kotlin 側で自前判定しない。早期return時に光る退行を避けるため。
      // desktop では isMobile ガードで呼ばない）。
      if (isMobile) {
        flashMobileSwipeBar(direction).catch(
          logError("navigateColumn:flashMobileSwipeBar"),
        );
      }
      setActiveColumn(sorted[targetIdx].id, { keepWindow: true });
    },
    [activeColumnId, setActiveColumn, dialogOpenRef, isMobile],
  );

  // タブバーからのカラム選択。表示中のカラムなら窓を動かさずアクティブだけ切り替え、
  // 表示されていないカラムなら従来どおりそのカラムを含む窓へ遷移する。
  const selectColumn = useCallback(
    (id: string) => {
      const { columns: cols } = useAppStore.getState();
      const current = mobileLayoutForViewport(
        cols,
        activeColumnIdRef.current,
        windowStartIdRef.current,
      );
      const isVisible = (current[id]?.x ?? -1) >= 0;
      return setActiveColumn(id, { keepWindow: isVisible });
    },
    [setActiveColumn],
  );

  const getWindowStartId = useCallback(() => windowStartIdRef.current, []);

  // スワイプ中の指の移動量に応じた進捗表示（phase: "progress"）を反映する
  const setSwipeProgress = useCallback((direction: "left" | "right" | null) => {
    if (direction === null) {
      setSwipeState(null);
      return;
    }
    setSwipeState({ direction, phase: "progress" });
  }, []);

  // スワイプ領域のダブルタップ時: タブのダブルタップ（App.tsx の handleDoubleTapColumn）と同じ動作。
  // アクティブカラムを先頭スクロール+リロードする（埋め込み設定が変わっていれば再構築する）。
  const handleSwipeAreaDoubleTap = useCallback(() => {
    if (!activeColumnId) return;
    void reloadColumnOrRecreate(
      activeColumnId,
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
      recreateColumnWebviewRef?.current ?? undefined,
    );
  }, [activeColumnId, recreateColumnWebviewRef]);

  // 指で操作されたカラムを選択中にする。表示中のカラムだけを対象にし、表示の組は変えない。
  const handleColumnTouched = useCallback(
    (columnId: string) => {
      if (dialogOpenRef.current) return;
      if (columnId === activeColumnIdRef.current) return;
      const { columns: cols } = useAppStore.getState();
      const current = mobileLayoutForViewport(
        cols,
        activeColumnIdRef.current,
        windowStartIdRef.current,
      );
      // 非表示・削除済み・不明なカラムは無視する
      if ((current[columnId]?.x ?? -1) < 0) return;
      void setActiveColumn(columnId, { keepWindow: true });
    },
    [dialogOpenRef, setActiveColumn],
  );

  useEffect(() => {
    if (!isMobile) return;
    const unlistenTouched = listen<string>(
      IPC_EVENTS.MOBILE_COLUMN_TOUCHED,
      (e) => {
        handleColumnTouched(e.payload);
      },
    );
    return () => {
      unlistenTouched.then((fn) => fn());
    };
  }, [isMobile, handleColumnTouched]);

  // ネイティブオーバーレイ（Android スワイプバー）からのジェスチャー通知を受信する。
  // desktop では Rust 側がこれらのイベントを emit しないため、isMobile のときのみ購読する。
  // mobile-swipe-progress の payload は "left" | "right" | ""（"" = 進捗なし）。
  useEffect(() => {
    if (!isMobile) return;
    const unlistenNavigate = listen<string>(
      IPC_EVENTS.MOBILE_SWIPE_NAVIGATE,
      (e) => {
        const direction = e.payload;
        if (direction === "left" || direction === "right") {
          navigateColumn(direction);
        }
      },
    );
    const unlistenProgress = listen<string>(
      IPC_EVENTS.MOBILE_SWIPE_PROGRESS,
      (e) => {
        const payload = e.payload;
        setSwipeProgress(payload === "" ? null : (payload as "left" | "right"));
      },
    );
    const unlistenDoubleTap = listen(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP, () => {
      handleSwipeAreaDoubleTap();
    });
    return () => {
      unlistenNavigate.then((fn) => fn());
      unlistenProgress.then((fn) => fn());
      unlistenDoubleTap.then((fn) => fn());
    };
  }, [isMobile, navigateColumn, setSwipeProgress, handleSwipeAreaDoubleTap]);

  // 非同期処理の途中で、その時点の選択中カラムを読むためのゲッター
  const getActiveColumnId = useCallback(() => activeColumnIdRef.current, []);

  return {
    activeColumnId,
    getActiveColumnId,
    setActiveColumnIdState,
    swipeState,
    setActiveColumn,
    selectColumn,
    getWindowStartId,
    navigateColumn,
    setSwipeProgress,
    restoreMobileColumns,
  };
}
