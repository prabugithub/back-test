// Smoke test for the standalone pivot-confirmed leg engine (src/utils/pivotLegs).
//   npx tsx scripts/pivotLegSmoke.ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { calculatePivotPoints, DEFAULT_MIN_PIVOT_GAP_BARS } from '../src/utils/indicators';
import { runPivotBrooks, getPivotBrooksRunUpTo, buildPivotLegSequence } from '../src/utils/pivotLegs';
import type { Candle } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(__dirname, '../../backend/data/backtesting.db');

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

let failures = 0;
const fail = (msg: string) => { failures++; if (failures <= 30) console.error('  ✗ ' + msg); };

const GAP = DEFAULT_MIN_PIVOT_GAP_BARS;
const all = loadCandles('1333');
const candles = all.slice(0, Math.min(all.length, 6000));
console.log(`candles: ${candles.length}`);
if (candles.length < 100) { console.error('not enough candles'); process.exit(1); }

const full = runPivotBrooks(candles, GAP);
const pivots = calculatePivotPoints(candles, GAP);
const pivotBars = new Map<number, Set<string>>();
for (const p of pivots) {
  if (!pivotBars.has(p.barIndex)) pivotBars.set(p.barIndex, new Set());
  pivotBars.get(p.barIndex)!.add(p.type);
}

// 1. Labels sit only on pivot confirmation bars of the matching type; counts step by 1.
let hPrev = 0, lPrev = 0, labels = 0;
full.signalsByBar.forEach((s, i) => {
  if (!s) return;
  labels++;
  const types = pivotBars.get(i);
  const need = s[0] === 'H' ? 'bullish' : 'bearish';
  if (!types?.has(need)) fail(`label ${s} at bar ${i} is not on a ${need} pivot`);
  const n = Number(s.slice(1));
  if (s[0] === 'H') { if (n !== 1 && n !== hPrev + 1) fail(`H count jump ${hPrev}→${n} at ${i}`); hPrev = n; }
  else { if (n !== 1 && n !== lPrev + 1) fail(`L count jump ${lPrev}→${n} at ${i}`); lPrev = n; }
});
console.log(`pivots: ${pivots.length}, labels: ${labels}, legs: ${full.legHistory.length}`);

// 2. Legs: valid range, monotone completedAt, true extremes.
let prevAt = -1;
let spikeLegs = 0;
for (const l of full.legHistory) {
  if (l.completedAt < prevAt) fail(`completedAt not monotone at leg ${l.startIndex}`);
  prevAt = l.completedAt;
  if (!(l.startIndex <= l.endIndex && l.endIndex <= l.completedAt)) fail(`bad leg range ${l.startIndex}..${l.endIndex}@${l.completedAt}`);
  let maxH = -Infinity, minL = Infinity;
  for (let x = l.startIndex; x <= l.endIndex; x++) { maxH = Math.max(maxH, candles[x].high); minL = Math.min(minL, candles[x].low); }
  if (l.direction === 'bull') {
    if (candles[l.endIndex].high !== maxH) fail(`bull leg ${l.startIndex}..${l.endIndex} does not end at its max high`);
    // A spike below the start AFTER breakout with no bearish pivot confirmed keeps the leg
    // alive (pivot-driven by design) — counted, not failed.
    if (candles[l.startIndex].low !== minL) spikeLegs++;
  } else {
    if (candles[l.endIndex].low !== minL) fail(`bear leg ${l.startIndex}..${l.endIndex} does not end at its min low`);
    if (candles[l.startIndex].high !== maxH) spikeLegs++;
  }
}

console.log(`legs with a post-breakout spike beyond their start (no pivot): ${spikeLegs}`);

// 3. Causality: cached UpTo == fresh run over the prefix.
const step = Math.max(1, Math.floor(candles.length / 40));
for (let i = 30; i < candles.length; i += step) {
  const prefix = runPivotBrooks(candles.slice(0, i + 1), GAP);
  const upTo = getPivotBrooksRunUpTo(candles, i, GAP);
  if (JSON.stringify(prefix.legHistory) !== JSON.stringify(upTo.legHistory)) fail(`legHistory differs at prefix ${i}`);
  for (let k = 0; k <= i; k++) {
    if (prefix.signalsByBar[k] !== upTo.signalsByBar[k]) { fail(`signal differs at bar ${k} for prefix ${i}`); break; }
  }
}

// 4. Sequences: contiguous, newest-first, end at the index, hlSeq consistent.
for (let i = 200; i < candles.length; i += step) {
  const seq = buildPivotLegSequence(candles, i, 10, 'full', GAP);
  if (seq.length === 0) continue;
  if (seq[0].endIndex !== i) fail(`seq@${i}: newest ends at ${seq[0].endIndex}`);
  for (let k = 1; k < seq.length; k++) {
    if (seq[k].endIndex + 1 !== seq[k - 1].startIndex) fail(`seq@${i}: gap/overlap at ${k}`);
  }
  for (const s of seq) {
    if (s.endIndex > i) fail(`seq@${i}: segment past index`);
    if (s.hl && s.hl.filter(Boolean).join('-') !== s.hlSeq) fail(`seq@${i}: hlSeq mismatch`);
  }
}

// Example for eyeballing against the chart's pivot markers.
const ex = buildPivotLegSequence(candles, candles.length - 1, 6, 'avg', GAP);
console.log(`\nExample @ bar ${candles.length - 1} (newest first):`);
for (const s of ex) {
  console.log(`  ${s.kind.padEnd(8)} ${s.direction}  bars ${s.startIndex}–${s.endIndex} (${s.barCount})  move ${s.movePct.toFixed(2)}%  H/L ${s.hlSeq || '—'}`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
