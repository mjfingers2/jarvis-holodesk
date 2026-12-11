/**
 * 웹캠 화면 위에 그리는 홀로그램 층: 손 뼈대, 떠 있는 칸, 집기 표시, 스캔 테두리.
 * 밖에서 쓰는 것: drawHud 하나.
 */

import type { Desk } from '../core/desk';
import type { HandPoint, PinchState } from '../core/pinch';

export interface HudView {
  readonly width: number;
  readonly height: number;
  /** 이미 거울 반전을 마친 손 점들 (화면 좌표 0~1) */
  readonly hands: readonly (readonly HandPoint[])[];
  readonly pinch: PinchState | null;
  readonly desk: Desk;
  /** 스캔 남은 초. 없으면 null */
  readonly countdown: number | null;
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
  if (view.pinch) drawCursor(ctx, view.pinch, w, h);
  if (view.countdown !== null) drawCountdown(ctx, view.countdown, w, h);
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
  ctx.fillText(item.label.slice(0, 16), 0, item.kind === 'slot' ? 0 : r + size * 0.22);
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
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 4;
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 20;
  const m = Math.min(w, h) * 0.12;
  ctx.strokeRect(m, m, w - m * 2, h - m * 2);
  ctx.shadowBlur = 10;
  ctx.fillStyle = GOLD;
  ctx.font = `700 ${Math.round(Math.min(w, h) * 0.22)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(seconds > 0 ? String(seconds) : 'SCAN', w / 2, h / 2);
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
