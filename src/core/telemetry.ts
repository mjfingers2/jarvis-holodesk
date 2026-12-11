/**
 * 손이 얼마나 빨리 움직이는지, 카메라에서 얼마나 떨어졌는지, 얼마나 세게 쥐는지 잰다.
 * 손 마디 사이 길이가 사람마다 비슷하다는 점(약 9cm)을 자로 삼는다.
 * 밖에서 쓰는 것: sampleHand, measureMotion 두 개.
 */

import type { HandPoint, PinchState } from './pinch';

export interface HandSample {
  /** 손바닥 가운데 (0~1 화면) */
  readonly x: number;
  readonly y: number;
  /** 손목→손바닥 길이 (화면 비율) */
  readonly span: number;
  readonly grip: number;
}

export interface Motion {
  /** cm/s */
  readonly speedCmS: number;
  /** cm/s² */
  readonly accelCmS2: number;
  /** 카메라에서 손까지 cm */
  readonly distanceCm: number;
  /** 쥐는 세기 0~100 */
  readonly grip: number;
  readonly visible: boolean;
}

/** 어른 손목에서 가운뎃손가락 뿌리까지 길이 (cm) */
const HAND_SPAN_CM = 9;
/** 흔한 노트북 웹캠의 가로 화각 (도) */
const CAMERA_FOV = 60;

const STILL: Motion = { speedCmS: 0, accelCmS2: 0, distanceCm: 0, grip: 0, visible: false };

/** 손 점들에서 잴 것만 뽑아낸다. 손이 없으면 null. */
export function sampleHand(hand: readonly HandPoint[] | null, pinch: PinchState | null): HandSample | null {
  const wrist = hand?.[0];
  const palm = hand?.[9];
  if (!hand || hand.length < 21 || !wrist || !palm) return null;
  const span = Math.hypot(palm.x - wrist.x, palm.y - wrist.y);
  if (span <= 1e-5) return null;
  return {
    x: (wrist.x + palm.x) / 2,
    y: (wrist.y + palm.y) / 2,
    span,
    grip: Math.round((pinch?.strength ?? 0) * 100),
  };
}

/**
 * @param before 바로 앞 프레임의 손. 없으면 속도는 0
 * @param dt 지난 시간(초)
 * @param lastSpeed 바로 앞에서 잰 속도 (가속도를 내려고)
 */
export function measureMotion(
  before: HandSample | null,
  now: HandSample | null,
  dt: number,
  lastSpeed = 0,
): Motion {
  if (!now) return STILL;

  // 손 크기를 자로 써서 "화면 비율" 을 센티미터로 바꾼다.
  const cmPerUnit = HAND_SPAN_CM / now.span;
  const halfAngle = (CAMERA_FOV * Math.PI) / 360;
  const distanceCm = HAND_SPAN_CM / (2 * now.span * Math.tan(halfAngle));

  let speedCmS = 0;
  if (before && dt > 1e-4) {
    speedCmS = (Math.hypot(now.x - before.x, now.y - before.y) * cmPerUnit) / dt;
  }
  const accelCmS2 = dt > 1e-4 ? (speedCmS - lastSpeed) / dt : 0;

  return {
    speedCmS,
    accelCmS2,
    distanceCm,
    grip: now.grip,
    visible: true,
  };
}
