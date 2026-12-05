// Double tops / bottoms over the whole loaded history, for the Candle Statistics page.
//
// Detection is NOT new: every pattern is the one `findDoubleTop` (strategies/exits/climax.ts)
// returns for a swing point, with the same Session Settings the Climax exits and the Double Top
// Guard use (Double Top Gap / Max Gap / Tol / Reversal). This file only adds, per pattern, what
// happened AFTER the second top — which the exits and the guard never needed:
//
//   after top 2 (up to Max Gap bars)
//     • broken    — a bar went beyond top 2 before the neckline broke (no double top after all)
//     • strong    — first bar closing against the pattern that retraced ≥ Reversal × (top 2 → neck)
//                   (the "strong reversal" the exits / guard act on; can happen before confirm)
//     • confirmed — first CLOSE beyond the neckline
//     • pending   — neither within Max Gap bars (or the data / replay bar ended first)
//   after confirmation (up to Max Gap bars) — entry at the confirm close, stop beyond the
//   HIGHER top, target = neckline − height (the measured move)
//     • target    — reached the measured move first
//     • failed    — went back beyond the higher top first (same bar as target → failed)
//     • open      — neither in the window
//     • cut       — the window ran past the data end / replay bar (unknowable)
//
// Everything is in the mirrored space of findDoubleTop (a double bottom is a double top of the
// negated prices), so one code path serves both kinds.
import type { Candle } from '../../types';
import { getSwingPointsAt, type StructureConfig } from '../marketStructure';
import { doubleTopSettings, findDoubleTop } from '../../strategies/exits/climax';
import { bandScale, barMinutes, sharpBaseRead, sharpBaseSettings } from '../../strategies/doubleSharpBase';

export type DoubleKind = 'top' | 'bottom';
export type DoubleStage = 'broken' | 'confirmed' | 'pending';
export type DoubleResult = 'target' | 'failed' | 'open' | 'cut';

export interface DoublePattern {
  kind: DoubleKind;
  top1: number; top2: number; neckBar: number;
  /** Real prices (not mirrored). */
  price1: number; price2: number; neck: number; target: number; stop: number;
  /** Pattern height (higher top → neck) as % of the neck price. */
  heightPct: number;
  /** |top 1 − top 2| ÷ height (0 = exact retest; ≤ Tol by construction). */
  tolUsed: number;
  stage: DoubleStage;
  /** Bar index of the stage event (break of top 2 / neckline close); -1 for pending. */
  stageBar: number;
  /** First strong-reversal bar (Session Settings → Double Top Reversal), -1 if none before
   *  the stage event. */
  strongBar: number;
  /** Only for confirmed patterns. */
  result: DoubleResult | null;
  resultBar: number;
  /** Best excursion toward the target, in R (R = confirm close → stop), up to the result. */
  mfeR: number;
  /** Double Sharp Base (strategies/doubleSharpBase.ts) of top 1: near closes left / right of it
   *  (right side stops at the neck bar), the band used, and the verdict. null = no baseline. */
  leftCloses: number | null; rightCloses: number | null; bandPct: number | null; sharp: boolean | null;
  /** % of bars between the two tops closing in the band, and the neck distance in bands. */
  midPct: number | null; heightBands: number | null;
}

/** Stats Min Gap when unset (same value Double Top Gap defaults to). */
export const DEFAULT_STATS_MIN_GAP = 25;
/** Candle Stats min gap from Session Settings → Double Sharp Base → Stats Min Gap. */
export function statsMinGap(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 2 ? Math.floor(n) : DEFAULT_STATS_MIN_GAP;
}

export interface DoubleSettings { minGap: number; maxGap: number; tolFrac: number; reversalFrac: number }

/**
 * All double tops / bottoms whose second top is at or before `endIndex`, oldest first.
 * Forward scans stop at `endIndex`, so with "stop at replay bar" on nothing is read past it.
 */
export function findDoublePatterns(
  candles: readonly Candle[], config: Partial<StructureConfig> & Record<string, unknown>, endIndex = candles.length - 1,
): { patterns: DoublePattern[]; settings: DoubleSettings } {
  // Detection settings here are Session Settings → Double Sharp Base → Stats Min Gap / Max Gap /
  // Tol / Reversal ALWAYS, never Double Top Gap / Max Gap / Tol / Reversal (those are for
  // trading: the Climax exits and the Double Top Guard). Unset → the same defaults.
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const settings = doubleTopSettings({
    doubleTopMinGap: statsMinGap(config.sharpBaseMinGap),
    doubleTopMaxGap: num(config.sharpBaseMaxGap),
    doubleTopTolFrac: num(config.sharpBaseTolFrac),
    doubleTopReversalFrac: num(config.sharpBaseReversalFrac),
  });
  const { minGap, maxGap, tolFrac, reversalFrac } = settings;
  const out: DoublePattern[] = [];
  const end = Math.min(endIndex, candles.length - 1);
  if (end < 2) return { patterns: out, settings };
  const points = getSwingPointsAt(candles as Candle[], end, 0, config, 1);
  const sharpS = sharpBaseSettings(config as Parameters<typeof sharpBaseSettings>[0]);
  const sharpScale = bandScale(barMinutes(candles));

  for (let j = 0; j < points.length; j++) {
    const top = points[j].type === 'high';
    const dt = findDoubleTop(candles, points, j, top, minGap, maxGap, tolFrac);
    if (!dt || dt.top2 > end) continue;
    const X = (k: number) => (top ? candles[k].high : -candles[k].low);    // toward the tops
    const Y = (k: number) => (top ? candles[k].low : -candles[k].high);    // toward the target
    const C = (k: number) => (top ? candles[k].close : -candles[k].close);
    const O = (k: number) => (top ? candles[k].open : -candles[k].open);

    let neckBar = dt.top1 + 1;
    for (let k = dt.top1 + 1; k < dt.top2; k++) if (Y(k) <= Y(neckBar)) neckBar = k;

    // ── Stage: broken / confirmed / pending ──
    let stage: DoubleStage = 'pending', stageBar = -1, strongBar = -1;
    const depth = dt.x2 - dt.neckX;
    const stageEnd = Math.min(end, dt.top2 + maxGap);
    for (let k = dt.top2 + 1; k <= stageEnd; k++) {
      if (X(k) > dt.x2) { stage = 'broken'; stageBar = k; break; }
      if (strongBar < 0 && C(k) < O(k) && depth > 0 && dt.x2 - C(k) >= reversalFrac * depth) strongBar = k;
      if (C(k) < dt.neckX) { stage = 'confirmed'; stageBar = k; break; }
    }

    // ── Result after confirmation ──
    const stopX = Math.max(dt.x1, dt.x2);
    const targetX = dt.neckX - dt.height;
    let result: DoubleResult | null = null, resultBar = -1, mfeR = NaN;
    if (stage === 'confirmed') {
      const entry = C(stageBar);
      const risk = stopX - entry;
      let best = entry;
      const winEnd = stageBar + maxGap;
      result = winEnd > end ? 'cut' : 'open';
      for (let k = stageBar + 1; k <= Math.min(end, winEnd); k++) {
        if (X(k) >= stopX) { result = 'failed'; resultBar = k; break; }
        best = Math.min(best, Y(k));
        if (Y(k) <= targetX) { result = 'target'; resultBar = k; break; }
      }
      mfeR = risk > 0 ? (entry - best) / risk : NaN;
    }

    const neck = dt.price(dt.neckX);
    const sb = sharpBaseRead(candles, dt.top1, neckBar, dt.top2, top, sharpS, sharpScale);
    out.push({
      kind: top ? 'top' : 'bottom',
      top1: dt.top1, top2: dt.top2, neckBar,
      price1: dt.price(dt.x1), price2: dt.price(dt.x2), neck,
      target: dt.price(targetX), stop: dt.price(stopX),
      heightPct: neck > 0 ? (100 * dt.height) / neck : NaN,
      tolUsed: dt.height > 0 ? Math.abs(dt.x1 - dt.x2) / dt.height : NaN,
      stage, stageBar, strongBar, result, resultBar, mfeR,
      leftCloses: sb?.leftCloses ?? null, rightCloses: sb?.rightCloses ?? null,
      bandPct: sb?.bandPct ?? null, midPct: sb?.midPct ?? null, heightBands: sb?.heightBands ?? null,
      sharp: sb?.sharp ?? null,
    });
  }
  return { patterns: out, settings };
}

export interface DoubleSummary {
  n: number; broken: number; confirmed: number; pending: number; strong: number;
  /** Patterns whose top 1 is a sharp base (Double Sharp Base settings). */
  sharp: number;
  /** Of confirmed: */
  target: number; failed: number; open: number; cut: number;
  /** Medians. */
  barsToConfirm: number; barsToResult: number; heightPct: number; gap: number; mfeR: number;
}

const median = (a: number[]) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!s.length) return NaN;
  const m = (s.length - 1) / 2;
  return (s[Math.floor(m)] + s[Math.ceil(m)]) / 2;
};

export function summarizeDoubles(ps: readonly DoublePattern[]): DoubleSummary {
  const s: DoubleSummary = { n: ps.length, broken: 0, confirmed: 0, pending: 0, strong: 0, sharp: 0, target: 0, failed: 0, open: 0, cut: 0,
    barsToConfirm: NaN, barsToResult: NaN, heightPct: NaN, gap: NaN, mfeR: NaN };
  for (const p of ps) {
    s[p.stage]++;
    if (p.strongBar >= 0) s.strong++;
    if (p.sharp) s.sharp++;
    if (p.result) s[p.result]++;
  }
  const conf = ps.filter(p => p.stage === 'confirmed');
  s.barsToConfirm = median(conf.map(p => p.stageBar - p.top2));
  s.barsToResult = median(conf.filter(p => p.resultBar >= 0).map(p => p.resultBar - p.stageBar));
  s.heightPct = median(ps.map(p => p.heightPct));
  s.gap = median(ps.map(p => p.top2 - p.top1));
  s.mfeR = median(conf.filter(p => p.result !== 'cut').map(p => p.mfeR));
  return s;
}
