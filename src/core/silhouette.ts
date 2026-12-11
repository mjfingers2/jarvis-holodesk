/**
 * 웹캠 사진에서 "손은 빼고 물건만" 오려 낸다.
 * 물건을 놓기 전에 찍어 둔 배경 사진과 비교해서 달라진 부분을 찾고,
 * 그중 살색(손)을 빼고, 가장 큰 덩어리 하나만 남긴다.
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

export interface ExtractOptions {
  /** 배경과 이만큼 달라야 "달라졌다" 로 본다 (R+G+B 합, 0~765) */
  readonly diffThreshold?: number;
  /** 손(살색)을 뺄지 */
  readonly dropSkin?: boolean;
  /** 옆모습을 몇 줄로 나눌지 */
  readonly rows?: number;
  /** 전체 넓이의 이 비율보다 작으면 물건이 아니라고 본다 */
  readonly minArea?: number;
}

/** 살색인지 보는 흔한 규칙. 조명이 어두우면 잘 안 맞아서 넉넉하게 잡는다. */
function isSkin(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return r > 80 && g > 30 && b > 15 && max - min > 12 && r > g && r > b && r - g > 10;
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

  const diffThreshold = options.diffThreshold ?? 70;
  const dropSkin = options.dropSkin ?? true;
  const rows = options.rows ?? 64;
  const minArea = options.minArea ?? 0.004;

  const changed = new Uint8Array(width * height);
  for (let i = 0; i < changed.length; i++) {
    const p = i * 4;
    const r = frame.data[p] ?? 0;
    const g = frame.data[p + 1] ?? 0;
    const b = frame.data[p + 2] ?? 0;
    const diff =
      Math.abs(r - (background.data[p] ?? 0)) +
      Math.abs(g - (background.data[p + 1] ?? 0)) +
      Math.abs(b - (background.data[p + 2] ?? 0));
    if (diff < diffThreshold) continue;
    if (dropSkin && isSkin(r, g, b)) continue;
    changed[i] = 1;
  }

  const blob = largestBlob(changed, width, height);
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
  return { mask, width, height, box, pixels, profile: toProfile(mask, width, box, rows) };
}

/** 4방향으로 붙어 있는 점들을 하나로 묶고, 가장 큰 덩어리만 남긴다. */
function largestBlob(changed: Uint8Array, width: number, height: number): Uint8Array | null {
  const label = new Int32Array(changed.length).fill(-1);
  const stack: number[] = [];
  let bestLabel = -1;
  let bestSize = 0;
  let next = 0;

  for (let start = 0; start < changed.length; start++) {
    if (changed[start] !== 1 || label[start] !== -1) continue;
    const id = next++;
    let size = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length > 0) {
      const i = stack.pop() as number;
      size++;
      const x = i % width;
      const y = (i - x) / width;
      if (x > 0) push(i - 1);
      if (x < width - 1) push(i + 1);
      if (y > 0) push(i - width);
      if (y < height - 1) push(i + width);
    }
    if (size > bestSize) {
      bestSize = size;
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
function toProfile(mask: Uint8Array, width: number, box: Box, rows: number): Profile {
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

  return { radii, centers, aspect: boxHeight / boxWidth };
}
