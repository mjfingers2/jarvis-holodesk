/**
 * 홀로데스크 위에 떠 있는 칸(타일)들. 손으로 집어서 옮긴다.
 * 밖에서 쓰는 것: createDesk, addItem, removeItem, applyPinch 네 개.
 */

import type { PinchState } from './pinch';

export type ItemKind = 'slot' | 'scan' | 'result';

export interface HoloItem {
  readonly id: string;
  readonly label: string;
  readonly kind: ItemKind;
  /** 데스크 위 위치 (0~1) */
  readonly x: number;
  readonly y: number;
}

export interface Desk {
  readonly items: readonly HoloItem[];
  /** 지금 집고 있는 칸. 없으면 null */
  readonly heldId: string | null;
}

/** 이 거리 안에 있어야 집힌다 (0~1 화면 비율) */
const GRAB_RADIUS = 0.09;

/** 빈 칸 n개를 아래쪽에 한 줄로 깔아 둔 데스크를 만든다. */
export function createDesk(slotCount: number): Desk {
  const items: HoloItem[] = [];
  for (let i = 0; i < slotCount; i++) {
    items.push({
      id: `slot-${i}`,
      label: String(i + 1).padStart(2, '0'),
      kind: 'slot',
      x: (i + 0.5) / slotCount,
      y: 0.86,
    });
  }
  return { items, heldId: null };
}

/** 칸 하나를 더한다. 같은 id 가 이미 있으면 그 자리를 덮어쓴다. */
export function addItem(desk: Desk, item: HoloItem): Desk {
  const rest = desk.items.filter((it) => it.id !== item.id);
  return { ...desk, items: [...rest, item] };
}

/** 칸 하나를 뺀다. 집고 있던 칸이면 손도 놓는다. */
export function removeItem(desk: Desk, id: string): Desk {
  return {
    items: desk.items.filter((it) => it.id !== id),
    heldId: desk.heldId === id ? null : desk.heldId,
  };
}

/** 지금 손 상태를 반영한 새 데스크를 돌려준다. (받은 데스크는 그대로 둔다) */
export function applyPinch(desk: Desk, pinch: PinchState): Desk {
  if (!pinch.pinching) {
    return desk.heldId === null ? desk : { ...desk, heldId: null };
  }

  if (desk.heldId === null) {
    const target = nearest(desk.items, pinch.x, pinch.y);
    return target === null ? desk : { ...desk, heldId: target.id };
  }

  const items = desk.items.map((it) =>
    it.id === desk.heldId ? { ...it, x: pinch.x, y: pinch.y } : it,
  );
  return { ...desk, items };
}

function nearest(items: readonly HoloItem[], x: number, y: number): HoloItem | null {
  let best: HoloItem | null = null;
  let bestDist = GRAB_RADIUS;
  for (const it of items) {
    const d = Math.hypot(it.x - x, it.y - y);
    if (d <= bestDist) {
      best = it;
      bestDist = d;
    }
  }
  return best;
}
