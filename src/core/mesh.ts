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
 * 오려 낸 실루엣(Cutout) 그대로 정확한 유클리드 거리 기반 입체 3D 덩어리를 만든다.
 * 비대칭 물건·가위·인형 등도 납작한 종잇장이나 구겨진 모양 없이 매끈한 볼륨으로 나온다.
 * 가로 폭은 1, 세로는 box 비율(aspect), 바닥이 y=0.
 */
export function inflateCutout(cutout: Cutout, maxDepth = 0.36, cols?: number, rows?: number): Mesh {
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

  // 꼭짓점 (gridCols+1) * (gridRows+1) 에서 바깥 경계까지의 정확한 2D 유클리드 거리 계산 (단위: 3D 폭 1 기준)
  const vxCount = gridCols + 1;
  const vyCount = gridRows + 1;
  const totalVerts = vxCount * vyCount;
  const isInsideVert = new Uint8Array(totalVerts);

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
      if (touchesIn && !touchesOut) {
        isInsideVert[gy * vxCount + gx] = 1;
      }
    }
  }

  const stepX = 1 / gridCols;
  const stepY = aspect / gridRows;
  const dist = computeEuclideanDistance2D(isInsideVert, vxCount, vyCount, stepX, stepY);

  // 거리장을 가볍게 스무딩해 격자 계단 자국을 없앤다 (경계 0 은 고정)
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

  let maxDist = 1e-4;
  for (let i = 0; i < totalVerts; i++) {
    const d = dist[i] ?? 0;
    if (d > maxDist) maxDist = d;
  }

  // 실제 반폭(maxDist)에 비례한 자연스러운 3D 반두께 (연필처럼 얇은 건 원기둥 반지름과 1:1, 넓은 건 maxDepth/2 안쪽)
  const halfDepth = Math.min(maxDepth * 0.5, Math.max(0.03, maxDist * 0.92));
  const bevel = Math.max(stepX * 1.5, Math.min(maxDist, halfDepth * 1.15));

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
    const extra = 0.14 * clamp01(d / maxDist);
    const z = (front ? 1 : -1) * halfDepth * (dome * 0.86 + extra);

    const x = gx / gridCols - 0.5;
    const y = (1 - gy / gridRows) * aspect;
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

export interface OrientedBox {
  /** box 내부 로컬 픽셀 중심 (0..bw-1, 0..bh-1) */
  readonly cx: number;
  readonly cy: number;
  /** 회전된 직사각형의 반폭·반높이 (픽셀) */
  readonly halfW: number;
  readonly halfH: number;
  /** 회전 각도 (라디안, -pi/4 .. pi/4) */
  readonly angle: number;
  /** 직사각형 면적 대비 물건 픽셀 채움률 (0..1) */
  readonly fill: number;
  /** 직육면체(지우개·상자·스마트폰 등)로 볼 수 있는지 */
  readonly isBox: boolean;
  /** 곧은 일자 막대/기둥(연필·볼펜·젓가락·마커 등)으로 볼 수 있는지 */
  readonly isRod: boolean;
}

/**
 * 물건 마스크를 감싸는 최소 면적 회전 직사각형(OBB)을 찾고,
 * 지우개·상자·스마트폰처럼 반듯한 직육면체 물건인지 판정한다.
 * 똑바로 들든 비스듬히 기울여 들든 각도에 상관없이 정확히 잡아낸다.
 */
export function detectOrientedBox(cutout: Cutout): OrientedBox {
  const { box, mask, width } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);

  if (cutout.pixels < 16 || bw < 4 || bh < 4) {
    return {
      cx: bw / 2,
      cy: bh / 2,
      halfW: bw / 2,
      halfH: bh / 2,
      angle: 0,
      fill: 0,
      isBox: false,
      isRod: false,
    };
  }

  // 경계 픽셀만 모아도 외접 직사각형 범위는 전체 픽셀과 100% 동일하며 훨씬 빠르다
  const bxPts: number[] = [];
  const byPts: number[] = [];
  for (let ly = 0; ly < bh; ly++) {
    const gy = box.y0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const gx = box.x0 + lx;
      const idx = gy * width + gx;
      if (mask[idx] !== 1) continue;
      const isEdge =
        lx === 0 ||
        lx === bw - 1 ||
        ly === 0 ||
        ly === bh - 1 ||
        mask[idx - 1] !== 1 ||
        mask[idx + 1] !== 1 ||
        mask[idx - width] !== 1 ||
        mask[idx + width] !== 1;
      if (isEdge) {
        bxPts.push(lx);
        byPts.push(ly);
      }
    }
  }

  let bestArea = Infinity;
  let bestAngle = 0;
  let bestUMin = 0;
  let bestUMax = bw - 1;
  let bestVMin = 0;
  let bestVMax = bh - 1;

  for (let deg = -45; deg < 45; deg += 1) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    let uMin = Infinity;
    let uMax = -Infinity;
    let vMin = Infinity;
    let vMax = -Infinity;
    for (let i = 0; i < bxPts.length; i++) {
      const px = bxPts[i]!;
      const py = byPts[i]!;
      const u = px * c + py * s;
      const v = -px * s + py * c;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    const area = (uMax - uMin + 1) * (vMax - vMin + 1);
    if (area < bestArea) {
      bestArea = area;
      bestAngle = rad;
      bestUMin = uMin;
      bestUMax = uMax;
      bestVMin = vMin;
      bestVMax = vMax;
    }
  }

  const obbW = Math.max(1, bestUMax - bestUMin + 1);
  const obbH = Math.max(1, bestVMax - bestVMin + 1);
  const uMid = (bestUMin + bestUMax) / 2;
  const vMid = (bestVMin + bestVMax) / 2;
  const c = Math.cos(bestAngle);
  const s = Math.sin(bestAngle);
  const cx = uMid * c - vMid * s;
  const cy = uMid * s + vMid * c;
  const fill = clamp01(cutout.pixels / (obbW * obbH));

  // 동그란 원/타원(fill ≈ 0.785)과 네모 직사각형을 구분하기 위해 4개 모퉁이 영역 채움률을 확인한다
  const cornerHits = [0, 0, 0, 0];
  const cornerTotals = [0, 0, 0, 0];
  const step = Math.max(1, Math.floor(Math.min(bw, bh) / 40));
  const halfW = (obbW - 1) / 2;
  const halfH = (obbH - 1) / 2;

  for (let ly = 0; ly < bh; ly += step) {
    for (let lx = 0; lx < bw; lx += step) {
      const dx = lx - cx;
      const dy = ly - cy;
      const u = dx * c + dy * s;
      const v = -dx * s + dy * c;
      if (Math.abs(u) > halfW || Math.abs(v) > halfH) continue;
      if (Math.abs(u) < halfW * 0.55 || Math.abs(v) < halfH * 0.55) continue;
      const q = (u >= 0 ? 1 : 0) + (v >= 0 ? 2 : 0);
      cornerTotals[q] = (cornerTotals[q] ?? 0) + 1;
      if (mask[(box.y0 + ly) * width + (box.x0 + lx)] === 1) {
        cornerHits[q] = (cornerHits[q] ?? 0) + 1;
      }
    }
  }

  const cornerRates = cornerTotals
    .map((tot, idx) => (tot > 0 ? (cornerHits[idx] ?? 0) / tot : 0))
    .sort((a, b) => b - a);
  // 손가락이 아래쪽 모퉁이 1~2개를 가렸어도 나머지 두 모퉁이가 각지게 차 있으면 직육면체다!
  const topTwoCorners = ((cornerRates[0] ?? 0) + (cornerRates[1] ?? 0)) / 2;
  const thirdCorner = cornerRates[2] ?? 0;
  const elongation = Math.max(obbW, obbH) / Math.max(1, Math.min(obbW, obbH));

  // 길쭉한 물건(연필·펜·자 등)이 원래 곧은 일자 물건인지, 아니면 바나나처럼 실제로 휜 물건인지 판정한다
  const SLICES = 8;
  const sliceSum = new Float64Array(SLICES);
  const sliceCount = new Int32Array(SLICES);
  const uIsLong = obbW >= obbH;
  const longHalf = Math.max(0.5, uIsLong ? halfW : halfH);

  for (let ly = 0; ly < bh; ly += step) {
    for (let lx = 0; lx < bw; lx += step) {
      if (mask[(box.y0 + ly) * width + (box.x0 + lx)] !== 1) continue;
      const dx = lx - cx;
      const dy = ly - cy;
      const u = dx * c + dy * s;
      const v = -dx * s + dy * c;
      const along = uIsLong ? u : v;
      const across = uIsLong ? v : u;
      const norm = clampRange((along / longHalf + 1) * 0.5, 0, 0.9999);
      const bin = Math.floor(norm * SLICES);
      sliceSum[bin] = (sliceSum[bin] ?? 0) + across;
      sliceCount[bin] = (sliceCount[bin] ?? 0) + 1;
    }
  }

  let activeSlices = 0;
  const offsets: number[] = [];
  for (let bIdx = 0; bIdx < SLICES; bIdx++) {
    const cnt = sliceCount[bIdx] ?? 0;
    if (cnt > 0) {
      activeSlices++;
      offsets.push(Math.abs((sliceSum[bIdx] ?? 0) / cnt));
    }
  }
  offsets.sort((a, b) => a - b);
  // 손가락이 쥔 1~2구간은 약간 치우쳐도, 상위 75% 구간의 중심선이 직선에서 4.5% 이내면 곧은 일자 물건이다!
  const straightErr =
    offsets.length > 0 ? (offsets[Math.min(offsets.length - 1, Math.floor(offsets.length * 0.72))] ?? 999) : 999;
  const longLen = Math.max(obbW, obbH);
  const isStraight = activeSlices >= 6 && straightErr <= longLen * 0.05;

  // 지우개·상자·스마트폰·각진 자는 직육면체(isBox)로 판정
  const isBox =
    elongation <= 4.5 &&
    ((fill >= 0.75 && topTwoCorners >= 0.58 && thirdCorner >= 0.36) ||
      (fill >= 0.83 && topTwoCorners >= 0.65));

  // 연필·볼펜·젓가락·마커처럼 길쭉하고 곧은 일자 물건은 직선 기둥(isRod)으로 판정
  const isRod =
    !isBox &&
    elongation >= 2.6 &&
    isStraight &&
    fill >= 0.48;

  return {
    cx,
    cy,
    halfW: Math.max(0.5, halfW),
    halfH: Math.max(0.5, halfH),
    angle: bestAngle,
    fill,
    isBox,
    isRod,
  };
}

/**
 * 지우개·상자·스마트폰 같은 사각형 물건을 위한 "진짜 각진 6면 직육면체" 3D 메쉬를 만든다.
 * - 앞·뒤·상·하·좌·우 6면이 유리판처럼 평평하고 모서리 각이 칼같이 살아 있다(구겨짐 0%).
 * - 손가락에 가려져 살짝 파였던 귀퉁이도 반듯한 직육면체로 깨끗하게 복원한다.
 * - 깊이 맵이 있으면 전체 평면의 앞뒤 기울기만 매끈하게 반영한다.
 */
export function buildBoxMesh(
  cutout: Cutout,
  options: {
    readonly obb?: OrientedBox;
    readonly thicknessRatio?: number;
    readonly tiltX?: number;
    readonly tiltY?: number;
  } = {},
): Mesh {
  const { box } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  if (cutout.pixels === 0) return emptyMesh();

  const aspect = bh / bw;
  const obb = options.obb ?? detectOrientedBox(cutout);
  const c = Math.cos(obb.angle);
  const s = Math.sin(obb.angle);

  // 로컬 회전 직사각형의 네 꼭짓점: TL(-,+), TR(+,+), BR(+,-), BL(-,-) (픽셀 공간: +v 는 아래쪽)
  const localCorners: readonly [number, number][] = [
    [-obb.halfW, -obb.halfH], // 0: TL
    [obb.halfW, -obb.halfH], // 1: TR
    [obb.halfW, obb.halfH], // 2: BR
    [-obb.halfW, obb.halfH], // 3: BL
  ];

  const rawPts = localCorners.map(([lu, lv]) => {
    const px = obb.cx + lu * c - lv * s;
    const py = obb.cy + lu * s + lv * c;
    const u = px / Math.max(1, bw - 1);
    const v = py / Math.max(1, bh - 1);
    return {
      x: px / bw - 0.5,
      y: (1 - py / bh) * aspect,
      u: clampRange(u, 0.01, 0.99),
      v: clampRange(v, 0.01, 0.99),
    };
  });

  // 바닥을 y = 0 에 맞추고 가로 중심을 x = 0 에 맞춘다
  let minY = Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const pt of rawPts) {
    if (pt.y < minY) minY = pt.y;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
  }
  const midX = (minX + maxX) / 2;
  const corners = rawPts.map((pt) => ({
    x: pt.x - midX,
    y: pt.y - minY,
    u: pt.u,
    v: pt.v,
  }));

  // 중심 UV (옆면·뒷면 색상이 경계 배경에 오염되지 않게 안쪽으로 살짝 당길 때 사용)
  const centerU = clampRange(obb.cx / Math.max(1, bw - 1), 0.05, 0.95);
  const centerV = clampRange(obb.cy / Math.max(1, bh - 1), 0.05, 0.95);

  const edgeW = Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y);
  const edgeH = Math.hypot(corners[3]!.x - corners[0]!.x, corners[3]!.y - corners[0]!.y);
  const shortSide = Math.max(0.08, Math.min(edgeW, edgeH));
  const ratio = options.thicknessRatio ?? 0.44;
  const halfZ = clampRange(shortSide * ratio * 0.5, 0.06, 0.28);
  const tiltX = options.tiltX ?? 0;
  const tiltY = options.tiltY ?? 0;
  const midY = (corners[0]!.y + corners[2]!.y) / 2;

  const planeZ = (x: number, y: number): number => tiltX * x + tiltY * (y - midY);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushVert = (x: number, y: number, z: number, u: number, v: number): number => {
    const id = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(clampRange(u, 0.01, 0.99), clampRange(v, 0.01, 0.99));
    return id;
  };

  // 1) 앞면 (Front, +z): 평평하고 반듯한 지우개 정면 사진 그대로
  const f = corners.map((p) => pushVert(p.x, p.y, planeZ(p.x, p.y) + halfZ, p.u, p.v));
  indices.push(f[0]!, f[3]!, f[1]!, f[1]!, f[3]!, f[2]!);

  // 2) 뒷면 (Back, -z): 가장자리 안쪽 깨끗한 본체 색상이 매핑된 평평한 뒷면
  const b = corners.map((p) => {
    const bu = p.u * 0.92 + centerU * 0.08;
    const bv = p.v * 0.92 + centerV * 0.08;
    return pushVert(p.x, p.y, planeZ(p.x, p.y) - halfZ, bu, bv);
  });
  indices.push(b[1]!, b[2]!, b[0]!, b[0]!, b[2]!, b[3]!);

  // 3) 4개의 수직 옆면 (독립 정점이라 모서리 법선이 칼같이 각지게 살아난다!)
  // 변을 12등분해 케이스+지우개처럼 투톤인 물건도 옆면 색 경계가 정확히 이어지게 한다.
  const SUB = 12;
  const sideEdges: readonly [number, number][] = [
    [0, 1], // 윗면
    [1, 2], // 오른쪽면
    [2, 3], // 아랫면
    [3, 0], // 왼쪽면
  ];

  for (const [ia, ib] of sideEdges) {
    const pa = corners[ia]!;
    const pb = corners[ib]!;
    for (let sIdx = 0; sIdx < SUB; sIdx++) {
      const t0 = sIdx / SUB;
      const t1 = (sIdx + 1) / SUB;
      const x0 = pa.x + (pb.x - pa.x) * t0;
      const y0 = pa.y + (pb.y - pa.y) * t0;
      const x1 = pa.x + (pb.x - pa.x) * t1;
      const y1 = pa.y + (pb.y - pa.y) * t1;

      const u0 = (pa.u + (pb.u - pa.u) * t0) * 0.93 + centerU * 0.07;
      const v0 = (pa.v + (pb.v - pa.v) * t0) * 0.93 + centerV * 0.07;
      const u1 = (pa.u + (pb.u - pa.u) * t1) * 0.93 + centerU * 0.07;
      const v1 = (pa.v + (pb.v - pa.v) * t1) * 0.93 + centerV * 0.07;

      const z0 = planeZ(x0, y0);
      const z1 = planeZ(x1, y1);

      const af = pushVert(x0, y0, z0 + halfZ, u0, v0);
      const bf = pushVert(x1, y1, z1 + halfZ, u1, v1);
      const bb = pushVert(x1, y1, z1 - halfZ, u1, v1);
      const ab = pushVert(x0, y0, z0 - halfZ, u0, v0);
      indices.push(af, bf, bb, af, bb, ab);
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
 * 연필·볼펜·막대기처럼 곧은 일자 물건을 위한 "휘어짐 0% 직선 원기둥" 3D 메쉬를 만든다.
 * - 손가락에 가려 옆이 살짝 파였거나 깊이 맵 가장자리가 번져도 중심축을 100% 일직선으로 고정한다.
 * - 몸통 굵기는 중앙값 반지름으로 매끈하게 통일하고, 양끝(연필심·펜촉)만 대칭 테이퍼를 허용한다.
 */
export function buildRodMesh(
  cutout: Cutout,
  options: {
    readonly obb?: OrientedBox;
    readonly tiltAlong?: number;
    readonly segments?: number;
    readonly rows?: number;
  } = {},
): Mesh {
  const { box, mask, width } = cutout;
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);
  if (cutout.pixels === 0) return emptyMesh();

  const aspect = bh / bw;
  const obb = options.obb ?? detectOrientedBox(cutout);
  const segs = Math.max(12, options.segments ?? 24);
  const rows = Math.max(9, options.rows ?? 29);

  const c = Math.cos(obb.angle);
  const s = Math.sin(obb.angle);
  const uIsLong = obb.halfW >= obb.halfH;
  const longHalf = Math.max(1, uIsLong ? obb.halfW : obb.halfH);
  const shortHalf = Math.max(0.5, uIsLong ? obb.halfH : obb.halfW);

  // 픽셀 공간에서 긴 축 단위벡터 (ax, ay) 와 수직 단위벡터 (pxN, pyN)
  const ax = uIsLong ? c : -s;
  const ay = uIsLong ? s : c;
  const pxN = -ay;
  const pyN = ax;

  // 각 줄(s ∈ [-1, 1])에서 실제 반폭을 측정해 몸통 중앙값 반지름과 양끝 연필심 테이퍼를 구한다
  const measuredRadii = new Float32Array(rows);
  const probeMax = Math.ceil(shortHalf * 1.35) + 1;
  const bodySamples: number[] = [];

  for (let r = 0; r < rows; r++) {
    const t = (r / (rows - 1)) * 2 - 1; // -1 .. +1
    const basePx = obb.cx + ax * longHalf * t;
    const basePy = obb.cy + ay * longHalf * t;
    let maxAbs = 0;
    for (let d = -probeMax; d <= probeMax; d++) {
      const lx = Math.round(basePx + pxN * d);
      const ly = Math.round(basePy + pyN * d);
      if (lx < 0 || lx >= bw || ly < 0 || ly >= bh) continue;
      if (mask[(box.y0 + ly) * width + (box.x0 + lx)] === 1) {
        const ad = Math.abs(d) + 0.5;
        if (ad > maxAbs) maxAbs = ad;
      }
    }
    measuredRadii[r] = maxAbs;
    if (Math.abs(t) <= 0.72 && maxAbs > 0) {
      bodySamples.push(maxAbs);
    }
  }

  bodySamples.sort((a, b) => a - b);
  const bodyRadiusPx =
    bodySamples.length > 0
      ? (bodySamples[Math.floor(bodySamples.length * 0.55)] ?? shortHalf)
      : shortHalf;

  // 3D 공간에서의 중심축 시작점·끝점 (100% 완벽한 일직선!)
  const startPx = obb.cx - ax * longHalf;
  const startPy = obb.cy - ay * longHalf;
  const endPx = obb.cx + ax * longHalf;
  const endPy = obb.cy + ay * longHalf;

  const startX = startPx / bw - 0.5;
  const startY = (1 - startPy / bh) * aspect;
  const endX = endPx / bw - 0.5;
  const endY = (1 - endPy / bh) * aspect;

  // 3D 평면에서의 진행 단위벡터 T 와 수직 단위벡터 N (N × T = +Z 가 되도록 오른손 방향 고정)
  const dirX = endX - startX;
  const dirY = endY - startY;
  const dirLen = Math.hypot(dirX, dirY) || 1;
  const tx = dirX / dirLen;
  const ty = dirY / dirLen;
  const nx3 = ty;
  const ny3 = -tx;

  // 픽셀 반지름 1px 에 해당하는 3D 반지름 비율
  const radScale3D = Math.hypot(pxN / bw, (-pyN / bh) * aspect);
  const tilt = clampRange(options.tiltAlong ?? 0, -0.4, 0.4);

  // UV 샘플링 시(pxN, pyN) 부호를 3D (nx3, ny3) 방향과 일치시킨다
  const dotSign = nx3 * (pxN / bw) + ny3 * ((-pyN / bh) * aspect) >= 0 ? 1 : -1;

  const rawPositions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rowRadii3D = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const t = (r / (rows - 1)) * 2 - 1;
    const edgeZone = Math.max(0, (Math.abs(t) - 0.78) / 0.22); // 양끝 11% 구간만 테이퍼 허용
    let rPx = bodyRadiusPx;
    if (edgeZone > 0) {
      const m = measuredRadii[r] ?? bodyRadiusPx;
      const tapered = Math.min(bodyRadiusPx, Math.max(bodyRadiusPx * 0.18, m));
      rPx = bodyRadiusPx * (1 - edgeZone) + tapered * edgeZone;
    }
    rowRadii3D[r] = Math.max(0.008, rPx * radScale3D);
  }

  for (let r = 0; r < rows; r++) {
    const frac = r / (rows - 1);
    const t = frac * 2 - 1;
    const cx3 = startX + dirX * frac;
    const cy3 = startY + dirY * frac;
    const cz3 = tilt * t;
    const rad3 = rowRadii3D[r]!;

    const basePx = obb.cx + ax * longHalf * t;
    const basePy = obb.cy + ay * longHalf * t;
    const uvRadPx = Math.min(bodyRadiusPx, rad3 / Math.max(1e-5, radScale3D)) * 0.85;

    for (let k = 0; k < segs; k++) {
      const phi = (k / segs) * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const x = cx3 + nx3 * rad3 * cosP;
      const y = cy3 + ny3 * rad3 * cosP;
      const z = cz3 + rad3 * sinP;
      rawPositions.push(x, y, z);

      const samplePx = basePx + pxN * dotSign * cosP * uvRadPx;
      const samplePy = basePy + pyN * dotSign * cosP * uvRadPx;
      uvs.push(
        clampRange(samplePx / Math.max(1, bw - 1), 0.01, 0.99),
        clampRange(samplePy / Math.max(1, bh - 1), 0.01, 0.99),
      );
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    const rowA = r * segs;
    const rowB = (r + 1) * segs;
    for (let k = 0; k < segs; k++) {
      const nextK = (k + 1) % segs;
      const a = rowA + k;
      const b = rowA + nextK;
      const cIdx = rowB + k;
      const d = rowB + nextK;
      indices.push(a, cIdx, b, b, cIdx, d);
    }
  }

  // 양끝 마개(Cap) 닫기
  const startCapIdx = rawPositions.length / 3;
  rawPositions.push(startX, startY, -tilt);
  uvs.push(
    clampRange((obb.cx - ax * longHalf * 0.92) / Math.max(1, bw - 1), 0.01, 0.99),
    clampRange((obb.cy - ay * longHalf * 0.92) / Math.max(1, bh - 1), 0.01, 0.99),
  );
  for (let k = 0; k < segs; k++) {
    indices.push(startCapIdx, k, (k + 1) % segs);
  }

  const endCapIdx = rawPositions.length / 3;
  rawPositions.push(endX, endY, tilt);
  uvs.push(
    clampRange((obb.cx + ax * longHalf * 0.92) / Math.max(1, bw - 1), 0.01, 0.99),
    clampRange((obb.cy + ay * longHalf * 0.92) / Math.max(1, bh - 1), 0.01, 0.99),
  );
  const lastRow = (rows - 1) * segs;
  for (let k = 0; k < segs; k++) {
    indices.push(endCapIdx, lastRow + ((k + 1) % segs), lastRow + k);
  }

  // 바닥을 y = 0, 가로 중심을 x = 0 에 정렬
  let minY = Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < rawPositions.length; i += 3) {
    const x = rawPositions[i]!;
    const y = rawPositions[i + 1]!;
    if (y < minY) minY = y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const midX = (minX + maxX) / 2;
  const positionArray = new Float32Array(rawPositions.length);
  for (let i = 0; i < rawPositions.length; i += 3) {
    positionArray[i] = rawPositions[i]! - midX;
    positionArray[i + 1] = rawPositions[i + 1]! - minY;
    positionArray[i + 2] = rawPositions[i + 2]!;
  }

  return {
    positions: positionArray,
    normals: computeNormals(positionArray, indices),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/**
 * 2D 격자에서 바깥(inside===0)까지의 정확한 유클리드 거리(Exact 2D EDT)를 O(W*H) 만에 구한다.
 */
export function computeEuclideanDistance2D(
  inside: Uint8Array,
  w: number,
  h: number,
  stepX: number,
  stepY: number,
): Float32Array {
  const INF = 1e9;
  const g = new Float32Array(w * h);

  // 1단계: 세로 방향 1D 거리 제곱
  for (let x = 0; x < w; x++) {
    let d = INF;
    for (let y = 0; y < h; y++) {
      d = inside[y * w + x] === 1 ? d + stepY : 0;
      g[y * w + x] = d * d;
    }
    d = INF;
    for (let y = h - 1; y >= 0; y--) {
      d = inside[y * w + x] === 1 ? d + stepY : 0;
      const d2 = d * d;
      if (d2 < (g[y * w + x] ?? INF)) g[y * w + x] = d2;
    }
  }

  // 2단계: 가로 방향 하단 포락선(Lower Envelope of Parabolas)
  const out = new Float32Array(w * h);
  const v = new Int32Array(w);
  const z = new Float32Array(w + 1);
  const sx2 = stepX * stepX;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;

    for (let q = 1; q < w; q++) {
      const fq = (g[row + q] ?? 0) + q * q * sx2;
      let s = 0;
      while (k >= 0) {
        const vk = v[k] ?? 0;
        const fvk = (g[row + vk] ?? 0) + vk * vk * sx2;
        s = (fq - fvk) / (2 * (q - vk) * sx2);
        if (s > (z[k] ?? -INF)) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }

    k = 0;
    for (let q = 0; q < w; q++) {
      while ((z[k + 1] ?? INF) < q) k++;
      const vk = v[k] ?? 0;
      const dx = (q - vk) * stepX;
      out[row + q] = Math.sqrt(Math.max(0, dx * dx + (g[row + vk] ?? 0)));
    }
  }

  return out;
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
