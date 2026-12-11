/**
 * 웹캠 사진 한 장을 "오려 낸 그림 + 색까지 입힌 3D 덩어리" 로 바꾼다.
 * 밖에서 쓰는 것: scanObject, addSideView 두 개.
 */

import { extractObject, type Cutout, type Profile } from '../core/silhouette';
import { revolve } from '../core/mesh';
import type { Mesh } from '../core/mesh';

export interface ScanResult {
  readonly cutout: Cutout;
  /** 3D 에 입히고 카드에도 띄우는, 오려 낸 사진 (data URL) */
  readonly texture: string;
  /** 같은 사진의 PNG 알맹이 — .glb 안에 그대로 넣는다 */
  readonly texturePng: Uint8Array;
  readonly mesh: Mesh;
  /** 앞모습. 나중에 옆모습을 더할 때 쓴다 */
  readonly profile: Profile;
  /** 옆모습을 한 번 더 찍었는지 */
  readonly hasSide: boolean;
}

/** 세로로 긴 조각까지 살리려면 줄을 넉넉히 나눠야 한다 */
const SEGMENTS = 64;

/**
 * @param frame 물건을 들고 찍은 사진
 * @param background 물건을 놓기 전에 찍어 둔 사진
 */
export function scanObject(frame: ImageData, background: ImageData): ScanResult | null {
  const cutout = extractObject(frame, background, { rows: 96 });
  if (!cutout) return null;

  const dataUrl = cutPhoto(frame, cutout);
  return {
    cutout,
    texture: dataUrl,
    texturePng: decodeDataUrl(dataUrl),
    mesh: revolve(cutout.profile, SEGMENTS),
    profile: cutout.profile,
    hasSide: false,
  };
}

/** 같은 물건을 옆에서 한 번 더 찍어 앞뒤 두께를 살린다. */
export function addSideView(scan: ScanResult, frame: ImageData, background: ImageData): ScanResult | null {
  const side = extractObject(frame, background, { rows: 96 });
  if (!side) return null;
  return {
    ...scan,
    mesh: revolve(scan.profile, SEGMENTS, side.profile),
    hasSide: true,
  };
}

/** 마스크 밖을 투명하게 지운 사진 한 장을 만든다. */
function cutPhoto(frame: ImageData, cutout: Cutout): string {
  const { box, width } = cutout;
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const out = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = ((y + box.y0) * width + (x + box.x0)) * 4;
      const dst = (y * w + x) * 4;
      const inside = cutout.mask[(y + box.y0) * width + (x + box.x0)] === 1;
      out.data[dst] = frame.data[src] ?? 0;
      out.data[dst + 1] = frame.data[src + 1] ?? 0;
      out.data[dst + 2] = frame.data[src + 2] ?? 0;
      out.data[dst + 3] = inside ? 255 : 0;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas.toDataURL('image/png');
}

/** data:image/png;base64,... 를 파일 알맹이로 되돌린다 */
function decodeDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return new Uint8Array(0);
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
