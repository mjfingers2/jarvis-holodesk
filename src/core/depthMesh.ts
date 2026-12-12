/**
 * 오려 낸 물건(Cutout)과 AI 가 잰 픽셀별 깊이(DepthMap)를 합쳐
 * 앞뒤 기울기와 오목·볼록 굴곡이 실제로 살아 있는 3D 덩어리를 만든다.
 * 밖에서 쓰는 것: buildDepthMesh 하나.
 */

import type { Mesh } from './mesh';
import type { Cutout, DepthMap } from './silhouette';

export interface DepthMeshOptions {
  /** 앞뒤 깊이 변화(기울기·굴곡)를 얼마나 세게 줄지 */
  readonly depthAmplitude?: number;
  /** 최소 두께 (가장 얇은 물건도 종잇장이 되지 않게) */
  readonly baseThickness?: number;
  readonly cols?: number;
  readonly rows?: number;
}

export function buildDepthMesh(
  cutout: Cutout,
  depth: DepthMap,
  options: DepthMeshOptions = {},
): Mesh {
  const { box, mask, width } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  const gridCols = options.cols ?? Math.min(84, Math.max(56, Math.round(bw * 0.85)));
  const gridRows = options.rows ?? Math.min(84, Math.max(56, Math.round(bh * 0.85)));
  const aspect = bh / bw;

  if (
    gridCols < 4 ||
    gridRows < 4 ||
    cutout.pixels === 0 ||
    depth.width !== cutout.width ||
    depth.height !== cutout.height
  ) {
    return emptyMesh();
  }

  // 1. 각 격자 칸이 물건 안쪽인지 판정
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

  // 2. 각 꼭짓점의 경계 거리(dist) + 물건에 닿는 꼭짓점 표시(touchesIn)
  const vxCount = gridCols + 1;
  const vyCount = gridRows + 1;
  const totalVerts = vxCount * vyCount;
  const dist = new Float32Array(totalVerts).fill(-1);
  const active = new Uint8Array(totalVerts);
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
      if (touchesIn) active[vi] = 1;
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

  // 거리 스무딩 (경계 dist===0 은 유지)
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

  // 3. 물건 마스크 안쪽 픽셀에서만 실제 깊이(depth)를 읽어 경계 배경 깊이가 섞이지 않게 한다
  const vertDepth = new Float32Array(totalVerts);
  const hasDepth = new Uint8Array(totalVerts);
  const sampleRadX = Math.max(1, Math.ceil(bw / gridCols));
  const sampleRadY = Math.max(1, Math.ceil(bh / gridRows));

  for (let gy = 0; gy < vyCount; gy++) {
    const pyCenter = Math.min(box.y1, Math.max(box.y0, Math.round(box.y0 + (gy / gridRows) * (bh - 1))));
    for (let gx = 0; gx < vxCount; gx++) {
      const vi = gy * vxCount + gx;
      if (active[vi] !== 1) continue;
      const pxCenter = Math.min(box.x1, Math.max(box.x0, Math.round(box.x0 + (gx / gridCols) * (bw - 1))));

      let sum = 0;
      let count = 0;
      for (let dy = -sampleRadY; dy <= sampleRadY; dy++) {
        const py = pyCenter + dy;
        if (py < box.y0 || py > box.y1) continue;
        for (let dx = -sampleRadX; dx <= sampleRadX; dx++) {
          const px = pxCenter + dx;
          if (px < box.x0 || px > box.x1) continue;
          const idx = py * width + px;
          if (mask[idx] !== 1) continue;
          sum += depth.data[idx] ?? 0;
          count++;
        }
      }
      if (count > 0) {
        vertDepth[vi] = sum / count;
        hasDepth[vi] = 1;
      }
    }
  }

  // 깊이 값이 빈 경계 꼭짓점은 이웃 활성 점에서 채운다
  for (let pass = 0; pass < 2; pass++) {
    for (let gy = 0; gy < vyCount; gy++) {
      for (let gx = 0; gx < vxCount; gx++) {
        const vi = gy * vxCount + gx;
        if (active[vi] !== 1 || hasDepth[vi] === 1) continue;
        let sum = 0;
        let count = 0;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx < 0 || nx >= vxCount || ny < 0 || ny >= vyCount) continue;
          const ni = ny * vxCount + nx;
          if (hasDepth[ni] === 1) {
            sum += vertDepth[ni] ?? 0;
            count++;
          }
        }
        if (count > 0) {
          vertDepth[vi] = sum / count;
          hasDepth[vi] = 1;
        }
      }
    }
  }

  // 물건 내부 점들끼리만 부드럽게 스무딩해 지글거림을 없앤다
  for (let pass = 0; pass < 2; pass++) {
    const prev = vertDepth.slice();
    for (let gy = 0; gy < vyCount; gy++) {
      for (let gx = 0; gx < vxCount; gx++) {
        const vi = gy * vxCount + gx;
        if (hasDepth[vi] !== 1) continue;
        let sum = (prev[vi] ?? 0) * 2;
        let weight = 2;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx < 0 || nx >= vxCount || ny < 0 || ny >= vyCount) continue;
          const ni = ny * vxCount + nx;
          if (hasDepth[ni] === 1) {
            sum += prev[ni] ?? 0;
            weight++;
          }
        }
        vertDepth[vi] = sum / weight;
      }
    }
  }

  // 4. 물건 내부 깊이 분포(5% ~ 95% 백분위)로 3D 기울기와 요철 범위를 정한다
  const activeDepths: number[] = [];
  for (let i = 0; i < totalVerts; i++) {
    if (hasDepth[i] === 1) activeDepths.push(vertDepth[i] ?? 0);
  }
  if (activeDepths.length === 0) return emptyMesh();
  activeDepths.sort((a, b) => a - b);
  const zLow = activeDepths[Math.floor(activeDepths.length * 0.04)] ?? 0;
  const zHigh = activeDepths[Math.min(activeDepths.length - 1, Math.floor(activeDepths.length * 0.96))] ?? 1;
  const zSpan = Math.max(0.025, zHigh - zLow);

  const depthAmplitude = options.depthAmplitude ?? 0.62;
  const baseThickness = options.baseThickness ?? 0.14;
  const bevel = Math.max(1.5, Math.min(maxDist, Math.min(gridCols, gridRows) * 0.25));
  const bodyRatio = clamp01((maxDist / Math.max(1, gridCols)) * 2.2);
  const halfThick = Math.max(0.03, (baseThickness * 0.4 + bodyRatio * baseThickness) * 0.5);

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

    const norm = hasDepth[vi] === 1 ? clampRange(((vertDepth[vi] ?? 0) - zLow) / zSpan, 0, 1.15) : 0.5;
    // 실제 AI 깊이(norm): 앞으로 튀어나온 끝은 +z, 뒤로 들어간 끝은 -z
    const centerZ = (norm - 0.5) * depthAmplitude;
    const d = Math.max(0, dist[vi] ?? 0);
    const t = clamp01(d / bevel);
    const dome = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));

    // 앞면과 뒷면이 경계(dome===0)에서 정확히 centerZ 로 만나 구멍 없이 닫힌다
    const z = front ? centerZ + dome * halfThick : centerZ - dome * halfThick;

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
