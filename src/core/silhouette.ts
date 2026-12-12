/**
 * 웹캠 사진에서 "손·얼굴·그림자·조명 변화는 빼고 물건만" 오려 낸다.
 * - 자동 노출 보정으로 웹캠 밝기 변화를 상쇄한다.
 * - 손 뼈대에서 추출한 실제 손 색깔과 이어진 부분만 손으로 빼고, 손 자리가 구멍으로 다시 채워지지 않게 막는다.
 * - 연필처럼 가늘고 긴 물건도 끊어지지 않게 보존한다.
 * 밖에서 쓰는 것: extractObject 하나.
 */

export interface Frame {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface DepthMap {
  /** 0.0(가장 멀리) ~ 1.0(가장 가까이). 길이 = width * height */
  readonly data: Float32Array;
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
  /** 거울 반전을 마친 손 점들 (0~1 좌표). 있으면 손 뼈대와 이어진 손만 빼고 손 근처 물건을 우선 고른다 */
  readonly hands?: readonly (readonly HandLandmark[])[];
  /** 거울 반전을 마친 얼굴 상자 (0~1 좌표). 있으면 얼굴과 몸통을 피한다 */
  readonly face?: FaceRegion | null;
  /** 바닥·벽에 진 그림자를 뺄지 (기본 true) */
  readonly dropShadow?: boolean;
  /** 잔 점과 뾰족한 가시를 다듬을지 (기본 true) */
  readonly smooth?: boolean;
  /** AI 가 잰 현재 사진의 픽셀별 깊이 (클수록 카메라에 가까움) */
  readonly depth?: DepthMap | null;
  /** AI 가 잰 배경 사진의 깊이 */
  readonly backgroundDepth?: DepthMap | null;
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

/** 살색인지 보는 규칙 (YCbCr 기반 — 노란색·주황색·빨간색 물건은 살색으로 오해하지 않게 막는다) */
export function isSkin(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (r <= 60 || g <= 30 || max - min <= 12 || r <= g || r <= b) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cr >= 133 && cr <= 175 && cb >= 77 && cb <= 129;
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
  return chroma < 0.09 && diff < diffThreshold * 2.5;
}

/**
 * 웹캠 자동 노출 때문에 화면 전체 밝기가 같이 변한 비율을 추정한다.
 * 변화가 작은 배경 픽셀들(하위 50%)만 골라 중앙값 배율을 쓴다.
 */
function estimateExposureGain(frame: Frame, background: Frame): number {
  const total = frame.width * frame.height;
  if (total < 1600) return 1;
  const step = Math.max(1, Math.floor(total / 450));
  const samples: { diff: number; ratio: number }[] = [];

  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    const fSum = (frame.data[p] ?? 0) + (frame.data[p + 1] ?? 0) + (frame.data[p + 2] ?? 0);
    const bSum =
      (background.data[p] ?? 0) + (background.data[p + 1] ?? 0) + (background.data[p + 2] ?? 0);
    if (bSum < 60 || fSum < 30) continue;
    const ratio = fSum / bSum;
    samples.push({ diff: Math.abs(ratio - 1), ratio });
  }
  if (samples.length < 30) return 1;
  samples.sort((a, b) => a.diff - b.diff);
  const half = samples.slice(0, Math.max(10, Math.floor(samples.length * 0.45)));
  half.sort((a, b) => a.ratio - b.ratio);
  const median = half[Math.floor(half.length / 2)]?.ratio ?? 1;
  if (Math.abs(median - 1) < 0.04) return 1;
  return Math.min(1.38, Math.max(0.72, median));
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
  // 연필처럼 가늘고 긴 물건도 잡히도록 기본 최소 면적을 조금 낮춘다
  const minArea = options.minArea ?? 0.0022;
  const hands = options.hands?.filter((h) => h.length >= 21) ?? [];
  const hasHands = hands.length > 0;
  const face = options.face ?? null;
  const depth = options.depth && options.depth.width === width && options.depth.height === height ? options.depth : null;
  const bgDepth =
    options.backgroundDepth &&
    options.backgroundDepth.width === width &&
    options.backgroundDepth.height === height
      ? options.backgroundDepth
      : null;
  const handDepth = depth && hasHands ? estimateHandDepth(hands, depth) : null;

  const gain = estimateExposureGain(frame, background);
  const changed = new Uint8Array(width * height);
  for (let i = 0; i < changed.length; i++) {
    const p = i * 4;
    const r = frame.data[p] ?? 0;
    const g = frame.data[p + 1] ?? 0;
    const b = frame.data[p + 2] ?? 0;
    const br = Math.min(255, (background.data[p] ?? 0) * gain);
    const bg = Math.min(255, (background.data[p + 1] ?? 0) * gain);
    const bb = Math.min(255, (background.data[p + 2] ?? 0) * gain);
    const diff = Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb);
    const rgbHit = diff >= diffThreshold && !(dropShadow && isShadow(r, g, b, br, bg, bb, diff, diffThreshold));

    let keep = rgbHit;
    if (depth) {
      const d = depth.data[i] ?? 0;
      const dBg = bgDepth ? (bgDepth.data[i] ?? 0) : null;
      if (handDepth !== null) {
        // 손보다 훨씬 뒤에 있는 벽·내 몸통은 RGB 가 달라도 뺀다
        if (d < handDepth - 0.19) {
          keep = false;
        } else if (!keep && d >= handDepth - 0.08 && (dBg === null || d - dBg > 0.08)) {
          // 배경과 색이 비슷해도 손 근처 앞쪽 깊이에서 튀어나왔으면 물건으로 잡는다
          keep = true;
        }
      } else if (!keep && dBg !== null && d - dBg > 0.14) {
        keep = true;
      }
    }

    if (!keep) continue;
    if (dropSkin && !hasHands && isSkin(r, g, b)) continue;
    changed[i] = 1;
  }

  const handMask =
    dropSkin && hasHands
      ? removeTrackedHands(changed, frame.data, width, height, hands)
      : null;

  if (face) {
    suppressFaceArea(changed, frame.data, width, height, face, hands, depth, handDepth);
  }

  if (smooth) {
    despeckle(changed, width, height);
  }

  const blob = pickBestBlob(changed, width, height, hands, face);
  if (blob === null) return null;
  const filled = fillHoles(blob, width, height, handMask);
  const mask = smooth ? smoothContour(filled, width, height, handMask) : filled;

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
 * AI 세그멘터(매직 터치 등)가 뽑아 준 물건 마스크에서 사람·손(personMask)을 빼고
 * 깔끔한 단일 물건 Cutout 으로 다듬어 돌려준다.
 */
export function cutoutFromMask(
  objectMask: Uint8Array,
  width: number,
  height: number,
  options: {
    readonly personMask?: Uint8Array | null;
    readonly hands?: readonly (readonly HandLandmark[])[];
    readonly face?: FaceRegion | null;
    readonly seed?: { readonly x: number; readonly y: number } | null;
    readonly smooth?: boolean;
    readonly rows?: number;
    readonly minArea?: number;
    readonly maxArea?: number;
  } = {},
): Cutout | null {
  if (objectMask.length !== width * height || width <= 0 || height <= 0) return null;
  const rows = options.rows ?? 96;
  const minArea = options.minArea ?? 0.0018;
  const maxArea = options.maxArea ?? 0.62;
  const smooth = options.smooth ?? true;
  const hands = options.hands?.filter((h) => h.length >= 21) ?? [];
  const person =
    options.personMask && options.personMask.length === objectMask.length
      ? options.personMask
      : null;

  const work = new Uint8Array(objectMask.length);
  for (let i = 0; i < work.length; i++) {
    if (objectMask[i] !== 1) continue;
    if (person && person[i] === 1) continue;
    work[i] = 1;
  }

  despeckle(work, width, height);
  const blob = options.seed
    ? pickSeedBlob(work, width, height, options.seed.x, options.seed.y) ??
      pickBestBlob(work, width, height, hands, options.face ?? null)
    : pickBestBlob(work, width, height, hands, options.face ?? null);
  if (blob === null) return null;
  const filled = fillHoles(blob, width, height, person);
  const mask = smooth ? smoothContour(filled, width, height, person) : filled;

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
  const total = width * height;
  if (pixels < total * minArea || pixels > total * maxArea) return null;

  const box: Box = { x0, y0, x1, y1 };
  return {
    mask,
    width,
    height,
    box,
    pixels,
    profile: toProfile(mask, width, box, rows, rows >= 24),
  };
}

/**
 * 손 뼈대·손바닥·손목 아래 팔뚝 위를 지우고, 손 뼈대에서 뽑은 실제 손 색깔과
 * 가까운 이웃 살색(손가락 살집)까지만 제한된 거리로 지운다.
 * 지워진 손 마스크(handMask)를 돌려줘서 fillHoles 가 손 자리를 구멍으로 다시 채우지 않게 막는다.
 */
function removeTrackedHands(
  changed: Uint8Array,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  hands: readonly (readonly HandLandmark[])[],
): Uint8Array {
  const handMask = new Uint8Array(changed.length);
  const candidateMask = new Uint8Array(changed.length);
  const queue: { idx: number; dist: number; maxDist: number; sr: number; sg: number; sb: number }[] = [];

  for (const hand of hands) {
    const wrist = hand[0];
    const mid = hand[9];
    if (!wrist || !mid) continue;
    const palmPx = Math.hypot((mid.x - wrist.x) * width, (mid.y - wrist.y) * height);
    const radius = Math.max(3, Math.round(palmPx * 0.2));
    const maxExpand = Math.max(4, Math.round(palmPx * 0.22));

    // 손바닥 중심 뼈대 근처 후보 픽셀들을 모은다
    const seedIndices: number[] = [];
    for (const [a, b] of HAND_BONES) {
      const pa = hand[a];
      const pb = hand[b];
      if (!pa || !pb) continue;
      stampSegment(
        candidateMask,
        width,
        height,
        pa.x * width,
        pa.y * height,
        pb.x * width,
        pb.y * height,
        radius,
        seedIndices,
      );
    }

    const cx = ((wrist.x + mid.x) / 2) * width;
    const cy = ((wrist.y + mid.y) / 2) * height;
    stampDisc(candidateMask, width, height, cx, cy, Math.max(4, Math.round(palmPx * 0.28)), seedIndices);

    // 손목 아래 팔뚝 연장선(손바닥 길이만큼 아래로) 후보도 모은다
    const fx = wrist.x * width + (wrist.x - mid.x) * width * 0.9;
    const fy = wrist.y * height + (wrist.y - mid.y) * height * 0.9;
    stampSegment(
      candidateMask,
      width,
      height,
      wrist.x * width,
      wrist.y * height,
      fx,
      fy,
      Math.max(4, Math.round(palmPx * 0.3)),
      seedIndices,
    );

    // 손 뼈대 위의 실제 피부색 평균 계산
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sCount = 0;
    for (const idx of seedIndices) {
      const p = idx * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      if (isSkin(r, g, b)) {
        sr += r;
        sg += g;
        sb += b;
        sCount++;
      }
    }
    const hasSkinSample = sCount > 0;
    const avgR = hasSkinSample ? sr / sCount : 0;
    const avgG = hasSkinSample ? sg / sCount : 0;
    const avgB = hasSkinSample ? sb / sCount : 0;

    // 뼈대 위치라도 빨간 지우개·노란 연필 같은 물건 색은 보호하고, 실제 손 살색·손 그림자만 지운다!
    for (const idx of seedIndices) {
      const p = idx * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      const skin = isSkin(r, g, b);
      const nearHandSkin =
        hasSkinSample && Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB) <= 95;
      const darkRim = Math.max(r, g, b) <= 65 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
      if (!skin && !nearHandSkin && !darkRim) continue;
      handMask[idx] = 1;
      changed[idx] = 0;
      queue.push({ idx, dist: 0, maxDist: maxExpand, sr: avgR, sg: avgG, sb: avgB });
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    if (cur.dist >= cur.maxDist) continue;
    const x = cur.idx % width;
    const y = (cur.idx - x) / width;
    const neighbors = [
      x > 0 ? cur.idx - 1 : -1,
      x < width - 1 ? cur.idx + 1 : -1,
      y > 0 ? cur.idx - width : -1,
      y < height - 1 ? cur.idx + width : -1,
    ];
    for (const j of neighbors) {
      if (j < 0 || handMask[j] === 1 || changed[j] === 0) continue;
      const p = j * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      const skinMatch = isSkin(r, g, b);
      // 손가락 가장자리 2px 이내의 어두운 그림자·모션 블러 테두리는 껍질이 남지 않게 같이 벗긴다
      const darkRim = cur.dist < 2 && Math.max(r, g, b) <= 65 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
      if (!skinMatch && !darkRim) continue;
      // 실제 손 색깔 샘플이 있으면 비슷한 피부색만 지워 노란·주황 연필을 보호한다
      if (skinMatch && cur.sr > 0) {
        const colorDist = Math.abs(r - cur.sr) + Math.abs(g - cur.sg) + Math.abs(b - cur.sb);
        if (colorDist > 110) continue;
      }
      handMask[j] = 1;
      changed[j] = 0;
      queue.push({
        idx: j,
        dist: cur.dist + 1,
        maxDist: cur.maxDist,
        sr: cur.sr,
        sg: cur.sg,
        sb: cur.sb,
      });
    }
  }

  return handMask;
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
  out: number[],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, radius * 0.45)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    stampDisc(mask, width, height, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, out);
  }
}

function stampDisc(
  mask: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  out: number[],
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
        out.push(idx);
      }
    }
  }
}

/**
 * 얼굴 영역(살색 피부·어두운 머리카락)은 빼되, 얼굴 앞에 들고 있는 큰 물건(지우개·상자 등)의
 * 윗부분을 칼로 잘라버리지 않도록 손 근처 물건 색깔이나 앞쪽 깊이와 이어진 영역은 보호한다.
 */
function suppressFaceArea(
  changed: Uint8Array,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  face: FaceRegion,
  hands: readonly (readonly HandLandmark[])[],
  depth: DepthMap | null,
  handDepth: number | null,
): void {
  const fx0 = Math.max(0, Math.floor((face.x - face.width * 0.65) * width));
  const fx1 = Math.min(width - 1, Math.ceil((face.x + face.width * 0.65) * width));
  const fy0 = Math.max(0, Math.floor((face.y - face.height * 0.85) * height));
  const fy1 = Math.min(height - 1, Math.ceil((face.y + face.height * 0.75) * height));

  // 손가락 끝 근처에서 들고 있는 물건의 대표 색을 뽑는다 (살색·무채색 어두운 그림자 제외)
  let objR = 0;
  let objG = 0;
  let objB = 0;
  let objN = 0;
  if (hands.length > 0) {
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const idx = y * width + x;
        if (changed[idx] !== 1) continue;
        if (!nearAnyFingertip(x / width, y / height, hands, 0.16)) continue;
        const p = idx * 4;
        const r = data[p] ?? 0;
        const g = data[p + 1] ?? 0;
        const b = data[p + 2] ?? 0;
        if (isSkin(r, g, b)) continue;
        if (Math.max(r, g, b) < 60 && Math.max(r, g, b) - Math.min(r, g, b) < 18) continue;
        objR += r;
        objG += g;
        objB += b;
        objN++;
      }
    }
  }
  const hasObjColor = objN >= 6;
  if (hasObjColor) {
    objR /= objN;
    objG /= objN;
    objB /= objN;
  }

  // 얼굴 중심 깊이 (얼굴보다 훨씬 앞에 내민 물건은 보호)
  const faceCx = Math.max(0, Math.min(width - 1, Math.round(face.x * (width - 1))));
  const faceCy = Math.max(0, Math.min(height - 1, Math.round(face.y * (height - 1))));
  const faceDepth = depth ? (depth.data[faceCy * width + faceCx] ?? 0) : null;

  for (let y = fy0; y <= fy1; y++) {
    for (let x = fx0; x <= fx1; x++) {
      const idx = y * width + x;
      if (changed[idx] === 0) continue;
      const p = idx * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      const skin = isSkin(r, g, b);
      if (!skin && nearAnyFingertip(x / width, y / height, hands, 0.15)) continue;

      // 1) 손에 쥔 물건과 같은 색 계열이고 살색이 아니면 큰 물건의 윗부분이므로 지킨다
      if (
        !skin &&
        hasObjColor &&
        Math.abs(r - objR) + Math.abs(g - objG) + Math.abs(b - objB) <= 95
      ) {
        continue;
      }

      // 2) 깊이 맵에서 손 깊이와 같거나 얼굴보다 확실히 앞에 튀어나온 비피부 물건이면 지킨다
      if (!skin && depth) {
        const d = depth.data[idx] ?? 0;
        if (handDepth !== null && d >= handDepth - 0.05) continue;
        if (faceDepth !== null && d >= faceDepth + 0.12) continue;
      }

      changed[idx] = 0;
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
 * 가느다란 연필·직사각형 모서리는 건드리지 않고, 고립 점·1픽셀 가시(이웃 1개 이하)와 1픽셀 구멍(이웃 6개 이상)만 다듬는다.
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
      if (copy[i] === 1 && neighbors <= 1) mask[i] = 0;
      else if (copy[i] === 0 && neighbors >= 6) mask[i] = 1;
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

      if (tips.length > 0 && size % 2 === 1) {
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
    if (tips.length > 0) {
      const normDist = minTipDist / Math.max(width, height);
      const proximity = Math.exp(-normDist * 10);
      score *= 0.2 + 5.0 * proximity;
    }
    if (face && size > 0) {
      const ratio = bodyOverlap / size;
      if (ratio > 0.55 && minTipDist > Math.max(width, height) * 0.08) {
        score *= 0.18;
      }
    }
    if (size > totalPixels * 0.65) {
      score *= 0.25;
    }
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
 * 조준점 (nx, ny) 또는 그 반경 몇 픽셀 안에서 가장 가까운 물건 덩어리 하나만 정확히 고른다.
 */
function pickSeedBlob(
  mask: Uint8Array,
  width: number,
  height: number,
  nx: number,
  ny: number,
): Uint8Array | null {
  const sx = Math.max(0, Math.min(width - 1, Math.round(nx * (width - 1))));
  const sy = Math.max(0, Math.min(height - 1, Math.round(ny * (height - 1))));
  const maxR = Math.max(6, Math.round(Math.min(width, height) * 0.05));

  let start = -1;
  let bestD2 = Infinity;
  for (let dy = -maxR; dy <= maxR; dy++) {
    const y = sy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -maxR; dx <= maxR; dx++) {
      const x = sx + dx;
      if (x < 0 || x >= width) continue;
      const idx = y * width + x;
      if (mask[idx] !== 1) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        start = idx;
      }
    }
  }
  if (start < 0) return null;

  const out = new Uint8Array(mask.length);
  const stack = [start];
  out[start] = 1;
  while (stack.length > 0) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0 && mask[i - 1] === 1 && out[i - 1] === 0) {
      out[i - 1] = 1;
      stack.push(i - 1);
    }
    if (x < width - 1 && mask[i + 1] === 1 && out[i + 1] === 0) {
      out[i + 1] = 1;
      stack.push(i + 1);
    }
    if (y > 0 && mask[i - width] === 1 && out[i - width] === 0) {
      out[i - width] = 1;
      stack.push(i - width);
    }
    if (y < height - 1 && mask[i + width] === 1 && out[i + width] === 0) {
      out[i + width] = 1;
      stack.push(i + width);
    }
  }
  return out;
}

/**
 * 톱니바퀴처럼 울퉁불퉁한 테두리를 매끈하게 다듬는다.
 * 단, 연필처럼 가로·세로 폭이 얇은 물건이나 직사각형 꼭짓점이 뭉개지지 않게 가벼운 다수결 필터를 쓴다.
 */
function smoothContour(
  mask: Uint8Array,
  width: number,
  height: number,
  blocked: Uint8Array | null = null,
): Uint8Array {
  if (width < 12 || height < 12) return mask;
  let current = mask;
  for (let pass = 0; pass < 2; pass++) {
    const next = current.slice();
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const idx = y * width + x;
        if (blocked && blocked[idx] === 1) {
          next[idx] = 0;
          continue;
        }
        // 연필처럼 폭이 얇은 중심선(좌우 또는 상하 중 한쪽 폭이 5px 이하)은 절대 깎지 않는다
        if (current[idx] === 1) {
          const thinH = current[idx - 3] === 0 && current[idx + 3] === 0;
          const thinV =
            (y >= 3 ? current[idx - width * 3] === 0 : true) &&
            (y < height - 3 ? current[idx + width * 3] === 0 : true);
          if (thinH || thinV) continue;
        }

        // 반경 2 원형 이웃(21칸) 다수결로 삐죽한 톱니를 깎고 작은 파임을 메운다
        let sum = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const row = (y + dy) * width;
          for (let dx = -2; dx <= 2; dx++) {
            if (Math.abs(dx) === 2 && Math.abs(dy) === 2) continue;
            if (current[row + x + dx] === 1) sum++;
          }
        }
        if (current[idx] === 1 && sum <= 8) next[idx] = 0;
        else if (current[idx] === 0 && sum >= 13) next[idx] = 1;
      }
    }
    current = next;
  }
  return current;
}

/**
 * 물건 안쪽에 생긴 구멍(반사·어두운 무늬 때문에 안 잡힌 점)을 메운다.
 * 단, 손이 있던 자리(blocked)는 절대 구멍으로 다시 채우지 않는다.
 */
function fillHoles(
  mask: Uint8Array,
  width: number,
  height: number,
  blocked: Uint8Array | null = null,
): Uint8Array {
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
  for (let i = 0; i < mask.length; i++) {
    if (blocked && blocked[i] === 1) continue;
    filled[i] = mask[i] === 1 || outside[i] === 0 ? 1 : 0;
  }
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
    straightenNearlyLinearCenters(centers, radii);
  }

  return { radii, centers, aspect: boxHeight / boxWidth };
}

/**
 * 원래 곧은 물건(연필·병·컵 등)인데 손가락 가림이나 테두리 노이즈 때문에 중심선(centers)이
 * 살짝 구불거릴 때, 직선 적합 오차가 작으면 반듯한 일직선 중심축으로 펴 준다.
 */
function straightenNearlyLinearCenters(centers: Float32Array, radii: Float32Array): void {
  const n = centers.length;
  let cnt = 0;
  let sumT = 0;
  let sumC = 0;
  for (let i = 0; i < n; i++) {
    if ((radii[i] ?? 0) <= 0) continue;
    const t = i / (n - 1) - 0.5;
    sumT += t;
    sumC += centers[i] ?? 0;
    cnt++;
  }
  if (cnt < 5) return;
  const meanT = sumT / cnt;
  const meanC = sumC / cnt;
  let stt = 0;
  let stc = 0;
  for (let i = 0; i < n; i++) {
    if ((radii[i] ?? 0) <= 0) continue;
    const dt = i / (n - 1) - 0.5 - meanT;
    stt += dt * dt;
    stc += dt * ((centers[i] ?? 0) - meanC);
  }
  if (stt < 1e-6) return;
  const slope = stc / stt;
  const errs: number[] = [];
  for (let i = 0; i < n; i++) {
    if ((radii[i] ?? 0) <= 0) continue;
    const fit = meanC + slope * (i / (n - 1) - 0.5 - meanT);
    errs.push(Math.abs((centers[i] ?? 0) - fit));
  }
  errs.sort((a, b) => a - b);
  const p75 = errs[Math.floor(errs.length * 0.75)] ?? 1;
  if (p75 <= 0.055) {
    for (let i = 0; i < n; i++) {
      centers[i] = meanC + slope * (i / (n - 1) - 0.5 - meanT);
    }
  }
}

/** 손가락 마디들이 놓인 자리의 깊이 중앙값(0~1)을 구한다 */
function estimateHandDepth(
  hands: readonly (readonly HandLandmark[])[],
  depth: DepthMap,
): number | null {
  const samples: number[] = [];
  const probeIds = [0, 4, 5, 8, 9, 12, 16, 20];
  for (const hand of hands) {
    for (const id of probeIds) {
      const p = hand[id];
      if (!p) continue;
      const x = Math.max(0, Math.min(depth.width - 1, Math.round(p.x * (depth.width - 1))));
      const y = Math.max(0, Math.min(depth.height - 1, Math.round(p.y * (depth.height - 1))));
      samples.push(depth.data[y * depth.width + x] ?? 0);
    }
  }
  if (samples.length === 0) return null;
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)] ?? null;
}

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
