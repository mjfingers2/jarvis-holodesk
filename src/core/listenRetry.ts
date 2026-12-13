/**
 * 음성 인식이 끊겼을 때 "다시 들을지, 얼마 뒤에" 를 정한다.
 * 휴대폰 브라우저는 조용하면 제멋대로 끊고, 너무 빨리 다시 켜면 또 끊긴다.
 * 밖에서 쓰는 것: planRestart 하나.
 */

/** 다시 켜도 소용없는 끊김 — 사용자가 직접 허락해야 한다. */
const GIVE_UP = ['not-allowed', 'service-not-allowed'];

/** 이보다 짧게 돌다 끊겼으면 "제대로 못 듣고 있다" 로 본다. */
const TOO_SHORT_MS = 1000;

const FIRST_WAIT_MS = 300;
const MAX_WAIT_MS = 10_000;

export interface Restart {
  /** 이만큼 쉬었다가 다시 켠다 */
  readonly delayMs: number;
  /** 바로 또 끊긴 횟수. 다음 번 계산에 그대로 넣는다 */
  readonly fails: number;
}

/**
 * @param error 마지막 끊김 사유 (없으면 null)
 * @param ranMs 이번에 들은 시간
 * @param fails 지금까지 바로 끊긴 횟수
 * @returns 다시 켤 계획. null 이면 포기한다.
 */
export function planRestart(error: string | null, ranMs: number, fails: number): Restart | null {
  if (error !== null && GIVE_UP.includes(error)) return null;

  // 한참 듣다 끊긴 거면 흔한 일이라 바로 다시 켜고, 횟수도 지운다.
  if (ranMs >= TOO_SHORT_MS) return { delayMs: FIRST_WAIT_MS / 2, fails: 0 };

  // 켜자마자 끊기면 뭔가 막혀 있다는 뜻이라 점점 더 뜸하게 두드린다.
  const next = fails + 1;
  const wait = Math.min(FIRST_WAIT_MS * 2 ** (next - 1), MAX_WAIT_MS);
  return { delayMs: wait, fails: next };
}
