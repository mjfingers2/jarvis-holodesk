import { describe, expect, it } from 'vitest';
import { meshBounds, revolve, stackMeshes } from './mesh';
import type { Profile } from './silhouette';

function cylinder(rows = 8, radius = 0.5, aspect = 2): Profile {
  return { radii: new Float32Array(rows).fill(radius), aspect };
}

describe('revolve', () => {
  it('옆모습을 돌리면 가로 1, 세로 aspect 짜리 통이 된다', () => {
    const mesh = revolve(cylinder(8, 0.5, 2), 32);
    const bounds = meshBounds(mesh);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(1, 1);
    expect(bounds.max[1]).toBeCloseTo(2, 5);
    expect(bounds.min[1]).toBeCloseTo(0, 5);
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.normals.length).toBe(mesh.positions.length);
  });

  it('옆면의 법선은 바깥을 본다', () => {
    const mesh = revolve(cylinder(8, 0.5, 2), 32);
    // 가운데 줄 첫 점: 각도 0 → 바깥은 +x 쪽
    const i = 4 * 32 * 3;
    expect(mesh.normals[i] ?? 0).toBeGreaterThan(0.8);
  });

  it('줄이 모자라거나 면이 너무 적으면 빈 덩어리', () => {
    expect(revolve({ radii: new Float32Array(1), aspect: 1 }).positions.length).toBe(0);
    expect(revolve(cylinder(8), 2).positions.length).toBe(0);
  });
});

describe('stackMeshes', () => {
  it('위 것을 아래 것 위에 올리고 폭을 맞춘다', () => {
    const bottom = revolve(cylinder(8, 0.5, 2), 16);
    const top = revolve(cylinder(8, 0.25, 1), 16);
    const merged = stackMeshes(bottom, top, 0.1);
    const bounds = meshBounds(merged);

    expect(bounds.min[1]).toBeCloseTo(0, 5);
    // 아래 높이 2 + 틈 0.1 + 위 높이(폭을 2배로 키웠으니 1 → 2)
    expect(bounds.max[1]).toBeCloseTo(4.1, 4);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(1, 1);
    expect(merged.indices.length).toBe(bottom.indices.length + top.indices.length);
  });

  it('빈 덩어리를 올려도 터지지 않는다', () => {
    const bottom = revolve(cylinder(8, 0.5, 2), 16);
    const empty = revolve({ radii: new Float32Array(1), aspect: 1 });
    const merged = stackMeshes(bottom, empty);
    expect(merged.positions.length).toBe(bottom.positions.length);
  });
});
