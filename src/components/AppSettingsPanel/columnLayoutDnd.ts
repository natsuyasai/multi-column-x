import {
  appendToLane,
  moveLane,
  positionOf,
  swapCards,
  unassignCard,
  type LayoutState,
} from "./columnLayoutState";

const CARD_PREFIX = "card:";

export const UNASSIGNED_ID = "unassigned";

export const laneDragId = (key: string) => `lanehead:${key}`;
export const laneDropId = (key: string) => `lane:${key}`;
export const cardDndId = (id: string) => `${CARD_PREFIX}${id}`;

const cardIdOf = (dndId: string) =>
  dndId.startsWith(CARD_PREFIX) ? dndId.slice(CARD_PREFIX.length) : null;

/** 落とし先（列の空き・列内のカード）がある列の index。どの列でもなければ -1 */
function laneIndexOf(state: LayoutState, targetId: string | null): number {
  return state.lanes.findIndex(
    (lane) =>
      laneDropId(lane.key) === targetId ||
      lane.cardIds.some((id) => cardDndId(id) === targetId),
  );
}

function dropCard(
  state: LayoutState,
  id: string,
  overId: string | null,
): LayoutState {
  const overCardId = overId && cardIdOf(overId);
  const onUnassigned =
    overId === UNASSIGNED_ID ||
    (overCardId !== id && state.unassigned.includes(overCardId ?? ""));
  if (onUnassigned) return unassignCard(state, id);
  if (overCardId) return swapCards(state, id, overCardId);
  const laneIndex = laneIndexOf(state, overId);
  if (positionOf(state, id)?.col === laneIndex + 1) return state;
  return appendToLane(state, id, laneIndex);
}

export function applyDrop(
  state: LayoutState,
  activeId: string,
  overId: string | null,
): LayoutState {
  const cardId = cardIdOf(activeId);
  if (cardId) return dropCard(state, cardId, overId);
  const from = state.lanes.findIndex((l) => laneDragId(l.key) === activeId);
  return moveLane(state, from, laneIndexOf(state, overId));
}

/** カードの上下移動。列の中は「各カード → 列の空き」の順で、一番上の先が未割当 */
function nextVerticalTarget(
  state: LayoutState,
  currentOverId: string,
  step: 1 | -1,
): string {
  const lane = state.lanes[laneIndexOf(state, currentOverId)];
  if (!lane) {
    return step > 0 ? laneDropId(state.lanes[0].key) : currentOverId;
  }
  const targets = [...lane.cardIds.map(cardDndId), laneDropId(lane.key)];
  const index = targets.indexOf(currentOverId) + step;
  return index < 0 ? UNASSIGNED_ID : (targets[index] ?? currentOverId);
}

/** 左右の移動先。未割当にいるときは、→ で先頭、← で末尾の列に入る */
function nextHorizontalTarget(
  state: LayoutState,
  currentOverId: string,
  step: 1 | -1,
): string {
  const index = laneIndexOf(state, currentOverId);
  const fromUnassigned = step > 0 ? 0 : state.lanes.length - 1;
  const lane = state.lanes[index < 0 ? fromUnassigned : index + step];
  return lane ? laneDropId(lane.key) : currentOverId;
}

export function nextKeyboardTarget(
  state: LayoutState,
  activeId: string,
  currentOverId: string,
  code: string,
): string {
  const isCard = cardIdOf(activeId) !== null;
  switch (code) {
    case "ArrowRight":
      return nextHorizontalTarget(state, currentOverId, 1);
    case "ArrowLeft":
      return nextHorizontalTarget(state, currentOverId, -1);
    case "ArrowDown":
      return isCard
        ? nextVerticalTarget(state, currentOverId, 1)
        : currentOverId;
    case "ArrowUp":
      return isCard
        ? nextVerticalTarget(state, currentOverId, -1)
        : currentOverId;
    default:
      return currentOverId;
  }
}
