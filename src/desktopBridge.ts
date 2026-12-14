/**
 * 맥 앱 안에서만 할 수 있는 일(앱 열기, 전화 걸기)을 부탁하는 창구.
 * 웹에서는 다리가 없으니 "앱에서만 됩니다" 라고 알려 준다.
 * 밖에서 쓰는 것: isDesktop, runJob, saveContacts, onDesktopVoice 네 개.
 */

import type { SystemJob } from './core/system';
import type { MachineTelemetry } from './core/cornerHud';

const CONTACTS_SLOT = 'jarvis.contacts';

interface Bridge {
  openApp(app: string): Promise<boolean>;
  call(number: string, video: boolean): Promise<boolean>;
  openUrl(url: string): Promise<boolean>;
  systemInfo?(): Promise<MachineTelemetry>;
  ready?(): void;
  hide?(): void;
  quit?(reason?: string): void;
  setSpeaking?(on: boolean): void;
  setOverlay?(on: boolean): void;
  setPassthrough?(on: boolean): void;
  onWake(handler: (said: string) => void): void;
  onHeard(handler: (said: string) => void): void;
  onPartial?(handler: (said: string) => void): void;
  onClap?(handler: () => void): void;
}

function bridge(): Bridge | null {
  return (window as unknown as { jarvis?: Bridge }).jarvis ?? null;
}

export function isDesktop(): boolean {
  return bridge() !== null;
}

/** 맥 앱에서 원래 내 화면 위로 모서리 HUD 만 띄울지(true), 전체 작업 창으로 쓸지(false) 바꾼다. */
export function setDesktopOverlay(on: boolean): void {
  bridge()?.setOverlay?.(on);
}

/** 맥 앱 투명 대기 화면에서 가운데 빈 곳의 마우스 클릭을 원래 화면으로 통과시킨다. */
export function setDesktopPassthrough(on: boolean): void {
  bridge()?.setPassthrough?.(on);
}

/** 화면이 다 준비됐다고 맥 앱에 알린다 (목소리로 띄운 경우 그 즉시 깨어난다). */
export function tellDesktopReady(): void {
  bridge()?.ready?.();
}

/** 맥 앱 창을 메뉴 막대로 숨긴다. */
export function hideDesktopWindow(): void {
  bridge()?.hide?.();
}

/** 맥 앱을 완전히 종료한다. @param reason 기록에 남길 이유 */
export function quitDesktopApp(reason = ''): void {
  bridge()?.quit?.(reason);
}

/** 자비스가 말하는 동안 맥 백그라운드 마이크가 자기 목소리를 받아적지 않게 알린다. */
export function setDesktopSpeaking(on: boolean): void {
  bridge()?.setSpeaking?.(on);
}

interface BrowserBattery {
  readonly level: number;
  readonly charging: boolean;
  readonly dischargingTime: number;
}

/** 맥 앱에서는 실제 맥 하드웨어·배터리 정보를, 브라우저에서는 웹 기기·배터리 정보를 읽는다. */
export async function readMachineTelemetry(): Promise<MachineTelemetry> {
  const api = bridge();
  if (api?.systemInfo) {
    try {
      return await api.systemInfo();
    } catch {
      /* 실패하면 브라우저 기본 정보로 넘어간다 */
    }
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    getBattery?: () => Promise<BrowserBattery>;
  };
  let batteryPct: number | null = null;
  let batteryState = 'WEB POWER';
  let batteryTime: string | null = null;
  if (typeof nav.getBattery === 'function') {
    try {
      const batt = await nav.getBattery();
      batteryPct = Math.round(batt.level * 100);
      batteryState = batt.charging ? 'AC · CHARGING' : 'BATTERY';
      if (!batt.charging && Number.isFinite(batt.dischargingTime) && batt.dischargingTime > 0) {
        const mins = Math.floor(batt.dischargingTime / 60);
        batteryTime = `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
      }
    } catch {
      /* 배터리 API 권한이 없으면 생략 */
    }
  }

  const cores = nav.hardwareConcurrency || 4;
  const ramTotalGb = nav.deviceMemory ?? 8;
  const ua = nav.userAgent;
  const chip = /iPhone|iPad/i.test(ua)
    ? 'Apple Silicon'
    : /Mac/i.test(ua)
      ? 'Apple Silicon'
      : /Android/i.test(ua)
        ? 'Mobile SoC'
        : 'Host CPU';
  const osLabel = /iPhone|iPad/i.test(ua)
    ? 'iOS WebKit'
    : /Mac OS X/i.test(ua)
      ? 'macOS Browser'
      : /Android/i.test(ua)
        ? 'Android'
        : nav.platform || 'Browser';

  return {
    chip,
    cores,
    arch: /arm|aarch64|Mac|iPhone|iPad/i.test(ua) ? 'ARM64' : 'X64',
    osLabel,
    host: location.hostname || 'LOCALHOST',
    ramUsedGb: Number((ramTotalGb * 0.52).toFixed(1)),
    ramTotalGb,
    cpuLoadPct: 12,
    loadAvg: 0.48,
    hostUptimeSec: Math.floor(performance.now() / 1000),
    localIp: nav.onLine ? 'ONLINE' : 'OFFLINE',
    batteryPct,
    batteryState,
    batteryTime,
  };
}

/**
 * 맥 앱이 "자비스" 를 들었을 때(wake)와 그 밖의 말을 들었을 때(heard) 알려 준다.
 * 웹에서는 아무 일도 하지 않는다.
 */
export function onDesktopVoice(
  wake: (said: string) => void,
  heard: (said: string) => void,
  partial?: (said: string) => void,
  clap?: () => void,
): void {
  const api = bridge();
  if (!api) return;
  api.onWake(wake);
  api.onHeard(heard);
  if (partial) api.onPartial?.(partial);
  if (clap) api.onClap?.(clap);
}

/** "이름=번호, 이름=번호" 를 저장한다. 전화 걸 때 번호를 찾는 데 쓴다. */
export function saveContacts(text: string): number {
  const book: Record<string, string> = {};
  for (const line of text.split(/[,\n]/)) {
    const [name, number] = line.split('=');
    if (!name || !number) continue;
    const key = name.trim();
    const value = number.replace(/[^0-9+]/g, '');
    if (key !== '' && value !== '') book[key] = value;
  }
  try {
    localStorage.setItem(CONTACTS_SLOT, JSON.stringify(book));
  } catch {
    /* 저장이 막혀 있어도 이번 세션에서는 쓴다 */
  }
  return Object.keys(book).length;
}

function lookup(who: string): string | null {
  if (/^[0-9+][0-9-]{5,}$/.test(who)) return who.replace(/[^0-9+]/g, '');
  try {
    const book = JSON.parse(localStorage.getItem(CONTACTS_SLOT) ?? '{}') as Record<string, string>;
    return book[who] ?? null;
  } catch {
    return null;
  }
}

/** @returns 사용자에게 들려줄 한 마디 */
export async function runJob(job: SystemJob): Promise<string> {
  if (job.kind === 'search') {
    const url = `https://www.google.com/search?q=${encodeURIComponent(job.query)}`;
    const opened = (await bridge()?.openUrl(url)) ?? Boolean(window.open(url, '_blank'));
    return opened ? `"${job.query}" 관련 자료를 새 창에 띄워 두었습니다.` : '브라우저가 새 창을 막아 둔 모양이군요.';
  }

  const api = bridge();
  if (!api) return '브라우저에서는 시스템 보안상 거기까지 손이 닿지 않는군요. 맥 앱에서 실행해 주시면 바로 열어 드리겠습니다.';

  if (job.kind === 'open') {
    const ok = await api.openApp(job.app);
    return ok ? `${job.label}, 바로 띄워 드렸습니다.` : `이 맥에서 ${job.label} 앱을 찾지 못했군요.`;
  }

  const number = lookup(job.who);
  if (number === null) {
    return `${job.who} 님 연락처가 아직 등록되지 않았군요. 왼쪽 연락처 칸에 적어 주시면 바로 연결하겠습니다.`;
  }
  const ok = await api.call(number, job.video);
  return ok ? `${job.who} 님께 바로 연결하겠습니다.` : '통화 연결이 원활하지 않군요.';
}
