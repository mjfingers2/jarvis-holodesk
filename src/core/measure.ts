/**
 * 홀로그램의 실제 크기를 잰다.
 * 3D 는 비율만 알지 실제 몇 cm 인지는 모르니, "가로가 몇 mm 인지" 를 한 번 알려 주면
 * 나머지를 그 비율로 계산한다.
 * 밖에서 쓰는 것: measure 하나.
 */

import type { Bounds } from './mesh';

export interface Size {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly depthMm: number;
  /** 사람이 읽을 글귀 (예: "95 × 142 × 95 mm") */
  readonly label: string;
}

const EMPTY: Size = { widthMm: 0, heightMm: 0, depthMm: 0, label: '잴 수 없음' };

/**
 * @param referenceWidthMm 실제 가로 길이(mm). 모르면 컵라면 기준 95 를 기본으로 쓴다.
 */
export function measure(bounds: Bounds, referenceWidthMm = 95): Size {
  const width = bounds.max[0] - bounds.min[0];
  const height = bounds.max[1] - bounds.min[1];
  const depth = bounds.max[2] - bounds.min[2];
  if (!(width > 0) || !(referenceWidthMm > 0)) return EMPTY;

  const perUnit = referenceWidthMm / width;
  const widthMm = round1(width * perUnit);
  const heightMm = round1(height * perUnit);
  const depthMm = round1(depth * perUnit);
  return {
    widthMm,
    heightMm,
    depthMm,
    label: `${widthMm} × ${heightMm} × ${depthMm} mm`,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
