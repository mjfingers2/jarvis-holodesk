/**
 * 웹캠 사진 한 장을 "오려 낸 그림 + 3D 덩어리" 로 바꾼다.
 * 밖에서 쓰는 것: scanObject 하나.
 */

import { extractObject, type Cutout } from '../core/silhouette';
import { revolve } from '../core/mesh';
import type { Mesh } from '../core/mesh';

export interface ScanResult {
  readonly cutout: Cutout;
  /** 카드에 띄울 오려 낸 그림 */
  readonly thumbnail: string;
  readonly mesh: Mesh;
}

/**
 * @param frame 물건을 들고 찍은 사진
 * @param background 물건을 놓기 전에 찍어 둔 사진
 */
export function scanObject(frame: ImageData, background: ImageData): ScanResult | null {
  const cutout = extractObject(frame, background);
  if (!cutout) return null;
  return {
    cutout,
    thumbnail: toThumbnail(frame, cutout),
    mesh: revolve(cutout.profile, 56),
  };
}

function toThumbnail(frame: ImageData, cutout: Cutout): string {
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
  // 웹캠은 거울이 아니므로, 카드에서는 좌우를 뒤집어 눈에 보이던 대로 보여 준다.
  const mirrored = document.createElement('canvas');
  mirrored.width = w;
  mirrored.height = h;
  const mctx = mirrored.getContext('2d');
  if (!mctx) return canvas.toDataURL('image/png');
  mctx.translate(w, 0);
  mctx.scale(-1, 1);
  mctx.drawImage(canvas, 0, 0);
  return mirrored.toDataURL('image/png');
}
