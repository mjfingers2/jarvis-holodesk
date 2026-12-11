import { describe, expect, it } from 'vitest';
import { readLight } from './imagestats';
import type { Frame } from './silhouette';

function solid(r: number, g: number, b: number, size = 20): Frame {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { data, width: size, height: size };
}

describe('readLight', () => {
  it('밝은 화면은 밝기가 높다', () => {
    expect(readLight(solid(255, 255, 255)).brightness).toBe(100);
    expect(readLight(solid(0, 0, 0)).brightness).toBe(0);
  });

  it('파란 빛은 색온도가 높고 주황 빛은 낮다', () => {
    expect(readLight(solid(60, 90, 220)).kelvin).toBeGreaterThan(readLight(solid(220, 120, 60)).kelvin);
  });

  it('빈 사진은 잴 수 없다', () => {
    expect(readLight({ data: new Uint8ClampedArray(0), width: 0, height: 0 }).label).toBe('—');
  });
});
