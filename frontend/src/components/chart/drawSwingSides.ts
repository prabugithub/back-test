// Chart layer — swing sides (utils/swingSides) as of the current bar.
//
// Each swing is drawn as two straight lines: left-side start → apex → right-side end, with a
// two-line label above a high / below a low:
//   "L 3.1% 12b · R 2.0% 8b"
//   "∠96° · 0.26/0.25 %/b · wick 40% · push 0.8% · break"   (apex angle, side slopes, reversal quality)
// Highs amber, lows teal.
// A dashed right side = still forming (has not moved Confirm% yet). "(open)" in the label =
// confirmed, but no bigger extreme has printed yet, so the right side can keep growing.
//
// Read-only: draws onto the custom-render canvas, never writes store state or markers.
// Rendered only while the 'swingSides' indicator is toggled on.

import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import type { Candle } from '../../types';
import type { SwingSide } from '../../utils/swingSides';

const HIGH = '#d97706';
const LOW = '#0d9488';

export function drawSwingSides(
  ctx: CanvasRenderingContext2D,
  chart: IChartApi,
  series: ISeriesApi<SeriesType>,
  candles: Candle[],
  swings: readonly SwingSide[],
): void {
  if (swings.length === 0) return;
  const timeScale = chart.timeScale();
  // Canvas is DPR-scaled by AdvancedChart; coordinates are CSS pixels.
  const width = ctx.canvas.width / (window.devicePixelRatio || 1);
  const xy = (bar: number, price: number) => {
    const c = candles[bar];
    if (!c) return null;
    const x = timeScale.timeToCoordinate(c.timestamp as never);
    const y = series.priceToCoordinate(price);
    return x === null || y === null ? null : { x, y };
  };

  ctx.save();
  ctx.font = '10px Inter, sans-serif';
  ctx.textAlign = 'center';

  for (const s of swings) {
    const a = xy(s.leftBar, s.leftPrice);
    const p = xy(s.bar, s.price);
    const b = xy(s.rightBar, s.rightPrice);
    if (!p) continue;
    // Skip swings entirely off-screen.
    const minX = Math.min(a?.x ?? p.x, p.x), maxX = Math.max(b?.x ?? p.x, p.x);
    if (maxX < -50 || minX > width + 50) continue;

    const high = s.kind === 'high';
    const color = high ? HIGH : LOW;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;

    // Left side
    ctx.globalAlpha = 0.85;
    ctx.setLineDash([]);
    if (a) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    // Right side — dashed while forming
    if (b && s.rightBar !== s.bar) {
      ctx.setLineDash(s.confirmed ? [] : [4, 3]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Apex dot
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();

    // Label
    const right = s.confirmed
      ? `R ${s.rightPct.toFixed(1)}% ${s.rightBars}b${s.open ? ' (open)' : ''}`
      : `R ${s.rightPct.toFixed(1)}% forming`;
    const label = `L ${s.leftPct.toFixed(1)}% ${s.leftBars}b · ${right}`;
    const detail = `∠${s.apexAngle.toFixed(0)}° · ${s.leftSlope.toFixed(2)}/${s.rightSlope.toFixed(2)} %/b · wick ${s.wickPct.toFixed(0)}%` +
      (s.pushPct !== null ? ` · push ${s.pushPct.toFixed(1)}%` : '') +
      (s.breakBar !== null ? ` · break +${s.breakBar - s.bar}b` : '');
    // Keep the labels on the canvas (the newest swing sits at the right edge).
    const half = Math.max(ctx.measureText(label).width, ctx.measureText(detail).width) / 2 + 4;
    const lx = Math.min(Math.max(p.x, half), width - half);
    const y = high ? p.y - 52 : p.y + 48;
    ctx.fillText(label, lx, y);
    ctx.globalAlpha = 0.75;
    ctx.fillText(detail, lx, y + 12);
  }

  ctx.restore();
}
