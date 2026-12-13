/**
 * 박수를 가려낸다. 소리의 세기(0~100) 흐름만 보고 "짝—짝" 두 번을 찾는다.
 * - 실제 방에서는 첫 박수 뒤 벽 울림(잔향)이 남으므로, 바닥까지 다 안 꺼져도
 *   고점(peak)에서 뚜렷하게 꺾여 내려오면 저점(valley)을 추적하다가 다시 튀어 오를 때 다음 박수로 센다.
 * - 내려가는 중인 잔향 꼬리는 valley 만 낮출 뿐 새 박수로 오해하지 않는다.
 * 밖에서 쓰는 것: noClaps, hearClap, hushClaps 세 개.
 */

export interface ClapState {
  /** 주변 소음의 기준선. 아직 한 번도 안 들었으면 null */
  readonly floor: number | null;
  /** 지금 소리가 박수 고점 구간에 있나 */
  readonly up: boolean;
  /** 이번 박수가 치솟은 최고 세기 */
  readonly peak: number;
  /** 잔향 위에서 다음 박수를 기다릴 때의 저점 (바닥까지 내려왔으면 null) */
  readonly valley: number | null;
  /** 첫 박수 시각(ms). 아직 없으면 null */
  readonly firstAt: number | null;
  /** 이 시각까지는 아무것도 세지 않는다 */
  readonly muteUntil: number;
}

/** 기준선보다 이만큼은 솟아야 박수로 본다 */
const RISE = 12;
/** 기준선 + 이 아래로 내려오면 잔향이 완전히 걷힌 것으로 본다 */
const DROP = 7;
/** 잔향이 남아 있어도 고점에서 이만큼 꺾이면 첫 박수는 끝난 것으로 본다 */
const PEAK_DROP = 14;
/** 잔향 저점(valley)에서 다시 이만큼 튀어 올라야 두 번째 박수로 본다 */
const REBOUND = 8;
/** 아무리 조용한 방이어도 이보다는 커야 박수다 */
const LOUD = 26;
/** 두 박수 사이 간격 (너무 붙어 있으면 한 번의 울림, 너무 멀면 남남) */
const MIN_GAP = 85;
const MAX_GAP = 1050;
/** 두 번을 세고 난 뒤 쉬는 시간. 세 번째 박수에 또 불리지 않게 */
const REST = 1500;

export function noClaps(): ClapState {
  return { floor: null, up: false, peak: 0, valley: null, firstAt: null, muteUntil: 0 };
}

/** 지금부터 ms 동안은 안 듣는다 (자비스가 말하는 동안 제 소리에 반응하지 않게) */
export function hushClaps(state: ClapState, now: number, ms: number): ClapState {
  const until = now + ms;
  if (until <= state.muteUntil) return state;
  return { ...state, up: false, peak: 0, valley: null, firstAt: null, muteUntil: until };
}

/**
 * 소리 한 번을 듣는다. 초당 수십 번 불러 주는 것을 전제로 한다.
 * @param level 0~100
 * @returns doubled 가 true 면 방금 박수를 두 번 친 것
 */
export function hearClap(
  state: ClapState,
  level: number,
  now: number,
): { readonly state: ClapState; readonly doubled: boolean } {
  if (state.floor === null) {
    return { state: { ...state, floor: level }, doubled: false };
  }

  const rate = level > state.floor ? (state.up ? 0.008 : 0.025) : 0.25;
  const floor = state.floor + (level - state.floor) * rate;
  const high = level > floor + RISE && level > LOUD;

  if (now < state.muteUntil) {
    return {
      state: { ...state, floor, up: high, peak: high ? level : 0, valley: null, firstAt: null },
      doubled: false,
    };
  }

  let up = state.up;
  let peak = state.peak;
  let valley = state.valley;
  let firstAt = state.firstAt;
  let doubled = false;

  if (!up) {
    if (level < floor + DROP) {
      valley = null;
    } else if (valley !== null && level < valley) {
      valley = level;
    }
    const rebounded = valley === null || level >= valley + REBOUND;
    if (high && rebounded) {
      up = true;
      peak = level;
      valley = null;
      const gap = firstAt === null ? -1 : now - firstAt;
      if (gap >= MIN_GAP && gap <= MAX_GAP) {
        doubled = true;
        firstAt = null;
      } else {
        firstAt = now;
      }
    }
  } else {
    if (level > peak) peak = level;
    if (level < floor + DROP) {
      up = false;
      peak = 0;
      valley = null;
    } else if (level <= peak - PEAK_DROP) {
      up = false;
      peak = 0;
      valley = level;
    }
  }

  if (!doubled && firstAt !== null && now - firstAt > MAX_GAP) {
    firstAt = null;
    valley = null;
  }

  return {
    state: { floor, up, peak, valley, firstAt, muteUntil: doubled ? now + REST : state.muteUntil },
    doubled,
  };
}
