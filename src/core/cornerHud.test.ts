import { describe, expect, it } from 'vitest';
import { buildCornerHud } from './cornerHud';

describe('buildCornerHud', () => {
  const base = {
    uptimeMs: 65430,
    clockText: '11:25:03',
    dateText: '12월 13일 일요일',
    soundLevel: 42,
    scansCount: 2,
    wearingCount: 1,
    weatherLabel: '맑음 5°C',
    width: 1440,
    height: 900,
    desktop: true,
  };

  it('네 모서리와 양옆 레일에 파란 계기판 줄들을 채운다', () => {
    const hud = buildCornerHud(base);
    expect(hud.topLeft.length).toBeGreaterThanOrEqual(7);
    expect(hud.topRight.length).toBeGreaterThanOrEqual(7);
    expect(hud.bottomLeft.length).toBeGreaterThanOrEqual(5);
    expect(hud.bottomRight.length).toBeGreaterThanOrEqual(4);
    expect(hud.leftRail.length).toBeGreaterThanOrEqual(5);
    expect(hud.rightRail.length).toBeGreaterThanOrEqual(5);
  });

  it('가동 시간·소리 세기·스캔 수·날씨·해상도를 실제 값으로 적는다', () => {
    const hud = buildCornerHud(base);
    expect(hud.topLeft.join('\n')).toContain('00:01:05.43');
    expect(hud.topLeft.join('\n')).toContain('042%');
    expect(hud.topLeft.join('\n')).toContain('02 MESH');
    expect(hud.topLeft.join('\n')).toContain('DESKTOP PASSTHROUGH');
    expect(hud.topRight.join('\n')).toContain('11:25:03');
    expect(hud.topRight.join('\n')).toContain('1440×900px');
    expect(hud.topRight.join('\n')).toContain('맑음 5°C');
  });

  it('웹 모드와 날씨 미수신 상태에서도 깨지지 않고 대체 문구를 쓴다', () => {
    const hud = buildCornerHud({
      ...base,
      uptimeMs: -10,
      soundLevel: 180,
      weatherLabel: null,
      desktop: false,
    });
    expect(hud.topLeft.join('\n')).toContain('LIVE OPTIC FEED');
    expect(hud.topLeft.join('\n')).toContain('00:00:00.00');
    expect(hud.topLeft.join('\n')).toContain('100%');
    expect(hud.topRight.join('\n')).toContain('ATMOS TELEMETRY STANDBY');
  });

  it('모바일처럼 좁은 화면(760px 미만)에서는 네 모서리가 겹치지 않게 짧은 줄로 줄여 준다', () => {
    const hud = buildCornerHud({ ...base, width: 390, height: 844 });
    expect(hud.topLeft.length).toBe(6);
    expect(hud.topRight.length).toBe(6);
    for (const line of [...hud.topLeft, ...hud.topRight]) {
      expect(line.length).toBeLessThanOrEqual(26);
    }
    expect(hud.bottomRight.join('\n')).toContain('CMD.MOBILE');
  });
});
