/**
 * 박수를 가려낸다. 소리의 세기(0~100) 흐름만 보고 "짝—짝" 두 번을 찾는다.
 * 말소리처럼 길게 이어지는 소리는 한 번만 솟았다 보고 세지 않는다.
 * 밖에서 쓰는 것: noClaps, hearClap, hushClaps 세 개.
 */

export interface ClapState {
  /** 주변 소음의 기준선. 아직 한 번도 안 들었으면 null */
  readonly floor: number | null;
  /** 지금 소리가 기준선 위로 솟아 있나 (다시 내려와야 다음 박수로 센다) */
  readonly up: boolean;
  /** 첫 박수 시각(ms). 아직 없으면 null */
  readonly firstAt: number | null;
  /** 이 시각까지는 아무것도 세지 않는다 */
  readonly muteUntil: number;
}

/** 기준선보다 이만큼은 솟아야 박수로 본다 */
const RISE = 16;
/** 기준선 + 이 아래로 내려와야 다음 박수를 다시 센다 */
const DROP = 7;
/** 아무리 조용한 방이어도 이보다는 커야 박수다 */
const LOUD = 34;
/** 두 박수 사이 간격 (너무 붙어 있으면 한 번의 울림, 너무 멀면 남남) */
const MIN_GAP = 90;
const MAX_GAP = 900;
/** 두 번을 세고 난 뒤 쉬는 시간. 세 번째 박수에 또 불리지 않게 */
const REST = 1500;

export function noClaps(): ClapState {
  return { floor: null, up: false, firstAt: null, muteUntil: 0 };
}

/** 지금부터 ms 동안은 안 듣는다 (자비스가 말하는 동안 제 소리에 반응하지 않게) */
export function hushClaps(state: ClapState, now: number, ms: number): ClapState {
  const until = now + ms;
  if (until <= state.muteUntil) return state;
  return { ...state, firstAt: null, muteUntil: until };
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
  // 첫 소리는 기준선을 잡는 데만 쓴다.
  if (state.floor === null) {
    return { state: { ...state, floor: level }, doubled: false };
  }

  // 기준선은 천천히 오르고 빨리 내린다. 그래야 박수 한 번에 기준선이 끌려 올라가지 않는다.
  const rate = level > state.floor ? 0.03 : 0.25;
  const floor = state.floor + (level - state.floor) * rate;
  const high = level > floor + RISE && level > LOUD;

  if (now < state.muteUntil) {
    return { state: { ...state, floor, up: high, firstAt: null }, doubled: false };
  }

  let up = state.up;
  let firstAt = state.firstAt;
  let doubled = false;

  if (!up && high) {
    up = true;
    const gap = firstAt === null ? -1 : now - firstAt;
    if (gap >= MIN_GAP && gap <= MAX_GAP) {
      doubled = true;
      firstAt = null;
    } else {
      firstAt = now;
    }
  } else if (up && level < floor + DROP) {
    up = false;
  }

  // 짝 하고 한 번만 나고 말았으면 잊는다.
  if (!doubled && firstAt !== null && now - firstAt > MAX_GAP) firstAt = null;

  return {
    state: { floor, up, firstAt, muteUntil: doubled ? now + REST : state.muteUntil },
    doubled,
  };
}
