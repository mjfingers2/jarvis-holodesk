import { describe, expect, it } from 'vitest';
import { hearClap, hushClaps, noClaps, type ClapState } from './clap';

/** 소리 세기 흐름을 흘려 넣고, 박수 두 번이 잡힌 시각들을 돌려준다. */
function play(samples: readonly number[], startState: ClapState = noClaps()): number[] {
  let state = startState;
  const hits: number[] = [];
  samples.forEach((level, i) => {
    const now = i * 16;
    const read = hearClap(state, level, now);
    state = read.state;
    if (read.doubled) hits.push(now);
  });
  return hits;
}

/** 조용한 방(20) 사이에 짧고 날카로운 소리를 끼워 넣는다 */
function room(ticks: number): number[] {
  return Array.from({ length: ticks }, () => 20);
}
const CLAP = [85, 70, 45];

describe('hearClap', () => {
  it('짝—짝 두 번이면 잡아낸다', () => {
    // 20 번째 박수 뒤 약 300ms (19틱) 쉬고 다시 한 번
    const hits = play([...room(20), ...CLAP, ...room(19), ...CLAP, ...room(10)]);
    expect(hits.length).toBe(1);
  });

  it('한 번만 치면 안 불린다', () => {
    expect(play([...room(20), ...CLAP, ...room(80)])).toEqual([]);
  });

  it('너무 멀리 떨어진 두 번은 남남으로 본다', () => {
    // 사이가 1.6초(100틱)라 두 번으로 안 묶인다
    expect(play([...room(20), ...CLAP, ...room(100), ...CLAP, ...room(10)])).toEqual([]);
  });

  it('길게 이어지는 말소리에는 안 불린다', () => {
    expect(play([...room(20), ...Array.from({ length: 120 }, () => 78), ...room(10)])).toEqual([]);
  });

  it('세 번 네 번 쳐도 한 번만 불린다', () => {
    const hits = play([
      ...room(20),
      ...CLAP,
      ...room(19),
      ...CLAP,
      ...room(19),
      ...CLAP,
      ...room(19),
      ...CLAP,
      ...room(10),
    ]);
    expect(hits.length).toBe(1);
  });

  it('시끄러운 방에서는 그만큼 더 커야 박수로 본다', () => {
    const loudRoom = (ticks: number): number[] => Array.from({ length: ticks }, () => 60);
    // 방 소리(60)보다 조금 큰 70 두 번은 박수가 아니다
    const soft = [70, 66, 62];
    expect(play([...loudRoom(40), ...soft, ...loudRoom(19), ...soft, ...loudRoom(10)])).toEqual([]);
    // 확실히 솟은 95 두 번은 박수다
    const hard = [95, 80, 62];
    expect(play([...loudRoom(40), ...hard, ...loudRoom(19), ...hard, ...loudRoom(10)]).length).toBe(1);
  });

  it('같은 간격으로 계속 울리는 알림음(0.5초 간격)은 처음 한 번 말고는 계속 부르지 않는다', () => {
    // 크롬 가짜 마이크의 삑 소리와 같은 모양: 짧고 센 소리가 30틱(≈0.48초)마다 끝없이 반복된다.
    // 소리가 막 시작된 순간은 사람 귀에도 "짝—짝" 과 같으니 한 번은 불릴 수 있지만,
    // 12초가 지나도록 2초마다 또 불리면 안 된다 (예전에는 그랬다).
    const beep = [92, 92];
    const stream = [...room(20)];
    for (let i = 0; i < 25; i++) stream.push(...beep, ...room(28));
    const hits = play(stream);
    expect(hits.length).toBeLessThanOrEqual(1);
    expect(hits.filter((at) => at > 1500)).toEqual([]);
  });

  it('1초 간격으로 반복되는 두드림에는 아예 안 불린다', () => {
    const knock = [88, 70];
    const stream = [...room(20)];
    for (let i = 0; i < 15; i++) stream.push(...knock, ...room(61));
    expect(play(stream)).toEqual([]);
  });

  it('반복음이 지나간 뒤 조용해지면 다시 박수를 알아듣는다', () => {
    const beep = [92, 92];
    const noisy = [...room(20)];
    for (let i = 0; i < 10; i++) noisy.push(...beep, ...room(28));
    const quietFrom = (noisy.length + 40) * 16;
    const hits = play([...noisy, ...room(80), ...CLAP, ...room(19), ...CLAP, ...room(10)]);
    expect(hits.filter((at) => at > quietFrom).length).toBe(1);
  });

  it('박수 한 번이 두 조각으로 잡혀도 두 번째 박수를 놓치지 않는다', () => {
    // 첫 박수가 [85,70] / [60] 처럼 끊겨 두 번 솟은 뒤, 300ms 뒤 두 번째 박수가 온다
    const hits = play([...room(20), 85, 70, 40, 62, 45, ...room(15), ...CLAP, ...room(10)]);
    expect(hits.length).toBe(1);
  });

  it('아주 조용한 방에서 나는 자판·문 소리처럼 작은 소리는 박수가 아니다', () => {
    // 기준선이 8 까지 내려간 방에서 45 짜리 소리가 두 번 나도(기준선보다 한참 솟아도) 박수는 아니다
    const silent = Array.from({ length: 40 }, () => 8);
    const click = [45, 30];
    expect(play([...silent, ...click, ...silent.slice(0, 19), ...click, ...silent.slice(0, 10)])).toEqual([]);
  });

  it('진짜 박수 두 번 소리는 그대로 잡아낸다 — 실제로 잰 소리 세기 흐름', () => {
    // 같은 방법으로 잰 박수 파일: 한 번이 3칸(≈48ms)만 솟았다가 바닥으로 떨어진다.
    const clapBurst = [89, 84, 49];
    const hits = play([...room(18), ...clapBurst, ...room(17), ...clapBurst, ...room(20)]);
    expect(hits.length).toBe(1);
  });

  it('사람 말소리("자비스")는 박수 두 번이 아니다 — 실제로 잰 소리 세기 흐름', () => {
    // 2026-12-14 맥 앱이 제 목소리를 박수로 듣고 혼자 꺼지던 소리를 16ms 간격으로 잰 값.
    // 말소리는 음절마다 오르내리지만 600ms 동안 바닥까지 안 내려온다.
    const speech = [
      58, 65, 65, 70, 80, 82, 83, 82, 81, 65, 55, 78, 80, 80, 80, 79, 77, 73, 71, 64, 64, 59, 56,
      57, 57, 57, 58, 60, 77, 79, 78, 76, 76, 75, 74, 73, 71, 64, 47,
    ];
    expect(play([...room(30), ...speech, ...room(30)])).toEqual([]);
  });

  it('입을 막아 두면 박수를 쳐도 안 불린다', () => {
    const hushed = hushClaps(noClaps(), 0, 5000);
    expect(play([...room(20), ...CLAP, ...room(19), ...CLAP, ...room(10)], hushed)).toEqual([]);
  });

  it('방 울림(잔향) 때문에 첫 박수 뒤 바닥까지 완전히 안 가라앉아도 두 번째 박수를 잡아낸다', () => {
    // 기준선 42 인 방에서 첫 박수(80) 뒤 잔향(58~62)이 남아 바닥(42+7=49)까지 안 내려온 채 두 번째 박수(81)가 온다
    const reverbRoom = Array.from({ length: 25 }, () => 42);
    const echoTail = [72, 64, 60, 59, 58, 58, 57, 57, 56, 56, 55, 55];
    const hits = play([...reverbRoom, 80, ...echoTail, 81, 68, 55, ...reverbRoom]);
    expect(hits.length).toBe(1);
  });
});
