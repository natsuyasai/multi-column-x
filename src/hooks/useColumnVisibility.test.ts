import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Column } from "@/types";
import { useDesktopColumnVisibility } from "./useColumnVisibility";

const container = (width: number) =>
  ({ current: { clientWidth: width } }) as React.RefObject<HTMLDivElement>;

describe("useDesktopColumnVisibility", () => {
  beforeEach(() => {
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    useAppStore.setState({
      isMobile: false,
      columns: [{ id: "a" }, { id: "b" }] as Column[],
    });
  });

  it("最小化でコンテナの大きさが 0 の間は直前の集合を保つ", () => {
    useAutoReloadStore.getState().setVisibleColumnIds(new Set(["a"]));
    renderHook(() =>
      useDesktopColumnVisibility({
        columnBounds: { a: { x: 0, width: 300 } },
        containerRef: container(0),
        dialogOpenRef: { current: false },
      }),
    );
    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual(["a"]);
  });

  it("ダイアログ表示中は表示カラム集合を更新せず直前の状態を保つ", () => {
    const dialogOpenRef = { current: false };
    const containerRef = container(1000);
    const { rerender } = renderHook(
      ({ bounds }) =>
        useDesktopColumnVisibility({
          columnBounds: bounds,
          containerRef,
          dialogOpenRef,
        }),
      {
        initialProps: {
          bounds: { a: { x: 0, width: 300 }, b: { x: 2000, width: 300 } },
        },
      },
    );
    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual(["a"]);

    // ダイアログ中: bounds が変わっても集合は変わらない
    dialogOpenRef.current = true;
    rerender({
      bounds: { a: { x: -5000, width: 300 }, b: { x: 0, width: 300 } },
    });
    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual(["a"]);

    // 閉じて bounds が更新されると反映される
    dialogOpenRef.current = false;
    rerender({
      bounds: { a: { x: -5000, width: 301 }, b: { x: 0, width: 300 } },
    });
    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual(["b"]);
  });
});
