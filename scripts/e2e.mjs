// 진짜 브라우저에서 처음부터 끝까지 한 번 돌려 본다 (가짜 웹캠 사용).
// 깨우기 → 스캔 2번 → 합치기 → .glb 내려받기 까지 되는지 확인한다.
// 사용법: npm run dev 를 켜 둔 상태에서  node scripts/e2e.mjs [주소]
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('먼저 설치가 필요해요:  npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:5261/app/';
const browser = await chromium.launch({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  permissions: ['camera', 'microphone'],
});
const page = await context.newPage();
page.setDefaultTimeout(90000);

const errors = [];
page.on('console', (m) => {
  // XNNPACK 줄은 미디어파이프가 켜질 때 찍는 안내문이지 오류가 아니다.
  if (m.type() === 'error' && !m.text().includes('XNNPACK')) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));

const steps = [];
function check(name, ok, detail = '') {
  steps.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

await page.goto(url, { waitUntil: 'load' });
check('부팅 화면이 뜬다', await page.locator('#bootStart').isVisible());

await page.click('#bootStart');
await page.waitForSelector('#standby:not([hidden])', { timeout: 20000 });
check('깨우면 대기 모드로 들어간다', await page.locator('#standbySay').isVisible());
check('홀로데스크는 아직 안 열려 있다', await page.locator('#hud').isHidden());

// 대기 중에 "자비스" 하고 부르면 뭘 할지 되묻는다
await page.fill('#standbySay', '자비스');
await page.press('#standbySay', 'Enter');
await page.waitForTimeout(600);
const wakeAnswer = (await page.locator('#standbyLine').textContent()) ?? '';
check('이름을 부르면 되묻는다', wakeAnswer.trim().endsWith('?'), wakeAnswer.trim().slice(0, 40));

await page.fill('#standbySay', '홀로데스크 열어');
await page.press('#standbySay', 'Enter');
await page.waitForSelector('#hud:not([hidden])', { timeout: 20000 });
await page.waitForTimeout(6000);
check('말로 부르면 홀로데스크가 열린다', await page.locator('#status').isVisible());
check('웹캠이 붙는다', (await page.locator('#status').textContent())?.includes('ONLINE') === true,
  (await page.locator('#status').textContent()) ?? '');

// 소프트웨어 렌더링(CI·헤드리스)에서는 손 모델이 뜨는 데 10초 넘게 걸린다.
let fps = 0;
for (let i = 0; i < 40 && fps === 0; i++) {
  await page.waitForTimeout(500);
  fps = Number((await page.locator('#statFps').textContent()) ?? '0');
}
check('그리기 루프가 돈다', fps > 0, `${fps} fps`);

for (const n of [1, 2]) {
  await page.click('[data-cmd="스캔해"]');
  // 스캔은 3초를 센 뒤 모양을 만든다. 소프트웨어 렌더링에서는 1~2 fps 라 느려서,
  // 정해진 시간만 기다리지 않고 카드가 생길 때까지 지켜본다.
  let scans = 0;
  for (let i = 0; i < 40 && scans !== n; i++) {
    await page.waitForTimeout(500);
    scans = Number((await page.locator('#statScans').textContent()) ?? '0');
  }
  check(`스캔 ${n}번째가 카드로 남는다`, scans === n, `scans=${scans}`);
}

for (const [label, command, check2] of [
  ['장비를 몸에 맞춰 입는다', '드론 띄워줘', '#wearing'],
  ['잡담에 대답한다', '지금 몇시야', '#toast'],
]) {
  await page.fill('#say', command);
  await page.press('#say', 'Enter');
  await page.waitForTimeout(1200);
  const text = (await page.locator(check2).textContent()) ?? '';
  check(label, text.trim().length > 0, text.trim().slice(0, 40));
}

await page.click('[data-cmd="이제 합쳐보자"]');
await page.waitForTimeout(800);
const productName = (await page.locator('#result .name').textContent()) ?? '';
check('신제품 카드가 나온다', productName.length > 0, productName);

const downloadDir = await mkdtemp(join(tmpdir(), 'jarvis-'));
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
  page.click('[data-cmd="블렌더 열어줘"]'),
]);
let glbOk = false;
let glbDetail = '내려받기 없음';
if (download) {
  const file = join(downloadDir, 'out.glb');
  await download.saveAs(file);
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(file);
  glbOk = bytes.length > 100 && bytes.toString('ascii', 0, 4) === 'glTF';
  glbDetail = `${download.suggestedFilename()} · ${bytes.length} bytes`;
}
check('.glb 파일이 내려온다', glbOk, glbDetail);

await page.click('[data-cmd="홀로데스크 꺼줘"]');
await page.waitForTimeout(600);
check('끄면 대기 모드로 돌아온다', await page.locator('#standbySay').isVisible());
check('꺼도 자비스는 깨어 있다', await page.locator('#bootStart').isHidden());

await browser.close();

if (errors.length > 0) {
  console.log(`\n콘솔 에러 ${errors.length}개:`);
  for (const e of errors.slice(0, 10)) console.log('  ' + e);
}
const failed = steps.filter((s) => !s.ok).length;
console.log(`\n${steps.length - failed}/${steps.length} 통과`);
process.exit(failed > 0 || errors.length > 0 ? 2 : 0);
