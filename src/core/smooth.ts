/**
 * 손가락 점 21개와 얼굴 상자의 잔떨림(손떨림)을 걸러 낸다.
 * One-Euro Filter 방식: 가만히 있거나 천천히 움직일 때는 강하게 부드럽게 눌러 주고,
 * 빠르게 움직일 때는 지연 없이 바로 따라온다.
 * 밖에서 쓰는 것: createSmoother, smoothHands, smoothFace 세 개.
 */

import type { FaceBox } from './gear';
import type { HandPoint } from './pinch';

interface AxisFilter {
  x: number;
  dx: number;
}

interface FilterSlot {
  axes: AxisFilter[];
  atMs: number;
}

export interface SmootherState {
  readonly hands: (FilterSlot | null)[];
  face: FilterSlot | null;
}

export interface SmoothConfig {
  /** 멈춰 있을 때 떨림을 얼마나 누를지 (Hz, 작을수록 더 부드럽다) */
  readonly minCutoff?: number;
  /** 빠르게 움직일 때 따라가는 민감도 (클수록 지연이 적다) */
  readonly beta?: number;
  /** 이보다 작은 미세 흔들림은 더 강하게 억제한다 (0~1 화면 비율) */
  readonly deadzone?: number;
}

const DEFAULT_MIN_CUTOFF = 1.35;
const DEFAULT_BETA = 0.42;
const DEFAULT_DEADZONE = 0.002;
const D_CUTOFF = 1.0;
const RESET_GAP_MS = 320;

export function createSmoother(): SmootherState {
  return { hands: [null, null], face: null };
}

/**
 * 최대 2개 손의 점 21개를 부드럽게 다듬어 돌려준다.
 * 손이 화면에서 사라진 자리는 필터를 비워서, 다음에 다시 나타났을 때 엉뚱한 데서 날아오지 않게 한다.
 */
export function smoothHands(
  state: SmootherState,
  hands: readonly (readonly HandPoint[])[],
  nowMs: number,
  config: SmoothConfig = {},
): HandPoint[][] {
  const out: HandPoint[][] = [];
  for (let h = 0; h < 2; h++) {
    const hand = hands[h];
    if (!hand || hand.length < 21) {
      state.hands[h] = null;
      continue;
    }
    const prev = state.hands[h];
    const dt = prev ? (nowMs - prev.atMs) / 1000 : 0;
    if (!prev || dt <= 0 || dt > RESET_GAP_MS / 1000 || prev.axes.length !== hand.length * 3) {
      const axes: AxisFilter[] = [];
      for (const p of hand) {
        axes.push({ x: p.x, dx: 0 }, { x: p.y, dx: 0 }, { x: p.z, dx: 0 });
      }
      state.hands[h] = { axes, atMs: nowMs };
      out.push(hand.map((p) => ({ x: p.x, y: p.y, z: p.z })));
      continue;
    }

    const smoothed: HandPoint[] = [];
    for (let i = 0; i < hand.length; i++) {
      const p = hand[i]!;
      const ax = prev.axes[i * 3]!;
      const ay = prev.axes[i * 3 + 1]!;
      const az = prev.axes[i * 3 + 2]!;
      smoothed.push({
        x: stepAxis(ax, p.x, dt, config),
        y: stepAxis(ay, p.y, dt, config),
        z: stepAxis(az, p.z, dt, config),
      });
    }
    prev.atMs = nowMs;
    out.push(smoothed);
  }
  return out;
}

/**
 * 얼굴 상자를 부드럽게 다듬는다. 시차(고개 움직임에 따른 3D 시점 이동)가 떨리지 않게 한다.
 */
export function smoothFace(
  state: SmootherState,
  face: FaceBox | null,
  nowMs: number,
  config: SmoothConfig = {},
): FaceBox | null {
  if (!face) {
    state.face = null;
    return null;
  }
  const prev = state.face;
  const dt = prev ? (nowMs - prev.atMs) / 1000 : 0;
  if (!prev || dt <= 0 || dt > 1.0) {
    state.face = {
      axes: [
        { x: face.x, dx: 0 },
        { x: face.y, dx: 0 },
        { x: face.width, dx: 0 },
        { x: face.height, dx: 0 },
      ],
      atMs: nowMs,
    };
    return face;
  }
  const faceCfg: SmoothConfig = {
    minCutoff: config.minCutoff ?? 0.95,
    beta: config.beta ?? 0.25,
    deadzone: config.deadzone ?? 0.0025,
  };
  const x = stepAxis(prev.axes[0]!, face.x, dt, faceCfg);
  const y = stepAxis(prev.axes[1]!, face.y, dt, faceCfg);
  const width = stepAxis(prev.axes[2]!, face.width, dt, faceCfg);
  const height = stepAxis(prev.axes[3]!, face.height, dt, faceCfg);
  prev.atMs = nowMs;
  return { x, y, width, height };
}

function stepAxis(axis: AxisFilter, raw: number, dt: number, config: SmoothConfig): number {
  const minCutoff = config.minCutoff ?? DEFAULT_MIN_CUTOFF;
  const beta = config.beta ?? DEFAULT_BETA;
  const deadzone = config.deadzone ?? DEFAULT_DEADZONE;

  const rawDx = (raw - axis.x) / dt;
  const aD = alpha(dt, D_CUTOFF);
  axis.dx = axis.dx + aD * (rawDx - axis.dx);

  const delta = Math.abs(raw - axis.x);
  const baseCutoff = delta < deadzone ? minCutoff * 0.45 : minCutoff;
  const cutoff = baseCutoff + beta * Math.abs(axis.dx);
  const a = alpha(dt, cutoff);
  axis.x = axis.x + a * (raw - axis.x);
  return axis.x;
}

function alpha(dt: number, cutoff: number): number {
  const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoff));
  return 1 / (1 + tau / dt);
}
