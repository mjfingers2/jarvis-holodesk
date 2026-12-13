import { describe, expect, it } from 'vitest';
import { buildCornerHud, type MachineTelemetry } from './cornerHud';

describe('buildCornerHud', () => {
  const mac: MachineTelemetry = {
    chip: 'Apple M1 Pro',
    cores: 10,
    arch: 'ARM64',
    osLabel: 'macOS 15.4',
    host: 'MJ-MacBook-Pro',
    ramUsedGb: 18.4,
    ramTotalGb: 32,
    cpuLoadPct: 22,
    loadAvg: 2.15,
    hostUptimeSec: 93780,
    localIp: '192.168.0.15',
    batteryPct: 87,
    batteryState: 'AC · CHARGING',
    batteryTime: '0:42',
  };

  const base = {
    uptimeMs: 65430,
    clockText: '21:48:03',
    dateText: '12월 13일 (일)',
    soundLevel: 42,
    scansCount: 2,
    wearingCount: 1,
    weatherLabel: '맑음 5°C',
    width: 1440,
    height: 900,
    dpr: 2,
    desktop: true,
    machine: mac,
  };

  it('화면 전체 구역(상·중·하·좌·우·안쪽 격자·정중앙 제작자 표시)을 모두 채운다', () => {
    const hud = buildCornerHud(base);
    expect(hud.topLeft.length).toBeGreaterThanOrEqual(8);
    expect(hud.topRight.length).toBeGreaterThanOrEqual(8);
    expect(hud.leftRail.length).toBeGreaterThanOrEqual(10);
    expect(hud.rightRail.length).toBeGreaterThanOrEqual(10);
    expect(hud.innerGrid).toHaveLength(4);
    expect(hud.centerMaker).toContain('MJ KANG');
    expect(hud.bottomCenter).toContain('MJ KANG');
  });

  it('실제 맥 하드웨어(칩·코어·OS·메모리)와 배터리 잔량·충전 상태를 적는다', () => {
    const hud = buildCornerHud(base);
    expect(hud.topLeft.join('\n')).toContain('Apple M1 Pro · 10-CORE ARM64');
    expect(hud.topLeft.join('\n')).toContain('macOS 15.4');
    expect(hud.topLeft.join('\n')).toContain('1d 02h 03m');
    expect(hud.topRight.join('\n')).toContain('087%');
    expect(hud.topRight.join('\n')).toContain('AC · CHARGING · 0:42 REM');
    expect(hud.topRight.join('\n')).toContain('18.4 / 32.0 GB');
    expect(hud.centerSub).toContain('APPLE M1 PRO');
    expect(hud.centerSub).toContain('BATT 87%');
  });

  it('배터리 정보가 없는 데스크톱이나 웹에서도 깨지지 않고 대체 문구를 쓴다', () => {
    const hud = buildCornerHud({
      ...base,
      uptimeMs: -10,
      soundLevel: 180,
      weatherLabel: null,
      desktop: false,
      machine: null,
    });
    expect(hud.topLeft.join('\n')).toContain('FULL-FIELD LIVE OPTIC HUD');
    expect(hud.topRight.join('\n')).toContain('AC POWER');
    expect(hud.topCenter).toContain('ATMOS TELEMETRY STANDBY');
  });

  it('모바일처럼 좁거나 낮은 화면에서도 MJ KANG 과 배터리·맥 정보를 간결하게 담는다', () => {
    const hud = buildCornerHud({ ...base, width: 390, height: 844 });
    expect(hud.centerMaker).toBe('CREATED BY  MJ KANG');
    expect(hud.topRight.join('\n')).toContain('BATT 87%');
    expect(hud.bottomCenter).toContain('MJ KANG');
  });
});
