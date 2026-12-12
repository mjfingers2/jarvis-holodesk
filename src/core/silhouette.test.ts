import { describe, expect, it } from 'vitest';
import { cutoutFromMask, extractObject, type Frame } from './silhouette';

const W = 40;
const H = 60;

function solid(r: number, g: number, b: number): Frame {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}

function paintBox(frame: Frame, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = (y * W + x) * 4;
      frame.data[p] = rgb[0];
      frame.data[p + 1] = rgb[1];
      frame.data[p + 2] = rgb[2];
    }
  }
}

describe('extractObject', () => {
  it('배경과 달라진 네모를 찾아서 옆모습을 만든다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 10, 20, 29, 49, [10, 200, 220]); // 가로 20, 세로 30

    const cut = extractObject(frame, background, { rows: 6 });
    expect(cut).not.toBeNull();
    if (!cut) return;
    expect(cut.box).toEqual({ x0: 10, y0: 20, x1: 29, y1: 49 });
    expect(cut.profile.aspect).toBeCloseTo(30 / 20, 5);
    for (const radius of cut.profile.radii) expect(radius).toBeCloseTo(0.5, 5);
    for (const center of cut.profile.centers) expect(center).toBeCloseTo(0, 5);
  });

  it('손(살색)은 빼고 물건만 남긴다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 4, 10, 14, 50, [205, 140, 120]); // 손
    paintBox(frame, 20, 20, 35, 45, [10, 200, 220]); // 물건

    const cut = extractObject(frame, background, { rows: 4 });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 20, y0: 20, x1: 35, y1: 45 });
  });

  it('물건 안쪽의 구멍(반사로 안 잡힌 점)을 메운다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    paintBox(frame, 10, 20, 29, 49, [10, 200, 220]);
    paintBox(frame, 18, 30, 21, 33, [20, 20, 20]); // 한가운데가 배경색과 같아진 부분

    const cut = extractObject(frame, background, { rows: 4 });
    expect(cut).not.toBeNull();
    expect(cut?.mask[31 * W + 19]).toBe(1);
  });

  it('기울어진 물건은 줄마다 가운데가 다르게 나온다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    for (let y = 20; y <= 49; y++) {
      const shift = Math.round((y - 20) / 3);
      paintBox(frame, 8 + shift, y, 17 + shift, y, [10, 200, 220]);
    }
    const cut = extractObject(frame, background, { rows: 4 });
    const centers = cut?.profile.centers;
    expect(centers).toBeDefined();
    if (!centers) return;
    expect(centers[3] ?? 0).toBeGreaterThan(centers[0] ?? 0);
  });

  it('달라진 게 없거나 사진 크기가 다르면 null', () => {
    const background = solid(20, 20, 20);
    expect(extractObject(solid(20, 20, 20), background)).toBeNull();
    const other: Frame = { data: new Uint8ClampedArray(4), width: 1, height: 1 };
    expect(extractObject(other, background)).toBeNull();
  });

  it('손 뼈대가 주어지면 손만 빼고 주황·살구색 물건은 지우지 않는다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    // 왼쪽(x=2..8)에 손, 오른쪽(x=20..35)에 살구·주황색 물건
    paintBox(frame, 2, 15, 8, 45, [210, 145, 115]);
    paintBox(frame, 20, 18, 35, 44, [235, 145, 70]);

    const fakeHand = Array.from({ length: 21 }, (_, idx) => ({
      x: 5 / W,
      y: (16 + idx * 1.3) / H,
    }));

    const cut = extractObject(frame, background, { rows: 6, hands: [fakeHand] });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 20, y0: 18, x1: 35, y1: 44 });
  });

  it('얼굴·몸통보다 손가락 끝에 들린 작은 물건을 우선 고른다', () => {
    const background = solid(20, 20, 20);
    const frame = solid(20, 20, 20);
    // 위쪽 가운데에 얼굴 아래 상체 큰 덩어리(x=15..28, y=28..58)
    paintBox(frame, 15, 28, 28, 58, [40, 110, 190]);
    // 왼쪽 위에 손가락 끝 옆의 작은 물건(x=4..10, y=8..20)
    paintBox(frame, 4, 8, 10, 20, [20, 220, 180]);

    const fakeHand = Array.from({ length: 21 }, (_, idx) => ({
      x: (idx >= 4 ? 3 : 2) / W,
      y: (14 + idx * 0.2) / H,
    }));
    const fakeFace = { x: 22 / W, y: 18 / H, width: 10 / W, height: 14 / H };

    const cut = extractObject(frame, background, {
      rows: 4,
      hands: [fakeHand],
      face: fakeFace,
      minArea: 0.002,
    });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 4, y0: 8, x1: 10, y1: 20 });
  });

  it('색 비율이 배경과 같고 밝기만 조금 어두운 그림자는 무시한다', () => {
    const background = solid(160, 160, 160);
    const frame = solid(160, 160, 160);
    // 그림자: 같은 무채색 비율에 밝기만 70% 수준(차이 합 = 144 > 68)
    paintBox(frame, 5, 10, 15, 30, [112, 112, 112]);
    // 진짜 물건: 색이 분명히 다름
    paintBox(frame, 22, 18, 34, 42, [20, 180, 210]);

    const cut = extractObject(frame, background, { rows: 4 });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 22, y0: 18, x1: 34, y1: 42 });
  });

  it('손으로 쥔 노란 연필에서 손 테두리가 구멍 채우기로 복구되거나 연필이 지워지지 않는다', () => {
    const bw = 80;
    const bh = 80;
    const bgData = new Uint8ClampedArray(bw * bh * 4);
    const frData = new Uint8ClampedArray(bw * bh * 4);
    for (let i = 0; i < bw * bh; i++) {
      bgData[i * 4] = 50;
      bgData[i * 4 + 1] = 50;
      bgData[i * 4 + 2] = 50;
      bgData[i * 4 + 3] = 255;
      frData[i * 4] = 50;
      frData[i * 4 + 1] = 50;
      frData[i * 4 + 2] = 50;
      frData[i * 4 + 3] = 255;
    }
    const bg: Frame = { data: bgData, width: bw, height: bh };
    const fr: Frame = { data: frData, width: bw, height: bh };
    const paint = (x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]): void => {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const p = (y * bw + x) * 4;
          frData[p] = rgb[0];
          frData[p + 1] = rgb[1];
          frData[p + 2] = rgb[2];
        }
      }
    };

    // 가느다란 노란 연필(x=38..41, y=8..58)
    paint(38, 8, 41, 58, [240, 200, 30]);
    // 연필 옆을 쥔 손 + 얇은 어두운 경계(x=20..36, y=34..60)
    paint(20, 34, 36, 60, [20, 20, 20]); // 바깥쪽 어두운 테두리
    paint(22, 36, 34, 58, [205, 145, 118]); // 안쪽 손바닥 살색

    const fakeHand = Array.from({ length: 21 }, (_, idx) => {
      if (idx === 0) return { x: 28 / bw, y: 58 / bh };
      if (idx === 9) return { x: 28 / bw, y: 42 / bh };
      return { x: (22 + (idx % 5) * 3) / bw, y: (36 + Math.floor(idx / 5) * 5) / bh };
    });

    const cut = extractObject(fr, bg, { rows: 16, hands: [fakeHand] });
    expect(cut).not.toBeNull();
    // 손 안쪽(x=26, y=46)이 fillHoles 로 살아나면 안 된다
    expect(cut?.mask[46 * bw + 26]).toBe(0);
    // 연필 폭이 뚱뚱한 항아리처럼 커지지 않고 날씬하게 유지된다
    const boxW = (cut?.box.x1 ?? 0) - (cut?.box.x0 ?? 0) + 1;
    const boxH = (cut?.box.y1 ?? 0) - (cut?.box.y0 ?? 0) + 1;
    expect(boxH / boxW).toBeGreaterThan(2.5);
  });

  it('웹캠 자동 노출로 배경 전체 밝기가 변해도 새로 든 물건만 오려 낸다', () => {
    const bw = 60;
    const bh = 60;
    const bgData = new Uint8ClampedArray(bw * bh * 4);
    const frData = new Uint8ClampedArray(bw * bh * 4);
    for (let i = 0; i < bw * bh; i++) {
      bgData[i * 4] = 180;
      bgData[i * 4 + 1] = 180;
      bgData[i * 4 + 2] = 180;
      bgData[i * 4 + 3] = 255;
      // 프레임 전체가 0.8배 어두워짐 (차이 합 = 108 > 68)
      frData[i * 4] = 144;
      frData[i * 4 + 1] = 144;
      frData[i * 4 + 2] = 144;
      frData[i * 4 + 3] = 255;
    }
    for (let y = 10; y <= 45; y++) {
      for (let x = 28; x <= 32; x++) {
        const p = (y * bw + x) * 4;
        frData[p] = 20;
        frData[p + 1] = 170;
        frData[p + 2] = 230;
      }
    }
    const cut = extractObject(
      { data: frData, width: bw, height: bh },
      { data: bgData, width: bw, height: bh },
      { rows: 8 },
    );
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 28, y0: 10, x1: 32, y1: 45 });
  });

  it('깊이 맵이 있으면 배경과 색이 똑같은 흰 물건도 앞쪽 깊이로 오려 내고 멀리 있는 잡음은 거른다', () => {
    const bw = 60;
    const bh = 60;
    const bgData = new Uint8ClampedArray(bw * bh * 4);
    const frData = new Uint8ClampedArray(bw * bh * 4);
    const bgDepth = new Float32Array(bw * bh).fill(0.2);
    const frDepth = new Float32Array(bw * bh).fill(0.2);

    for (let i = 0; i < bw * bh; i++) {
      bgData[i * 4] = 210;
      bgData[i * 4 + 1] = 210;
      bgData[i * 4 + 2] = 210;
      bgData[i * 4 + 3] = 255;
      frData[i * 4] = 210;
      frData[i * 4 + 1] = 210;
      frData[i * 4 + 2] = 210;
      frData[i * 4 + 3] = 255;
    }

    // 왼쪽(x=6..18, y=15..45)에는 멀리서 색만 바뀐 벽 잡음 (깊이는 0.15 로 멀다)
    for (let y = 15; y <= 45; y++) {
      for (let x = 6; x <= 18; x++) {
        const p = (y * bw + x) * 4;
        frData[p] = 20;
        frData[p + 1] = 80;
        frData[p + 2] = 180;
        frDepth[y * bw + x] = 0.15;
      }
    }

    // 오른쪽(x=36..42, y=12..46)에는 배경과 똑같은 흰색(210,210,210) 연필 — 단 손과 같이 가까이(0.85)에 있음!
    for (let y = 12; y <= 46; y++) {
      for (let x = 36; x <= 42; x++) {
        frDepth[y * bw + x] = 0.85;
      }
    }

    const fakeHand = Array.from({ length: 21 }, (_, idx) => ({
      x: (30 + (idx % 3)) / bw,
      y: (24 + Math.floor(idx / 3) * 2) / bh,
    }));
    for (let y = 24; y <= 38; y++) {
      for (let x = 28; x <= 33; x++) {
        frDepth[y * bw + x] = 0.82;
      }
    }

    const cut = extractObject(
      { data: frData, width: bw, height: bh },
      { data: bgData, width: bw, height: bh },
      {
        rows: 8,
        hands: [fakeHand],
        depth: { data: frDepth, width: bw, height: bh },
        backgroundDepth: { data: bgDepth, width: bw, height: bh },
      },
    );
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 36, y0: 12, x1: 42, y1: 46 });
  });

  it('얼굴 바로 앞에 큰 빨간 지우개를 손으로 쥐고 들어도 윗부분이 잘리거나 밑부분이 손에 파먹히지 않는다', () => {
    const bw = 100;
    const bh = 100;
    const bgData = new Uint8ClampedArray(bw * bh * 4);
    const frData = new Uint8ClampedArray(bw * bh * 4);
    for (let i = 0; i < bw * bh; i++) {
      bgData[i * 4] = 220;
      bgData[i * 4 + 1] = 220;
      bgData[i * 4 + 2] = 215;
      bgData[i * 4 + 3] = 255;
      frData[i * 4] = 220;
      frData[i * 4 + 1] = 220;
      frData[i * 4 + 2] = 215;
      frData[i * 4 + 3] = 255;
    }

    const paint = (x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number]): void => {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const p = (y * bw + x) * 4;
          frData[p] = rgb[0];
          frData[p + 1] = rgb[1];
          frData[p + 2] = rgb[2];
        }
      }
    };

    // 뒤에 움직인 얼굴 살색(x=25..75, y=15..65)
    paint(25, 15, 75, 65, [210, 150, 125]);
    // 얼굴 한가운데를 가린 큰 빨간 지우개(x=30..70, y=22..56)
    paint(30, 22, 70, 56, [205, 42, 45]);
    // 지우개 아래에 붙은 손가락 살색(x=44..56, y=57..80) — 단, 손 뼈대는 지우개 밑(y=50..56)까지 살짝 겹침!
    paint(44, 57, 56, 80, [208, 148, 122]);

    const fakeHand = Array.from({ length: 21 }, (_, idx) => {
      if (idx === 0) return { x: 50 / bw, y: 78 / bh };
      if (idx === 9) return { x: 50 / bw, y: 64 / bh };
      return { x: (45 + (idx % 5) * 2.5) / bw, y: (51 + Math.floor(idx / 5) * 4) / bh };
    });
    const fakeFace = { x: 0.5, y: 0.38, width: 0.46, height: 0.46 };

    const cut = extractObject(
      { data: frData, width: bw, height: bh },
      { data: bgData, width: bw, height: bh },
      { rows: 16, hands: [fakeHand], face: fakeFace },
    );

    expect(cut).not.toBeNull();
    if (!cut) return;
    // 지우개 꼭대기(y=22)부터 바닥(y=56)까지 잘리지 않고 온전히 잡혀야 한다
    expect(cut.box.x0).toBeLessThanOrEqual(31);
    expect(cut.box.x1).toBeGreaterThanOrEqual(69);
    expect(cut.box.y0).toBeLessThanOrEqual(23);
    expect(cut.box.y1).toBeLessThanOrEqual(56);
    // 손 뼈대와 겹쳤던 빨간 지우개 하단 중심(x=50, y=53)도 파먹히지 않고 1 이어야 한다
    expect(cut.mask[53 * bw + 50]).toBe(1);
    // 아래쪽 손가락 살색(x=50, y=65)은 지워져야 한다
    expect(cut.mask[65 * bw + 50]).toBe(0);
  });

  it('cutoutFromMask 는 조준점(seed)이 가리키는 물건 덩어리만 고르고 사람 마스크를 뺀다', () => {
    const w = 60;
    const h = 60;
    const obj = new Uint8Array(w * h);
    const person = new Uint8Array(w * h);
    // 왼쪽 엉뚱한 큰 조각(x=4..20, y=10..50)
    for (let y = 10; y <= 50; y++) for (let x = 4; x <= 20; x++) obj[y * w + x] = 1;
    // 오른쪽 내가 조준한 지우개(x=34..52, y=18..42) + 아래 사람 손(y=40..48)
    for (let y = 18; y <= 48; y++) for (let x = 34; x <= 52; x++) obj[y * w + x] = 1;
    for (let y = 41; y <= 48; y++) for (let x = 34; x <= 52; x++) person[y * w + x] = 1;

    const cut = cutoutFromMask(obj, w, h, {
      personMask: person,
      seed: { x: 43 / w, y: 28 / h },
      smooth: false,
    });
    expect(cut).not.toBeNull();
    expect(cut?.box).toEqual({ x0: 34, y0: 18, x1: 52, y1: 40 });
  });
});
