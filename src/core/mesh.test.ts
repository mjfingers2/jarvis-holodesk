import { describe, expect, it } from 'vitest';
import {
  buildBoxMesh,
  detectOrientedBox,
  inflateCutout,
  isSymmetricCutout,
  meshBounds,
  revolve,
  stackMeshes,
} from './mesh';
import { extractObject, type Cutout, type Frame } from './silhouette';
import type { Profile } from './silhouette';

function cylinder(rows = 8, radius = 0.5, aspect = 2): Profile {
  return { radii: new Float32Array(rows).fill(radius), centers: new Float32Array(rows), aspect };
}

describe('revolve', () => {
  it('옆모습을 돌리면 가로 1, 세로 aspect 짜리 통이 된다', () => {
    const mesh = revolve(cylinder(8, 0.5, 2), 32);
    const bounds = meshBounds(mesh);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(1, 1);
    expect(bounds.max[1]).toBeCloseTo(2, 5);
    expect(bounds.min[1]).toBeCloseTo(0, 5);
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.normals.length).toBe(mesh.positions.length);
  });

  it('옆면의 법선은 바깥을 본다', () => {
    const mesh = revolve(cylinder(8, 0.5, 2), 32);
    // 가운데 줄 첫 점: 각도 0 → 바깥은 +x 쪽
    const i = 4 * 32 * 3;
    expect(mesh.normals[i] ?? 0).toBeGreaterThan(0.8);
  });

  it('사진을 감을 uv 가 점마다 하나씩 나온다', () => {
    const mesh = revolve(cylinder(8, 0.5, 2), 32);
    expect(mesh.uvs.length).toBe((mesh.positions.length / 3) * 2);
    for (const uv of mesh.uvs) {
      expect(uv).toBeGreaterThanOrEqual(0);
      expect(uv).toBeLessThanOrEqual(1);
    }
  });

  it('줄마다 가운데가 치우쳐 있으면 그만큼 기울어진다', () => {
    const leaning: Profile = {
      radii: new Float32Array([0.2, 0.2, 0.2, 0.2]),
      centers: new Float32Array([0.25, 0.1, -0.1, -0.25]),
      aspect: 2,
    };
    const mesh = revolve(leaning, 16);
    // 맨 윗줄은 오른쪽, 맨 아랫줄은 왼쪽으로 치우쳐 있어야 한다
    const topX = mesh.positions[0] ?? 0;
    const bottomX = mesh.positions[3 * 16 * 3] ?? 0;
    expect(topX).toBeGreaterThan(bottomX);
  });

  it('옆모습을 같이 주면 앞뒤 두께가 그 모습대로 얇아진다', () => {
    const front = cylinder(8, 0.5, 2);
    // 키는 같고 폭은 절반인 옆모습 → aspect 가 2배
    const side = cylinder(8, 0.5, 4);
    const round = meshBounds(revolve(front, 32));
    const flat = meshBounds(revolve(front, 32, side));
    expect(flat.max[0] - flat.min[0]).toBeCloseTo(round.max[0] - round.min[0], 5);
    expect(flat.max[2] - flat.min[2]).toBeCloseTo((round.max[2] - round.min[2]) / 2, 1);
  });

  it('줄이 모자라거나 면이 너무 적으면 빈 덩어리', () => {
    expect(revolve({ radii: new Float32Array(1), centers: new Float32Array(1), aspect: 1 }).positions.length).toBe(0);
    expect(revolve(cylinder(8), 2).positions.length).toBe(0);
  });
});

describe('stackMeshes', () => {
  it('위 것을 아래 것 위에 올리고 폭을 맞춘다', () => {
    const bottom = revolve(cylinder(8, 0.5, 2), 16);
    const top = revolve(cylinder(8, 0.25, 1), 16);
    const merged = stackMeshes(bottom, top, 0.1);
    const bounds = meshBounds(merged);

    expect(bounds.min[1]).toBeCloseTo(0, 5);
    // 아래 높이 2 + 틈 0.1 + 위 높이(폭을 2배로 키웠으니 1 → 2)
    expect(bounds.max[1]).toBeCloseTo(4.1, 4);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(1, 1);
    expect(merged.indices.length).toBe(bottom.indices.length + top.indices.length);
  });

  it('빈 덩어리를 올려도 터지지 않는다', () => {
    const bottom = revolve(cylinder(8, 0.5, 2), 16);
    const empty = revolve({ radii: new Float32Array(1), centers: new Float32Array(1), aspect: 1 });
    const merged = stackMeshes(bottom, empty);
    expect(merged.positions.length).toBe(bottom.positions.length);
  });

  it('squareness 를 주면 대각선 모서리가 원보다 바깥으로 각지게 나온다', () => {
    const prof = cylinder(6, 0.5, 1);
    const round = revolve(prof, 16, null, 0);
    const square = revolve(prof, 16, null, 1);
    // 2번 인덱스(angle = 2/16 * 2pi = 45도)
    const rX = Math.abs(round.positions[2 * 3] ?? 0);
    const sX = Math.abs(square.positions[2 * 3] ?? 0);
    expect(sX).toBeGreaterThan(rX + 0.05);
  });
});

describe('inflateCutout & symmetry', () => {
  function makeCutout(paint: (frame: Frame) => void): Cutout {
    const w = 40;
    const h = 40;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    const bg: Frame = { data: bgData, width: w, height: h };
    const fr: Frame = { data: frData, width: w, height: h };
    paint(fr);
    const cut = extractObject(fr, bg, { rows: 16 });
    if (!cut) throw new Error('cutout expected');
    return cut;
  }

  function fillRect(frame: Frame, x0: number, y0: number, x1: number, y1: number): void {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = (y * frame.width + x) * 4;
        frame.data[p] = 20;
        frame.data[p + 1] = 200;
        frame.data[p + 2] = 220;
      }
    }
  }

  it('비대칭 L자 물건은 비대칭으로 보고, 실루엣 그대로 앞뒤 볼록한 3D를 만든다', () => {
    const lShape = makeCutout((fr) => {
      fillRect(fr, 8, 6, 16, 34);
      fillRect(fr, 8, 24, 32, 34);
    });
    expect(isSymmetricCutout(lShape).symmetric).toBe(false);

    const mesh = inflateCutout(lShape, 0.3, 24, 24);
    const bounds = meshBounds(mesh);
    expect(mesh.positions.length).toBeGreaterThan(0);
    expect(mesh.indices.length % 3).toBe(0);
    expect(bounds.min[2]).toBeLessThan(-0.04);
    expect(bounds.max[2]).toBeGreaterThan(0.04);
    expect(bounds.max[2]).toBeCloseTo(-bounds.min[2], 5);
    for (const uv of mesh.uvs) {
      expect(uv).toBeGreaterThanOrEqual(0);
      expect(uv).toBeLessThanOrEqual(1);
    }
  });

  it('대칭으로 서 있는 물건은 회전체 후보로 판정한다', () => {
    const bottle = makeCutout((fr) => {
      fillRect(fr, 14, 6, 25, 14);
      fillRect(fr, 11, 15, 28, 34);
    });
    expect(isSymmetricCutout(bottle).symmetric).toBe(true);
  });

  it('가느다란 연필 실루엣을 입체화해도 중간이 끊기지 않고 얇은 두께로 나온다', () => {
    const pencil = makeCutout((fr) => {
      fillRect(fr, 18, 2, 21, 37); // 폭 4, 높이 36
    });
    const mesh = inflateCutout(pencil);
    const bounds = meshBounds(mesh);
    expect(mesh.positions.length).toBeGreaterThan(0);
    expect(bounds.max[1] - bounds.min[1]).toBeCloseTo(36 / 4, 1);
    expect(bounds.max[2]).toBeLessThan(0.2);
  });

  it('지우개처럼 반듯하거나 기울어진 직사각형은 직육면체(isBox)로 판정해 평평한 6면 직육면체로 만든다', () => {
    const w = 80;
    const h = 80;
    const bgData = new Uint8ClampedArray(w * h * 4);
    const frData = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      bgData[i * 4 + 3] = 255;
      frData[i * 4 + 3] = 255;
    }
    // 20도 기울어진 큰 직사각형 지우개 (가로 반폭 22, 세로 반높이 14)
    const rad = (20 * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - 40;
        const dy = y - 40;
        const u = dx * c + dy * s;
        const v = -dx * s + dy * c;
        if (Math.abs(u) <= 22 && Math.abs(v) <= 14) {
          const p = (y * w + x) * 4;
          frData[p] = 210;
          frData[p + 1] = 50;
          frData[p + 2] = 55;
        }
      }
    }
    const eraser = extractObject(
      { data: frData, width: w, height: h },
      { data: bgData, width: w, height: h },
      { rows: 24 },
    );
    expect(eraser).not.toBeNull();
    if (!eraser) return;

    const obb = detectOrientedBox(eraser);
    expect(obb.isBox).toBe(true);

    const boxMesh = buildBoxMesh(eraser, { obb });
    const bounds = meshBounds(boxMesh);
    expect(boxMesh.positions.length).toBeGreaterThan(24);
    expect(bounds.max[2]).toBeGreaterThan(0.08);
    expect(bounds.min[2]).toBeCloseTo(-bounds.max[2], 5);

    // 앞면 4개 꼭짓점(0..3)이 모두 완벽하게 같은 평면(+halfZ) 위에 있어 구겨짐이 전혀 없어야 한다
    const frontZ = boxMesh.positions[2] ?? 0;
    for (let v = 0; v < 4; v++) {
      expect(boxMesh.positions[v * 3 + 2]).toBeCloseTo(frontZ, 5);
      expect(boxMesh.normals[v * 3 + 2]).toBeCloseTo(1, 5);
    }

    // 반대로 동그란 원판은 직육면체로 오판하지 않는다
    const discFr = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) discFr[i * 4 + 3] = 255;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.hypot(x - 40, y - 40) <= 22) {
          discFr[(y * w + x) * 4 + 1] = 210;
        }
      }
    }
    const disc = extractObject(
      { data: discFr, width: w, height: h },
      { data: bgData, width: w, height: h },
      { rows: 24 },
    );
    expect(disc).not.toBeNull();
    if (disc) expect(detectOrientedBox(disc).isBox).toBe(false);
  });
});
