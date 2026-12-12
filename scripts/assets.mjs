// 손 추적에 쓰는 미디어파이프 파일을 public/ 으로 복사한다.
// 인터넷 없이도 돌아가게 하려고 미리 챙겨 두는 것. 모델 파일은 없으면 CDN 으로 넘어간다.
import { cp, mkdir, access, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wasmFrom = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmTo = resolve(root, 'public/mediapipe/wasm');
const MODELS = [
  {
    file: resolve(root, 'public/mediapipe/hand_landmarker.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    name: '손 모델',
  },
  {
    file: resolve(root, 'public/mediapipe/face_landmarker.task'),
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    name: '얼굴 모델',
  },
  {
    file: resolve(root, 'public/mediapipe/magic_touch.tflite'),
    url: 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite',
    name: '물건 오려내기 모델',
  },
  {
    file: resolve(root, 'public/mediapipe/selfie_multiclass_256x256.tflite'),
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
    name: '사람·옷 분리 모델',
  },
];

await mkdir(dirname(wasmTo), { recursive: true });
await cp(wasmFrom, wasmTo, { recursive: true });
console.log('wasm 복사 완료');

for (const model of MODELS) {
  try {
    await access(model.file);
    console.log(`${model.name} 이미 있음`);
    continue;
  } catch {
    /* 없으면 아래에서 받는다 */
  }
  try {
    const res = await fetch(model.url);
    if (!res.ok) throw new Error(String(res.status));
    await writeFile(model.file, Buffer.from(await res.arrayBuffer()));
    console.log(`${model.name} 내려받음`);
  } catch (err) {
    console.log(`${model.name} 내려받기 실패 — 실행할 때 CDN 에서 받습니다:`, String(err));
  }
}
