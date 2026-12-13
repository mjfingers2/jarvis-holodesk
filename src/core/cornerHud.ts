/**
 * 대기 모드에서 투명 화면 전체(구석만이 아니라 위·아래·양옆·안쪽 격자·정중앙까지)에
 * 배경 박스 없이 띄울 파란색 자비스 글자들을 만든다.
 * 실제 맥 하드웨어·배터리 정보와 제작자(MJ KANG) 표시를 포함한다.
 * 밖에서 쓰는 것: buildCornerHud 하나.
 */

export interface MachineTelemetry {
  readonly chip: string;
  readonly cores: number;
  readonly arch: string;
  readonly osLabel: string;
  readonly host: string;
  readonly ramUsedGb: number;
  readonly ramTotalGb: number;
  readonly cpuLoadPct: number;
  readonly loadAvg: number;
  readonly hostUptimeSec: number;
  readonly localIp: string;
  readonly batteryPct: number | null;
  readonly batteryState: string;
  readonly batteryTime: string | null;
}

export interface CornerHudInput {
  /** 자비스가 깨어난 뒤 흐른 시간(ms) */
  readonly uptimeMs: number;
  /** 지금 시각 문자열 (예: "21:48:03") */
  readonly clockText: string;
  /** 오늘 날짜 문자열 (예: "12월 13일 (일)") */
  readonly dateText: string;
  /** 마이크 소리 세기 (0~100) */
  readonly soundLevel: number;
  /** 지금까지 스캔한 물건 수 */
  readonly scansCount: number;
  /** 지금 착용한 장비 수 */
  readonly wearingCount: number;
  /** 바깥 날씨 한 줄 (아직 모르면 null) */
  readonly weatherLabel: string | null;
  /** 화면 가로·세로 픽셀 및 배율 */
  readonly width: number;
  readonly height: number;
  readonly dpr?: number;
  /** 맥 데스크톱 투명 오버레이인지 여부 */
  readonly desktop: boolean;
  /** 실제 맥/기기 하드웨어·배터리 정보 */
  readonly machine?: MachineTelemetry | null;
}

export interface CornerHud {
  readonly topLeft: readonly string[];
  readonly topCenter: string;
  readonly topRight: readonly string[];
  readonly leftRail: readonly string[];
  readonly rightRail: readonly string[];
  readonly innerGrid: readonly [string, string, string, string];
  readonly centerTop: string;
  readonly centerMaker: string;
  readonly centerSub: string;
  readonly bottomLeft: readonly string[];
  readonly bottomCenter: string;
  readonly bottomRight: readonly string[];
}

const BARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

const FALLBACK_MACHINE: MachineTelemetry = {
  chip: 'Apple Silicon',
  cores: 8,
  arch: 'ARM64',
  osLabel: 'macOS',
  host: 'MAC-NODE',
  ramUsedGb: 8.4,
  ramTotalGb: 16,
  cpuLoadPct: 14,
  loadAvg: 0.85,
  hostUptimeSec: 3600,
  localIp: 'LOCAL',
  batteryPct: null,
  batteryState: 'AC POWER',
  batteryTime: null,
};

function pad(n: number, digits: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(digits, '0');
}

function formatUptime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(safe / 1000);
  const hh = pad(Math.floor(totalSec / 3600), 2);
  const mm = pad(Math.floor((totalSec % 3600) / 60), 2);
  const ss = pad(totalSec % 60, 2);
  const cs = pad(Math.floor((safe % 1000) / 10), 2);
  return `${hh}:${mm}:${ss}.${cs}`;
}

function formatHostUptime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const days = Math.floor(safe / 86400);
  const hours = pad(Math.floor((safe % 86400) / 3600), 2);
  const mins = pad(Math.floor((safe % 3600) / 60), 2);
  return days > 0 ? `${days}d ${hours}h ${mins}m` : `${hours}h ${mins}m`;
}

function barMeter(pct: number, slots = 10, fillChar = '█', emptyChar = '·'): string {
  const clamped = Math.min(100, Math.max(0, pct));
  const filled = Math.round((clamped / 100) * slots);
  return `${fillChar.repeat(filled)}${emptyChar.repeat(slots - filled)}`;
}

function spectrumStrip(level: number, uptimeMs: number, count = 16): string {
  const base = Math.min(100, Math.max(0, level)) / 100;
  const t = uptimeMs / 170;
  let out = '';
  for (let i = 0; i < count; i++) {
    const wave = (Math.sin(t + i * 0.78) + 1) * 0.5;
    const energy = Math.min(1, base * (0.55 + wave * 0.75) + 0.1 * wave);
    const idx = Math.min(BARS.length - 1, Math.floor(energy * BARS.length));
    out += BARS[idx] ?? '▁';
  }
  return out;
}

function signed(value: number, digits = 4): string {
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

function formatBattery(m: MachineTelemetry, slots = 10): string {
  if (m.batteryPct === null) {
    return `${m.batteryState} [${barMeter(100, slots)}]`;
  }
  const pct = Math.min(100, Math.max(0, Math.round(m.batteryPct)));
  const rem = m.batteryTime ? ` · ${m.batteryTime} REM` : '';
  return `${pad(pct, 3)}% [${barMeter(pct, slots)}] ${m.batteryState}${rem}`;
}

export function buildCornerHud(input: CornerHudInput): CornerHud {
  const m = input.machine ?? FALLBACK_MACHINE;
  const sec = Math.max(0, input.uptimeMs) / 1000;
  const tick = pad(Math.floor(input.uptimeMs / 50) % 1000000, 6);
  const sound = Math.min(100, Math.max(0, Math.round(input.soundLevel)));
  const vx = Math.sin(sec * 0.9) * 0.0048;
  const vy = Math.cos(sec * 0.7) * 0.0034;
  const vz = 0.9998 - Math.abs(vx) * 0.1;
  const coreTemp = (36.2 + Math.sin(sec * 0.35) * 0.4).toFixed(1);
  const flux = (99.4 + Math.cos(sec * 0.6) * 0.5).toFixed(1);
  const hexAddr = `0x${(0x5fe300 + (Math.floor(sec * 8) & 0xff)).toString(16).toUpperCase()}`;
  const ramPct = m.ramTotalGb > 0 ? Math.min(100, Math.round((m.ramUsedGb / m.ramTotalGb) * 100)) : 50;
  const dpr = input.dpr ? `@${Number(input.dpr.toFixed(1))}x` : '@1x';
  const battShort = m.batteryPct !== null ? `BATT ${m.batteryPct}% (${m.batteryState})` : m.batteryState;
  const compact = input.width < 760 || input.height < 520;

  const innerGrid: readonly [string, string, string, string] = [
    `+ SEC.NW // ${m.chip.slice(0, 16)} · ${m.cores}C`,
    `SEC.NE // ${battShort} +`,
    `+ SEC.SW // RAM ${m.ramUsedGb}/${m.ramTotalGb}GB (${ramPct}%)`,
    `SEC.SE // NET ${m.localIp} · ${hexAddr} +`,
  ];

  const centerTop = '── ◈  J . A . R . V . I . S .   H O L O G R A P H I C   S Y S T E M  ◈ ──';
  const centerMaker = 'CREATED BY  MJ KANG';
  const centerSub = `${m.chip.toUpperCase()} · ${m.osLabel.toUpperCase()} · ${battShort} · MK-VII`;

  if (compact) {
    return {
      topLeft: [
        'J.A.R.V.I.S. // MK-VII',
        `${m.chip.slice(0, 18)} · ${m.cores}C`,
        `${m.osLabel} · UP ${formatHostUptime(m.hostUptimeSec)}`,
        `CPU ${pad(m.cpuLoadPct, 2)}% [${barMeter(m.cpuLoadPct, 6, '|')}]`,
        `MIC ${pad(sound, 3)}% [${barMeter(sound, 6, '|')}]`,
        `MESH ${pad(input.scansCount, 2)} · GEAR ${pad(input.wearingCount, 2)}`,
      ],
      topCenter: `KST ${input.clockText} · ${input.weatherLabel ?? 'ATMOS READY'}`,
      topRight: [
        m.batteryPct !== null ? `BATT ${m.batteryPct}% [${barMeter(m.batteryPct, 6)}] ${m.batteryState}` : m.batteryState,
        `RAM ${m.ramUsedGb}/${m.ramTotalGb}GB (${ramPct}%)`,
        `${input.width}×${input.height} ${dpr} · 60Hz`,
        `NET ${m.localIp}`,
        `VEC ${signed(vx, 3)}/${signed(vy, 3)}`,
        `BUS ${hexAddr} · 0.4ms`,
      ],
      leftRail: [`${signed(Math.sin(sec * 0.4) * 12, 0)}°`, '┼──', '│──', '▶──', '│──', '┼──'],
      rightRail: [`${signed(Math.cos(sec * 0.45) * 8, 0)}°`, '──┼', '──│', '──◀', '──│', '──┼'],
      innerGrid,
      centerTop: '◈ J.A.R.V.I.S. HOLOGRAPHIC OS ◈',
      centerMaker,
      centerSub: `${m.chip.slice(0, 16)} · ${battShort}`,
      bottomLeft: [
        'WAKE :: "자비스" | 박수×2',
        `SPEC [${spectrumStrip(sound, input.uptimeMs, 10)}] ${pad(sound, 2)}dB`,
        'PROTO :: "홀로데스크 열어"',
      ],
      bottomCenter: `BY MJ KANG · [${pad(Math.floor(input.width / 16), 2)}×${pad(Math.floor(input.height / 16), 2)}]`,
      bottomRight: [
        `CMD.MOBILE // ${hexAddr} · LOCAL-ONLY`,
        `UPT ${formatUptime(input.uptimeMs)} · LISTENING`,
      ],
    };
  }

  const phase = Math.floor(sec * 4) % 9;

  const topLeft = [
    'SYS.CORE   // J.A.R.V.I.S. MK-VII [ONLINE]',
    `PROCESSOR  :: ${m.chip} · ${m.cores}-CORE ${m.arch}`,
    `HOST.OS    :: ${m.osLabel} · NODE ${m.host}`,
    `MAC.UPTIME :: ${formatHostUptime(m.hostUptimeSec)} · LOAD ${m.loadAvg.toFixed(2)}`,
    `CPU.LOAD   :: ${pad(m.cpuLoadPct, 3)}% [${barMeter(m.cpuLoadPct, 12, '|')}]`,
    `JARVIS.UP  :: ${formatUptime(input.uptimeMs)} · #${tick}`,
    `REACTOR    :: FLUX ${flux}% · CORE ${coreTemp}°C`,
    `SURFACE    :: ${input.desktop ? 'FULL-SCREEN TRANSPARENT MAC HUD' : 'FULL-FIELD LIVE OPTIC HUD'}`,
    'PRIVACY    :: LOCAL-ONLY SANDBOX · ZERO UPLOAD',
  ];

  const topCenter = `CHRONO :: KST ${input.clockText} · ${input.dateText}   //   ENV :: ${input.weatherLabel ?? 'ATMOS TELEMETRY STANDBY'}   //   VIEWPORT :: ${input.width}×${input.height}${dpr} 60Hz`;

  const topRight = [
    `BATTERY    // ${formatBattery(m, 10)}`,
    `MEMORY.RAM :: ${m.ramUsedGb.toFixed(1)} / ${m.ramTotalGb.toFixed(1)} GB [${barMeter(ramPct, 10)}] ${ramPct}%`,
    `NET.LINK   :: ${m.localIp} · ENCRYPTED LOCAL BUS`,
    `AUDIO.RX   :: 48.0kHz · LVL ${pad(sound, 3)}% [${barMeter(sound, 10, '|')}]`,
    'CLAP.GATE  :: 2-PULSE ARMED (90..900ms / +16dB)',
    'OPTIC.3D   :: SILHOUETTE + AI DEPTH MATRIX READY',
    `SCAN.CACHE :: ${pad(input.scansCount, 2)} MESH · ${pad(input.wearingCount, 2)} GEAR RIGGED`,
    `MEM.ADDR   :: ${hexAddr} · LATENCY 0.4ms`,
    'HOLODESK   :: STANDBY · AWAITING VOICE TRIGGER',
  ];

  const leftRail = [
    `AZIMUTH ${signed(Math.sin(sec * 0.4) * 14, 1)}°`,
    '┼─── +045° · LOCK',
    '│─── +030°',
    '│─── +015°',
    `▶───  00${phase}° · TRACK`,
    '│─── -015°',
    '│─── -030°',
    '┼─── -045° · SYNC',
    `WAVE [${spectrumStrip(sound, input.uptimeMs, 8)}]`,
    `CPU.C0..C${Math.max(1, m.cores - 1)} :: ACTIVE`,
    `CH.0${(phase % 4) + 1} :: KOR-KR`,
  ];

  const rightRail = [
    `ELEVATION ${signed(Math.cos(sec * 0.45) * 9, 1)}°`,
    'NORM · +045° ───┼',
    '       +030° ───│',
    '       +015° ───│',
    `SYNC ·  0${pad(sound, 2)}dB ───◀`,
    '       -015° ───│',
    '       -030° ───│',
    'GRID · -045° ───┼',
    `VEC.X ${signed(vx)} rad`,
    `VEC.Y ${signed(vy)} rad`,
    `VEC.Z ${signed(vz)} rad`,
  ];

  const bottomLeft = [
    'VOICE.BUS  // WAKE="자비스" | CLAP×2 | TEXT',
    `SPECTRUM   :: [${spectrumStrip(sound, input.uptimeMs, 16)}] ${pad(sound, 3)}dB*`,
    'CH.01 SPEECH  :: CONTINUOUS KOREAN RECOGNITION',
    'CH.02 ACOUSTIC :: FLOOR-ADAPTIVE TRANSIENT GATE',
    'PROTO.OPEN :: "홀로데스크 열어" -> 3D WORKBENCH',
    'PROTO.SCAN :: "스캔해" -> AUTO-OPEN + GLTF 2.0',
  ];

  const bottomCenter = `ARCHITECT :: MJ KANG  //  GRID [00..${pad(Math.floor(input.width / 16), 2)}×${pad(Math.floor(input.height / 16), 2)}]  //  PASSTHROUGH ACTIVE`;

  const bottomRight = [
    'CMD.FIELD  // DIRECT TEXT & VOICE DISPATCH',
    `SYS.HEALTH :: ${m.osLabel} · RAM ${ramPct}% · CPU ${m.cpuLoadPct}%`,
    `NODE.HASH  :: ${hexAddr} · AES-LOCAL GUARD`,
  ];

  return {
    topLeft,
    topCenter,
    topRight,
    leftRail,
    rightRail,
    innerGrid,
    centerTop,
    centerMaker,
    centerSub,
    bottomLeft,
    bottomCenter,
    bottomRight,
  };
}
