// Smoke test for the swing-break pivot rule in calculatePivotPoints (pivotSwingBreakBars).
//   npx tsx scripts/swingBreakPivotSmoke.ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import {
  calculatePivotPoints, getPivotPointsUpTo, pivotOptionsFrom, DEFAULT_MIN_PIVOT_GAP_BARS,
  type PivotOptions, type PivotPoint,
} from '../src/utils/indicators';
import type { Candle } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(__dirname, '../../backend/data/backtesting.db');

let failures = 0;
const check = (ok: boolean, msg: string) => {
  if (ok) console.log('  ✓ ' + msg);
  else { failures++; console.error('  ✗ ' + msg); }
};

const bar = (i: number, open: number, high: number, low: number, close: number): Candle =>
  ({ timestamp: 1_700_000_000 + i * 300, open, high, low, close, volume: 0 } as Candle);

const ON: PivotOptions = pivotOptionsFrom({ minPivotGapBars: DEFAULT_MIN_PIVOT_GAP_BARS, pivotSwingBreakBars: 8 });
const OFF: PivotOptions = pivotOptionsFrom({ minPivotGapBars: DEFAULT_MIN_PIVOT_GAP_BARS, pivotSwingBreakBars: 0 });
const at = (ps: PivotPoint[], i: number, type: PivotPoint['type']) => ps.find(p => p.barIndex === i && p.type === type);

// 10 rising bull bars, then bar 10.
function risingThen(last: Candle, spikeAt = -1): Candle[] {
  const c: Candle[] = [];
  for (let i = 0; i < 10; i++) {
    const o = 100 + i, cl = o + 0.8;
    c.push(bar(i, o, i === spikeAt ? 200 : cl + 0.2, o - 0.2, cl));
  }
  c.push(last);
  return c;
}
// 10 falling bear bars, then bar 10 (mirror).
function fallingThen(last: Candle): Candle[] {
  const c: Candle[] = [];
  for (let i = 0; i < 10; i++) {
    const o = 200 - i, cl = o - 0.8;
    c.push(bar(i, o, o + 0.2, cl - 0.2, cl));
  }
  c.push(last);
  return c;
}

console.log('synthetic:');
// Bar 8 low 107.8, bar 9 low 108.8 → close 107.5 breaks both.
const bearBreak = bar(10, 110.5, 110.9, 107, 107.5);
{
  const c = risingThen(bearBreak);
  const p = at(calculatePivotPoints(c, ON), 10, 'bearish');
  check(!!p, 'bull,bull,bear close-break at 8-bar high → bearish pivot');
  check(p?.price === 110.9, 'pivot price = confirming bar high');
  check(!at(calculatePivotPoints(c, OFF), 10, 'bearish'), 'same pattern with rule off → no pivot (legacy)');
}
check(!at(calculatePivotPoints(risingThen(bearBreak, 3), ON), 10, 'bearish'),
  'higher high inside the 8-bar window (mid-leg) → no pivot');
check(!at(calculatePivotPoints(risingThen(bar(10, 110.5, 110.9, 107, 108.5)), ON), 10, 'bearish'),
  'wick-only break (close above both lows) → no pivot');
check(!at(calculatePivotPoints(risingThen(bar(10, 110.5, 110.9, 107, 110.5)), ON), 10, 'bearish'),
  'doji third bar → no pivot');
{
  // Bar 8 high 192.2, bar 9 high 191.2 → close 192.5 clears both.
  const c = fallingThen(bar(10, 189.5, 193, 189.1, 192.5));
  const p = at(calculatePivotPoints(c, ON), 10, 'bullish');
  check(!!p, 'bear,bear,bull close-break at 8-bar low → bullish pivot (mirror)');
  check(p?.price === 189.1, 'pivot price = confirming bar low');
  check(!at(calculatePivotPoints(c, OFF), 10, 'bullish'), 'mirror with rule off → no pivot');
}

// ── real candles ──
function loadCandles(securityId: string): Candle[] {
  const db = new Database(DB_PATH, { readonly: true });
  const rows = db
    .prepare(
      `SELECT timestamp, open, high, low, close, volume FROM candles
       WHERE security_id = ? AND exchange_segment = 'NSE_EQ' AND interval = '5'
       ORDER BY timestamp ASC`
    )
    .all(securityId) as Candle[];
  db.close();
  return rows;
}

const all = loadCandles('1333');
const candles = all.slice(0, Math.min(all.length, 6000));
console.log(`real candles: ${candles.length}`);
if (candles.length >= 100) {
  const legacy = calculatePivotPoints(candles, DEFAULT_MIN_PIVOT_GAP_BARS);
  check(JSON.stringify(calculatePivotPoints(candles, OFF)) === JSON.stringify(legacy),
    'swingBreakBars = 0 is byte-identical to the legacy number form');

  const on = calculatePivotPoints(candles, ON);
  const legacyKeys = new Set(legacy.map(p => `${p.barIndex}:${p.type}`));
  const added = on.filter(p => !legacyKeys.has(`${p.barIndex}:${p.type}`));
  const onKeys = new Set(on.map(p => `${p.barIndex}:${p.type}`));
  const dropped = legacy.filter(p => !onKeys.has(`${p.barIndex}:${p.type}`));
  console.log(`  pivots legacy ${legacy.length} → N=8 ${on.length} (+${added.length} new, −${dropped.length} displaced by the min-gap rule)`);

  let prefixBad = 0;
  for (let i = 0; i < candles.length; i += 7) {
    const a = JSON.stringify(calculatePivotPoints(candles.slice(0, i + 1), ON));
    const b = JSON.stringify(getPivotPointsUpTo(candles, i, ON));
    if (a !== b) prefixBad++;
  }
  check(prefixBad === 0, `prefix invariant (slice vs getPivotPointsUpTo) with N=8 — ${prefixBad} mismatches`);
  check(getPivotPointsUpTo(candles, candles.length - 1, OFF).length === legacy.length,
    'cache keeps OFF and ON lists separate');
} else {
  console.log('  (skipped — no candle DB)');
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
