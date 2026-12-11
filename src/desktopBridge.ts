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
  onWake(handler: (said: string) => void): void;
  onHeard(handler: (said: string) => void): void;
}

function bridge(): Bridge | null {
  return (window as unknown as { jarvis?: Bridge }).jarvis ?? null;
}

export function isDesktop(): boolean {
  return bridge() !== null;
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
    return opened ? `"${job.query}" 찾아 드렸습니다.` : '검색 창을 못 열었습니다.';
  }

  const api = bridge();
  if (!api) return '그건 맥 앱에서만 됩니다. 앱을 설치해 주세요.';

  if (job.kind === 'open') {
    const ok = await api.openApp(job.app);
    return ok ? `${job.label} 열었습니다.` : `${job.label} 을 못 찾았습니다.`;
  }

  const number = lookup(job.who);
  if (number === null) {
    return `${job.who} 님 번호를 모릅니다. 왼쪽 연락처 칸에 "${job.who}=번호" 로 넣어 주세요.`;
  }
  const ok = await api.call(number, job.video);
  return ok ? `${job.who} 님께 거는 중입니다.` : '전화를 못 걸었습니다.';
}
