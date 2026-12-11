import { describe, expect, it } from 'vitest';
import { parseCommand, replyFor } from './command';

describe('parseCommand', () => {
  it('영상에 나온 말들을 그대로 알아듣는다', () => {
    expect(parseCommand('자비스')).toBe('wake');
    expect(parseCommand('홀로데스크 열어줘')).toBe('open');
    expect(parseCommand('스캔해')).toBe('scan');
    expect(parseCommand('이제 합쳐보자')).toBe('merge');
    expect(parseCommand('블렌더 열어줘')).toBe('export');
    expect(parseCommand('홀로데스크 꺼줘')).toBe('close');
  });

  it('"홀로데스크 열어줘" 안의 "열"과 "홀로데스크 꺼줘"를 헷갈리지 않는다', () => {
    expect(parseCommand('홀로데스크 종료')).toBe('close');
    expect(parseCommand('홀로데스크 켜')).toBe('open');
  });

  it('빈 말이나 모르는 말은 none', () => {
    expect(parseCommand('')).toBe('none');
    expect(parseCommand('   ')).toBe('none');
    expect(parseCommand('오늘 점심 뭐 먹지')).toBe('none');
  });

  it('none 일 때는 대답이 비어 있다', () => {
    expect(replyFor('none')).toBe('');
    expect(replyFor('open').length).toBeGreaterThan(0);
  });
});
