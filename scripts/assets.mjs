// 손 추적에 쓰는 미디어파이프 파일을 public/ 으로 복사한다.
// 인터넷 없이도 돌아가게 하려고 미리 챙겨 두는 것. 모델 파일은 없으면 CDN 으로 넘어간다.
import { cp, mkdir, access, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wasmFrom = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmTo = resolve(root, 'public/mediapipe/wasm');
const modelTo = resolve(root, 'public/mediapipe/hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

await mkdir(dirname(wasmTo), { recursive: true });
await cp(wasmFrom, wasmTo, { recursive: true });
console.log('wasm 복사 완료');

try {
  await access(modelTo);
  console.log('손 모델 이미 있음');
} catch {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(String(res.status));
    await writeFile(modelTo, Buffer.from(await res.arrayBuffer()));
    console.log('손 모델 내려받음');
  } catch (err) {
    console.log('손 모델 내려받기 실패 — 실행할 때 CDN 에서 받습니다:', String(err));
  }
}
