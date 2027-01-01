// src/components/AppColumnArea/AppColumnArea.tsx
// App のカラム領域（デスクトップのカラムヘッダー群・WebView 領域・下部の横スクロールバー）。
// カラム本体は OS ネイティブの子 WebView で、この DOM は bounds 計算の基準（containerRef）と
// ヘッダー・スクロールバーだけを描画する。状態を持たない表示専用コンポーネント。
import React, { useMemo } from "react";
import styles from "@/App.module.scss";
import { ColumnHeader } from "@/components/ColumnHeader/ColumnHeader";
import { ColumnSuspendPlaceholders } from "@/components/ColumnSuspendPlaceholder/ColumnSuspendPlaceholder";
import type { ColumnBounds } from "@/lib/gridLayout";
import { getHeaderHeight } from "@/lib/gridLayout";
import { isExternalColumn } from "@/services/externalColumn";
import type { Account, Column } from "@/types";

interface ColumnHeaderHandlers {
  onReload: (columnId: string) => void;
  onReloadPage: (columnId: string) => void;
  onScrollTop: (columnId: string) => void;
  onSettings: (columnId: string) => void;
  onClose: (columnId: string) => void;
  onClearUnread: (columnId: string) => void;
}

interface DesktopColumnHeadersProps extends ColumnHeaderHandlers {
  columns: Column[];
  accounts: Account[];
  columnBounds: Record<string, ColumnBounds>;
  topBarHeight: number;
  unreadCounts: Record<string, number>;
}

/** デスクトップの各カラムのヘッダー（WebView の真上に絶対配置する） */
const DesktopColumnHeaders: React.FC<DesktopColumnHeadersProps> = ({
  columns,
  accounts,
  columnBounds,
  topBarHeight,
  unreadCounts,
  onReload,
  onReloadPage,
  onScrollTop,
  onSettings,
  onClose,
  onClearUnread,
}) =>
  columns.map((column) => {
    const account = accounts.find((a) => a.id === column.accountId);
    const bounds = columnBounds[column.id];
    if (!bounds) return null;
    if (!isExternalColumn(column) && !account) return null;
    return (
      <div
        key={column.id}
        className={styles.columnHeaderWrapper}
        style={{
          left: bounds.x,
          top: bounds.y - getHeaderHeight() - topBarHeight,
          width: bounds.width,
        }}
      >
        <ColumnHeader
          column={column}
          account={account}
          onReload={onReload}
          onReloadPage={onReloadPage}
          onScrollTop={onScrollTop}
          onSettings={onSettings}
          onClose={onClose}
          unreadCount={unreadCounts[column.id] ?? 0}
          onClearUnread={onClearUnread}
        />
      </div>
    );
  });

interface AppColumnAreaProps extends DesktopColumnHeadersProps {
  isMobile: boolean;
  containerRef: React.Ref<HTMLDivElement>;
  scrollbarRef: React.RefObject<HTMLDivElement | null>;
  onScrollbarScroll: React.UIEventHandler<HTMLDivElement>;
  /** 開き直しに失敗したカラムを、もう一度開く */
  onWake: (columnId: string) => Promise<void>;
}

export const AppColumnArea: React.FC<AppColumnAreaProps> = ({
  isMobile,
  containerRef,
  scrollbarRef,
  onScrollbarScroll,
  onWake,
  ...headerProps
}) => {
  const { columns, columnBounds, topBarHeight } = headerProps;
  const scrollbarWidth = useMemo(() => {
    const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
    return Object.values(columnBounds).reduce(
      (max, b) => Math.max(max, b.x + b.width + scrollLeft),
      0,
    );
  }, [columnBounds, scrollbarRef]);

  return (
    <div className={styles.appContent} ref={containerRef}>
      {!isMobile && <DesktopColumnHeaders {...headerProps} />}
      {!isMobile && (
        <ColumnSuspendPlaceholders
          columns={columns}
          columnBounds={columnBounds}
          topBarHeight={topBarHeight}
          onWake={onWake}
        />
      )}

      <div className={styles.webviewArea} />

      <div
        className={styles.bottomScrollbar}
        ref={scrollbarRef}
        onScroll={onScrollbarScroll}
      >
        <div
          className={styles.bottomScrollbarInner}
          style={{ width: scrollbarWidth }}
        />
      </div>
    </div>
  );
};
