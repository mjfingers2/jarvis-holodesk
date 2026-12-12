/**
 * 웹캠 사진 한 장을 "깔끔하게 오려 낸 물건 + 반듯한 직육면체/입체 3D 덩어리" 로 바꾼다.
 * - AI 물건 세그멘터(ObjectSegmenter)가 있으면 배경 사진 빼기 없이도 사람·손을 빼고 물건만 오려 낸다.
 * - 지우개·상자·스마트폰 같은 네모 물건은 구겨짐 없는 진짜 6면 직육면체(buildBoxMesh)로 복원한다.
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
import { buildDepthMesh, estimateDepthTilt } from '../core/depthMesh';
import {
  buildBoxMesh,
  detectOrientedBox,
  inflateCutout,
  isSymmetricCutout,
  revolve,
  type Mesh,
  type OrientedBox,
} from '../core/mesh';
import type { ObjectSegmenter } from './segmenter';

export type ScanShape = 'box' | 'depth' | 'inflate' | 'revolve';

export interface ScanOptions {
  readonly hands?: readonly (readonly HandLandmark[])[];
  readonly face?: FaceRegion | null;
  readonly shape?: ScanShape;
  readonly depth?: DepthMap | null;
  readonly backgroundDepth?: DepthMap | null;
  readonly segmenter?: ObjectSegmenter | null;
  readonly aim?: { readonly x: number; readonly y: number } | null;
}

export interface ScanResult {
  readonly cutout: Cutout;
  readonly obb: OrientedBox;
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
 * @param background 물건을 놓기 전에 찍어 둔 사진 (AI 세그멘터가 있으면 null 이어도 동작)
 */
export function scanObject(
  frame: ImageData,
  background: ImageData | null,
  options: ScanOptions = {},
): ScanResult | null {
  const depthMap = options.depth ?? null;
  const cutout =
    options.segmenter?.segmentObject(frame, {
      hands: options.hands,
      face: options.face,
      depth: depthMap,
      background,
      aim: options.aim,
      rows: 96,
    }) ??
    (background
      ? extractObject(frame, background, {
          rows: 96,
          hands: options.hands,
          face: options.face,
          depth: depthMap,
          backgroundDepth: options.backgroundDepth,
        })
      : null);
  if (!cutout) return null;

  const obb = detectOrientedBox(cutout);
  const { squareness } = isSymmetricCutout(cutout);
  const shape: ScanShape =
    options.shape ?? (obb.isBox ? 'box' : depthMap ? 'depth' : 'inflate');
  const { cardUrl, meshUrl } = renderTextures(frame, cutout);

  return {
    cutout,
    obb,
    texture: cardUrl,
    meshTexture: meshUrl,
    texturePng: decodeDataUrl(meshUrl),
    mesh: buildMesh(cutout, obb, shape, depthMap, null, squareness),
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
  background: ImageData | null,
  options: ScanOptions = {},
): ScanResult | null {
  const side =
    options.segmenter?.segmentObject(frame, {
      hands: options.hands,
      face: options.face,
      depth: options.depth,
      background,
      aim: options.aim,
      rows: 96,
    }) ??
    (background
      ? extractObject(frame, background, {
          rows: 96,
          hands: options.hands,
          face: options.face,
          depth: options.depth,
          backgroundDepth: options.backgroundDepth,
        })
      : null);
  if (!side) return null;

  // 직육면체 모드일 때는 옆모습 폭으로 직육면체 두께 비율을 실제 물건과 똑같이 맞춘다!
  if (scan.shape === 'box') {
    const frontW = Math.max(1, scan.cutout.box.x1 - scan.cutout.box.x0 + 1);
    const sideW = Math.max(1, side.box.x1 - side.box.x0 + 1);
    const ratio = Math.min(1.4, Math.max(0.15, sideW / frontW));
    const tilt = estimateDepthTilt(scan.cutout, scan.depthMap);
    return {
      ...scan,
      sideProfile: side.profile,
      mesh: buildBoxMesh(scan.cutout, {
        obb: scan.obb,
        thicknessRatio: ratio,
        tiltX: tilt.tiltX,
        tiltY: tilt.tiltY,
      }),
      hasSide: true,
    };
  }

  return {
    ...scan,
    shape: 'revolve',
    sideProfile: side.profile,
    mesh: buildMesh(scan.cutout, scan.obb, 'revolve', scan.depthMap, side.profile, scan.squareness),
    hasSide: true,
  };
}

/** 이미 스캔한 물건의 3D 방식(직육면체 ↔ 깊이 3D ↔ 실루엣 입체 ↔ 원통 회전체)을 바꾼다. */
export function setScanShape(scan: ScanResult, shape: ScanShape): ScanResult {
  if (scan.shape === shape) return scan;
  return {
    ...scan,
    shape,
    mesh: buildMesh(scan.cutout, scan.obb, shape, scan.depthMap, scan.sideProfile, scan.squareness),
  };
}

function buildMesh(
  cutout: Cutout,
  obb: OrientedBox,
  shape: ScanShape,
  depthMap: DepthMap | null,
  side: Profile | null,
  squareness: number,
): Mesh {
  if (shape === 'box') {
    const tilt = estimateDepthTilt(cutout, depthMap);
    return buildBoxMesh(cutout, { obb, tiltX: tilt.tiltX, tiltY: tilt.tiltY });
  }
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
 * 가장자리 1px 에 묻은 배경·모션 블러 색 대신 한 픽셀 안쪽 깨끗한 물건 본체 색에서 바깥으로 번지게 해
 * 직육면체 모서리나 옆면에 지저분한 줄무늬가 생기지 않는다.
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

  // 안쪽 1px 코어 픽셀(상하좌우 모두 물건 안쪽)을 시드로 삼으면 경계 배경색 오염이 싹 사라진다
  const core = new Uint8Array(w * h);
  let coreCount = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (
        inside[idx] === 1 &&
        inside[idx - 1] === 1 &&
        inside[idx + 1] === 1 &&
        inside[idx - w] === 1 &&
        inside[idx + w] === 1
      ) {
        core[idx] = 1;
        coreCount++;
      }
    }
  }
  const seedMap = coreCount >= 12 ? core : inside;

  const filled = new Uint8Array(seedMap);
  const meshImg = ctx.createImageData(w, h);
  meshImg.data.set(card.data);
  const queue: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (seedMap[idx] !== 1) continue;
      meshImg.data[idx * 4 + 3] = 255;
      const border =
        (x > 0 && seedMap[idx - 1] === 0) ||
        (x < w - 1 && seedMap[idx + 1] === 0) ||
        (y > 0 && seedMap[idx - w] === 0) ||
        (y < h - 1 && seedMap[idx + w] === 0);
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
