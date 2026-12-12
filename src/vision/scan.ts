/**
 * 웹캠 사진 한 장을 "오려 낸 그림 + 실제 깊이가 살아 있는 3D 덩어리" 로 바꾼다.
 * - AI 깊이 맵(DepthMap)이 있으면 실제 앞뒤 기울기·굴곡을 반영한 깊이 3D(buildDepthMesh)를 만든다.
 * - 카드용 투명 사진(texture)과 3D·블렌더용 테두리 번짐 없는 불투명 사진(meshTexture)을 따로 만든다.
 * 밖에서 쓰는 것: scanObject, addSideView, setScanShape 세 개.
 */

import {
  extractObject,
  type Cutout,
  type DepthMap,
  type FaceRegion,
  type HandLandmark,
  type Profile,
} from '../core/silhouette';
import { buildDepthMesh } from '../core/depthMesh';
import { inflateCutout, isSymmetricCutout, revolve } from '../core/mesh';
import type { Mesh } from '../core/mesh';

export type ScanShape = 'depth' | 'inflate' | 'revolve';

export interface ScanOptions {
  readonly hands?: readonly (readonly HandLandmark[])[];
  readonly face?: FaceRegion | null;
  readonly shape?: ScanShape;
  readonly depth?: DepthMap | null;
  readonly backgroundDepth?: DepthMap | null;
}

export interface ScanResult {
  readonly cutout: Cutout;
  /** 2D 카드에 띄우는 투명 배경 사진 (data URL) */
  readonly texture: string;
  /** 3D 메쉬 표면에 입히는 불투명 경계 채움 사진 (data URL) — 구멍·검은 테두리를 막는다 */
  readonly meshTexture: string;
  /** meshTexture 의 PNG 알맹이 — .glb 안에 그대로 넣는다 */
  readonly texturePng: Uint8Array;
  readonly mesh: Mesh;
  readonly shape: ScanShape;
  readonly squareness: number;
  /** AI 가 잰 깊이 맵 (있으면 'depth' 모드로 언제든 다시 그릴 수 있다) */
  readonly depthMap: DepthMap | null;
  /** 앞모습. 나중에 옆모습을 더할 때 쓴다 */
  readonly profile: Profile;
  /** 옆모습. 있으면 모양을 바꿔도 두께를 유지한다 */
  readonly sideProfile: Profile | null;
  /** 옆모습을 한 번 더 찍었는지 */
  readonly hasSide: boolean;
}

/** 세로로 긴 조각까지 살리려면 줄을 넉넉히 나눠야 한다 */
const SEGMENTS = 64;

/**
 * @param frame 물건을 들고 찍은 사진
 * @param background 물건을 놓기 전에 찍어 둔 사진
 */
export function scanObject(
  frame: ImageData,
  background: ImageData,
  options: ScanOptions = {},
): ScanResult | null {
  const depthMap = options.depth ?? null;
  const cutout = extractObject(frame, background, {
    rows: 96,
    hands: options.hands,
    face: options.face,
    depth: depthMap,
    backgroundDepth: options.backgroundDepth,
  });
  if (!cutout) return null;

  const { squareness } = isSymmetricCutout(cutout);
  const shape: ScanShape = options.shape ?? (depthMap ? 'depth' : 'inflate');
  const { cardUrl, meshUrl } = renderTextures(frame, cutout);

  return {
    cutout,
    texture: cardUrl,
    meshTexture: meshUrl,
    texturePng: decodeDataUrl(meshUrl),
    mesh: buildMesh(cutout, shape, depthMap, null, squareness),
    shape,
    squareness,
    depthMap,
    profile: cutout.profile,
    sideProfile: null,
    hasSide: false,
  };
}

/** 같은 물건을 옆에서 한 번 더 찍어 앞뒤 두께를 살린다. */
export function addSideView(
  scan: ScanResult,
  frame: ImageData,
  background: ImageData,
  options: ScanOptions = {},
): ScanResult | null {
  const side = extractObject(frame, background, {
    rows: 96,
    hands: options.hands,
    face: options.face,
    depth: options.depth,
    backgroundDepth: options.backgroundDepth,
  });
  if (!side) return null;
  return {
    ...scan,
    shape: 'revolve',
    sideProfile: side.profile,
    mesh: buildMesh(scan.cutout, 'revolve', scan.depthMap, side.profile, scan.squareness),
    hasSide: true,
  };
}

/** 이미 스캔한 물건의 3D 방식(깊이 3D ↔ 실루엣 입체 ↔ 원통 회전체)을 바꾼다. */
export function setScanShape(scan: ScanResult, shape: ScanShape): ScanResult {
  if (scan.shape === shape) return scan;
  return {
    ...scan,
    shape,
    mesh: buildMesh(scan.cutout, shape, scan.depthMap, scan.sideProfile, scan.squareness),
  };
}

function buildMesh(
  cutout: Cutout,
  shape: ScanShape,
  depthMap: DepthMap | null,
  side: Profile | null,
  squareness: number,
): Mesh {
  if (shape === 'depth' && depthMap) {
    return buildDepthMesh(cutout, depthMap);
  }
  if (shape === 'revolve') {
    return revolve(cutout.profile, SEGMENTS, side, squareness);
  }
  return inflateCutout(cutout);
}

/**
 * 1) 2D 카드용 투명 누끼 사진(cardUrl)과
 * 2) 3D·GLB용 불투명 경계 채움 사진(meshUrl) 두 장을 만든다.
 * 마스크 바깥을 가장 가까운 물건 색으로 채워 두면 3D 모서리가 시커멓거나 뚫리지 않는다.
 */
function renderTextures(frame: ImageData, cutout: Cutout): { cardUrl: string; meshUrl: string } {
  const { box, width, mask } = cutout;
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { cardUrl: '', meshUrl: '' };

  const card = ctx.createImageData(w, h);
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x + box.x0;
      const gy = y + box.y0;
      const src = (gy * width + gx) * 4;
      const idx = y * w + x;
      const dst = idx * 4;
      const on = mask[gy * width + gx] === 1;
      inside[idx] = on ? 1 : 0;
      card.data[dst] = frame.data[src] ?? 0;
      card.data[dst + 1] = frame.data[src + 1] ?? 0;
      card.data[dst + 2] = frame.data[src + 2] ?? 0;
      card.data[dst + 3] = on ? 255 : 0;
    }
  }
  ctx.putImageData(card, 0, 0);
  const cardUrl = canvas.toDataURL('image/png');

  const filled = new Uint8Array(inside);
  const meshImg = ctx.createImageData(w, h);
  meshImg.data.set(card.data);
  const queue: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (inside[idx] !== 1) continue;
      meshImg.data[idx * 4 + 3] = 255;
      const border =
        (x > 0 && inside[idx - 1] === 0) ||
        (x < w - 1 && inside[idx + 1] === 0) ||
        (y > 0 && inside[idx - w] === 0) ||
        (y < h - 1 && inside[idx + w] === 0);
      if (border) queue.push(idx);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const idx = queue[head] as number;
    const x = idx % w;
    const y = (idx - x) / w;
    const sp = idx * 4;
    const r = meshImg.data[sp] ?? 0;
    const g = meshImg.data[sp + 1] ?? 0;
    const b = meshImg.data[sp + 2] ?? 0;
    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x < w - 1 ? idx + 1 : -1,
      y > 0 ? idx - w : -1,
      y < h - 1 ? idx + w : -1,
    ];
    for (const ni of neighbors) {
      if (ni < 0 || filled[ni] === 1) continue;
      filled[ni] = 1;
      const dp = ni * 4;
      meshImg.data[dp] = r;
      meshImg.data[dp + 1] = g;
      meshImg.data[dp + 2] = b;
      meshImg.data[dp + 3] = 255;
      queue.push(ni);
    }
  }

  ctx.putImageData(meshImg, 0, 0);
  const meshUrl = canvas.toDataURL('image/png');
  return { cardUrl, meshUrl };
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
