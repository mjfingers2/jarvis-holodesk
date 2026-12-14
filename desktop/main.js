// 맥 앱 껍데기. 안에 든 화면은 웹 버전과 똑같은 dist/app/ 이다.
// 늘 귀를 열어 두고 "자비스" 가 들리면 창을 앞으로 데려온다.
import { app, BrowserWindow, Menu, Tray, nativeImage, screen, shell, systemPreferences, ipcMain } from 'electron';
import { spawn, execFile } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveFolder } from './server.js';
import { installWakeAgent, removeWakeAgent, wakeAgentInstalled } from './wakeAgent.js';
import { transcribePcm16kBase64, warmupStt } from './stt.js';

const here = dirname(fileURLToPath(import.meta.url));

/* ───────── 기록 ─────────
 * 무엇을 듣고 왜 켜지고 꺼졌는지 남긴다. 내 맥 안에만 쌓이고, 켤 때마다 새로 쓴다.
 * 자리: ~/Library/Logs/jarvis-app.log */
const logFile = join(os.homedir(), 'Library', 'Logs', 'jarvis-app.log');
try {
  writeFileSync(logFile, `# JARVIS ${new Date().toISOString()} 시작\n`);
} catch {
  /* 기록을 못 남겨도 앱은 돈다 */
}
function log(line) {
  try {
    appendFileSync(logFile, `${new Date().toLocaleTimeString('ko-KR', { hour12: false })} ${line}\n`);
  } catch {
    /* 기록 실패는 무시 */
  }
}
const distRoot = join(here, '..', 'dist');
const devUrl = process.env['JARVIS_DEV_URL'];

/** 이 말이 들리면 깨어난다 */
const WAKE_WORDS = ['자비스', '쟈비스', '자비쓰', '저비스', '차비스', 'jarvis'];

let window = null;
let tray = null;
let site = null;
let listener = null;
let listening = true;
let jarvisSpeaking = false;
let muteEchoUntil = 0;
/** 지금 듣고 있는 한 마디의 어느 조각이라도 자비스가 말하는 중에 들렸는가 */
let utteranceEchoed = false;
/** 자비스가 말하는 도중에도 받아들이는 중지 명령 */
const URGENT_WORDS = ['꺼줘', '꺼라', '종료', '끝내', '그만', '조용', '멈춰', '숨어', '닫아'];
let wakeAgentOn = wakeAgentInstalled();
/** 지킴이가 "자비스" 를 듣고 띄운 것이면 켜지자마자 바로 대기 모드로 간다 */
const wokeByVoice = process.argv.includes('--woke-by-voice');

/* ───────── 맥 기능 창구 ───────── */

function runCommand(file, args) {
  return new Promise((done) => {
    execFile(file, args, (error) => done(!error));
  });
}

function readStdout(file, args) {
  return new Promise((done) => {
    execFile(file, args, { timeout: 2000 }, (error, stdout) => done(error ? '' : String(stdout)));
  });
}

let cachedMacVer = '';

async function readMacSystemInfo() {
  if (!cachedMacVer && process.platform === 'darwin') {
    const ver = (await readStdout('sw_vers', ['-productVersion'])).trim();
    cachedMacVer = ver ? `macOS ${ver}` : `Darwin ${os.release()}`;
  }
  const cpus = os.cpus();
  const chip = (cpus[0]?.model ?? os.arch()).trim();
  const cores = cpus.length || 1;
  const totalGb = os.totalmem() / 1073741824;
  const usedGb = Math.max(0.4, totalGb - os.freemem() / 1073741824);
  const load1 = os.loadavg()[0] ?? 0;

  let localIp = 'LOCAL';
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) {
        localIp = item.address;
        break;
      }
    }
    if (localIp !== 'LOCAL') break;
  }

  let batteryPct = null;
  let batteryState = 'AC POWER';
  let batteryTime = null;
  if (process.platform === 'darwin') {
    const batt = await readStdout('pmset', ['-g', 'batt']);
    const pctMatch = batt.match(/(\d+)%/);
    if (pctMatch) batteryPct = Number(pctMatch[1]);
    const lower = batt.toLowerCase();
    if (lower.includes('discharging')) batteryState = 'BATTERY';
    else if (lower.includes('charging') && !lower.includes('discharging')) batteryState = 'AC · CHARGING';
    else if (lower.includes('charged')) batteryState = 'AC · CHARGED';
    else if (lower.includes('ac power')) batteryState = 'AC POWER';
    const remMatch = batt.match(/(\d+:\d+)\s+remaining/i);
    if (remMatch && remMatch[1] !== '0:00') batteryTime = remMatch[1];
  }

  return {
    chip,
    cores,
    arch: os.arch().toUpperCase(),
    osLabel: cachedMacVer || `${os.type()} ${os.release()}`,
    host: os.hostname().replace(/\.local$/i, ''),
    ramUsedGb: Number(usedGb.toFixed(1)),
    ramTotalGb: Number(totalGb.toFixed(1)),
    cpuLoadPct: Math.min(100, Math.max(1, Math.round((load1 / cores) * 100))),
    loadAvg: Number(load1.toFixed(2)),
    hostUptimeSec: Math.floor(os.uptime()),
    localIp,
    batteryPct,
    batteryState,
    batteryTime,
  };
}

function quitAppNow() {
  app.isQuitting = true;
  listening = false;
  listener?.kill();
  listener = null;
  site?.close();
  site = null;
  if (window && !window.isDestroyed()) {
    window.destroy();
  }
  window = null;
  app.quit();
}

ipcMain.handle('jarvis:systemInfo', () => readMacSystemInfo());
let wokeSent = false;

/** 지킴이가 띄운 것이면 화면이 준비되는 그 순간 깨운다 (기다리는 시간을 없앤다). */
function wakeOnceByVoice() {
  if (!wokeByVoice || wokeSent) return;
  wokeSent = true;
  wake('자비스');
}

ipcMain.on('jarvis:ready', () => {
  wakeOnceByVoice();
});

ipcMain.on('jarvis:hide', () => {
  window?.hide();
});
ipcMain.on('jarvis:quit', (_event, reason) => {
  log(`끝내기 요청 (${String(reason ?? '이유 없음')})`);
  quitAppNow();
});
ipcMain.on('jarvis:speaking', (_event, on) => {
  const active = Boolean(on);
  if (active !== jarvisSpeaking) log(active ? '자비스 말 시작' : '자비스 말 끝');
  jarvisSpeaking = active;
  // 말이 끝난 직후의 꼬리(울림·숨소리)까지 제 소리로 치고 무시한다.
  // 인식 결과는 소리보다 1~2초 늦게 오므로 그만큼 넉넉히 둔다.
  if (!active) muteEchoUntil = Date.now() + 2200;
});

ipcMain.handle('jarvis:openApp', (_event, name) => runCommand('open', ['-a', name]));
ipcMain.handle('jarvis:openUrl', async (_event, url) => {
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle('jarvis:call', (_event, number, video) =>
  runCommand('open', [video ? `facetime://${number}` : `facetime-audio://${number}`]),
);
/**
 * 부르면 어떤 앱 창보다도 위로 올라온다.
 * 'floating' 단계는 다른 앱의 떠 있는 창·전체 화면 앱 밑에 깔리고, 앱을 앞으로 데려오지 않고
 * show() 만 하면 지금 쓰던 앱 창 뒤에 숨는다 — 그래서 단계를 올리고 앱 자체를 앞으로 끌어온다.
 */
function bringToFront() {
  if (!window) return;
  window.setAlwaysOnTop(true, 'screen-saver');
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (!window.isVisible()) window.show();
  app.focus({ steal: true });
  window.moveTop();
  window.focus();
}

ipcMain.on('jarvis:setOverlay', (_event, on) => {
  if (!window) return;
  const overlay = Boolean(on);
  // 대기 화면(모서리 HUD)은 가운데를 클릭이 통과하므로 늘 맨 위에 둬도 일을 막지 않는다.
  window.setAlwaysOnTop(overlay, overlay ? 'screen-saver' : 'normal');
  window.setVisibleOnAllWorkspaces(overlay, { visibleOnFullScreen: overlay });
  if (!overlay) window.setIgnoreMouseEvents(false);
});
ipcMain.on('jarvis:setPassthrough', (_event, on) => {
  if (!window) return;
  window.setIgnoreMouseEvents(Boolean(on), { forward: true });
});

/* ───────── 늘 듣기 ───────── */

/** 패키징하면 실행 파일은 asar 밖으로 빼 둔 자리에 있다. */
function listenerPath() {
  const packed = join(app.getAppPath(), 'desktop', 'listener', 'jarvis-listen');
  const unpacked = packed.replace('app.asar', 'app.asar.unpacked');
  if (existsSync(unpacked)) return unpacked;
  if (existsSync(packed)) return packed;
  return null;
}

function startListening() {
  const binary = listenerPath();
  if (!binary) return;

  log(`listener 켬 ${binary}`);
  listener = spawn(binary, [], { stdio: ['ignore', 'pipe', 'pipe'] });
  listener.stderr?.on('data', (chunk) => log(`listener 오류글 ${String(chunk).trim().slice(0, 200)}`));
  let buffer = '';
  listener.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) handleHeard(line.trim());
  });
  listener.on('exit', (code, signal) => {
    log(`listener 꺼짐 code=${code} signal=${signal}`);
    listener = null;
    // 끊기면 잠시 뒤 다시 붙는다 (권한 거절이면 조용히 포기)
    if (listening) setTimeout(startListening, 4000);
  });
}

function dispatchFinalSaid(raw) {
  const said = String(raw ?? '').trim();
  if (said === '') return;
  const squished = said.toLowerCase().replace(/\s+/g, '');
  // "스"·"음" 같은 한 글자 조각은 잡음이다 — 여기에 10초짜리 대답을 하면 그동안 진짜 말을 못 듣는다
  if (squished.length < 2) {
    log(`한 글자 조각이라 무시 "${said}"`);
    return;
  }
  const woke = WAKE_WORDS.some((word) => squished.includes(word));
  const wantsOff = ['꺼줘', '꺼라', '종료', '끝내', '그만', '잘자', '숨어', '닫아'].some((w) =>
    squished.includes(w),
  );

  // "자비스 꺼줘" 처럼 이름과 종료를 함께 말했으면 깨우지 않고 바로 명령으로 보낸다.
  if (woke && !wantsOff) {
    wake(said);
    return;
  }
  if (window?.isVisible()) {
    // 자비스는 곧 대답한다 — 그 사이에 제 목소리를 또 사용자 말로 듣지 않게 귀를 잠깐 막는다
    muteEchoUntil = Date.now() + 2500;
    window.webContents.send('jarvis:heard', said);
  }
}

function handleHeard(line) {
  if (line === '') return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }

  const echoing = jarvisSpeaking || Date.now() < muteEchoUntil;

  if (message.clap === true) {
    log(`박수 두 번 들림 (말하는 중=${echoing})`);
    if (echoing || !window) return;
    // 박수는 스위치다. 화면이 숨어 있으면 "부르기" 로 보낸다 — 그냥 'jarvis:clap' 을 보내면
    // 화면 쪽은 자기가 떠 있다고 여겨 꺼내자마자 0.2초 만에 다시 치워 버린다.
    if (!window.isVisible()) {
      wake('');
      return;
    }
    bringToFront();
    window.webContents.send('jarvis:clap');
    return;
  }

  if (message.vad === 'start') {
    log('말소리 시작');
    if (!echoing && window?.isVisible()) {
      window.webContents.send('jarvis:partial', '말씀 듣는 중');
    }
    return;
  }

  if (typeof message.pcm16k === 'string') {
    if (echoing) return;
    void transcribePcm16kBase64(message.pcm16k).then((text) => {
      log(`받아적음(Whisper) "${text}"`);
      if (text && !jarvisSpeaking) dispatchFinalSaid(text);
    });
    return;
  }

  if (message.fallback === 'whisper') {
    // 맥 받아쓰기(시스템 설정 ▸ 키보드 ▸ 받아쓰기)가 꺼져 있으면 애플 음성 인식이 한 마디도 못 알아듣는다.
    log(`애플 음성 인식 못 씀 (${message.error}) — 로컬 Whisper 로 듣는다`);
    void warmupStt().catch(() => {});
    return;
  }

  if (typeof message.note === 'string') {
    log(`listener ${message.note}`);
    return;
  }

  if (typeof message.error === 'string' || typeof message.mic === 'string' || message.ready === true) {
    log(`listener 상태 ${line}`);
    return;
  }

  if (typeof message.text !== 'string') return;
  const said = message.text.trim();
  if (said === '') return;

  if (!message.final) {
    if (echoing) utteranceEchoed = true;
    log(`듣는 중 "${said}"`);
    if (!echoing && window?.isVisible()) window.webContents.send('jarvis:partial', said);
    return;
  }
  // 인식은 소리보다 1초쯤 늦게 끝난다 — 자비스 말이 끝난 뒤 도착한 확정이라도
  // 조각 하나라도 자비스가 말하는 중에 들렸으면 제 목소리다.
  const ownVoice = echoing || utteranceEchoed;
  utteranceEchoed = false;
  log(`알아들음 "${said}" (말하는 중=${ownVoice})`);
  const squished = said.replace(/\s+/g, '');
  if (ownVoice && !URGENT_WORDS.some((w) => squished.includes(w))) return;
  dispatchFinalSaid(said);
}

function wake(said) {
  log(`깨우기 "${said}"`);
  if (!window) return;
  // 깨우면 반드시 인사가 나간다 — 그 인사를 제가 다시 받아적지 않게 미리 귀를 막는다
  muteEchoUntil = Date.now() + 2500;
  bringToFront();
  window.webContents.send('jarvis:wake', said);
}

/** 설치된 .app 번들 경로 (.../JARVIS Holodesk.app) */
function appBundlePath() {
  const exe = app.getPath('exe');
  const mac = dirname(exe); // Contents/MacOS
  return dirname(dirname(mac));
}

async function toggleWakeAgent() {
  if (wakeAgentOn) {
    await removeWakeAgent();
    wakeAgentOn = false;
  } else {
    wakeAgentOn = await installWakeAgent(app.getAppPath(), appBundlePath());
  }
  buildTray();
}

function setListening(on) {
  listening = on;
  if (!on) {
    listener?.kill();
    listener = null;
  } else if (!listener) {
    startListening();
  }
  buildTray();
}

/* ───────── 메뉴 막대 ───────── */

function trayIcon() {
  // 작은 고리 모양을 직접 그려 넣는다 (16pt, 템플릿 이미지)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="11" fill="none" stroke="black" stroke-width="2.5"/>
    <circle cx="16" cy="16" r="4" fill="black"/></svg>`;
  const image = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
  const small = image.resize({ width: 16, height: 16 });
  small.setTemplateImage(true);
  return small;
}

function buildTray() {
  if (!tray) tray = new Tray(trayIcon());
  tray.setToolTip('J.A.R.V.I.S. 홀로데스크');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '홀로데스크 열기', click: () => wake('홀로데스크 열어줘') },
      { label: '창 숨기기', click: () => window?.hide() },
      { type: 'separator' },
      {
        label: listening ? '✓ "자비스" 듣는 중' : '귀 닫음',
        click: () => setListening(!listening),
      },
      {
        label: wakeAgentOn ? '✓ 꺼져 있어도 부르면 켜기' : '꺼져 있을 땐 안 들음',
        click: () => void toggleWakeAgent(),
      },
      { type: 'separator' },
      { label: '끝내기', click: () => quitAppNow() },
    ]),
  );
}

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'J.A.R.V.I.S.',
        submenu: [
          { role: 'about', label: '자비스 정보' },
          { type: 'separator' },
          { role: 'hide', label: '가리기' },
          { role: 'quit', label: '끝내기' },
        ],
      },
      {
        label: '보기',
        submenu: [
          { role: 'reload', label: '다시 읽기' },
          { role: 'toggleDevTools', label: '개발자 도구' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: '전체 화면' },
          { role: 'zoomIn', label: '크게' },
          { role: 'zoomOut', label: '작게' },
          { role: 'resetZoom', label: '원래 크기' },
        ],
      },
      {
        label: '도움말',
        submenu: [
          { label: '안내 사이트 열기', click: () => void shell.openExternal('https://jarvis-holodesk.vercel.app') },
        ],
      },
    ]),
  );
}

async function askForMedia() {
  if (process.platform !== 'darwin') return;
  for (const kind of ['camera', 'microphone']) {
    try {
      if (systemPreferences.getMediaAccessStatus(kind) !== 'granted') {
        await systemPreferences.askForMediaAccess(kind);
      }
    } catch {
      /* 권한 창을 못 띄워도 앱은 계속 뜬다 */
    }
  }
}

async function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  window = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    minWidth: 900,
    minHeight: 620,
    transparent: true,
    frame: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: 'J.A.R.V.I.S. 홀로데스크',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(here, 'preload.js'),
    },
  });

  const syncBounds = () => {
    if (!window) return;
    const next = screen.getPrimaryDisplay().workArea;
    window.setBounds(next);
  };
  screen.on('display-metrics-changed', syncBounds);

  const allowed = new Set(['media', 'audioCapture', 'videoCapture', 'display-capture']);
  window.webContents.session.setPermissionRequestHandler((_c, permission, done) => {
    done(allowed.has(permission));
  });
  window.webContents.session.setPermissionCheckHandler((_c, permission) => allowed.has(permission));

  if (devUrl) {
    await window.loadURL(`${devUrl}/app/`);
  } else {
    site = await serveFolder(distRoot);
    await window.loadURL(`${site.origin}/app/`);
  }

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  // 창을 닫아도 앱은 메뉴 막대에 남아 계속 듣는다.
  window.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      window?.hide();
    }
  });
}

app.whenReady().then(async () => {
  buildMenu();
  buildTray();
  void warmupStt().catch(() => {});
  // 권한 창은 창 띄우는 것을 막지 않게 뒤에서 돌린다 (이미 허락돼 있으면 아무 일도 안 한다).
  void askForMedia();
  await createWindow();
  // 목소리로 켜진 경우엔 배경 지킴이가 마이크를 완전히 놓을 틈을 주고 듣기 시작한다.
  if (wokeByVoice) setTimeout(startListening, 600);
  else startListening();
  // 앱이 꺼져 있을 때도 불리게 — 로그인 때마다 도는 배경 지킴이를 등록/갱신한다.
  if (app.isPackaged) {
    void installWakeAgent(app.getAppPath(), appBundlePath()).then((ok) => {
      wakeAgentOn = ok;
      buildTray();
    });
  }
  // 지킴이가 듣고 띄운 것이면 버튼을 누를 것 없이 곧바로 대기 모드로 들어간다.
  // 보통은 화면이 'jarvis:ready' 를 보내는 순간 깨어나고, 그 신호가 안 오면 3초 뒤 그냥 깨운다.
  if (wokeByVoice) setTimeout(wakeOnceByVoice, 3000);
  app.on('activate', () => {
    if (!window) void createWindow();
    else window.show();
  });
});

app.on('before-quit', () => {
  app.isQuitting = true;
  listening = false;
  listener?.kill();
  site?.close();
});

// 메뉴 막대에 남아 있어야 하므로 창을 다 닫아도 끝내지 않는다.
app.on('window-all-closed', () => {});
