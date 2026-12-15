// Acceptance checks for the Sharp Double Retest exit (src/strategies/exits/doubleSharpRetest.ts).
//
//   npx tsx scripts/doubleSharpRetestSmoke.ts [src/assets/market-data/NIFTY_50_15minute.json]
//
// Part 1 — synthetic candles with hand-made swing points: the detector rules and the hook guards.
// Part 2 — a real data file: invariants on every touch, lookahead (truncated data gives the same
// answer) and a count per year. Settings = the user's Double Sharp Base card (2026-12-11).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Candle } from '../src/types';
import { defaultAutoBacktestConfig } from '../src/utils/autoBacktestEngine';
import { getSwingPointsAt, type SwingPoint } from '../src/utils/marketStructure';
import type { ExitHookContext } from '../src/utils/exitHook';
import { bandScale, barMinutes } from '../src/strategies/doubleSharpBase';
import {
  doubleSharpRetestExit, findSharpRetest, sharpRetestSettings,
} from '../src/strategies/exits/doubleSharpRetest';
import { EXIT_HOOKS } from '../src/strategies/exits';

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

const USER = {
  sharpBaseAvgBars: 100, sharpBaseBandMult: 2, sharpBaseLeftBars: 20, sharpBaseRightBars: 20,
  sharpBaseMaxLeft: 5, sharpBaseMaxRight: 5, sharpBaseMaxMidPct: 100, sharpBaseMinHeightBand: 2,
  sharpBaseMaxGap: 500, sharpBaseTolFrac: 0.2, sharpBaseReversalFrac: 1, sharpBaseMinGap: 2,
};

// ─── Part 1: synthetic ───────────────────────────────────────────────────────
console.log('\n— synthetic —');
check(!!EXIT_HOOKS['double-sharp-retest'], 'registered as double-sharp-retest');

// Price path: flat chop at 10000 (baseline), a sharp V low at B1, a rally to the neck, a drift
// back down that touches B1 at TOUCH. Bars are 5 minutes apart (band scale 1).
const B1 = 130, NECK = 145, TOUCH = 175;
function bottomPath(i: number): number {
  if (i < B1 - 10) return 10000 + 3 * Math.sin(i);           // chop, ~10-pt bars
  if (i <= B1) return 10000 - 30 * (i - (B1 - 10));            // steep drop into B1 (9700)
  if (i <= NECK) return 9700 + 25 * (i - B1);                  // steep rally to the neck (10075)
  return 10075 - (375 / (TOUCH - NECK)) * (i - NECK);          // drift back to 9700 at TOUCH
}
function makeCandles(n: number, pathFn: (i: number) => number, mirror = false): Candle[] {
  const base = Date.UTC(2026, 0, 5, 3, 45) / 1000;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const p = pathFn(i), q = i > 0 ? pathFn(i - 1) : p;
    let o = q, c = p, h = Math.max(o, c) + 3, l = Math.min(o, c) - 3;
    if (mirror) { [o, c, h, l] = [20000 - o, 20000 - c, 20000 - l, 20000 - h]; }
    out.push({ timestamp: base + i * 300, open: o, high: h, low: l, close: c, volume: 0 });
  }
  return out;
}
const pt = (type: 'high' | 'low', barIndex: number, c: Candle[]): SwingPoint =>
  ({ type, barIndex, price: type === 'high' ? c[barIndex].high : c[barIndex].low, time: c[barIndex].timestamp });

const s = sharpRetestSettings({ ...USER, sharpBaseMinGap: 20 });
const bot = makeCandles(TOUCH + 5, bottomPath);
const botPts = [pt('low', B1, bot), pt('high', NECK, bot)];
const sc = bandScale(barMinutes(bot));
// Every bar after the neck: exactly one (the first in the Tol × height band) may fire.
const fired = (c: Candle[], pts: SwingPoint[], top: boolean, ss = s) => {
  const out: number[] = [];
  for (let k = NECK + 1; k < c.length; k++) if (findSharpRetest(c, pts, k, top, ss, sc)) out.push(k);
  return out;
};
const botFired = fired(bot, botPts, false);
const FIRST = botFired[0] ?? -1;
const band = 0.2 * (bot[NECK].high - bot[B1].low);
check(botFired.length === 1 && FIRST <= TOUCH, `double bottom: exactly one exit, at the first touch (bar ${FIRST}, B1 ${B1}) — fired on [${botFired.join(', ')}]`);
check(FIRST > 0 && bot[FIRST].low <= bot[B1].low + band && bot[FIRST - 1].low > bot[B1].low + band,
  'that bar is the first to enter B1 + Tol × height; the bar before is outside');
check(fired(bot, botPts, true).length === 0, 'a long is never exited at a double bottom');
check(findSharpRetest(bot, botPts, FIRST, false, { ...s, minGap: FIRST - B1 + 1 }, sc) === null, 'gap < Stats Min Gap: no exit');
check(findSharpRetest(bot, botPts, FIRST, false, { ...s, maxGap: FIRST - B1 - 1 }, sc) === null, 'gap > Stats Max Gap: no exit');
// Strong-reversal rule on B1 (either rule passes = strong; both 0 = off).
const rev = findSharpRetest(bot, botPts, FIRST, false, s, sc)?.rev;
console.log(`     (fixture B1 reversal: body ${rev?.body1.toFixed(2)}× · 2-bar ${rev?.move2.toFixed(2)}× avg)`);
check(!!rev && rev.strong, 'fixture B1 reverses strongly at the defaults (2× body / 4× 2-bar)');
check(findSharpRetest(bot, botPts, FIRST, false, { ...s, revBodyMult: 99, rev2BarMult: 99 }, sc) === null, 'weak reversal (both rules fail): no exit');
check(!!rev && (findSharpRetest(bot, botPts, FIRST, false, { ...s, revBodyMult: 99, rev2BarMult: rev.move2 - 0.01 }, sc) !== null), 'body rule fails, 2-bar rule passes: exits (either is enough)');
check(!!rev && (findSharpRetest(bot, botPts, FIRST, false, { ...s, revBodyMult: rev.body1 - 0.01, rev2BarMult: 99 }, sc) !== null), 'body rule passes, 2-bar rule fails: exits');
check(findSharpRetest(bot, botPts, FIRST, false, { ...s, revBodyMult: 0, rev2BarMult: 0 }, sc) !== null, 'both multipliers 0: check off');
check(!!rev && (findSharpRetest(bot, botPts, FIRST, false, { ...s, revBodyMult: 0, rev2BarMult: rev.move2 + 0.01 }, sc) === null), 'body rule off (0), 2-bar rule fails: no exit');
// The bar right after B1 sits near it (B1's own V) — must not count as the retest.
check(bot[B1 + 1].low <= bot[B1].low + band, '(fixture) the bar after B1 is inside the band');

// Not sharp: a flat base — many closes at B1's level on both sides.
const flat = makeCandles(TOUCH + 5, i => (i >= B1 - 8 && i <= B1 + 8 ? 9700 + (i === B1 ? -2 : 0) : bottomPath(i)));
check(fired(flat, [pt('low', B1, flat), pt('high', NECK, flat)], false).length === 0,
  'not-sharp B1 (flat base): no exit');

// Mirrored: the same shape upside down is a double top against a long.
const topC = makeCandles(TOUCH + 5, bottomPath, true);
const topFired = fired(topC, [pt('high', B1, topC), pt('low', NECK, topC)], true);
check(topFired.length === 1 && topFired[0] === FIRST, `double top: a long is exited at the first touch of T1 (bar ${topFired[0]})`);

// Hook guards, with a minimal context (only the fields the hook reads). Risk 10 pts (entry
// 9800, stop 9810 for the short); `state` shared so the initial risk carries across calls.
const CFG = { ...defaultAutoBacktestConfig, ...USER, sharpBaseMinGap: 20 };
const ctxFor = (side: 'long' | 'short', openPoints: number, barsInTrade: number,
  o: { state?: Record<string, unknown>; stopLoss?: number | null; slTrailed?: boolean; cfg?: Record<string, unknown>; id?: string } = {}) => ({
  position: {
    id: o.id, side, openPoints, barsInTrade, entryBarIndex: FIRST - barsInTrade, entryPrice: 9800,
    stopLoss: o.stopLoss === undefined ? 9810 : o.stopLoss, slTrailed: o.slTrailed ?? false,
  },
  fullCandles: bot, absoluteIndex: FIRST, config: o.cfg ?? CFG, state: o.state ?? {},
}) as unknown as ExitHookContext;
const exits = (r: unknown) => typeof r === 'object' && r !== null && 'reason' in r;
const hookPts = getSwingPointsAt(bot, FIRST, 0, defaultAutoBacktestConfig, 1);
const pivotSeesB1 = hookPts.some(p => p.type === 'low' && p.barIndex === B1);
console.log(`     (engine pivots ${pivotSeesB1 ? 'see' : 'do NOT see'} the synthetic B1 — hook checks below need it)`);
if (pivotSeesB1) {
  const r = doubleSharpRetestExit(ctxFor('short', 75, 30));
  check(exits(r), `7.5R short exits: ${typeof r === 'object' && r ? (r as { reason?: string }).reason : r}`);
  check(!exits(doubleSharpRetestExit(ctxFor('short', 65, 30))), '6.5R short (< Exit Min Profit R 7): held');
  check(exits(doubleSharpRetestExit(ctxFor('short', 65, 30, { cfg: { ...CFG, sharpRetestMinProfitR: 0 } }))), 'Exit Min Profit R 0: any profit exits');
  // Initial risk is remembered: seen untrailed at entry (10 pts), later trailed to 2 pts away.
  const st: Record<string, unknown> = {};
  doubleSharpRetestExit(ctxFor('short', 0, 0, { state: st, id: 't1' }));
  check(!exits(doubleSharpRetestExit(ctxFor('short', 50, 30, { state: st, id: 't1', stopLoss: 9752, slTrailed: true }))),
    'trailed stop: R uses the initial 10-pt risk (5R → held), not the trailed 2 pts');
  check(exits(doubleSharpRetestExit(ctxFor('short', 72, 30, { state: st, id: 't1', stopLoss: 9752, slTrailed: true }))), 'trailed stop: 7.2R of initial risk → exits');
  check(!exits(doubleSharpRetestExit(ctxFor('short', 500, 30, { id: 't2', stopLoss: 9752, slTrailed: true }))), 'initial risk unknown (first seen already trailed): held');
  check(!exits(doubleSharpRetestExit(ctxFor('short', 500, 30, { stopLoss: null }))), 'no stop (risk unknown): held');
}
check(doubleSharpRetestExit(ctxFor('short', -10, 30)) === false, 'losing short: held (left to the stop)');
check(doubleSharpRetestExit(ctxFor('short', 50, 0)) === false, 'entry bar: never judged');

// ─── Part 2: real data ───────────────────────────────────────────────────────
const file = process.argv[2] ?? 'src/assets/market-data/NIFTY_50_15minute.json';
if (!existsSync(path.resolve(file))) {
  console.log(`\n(no ${file} — real-data checks skipped)`);
} else {
  console.log(`\n— ${path.basename(file)} —`);
  const IST = 19800;
  const raw = JSON.parse(readFileSync(path.resolve(file), 'utf8')) as Record<string, string>[];
  const candles: Candle[] = raw.flatMap(r => {
    const mt = typeof r?.date === 'string' ? r.date.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/) : null;
    if (!mt) return [];
    return [{ timestamp: Date.UTC(+mt[1], +mt[2] - 1, +mt[3], +mt[4], +mt[5]) / 1000 - IST, open: +r.open, high: +r.high, low: +r.low, close: +r.close, volume: 0 }];
  });
  const cfg = { ...defaultAutoBacktestConfig, ...USER };
  const rs = sharpRetestSettings(cfg as unknown as Record<string, unknown>);
  check(rs.revBodyMult === 2 && rs.rev2BarMult === 4, 'unset Exit Rev fields fall back to 2× body / 4× 2-bar');
  const rsOff = { ...rs, revBodyMult: 0, rev2BarMult: 0 };
  const scale = bandScale(barMinutes(candles));
  const istDate = (i: number) => new Date((candles[i].timestamp + IST) * 1000).toISOString().slice(0, 16).replace('T', ' ');

  // Every bar from the last 4000, both sides.
  const from = Math.max(200, candles.length - 4000);
  const t0 = Date.now();
  const hits: { now: number; top: boolean; b1: number }[] = [];
  let bad = { gap: 0, band: 0, earlier: 0, sharp: 0, strong: 0, notSubset: 0 };
  let offCount = 0;
  for (let now = from; now < candles.length; now++) {
    const pts = getSwingPointsAt(candles, now, Math.max(0, now - rs.maxGap), cfg, 1);
    for (const top of [true, false]) {
      const off = findSharpRetest(candles, pts, now, top, rsOff, scale);
      if (off) offCount++;
      const r = findSharpRetest(candles, pts, now, top, rs, scale);
      if (r && !off) bad.notSubset++;
      if (!r) continue;
      hits.push({ now, top, b1: r.b1 });
      const x = (k: number) => (top ? candles[k].high : -candles[k].low);
      const gap = now - r.b1, band = rs.tolFrac * r.height;
      if (gap < rs.minGap || gap > rs.maxGap) bad.gap++;
      if (Math.abs(r.x2 - r.x1) > band + 1e-9) bad.band++;
      for (let k = r.neckBar + 1; k < now; k++) if (x(k) >= r.x1 - band) { bad.earlier++; break; }
      for (let k = r.b1 + 1; k < now; k++) if (x(k) > Math.max(r.x1, r.x2)) { bad.earlier++; break; }
      if (!r.read.sharp) bad.sharp++;
      if (!(r.rev.body1 >= rs.revBodyMult || r.rev.move2 >= rs.rev2BarMult)) bad.strong++;
    }
  }
  console.log(`strong-reversal check: ${offCount} touches without it → ${hits.length} with it (${offCount ? Math.round(100 * hits.length / offCount) : 0}% kept)`);
  check(bad.notSubset === 0, `with the check, touches are a subset of those without it (${bad.notSubset} bad)`);
  check(bad.strong === 0, `every touch passes 2× body OR 4× 2-bar (${bad.strong} bad)`);
  const ms = Date.now() - t0;
  console.log(`${hits.length} touches over ${candles.length - from} bars × 2 sides (${(ms / ((candles.length - from) * 2)).toFixed(2)} ms per bar per side)`);
  check(bad.gap === 0, `gap within Stats Min..Max Gap (${bad.gap} bad)`);
  check(bad.band === 0, `touch within Stats Tol × height of B1 (${bad.band} bad)`);
  check(bad.earlier === 0, `no bar after the neck tested the level, none between took it out (${bad.earlier} bad)`);
  check(bad.sharp === 0, `B1 is sharp on every touch (${bad.sharp} bad)`);

  // Lookahead: the answer at bar `now` with the data cut at `now` is the same.
  let la = 0;
  for (const h of hits.slice(-200)) {
    const cut = candles.slice(0, h.now + 1);
    const pts = getSwingPointsAt(cut, h.now, Math.max(0, h.now - rs.maxGap), cfg, 1);
    const r = findSharpRetest(cut, pts, h.now, h.top, rs, scale);
    if (!r || r.b1 !== h.b1) la++;
  }
  check(la === 0, `lookahead-safe: same result with data cut at the touch bar (${la} of ${Math.min(200, hits.length)} differ)`);

  // The user's chart: NIFTY 15m, 30 Dec 2025 — sharp B1 at the open, B2 test around midday.
  const dec30 = hits.filter(h => !h.top && istDate(h.now).startsWith('2025-12-30'));
  console.log(`30 Dec 2025 double-bottom touches: ${dec30.length ? dec30.map(h => `B1 ${istDate(h.b1)} → touch ${istDate(h.now)}`).join(', ') : 'none'}`);
  check(dec30.some(h => istDate(h.b1) === '2025-12-30 09:15' && istDate(h.now) === '2025-12-30 11:30'),
    'user chart: 30 Dec B1 09:15 → exit at the 11:30 touch (B1 reversal is strong)');

  const byYear = new Map<string, number>();
  for (const h of hits) { const y = istDate(h.now).slice(0, 4) + (h.top ? ' tops' : ' bottoms'); byYear.set(y, (byYear.get(y) ?? 0) + 1); }
  console.log([...byYear.entries()].sort().map(([k, v]) => `${k}: ${v}`).join(' · '));
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
