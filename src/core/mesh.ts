/**
 * 오려 낸 물건(Cutout / Profile)을 진짜 3D 덩어리로 만든다.
 * - revolve: 컵·병처럼 둥근 물건을 세로축으로 돌려 만든다 (옆모습이 있으면 타원·사각 단면까지).
 * - inflateCutout: 스마트폰·가위·피규어처럼 비대칭이거나 납작한 물건을 앞모습 실루엣 그대로 앞뒤 볼록한 3D로 만든다.
 * 밖에서 쓰는 것: revolve, inflateCutout, isSymmetricCutout, stackPlan, bakeParts, stackMeshes, meshBounds.
 */

import type { Cutout, Profile } from './silhouette';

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
  /** 2D 카드/대표 사진 (투명 배경) */
  readonly texture?: string;
  /** 3D 메쉬 표면에 입힐 경계 채움 사진 (없으면 texture 를 쓴다) */
  readonly meshTexture?: string;
}

/**
 * 옆모습을 세로축 둘레로 한 바퀴 돌려 3D 를 만든다.
 * 가로 폭은 1, 세로는 profile.aspect 가 된다. 바닥이 y=0.
 *
 * @param side 옆에서 한 번 더 찍은 모습. 주면 앞뒤 두께를 그 모습대로 만든다.
 *             없으면 앞모습과 같은 두께로 본다(동그란 단면).
 * @param squareness 0 이면 둥근 원/타원, 1 에 가까우면 모서리가 살아 있는 사각 기둥(0~1).
 */
export function revolve(
  profile: Profile,
  segments = 48,
  side: Profile | null = null,
  squareness = 0,
): Mesh {
  const rows = profile.radii.length;
  if (rows < 2 || segments < 3) return emptyMesh();

  const height = profile.aspect;
  // 옆모습의 폭은 자기 상자 기준이라, 두 사진의 키가 같다는 점을 써서 앞모습 기준으로 바꾼다.
  const depthScale = side && side.aspect > 0 ? profile.aspect / side.aspect : 1;
  // superellipse 지수: 2 = 타원, 5 = 둥근 모서리 사각형
  const power = 2 + clamp01(squareness) * 3;
  const exp = 2 / power;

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
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      const sx = Math.sign(c) * Math.pow(Math.abs(c), exp);
      const sz = Math.sign(sn) * Math.pow(Math.abs(sn), exp);
      const x = lean + rx * sx;
      positions.push(x, y, rz * sz);
      // 0.01~0.99 안쪽으로 살짝 안겨서 가장자리 경계 번짐을 줄인다.
      uvs.push(clampRange(x + 0.5, 0.01, 0.99), clampRange(at, 0.01, 0.99));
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
 * 오려 낸 실루엣(Cutout) 그대로 앞뒤가 둥글게 부푼 입체 3D 덩어리를 만든다.
 * 비대칭 물건·스마트폰·가위·인형 등도 실루엣과 사진 색이 망가지지 않는다.
 * 가로 폭은 1, 세로는 box 비율(aspect), 바닥이 y=0.
 */
export function inflateCutout(cutout: Cutout, maxDepth = 0.34, cols?: number, rows?: number): Mesh {
  const { box, mask, width } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  const gridCols = cols ?? Math.min(88, Math.max(56, Math.round(bw * 0.85)));
  const gridRows = rows ?? Math.min(88, Math.max(56, Math.round(bh * 0.85)));
  const aspect = bh / bw;
  if (gridCols < 4 || gridRows < 4 || cutout.pixels === 0) return emptyMesh();

  // 각 격자 칸이 물체 안쪽인지 판정 (중심점이 1 이거나 칸 면적 30% 이상이 물체면 안쪽 — 연필도 안 끊김)
  const cellInside = new Uint8Array(gridCols * gridRows);
  let anyInside = false;
  for (let cy = 0; cy < gridRows; cy++) {
    const y0 = box.y0 + Math.floor((cy * bh) / gridRows);
    const y1 = Math.min(box.y1, Math.max(y0, box.y0 + Math.floor(((cy + 1) * bh) / gridRows) - 1));
    const pyMid = Math.min(box.y1, box.y0 + Math.floor(((cy + 0.5) * bh) / gridRows));
    for (let cx = 0; cx < gridCols; cx++) {
      const x0 = box.x0 + Math.floor((cx * bw) / gridCols);
      const x1 = Math.min(box.x1, Math.max(x0, box.x0 + Math.floor(((cx + 1) * bw) / gridCols) - 1));
      const pxMid = Math.min(box.x1, box.x0 + Math.floor(((cx + 0.5) * bw) / gridCols));
      let on = mask[pyMid * width + pxMid] === 1;
      if (!on) {
        let hits = 0;
        let total = 0;
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            total++;
            if (mask[py * width + px] === 1) hits++;
          }
        }
        on = hits > 0 && hits * 3 >= total;
      }
      if (on) {
        cellInside[cy * gridCols + cx] = 1;
        anyInside = true;
      }
    }
  }
  if (!anyInside) return emptyMesh();

  // 꼭짓점 (gridCols+1) * (gridRows+1) 에서 바깥 경계까지의 최단 거리 계산 (BFS)
  const vxCount = gridCols + 1;
  const vyCount = gridRows + 1;
  const totalVerts = vxCount * vyCount;
  const dist = new Float32Array(totalVerts).fill(-1);
  const queue: number[] = [];

  for (let gy = 0; gy < vyCount; gy++) {
    for (let gx = 0; gx < vxCount; gx++) {
      let touchesIn = false;
      let touchesOut = false;
      for (const dy of [-1, 0]) {
        for (const dx of [-1, 0]) {
          const cx = gx + dx;
          const cy = gy + dy;
          if (cx < 0 || cx >= gridCols || cy < 0 || cy >= gridRows) {
            touchesOut = true;
          } else if (cellInside[cy * gridCols + cx] === 1) {
            touchesIn = true;
          } else {
            touchesOut = true;
          }
        }
      }
      const vi = gy * vxCount + gx;
      if (!touchesIn || touchesOut) {
        dist[vi] = 0;
        if (touchesIn) queue.push(vi);
      }
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const vi = queue[head] as number;
    const gx = vi % vxCount;
    const gy = (vi - gx) / vxCount;
    const nextDist = (dist[vi] ?? 0) + 1;
    const neighbors = [
      gx > 0 ? vi - 1 : -1,
      gx < gridCols ? vi + 1 : -1,
      gy > 0 ? vi - vxCount : -1,
      gy < gridRows ? vi + vxCount : -1,
    ];
    for (const ni of neighbors) {
      if (ni < 0 || (dist[ni] ?? -1) >= 0) continue;
      dist[ni] = nextDist;
      queue.push(ni);
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    const prev = dist.slice();
    for (let gy = 1; gy < gridRows; gy++) {
      for (let gx = 1; gx < gridCols; gx++) {
        const vi = gy * vxCount + gx;
        if ((prev[vi] ?? 0) <= 0) continue;
        dist[vi] =
          ((prev[vi] ?? 0) * 4 +
            (prev[vi - 1] ?? 0) +
            (prev[vi + 1] ?? 0) +
            (prev[vi - vxCount] ?? 0) +
            (prev[vi + vxCount] ?? 0)) /
          8;
      }
    }
  }

  let maxDist = 1;
  for (let i = 0; i < totalVerts; i++) {
    const d = dist[i] ?? 0;
    if (d > maxDist) maxDist = d;
  }

  const bevel = Math.max(1.5, Math.min(maxDist, Math.min(gridCols, gridRows) * 0.3));
  // 얇은 물건(연필 등)은 실제 굵기에 맞게 얇고 둥글게, 넓은 물건은 볼록하게 두께를 잡는다
  const bodyRatio = clamp01((maxDist / Math.max(1, gridCols)) * 2.4);
  const halfDepth = Math.min(maxDepth * 0.5, Math.max(0.035, bodyRatio * maxDepth * 0.5));

  // 앞면과 뒷면 점 생성 (경계점 dist === 0 은 z=0 이라 앞·뒤가 딱 맞물림)
  const usedFront = new Int32Array(totalVerts).fill(-1);
  const usedBack = new Int32Array(totalVerts).fill(-1);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const getVertex = (vi: number, front: boolean): number => {
    const table = front ? usedFront : usedBack;
    if (table[vi] !== -1) return table[vi] as number;
    const gx = vi % vxCount;
    const gy = (vi - gx) / vxCount;
    const d = Math.max(0, dist[vi] ?? 0);
    const t = clamp01(d / bevel);
    const dome = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    const extra = 0.16 * clamp01(d / maxDist);
    const z = (front ? 1 : -1) * halfDepth * (dome * 0.85 + extra);

    const x = gx / gridCols - 0.5;
    const y = (1 - gy / gridRows) * aspect;
    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(clampRange(gx / gridCols, 0.005, 0.995), clampRange(gy / gridRows, 0.005, 0.995));
    table[vi] = idx;
    return idx;
  };

  for (let cy = 0; cy < gridRows; cy++) {
    for (let cx = 0; cx < gridCols; cx++) {
      if (cellInside[cy * gridCols + cx] !== 1) continue;
      const v00 = cy * vxCount + cx;
      const v10 = v00 + 1;
      const v01 = v00 + vxCount;
      const v11 = v01 + 1;

      const f00 = getVertex(v00, true);
      const f10 = getVertex(v10, true);
      const f01 = getVertex(v01, true);
      const f11 = getVertex(v11, true);
      indices.push(f00, f01, f10, f10, f01, f11);

      const b00 = getVertex(v00, false);
      const b10 = getVertex(v10, false);
      const b01 = getVertex(v01, false);
      const b11 = getVertex(v11, false);
      indices.push(b00, b10, b01, b10, b11, b01);
    }
  }

  const positionArray = new Float32Array(positions);
  return {
    positions: positionArray,
    normals: computeNormals(positionArray, indices),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/**
 * 물건이 컵·병처럼 좌우가 대칭인 회전체에 어울리는지,
 * 아니면 비대칭·구멍·납작한 물건이라 실루엣 입체(inflateCutout)가 나은지 판단한다.
 */
export function isSymmetricCutout(cutout: Cutout): { symmetric: boolean; squareness: number } {
  const { box, mask, width, profile } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  const rectFill = cutout.pixels / (bw * bh);

  let both = 0;
  let either = 0;
  const step = Math.max(1, Math.floor(Math.min(bw, bh) / 48));
  for (let y = box.y0; y <= box.y1; y += step) {
    for (let x = box.x0; x <= box.x1; x += step) {
      const mx = box.x1 - (x - box.x0);
      const a = mask[y * width + x] === 1;
      const b = mask[y * width + mx] === 1;
      if (a && b) both++;
      if (a || b) either++;
    }
  }
  const symmetry = either > 0 ? both / either : 0;

  // 가운데 치우침이 작고, 좌우 대칭도가 높고, 세로가 어느 정도 있는 꽉 찬 물건만 회전체로 본다.
  let meanLean = 0;
  for (let i = 0; i < profile.centers.length; i++) {
    meanLean += Math.abs(profile.centers[i] ?? 0);
  }
  meanLean /= Math.max(1, profile.centers.length);

  const symmetric = symmetry >= 0.86 && meanLean < 0.05 && rectFill >= 0.52 && profile.aspect >= 0.72;
  const squareness = rectFill > 0.84 ? clamp01((rectFill - 0.8) / 0.18) : 0;
  return { symmetric, squareness };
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

function clampRange(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  uvs.push(clampRange(lean + 0.5, 0.01, 0.99), clampRange(at, 0.01, 0.99));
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
