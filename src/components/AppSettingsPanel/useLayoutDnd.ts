import {
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppTFunction } from "@/i18n/types";
import type { Account, Column } from "@/types";
import { fullCardName } from "./cardLabel";
import {
  applyDrop,
  cardDndId,
  laneDragId,
  laneDropId,
  nextKeyboardTarget,
  UNASSIGNED_ID,
} from "./columnLayoutDnd";
import type { LayoutState } from "./columnLayoutState";
import type { ColumnLayoutDraft } from "./useColumnLayoutDraft";

/** ドラッグ開始とみなすポインタ移動距離（px）。クリックで吹き出しを開く操作と区別する */
const DRAG_ACTIVATION_DISTANCE = 8;

/** Enter は吹き出しを開くボタンの操作に残し、移動の開始には使わない */
const KEYBOARD_CODES = {
  start: ["Space"],
  cancel: ["Escape"],
  end: ["Space", "Tab"],
};

/** キーボードのドラッグを始めたときの移動先は、掴んでいる対象自身 */
function initialTarget(state: LayoutState, activeId: string): string {
  const lane = state.lanes.find((l) => laneDragId(l.key) === activeId);
  return lane ? laneDropId(lane.key) : activeId;
}

/** 重なった落とし先のうち、カード → 未割当の帯 → 列の順に優先する */
function cardDropRank(id: string): number {
  if (id.startsWith(cardDndId(""))) return 0;
  return id === UNASSIGNED_ID ? 1 : 2;
}

const collisionDetection: CollisionDetection = (args) => {
  // キーボード操作は矩形の衝突判定に頼らず、保持している移動先を使う
  if (!args.pointerCoordinates) return [];
  // 置ける場所の外で離したら取り消すため、近い落とし先へのフォールバックはしない
  const hits = pointerWithin(args);
  const isLaneDrag = String(args.active.id).startsWith(laneDragId(""));
  if (isLaneDrag) {
    return hits.filter((hit) => String(hit.id).startsWith(laneDropId("")));
  }
  return [...hits].sort(
    (a, b) => cardDropRank(String(a.id)) - cardDropRank(String(b.id)),
  );
};

/** 読み上げに使う名前。内部の id は読ませない */
function targetName(
  state: LayoutState,
  id: string,
  columns: Column[],
  accounts: Account[],
  t: AppTFunction,
): string {
  if (id === UNASSIGNED_ID) return t("settings:layout.unassigned");
  const laneIndex = state.lanes.findIndex(
    (l) => laneDragId(l.key) === id || laneDropId(l.key) === id,
  );
  if (laneIndex >= 0) {
    return t("settings:layout.colHeader", { col: laneIndex + 1 });
  }
  const column = columns.find((c) => cardDndId(c.id) === id);
  return column ? fullCardName(column, accounts, t) : "";
}

interface UseLayoutDndOptions {
  layout: ColumnLayoutDraft;
  columns: Column[];
  accounts: Account[];
  /** 吹き出しや割当先の選択を閉じる */
  onStart: () => void;
  /** ドラッグ中かどうか。Esc をダイアログではなくドラッグの取り消しに使うため */
  onDraggingChange?: (dragging: boolean) => void;
}

export function useLayoutDnd({
  layout,
  columns,
  accounts,
  onStart,
  onDraggingChange,
}: UseLayoutDndOptions) {
  const { t } = useTranslation();
  const { state, update } = layout;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [keyboardTarget, setKeyboardTarget] = useState<string | null>(null);
  const keyboardTargetRef = useRef<string | null>(null);
  const releaseTimerRef = useRef<number | undefined>(undefined);
  const draggingChangeRef = useRef(onDraggingChange);

  useEffect(() => {
    draggingChangeRef.current = onDraggingChange;
  });
  useEffect(
    () => () => {
      window.clearTimeout(releaseTimerRef.current);
      draggingChangeRef.current?.(false);
    },
    [],
  );

  const holdKeyboardTarget = (target: string | null) => {
    keyboardTargetRef.current = target;
    setKeyboardTarget(target);
  };

  const coordinateGetter: KeyboardCoordinateGetter = (
    event,
    { active, currentCoordinates, context },
  ) => {
    const current = keyboardTargetRef.current;
    if (current === null) return currentCoordinates;
    const next = nextKeyboardTarget(state, String(active), current, event.code);
    holdKeyboardTarget(next);
    const rect = context.droppableRects.get(next);
    return rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : currentCoordinates;
  };

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
    }),
    useSensor(KeyboardSensor, {
      keyboardCodes: KEYBOARD_CODES,
      coordinateGetter,
    }),
  );

  const finish = () => {
    setActiveId(null);
    setOverId(null);
    setKeyboardTarget(null);
    // PointerSensor の Esc は preventDefault しないため、同じキー操作の
    // cancel イベントが後から届いても閉じないよう、次のタスクで戻す
    releaseTimerRef.current = window.setTimeout(
      () => draggingChangeRef.current?.(false),
      0,
    );
  };

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    window.clearTimeout(releaseTimerRef.current);
    draggingChangeRef.current?.(true);
    onStart();
    setActiveId(String(active.id));
    holdKeyboardTarget(
      activatorEvent instanceof KeyboardEvent
        ? initialTarget(state, String(active.id))
        : null,
    );
  };

  const onDragOver = ({ over }: DragOverEvent) =>
    setOverId(over ? String(over.id) : null);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const target = keyboardTargetRef.current ?? (over ? String(over.id) : null);
    update((s) => applyDrop(s, String(active.id), target));
    finish();
  };

  const onDragCancel = () => {
    keyboardTargetRef.current = null;
    finish();
  };

  const nameOf = (id: unknown) =>
    targetName(state, String(id), columns, accounts, t);

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("settings:layout.dnd.picked", { name: nameOf(active.id) }),
    onDragOver: ({ over }) =>
      over
        ? t("settings:layout.dnd.over", { name: nameOf(over.id) })
        : undefined,
    onDragEnd: ({ active, over }) =>
      keyboardTargetRef.current !== null || over
        ? t("settings:layout.dnd.dropped", { name: nameOf(active.id) })
        : t("settings:layout.dnd.cancelled"),
    onDragCancel: () => t("settings:layout.dnd.cancelled"),
  };

  return {
    activeId,
    /** 強調する落とし先。キーボードなら保持した移動先、ポインタなら重なっている対象 */
    targetId: keyboardTarget ?? overId,
    /** キーボードの移動先の読み上げ（dnd-kit の over はキーボードでは変化しない） */
    keyboardAnnouncement:
      keyboardTarget === null
        ? ""
        : t("settings:layout.dnd.over", { name: nameOf(keyboardTarget) }),
    contextProps: {
      sensors,
      collisionDetection,
      onDragStart,
      onDragOver,
      onDragEnd,
      onDragCancel,
      accessibility: {
        announcements,
        screenReaderInstructions: {
          draggable: t("settings:layout.dnd.instructions"),
        },
      },
    },
  };
}
