import { describe, expect, it } from 'vitest';
import { frameSharpness, pickSharpestFrame, readLight } from './imagestats';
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

  it('경계가 또렷한 사진이 흐릿한 단색보다 선명도가 높고 베스트 컷으로 뽑힌다', () => {
    const blurry = solid(120, 120, 120, 24);
    const sharp = solid(20, 20, 20, 24);
    for (let y = 6; y < 18; y++) {
      for (let x = 6; x < 18; x++) {
        const p = (y * 24 + x) * 4;
        sharp.data[p] = 240;
        sharp.data[p + 1] = 240;
        sharp.data[p + 2] = 240;
      }
    }
    expect(frameSharpness(sharp, 1)).toBeGreaterThan(frameSharpness(blurry, 1));
    expect(pickSharpestFrame([blurry, sharp])).toBe(sharp);
  });
});
