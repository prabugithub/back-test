/**
 * Sharp Double Retest Exit — book the profit when price comes back to test a SHARP first
 * bottom (top).
 *
 * A first bottom that was a sharp V-reversal (strategies/doubleSharpBase.ts) is a level buyers
 * defended hard. When a short drives price back down to it, the second test is where the
 * profit is most at risk: price often holds there and reverses. This hook takes the profit at
 * the close of the FIRST bar that touches the level. A long does the same at a sharp first top.
 *
 * ── Rules (mirrored space: a double bottom is a double top of the negated prices) ──
 *
 *   • B1 / T1 — a degree-1 swing point (the same re-anchored pivots as Candle Stats → Double
 *               tops & bottoms) Stats Min Gap..Stats Max Gap bars before the current bar
 *   • neck    — the opposite extreme strictly between B1 and the current bar;
 *               height = the more extreme of B1 / the current bar → neck
 *   • touch   — the current bar reaches within Stats Tol × height of B1 and does not go more than
 *               Stats Tol × height beyond it (that is a break, not a test)
 *   • first   — no bar between the neck bar and the current bar came within that band (the bars
 *               between B1 and the neck are B1's own V and may sit near it), and no bar between
 *               B1 and the current bar went beyond the more extreme of the two
 *   • sharp   — sharpBaseRead(B1, neck bar, current bar) says sharp (Session Settings → Double
 *               Sharp Base). No verdict (too few bars before B1) = no exit
 *   • strong  — B1 reversed hard (b1ReversalRead): the bar after B1 has a reversal body ≥ Exit
 *               Rev Body × average range, OR the close two bars after B1 is ≥ Exit Rev 2-Bar ×
 *               average range away from B1. Either is enough; both 0 = check off
 *   • guards  — never the entry bar; only a trade whose open profit at the bar's close is
 *               ≥ Exit Min Profit R × its INITIAL risk (entry → stop as first seen, before any
 *               trail; default 7R; 0 = any profit > 0). Smaller winners and losers are left alone
 *
 * Settings are the Double Sharp Base card's — the same ones Candle Stats uses — never the
 * trading Double Top Gap / Max Gap / Tol. Stats Reversal is not read: this exits on the touch.
 * Everything read is at or before the current bar (lookahead-safe).
 */
import type { Candle } from '../../types';
import type { ExitHook } from '../../utils/exitHook';
import { getSwingPointsAt, type SwingPoint } from '../../utils/marketStructure';
import { statsMinGap } from '../../utils/candleStats/doublePatterns';
import {
  bandScale, barMinutes, sharpBaseRead, sharpBaseSettings, type SharpBaseRead, type SharpBaseSettings,
} from '../doubleSharpBase';
import { doubleTopSettings } from './climax';

export interface SharpRetest {
  /** First bottom / top (absolute bar index) and the neck bar between it and the touch. */
  b1: number; neckBar: number;
  /** Mirrored prices: B1, the touching bar's extreme, the neck. */
  x1: number; x2: number; neckX: number; height: number;
  read: SharpBaseRead;
  rev: B1Reversal;
  price(v: number): number;
}

/** Strong-reversal multipliers when unset (Session Settings → Double Sharp Base → Exit Rev …). */
export const DEFAULT_SHARP_RETEST = Object.freeze({ revBodyMult: 2, rev2BarMult: 4, minProfitR: 7 });

export interface SharpRetestSettings {
  minGap: number; maxGap: number; tolFrac: number; sharp: SharpBaseSettings;
  /** Bar after B1: body ≥ this × average bar range. 0 = this check off. */
  revBodyMult: number;
  /** Two bars after B1: close of the 2nd ≥ this × average bar range away from B1. 0 = off. */
  rev2BarMult: number;
  /** Exit only when open profit ≥ this × the trade's initial risk. 0 = any profit. */
  minProfitR: number;
}

/** Double Sharp Base card → detector settings (same mapping as findDoublePatterns). */
export function sharpRetestSettings(config: Record<string, unknown>): SharpRetestSettings {
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const mult = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : def);
  const { minGap, maxGap, tolFrac } = doubleTopSettings({
    doubleTopMinGap: statsMinGap(config.sharpBaseMinGap),
    doubleTopMaxGap: num(config.sharpBaseMaxGap),
    doubleTopTolFrac: num(config.sharpBaseTolFrac),
  });
  return {
    minGap, maxGap, tolFrac, sharp: sharpBaseSettings(config as Parameters<typeof sharpBaseSettings>[0]),
    revBodyMult: mult(config.sharpRetestRevBodyMult, DEFAULT_SHARP_RETEST.revBodyMult),
    rev2BarMult: mult(config.sharpRetestRev2BarMult, DEFAULT_SHARP_RETEST.rev2BarMult),
    minProfitR: mult(config.sharpRetestMinProfitR, DEFAULT_SHARP_RETEST.minProfitR),
  };
}

/** How strongly price reversed off B1, in average bar ranges. */
export interface B1Reversal {
  /** Bar after B1: body in the reversal direction (bull for a bottom), ÷ average range. */
  body1: number;
  /** Two bars after B1: 2nd bar's close − B1 low (B1 high − close for a top), ÷ average range. */
  move2: number;
  strong: boolean;
}

/**
 * Strong reversal off B1 — EITHER the bar right after B1 is a reversal-direction bar with a body
 * ≥ revBodyMult × average range, OR the close two bars after B1 is ≥ rev2BarMult × average range
 * away from B1's low (high). Average = mean bar range over Avg Range Bars before B1 (the sharp
 * read's avgPct, in points at B1's price). Both multipliers 0 = the check is off (always strong).
 * Reads only B1 + 1 and B1 + 2, which must be before `now`.
 */
export function b1ReversalRead(
  candles: readonly Candle[], b1: number, now: number, top: boolean, avgPct: number, s: SharpRetestSettings,
): B1Reversal {
  const level = top ? candles[b1].high : candles[b1].low;
  const avg = (avgPct / 100) * level;
  const dir = top ? -1 : 1;
  const ok = avg > 0;
  const body1 = ok && b1 + 1 < now ? (dir * (candles[b1 + 1].close - candles[b1 + 1].open)) / avg : NaN;
  const move2 = ok && b1 + 2 < now ? (dir * (candles[b1 + 2].close - level)) / avg : NaN;
  const off = s.revBodyMult <= 0 && s.rev2BarMult <= 0;
  const strong = off
    || (s.revBodyMult > 0 && body1 >= s.revBodyMult)
    || (s.rev2BarMult > 0 && move2 >= s.rev2BarMult);
  return { body1, move2, strong };
}

/**
 * Is bar `now` the first touch of a sharp first top (top = true) / bottom? `points` are swing
 * points known at `now`. `scale` = bandScale(barMinutes(candles)). Reads nothing after `now`.
 */
export function findSharpRetest(
  candles: readonly Candle[], points: readonly SwingPoint[], now: number, top: boolean,
  s: SharpRetestSettings, scale: number,
): SharpRetest | null {
  if (now < 1 || now >= candles.length || !(s.tolFrac > 0)) return null;
  const want = top ? 'high' : 'low';
  const x = (k: number) => (top ? candles[k].high : -candles[k].low);
  const y = (k: number) => (top ? candles[k].low : -candles[k].high);
  const x2 = x(now);

  // Running extremes of the bars strictly between the candidate and `now`, widened as the scan
  // walks back so each bar is read once. `afterNeck` = most extreme x AFTER the neck bar: the
  // bars between B1 and the neck are B1's own reversal (its V), not a retest.
  let beyond = -Infinity;
  let afterNeck = -Infinity;
  let neck = Infinity;
  let neckBar = -1;
  let cursor = now - 1;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    if (p.barIndex >= now || p.type !== want) continue;
    const b1 = p.barIndex;
    const gap = now - b1;
    if (gap > s.maxGap) break;
    for (; cursor > b1; cursor--) {
      if (y(cursor) < neck) { neck = y(cursor); neckBar = cursor; afterNeck = beyond; }
      beyond = Math.max(beyond, x(cursor));
    }
    if (gap < s.minGap || neckBar < 0) continue;
    const x1 = x(b1);
    const height = Math.max(x1, x2) - neck;
    if (!(height > 0)) continue;
    const band = s.tolFrac * height;
    if (x2 < x1 - band || x2 > x1 + band) continue; // no touch, or broke through the level
    if (beyond > Math.max(x1, x2)) continue;         // a bar between took out the level
    if (afterNeck >= x1 - band) continue;            // a bar after the neck already tested it
    const read = sharpBaseRead(candles, b1, neckBar, now, top, s.sharp, scale);
    if (!read?.sharp) continue;
    const rev = b1ReversalRead(candles, b1, now, top, read.avgPct, s);
    if (!rev.strong) continue;
    return { b1, neckBar, x1, x2, neckX: neck, height, read, rev, price: v => (top ? v : -v) };
  }
  return null;
}

// barMinutes scans up to 2000 bars — once per candle array, not once per bar per trade.
const scaleCache = new WeakMap<readonly Candle[], number>();
function scaleOf(candles: readonly Candle[]): number {
  let v = scaleCache.get(candles);
  if (v === undefined) { v = bandScale(barMinutes(candles)); scaleCache.set(candles, v); }
  return v;
}

/**
 * The trade's initial risk (entry → stop, points), remembered in ctx.state the first time the
 * hook sees the trade with its stop not yet trailed (normally the entry bar). ctx.position has
 * only the CURRENT stop, which a trail shrinks. null = unknown (no stop, or first seen already
 * trailed). Keyed by trade id (multi-trade) or entry bar + price (single position).
 */
function initialRisk(ctx: Parameters<ExitHook>[0]): number | null {
  const p = ctx.position;
  const key = p.id ?? `${p.entryBarIndex}:${p.entryPrice}`;
  let bag = ctx.state.initialRisk as Record<string, number> | undefined;
  if (!bag) { bag = {}; ctx.state.initialRisk = bag; }
  if (bag[key] === undefined && !p.slTrailed && p.stopLoss !== null) {
    const risk = Math.abs(p.entryPrice - p.stopLoss);
    if (risk > 0) bag[key] = risk;
  }
  return bag[key] ?? null;
}

export const doubleSharpRetestExit: ExitHook = ctx => {
  const { position, fullCandles: candles, absoluteIndex: now } = ctx;
  const s = sharpRetestSettings(ctx.config as unknown as Record<string, unknown>);
  const risk = initialRisk(ctx); // record on every bar, the entry bar included
  if (position.barsInTrade === null || position.barsInTrade < 1) return false;
  if (position.openPoints <= 0) return false;
  // Book only big winners: open profit ≥ Exit Min Profit R × initial risk. Unknown risk fails.
  const profitR = risk ? position.openPoints / risk : NaN;
  if (s.minProfitR > 0 && !(profitR >= s.minProfitR)) return false;

  const isLong = position.side === 'long';
  // Own swing window: Stats Max Gap may exceed Exit Hook Candles, which bounds ctx.swings().
  const points = getSwingPointsAt(candles, now, Math.max(0, now - s.maxGap), ctx.config, 1);
  const r = findSharpRetest(candles, points, now, isLong, s, scaleOf(candles));
  if (!r) return false;

  const tag = isLong ? 'T1' : 'B1';
  const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  return {
    reason: `sharp double ${isLong ? 'top' : 'bottom'}: ${tag} ${f(r.price(r.x1))} `
      + `(L ${r.read.leftCloses} / R ${r.read.rightCloses} closes, mid ${f(r.read.midPct, 0)}%, neck ${f(r.read.heightBands, 1)}× band, `
      + `reversal body ${f(r.rev.body1, 1)}× / 2-bar ${f(r.rev.move2, 1)}× avg) `
      + `retested ${now - r.b1} bars later, booked ${position.openPoints.toFixed(2)} pts (${f(profitR, 1)}R)`,
  };
};
