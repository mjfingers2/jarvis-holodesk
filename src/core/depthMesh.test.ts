import { describe, expect, it } from 'vitest';
import { buildDepthMesh } from './depthMesh';
import { meshBounds } from './mesh';
import { extractObject, type DepthMap, type Frame } from './silhouette';

describe('buildDepthMesh', () => {
  it('위아래로 깊이가 달라지는 기울어진 물건은 앞쪽 끝이 +z 로 나오고 뒤쪽 끝이 -z 로 들어간다', () => {
    const w = 48;
    const h = 48;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    const depthData = new Float32Array(w * h);

    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    // 세로 연필(x=20..26, y=6..41): 아래(y=41)가 가깝고(0.95), 위(y=6)가 멀다(0.15)
    for (let y = 6; y <= 41; y++) {
      const d = 0.15 + ((y - 6) / 35) * 0.8;
      for (let x = 20; x <= 26; x++) {
        const p = (y * w + x) * 4;
        frData[p] = 240;
        frData[p + 1] = 200;
        frData[p + 2] = 30;
        depthData[y * w + x] = d;
      }
    }

    const bg: Frame = { data: bgData, width: w, height: h };
    const fr: Frame = { data: frData, width: w, height: h };
    const depth: DepthMap = { data: depthData, width: w, height: h };
    const cut = extractObject(fr, bg, { rows: 16, depth });
    expect(cut).not.toBeNull();
    if (!cut) return;

    const mesh = buildDepthMesh(cut, depth, { cols: 16, rows: 32 });
    const bounds = meshBounds(mesh);
    expect(mesh.positions.length).toBeGreaterThan(0);
    expect(bounds.max[2]).toBeGreaterThan(0.2);
    expect(bounds.min[2]).toBeLessThan(-0.2);

    // 윗부분(y 큰 쪽) 평균 z 보다 아랫부분(y 작은 쪽) 평균 z 가 더 앞(+z)에 있어야 한다
    let topZ = 0;
    let topN = 0;
    let botZ = 0;
    let botN = 0;
    const midY = (bounds.min[1] + bounds.max[1]) / 2;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const y = mesh.positions[i + 1] ?? 0;
      const z = mesh.positions[i + 2] ?? 0;
      if (y > midY + 1) {
        topZ += z;
        topN++;
      } else if (y < midY - 1) {
        botZ += z;
        botN++;
      }
    }
    expect(botZ / Math.max(1, botN)).toBeGreaterThan(topZ / Math.max(1, topN) + 0.15);
  });

  it('깊이 맵 크기가 다르면 빈 메쉬를 돌려준다', () => {
    const w = 20;
    const h = 20;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    for (let y = 4; y <= 15; y++) {
      for (let x = 4; x <= 15; x++) {
        frData[(y * w + x) * 4 + 1] = 220;
      }
    }
    const cut = extractObject({ data: frData, width: w, height: h }, { data: bgData, width: w, height: h });
    expect(cut).not.toBeNull();
    if (!cut) return;
    const bad = buildDepthMesh(cut, { data: new Float32Array(4), width: 2, height: 2 });
    expect(bad.positions.length).toBe(0);
  });

  it('정면으로 든 지우개 표면에 글씨·무늬로 작은 깊이 노이즈가 있어도 고깃덩어리처럼 구겨지지 않는다', () => {
    const w = 48;
    const h = 36;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    const depthData = new Float32Array(w * h).fill(0.2);
    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    for (let y = 6; y <= 29; y++) {
      for (let x = 8; x <= 39; x++) {
        const p = (y * w + x) * 4;
        frData[p] = 200;
        frData[p + 1] = 45;
        frData[p + 2] = 45;
        // 글자 줄무늬처럼 픽셀마다 ±0.035 출렁이는 깊이 노이즈
        depthData[y * w + x] = 0.72 + ((x + y) % 2 === 0 ? 0.035 : -0.035);
      }
    }
    const cut = extractObject(
      { data: frData, width: w, height: h },
      { data: bgData, width: w, height: h },
      { rows: 24 },
    );
    expect(cut).not.toBeNull();
    if (!cut) return;

    const mesh = buildDepthMesh(cut, { data: depthData, width: w, height: h }, { cols: 24, rows: 18 });
    const bounds = meshBounds(mesh);
    // 예전에는 0.07 차이를 0.62 로 뻥튀기해 ±0.35 넘게 구겨졌으나, 이제는 매끈한 두께 안에 머문다
    expect(bounds.max[2] - bounds.min[2]).toBeLessThan(0.32);
  });

  it('일자 막대의 가운데(손 근처)만 깊이가 가깝고 양끝은 배경 번짐으로 멀게 찍혀도 바나나처럼 휘지 않는다', () => {
    const w = 48;
    const h = 64;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    const depthData = new Float32Array(w * h).fill(0.2);
    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    // 세로 일자 막대(x=20..27, y=6..57): 한가운데(y=31.5)는 0.90 으로 가깝고, 위·아래 양끝은 0.30 으로 대칭 번짐!
    for (let y = 6; y <= 57; y++) {
      const t = (y - 31.5) / 25.5; // -1 .. +1
      const archDepth = 0.9 - 0.6 * t * t;
      for (let x = 20; x <= 27; x++) {
        const p = (y * w + x) * 4;
        frData[p] = 240;
        frData[p + 1] = 190;
        frData[p + 2] = 35;
        depthData[y * w + x] = archDepth;
      }
    }
    const cut = extractObject(
      { data: frData, width: w, height: h },
      { data: bgData, width: w, height: h },
      { rows: 24 },
    );
    expect(cut).not.toBeNull();
    if (!cut) return;

    const mesh = buildDepthMesh(cut, { data: depthData, width: w, height: h }, { cols: 16, rows: 40 });
    const bounds = meshBounds(mesh);
    const height = bounds.max[1] - bounds.min[1];
    let midZ = 0;
    let midN = 0;
    let endZ = 0;
    let endN = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const y = mesh.positions[i + 1] ?? 0;
      const z = mesh.positions[i + 2] ?? 0;
      const normY = (y - bounds.min[1]) / Math.max(1e-5, height);
      if (normY > 0.4 && normY < 0.6) {
        midZ += z;
        midN++;
      } else if (normY < 0.15 || normY > 0.85) {
        endZ += z;
        endN++;
      }
    }
    // 예전에는 가운데가 앞으로 불룩 튀어나와 midZ - endZ > 0.30 인 바나나 모양이 됐으나, 이제는 0.05 미만으로 곧다!
    expect(Math.abs(midZ / Math.max(1, midN) - endZ / Math.max(1, endN))).toBeLessThan(0.05);
  });
});
