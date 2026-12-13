import { describe, expect, it } from 'vitest';
import { planRestart } from './listenRetry';

describe('듣기 다시 켜기', () => {
  it('마이크를 거절당하면 포기한다', () => {
    expect(planRestart('not-allowed', 50, 0)).toBeNull();
    expect(planRestart('service-not-allowed', 50, 0)).toBeNull();
  });

  it('한참 듣다 끊긴 거면 바로 다시 켜고 실패 횟수를 지운다', () => {
    const plan = planRestart(null, 30_000, 3);
    expect(plan).toEqual({ delayMs: 150, fails: 0 });
  });

  it('조용해서 끊긴 것도 다시 켠다 (휴대폰에서 흔한 일)', () => {
    expect(planRestart('no-speech', 20_000, 0)).toEqual({ delayMs: 150, fails: 0 });
  });

  it('켜자마자 끊기면 기다리는 시간이 점점 길어진다', () => {
    const first = planRestart('aborted', 10, 0);
    const second = planRestart('aborted', 10, first!.fails);
    const third = planRestart('aborted', 10, second!.fails);
    expect(first!.delayMs).toBe(300);
    expect(second!.delayMs).toBe(600);
    expect(third!.delayMs).toBe(1200);
  });

  it('아무리 실패해도 10초보다 더 기다리지는 않는다', () => {
    let fails = 0;
    let delay = 0;
    for (let i = 0; i < 20; i++) {
      const plan = planRestart('network', 10, fails);
      fails = plan!.fails;
      delay = plan!.delayMs;
    }
    expect(delay).toBe(10_000);
  });

  it('포기하지 않는 끊김은 계속 다시 켠다', () => {
    expect(planRestart('network', 10, 99)).not.toBeNull();
    expect(planRestart('audio-capture', 10, 99)).not.toBeNull();
  });
});
