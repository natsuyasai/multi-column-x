import { useEffect, useLayoutEffect, useRef } from "react";
import { useMobileSwipeBarSync } from "@/hooks/useMobileSwipeBarSync";
import type { ResolvedTheme } from "@/lib/theme";
import type { GlobalSettings } from "@/types";

interface UseColumnWebviewEvacuationArgs {
  /** カラム WebView を退避させるべきダイアログ・ポップオーバーが 1 つでも開いているか */
  anyDialogOpen: boolean;
  topBarExpanded: boolean;
  uiScaleFactor: number;
  columnsRestored: boolean;
  /** 画面に表示されるカラムの作成が終わったか（スワイプバーの同期のゲート） */
  visibleColumnsReady: boolean;
  isMobile: boolean;
  globalSettings: GlobalSettings;
  resolvedTheme: ResolvedTheme;
  setDialogOpen: (open: boolean) => void;
  hideColumnWebviews: () => unknown;
  recalculateAllBounds: () => unknown;
}

/**
 * ダイアログ表示・TopBar 開閉・アプリUI倍率の変化に応じて、カラム WebView の退避/復元と
 * モバイルスワイプバー（ネイティブオーバーレイ）の同期を行う。effect の実行順序は
 * 「TopBar 開閉 → スワイプバー同期フック → ダイアログ開閉 → UI倍率」で、この順に依存している。
 */
export function useColumnWebviewEvacuation({
  anyDialogOpen,
  topBarExpanded,
  uiScaleFactor,
  columnsRestored,
  visibleColumnsReady,
  isMobile,
  globalSettings,
  resolvedTheme,
  setDialogOpen,
  hideColumnWebviews,
  recalculateAllBounds,
}: UseColumnWebviewEvacuationArgs): void {
  // TopBar の開閉で高さが変わったら、DOM 反映直後（描画前）にカラム WebView を追従させる。
  // ダイアログ表示中（WebView 退避中）は閉じたときの復元（anyDialogOpen effect）に任せる。
  // StrictMode の effect 二重実行でもずれないよう、前回値を ref に保持し値が変わったときだけ実行する。
  const prevTopBarExpandedRef = useRef(topBarExpanded);
  useLayoutEffect(() => {
    if (prevTopBarExpandedRef.current === topBarExpanded) return;
    prevTopBarExpandedRef.current = topBarExpanded;
    if (anyDialogOpen) return;
    recalculateAllBounds();
    // topBarExpanded 変化時のみ実行する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps -- topBarExpanded 変化時のみ実行し、他の依存で再実行させない
  }, [topBarExpanded]);

  // モバイルスワイプバー（ネイティブオーバーレイ）の状態を Kotlin 側へ同期するフック。
  // (a)(b)(c)(e) の反映タイミングはフック内部に移した。(d)（ダイアログ開閉時の反映）は
  // このフック内の anyDialogOpen effect と UI倍率 effect から syncMobileSwipeBar を呼ぶ。
  const syncMobileSwipeBar = useMobileSwipeBarSync({
    isMobile,
    visibleColumnsReady,
    globalSettings,
    anyDialogOpen,
    resolvedTheme,
  });

  useEffect(() => {
    setDialogOpen(anyDialogOpen);
    if (anyDialogOpen) {
      hideColumnWebviews();
    } else {
      recalculateAllBounds();
    }
    // (d) ダイアログ開閉時: 開いていれば visible=false になる（syncMobileSwipeBar 内で判定）
    syncMobileSwipeBar();
    // anyDialogOpen 変化時のみ退避/復元する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps -- anyDialogOpen 変化時のみ退避・復元し、他の依存で再実行させない
  }, [anyDialogOpen]);

  // アプリUI倍率が変わったら、rem 由来の高さ（TopBar 等）が変わるので全カラムの bounds を取り直す。
  // 初回（前回値と同じ）・復元前・ダイアログ表示中（閉じたときの復元に任せる）は何もしない。
  const prevUiScaleFactorRef = useRef(uiScaleFactor);
  useEffect(() => {
    if (prevUiScaleFactorRef.current === uiScaleFactor) return;
    prevUiScaleFactorRef.current = uiScaleFactor;
    if (!columnsRestored || anyDialogOpen) return;
    recalculateAllBounds();
    syncMobileSwipeBar();
    // 倍率変化時のみ実行する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uiScaleFactor 変化時のみ実行し、他の依存で再実行させない
  }, [uiScaleFactor]);
}
