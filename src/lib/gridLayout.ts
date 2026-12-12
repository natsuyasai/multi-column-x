// src/lib/gridLayout.ts
// カラムのグリッド配置に関する純粋な座標計算（Tauri 非依存）
import { OFFSCREEN } from "../constants/ipc";
import type { Column } from "../types";
import { sortByOrder } from "./columnOrder";
import { remToPx } from "./uiScale";

// レイアウト高さは rem 値で持つ（SCSS 側の同名寸法と同じ rem 値に保つこと）。
// ネイティブ WebView の bounds へ渡す px は get*Height() が remToPx 経由で返す。
export const HEADER_HEIGHT_REM = 2.25; // ColumnHeader の高さ
export const SCROLLBAR_HEIGHT_REM = 0.75; // 下部スクロールバーの高さ
export const MOBILE_TAB_BAR_HEIGHT_REM = 3.5; // モバイルタブバーの高さ
export const TOPBAR_COLLAPSED_HEIGHT_REM = 2; // TopBar 折りたたみ時の高さ
export const TOPBAR_EXPANDED_HEIGHT_REM = 4; // TopBar 展開時の高さ（2行レイアウト）

export function getHeaderHeight(): number {
  return remToPx(HEADER_HEIGHT_REM);
}

export function getScrollbarHeight(): number {
  return remToPx(SCROLLBAR_HEIGHT_REM);
}

export function getMobileTabBarHeight(): number {
  return remToPx(MOBILE_TAB_BAR_HEIGHT_REM);
}

export function getTopBarHeight(topBarExpanded: boolean): number {
  return remToPx(
    topBarExpanded ? TOPBAR_EXPANDED_HEIGHT_REM : TOPBAR_COLLAPSED_HEIGHT_REM,
  );
}

export interface ColumnBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface GridBoundsOptions {
  containerHeight: number;
  scrollLeft: number;
  headerHeight: number;
  scrollbarHeight: number;
  /** 横方向ツールバーの高さ（省略時は 0）。bounds.y のオフセットに使う。 */
  topBarHeight?: number;
}

export function calculateGridBounds(
  columns: Column[],
  opts: GridBoundsOptions,
): Record<string, ColumnBounds> {
  const {
    containerHeight,
    scrollLeft,
    headerHeight,
    scrollbarHeight,
    topBarHeight = 0,
  } = opts;
  // 縦に積まれたカラムはそれぞれヘッダーを持つため、列ごとに可用高さが異なる
  const totalHeight = containerHeight - scrollbarHeight;
  const byCol = groupByGridCol(columns);
  // gridCol を昇順にソート
  const sortedCols = [...byCol.keys()].sort((a, b) => a - b);

  const result: Record<string, ColumnBounds> = {};
  let xOffset = 0;

  for (const colNum of sortedCols) {
    const colGroup = byCol
      .get(colNum)!
      .slice()
      .sort((a, b) => a.gridRow - b.gridRow);

    layoutGridColumn(colGroup, result, {
      x: xOffset - scrollLeft,
      totalHeight,
      headerHeight,
      topBarHeight,
    });

    // 同じ gridCol 内の最大 width を使って x を進める
    const colWidth = Math.max(...colGroup.map((c) => c.width));
    xOffset += colWidth;
  }

  return result;
}

/** カラムを gridCol ごとにまとめる（各グループ内は入力順を保つ）。 */
function groupByGridCol(columns: Column[]): Map<number, Column[]> {
  const byCol = new Map<number, Column[]>();
  for (const col of columns) {
    if (!byCol.has(col.gridCol)) byCol.set(col.gridCol, []);
    byCol.get(col.gridCol)!.push(col);
  }
  return byCol;
}

/** fixed 指定のカラムの WebView 高さを返す。fixed でない（または値が無い）なら null。 */
function fixedWebviewHeight(
  col: Column,
  availableHeight: number,
): number | null {
  if (col.heightMode !== "fixed" || col.heightValue == null) return null;
  return col.heightUnit === "%"
    ? (availableHeight * col.heightValue) / 100
    : col.heightValue;
}

/** fixed を差し引いた残りを auto カラムで均等に割った高さ（auto が無ければ 0）。 */
function autoWebviewHeight(
  colGroup: Column[],
  availableHeight: number,
): number {
  let fixedTotal = 0;
  let autoCount = 0;
  for (const col of colGroup) {
    const fixed = fixedWebviewHeight(col, availableHeight);
    if (fixed === null) {
      autoCount++;
    } else {
      fixedTotal += fixed;
    }
  }
  return autoCount > 0
    ? Math.max(0, availableHeight - fixedTotal) / autoCount
    : 0;
}

interface GridColumnLayoutContext {
  /** この gridCol の x 座標（scrollLeft 反映済み） */
  x: number;
  totalHeight: number;
  headerHeight: number;
  topBarHeight: number;
}

/** gridRow 昇順に並んだ 1 列分のカラムを縦に積み、bounds を result に書き込む。 */
function layoutGridColumn(
  colGroup: Column[],
  result: Record<string, ColumnBounds>,
  ctx: GridColumnLayoutContext,
): void {
  const { x, totalHeight, headerHeight, topBarHeight } = ctx;
  // 各カラムにヘッダー分を引いた残りの高さがWebView領域
  const headersTotal = colGroup.length * headerHeight;
  const availableHeight = Math.max(0, totalHeight - headersTotal);
  const autoHeight = autoWebviewHeight(colGroup, availableHeight);

  // yOffset はヘッダー上端の絶対y座標（0始まり）
  let yOffset = 0;
  for (const col of colGroup) {
    const webviewHeight =
      fixedWebviewHeight(col, availableHeight) ?? autoHeight;
    // y = ヘッダー上端、bounds.height = WebView高さのみ（ヘッダー除く）
    result[col.id] = {
      x,
      y: topBarHeight + Math.round(yOffset) + headerHeight,
      width: col.width,
      height: Math.round(webviewHeight),
    };
    yOffset += headerHeight + webviewHeight;
  }
}

interface SwipeAreaSettings {
  mobileSwipeAreaEnabled: boolean;
  mobileSwipeAreaHeight: number;
}

/** スワイプ帯が有効なら高さ、無効なら0を返す。 */
export function resolveSwipeAreaHeight(s: SwipeAreaSettings): number {
  return s.mobileSwipeAreaEnabled ? s.mobileSwipeAreaHeight : 0;
}

/** 2カラム表示に切り替える最小ビューポート幅（CSS px ≒ dp。Android sw600dp タブレット基準） */
export const MOBILE_TWO_COLUMN_MIN_WIDTH = 600;

/** 複数カラム表示時の 1 列あたりの最小幅（dp）。これを下回る列数は自動で減らす */
const MOBILE_MIN_COLUMN_WIDTH = 300;
export const MOBILE_COLUMN_COUNT_MIN = 2;
export const MOBILE_COLUMN_COUNT_MAX = 6;

/** 列数設定を 2〜6 の整数へ丸める（非整数/NaN は 2、小数は切り捨て） */
export function clampMobileColumnCount(n: number): number {
  if (typeof n !== "number" || !Number.isFinite(n))
    return MOBILE_COLUMN_COUNT_MIN;
  return Math.min(
    MOBILE_COLUMN_COUNT_MAX,
    Math.max(MOBILE_COLUMN_COUNT_MIN, Math.floor(n)),
  );
}

interface MobileColumnLayoutInput {
  /** order 順ソート不要（関数内でソートする） */
  columns: Pick<Column, "id" | "order">[];
  /** null なら全カラム非表示（hideColumnWebviews 用途） */
  activeColumnId: string | null;
  /** 設定 ON && Profile API 対応 を呼び出し側で合成して渡す */
  twoColumnEnabled: boolean;
  /** 複数カラム表示の列数設定（2〜6 に丸められる。未設定は 2 扱い） */
  columnCount: number;
  /** 複数列表示で窓の先頭として維持したいカラム ID。未指定・不明 ID ならアクティブ基準で導出（従来動作） */
  windowStartId?: string | null;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * モバイルの全カラム WebView 配置を一元決定する純粋関数。
 * 戻り値は Record<columnId, ColumnBounds>。非表示カラムは x=OFFSCREEN.MOBILE_X。
 */
export function mobileColumnLayout(
  input: MobileColumnLayoutInput,
): Record<string, ColumnBounds> {
  const {
    columns,
    activeColumnId,
    twoColumnEnabled,
    columnCount,
    windowStartId,
    viewportWidth,
    viewportHeight,
  } = input;

  const height = viewportHeight - getMobileTabBarHeight();
  const offscreenBounds = (): ColumnBounds => ({
    x: OFFSCREEN.MOBILE_X,
    y: 0,
    width: viewportWidth,
    height,
  });

  const result: Record<string, ColumnBounds> = {};
  for (const col of columns) {
    result[col.id] = offscreenBounds();
  }

  if (activeColumnId == null) {
    return result;
  }

  const sorted = sortByOrder(columns);
  const activeIdx = sorted.findIndex((c) => c.id === activeColumnId);
  if (activeIdx === -1) {
    // フォールバックせず安全側（全カラム非表示のまま）
    return result;
  }

  // 有効列数: 設定値・1列最小幅に収まる列数・登録カラム数の最小値
  const visibleCount = Math.min(
    clampMobileColumnCount(columnCount),
    Math.floor(viewportWidth / MOBILE_MIN_COLUMN_WIDTH),
    sorted.length,
  );
  const multiColumnActive =
    twoColumnEnabled &&
    viewportWidth >= MOBILE_TWO_COLUMN_MIN_WIDTH &&
    visibleCount >= 2;

  if (!multiColumnActive) {
    result[activeColumnId] = {
      x: 0,
      y: 0,
      width: viewportWidth,
      height,
    };
    return result;
  }

  // 窓の先頭 index を決める。末尾付近がアクティブなら左へずらして N 列を保つ。
  const maxStart = sorted.length - visibleCount;
  const keptIdx = windowStartId
    ? sorted.findIndex((c) => c.id === windowStartId)
    : -1;
  let startIdx: number;
  if (keptIdx === -1) {
    startIdx = Math.min(activeIdx, maxStart);
  } else {
    // 維持した窓にアクティブが収まるならそのまま。外なら最小限（1 カラム分）ずらす
    let s = Math.min(keptIdx, maxStart);
    if (activeIdx < s) s = activeIdx;
    else if (activeIdx >= s + visibleCount) s = activeIdx - visibleCount + 1;
    startIdx = Math.max(0, Math.min(s, maxStart));
  }
  const baseWidth = Math.floor(viewportWidth / visibleCount);
  for (let i = 0; i < visibleCount; i++) {
    const isLast = i === visibleCount - 1;
    result[sorted[startIdx + i].id] = {
      x: i * baseWidth,
      y: 0,
      width: isLast ? viewportWidth - baseWidth * i : baseWidth,
      height,
    };
  }

  return result;
}

/**
 * レイアウト結果から窓の先頭カラム ID（x === 0 のカラム）を取り出す。なければ null。
 * 1 列表示ではアクティブが x=0 になるが、1 列表示では窓先頭は使われないため無害。
 */
export function mobileWindowStartId(
  layout: Record<string, ColumnBounds>,
): string | null {
  return Object.entries(layout).find(([, b]) => b.x === 0)?.[0] ?? null;
}

/** モバイルのレイアウト結果（mobileColumnLayout の戻り値）が複数列表示かを返す純粋関数。 */
export function isMultiColumnLayout(
  layout: Record<string, ColumnBounds>,
): boolean {
  return Object.values(layout).filter((b) => b.x >= 0).length >= 2;
}
