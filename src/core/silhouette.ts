/**
 * 웹캠 사진에서 "손·얼굴·그림자는 빼고 물건만" 오려 낸다.
 * 물건을 놓기 전에 찍어 둔 배경 사진과 비교해서 달라진 부분을 찾고,
 * 손 뼈대·얼굴 위치·색차(그림자 제거)·모폴로지 다듬기를 거쳐 가장 알맞은 물건 덩어리 하나를 남긴다.
 * 밖에서 쓰는 것: extractObject 하나.
 */

export interface Frame {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** 위에서 아래로 훑은 "각 줄의 반지름과 가운데". 3D 로 만들 때 쓴다. */
export interface Profile {
  /** 0~0.5 (물건 가로 폭을 1 로 봤을 때) */
  readonly radii: Float32Array;
  /** 그 줄의 가운데가 상자 한가운데서 얼마나 치우쳤는지 (-0.5~0.5). 기울어진 물건을 살린다 */
  readonly centers: Float32Array;
  /** 세로 ÷ 가로 */
  readonly aspect: number;
}

export interface Cutout {
  /** 물건이면 1, 아니면 0. 길이 = width * height */
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly box: Box;
  readonly profile: Profile;
  /** 물건으로 본 점의 개수 */
  readonly pixels: number;
}

export interface FaceRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface HandLandmark {
  readonly x: number;
  readonly y: number;
}

export interface ExtractOptions {
  /** 배경과 이만큼 달라야 "달라졌다" 로 본다 (R+G+B 합, 0~765) */
  readonly diffThreshold?: number;
  /** 손(살색)을 뺄지 */
  readonly dropSkin?: boolean;
  /** 옆모습을 몇 줄로 나눌지 */
  readonly rows?: number;
  /** 전체 넓이의 이 비율보다 작으면 물건이 아니라고 본다 */
  readonly minArea?: number;
  /** 거울 반전을 마친 손 점들 (0~1 좌표). 있으면 손 뼈대와 이어진 살색만 빼고 손 근처 물건을 우선 고른다 */
  readonly hands?: readonly (readonly HandLandmark[])[];
  /** 거울 반전을 마친 얼굴 상자 (0~1 좌표). 있으면 얼굴과 몸통을 피한다 */
  readonly face?: FaceRegion | null;
  /** 바닥·벽에 진 그림자를 뺄지 (기본 true) */
  readonly dropShadow?: boolean;
  /** 잔 점과 뾰족한 가시를 다듬을지 (기본 true) */
  readonly smooth?: boolean;
}

/** 손 뼈대 연결 (MediaPipe 21점) */
const HAND_BONES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

/** 손가락 끝 점 번호 */
const FINGERTIPS = [4, 8, 12, 16, 20];

/** 살색인지 보는 규칙 (조명이 어두울 때도 잡히도록 YCbCr 근사 + RGB 함께 사용) */
function isSkin(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (r > 80 && g > 30 && b > 15 && max - min > 12 && r > g && r > b && r - g > 10) return true;
  // 어두운 실내 조명용 약간 완화된 조건
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return r > 55 && g > 35 && cr >= 133 && cr <= 173 && cb >= 77 && cb <= 127;
}

/** 색 비율은 배경과 똑같은데 밝기만 살짝 어두워진 그림자인지 본다 */
function isShadow(
  r: number,
  g: number,
  b: number,
  br: number,
  bg: number,
  bb: number,
  diff: number,
  diffThreshold: number,
): boolean {
  const bgSum = br + bg + bb;
  if (bgSum < 75) return false;
  const sum = r + g + b;
  if (sum >= bgSum || sum < bgSum * 0.42) return false;
  const invS = 1 / (sum + 1);
  const invB = 1 / (bgSum + 1);
  const chroma =
    Math.abs(r * invS - br * invB) +
    Math.abs(g * invS - bg * invB) +
    Math.abs(b * invS - bb * invB);
  return chroma < 0.085 && diff < diffThreshold * 2.4;
}

/**
 * @returns 오려 낸 결과. 물건을 못 찾으면 null.
 */
export function extractObject(
  frame: Frame,
  background: Frame,
  options: ExtractOptions = {},
): Cutout | null {
  const { width, height } = frame;
  if (background.width !== width || background.height !== height) return null;

  const diffThreshold = options.diffThreshold ?? 68;
  const dropSkin = options.dropSkin ?? true;
  const dropShadow = options.dropShadow ?? true;
  const smooth = options.smooth ?? true;
  const rows = options.rows ?? 64;
  const minArea = options.minArea ?? 0.004;
  const hands = options.hands?.filter((h) => h.length >= 21) ?? [];
  const hasHands = hands.length > 0;
  const face = options.face ?? null;

  const changed = new Uint8Array(width * height);
  for (let i = 0; i < changed.length; i++) {
    const p = i * 4;
    const r = frame.data[p] ?? 0;
    const g = frame.data[p + 1] ?? 0;
    const b = frame.data[p + 2] ?? 0;
    const br = background.data[p] ?? 0;
    const bg = background.data[p + 1] ?? 0;
    const bb = background.data[p + 2] ?? 0;
    const diff = Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb);
    if (diff < diffThreshold) continue;
    if (dropShadow && isShadow(r, g, b, br, bg, bb, diff, diffThreshold)) continue;
    // 손 뼈대 정보가 없을 때만 화면 전체에서 살색을 바로 뺀다.
    // 손 뼈대 정보가 있으면 아래에서 "손 뼈대에서 이어진 살색"만 빼서 살구·주황색 물건을 보호한다.
    if (dropSkin && !hasHands && isSkin(r, g, b)) continue;
    changed[i] = 1;
  }

  if (dropSkin && hasHands) {
    removeTrackedHands(changed, frame.data, width, height, hands);
  }
  if (face) {
    suppressFaceArea(changed, width, height, face, hands);
  }

  if (smooth) {
    despeckle(changed, width, height);
    if (width >= 160 && height >= 120) {
      dilateOrErode(changed, width, height, true);
      dilateOrErode(changed, width, height, false);
    }
  }

  const blob = pickBestBlob(changed, width, height, hands, face);
  if (blob === null) return null;
  const mask = fillHoles(blob, width, height);

  let pixels = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] !== 1) continue;
      pixels++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (pixels < width * height * minArea) return null;

  const box: Box = { x0, y0, x1, y1 };
  return {
    mask,
    width,
    height,
    box,
    pixels,
    profile: toProfile(mask, width, box, rows, smooth && rows >= 24),
  };
}

/**
 * 손 뼈대(선분·손바닥) 위를 지우고, 그 점에서 이어진 살색(손가락·손목·팔)만 따라가며 지운다.
 * 덕분에 물건이 살구색·주황색·나무색이어도 손과 분리돼 있으면 지워지지 않는다.
 */
function removeTrackedHands(
  changed: Uint8Array,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  hands: readonly (readonly HandLandmark[])[],
): void {
  const handMask = new Uint8Array(changed.length);
  const queue: number[] = [];

  for (const hand of hands) {
    const wrist = hand[0];
    const mid = hand[9];
    if (!wrist || !mid) continue;
    const palmPx = Math.hypot((mid.x - wrist.x) * width, (mid.y - wrist.y) * height);
    const radius = Math.max(3, Math.round(palmPx * 0.14));

    for (const [a, b] of HAND_BONES) {
      const pa = hand[a];
      const pb = hand[b];
      if (!pa || !pb) continue;
      stampSegment(
        handMask,
        width,
        height,
        pa.x * width,
        pa.y * height,
        pb.x * width,
        pb.y * height,
        radius,
        queue,
      );
    }

    // 손바닥 안쪽 중심도 시드로 찍는다
    const cx = ((wrist.x + mid.x) / 2) * width;
    const cy = ((wrist.y + mid.y) / 2) * height;
    stampDisc(handMask, width, height, cx, cy, Math.max(4, Math.round(palmPx * 0.25)), queue);
  }

  // 시드(손 뼈대)는 무조건 지우고, 그 주변에 맞닿은 살색 픽셀도 최대 손바닥 2배 거리 안쪽에서 지운다.
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head] as number;
    changed[i] = 0;
    const x = i % width;
    const y = (i - x) / width;
    const neighbors = [
      x > 0 ? i - 1 : -1,
      x < width - 1 ? i + 1 : -1,
      y > 0 ? i - width : -1,
      y < height - 1 ? i + width : -1,
    ];
    for (const j of neighbors) {
      if (j < 0 || handMask[j] === 1 || changed[j] === 0) continue;
      const p = j * 4;
      if (isSkin(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0)) {
        handMask[j] = 1;
        queue.push(j);
      }
    }
  }
}

function stampSegment(
  mask: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  queue: number[],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, radius * 0.5)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    stampDisc(mask, width, height, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, queue);
  }
}

function stampDisc(
  mask: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  queue: number[],
): void {
  const r2 = radius * radius;
  const xMin = Math.max(0, Math.floor(cx - radius));
  const xMax = Math.min(width - 1, Math.ceil(cx + radius));
  const yMin = Math.max(0, Math.floor(cy - radius));
  const yMax = Math.min(height - 1, Math.ceil(cy + radius));
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const idx = y * width + x;
      if (mask[idx] === 0) {
        mask[idx] = 1;
        queue.push(idx);
      }
    }
  }
}

/**
 * 얼굴 영역(머리)은 물건이 아니므로 뺀다. 단, 손가락 끝 바로 근처는 물건일 수 있어 보호한다.
 */
function suppressFaceArea(
  changed: Uint8Array,
  width: number,
  height: number,
  face: FaceRegion,
  hands: readonly (readonly HandLandmark[])[],
): void {
  const fx0 = Math.max(0, Math.floor((face.x - face.width * 0.65) * width));
  const fx1 = Math.min(width - 1, Math.ceil((face.x + face.width * 0.65) * width));
  const fy0 = Math.max(0, Math.floor((face.y - face.height * 0.85) * height));
  const fy1 = Math.min(height - 1, Math.ceil((face.y + face.height * 0.75) * height));

  for (let y = fy0; y <= fy1; y++) {
    for (let x = fx0; x <= fx1; x++) {
      if (changed[y * width + x] === 0) continue;
      if (nearAnyFingertip(x / width, y / height, hands, 0.15)) continue;
      changed[y * width + x] = 0;
    }
  }
}

function nearAnyFingertip(
  nx: number,
  ny: number,
  hands: readonly (readonly HandLandmark[])[],
  radius: number,
): boolean {
  const r2 = radius * radius;
  for (const hand of hands) {
    for (const idx of FINGERTIPS) {
      const p = hand[idx];
      if (!p) continue;
      const dx = nx - p.x;
      const dy = ny - p.y;
      if (dx * dx + dy * dy <= r2) return true;
    }
  }
  return false;
}

/**
 * 직사각형 모서리(이웃 3개)는 건드리지 않고, 1픽셀 가시(이웃 2개 이하)와 1픽셀 구멍(이웃 6개 이상)만 다듬는다.
 */
function despeckle(mask: Uint8Array, width: number, height: number): void {
  const copy = mask.slice();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const neighbors =
        (copy[i - width - 1] ?? 0) +
        (copy[i - width] ?? 0) +
        (copy[i - width + 1] ?? 0) +
        (copy[i - 1] ?? 0) +
        (copy[i + 1] ?? 0) +
        (copy[i + width - 1] ?? 0) +
        (copy[i + width] ?? 0) +
        (copy[i + width + 1] ?? 0);
      if (copy[i] === 1 && neighbors <= 2) mask[i] = 0;
      else if (copy[i] === 0 && neighbors >= 6) mask[i] = 1;
    }
  }
}

function dilateOrErode(mask: Uint8Array, width: number, height: number, dilate: boolean): void {
  const copy = mask.slice();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (dilate) {
        if (copy[i] === 1) continue;
        if (copy[i - 1] === 1 || copy[i + 1] === 1 || copy[i - width] === 1 || copy[i + width] === 1) {
          mask[i] = 1;
        }
      } else {
        if (copy[i] === 0) continue;
        if (copy[i - 1] === 0 || copy[i + 1] === 0 || copy[i - width] === 0 || copy[i + width] === 0) {
          mask[i] = 0;
        }
      }
    }
  }
}

/**
 * 4방향으로 붙어 있는 덩어리들을 찾아 점수를 매기고, 손에 들린 물건일 가능성이 제일 높은 덩어리 하나를 고른다.
 */
function pickBestBlob(
  changed: Uint8Array,
  width: number,
  height: number,
  hands: readonly (readonly HandLandmark[])[],
  face: FaceRegion | null,
): Uint8Array | null {
  const label = new Int32Array(changed.length).fill(-1);
  const stack: number[] = [];
  const totalPixels = width * height;
  let bestLabel = -1;
  let bestScore = -1;
  let next = 0;

  // 손가락 끝의 화면 픽셀 좌표 모음 (물건이 손 바로 옆에 있는지 재는 용도)
  const tips: { x: number; y: number }[] = [];
  for (const hand of hands) {
    for (const idx of FINGERTIPS) {
      const p = hand[idx];
      if (p) tips.push({ x: p.x * width, y: p.y * height });
    }
  }

  for (let start = 0; start < changed.length; start++) {
    if (changed[start] !== 1 || label[start] !== -1) continue;
    const id = next++;
    let size = 0;
    let sumX = 0;
    let sumY = 0;
    let minTipDist = Infinity;
    let bodyOverlap = 0;

    stack.push(start);
    label[start] = id;
    while (stack.length > 0) {
      const i = stack.pop() as number;
      size++;
      const x = i % width;
      const y = (i - x) / width;
      sumX += x;
      sumY += y;

      if (tips.length > 0 && size % 4 === 1) {
        for (const t of tips) {
          const d = Math.hypot(x - t.x, y - t.y);
          if (d < minTipDist) minTipDist = d;
        }
      }
      if (face) {
        const nx = x / width;
        const ny = y / height;
        if (Math.abs(nx - face.x) < face.width * 0.9 && ny > face.y + face.height * 0.4) {
          bodyOverlap++;
        }
      }

      if (x > 0) push(i - 1);
      if (x < width - 1) push(i + 1);
      if (y > 0) push(i - width);
      if (y < height - 1) push(i + width);
    }

    let score = size;
    // 손이 보이면 손가락 끝 근처에 있는 덩어리에 큰 가산점을 준다.
    if (tips.length > 0) {
      const normDist = minTipDist / Math.max(width, height);
      const proximity = Math.exp(-normDist * 9);
      score *= 0.25 + 4.5 * proximity;
    }
    // 사람 얼굴 아래 몸통 기둥을 크게 덮고 손과 멀면 점수를 깎는다.
    if (face && size > 0) {
      const ratio = bodyOverlap / size;
      if (ratio > 0.55 && minTipDist > Math.max(width, height) * 0.08) {
        score *= 0.2;
      }
    }
    // 화면 절반 이상을 덮는 거대한 덩어리는 조명이 통째로 변한 것일 확률이 높다.
    if (size > totalPixels * 0.65) {
      score *= 0.3;
    }
    // 화면 가운데 쪽에 있을수록 조금 우대
    if (size > 0) {
      const cx = sumX / size / width - 0.5;
      const cy = sumY / size / height - 0.5;
      score *= 1.15 - Math.min(0.3, Math.hypot(cx, cy) * 0.4);
    }

    if (score > bestScore) {
      bestScore = score;
      bestLabel = id;
    }

    function push(j: number): void {
      if (changed[j] === 1 && label[j] === -1) {
        label[j] = id;
        stack.push(j);
      }
    }
  }

  if (bestLabel < 0) return null;
  const mask = new Uint8Array(changed.length);
  for (let i = 0; i < mask.length; i++) if (label[i] === bestLabel) mask[i] = 1;
  return mask;
}

/**
 * 물건 안쪽에 생긴 구멍(반사·어두운 무늬 때문에 안 잡힌 점)을 메운다.
 * 테두리에서 바깥쪽으로 번져 들어가 닿지 못한 빈칸이 곧 구멍이다.
 */
function fillHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(mask.length);
  const stack: number[] = [];

  const push = (i: number): void => {
    if (mask[i] === 0 && outside[i] === 0) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (stack.length > 0) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (y > 0) push(i - width);
    if (y < height - 1) push(i + width);
  }

  const filled = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) filled[i] = mask[i] === 1 || outside[i] === 0 ? 1 : 0;
  return filled;
}

/** 줄마다 가장 왼쪽·오른쪽 점을 찾아 반지름과 가운데로 바꾼다. */
function toProfile(
  mask: Uint8Array,
  width: number,
  box: Box,
  rows: number,
  smoothProfile: boolean,
): Profile {
  const boxWidth = Math.max(1, box.x1 - box.x0 + 1);
  const boxHeight = Math.max(1, box.y1 - box.y0 + 1);
  const radii = new Float32Array(rows);
  const centers = new Float32Array(rows);

  for (let r = 0; r < rows; r++) {
    const yStart = box.y0 + Math.floor((r * boxHeight) / rows);
    const yEnd = box.y0 + Math.max(yStart + 1, Math.floor(((r + 1) * boxHeight) / rows));
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    for (let y = yStart; y < yEnd && y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        if (mask[y * width + x] !== 1) continue;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    if (right < left) {
      radii[r] = 0;
      centers[r] = 0;
      continue;
    }
    radii[r] = (right - left + 1) / 2 / boxWidth;
    centers[r] = (left + right + 1) / 2 / boxWidth - (box.x0 + boxWidth / 2) / boxWidth;
  }

  if (smoothProfile && rows >= 5) {
    smoothRows(radii);
    smoothRows(centers);
  }

  return { radii, centers, aspect: boxHeight / boxWidth };
}

/** 3줄 미디언 → 3줄 가중 평균으로 뾰족하게 튄 계단을 매끈하게 정리한다 */
function smoothRows(values: Float32Array): void {
  const n = values.length;
  const med = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = values[Math.max(0, i - 1)] ?? 0;
    const b = values[i] ?? 0;
    const c = values[Math.min(n - 1, i + 1)] ?? 0;
    med[i] = a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
  }
  for (let i = 1; i < n - 1; i++) {
    values[i] = (med[i - 1]! + med[i]! * 2 + med[i + 1]!) / 4;
  }
  values[0] = med[0]!;
  values[n - 1] = med[n - 1]!;
}
