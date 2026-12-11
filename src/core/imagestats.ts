/**
 * 웹캠 사진 한 장에서 밝기와 빛의 색(색온도)을 잰다.
 * 밖에서 쓰는 것: readLight 하나.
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
