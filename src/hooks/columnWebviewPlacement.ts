// src/hooks/columnWebviewPlacement.ts
// useColumns とその内部フックで共有する、カラム WebView の配置まわりの補助関数
import { OFFSCREEN } from "@/constants/ipc";
import {
  getHeaderHeight,
  getTopBarHeight,
  type ColumnBounds,
} from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import {
  createColumnWebview,
  resizeColumnWebview,
} from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { mobileLayoutForViewport } from "./useMobileColumns";

// コンテナ高さを測れないときに使う、カラム WebView の退避時の高さ（px）
const FALLBACK_COLUMN_HEIGHT = 600;

/**
 * デスクトップでダイアログ表示中にカラム WebView を退避する画面外の bounds。
 * height を極小値（1px 等）に圧縮すると、退避先が画面外(x=-9999)でも
 * X.com 側の仮想リストが復元後に再描画されなくなる副作用があるため、
 * 直近の実際の高さ → コンテナの高さ → 既定値の順で高さを維持したまま退避する。
 */
export function desktopOffscreenBounds(
  column: Column,
  y: number,
  lastHeight: number | undefined,
  containerHeight: number | undefined,
): ColumnBounds {
  return {
    x: OFFSCREEN.DESKTOP_X,
    y,
    width: column.width,
    height: lastHeight ?? containerHeight ?? FALLBACK_COLUMN_HEIGHT,
  };
}

// モバイルの新規カラム WebView を画面外（非表示）で作成する。
// handleAddColumn / recreateColumnWebview の mobile 分岐から共通利用する。
// logTag は呼び出し元ごとの logError タグ文字列（呼び出し元の識別を維持するため引数で渡す）。
export async function createOffscreenMobileColumnWebview(
  column: Column,
  dataDirectory: string,
  logTag: string,
): Promise<void> {
  const offscreenLayout = mobileLayoutForViewport([column], null);
  await createColumnWebview(
    column,
    dataDirectory,
    offscreenLayout[column.id],
  ).catch(logError(logTag));
}

/**
 * ダイアログ表示時に全カラム WebView をオフスクリーンへ退避する
 * （native WebView は z-index を無視するため）。resize の失敗は無視する。
 */
export async function evacuateColumnWebviews(
  columnBounds: Record<string, ColumnBounds>,
  containerRef: React.RefObject<HTMLDivElement | null>,
): Promise<void> {
  const { columns: currentColumns, isMobile } = useAppStore.getState();
  const mobileLayout = isMobile
    ? mobileLayoutForViewport(currentColumns, null)
    : null;
  await Promise.all(
    currentColumns.map((col) =>
      resizeColumnWebview(
        col.id,
        mobileLayout
          ? mobileLayout[col.id]
          : desktopOffscreenBounds(
              col,
              getTopBarHeight(useAppStore.getState().topBarExpanded) +
                getHeaderHeight(),
              columnBounds[col.id]?.height,
              containerRef.current?.clientHeight,
            ),
      ).catch(() => {}),
    ),
  );
}
