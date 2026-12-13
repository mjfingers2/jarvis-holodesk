// 맥 앱 껍데기. 안에 든 화면은 웹 버전과 똑같은 dist/app/ 이다.
// 늘 귀를 열어 두고 "자비스" 가 들리면 창을 앞으로 데려온다.
import { app, BrowserWindow, Menu, Tray, nativeImage, screen, shell, systemPreferences, ipcMain } from 'electron';
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveFolder } from './server.js';

const here = dirname(fileURLToPath(import.meta.url));
const distRoot = join(here, '..', 'dist');
const devUrl = process.env['JARVIS_DEV_URL'];

/** 이 말이 들리면 깨어난다 */
const WAKE_WORDS = ['자비스', '쟈비스', '자비쓰', 'jarvis'];

let window = null;
let tray = null;
let site = null;
let listener = null;
let listening = true;

/* ───────── 맥 기능 창구 ───────── */

function runCommand(file, args) {
  return new Promise((done) => {
    execFile(file, args, (error) => done(!error));
  });
}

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
ipcMain.on('jarvis:setOverlay', (_event, on) => {
  if (!window) return;
  const overlay = Boolean(on);
  window.setAlwaysOnTop(overlay, overlay ? 'floating' : 'normal');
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

  listener = spawn(binary, [], { stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  listener.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) handleHeard(line.trim());
  });
  listener.on('exit', () => {
    listener = null;
    // 끊기면 잠시 뒤 다시 붙는다 (권한 거절이면 조용히 포기)
    if (listening) setTimeout(startListening, 4000);
  });
}

function handleHeard(line) {
  if (line === '') return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof message.text !== 'string' || !message.final) return;

  const said = message.text;
  const squished = said.toLowerCase().replace(/\s+/g, '');
  const woke = WAKE_WORDS.some((word) => squished.includes(word));

  if (woke) {
    wake(said);
    return;
  }
  // 이미 떠 있을 때만 보통 말도 전달한다 (몰래 받아적지 않는다)
  if (window?.isVisible()) window.webContents.send('jarvis:heard', said);
}

function wake(said) {
  if (!window) return;
  if (!window.isVisible()) window.show();
  window.focus();
  window.webContents.send('jarvis:wake', said);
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
      { type: 'separator' },
      { label: '끝내기', click: () => app.quit() },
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
  await askForMedia();
  await createWindow();
  startListening();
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
