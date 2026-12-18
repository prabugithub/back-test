// Smoke test for the pivot quality rules (pivotQuality.ts R1, R3) in calculatePivotPoints.
//   npx tsx scripts/pivotQualitySmoke.ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import {
  calculatePivotPoints, getPivotPointsUpTo, pivotOptionsFrom, DEFAULT_MIN_PIVOT_GAP_BARS,
  type PivotConfigRaw, type PivotPoint,
} from '../src/utils/indicators';
import type { Candle } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(__dirname, '../../backend/data/backtesting.db');

let failures = 0;
const check = (ok: boolean, msg: string) => {
  if (ok) console.log('  ✓ ' + msg);
  else { failures++; console.error('  ✗ ' + msg); }
};

type B = [number, number, number, number]; // open, high, low, close
const mk = (bars: B[]): Candle[] =>
  bars.map(([o, h, l, c], i) => ({ timestamp: 1_700_000_000 + i * 900, open: o, high: h, low: l, close: c, volume: 0 } as Candle));
// Price mirror: bull ↔ bear, highs ↔ lows.
const M = 200;
const mirror = (bars: B[]): B[] => bars.map(([o, h, l, c]) => [M - o, M - l, M - h, M - c]);

const opts = (raw: PivotConfigRaw) => pivotOptionsFrom({ minPivotGapBars: DEFAULT_MIN_PIVOT_GAP_BARS, ...raw });
const OFF = opts({});
const LOC = opts({ pivotMinCloseLocPct: 50 });
const RNG = opts({ pivotMinRangePct: 50 });
const R3 = opts({ pivotRejectionBreak: true, pivotMinCloseLocPct: 50 });
const at = (ps: PivotPoint[], i: number, type: PivotPoint['type']) => ps.find(p => p.barIndex === i && p.type === type);

// Img 1 — big red, green pin bar, two red dojis → legacy LH on bar 7.
const IMG1: B[] = [
  [100, 101, 99, 100.5], [100.5, 101.5, 100, 101], [101, 101.5, 100, 100.2], [100.2, 100.5, 99.5, 100.4],
  [100.4, 100.6, 95, 95.5],    // 4 big red
  [95.5, 97.5, 95.2, 96.0],    // 5 green pin (body 22%, close low in range)
  [96.0, 97.8, 95.8, 95.95],   // 6 red doji
  [95.95, 97.6, 95.7, 95.9],   // 7 red doji
];
// Img 2 right — falling, small inside green, big red, small red → legacy LH on bar 6.
const IMG2R: B[] = [
  [110, 110.5, 108, 108.5], [108.5, 109, 106, 106.5], [106.5, 107, 104, 104.5], [104.5, 104.8, 102, 102.5],
  [102.5, 103.5, 102.2, 102.8], // 4 small green (body 23%)
  [102.8, 104.6, 99, 99.3],     // 5 big red, wick stays below bar 3's high
  [99.3, 99.6, 98.5, 98.8],     // 6 small red
];
// Img 2 left — LL, rally, rounded top (lower highs), big red breakdown → missed LH on bar 10.
const IMG2L: B[] = [
  [110, 110.2, 108, 108.2], [108.2, 108.4, 106, 106.2], [106.2, 106.4, 104, 104.2], [104.2, 104.4, 102, 102.2],
  [102.2, 103.5, 102, 103.3], [103.3, 104.5, 103.1, 104.3], // 5 bullish pivot
  [104.3, 105.6, 104.1, 105.4],  // 6
  [105.4, 105.7, 104.6, 104.8],  // 7 top 105.7
  [104.8, 105.5, 104.5, 105.2],  // 8 lower high
  [105.2, 105.4, 104.4, 104.6],  // 9
  [104.6, 104.7, 102.8, 103.0],  // 10 strong red closing below 7..9 lows
];

for (const [name, mir] of [['bearish', false], ['bullish mirror', true]] as const) {
  const t: PivotPoint['type'] = mir ? 'bullish' : 'bearish';
  const get = (bars: B[]) => mk(mir ? mirror(bars) : bars);
  console.log(`\nsynthetic (${name}):`);

  const c1 = get(IMG1);
  check(!!at(calculatePivotPoints(c1, OFF), 7, t), 'Img1 legacy fires on the doji');
  check(!at(calculatePivotPoints(c1, LOC), 7, t), 'Img1 Close Loc 50% → no pivot (green pin bar is neutral)');

  const c2 = get(IMG2R);
  check(!!at(calculatePivotPoints(c2, OFF), 6, t), 'Img2-right legacy fires after the inside bar');
  check(!at(calculatePivotPoints(c2, LOC), 6, t), 'Img2-right Close Loc 50% → no pivot');
  check(!at(calculatePivotPoints(c2, RNG), 6, t), 'Img2-right Min Range 50% → no pivot (tiny inside bar)');

  const c3 = get(IMG2L);
  check(!at(calculatePivotPoints(c3, OFF), 10, t), 'Img2-left legacy misses the rejection');
  const p = at(calculatePivotPoints(c3, R3), 10, t);
  check(!!p, 'Img2-left R3 → pivot on the breakdown bar');
  check(p?.price === (mir ? M - 105.7 : 105.7), `R3 price = rejected extreme (${p?.price})`);
}

// ── real candles ──
function load(securityId: string, seg: string): Candle[] {
  const db = new Database(DB_PATH, { readonly: true });
  const rows = db.prepare(
    `SELECT timestamp, open, high, low, close, volume FROM candles
     WHERE security_id = ? AND exchange_segment = ? AND interval = '5' ORDER BY timestamp ASC`,
  ).all(securityId, seg) as Candle[];
  db.close();
  return rows;
}
// 5m → 15m (NSE sessions start 09:15 IST, which is on the 15-minute UTC grid).
function to15(c5: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const x of c5) {
    const b = Math.floor(x.timestamp / 900) * 900;
    const l = out[out.length - 1];
    if (l && l.timestamp === b) { l.high = Math.max(l.high, x.high); l.low = Math.min(l.low, x.low); l.close = x.close; l.volume += x.volume; }
    else out.push({ ...x, timestamp: b });
  }
  return out;
}
const ist = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 16).replace('T', ' ');

const nifty = to15(load('13', 'IDX_I'));
console.log(`\nreal NIFTY 15m: ${nifty.length} bars`);
if (nifty.length >= 100) {
  const legacy = calculatePivotPoints(nifty, DEFAULT_MIN_PIVOT_GAP_BARS);
  check(JSON.stringify(calculatePivotPoints(nifty, OFF)) === JSON.stringify(legacy), 'all rules off = byte-identical to legacy');

  const ALL = opts({ pivotMinCloseLocPct: 50, pivotMinRangePct: 40, pivotRejectionBreak: true });
  let bad = 0;
  for (let i = 0; i < nifty.length; i += 3) {
    if (JSON.stringify(calculatePivotPoints(nifty.slice(0, i + 1), ALL)) !== JSON.stringify(getPivotPointsUpTo(nifty, i, ALL))) bad++;
  }
  check(bad === 0, `prefix invariant with all rules on — ${bad} mismatches`);

  const key = (p: PivotPoint) => `${p.barIndex}:${p.type}`;
  for (const [label, o] of [['loc 30', opts({ pivotMinCloseLocPct: 30 })], ['loc 50', LOC],
    ['rng 30', opts({ pivotMinRangePct: 30 })], ['rng 50', RNG],
    ['R3 only', opts({ pivotRejectionBreak: true })], ['all', ALL]] as const) {
    const ps = calculatePivotPoints(nifty, o);
    const lk = new Set(legacy.map(key)), nk = new Set(ps.map(key));
    const removed = legacy.filter(p => !nk.has(key(p))), added = ps.filter(p => !lk.has(key(p)));
    console.log(`  ${label.padEnd(8)} pivots ${legacy.length} → ${ps.length}  (−${removed.length} removed, +${added.length} added)`);
    if (label === 'all') {
      const fmt = (p: PivotPoint) => `${ist(p.time)} ${p.type === 'bearish' ? 'H' : 'L'} ${p.price}`;
      console.log('    removed (first 15): ' + removed.slice(0, 15).map(fmt).join(' | '));
      console.log('    added   (first 15): ' + added.slice(0, 15).map(fmt).join(' | '));
    }
  }
} else {
  console.log('  (skipped — no NIFTY candles in the DB)');
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
