/**
 * 구글 MediaPipe AI 세그멘터 두 개를 조합해 "배경 사진 빼기" 없이도
 * 내 머리카락·얼굴·손·티셔츠는 빼고 들고 있는 물건 하나만 깔끔하게 오려 낸다.
 * 1) selfie_multiclass: 머리카락(1)·몸/손 피부(2)·얼굴(3)·옷(4) 영역을 찾아 사람 마스크로 만든다.
 * 2) magic_touch: 조준점(클릭 지점·손끝 앞·화면 중앙)에 있는 사물 하나만 정밀하게 오려 낸다.
 * 밖에서 쓰는 것: createObjectSegmenter 하나.
 */

import {
  FilesetResolver,
  ImageSegmenter,
  InteractiveSegmenterLegacy,
} from '@mediapipe/tasks-vision';
import {
  cutoutFromMask,
  isSkin,
  type Cutout,
  type DepthMap,
  type FaceRegion,
  type Frame,
  type HandLandmark,
} from '../core/silhouette';

export interface SegmentTargetOptions {
  readonly hands?: readonly (readonly HandLandmark[])[];
  readonly face?: FaceRegion | null;
  readonly depth?: DepthMap | null;
  readonly background?: Frame | null;
  /** 사용자가 화면에서 직접 찍은 조준점 (0~1 좌표) */
  readonly aim?: { readonly x: number; readonly y: number } | null;
  readonly rows?: number;
}

export interface ObjectSegmenter {
  segmentObject(frame: Frame, options?: SegmentTargetOptions): Cutout | null;
  close(): void;
}

const LOCAL_WASM = '/mediapipe/wasm';
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';

const LOCAL_MAGIC = '/mediapipe/magic_touch.tflite';
const CDN_MAGIC =
  'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';

const LOCAL_PERSON = '/mediapipe/selfie_multiclass_256x256.tflite';
const CDN_PERSON =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';

/** 소프트웨어 렌더링(CI 테스트용 가짜 GPU)에서는 세그멘터가 느리므로 건너뛴다. 실제 GPU에서는 ~1ms 로 돈다. */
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

async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createObjectSegmenter(): Promise<ObjectSegmenter | null> {
  if (isSoftwareWebGL()) return null;

  try {
    const [hasLocalMagic, hasLocalPerson] = await Promise.all([
      exists(LOCAL_MAGIC),
      exists(LOCAL_PERSON),
    ]);
    const fileset = await FilesetResolver.forVisionTasks(
      hasLocalMagic || hasLocalPerson ? LOCAL_WASM : CDN_WASM,
    );

    const [magic, personSeg] = await Promise.all([
      InteractiveSegmenterLegacy.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: hasLocalMagic ? LOCAL_MAGIC : CDN_MAGIC,
          delegate: 'GPU',
        },
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
      ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: hasLocalPerson ? LOCAL_PERSON : CDN_PERSON,
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      }).catch(() => null),
    ]);

    const workCanvas = document.createElement('canvas');
    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

    return {
      segmentObject(frame, options = {}) {
        if (!workCtx || frame.width <= 0 || frame.height <= 0) return null;
        const { width, height } = frame;
        workCanvas.width = width;
        workCanvas.height = height;
        const imgData = new ImageData(new Uint8ClampedArray(frame.data), width, height);
        workCtx.putImageData(imgData, 0, 0);

        // 1. 사람(머리카락=1, 몸/손 피부=2, 얼굴=3, 옷=4) 마스크 추출
        const rawPerson = extractPersonMask(personSeg, workCanvas, width, height);

        // 2. 물건이 있을 만한 조준 후보점들을 순서대로 만든다
        const candidates = buildSeedCandidates(frame, rawPerson, options);

        // 3. 각 후보점에 magic_touch 를 쏴서 가장 또렷하고 적당한 크기의 단일 사물을 고른다
        let bestCut: Cutout | null = null;
        let bestScore = -1;

        for (const seed of candidates) {
          const probs = runMagicTouchProbs(magic, workCanvas, seed.x, seed.y, width, height);
          if (!probs) continue;

          const { objMask, effectivePerson } = refineObjectAndPerson(
            probs,
            rawPerson,
            frame,
            seed.x,
            seed.y,
            options,
          );

          const cut = cutoutFromMask(objMask, width, height, {
            personMask: effectivePerson,
            hands: options.hands,
            face: options.face,
            seed: { x: seed.x, y: seed.y },
            rows: options.rows ?? 96,
          });
          if (!cut) continue;

          const areaRatio = cut.pixels / (width * height);
          const seedPx =
            Math.round(seed.y * (height - 1)) * width + Math.round(seed.x * (width - 1));
          const hitsSeed = cut.mask[seedPx] === 1 ? 1.6 : 0.65;
          const sizeFitness = areaRatio > 0.45 ? 0.3 : 1.0;
          const score = seed.weight * hitsSeed * sizeFitness * Math.sqrt(areaRatio);
          if (score > bestScore) {
            bestScore = score;
            bestCut = cut;
            if (seed.weight >= 1.0 && hitsSeed > 1 && areaRatio >= 0.004 && areaRatio <= 0.4) {
              break;
            }
          }
        }

        return bestCut;
      },

      close() {
        magic.close();
        personSeg?.close();
      },
    };
  } catch (err) {
    console.warn('AI 물건 세그멘터를 못 켰어요 (기본 오려내기로 동작):', err);
    return null;
  }
}

/**
 * magic_touch 확률 맵과 selfie_multiclass 사람 마스크를 결합할 때:
 * - 얼굴·가슴 앞에 든 큰 물건이 저해상도 사람 마스크에 잘려 나가지 않게 물건 본체 색은 보호하고,
 * - 반대로 손가락 살색이 물건 밑에 묻어 들어오지 않게 떼어 낸다.
 */
function refineObjectAndPerson(
  probs: Float32Array,
  rawPerson: Uint8Array | null,
  frame: Frame,
  seedX: number,
  seedY: number,
  options: SegmentTargetOptions,
): { objMask: Uint8Array; effectivePerson: Uint8Array } {
  const { width, height, data } = frame;
  const cx = Math.max(0, Math.min(width - 1, Math.round(seedX * (width - 1))));
  const cy = Math.max(0, Math.min(height - 1, Math.round(seedY * (height - 1))));
  const rad = Math.max(4, Math.round(Math.min(width, height) * 0.035));
  const depth =
    options.depth && options.depth.width === width && options.depth.height === height
      ? options.depth
      : null;
  const face = options.face ?? null;

  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sn = 0;
  let skinHits = 0;
  let totalHits = 0;
  const seedDepths: number[] = [];

  for (let dy = -rad; dy <= rad; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -rad; dx <= rad; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= width) continue;
      const idx = y * width + x;
      if ((probs[idx] ?? 0) < 0.65) continue;
      const p = idx * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      totalHits++;
      if (depth) seedDepths.push(depth.data[idx] ?? 0);
      if (isSkin(r, g, b)) {
        skinHits++;
        continue;
      }
      sr += r;
      sg += g;
      sb += b;
      sn++;
    }
  }

  const hasSeedColor = sn >= 6;
  const seedIsSkinTone = totalHits > 0 && skinHits / totalHits > 0.65;
  if (hasSeedColor) {
    sr /= sn;
    sg /= sn;
    sb /= sn;
  }
  seedDepths.sort((a, b) => a - b);
  const seedDepth =
    seedDepths.length > 0 ? (seedDepths[Math.floor(seedDepths.length * 0.6)] ?? null) : null;

  const objMask = new Uint8Array(width * height);
  const effectivePerson = new Uint8Array(width * height);

  for (let i = 0; i < objMask.length; i++) {
    const prob = probs[i] ?? 0;
    const isPerson = rawPerson ? rawPerson[i] === 1 : false;
    const p = i * 4;
    const r = data[p] ?? 0;
    const g = data[p + 1] ?? 0;
    const b = data[p + 2] ?? 0;
    const skin = isSkin(r, g, b);

    // 1) 물건 자체가 살색이 아니면, 얼굴·손가락 살색은 magic_touch 확률이 1.0 이어도 무조건 사람으로 빼낸다!
    if (!seedIsSkinTone && skin) {
      effectivePerson[i] = 1;
      continue;
    }

    // 2) 깊이 맵이 있을 때 조준한 물건보다 확실히 뒤에 있는 배경·머리카락·몸통은 무조건 빼낸다!
    if (depth && seedDepth !== null && (depth.data[i] ?? 0) < seedDepth - 0.14) {
      effectivePerson[i] = 1;
      continue;
    }

    // 3) 얼굴·머리카락 상자 안에서 뒤쪽에 있는 어두운 머리카락 색(무채색·갈색 저명도)은 빼낸다
    //    (단, 물건 앞쪽 깊이에 있는 지우개 위 검은 글씨·로고는 지우지 않는다!)
    const nearFrontDepth =
      depth !== null && seedDepth !== null && (depth.data[i] ?? 0) >= seedDepth - 0.08;
    if (face && !nearFrontDepth) {
      const x = (i % width) / width;
      const y = Math.floor(i / width) / height;
      const inHead =
        Math.abs(x - face.x) <= face.width * 0.72 &&
        y >= face.y - face.height * 1.05 &&
        y <= face.y + face.height * 0.75;
      if (inHead) {
        const darkHair = Math.max(r, g, b) <= 82 && Math.max(r, g, b) - Math.min(r, g, b) <= 32;
        const seedIsDark = hasSeedColor && Math.max(sr, sg, sb) <= 85;
        if (darkHair && !seedIsDark) {
          // 바깥 머리카락은 잘려 나가고, 물건 안쪽에 적힌 검은 글씨는 fillHoles 로 온전히 살아나도록 blocked 에는 넣지 않는다
          continue;
        }
      }
    }

    // 4) selfie_multiclass 가 사람(머리카락·피부·옷)으로 본 영역 처리
    if (isPerson) {
      // 얼굴·옷 앞에 든 선명한 물건이 저해상도 사람 마스크에 갉아먹히지 않게 물건 색·앞쪽 깊이면 지킨다
      const matchesSeedColor =
        hasSeedColor && Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb) <= 85;
      const keepAsObject = !skin && prob >= 0.75 && (nearFrontDepth || matchesSeedColor);
      if (!keepAsObject) {
        effectivePerson[i] = 1;
        continue;
      }
    }

    if (prob >= 0.5) {
      objMask[i] = 1;
    }
  }

  return { objMask, effectivePerson };
}

function extractPersonMask(
  personSeg: ImageSegmenter | null,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): Uint8Array | null {
  if (!personSeg) return null;
  const res = personSeg.segment(canvas);
  try {
    const cat = res.categoryMask;
    if (!cat) return null;
    const raw = cat.getAsUint8Array();
    const out = new Uint8Array(width * height);
    if (cat.width === width && cat.height === height) {
      for (let i = 0; i < out.length; i++) {
        const c = raw[i] ?? 0;
        // 1: hair, 2: body-skin, 3: face-skin, 4: clothes (5: others/accessories 는 물건이므로 남김)
        if (c >= 1 && c <= 4) out[i] = 1;
      }
    } else {
      for (let y = 0; y < height; y++) {
        const sy = Math.min(cat.height - 1, Math.floor((y * cat.height) / height));
        for (let x = 0; x < width; x++) {
          const sx = Math.min(cat.width - 1, Math.floor((x * cat.width) / width));
          const c = raw[sy * cat.width + sx] ?? 0;
          if (c >= 1 && c <= 4) out[y * width + x] = 1;
        }
      }
    }
    return out;
  } finally {
    res.close();
  }
}

function runMagicTouchProbs(
  magic: InteractiveSegmenterLegacy,
  canvas: HTMLCanvasElement,
  nx: number,
  ny: number,
  width: number,
  height: number,
): Float32Array | null {
  const x = Math.min(0.98, Math.max(0.02, nx));
  const y = Math.min(0.98, Math.max(0.02, ny));
  const res = magic.segment(canvas, { keypoint: { x, y } });
  try {
    const masks = res.confidenceMasks;
    if (!masks || masks.length === 0) return null;

    let bestMask = masks[0]!;
    let bestVal = -1;
    for (const m of masks) {
      const arr = m.getAsFloat32Array();
      const px = Math.min(m.width - 1, Math.max(0, Math.round(x * (m.width - 1))));
      const py = Math.min(m.height - 1, Math.max(0, Math.round(y * (m.height - 1))));
      const val = arr[py * m.width + px] ?? 0;
      if (val > bestVal) {
        bestVal = val;
        bestMask = m;
      }
    }

    const probs = bestMask.getAsFloat32Array();
    const mw = bestMask.width;
    const mh = bestMask.height;
    if (mw === width && mh === height) {
      return probs.slice();
    }

    // 해상도가 다를 때는 이중 선형 보간(bilinear)으로 확대해 계단 톱니가 생기지 않게 한다
    const out = new Float32Array(width * height);
    for (let py = 0; py < height; py++) {
      const sy = ((py + 0.5) * mh) / height - 0.5;
      const y0 = Math.max(0, Math.min(mh - 1, Math.floor(sy)));
      const y1 = Math.min(mh - 1, y0 + 1);
      const fy = Math.max(0, sy - y0);
      for (let px = 0; px < width; px++) {
        const sx = ((px + 0.5) * mw) / width - 0.5;
        const x0 = Math.max(0, Math.min(mw - 1, Math.floor(sx)));
        const x1 = Math.min(mw - 1, x0 + 1);
        const fx = Math.max(0, sx - x0);
        const v00 = probs[y0 * mw + x0] ?? 0;
        const v10 = probs[y0 * mw + x1] ?? 0;
        const v01 = probs[y1 * mw + x0] ?? 0;
        const v11 = probs[y1 * mw + x1] ?? 0;
        out[py * width + px] =
          (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
      }
    }
    return out;
  } finally {
    res.close();
  }
}

interface SeedPoint {
  readonly x: number;
  readonly y: number;
  readonly weight: number;
}

function buildSeedCandidates(
  frame: Frame,
  personMask: Uint8Array | null,
  options: SegmentTargetOptions,
): SeedPoint[] {
  const seeds: SeedPoint[] = [];
  const { width, height, data } = frame;

  const isGoodObjectPoint = (nx: number, ny: number): boolean => {
    if (nx < 0.04 || nx > 0.96 || ny < 0.04 || ny > 0.96) return false;
    const px = Math.round(nx * (width - 1));
    const py = Math.round(ny * (height - 1));
    const idx = py * width + px;
    const p = idx * 4;
    if (isSkin(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0)) return false;
    if (personMask && personMask[idx] === 1) return false;
    return true;
  };

  // 1순위: 사용자가 마우스/터치로 직접 찍은 조준점 (사람 마스크가 잘못 덮었어도 최우선 시도!)
  if (options.aim) {
    seeds.push({ x: options.aim.x, y: options.aim.y, weight: 1.35 });
  }

  // 2순위: 손에 쥔 물건 위치 (엄지·검지 사이 및 손바닥→손가락 위/앞 연장선)
  const hands = options.hands?.filter((h) => h.length >= 21) ?? [];
  if (hands.length >= 2) {
    const a = hands[0]?.[9];
    const b = hands[1]?.[9];
    if (a && b) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      seeds.push({ x: mx, y: my, weight: 1.15 });
    }
  }
  for (const hand of hands) {
    const thumb = hand[4];
    const index = hand[8];
    const palm = hand[9];
    const wrist = hand[0];
    if (!thumb || !index || !palm || !wrist) continue;

    const pinchX = (thumb.x + index.x) / 2;
    const pinchY = (thumb.y + index.y) / 2;
    const dirX = pinchX - wrist.x;
    const dirY = pinchY - wrist.y;
    const perpX = -dirY;
    const perpY = dirX;

    // 큰 지우개처럼 손 위쪽으로 솟은 물건도 잡도록 위쪽(-y)과 연장선 후보를 촘촘히 본다
    const probes: [number, number, number][] = [
      [pinchX, pinchY, 1.08],
      [pinchX + dirX * 0.4, pinchY + dirY * 0.4, 1.05],
      [pinchX, pinchY - 0.12, 1.04],
      [pinchX, pinchY - 0.22, 1.0],
      [pinchX + dirX * 0.75, pinchY + dirY * 0.75, 0.98],
      [palm.x + perpX * 0.45, palm.y + perpY * 0.45, 0.92],
      [palm.x - perpX * 0.45, palm.y - perpY * 0.45, 0.92],
    ];
    for (const [px, py, w] of probes) {
      if (isGoodObjectPoint(px, py)) {
        seeds.push({ x: px, y: py, weight: w });
        if (seeds.length >= 5) break;
      }
    }
  }

  // 3순위: 깊이 맵에서 사람이 아니면서 카메라에 가장 가까이 내밀어진 조준 틀 안의 점
  const depth = options.depth;
  if (depth && depth.width === width && depth.height === height) {
    let bestD = -1;
    let bx = 0.5;
    let by = 0.48;
    const x0 = Math.floor(width * 0.2);
    const x1 = Math.ceil(width * 0.8);
    const y0 = Math.floor(height * 0.16);
    const y1 = Math.ceil(height * 0.84);
    for (let y = y0; y < y1; y += 6) {
      for (let x = x0; x < x1; x += 6) {
        const idx = y * width + x;
        if (personMask && personMask[idx] === 1) continue;
        const p = idx * 4;
        if (isSkin(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0)) continue;
        const d = depth.data[idx] ?? 0;
        if (d > bestD) {
          bestD = d;
          bx = x / width;
          by = y / height;
        }
      }
    }
    if (bestD > 0.35) seeds.push({ x: bx, y: by, weight: 0.96 });
  }

  // 4순위: 배경과 차이가 가장 뚜렷하고 살색/사람이 아닌 화면 중앙부 점
  if (options.background && options.background.width === width && options.background.height === height) {
    let bestDiff = 75;
    let bx = -1;
    let by = -1;
    const bg = options.background.data;
    for (let y = Math.floor(height * 0.18); y < Math.ceil(height * 0.82); y += 8) {
      for (let x = Math.floor(width * 0.18); x < Math.ceil(width * 0.82); x += 8) {
        const idx = y * width + x;
        if (personMask && personMask[idx] === 1) continue;
        const p = idx * 4;
        const r = data[p] ?? 0;
        const g = data[p + 1] ?? 0;
        const b = data[p + 2] ?? 0;
        if (isSkin(r, g, b)) continue;
        const d =
          Math.abs(r - (bg[p] ?? 0)) +
          Math.abs(g - (bg[p + 1] ?? 0)) +
          Math.abs(b - (bg[p + 2] ?? 0));
        if (d > bestDiff) {
          bestDiff = d;
          bx = x / width;
          by = y / height;
        }
      }
    }
    if (bx >= 0) seeds.push({ x: bx, y: by, weight: 0.9 });
  }

  if (isGoodObjectPoint(0.5, 0.48)) seeds.push({ x: 0.5, y: 0.48, weight: 0.8 });
  return seeds.slice(0, 5);
}
