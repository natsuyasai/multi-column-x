import React, { useEffect, useId, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { remToPx } from "@/lib/uiScale";
import styles from "./ColumnLayoutEditor.module.scss";
import type { HeightSpec } from "./columnLayoutState";
import { HeightFields } from "./HeightFields";
import { placePopover } from "./placePopover";

/** アンカーと吹き出しの間隔 */
const POPOVER_GAP_REM = 0.25;

interface CardPopoverProps {
  name: string;
  anchor: HTMLElement;
  height: HeightSpec;
  onHeightChange: (height: HeightSpec) => void;
  /** 未割当のカラムには渡さない */
  onUnassign?: () => void;
  /** restoreFocus が false のときは、移った先のフォーカスを奪わない */
  onClose: (restoreFocus: boolean) => void;
}

/** 画面の大きさや位置が変わると吹き出しがアンカーからずれるので閉じる */
function useCloseOnViewportChange(
  ref: React.RefObject<HTMLDivElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    const handleScroll = (e: Event) => {
      // 吹き出し自身の中のスクロールは対象外
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      onClose();
    };
    window.addEventListener("resize", onClose);
    document.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", onClose);
      document.removeEventListener("scroll", handleScroll, true);
    };
  }, [ref, onClose]);
}

export const CardPopover: React.FC<CardPopoverProps> = ({
  name,
  anchor,
  height,
  onHeightChange,
  onUnassign,
  onClose,
}) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { left, top } = placePopover(
      anchor.getBoundingClientRect(),
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      remToPx(POPOVER_GAP_REM),
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  });

  useLayoutEffect(() => {
    ref.current
      ?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
      ?.focus({ preventScroll: true });
  }, []);

  useCloseOnViewportChange(ref, () => onClose(true));

  return (
    <>
      {/* 外側を押したら閉じるだけにし、下の要素は操作させない。mousedown の既定動作を止めてフォーカスを動かさない */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- ポインタ専用の受け皿。キーボードは Esc とフォーカス移動で閉じる */}
      <div
        className={styles.backdrop}
        data-testid="popover-backdrop"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onClose(true)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 子要素で起きた Esc とフォーカス移動を受ける委譲ハンドラ */}
      <div
        ref={ref}
        className={styles.popover}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // ModalDialog に「自分が処理した」と伝え、設定画面は閉じさせない
          e.preventDefault();
          onClose(true);
        }}
        onBlur={(e) => {
          const next = e.relatedTarget;
          if (next && !e.currentTarget.contains(next)) onClose(false);
        }}
      >
        <span id={titleId} className={styles.visuallyHidden}>
          {t("settings:layout.popoverLabel", { label: name })}
        </span>
        <div className={styles.popoverTitle}>{name}</div>
        <HeightFields height={height} onChange={onHeightChange} />
        {onUnassign && (
          <button
            type="button"
            className={styles.textButton}
            onClick={onUnassign}
          >
            {t("settings:layout.unassign")}
          </button>
        )}
      </div>
    </>
  );
};
