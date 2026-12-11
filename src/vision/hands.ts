/**
 * 웹캠 그림에서 손가락 점 21개를 찾아 준다 (미디어파이프).
 * 모델을 못 불러오면 null 을 돌려주고, 그때는 마우스로 조작한다.
 * 밖에서 쓰는 것: createHandReader 하나.
 */

import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandPoint } from '../core/pinch';

export interface HandReader {
  /** 손마다 점 21개. 손이 없으면 빈 배열. */
  read(video: HTMLVideoElement, timeMs: number): HandPoint[][];
  close(): void;
}

const LOCAL_WASM = '/mediapipe/wasm';
const LOCAL_MODEL = '/mediapipe/hand_landmarker.task';
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createHandReader(): Promise<HandReader | null> {
  try {
    const useLocal = await exists(LOCAL_MODEL);
    const fileset = await FilesetResolver.forVisionTasks(useLocal ? LOCAL_WASM : CDN_WASM);
    const landmarker = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: useLocal ? LOCAL_MODEL : CDN_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 2,
    });

    let lastTime = -1;
    return {
      read(video, timeMs) {
        if (timeMs <= lastTime) return [];
        lastTime = timeMs;
        const result = landmarker.detectForVideo(video, timeMs);
        return result.landmarks.map((hand) => hand.map((p) => ({ x: p.x, y: p.y, z: p.z })));
      },
      close() {
        landmarker.close();
      },
    };
  } catch (err) {
    console.warn('손 추적을 못 켰어요:', err);
    return null;
  }
}
