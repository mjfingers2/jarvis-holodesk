/**
 * 홀로데스크를 조립하는 곳. 규칙 계산은 전부 core/ 안에 있고,
 * 여기서는 웹캠·화면·소리 같은 "바깥 세상"만 연결한다.
 */

import './style.css';
import { parseCommand, replyFor, type Intent } from './core/command';
import { addItem, applyPinch, createDesk, type Desk } from './core/desk';
import { readPinch, type HandPoint, type PinchState } from './core/pinch';
import { stackMeshes, type Mesh } from './core/mesh';
import { toGLB } from './core/glb';
import { makeProduct } from './core/product';
import { grabFrame, startCamera, stopCamera, type Camera } from './vision/camera';
import { createHandReader, type HandReader } from './vision/hands';
import { scanObject, type ScanResult } from './vision/scan';
import { createStage, type Stage } from './render/stage';
import { drawHud } from './ui/hud';
import { createVoice } from './voice';

const CYAN = 0x5fe3ff;
const GOLD = 0xffc761;

interface Scan {
  readonly id: string;
  label: string;
  readonly result: ScanResult;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} 가 없어요`);
  return node as T;
}

const boot = el('boot');
const bootLine = el('bootLine');
const bootStart = el<HTMLButtonElement>('bootStart');
const hud = el('hud');
const statusLabel = el('status');
const clock = el('clock');
const statHands = el('statHands');
const statScans = el('statScans');
const statFps = el('statFps');
const video = el<HTMLVideoElement>('cam');
const overlay = el<HTMLCanvasElement>('overlay');
const threeCanvas = el<HTMLCanvasElement>('three');
const toast = el('toast');
const cardsBox = el('cards');
const resultBox = el('result');
const sayForm = el<HTMLFormElement>('sayForm');
const sayInput = el<HTMLInputElement>('say');
const heard = el('heard');

const voice = createVoice();

let camera: Camera | null = null;
let hands: HandReader | null = null;
let stage: Stage | null = null;
let desk: Desk = createDesk(6);
let background: ImageData | null = null;
const scans: Scan[] = [];
let currentMesh: Mesh | null = null;
let currentName = '스캔 모델';
let pinch: PinchState | null = null;
let wasPinching = false;
let spinFrom: { x: number; y: number } | null = null;
let countdown: number | null = null;
let countdownTimer: number | null = null;
let frameId = 0;
let toastTimer = 0;

/* ───────── 부팅 ───────── */

const BOOT_LINES = [
  '전원 확인',
  '손 추적 모듈 연결',
  '음성 인식 준비',
  '홀로데스크 준비 완료',
];

bootStart.addEventListener('click', () => {
  void runBoot();
});

async function runBoot(): Promise<void> {
  bootStart.disabled = true;
  bootStart.textContent = '깨우는 중…';
  for (const line of BOOT_LINES) {
    bootLine.textContent = line;
    await wait(420);
  }
  say('wake');
  await openHolodesk();
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => window.setTimeout(done, ms));
}

/* ───────── 켜기 / 끄기 ───────── */

async function openHolodesk(): Promise<void> {
  boot.classList.add('gone');
  hud.hidden = false;
  statusLabel.textContent = 'HOLODESK · BOOTING';

  try {
    camera = await startCamera(video);
  } catch {
    showToast('웹캠을 못 켰어요. 브라우저에서 카메라를 허용해 주세요.');
    statusLabel.textContent = 'CAMERA · DENIED';
    statusLabel.classList.add('off');
    return;
  }

  // 손 모델은 몇 초 걸리니 기다리지 않고 먼저 화면을 띄운다.
  void createHandReader().then((reader) => {
    hands = reader;
    showToast(reader ? '손 추적 준비됐어요' : '손 추적을 못 켰어요. 마우스로 집어서 옮기세요.');
  });

  stage = createStage(threeCanvas);
  resize();
  window.addEventListener('resize', resize);
  overlay.parentElement?.addEventListener('pointermove', onPointer);
  overlay.parentElement?.addEventListener('pointerdown', onPointer);
  overlay.parentElement?.addEventListener('pointerup', onPointer);

  if (voice.supported) {
    voice.listen(onHeard);
    heard.textContent = '듣고 있어요…';
  } else {
    heard.textContent = '이 브라우저는 음성 인식이 없어요. 아래 칸에 적거나 단추를 누르세요.';
  }

  statusLabel.textContent = 'HOLODESK · ONLINE';
  statusLabel.classList.remove('off');
  say('open');

  await wait(700);
  captureBackground();
  loop(performance.now());
}

function closeHolodesk(): void {
  cancelAnimationFrame(frameId);
  window.removeEventListener('resize', resize);
  if (camera) stopCamera(video);
  hands?.close();
  stage?.dispose();
  voice.stop();
  camera = null;
  hands = null;
  stage = null;
  statusLabel.textContent = 'HOLODESK · OFFLINE';
  statusLabel.classList.add('off');
  hud.hidden = true;
  boot.classList.remove('gone');
  bootStart.disabled = false;
  bootStart.textContent = '다시 깨우기';
  bootLine.textContent = '홀로데스크를 껐어요';
  say('close');
}

/* ───────── 매 프레임 ───────── */

let lastFpsAt = 0;
let frames = 0;

function loop(now: number): void {
  frameId = requestAnimationFrame(loop);
  if (!camera) return;

  const raw = hands?.read(video, now) ?? [];
  // 화면은 거울이라 좌우를 뒤집어야 손이 보이는 자리와 맞는다.
  const mirrored = raw.map((hand) => hand.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }) as HandPoint));

  const first = mirrored[0];
  if (first) {
    pinch = readPinch(first, wasPinching);
    wasPinching = pinch.pinching;
    applyHand(pinch);
  } else if (pinch && !spinFrom) {
    pinch = null;
    wasPinching = false;
    desk = applyPinch(desk, { pinching: false, x: 0, y: 0, strength: 0 });
  }

  drawHud(overlay.getContext('2d') as CanvasRenderingContext2D, {
    width: overlay.width,
    height: overlay.height,
    hands: mirrored,
    pinch,
    desk,
    countdown,
  });

  statHands.textContent = String(mirrored.length);
  frames++;
  if (now - lastFpsAt > 500) {
    statFps.textContent = String(Math.round((frames * 1000) / (now - lastFpsAt)));
    frames = 0;
    lastFpsAt = now;
  }
  clock.textContent = new Date().toLocaleTimeString('ko-KR', { hour12: false });
}

/** 집고 있으면 칸을 옮기고, 빈 곳을 집었으면 3D 를 돌린다. */
function applyHand(state: PinchState): void {
  const before = desk.heldId;
  desk = applyPinch(desk, state);

  if (state.pinching && desk.heldId === null) {
    if (spinFrom) stage?.spin(state.x - spinFrom.x, state.y - spinFrom.y);
    spinFrom = { x: state.x, y: state.y };
  } else {
    spinFrom = null;
  }
  if (before === null && desk.heldId !== null) showToast('집었어요');
}

function onPointer(event: Event): void {
  if (hands) return; // 손 추적이 되면 마우스는 안 쓴다
  const e = event as PointerEvent;
  const rect = overlay.getBoundingClientRect();
  const state: PinchState = {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
    pinching: e.buttons === 1,
    strength: e.buttons === 1 ? 1 : 0,
  };
  pinch = state;
  wasPinching = state.pinching;
  applyHand(state);
}

function resize(): void {
  const rect = overlay.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio);
  overlay.width = Math.max(1, Math.round(rect.width * ratio));
  overlay.height = Math.max(1, Math.round(rect.height * ratio));
  stage?.resize();
}

/* ───────── 명령 ───────── */

function onHeard(said: string): void {
  heard.textContent = `들었어요: “${said.trim()}”`;
  run(parseCommand(said));
}

sayForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = sayInput.value;
  sayInput.value = '';
  if (text.trim() === '') return;
  onHeard(text);
});

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-cmd]')) {
  button.addEventListener('click', () => onHeard(button.dataset['cmd'] ?? ''));
}
el('rebg').addEventListener('click', () => {
  captureBackground();
  showToast('배경을 다시 찍었어요');
});

function run(intent: Intent): void {
  switch (intent) {
    case 'none':
      return;
    case 'wake':
      say('wake');
      return;
    case 'open':
      if (camera) showToast('이미 켜져 있어요');
      else void openHolodesk();
      return;
    case 'close':
      closeHolodesk();
      return;
    case 'scan':
      startScan();
      return;
    case 'merge':
      mergeScans();
      return;
    case 'export':
      exportGLB();
      return;
    case 'clear':
      clearAll();
      return;
  }
}

function say(intent: Intent): void {
  const line = replyFor(intent);
  if (line === '') return;
  showToast(line);
  voice.say(line);
}

function showToast(text: string): void {
  toast.textContent = text;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

/* ───────── 스캔 ───────── */

function captureBackground(): void {
  if (!camera) return;
  background = grabFrame(camera);
}

function startScan(): void {
  if (!camera || countdownTimer !== null) return;
  say('scan');
  countdown = 3;
  countdownTimer = window.setInterval(() => {
    countdown = (countdown ?? 1) - 1;
    if (countdown > 0) return;
    window.clearInterval(countdownTimer ?? 0);
    countdownTimer = null;
    window.setTimeout(() => {
      countdown = null;
      doScan();
    }, 350);
  }, 1000);
}

function doScan(): void {
  if (!camera) return;
  if (!background) {
    captureBackground();
    showToast('배경을 먼저 찍었어요. 물건을 들고 다시 “스캔해”.');
    return;
  }

  const result = scanObject(grabFrame(camera), background);
  if (!result) {
    showToast('물건을 못 찾았어요. 밝은 곳에서 배경과 다른 색 물건으로 해 보세요.');
    return;
  }

  const index = scans.length + 1;
  const scan: Scan = { id: `scan-${index}`, label: `SCAN ${String(index).padStart(2, '0')}`, result };
  scans.push(scan);

  desk = addItem(desk, {
    id: scan.id,
    label: scan.label,
    kind: 'scan',
    x: 0.16 + ((index - 1) % 3) * 0.1,
    y: 0.2,
  });

  currentMesh = result.mesh;
  currentName = scan.label;
  stage?.show(result.mesh, CYAN);
  renderCards();
  showToast(`${scan.label} 스캔 완료 — 점 ${result.mesh.positions.length / 3}개`);
}

function renderCards(): void {
  statScans.textContent = String(scans.length);
  if (scans.length === 0) {
    cardsBox.innerHTML = '<p class="empty">아직 없음. 물건을 들고 “스캔해”.</p>';
    return;
  }
  cardsBox.replaceChildren(
    ...scans.map((scan) => {
      const card = document.createElement('div');
      card.className = 'card';

      const img = document.createElement('img');
      img.src = scan.result.thumbnail;
      img.alt = scan.label;

      const body = document.createElement('div');
      const no = document.createElement('div');
      no.className = 'no';
      no.textContent = scan.label;
      const input = document.createElement('input');
      input.value = scan.label;
      input.setAttribute('aria-label', `${scan.label} 이름`);
      input.addEventListener('input', () => {
        scan.label = input.value;
      });
      body.append(no, input);

      card.append(img, body);
      card.addEventListener('click', () => {
        currentMesh = scan.result.mesh;
        currentName = scan.label;
        stage?.show(scan.result.mesh, CYAN);
      });
      return card;
    }),
  );
}

/* ───────── 합치기 / 내보내기 ───────── */

function mergeScans(): void {
  if (scans.length < 2) {
    showToast('스캔이 2개 있어야 합칠 수 있어요.');
    return;
  }
  say('merge');

  const bottom = scans[scans.length - 2];
  const top = scans[scans.length - 1];
  if (!bottom || !top) return;

  const merged = stackMeshes(bottom.result.mesh, top.result.mesh, 0.02);
  const product = makeProduct(bottom.label, top.label);

  currentMesh = merged;
  currentName = product.name;
  stage?.show(merged, GOLD);

  desk = addItem(desk, { id: 'result', label: product.name, kind: 'result', x: 0.82, y: 0.22 });

  const name = document.createElement('p');
  name.className = 'name';
  name.textContent = product.name;
  const steps = document.createElement('ol');
  for (const step of product.steps) {
    const li = document.createElement('li');
    li.textContent = step.replace(/^\d+\s·\s/, '');
    steps.append(li);
  }
  resultBox.replaceChildren(name, steps);
}

function exportGLB(): void {
  if (!currentMesh || currentMesh.positions.length === 0) {
    showToast('먼저 스캔하거나 합쳐 주세요.');
    return;
  }
  say('export');

  const isResult = currentName !== '' && desk.items.some((it) => it.kind === 'result' && it.label === currentName);
  const glb = toGLB(currentMesh, currentName, isResult ? [0.95, 0.72, 0.28] : [0.37, 0.82, 1]);
  const url = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${currentName.replace(/[\\/:*?"<>|]/g, '_')}.glb`;
  link.click();
  URL.revokeObjectURL(url);
  showToast('블렌더에서 파일 → 가져오기 → glTF 2.0 으로 여세요.');
}

function clearAll(): void {
  scans.length = 0;
  desk = createDesk(6);
  currentMesh = null;
  currentName = '스캔 모델';
  stage?.show(null, CYAN);
  renderCards();
  resultBox.innerHTML = '<p class="empty">스캔 2개를 모으면 합칠 수 있어요.</p>';
  say('clear');
}
