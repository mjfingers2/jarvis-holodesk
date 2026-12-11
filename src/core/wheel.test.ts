import { describe, expect, it } from 'vitest';
import { aimWheel, openWheel, pickWheel, type WheelItem } from './wheel';

const items: readonly WheelItem[] = [
  { id: 'a', label: '위' },
  { id: 'b', label: '오른쪽' },
  { id: 'c', label: '아래' },
  { id: 'd', label: '왼쪽' },
];

describe('둥근 메뉴', () => {
  it('손을 뻗은 방향의 항목을 고른다', () => {
    const wheel = openWheel(0.5, 0.5);
    expect(aimWheel(wheel, items, 0.5, 0.2).aimed).toBe('a'); // 위
    expect(aimWheel(wheel, items, 0.8, 0.5).aimed).toBe('b'); // 오른쪽
    expect(aimWheel(wheel, items, 0.5, 0.8).aimed).toBe('c'); // 아래
    expect(aimWheel(wheel, items, 0.2, 0.5).aimed).toBe('d'); // 왼쪽
  });

  it('가운데 가까이는 아무것도 안 고른다', () => {
    const wheel = aimWheel(openWheel(0.5, 0.5), items, 0.51, 0.51);
    expect(wheel.aimed).toBeNull();
    expect(pickWheel(wheel).picked).toBeNull();
  });

  it('닫으면 고른 것을 돌려주고 메뉴가 사라진다', () => {
    const aimed = aimWheel(openWheel(0.5, 0.5), items, 0.5, 0.1);
    const { wheel, picked } = pickWheel(aimed);
    expect(picked).toBe('a');
    expect(wheel.open).toBe(false);
  });

  it('안 열린 메뉴나 빈 항목에는 아무 일도 없다', () => {
    const closed = pickWheel(openWheel(0.5, 0.5)).wheel;
    expect(aimWheel(closed, items, 0.9, 0.9)).toBe(closed);
    expect(aimWheel(openWheel(0.5, 0.5), [], 0.9, 0.9).aimed).toBeNull();
  });
});
