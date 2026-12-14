/**
 * 자비스를 조립하는 곳. 규칙 계산은 전부 core/ 안에 있고,
 * 여기서는 웹캠·화면·소리 같은 "바깥 세상" 만 연결한다.
 *
 * 상태는 셋이다.
 *  1) 잠듦   — "자비스 깨우기" 를 누르기 전
 *  2) 대기   — 자비스는 깨어 귀를 열고 있지만 홀로데스크는 안 떠 있다 (awake && !camera)
 *  3) 홀로데스크 — 작업대가 떠 있다 (camera !== null)
 * 홀로데스크를 닫아도 2) 로 돌아갈 뿐, 자비스는 계속 듣는다.
 */

import './style.css';
import { needsHolodesk, replyFor, WHEEL_ITEMS, type Intent } from './core/command';
import { react } from './core/brain';
import { greet, idleRemark, wakeLine, type Mood } from './core/banter';
import { fitGear, type FaceBox, type Gear } from './core/gear';
import { addItem, applyPinch, createDesk, removeItem, type Desk } from './core/desk';
import { readPinch, type HandPoint, type PinchState } from './core/pinch';
import { readTwoHands, twoHandDelta, type TwoHandState } from './core/gesture';
import { emptyPoseState, trackPose, type HandAction, type HandPose, type PoseState } from './core/handpose';
import {
  createTransform,
  dragTransform,
  moveTransform,
  placeTransform,
  scaleTransform,
  stepTransform,
  type Transform,
} from './core/transform';
import { aimWheel, noWheel, openWheel, pickWheel, type Wheel } from './core/wheel';
import { measure, type Size } from './core/measure';
import { measureBody, MATERIALS, type Body } from './core/volume';
import { measureMotion, sampleHand, type HandSample, type Motion } from './core/telemetry';
import { hearClap, hushClaps, noClaps, type ClapState } from './core/clap';
import { buildCornerHud, type MachineTelemetry } from './core/cornerHud';
import { pickSharpestFrame, readLight, type Light } from './core/imagestats';
import { extractObject, type DepthMap } from './core/silhouette';
import { createSmoother, smoothFace, smoothHands } from './core/smooth';
import { bakeParts, stackPlan, type Part } from './core/mesh';
import { toGLB } from './core/glb';
import { makeProduct } from './core/product';
import { grabFrame, startCamera, stopCamera, type Camera } from './vision/camera';
import { createHandReader, type HandReader } from './vision/hands';
import { captureView, reconstructReal3D, scanObject, type ScanResult } from './vision/scan';
import { createDepthReader, type DepthReader } from './vision/depth';
import { createFaceReader, type FaceReader } from './vision/face';
import { createObjectSegmenter, type ObjectSegmenter } from './vision/segmenter';
import { grabScreen } from './vision/screen';
import { createMicMeter, type MicMeter } from './vision/mic';
import { loadWeather, type Weather } from './weather';
import { askJarvis, hasKey, setKey } from './ask';
import {
  hideDesktopWindow,
  isDesktop,
  onDesktopVoice,
  quitDesktopApp,
  readMachineTelemetry,
  runJob,
  saveContacts,
  setDesktopOverlay,
  setDesktopPassthrough,
  setDesktopSpeaking,
  tellDesktopReady,
} from './desktopBridge';
import { createStage, type Stage, type ViewMode, type ViewOptions } from './render/stage';
import type { GearView } from './render/gearLayer';
import { drawHud, type ScanPreview } from './ui/hud';
import { drawInstruments, type Readout } from './ui/instruments';
import { createVoice } from './voice';
import { isNativeApp, startNativeListening } from './mobileVoice';
import { keepScreenAwake } from './wakeLock';

const CYAN = 0x5fe3ff;
const GOLD = 0xffc761;
/** 집은 채로 이만큼 가만히 있으면 둥근 메뉴가 뜬다 (밀리초) */
const WHEEL_HOLD_MS = 600;
/** 그 사이 손이 이보다 많이 움직이면 메뉴 대신 돌리기로 본다 */
const WHEEL_STILL = 0.035;

interface Scan {
  readonly id: string;
  label: string;
  result: ScanResult;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} 가 없어요`);
  return node as T;
}

const boot = el('boot');
const bootLine = el('bootLine');
const bootStart = el<HTMLButtonElement>('bootStart');
const bootNote = el('bootNote');
const bootStage = el('bootStage');
const room = el<HTMLVideoElement>('room');
const roomTint = el('roomTint');
const standby = el('standby');
const standbyLine = el('standbyLine');
const standbyForm = el<HTMLFormElement>('standbyForm');
const standbySay = el<HTMLInputElement>('standbySay');
const standbyHeard = el('standbyHeard');
const cornerTL = el('cornerTL');
const cornerTR = el('cornerTR');
const cornerBL = el('cornerBL');
const cornerBR = el('cornerBR');
const railL = el('railL');
const railR = el('railR');
const hudTopCenter = el('hudTopCenter');
const hudBottomCenter = el('hudBottomCenter');
const gridNW = el('gridNW');
const gridNE = el('gridNE');
const gridSW = el('gridSW');
const gridSE = el('gridSE');
const centerTop = el('centerTop');
const centerMaker = el('centerMaker');
const centerSub = el('centerSub');
const standbyHideBtn = el<HTMLButtonElement>('standbyHideBtn');
const standbyQuitBtn = el<HTMLButtonElement>('standbyQuitBtn');
const hud = el('hud');
const statusLabel = el('status');
const clock = el('clock');
const statHands = el('statHands');
const statScans = el('statScans');
const statFps = el('statFps');
const statMode = el('statMode');
const statSize = el('statSize');
const refInput = el<HTMLInputElement>('refmm');
const wearingLabel = el('wearing');
const keyForm = el<HTMLFormElement>('keyForm');
const keyInput = el<HTMLInputElement>('key');
const keyState = el('keyState');
const contactsInput = el<HTMLTextAreaElement>('contacts');
const materialSelect = el<HTMLSelectElement>('material');
const sweep = el('sweep');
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

/** 자비스가 깨어 귀를 열고 있나 (홀로데스크가 떠 있는지와는 별개) */
let awake = false;
let booting = false;
let lastClapTriggeredAt = -9999;
/** 작업대 화면 리스너를 이미 걸었나 (다시 열 때 겹쳐 붙지 않게) */
let stageBound = false;
/** 뒤에 깔아 둔 방(웹캠). 대기 모드와 홀로데스크가 같은 화면 하나를 나눠 쓴다. */
let roomCam: Camera | null = null;
/** 박수 소리를 세는 중인 상태 */
let clapState: ClapState = noClaps();
let clapTimer = 0;
let wokeAt = 0;
let cornerTimer = 0;
let machineTimer = 0;
let identityTimer = 0;
let hideStageTimer = 0;
let passthroughOn: boolean | null = null;
let machineInfo: MachineTelemetry | null = null;
/** 자비스가 말한 직후 잔향이 마이크로 되들어오는 시간(ms) */
let ignoreMicUntil = 0;
let lastDesktopSpeaking = false;
/** 말을 시작하자마자 소리가 나기 전까지의 틈 — 이 사이에 제 목소리를 남의 말로 듣지 않게 붙잡아 둔다 */
let speakHoldUntil = 0;
let camera: Camera | null = null;
let hands: HandReader | null = null;
let faces: FaceReader | null = null;
let depthReader: DepthReader | null = null;
let objectSegmenter: ObjectSegmenter | null = null;
let bgDepth: DepthMap | null = null;
let face: FaceBox | null = null;
let latestHands: HandPoint[][] = [];
/** 지금 착용 중인 장비들 */
const worn = new Map<string, Gear>();
let lastHeardAt = performance.now();
let thinking = false;
let mic: MicMeter | null = null;
let weather: Weather | null = null;
let lastSample: HandSample | null = null;
let motion: Motion = measureMotion(null, null, 0);
let light: Light = readLight({ data: new Uint8ClampedArray(0), width: 0, height: 0 });
let body: Body | null = null;
let lightTick = 0;
/** 얼굴은 매 프레임 찾을 만큼 급하지 않다. 0.1초마다면 충분하고 훨씬 가볍다. */
let faceCheckedAt = 0;
/** 아이폰 앱에서 듣기를 멈추는 함수 */
let stopNativeEars: (() => void) | null = null;
// 휴대폰에서 화면이 꺼지면 마이크도 같이 놓아 버려서, 쓰는 동안은 깨워 둔다.
let releaseScreen: (() => void) | null = null;
let stage: Stage | null = null;
let desk: Desk = createDesk(6);
let background: ImageData | null = null;
const scans: Scan[] = [];
let currentParts: readonly Part[] | null = null;
let currentName = '스캔 모델';
let currentColor = CYAN;

let transform: Transform = createTransform();
let view: ViewOptions = { mode: 'solid', explode: 0, clip: null };
let wheel: Wheel = noWheel();
let sectionOn = false;
let measured: Size | null = null;

let pinch: PinchState | null = null;
/** 손 추적이 없을 때 쓰는 마우스 커서 */
let mousePinch: PinchState | null = null;
/** 둥근 메뉴를 집어서 열었나 (말로 열었으면 손을 떼도 안 닫힌다) */
let wheelFromPinch = false;
let wasPinching = false;
let wasPinchingB = false;
let twoHandBefore: TwoHandState = readTwoHands(null, null);
let poseState: PoseState = emptyPoseState();
let poseNow: HandPose = poseState.pose;
let dragFrom: { x: number; y: number } | null = null;
let grabFrom: { x: number; y: number; size: number } | null = null;
let mousePanFrom: { x: number; y: number } | null = null;
const smoother = createSmoother();
let holdAt = 0;
let holdFrom = { x: 0, y: 0 };
let countdown: number | null = null;
let countdownTimer: number | null = null;
let previewCheckedAt = 0;
let previewBg: ImageData | null = null;
let scanPreview: ScanPreview | null = null;
let scanAim: { x: number; y: number } | null = null;
let frameId = 0;
let toastTimer = 0;
let lastFrameAt = 0;

/* ───────── 부팅 ───────── */

const BOOT_LINES = ['전원 확인', '음성 인식 준비', '명령 체계 연결', '자비스 대기 준비 완료'];

bootStart.addEventListener('click', () => {
  void runBoot();
});

/** 화면을 한 번 쓸고 지나가는 빛. 깨어날 때마다 돈다. */
function playSweep(): void {
  sweep.classList.remove('run');
  void sweep.offsetWidth; // 애니메이션을 처음부터 다시 돌리려면 한 번 읽어야 한다
  sweep.classList.add('run');
  chirp();
}

/** 짧은 신호음. 영화에서 장비가 켜질 때 나는 소리 느낌. */
function chirp(): void {
  try {
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, audio.currentTime);
    osc.frequency.exponentialRampToValueAtTime(2200, audio.currentTime + 0.18);
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.09, audio.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.42);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.45);
    window.setTimeout(() => void audio.close(), 700);
  } catch {
    /* 소리를 못 내도 화면은 돈다 */
  }
}

// 맥 앱: 어디서든 "자비스" 나 박수 두 번이면 창이 앞으로 나오고 화면이 쓸려 바뀐다.
if (isDesktop()) {
  // 맥에서는 투명 오버레이라 뒤의 내 화면이 비쳐야 한다 — 검은 배경판을 깐 채로 두지 않는다.
  document.documentElement.classList.add('on-mac');
  bootLine.textContent = '“자비스” 하고 부르거나 박수 두 번, 또는 아래를 누르세요';
  window.setInterval(() => {
    const sp = voice.speaking() || performance.now() < speakHoldUntil;
    if (sp !== lastDesktopSpeaking) {
      lastDesktopSpeaking = sp;
      setDesktopSpeaking(sp);
    }
  }, 80);
}

onDesktopVoice(
  (said) => {
    if (!awake) {
      playSweep();
      void runBoot();
    } else {
      answerCall();
    }
    const rest = said.replace(/자비스|쟈비스|자비쓰|저비스|차비스|jarvis|[.,!?]/gi, '').trim();
    if (rest.length > 1) window.setTimeout(() => onHeard(rest, false), 950);
  },
  (said) => {
    if (!awake) {
      const sq = said.toLowerCase().replace(/\s+/g, '');
      if (['꺼줘', '종료', '끝내', '닫아'].some((w) => sq.includes(w))) {
        quitDesktopApp(`말: ${said}`);
      }
      return;
    }
    onHeard(said, true);
  },
  (partial) => {
    if (awake && !voice.speaking() && performance.now() >= ignoreMicUntil) {
      setHeard(`듣는 중: “${partial}”…`);
    }
  },
  () => {
    triggerClapCall();
  },
);

async function runBoot(): Promise<void> {
  if (booting || awake) return;
  booting = true;
  bootStart.disabled = true;
  bootStart.textContent = '깨우는 중…';
  // 맥 앱은 부르면 곧바로 떠야 한다 — 부팅 글귀 연출과 긴 인사는 웹에서만 한다.
  const quick = isDesktop();
  const opening = quick ? replyFor('wake') : `${greet(moodNow(), Math.random())} 무엇을 도와드릴까요?`;
  voice.warmup?.([opening, replyFor('wake'), replyFor('open'), replyFor('scan')]);
  if (!quick) {
    for (const line of BOOT_LINES) {
      bootLine.textContent = line;
      await wait(160);
    }
  }
  booting = false;
  await wakeUp(opening);
}

/**
 * 자비스를 깨운다. 홀로데스크는 아직 안 연다 —
 * 처음 큰 화면이 잠깐 보였다가 삭 걷히며 원래 화면 + 네 모서리 파란 글자 대기 모드로 간다.
 */
async function wakeUp(opening: string): Promise<void> {
  awake = true;
  wokeAt = performance.now();
  bootStart.hidden = true;
  bootNote.hidden = true;
  bootLine.textContent = '대기 중 · 듣고 있습니다';
  startEars();
  startClapEars();
  startCornerTicker();
  if (!weather) {
    void loadWeather().then((report) => {
      weather = report;
    });
  }
  // 맥 앱은 투명 창 뒤로 원래 내 화면이 그대로 비치므로 웹캠 배경을 덮지 않는다.
  if (!isDesktop()) await showRoom();
  playSweep();
  dismissIdentity();
  speak(opening);
}

/**
 * 웹캠으로 방을 비춰 모든 화면 뒤에 깐다.
 * 홀로데스크도 같은 화면 하나를 나눠 쓴다 — 카메라를 두 번 켜지 않는다.
 */
async function showRoom(): Promise<void> {
  if (roomCam) return;
  room.hidden = false;
  roomTint.hidden = false;
  try {
    roomCam = await startCamera(room);
  } catch {
    // 카메라를 못 켜도 자비스는 돈다. 배경 없이 어두운 화면 그대로 쓴다.
    room.hidden = true;
    roomTint.hidden = true;
    return;
  }
  video.srcObject = room.srcObject;
  void video.play().catch(() => undefined);
  room.classList.add('on');
}

/** 큰 J.A.R.V.I.S. 화면을 사방 모서리로 삭 걷어 내고, 가운데 원래 화면을 비운다. */
function dismissIdentity(): void {
  window.clearTimeout(identityTimer);
  window.clearTimeout(hideStageTimer);
  boot.classList.remove('calling');
  boot.classList.add('clear');
  renderCornerHud();
  standby.hidden = false;
  void standby.offsetWidth; // 숨겨 둔 것을 다시 띄울 때 전환이 돌게 한 번 읽어 준다
  standby.classList.remove('hushed');
  bootStage.classList.remove('in');
  bootStage.classList.add('away');
  syncDesktopSurface();
  hideStageTimer = window.setTimeout(() => {
    bootStage.hidden = true;
    bootStage.classList.remove('away');
    syncDesktopSurface();
  }, 480);
}

/**
 * 이름을 부를 때마다: 큰 J.A.R.V.I.S. 호출 화면이 딱 떠올랐다가
 * 잠시 뒤 양옆·위아래·네 모서리 파란 글자로 삭 걷히며 원래 화면이 드러난다.
 */
function flashIdentity(): void {
  window.clearTimeout(identityTimer);
  window.clearTimeout(hideStageTimer);
  boot.classList.remove('clear');
  boot.classList.add('calling');
  bootLine.textContent = 'J.A.R.V.I.S. · 호출 응답';
  standby.classList.add('hushed');
  bootStage.hidden = false;
  bootStage.classList.remove('away');
  void bootStage.offsetWidth; // 애니메이션을 처음부터 다시 돌리려면 한 번 읽어야 한다
  bootStage.classList.add('in');
  syncDesktopSurface();
  identityTimer = window.setTimeout(dismissIdentity, 920);
}

/** 투명 화면 전체(상·중·하·좌·우·안쪽 섹터·정중앙 MJ KANG 표시)의 파란 글자를 갱신한다. */
function renderCornerHud(): void {
  const now = new Date();
  const data = buildCornerHud({
    uptimeMs: wokeAt > 0 ? performance.now() - wokeAt : 0,
    clockText: now.toLocaleTimeString('ko-KR', { hour12: false }),
    dateText: now.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }),
    soundLevel: mic?.level() ?? 0,
    scansCount: scans.length,
    wearingCount: worn.size,
    weatherLabel: weather?.label ?? null,
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    desktop: isDesktop(),
    machine: machineInfo,
  });
  cornerTL.textContent = data.topLeft.join('\n');
  hudTopCenter.textContent = data.topCenter;
  cornerTR.textContent = data.topRight.join('\n');
  cornerBL.textContent = data.bottomLeft.join('\n');
  hudBottomCenter.textContent = data.bottomCenter;
  cornerBR.textContent = data.bottomRight.join('\n');
  railL.textContent = data.leftRail.join('\n');
  railR.textContent = data.rightRail.join('\n');
  gridNW.textContent = data.innerGrid[0];
  gridNE.textContent = data.innerGrid[1];
  gridSW.textContent = data.innerGrid[2];
  gridSE.textContent = data.innerGrid[3];
  centerTop.textContent = data.centerTop;
  centerMaker.textContent = data.centerMaker;
  centerSub.textContent = data.centerSub;
}

function refreshMachine(): void {
  void readMachineTelemetry().then((info) => {
    machineInfo = info;
  });
}

function startCornerTicker(): void {
  refreshMachine();
  if (machineTimer === 0) {
    machineTimer = window.setInterval(() => {
      if (awake && hud.hidden) refreshMachine();
    }, 3000);
  }
  if (cornerTimer !== 0) return;
  renderCornerHud();
  cornerTimer = window.setInterval(() => {
    if (awake && hud.hidden) renderCornerHud();
  }, 90);
}

/**
 * 대기 모드일 때는 가운데 배경을 투명하게 비워 원래 화면이 보이게 하고,
 * 맥 앱에서는 가운데 빈 영역의 마우스 클릭도 원래 내 창으로 통과시킨다.
 */
function syncDesktopSurface(overHit = false): void {
  const hudHidden = Boolean(hud.hidden);
  const clear = awake && hudHidden && boot.classList.contains('clear');
  document.documentElement.classList.toggle('standby-clear', clear);
  if (!isDesktop()) return;
  setDesktopOverlay(awake && hudHidden);
  const wantPassthrough =
    clear && Boolean(bootStage.hidden) && !overHit && document.activeElement !== standbySay;
  if (passthroughOn !== wantPassthrough) {
    passthroughOn = wantPassthrough;
    setDesktopPassthrough(wantPassthrough);
  }
}

if (isDesktop()) {
  window.addEventListener('mousemove', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    syncDesktopSurface(Boolean(target?.closest('[data-hit]')));
  });
  standbySay.addEventListener('focus', () => syncDesktopSurface(true));
  standbySay.addEventListener('blur', () => syncDesktopSurface(false));
}

/** 귀를 연다. 기기에 맞는 음성 인식을 골라 쓰고, 한 번 열면 계속 듣는다. */
function startEars(): void {
  if (!releaseScreen) releaseScreen = keepScreenAwake();
  if (stopNativeEars) return;
  if (isDesktop()) {
    // 맥 앱은 전용 음성 인식기(jarvis-listen)가 계속 듣고 있으므로 깨지는 웹 인식기를 겹쳐 켜지 않는다.
    setHeard('듣는 중… “자비스” 하고 부르거나 박수 두 번.');
    return;
  }
  if (isNativeApp()) {
    setHeard('듣는 중… “자비스” 하고 부르거나 박수 두 번.');
    void startNativeListening((said) => onHeard(said, true)).then((stop) => {
      stopNativeEars = stop;
      if (!stop) setHeard('음성 인식 권한이 없어요. 아래 칸에 적거나 단추를 누르세요.');
    });
  } else if (voice.supported) {
    voice.listen((said) => onHeard(said, true));
    setHeard('듣고 있어요… “자비스” 하고 부르거나 박수 두 번.');
  } else {
    setHeard('이 브라우저는 음성 인식이 없어요. 박수 두 번으로 부르거나, 아래 칸에 적으세요.');
  }
}

/**
 * 박수 두 번을 듣는다. 말을 못 알아듣는 곳에서도 이걸로 자비스를 부를 수 있다.
 * 소리 세기는 초당 60번쯤 봐야 짧은 "짝" 을 놓치지 않는다.
 */
function triggerClapCall(): void {
  const now = performance.now();
  if (voice.speaking() || now < ignoreMicUntil) return;
  if (now - lastClapTriggeredAt < 1500) return;
  lastClapTriggeredAt = now;
  clapState = hushClaps(clapState, now, 1500);
  lastHeardAt = now;
  if (!awake) {
    setHeard('박수 두 번 — 자비스 호출');
    playSweep();
    void runBoot();
    return;
  }
  // 맥 앱에서는 박수가 스위치다 — 떠 있을 때 또 치면 화면을 치운다.
  // 완전히 끝내지 않고 숨기는 이유: 박수를 잘못 들었을 때 앱이 죽어 버리면 되살아나는 데 몇 초가 걸리지만,
  // 숨긴 것은 "자비스" 한 마디에 그 자리에서 다시 뜬다. 완전 종료는 "자비스 꺼줘" 나 ✕ 종료 로 한다.
  // 켜지자마자(5초 안)는 안 치운다 — 켤 때 난 소리나 제 깨어나는 소리에 바로 사라지지 않게.
  if (isDesktop()) {
    if (performance.now() - wokeAt < 5000) return;
    setHeard('박수 두 번 — 화면 치움');
    playSweep();
    window.setTimeout(hideDesktopWindow, 220);
    return;
  }
  setHeard('박수 두 번 — 자비스 호출');
  answerCall();
}

function startClapEars(): void {
  if (clapTimer !== 0) return;
  void createMicMeter().then((meter) => {
    mic = meter;
    if (!meter || clapTimer !== 0) return;
    clapTimer = window.setInterval(() => {
      const now = performance.now();
      // 자비스가 말하는 동안에는 제 목소리를 박수로 오해하지 않게 귀를 막는다.
      if (voice.speaking() || now < ignoreMicUntil) {
        if (voice.speaking()) ignoreMicUntil = now + 450;
        clapState = hushClaps(clapState, now, 450);
        return;
      }
      // 맥 앱에서는 맥 listener 가 박수를 판단한다 — 두 귀가 같은 소리를 두 번 세지 않게.
      if (isDesktop()) return;
      const read = hearClap(clapState, meter.level(), now);
      clapState = read.state;
      if (read.doubled) {
        triggerClapCall();
      }
    }, 16);
  });
}

/** "자비스" 하고 불렀을 때(또는 박수 두 번) 자비스가 보이는 반응. */
function answerCall(): void {
  playSweep();
  if (hud.hidden) flashIdentity();
  speak(wakeLine(moodNow(), Math.random()));
}

/** 마이크 상태 한 줄. 대기 화면과 홀로데스크 양쪽에 같이 띄운다. */
function setHeard(text: string): void {
  heard.textContent = text;
  standbyHeard.textContent = text;
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => window.setTimeout(done, ms));
}

/* ───────── 켜기 / 끄기 ───────── */

/** @param openingLine 열면서 할 한마디. '' 면 아무 말도 안 한다. */
async function openHolodesk(openingLine?: string): Promise<void> {
  window.clearTimeout(identityTimer);
  window.clearTimeout(hideStageTimer);
  bootStage.hidden = true;
  bootStage.classList.remove('in', 'away');
  playSweep();
  boot.classList.add('gone');
  standby.hidden = true;
  hud.hidden = false;
  syncDesktopSurface();
  statusLabel.textContent = 'HOLODESK · BOOTING';

  try {
    // 대기 중에 이미 켜 둔 방 화면을 그대로 넘겨받는다. 없으면 그때 켠다.
    await showRoom();
    camera = roomCam ? { video, width: roomCam.width, height: roomCam.height } : await startCamera(video);
    room.hidden = true;
    roomTint.hidden = true;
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
  void createFaceReader().then((reader) => {
    faces = reader;
  });
  void createObjectSegmenter().then((seg) => {
    objectSegmenter = seg;
  });
  void createDepthReader().then(async (reader) => {
    depthReader = reader;
    if (!reader) return;
    showToast('AI 깊이 스캔 준비됐어요 — 이제 실제 앞뒤 깊이까지 재요');
    if (background) bgDepth = await reader.read(background);
  });
  void loadWeather().then((report) => {
    weather = report;
  });

  stage = createStage(threeCanvas);
  stage.setView(view);
  resize();
  if (!stageBound) {
    stageBound = true;
    window.addEventListener('resize', resize);
    const parent = overlay.parentElement;
    parent?.addEventListener('pointermove', onPointer);
    parent?.addEventListener('pointerdown', onPointer);
    parent?.addEventListener('pointerup', onPointer);
    parent?.addEventListener('contextmenu', (e) => e.preventDefault());
    parent?.addEventListener('wheel', onWheelZoom, { passive: false });
  }

  if (!isDesktop()) {
    contactsInput.placeholder = '앱에서만 전화를 걸 수 있어요\n민수=01012345678';
  }
  startEars();

  statusLabel.textContent = 'HOLODESK · ONLINE';
  statusLabel.classList.remove('off');
  speak(openingLine ?? replyFor('open'));

  await wait(700);
  captureBackground();
  lastFrameAt = performance.now();
  loop(lastFrameAt);
}

function closeHolodesk(): void {
  cancelAnimationFrame(frameId);
  hands?.close();
  faces?.close();
  depthReader?.close();
  objectSegmenter?.close();
  stage?.dispose();
  // 귀도 방 화면도 그대로 둔다. 작업대만 닫고 자비스는 계속 대기한다.
  camera = null;
  if (roomCam && !isDesktop()) {
    room.hidden = false;
    roomTint.hidden = false;
    void room.play().catch(() => undefined);
  }
  hands = null;
  depthReader = null;
  objectSegmenter = null;
  scanAim = null;
  bgDepth = null;
  stage = null;
  statusLabel.textContent = 'HOLODESK · OFFLINE';
  statusLabel.classList.add('off');
  hud.hidden = true;
  boot.classList.remove('gone', 'calling');
  boot.classList.add('clear');
  renderCornerHud();
  standby.hidden = false;
  standby.classList.remove('hushed');
  bootLine.textContent = '대기 중 · 듣고 있습니다';
  syncDesktopSurface();
  say('close');
}

/* ───────── 매 프레임 ───────── */

let lastFpsAt = 0;
let frames = 0;

function loop(now: number): void {
  frameId = requestAnimationFrame(loop);
  if (!camera) return;
  const dt = Math.min(0.1, (now - lastFrameAt) / 1000);
  lastFrameAt = now;

  const raw = hands?.read(video, now) ?? [];
  // 화면은 거울이라 좌우를 뒤집어야 손이 보이는 자리와 맞는다.
  const mirrored = raw.map((hand) => hand.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }) as HandPoint));
  const smooth = smoothHands(smoother, mirrored, now);
  latestHands = smooth;

  const handA = smooth[0];
  const handB = smooth[1];
  const pinchA = handA ? readPinch(handA, wasPinching) : mousePinch;
  const pinchB = handB ? readPinch(handB, wasPinchingB) : null;
  wasPinching = pinchA?.pinching ?? false;
  wasPinchingB = pinchB?.pinching ?? false;
  pinch = pinchA;

  const poseRead = trackPose(poseState, handA ?? [], now);
  poseState = poseRead.state;
  poseNow = poseRead.pose;

  const twoHand = readTwoHands(pinchA, pinchB);
  const grabbing = poseNow.shape === 'fist' && !twoHand.active && !wheel.open;
  if (poseRead.action && !twoHand.active) runGesture(poseRead.action);
  if (wheel.open && !wheelFromPinch) {
    grabFrom = null;
    aimAndPick(pinchA);
  } else if (twoHand.active) {
    grabFrom = null;
    const delta = twoHandDelta(twoHandBefore, twoHand);
    transform = scaleTransform(transform, delta.scale);
    transform = dragTransform(transform, delta.twist, 0, dt);
    releaseSingleHand();
  } else if (grabbing) {
    // 주먹을 쥐고 움직이면 내 방 공간 안에서 홀로그램을 원하는 자리(좌우·상하·앞뒤)로 옮겨 띄운다.
    if (grabFrom) {
      transform = moveTransform(
        transform,
        (poseNow.x - grabFrom.x) * 2.4,
        -(poseNow.y - grabFrom.y) * 1.8,
        (poseNow.size - grabFrom.size) * 4.2,
      );
    }
    grabFrom = { x: poseNow.x, y: poseNow.y, size: poseNow.size };
    releaseSingleHand(false);
  } else if (pinchA) {
    grabFrom = null;
    applyOneHand(pinchA, now, dt);
  } else {
    grabFrom = null;
    releaseSingleHand();
  }
  twoHandBefore = twoHand;

  if (sectionOn && pinchA) view = { ...view, clip: clamp01(1 - pinchA.y) };

  if (faces && now - faceCheckedAt > 90) {
    faceCheckedAt = now;
    face = smoothFace(smoother, faces.read(video, now), now);
    stage?.setViewer(face);
  }
  stage?.showGear(gearViews(handA ?? null));

  const idle = !grabbing && !twoHand.active && !(pinchA?.pinching ?? false);
  transform = stepTransform(transform, dt, idle && !wheel.open);
  stage?.apply(transform);
  stage?.setView(view);

  if (countdown !== null && now - previewCheckedAt > 200) {
    previewCheckedAt = now;
    const scale = 0.28;
    if (background && (!previewBg || previewBg.width !== Math.max(1, Math.round(camera.width * scale)))) {
      previewBg = downscaleFrame(background, camera, scale);
    }
    const probe = grabFrame(camera, scale);
    const cut =
      objectSegmenter?.segmentObject(probe, {
        hands: smooth,
        face,
        background: previewBg,
        aim: scanAim,
        rows: 16,
      }) ??
      (previewBg && probe.width === previewBg.width && probe.height === previewBg.height
        ? extractObject(probe, previewBg, { rows: 16, hands: smooth, face })
        : null);

    scanPreview = cut
      ? {
          box: {
            x0: cut.box.x0 / cut.width,
            y0: cut.box.y0 / cut.height,
            x1: (cut.box.x1 + 1) / cut.width,
            y1: (cut.box.y1 + 1) / cut.height,
          },
          mask: { data: cut.mask, width: cut.width, height: cut.height },
          aim: scanAim,
        }
      : { box: null, aim: scanAim };
  } else if (countdown === null) {
    scanPreview = null;
  }

  drawHud(overlay.getContext('2d') as CanvasRenderingContext2D, {
    width: overlay.width,
    height: overlay.height,
    hands: smooth,
    pinch,
    desk,
    countdown,
    scanPreview,
    wheel: wheel.open ? wheel : null,
    wheelItems: WHEEL_ITEMS,
    sizeLabel: measured?.label ?? null,
    cut: view.clip,
  });

  // 손 움직임·밝기는 매 프레임, 밝기는 조금 띄엄띄엄 (비싸서)
  const sample = sampleHand(handA ?? null, pinchA);
  motion = measureMotion(lastSample, sample, dt, motion.speedCmS);
  lastSample = sample;
  if (camera && ++lightTick % 20 === 0) {
    light = readLight(grabFrame(camera, 0.18));
    stage?.setRoomLight(light.brightness, light.kelvin);
  }

  drawInstruments(overlay.getContext('2d') as CanvasRenderingContext2D, {
    width: overlay.width,
    height: overlay.height,
    left: leftReadouts(),
    right: rightReadouts(smooth.length),
    bottom: bottomReadouts(),
  });

  statHands.textContent = String(smooth.length);
  frames++;
  if (now - lastFpsAt > 500) {
    statFps.textContent = String(Math.round((frames * 1000) / (now - lastFpsAt)));
    frames = 0;
    lastFpsAt = now;
  }
  clock.textContent = new Date().toLocaleTimeString('ko-KR', { hour12: false });
}

function leftReadouts(): readonly Readout[] {
  return [
    { label: 'SPEED', value: motion.visible ? `${motion.speedCmS.toFixed(0)} cm/s` : '—', fill: motion.speedCmS / 250 },
    { label: 'ACCEL', value: motion.visible ? `${motion.accelCmS2.toFixed(0)} cm/s²` : '—' },
    { label: 'RANGE', value: motion.visible ? `${motion.distanceCm.toFixed(0)} cm` : '—', fill: motion.distanceCm / 120 },
    { label: 'GRIP', value: motion.visible ? `${motion.grip}%` : '—', fill: motion.grip / 100 },
  ];
}

function rightReadouts(handCount: number): readonly Readout[] {
  const sound = mic?.level() ?? 0;
  return [
    { label: 'LIGHT', value: light.brightness > 0 ? `${light.brightness}%` : '—', fill: light.brightness / 100 },
    { label: 'COLOR TEMP', value: light.kelvin > 0 ? `${light.kelvin} K` : '—' },
    { label: 'SOUND', value: mic ? `${sound}%` : '—', fill: sound / 100 },
    { label: 'TRACKED', value: `손 ${handCount} · 얼굴 ${face ? 1 : 0}` },
    { label: 'GESTURE', value: SHAPE_LABEL[poseNow.shape] },
  ];
}

function bottomReadouts(): readonly Readout[] {
  return [
    { label: 'SIZE', value: measured?.label ?? '—' },
    { label: 'MASS', value: body?.label ?? '—' },
    { label: 'OUTSIDE', value: weather?.label ?? '—' },
    { label: 'VIEW', value: MODE_LABEL[view.mode] },
  ];
}

const SHAPE_LABEL: Record<HandPose['shape'], string> = {
  none: '—',
  fist: '주먹',
  open: '보자기',
  point: '가리킴',
  peace: '브이',
  thumb: '엄지척',
  other: '손',
};

/** 보기 방식을 쓸어넘길 순서 */
const MODE_ORDER: readonly ViewMode[] = ['solid', 'wire', 'blueprint', 'xray'];

/** 손 모양·동작 하나를 실제 명령으로 옮긴다. */
function runGesture(action: HandAction): void {
  switch (action) {
    case 'swipeLeft':
    case 'swipeRight':
      setMode(nextMode(action === 'swipeRight' ? 1 : -1));
      return;
    case 'push':
      if (view.explode === 0) toggleExplode();
      return;
    case 'pull':
      if (view.explode > 0) toggleExplode();
      return;
    case 'grab':
      showToast('주먹 — 방 안에서 원하는 자리로 옮겨 보세요');
      return;
    case 'release':
      showToast('놓았어요');
      return;
    case 'pointHold':
      if (!wheel.open) run('menu');
      return;
    case 'peaceHold':
      run('scan');
      return;
    case 'thumbHold':
      run('snapshot');
      return;
  }
}

function nextMode(step: number): ViewMode {
  const at = MODE_ORDER.indexOf(view.mode);
  const index = (at + step + MODE_ORDER.length) % MODE_ORDER.length;
  return MODE_ORDER[index] ?? 'solid';
}

/** 착용 중인 장비들을 지금 손·얼굴 자리에 맞춘다. */
function gearViews(hand: readonly HandPoint[] | null): readonly GearView[] {
  const list: GearView[] = [];
  for (const gear of worn.values()) {
    list.push({ id: gear.id, shape: gear.shape, color: gear.color, placement: fitGear(gear, hand, face) });
  }
  return list;
}

/**
 * 한 손으로 하는 일. 칸을 집었으면 옮기고,
 * 빈 곳을 집고 가만히 있으면 둥근 메뉴, 움직이면 홀로그램 돌리기.
 */
function applyOneHand(state: PinchState, now: number, dt: number): void {
  const before = desk.heldId;
  desk = applyPinch(desk, state);
  if (before === null && desk.heldId !== null) showToast('집었어요');
  if (desk.heldId !== null) {
    releaseSingleHand(false);
    return;
  }

  if (!state.pinching) {
    finishPinch();
    return;
  }

  if (!dragFrom) {
    dragFrom = { x: state.x, y: state.y };
    holdFrom = { x: state.x, y: state.y };
    holdAt = now;
    return;
  }

  const moved = Math.hypot(state.x - holdFrom.x, state.y - holdFrom.y);
  if (wheel.open) {
    wheel = aimWheel(wheel, WHEEL_ITEMS, state.x, state.y);
  } else if (moved < WHEEL_STILL && now - holdAt > WHEEL_HOLD_MS) {
    wheel = openWheel(holdFrom.x, holdFrom.y);
    wheelFromPinch = true;
    voice.say('메뉴');
  } else if (moved >= WHEEL_STILL) {
    transform = dragTransform(transform, (state.x - dragFrom.x) * 5, (state.y - dragFrom.y) * 5, dt);
  }
  dragFrom = { x: state.x, y: state.y };
}

/** 말로 연 메뉴: 손을 뻗어 겨누고, 집으면 그걸 고른다. */
function aimAndPick(state: PinchState | null): void {
  if (!state) return;
  wheel = aimWheel(wheel, WHEEL_ITEMS, state.x, state.y);
  if (!state.pinching) return;
  const { wheel: next, picked } = pickWheel(wheel);
  wheel = next;
  if (picked) run(picked as Intent);
}

function releaseSingleHand(alsoDesk = true): void {
  if (alsoDesk && desk.heldId !== null) {
    desk = applyPinch(desk, { pinching: false, x: 0, y: 0, strength: 0 });
  }
  finishPinch();
}

function finishPinch(): void {
  dragFrom = null;
  if (!wheel.open || !wheelFromPinch) return;
  wheelFromPinch = false;
  const { wheel: next, picked } = pickWheel(wheel);
  wheel = next;
  if (picked) run(picked as Intent);
}

function onPointer(event: Event): void {
  const e = event as PointerEvent;
  const rect = overlay.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;

  // 스캔 카운트다운 중에는 손 추적 유무와 상관없이 물건을 클릭해 조준점을 고정할 수 있다
  if (countdown !== null && e.type === 'pointerdown' && e.button === 0) {
    scanAim = { x: clamp01(nx), y: clamp01(ny) };
    previewCheckedAt = 0;
  }

  if (hands) return; // 손 추적이 되면 마우스는 안 쓴다

  // 오른클릭 또는 Shift+드래그는 방 공간 위치 이동
  if (e.buttons === 2 || (e.buttons === 1 && e.shiftKey)) {
    if (mousePanFrom) {
      transform = moveTransform(transform, (nx - mousePanFrom.x) * 2.4, -(ny - mousePanFrom.y) * 1.8, 0);
    }
    mousePanFrom = { x: nx, y: ny };
    mousePinch = { x: nx, y: ny, pinching: false, strength: 0 };
    return;
  }
  mousePanFrom = null;
  mousePinch = {
    x: nx,
    y: ny,
    pinching: e.buttons === 1,
    strength: e.buttons === 1 ? 1 : 0,
  };
}

function onWheelZoom(event: Event): void {
  const e = event as WheelEvent;
  e.preventDefault();
  transform = moveTransform(transform, 0, 0, -e.deltaY * 0.002);
}

function resize(): void {
  const rect = overlay.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio);
  overlay.width = Math.max(1, Math.round(rect.width * ratio));
  overlay.height = Math.max(1, Math.round(rect.height * ratio));
  stage?.resize();
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/* ───────── 명령 ───────── */

function moodNow(): Mood {
  const now = new Date();
  return {
    hour: now.getHours(),
    minute: now.getMinutes(),
    dateLabel: now.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }),
    scans: scans.length,
    wearing: [...worn.values()].map((gear) => gear.name),
    idleSeconds: (performance.now() - lastHeardAt) / 1000,
  };
}

function onHeard(said: string, fromMic = false): void {
  const trimmed = said.trim();
  if (trimmed === '') return;
  const squished = trimmed.toLowerCase().replace(/\s+/g, '');

  // 자비스가 말하고 있는 동안 스피커 소리가 마이크로 되들어와 헛대답하지 않게 막는다.
  // 단, "꺼줘 / 종료 / 그만 / 숨어" 같은 중지 명령은 말하는 도중에도 바로 받아들인다.
  if (fromMic && (voice.speaking() || performance.now() < ignoreMicUntil)) {
    const urgent = ['꺼줘', '꺼라', '종료', '끝내', '그만', '조용', '멈춰', '숨어', '닫아'].some((w) =>
      squished.includes(w),
    );
    if (!urgent) return;
  }

  setHeard(`들었어요: “${trimmed}”`);
  lastHeardAt = performance.now();

  // 배터리·맥 상태 질문은 실제 읽어 온 하드웨어 정보로 즉시 대답한다.
  if (['배터리', '충전', '맥정보', '맥상태', '컴퓨터사양', '시스템상태', '메모리얼마'].some((w) => squished.includes(w))) {
    const m = machineInfo;
    if (m) {
      const batt =
        m.batteryPct !== null
          ? `배터리는 ${m.batteryPct}% (${m.batteryState})`
          : `전원은 ${m.batteryState}`;
      speak(
        `현재 ${m.chip} ${m.cores}코어(${m.osLabel}) 시스템이며, 메모리는 ${m.ramTotalGb}기가 중 ${m.ramUsedGb}기가 사용 중, ${batt} 상태입니다.`,
      );
      return;
    }
  }

  const reaction = react(trimmed, moodNow(), Math.random());

  switch (reaction.kind) {
    case 'none':
      return;
    case 'command':
      run(reaction.intent);
      return;
    case 'gear':
      // 장비는 몸 위에 띄우는 것이라 작업대가 떠 있어야 보인다.
      if (!camera && !reaction.off) {
        speak('장비를 맞춰 드리려면 홀로데스크가 필요합니다. 먼저 띄워 두겠습니다.');
        void openHolodesk('').then(() => {
          if (camera) wearGear(reaction.gear, false);
        });
        return;
      }
      wearGear(reaction.gear, reaction.off);
      return;
    case 'say':
      speak(reaction.line);
      return;
    case 'system':
      void runJob(reaction.job).then(speak);
      return;
    case 'ask':
      void askAndSpeak(reaction.question, said.includes('화면'));
      return;
  }
}

/** 장비를 입히거나 벗긴다. */
function wearGear(gear: Gear, off: boolean): void {
  if (off) {
    worn.delete(gear.id);
    speak(`${gear.name} 장착은 해제해 두었습니다.`);
  } else {
    worn.set(gear.id, gear);
    const where =
      gear.anchor === 'space' ? '옆 공간에' : gear.anchor === 'head' ? '머리에' : gear.anchor === 'chest' ? '가슴 위치에' : '손 움직임에';
    speak(`${gear.name}, ${where} 딱 맞춰 띄워 드렸습니다.`);
  }
  stage?.showGear(gearViews(null));
  wearingLabel.textContent =
    worn.size === 0
      ? '아무것도 안 꼈어요. “장갑 껴줘” 해 보세요.'
      : `착용 중: ${[...worn.values()].map((g) => g.name).join(', ')}`;
}

/** 모르는 것은 Claude 에게 묻는다. 화면 얘기면 화면을 한 장 찍어 같이 보낸다. */
async function askAndSpeak(question: string, withScreen: boolean): Promise<void> {
  if (thinking) return;
  thinking = true;
  speak(withScreen ? '화면을 함께 살펴보죠. 보여 주실 창을 하나 골라 주시겠어요?' : '잠시만 확인해 보겠습니다.');
  try {
    const shot = withScreen ? await grabScreen() : null;
    const answer = await askJarvis(question, shot);
    speak(answer.text);
    if (answer.source === 'nokey') keyState.textContent = '열쇠를 넣으면 이런 질문에도 답할 수 있어요.';
  } finally {
    thinking = false;
  }
}

/** 한 마디 말하고 자막도 띄운다. */
function speak(line: string): void {
  if (line === '') return;
  ignoreMicUntil = performance.now() + 500;
  // 말소리가 실제로 나기까지 걸리는 틈 동안에도 "말하는 중" 으로 둔다 —
  // 안 그러면 80ms 뒤 점검에서 false 로 돌아가, 제 인사말을 사용자 말로 알아듣는다.
  speakHoldUntil = performance.now() + 1500;
  setDesktopSpeaking(true);
  lastDesktopSpeaking = true;
  if (hud.hidden) standbyLine.textContent = line;
  else showToast(line);
  voice.say(line);
}

/** 웹 브라우저에서 자비스를 완전히 재워 처음 깨우기 화면으로 돌려보낸다. */
function sleepJarvis(): void {
  if (camera) closeHolodesk();
  awake = false;
  voice.stop();
  stopNativeEars?.();
  stopNativeEars = null;
  releaseScreen?.();
  releaseScreen = null;
  if (roomCam) stopCamera(room);
  roomCam = null;
  room.hidden = true;
  roomTint.hidden = true;
  window.clearInterval(clapTimer);
  clapTimer = 0;
  window.clearInterval(cornerTimer);
  cornerTimer = 0;
  window.clearInterval(machineTimer);
  machineTimer = 0;
  mic?.close();
  mic = null;
  standby.hidden = true;
  standby.classList.add('hushed');
  boot.classList.remove('clear', 'calling', 'gone');
  bootStage.hidden = false;
  bootStage.classList.remove('in', 'away');
  bootStart.hidden = false;
  bootStart.disabled = false;
  bootStart.textContent = '자비스 깨우기';
  bootNote.hidden = false;
  bootLine.textContent = '시작하려면 아래를 누르세요';
  syncDesktopSurface();
}

standbyHideBtn.addEventListener('click', () => {
  if (isDesktop()) hideDesktopWindow();
  else sleepJarvis();
});
standbyQuitBtn.addEventListener('click', () => {
  if (isDesktop()) quitDesktopApp('종료 단추');
  else sleepJarvis();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && awake && hud.hidden) {
    if (isDesktop()) hideDesktopWindow();
  }
});

sayForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = sayInput.value;
  sayInput.value = '';
  if (text.trim() === '') return;
  onHeard(text);
});

standbyForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = standbySay.value;
  standbySay.value = '';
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
refInput.addEventListener('change', () => {
  if (measured) runMeasure(false);
});
keyForm.addEventListener('submit', (event) => {
  event.preventDefault();
  setKey(keyInput.value);
  keyInput.value = '';
  keyState.textContent = hasKey() ? '열쇠를 넣었어요. 이제 모르는 것도 물어보세요.' : '열쇠를 지웠어요.';
});
materialSelect.addEventListener('change', () => {
  if (measured) runMeasure(false);
});
contactsInput.addEventListener('change', () => {
  const count = saveContacts(contactsInput.value);
  showToast(count === 0 ? '연락처를 못 읽었어요.' : `연락처 ${count}명 저장했어요.`);
});
el('screenRead').addEventListener('click', () => {
  void askAndSpeak('이 화면에 무슨 대화가 오갔는지 한국어로 짧게 요약해 줘.', true);
});

// 창을 떠날 때는 웹캠을 완전히 끈다.
window.addEventListener('pagehide', () => {
  if (roomCam) stopCamera(room);
  roomCam = null;
  window.clearInterval(clapTimer);
  clapTimer = 0;
  window.clearInterval(cornerTimer);
  cornerTimer = 0;
  window.clearInterval(machineTimer);
  machineTimer = 0;
  mic?.close();
  mic = null;
  releaseScreen?.();
  releaseScreen = null;
});

// 한참 조용하면 자비스가 먼저 한마디 한다.
window.setInterval(() => {
  if (!awake || thinking) return;
  const line = idleRemark(moodNow(), Math.random());
  if (line === null) return;
  lastHeardAt = performance.now();
  speak(line);
}, 30000);

function run(intent: Intent): void {
  // 작업대가 있어야 하는 일인데 아직 대기 중이면, 먼저 띄워 놓고 이어서 한다.
  if (!camera && needsHolodesk(intent)) {
    speak('그건 홀로데스크가 있어야 하는 작업이군요. 먼저 띄워 두겠습니다.');
    void openHolodesk('').then(() => {
      if (camera) run(intent);
    });
    return;
  }

  switch (intent) {
    case 'none':
      return;
    case 'wake':
      if (!awake) {
        playSweep();
        void runBoot();
      } else {
        answerCall();
      }
      return;
    case 'open':
      if (camera) showToast('이미 켜져 있어요');
      else void openHolodesk();
      return;
    case 'close':
      if (camera) closeHolodesk();
      else speak('홀로데스크는 이미 닫아 두었습니다. 저는 계속 대기하고 있겠습니다.');
      return;
    case 'hide':
      say('hide');
      if (isDesktop()) window.setTimeout(hideDesktopWindow, 550);
      else window.setTimeout(sleepJarvis, 550);
      return;
    case 'quit':
      say('quit');
      if (isDesktop()) window.setTimeout(() => quitDesktopApp('명령: 끄기'), 650);
      else window.setTimeout(sleepJarvis, 650);
      return;
    case 'scan':
      startScan();
      return;
    case 'sidescan':
      say('sidescan');
      window.setTimeout(doSideScan, 2200);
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
    case 'solid':
    case 'wire':
    case 'blueprint':
    case 'xray':
      setMode(intent);
      return;
    case 'explode':
      toggleExplode();
      return;
    case 'section':
      toggleSection();
      return;
    case 'measure':
      runMeasure(true);
      return;
    case 'snapshot':
      takeSnapshot();
      return;
    case 'menu':
      wheel = wheel.open ? pickWheel(wheel).wheel : openWheel(0.5, 0.5);
      wheelFromPinch = false;
      if (wheel.open) say('menu');
      return;
    case 'spin':
      transform = transform.spinYaw === 0 ? dragTransform(transform, 0.4, 0, 0.05) : createTransformKeepingScale();
      say('spin');
      return;
    case 'reset':
      transform = { ...createTransform(), scale: 1 };
      view = { ...view, clip: null, explode: 0 };
      sectionOn = false;
      say('reset');
      return;
  }
}

function createTransformKeepingScale(): Transform {
  return { ...createTransform(), yaw: transform.yaw, pitch: transform.pitch, scale: transform.scale };
}

function say(intent: Intent): void {
  speak(replyFor(intent));
}

function showToast(text: string): void {
  toast.textContent = text;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

/* ───────── 보기 방식 ───────── */

const MODE_LABEL: Record<ViewMode, string> = {
  solid: '채움',
  wire: '뼈대',
  blueprint: '설계도',
  xray: '투시',
};

function setMode(mode: ViewMode): void {
  view = { ...view, mode };
  statMode.textContent = MODE_LABEL[mode];
  say(mode);
}

function toggleExplode(): void {
  const on = view.explode === 0;
  view = { ...view, explode: on ? 0.9 : 0 };
  if (on) say('explode');
  else showToast('다시 합쳤어요');
}

function toggleSection(): void {
  sectionOn = !sectionOn;
  view = { ...view, clip: sectionOn ? 0.5 : null };
  if (sectionOn) say('section');
  else showToast('자르기 그만');
}

function runMeasure(announce: boolean): void {
  if (!stage || !currentParts) {
    showToast('먼저 스캔해 주세요.');
    return;
  }
  const reference = Number(refInput.value);
  const widthMm = Number.isFinite(reference) && reference > 0 ? reference : 95;
  measured = measure(stage.measure(), widthMm);
  statSize.textContent = measured.label;

  const density = MATERIALS.find((m) => m.id === materialSelect.value)?.density ?? 0.95;
  body = measureBody(bakeParts(currentParts), widthMm, density);
  if (announce) {
    showToast(measured.label);
    voice.say(`가로 ${measured.widthMm}, 세로 ${measured.heightMm} 밀리미터입니다.`);
  }
}

function takeSnapshot(): void {
  if (!camera) return;
  const canvas = document.createElement('canvas');
  canvas.width = overlay.width;
  canvas.height = overlay.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // 화면에 보이는 대로: 거울로 뒤집은 웹캠 → 홀로그램 → 그 위의 층
  ctx.save();
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  ctx.restore();
  ctx.drawImage(threeCanvas, 0, 0, canvas.width, canvas.height);
  ctx.drawImage(overlay, 0, 0, canvas.width, canvas.height);

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `holodesk-${Date.now()}.png`;
    link.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
  say('snapshot');
}

/* ───────── 스캔 ───────── */

function captureBackground(): void {
  if (!camera) return;
  background = grabFrame(camera);
  previewBg = null;
  bgDepth = null;
  if (depthReader && background) {
    const snap = background;
    void depthReader.read(snap).then((map) => {
      if (background === snap) bgDepth = map;
    });
  }
}

function downscaleFrame(src: ImageData, cam: Camera, scale: number): ImageData | null {
  const w = Math.max(1, Math.round(cam.width * scale));
  const h = Math.max(1, Math.round(cam.height * scale));
  const c1 = document.createElement('canvas');
  c1.width = src.width;
  c1.height = src.height;
  const ctx1 = c1.getContext('2d');
  if (!ctx1) return null;
  ctx1.putImageData(src, 0, 0);
  const c2 = document.createElement('canvas');
  c2.width = w;
  c2.height = h;
  const ctx2 = c2.getContext('2d');
  if (!ctx2) return null;
  ctx2.drawImage(c1, 0, 0, w, h);
  return ctx2.getImageData(0, 0, w, h);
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
    void captureSharpScan();
  }, 1000);
}

/** 0.2초 남짓 동안 여러 장 찍어 손떨림 없이 제일 또렷한 한 장으로 스캔한다. */
async function captureSharpScan(): Promise<void> {
  if (!camera) {
    countdown = null;
    return;
  }
  const frames: ImageData[] = [grabFrame(camera)];
  const currentFps = Number(statFps.textContent ?? '0');
  if (currentFps >= 8) {
    for (let i = 0; i < 2; i++) {
      await wait(90);
      if (!camera) break;
      frames.push(grabFrame(camera));
    }
  } else {
    await wait(250);
  }
  countdown = null;
  const best = pickSharpestFrame(frames);
  let frameDepth: DepthMap | null = null;
  if (depthReader && background) {
    showToast('실제 3D 깊이 분석 중…');
    frameDepth = await depthReader.read(best);
  }
  doScan(best, frameDepth);
}

function doScan(bestFrame?: ImageData, frameDepth: DepthMap | null = null): void {
  if (!camera) return;
  if (!background && !objectSegmenter) {
    captureBackground();
    showToast('배경을 먼저 찍었어요. 물건을 들고 다시 “스캔해”.');
    return;
  }

  const aim = scanAim;
  scanAim = null;
  const result = scanObject(bestFrame ?? grabFrame(camera), background, {
    hands: latestHands,
    face,
    depth: frameDepth,
    backgroundDepth: bgDepth,
    segmenter: objectSegmenter,
    aim,
  });
  if (!result) {
    showToast('물건을 못 찾았어요. 물건을 화면 가운데에 들거나 클릭해 조준해 보세요.');
    return;
  }

  // 물건이 놓여 있던 방 안 자리에서 그대로 홀로그램이 떠오른다.
  const { box, width, height } = result.cutout;
  const cx = (box.x0 + box.x1) / 2 / Math.max(1, width);
  const cy = (box.y0 + box.y1) / 2 / Math.max(1, height);
  transform = placeTransform(transform, (cx - 0.5) * 1.65, (0.5 - cy) * 1.0, 0.08);
  stage?.apply(transform);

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

  showScan(scan);
  renderCards();
  speak('스캔 완료됐습니다. 모양을 그대로 복원하는 중이에요, 잠시만요.');
  showToast('AI 가 물건 모양 그대로 3D 로 복원하는 중…');

  // 모양을 도형에 끼워맞추지 않고, AI 3D 복원으로 진짜 모양·색 그대로 바꿔 끼운다.
  startRecon(scan);
}

/** 지금까지 찍은 사진(앞면 + 더 찍은 면들)을 AI 3D 복원에 보내고, 끝나면 스캔에 바꿔 끼운다. */
function startRecon(scan: Scan): void {
  const sent = scan.result;
  void reconstructReal3D(sent).then((real) => {
    if (!real) {
      showToast('3D 복원 서버에 연결하지 못해 기본 입체로 두었어요.');
      return;
    }
    // 그 사이 면을 더 찍었다면 이 결과는 낡은 것이라 버린다 (더 새로운 복원이 따로 돈다)
    if (scan.result.views.length !== sent.views.length) return;
    scan.result = real;
    if (scans.includes(scan) && currentParts?.[0]?.texture === sent.texture && currentParts.length === 1) {
      showScan(scan);
    }
    renderCards();
    showToast(
      `${scan.label} 진짜 3D 모양으로 복원했어요.${real.views.length === 0 ? ' 더 정확하게 하려면 물건을 돌려 “옆면”이라고 말하세요.' : ''}`,
    );
    speak('복원 끝났습니다. 돌려서 보셔도 됩니다.');
  });
}

/** 스캔 하나를 사진까지 입혀서 띄운다. */
function showScan(scan: Scan): void {
  showParts(
    [
      {
        name: scan.label,
        mesh: scan.result.mesh,
        offsetY: 0,
        scale: 1,
        texture: scan.result.texture,
        meshTexture: scan.result.meshTexture,
      },
    ],
    scan.label,
    CYAN,
  );
}

/** 안내할 면 이름. 앞면은 처음 스캔이고, 여기서 더 찍는 순서는 뒷면 → 왼쪽면 → 오른쪽면이다. */
const VIEW_NAMES = ['뒷면', '왼쪽면', '오른쪽면'] as const;
const VIEW_HINTS = [
  '물건을 반대로 돌려 뒷면이 카메라를 보게 해 주세요.',
  '물건의 왼쪽 면이 카메라를 보게 해 주세요.',
  '물건의 오른쪽 면이 카메라를 보게 해 주세요.',
] as const;

/** 같은 물건을 다른 방향에서 한 번 더 찍어 AI 가 안 보이는 면을 추측하지 않게 한다. */
function doSideScan(): void {
  const scan = scans[scans.length - 1];
  if (!camera || (!background && !objectSegmenter) || !scan) {
    showToast('먼저 앞에서 한 번 스캔해 주세요.');
    return;
  }
  const taken = scan.result.views.length;
  const name = VIEW_NAMES[taken];
  if (!name) {
    showToast('앞·뒤·왼쪽·오른쪽 네 면을 이미 다 찍었어요.');
    return;
  }
  const view = captureView(grabFrame(camera), background, {
    hands: latestHands,
    face,
    segmenter: objectSegmenter,
  });
  if (!view) {
    showToast(`${name}을 못 찾았어요. ${VIEW_HINTS[taken]}`);
    return;
  }
  scan.result = { ...scan.result, views: [...scan.result.views, view] };
  const next = VIEW_NAMES[taken + 1];
  showToast(
    next
      ? `${name} 찍었어요. 더 정확히 하려면 “옆면”을 또 말하세요. 다음은 ${next}: ${VIEW_HINTS[taken + 1]}`
      : `${name} 찍었어요. 네 면을 다 찍었어요.`,
  );
  startRecon(scan);
}

function showParts(parts: readonly Part[], name: string, color: number): void {
  currentParts = parts;
  currentName = name;
  currentColor = color;
  measured = null;
  body = null;
  statSize.textContent = '—';
  stage?.show(parts, color);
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
      img.src = scan.result.texture;
      img.alt = scan.label;

      const body = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'card-head';

      const no = document.createElement('div');
      no.className = 'no';
      no.textContent = scan.label;

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const tag = document.createElement('span');
      tag.className = 'card-btn';
      tag.textContent = scan.result.isAi3D ? 'AI 3D' : '복원 중';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'card-btn del';
      delBtn.textContent = '✕';
      delBtn.setAttribute('aria-label', `${scan.label} 지우기`);
      delBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const at = scans.indexOf(scan);
        if (at >= 0) scans.splice(at, 1);
        desk = removeItem(desk, scan.id);
        renderCards();
        const last = scans[scans.length - 1];
        if (last) showScan(last);
        else {
          currentParts = null;
          stage?.show(null, CYAN);
        }
      });

      actions.append(tag, delBtn);
      head.append(no, actions);

      const input = document.createElement('input');
      input.value = scan.label;
      input.setAttribute('aria-label', `${scan.label} 이름`);
      input.addEventListener('click', (event) => event.stopPropagation());
      input.addEventListener('input', () => {
        scan.label = input.value;
      });
      body.append(head, input);

      card.append(img, body);
      card.addEventListener('click', () => {
        showScan(scan);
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

  const plan = stackPlan(bottom.result.mesh, top.result.mesh, 0.02).map((part, i) => ({
    ...part,
    texture: i === 0 ? bottom.result.texture : top.result.texture,
    meshTexture: i === 0 ? bottom.result.meshTexture : top.result.meshTexture,
  }));
  transform = placeTransform(transform, 0, 0, 0);
  stage?.apply(transform);
  const product = makeProduct(bottom.label, top.label);
  showParts(plan, product.name, GOLD);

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
  if (!currentParts || currentParts.length === 0) {
    showToast('먼저 스캔하거나 합쳐 주세요.');
    return;
  }
  say('export');

  // 스캔 하나만 띄운 상태이고 AI 가 만든 원본 .glb 가 있으면 손실 없이 그대로 내려준다.
  const single =
    currentParts.length === 1
      ? scans.find((scan) => scan.result.texture === currentParts?.[0]?.texture)
      : undefined;
  const mesh = bakeParts(currentParts);
  const gold = currentColor === GOLD;
  const photo = scans.find((scan) => scan.result.texture === currentParts?.[0]?.texture)?.result;
  const glb =
    single?.result.rawGlb ??
    toGLB(
      mesh,
      currentName,
      gold ? [0.95, 0.72, 0.28] : [0.37, 0.82, 1],
      photo ? { png: photo.texturePng, mimeType: photo.textureMime } : null,
    );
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
  currentParts = null;
  currentName = '스캔 모델';
  measured = null;
  statSize.textContent = '—';
  view = { mode: view.mode, explode: 0, clip: null };
  sectionOn = false;
  transform = createTransform();
  stage?.show(null, CYAN);
  renderCards();
  resultBox.innerHTML = '<p class="empty">스캔 2개를 모으면 합칠 수 있어요.</p>';
  say('clear');
}

// 화면이 다 준비됐다고 맥 앱에 알린다 — 목소리로 띄운 경우 이 순간 바로 깨어난다.
tellDesktopReady();
