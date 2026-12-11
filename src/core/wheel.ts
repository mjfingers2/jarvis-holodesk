/**
 * 허공에 뜨는 둥근 메뉴. 가운데서 손을 뻗은 방향으로 항목을 고른다.
 * 밖에서 쓰는 것: noWheel, openWheel, aimWheel, pickWheel 네 개.
 */

export interface WheelItem {
  readonly id: string;
  readonly label: string;
}

export interface Wheel {
  readonly open: boolean;
  /** 메뉴가 뜬 자리 (0~1) */
  readonly cx: number;
  readonly cy: number;
  /** 지금 가리키고 있는 항목. 가운데 쪽이면 null */
  readonly aimed: string | null;
}

const CLOSED: Wheel = { open: false, cx: 0.5, cy: 0.5, aimed: null };

/** 가운데서 이만큼은 벗어나야 고른 것으로 본다 (손 떨림 무시) */
const DEAD_ZONE = 0.05;

/** 아무것도 안 떠 있는 상태 */
export function noWheel(): Wheel {
  return CLOSED;
}

export function openWheel(cx: number, cy: number): Wheel {
  return { open: true, cx, cy, aimed: null };
}

/** 손이 가리키는 곳을 넣으면 어떤 항목을 겨누는지 알려 준다. */
export function aimWheel(wheel: Wheel, items: readonly WheelItem[], x: number, y: number): Wheel {
  if (!wheel.open || items.length === 0) return wheel;

  const dx = x - wheel.cx;
  const dy = y - wheel.cy;
  if (Math.hypot(dx, dy) < DEAD_ZONE) return { ...wheel, aimed: null };

  // 12시 방향을 첫 칸으로 두고 시계 방향으로 센다.
  const step = (Math.PI * 2) / items.length;
  const fromTop = Math.atan2(dx, -dy);
  const turn = fromTop < 0 ? fromTop + Math.PI * 2 : fromTop;
  const index = Math.round(turn / step) % items.length;
  return { ...wheel, aimed: items[index]?.id ?? null };
}

/** 메뉴를 닫으면서 고른 항목을 돌려준다. */
export function pickWheel(wheel: Wheel): { wheel: Wheel; picked: string | null } {
  return { wheel: CLOSED, picked: wheel.open ? wheel.aimed : null };
}
