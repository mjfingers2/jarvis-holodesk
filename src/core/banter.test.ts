import { describe, expect, it } from 'vitest';
import { fallback, greet, idleRemark, smallTalk, wakeLine, type Mood } from './banter';

const mood: Mood = {
  hour: 14,
  minute: 5,
  dateLabel: '12월 12일 금요일',
  scans: 0,
  wearing: [],
  idleSeconds: 0,
};

describe('자비스 말투', () => {
  it('시간에 따라 인사가 달라진다', () => {
    expect(greet({ ...mood, hour: 8 }, 0)).toContain('아침');
    expect(greet({ ...mood, hour: 3 }, 0)).not.toBe(greet({ ...mood, hour: 8 }, 0));
  });

  it('같은 roll 이면 늘 같은 말이 나온다', () => {
    expect(greet(mood, 0.4)).toBe(greet(mood, 0.4));
  });

  it('시간·날짜는 받은 값 그대로 말한다', () => {
    expect(smallTalk('지금 몇시야', mood, 0)).toBe('지금은 오후 2시 5분입니다.');
    expect(smallTalk('오늘 며칠이야', mood, 0)).toContain('12월 12일');
  });

  it('스캔 개수에 따라 "뭐해" 대답이 달라진다', () => {
    expect(smallTalk('뭐해', mood, 0)).toContain('기다리는');
    expect(smallTalk('뭐해', { ...mood, scans: 3 }, 0)).toContain('3개');
  });

  it('모르는 말에는 null 을 돌려줘서 다음 단계로 넘긴다', () => {
    expect(smallTalk('양자역학 설명해줘', mood, 0)).toBeNull();
    expect(fallback(0).length).toBeGreaterThan(0);
  });

  it('조용한 시간이 짧으면 먼저 말 걸지 않는다', () => {
    expect(idleRemark({ ...mood, idleSeconds: 10 }, 0)).toBeNull();
    expect(idleRemark({ ...mood, idleSeconds: 200 }, 0)).not.toBeNull();
  });
});

describe('이름만 불렀을 때', () => {
  it('무엇을 할지 되묻는다', () => {
    for (const roll of [0, 0.3, 0.6, 0.9]) {
      expect(wakeLine(mood, roll)).toMatch(/\?$/);
    }
  });

  it('같은 roll 이면 늘 같은 말이 나온다', () => {
    expect(wakeLine(mood, 0.4)).toBe(wakeLine(mood, 0.4));
  });
});
