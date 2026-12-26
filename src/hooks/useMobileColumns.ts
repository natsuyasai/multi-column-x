// src/hooks/useMobileColumns.ts
// モバイル（Android）のアクティブカラム管理・スワイプナビゲーション・起動時復元
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { IPC_COMMANDS, STORAGE_KEYS, WEBVIEW_SCRIPTS } from "../constants/ipc";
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
  flashMobileSwipeBar,
  resizeColumnWebview,
  setColumnCookies,
} from "../services/columnWebview";
import { syncMobileMediaPopupActive } from "../services/mediaPopup";
import { isColumnInStore, useAppStore } from "../store/useAppStore";
import type { Column } from "../types";
import {
  createMobileColumnCreator,
  ensureShownColumnsCreated,
  publishMobileVisibleColumns,
  type MobileColumnCreator,
  resizeForActiveColumn,
  resolveRestoreTarget,
  splitByVisibility,
} from "./mobileColumnActivation";
import { useMobileColumnNativeEvents } from "./useMobileColumnNativeEvents";

interface SwipeState {
  direction: "left" | "right";
  phase: "progress" | "switching";
}

/** 設定 ON && Profile API 対応（Android）を合成した2カラム有効判定 */
function resolveTwoColumnEnabled(): boolean {
  const { globalSettings, profileApiSupported } = useAppStore.getState();
  return globalSettings.mobileTwoColumnEnabled && profileApiSupported;
}

/**
 * 端末が複数カラム表示（Profile API）に対応しているかを確定させ、ストアへ反映する。
 * 起動時の判定（useAppBootstrap）は非同期で、カラムの復元より後に終わることがある。
 * その状態で配置すると対応端末でも 1 列になるため、復元の前にここで判定を待つ。
 * 取得に失敗したときは、ストアの現在値のまま進める。
 */
async function ensureProfileApiSupported(): Promise<void> {
  try {
    const supported = await invoke<boolean>(
      IPC_COMMANDS.IS_WEBVIEW_PROFILE_SUPPORTED,
    );
    if (typeof supported === "boolean") {
      useAppStore.getState().setProfileApiSupported(supported);
    }
  } catch (e) {
    logError("restoreMobileColumns:isWebviewProfileSupported")(e);
  }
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

/** レイアウト結果のうち画面内に表示されるカラム数 */
function countShown(layout: Record<string, ColumnBounds>): number {
  return Object.values(layout).filter((b) => b.x >= 0).length;
}

/** useMobileColumns が保持する、非同期処理の途中で最新値を読むための ref 群 */
interface MobileColumnRefs {
  generationRef: React.RefObject<number>;
  windowStartIdRef: React.RefObject<string | null>;
  shownCountRef: React.RefObject<number>;
  activeColumnIdRef: React.RefObject<string | null>;
  /** 起動時の順次作成の最中だけ持つ、カラム作成の操作口（切り替えで未作成のカラムを先に作る） */
  creatorRef: React.RefObject<MobileColumnCreator | null>;
  /** ダイアログ表示中は画面外で作成・配置する */
  dialogOpenRef: React.RefObject<boolean>;
}

/** 起動時の全カラム WebView の作成と、アクティブカラムの復元（useMobileColumns の内部フック） */
function useMobileColumnRestore(
  {
    generationRef,
    windowStartIdRef,
    shownCountRef,
    activeColumnIdRef,
    creatorRef,
    dialogOpenRef,
  }: MobileColumnRefs,
  setActiveColumnIdState: (id: string | null) => void,
  setActiveColumn: (
    id: string,
    options?: { keepWindow?: boolean | "sameCount" },
  ) => Promise<void>,
) {
  return useCallback(
    async (
      currentColumns: Column[],
      currentAccounts: ReturnType<typeof useAppStore.getState>["accounts"],
      /** 画面に表示されるカラムを作り終え、選択を確定した時点で呼ぶ（残りの作成を待たない） */
      onShownColumnsReady?: () => void,
    ) => {
      await ensureProfileApiSupported();
      const sortedByOrder = sortByOrder(currentColumns);
      // バックグラウンド復帰後の React リロード時に以前のアクティブカラムを復元する
      const targetColumn = resolveRestoreTarget(
        sortedByOrder,
        loadActiveColumnId(),
      );
      const layout = mobileLayoutForViewport(
        sortedByOrder,
        targetColumn?.id ?? null,
      );
      windowStartIdRef.current = mobileWindowStartId(layout);
      shownCountRef.current = countShown(layout);
      publishMobileVisibleColumns(layout);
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
      // 作成を待つ間に選択対象が削除されていたら、残っている先頭のカラムへ選択を移して復元を打ち切る
      // （まだ選択を確定していないため、削除した側では次のカラムが選ばれない）。
      const handOverIfRemoved = async () => {
        if (!targetColumn || isColumnInStore(targetColumn.id)) return false;
        const next = resolveRestoreTarget(
          sortByOrder(useAppStore.getState().columns),
          null,
        );
        if (next) await setActiveColumn(next.id);
        return true;
      };
      // カラム作成前にネイティブの複数カラム表示フラグを確定させる
      // （新規カラムが正しい初期値を受け取れるようにする）。
      void syncMobileMediaPopupActive(isMultiColumnLayout(layout)).catch(
        logError("restoreMobileColumns:syncMobileMediaPopupActive"),
      );
      // 表示されるカラムを先に、残りをタブの並び順に、1 秒間隔で 1 件ずつ作成する。
      const creator = createMobileColumnCreator({
        sortedByOrder,
        accounts: currentAccounts,
        orderLayout: layout,
        // 作成時点のレイアウトで作る。ダイアログ表示中は全カラムを画面外のレイアウトにする。
        getLayout: () =>
          dialogOpenRef.current
            ? mobileLayoutForViewport(sortedByOrder, null)
            : mobileLayoutForViewport(
                sortedByOrder,
                activeColumnIdRef.current ?? targetColumn?.id ?? null,
                windowStartIdRef.current,
              ),
        isDialogOpen: () => dialogOpenRef.current,
        getOffscreenLayout: () => mobileLayoutForViewport(sortedByOrder, null),
      });
      creatorRef.current = creator;
      try {
        const allCreated = creator.run();
        // 表示されるカラムが作られたら、残りの作成を待たずに選択を確定して表示する。
        await creator.shownCreated;
        if (
          !(await handOverIfSwitched()) &&
          !(await handOverIfRemoved()) &&
          targetColumn
        ) {
          // activeColumnId を保存（バックグラウンド復帰後の復元用）
          setActiveColumnIdState(targetColumn.id);
          saveActiveColumnId(targetColumn.id);
          // Cookie 設定（認証に必要）
          await setColumnCookies(targetColumn.accountId).catch(
            logError("restoreMobileColumns:setColumnCookies"),
          );
          // 表示ペアのみ resize する（アクティブを最後に送る。理由は setActiveColumn と同じ）。
          // 非表示カラムには従来どおり resize を送らず、onPause() を呼ばせないことで
          // バックグラウンド読み込みを継続させる。ダイアログ表示中は画面外のまま残す。
          const { shown } = splitByVisibility(
            sortedByOrder,
            layout,
            targetColumn.id,
          );
          for (const col of shown) {
            // 配置の途中でダイアログが開いたら、残りは画面外のままにする
            if (dialogOpenRef.current) break;
            if (await handOverIfSwitched()) break;
            await resizeColumnWebview(col.id, layout[col.id]).catch(
              logError("restoreMobileColumns:resizeColumnWebview"),
            );
          }
        }
        onShownColumnsReady?.();
        await allCreated;
        // 残りのカラム（別アカウントを含む）の作成で上書きされた共有 Cookie を、選択中に戻す
        await restoreActiveCookies(activeColumnIdRef.current);
      } finally {
        creatorRef.current = null;
      }
    },
    [
      generationRef,
      windowStartIdRef,
      shownCountRef,
      activeColumnIdRef,
      creatorRef,
      dialogOpenRef,
      setActiveColumnIdState,
      setActiveColumn,
    ],
  );
}

/**
 * 選択中カラムのアカウントの Cookie を設定し直す。Profile API 非対応端末では CookieManager が
 * 共有のため、別アカウントのカラムの作成（作成時に Cookie を設定する）で上書きされる。
 * 順次作成の途中・完了後に呼ぶ。対応端末での扱いは setColumnCookies（Rust 側）の条件分岐に従う。
 */
async function restoreActiveCookies(activeColumnId: string | null) {
  const column = useAppStore
    .getState()
    .columns.find((c) => c.id === activeColumnId);
  if (!column) return;
  await setColumnCookies(column.accountId).catch(
    logError("restoreActiveCookies:setColumnCookies"),
  );
}

/** 起動時の順次作成の途中なら、未作成の表示カラムを先に作り、共有 Cookie を選択中に戻す */
async function createMissingShownColumns(
  creator: MobileColumnCreator | null,
  layout: Record<string, ColumnBounds>,
  activeId: string,
): Promise<void> {
  if (!creator) return;
  const { columns } = useAppStore.getState();
  await ensureShownColumnsCreated(creator, columns, layout);
  // 別アカウントのカラムの作成で共有 Cookie が上書きされるため戻す
  await restoreActiveCookies(activeId);
}

/** スワイプ遷移の演出の状態（進捗表示・遷移中表示） */
function useSwipeState() {
  const [swipeState, setSwipeState] = useState<SwipeState | null>(null);
  const startSwitching = useCallback((direction: "left" | "right") => {
    setSwipeState({ direction, phase: "switching" });
    setTimeout(() => setSwipeState(null), SWIPE_SWITCHING_DURATION_MS);
  }, []);
  // スワイプ中の指の移動量に応じた進捗表示（phase: "progress"）を反映する
  const setSwipeProgress = useCallback((direction: "left" | "right" | null) => {
    if (direction === null) {
      setSwipeState(null);
      return;
    }
    setSwipeState({ direction, phase: "progress" });
  }, []);
  return { swipeState, startSwitching, setSwipeProgress };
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
  const { swipeState, startSwitching, setSwipeProgress } = useSwipeState();
  // 連続した setActiveColumn で、古い呼び出しの await 後処理を打ち切るための世代番号
  const generationRef = useRef(0);
  // 複数列表示で現在の窓の先頭カラム ID。タブ選択・スワイプで窓を動かさないために保持する。
  const windowStartIdRef = useRef<string | null>(null);
  // 直近のレイアウトで表示したカラム数。配置し直しで窓を保てるかの判定に使う。
  const shownCountRef = useRef(0);
  // selectColumn が最新のアクティブカラムを参照するための ref（state の反映待ちを避ける）
  const activeColumnIdRef = useRef<string | null>(null);
  // 起動時の順次作成の最中だけ持つ（未作成のカラムへ切り替えたら、順番を待たずに作成する）
  const creatorRef = useRef<MobileColumnCreator | null>(null);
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
      publishMobileVisibleColumns(layout);
      // 実効列数（レイアウト結果）から導いた複数カラム表示フラグをネイティブへ同期する。
      // デスクトップでは呼ばない。値が変わったときだけ送られる。
      if (isMobile) {
        void syncMobileMediaPopupActive(isMultiColumnLayout(layout)).catch(
          logError("setActiveColumn:syncMobileMediaPopupActive"),
        );
      }
      // ダイアログ表示中に表示位置へ置くとダイアログの前面に出る。選択だけを確定し、
      // 閉じたときの再配置（recalculateAllBounds）に任せる。送る直前に毎回見る。
      const shouldStop = () => isStale() || dialogOpenRef.current;
      if (shouldStop()) return;
      await createMissingShownColumns(creatorRef.current, layout, id);
      if (shouldStop()) return;
      // 非表示（hide）分は並列でよい。表示（show）分は Kotlin 側
      // activeColumnWebViewId（戻るボタン/ダブルタップ対象）が最後の
      // showColumnWebView で決まるため、アクティブカラムを必ず最後に送る。
      await resizeForActiveColumn(currentColumns, layout, id, shouldStop);
    },
    [dialogOpenRef],
  );

  // 全カラムのWebViewを作成（起動時に呼ぶ）
  const restoreMobileColumns = useMobileColumnRestore(
    {
      generationRef,
      windowStartIdRef,
      shownCountRef,
      activeColumnIdRef,
      creatorRef,
      dialogOpenRef,
    },
    setActiveColumnIdState,
    setActiveColumn,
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
      startSwitching(direction);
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
    [activeColumnId, setActiveColumn, dialogOpenRef, isMobile, startSwitching],
  );

  // 現在のレイアウトで、そのカラムが画面に表示されているか
  const isShownNow = useCallback(
    (id: string) => {
      const layout = mobileLayoutForViewport(
        useAppStore.getState().columns,
        activeColumnIdRef.current,
        windowStartIdRef.current,
      );
      return (layout[id]?.x ?? -1) >= 0;
    },
    [activeColumnIdRef, windowStartIdRef],
  );

  // タブバーからのカラム選択。表示中のカラムなら窓を動かさずアクティブだけ切り替え、
  // 表示されていないカラムなら従来どおりそのカラムを含む窓へ遷移する。
  const selectColumn = useCallback(
    (id: string) => setActiveColumn(id, { keepWindow: isShownNow(id) }),
    [setActiveColumn, isShownNow],
  );

  const getWindowStartId = useCallback(() => windowStartIdRef.current, []);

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
      // 非表示・削除済み・不明なカラムは無視する
      if (!isShownNow(columnId)) return;
      void setActiveColumn(columnId, { keepWindow: true });
    },
    [dialogOpenRef, setActiveColumn, isShownNow],
  );

  useMobileColumnNativeEvents({
    isMobile,
    handleColumnTouched,
    navigateColumn,
    setSwipeProgress,
    handleSwipeAreaDoubleTap,
  });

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
