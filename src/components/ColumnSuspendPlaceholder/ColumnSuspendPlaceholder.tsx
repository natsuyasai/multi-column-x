// 休止しているカラムの位置に出すメイン画面側の表示。
// カラムの子 WebView がある間は下に隠れ、無い所にだけ見える。
import React from "react";
import { useTranslation } from "react-i18next";
import type { ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import {
  useColumnSuspendStore,
  type ColumnSuspendState,
} from "@/store/useColumnSuspendStore";
import type { Column } from "@/types";
import styles from "./ColumnSuspendPlaceholder.module.scss";

interface ContentProps {
  state: ColumnSuspendState;
  onRetry: () => void;
}

const Content: React.FC<ContentProps> = ({ state, onRetry }) => {
  const { t } = useTranslation();
  if (state === "waking") {
    return (
      <div className={styles.message} role="status">
        <span className={styles.spinner} aria-hidden="true" />
        <span>{t("columns:suspend.waking")}</span>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className={styles.message}>
        <p className={styles.failed} role="alert">
          <span aria-hidden="true">⚠ </span>
          {t("columns:suspend.failed")}
        </p>
        <button type="button" className={styles.retry} onClick={onRetry}>
          {t("columns:suspend.retry")}
        </button>
      </div>
    );
  }
  return (
    <div className={styles.message}>
      <p className={styles.title}>{t("columns:suspend.suspended")}</p>
      <p className={styles.hint}>{t("columns:suspend.suspendedHint")}</p>
    </div>
  );
};

interface ColumnSuspendPlaceholdersProps {
  columns: Column[];
  columnBounds: Record<string, ColumnBounds>;
  topBarHeight: number;
  onWake: (columnId: string) => Promise<void>;
}

export const ColumnSuspendPlaceholders: React.FC<
  ColumnSuspendPlaceholdersProps
> = ({ columns, columnBounds, topBarHeight, onWake }) => {
  const states = useColumnSuspendStore((s) => s.states);
  return columns.map((column) => {
    const state = states[column.id];
    const bounds = columnBounds[column.id];
    if (!state || !bounds) return null;
    return (
      <div
        key={column.id}
        className={styles.placeholder}
        data-testid={`suspend-placeholder-${column.id}`}
        style={{
          left: bounds.x,
          top: bounds.y - topBarHeight,
          width: bounds.width,
          height: bounds.height,
        }}
      >
        <Content
          state={state}
          onRetry={() => {
            onWake(column.id).catch(logError("ColumnSuspendPlaceholder:wake"));
          }}
        />
      </div>
    );
  });
};
