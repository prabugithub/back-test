// Candle-level descriptive statistics: size distributions (points / % of price / × recent
// average), doji counts, bull / bear / structure splits, and what price did after a candle
// (follow-through breakout, climax exhaustion, pause, full reversal).
//
// Pure: candles (+ the structure timeline for context) in, typed arrays out. Heavy per-bar work
// is done once in computeCandleMetrics / computeOutcomes; every filter afterwards is an index
// list aggregated by the cheap helpers below.
//
// Baseline for "× avg" is byte-for-byte the Climax exit's: mean range of the `lookback` bars
// BEFORE the candle (strategies/exits/climax.ts isClimaxBar). Keep the two in step.

import type { Candle } from '../../types';
import type { StructureState } from '../marketStructure';
import { istDayIndex } from '../sessionDay';

const IST_OFFSET = 19800;
const toSec = (ts: number) => (ts > 1e11 ? Math.floor(ts / 1000) : ts);

// ── Per-candle metrics ──────────────────────────────────────────────────────────────

export const DIR_BULL = 0, DIR_BEAR = 1, DIR_DOJI = 2;
export const CTX_UP = 0, CTX_DOWN = 1, CTX_RANGE = 2, CTX_NONE = 255;
export type CandleDir = 'bull' | 'bear' | 'doji';
export type CandleCtx = 'up' | 'down' | 'range';
export const DIR_KEYS: CandleDir[] = ['bull', 'bear', 'doji'];
export const CTX_KEYS: CandleCtx[] = ['up', 'down', 'range'];
export const RUN_NONE = 255;

/** Single-candle / two-candle shapes, checked in this order (a candle gets the first match). */
export const PATTERNS = ['bullEngulf', 'bearEngulf', 'outside', 'inside', 'hammer', 'star', 'doji', 'plain'] as const;
export type PatternKey = typeof PATTERNS[number];
export const PATTERN_LABEL: Record<PatternKey, string> = {
  bullEngulf: 'Bull engulfing', bearEngulf: 'Bear engulfing', outside: 'Outside bar', inside: 'Inside bar',
  hammer: 'Hammer (bull pin)', star: 'Shooting star (bear pin)', doji: 'Doji', plain: 'Plain',
};
export const PATTERN_TIP: Record<PatternKey, string> = {
  bullEngulf: 'Bull candle after a bear candle whose body its body covers (open ≤ prior close, close ≥ prior open).',
  bearEngulf: 'Bear candle after a bull candle whose body its body covers (open ≥ prior close, close ≤ prior open).',
  outside: 'High above and low below the prior candle (not an engulfing body).',
  inside: 'High and low inside the prior candle’s range.',
  hammer: 'Lower wick ≥ 60% of the range — rejection of lower prices.',
  star: 'Upper wick ≥ 60% of the range — rejection of higher prices.',
  doji: 'Body ≤ the doji threshold of the range.',
  plain: 'None of the above.',
};
const PIN_WICK = 0.6;

export interface CandleMetrics {
  n: number;
  rangePts: Float64Array; bodyPts: Float64Array; upWickPts: Float64Array; loWickPts: Float64Array;
  /** Same measures as % of the candle's open — comparable across price levels (2015 vs 2025). */
  rangePct: Float64Array; bodyPct: Float64Array; upWickPct: Float64Array; loWickPct: Float64Array;
  /** Range / body ÷ mean range / body of the `lookback` prior bars. NaN without a full, non-flat baseline. */
  rangeX: Float64Array; bodyX: Float64Array;
  /** Wick measures in the same × baseline-range unit (so wick + body + wick = range). */
  upWickX: Float64Array; loWickX: Float64Array;
  /** Body ÷ range (0 for a zero-range bar) and close location (C − L) ÷ (H − L). */
  brr: Float64Array; clv: Float64Array;
  /** Upper / lower wick ÷ range (0 for a zero-range bar). */
  uwr: Float64Array; lwr: Float64Array;
  /** Prior run: consecutive same-colour candles ending at the bar BEFORE this one (a doji, or
   *  a new session on intraday data, ends a run), its colour (DIR_BULL / DIR_BEAR, or
   *  RUN_NONE when runLen = 0) and its move |last close − first open| as % of the first open. */
  runLen: Int16Array; runDir: Uint8Array; runPct: Float64Array;
  /** One PATTERNS index per candle (first match in PATTERNS order). */
  pattern: Uint8Array;
  dir: Uint8Array;   // DIR_*
  ctx: Uint8Array;   // CTX_* — causal structure label at the bar
  day: Int32Array;   // IST calendar day
  year: Int16Array;  // IST year
  minute: Int16Array; // IST minute of day (0–1439)
  lookback: number;
  dojiBrr: number;
}

export function computeCandleMetrics(
  candles: readonly Candle[], states: readonly (StructureState | undefined)[] | null,
  opts: { lookback: number; dojiBrr: number },
): CandleMetrics {
  const n = candles.length;
  const lookback = Math.max(1, Math.floor(opts.lookback));
  const f = () => new Float64Array(n);
  const m: CandleMetrics = {
    n, rangePts: f(), bodyPts: f(), upWickPts: f(), loWickPts: f(),
    rangePct: f(), bodyPct: f(), upWickPct: f(), loWickPct: f(),
    rangeX: f(), bodyX: f(), upWickX: f(), loWickX: f(), brr: f(), clv: f(), uwr: f(), lwr: f(),
    runLen: new Int16Array(n), runDir: new Uint8Array(n), runPct: f(), pattern: new Uint8Array(n),
    dir: new Uint8Array(n), ctx: new Uint8Array(n), day: new Int32Array(n),
    year: new Int16Array(n), minute: new Int16Array(n), lookback, dojiBrr: opts.dojiBrr,
  };
  let rSum = 0, bSum = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const range = c.high - c.low;
    const body = Math.abs(c.close - c.open);
    const up = c.high - Math.max(c.open, c.close);
    const lo = Math.min(c.open, c.close) - c.low;
    const ref = c.open > 0 ? c.open : c.close;
    m.rangePts[i] = range; m.bodyPts[i] = body; m.upWickPts[i] = up; m.loWickPts[i] = lo;
    const k = ref > 0 ? 100 / ref : NaN;
    m.rangePct[i] = range * k; m.bodyPct[i] = body * k; m.upWickPct[i] = up * k; m.loWickPct[i] = lo * k;
    m.brr[i] = range > 0 ? body / range : 0;
    m.clv[i] = range > 0 ? (c.close - c.low) / range : 0.5;
    m.uwr[i] = range > 0 ? up / range : 0;
    m.lwr[i] = range > 0 ? lo / range : 0;
    m.dir[i] = m.brr[i] <= opts.dojiBrr ? DIR_DOJI : c.close > c.open ? DIR_BULL : c.close < c.open ? DIR_BEAR : DIR_DOJI;

    // Rolling baseline of the `lookback` bars BEFORE i (isClimaxBar semantics).
    if (i >= lookback) {
      const avgR = rSum / lookback, avgB = bSum / lookback;
      m.rangeX[i] = avgR > 0 ? range / avgR : NaN;
      m.bodyX[i] = avgB > 0 ? body / avgB : NaN;
      m.upWickX[i] = avgR > 0 ? up / avgR : NaN;
      m.loWickX[i] = avgR > 0 ? lo / avgR : NaN;
    } else {
      m.rangeX[i] = NaN; m.bodyX[i] = NaN; m.upWickX[i] = NaN; m.loWickX[i] = NaN;
    }
    rSum += range; bSum += body;
    if (i >= lookback) { rSum -= candles[i - lookback].high - candles[i - lookback].low; bSum -= Math.abs(candles[i - lookback].close - candles[i - lookback].open); }

    const s = states?.[i];
    m.ctx[i] = !s ? CTX_NONE : s.broad === 'up' ? CTX_UP : s.broad === 'down' ? CTX_DOWN : CTX_RANGE;
    const sec = toSec(c.timestamp);
    m.day[i] = istDayIndex(sec);
    const d = new Date((sec + IST_OFFSET) * 1000);
    m.year[i] = d.getUTCFullYear();
    m.minute[i] = d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  // Second pass: prior runs and two-candle patterns. Runs reset at a new session only on
  // intraday data (on daily bars every bar is a new day).
  let days = 0;
  for (let i = 0; i < n; i++) if (i === 0 || m.day[i] !== m.day[i - 1]) days++;
  const intraday = n > 0 && n / days > 1.5;
  // streak = same-colour run ending AT bar k (0 for a doji); the prior run of i is streak(i − 1).
  let streak = 0;
  for (let i = 0; i < n; i++) {
    const sameSession = i > 0 && (!intraday || m.day[i] === m.day[i - 1]);
    const run = sameSession ? streak : 0;
    streak = m.dir[i] === DIR_DOJI ? 0 : sameSession && m.dir[i - 1] === m.dir[i] ? streak + 1 : 1;
    m.runLen[i] = run;
    m.runDir[i] = run > 0 ? m.dir[i - 1] : RUN_NONE;
    if (run > 0) {
      const o0 = candles[i - run].open;
      m.runPct[i] = o0 > 0 ? (100 * Math.abs(candles[i - 1].close - o0)) / o0 : NaN;
    } else m.runPct[i] = 0;

    const c = candles[i], p = i > 0 ? candles[i - 1] : null;
    const d = m.dir[i];
    let pat: PatternKey = 'plain';
    if (p && d === DIR_BULL && m.dir[i - 1] === DIR_BEAR && c.open <= p.close && c.close >= p.open) pat = 'bullEngulf';
    else if (p && d === DIR_BEAR && m.dir[i - 1] === DIR_BULL && c.open >= p.close && c.close <= p.open) pat = 'bearEngulf';
    else if (p && c.high > p.high && c.low < p.low) pat = 'outside';
    else if (p && c.high <= p.high && c.low >= p.low) pat = 'inside';
    else if (m.lwr[i] >= PIN_WICK) pat = 'hammer';
    else if (m.uwr[i] >= PIN_WICK) pat = 'star';
    else if (d === DIR_DOJI) pat = 'doji';
    m.pattern[i] = PATTERNS.indexOf(pat);
  }
  return m;
}

// ── Distributions ───────────────────────────────────────────────────────────────────

export interface Dist {
  n: number; mean: number; iqrMean: number; median: number;
  p25: number; p75: number; p90: number; p95: number; p99: number; min: number; max: number;
}

const EMPTY_DIST: Dist = { n: 0, mean: NaN, iqrMean: NaN, median: NaN, p25: NaN, p75: NaN, p90: NaN, p95: NaN, p99: NaN, min: NaN, max: NaN };

/** Linear-interpolated (R-7, numpy/Excel default) quantile of a sorted array. */
function q(s: Float64Array, p: number): number {
  const pos = (s.length - 1) * p;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** One sort, every summary. NaN values are dropped. iqrMean = mean inside the Tukey fence
 *  [Q1 − 1.5·IQR, Q3 + 1.5·IQR] — the same robust mean as pivotAnalysis' iqrTrimmedMean. */
export function dist(values: ArrayLike<number>, idx?: readonly number[]): Dist {
  const len = idx ? idx.length : values.length;
  const buf = new Float64Array(len);
  let k = 0;
  for (let j = 0; j < len; j++) {
    const v = values[idx ? idx[j] : j];
    if (Number.isFinite(v)) buf[k++] = v;
  }
  if (k === 0) return EMPTY_DIST;
  const s = buf.subarray(0, k).sort();
  let sum = 0;
  for (let j = 0; j < k; j++) sum += s[j];
  const p25 = q(s, 0.25), p75 = q(s, 0.75), iqr = p75 - p25;
  const lo = p25 - 1.5 * iqr, hi = p75 + 1.5 * iqr;
  let ts = 0, tn = 0;
  for (let j = 0; j < k; j++) if (s[j] >= lo && s[j] <= hi) { ts += s[j]; tn++; }
  return {
    n: k, mean: sum / k, iqrMean: tn ? ts / tn : sum / k, median: q(s, 0.5),
    p25, p75, p90: q(s, 0.9), p95: q(s, 0.95), p99: q(s, 0.99), min: s[0], max: s[k - 1],
  };
}

/** 95% Wilson score interval for k successes in n trials, as fractions. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [NaN, NaN];
  const p = k / n, z2 = z * z;
  const den = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / den;
  const h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface Bucket { lo: number; hi: number; idx: number[] }

/** Fixed-width buckets from 0 (sizes are non-negative); everything past `maxBuckets` lands
 *  in an open-ended last bucket (hi = Infinity). NaN values are skipped. */
export function histogram(values: ArrayLike<number>, idx: readonly number[], width: number, maxBuckets = 40): Bucket[] {
  const w = width > 0 ? width : 1;
  const buckets: Bucket[] = [];
  let top = -1;
  for (const i of idx) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const b = Math.min(maxBuckets - 1, Math.max(0, Math.floor(v / w)));
    if (b > top) top = b;
    (buckets[b] ??= { lo: b * w, hi: b === maxBuckets - 1 ? Infinity : (b + 1) * w, idx: [] }).idx.push(i);
  }
  const out: Bucket[] = [];
  for (let b = 0; b <= top; b++) out.push(buckets[b] ?? { lo: b * w, hi: b === maxBuckets - 1 ? Infinity : (b + 1) * w, idx: [] });
  return out;
}

// ── After-candle outcomes ───────────────────────────────────────────────────────────

export type Outcome = 'breakout' | 'climax' | 'pause' | 'reversal';
export const OUTCOMES: Outcome[] = ['breakout', 'climax', 'pause', 'reversal'];
export const OUTCOME_NONE = 255;
export const R_TARGETS = [0.5, 1, 2] as const;

export interface OutcomeArrays {
  horizon: number;
  /** Bars after the candle each forward return is read at. */
  steps: number[];
  /** OUTCOMES index, or OUTCOME_NONE when the look-ahead window is cut by the data end
   *  (or replay bar) or is empty (last bar of a session with session stop on). */
  outcome: Uint8Array;
  /** Bars after the candle the deciding close came (0 for climax / pause). */
  eventBar: Int16Array;
  /** Forward close-to-close return in the candle's direction, % of its close, per step. NaN beyond the window. */
  fwdPct: Float64Array[];
  /** Same, in units of the candle's own range. */
  fwdX: Float64Array[];
  /** Max favourable / adverse excursion over the window from the candle's close, in R
   *  (R = close → the candle's opposite extreme, i.e. a stop at the far end of the bar). */
  mfeR: Float64Array; maeR: Float64Array;
  /** Max run-up / reversal over the WHOLE window (no stop), from the candle's close in its
   *  direction, % of the close. maePct is "how far it reversed". */
  mfePct: Float64Array; maePct: Float64Array;
  /** Bit t set = R_TARGETS[t] reached before the stop. Bit 7 = stopped. 0xFF = no valid risk. */
  rHits: Uint8Array;
}

/**
 * For every candle, what the next `horizon` bars did, read in the candle's direction (bull up,
 * bear down; a doji takes the side it closed on, CLV ≥ 0.5 = bull). First deciding close wins:
 *   breakout — a close beyond the candle's extreme in its direction (follow-through)
 *   reversal — a close beyond its opposite extreme (full reversal of the bar)
 * Neither in the window:
 *   climax   — some close retraced past the bar's midpoint (exhaustion, no new extreme)
 *   pause    — held on the bar's side of the midpoint
 * The window ends at min(i + horizon, endIndex) and, with sessionStop, at the session's last bar.
 * A window cut short by endIndex (not by the session) is unknowable → OUTCOME_NONE.
 */
export function computeOutcomes(
  candles: readonly Candle[], m: CandleMetrics,
  opts: { horizon: number; sessionStop: boolean; endIndex?: number },
): OutcomeArrays {
  const n = candles.length;
  const H = Math.max(1, Math.floor(opts.horizon));
  const end = Math.min(n - 1, opts.endIndex ?? n - 1);
  const steps = [...new Set([1, 3, 5, H].filter(s => s <= H))].sort((a, b) => a - b);
  const o: OutcomeArrays = {
    horizon: H, steps,
    outcome: new Uint8Array(n).fill(OUTCOME_NONE), eventBar: new Int16Array(n),
    fwdPct: steps.map(() => new Float64Array(n).fill(NaN)), fwdX: steps.map(() => new Float64Array(n).fill(NaN)),
    mfeR: new Float64Array(n).fill(NaN), maeR: new Float64Array(n).fill(NaN),
    mfePct: new Float64Array(n).fill(NaN), maePct: new Float64Array(n).fill(NaN), rHits: new Uint8Array(n).fill(0xff),
  };
  for (let i = 0; i <= end; i++) {
    let last = i + H;
    if (last > end) continue; // window cut by data end / replay bar
    if (opts.sessionStop) {
      let j = i;
      while (j < last && m.day[j + 1] === m.day[i]) j++;
      last = j;
    }
    if (last <= i) continue;

    const c = candles[i];
    const bull = m.dir[i] === DIR_BULL || (m.dir[i] === DIR_DOJI && m.clv[i] >= 0.5);
    const sg = bull ? 1 : -1;
    const mid = (c.high + c.low) / 2;
    const range = c.high - c.low;
    let res = -1, ev = 0, crossedMid = false;
    for (let j = i + 1; j <= last; j++) {
      const cl = candles[j].close;
      if (bull ? cl > c.high : cl < c.low) { res = 0; ev = j - i; break; }
      if (bull ? cl < c.low : cl > c.high) { res = 3; ev = j - i; break; }
      if (bull ? cl < mid : cl > mid) crossedMid = true;
    }
    o.outcome[i] = res >= 0 ? res : crossedMid ? 1 : 2;
    o.eventBar[i] = ev;

    for (let s = 0; s < steps.length; s++) {
      const j = i + steps[s];
      if (j > last) continue;
      const d = (candles[j].close - c.close) * sg;
      o.fwdPct[s][i] = c.close > 0 ? (100 * d) / c.close : NaN;
      o.fwdX[s][i] = range > 0 ? d / range : NaN;
    }

    if (c.close > 0) {
      let up = 0, dn = 0;
      for (let j = i + 1; j <= last; j++) {
        const fav = ((bull ? candles[j].high : candles[j].low) - c.close) * sg;
        const adv = (c.close - (bull ? candles[j].low : candles[j].high)) * sg;
        if (fav > up) up = fav;
        if (adv > dn) dn = adv;
      }
      o.mfePct[i] = (100 * up) / c.close;
      o.maePct[i] = (100 * dn) / c.close;
    }

    // R-multiples: entry at close, stop at the bar's opposite extreme. A bar touching both
    // the stop and a target counts as stopped first (conservative).
    const stop = bull ? c.low : c.high;
    const risk = (c.close - stop) * sg;
    if (risk <= 0) continue;
    let mfe = 0, mae = 0, hits = 0;
    for (let j = i + 1; j <= last; j++) {
      const fav = ((bull ? candles[j].high : candles[j].low) - c.close) * sg / risk;
      const adv = (c.close - (bull ? candles[j].low : candles[j].high)) * sg / risk;
      if (adv > mae) mae = adv;
      if (adv >= 1) { hits |= 0x80; break; }
      if (fav > mfe) mfe = fav;
      for (let t = 0; t < R_TARGETS.length; t++) if (fav >= R_TARGETS[t]) hits |= 1 << t;
    }
    o.mfeR[i] = mfe; o.maeR[i] = mae; o.rHits[i] = hits;
  }
  return o;
}

/** Drop candles that fall inside the previous kept candle's look-ahead window, so a cluster
 *  of consecutive big bars counts once. `idx` must be ascending. */
export function deOverlap(idx: readonly number[], horizon: number): number[] {
  const out: number[] = [];
  let next = -Infinity;
  for (const i of idx) if (i >= next) { out.push(i); next = i + horizon + 1; }
  return out;
}

export interface OutcomeSummary {
  /** Candles with a decided outcome. */
  n: number;
  counts: Record<Outcome, number>;
  eventBar: Dist;          // bars to breakout / reversal
  fwdPct: Dist[]; fwdX: Dist[];
  mfeR: Dist; maeR: Dist;
  rN: number;              // candles with a valid R
  rHit: number[];          // per R_TARGETS, reached before the stop
  stopped: number;
}

export function summarizeOutcomes(o: OutcomeArrays, idx: readonly number[]): OutcomeSummary {
  const counts: Record<Outcome, number> = { breakout: 0, climax: 0, pause: 0, reversal: 0 };
  const decided: number[] = [], evIdx: number[] = [], rIdx: number[] = [];
  const rHit = R_TARGETS.map(() => 0);
  let stopped = 0;
  for (const i of idx) {
    const oc = o.outcome[i];
    if (oc === OUTCOME_NONE) continue;
    decided.push(i);
    counts[OUTCOMES[oc]]++;
    if (oc === 0 || oc === 3) evIdx.push(i);
    const h = o.rHits[i];
    if (h !== 0xff) {
      rIdx.push(i);
      for (let t = 0; t < R_TARGETS.length; t++) if (h & (1 << t)) rHit[t]++;
      if (h & 0x80) stopped++;
    }
  }
  const ev = new Float64Array(o.eventBar.length);
  for (const i of evIdx) ev[i] = o.eventBar[i];
  return {
    n: decided.length, counts,
    eventBar: dist(ev, evIdx),
    fwdPct: o.fwdPct.map(a => dist(a, decided)), fwdX: o.fwdX.map(a => dist(a, decided)),
    mfeR: dist(o.mfeR, rIdx), maeR: dist(o.maeR, rIdx),
    rN: rIdx.length, rHit, stopped,
  };
}

// ── Extra system aids ───────────────────────────────────────────────────────────────

export interface StreakRow { k: number; n: number; cont: number }

/** P(next bar has the same direction | the current run of bull (or bear) bars is exactly k
 *  long). A doji ends a run. Only bars whose next bar is in `allowed` (filter set) are counted;
 *  pairs across a session boundary are skipped when sessionStop. */
export function streaks(m: CandleMetrics, allowed: Uint8Array, dir: number, maxK: number, sessionStop: boolean): StreakRow[] {
  const rows: StreakRow[] = Array.from({ length: maxK }, (_, j) => ({ k: j + 1, n: 0, cont: 0 }));
  let run = 0;
  for (let i = 0; i < m.n - 1; i++) {
    if (sessionStop && i > 0 && m.day[i] !== m.day[i - 1]) run = 0;
    run = m.dir[i] === dir ? run + 1 : 0;
    if (run === 0 || run > maxK || !allowed[i]) continue;
    if (sessionStop && m.day[i + 1] !== m.day[i]) continue;
    rows[run - 1].n++;
    if (m.dir[i + 1] === dir) rows[run - 1].cont++;
  }
  return rows;
}

/** Volatility clustering: P(another big bar within the next `w` bars | big bar now) against
 *  the same probability from any bar. */
export function clustering(big: Uint8Array, allowed: Uint8Array, w: number): { nBig: number; afterBig: number; nAll: number; afterAny: number } {
  const n = big.length;
  // nextBig[i] = smallest j > i with big[j], computed backwards.
  const nextBig = new Int32Array(n);
  let nb = Infinity;
  for (let i = n - 1; i >= 0; i--) { nextBig[i] = Number.isFinite(nb) ? nb : -1; if (big[i]) nb = i; }
  let nBig = 0, afterBig = 0, nAll = 0, afterAny = 0;
  for (let i = 0; i + w < n; i++) {
    if (!allowed[i]) continue;
    const hit = nextBig[i] >= 0 && nextBig[i] - i <= w;
    nAll++; if (hit) afterAny++;
    if (big[i]) { nBig++; if (hit) afterBig++; }
  }
  return { nBig, afterBig, nAll, afterAny };
}

export interface GroupRow { key: number; idx: number[] }

/** Group an index list by a per-bar integer key (year, time slot, …), keys ascending. */
export function groupBy(idx: readonly number[], key: (i: number) => number): GroupRow[] {
  const mp = new Map<number, number[]>();
  for (const i of idx) { const k = key(i); let a = mp.get(k); if (!a) mp.set(k, (a = [])); a.push(i); }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ key: k, idx: v }));
}
