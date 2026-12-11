import { describe, expect, it } from 'vitest';
import { measureBody, MATERIALS } from './volume';
import { revolve } from './mesh';
import type { Profile } from './silhouette';

/** 반지름 0.5, 높이 1 인 통 → 부피는 π·0.5²·1 ≈ 0.785 (단위 기준) */
const cylinder: Profile = {
  radii: new Float32Array(32).fill(0.5),
  centers: new Float32Array(32),
  aspect: 1,
};

describe('measureBody', () => {
  it('통의 부피를 수학 값과 비슷하게 잰다', () => {
    // 가로 100mm = 10cm 이므로 1단위 = 10cm → 부피 0.785 × 1000 ≈ 785cm³
    const body = measureBody(revolve(cylinder, 96), 100, 1);
    expect(body.volumeCm3).toBeGreaterThan(760);
    expect(body.volumeCm3).toBeLessThan(800);
  });

  it('재질이 무거우면 무게도 그만큼 무겁다', () => {
    const mesh = revolve(cylinder, 48);
    const steel = MATERIALS.find((m) => m.id === 'steel');
    const water = MATERIALS.find((m) => m.id === 'water');
    if (!steel || !water) throw new Error('재질 없음');
    const heavy = measureBody(mesh, 100, steel.density);
    const light = measureBody(mesh, 100, water.density);
    expect(heavy.weightG / light.weightG).toBeCloseTo(steel.density, 1);
  });

  it('큰 값은 L 과 kg 으로 보여 준다', () => {
    expect(measureBody(revolve(cylinder, 48), 300, 7.85).label).toMatch(/L · .*kg/);
  });

  it('빈 덩어리나 말이 안 되는 기준이면 0', () => {
    const empty = { positions: new Float32Array(0), normals: new Float32Array(0), uvs: new Float32Array(0), indices: new Uint32Array(0) };
    expect(measureBody(empty, 100, 1).volumeCm3).toBe(0);
    expect(measureBody(revolve(cylinder, 48), 0, 1).label).toBe('—');
  });
});
