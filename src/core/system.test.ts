import { describe, expect, it } from 'vitest';
import { parseSystem } from './system';

describe('parseSystem', () => {
  it('앱 이름과 "켜줘" 가 같이 있으면 앱을 연다', () => {
    expect(parseSystem('계산기 켜줘')).toEqual({ kind: 'open', app: 'Calculator', label: '계산기' });
    expect(parseSystem('메모 열어줘')).toEqual({ kind: 'open', app: 'Notes', label: '메모' });
  });

  it('"누구한테 전화" 에서 조사를 떼고 이름만 꺼낸다', () => {
    expect(parseSystem('민수한테 전화해줘')).toEqual({ kind: 'call', who: '민수', video: false });
    expect(parseSystem('아빠에게 영상통화 걸어')).toEqual({ kind: 'call', who: '아빠', video: true });
  });

  it('검색은 검색말을 빼고 찾을 말만 남긴다', () => {
    expect(parseSystem('구글에서 태양계 검색해줘')).toEqual({ kind: 'search', query: '에서 태양계' });
  });

  it('조작 명령이 아니면 null', () => {
    expect(parseSystem('')).toBeNull();
    expect(parseSystem('스캔해')).toBeNull();
    expect(parseSystem('오늘 기분 어때')).toBeNull();
    expect(parseSystem('전화')).toBeNull(); // 누구인지 없음
  });
});
