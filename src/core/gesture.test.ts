import { describe, expect, it } from 'vitest';
import { readTwoHands, twoHandDelta } from './gesture';
import type { PinchState } from './pinch';

function grab(x: number, y: number, pinching = true): PinchState {
  return { x, y, pinching, strength: pinching ? 1 : 0 };
}

describe('두 손 동작', () => {
  it('두 손을 벌리면 키우는 값이 커진다', () => {
    const before = readTwoHands(grab(0.4, 0.5), grab(0.6, 0.5));
    const after = readTwoHands(grab(0.3, 0.5), grab(0.7, 0.5));
    const delta = twoHandDelta(before, after);
    expect(delta.scale).toBeCloseTo(2, 5);
    expect(delta.twist).toBeCloseTo(0, 5);
  });

  it('두 손을 비틀면 돌린 각도가 나온다', () => {
    const before = readTwoHands(grab(0.4, 0.5), grab(0.6, 0.5)); // 0도
    const after = readTwoHands(grab(0.5, 0.6), grab(0.5, 0.4)); // -90도
    expect(twoHandDelta(before, after).twist).toBeCloseTo(-Math.PI / 2, 5);
  });

  it('한 바퀴 가까이 돌아도 짧은 쪽으로 센다', () => {
    const before = readTwoHands(grab(0.5, 0.5), grab(0.6, 0.5 - 0.0001));
    const after = readTwoHands(grab(0.5, 0.5), grab(0.6, 0.5 + 0.0001));
    expect(Math.abs(twoHandDelta(before, after).twist)).toBeLessThan(0.1);
  });

  it('한 손이라도 안 집으면 아무 변화 없음', () => {
    const before = readTwoHands(grab(0.4, 0.5), grab(0.6, 0.5));
    const after = readTwoHands(grab(0.3, 0.5), grab(0.7, 0.5, false));
    expect(after.active).toBe(false);
    expect(twoHandDelta(before, after)).toEqual({ scale: 1, twist: 0, moveX: 0, moveY: 0 });
    expect(twoHandDelta(before, before)).toEqual({ scale: 1, twist: 0, moveX: 0, moveY: 0 });
  });
});
