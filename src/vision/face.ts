/**
 * 웹캠에서 얼굴 자리를 찾아 준다. 머리·가슴에 붙는 장비를 맞추는 데 쓴다.
 * 밖에서 쓰는 것: createFaceReader 하나.
 */

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FaceBox } from '../core/gear';

export interface FaceReader {
  /** 얼굴 상자 (거울 반전을 마친 화면 좌표). 없으면 null */
  read(video: HTMLVideoElement, timeMs: number): FaceBox | null;
  close(): void;
}

const LOCAL_WASM = '/mediapipe/wasm';
const LOCAL_MODEL = '/mediapipe/face_landmarker.task';
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createFaceReader(): Promise<FaceReader | null> {
  try {
    const useLocal = await exists(LOCAL_MODEL);
    const fileset = await FilesetResolver.forVisionTasks(useLocal ? LOCAL_WASM : CDN_WASM);
    const landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: useLocal ? LOCAL_MODEL : CDN_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
    });

    let lastTime = -1;
    let lastBox: FaceBox | null = null;
    return {
      read(video, timeMs) {
        if (timeMs <= lastTime) return lastBox;
        lastTime = timeMs;
        const points = landmarker.detectForVideo(video, timeMs).faceLandmarks[0];
        if (!points || points.length === 0) {
          lastBox = null;
          return null;
        }
        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (const p of points) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        // 화면은 거울이라 좌우를 뒤집어 준다.
        lastBox = {
          x: 1 - (minX + maxX) / 2,
          y: (minY + maxY) / 2,
          width: maxX - minX,
          height: maxY - minY,
        };
        return lastBox;
      },
      close() {
        landmarker.close();
      },
    };
  } catch (err) {
    console.warn('얼굴 추적을 못 켰어요:', err);
    return null;
  }
}
