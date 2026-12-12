import { describe, expect, it } from 'vitest';
import { react } from './brain';
import type { Mood } from './banter';

const mood: Mood = {
  hour: 14,
  minute: 5,
  dateLabel: '12월 12일 금요일',
  scans: 1,
  wearing: [],
  idleSeconds: 0,
};

describe('react', () => {
  it('정해진 명령은 명령으로 간다', () => {
    expect(react('스캔해', mood, 0)).toEqual({ kind: 'command', intent: 'scan' });
    expect(react('홀로데스크 꺼줘', mood, 0)).toEqual({ kind: 'command', intent: 'close' });
  });

  it('장비는 입히기와 벗기기를 가린다', () => {
    const on = react('장갑 껴줘', mood, 0);
    expect(on.kind).toBe('gear');
    if (on.kind !== 'gear') return;
    expect(on.gear.anchor).toBe('forearm');
    expect(on.off).toBe(false);

    const off = react('장갑 벗어', mood, 0);
    expect(off.kind === 'gear' && off.off).toBe(true);
  });

  it('기계 조작은 시스템으로 넘긴다', () => {
    const open = react('계산기 켜줘', mood, 0);
    expect(open.kind).toBe('system');
    if (open.kind !== 'system') return;
    expect(open.job).toEqual({ kind: 'open', app: 'Calculator', label: '계산기' });
  });

  it('아는 잡담은 바로 대답한다', () => {
    const said = react('지금 몇시야', mood, 0);
    expect(said).toEqual({ kind: 'say', line: '지금은 오후 2시 5분입니다.' });
  });

  it('모르는 질문은 더 똑똑한 쪽으로 넘긴다', () => {
    expect(react('광합성이 뭐야?', mood, 0)).toEqual({ kind: 'ask', question: '광합성이 뭐야?' });
  });

  it('빈 말은 아무 일도 하지 않고, 못 알아들으면 솔직히 말한다', () => {
    expect(react('   ', mood, 0)).toEqual({ kind: 'none' });
    const lost = react('끄응 으음', mood, 0);
    expect(lost.kind).toBe('say');
  });
});
