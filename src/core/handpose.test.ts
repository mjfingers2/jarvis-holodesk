import { describe, expect, it } from 'vitest';
import { emptyPoseState, trackPose, type HandShape } from './handpose';
import type { HandPoint } from './pinch';

interface Up {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

/** 시험용 손: 펴진 손가락은 손목에서 멀리, 접힌 손가락은 밑동 가까이 둔다. */
function hand(up: Up, cx = 0.5, cy = 0.9, s = 1): HandPoint[] {
  const p = (x: number, y: number): HandPoint => ({ x, y, z: 0 });
  const points: HandPoint[] = [p(cx, cy)];
  // 엄지 4개
  points.push(p(cx - 0.08 * s, cy - 0.06 * s), p(cx - 0.14 * s, cy - 0.12 * s), p(cx - 0.2 * s, cy - 0.17 * s));
  points.push(up.thumb ? p(cx - 0.28 * s, cy - 0.22 * s) : p(cx - 0.02 * s, cy - 0.16 * s));
  // 나머지 네 손가락 4개씩
  const fingers: Array<[number, boolean]> = [
    [-0.06, up.index],
    [0, up.middle],
    [0.06, up.ring],
    [0.12, up.pinky],
  ];
  for (const [dx, open] of fingers) {
    const x = cx + dx * s;
    points.push(p(x, cy - 0.2 * s), p(x, cy - 0.3 * s));
    points.push(open ? p(x, cy - 0.38 * s) : p(x, cy - 0.26 * s));
    points.push(open ? p(x, cy - 0.45 * s) : p(x, cy - 0.22 * s));
  }
  return points;
}

const ALL = { thumb: true, index: true, middle: true, ring: true, pinky: true };
const NONE = { thumb: false, index: false, middle: false, ring: false, pinky: false };

function shapeOf(points: HandPoint[]): HandShape {
  return trackPose(emptyPoseState(), points, 1000).pose.shape;
}

describe('손 모양 읽기', () => {
  it('보자기는 손가락 5개가 펴진 open', () => {
    const read = trackPose(emptyPoseState(), hand(ALL), 1000);
    expect(read.pose.shape).toBe('open');
    expect(read.pose.fingers).toBe(5);
  });

  it('주먹은 fist, 가리키기는 point, 브이는 peace, 엄지척은 thumb', () => {
    expect(shapeOf(hand(NONE))).toBe('fist');
    expect(shapeOf(hand({ ...NONE, index: true }))).toBe('point');
    expect(shapeOf(hand({ ...NONE, index: true, middle: true }))).toBe('peace');
    expect(shapeOf(hand({ ...NONE, thumb: true }))).toBe('thumb');
  });

  it('점이 모자라면 손 없음', () => {
    expect(shapeOf(hand(ALL).slice(0, 10))).toBe('none');
    expect(shapeOf([])).toBe('none');
  });

  it('같은 모양을 유지하면 유지 시간이 쌓인다', () => {
    let state = emptyPoseState();
    state = trackPose(state, hand(ALL), 1000).state;
    const read = trackPose(state, hand(ALL), 1050);
    expect(read.pose.heldSeconds).toBeCloseTo(0.05, 3);
  });
});

describe('손 동작 읽기', () => {
  it('보자기에서 주먹으로 쥐면 grab, 다시 펴면 release', () => {
    let state = trackPose(emptyPoseState(), hand(ALL), 1000).state;
    const grab = trackPose(state, hand(NONE), 1033);
    expect(grab.action).toBe('grab');
    state = grab.state;
    // 쉬는 시간이 지난 뒤에 펴야 다음 동작이 잡힌다
    state = trackPose(state, hand(NONE), 1800).state;
    expect(trackPose(state, hand(ALL), 1833).action).toBe('release');
  });

  it('손바닥을 옆으로 빠르게 쓸면 swipe', () => {
    const state = trackPose(emptyPoseState(), hand(ALL, 0.5), 1000).state;
    expect(trackPose(state, hand(ALL, 0.65), 1050).action).toBe('swipeRight');
    expect(trackPose(state, hand(ALL, 0.35), 1050).action).toBe('swipeLeft');
  });

  it('손이 커지면 push, 작아지면 pull', () => {
    const state = trackPose(emptyPoseState(), hand(ALL, 0.5, 0.9, 1), 1000).state;
    expect(trackPose(state, hand(ALL, 0.5, 0.9, 1.3), 1050).action).toBe('push');
    expect(trackPose(state, hand(ALL, 0.5, 0.9, 0.7), 1050).action).toBe('pull');
  });

  it('한 번 알린 동작은 쉬는 시간 안에는 다시 안 알린다', () => {
    let state = trackPose(emptyPoseState(), hand(ALL, 0.5), 1000).state;
    const first = trackPose(state, hand(ALL, 0.65), 1050);
    expect(first.action).toBe('swipeRight');
    state = first.state;
    expect(trackPose(state, hand(ALL, 0.8), 1100).action).toBeNull();
  });

  it('프레임이 너무 띄엄띄엄하면 움직임은 재지 않는다', () => {
    const state = trackPose(emptyPoseState(), hand(ALL, 0.5), 1000).state;
    expect(trackPose(state, hand(ALL, 0.9), 3000).action).toBeNull();
  });

  it('가리키기·브이·엄지척을 0.8초 들고 있으면 알리고, 그 모양인 동안은 한 번만 알린다', () => {
    const point = hand({ ...NONE, index: true });
    let state = trackPose(emptyPoseState(), point, 1000).state;
    // 0.05초씩 20번 = 1초 유지
    let fired: string | null = null;
    for (let i = 1; i <= 20; i++) {
      const read = trackPose(state, point, 1000 + i * 50);
      state = read.state;
      if (read.action) fired = fired ?? read.action;
    }
    expect(fired).toBe('pointHold');
    // 계속 들고 있어도 두 번은 안 알린다
    let again: string | null = null;
    for (let i = 21; i <= 60; i++) {
      const read = trackPose(state, point, 1000 + i * 50);
      state = read.state;
      if (read.action) again = read.action;
    }
    expect(again).toBeNull();
  });

  it('천천히 움직이면 쓸어넘기기가 아니다', () => {
    const state = trackPose(emptyPoseState(), hand(ALL, 0.5), 1000).state;
    expect(trackPose(state, hand(ALL, 0.53), 1200).action).toBeNull();
  });
});
