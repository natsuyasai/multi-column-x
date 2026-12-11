import { useRef, useState } from "react";
import { useAndroidBackHandler } from "@/hooks/useAndroidBackHandler";
import { useEscapeKey } from "@/hooks/useEscapeKey";
import { useOutsideClick } from "@/hooks/useOutsideClick";

/**
 * レート制限ポップオーバーの開閉。
 * Esc・Android の戻る操作ではトリガーへフォーカスを戻し、外側クリックではフォーカスを奪わずに閉じる。
 */
export function useRateLimitPopover(
  onOpenChange: ((isOpen: boolean) => void) | undefined,
) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setIsOpen(false);
    onOpenChange?.(false);
  };

  // Escape で閉じたときは、開いたトリガーへフォーカスを戻す（外側クリックではフォーカスを奪わない）
  const closeByEscape = () => {
    if (!isOpen) return;
    close();
    triggerRef.current?.focus();
  };

  const toggle = () =>
    setIsOpen((prev) => {
      const next = !prev;
      onOpenChange?.(next);
      return next;
    });

  useEscapeKey(closeByEscape);
  // Android の戻る操作でも Esc と同様に閉じる
  useAndroidBackHandler(isOpen, () => {
    closeByEscape();
    return true;
  });
  useOutsideClick(containerRef, close, isOpen);

  return { isOpen, containerRef, triggerRef, close, toggle };
}
