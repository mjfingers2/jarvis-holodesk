/**
 * 맥 앱 안에서만 할 수 있는 일(앱 열기, 전화 걸기)을 부탁하는 창구.
 * 웹에서는 다리가 없으니 "앱에서만 됩니다" 라고 알려 준다.
 * 밖에서 쓰는 것: isDesktop, runJob, saveContacts, onDesktopVoice 네 개.
 */

import type { SystemJob } from './core/system';

const CONTACTS_SLOT = 'jarvis.contacts';

interface Bridge {
  openApp(app: string): Promise<boolean>;
  call(number: string, video: boolean): Promise<boolean>;
  openUrl(url: string): Promise<boolean>;
  setOverlay?(on: boolean): void;
  setPassthrough?(on: boolean): void;
  onWake(handler: (said: string) => void): void;
  onHeard(handler: (said: string) => void): void;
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

/**
 * 맥 앱이 "자비스" 를 들었을 때(wake)와 그 밖의 말을 들었을 때(heard) 알려 준다.
 * 웹에서는 아무 일도 하지 않는다.
 */
export function onDesktopVoice(wake: (said: string) => void, heard: (said: string) => void): void {
  const api = bridge();
  if (!api) return;
  api.onWake(wake);
  api.onHeard(heard);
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
