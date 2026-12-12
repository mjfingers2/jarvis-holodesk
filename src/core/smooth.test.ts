import { describe, expect, it } from 'vitest';
import { createSmoother, smoothFace, smoothHands } from './smooth';
import type { HandPoint } from './pinch';

function makeHand(x: number, y: number, z = 0): HandPoint[] {
  return Array.from({ length: 21 }, () => ({ x, y, z }));
}

describe('smoothHands & smoothFace', () => {
  it('손이 가만히 있고 흔들림만 있을 때 떨림 폭을 크게 줄인다', () => {
    const state = createSmoother();
    let maxDev = 0;
    for (let i = 0; i < 30; i++) {
      const jitter = (i % 2 === 0 ? 1 : -1) * 0.008;
      const out = smoothHands(state, [makeHand(0.5 + jitter, 0.5 - jitter)], i * 33);
      if (i > 5) {
        maxDev = Math.max(maxDev, Math.abs((out[0]?.[0]?.x ?? 0.5) - 0.5));
      }
    }
    expect(maxDev).toBeLessThan(0.003);
  });

  it('손을 빠르게 옮기면 지연 없이 새 위치를 빠르게 따라간다', () => {
    const state = createSmoother();
    smoothHands(state, [makeHand(0.2, 0.5)], 0);
    let lastX = 0.2;
    for (let i = 1; i <= 8; i++) {
      const out = smoothHands(state, [makeHand(0.8, 0.5)], i * 33);
      lastX = out[0]?.[0]?.x ?? 0;
    }
    expect(lastX).toBeGreaterThan(0.75);
  });

  it('손이 잠깐 사라졌다가 다시 나오면 필터를 초기화해 바로 새 위치로 잡는다', () => {
    const state = createSmoother();
    smoothHands(state, [makeHand(0.1, 0.1)], 0);
    smoothHands(state, [], 33);
    const out = smoothHands(state, [makeHand(0.9, 0.8)], 66);
    expect(out[0]?.[0]?.x).toBeCloseTo(0.9, 5);
    expect(out[0]?.[0]?.y).toBeCloseTo(0.8, 5);
  });

  it('얼굴 상자 시차도 부드럽게 다듬는다', () => {
    const state = createSmoother();
    smoothFace(state, { x: 0.5, y: 0.5, width: 0.2, height: 0.25 }, 0);
    const out = smoothFace(state, { x: 0.52, y: 0.5, width: 0.2, height: 0.25 }, 100);
    expect(out?.x).toBeGreaterThan(0.5);
    expect(out?.x).toBeLessThan(0.52);
  });
});
