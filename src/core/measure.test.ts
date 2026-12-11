import { describe, expect, it } from 'vitest';
import { measure } from './measure';

const box = { min: [-0.5, 0, -0.5] as const, max: [0.5, 2, 0.5] as const };

describe('measure', () => {
  it('기준 가로 길이를 주면 나머지를 비율로 잰다', () => {
    const size = measure(box, 100);
    expect(size.widthMm).toBe(100);
    expect(size.heightMm).toBe(200);
    expect(size.depthMm).toBe(100);
    expect(size.label).toBe('100 × 200 × 100 mm');
  });

  it('기준을 안 주면 컵라면 기준 95mm 를 쓴다', () => {
    expect(measure(box).widthMm).toBe(95);
  });

  it('납작하거나 기준이 0 이면 잴 수 없다고 한다', () => {
    const flat = { min: [0, 0, 0] as const, max: [0, 0, 0] as const };
    expect(measure(flat).label).toBe('잴 수 없음');
    expect(measure(box, 0).label).toBe('잴 수 없음');
  });
});
