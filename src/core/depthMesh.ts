/**
 * 오려 낸 물건(Cutout)과 AI 가 잰 깊이(DepthMap)를 합쳐
 * 글씨·무늬 노이즈로 표면이 구겨지는 현상 없이 매끈하고 입체감 있는 3D 덩어리를 만든다.
 * 밖에서 쓰는 것: buildDepthMesh, estimateDepthTilt 두 개.
 */

import { computeEuclideanDistance2D, type Mesh } from './mesh';
import type { Cutout, DepthMap } from './silhouette';

export interface DepthMeshOptions {
  /** 앞뒤 깊이 변화(기울기·완만한 굴곡)를 얼마나 줄지 */
  readonly depthAmplitude?: number;
  /** 최소 두께 (가장 얇은 물건도 종잇장이 되지 않게) */
  readonly baseThickness?: number;
  readonly cols?: number;
  readonly rows?: number;
}

/**
 * 물건 내부 깊이 값들에 최소제곱 평면을 맞춰 전체적인 앞뒤 3D 기울기(tiltX, tiltY)만 깨끗하게 뽑는다.
 * 직육면체(buildBoxMesh)에 적용하면 글씨 때문에 면이 구겨지지 않고 평평한 직육면체 기울기만 살아난다.
 */
export function estimateDepthTilt(
  cutout: Cutout,
  depth: DepthMap | null,
  maxTilt = 0.55,
): { readonly tiltX: number; readonly tiltY: number } {
  if (!depth || depth.width !== cutout.width || depth.height !== cutout.height || cutout.pixels < 12) {
    return { tiltX: 0, tiltY: 0 };
  }
  const { box, mask, width } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  const aspect = bh / bw;
  const step = Math.max(1, Math.floor(Math.min(bw, bh) / 36));
  const skipRim = Math.min(bw, bh) >= 14;

  let n = 0;
  let sumX = 0;
  let sumY = 0;
  let sumD = 0;
  const xs: number[] = [];
  const ys: number[] = [];
  const ds: number[] = [];

  for (let ly = 0; ly < bh; ly += step) {
    const gy = box.y0 + ly;
    for (let lx = 0; lx < bw; lx += step) {
      const gx = box.x0 + lx;
      const idx = gy * width + gx;
      if (mask[idx] !== 1) continue;
      // 충분히 넓은 물건은 가장자리 2px 의 배경 깊이 번짐을 제외한다
      if (
        skipRim &&
        lx > 2 &&
        lx < bw - 3 &&
        ly > 2 &&
        ly < bh - 3 &&
        (mask[idx - 2] !== 1 || mask[idx + 2] !== 1 || mask[idx - width * 2] !== 1 || mask[idx + width * 2] !== 1)
      ) {
        continue;
      }
      const x = lx / bw - 0.5;
      const y = (1 - ly / bh) * aspect;
      const d = depth.data[idx] ?? 0;
      xs.push(x);
      ys.push(y);
      ds.push(d);
      sumX += x;
      sumY += y;
      sumD += d;
      n++;
    }
  }

  if (n < 8) return { tiltX: 0, tiltY: 0 };
  const meanX = sumX / n;
  const meanY = sumY / n;
  const meanD = sumD / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxd = 0;
  let syd = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    const dd = ds[i]! - meanD;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxd += dx * dd;
    syd += dy * dd;
  }

  const sorted = ds.slice().sort((a, b) => a - b);
  const rawSpan = (sorted[Math.floor(n * 0.95)] ?? 0) - (sorted[Math.floor(n * 0.05)] ?? 0);
  if (rawSpan < 0.12) return { tiltX: 0, tiltY: 0 };

  const scale = 0.58 / Math.max(0.38, rawSpan);
  const det = sxx * syy - sxy * sxy;
  let ax = 0;
  let ay = 0;
  if (Math.abs(det) >= 1e-6) {
    ax = ((syy * sxd - sxy * syd) / det) * scale;
    ay = ((sxx * syd - sxy * sxd) / det) * scale;
  } else if (sxx > syy && sxx > 1e-6) {
    ax = (sxd / sxx) * scale;
  } else if (syy > 1e-6) {
    ay = (syd / syy) * scale;
  }

  return {
    tiltX: clampRange(ax, -maxTilt, maxTilt),
    tiltY: clampRange(ay, -maxTilt, maxTilt),
  };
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

  // 2. 유클리드 경계 거리(dist) + 활성 꼭짓점(active)
  const vxCount = gridCols + 1;
  const vyCount = gridRows + 1;
  const totalVerts = vxCount * vyCount;
  const active = new Uint8Array(totalVerts);
  const insideVert = new Uint8Array(totalVerts);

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
      if (touchesIn && !touchesOut) insideVert[vi] = 1;
    }
  }

  const stepX = 1 / gridCols;
  const stepY = aspect / gridRows;
  const dist = computeEuclideanDistance2D(insideVert, vxCount, vyCount, stepX, stepY);

  let maxDist = 1e-4;
  for (let i = 0; i < totalVerts; i++) {
    const d = dist[i] ?? 0;
    if (d > maxDist) maxDist = d;
  }

  // 3. 물건 내부 픽셀에서만 실제 깊이(depth)를 읽는다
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
  for (let pass = 0; pass < 3; pass++) {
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

  // 글씨·무늬 인쇄 자국이 표면을 구기지 못하도록 12회 강하게 저역통과 평탄화(스무딩)한다!
  for (let pass = 0; pass < 12; pass++) {
    const prev = vertDepth.slice();
    for (let gy = 0; gy < vyCount; gy++) {
      for (let gx = 0; gx < vxCount; gx++) {
        const vi = gy * vxCount + gx;
        if (hasDepth[vi] !== 1) continue;
        let sum = (prev[vi] ?? 0) * 2;
        let weight = 2;
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as const) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx < 0 || nx >= vxCount || ny < 0 || ny >= vyCount) continue;
          const ni = ny * vxCount + nx;
          if (hasDepth[ni] === 1) {
            const w = dx !== 0 && dy !== 0 ? 0.7 : 1;
            sum += (prev[ni] ?? 0) * w;
            weight += w;
          }
        }
        vertDepth[vi] = sum / weight;
      }
    }
  }

  // 4. 중심면은 최소제곱 선형 평면(tiltX*x + tiltY*y)으로 곧게 잡아 일자 물건이 바나나처럼 휘는 걸 막고,
  //    로컬 깊이 차이는 ±0.03 이내의 완만한 입체 굴곡으로만 더한다!
  const activeDepths: number[] = [];
  for (let i = 0; i < totalVerts; i++) {
    if (hasDepth[i] === 1) activeDepths.push(vertDepth[i] ?? 0);
  }
  if (activeDepths.length === 0) return emptyMesh();
  activeDepths.sort((a, b) => a - b);
  const zLow = activeDepths[Math.floor(activeDepths.length * 0.05)] ?? 0;
  const zHigh = activeDepths[Math.min(activeDepths.length - 1, Math.floor(activeDepths.length * 0.95))] ?? 1;
  const zMid = (zLow + zHigh) * 0.5;
  const rawSpan = Math.max(0, zHigh - zLow);
  const effectiveSpan = Math.max(0.38, rawSpan);

  const depthAmplitude = options.depthAmplitude ?? 0.58;
  const tilt = estimateDepthTilt(cutout, depth, depthAmplitude);
  const midY = aspect * 0.5;
  const baseThickness = options.baseThickness ?? 0.28;
  const halfThick = Math.min(baseThickness * 0.5, Math.max(0.035, maxDist * 0.88));
  const bevel = Math.max(stepX * 1.5, Math.min(maxDist, halfThick * 1.15));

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

    const x = gx / gridCols - 0.5;
    const y = (1 - gy / gridRows) * aspect;

    // 선형 평면(직선을 100% 직선으로 보존!) + 미세 표면 요철만 반영
    const planeZ = clampRange(tilt.tiltX * x + tilt.tiltY * (y - midY), -depthAmplitude * 0.6, depthAmplitude * 0.6);
    const localNorm = hasDepth[vi] === 1 ? ((vertDepth[vi] ?? zMid) - zMid) / effectiveSpan : 0;
    const subtleRelief = clampRange(localNorm * 0.06, -0.025, 0.025);
    const centerZ = planeZ + subtleRelief;

    const d = Math.max(0, dist[vi] ?? 0);
    const t = clamp01(d / bevel);
    const dome = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));

    const z = front ? centerZ + dome * halfThick : centerZ - dome * halfThick;

    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(clampRange(gx / gridCols, 0.008, 0.992), clampRange(gy / gridRows, 0.008, 0.992));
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
