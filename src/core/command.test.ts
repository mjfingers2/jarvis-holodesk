import { describe, expect, it } from 'vitest';
import { needsHolodesk, parseCommand, replyFor } from './command';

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

  it('"자비스 꺼줘" 나 "종료해" 는 호출이 아니라 자비스 종료로 알아듣는다', () => {
    expect(parseCommand('자비스 꺼줘')).toBe('quit');
    expect(parseCommand('종료해')).toBe('quit');
    expect(parseCommand('그만 꺼져')).toBe('quit');
    expect(parseCommand('창 숨겨줘')).toBe('hide');
    expect(needsHolodesk('quit')).toBe(false);
    expect(needsHolodesk('hide')).toBe(false);
  });

  it('홀로그램 명령들을 알아듣는다', () => {
    expect(parseCommand('분해해')).toBe('explode');
    expect(parseCommand('단면 보여줘')).toBe('section');
    expect(parseCommand('와이어프레임으로')).toBe('wire');
    expect(parseCommand('설계도로 보여줘')).toBe('blueprint');
    expect(parseCommand('엑스레이')).toBe('xray');
    expect(parseCommand('치수 알려줘')).toBe('measure');
    expect(parseCommand('원래대로')).toBe('solid');
    expect(parseCommand('메뉴 열어')).toBe('menu');
    expect(parseCommand('제자리로')).toBe('reset');
  });

  it('"사진 찍어"는 스캔이 아니라 화면 찍기다', () => {
    expect(parseCommand('사진 찍어')).toBe('snapshot');
    expect(parseCommand('스캔해')).toBe('scan');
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

describe('needsHolodesk', () => {
  it('작업대가 있어야 하는 일과 그냥 되는 일을 가른다', () => {
    expect(needsHolodesk('scan')).toBe(true);
    expect(needsHolodesk('merge')).toBe(true);
    expect(needsHolodesk('measure')).toBe(true);
    expect(needsHolodesk('wake')).toBe(false);
    expect(needsHolodesk('open')).toBe(false);
    expect(needsHolodesk('close')).toBe(false);
    expect(needsHolodesk('none')).toBe(false);
  });
});
