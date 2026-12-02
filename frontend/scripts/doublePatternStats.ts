// Double tops / bottoms (src/utils/candleStats/doublePatterns.ts) over a local market-data file:
// invariant checks + a per-year summary — cross-check for the Candle Statistics page section.
//
// Usage:
//   npx tsx scripts/doublePatternStats.ts src/assets/market-data/NIFTY_50_15minute.json
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Candle } from '../src/types';
import { defaultAutoBacktestConfig } from '../src/utils/autoBacktestEngine';
import { findDoublePatterns, summarizeDoubles, type DoublePattern } from '../src/utils/candleStats/doublePatterns';

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

const file = process.argv[2] ?? 'src/assets/market-data/NIFTY_50_15minute.json';
const IST = 19800;
const raw = JSON.parse(readFileSync(path.resolve(file), 'utf8')) as Record<string, string>[];
const candles: Candle[] = raw.flatMap(r => {
  const mt = typeof r?.date === 'string' ? r.date.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/) : null;
  if (!mt) return [];
  return [{ timestamp: Date.UTC(+mt[1], +mt[2] - 1, +mt[3], +mt[4], +mt[5]) / 1000 - IST, open: +r.open, high: +r.high, low: +r.low, close: +r.close, volume: 0 }];
});
console.log(`${path.basename(file)}: ${candles.length} candles`);

let t = Date.now();
const { patterns, settings } = findDoublePatterns(candles, defaultAutoBacktestConfig as never);
console.log(`${patterns.length} patterns in ${Date.now() - t} ms — settings ${JSON.stringify(settings)}`);

// ── Invariants ──
const X = (p: DoublePattern, k: number) => (p.kind === 'top' ? candles[k].high : -candles[k].low);
const Y = (p: DoublePattern, k: number) => (p.kind === 'top' ? candles[k].low : -candles[k].high);
const C = (p: DoublePattern, k: number) => (p.kind === 'top' ? candles[k].close : -candles[k].close);
const m = (p: DoublePattern, v: number) => (p.kind === 'top' ? v : -v);
let bad = { gap: 0, tol: 0, tops: 0, between: 0, neck: 0, conf: 0, pre: 0, broken: 0, res: 0, order: 0 };
for (const p of patterns) {
  const gap = p.top2 - p.top1;
  if (gap < settings.minGap || gap > settings.maxGap) bad.gap++;
  if (!(p.tolUsed <= settings.tolFrac + 1e-9)) bad.tol++;
  if (Math.abs(X(p, p.top1) - m(p, p.price1)) > 1e-9 || Math.abs(X(p, p.top2) - m(p, p.price2)) > 1e-9) bad.tops++;
  const hi = Math.max(m(p, p.price1), m(p, p.price2));
  for (let k = p.top1 + 1; k < p.top2; k++) if (X(p, k) > hi) { bad.between++; break; }
  if (Math.abs(Y(p, p.neckBar) - m(p, p.neck)) > 1e-9) bad.neck++;
  // Nothing before the stage bar may break top 2 or close past the neck.
  const last = p.stageBar >= 0 ? p.stageBar : Math.min(candles.length - 1, p.top2 + settings.maxGap);
  for (let k = p.top2 + 1; k < last; k++) if (X(p, k) > m(p, p.price2) || C(p, k) < m(p, p.neck)) { bad.pre++; break; }
  if (p.stage === 'confirmed' && !(C(p, p.stageBar) < m(p, p.neck))) bad.conf++;
  if (p.stage === 'broken' && !(X(p, p.stageBar) > m(p, p.price2))) bad.broken++;
  if (p.strongBar >= 0 && p.stageBar >= 0 && p.strongBar > p.stageBar) bad.order++;
  if (p.result === 'target' && !(Y(p, p.resultBar) <= m(p, p.target))) bad.res++;
  if (p.result === 'failed' && !(X(p, p.resultBar) >= m(p, p.stop))) bad.res++;
  if ((p.stage === 'confirmed') !== (p.result !== null)) bad.res++;
}
check(bad.gap === 0, `top gap within Double Top Gap..Max Gap (${bad.gap} bad)`);
check(bad.tol === 0, `|top1 − top2| ≤ Tol × height (${bad.tol} bad)`);
check(bad.tops === 0, `tops sit on the bars' true extremes (${bad.tops} bad)`);
check(bad.between === 0, `no bar between the tops goes beyond the higher top (${bad.between} bad)`);
check(bad.neck === 0, `neck price = neck bar's extreme (${bad.neck} bad)`);
check(bad.pre === 0, `no break of top 2 / neck close before the stage bar (${bad.pre} bad)`);
check(bad.conf === 0 && bad.broken === 0, `stage bar matches its stage (${bad.conf} + ${bad.broken} bad)`);
check(bad.order === 0, `strong reversal never after the stage bar (${bad.order} bad)`);
check(bad.res === 0, `result bar matches target / stop, and only confirmed patterns have a result (${bad.res} bad)`);
check(patterns.some(p => p.kind === 'top') && patterns.some(p => p.kind === 'bottom'), 'both kinds found');

// Replay cut: patterns found with endIndex = E must not read past E.
const E = Math.floor(candles.length / 2);
const cut = findDoublePatterns(candles, defaultAutoBacktestConfig as never, E).patterns;
check(cut.every(p => p.top2 <= E && p.stageBar <= E && p.resultBar <= E), `endIndex ${E}: nothing read past it (${cut.length} patterns)`);

// ── Summary ──
const pc = (k: number, n: number) => (n ? `${((100 * k) / n).toFixed(0)}%` : '—');
const row = (label: string, ps: DoublePattern[]) => {
  const s = summarizeDoubles(ps);
  const dec = s.target + s.failed + s.open;
  console.log([label.padEnd(10), String(s.n).padStart(5), `conf ${pc(s.confirmed, s.n)}`.padEnd(9), `broken ${pc(s.broken, s.n)}`.padEnd(11),
    `strong ${pc(s.strong, s.n)}`.padEnd(11), `→ target ${pc(s.target, dec)}`.padEnd(13), `failed ${pc(s.failed, dec)}`.padEnd(11),
    `open ${pc(s.open, dec)}`.padEnd(9), `height ${s.heightPct.toFixed(2)}%`, `gap ${s.gap}`, `conf in ${s.barsToConfirm}`, `MFE ${s.mfeR.toFixed(2)}R`].join('  '));
};
console.log('');
for (const kind of ['top', 'bottom'] as const) row(kind, patterns.filter(p => p.kind === kind));
const yearOf = (i: number) => new Date((candles[i].timestamp + IST) * 1000).getUTCFullYear();
for (const y of [...new Set(patterns.map(p => yearOf(p.top2)))].sort()) row(String(y), patterns.filter(p => yearOf(p.top2) === y));

console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
