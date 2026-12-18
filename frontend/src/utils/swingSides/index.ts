// Swing sides — left/right move of every swing high and low, found by prominence.
//
// Swing HIGH at bar P (apex H = high[P]):
//   left side  — walk back from P until a bar whose high is >= H (or the lookback cap).
//                The lowest low in that stretch is where the left side STARTS.
//   right side — walk forward from P until a bar whose high is > H (or the cap, or the last
//                bar shown). The lowest low in that stretch is where the right side ENDS.
//   leftPct  = (H − leftLow) / leftLow    (the rise that built the high)
//   rightPct = (H − rightLow) / H         (the fall away from it)
// Swing LOW is the mirror (highest highs, a lower low ends a side).
//
// Ties: the left side stops on an EQUAL extreme, the right side passes over it, so of two
// equal highs the earlier one keeps the full sides and the later one gets a ~0% left side.
//
// Nesting comes for free: every bar gets its own sides at every scale; a small swing's side
// ends where a bigger one takes over (leftBoundBar / rightBoundBar point at it). Pick a scale
// by filtering on minLeftPct / minRightPct.
//
// Shape and quality of each swing (all filterable, see SwingSidesParams):
//   slope     — side % / side bars (%/bar), per side.
//   angle     — pure price action, from the side's own candles: move per bar compared with the
//               average candle size (high − low) of the candles in that side.
//               sideAngle = atan((move / bars) / avgCandle). 45° = each bar moved price by one full
//               candle (clean staircase, no overlap); small = overlapping, grinding side.
//               apexAngle = 180 − leftAngle − rightAngle → small = sharp (Λ), large = flat (⌒).
//               A clean staircase on both sides gives about 90°.
//   wick      — rejection wick of the apex bar: (high − max(open, close)) / range for a high,
//               mirrored for a low. 0–100 %.
//   push %    — how far price left the apex: (apex − close of bar apex+K) / apex for a high,
//               mirrored for a low. K = reversalBars. Unknown until bar apex+K exists.
//   break     — first bar in (apex, apex+K] that CLOSES below the reversal candle's low (above
//               its high for a swing low): the price-action confirmation of the reversal.
// No indicators: everything is read from the candles of the swing itself.
//
// Look-ahead safe: swingSidesAt(candles, end, …) reads only bars <= end. The right side of a
// swing whose bigger extreme has not printed yet is still `open` (it can keep growing) and is
// `confirmed` only once it has moved confirmPct away from the apex.
//
// Pure, read-only. O(n log n) precompute per candle array (cached), O(n) per query.

import type { Candle } from '../../types';

export type SwingKind = 'high' | 'low';

export interface SwingSide {
  kind: SwingKind;
  /** Apex bar and price (high for a swing high, low for a swing low). */
  bar: number;
  price: number;
  /** Where the left side starts: bar + price (lowest low / highest high in the stretch). */
  leftBar: number;
  leftPrice: number;
  leftPct: number;
  leftBars: number;
  /** Bar of the bigger extreme that ended the left side; null = stopped by the lookback cap or data start. */
  leftBoundBar: number | null;
  /** Where the right side ends, as of the query bar. */
  rightBar: number;
  rightPrice: number;
  rightPct: number;
  rightBars: number;
  /** Bar of the bigger extreme that ended the right side; null = side still open (or capped). */
  rightBoundBar: number | null;
  /** True while no bigger extreme has printed to the right and the cap is not reached: the side can still grow. */
  open: boolean;
  /** Right side has reached confirmPct and minRightBars, and the push window has printed. */
  confirmed: boolean;
  /** Side move per bar, % (move / bars). */
  leftSlope: number;
  rightSlope: number;
  /** Average candle size (high − low) of the candles in each side, apex included (price units). */
  leftAvgCandle: number;
  rightAvgCandle: number;
  /** Side angles in degrees (move per bar vs. the side's own average candle, 1 candle/bar = 45°); apexAngle = 180 − left − right. */
  leftAngle: number;
  rightAngle: number;
  apexAngle: number;
  /** Rejection wick of the apex bar, % of its range. */
  wickPct: number;
  /** Move away from the apex by the close of bar apex+reversalBars, %; null until that bar exists. */
  pushPct: number | null;
  /** First bar within reversalBars after the apex that closed beyond the reversal candle; null = none (yet). */
  breakBar: number | null;
}

export interface SwingSidesParams {
  /** Show swings whose left side moved at least this many % (e.g. 1.5). */
  minLeftPct: number;
  /** …and whose right side moved at least this many %. Unconfirmed swings ignore this. */
  minRightPct: number;
  /** Cap on bars each side may span (0 = no cap). */
  maxBars: number;
  /** Right side must move this % for the swing to count as confirmed. */
  confirmPct: number;
  /** Include swings whose right side has not reached confirmPct yet (drawn as "forming"). */
  includeUnconfirmed: boolean;
  kinds: 'both' | 'high' | 'low';
  /** Minimum candles from left-side start to apex / from apex to right-side end. */
  minLeftBars: number;
  minRightBars: number;
  /** Side slope limits, %/bar (max 0 = no limit). */
  minLeftSlope: number;
  maxLeftSlope: number;
  minRightSlope: number;
  maxRightSlope: number;
  /** Apex angle limits in degrees (0–180). Small = sharp, large = flat. */
  minApexAngle: number;
  maxApexAngle: number;
  /** Reversal-point quality: minimum apex rejection wick %, minimum push % after reversalBars, and
   *  whether a close beyond the reversal candle within reversalBars is required. */
  minWickPct: number;
  minPushPct: number;
  requireBreak: boolean;
  reversalBars: number;
}

export const DEFAULT_SWING_SIDES_PARAMS: SwingSidesParams = {
  minLeftPct: 1.5,
  minRightPct: 1.5,
  maxBars: 300,
  confirmPct: 1.5,
  includeUnconfirmed: true,
  kinds: 'both',
  minLeftBars: 1,
  minRightBars: 1,
  minLeftSlope: 0,
  maxLeftSlope: 0,
  minRightSlope: 0,
  maxRightSlope: 0,
  minApexAngle: 0,
  maxApexAngle: 180,
  minWickPct: 0,
  minPushPct: 0,
  requireBreak: false,
  reversalBars: 3,
};

// ── precompute ──────────────────────────────────────────────────────────────

interface Pre {
  n: number;
  high: Float64Array;
  low: Float64Array;
  /** Previous bar with high >= high[i], else -1. */
  prevHi: Int32Array;
  /** Next bar with high > high[i], else n. */
  nextHi: Int32Array;
  /** Previous bar with low <= low[i], else -1. */
  prevLo: Int32Array;
  /** Next bar with low < low[i], else n. */
  nextLo: Int32Array;
  /** Sparse tables of argmin(low) / argmax(high). */
  minLo: Int32Array[];
  maxHi: Int32Array[];
  log: Uint8Array;
  open: Float64Array;
  close: Float64Array;
  /** Prefix sums of candle size (rangeSum[i] = sum of high − low over bars < i). */
  rangeSum: Float64Array;
}

const preCache = new WeakMap<readonly Candle[], Pre>();

function buildSparse(n: number, better: (a: number, b: number) => boolean): Int32Array[] {
  const t: Int32Array[] = [];
  const base = new Int32Array(n);
  for (let i = 0; i < n; i++) base[i] = i;
  t.push(base);
  for (let k = 1; 1 << k <= n; k++) {
    const prev = t[k - 1];
    const len = n - (1 << k) + 1;
    const row = new Int32Array(len);
    const half = 1 << (k - 1);
    for (let i = 0; i < len; i++) {
      const a = prev[i], b = prev[i + half];
      row[i] = better(b, a) ? b : a; // ties keep the earlier bar
    }
    t.push(row);
  }
  return t;
}

function precompute(candles: readonly Candle[]): Pre {
  const cached = preCache.get(candles);
  if (cached) return cached;
  const n = candles.length;
  const high = new Float64Array(n), low = new Float64Array(n);
  const open = new Float64Array(n), close = new Float64Array(n);
  const rangeSum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    high[i] = c.high; low[i] = c.low; open[i] = c.open; close[i] = c.close;
    rangeSum[i + 1] = rangeSum[i] + (c.high - c.low);
  }

  const prevHi = new Int32Array(n), nextHi = new Int32Array(n);
  const prevLo = new Int32Array(n), nextLo = new Int32Array(n);
  const st: number[] = [];
  // prev high >= : stack of strictly decreasing highs
  for (let i = 0; i < n; i++) {
    while (st.length && high[st[st.length - 1]] < high[i]) st.pop();
    prevHi[i] = st.length ? st[st.length - 1] : -1;
    st.push(i);
  }
  st.length = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (st.length && high[st[st.length - 1]] <= high[i]) st.pop();
    nextHi[i] = st.length ? st[st.length - 1] : n;
    st.push(i);
  }
  st.length = 0;
  for (let i = 0; i < n; i++) {
    while (st.length && low[st[st.length - 1]] > low[i]) st.pop();
    prevLo[i] = st.length ? st[st.length - 1] : -1;
    st.push(i);
  }
  st.length = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (st.length && low[st[st.length - 1]] >= low[i]) st.pop();
    nextLo[i] = st.length ? st[st.length - 1] : n;
    st.push(i);
  }

  const log = new Uint8Array(n + 1);
  for (let i = 2; i <= n; i++) log[i] = log[i >> 1] + 1;
  const pre: Pre = {
    n, high, low, open, close, rangeSum, prevHi, nextHi, prevLo, nextLo, log,
    minLo: buildSparse(n, (a, b) => low[a] < low[b]),
    maxHi: buildSparse(n, (a, b) => high[a] > high[b]),
  };
  preCache.set(candles, pre);
  return pre;
}

/** argmin low / argmax high over [a, b] inclusive (a <= b). Ties → earliest bar. */
function argMinLow(p: Pre, a: number, b: number): number {
  const k = p.log[b - a + 1];
  const x = p.minLo[k][a], y = p.minLo[k][b - (1 << k) + 1];
  return p.low[y] < p.low[x] ? y : x;
}
function argMaxHigh(p: Pre, a: number, b: number): number {
  const k = p.log[b - a + 1];
  const x = p.maxHi[k][a], y = p.maxHi[k][b - (1 << k) + 1];
  return p.high[y] > p.high[x] ? y : x;
}

// ── query ──────────────────────────────────────────────────────────────────

/** Sides of a single bar treated as swing high / low, as of bar `end`. */
export function swingSideAt(
  candles: readonly Candle[], bar: number, kind: SwingKind, end: number, maxBars = 0,
): SwingSide {
  return sideOf(precompute(candles), bar, kind, Math.min(end, candles.length - 1), maxBars);
}

function sideOf(p: Pre, P: number, kind: SwingKind, end: number, maxBars: number): SwingSide {
  const isHigh = kind === 'high';
  const price = isHigh ? p.high[P] : p.low[P];
  const cap = maxBars > 0 ? maxBars : Infinity;

  // Left: stretch (bound, P-1]
  const prevBig = isHigh ? p.prevHi[P] : p.prevLo[P];
  const leftLimit = Math.max(prevBig, P - 1 - cap); // exclusive start
  const leftBoundBar = prevBig >= 0 && prevBig >= P - 1 - cap ? prevBig : null;
  let leftBar = P, leftPrice = price;
  if (leftLimit + 1 <= P - 1) {
    leftBar = isHigh ? argMinLow(p, leftLimit + 1, P - 1) : argMaxHigh(p, leftLimit + 1, P - 1);
    leftPrice = isHigh ? p.low[leftBar] : p.high[leftBar];
  }

  // Right: stretch [P+1, bound), clipped at `end`
  const nextBig = isHigh ? p.nextHi[P] : p.nextLo[P];
  const capEnd = P + cap; // inclusive last bar allowed by the cap
  const boundVisible = nextBig <= end && nextBig <= capEnd + 1;
  const rightLimit = Math.min(nextBig - 1, end, capEnd); // inclusive
  const rightBoundBar = boundVisible ? nextBig : null;
  const open = !boundVisible && capEnd > end;
  let rightBar = P, rightPrice = price;
  if (P + 1 <= rightLimit) {
    rightBar = isHigh ? argMinLow(p, P + 1, rightLimit) : argMaxHigh(p, P + 1, rightLimit);
    rightPrice = isHigh ? p.low[rightBar] : p.high[rightBar];
  }

  const leftPct = isHigh ? pct(price - leftPrice, leftPrice) : pct(leftPrice - price, leftPrice);
  const rightPct = isHigh ? pct(price - rightPrice, price) : pct(rightPrice - price, price);
  const leftBars = P - leftBar, rightBars = rightBar - P;

  // Average candle size of each side's own candles (side start .. apex, apex .. side end).
  const avgCandle = (a: number, b: number) => (p.rangeSum[b + 1] - p.rangeSum[a]) / (b - a + 1);
  const leftAvgCandle = avgCandle(Math.min(leftBar, P), P);
  const rightAvgCandle = avgCandle(P, Math.max(rightBar, P));
  const angle = (move: number, bars: number, candle: number) =>
    bars > 0 && candle > 0 ? (Math.atan(move / bars / candle) * 180) / Math.PI : 0;
  const leftAngle = angle(Math.abs(price - leftPrice), leftBars, leftAvgCandle);
  const rightAngle = angle(Math.abs(price - rightPrice), rightBars, rightAvgCandle);

  const range = p.high[P] - p.low[P];
  const body = isHigh ? Math.max(p.open[P], p.close[P]) : Math.min(p.open[P], p.close[P]);
  const wickPct = range > 0 ? (Math.abs(price - body) / range) * 100 : 0;

  return {
    kind, bar: P, price,
    leftBar, leftPrice, leftPct, leftBars, leftBoundBar,
    rightBar, rightPrice, rightPct, rightBars, rightBoundBar,
    open, confirmed: false,
    leftSlope: leftBars > 0 ? leftPct / leftBars : 0,
    rightSlope: rightBars > 0 ? rightPct / rightBars : 0,
    leftAvgCandle, rightAvgCandle, leftAngle, rightAngle, apexAngle: 180 - leftAngle - rightAngle,
    wickPct, pushPct: null, breakBar: null,
  };
}

function pushOf(p: Pre, s: SwingSide, end: number, k: number): number | null {
  const at = s.bar + k;
  if (at > end) return null;
  return s.kind === 'high' ? pct(s.price - p.close[at], s.price) : pct(p.close[at] - s.price, s.price);
}

function breakOf(p: Pre, s: SwingSide, end: number, k: number): number | null {
  const P = s.bar;
  const last = Math.min(P + k, end);
  for (let i = P + 1; i <= last; i++) {
    if (s.kind === 'high' ? p.close[i] < p.low[P] : p.close[i] > p.high[P]) return i;
  }
  return null;
}

const pct = (diff: number, base: number) => (base > 0 ? (diff / base) * 100 : 0);

/**
 * Every swing high/low on bars [0..end] whose sides pass the filters, as of bar `end`,
 * in apex-bar order (highs before lows on the same bar). Reads nothing after `end`.
 */
export function swingSidesAt(
  candles: readonly Candle[], end: number, params: Partial<SwingSidesParams> = {},
): SwingSide[] {
  const n = candles.length;
  if (n === 0 || end < 0) return [];
  const prm = { ...DEFAULT_SWING_SIDES_PARAMS, ...params };
  const p = precompute(candles);
  const last = Math.min(end, n - 1);
  const out: SwingSide[] = [];
  const kinds: SwingKind[] = prm.kinds === 'both' ? ['high', 'low'] : [prm.kinds];

  for (let P = 0; P <= last; P++) {
    for (const kind of kinds) {
      // Cheap pre-check: a swing high needs no equal-or-higher high on the previous bar,
      // and no higher high on the next shown bar (the right side would be empty).
      if (kind === 'high') {
        if (P > 0 && p.high[P - 1] >= p.high[P]) continue;
        if (P < last && p.high[P + 1] > p.high[P]) continue;
      } else {
        if (P > 0 && p.low[P - 1] <= p.low[P]) continue;
        if (P < last && p.low[P + 1] < p.low[P]) continue;
      }
      const s = sideOf(p, P, kind, last, prm.maxBars);

      // Left side and apex bar: final once the apex prints.
      if (s.leftPct < prm.minLeftPct || s.leftBars < prm.minLeftBars) continue;
      if (s.leftSlope < prm.minLeftSlope) continue;
      if (prm.maxLeftSlope > 0 && s.leftSlope > prm.maxLeftSlope) continue;
      if (s.wickPct < prm.minWickPct) continue;

      // Push and break: final once bar apex+K prints; a miss never recovers.
      const k = Math.max(1, Math.round(prm.reversalBars));
      const windowDone = P + k <= last;
      s.pushPct = pushOf(p, s, last, k);
      if (s.pushPct !== null && s.pushPct < prm.minPushPct) continue;
      s.breakBar = breakOf(p, s, last, k);
      if (prm.requireBreak && windowDone && s.breakBar === null) continue;

      // Right side: can still change while the side is open.
      const rightOk =
        s.rightPct >= prm.minRightPct &&
        s.rightBars >= prm.minRightBars &&
        s.rightSlope >= prm.minRightSlope &&
        (prm.maxRightSlope <= 0 || s.rightSlope <= prm.maxRightSlope) &&
        s.apexAngle >= prm.minApexAngle &&
        s.apexAngle <= prm.maxApexAngle;
      s.confirmed = windowDone && (!prm.requireBreak || s.breakBar !== null) && s.rightPct >= prm.confirmPct && rightOk;
      if (!s.confirmed && (!prm.includeUnconfirmed || !s.open)) {
        // Not passing yet and the right side can no longer grow: it never will.
        continue;
      }
      out.push(s);
    }
  }
  return out;
}
