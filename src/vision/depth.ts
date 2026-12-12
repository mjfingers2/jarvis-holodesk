/**
 * 웹캠 사진 한 장에서 픽셀마다 "카메라에서 얼마나 가까운지(깊이)" 를 잰다.
 * Depth Anything V2 Small (ONNX) 모델을 브라우저 안에서 바로 돌린다.
 * 모델을 내려받는 중이거나 못 쓰는 환경에서는 null 을 돌려줘 기존 방식으로 부드럽게 넘긴다.
 * 밖에서 쓰는 것: createDepthReader 하나.
 */

import type { DepthMap, Frame } from '../core/silhouette';

export type { DepthMap };

export interface DepthReader {
  read(frame: Frame): Promise<DepthMap | null>;
  close(): void;
}

const MODEL_ID = 'onnx-community/depth-anything-v2-small';

/** 소프트웨어 렌더링(테스트용 가짜 그래픽 카드)에서는 무거운 AI 모델 받기를 건너뛴다. */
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

async function hasWebGPU(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown | null> } };
    if (!nav.gpu) return false;
    return (await nav.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

export async function createDepthReader(): Promise<DepthReader | null> {
  if (isSoftwareWebGL()) return null;

  try {
    const { env, pipeline, RawImage } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    const useGpu = await hasWebGPU();

    const estimator = await pipeline('depth-estimation', MODEL_ID, {
      device: useGpu ? 'webgpu' : 'wasm',
      dtype: useGpu ? 'fp16' : 'q8',
    });

    let closed = false;
    return {
      async read(frame) {
        if (closed || frame.width <= 0 || frame.height <= 0) return null;
        try {
          const raw = new RawImage(new Uint8ClampedArray(frame.data), frame.width, frame.height, 4).rgb();
          const out = await estimator(raw);
          const single = Array.isArray(out) ? out[0] : out;
          if (!single) return null;

          const tensor = single.predicted_depth;
          const dims = tensor.dims;
          const rawH = dims[dims.length - 2] ?? frame.height;
          const rawW = dims[dims.length - 1] ?? frame.width;
          const rawArr = tensor.data as Float32Array;
          if (rawArr.length < rawW * rawH) return null;

          const resampled = resampleBilinear(rawArr, rawW, rawH, frame.width, frame.height);
          return { data: normalize01(resampled), width: frame.width, height: frame.height };
        } catch (err) {
          console.warn('깊이 추정에 실패했어요:', err);
          return null;
        }
      },
      close() {
        closed = true;
        void estimator.dispose?.();
      },
    };
  } catch (err) {
    console.warn('AI 깊이 모델을 못 켰어요 (기본 스캔으로 동작):', err);
    return null;
  }
}

/** 모델 출력 해상도(rawW×rawH)를 원본 사진 크기(dstW×dstH)로 부드럽게 맞춘다. */
function resampleBilinear(
  src: ArrayLike<number>,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  if (srcW === dstW && srcH === dstH) {
    for (let i = 0; i < out.length; i++) out[i] = src[i] ?? 0;
    return out;
  }
  for (let y = 0; y < dstH; y++) {
    const sy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < dstW; x++) {
      const sx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);

      const v00 = src[y0 * srcW + x0] ?? 0;
      const v10 = src[y0 * srcW + x1] ?? 0;
      const v01 = src[y1 * srcW + x0] ?? 0;
      const v11 = src[y1 * srcW + x1] ?? 0;
      out[y * dstW + x] =
        (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
    }
  }
  return out;
}

function normalize01(arr: Float32Array): Float32Array {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i] ?? 0;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (span <= 1e-6) return new Float32Array(arr.length);
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = ((arr[i] ?? 0) - min) / span;
  }
  return out;
}
