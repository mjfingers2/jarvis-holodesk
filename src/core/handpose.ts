/**
 * 손 하나의 "모양"(주먹·보자기·가리키기…)과 "동작"(쓸어넘기기·밀기·쥐기)을 읽는다.
 * 집기(엄지+검지)는 pinch.ts 가 맡고, 여기는 손 전체 모양만 본다.
 * 밖에서 쓰는 것: emptyPoseState, trackPose 두 개.
 */

import type { HandPoint } from './pinch';

/** 손 모양 */
export type HandShape =
  | 'none' // 손이 안 보임
  | 'fist' // 주먹
  | 'open' // 보자기 (활짝)
  | 'point' // 검지만 (가리키기)
  | 'peace' // 검지+중지 (브이)
  | 'thumb' // 엄지만 (엄지 척)
  | 'other'; // 그 밖

/** 한 번만 일어나는 동작 */
export type HandAction =
  | 'swipeLeft'
  | 'swipeRight'
  | 'push' // 손바닥을 앞으로 쭉
  | 'pull' // 손을 앞으로 당겨 옴
  | 'grab' // 보자기 → 주먹
  | 'release' // 주먹 → 보자기
  | 'pointHold' // 검지로 잠깐 가리키고 있기
  | 'peaceHold' // 브이로 잠깐 있기
  | 'thumbHold'; // 엄지 척 하고 잠깐 있기

export interface HandPose {
  readonly shape: HandShape;
  /** 손바닥 가운데 (0~1 화면 비율) */
  readonly x: number;
  readonly y: number;
  /** 손 크기. 카메라에 가까울수록 커진다 */
  readonly size: number;
  /** 펴진 손가락 수 0~5 */
  readonly fingers: number;
  /** 그 모양을 몇 초째 유지했는지 */
  readonly heldSeconds: number;
}

export interface PoseState {
  readonly pose: HandPose;
  readonly atMs: number;
  /** 마지막으로 동작을 알린 시각. 연달아 터지지 않게 쓴다 */
  readonly firedMs: number;
  /** 들고 있어서 이미 알린 모양. 손을 바꿔야 다시 알린다 */
  readonly firedShape: HandShape;
}

export interface PoseRead {
  readonly state: PoseState;
  readonly pose: HandPose;
  readonly action: HandAction | null;
}

const WRIST = 0;
const TIPS = [4, 8, 12, 16, 20] as const;
const LOWER = [2, 6, 10, 14, 18] as const;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;

/** 한 동작이 끝나고 다음 동작까지 쉬는 시간(밀리초). 손이 떨려도 두 번 안 터지게. */
const COOLDOWN_MS = 700;
/** 두 프레임 사이 간격이 이 범위를 벗어나면 "움직임" 은 재지 않는다 (초) */
const MIN_DT = 0.005;
const MAX_DT = 0.25;
/** 쓸어넘기기로 보는 가로 속도 (화면 너비 / 초) */
const SWIPE_SPEED = 1.1;
/** 그 사이 실제로 움직인 가로 거리 */
const SWIPE_DISTANCE = 0.07;
/** 밀기·당기기로 보는 손 크기 변화 속도 (배/초) */
const DEPTH_SPEED = 1.0;
/** 모양을 이만큼 들고 있으면 "그 모양으로 시킨 것" 으로 본다 (초) */
const HOLD_SECONDS = 0.8;

/** 들고 있으면 저절로 일어나는 동작 */
const HOLD_ACTION: Partial<Record<HandShape, HandAction>> = {
  point: 'pointHold',
  peace: 'peaceHold',
  thumb: 'thumbHold',
};

const EMPTY: HandPose = { shape: 'none', x: 0.5, y: 0.5, size: 0, fingers: 0, heldSeconds: 0 };

export function emptyPoseState(): PoseState {
  return { pose: EMPTY, atMs: 0, firedMs: -COOLDOWN_MS, firedShape: 'none' };
}

/**
 * 앞 상태와 견줘 지금 손 모양·동작을 읽는다. 상태는 받아서 새로 돌려준다(원본을 안 고침).
 * @param landmarks 거울 반전까지 끝난 손가락 점 21개. 모자라면 "손 없음".
 */
export function trackPose(state: PoseState, landmarks: readonly HandPoint[], nowMs: number): PoseRead {
  const seen = readShape(landmarks);
  const dt = (nowMs - state.atMs) / 1000;
  const same = seen.shape !== 'none' && seen.shape === state.pose.shape;
  const held = same && dt > 0 && dt <= MAX_DT ? state.pose.heldSeconds + dt : 0;
  const pose: HandPose = { ...seen, heldSeconds: held };

  const action = pickAction(state, pose, dt, nowMs);
  const heldAction = action !== null && HOLD_ACTION[pose.shape] === action;
  const next: PoseState = {
    pose,
    atMs: nowMs,
    firedMs: action ? nowMs : state.firedMs,
    firedShape: heldAction ? pose.shape : pose.shape === state.firedShape ? state.firedShape : 'none',
  };
  return { state: next, pose, action };
}

/** 어떤 동작이 일어났는지 하나만 고른다. 들고 있기 > 쥐기 > 밀기 > 쓸어넘기기 순으로 본다. */
function pickAction(state: PoseState, pose: HandPose, dt: number, nowMs: number): HandAction | null {
  if (nowMs - state.firedMs < COOLDOWN_MS) return null;
  if (dt < MIN_DT || dt > MAX_DT) return null;
  const before = state.pose;
  if (before.shape === 'none' || pose.shape === 'none') return null;

  const holding = HOLD_ACTION[pose.shape];
  if (holding && pose.heldSeconds >= HOLD_SECONDS && pose.shape !== state.firedShape) return holding;

  if (before.shape === 'open' && pose.shape === 'fist') return 'grab';
  if (before.shape === 'fist' && pose.shape === 'open') return 'release';

  // 밀기·당기기는 손바닥을 편 채로만 본다 (주먹은 크기가 원래 작아서 헷갈린다)
  if (before.shape === 'open' && pose.shape === 'open' && before.size > 1e-4) {
    const grow = (pose.size / before.size - 1) / dt;
    if (grow > DEPTH_SPEED) return 'push';
    if (grow < -DEPTH_SPEED) return 'pull';

    const moveX = pose.x - before.x;
    if (Math.abs(moveX) > SWIPE_DISTANCE && Math.abs(moveX) / dt > SWIPE_SPEED) {
      if (Math.abs(pose.y - before.y) < Math.abs(moveX) * 0.8) {
        return moveX > 0 ? 'swipeRight' : 'swipeLeft';
      }
    }
  }
  return null;
}

/** 점 21개로 손 모양과 자리를 읽는다. */
function readShape(landmarks: readonly HandPoint[]): HandPose {
  const wrist = landmarks[WRIST];
  const indexMcp = landmarks[INDEX_MCP];
  const middleMcp = landmarks[MIDDLE_MCP];
  const pinkyMcp = landmarks[PINKY_MCP];
  if (landmarks.length < 21 || !wrist || !indexMcp || !middleMcp || !pinkyMcp) return EMPTY;

  const size = distance(wrist, middleMcp);
  if (size <= 1e-6) return EMPTY;

  const up = TIPS.map((tip, i) => isExtended(landmarks, tip, LOWER[i] as number, wrist, pinkyMcp));
  const fingers = up.filter(Boolean).length;
  const [thumb, index, middle, ring, pinky] = up;

  return {
    shape: nameShape(fingers, Boolean(thumb), Boolean(index), Boolean(middle), Boolean(ring), Boolean(pinky)),
    x: (wrist.x + indexMcp.x + pinkyMcp.x) / 3,
    y: (wrist.y + indexMcp.y + pinkyMcp.y) / 3,
    size,
    fingers,
    heldSeconds: 0,
  };
}

function nameShape(
  fingers: number,
  thumb: boolean,
  index: boolean,
  middle: boolean,
  ring: boolean,
  pinky: boolean,
): HandShape {
  if (fingers === 0) return 'fist';
  if (fingers >= 4 && index && middle) return 'open';
  if (fingers === 1 && index) return 'point';
  if (fingers === 1 && thumb) return 'thumb';
  if (fingers === 2 && index && middle) return 'peace';
  if (fingers === 1 && (ring || pinky)) return 'other';
  return 'other';
}

/**
 * 손가락이 펴졌는지. 손끝이 손목에서 둘째 마디보다 멀면 펴진 것으로 본다.
 * 엄지만 다르게 재는 이유: 엄지는 손목이 아니라 옆으로 벌어져서, 새끼 밑동과의 거리로 본다.
 */
function isExtended(
  landmarks: readonly HandPoint[],
  tipIndex: number,
  lowerIndex: number,
  wrist: HandPoint,
  pinkyMcp: HandPoint,
): boolean {
  const tip = landmarks[tipIndex];
  const lower = landmarks[lowerIndex];
  if (!tip || !lower) return false;
  const from = tipIndex === 4 ? pinkyMcp : wrist;
  return distance(from, tip) > distance(from, lower) * 1.08;
}

function distance(a: HandPoint, b: HandPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
