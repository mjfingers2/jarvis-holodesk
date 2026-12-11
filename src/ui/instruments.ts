/**
 * 헬멧 안쪽처럼 화면 가장자리에 붙는 계기판.
 * 값은 전부 실제로 잰 것만 받는다 — 모르는 값은 "—" 로 둔다.
 * 밖에서 쓰는 것: drawInstruments 하나.
 */

export interface Readout {
  readonly label: string;
  readonly value: string;
  /** 0~1. 있으면 막대도 같이 그린다 */
  readonly fill?: number;
}

export interface InstrumentView {
  readonly width: number;
  readonly height: number;
  readonly left: readonly Readout[];
  readonly right: readonly Readout[];
  readonly bottom: readonly Readout[];
}

const CYAN = '#5fe3ff';
const GOLD = '#ffc761';

export function drawInstruments(ctx: CanvasRenderingContext2D, view: InstrumentView): void {
  const { width: w, height: h } = view;
  const unit = Math.min(w, h);
  const pad = unit * 0.035;

  drawVisorFrame(ctx, w, h);

  const rowHeight = unit * 0.062;
  view.left.forEach((item, i) => drawRow(ctx, item, pad, pad + i * rowHeight, unit, false));
  view.right.forEach((item, i) => drawRow(ctx, item, w - pad, pad + i * rowHeight, unit, true));

  const slot = (w - pad * 2) / Math.max(1, view.bottom.length);
  view.bottom.forEach((item, i) => {
    drawStrip(ctx, item, pad + slot * i + slot / 2, h - pad * 0.8, unit);
  });
}

/** 헬멧 유리처럼 네 귀퉁이를 감싸는 테두리 */
function drawVisorFrame(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const unit = Math.min(w, h);
  ctx.save();
  ctx.strokeStyle = 'rgba(95,227,255,0.22)';
  ctx.lineWidth = unit * 0.004;

  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w * 0.56, h * 0.62, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(95,227,255,0.35)';
  const tick = unit * 0.02;
  for (let i = 0; i <= 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const long = i % 6 === 0;
    const rx = w * 0.56;
    const ry = h * 0.62;
    const x = w / 2 + Math.cos(angle) * rx;
    const y = h / 2 + Math.sin(angle) * ry;
    const inx = w / 2 + Math.cos(angle) * (rx - (long ? tick * 2 : tick));
    const iny = h / 2 + Math.sin(angle) * (ry - (long ? tick * 2 : tick));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(inx, iny);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRow(
  ctx: CanvasRenderingContext2D,
  item: Readout,
  x: number,
  y: number,
  unit: number,
  rightSide: boolean,
): void {
  const barWidth = unit * 0.16;
  ctx.save();
  ctx.textAlign = rightSide ? 'right' : 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = 'rgba(140,190,215,0.85)';
  ctx.font = `${Math.round(unit * 0.017)}px ui-monospace, monospace`;
  ctx.fillText(item.label, x, y);

  ctx.fillStyle = '#eafcff';
  ctx.font = `600 ${Math.round(unit * 0.026)}px ui-monospace, monospace`;
  ctx.shadowColor = CYAN;
  ctx.shadowBlur = 8;
  ctx.fillText(item.value, x, y + unit * 0.021);
  ctx.shadowBlur = 0;

  if (item.fill !== undefined) {
    const top = y + unit * 0.05;
    const left = rightSide ? x - barWidth : x;
    ctx.fillStyle = 'rgba(95,227,255,0.18)';
    ctx.fillRect(left, top, barWidth, unit * 0.006);
    ctx.fillStyle = CYAN;
    ctx.fillRect(left, top, barWidth * Math.min(1, Math.max(0, item.fill)), unit * 0.006);
  }
  ctx.restore();
}

function drawStrip(ctx: CanvasRenderingContext2D, item: Readout, cx: number, bottom: number, unit: number): void {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = GOLD;
  ctx.font = `600 ${Math.round(unit * 0.022)}px ui-monospace, monospace`;
  ctx.shadowColor = GOLD;
  ctx.shadowBlur = 8;
  ctx.fillText(item.value, cx, bottom);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(140,190,215,0.8)';
  ctx.font = `${Math.round(unit * 0.016)}px ui-monospace, monospace`;
  ctx.fillText(item.label, cx, bottom - unit * 0.026);
  ctx.restore();
}
