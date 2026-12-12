/**
 * 웹캠 사진 한 장에서 밝기와 빛의 색(색온도)을 재고, 여러 장 중 가장 또렷한 장면을 고른다.
 * 밖에서 쓰는 것: readLight, frameSharpness, pickSharpestFrame 세 개.
 */

import type { Frame } from './silhouette';

export interface Light {
  /** 0~100 */
  readonly brightness: number;
  /** 대략의 색온도 (K). 낮으면 주황, 높으면 파랑 */
  readonly kelvin: number;
  readonly label: string;
}

const DARK: Light = { brightness: 0, kelvin: 0, label: '—' };

/** @param step 몇 픽셀마다 한 번 볼지. 크면 빠르고 거칠다 */
export function readLight(frame: Frame, step = 7): Light {
  const pixels = frame.width * frame.height;
  if (pixels === 0) return DARK;

  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let i = 0; i < pixels; i += step) {
    const p = i * 4;
    red += frame.data[p] ?? 0;
    green += frame.data[p + 1] ?? 0;
    blue += frame.data[p + 2] ?? 0;
    count++;
  }
  if (count === 0) return DARK;

  red /= count;
  green /= count;
  blue /= count;
  const brightness = Math.round(((red * 0.299 + green * 0.587 + blue * 0.114) / 255) * 100);

  // 파랑이 빨강보다 세면 차가운 빛. 흔한 범위인 2000~9000K 로 눌러 담는다.
  const ratio = (blue + 1) / (red + 1);
  const kelvin = Math.round(Math.min(9000, Math.max(2000, 2000 + (ratio - 0.5) * 6000)));
  return { brightness, kelvin, label: `${brightness}% · ${kelvin}K` };
}

/**
 * 사진이 얼마나 또렷한지(경계 대비) 잰다. 손이 흔들려 번진 사진일수록 값이 낮다.
 */
export function frameSharpness(frame: Frame, step = 4): number {
  const { width, height, data } = frame;
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let count = 0;
  const s = Math.max(1, step);
  for (let y = 1; y < height - 1; y += s) {
    for (let x = 1; x < width - 1; x += s) {
      const i = (y * width + x) * 4;
      const right = i + 4;
      const down = i + width * 4;
      const l = (data[i] ?? 0) * 0.3 + (data[i + 1] ?? 0) * 0.59 + (data[i + 2] ?? 0) * 0.11;
      const lr = (data[right] ?? 0) * 0.3 + (data[right + 1] ?? 0) * 0.59 + (data[right + 2] ?? 0) * 0.11;
      const ld = (data[down] ?? 0) * 0.3 + (data[down + 1] ?? 0) * 0.59 + (data[down + 2] ?? 0) * 0.11;
      sum += Math.abs(l - lr) + Math.abs(l - ld);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * 연속으로 찍은 사진들 중 손떨림이 적고 가장 또렷한 1장을 고른다.
 */
export function pickSharpestFrame<T extends Frame>(frames: readonly T[]): T {
  const first = frames[0];
  if (!first || frames.length === 1) return first as T;

  let best = first;
  let bestScore = -1;
  for (let idx = 0; idx < frames.length; idx++) {
    const cur = frames[idx]!;
    const sharp = frameSharpness(cur);
    const neighbor = frames[idx > 0 ? idx - 1 : 1];
    const motionPenalty = neighbor ? meanDiff(cur, neighbor) : 0;
    // 또렷함은 높고 직전 장면과의 흔들림은 작을수록 점수가 높다
    const score = sharp / (1 + motionPenalty * 0.05);
    if (score > bestScore) {
      bestScore = score;
      best = cur;
    }
  }
  return best;
}

function meanDiff(a: Frame, b: Frame): number {
  if (a.width !== b.width || a.height !== b.height || a.data.length === 0) return 0;
  let sum = 0;
  let count = 0;
  const stride = 24;
  for (let i = 0; i < a.data.length; i += stride) {
    sum +=
      Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0)) +
      Math.abs((a.data[i + 1] ?? 0) - (b.data[i + 1] ?? 0)) +
      Math.abs((a.data[i + 2] ?? 0) - (b.data[i + 2] ?? 0));
    count++;
  }
  return count > 0 ? sum / (count * 3) : 0;
}
