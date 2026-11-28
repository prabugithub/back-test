// Headless candle statistics (src/utils/candleStats) over cached candles in
// backend/data/backtesting.db, plus a synthetic fixture with known outcomes — cross-check for
// the Candle Statistics page.
//
// Usage:
//   npx tsx scripts/candleStats.ts                        # largest cached series
//   npx tsx scripts/candleStats.ts --security 13 --segment IDX_I --interval 5
//   npx tsx scripts/candleStats.ts --json src/assets/market-data/nifty5min_data.json
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { Candle } from '../src/types';
import { getStructureTimeline } from '../src/utils/marketStructure';
import { defaultAutoBacktestConfig } from '../src/utils/autoBacktestEngine';
import { DEFAULT_CLIMAX_EXIT, isClimaxBar } from '../src/strategies/exits/climax';
import {
  DIR_BEAR, DIR_BULL, DIR_DOJI, OUTCOMES, PATTERNS, RUN_NONE, R_TARGETS, computeCandleMetrics, computeOutcomes, deOverlap, dist,
  histogram, summarizeOutcomes, wilson,
} from '../src/utils/candleStats';

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

// ── Synthetic fixture: known outcomes ───────────────────────────────────────────────
{
  const t0 = 1_700_000_000; // same IST day for all bars below
  const bar = (i: number, o: number, h: number, l: number, c: number): Candle => ({ timestamp: t0 + i * 60, open: o, high: h, low: l, close: c, volume: 0 });
  const cs: Candle[] = [
    bar(0, 100, 110, 100, 109), // bull; next close 111 > 110 → breakout at +1
    bar(1, 109, 112, 108, 111),
    bar(2, 111, 111, 101, 102), // bear (H 111, L 101); next close 100 < 101 → breakout (follow-through down)
    bar(3, 102, 103, 99, 100),
    bar(4, 100, 110, 100, 109), // bull (L 100, mid 105); closes 104 then 99 → reversal at +2
    bar(5, 109, 109, 103, 104),
    bar(6, 104, 105, 98, 99),
  ];
  const m = computeCandleMetrics(cs, null, { lookback: 2, dojiBrr: 0.1 });
  const o = computeOutcomes(cs, m, { horizon: 2, sessionStop: false });
  const name = (i: number) => OUTCOMES[o.outcome[i]] ?? 'none';
  check(name(0) === 'breakout' && o.eventBar[0] === 1, `fixture bar0 breakout@1 (got ${name(0)}@${o.eventBar[0]})`);
  check(name(2) === 'breakout', `fixture bar2 bear breakout (got ${name(2)})`);
  check(name(4) === 'reversal' && o.eventBar[4] === 2, `fixture bar4 reversal@2 (got ${name(4)}@${o.eventBar[4]})`);
  check(name(5) === 'none' && name(6) === 'none', 'fixture: windows cut by data end are undecided');
  // bar0: entry 109, stop 100 → risk 9; bar1 high 112 = +0.33R, bar2 high 111 → no 0.5R, not stopped.
  check(o.rHits[0] === 0, `fixture bar0 no R target hit (bits ${o.rHits[0]})`);
  check(Math.abs(m.rangeX[2] - 10 / ((10 + 4) / 2)) < 1e-9, `fixture rangeX = range ÷ mean of prior 2 (${m.rangeX[2].toFixed(4)})`);
  check(m.runLen[2] === 2 && m.runDir[2] === DIR_BULL && Math.abs(m.runPct[2] - 11) < 1e-9, `fixture bar2 prior run = 2 bull, 11% (got ${m.runLen[2]}, ${m.runPct[2]})`);
  check(m.runLen[4] === 2 && m.runDir[4] === DIR_BEAR, `fixture bar4 prior run = 2 bear (got ${m.runLen[4]})`);
  check(m.runLen[0] === 0 && m.runDir[0] === RUN_NONE, 'fixture bar0 has no prior run');
  check(PATTERNS[m.pattern[2]] === 'bearEngulf', `fixture bar2 bear engulfing (got ${PATTERNS[m.pattern[2]]})`);
  check(Math.abs(o.maePct[0] - (100 * 8) / 109) < 1e-9 && Math.abs(o.mfePct[0] - (100 * 3) / 109) < 1e-9, `fixture bar0 MAE ${o.maePct[0].toFixed(3)}% MFE ${o.mfePct[0].toFixed(3)}%`);
  const [lo, hi] = wilson(50, 100);
  check(Math.abs(lo - 0.4038) < 1e-3 && Math.abs(hi - 0.5962) < 1e-3, `wilson(50,100) = [${lo.toFixed(4)}, ${hi.toFixed(4)}]`);
  check(deOverlap([0, 1, 2, 5, 6, 9], 2).join() === '0,5,9', 'deOverlap skips bars inside the previous window');
}

// ── Real data ───────────────────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(__dirname, '../../backend/data/backtesting.db');
const argv = process.argv.slice(2);
const get = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };

function loadCandles(): Candle[] {
  const json = get('--json');
  if (json) {
    // Same parsing as utils/localMarketData (which needs Vite's import.meta.glob).
    const IST = 19800;
    const raw = JSON.parse(readFileSync(path.resolve(json), 'utf8'));
    if (Array.isArray(raw)) {
      return raw.flatMap((r: Record<string, string>) => {
        const mt = typeof r?.date === 'string' ? r.date.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/) : null;
        if (!mt) return [];
        const ts = Date.UTC(+mt[1], +mt[2] - 1, +mt[3], +mt[4], +mt[5], +(mt[6] ?? 0)) / 1000 - IST;
        return [{ timestamp: ts, open: +r.open, high: +r.high, low: +r.low, close: +r.close, volume: +(r.volume ?? 0) }];
      });
    }
    return (raw.t as number[]).map((t, i) => ({ timestamp: t - IST, open: raw.o[i], high: raw.h[i], low: raw.l[i], close: raw.c[i], volume: raw.v[i] }));
  }
  const db = new Database(DB_PATH, { readonly: true });
  let security = get('--security'), segment = get('--segment'), interval = get('--interval');
  if (!security) {
    const r = db.prepare(`SELECT security_id, exchange_segment, interval, COUNT(*) cnt FROM candles
      GROUP BY 1,2,3 ORDER BY cnt DESC LIMIT 1`).get() as { security_id: string; exchange_segment: string; interval: string };
    security = r.security_id; segment = r.exchange_segment; interval = r.interval;
  }
  const rows = db.prepare(`SELECT timestamp, open, high, low, close, volume FROM candles
    WHERE security_id=? AND exchange_segment=? AND interval=? ORDER BY timestamp ASC`)
    .all(security, segment, interval) as Candle[];
  db.close();
  console.log(`\n${security}/${segment}/${interval}m`);
  return rows;
}
const candles = loadCandles();
console.log(`${candles.length} candles`);

const cfg = defaultAutoBacktestConfig;
const lookback = cfg.climaxExitLookback ?? DEFAULT_CLIMAX_EXIT.climaxExitLookback;
const mult = cfg.climaxExitMultiple ?? DEFAULT_CLIMAX_EXIT.climaxExitMultiple;
const H = cfg.climaxReversalWindow ?? DEFAULT_CLIMAX_EXIT.climaxReversalWindow;

let t = Date.now();
const states = getStructureTimeline(candles, cfg);
console.log(`structure timeline ${Date.now() - t} ms`);
t = Date.now();
const m = computeCandleMetrics(candles, states, { lookback, dojiBrr: 0.1 });
console.log(`metrics ${Date.now() - t} ms`);
t = Date.now();
const o = computeOutcomes(candles, m, { horizon: H, sessionStop: true });
console.log(`outcomes ${Date.now() - t} ms`);

const all = Array.from({ length: m.n }, (_, i) => i);
let bull = 0, bear = 0, doji = 0;
for (const i of all) { if (m.dir[i] === DIR_BULL) bull++; else if (m.dir[i] === DIR_BEAR) bear++; else if (m.dir[i] === DIR_DOJI) doji++; }
check(bull + bear + doji === m.n, `bull ${bull} + bear ${bear} + doji ${doji} = ${m.n}`);

const big = all.filter(i => m.rangeX[i] >= mult);
const climaxCount = all.filter(i => isClimaxBar(candles, i, lookback, mult) !== null).length;
check(big.length === climaxCount, `big candles (${big.length}) = isClimaxBar count (${climaxCount}) at ${lookback} bars × ${mult}`);

const h = histogram(m.rangePct, all, 0.05);
check(h.reduce((s, b) => s + b.idx.length, 0) === all.filter(i => Number.isFinite(m.rangePct[i])).length, 'histogram counts sum to n');

const pct = (k: number, n: number) => (n ? `${((100 * k) / n).toFixed(1)}%` : '—');
const d = dist(m.rangePct, all);
console.log(`\nrange %: median ${d.median.toFixed(3)} · IQR-mean ${d.iqrMean.toFixed(3)} · mean ${d.mean.toFixed(3)} · p25–p75 ${d.p25.toFixed(3)}–${d.p75.toFixed(3)} · p99 ${d.p99.toFixed(3)}`);

const report = (label: string, idx: number[]) => {
  const s = summarizeOutcomes(o, idx);
  const sum = OUTCOMES.reduce((a, k) => a + s.counts[k], 0);
  check(sum === s.n, `${label}: outcome counts sum to n (${sum})`);
  console.log(`  ${label.padEnd(22)} n=${s.n} ` + OUTCOMES.map(k => `${k} ${pct(s.counts[k], s.n)}`).join(' · ')
    + ` | ` + R_TARGETS.map((r, j) => `${r}R ${pct(s.rHit[j], s.rN)}`).join(' ') + ` stop ${pct(s.stopped, s.rN)}`);
};
console.log(`\nAfter-candle outcomes (H=${H}, session stop):`);
report('all bull', all.filter(i => m.dir[i] === DIR_BULL));
report('all bear', all.filter(i => m.dir[i] === DIR_BEAR));
report('big bull', big.filter(i => m.dir[i] === DIR_BULL));
report('big bear', big.filter(i => m.dir[i] === DIR_BEAR));
report('big (de-overlapped)', deOverlap(big, H));

console.log('\nPatterns:');
for (let p = 0; p < PATTERNS.length; p++) report(PATTERNS[p], all.filter(i => m.pattern[i] === p));
console.log('\nBear candle after k bull candles:');
for (let k = 1; k <= 6; k++) report(`after ${k} bull`, all.filter(i => m.dir[i] === DIR_BEAR && m.runDir[i] === DIR_BULL && m.runLen[i] === k));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
