/**
 * 3D 덩어리의 부피를 재고, 재질을 고르면 무게까지 계산한다.
 * 부피는 삼각형마다 꼭짓점 세 개로 만든 뿔의 부피를 더하는 방법(진짜 계산)이다.
 * 밖에서 쓰는 것: MATERIALS, measureBody 두 개.
 */

import type { Mesh } from './mesh';

export interface Material {
  readonly id: string;
  readonly name: string;
  /** g/cm³ */
  readonly density: number;
}

export interface Body {
  /** cm³ */
  readonly volumeCm3: number;
  /** g */
  readonly weightG: number;
  readonly label: string;
}

export const MATERIALS: readonly Material[] = [
  { id: 'plastic', name: '플라스틱', density: 0.95 },
  { id: 'water', name: '물', density: 1.0 },
  { id: 'wood', name: '나무', density: 0.6 },
  { id: 'paper', name: '종이', density: 0.8 },
  { id: 'glass', name: '유리', density: 2.5 },
  { id: 'aluminium', name: '알루미늄', density: 2.7 },
  { id: 'steel', name: '강철', density: 7.85 },
];

const EMPTY: Body = { volumeCm3: 0, weightG: 0, label: '—' };

/**
 * @param widthMm 이 덩어리의 실제 가로 길이(mm). 모양만 알고 크기는 모르니 기준이 필요하다.
 * @param density 재질 밀도 g/cm³
 */
export function measureBody(mesh: Mesh, widthMm: number, density: number): Body {
  if (mesh.indices.length < 3 || !(widthMm > 0) || !(density > 0)) return EMPTY;

  let sixTimesVolume = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = (mesh.indices[i] ?? 0) * 3;
    const b = (mesh.indices[i + 1] ?? 0) * 3;
    const c = (mesh.indices[i + 2] ?? 0) * 3;
    const ax = mesh.positions[a] ?? 0;
    const ay = mesh.positions[a + 1] ?? 0;
    const az = mesh.positions[a + 2] ?? 0;
    const bx = mesh.positions[b] ?? 0;
    const by = mesh.positions[b + 1] ?? 0;
    const bz = mesh.positions[b + 2] ?? 0;
    const cx = mesh.positions[c] ?? 0;
    const cy = mesh.positions[c + 1] ?? 0;
    const cz = mesh.positions[c + 2] ?? 0;
    sixTimesVolume +=
      ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }

  // 덩어리의 가로 1 이 실제로는 widthMm 이므로, 부피는 그 세제곱만큼 커진다.
  const cmPerUnit = widthMm / 10;
  const volumeCm3 = (Math.abs(sixTimesVolume) / 6) * cmPerUnit ** 3;
  const weightG = volumeCm3 * density;
  return { volumeCm3, weightG, label: formatBody(volumeCm3, weightG) };
}

function formatBody(volumeCm3: number, weightG: number): string {
  const volume = volumeCm3 >= 1000 ? `${(volumeCm3 / 1000).toFixed(2)} L` : `${volumeCm3.toFixed(0)} cm³`;
  const weight = weightG >= 1000 ? `${(weightG / 1000).toFixed(2)} kg` : `${weightG.toFixed(0)} g`;
  return `${volume} · ${weight}`;
}
