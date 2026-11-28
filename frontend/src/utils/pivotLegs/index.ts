/**
 * @backtest-only
 *
 * Pivot-confirmed leg sequence — standalone public API.
 *
 * Same LegSegment[] shape as ctx.legs() / legSequenceAtEntry (newest-first, contiguous,
 * 'leg' / 'pullback', H1/H2…/L1/L2… in hlSeq / hl), but legs and labels come from
 * runPivotBrooks (pivot confirmations) instead of the bar-break machine. Opt-in only:
 * nothing in the engine, store, chart or hook contexts calls this — a custom hook that
 * wants pivot legs (typically with Entry Mode = Pivot) asks for them explicitly:
 *
 *   import { pivotLegsFor } from '../utils/pivotLegs';
 *   const { legs, signals } = pivotLegsFor(ctx);   // ctx = entry or exit hook context
 *   // legs[0] is the forming segment at the current bar; signals[i] ↔ ctx.candles[i]
 *
 * Labels sit on the pivot CONFIRMATION bar (causal); segment boundaries sit on the true
 * swing extremes.
 */
import type { Candle, LegSegment } from '../../types';
import { DEFAULT_MIN_PIVOT_GAP_BARS, MIN_PIVOT_GAP_BARS_MAX, MIN_PIVOT_GAP_BARS_MIN } from '../indicators';
import { buildLegSequence, type LegSequenceDetail } from '../legSequence';
import type { AutoBacktestConfig } from '../autoBacktestEngine';
import { runPivotBrooks, type PivotBrooksRun } from './engine';

export { runPivotBrooks, type PivotBrooksRun } from './engine';

// Same clamp as resolveMinPivotGapBars — duplicated (as marketStructure does) so this
// module never imports the engine at runtime (hooks import this; the engine imports hooks).
export function pivotGapOf(config: Pick<AutoBacktestConfig, 'minPivotGapBars'>): number {
  const raw = config.minPivotGapBars ?? DEFAULT_MIN_PIVOT_GAP_BARS;
  if (!Number.isFinite(raw)) return DEFAULT_MIN_PIVOT_GAP_BARS;
  return Math.min(MIN_PIVOT_GAP_BARS_MAX, Math.max(MIN_PIVOT_GAP_BARS_MIN, Math.floor(raw)));
}

const cache = new WeakMap<Candle[], Map<number, PivotBrooksRun>>();

function getFullRun(candles: Candle[], minGapBars: number): PivotBrooksRun {
  let byGap = cache.get(candles);
  if (!byGap) { byGap = new Map(); cache.set(candles, byGap); }
  let run = byGap.get(minGapBars);
  if (!run) { run = runPivotBrooks(candles, minGapBars); byGap.set(minGapBars, run); }
  return run;
}

/** Legs completed (by FREEZE bar) as of `endIndex` + the dense label array — identical to
 *  runPivotBrooks(candles.slice(0, endIndex + 1)) on bars <= endIndex, amortized O(log n).
 *  Reading signalsByBar past endIndex is lookahead; callers must not. */
export function getPivotBrooksRunUpTo(candles: Candle[], endIndex: number, minGapBars: number): PivotBrooksRun {
  const full = getFullRun(candles, minGapBars);
  if (endIndex < 0) return { legHistory: [], signalsByBar: full.signalsByBar };
  const h = full.legHistory;
  let lo = 0, hi = h.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (h[mid].completedAt <= endIndex) lo = mid + 1; else hi = mid;
  }
  return { legHistory: h.slice(0, lo), signalsByBar: full.signalsByBar };
}

/** Pivot-confirmed leg sequence at `index` — newest-first, via the existing buildLegSequence. */
export function buildPivotLegSequence(
  candles: Candle[],
  index: number,
  count: number = 10,
  detail: LegSequenceDetail = 'full',
  minGapBars: number = DEFAULT_MIN_PIVOT_GAP_BARS,
): LegSegment[] {
  if (index < 0 || index >= candles.length) return [];
  return buildLegSequence(candles, index, count, detail, getPivotBrooksRunUpTo(candles, index, minGapBars));
}

/** The slice of an entry/exit hook context this helper reads. */
export interface PivotLegsCtx {
  fullCandles: Candle[];
  absoluteIndex: number;
  candles: Candle[];
  config: AutoBacktestConfig;
}

/** Hook convenience: pivot legs (Session Settings' Leg Seq N + Min Pivot Gap, 'full' detail)
 *  and pivot H/L labels aligned with ctx.candles. Memoized per ctx. */
const ctxCache = new WeakMap<object, { legs: LegSegment[]; signals: (string | null)[] }>();
export function pivotLegsFor(ctx: PivotLegsCtx): { legs: LegSegment[]; signals: (string | null)[] } {
  const hit = ctxCache.get(ctx);
  if (hit) return hit;
  const { fullCandles, absoluteIndex, config } = ctx;
  const gap = pivotGapOf(config);
  const legs = buildPivotLegSequence(fullCandles, absoluteIndex, config.legSequenceCount ?? 10, 'full', gap);
  const { signalsByBar } = getPivotBrooksRunUpTo(fullCandles, absoluteIndex, gap);
  const start = absoluteIndex - ctx.candles.length + 1;
  const signals: (string | null)[] = [];
  for (let i = start; i <= absoluteIndex; i++) signals.push(signalsByBar[i] ?? null);
  const out = { legs, signals };
  ctxCache.set(ctx, out);
  return out;
}
