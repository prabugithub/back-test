// Chart layer — drawings of the chart-review item under review (stores/chartReviewStore
// ReviewOverlay): point marks (e.g. a double top's two tops) and a horizontal level (e.g. its
// neckline).
//
// Only revealed candles are drawn on: a mark whose candle is past the replay bar is skipped,
// and the line is clipped to the revealed candles.
//
// Read-only: draws onto the custom-render canvas, never writes store state or markers.

import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import type { Candle } from '../../types';
import type { ReviewLine, ReviewOverlay } from '../../stores/chartReviewStore';

/** Index range [a, b] of the candles with from ≤ timestamp ≤ to, or null. */
function span(candles: readonly Candle[], from: number, to: number): [number, number] | null {
  let a = -1, b = -1;
  for (let k = 0; k < candles.length; k++) {
    const t = candles[k].timestamp;
    if (t < from) continue;
    if (t > to) break;
    if (a < 0) a = k;
    b = k;
  }
  return a < 0 ? null : [a, b];
}

export function drawReviewOverlay(
  ctx: CanvasRenderingContext2D,
  chart: IChartApi,
  series: ISeriesApi<SeriesType>,
  candles: readonly Candle[],
  overlay: ReviewOverlay,
): void {
  const timeScale = chart.timeScale();
  const xOf = (k: number) => timeScale.timeToCoordinate(candles[k].timestamp as never);
  const barSpacing = (timeScale.options() as { barSpacing?: number }).barSpacing || 6;
  const pad = barSpacing / 2 + 1;

  ctx.save();

  // ── Level lines (e.g. necklines): faint context lines first, the main line on top ──
  const lines: ReviewLine[] = [...(overlay.lines ?? []), ...(overlay.line ? [overlay.line] : [])];
  for (const ln of lines) {
    const r = span(candles, ln.from, ln.to);
    const x1 = r ? xOf(r[0]) : null, x2 = r ? xOf(r[1]) : null;
    const y = series.priceToCoordinate(ln.price);
    if (x1 === null || x2 === null || y === null) continue;
    ctx.globalAlpha = ln.faint ? 0.45 : 1;
    ctx.strokeStyle = ln.color;
    ctx.lineWidth = ln.faint ? 1 : 1.5;
    ctx.setLineDash(ln.faint ? [2, 3] : [6, 4]);
    ctx.beginPath();
    ctx.moveTo(Math.min(x1, x2) - pad, y);
    ctx.lineTo(Math.max(x1, x2) + pad, y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (ln.label) {
      ctx.fillStyle = ln.color;
      ctx.font = `${ln.faint ? '' : 'bold '}10px Inter, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(ln.label, Math.max(x1, x2) + pad + 4, y + 3);
    }
  }
  ctx.globalAlpha = 1;

  // ── Point marks (triangle pointing at the candle's high / low + label); faint ones first ──
  const marks = [...(overlay.marks ?? [])].sort((a, b) => Number(!!b.faint) - Number(!!a.faint));
  for (const m of marks) {
    const r = span(candles, m.time, m.time);
    const x = r ? xOf(r[0]) : null;
    const y = series.priceToCoordinate(m.price);
    if (x === null || y === null) continue;
    const s = m.faint ? 0.7 : 1;            // faint marks are smaller
    const dir = m.above ? -1 : 1;           // canvas y grows downward
    const tip = y + dir * 6;
    ctx.globalAlpha = m.faint ? 0.5 : 1;
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.lineTo(x - 6 * s, tip + dir * 10 * s);
    ctx.lineTo(x + 6 * s, tip + dir * 10 * s);
    ctx.closePath();
    ctx.fill();
    ctx.font = `bold ${m.faint ? 10 : 11}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(m.label, x, m.above ? tip - 10 * s - 4 : tip + 10 * s + 14);
  }
  ctx.globalAlpha = 1;

  ctx.restore();
}
