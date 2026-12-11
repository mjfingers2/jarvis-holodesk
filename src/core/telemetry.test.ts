import { describe, expect, it } from 'vitest';
import { measureMotion, sampleHand, type HandSample } from './telemetry';
import type { HandPoint } from './pinch';

function hand(x: number, y: number, span: number): HandPoint[] {
  const points: HandPoint[] = [];
  for (let i = 0; i < 21; i++) points.push({ x, y, z: 0 });
  points[0] = { x, y: y + span / 2, z: 0 };
  points[9] = { x, y: y - span / 2, z: 0 };
  return points;
}

describe('손 계측', () => {
  it('손 크기를 자로 써서 속도를 센티미터로 낸다', () => {
    // 손 크기 0.1 = 9cm → 화면 1칸은 90cm. 0.1칸을 0.1초에 갔으면 90cm/s
    const before = sampleHand(hand(0.4, 0.5, 0.1), null);
    const now = sampleHand(hand(0.5, 0.5, 0.1), null);
    const motion = measureMotion(before, now, 0.1);
    expect(motion.speedCmS).toBeCloseTo(90, 0);
    expect(motion.visible).toBe(true);
  });

  it('손이 작게 보이면 더 멀리 있다고 본다', () => {
    const near = measureMotion(null, sampleHand(hand(0.5, 0.5, 0.2), null), 0.1);
    const far = measureMotion(null, sampleHand(hand(0.5, 0.5, 0.05), null), 0.1);
    expect(far.distanceCm).toBeGreaterThan(near.distanceCm * 3);
  });

  it('쥐는 세기는 0~100 으로 나온다', () => {
    const sample = sampleHand(hand(0.5, 0.5, 0.1), { x: 0, y: 0, pinching: true, strength: 0.42 });
    expect(sample?.grip).toBe(42);
  });

  it('손이 없거나 너무 작으면 잴 수 없다', () => {
    expect(sampleHand(null, null)).toBeNull();
    expect(sampleHand(hand(0.5, 0.5, 0), null)).toBeNull();
    expect(measureMotion(null, null, 0.1).visible).toBe(false);
  });

  it('앞 프레임이 없으면 속도는 0', () => {
    const now: HandSample = { x: 0.5, y: 0.5, span: 0.1, grip: 0 };
    expect(measureMotion(null, now, 0.1).speedCmS).toBe(0);
  });
});
