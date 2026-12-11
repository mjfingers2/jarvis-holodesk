/**
 * 웹캠이 찾아낸 손가락 점 21개를 "집었다 / 놓았다 / 어디를" 하나로 바꾼다.
 * 밖에서 쓰는 것: readPinch 하나.
 */

export interface HandPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PinchState {
  /** 엄지와 검지를 붙였나 */
  readonly pinching: boolean;
  /** 손끝 위치 (0~1, 화면 비율) */
  readonly x: number;
  readonly y: number;
  /** 0(활짝)~1(꽉 붙임) */
  readonly strength: number;
}

const THUMB_TIP = 4;
const INDEX_TIP = 8;
const WRIST = 0;
const MIDDLE_MCP = 9;

/** 붙였다고 보는 거리(손 크기 대비). 두 값이 다른 이유: 경계에서 깜빡이지 않게. */
const CLOSE_AT = 0.38;
const OPEN_AT = 0.55;

const IDLE: PinchState = { pinching: false, x: 0.5, y: 0.5, strength: 0 };

function distance(a: HandPoint, b: HandPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * @param landmarks 손가락 점 21개. 모자라면 "손 없음"으로 본다.
 * @param wasPinching 바로 앞 프레임에서 집고 있었는지
 */
export function readPinch(landmarks: readonly HandPoint[], wasPinching: boolean): PinchState {
  const thumb = landmarks[THUMB_TIP];
  const index = landmarks[INDEX_TIP];
  const wrist = landmarks[WRIST];
  const palm = landmarks[MIDDLE_MCP];
  if (landmarks.length < 21 || !thumb || !index || !wrist || !palm) return IDLE;

  const handSize = distance(wrist, palm);
  if (handSize <= 1e-6) return IDLE;

  const gap = distance(thumb, index) / handSize;
  const limit = wasPinching ? OPEN_AT : CLOSE_AT;
  const pinching = gap < limit;
  const strength = Math.min(1, Math.max(0, 1 - gap / OPEN_AT));

  return {
    pinching,
    x: (thumb.x + index.x) / 2,
    y: (thumb.y + index.y) / 2,
    strength,
  };
}
