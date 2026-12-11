import { describe, expect, it } from 'vitest';
import { extractObject, type Frame } from './silhouette';

const W = 40;
const H = 60;

function solid(r: number, g: number, b: number): Frame {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}

function paintBox(frame: Frame, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = (y * W + x) * 4;
      frame.data[p] = rgb[0];
      frame.data[p + 1] = rgb[1];
      frame.data[p + 2] = rgb[2];
    }
  }
}

describe('extractObject', () => {
  it('배경과 달라진 네모를 찾아서 옆모습을 만든다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 10, 20, 29, 49, [10, 200, 220]); // 가로 20, 세로 30

    const cut = extractObject(frame, background, { rows: 6 });
    expect(cut).not.toBeNull();
    if (!cut) return;
    expect(cut.box).toEqual({ x0: 10, y0: 20, x1: 29, y1: 49 });
    expect(cut.profile.aspect).toBeCloseTo(30 / 20, 5);
    for (const radius of cut.profile.radii) expect(radius).toBeCloseTo(0.5, 5);
    for (const center of cut.profile.centers) expect(center).toBeCloseTo(0, 5);
  });

  it('손(살색)은 빼고 물건만 남긴다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 4, 10, 14, 50, [205, 140, 120]); // 손
    paintBox(frame, 20, 20, 35, 45, [10, 200, 220]); // 물건

    const cut = extractObject(frame, background, { rows: 4 });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 20, y0: 20, x1: 35, y1: 45 });
  });

  it('물건 안쪽의 구멍(반사로 안 잡힌 점)을 메운다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 10, 20, 29, 49, [10, 200, 220]);
    paintBox(frame, 18, 30, 21, 33, [20, 20, 20]); // 한가운데가 배경색과 같아진 부분

    const cut = extractObject(frame, background, { rows: 4 });
    expect(cut).not.toBeNull();
    expect(cut?.mask[31 * W + 19]).toBe(1);
  });

  it('기울어진 물건은 줄마다 가운데가 다르게 나온다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    for (let y = 20; y <= 49; y++) {
      const shift = Math.round((y - 20) / 3);
      paintBox(frame, 8 + shift, y, 17 + shift, y, [10, 200, 220]);
    }
    const cut = extractObject(frame, background, { rows: 4 });
    const centers = cut?.profile.centers;
    expect(centers).toBeDefined();
    if (!centers) return;
    expect(centers[3] ?? 0).toBeGreaterThan(centers[0] ?? 0);
  });

  it('달라진 게 없거나 사진 크기가 다르면 null', () => {
    const background = solid(20, 20, 20);
    expect(extractObject(solid(20, 20, 20), background)).toBeNull();
    const other: Frame = { data: new Uint8ClampedArray(4), width: 1, height: 1 };
    expect(extractObject(other, background)).toBeNull();
  });
});
