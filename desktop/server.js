// dist/ 를 127.0.0.1 의 작은 서버로 내보낸다.
// file:// 로 열면 미디어파이프 wasm 과 모델 파일이 CORS 에 막히기 때문.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import ttsHandler from '../api/tts.mjs';
import recon3dHandler from '../api/recon3d.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.glb': 'model/gltf-binary',
};

/** @returns 열어야 할 주소 (예: http://127.0.0.1:51234) */
export function serveFolder(root) {
  const server = createServer((req, res) => {
    void send(root, req, res);
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      done({ origin: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

async function send(root, req, res) {
  if ((req.url ?? '').startsWith('/api/tts')) {
    await ttsHandler(req, res);
    return;
  }
  if ((req.url ?? '').startsWith('/api/recon3d')) {
    await recon3dHandler(req, res);
    return;
  }
  const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  // 상위 폴더로 빠져나가지 못하게 막는다
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, safe);

  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, 'index.html');
    await stat(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없는 주소예요');
    return;
  }

  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}
