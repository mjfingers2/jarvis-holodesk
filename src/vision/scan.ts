/**
 * 웹캠 사진 한 장에서 사람·손은 빼고 물건만 오려 낸 뒤,
 * 도형 끼워맞추기 없이 AI 3D 형상 복원(/api/recon3d, Hunyuan3D / Stable Fast 3D)으로
 * "물건 원래 모양·색깔 360도 그대로" 진짜 3D 메쉬(.glb)를 만든다.
 * 밖에서 쓰는 것: scanObject, reconstructReal3D, captureView 세 개.
 */

import {
  extractObject,
  type Cutout,
  type DepthMap,
  type FaceRegion,
  type HandLandmark,
  type Profile,
} from '../core/silhouette';
import { fromGLB } from '../core/glb';
import { inflateCutout, isSymmetricCutout, type Mesh } from '../core/mesh';
import type { ObjectSegmenter } from './segmenter';

export interface ScanOptions {
  readonly hands?: readonly (readonly HandLandmark[])[];
  readonly face?: FaceRegion | null;
  readonly depth?: DepthMap | null;
  readonly backgroundDepth?: DepthMap | null;
  readonly segmenter?: ObjectSegmenter | null;
  readonly aim?: { readonly x: number; readonly y: number } | null;
}

export interface ScanResult {
  readonly cutout: Cutout;
  /** 2D 카드에 띄우는 투명 배경 사진 (data URL) */
  readonly texture: string;
  /** 3D 메쉬 표면에 입히는 텍스처 (data URL) */
  readonly meshTexture: string;
  /** 블렌더(.glb)에 넣을 텍스처 바이트 */
  readonly texturePng: Uint8Array;
  readonly textureMime: string;
  /** AI 3D 복원 서버에 보낼 512x512 정사각형 투명 배경 물건 PNG */
  readonly reconPng: Uint8Array;
  /** 같은 물건을 다른 방향에서 더 찍은 사진 (순서: 뒷면, 왼쪽면, 오른쪽면). AI 가 안 보이는 면을 추측하지 않게 해 준다 */
  readonly views: readonly Uint8Array[];
  /** AI 가 복원한 원본 고품질 .glb (단일 모델 내보내기 시 손실 없이 그대로 내려준다) */
  readonly rawGlb: ArrayBuffer | null;
  readonly isAi3D: boolean;
  readonly mesh: Mesh;
  readonly squareness: number;
  readonly profile: Profile;
  readonly sideProfile: Profile | null;
  readonly hasSide: boolean;
}

function isSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (!info) return false;
    const name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '');
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
  } catch {
    return false;
  }
}

/**
 * 1단계(즉시): 사람·손을 빼고 물건만 깔끔히 오려 내어 바로 홀로그램 공간에 띄울 수 있는 결과를 만든다.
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

  const { squareness } = isSymmetricCutout(cutout);
  const { cardUrl, meshUrl, reconPng } = renderTextures(frame, cutout);

  return {
    cutout,
    texture: cardUrl,
    meshTexture: meshUrl,
    texturePng: decodeDataUrl(meshUrl),
    textureMime: 'image/png',
    reconPng,
    views: [],
    rawGlb: null,
    isAi3D: false,
    mesh: inflateCutout(cutout),
    squareness,
    profile: cutout.profile,
    sideProfile: null,
    hasSide: false,
  };
}

/**
 * 2단계(~3초): 오려 낸 순수 물건 사진(reconPng)을 AI 3D 복원 엔진(Stable Fast 3D)에 보내
 * 어떤 모양이든 찌그러짐·휘어짐 없는 진짜 360도 3D 메쉬와 UV 텍스처로 업그레이드한다.
 */
export async function reconstructReal3D(scan: ScanResult): Promise<ScanResult | null> {
  if (isSoftwareWebGL() || scan.reconPng.byteLength < 64) return null;

  try {
    const multi = scan.views.length > 0;
    const res = await fetch('/api/recon3d', {
      method: 'POST',
      headers: { 'Content-Type': multi ? 'application/json' : 'image/png' },
      body: multi
        ? JSON.stringify({ views: [scan.reconPng, ...scan.views].map(toBase64) })
        : toBody(scan.reconPng),
    });
    if (!res.ok) return null;

    const glbBuffer = await res.arrayBuffer();
    const parsed = fromGLB(glbBuffer, { flipFront: true });
    if (!parsed || parsed.mesh.positions.length === 0) return null;

    return {
      ...scan,
      mesh: parsed.mesh,
      meshTexture: parsed.textureDataUrl ?? scan.meshTexture,
      texturePng: parsed.textureBytes ?? scan.texturePng,
      textureMime: parsed.textureMime ?? scan.textureMime,
      rawGlb: glbBuffer,
      isAi3D: true,
    };
  } catch (err) {
    console.warn('AI 3D 복원 서버 연결 실패 (기본 입체 메쉬 유지):', err);
    return null;
  }
}

/** 같은 물건을 다른 방향에서 한 번 더 찍어, AI 3D 복원에 보낼 512x512 투명 배경 사진 한 장을 만든다. */
export function captureView(
  frame: ImageData,
  background: ImageData | null,
  options: ScanOptions = {},
): Uint8Array | null {
  const cutout =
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
  if (!cutout) return null;
  const { reconPng } = renderTextures(frame, cutout);
  return reconPng.byteLength < 64 ? null : reconPng;
}

/**
 * 1) 2D 카드용 투명 누끼 사진(cardUrl)
 * 2) 로컬 폴백 3D용 불투명 경계 채움 사진(meshUrl)
 * 3) AI 3D 복원용 가로·세로 비율 1:1 보존 512x512 정사각형 투명 PNG(reconPng)
 */
function renderTextures(
  frame: ImageData,
  cutout: Cutout,
): { cardUrl: string; meshUrl: string; reconPng: Uint8Array } {
  const { box, width, mask } = cutout;
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { cardUrl: '', meshUrl: '', reconPng: new Uint8Array(0) };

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

  // 정사각형 512x512 투명 캔버스 한가운데에 원본 비율 왜곡 0% 로 배치해 AI 3D 비율이 절대 찌그러지지 않게 한다
  const sqCanvas = document.createElement('canvas');
  const SQ = 512;
  sqCanvas.width = SQ;
  sqCanvas.height = SQ;
  const sqCtx = sqCanvas.getContext('2d');
  let reconPng: Uint8Array = new Uint8Array(0);
  if (sqCtx) {
    sqCtx.clearRect(0, 0, SQ, SQ);
    const fit = (SQ * 0.78) / Math.max(w, h, 1);
    const dw = Math.max(1, Math.round(w * fit));
    const dh = Math.max(1, Math.round(h * fit));
    const dx = Math.round((SQ - dw) / 2);
    const dy = Math.round((SQ - dh) / 2);
    sqCtx.imageSmoothingEnabled = true;
    sqCtx.imageSmoothingQuality = 'high';
    sqCtx.drawImage(canvas, 0, 0, w, h, dx, dy, dw, dh);
    reconPng = decodeDataUrl(sqCanvas.toDataURL('image/png'));
  }

  // 로컬 폴백용 경계 색 채움 텍스처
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
  return { cardUrl, meshUrl, reconPng };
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

function toBody(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return body;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
