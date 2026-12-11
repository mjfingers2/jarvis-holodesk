/**
 * 옆모습(Profile)을 빙 돌려서 진짜 3D 덩어리로 만든다.
 * 밖에서 쓰는 것: revolve, stackMeshes, meshBounds 세 개.
 */

import type { Profile } from './silhouette';

export interface Mesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

export interface Bounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/**
 * 옆모습을 세로축 둘레로 한 바퀴 돌려 3D 를 만든다.
 * 가로 폭은 1, 세로는 profile.aspect 가 된다. 바닥이 y=0.
 */
export function revolve(profile: Profile, segments = 48): Mesh {
  const rows = profile.radii.length;
  if (rows < 2 || segments < 3) return emptyMesh();

  const height = profile.aspect;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const radius = profile.radii[r] ?? 0;
    const y = height * (1 - r / (rows - 1));
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      positions.push(radius * Math.cos(angle), y, radius * Math.sin(angle));
    }
  }

  const at = (r: number, s: number): number => r * segments + (s % segments);

  for (let r = 0; r < rows - 1; r++) {
    const top = profile.radii[r] ?? 0;
    const bottom = profile.radii[r + 1] ?? 0;
    if (top <= 0 && bottom <= 0) continue;
    for (let s = 0; s < segments; s++) {
      indices.push(at(r, s), at(r, s + 1), at(r + 1, s));
      indices.push(at(r, s + 1), at(r + 1, s + 1), at(r + 1, s));
    }
  }

  addCap(positions, indices, profile.radii[0] ?? 0, height, 0, segments, true);
  addCap(positions, indices, profile.radii[rows - 1] ?? 0, 0, rows - 1, segments, false);

  const positionArray = new Float32Array(positions);
  return {
    positions: positionArray,
    normals: computeNormals(positionArray, indices),
    indices: new Uint32Array(indices),
  };
}

/** 아래 것 위에 위 것을 올려 하나로 만든다. 기본으로 폭을 아래 것에 맞춰 키운다. */
export function stackMeshes(bottom: Mesh, top: Mesh, gap = 0.02, matchWidth = true): Mesh {
  const bottomBounds = meshBounds(bottom);
  const topBounds = meshBounds(top);

  const bottomWidth = Math.max(
    bottomBounds.max[0] - bottomBounds.min[0],
    bottomBounds.max[2] - bottomBounds.min[2],
  );
  const topWidth = Math.max(topBounds.max[0] - topBounds.min[0], topBounds.max[2] - topBounds.min[2]);
  const scale = matchWidth && topWidth > 1e-6 ? bottomWidth / topWidth : 1;
  const lift = bottomBounds.max[1] + gap - topBounds.min[1] * scale;

  const positions = new Float32Array(bottom.positions.length + top.positions.length);
  positions.set(bottom.positions, 0);
  for (let i = 0; i < top.positions.length; i += 3) {
    const o = bottom.positions.length + i;
    positions[o] = (top.positions[i] ?? 0) * scale;
    positions[o + 1] = (top.positions[i + 1] ?? 0) * scale + lift;
    positions[o + 2] = (top.positions[i + 2] ?? 0) * scale;
  }

  const offset = bottom.positions.length / 3;
  const indices = new Uint32Array(bottom.indices.length + top.indices.length);
  indices.set(bottom.indices, 0);
  for (let i = 0; i < top.indices.length; i++) {
    indices[bottom.indices.length + i] = (top.indices[i] ?? 0) + offset;
  }

  return { positions, normals: computeNormals(positions, indices), indices };
}

/** 덩어리가 차지하는 상자. 점이 없으면 전부 0. */
export function meshBounds(mesh: Mesh): Bounds {
  if (mesh.positions.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i] ?? 0;
    const y = mesh.positions[i + 1] ?? 0;
    const z = mesh.positions[i + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function emptyMesh(): Mesh {
  return { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) };
}

function addCap(
  positions: number[],
  indices: number[],
  radius: number,
  y: number,
  row: number,
  segments: number,
  facingUp: boolean,
): void {
  if (radius <= 0) return;
  const center = positions.length / 3;
  positions.push(0, y, 0);
  for (let s = 0; s < segments; s++) {
    const a = row * segments + s;
    const b = row * segments + ((s + 1) % segments);
    if (facingUp) indices.push(center, b, a);
    else indices.push(center, a, b);
  }
}

function computeNormals(positions: Float32Array, indices: ArrayLike<number>): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = (indices[i] ?? 0) * 3;
    const ib = (indices[i + 1] ?? 0) * 3;
    const ic = (indices[i + 2] ?? 0) * 3;
    const ax = positions[ia] ?? 0;
    const ay = positions[ia + 1] ?? 0;
    const az = positions[ia + 2] ?? 0;
    const e1x = (positions[ib] ?? 0) - ax;
    const e1y = (positions[ib + 1] ?? 0) - ay;
    const e1z = (positions[ib + 2] ?? 0) - az;
    const e2x = (positions[ic] ?? 0) - ax;
    const e2y = (positions[ic + 1] ?? 0) - ay;
    const e2z = (positions[ic + 2] ?? 0) - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const base of [ia, ib, ic]) {
      normals[base] = (normals[base] ?? 0) + nx;
      normals[base + 1] = (normals[base + 1] ?? 0) + ny;
      normals[base + 2] = (normals[base + 2] ?? 0) + nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i] ?? 0;
    const y = normals[i + 1] ?? 0;
    const z = normals[i + 2] ?? 0;
    const len = Math.hypot(x, y, z) || 1;
    normals[i] = x / len;
    normals[i + 1] = y / len;
    normals[i + 2] = z / len;
  }
  return normals;
}
