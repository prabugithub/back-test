/**
 * Sharp base — was the FIRST bottom (top) of a double bottom (top) a sharp V-reversal, or a
 * range pivot?
 *
 * At a sharp reversal price spends almost no time near the pivot, so only a few bars CLOSE
 * near its price on either side. This rule counts those closes:
 *
 *   • avgPct   — mean bar range as % of close, (high − low) / close × 100, over the
 *                `avgBars` bars before the pivot
 *   • band     — avgPct × `bandMult` × √(5 / bar minutes) (0.1% avg range × 3 = a 0.3% band on
 *                5-minute bars). The √ factor keeps the band about the same price distance on
 *                any timeframe: bar ranges grow with √time, so 15-minute bars get × 0.58
 *   • near     — a close within the band of the pivot price: for a low, close ≤ low × (1 + band);
 *                for a high, close ≥ high × (1 − band)
 *   • left     — near closes in the `leftBars` bars before the pivot
 *   • right    — near closes in the `rightBars` bars after it, clipped at `rightEnd`
 *                (exclusive). Callers pass the neck bar, so the drop into the second bottom is
 *                not counted, and nothing after the second bottom is read.
 *   • mid      — near closes among ALL bars strictly between the pivot and the second
 *                bottom (top), as % of those bars. The window is the pattern's own length, so it
 *                catches a quick early neck followed by a long drift near the first bottom
 *   • height   — neck distance from the pivot price (% of pivot price) in bands: neck − low
 *                for a bottom, high − neck for a top. A neck inside ~1 band never left the zone
 *   • sharp    — left ≤ `maxLeft`, right ≤ `maxRight`, mid ≤ `maxMidPct` and
 *                height ≥ `minHeightBand` (maxMidPct 100 / minHeightBand 0 = that check off)
 *
 * The pivot bar itself is never counted. With fewer than `avgBars` bars before the pivot the
 * read is null (no baseline, so no verdict).
 */
interface Candleish { open: number; high: number; low: number; close: number }

export interface SharpBaseSettings {
  avgBars: number; bandMult: number; leftBars: number; rightBars: number; maxLeft: number; maxRight: number;
  maxMidPct: number; minHeightBand: number;
}

export const DEFAULT_SHARP_BASE: SharpBaseSettings = Object.freeze({
  avgBars: 100, bandMult: 3, leftBars: 25, rightBars: 25, maxLeft: 3, maxRight: 3,
  maxMidPct: 30, minHeightBand: 2,
});

export interface SharpBaseRead {
  avgPct: number;
  bandPct: number;
  leftCloses: number;
  rightCloses: number;
  /** % of the bars between the two bottoms (tops) closing inside the band (NaN if none between). */
  midPct: number;
  /** Neck distance from the pivot price, in bands. */
  heightBands: number;
  sharp: boolean;
}

export function sharpBaseSettings(c: {
  sharpBaseAvgBars?: number; sharpBaseBandMult?: number; sharpBaseLeftBars?: number;
  sharpBaseRightBars?: number; sharpBaseMaxLeft?: number; sharpBaseMaxRight?: number;
  sharpBaseMaxMidPct?: number; sharpBaseMinHeightBand?: number;
}): SharpBaseSettings {
  const d = DEFAULT_SHARP_BASE;
  const int = (v: number | undefined, def: number, lo: number, hi: number) =>
    (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v as number))) : def);
  return {
    avgBars: int(c.sharpBaseAvgBars, d.avgBars, 5, 1000),
    bandMult: Number.isFinite(c.sharpBaseBandMult) && (c.sharpBaseBandMult as number) > 0 ? (c.sharpBaseBandMult as number) : d.bandMult,
    leftBars: int(c.sharpBaseLeftBars, d.leftBars, 1, 1000),
    rightBars: int(c.sharpBaseRightBars, d.rightBars, 1, 1000),
    maxLeft: int(c.sharpBaseMaxLeft, d.maxLeft, 0, 1000),
    maxRight: int(c.sharpBaseMaxRight, d.maxRight, 0, 1000),
    maxMidPct: Number.isFinite(c.sharpBaseMaxMidPct) ? Math.min(100, Math.max(0, c.sharpBaseMaxMidPct as number)) : d.maxMidPct,
    minHeightBand: Number.isFinite(c.sharpBaseMinHeightBand) ? Math.max(0, c.sharpBaseMinHeightBand as number) : d.minHeightBand,
  };
}

/** Band × Avg is set for this bar size; other timeframes are scaled to it (see bandScale). */
export const SHARP_BASE_REF_MINUTES = 5;
/** Minutes in an NSE session — the bar size used for daily and longer bars. */
const SESSION_MINUTES = 375;

/**
 * Bar size in minutes, from the most common gap between consecutive timestamps (Unix seconds),
 * so overnight / weekend gaps don't count. Capped at one session for daily bars. NaN if unknown.
 */
export function barMinutes(candles: readonly { timestamp: number }[]): number {
  const counts = new Map<number, number>();
  const n = Math.min(candles.length, 2000);
  for (let k = 1; k < n; k++) {
    const d = candles[k].timestamp - candles[k - 1].timestamp;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = NaN, bestN = 0;
  for (const [d, c] of counts) if (c > bestN) { best = d; bestN = c; }
  return Number.isFinite(best) ? Math.min(SESSION_MINUTES, best / 60) : NaN;
}

/**
 * Bar ranges grow about with √(bar minutes), so the same Band × Avg is a wider band in price
 * on bigger bars. This factor brings it back to what it would be on SHARP_BASE_REF_MINUTES bars:
 * 1 on 5-minute, ≈0.58 on 15-minute, ≈0.29 on 1-hour. 1 when the bar size is unknown.
 */
export function bandScale(minutes: number): number {
  return Number.isFinite(minutes) && minutes > 0 ? Math.sqrt(SHARP_BASE_REF_MINUTES / minutes) : 1;
}

/**
 * Read for the pivot at bar `pivot` (absolute). `top` = a swing high (double top), else a swing
 * low. `neckBar` = the neck bar: the right side stops before it (exclusive) and its low (top) /
 * high (bottom) is the neck price. `pivot2` = the second bottom (top); the mid count reads the
 * bars strictly between the two, so nothing from `pivot2` on is read. `scale` =
 * bandScale(barMinutes(candles)); 1 = no timeframe scaling.
 */
export function sharpBaseRead(
  candles: readonly Candleish[], pivot: number, neckBar: number, pivot2: number, top: boolean,
  s: SharpBaseSettings, scale = 1,
): SharpBaseRead | null {
  if (pivot < s.avgBars || pivot >= candles.length) return null;
  let sum = 0;
  for (let k = pivot - s.avgBars; k < pivot; k++) {
    const c = candles[k];
    if (c.close > 0) sum += ((c.high - c.low) / c.close) * 100;
  }
  const avgPct = sum / s.avgBars;
  const bandPct = avgPct * s.bandMult * scale;
  const level = top ? candles[pivot].high : candles[pivot].low;
  const near = (k: number) => (top
    ? candles[k].close >= level * (1 - bandPct / 100)
    : candles[k].close <= level * (1 + bandPct / 100));

  let leftCloses = 0;
  for (let k = Math.max(0, pivot - s.leftBars); k < pivot; k++) if (near(k)) leftCloses++;
  let rightCloses = 0;
  const rEnd = Math.min(candles.length, neckBar, pivot + 1 + s.rightBars);
  for (let k = pivot + 1; k < rEnd; k++) if (near(k)) rightCloses++;

  // Whole pattern: bars strictly between the two bottoms (tops).
  const mEnd = Math.min(candles.length, pivot2);
  let midNear = 0;
  for (let k = pivot + 1; k < mEnd; k++) if (near(k)) midNear++;
  const midN = mEnd - pivot - 1;
  const midPct = midN > 0 ? (100 * midNear) / midN : NaN;

  // Neck distance from the pivot price, in bands.
  const nb = Math.min(candles.length - 1, Math.max(0, neckBar));
  const neck = top ? candles[nb].low : candles[nb].high;
  const heightPct = level > 0 ? (100 * Math.abs(neck - level)) / level : NaN;
  const heightBands = bandPct > 0 ? heightPct / bandPct : NaN;

  const sharp = leftCloses <= s.maxLeft && rightCloses <= s.maxRight
    && (s.maxMidPct >= 100 || !(midPct > s.maxMidPct))
    && (s.minHeightBand <= 0 || heightBands >= s.minHeightBand);
  return { avgPct, bandPct, leftCloses, rightCloses, midPct, heightBands, sharp };
}
