/**
 * 옆모습(Profile)을 빙 돌려서 진짜 3D 덩어리로 만든다.
 * 사진을 입힐 수 있게 uv(그림 좌표)도 같이 만든다.
 * 밖에서 쓰는 것: revolve, stackPlan, bakeParts, stackMeshes, meshBounds 다섯 개.
 */

import type { Profile } from './silhouette';

export interface Mesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** 점마다 "오려 낸 사진의 어디를 보여 줄지" (0~1 두 개씩) */
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

export interface Bounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** 합친 덩어리를 이루는 부품 하나. 분해도를 보여 줄 때 하나씩 떼어 놓는다. */
export interface Part {
  readonly name: string;
  readonly mesh: Mesh;
  /** 위로 올린 높이 */
  readonly offsetY: number;
  /** 폭을 맞추려고 키운 배수 */
  readonly scale: number;
  /** 입힐 사진 (없으면 단색) */
  readonly texture?: string;
}

/**
 * 옆모습을 세로축 둘레로 한 바퀴 돌려 3D 를 만든다.
 * 가로 폭은 1, 세로는 profile.aspect 가 된다. 바닥이 y=0.
 *
 * @param side 옆에서 한 번 더 찍은 모습. 주면 앞뒤 두께를 그 모습대로 만든다(타원 단면).
 *             없으면 앞모습과 같은 두께로 본다(동그란 단면).
 */
export function revolve(profile: Profile, segments = 48, side: Profile | null = null): Mesh {
  const rows = profile.radii.length;
  if (rows < 2 || segments < 3) return emptyMesh();

  const height = profile.aspect;
  // 옆모습의 폭은 자기 상자 기준이라, 두 사진의 키가 같다는 점을 써서 앞모습 기준으로 바꾼다.
  const depthScale = side && side.aspect > 0 ? profile.aspect / side.aspect : 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const at = r / (rows - 1);
    const rx = profile.radii[r] ?? 0;
    const rz = side ? sampleRadius(side, at) * depthScale : rx;
    const lean = profile.centers[r] ?? 0;
    const y = height * (1 - at);
    for (let s = 0; s < segments; s++) {
      const angle = (s / segments) * Math.PI * 2;
      const x = lean + rx * Math.cos(angle);
      positions.push(x, y, rz * Math.sin(angle));
      // 사진을 앞뒤로 똑같이 감는다. 그래서 뒤로 돌려도 그 자리 색이 이어진다.
      uvs.push(clamp01(x + 0.5), at);
    }
  }

  const index = (r: number, s: number): number => r * segments + (s % segments);

  for (let r = 0; r < rows - 1; r++) {
    const top = profile.radii[r] ?? 0;
    const bottom = profile.radii[r + 1] ?? 0;
    if (top <= 0 && bottom <= 0) continue;
    for (let s = 0; s < segments; s++) {
      indices.push(index(r, s), index(r, s + 1), index(r + 1, s));
      indices.push(index(r, s + 1), index(r + 1, s + 1), index(r + 1, s));
    }
  }

  addCap(positions, uvs, indices, profile, 0, rows, height, segments, true);
  addCap(positions, uvs, indices, profile, rows - 1, rows, height, segments, false);

  const positionArray = new Float32Array(positions);
  return {
    positions: positionArray,
    normals: computeNormals(positionArray, indices),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/**
 * 아래 것 위에 위 것을 올리는 "설계도" 를 만든다. 아직 합치지는 않는다.
 * 부품을 따로 쥐고 있어야 분해도(펼쳐 보기)를 그릴 수 있다.
 */
export function stackPlan(bottom: Mesh, top: Mesh, gap = 0.02, matchWidth = true): readonly Part[] {
  const bottomBounds = meshBounds(bottom);
  const topBounds = meshBounds(top);

  const bottomWidth = Math.max(
    bottomBounds.max[0] - bottomBounds.min[0],
    bottomBounds.max[2] - bottomBounds.min[2],
  );
  const topWidth = Math.max(topBounds.max[0] - topBounds.min[0], topBounds.max[2] - topBounds.min[2]);
  const scale = matchWidth && topWidth > 1e-6 ? bottomWidth / topWidth : 1;
  const lift = bottomBounds.max[1] + gap - topBounds.min[1] * scale;

  return [
    { name: '아래', mesh: bottom, offsetY: 0, scale: 1 },
    { name: '위', mesh: top, offsetY: lift, scale },
  ];
}

/** 설계도대로 부품들을 하나의 덩어리로 구워 낸다. */
export function bakeParts(parts: readonly Part[]): Mesh {
  let pointCount = 0;
  let uvCount = 0;
  let indexCount = 0;
  for (const part of parts) {
    pointCount += part.mesh.positions.length;
    uvCount += part.mesh.uvs.length;
    indexCount += part.mesh.indices.length;
  }

  const positions = new Float32Array(pointCount);
  const uvs = new Float32Array(uvCount);
  const indices = new Uint32Array(indexCount);
  let pointAt = 0;
  let uvAt = 0;
  let indexAt = 0;
  for (const part of parts) {
    const base = pointAt / 3;
    for (let i = 0; i < part.mesh.positions.length; i += 3) {
      positions[pointAt + i] = (part.mesh.positions[i] ?? 0) * part.scale;
      positions[pointAt + i + 1] = (part.mesh.positions[i + 1] ?? 0) * part.scale + part.offsetY;
      positions[pointAt + i + 2] = (part.mesh.positions[i + 2] ?? 0) * part.scale;
    }
    uvs.set(part.mesh.uvs, uvAt);
    for (let i = 0; i < part.mesh.indices.length; i++) {
      indices[indexAt + i] = (part.mesh.indices[i] ?? 0) + base;
    }
    pointAt += part.mesh.positions.length;
    uvAt += part.mesh.uvs.length;
    indexAt += part.mesh.indices.length;
  }

  return { positions, normals: computeNormals(positions, indices), uvs, indices };
}

/** 아래 것 위에 위 것을 올려 하나로 만든다. 기본으로 폭을 아래 것에 맞춰 키운다. */
export function stackMeshes(bottom: Mesh, top: Mesh, gap = 0.02, matchWidth = true): Mesh {
  return bakeParts(stackPlan(bottom, top, gap, matchWidth));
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
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 옆모습에서 "위에서 몇 퍼센트 지점" 의 반지름을 꺼낸다 (줄 수가 달라도 맞게). */
function sampleRadius(profile: Profile, at: number): number {
  const rows = profile.radii.length;
  if (rows === 0) return 0;
  const spot = clamp01(at) * (rows - 1);
  const low = Math.floor(spot);
  const high = Math.min(rows - 1, low + 1);
  const mix = spot - low;
  return (profile.radii[low] ?? 0) * (1 - mix) + (profile.radii[high] ?? 0) * mix;
}

function addCap(
  positions: number[],
  uvs: number[],
  indices: number[],
  profile: Profile,
  row: number,
  rows: number,
  height: number,
  segments: number,
  facingUp: boolean,
): void {
  const radius = profile.radii[row] ?? 0;
  if (radius <= 0) return;
  const at = row / (rows - 1);
  const lean = profile.centers[row] ?? 0;
  const center = positions.length / 3;
  positions.push(lean, height * (1 - at), 0);
  uvs.push(clamp01(lean + 0.5), at);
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
