/**
 * 두 손으로 하는 동작: 벌려서 키우기, 비틀어 돌리기, 같이 옮기기.
 * 밖에서 쓰는 것: readTwoHands, twoHandDelta 두 개.
 */

import type { PinchState } from './pinch';

export interface TwoHandState {
  /** 두 손 모두 집고 있나 */
  readonly active: boolean;
  /** 두 집은 점 사이 거리 (0~1) */
  readonly span: number;
  /** 두 점을 잇는 선의 기울기 (라디안) */
  readonly angle: number;
  /** 두 점의 가운데 */
  readonly x: number;
  readonly y: number;
}

export interface TwoHandDelta {
  /** 1 이면 그대로, 2 면 두 배로 */
  readonly scale: number;
  /** 라디안. 짧은 쪽으로 돈 값 */
  readonly twist: number;
  readonly moveX: number;
  readonly moveY: number;
}

const IDLE: TwoHandState = { active: false, span: 0, angle: 0, x: 0.5, y: 0.5 };
const NO_CHANGE: TwoHandDelta = { scale: 1, twist: 0, moveX: 0, moveY: 0 };

/** 손 두 개를 하나의 "두 손 상태" 로 묶는다. 한 손이라도 안 집고 있으면 꺼진 상태. */
export function readTwoHands(left: PinchState | null, right: PinchState | null): TwoHandState {
  if (!left || !right || !left.pinching || !right.pinching) return IDLE;
  const dx = right.x - left.x;
  const dy = right.y - left.y;
  return {
    active: true,
    span: Math.hypot(dx, dy),
    angle: Math.atan2(dy, dx),
    x: (left.x + right.x) / 2,
    y: (left.y + right.y) / 2,
  };
}

/** 앞 프레임과 견줘서 얼마나 키우고 비틀고 옮겼는지. 한쪽이라도 꺼져 있으면 변화 없음. */
export function twoHandDelta(before: TwoHandState, after: TwoHandState): TwoHandDelta {
  if (!before.active || !after.active || before.span <= 1e-4) return NO_CHANGE;
  return {
    scale: after.span / before.span,
    twist: shortestTurn(after.angle - before.angle),
    moveX: after.x - before.x,
    moveY: after.y - before.y,
  };
}

/** -π ~ π 로 접는다. 359도 돌았다고 보지 않고 -1도 돌았다고 본다. */
function shortestTurn(radians: number): number {
  let turn = radians;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;
  return turn;
}
