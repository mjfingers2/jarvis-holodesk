/**
 * 홀로그램을 얼마나 돌리고 키울지. 던지면 미끄러지듯 더 돌다가 멈춘다(관성).
 * 시간은 인자로 받는다 — 그래야 테스트에서 값을 고정할 수 있다.
 * 밖에서 쓰는 것: createTransform, dragTransform, scaleTransform, stepTransform 네 개.
 */

export interface Transform {
  /** 세로축 둘레로 돈 각도 (라디안) */
  readonly yaw: number;
  /** 위아래로 기운 각도 (라디안) */
  readonly pitch: number;
  readonly scale: number;
  /** 초당 몇 라디안씩 더 도는 중인지 (던지기) */
  readonly spinYaw: number;
  readonly spinPitch: number;
}

const PITCH_LIMIT = 1.25;
const MIN_SCALE = 0.25;
const MAX_SCALE = 6;
/** 1초 뒤 남는 관성의 비율. 작을수록 빨리 멈춘다. */
const DRAG_KEEP = 0.12;
/** 가만히 뒀을 때 저절로 도는 속도 (초당 라디안) */
const IDLE_SPIN = 0.35;
/** 이보다 느려지면 멈춘 것으로 본다 */
const STOP_BELOW = 0.02;

export function createTransform(): Transform {
  return { yaw: 0, pitch: 0, scale: 1, spinYaw: 0, spinPitch: 0 };
}

/**
 * 손으로 끌었을 때. 끈 속도를 관성으로 기억해 둔다.
 * @param dt 지난 시간(초). 0 이하면 관성은 그대로 둔다.
 */
export function dragTransform(current: Transform, dYaw: number, dPitch: number, dt: number): Transform {
  const yaw = current.yaw + dYaw;
  const pitch = clamp(current.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT);
  const moved = pitch !== current.pitch;
  return {
    yaw,
    pitch,
    scale: current.scale,
    spinYaw: dt > 0 ? dYaw / dt : current.spinYaw,
    spinPitch: dt > 0 && moved ? dPitch / dt : 0,
  };
}

/** 두 손으로 벌려서 키우기. 너무 작거나 커지지 않게 막는다. */
export function scaleTransform(current: Transform, factor: number): Transform {
  if (!Number.isFinite(factor) || factor <= 0) return current;
  return { ...current, scale: clamp(current.scale * factor, MIN_SCALE, MAX_SCALE) };
}

/**
 * 시간이 흐른 만큼 관성으로 더 돌리고, 관성을 줄인다.
 * @param idle 아무도 안 만지고 있나. 관성이 다 죽으면 천천히 저절로 돈다.
 */
export function stepTransform(current: Transform, dt: number, idle: boolean): Transform {
  if (dt <= 0) return current;

  const keep = Math.pow(DRAG_KEEP, dt);
  let spinYaw = current.spinYaw * keep;
  let spinPitch = current.spinPitch * keep;
  if (Math.abs(spinYaw) < STOP_BELOW) spinYaw = 0;
  if (Math.abs(spinPitch) < STOP_BELOW) spinPitch = 0;

  const drift = idle && spinYaw === 0 ? IDLE_SPIN : 0;
  return {
    yaw: current.yaw + (spinYaw + drift) * dt,
    pitch: clamp(current.pitch + spinPitch * dt, -PITCH_LIMIT, PITCH_LIMIT),
    scale: current.scale,
    spinYaw,
    spinPitch,
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
