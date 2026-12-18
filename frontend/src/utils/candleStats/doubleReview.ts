// Candle Statistics → "Double tops & bottoms": the filtered pattern list and the chart-review
// label / drawings of each pattern. Shared by components/candleStats/DoublePatternsSection.tsx
// (tables, list, ▶ Review) and its ReviewSource, which rebuilds an open chart review when the
// Double Sharp Base settings change on another page (hooks/useReviewSourceRefresh.ts) — one
// code path, so the rebuilt review matches what the Candles tab would show.
import type { Candle } from '../../types';
import type { ReviewItem, ReviewOverlay, ReviewSource } from '../../stores/chartReviewStore';
import { findDoublePatterns, type DoublePattern } from './doublePatterns';

export type DoubleKindF = 'all' | 'top' | 'bottom';
export type DoubleSharpF = 'all' | 'sharp' | 'not';

export interface DoubleFilters {
  kind: DoubleKindF;
  sharpF: DoubleSharpF;
  /** Keep only the earliest second top for each first top. */
  onePerFirst: boolean;
  /** Years filter, applied to the second top's bar. */
  yearPass: (i: number) => boolean;
}

const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

/** Every pattern sharing a kind + first top, ordered by second top. #k = position in its group. */
export function doubleGroups(patterns: readonly DoublePattern[]): Map<string, DoublePattern[]> {
  const g = new Map<string, DoublePattern[]>();
  for (const p of patterns) { const k = `${p.kind}:${p.top1}`; let a = g.get(k); if (!a) g.set(k, a = []); a.push(p); }
  for (const a of g.values()) a.sort((x, y) => x.top2 - y.top2);
  return g;
}

export const groupOfIn = (groups: Map<string, DoublePattern[]>, p: DoublePattern) => groups.get(`${p.kind}:${p.top1}`) ?? [p];

/**
 * The filter pipeline: one-per-first-top → Years → Sharp base → kind.
 * `inYearsAll` is before the Sharp base filter (the Sharp vs Not sharp rows compare both halves).
 */
export function filterDoubles(patterns: DoublePattern[], groups: Map<string, DoublePattern[]>, fl: DoubleFilters) {
  const pool = fl.onePerFirst ? [...groups.values()].map(g => g[0]) : patterns;
  const inYearsAll = pool.filter(p => fl.yearPass(p.top2));
  const inYears = fl.sharpF === 'all' ? inYearsAll : inYearsAll.filter(p => p.sharp === (fl.sharpF === 'sharp'));
  const shown = fl.kind === 'all' ? inYears : inYears.filter(p => p.kind === fl.kind);
  return { inYearsAll, inYears, shown };
}

/** The list / review order: newest second top first. */
export const doubleListOrder = (shown: DoublePattern[]) => [...shown].sort((a, b) => b.top2 - a.top2);

/** One-line description in the chart-review navigator. */
export function doubleLabel(p: DoublePattern, g: DoublePattern[]): string {
  const tag = p.kind === 'top' ? 'T' : 'B';
  const shared = g.length > 1 ? ` · ${tag}1 shared by ${g.length} patterns (this is #${g.indexOf(p) + 1})` : '';
  const sharp = p.sharp === null ? '' : ` · ${tag}1 ${p.sharp ? 'sharp' : 'not sharp'} (L ${p.leftCloses} / R ${p.rightCloses} closes within ${f(p.bandPct ?? NaN)}%, mid ${f(p.midPct ?? NaN, 0)}%, neck ${f(p.heightBands ?? NaN, 1)}× band)`;
  return `Double ${p.kind} · ${p.stage}${p.result ? ` → ${p.result}` : ''} · height ${f(p.heightPct)}%${sharp}${shared}`;
}

/**
 * Chart drawings per pattern: T1 / T2 (B1 / B2) marks and the neckline from top 1 to the bar
 * that confirmed / broke the pattern (to top 2 while still pending). Sibling patterns on the
 * same first top are drawn faint: their second top (#k) and their neckline.
 */
export function doubleOverlay(p: DoublePattern, g: DoublePattern[], candles: readonly Candle[]): ReviewOverlay {
  const ts = (k: number) => candles[Math.max(0, Math.min(candles.length - 1, k))].timestamp;
  const top = p.kind === 'top';
  const color = top ? '#be123c' : '#047857';
  const tag = top ? 'T' : 'B';
  const k = g.indexOf(p) + 1;
  const neckEnd = (q: DoublePattern) => ts(q.stageBar >= 0 ? q.stageBar : q.top2);
  const sibs = g.filter(q => q !== p);
  return {
    marks: [
      { time: ts(p.top1), price: p.price1, label: g.length > 1 ? `${tag}1 ×${g.length}` : `${tag}1`, above: top, color },
      { time: ts(p.top2), price: p.price2, label: g.length > 1 ? `${tag}2 #${k}` : `${tag}2`, above: top, color },
      ...sibs.map(q => ({ time: ts(q.top2), price: q.price2, label: `#${g.indexOf(q) + 1}`, above: top, color, faint: true })),
    ],
    line: {
      from: ts(p.top1), to: neckEnd(p), price: p.neck, color: '#475569',
      label: `neck${p.stage === 'confirmed' ? ' · confirmed' : p.stage === 'broken' ? ' · broken' : ''}`,
    },
    lines: sibs.map(q => ({ from: ts(q.top1), to: neckEnd(q), price: q.neck, color: '#64748b', faint: true, label: `#${g.indexOf(q) + 1} ${q.stage}` })),
  };
}

/** The settings a double-pattern review depends on: Session Settings → Double Sharp Base. */
const SHARP_BASE_KEYS = [
  'sharpBaseAvgBars', 'sharpBaseBandMult', 'sharpBaseLeftBars', 'sharpBaseRightBars',
  'sharpBaseMaxLeft', 'sharpBaseMaxRight', 'sharpBaseMaxMidPct', 'sharpBaseMinHeightBand',
  'sharpBaseMinGap', 'sharpBaseMaxGap', 'sharpBaseTolFrac', 'sharpBaseReversalFrac',
] as const;
export const doubleSettingsKey = (config: Record<string, unknown>) => JSON.stringify(SHARP_BASE_KEYS.map(k => config[k] ?? null));

/**
 * ReviewSource for a review started from the Double Patterns list: rebuilds the items with new
 * settings and the SAME filters, candles and end bar the review was started with.
 */
export function doubleReviewSource(candles: readonly Candle[], end: number, fl: DoubleFilters): ReviewSource {
  return {
    keyOf: doubleSettingsKey,
    rebuild: (config) => {
      const { patterns } = findDoublePatterns(candles, config, end);
      const groups = doubleGroups(patterns);
      return doubleListOrder(filterDoubles(patterns, groups, fl).shown).map((p): ReviewItem => {
        const g = groupOfIn(groups, p);
        return { index: p.top2, timestamp: candles[p.top2].timestamp, label: doubleLabel(p, g), overlay: doubleOverlay(p, g, candles) };
      });
    },
  };
}
