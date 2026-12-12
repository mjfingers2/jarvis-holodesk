import { describe, expect, it } from 'vitest';
import { createTransform, dragTransform, moveTransform, placeTransform, scaleTransform, stepTransform } from './transform';

describe('홀로그램 자세', () => {
  it('끌면 돌아가고, 끈 속도가 관성으로 남는다', () => {
    const dragged = dragTransform(createTransform(), 0.5, 0.1, 0.1);
    expect(dragged.yaw).toBeCloseTo(0.5, 5);
    expect(dragged.spinYaw).toBeCloseTo(5, 5);
  });

  it('던지면 더 돌다가 멈춘다', () => {
    let t = dragTransform(createTransform(), 0.5, 0, 0.1);
    const afterFling = stepTransform(t, 0.1, false);
    expect(afterFling.yaw).toBeGreaterThan(t.yaw);

    t = afterFling;
    for (let i = 0; i < 60; i++) t = stepTransform(t, 0.05, false);
    expect(t.spinYaw).toBe(0);
  });

  it('위아래로 뒤집히지 않게 막고, 크기도 범위 안에 둔다', () => {
    let t = createTransform();
    for (let i = 0; i < 50; i++) t = dragTransform(t, 0, 0.5, 0.1);
    expect(Math.abs(t.pitch)).toBeLessThanOrEqual(1.25);

    let big = createTransform();
    for (let i = 0; i < 20; i++) big = scaleTransform(big, 2);
    expect(big.scale).toBeLessThanOrEqual(6);
    let small = createTransform();
    for (let i = 0; i < 20; i++) small = scaleTransform(small, 0.5);
    expect(small.scale).toBeGreaterThanOrEqual(0.25);
  });

  it('가만히 두면 저절로 천천히 돈다', () => {
    const idle = stepTransform(createTransform(), 1, true);
    expect(idle.yaw).toBeGreaterThan(0);
    expect(stepTransform(createTransform(), 1, false).yaw).toBe(0);
  });

  it('이상한 값은 무시한다', () => {
    const t = createTransform();
    expect(scaleTransform(t, 0)).toBe(t);
    expect(scaleTransform(t, Number.NaN)).toBe(t);
    expect(stepTransform(t, 0, true)).toBe(t);
  });

  it('방 공간 안 좌표(x, y, z)를 옮기고 범위 안에 가둔다', () => {
    let t = moveTransform(createTransform(), 0.5, -0.3, 0.4);
    expect(t.x).toBeCloseTo(0.5, 5);
    expect(t.y).toBeCloseTo(-0.3, 5);
    expect(t.z).toBeCloseTo(0.4, 5);

    t = placeTransform(t, 10, -10, 10);
    expect(t.x).toBeLessThanOrEqual(1.6);
    expect(t.y).toBeGreaterThanOrEqual(-0.9);
    expect(t.z).toBeLessThanOrEqual(1.5);
  });
});
