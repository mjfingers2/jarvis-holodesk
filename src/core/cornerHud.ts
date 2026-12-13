/**
 * 대기 모드에서 화면 가운데는 비워 두고 네 모서리와 양옆 가장자리에 띄울
 * 파란색 자비스 계기판 글자들을 만든다.
 * 밖에서 쓰는 것: buildCornerHud 하나.
 */

export interface CornerHudInput {
  /** 깨어난 뒤 흐른 시간(ms) */
  readonly uptimeMs: number;
  /** 지금 시각 문자열 (예: "11:24:08") */
  readonly clockText: string;
  /** 오늘 날짜 문자열 (예: "12월 13일 일요일") */
  readonly dateText: string;
  /** 마이크 소리 세기 (0~100) */
  readonly soundLevel: number;
  /** 지금까지 스캔한 물건 수 */
  readonly scansCount: number;
  /** 지금 착용한 장비 수 */
  readonly wearingCount: number;
  /** 바깥 날씨 한 줄 (아직 모르면 null) */
  readonly weatherLabel: string | null;
  /** 화면 가로·세로 픽셀 */
  readonly width: number;
  readonly height: number;
  /** 맥 데스크톱 투명 오버레이인지 여부 */
  readonly desktop: boolean;
}

export interface CornerHud {
  readonly topLeft: readonly string[];
  readonly topRight: readonly string[];
  readonly bottomLeft: readonly string[];
  readonly bottomRight: readonly string[];
  readonly leftRail: readonly string[];
  readonly rightRail: readonly string[];
}

const BARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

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

function levelMeter(level: number, slots = 12): string {
  const clamped = Math.min(100, Math.max(0, level));
  const filled = Math.round((clamped / 100) * slots);
  return `${'|'.repeat(filled)}${'·'.repeat(slots - filled)}`;
}

function spectrumStrip(level: number, uptimeMs: number): string {
  const base = Math.min(100, Math.max(0, level)) / 100;
  const t = uptimeMs / 180;
  let out = '';
  for (let i = 0; i < 14; i++) {
    const wave = (Math.sin(t + i * 0.85) + 1) * 0.5;
    const energy = Math.min(1, base * (0.55 + wave * 0.75) + 0.08 * wave);
    const idx = Math.min(BARS.length - 1, Math.floor(energy * BARS.length));
    out += BARS[idx] ?? '▁';
  }
  return out;
}

function signed(value: number, digits = 4): string {
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

export function buildCornerHud(input: CornerHudInput): CornerHud {
  const sec = Math.max(0, input.uptimeMs) / 1000;
  const tick = pad(Math.floor(input.uptimeMs / 50) % 1000000, 6);
  const sound = Math.min(100, Math.max(0, Math.round(input.soundLevel)));
  const vx = Math.sin(sec * 0.9) * 0.0048;
  const vy = Math.cos(sec * 0.7) * 0.0034;
  const vz = 0.9998 - Math.abs(vx) * 0.1;
  const coreTemp = (36.2 + Math.sin(sec * 0.35) * 0.4).toFixed(1);
  const flux = (99.4 + Math.cos(sec * 0.6) * 0.5).toFixed(1);
  const hexAddr = `0x${(0x5fe300 + (Math.floor(sec * 8) & 0xff)).toString(16).toUpperCase()}`;
  const compact = input.width < 760 || input.height < 520;

  if (compact) {
    return {
      topLeft: [
        'J.A.R.V.I.S. // MK-VII',
        `UPT ${formatUptime(input.uptimeMs)}`,
        `FLX ${flux}% · ${coreTemp}°C`,
        `MIC ${pad(sound, 3)}% [${levelMeter(sound, 8)}]`,
        'CLAP×2 GATE :: ARMED',
        `MESH ${pad(input.scansCount, 2)} · GEAR ${pad(input.wearingCount, 2)}`,
      ],
      topRight: [
        `KST ${input.clockText}`,
        input.dateText,
        `${input.width}×${input.height} · 60Hz`,
        input.weatherLabel ?? 'ATMOS STANDBY',
        `VEC ${signed(vx, 3)}/${signed(vy, 3)}`,
        `BUS ${hexAddr} · 0.4ms`,
      ],
      bottomLeft: [
        'WAKE :: "자비스" | 박수×2',
        `SPEC [${spectrumStrip(sound, input.uptimeMs).slice(0, 10)}] ${pad(sound, 2)}dB`,
        'PROTO :: "홀로데스크 열어"',
      ],
      bottomRight: [
        `CMD.MOBILE // ${hexAddr} · LOCAL-ONLY`,
        `GRID [00..${pad(Math.floor(input.width / 16), 2)}] · LISTENING`,
      ],
      leftRail: [`${signed(Math.sin(sec * 0.4) * 12, 0)}°`, '┼─', '│', '▶─', '│', '┼─'],
      rightRail: [`${signed(Math.cos(sec * 0.45) * 8, 0)}°`, '─┼', '│', '─◀', '│', '─┼'],
    };
  }

  const topLeft = [
    'SYS.CORE // J.A.R.V.I.S. MK-VII [ONLINE]',
    `SURFACE  :: ${input.desktop ? 'DESKTOP PASSTHROUGH · CLEAR' : 'LIVE OPTIC FEED · CLEAR'}`,
    `UPTIME   :: ${formatUptime(input.uptimeMs)} · #${tick}`,
    `REACTOR  :: FLUX ${flux}% · TEMP ${coreTemp}°C`,
    `AUDIO.RX :: 48.0kHz · ${pad(sound, 3)}% [${levelMeter(sound)}]`,
    'CLAP.DET :: 2-PULSE ARMED (90..900ms / +16dB)',
    `SCAN.BUF :: ${pad(input.scansCount, 2)} MESH · GEAR ${pad(input.wearingCount, 2)} RIGGED`,
    'PRIVACY  :: LOCAL-ONLY SANDBOX · ZERO UPLOAD',
  ];

  const topRight = [
    `CHRONO   :: KST ${input.clockText} · ${input.dateText}`,
    `VIEWPORT :: ${input.width}×${input.height}px · EDGE-LOCK 60Hz`,
    `ENV.EXT  :: ${input.weatherLabel ?? 'ATMOS TELEMETRY STANDBY'}`,
    `VEC.AXIS :: X ${signed(vx)} · Y ${signed(vy)}`,
    `VEC.NORM :: Z ${signed(vz)} · DRIFT 0.0002`,
    'OPTIC.3D :: SILHOUETTE + DEPTH MATRIX READY',
    `MEM.BUS  :: ${hexAddr} · LATENCY 0.4ms`,
    'HOLODESK :: STANDBY · AWAITING VOICE TRIGGER',
  ];

  const bottomLeft = [
    'VOICE.BUS // WAKE="자비스" | CLAP×2 | TEXT',
    `SPECTRUM :: [${spectrumStrip(sound, input.uptimeMs)}] ${pad(sound, 3)}dB*`,
    'CH.01 KR :: CONTINUOUS SPEECH RECOGNITION',
    'CH.02 AC :: FLOOR-ADAPTIVE TRANSIENT GATE',
    'PROTO.A1 :: "홀로데스크 열어" -> WORKBENCH',
    'PROTO.A2 :: "스캔해" -> AUTO-STAGE + 3D.GLB',
  ];

  const bottomRight = [
    'CMD.EDGE // DIRECT CONSOLE & QUICK TRIGGERS',
    `GRID.MAP :: [00,00]..[${pad(Math.floor(input.width / 16), 2)},${pad(Math.floor(input.height / 16), 2)}] · CENTER CLEAR`,
    `LINK.SEC :: AES-LOCAL · NODE ${hexAddr}`,
    'STATE    :: LISTENING · READY FOR INSTRUCTION',
  ];

  const phase = Math.floor(sec * 4) % 8;
  const leftRail = [
    `AZ ${signed(Math.sin(sec * 0.4) * 12, 1)}°`,
    '┼── 030',
    '│── 015',
    `▶── 00${phase}`,
    '│── 015',
    '┼── 030',
    `CH.${pad(phase + 1, 2)}`,
  ];

  const rightRail = [
    `EL ${signed(Math.cos(sec * 0.45) * 8, 1)}°`,
    '030 ──┼',
    '015 ──│',
    `0${pad(sound, 2)} ──◀`,
    '015 ──│',
    '030 ──┼',
    `SYN.${flux}`,
  ];

  return { topLeft, topRight, bottomLeft, bottomRight, leftRail, rightRail };
}
