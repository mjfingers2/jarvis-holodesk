import { describe, expect, it } from 'vitest';
import { fitGear, findGear, GEAR_LIST, type FaceBox } from './gear';
import type { HandPoint } from './pinch';

/** 손목이 (0.5,0.7), 손바닥이 (0.5,0.5) 인 똑바로 선 손 */
function uprightHand(): HandPoint[] {
  const points: HandPoint[] = [];
  for (let i = 0; i < 21; i++) points.push({ x: 0.5, y: 0.5, z: 0 });
  points[0] = { x: 0.5, y: 0.7, z: -0.1 };
  points[5] = { x: 0.56, y: 0.52, z: -0.1 };
  points[9] = { x: 0.5, y: 0.5, z: -0.1 };
  points[17] = { x: 0.44, y: 0.54, z: -0.1 };
  return points;
}

const face: FaceBox = { x: 0.5, y: 0.3, width: 0.2, height: 0.26 };

describe('장비', () => {
  it('말 속의 이름으로 장비를 찾는다', () => {
    expect(findGear('장갑 껴줘')?.id).toBe('plate');
    expect(findGear('손목 사출기 달아')?.anchor).toBe('wrist');
    expect(findGear('바이저 씌워줘')?.anchor).toBe('head');
    expect(findGear('오늘 날씨 어때')).toBeNull();
    expect(findGear('')).toBeNull();
  });

  it('팔뚝 장비는 손목보다 팔 쪽(아래)에 놓인다', () => {
    const plate = GEAR_LIST.find((g) => g.id === 'plate');
    expect(plate).toBeDefined();
    if (!plate) return;
    const spot = fitGear(plate, uprightHand(), null);
    expect(spot.visible).toBe(true);
    expect(spot.y).toBeGreaterThan(0.7); // 손목(0.7)보다 아래
    expect(spot.size).toBeGreaterThan(0);
  });

  it('손바닥 장비는 손 한가운데 온다', () => {
    const emitter = GEAR_LIST.find((g) => g.id === 'emitter');
    if (!emitter) throw new Error('없음');
    const spot = fitGear(emitter, uprightHand(), null);
    expect(spot.x).toBeCloseTo(0.5, 2);
    expect(spot.y).toBeGreaterThan(0.5);
    expect(spot.y).toBeLessThan(0.7);
  });

  it('얼굴 장비는 얼굴 크기에 맞춰 커지고, 가슴 장비는 얼굴 아래로 간다', () => {
    const visor = GEAR_LIST.find((g) => g.id === 'visor');
    const core = GEAR_LIST.find((g) => g.id === 'core');
    if (!visor || !core) throw new Error('없음');
    expect(fitGear(visor, null, face).size).toBeCloseTo(0.2 * visor.span, 5);
    expect(fitGear(core, null, face).y).toBeGreaterThan(face.y);
  });

  it('붙일 몸이 안 보이면 장비도 안 보인다 (공중 장비는 예외)', () => {
    const plate = GEAR_LIST.find((g) => g.id === 'plate');
    const visor = GEAR_LIST.find((g) => g.id === 'visor');
    const drone = GEAR_LIST.find((g) => g.id === 'drone');
    if (!plate || !visor || !drone) throw new Error('없음');
    expect(fitGear(plate, null, face).visible).toBe(false);
    expect(fitGear(plate, [{ x: 0, y: 0, z: 0 }], face).visible).toBe(false);
    expect(fitGear(visor, uprightHand(), null).visible).toBe(false);
    expect(fitGear(drone, null, null).visible).toBe(true);
  });
});
