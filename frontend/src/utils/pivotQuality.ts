// Pivot quality rules for calculatePivotPoints (all opt-in; every value off = legacy pivots).
//
//   R1 bar quality   — a pattern bar counts as bull/bear only with a close at the right end of
//                      its range and a range not tiny vs the recent average. Pin bars against
//                      the push and tiny bars become neutral.
//   R3 rejection     — after an opposite pivot, a rally/drop that rolls over and is broken by a
//                      strong bar emits the missed pivot, priced at the rejected extreme.
//
// Everything is a ratio of the bars' own ranges or a price-vs-price comparison — no point
// thresholds, so it behaves the same at NIFTY 10,000 and 25,000. Every helper reads only bars
// ≤ i, so the detector stays a causal left-to-right fold (getPivotPointsUpTo prefix invariant).

import type { Candle } from '../types';

export interface PivotQualityOptions {
  /** R1: bull close must sit ≥ this % of the range above the low (bear: mirror). 0 = off. */
  minCloseLocPct: number;
  /** R1: min bar range as % of the average range of the previous `rangeAvgBars` bars. 0 = off. */
  minRangePct: number;
  /** Window for the R1 average-range check. */
  rangeAvgBars: number;
  /** R3: emit rejection pivots. */
  rejectionBreak: boolean;
}

export type Dir = 'bull' | 'bear';

/** True when any R1 setting is on. */
export const barQualityOn = (q: PivotQualityOptions): boolean =>
  q.minCloseLocPct > 0 || q.minRangePct > 0;

/** Directional bar test. With R1 off this is exactly the legacy close-vs-open sign check. */
export function isDirBar(candles: readonly Candle[], k: number, dir: Dir, q: PivotQualityOptions): boolean {
  const c = candles[k];
  if (dir === 'bull' ? !(c.close > c.open) : !(c.close < c.open)) return false;
  if (!barQualityOn(q)) return true;
  const range = c.high - c.low;
  if (range <= 0) return false;
  if (q.minCloseLocPct > 0) {
    // Close location from the side the bar pushes away from: bull from the low, bear from the high.
    const loc = dir === 'bull' ? (c.close - c.low) / range : (c.high - c.close) / range;
    if (loc < q.minCloseLocPct / 100) return false;
  }
  if (q.minRangePct > 0) {
    const from = Math.max(0, k - q.rangeAvgBars);
    if (k > from) {
      let sum = 0;
      for (let x = from; x < k; x++) sum += candles[x].high - candles[x].low;
      if (range < (q.minRangePct / 100) * (sum / (k - from))) return false;
    }
  }
  return true;
}

/**
 * R3: rejection pivot on bar i. For a bearish one: the last emitted bullish pivot is at
 * `lastOppBar` and no bearish pivot came after it (`lastSameBar` < `lastOppBar`); the highest
 * high H over (lastOppBar, i−1] is above high[lastOppBar] (a rally happened); bar i is a strong
 * bear bar that closes below every low from H's bar to i−1 (the top's structure broke).
 * Returns the rejected extreme's price, or null. Bullish is the mirror.
 */
export function rejectionPivotPrice(
  candles: readonly Candle[], i: number, type: 'bullish' | 'bearish',
  lastOppBar: number, lastSameBar: number, q: PivotQualityOptions,
): number | null {
  if (!q.rejectionBreak || !Number.isFinite(lastOppBar) || lastSameBar > lastOppBar) return null;
  const b = lastOppBar;
  if (i - 1 < b + 1) return null;
  const bear = type === 'bearish';
  if (!isDirBar(candles, i, bear ? 'bear' : 'bull', q)) return null;

  let ext = bear ? -Infinity : Infinity;
  let extBar = -1;
  for (let k = b + 1; k <= i - 1; k++) {
    const v = bear ? candles[k].high : candles[k].low;
    if (bear ? v > ext : v < ext) { ext = v; extBar = k; }
  }
  if (bear ? !(ext > candles[b].high) : !(ext < candles[b].low)) return null;

  const close = candles[i].close;
  for (let k = extBar; k <= i - 1; k++) {
    if (bear ? close >= candles[k].low : close <= candles[k].high) return null;
  }
  return ext;
}
