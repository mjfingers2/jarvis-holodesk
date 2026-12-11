import { describe, expect, it } from 'vitest';
import { readPinch, type HandPoint } from './pinch';

/** 손 하나를 만든다. 엄지와 검지 사이를 gap 만큼 벌린다. */
function hand(gap: number): HandPoint[] {
  const points: HandPoint[] = [];
  for (let i = 0; i < 21; i++) points.push({ x: 0.5, y: 0.5, z: 0 });
  points[0] = { x: 0.5, y: 0.7, z: 0 }; // 손목
  points[9] = { x: 0.5, y: 0.5, z: 0 }; // 손바닥 (손 크기 = 0.2)
  points[4] = { x: 0.5 - gap / 2, y: 0.4, z: 0 }; // 엄지
  points[8] = { x: 0.5 + gap / 2, y: 0.4, z: 0 }; // 검지
  return points;
}

describe('readPinch', () => {
  it('손가락을 붙이면 집은 것으로 본다', () => {
    const state = readPinch(hand(0.02), false);
    expect(state.pinching).toBe(true);
    expect(state.x).toBeCloseTo(0.5, 5);
    expect(state.y).toBeCloseTo(0.4, 5);
  });

  it('활짝 벌리면 집지 않은 것으로 본다', () => {
    expect(readPinch(hand(0.18), false).pinching).toBe(false);
  });

  it('경계에서 깜빡이지 않는다 (한 번 집으면 더 벌려야 놓임)', () => {
    const middle = hand(0.09); // 손 크기 0.2 대비 0.45 → 닫힘 0.38 과 열림 0.55 사이
    expect(readPinch(middle, false).pinching).toBe(false);
    expect(readPinch(middle, true).pinching).toBe(true);
  });

  it('점이 모자라면 손이 없는 것으로 본다', () => {
    const state = readPinch([{ x: 0, y: 0, z: 0 }], true);
    expect(state.pinching).toBe(false);
    expect(state.strength).toBe(0);
  });
});
