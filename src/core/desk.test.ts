import { describe, expect, it } from 'vitest';
import { addItem, applyPinch, createDesk, removeItem } from './desk';
import type { PinchState } from './pinch';

function pinch(x: number, y: number, pinching: boolean): PinchState {
  return { x, y, pinching, strength: pinching ? 1 : 0 };
}

describe('홀로데스크', () => {
  it('칸을 집어서 옮기고 놓을 수 있다', () => {
    const desk = createDesk(4);
    const first = desk.items[0];
    if (!first) throw new Error('칸이 없다');

    const grabbed = applyPinch(desk, pinch(first.x, first.y, true));
    expect(grabbed.heldId).toBe(first.id);

    const moved = applyPinch(grabbed, pinch(0.3, 0.3, true));
    const nowAt = moved.items.find((it) => it.id === first.id);
    expect(nowAt?.x).toBeCloseTo(0.3, 5);
    expect(nowAt?.y).toBeCloseTo(0.3, 5);

    const released = applyPinch(moved, pinch(0.3, 0.3, false));
    expect(released.heldId).toBeNull();
  });

  it('받은 데스크를 고치지 않고 새 것을 돌려준다', () => {
    const desk = createDesk(3);
    const before = desk.items[0]?.x;
    applyPinch(desk, pinch(desk.items[0]?.x ?? 0, desk.items[0]?.y ?? 0, true));
    expect(desk.heldId).toBeNull();
    expect(desk.items[0]?.x).toBe(before);
  });

  it('멀리서 집으면 아무것도 안 잡힌다', () => {
    const desk = createDesk(3);
    expect(applyPinch(desk, pinch(0.5, 0.05, true)).heldId).toBeNull();
  });

  it('같은 id 를 또 넣으면 덮어쓰고, 집고 있던 칸을 빼면 손도 놓는다', () => {
    let desk = createDesk(2);
    desk = addItem(desk, { id: 'scan-1', label: '컵', kind: 'scan', x: 0.2, y: 0.4 });
    desk = addItem(desk, { id: 'scan-1', label: '컵라면', kind: 'scan', x: 0.25, y: 0.4 });
    expect(desk.items.filter((it) => it.id === 'scan-1')).toHaveLength(1);
    expect(desk.items.find((it) => it.id === 'scan-1')?.label).toBe('컵라면');

    desk = applyPinch(desk, pinch(0.25, 0.4, true));
    expect(desk.heldId).toBe('scan-1');
    desk = removeItem(desk, 'scan-1');
    expect(desk.heldId).toBeNull();
  });
});
