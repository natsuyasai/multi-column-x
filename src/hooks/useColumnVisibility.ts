// デスクトップで「表示領域に入っているカラム」を自動更新スケジューラへ公開する
import { useEffect } from "react";
import type { RefObject } from "react";
import { computeDesktopVisibleColumnIds } from "@/lib/columnVisibility";
import type { ColumnBounds } from "@/lib/gridLayout";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";

interface DesktopColumnVisibilityArgs {
  columnBounds: Readonly<Record<string, Pick<ColumnBounds, "x" | "width">>>;
  containerRef: RefObject<HTMLDivElement | null>;
  dialogOpenRef: RefObject<boolean>;
}

/**
 * columnBounds（横スクロールに追従する配置）から表示中のカラム集合を導いてストアへ書く。
 * ダイアログでカラムが画面外へ退避している間は更新せず、直前の集合を保つ
 * （退避中も columnBounds の state は退避前のままだが、閉じた後の再配置で再計算される）。
 */
export function useDesktopColumnVisibility({
  columnBounds,
  containerRef,
  dialogOpenRef,
}: DesktopColumnVisibilityArgs): void {
  useEffect(() => {
    const { isMobile, columns } = useAppStore.getState();
    if (isMobile || dialogOpenRef.current) return;
    const container = containerRef.current;
    if (!container) return;
    useAutoReloadStore.getState().setVisibleColumnIds(
      computeDesktopVisibleColumnIds(
        columns.map((c) => c.id),
        columnBounds,
        container.clientWidth,
      ),
    );
  }, [columnBounds, containerRef, dialogOpenRef]);
}
