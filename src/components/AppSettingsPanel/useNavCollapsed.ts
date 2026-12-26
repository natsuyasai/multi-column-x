import { useEffect, useRef, useState } from "react";
import { isNavCollapsed } from "@/lib/settingsNavWidth";

/**
 * 左ナビを畳むか（設定画面はウィンドウ全面なので、ウィンドウの幅で判定する）。
 * 初期値を effect で入れると、ダイアログの初期フォーカスが直後に消える左ナビへ当たって body に落ちるため、
 * 初回レンダーで決める。
 */
export function useNavCollapsed(isMobile: boolean) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [isNarrow, setIsNarrow] = useState(() =>
    isNavCollapsed(window.innerWidth),
  );

  useEffect(() => {
    const update = () => setIsNarrow(isNavCollapsed(window.innerWidth));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Android は一覧→詳細なので畳まない
  const navCollapsed = !isMobile && isNarrow;

  // 切り替えでフォーカスしていた要素が消えたら、代わりの操作（カテゴリボタンか選択中の項目）へ移す
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    panelRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [navCollapsed]);

  return { panelRef, navCollapsed };
}
