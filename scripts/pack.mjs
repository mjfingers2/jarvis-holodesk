// 사이트에서 내려받을 압축 파일을 만든다 (소스 전체, node_modules 빼고).
// 맥·윈도우 앱을 직접 빌드할 수 있게 desktop/ 과 아이콘도 넣는다.
import { mkdir, rm, cp } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'dist/download');
const stage = resolve(root, 'dist/.pack/jarvis-holodesk');

const INCLUDE = [
  'api', 'src', 'app', 'scripts', 'desktop',
  'public/mediapipe/wasm', 'public/manifest.webmanifest', 'public/sw.js', 'public/icons',
  'build/icon.icns', 'build/icon-1024.png', 'build/entitlements.mac.plist',
  'index.html', 'package.json', 'tsconfig.json', 'vite.config.ts', 'capacitor.config.ts', 'README.md', 'LICENSE',
];

await rm(resolve(root, 'dist/.pack'), { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await mkdir(outDir, { recursive: true });

for (const entry of INCLUDE) {
  try {
    await cp(resolve(root, entry), resolve(stage, entry), { recursive: true });
  } catch {
    console.log(`건너뜀: ${entry}`);
  }
}

await run('zip', ['-qr', resolve(outDir, 'jarvis-holodesk.zip'), 'jarvis-holodesk'], {
  cwd: resolve(root, 'dist/.pack'),
});
await rm(resolve(root, 'dist/.pack'), { recursive: true, force: true });
console.log('dist/download/jarvis-holodesk.zip 만듦');
