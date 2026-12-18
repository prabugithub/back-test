// Smoke test for utils/swingSides: fast (stack + sparse table) vs brute-force walk, and
// look-ahead safety (as-of `end` on the full array == on candles.slice(0, end+1)).
//   npx tsx scripts/swingSidesSmoke.ts
import type { Candle } from '../src/types';
import { swingSideAt, swingSidesAt, type SwingKind } from '../src/utils/swingSides';
import { pathCandles } from './structureFixture';

let failures = 0;
const check = (ok: boolean, msg: string) => {
  if (ok) console.log('  ✓ ' + msg);
  else { failures++; console.error('  ✗ ' + msg); }
};

function randomCandles(n: number, seed: number): Candle[] {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out: Candle[] = [];
  let price = 1000;
  for (let i = 0; i < n; i++) {
    const open = price;
    // Round to ticks so equal highs/lows (ties) actually happen.
    const close = Math.round((open + (rnd() - 0.5) * 20) * 2) / 2;
    const high = Math.max(open, close) + Math.round(rnd() * 6) / 2;
    const low = Math.min(open, close) - Math.round(rnd() * 6) / 2;
    out.push({ timestamp: i * 60, open, high, low, close, volume: 1 });
    price = close;
  }
  return out;
}

/** Brute-force reference: literal walk as described in the module header. */
function brute(c: Candle[], P: number, kind: SwingKind, end: number, maxBars: number) {
  const hi = kind === 'high';
  const ext = (i: number) => (hi ? c[i].high : c[i].low);
  const base = (i: number) => (hi ? c[i].low : c[i].high);
  const better = (a: number, b: number) => (hi ? a < b : a > b); // base a strictly better than b
  const H = ext(P);
  const cap = maxBars > 0 ? maxBars : Infinity;
  let leftBar = P, leftBound: number | null = null;
  for (let i = P - 1, k = 1; i >= 0 && k <= cap; i--, k++) {
    if (hi ? ext(i) >= H : ext(i) <= H) { leftBound = i; break; }
    // Walking backwards, a tie takes the earlier bar.
    if (leftBar === P || !better(base(leftBar), base(i))) leftBar = i;
  }
  // edge: bound exactly one past the cap still counts in the fast version
  if (leftBound === null && P - 1 - cap >= 0 && Number.isFinite(cap)) {
    const j = P - 1 - cap;
    if (hi ? ext(j) >= H : ext(j) <= H) {
      // the fast version only counts it if it's the previous-bigger bar
      let any = false;
      for (let i = j + 1; i < P; i++) if (hi ? ext(i) >= H : ext(i) <= H) any = true;
      if (!any) leftBound = j;
    }
  }
  let rightBar = P, rightBound: number | null = null;
  for (let i = P + 1, k = 1; i <= end && k <= cap; i++, k++) {
    if (hi ? ext(i) > H : ext(i) < H) { rightBound = i; break; }
    if (rightBar === P || better(base(i), base(rightBar))) rightBar = i;
  }
  if (rightBound === null && Number.isFinite(cap) && P + cap + 1 <= end) {
    const j = P + cap + 1;
    if (hi ? ext(j) > H : ext(j) < H) rightBound = j;
  }
  return { leftBar, leftBound, rightBar, rightBound };
}

function compare(c: Candle[], label: string, maxBars: number) {
  let bad = 0, n = 0;
  const ends = [c.length - 1, Math.floor(c.length * 0.6), Math.floor(c.length * 0.3)];
  for (const end of ends) {
    for (let P = 0; P <= end; P += 1) {
      for (const kind of ['high', 'low'] as SwingKind[]) {
        const f = swingSideAt(c, P, kind, end, maxBars);
        const b = brute(c, P, kind, end, maxBars);
        n++;
        if (f.leftBar !== b.leftBar || f.rightBar !== b.rightBar || f.leftBoundBar !== b.leftBound || f.rightBoundBar !== b.rightBound) {
          if (bad < 3) console.error('    mismatch', { P, kind, end, fast: [f.leftBar, f.leftBoundBar, f.rightBar, f.rightBoundBar], brute: b });
          bad++;
        }
      }
    }
  }
  check(bad === 0, `${label} (maxBars=${maxBars}): fast == brute force on ${n} bar/kind/end cases`);
}

console.log('Fast vs brute force');
const rc = randomCandles(600, 7);
compare(rc, 'random walk', 0);
compare(rc, 'random walk', 25);
compare(randomCandles(400, 99), 'random walk #2', 0);

console.log('Look-ahead safety');
{
  const params = { minLeftPct: 0.5, minRightPct: 0.5, confirmPct: 0.5, maxBars: 0, includeUnconfirmed: true, kinds: 'both' as const };
  let ok = true;
  for (const end of [50, 199, 333, 599]) {
    const a = JSON.stringify(swingSidesAt(rc, end, params));
    const b = JSON.stringify(swingSidesAt(rc.slice(0, end + 1), end, params));
    if (a !== b) { ok = false; console.error('    differs at end', end); }
  }
  check(ok, 'swingSidesAt(full, end) == swingSidesAt(slice(0, end+1), end)');
}

console.log('Hand-built shape');
{
  // up 100→103 (3%), down to ~99.9, up to 106, down to 102
  const c = pathCandles([[0, 100], [10, 103], [16, 100], [30, 106], [40, 102]]);
  const sw = swingSidesAt(c, c.length - 1, { minLeftPct: 2, minRightPct: 2, confirmPct: 2, kinds: 'high', maxBars: 0, includeUnconfirmed: true });
  for (const s of sw) console.log(`    ${s.kind} @${s.bar} ${s.price.toFixed(1)}  L ${s.leftPct.toFixed(2)}% ${s.leftBars}b  R ${s.rightPct.toFixed(2)}% ${s.rightBars}b  open=${s.open} conf=${s.confirmed} bounds=${s.leftBoundBar},${s.rightBoundBar}`);
  const first = sw.find((s) => s.bar === 10);
  check(!!first && first.rightBoundBar !== null && !first.open, 'first high at bar 10: right side closed by the later higher high');
  const second = sw.find((s) => s.bar === 30);
  check(!!second && second.open && second.leftBoundBar === null, 'second high at bar 30: left side runs to data start, right side still open');
  check(!!second && second.leftBar <= 1, 'second high: left side starts at the overall low near bar 0 (nested — contains the first swing)');
}

console.log('Shape and quality filters');
{
  const all = swingSidesAt(rc, rc.length - 1, { minLeftPct: 0, minRightPct: 0, confirmPct: 0, includeUnconfirmed: true });
  const localExtremes = rc.filter((c, i) => i > 0 && i < rc.length - 1 && c.high > rc[i - 1].high && c.high > rc[i + 1].high).length;
  check(all.filter((x) => x.kind === 'high').length >= localExtremes, `0% filters keep every small swing high (${all.filter((x) => x.kind === 'high').length} ≥ ${localExtremes} strict local highs)`);
  check(all.every((x) => Math.abs(x.leftSlope * x.leftBars - x.leftPct) < 1e-9 || x.leftBars === 0), 'leftSlope = leftPct / leftBars');
  check(all.every((x) => Math.abs(x.leftAngle + x.rightAngle + x.apexAngle - 180) < 1e-9 && x.leftAngle >= 0 && x.leftAngle < 90), 'side angles in [0, 90) and apex = 180 − left − right');
  check(all.every((x) => x.wickPct >= 0 && x.wickPct <= 100), 'wick % in [0, 100]');

  const base = { minLeftPct: 0.3, minRightPct: 0.3, confirmPct: 0.3, includeUnconfirmed: false };
  const f1 = swingSidesAt(rc, rc.length - 1, { ...base, minLeftBars: 5, minRightBars: 4 });
  check(f1.length > 0 && f1.every((x) => x.leftBars >= 5 && x.rightBars >= 4), `min left/right bars respected (${f1.length} swings)`);
  const f2 = swingSidesAt(rc, rc.length - 1, { ...base, maxApexAngle: 120 });
  check(f2.length > 0 && f2.every((x) => x.apexAngle <= 120), `max apex angle respected (${f2.length} sharp swings)`);
  const f3 = swingSidesAt(rc, rc.length - 1, { ...base, minLeftSlope: 0.05, maxRightSlope: 0.2 });
  check(f3.every((x) => x.leftSlope >= 0.05 && x.rightSlope <= 0.2), `slope limits respected (${f3.length} swings)`);
  const f4 = swingSidesAt(rc, rc.length - 1, { ...base, minWickPct: 30, minPushPct: 0.3, reversalBars: 3 });
  check(f4.every((x) => x.wickPct >= 30 && x.pushPct !== null && x.pushPct >= 0.3), `wick / push limits respected (${f4.length} swings)`);
  const f5 = swingSidesAt(rc, rc.length - 1, { ...base, requireBreak: true, reversalBars: 3 });
  const breaksOk = f5.every((x) => {
    if (x.breakBar === null || x.breakBar <= x.bar || x.breakBar > x.bar + 3) return false;
    const rev = rc[x.bar], b = rc[x.breakBar];
    return x.kind === 'high' ? b.close < rev.low : b.close > rev.high;
  });
  check(f5.length > 0 && breaksOk, `require break: a close beyond the reversal candle within K bars (${f5.length} swings)`);
  // Angle is from the side's own candles: a side that moves one full candle per bar is 45°.
  const stair: Candle[] = Array.from({ length: 11 }, (_, i) => {
    const up = i <= 5, lvl = up ? i : 10 - i;
    const lo = 100 + lvl * 2, hi = lo + 2;
    return { timestamp: i * 60, open: up ? lo : hi, close: up ? hi : lo, high: hi, low: lo, volume: 1 };
  });
  const top = swingSidesAt(stair, 10, { minLeftPct: 0, minRightPct: 0, confirmPct: 0, kinds: 'high' }).find((x) => x.bar === 5);
  check(!!top && Math.abs(top.leftAngle - Math.atan(12 / 5 / 2) * 180 / Math.PI) < 1e-9, `staircase angle from own candles (${top?.leftAngle.toFixed(1)}°: low 100 → high 112 in 5 bars of 2-pt candles)`);

  const strict = { ...base, minLeftBars: 3, minRightBars: 3, maxApexAngle: 150, minWickPct: 10, minPushPct: 0.2, requireBreak: true, includeUnconfirmed: true };
  let ok = true;
  for (const end of [120, 377, 599]) {
    if (JSON.stringify(swingSidesAt(rc, end, strict)) !== JSON.stringify(swingSidesAt(rc.slice(0, end + 1), end, strict))) ok = false;
  }
  check(ok, 'look-ahead safe with all filters on');
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
