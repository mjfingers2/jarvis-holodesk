/**
 * 웹캠 화면 위에 그리는 홀로그램 층: 손 뼈대, 떠 있는 칸, 집기 표시,
 * 스캔 테두리, 둥근 메뉴, 치수 자.
 * 밖에서 쓰는 것: drawHud 하나.
 */

import type { Desk } from '../core/desk';
import type { HandPoint, PinchState } from '../core/pinch';
import type { Wheel, WheelItem } from '../core/wheel';

export interface ScanPreview {
  /** 0~1 정규화 상자. 못 찾았으면 null */
  readonly box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null;
  /** 실시간으로 오려진 물건 마스크 (손·얼굴이 빠졌는지 바로 눈으로 확인) */
  readonly mask?: { readonly data: Uint8Array; readonly width: number; readonly height: number } | null;
  /** 직육면체 물건으로 인식되었는지 */
  readonly isBox?: boolean;
  /** 사용자가 클릭해 고정한 조준점 (0~1) */
  readonly aim?: { readonly x: number; readonly y: number } | null;
}

export interface HudView {
  readonly width: number;
  readonly height: number;
  /** 이미 거울 반전을 마친 손 점들 (화면 좌표 0~1) */
  readonly hands: readonly (readonly HandPoint[])[];
  readonly pinch: PinchState | null;
  readonly desk: Desk;
  /** 스캔 남은 초. 없으면 null */
  readonly countdown: number | null;
  /** 스캔 중 실시간 인식 대상 미리보기. 없으면 null */
  readonly scanPreview?: ScanPreview | null;
  /** 둥근 메뉴. 안 떠 있으면 null */
  readonly wheel: Wheel | null;
  readonly wheelItems: readonly WheelItem[];
  /** 잰 크기 글귀. 없으면 null */
  readonly sizeLabel: string | null;
  /** 단면을 자르는 높이 (0~1). 없으면 null */
  readonly cut: number | null;
}

const BONES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

const CYAN = '#5fe3ff';
const GOLD = '#ffc761';

export function drawHud(ctx: CanvasRenderingContext2D, view: HudView): void {
  const { width: w, height: h } = view;
  ctx.clearRect(0, 0, w, h);
  drawBrackets(ctx, w, h);
  for (const hand of view.hands) drawHand(ctx, hand, w, h);
  for (const item of view.desk.items) drawItem(ctx, item, view, w, h);
  if (view.cut !== null) drawCut(ctx, view.cut, w, h);
  if (view.sizeLabel) drawSize(ctx, view.sizeLabel, w, h);
  if (view.wheel?.open) drawWheel(ctx, view.wheel, view.wheelItems, w, h);
  if (view.pinch) drawCursor(ctx, view.pinch, w, h);
  if (view.countdown !== null) {
    drawCountdown(ctx, view.countdown, w, h);
    if (view.scanPreview) drawScanPreview(ctx, view.scanPreview, w, h);
  }
}

/** 단면을 자르는 높이에 가로선 하나 */
function drawCut(ctx: CanvasRenderingContext2D, cut: number, w: number, h: number): void {
  const y = (1 - cut) * h;
  ctx.save();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 8]);
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(w, y);
  ctx.stroke();
  ctx.restore();
}

/** 가운데 물체 위에 띄우는 치수 글귀와 양끝 표시 */
function drawSize(ctx: CanvasRenderingContext2D, label: string, w: number, h: number): void {
  const y = h * 0.12;
  const half = Math.min(w, h) * 0.22;
  ctx.save();
  ctx.strokeStyle = GOLD;
  ctx.fillStyle = GOLD;
  ctx.lineWidth = 1.5;
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.moveTo(w / 2 - half, y + 14);
  ctx.lineTo(w / 2 - half, y + 26);
  ctx.moveTo(w / 2 + half, y + 14);
  ctx.lineTo(w / 2 + half, y + 26);
  ctx.moveTo(w / 2 - half, y + 20);
  ctx.lineTo(w / 2 + half, y + 20);
  ctx.stroke();
  ctx.font = `${Math.round(Math.min(w, h) * 0.035)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(label, w / 2, y + 8);
  ctx.restore();
}

/** 허공에 뜨는 둥근 메뉴 */
function drawWheel(
  ctx: CanvasRenderingContext2D,
  wheel: Wheel,
  items: readonly WheelItem[],
  w: number,
  h: number,
): void {
  if (items.length === 0) return;
  const cx = wheel.cx * w;
  const cy = wheel.cy * h;
  const radius = Math.min(w, h) * 0.26;

  ctx.save();
  ctx.strokeStyle = 'rgba(95,227,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, Math.min(w, h) * 0.05, 0, Math.PI * 2);
  ctx.stroke();

  items.forEach((item, index) => {
    const angle = (index / items.length) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    const on = wheel.aimed === item.id;
    const r = Math.min(w, h) * (on ? 0.055 : 0.044);

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = on ? 'rgba(255,199,97,0.25)' : 'rgba(8,28,44,0.72)';
    ctx.strokeStyle = on ? GOLD : 'rgba(95,227,255,0.6)';
    ctx.lineWidth = on ? 3 : 1.5;
    ctx.shadowColor = on ? GOLD : CYAN;
    ctx.shadowBlur = on ? 20 : 8;
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = on ? '#fff0d2' : '#cfeeff';
    ctx.font = `${Math.round(r * 0.46)}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, x, y);
  });
  ctx.restore();
}

function drawBrackets(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const m = Math.min(w, h) * 0.05;
  const len = Math.min(w, h) * 0.08;
  ctx.save();
  ctx.strokeStyle = 'rgba(95,227,255,0.55)';
  ctx.lineWidth = 2;
  for (const [cx, cy, sx, sy] of [
    [m, m, 1, 1],
    [w - m, m, -1, 1],
    [m, h - m, 1, -1],
    [w - m, h - m, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * len, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * len);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHand(ctx: CanvasRenderingContext2D, hand: readonly HandPoint[], w: number, h: number): void {
  if (hand.length < 21) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(95,227,255,0.8)';
  ctx.lineWidth = 2;
  ctx.shadowColor = CYAN;
  ctx.shadowBlur = 10;
  for (const [a, b] of BONES) {
    const pa = hand[a];
    const pb = hand[b];
    if (!pa || !pb) continue;
    ctx.beginPath();
    ctx.moveTo(pa.x * w, pa.y * h);
    ctx.lineTo(pb.x * w, pb.y * h);
    ctx.stroke();
  }
  ctx.fillStyle = '#eafcff';
  for (const p of hand) {
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawItem(
  ctx: CanvasRenderingContext2D,
  item: Desk['items'][number],
  view: HudView,
  w: number,
  h: number,
): void {
  const held = view.desk.heldId === item.id;
  const size = item.kind === 'slot' ? Math.min(w, h) * 0.07 : Math.min(w, h) * 0.13;
  const x = item.x * w;
  const y = item.y * h;
  const color = item.kind === 'result' ? GOLD : CYAN;

  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = held ? 3 : 1.5;
  ctx.globalAlpha = held ? 1 : 0.75;
  ctx.shadowColor = color;
  ctx.shadowBlur = held ? 18 : 8;
  ctx.fillStyle = held ? 'rgba(95,227,255,0.18)' : 'rgba(10,30,48,0.42)';

  const r = size / 2;
  roundRect(ctx, -r, -r, size, size, 6);
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#dff6ff';
  ctx.font = `${Math.round(size * 0.22)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(item.label.slice(0, 20), 0, item.kind === 'slot' ? 0 : r + size * 0.22);
  ctx.restore();
}

function drawCursor(ctx: CanvasRenderingContext2D, pinch: PinchState, w: number, h: number): void {
  const x = pinch.x * w;
  const y = pinch.y * h;
  const r = Math.min(w, h) * (pinch.pinching ? 0.018 : 0.03);
  ctx.save();
  ctx.strokeStyle = pinch.pinching ? GOLD : CYAN;
  ctx.lineWidth = 2;
  ctx.shadowColor = ctx.strokeStyle;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.25, 0, Math.PI * 2);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill();
  ctx.restore();
}

function drawCountdown(ctx: CanvasRenderingContext2D, seconds: number, w: number, h: number): void {
  ctx.save();
  const bw = w * 0.56;
  const bh = h * 0.64;
  const x0 = (w - bw) / 2;
  const y0 = (h - bh) / 2;
  const corner = Math.min(w, h) * 0.05;

  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 16;
  // 네 모퉁이 조준 괄호
  for (const [cx, cy, dx, dy] of [
    [x0, y0, 1, 1],
    [x0 + bw, y0, -1, 1],
    [x0, y0 + bh, 1, -1],
    [x0 + bw, y0 + bh, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * corner, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * corner);
    ctx.stroke();
  }

  // 오르내리는 스캔 줄
  const phase = (performance.now() % 1100) / 1100;
  const scanY = y0 + bh * phase;
  ctx.strokeStyle = 'rgba(95, 227, 255, 0.8)';
  ctx.lineWidth = 2;
  ctx.shadowColor = CYAN;
  ctx.beginPath();
  ctx.moveTo(x0 + 8, scanY);
  ctx.lineTo(x0 + bw - 8, scanY);
  ctx.stroke();

  ctx.fillStyle = GOLD;
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 10;
  ctx.font = `700 ${Math.round(Math.min(w, h) * 0.16)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(seconds > 0 ? String(seconds) : 'SCAN', w / 2, h / 2);

  ctx.fillStyle = '#dff6ff';
  ctx.shadowBlur = 0;
  ctx.font = `${Math.round(Math.min(w, h) * 0.024)}px ui-monospace, monospace`;
  ctx.fillText('물건을 틀 안에 들고 멈추세요 · 물건을 클릭하면 그 지점을 조준해요', w / 2, y0 + bh + 22);
  ctx.restore();
}

let maskCanvas: HTMLCanvasElement | null = null;

function drawScanPreview(ctx: CanvasRenderingContext2D, preview: ScanPreview, w: number, h: number): void {
  ctx.save();

  // 1) 실시간 물건 실루엣 윤곽선 + 반투명 하이라이트 표시
  if (preview.mask && preview.mask.width > 0 && preview.mask.height > 0) {
    const { data, width: mw, height: mh } = preview.mask;
    if (!maskCanvas && typeof document !== 'undefined') {
      maskCanvas = document.createElement('canvas');
    }
    if (maskCanvas) {
      maskCanvas.width = mw;
      maskCanvas.height = mh;
      const mctx = maskCanvas.getContext('2d');
      if (mctx) {
        const img = mctx.createImageData(mw, mh);
        for (let y = 0; y < mh; y++) {
          for (let x = 0; x < mw; x++) {
            const idx = y * mw + x;
            if (data[idx] !== 1) continue;
            const edge =
              x === 0 ||
              x === mw - 1 ||
              y === 0 ||
              y === mh - 1 ||
              data[idx - 1] !== 1 ||
              data[idx + 1] !== 1 ||
              data[idx - mw] !== 1 ||
              data[idx + mw] !== 1;
            const p = idx * 4;
            img.data[p] = 123;
            img.data[p + 1] = 255;
            img.data[p + 2] = 184;
            img.data[p + 3] = edge ? 235 : 46;
          }
        }
        mctx.putImageData(img, 0, 0);
        ctx.drawImage(maskCanvas, 0, 0, w, h);
      }
    }
  }

  // 2) 사용자가 직접 클릭한 조준점 십자선 표시
  if (preview.aim) {
    const ax = preview.aim.x * w;
    const ay = preview.aim.y * h;
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 2;
    ctx.shadowColor = GOLD;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(ax, ay, 10, 0, Math.PI * 2);
    ctx.moveTo(ax - 16, ay);
    ctx.lineTo(ax + 16, ay);
    ctx.moveTo(ax, ay - 16);
    ctx.lineTo(ax, ay + 16);
    ctx.stroke();
  }

  ctx.font = `700 ${Math.round(Math.min(w, h) * 0.024)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  if (preview.box) {
    const x = preview.box.x0 * w;
    const y = preview.box.y0 * h;
    const bw = (preview.box.x1 - preview.box.x0) * w;
    const bh = (preview.box.y1 - preview.box.y0) * h;
    ctx.strokeStyle = '#7bffb8';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.shadowColor = '#7bffb8';
    ctx.shadowBlur = 12;
    ctx.strokeRect(x, y, bw, bh);
    ctx.fillStyle = '#7bffb8';
    ctx.shadowBlur = 0;
    ctx.textBaseline = 'bottom';
    const labelX = Math.min(w - 72, Math.max(72, x + bw / 2));
    ctx.fillText(preview.isBox ? '직육면체 인식됨' : '물건 인식됨', labelX, Math.max(22, y - 6));
  } else {
    ctx.fillStyle = '#ff9c7a';
    ctx.textBaseline = 'top';
    ctx.fillText('물건 찾는 중… (물건을 클릭해 조준하거나 가운데 들어 주세요)', w / 2, h * 0.14);
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
