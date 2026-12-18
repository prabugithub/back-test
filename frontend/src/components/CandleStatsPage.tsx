import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, CandlestickChart, Crosshair, Play, RotateCcw } from 'lucide-react';
import { useSessionStore } from '../stores/sessionStore';
import { useNotificationStore } from '../stores/notificationStore';
import { tallyVerdicts, useChartReviewStore, type ReviewItem, type ReviewOverlay, type ReviewSource } from '../stores/chartReviewStore';
import { formatTimestamp } from '../utils/formatters';
import { getStructureCtx } from '../utils/candleStats/structureCtx';
import { DEFAULT_CLIMAX_EXIT } from '../strategies/exits/climax';
import {
  CTX_DOWN, CTX_RANGE, CTX_UP, DIR_BEAR, DIR_BULL, DIR_DOJI, OUTCOMES, OUTCOME_NONE, PATTERNS, PATTERN_LABEL, PATTERN_TIP,
  RUN_NONE, R_TARGETS,
  clustering, computeCandleMetrics, computeOutcomes, deOverlap, dist, groupBy, histogram, streaks,
  summarizeOutcomes, wilson,
  type CandleMetrics, type Dist, type Outcome, type OutcomeArrays, type OutcomeSummary, type PatternKey,
} from '../utils/candleStats';
import { PageNavTabs, type ActivePage } from './PageNavTabs';
import { SessionSettingsButton } from './SessionSettingsButton';
import { YearDistribution } from './candleStats/YearDistribution';
import { YearBucketMatrix } from './candleStats/YearBucketMatrix';
import { DoublePatternsSection } from './candleStats/DoublePatternsSection';

// Candle-level statistics (utils/candleStats): size distributions in points / % of price /
// × recent average, doji counts, bull-bear and trend-range splits, and what price did after a
// candle (breakout follow-through, climax exhaustion, pause, full reversal) against the
// all-candle baseline. Read-only: reads candles + autoBacktestConfig, never writes the store.

type Unit = 'pct' | 'x' | 'pts';
type Measure = 'range' | 'body';
type BigMode = 'x' | 'pct' | 'top';
type DirF = 'all' | 'bull' | 'bear' | 'doji';
type CtxF = 'all' | 'up' | 'down' | 'range';
type RunRel = 'any' | 'against' | 'with';
type OutcomeF = Outcome | 'none';
/** [min, max], both inclusive; null = open. */
type Rng = [number | null, number | null];
const NO: Rng = [null, null];
const rngOn = (r: Rng) => r[0] !== null || r[1] !== null;
const inR = (v: number, r: Rng) => !rngOn(r) || (fin(v) && (r[0] === null || v >= r[0]) && (r[1] === null || v <= r[1]));

interface Saved {
  unit: Unit; measure: Measure; dojiPct: number;
  lookback: number | null; horizon: number | null; // null = Session Settings value
  bigMode: BigMode; bigValue: number | null;       // null = Session Settings multiple (x) / default
  sessionStop: boolean; toReplay: boolean; deOverlap: boolean;
  dir: DirF; ctx: CtxF; sizeMin: number | null; sizeMax: number | null;
  yearFrom: number | null; yearTo: number | null; binWidth: number | null;
  showMore: boolean;
  // Prior run (the candles before this one)
  runRel: RunRel; runLen: Rng; runPct: Rng;
  // Candle shape (ratios in % of the candle's range)
  patterns: PatternKey[]; brr: Rng; uwr: Rng; lwr: Rng; clv: Rng;
  // After the candle (hindsight)
  outcomesF: OutcomeF[]; evBars: Rng; mae: Rng; mfe: Rng;
}
const DEFAULTS: Saved = {
  unit: 'pct', measure: 'range', dojiPct: 10, lookback: null, horizon: null,
  bigMode: 'x', bigValue: null, sessionStop: true, toReplay: false, deOverlap: false,
  dir: 'all', ctx: 'all', sizeMin: null, sizeMax: null, yearFrom: null, yearTo: null, binWidth: null,
  showMore: false, runRel: 'any', runLen: NO, runPct: NO,
  patterns: [], brr: NO, uwr: NO, lwr: NO, clv: NO, outcomesF: [], evBars: NO, mae: NO, mfe: NO,
};
const OUTCOME_F_LABEL: Record<OutcomeF, string> = { breakout: 'Breakout', climax: 'Climax', pause: 'Pause', reversal: 'Reversal', none: 'Undecided' };
const CLEAR_MORE: Partial<Saved> = { runRel: 'any', runLen: NO, runPct: NO, patterns: [], brr: NO, uwr: NO, lwr: NO, clv: NO, outcomesF: [], evBars: NO, mae: NO, mfe: NO };
const countRun = (st: Saved) => +(st.runRel !== 'any') + +rngOn(st.runLen) + +rngOn(st.runPct);
const countShape = (st: Saved) => +(st.patterns.length > 0) + +rngOn(st.brr) + +rngOn(st.uwr) + +rngOn(st.lwr) + +rngOn(st.clv);
const countHind = (st: Saved) => +(st.outcomesF.length > 0) + +rngOn(st.evBars) + +rngOn(st.mae) + +rngOn(st.mfe);
const KEY = 'candleStats.filter';
function load(): Saved {
  try { const r = localStorage.getItem(KEY); return r ? { ...DEFAULTS, ...JSON.parse(r) } : DEFAULTS; } catch { return DEFAULTS; }
}

const UNIT_LABEL: Record<Unit, string> = { pct: '% of price', x: '× avg range', pts: 'Points' };
const OUTCOME_LABEL: Record<Outcome, string> = { breakout: 'Breakout', climax: 'Climax', pause: 'Pause', reversal: 'Reversal' };
const OUTCOME_TIP: Record<Outcome, string> = {
  breakout: 'Follow-through: a later close beyond the candle’s extreme in its direction came first.',
  climax: 'Exhaustion: no close beyond either end, but price closed back past the candle’s midpoint (≥50% retraced).',
  pause: 'No close beyond either end and it held on the candle’s side of the midpoint.',
  reversal: 'A later close beyond the candle’s opposite extreme came first (full reversal of the bar).',
};
// Categorical slots 1–4 of the reference palette, fixed order (validated for CVD separation).
const OUTCOME_COLOR: Record<Outcome, string> = { breakout: '#257de0', climax: '#f47230', pause: '#00b894', reversal: '#f2a600' };
const MIN_N = 30;

const fin = (v: number) => Number.isFinite(v);
const f = (v: number | undefined | null, d = 2) => (v === undefined || v === null || !fin(v) ? '—' : v.toFixed(d));
const pc = (k: number, n: number, d = 1) => (n > 0 ? `${((100 * k) / n).toFixed(d)}%` : '—');
function fu(v: number, unit: Unit) {
  if (!fin(v)) return '—';
  return unit === 'pct' ? `${v.toFixed(3)}%` : unit === 'x' ? `${v.toFixed(2)}×` : v.toFixed(2);
}
/** 1 / 2 / 5 × 10^k at or above x. */
function nice(x: number) {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
function arrFor(m: CandleMetrics, part: 'range' | 'body' | 'upWick' | 'loWick', unit: Unit): Float64Array {
  const suf = unit === 'pct' ? 'Pct' : unit === 'x' ? 'X' : 'Pts';
  return m[`${part}${suf}` as keyof CandleMetrics] as Float64Array;
}

interface Props {
  onNavigate: (page: ActivePage) => void;
  /** False while another page is shown: the page stays mounted but frozen (see below). */
  active: boolean;
}

// Stable empty history for the first (instant) paint, before the deferred stats pass.
const NO_CANDLES: ReturnType<typeof useSessionStore.getState>['candles'] = [];
const REPLAY_DEBOUNCE_MS = 300;
type StoreState = ReturnType<typeof useSessionStore.getState>;

// memo: App re-renders don't re-render this (large) tree; only `active` / store changes do.
export const CandleStatsPage = memo(CandleStatsPageInner);

function CandleStatsPageInner({ onNavigate, active }: Props) {
  // Kept mounted between visits so results survive (e.g. chart review ↔ this tab). While hidden,
  // the selectors return the values last seen while active, so store changes (data loads, replay
  // steps) neither re-render nor recompute it; on return it catches up only if something changed.
  const seen = useRef<{ candles: StoreState['candles']; currentIndex: number; config: StoreState['autoBacktestConfig'] | null }>(
    { candles: NO_CANDLES, currentIndex: 0, config: null },
  );
  const liveCandles = useSessionStore(s => (active ? s.candles : seen.current.candles));
  const currentIndex = useSessionStore(s => (active ? s.currentIndex : seen.current.currentIndex));
  const liveConfig = useSessionStore(s => (active || !seen.current.config ? s.autoBacktestConfig : seen.current.config));
  useEffect(() => {
    if (active) seen.current = { candles: liveCandles, currentIndex, config: liveConfig };
  }, [active, liveCandles, currentIndex, liveConfig]);
  // Structure labels (trend/range per bar) come from a background worker (utils/candleStats/
  // structureCtx), usually prewarmed on data load — that pass is ~1 s on full history. Until they
  // arrive, the previous results stay on screen with "updating…".
  const [ready, setReady] = useState<{ candles: StoreState['candles']; config: StoreState['autoBacktestConfig']; ctx: Uint8Array } | null>(null);
  useEffect(() => {
    let live = true;
    getStructureCtx(liveCandles, liveConfig).then(ctx => { if (live) setReady({ candles: liveCandles, config: liveConfig, ctx }); });
    return () => { live = false; };
  }, [liveCandles, liveConfig]);
  // The stats below still scan the whole history on the main thread (~0.3 s). Deferred so the
  // page paints first and that pass runs in a background render.
  const shown = useDeferredValue(ready, null);
  const candles = shown?.candles ?? NO_CANDLES;
  const config = shown?.config ?? liveConfig;
  const ctx = shown?.ctx ?? null;
  const computing = !shown || shown.candles !== liveCandles || shown.config !== liveConfig;
  // "Stop at replay bar": recompute only once stepping pauses, not on every bar.
  const [replayIndex, setReplayIndex] = useState(currentIndex);
  useEffect(() => {
    const t = setTimeout(() => setReplayIndex(currentIndex), REPLAY_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [currentIndex]);
  const isLiveMode = useSessionStore(s => s.isLiveMode);
  const setCurrentIndex = useSessionStore(s => s.setCurrentIndex);

  const [st, setSt] = useState<Saved>(load);
  const patch = (p: Partial<Saved>) => setSt(s => ({ ...s, ...p }));
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* storage unavailable */ } }, [st]);

  // Defaults come from the existing Climax exit settings, so a "big candle" here is the bar
  // the Climax exits flag.
  const sessLookback = config.climaxExitLookback ?? DEFAULT_CLIMAX_EXIT.climaxExitLookback;
  const sessMultiple = config.climaxExitMultiple ?? DEFAULT_CLIMAX_EXIT.climaxExitMultiple;
  const sessHorizon = config.climaxReversalWindow ?? DEFAULT_CLIMAX_EXIT.climaxReversalWindow;
  const lookback = Math.max(2, Math.floor(st.lookback ?? sessLookback));
  const horizon = Math.max(1, Math.floor(st.horizon ?? sessHorizon));
  const bigDefault = st.bigMode === 'x' ? sessMultiple : st.bigMode === 'pct' ? 0.5 : 1;
  const bigValue = st.bigValue ?? bigDefault;
  const { unit, measure } = st;

  const n = candles.length;
  const end = st.toReplay ? Math.min(replayIndex, n - 1) : n - 1;

  const metrics = useMemo(() => {
    const m = computeCandleMetrics(candles, null, { lookback, dojiBrr: st.dojiPct / 100 });
    if (ctx && ctx.length === m.n) m.ctx.set(ctx); // same CTX_* codes computeCandleMetrics derives from states
    return m;
  }, [candles, ctx, lookback, st.dojiPct]);
  const outcomes = useMemo(
    () => computeOutcomes(candles, metrics, { horizon, sessionStop: st.sessionStop, endIndex: end }),
    [candles, metrics, horizon, st.sessionStop, end],
  );

  const sizeArr = useMemo(() => arrFor(metrics, measure, unit), [metrics, measure, unit]);

  // Big-candle flag (always judged on RANGE, like the Climax exit).
  const big = useMemo(() => {
    const b = new Uint8Array(metrics.n);
    let thr = bigValue;
    if (st.bigMode === 'top') thr = quantileOf(metrics.rangePct, end, 1 - bigValue / 100);
    const arr = st.bigMode === 'x' ? metrics.rangeX : metrics.rangePct;
    for (let i = 0; i <= end; i++) if (arr[i] >= thr) b[i] = 1;
    return b;
  }, [metrics, st.bigMode, bigValue, end]);

  const years = useMemo(() => {
    const ys = new Set<number>();
    for (let i = 0; i < metrics.n; i++) ys.add(metrics.year[i]);
    return [...ys].sort((a, b) => a - b);
  }, [metrics]);

  // ── Filters. Each split table drops its own dimension from the filter. ──
  const pass = useMemo(() => {
    const dirCode = st.dir === 'bull' ? DIR_BULL : st.dir === 'bear' ? DIR_BEAR : st.dir === 'doji' ? DIR_DOJI : -1;
    const ctxCode = st.ctx === 'up' ? CTX_UP : st.ctx === 'down' ? CTX_DOWN : st.ctx === 'range' ? CTX_RANGE : -1;
    const lo = st.sizeMin, hi = st.sizeMax;
    return {
      dir: (i: number) => dirCode < 0 || metrics.dir[i] === dirCode,
      ctx: (i: number) => ctxCode < 0 || metrics.ctx[i] === ctxCode,
      year: (i: number) => (st.yearFrom === null || metrics.year[i] >= st.yearFrom) && (st.yearTo === null || metrics.year[i] <= st.yearTo),
      size: (i: number) => (lo === null && hi === null) || (fin(sizeArr[i]) && (lo === null || sizeArr[i] >= lo) && (hi === null || sizeArr[i] < hi)),
      run: (i: number) => {
        const rd = metrics.runDir[i], d = metrics.dir[i];
        if (st.runRel === 'against' && !(rd !== RUN_NONE && d !== DIR_DOJI && rd !== d)) return false;
        if (st.runRel === 'with' && !(rd !== RUN_NONE && rd === d)) return false;
        return inR(metrics.runLen[i], st.runLen) && inR(metrics.runPct[i], st.runPct);
      },
      shape: (i: number) => (st.patterns.length === 0 || st.patterns.includes(PATTERNS[metrics.pattern[i]]))
        && inR(100 * metrics.brr[i], st.brr) && inR(100 * metrics.uwr[i], st.uwr) && inR(100 * metrics.lwr[i], st.lwr) && inR(100 * metrics.clv[i], st.clv),
      hind: (i: number) => {
        const oc = outcomes.outcome[i];
        if (st.outcomesF.length && !st.outcomesF.includes(oc === OUTCOME_NONE ? 'none' : OUTCOMES[oc])) return false;
        const ev = oc === 0 || oc === 3 ? outcomes.eventBar[i] : NaN;
        return inR(ev, st.evBars) && inR(outcomes.maePct[i], st.mae) && inR(outcomes.mfePct[i], st.mfe);
      },
    };
  }, [metrics, outcomes, sizeArr, st]);

  const sets = useMemo(() => {
    // base = context (direction + structure + year) — the baseline every lift is measured against.
    // Each split table drops only its own dimension.
    const all: number[] = [], base: number[] = [], sel: number[] = [], noDir: number[] = [], noCtx: number[] = [],
      yearOnly: number[] = [], noSize: number[] = [], noRun: number[] = [], noShape: number[] = [];
    for (let i = 0; i <= end; i++) {
      const d = pass.dir(i), c = pass.ctx(i), y = pass.year(i), s = pass.size(i);
      const r = pass.run(i), sh = pass.shape(i), h = pass.hind(i);
      all.push(i);
      if (y) yearOnly.push(i);
      const ctx = d && c && y;
      if (ctx) base.push(i);
      if (ctx && s && r && sh && h) sel.push(i);
      if (ctx && r && sh && h) noSize.push(i);
      if (ctx && s && sh && h) noRun.push(i);
      if (ctx && s && r && h) noShape.push(i);
      if (c && y && s && r && sh && h) noDir.push(i);
      if (d && y && s && r && sh && h) noCtx.push(i);
    }
    return { all, base, sel, noDir, noCtx, yearOnly, noSize, noRun, noShape };
  }, [pass, end]);

  // Every filter except years and size — for the by-year distribution.
  const noYearSize = useMemo(
    () => sets.all.filter(i => pass.dir(i) && pass.ctx(i) && pass.run(i) && pass.shape(i) && pass.hind(i)),
    [sets.all, pass],
  );
  const yearOf = useCallback((i: number) => metrics.year[i], [metrics]);

  const ov = useCallback((idx: number[]) => (st.deOverlap ? deOverlap(idx, horizon) : idx), [st.deOverlap, horizon]);
  const selOut = useMemo(() => summarizeOutcomes(outcomes, ov(sets.sel)), [outcomes, sets.sel, ov]);
  const baseOut = useMemo(() => summarizeOutcomes(outcomes, ov(sets.base)), [outcomes, sets.base, ov]);

  const sizeDist = useMemo(() => dist(sizeArr, sets.sel), [sizeArr, sets.sel]);
  const baseSizeDist = useMemo(() => dist(sizeArr, sets.noSize), [sizeArr, sets.noSize]);
  const binWidth = st.binWidth ?? nice((baseSizeDist.p99 || 1) / 25);
  const buckets = useMemo(() => histogram(sizeArr, sets.noSize, binWidth, 40), [sizeArr, sets.noSize, binWidth]);
  const nRun = countRun(st), nShape = countShape(st), nHind = countHind(st), nMore = nRun + nShape + nHind;

  const days = useMemo(() => new Set(sets.sel.map(i => metrics.day[i])).size, [sets.sel, metrics]);
  const counts = useMemo(() => {
    let bull = 0, bear = 0, doji = 0, bg = 0;
    for (const i of sets.sel) {
      const d = metrics.dir[i];
      if (d === DIR_BULL) bull++; else if (d === DIR_BEAR) bear++; else doji++;
      if (big[i]) bg++;
    }
    return { bull, bear, doji, big: bg };
  }, [sets.sel, metrics, big]);

  // Chart review (stores/chartReviewStore + ChartReviewNavigator): step through `list` on the
  // chart from `startAt`. Candles after the replay bar are handled ONCE up front — one confirm to
  // advance replay to the last of them, instead of a confirm per jump.
  // `rebuild` (optional): lets the open review follow its settings (hooks/useReviewSourceRefresh.ts).
  const startReview = (list: number[], startAt: number, labelOf: (i: number) => string, overlayOf?: (i: number) => ReviewOverlay | undefined,
    rebuild?: { source: ReviewSource; sourceKey: string }) => {
    if (list.length === 0) return;
    let maxIdx = -1, ahead = 0;
    for (const i of list) { if (i > maxIdx) maxIdx = i; if (i > currentIndex) ahead++; }
    let usable = list;
    if (ahead > 0) {
      const ok = !isLiveMode && window.confirm(
        `${ahead.toLocaleString()} of these ${list.length.toLocaleString()} candles are after the current replay bar. `
        + `Advance replay to bar ${maxIdx + 1} so all of them show on the chart? `
        + 'This reveals the candles in between and runs SL/TP checks for any open position.\n\n'
        + `Cancel = review only the ${(list.length - ahead).toLocaleString()} already revealed.`,
      );
      if (ok) setCurrentIndex(maxIdx);
      else usable = list.filter(i => i <= currentIndex);
    }
    if (usable.length === 0) {
      useNotificationStore.getState().notify('None of these candles are revealed yet — advance replay first.', 'info');
      return;
    }
    const items: ReviewItem[] = usable.map(i => ({ index: i, timestamp: candles[i].timestamp, label: labelOf(i), overlay: overlayOf?.(i) }));
    const pos = Math.max(0, usable.indexOf(startAt));
    useChartReviewStore.getState().start(items, pos, 'candleStats', candles[0]?.timestamp ?? null, rebuild?.source, rebuild?.sourceKey);
    onNavigate('chart');
  };

  const sizeName = measure === 'range' ? 'Range' : 'Body';
  const sizeFilterOn = st.sizeMin !== null || st.sizeMax !== null;
  const empty = n === 0;

  return (
    <div className="absolute inset-0 z-[105] bg-slate-50 flex flex-col overflow-hidden font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-slate-200 shrink-0 gap-4 flex-wrap">
        <div className="flex items-center gap-4">
          <PageNavTabs active="candleStats" onNavigate={onNavigate} />
          <div className="w-px h-6 bg-slate-200 hidden md:block" />
          <div className="bg-indigo-600 p-2 rounded-xl text-white shadow-lg shadow-indigo-200 hidden md:block">
            <CandlestickChart size={20} />
          </div>
          <div className="hidden md:block">
            <h2 className="text-xl font-bold text-slate-800 tracking-tight">Candle Statistics</h2>
            <p className="text-slate-500 text-xs font-medium">
              {(end + 1).toLocaleString()} candles · sizes, dojis, big candles and what came next
              {computing && <span className="text-indigo-600"> · updating…</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs flex-wrap">
          <YearPick years={years} from={st.yearFrom} to={st.yearTo} onChange={(yearFrom, yearTo) => patch({ yearFrom, yearTo })} />
          <Seg label="Unit" value={unit} options={(['pct', 'x', 'pts'] as Unit[]).map(u => [u, UNIT_LABEL[u]])}
            onChange={u => patch({ unit: u as Unit, sizeMin: null, sizeMax: null, binWidth: null })}
            tip="% of price compares 2015 with 2025. × avg range = candle ÷ mean range of the baseline bars before it (removes volatility regimes too)." />
          <Seg label="Size by" value={measure} options={[['range', 'Range'], ['body', 'Body']]}
            onChange={v => patch({ measure: v as Measure, sizeMin: null, sizeMax: null, binWidth: null })}
            tip="Which measure the size filter and histogram use. Range = high − low, body = |close − open|." />
          <Num label="Doji ≤" suffix="% body" value={st.dojiPct} def={10} onChange={v => patch({ dojiPct: v ?? 10 })}
            tip="A candle whose body is at most this % of its range is a doji (counted separately from bull and bear)." />
          <Num label="Baseline" suffix="bars" value={st.lookback} def={sessLookback} onChange={v => patch({ lookback: v })}
            tip="Prior bars averaged for the × avg unit and the big-candle test. Blank = Session Settings → Climax Lookback." />
          <Num label="Look-ahead" suffix="bars" value={st.horizon} def={sessHorizon} onChange={v => patch({ horizon: v })}
            tip="Bars after a candle that decide its outcome. Blank = Session Settings → Climax Reversal Window." />
          <Check label="Stop at session end" value={st.sessionStop} onChange={v => patch({ sessionStop: v })}
            tip="The look-ahead window ends at the candle's session close (no overnight gaps in the outcome)." />
          <Check label="De-overlap" value={st.deOverlap} onChange={v => patch({ deOverlap: v })}
            tip="Outcome stats skip a candle that falls inside the previous counted candle's look-ahead window, so clusters of bars count once." />
          <Check label="Stop at replay bar" value={st.toReplay} onChange={v => patch({ toReplay: v })}
            tip="Only use bars up to the current replay bar (no look-ahead past it)." />
          <button onClick={() => setSt(DEFAULTS)} className="flex items-center gap-1 text-slate-500 hover:text-slate-800" title="Reset every control to its default">
            <RotateCcw size={12} /> Reset
          </button>
          <SessionSettingsButton />
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 space-y-6">
        {/* Filter bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
          <Chips label="Direction" value={st.dir} options={[['all', 'All'], ['bull', 'Bull'], ['bear', 'Bear'], ['doji', 'Doji']]} onChange={v => patch({ dir: v as DirF })} />
          <Chips label="Structure" value={st.ctx} options={[['all', 'All'], ['up', 'Up trend'], ['down', 'Down trend'], ['range', 'Range']]} onChange={v => patch({ ctx: v as CtxF })}
            tip="The causal market-structure label at the candle (Session Settings → Market Structure). No look-ahead." />
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-gray-400 uppercase tracking-wide font-medium w-20">{sizeName} size</span>
            <NumIn value={st.sizeMin} placeholder="min" onChange={v => patch({ sizeMin: v })} />
            <span className="text-slate-400">to</span>
            <NumIn value={st.sizeMax} placeholder="max" onChange={v => patch({ sizeMax: v })} />
            <span className="text-slate-400">{UNIT_LABEL[unit]} (min inclusive, max exclusive)</span>
            {sizeFilterOn && <button onClick={() => patch({ sizeMin: null, sizeMax: null })} className="text-indigo-600 hover:underline">clear</button>}
            <span className="w-px h-4 bg-slate-200 mx-2" />
            <span className="text-[10px] text-gray-400 uppercase tracking-wide font-medium">Big candle</span>
            <select value={st.bigMode} onChange={e => patch({ bigMode: e.target.value as BigMode, bigValue: null })} className="border border-slate-200 rounded px-1.5 py-1 bg-white">
              <option value="x">range ≥ × avg</option>
              <option value="pct">range ≥ % of price</option>
              <option value="top">top % of range%</option>
            </select>
            <NumIn value={st.bigValue} placeholder={String(bigDefault)} onChange={v => patch({ bigValue: v })} />
            <span className="text-slate-400" title="Default: Session Settings → Climax Multiple, on the same baseline as the Climax exit">
              {st.bigMode === 'x' ? `× (session ${sessMultiple})` : st.bigMode === 'pct' ? '%' : '% of candles'}
            </span>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button onClick={() => patch({ showMore: !st.showMore })} className="text-indigo-600 font-semibold hover:underline">
              {st.showMore ? '▾' : '▸'} More filters — prior run, candle shape, what happened after
              {nMore > 0 && <span className="ml-1 px-1.5 rounded bg-indigo-600 text-white">{nMore}</span>}
            </button>
            {nMore > 0 && <button onClick={() => patch(CLEAR_MORE)} className="text-slate-500 hover:underline">clear these</button>}
          </div>
          {st.showMore && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 pt-1">
              <FilterGroup title="Prior run (candles before this one)" n={nRun}
                tip="The run = consecutive same-colour candles ending just before this candle (a doji or a new session ends it). Its move = first open → last close, % of price.">
                <Chips label="Candle vs run" value={st.runRel} options={[['any', 'Any'], ['against', 'Against run'], ['with', 'With run']]} onChange={v => patch({ runRel: v as RunRel })}
                  tip="Against = this candle's colour is opposite to the run (a reversal candle). With = same colour (continuation)." />
                <RangeIn label="Run candles" value={st.runLen} onChange={r => patch({ runLen: r })} suffix="bars" />
                <RangeIn label="Run move" value={st.runPct} onChange={r => patch({ runPct: r })} suffix="% of price" />
              </FilterGroup>
              <FilterGroup title="Candle shape" n={nShape} tip="Ratios are % of the candle's own range.">
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[10px] text-gray-400 uppercase tracking-wide font-medium w-20">Pattern</span>
                  {PATTERNS.map(k => (
                    <button key={k} type="button" title={PATTERN_TIP[k]}
                      onClick={() => patch({ patterns: st.patterns.includes(k) ? st.patterns.filter(x => x !== k) : [...st.patterns, k] })}
                      className={`px-1.5 py-1 text-[10px] rounded border ${st.patterns.includes(k) ? 'bg-indigo-600 border-indigo-600 text-white font-medium' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                      {PATTERN_LABEL[k]}
                    </button>
                  ))}
                </div>
                <RangeIn label="Body ÷ range" value={st.brr} onChange={r => patch({ brr: r })} suffix="%" />
                <RangeIn label="Upper wick" value={st.uwr} onChange={r => patch({ uwr: r })} suffix="% of range" />
                <RangeIn label="Lower wick" value={st.lwr} onChange={r => patch({ lwr: r })} suffix="% of range" />
                <RangeIn label="Close loc." value={st.clv} onChange={r => patch({ clv: r })} suffix="% (100 = on high)" />
              </FilterGroup>
              <FilterGroup title="What happened after (hindsight)" n={nHind}
                tip="Filters on the future. Use them to study what the candles that reversed had in common — not as a signal.">
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[10px] text-gray-400 uppercase tracking-wide font-medium w-20">Outcome</span>
                  {(['breakout', 'climax', 'pause', 'reversal', 'none'] as OutcomeF[]).map(k => (
                    <button key={k} type="button" title={k === 'none' ? 'Look-ahead window cut by the data end / replay bar' : OUTCOME_TIP[k]}
                      onClick={() => patch({ outcomesF: st.outcomesF.includes(k) ? st.outcomesF.filter(x => x !== k) : [...st.outcomesF, k] })}
                      className={`px-1.5 py-1 text-[10px] rounded border inline-flex items-center gap-1 ${st.outcomesF.includes(k) ? 'bg-indigo-600 border-indigo-600 text-white font-medium' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                      {k !== 'none' && <span className="inline-block w-2 h-2 rounded-sm" style={{ background: OUTCOME_COLOR[k] }} />}
                      {OUTCOME_F_LABEL[k]}
                    </button>
                  ))}
                </div>
                <RangeIn label="Bars to it" value={st.evBars} onChange={r => patch({ evBars: r })} suffix="bars (breakout / reversal)" />
                <RangeIn label="Reversal" value={st.mae} onChange={r => patch({ mae: r })} suffix="% against (MAE)" />
                <RangeIn label="Run-up" value={st.mfe} onChange={r => patch({ mfe: r })} suffix="% in favour (MFE)" />
              </FilterGroup>
            </div>
          )}
        </div>

        {nHind > 0 && (
          <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
            A hindsight filter is on (outcome / bars to it / reversal / run-up). The outcome numbers now describe candles picked by their future, so they are not an edge.
            Use the size, shape and prior-run columns to see what those candles had in common, then test that without the hindsight filter.
          </div>
        )}

        {empty ? <div className="text-center text-slate-400 py-20">{computing ? 'Computing statistics…' : 'No candles loaded.'}</div> : (
          <>
            {/* Census */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <Card title="Candles" big={sets.sel.length.toLocaleString()} lines={[
                `${pc(sets.sel.length, sets.all.length)} of ${sets.all.length.toLocaleString()} · ${days.toLocaleString()} sessions`,
                `${f(sets.sel.length / Math.max(1, days), 1)} per session`,
              ]} />
              <Card title="Bull · Bear · Doji" big={`${pc(counts.bull, sets.sel.length, 0)} · ${pc(counts.bear, sets.sel.length, 0)} · ${pc(counts.doji, sets.sel.length, 0)}`} lines={[
                `${counts.bull.toLocaleString()} · ${counts.bear.toLocaleString()} · ${counts.doji.toLocaleString()}`,
                `doji = body ≤ ${st.dojiPct}% of range`,
              ]} />
              <Card title="Big candles" big={counts.big.toLocaleString()} lines={[
                `${f((1000 * counts.big) / Math.max(1, sets.sel.length), 1)} per 1,000 bars · ${f(counts.big / Math.max(1, days), 2)} per session`,
                st.bigMode === 'x' ? `range ≥ ${bigValue}× mean of prior ${lookback}` : st.bigMode === 'pct' ? `range ≥ ${bigValue}% of price` : `top ${bigValue}% by range%`,
              ]} />
              <Card title={`${sizeName} · median`} big={fu(sizeDist.median, unit)} lines={[
                `IQR-mean ${fu(sizeDist.iqrMean, unit)} · mean ${fu(sizeDist.mean, unit)}`,
                `IQR ${fu(sizeDist.p25, unit)} – ${fu(sizeDist.p75, unit)} · p95 ${fu(sizeDist.p95, unit)}`,
              ]} tip="IQR-mean = mean after dropping Tukey outliers (outside Q1 − 1.5·IQR … Q3 + 1.5·IQR). Robust to freak bars; prefer it or the median over the plain mean." />
              <Card title={`Next ${horizon} bars`} big={`${pc(selOut.counts.breakout, selOut.n, 0)} BO`} lines={[
                `climax ${pc(selOut.counts.climax, selOut.n, 0)} · pause ${pc(selOut.counts.pause, selOut.n, 0)} · rev ${pc(selOut.counts.reversal, selOut.n, 0)}`,
                `baseline BO ${pc(baseOut.counts.breakout, baseOut.n, 0)} (all sizes)`,
              ]} />
            </div>

            <Section title={`${sizeName} distribution (${UNIT_LABEL[unit]})`}
              hint="All sizes under every other filter. Click a row to filter to that bucket; the outcome mix shows what came next for candles of that size.">
              <Histogram
                buckets={buckets} total={sets.noSize.length} unit={unit} outcomes={outcomes} ov={ov}
                binWidth={binWidth} onBin={w => patch({ binWidth: w })}
                selected={[st.sizeMin, st.sizeMax]}
                onPick={(lo, hi) => (st.sizeMin === lo && st.sizeMax === hi ? patch({ sizeMin: null, sizeMax: null }) : patch({ sizeMin: lo, sizeMax: hi }))}
              />
            </Section>

            <Section title={`${sizeName} distribution by year (${UNIT_LABEL[unit]})`}
              hint="Ignores the Years filter (every other filter applied, size filter ignored), so the years can be compared. Click a year to filter to it.">
              <YearDistribution m={metrics} sizeArr={sizeArr} unit={unit} sizeName={sizeName} idx={noYearSize}
                outcomes={outcomes} ov={ov} yearFrom={st.yearFrom} yearTo={st.yearTo}
                onPickYear={y => (st.yearFrom === y && st.yearTo === y ? patch({ yearFrom: null, yearTo: null }) : patch({ yearFrom: y, yearTo: y }))} />
            </Section>

            <Section title={`${sizeName} buckets by year (${UNIT_LABEL[unit]})`}
              hint="Same buckets as the histogram, every year side by side. Each cell = % of that year's candles, so each column sums to 100%. Ignores the Years filter. Click a cell to filter to that year and bucket.">
              <YearBucketMatrix m={metrics} sizeArr={sizeArr} unit={unit} idx={noYearSize} binWidth={binWidth}
                yearFrom={st.yearFrom} yearTo={st.yearTo} sizeMin={st.sizeMin} sizeMax={st.sizeMax}
                onPick={(lo, hi, y) => (st.yearFrom === y && st.yearTo === y && st.sizeMin === lo && st.sizeMax === hi
                  ? patch({ yearFrom: null, yearTo: null, sizeMin: null, sizeMax: null })
                  : patch({ yearFrom: y, yearTo: y, sizeMin: lo, sizeMax: hi }))} />
            </Section>

            <Section title="Bull vs Bear vs Doji" hint="median · IQR-mean · mean · [p25–p75] · p90 — every other filter applied. Outcome % read in the candle's direction (a doji takes the side it closed on).">
              <SplitTable
                cols={[['Bull', sets.noDir.filter(i => metrics.dir[i] === DIR_BULL)], ['Bear', sets.noDir.filter(i => metrics.dir[i] === DIR_BEAR)], ['Doji', sets.noDir.filter(i => metrics.dir[i] === DIR_DOJI)]]}
                m={metrics} unit={unit} big={big} outcomes={outcomes} ov={ov}
              />
            </Section>

            <Section title="Trend vs Range candles" hint="Same table split by the structure label at the candle — every other filter applied.">
              <SplitTable
                cols={[['Up trend', sets.noCtx.filter(i => metrics.ctx[i] === CTX_UP)], ['Down trend', sets.noCtx.filter(i => metrics.ctx[i] === CTX_DOWN)], ['Range', sets.noCtx.filter(i => metrics.ctx[i] === CTX_RANGE)]]}
                m={metrics} unit={unit} big={big} outcomes={outcomes} ov={ov}
              />
            </Section>

            <Section title="Prior run → this candle" hint="Candles grouped by how many same-colour candles came just before them. Against = this candle is the opposite colour (a reversal candle); with = same colour. Lift vs the baseline (direction + structure + year). Click a row to filter to that run length.">
              <RunTable idx={sets.noRun} m={metrics} outcomes={outcomes} ov={ov} base={baseOut}
                onPick={k => patch({ runLen: k >= 7 ? [7, null] : [k, k] })} />
            </Section>

            <Section title="Candle patterns" hint="Each candle gets the first matching pattern. Outcomes read in the candle's colour (a doji: the side it closed on). Click a row to toggle its chip.">
              <PatternTable idx={sets.noShape} m={metrics} outcomes={outcomes} ov={ov} base={baseOut} selected={st.patterns}
                onToggle={k => patch({ patterns: st.patterns.includes(k) ? st.patterns.filter(x => x !== k) : [...st.patterns, k] })} />
            </Section>

            <Section title={`Selected candles → next ${horizon} bars`}
              hint={`Selected = all filters. Baseline = direction + structure + year only, so the size / run / shape filters are what is being tested. Lift = selected − baseline (percentage points). 95% Wilson interval in brackets. ${sizeFilterOn || nRun || nShape ? '' : 'Set a size, run or shape filter to compare it against the baseline.'}`}>
              <OutcomePanel sel={selOut} base={baseOut} steps={outcomes.steps} />
            </Section>

            <Section title="After big candles" hint="Big-candle outcomes by direction × structure, against all candles of the same direction × structure (year filter applied, size and direction/structure chips ignored). Grey = fewer than 30 candles.">
              <BigMatrix m={metrics} big={big} outcomes={outcomes} idx={sets.yearOnly} ov={ov} />
            </Section>

            <Section title="By year" hint="Points grow with the index level; % of price stays comparable. Use this to check whether behaviour drifts across years.">
              <YearTable m={metrics} idx={sets.sel} big={big} outcomes={outcomes} ov={ov} />
            </Section>

            <Section title="Double tops & bottoms"
              hint="The Climax exits' double top / bottom detector with this section's own settings (Session Settings → Double Sharp Base → Stats Min Gap · Max Gap · Tol · Reversal; the trading Double Top settings are not used) over the whole history, by the year of the second top. Years filter and 'Stop at replay bar' apply; candle filters do not. Stop = beyond the higher top, target = neckline − height.">
              <DoublePatternsSection candles={candles} config={config as unknown as Record<string, unknown>} end={end}
                yearOf={yearOf} yearPass={pass.year} onReview={startReview} />
            </Section>

            <ExtraAids m={metrics} idx={sets.sel} big={big} outcomes={outcomes} ov={ov} sessionStop={st.sessionStop} />

            <Section title={`Candles (${sets.sel.length.toLocaleString()}${sets.sel.length > 500 ? ', showing 500' : ''})`} hint="Sortable. ▶ Review steps through the list on the chart in this order; ⌖ starts the review at that row.">
              <CandleList idx={sets.sel} m={metrics} big={big} outcomes={outcomes} candles={candles} onReview={startReview} />
            </Section>
          </>
        )}
      </div>
    </div>
  );
}

function quantileOf(a: Float64Array, end: number, p: number): number {
  const s = Float64Array.from(a.subarray(0, end + 1)).filter(fin).sort();
  if (!s.length) return Infinity;
  const pos = (s.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

// ── Small controls ──────────────────────────────────────────────────────────────────

function Seg({ label, value, options, onChange, tip }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; tip?: string }) {
  return (
    <label className="flex items-center gap-1.5 text-slate-600" title={tip}>
      {label}
      <select value={value} onChange={e => onChange(e.target.value)} className="border border-slate-200 rounded px-1.5 py-1 bg-white">
        {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  );
}

function Num({ label, suffix, value, def, onChange, tip }: { label: string; suffix: string; value: number | null; def: number; onChange: (v: number | null) => void; tip?: string }) {
  return (
    <label className="flex items-center gap-1.5 text-slate-600" title={tip}>
      {label}
      <NumIn value={value} placeholder={String(def)} onChange={onChange} />
      <span className="text-slate-400">{suffix}</span>
    </label>
  );
}

function NumIn({ value, placeholder, onChange }: { value: number | null; placeholder: string; onChange: (v: number | null) => void }) {
  return (
    <input
      type="number" step="any" value={value ?? ''} placeholder={placeholder}
      onChange={e => { const t = e.target.value; onChange(t === '' || !Number.isFinite(Number(t)) ? null : Number(t)); }}
      className="w-16 border border-slate-200 rounded px-1.5 py-1"
    />
  );
}

function Check({ label, value, onChange, tip }: { label: string; value: boolean; onChange: (v: boolean) => void; tip?: string }) {
  return (
    <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer" title={tip}>
      <input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Chips({ label, value, options, onChange, tip }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; tip?: string }) {
  return (
    <div className="flex items-center gap-2 flex-wrap" title={tip}>
      <span className="text-[10px] text-gray-400 uppercase tracking-wide font-medium w-20">{label}</span>
      {options.map(([k, l]) => (
        <button key={k} type="button" onClick={() => onChange(k)}
          className={`px-2.5 py-1 text-xs rounded border transition-all ${value === k ? 'bg-indigo-600 border-indigo-600 text-white font-medium' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

/**
 * Header year filter: All, one year, or a custom range (start year + optional end year).
 * Picking a start year selects just that year, unless a range is already set and its end is
 * still after the new start. "to" = end year ("only" = the start year alone).
 */
function YearPick({ years, from, to, onChange }: {
  years: number[]; from: number | null; to: number | null; onChange: (from: number | null, to: number | null) => void;
}) {
  // A filter saved with only an end year shows as starting at the first year.
  const start = from ?? (to !== null ? years[0] ?? null : null);
  const isRange = start !== null && to !== null && to > start;
  const sel = 'border border-slate-200 rounded px-1.5 py-1 bg-white';
  return (
    <span className="flex items-center gap-1" title="Years the page reads. Pick one year, or set an end year for a range. The by-year sections always show every year.">
      <span className="text-slate-500">Year</span>
      <select value={start ?? ''} className={`${sel} ${start !== null ? 'border-indigo-300 text-indigo-700 font-semibold' : ''}`}
        onChange={e => {
          if (e.target.value === '') return onChange(null, null);
          const y = Number(e.target.value);
          onChange(y, isRange && to! > y ? to : y);
        }}>
        <option value="">All</option>
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>
      {start !== null && (
        <>
          <span className="text-slate-400">to</span>
          <select value={isRange ? to! : ''} className={sel} onChange={e => onChange(start, e.target.value === '' ? start : Number(e.target.value))}>
            <option value="">only</option>
            {years.filter(y => y > start).map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </>
      )}
    </span>
  );
}

function RangeIn({ label, value, onChange, suffix }: { label: string; value: Rng; onChange: (r: Rng) => void; suffix: string }) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className={`text-[10px] uppercase tracking-wide font-medium w-20 ${rngOn(value) ? 'text-indigo-600' : 'text-gray-400'}`}>{label}</span>
      <NumIn value={value[0]} placeholder="min" onChange={v => onChange([v, value[1]])} />
      <span className="text-slate-400">to</span>
      <NumIn value={value[1]} placeholder="max" onChange={v => onChange([value[0], v])} />
      <span className="text-slate-400">{suffix}</span>
    </div>
  );
}

function FilterGroup({ title, n, tip, children }: { title: string; n: number; tip?: string; children: React.ReactNode }) {
  return (
    <div className="border border-slate-200 rounded-lg p-2 space-y-1.5 bg-slate-50/50">
      <div className="text-[11px] font-bold text-slate-600" title={tip}>
        {title} {n > 0 && <span className="ml-1 px-1.5 rounded bg-indigo-600 text-white font-normal">{n}</span>}
      </div>
      {children}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline gap-2 mb-2 flex-wrap">
        <h3 className="text-sm font-bold text-slate-700">{title}</h3>
        {hint && <span className="text-[11px] text-slate-400">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Card({ title, big, lines, tip }: { title: string; big: string; lines: string[]; tip?: string }) {
  return (
    <div className="p-4 rounded-lg border bg-white border-slate-200" title={tip}>
      <div className="text-xs font-semibold text-slate-500">{title}</div>
      <div className="text-xl font-bold text-slate-800 font-mono">{big}</div>
      {lines.map((l, i) => <div key={i} className="text-[11px] text-slate-500 mt-0.5">{l}</div>)}
    </div>
  );
}

const TH = 'p-2 text-left text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap';
const Table = ({ children }: { children: React.ReactNode }) => (
  <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg"><table className="w-full text-xs">{children}</table></div>
);

/** Stacked 100% bar of the four outcomes, fixed order, 2px surface gaps. Numbers sit next to it. */
function MixBar({ s }: { s: OutcomeSummary }) {
  if (s.n === 0) return <span className="text-slate-300">—</span>;
  return (
    <div className="flex h-3 w-40 gap-[2px] rounded overflow-hidden bg-white">
      {OUTCOMES.map(k => s.counts[k] > 0 && (
        <div key={k} style={{ width: `${(100 * s.counts[k]) / s.n}%`, background: OUTCOME_COLOR[k] }}
          title={`${OUTCOME_LABEL[k]}: ${s.counts[k]} (${pc(s.counts[k], s.n)})`} />
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex gap-3 text-[11px] text-slate-600 mb-2 flex-wrap">
      {OUTCOMES.map(k => (
        <span key={k} className="flex items-center gap-1" title={OUTCOME_TIP[k]}>
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: OUTCOME_COLOR[k] }} />{OUTCOME_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

type Ov = (idx: number[]) => number[];

// ── Sections ────────────────────────────────────────────────────────────────────────

function Histogram({ buckets, total, unit, outcomes, ov, binWidth, onBin, selected, onPick }: {
  buckets: ReturnType<typeof histogram>; total: number; unit: Unit; outcomes: OutcomeArrays; ov: Ov;
  binWidth: number; onBin: (w: number | null) => void; selected: [number | null, number | null];
  onPick: (lo: number, hi: number | null) => void;
}) {
  const maxCount = Math.max(1, ...buckets.map(b => b.idx.length));
  const cumAt: number[] = [];
  buckets.reduce((t, b, j) => (cumAt[j] = t + b.idx.length), 0);
  const dec = binWidth >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(binWidth)));
  const lbl = (v: number) => (unit === 'pct' ? `${v.toFixed(dec)}%` : unit === 'x' ? `${v.toFixed(dec)}×` : v.toFixed(dec));
  return (
    <div>
      <div className="flex items-center gap-3 text-xs text-slate-600 mb-2 flex-wrap">
        <label className="flex items-center gap-1.5">Bucket width
          <input type="number" step="any" value={binWidth} onChange={e => { const v = Number(e.target.value); onBin(v > 0 ? v : null); }} className="w-20 border border-slate-200 rounded px-1.5 py-1" />
        </label>
        <button onClick={() => onBin(null)} className="text-indigo-600 hover:underline">auto</button>
        <span className="text-slate-400">The last bucket is open-ended.</span>
        <span className="ml-auto"><Legend /></span>
      </div>
      <Table>
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>{['Bucket', 'Candles', '%', 'Cum %', '', 'Outcome mix', 'Breakout', 'Climax', 'Pause', 'Reversal', 'n'].map((h, i) => <th key={i} className={TH}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {buckets.map((b, j) => {
            const s = summarizeOutcomes(outcomes, ov(b.idx));
            const hi = fin(b.hi) ? b.hi : null;
            const isSel = selected[0] === b.lo && selected[1] === hi;
            const thin = s.n < MIN_N;
            return (
              <tr key={b.lo} onClick={() => onPick(b.lo, hi)} className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${isSel ? 'bg-indigo-50' : ''}`}>
                <td className="p-1.5 px-2 font-mono whitespace-nowrap">{lbl(b.lo)} – {hi === null ? '∞' : lbl(hi)}</td>
                <td className="p-1.5 px-2 font-mono">{b.idx.length.toLocaleString()}</td>
                <td className="p-1.5 px-2 font-mono">{pc(b.idx.length, total)}</td>
                <td className="p-1.5 px-2 font-mono text-slate-500">{pc(cumAt[j], total)}</td>
                <td className="p-1.5 px-2 w-48">
                  <div className="h-3 rounded-r bg-[#257de0]" style={{ width: `${(100 * b.idx.length) / maxCount}%`, minWidth: b.idx.length ? 2 : 0 }} />
                </td>
                <td className={`p-1.5 px-2 ${thin ? 'opacity-40' : ''}`}><MixBar s={s} /></td>
                {OUTCOMES.map(k => <td key={k} className={`p-1.5 px-2 font-mono ${thin ? 'text-slate-300' : ''}`}>{pc(s.counts[k], s.n, 0)}</td>)}
                <td className="p-1.5 px-2 font-mono text-slate-400">{s.n}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

const dline = (d: Dist, unit: Unit) =>
  d.n === 0 ? '—' : `${fu(d.median, unit)} · ${fu(d.iqrMean, unit)} · ${fu(d.mean, unit)} · [${fu(d.p25, unit)}–${fu(d.p75, unit)}] · ${fu(d.p90, unit)}`;

function SplitTable({ cols, m, unit, big, outcomes, ov }: {
  cols: [string, number[]][]; m: CandleMetrics; unit: Unit; big: Uint8Array; outcomes: OutcomeArrays; ov: Ov;
}) {
  const total = cols.reduce((t, [, idx]) => t + idx.length, 0);
  const data = cols.map(([label, idx]) => {
    let bg = 0;
    for (const i of idx) if (big[i]) bg++;
    return { label, idx, bg, out: summarizeOutcomes(outcomes, ov(idx)), brr: dist(m.brr, idx), clv: dist(m.clv, idx) };
  });
  const rows: { label: string; tip?: string; cell: (d: typeof data[number]) => React.ReactNode }[] = [
    { label: 'Candles', cell: d => `${d.idx.length.toLocaleString()} (${pc(d.idx.length, total)})` },
    { label: 'Range', tip: 'high − low', cell: d => dline(dist(arrFor(m, 'range', unit), d.idx), unit) },
    { label: 'Body', tip: '|close − open|', cell: d => dline(dist(arrFor(m, 'body', unit), d.idx), unit) },
    { label: 'Upper wick', cell: d => dline(dist(arrFor(m, 'upWick', unit), d.idx), unit) },
    { label: 'Lower wick', cell: d => dline(dist(arrFor(m, 'loWick', unit), d.idx), unit) },
    { label: 'Body ÷ range', tip: 'BRR, median · IQR-mean. High = trend bar, low = doji / spinning top.', cell: d => `${f(d.brr.median)} · ${f(d.brr.iqrMean)}` },
    { label: 'Close location', tip: 'CLV = (close − low) ÷ range, median. 1 = closed on the high.', cell: d => f(d.clv.median) },
    { label: 'Big-candle rate', cell: d => `${d.bg.toLocaleString()} (${pc(d.bg, d.idx.length, 2)})` },
    { label: 'Outcome mix', cell: d => <MixBar s={d.out} /> },
    ...OUTCOMES.map(k => ({ label: OUTCOME_LABEL[k], tip: OUTCOME_TIP[k], cell: (d: typeof data[number]) => pc(d.out.counts[k], d.out.n) })),
    { label: '1R before stop', tip: 'Entry at the candle close, stop at its opposite extreme: share reaching 1R first.', cell: d => pc(d.out.rHit[1], d.out.rN) },
  ];
  return (
    <Table>
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr><th className={TH}>Metric</th>{data.map(d => <th key={d.label} className={TH}>{d.label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.label} className="border-b border-slate-100">
            <td className="p-2 text-slate-600 whitespace-nowrap" title={r.tip}>{r.label}</td>
            {data.map(d => <td key={d.label} className="p-2 font-mono text-slate-700 whitespace-nowrap">{r.cell(d)}</td>)}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function ci(k: number, n: number) {
  const [lo, hi] = wilson(k, n);
  return n > 0 ? `[${(100 * lo).toFixed(0)}–${(100 * hi).toFixed(0)}]` : '';
}
function lift(k: number, n: number, bk: number, bn: number) {
  if (!n || !bn) return <span className="text-slate-300">—</span>;
  const d = (100 * k) / n - (100 * bk) / bn;
  return <span className={d > 0 ? 'text-green-700' : d < 0 ? 'text-red-700' : ''}>{d > 0 ? '+' : ''}{d.toFixed(1)}</span>;
}

function OutcomePanel({ sel, base, steps }: { sel: OutcomeSummary; base: OutcomeSummary; steps: number[] }) {
  const thin = sel.n < MIN_N;
  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <div className="bg-white border border-slate-200 rounded-lg p-3">
        <Legend />
        <table className="w-full text-xs">
          <thead><tr className="text-slate-400 text-[10px] uppercase"><th className="text-left">Outcome</th><th>Selected</th><th>95% CI</th><th>Baseline</th><th>Lift pp</th></tr></thead>
          <tbody className={thin ? 'text-slate-400' : ''}>
            {OUTCOMES.map(k => (
              <tr key={k} className="border-t border-slate-100" title={OUTCOME_TIP[k]}>
                <td className="py-1 flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-sm" style={{ background: OUTCOME_COLOR[k] }} />{OUTCOME_LABEL[k]}</td>
                <td className="text-center font-mono font-semibold">{pc(sel.counts[k], sel.n)}</td>
                <td className="text-center font-mono text-slate-400">{ci(sel.counts[k], sel.n)}</td>
                <td className="text-center font-mono">{pc(base.counts[k], base.n)}</td>
                <td className="text-center font-mono">{lift(sel.counts[k], sel.n, base.counts[k], base.n)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 text-slate-500"><td className="py-1">n (decided)</td><td className="text-center font-mono">{sel.n.toLocaleString()}</td><td /><td className="text-center font-mono">{base.n.toLocaleString()}</td><td /></tr>
          </tbody>
        </table>
        <div className="text-[11px] text-slate-500 mt-2">
          Bars to breakout / reversal: median <b>{f(sel.eventBar.median, 0)}</b> · mean {f(sel.eventBar.mean, 1)}
          {thin && <span className="text-amber-700"> · fewer than {MIN_N} candles — treat as anecdotal</span>}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-3">
        <div className="text-[10px] font-bold text-slate-400 uppercase mb-2" title="Close-to-close return from the candle's close, read in its direction (positive = continued).">Forward return in the candle's direction</div>
        <table className="w-full text-xs">
          <thead><tr className="text-slate-400 text-[10px] uppercase"><th className="text-left">Bars</th><th>Median %</th><th>Mean %</th><th>[p25–p75] %</th><th>Median × range</th><th>Base median %</th></tr></thead>
          <tbody>
            {steps.map((s, j) => (
              <tr key={s} className="border-t border-slate-100">
                <td className="py-1">+{s}</td>
                <td className="text-center font-mono font-semibold">{f(sel.fwdPct[j].median, 3)}</td>
                <td className="text-center font-mono">{f(sel.fwdPct[j].mean, 3)}</td>
                <td className="text-center font-mono text-slate-500">{f(sel.fwdPct[j].p25, 3)}–{f(sel.fwdPct[j].p75, 3)}</td>
                <td className="text-center font-mono">{f(sel.fwdX[j].median)}</td>
                <td className="text-center font-mono text-slate-500">{f(base.fwdPct[j].median, 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-3">
        <div className="text-[10px] font-bold text-slate-400 uppercase mb-2" title="Entry at the candle's close, stop at its opposite extreme (R = that distance). A bar touching both the stop and a target counts as stopped.">Trade it: entry at close, stop at far end</div>
        <table className="w-full text-xs">
          <thead><tr className="text-slate-400 text-[10px] uppercase"><th className="text-left">Before stop</th><th>Selected</th><th>95% CI</th><th>Baseline</th><th>Lift pp</th></tr></thead>
          <tbody>
            {R_TARGETS.map((r, j) => (
              <tr key={r} className="border-t border-slate-100">
                <td className="py-1">{r}R reached</td>
                <td className="text-center font-mono font-semibold">{pc(sel.rHit[j], sel.rN)}</td>
                <td className="text-center font-mono text-slate-400">{ci(sel.rHit[j], sel.rN)}</td>
                <td className="text-center font-mono">{pc(base.rHit[j], base.rN)}</td>
                <td className="text-center font-mono">{lift(sel.rHit[j], sel.rN, base.rHit[j], base.rN)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-100">
              <td className="py-1">Stopped in window</td>
              <td className="text-center font-mono">{pc(sel.stopped, sel.rN)}</td><td />
              <td className="text-center font-mono">{pc(base.stopped, base.rN)}</td><td />
            </tr>
          </tbody>
        </table>
        <div className="text-[11px] text-slate-500 mt-2">
          MFE median <b>{f(sel.mfeR.median)}R</b> [{f(sel.mfeR.p25)}–{f(sel.mfeR.p75)}] · MAE median <b>{f(sel.maeR.median)}R</b> · R valid on {sel.rN.toLocaleString()}
        </div>
      </div>
    </div>
  );
}

function BigMatrix({ m, big, outcomes, idx, ov }: { m: CandleMetrics; big: Uint8Array; outcomes: OutcomeArrays; idx: number[]; ov: Ov }) {
  const rows = useMemo(() => {
    const out: { label: string; n: number; s: OutcomeSummary; b: OutcomeSummary }[] = [];
    for (const [dl, dc] of [['Bull', DIR_BULL], ['Bear', DIR_BEAR]] as const) {
      for (const [cl, cc] of [['any structure', -1], ['up trend', CTX_UP], ['down trend', CTX_DOWN], ['range', CTX_RANGE]] as const) {
        const all = idx.filter(i => m.dir[i] === dc && (cc < 0 || m.ctx[i] === cc));
        const bg = all.filter(i => big[i]);
        out.push({ label: `${dl} big · ${cl}`, n: bg.length, s: summarizeOutcomes(outcomes, ov(bg)), b: summarizeOutcomes(outcomes, ov(all)) });
      }
    }
    return out;
  }, [m, big, outcomes, idx, ov]);
  return (
    <Table>
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr>{['Candle · context', 'Big', 'Outcome mix', ...OUTCOMES.map(k => OUTCOME_LABEL[k]), '1R', 'Stopped', 'Median +H %'].map((h, i) => <th key={i} className={TH}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(r => {
          const thin = r.s.n < MIN_N;
          const last = r.s.fwdPct.length - 1;
          return (
            <tr key={r.label} className={`border-b border-slate-100 ${thin ? 'text-slate-300' : ''}`}>
              <td className="p-2 whitespace-nowrap">{r.label}</td>
              <td className="p-2 font-mono">{r.n}</td>
              <td className={`p-2 ${thin ? 'opacity-40' : ''}`}><MixBar s={r.s} /></td>
              {OUTCOMES.map(k => (
                <td key={k} className="p-2 font-mono whitespace-nowrap" title={`${ci(r.s.counts[k], r.s.n)} · baseline ${pc(r.b.counts[k], r.b.n)}`}>
                  {pc(r.s.counts[k], r.s.n, 0)} <span className="text-[10px]">({lift(r.s.counts[k], r.s.n, r.b.counts[k], r.b.n)})</span>
                </td>
              ))}
              <td className="p-2 font-mono">{pc(r.s.rHit[1], r.s.rN, 0)}</td>
              <td className="p-2 font-mono">{pc(r.s.stopped, r.s.rN, 0)}</td>
              <td className="p-2 font-mono">{f(r.s.fwdPct[last]?.median, 3)}</td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

function YearTable({ m, idx, big, outcomes, ov }: { m: CandleMetrics; idx: number[]; big: Uint8Array; outcomes: OutcomeArrays; ov: Ov }) {
  const rows = useMemo(() => groupBy(idx, i => m.year[i]).map(g => {
    const bg = g.idx.filter(i => big[i]);
    let doji = 0;
    for (const i of g.idx) if (m.dir[i] === DIR_DOJI) doji++;
    return {
      year: g.key, n: g.idx.length, doji, bg: bg.length,
      pts: dist(m.rangePts, g.idx), pct: dist(m.rangePct, g.idx), body: dist(m.bodyPct, g.idx),
      out: summarizeOutcomes(outcomes, ov(g.idx)), bigOut: summarizeOutcomes(outcomes, ov(bg)),
    };
  }), [m, idx, big, outcomes, ov]);
  return (
    <Table>
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr>{['Year', 'Candles', 'Doji %', 'Range pts (median)', 'Range % (median)', 'Range % (IQR-mean)', 'Body % (median)', 'Big', 'Big / 1,000', 'Breakout (all)', 'Breakout (big)'].map(h => <th key={h} className={TH}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.year} className="border-b border-slate-100">
            <td className="p-2 font-semibold">{r.year}</td>
            <td className="p-2 font-mono">{r.n.toLocaleString()}</td>
            <td className="p-2 font-mono">{pc(r.doji, r.n)}</td>
            <td className="p-2 font-mono">{f(r.pts.median)}</td>
            <td className="p-2 font-mono">{f(r.pct.median, 3)}%</td>
            <td className="p-2 font-mono">{f(r.pct.iqrMean, 3)}%</td>
            <td className="p-2 font-mono">{f(r.body.median, 3)}%</td>
            <td className="p-2 font-mono">{r.bg}</td>
            <td className="p-2 font-mono">{f((1000 * r.bg) / Math.max(1, r.n), 1)}</td>
            <td className="p-2 font-mono">{pc(r.out.counts.breakout, r.out.n)}</td>
            <td className={`p-2 font-mono ${r.bigOut.n < MIN_N ? 'text-slate-300' : ''}`}>{pc(r.bigOut.counts.breakout, r.bigOut.n)} <span className="text-[10px] text-slate-400">n={r.bigOut.n}</span></td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function ExtraAids({ m, idx, big, outcomes, ov, sessionStop }: { m: CandleMetrics; idx: number[]; big: Uint8Array; outcomes: OutcomeArrays; ov: Ov; sessionStop: boolean }) {
  const slots = useMemo(() => groupBy(idx, i => Math.floor(m.minute[i] / 15)).map(g => {
    let bg = 0;
    for (const i of g.idx) if (big[i]) bg++;
    return { slot: g.key, n: g.idx.length, bg, pct: dist(m.rangePct, g.idx), out: summarizeOutcomes(outcomes, ov(g.idx)) };
  }), [m, idx, big, outcomes, ov]);
  const allowed = useMemo(() => { const a = new Uint8Array(m.n); for (const i of idx) a[i] = 1; return a; }, [m, idx]);
  const bullS = useMemo(() => streaks(m, allowed, DIR_BULL, 6, sessionStop), [m, allowed, sessionStop]);
  const bearS = useMemo(() => streaks(m, allowed, DIR_BEAR, 6, sessionStop), [m, allowed, sessionStop]);
  const cl = useMemo(() => clustering(big, allowed, 3), [big, allowed]);
  const maxMed = Math.max(...slots.map(s => s.pct.median || 0), 1e-9);
  const hh = (slot: number) => `${String(Math.floor(slot / 4)).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;
  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      {slots.length >= 3 && (
        <div className="xl:col-span-2">
          <Section title="Time of day (IST, 15-min slots)" hint="Where the big candles and the follow-through cluster in the session.">
            <Table>
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>{['Slot', 'Candles', 'Median range %', '', 'Big rate', 'Breakout', 'Reversal'].map((h, i) => <th key={i} className={TH}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {slots.map(s => (
                  <tr key={s.slot} className="border-b border-slate-100">
                    <td className="p-1.5 px-2 font-mono">{hh(s.slot)}</td>
                    <td className="p-1.5 px-2 font-mono">{s.n.toLocaleString()}</td>
                    <td className="p-1.5 px-2 font-mono">{f(s.pct.median, 3)}%</td>
                    <td className="p-1.5 px-2 w-40"><div className="h-2.5 rounded-r bg-[#257de0]" style={{ width: `${(100 * (s.pct.median || 0)) / maxMed}%` }} /></td>
                    <td className="p-1.5 px-2 font-mono">{pc(s.bg, s.n, 2)}</td>
                    <td className="p-1.5 px-2 font-mono">{pc(s.out.counts.breakout, s.out.n)}</td>
                    <td className="p-1.5 px-2 font-mono">{pc(s.out.counts.reversal, s.out.n)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Section>
        </div>
      )}
      <div className="space-y-4">
        <Section title="Streaks" hint="P(next bar same colour | run of exactly k).">
          <Table>
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>{['k', 'Bull → bull', 'n', 'Bear → bear', 'n'].map(h => <th key={h} className={TH}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {bullS.map((b, j) => (
                <tr key={b.k} className="border-b border-slate-100">
                  <td className="p-1.5 px-2">{b.k}</td>
                  <td className={`p-1.5 px-2 font-mono ${b.n < MIN_N ? 'text-slate-300' : ''}`}>{pc(b.cont, b.n)}</td>
                  <td className="p-1.5 px-2 font-mono text-slate-400">{b.n}</td>
                  <td className={`p-1.5 px-2 font-mono ${bearS[j].n < MIN_N ? 'text-slate-300' : ''}`}>{pc(bearS[j].cont, bearS[j].n)}</td>
                  <td className="p-1.5 px-2 font-mono text-slate-400">{bearS[j].n}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>
        <Section title="Volatility clustering">
          <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1">
            <div>Another big candle within 3 bars of a big candle: <b>{pc(cl.afterBig, cl.nBig)}</b> <span className="text-slate-400">{ci(cl.afterBig, cl.nBig)} n={cl.nBig}</span></div>
            <div>…of any candle (base rate): <b>{pc(cl.afterAny, cl.nAll, 2)}</b></div>
            <div className="text-slate-400">A ratio well above 1 means big bars come in clusters: widen stops / expect more after the first.</div>
          </div>
        </Section>
      </div>
    </div>
  );
}

type ListSort = 'time' | 'rangePct' | 'rangeX' | 'bodyPct' | 'brr' | 'fwd' | 'mfe' | 'run' | 'runPct' | 'maePct' | 'mfePct' | 'ev';

function SortTh({ l, k, cur, onSort }: { l: string; k: ListSort; cur: ListSort; onSort: (k: ListSort) => void }) {
  return (
    <th className={`${TH} cursor-pointer hover:bg-slate-100`} onClick={() => onSort(k)}>
      <span className="inline-flex items-center gap-1">{l}<ArrowUpDown size={10} className={cur === k ? 'text-indigo-500' : 'opacity-20'} /></span>
    </th>
  );
}

function CandleList({ idx, m, big, outcomes, candles, onReview }: {
  idx: number[]; m: CandleMetrics; big: Uint8Array; outcomes: OutcomeArrays; candles: { timestamp: number }[];
  onReview: (list: number[], startAt: number, labelOf: (i: number) => string) => void;
}) {
  const verdicts = useChartReviewStore(s => s.verdicts);
  const reviewTs = useChartReviewStore(s => (s.active ? s.items[s.pos]?.timestamp : undefined));
  const clearVerdicts = useChartReviewStore(s => s.clearVerdicts);
  const [sort, setSort] = useState<ListSort>('time');
  const [desc, setDesc] = useState(true);
  const last = outcomes.steps.length - 1;
  const rows = useMemo(() => {
    const val = (i: number) => {
      const v = sort === 'time' ? i : sort === 'rangePct' ? m.rangePct[i] : sort === 'rangeX' ? m.rangeX[i] : sort === 'bodyPct' ? m.bodyPct[i]
        : sort === 'brr' ? m.brr[i] : sort === 'fwd' ? outcomes.fwdPct[last][i] : sort === 'run' ? m.runLen[i] : sort === 'runPct' ? m.runPct[i]
        : sort === 'maePct' ? outcomes.maePct[i] : sort === 'mfePct' ? outcomes.mfePct[i]
        : sort === 'ev' ? (outcomes.outcome[i] === 0 || outcomes.outcome[i] === 3 ? outcomes.eventBar[i] : NaN) : outcomes.mfeR[i];
      return fin(v) ? v : -Infinity;
    };
    return [...idx].sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b)));
  }, [idx, sort, desc, m, outcomes, last]);
  const sorted = rows;
  const shown = useMemo(() => sorted.slice(0, 500), [sorted]);
  const tally = useMemo(() => tallyVerdicts(verdicts, sorted.map(i => candles[i]?.timestamp)), [verdicts, sorted, candles]);
  const onSort = (k: ListSort) => { if (k === sort) setDesc(d => !d); else { setSort(k); setDesc(true); } };
  const dirName = ['Bull', 'Bear', 'Doji'];
  const ctxName = (c: number) => (c === CTX_UP ? 'up' : c === CTX_DOWN ? 'down' : c === CTX_RANGE ? 'range' : '—');
  const labelOf = (i: number) => {
    const oc = outcomes.outcome[i];
    return [
      `${dirName[m.dir[i]]}${big[i] ? ' BIG' : ''}`,
      PATTERN_LABEL[PATTERNS[m.pattern[i]]],
      ctxName(m.ctx[i]),
      oc === OUTCOME_NONE ? null : OUTCOME_LABEL[OUTCOMES[oc]],
    ].filter(Boolean).join(' · ');
  };
  return (
    <div className="space-y-2">
    <div className="flex items-center gap-3 text-xs flex-wrap">
      <button
        onClick={() => onReview(sorted, sorted[0], labelOf)}
        disabled={sorted.length === 0}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40"
        title="Step through every candle in this list on the chart, in the current sort order"
      ><Play size={12} /> Review all {sorted.length.toLocaleString()} on chart</button>
      <span className="font-mono" title="Verdicts given in chart review, for the candles in this list">
        <span className="text-green-700">✓ {tally.good}</span>{' '}<span className="text-red-700">✗ {tally.bad}</span>
        <span className="text-slate-400"> · {(sorted.length - tally.good - tally.bad).toLocaleString()} unreviewed</span>
      </span>
      {(tally.good + tally.bad) > 0 && (
        <button onClick={() => { if (window.confirm('Clear all ✓/✗ verdicts?')) clearVerdicts(); }} className="text-slate-400 hover:text-slate-600 underline">clear verdicts</button>
      )}
    </div>
    <Table>
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr>
          <SortTh l="Time" k="time" cur={sort} onSort={onSort} />
          <th className={TH}>Candle</th><th className={TH}>Pattern</th><th className={TH}>Structure</th>
          <SortTh l="Prior run" k="run" cur={sort} onSort={onSort} /><SortTh l="Run %" k="runPct" cur={sort} onSort={onSort} /><th className={TH}>Range pts</th>
          <SortTh l="Range %" k="rangePct" cur={sort} onSort={onSort} /><SortTh l="× avg" k="rangeX" cur={sort} onSort={onSort} /><SortTh l="Body %" k="bodyPct" cur={sort} onSort={onSort} /><SortTh l="Body ÷ range" k="brr" cur={sort} onSort={onSort} />
          <th className={TH}>Outcome</th><SortTh l="After" k="ev" cur={sort} onSort={onSort} />
          <SortTh l="Reversal %" k="maePct" cur={sort} onSort={onSort} /><SortTh l="Run-up %" k="mfePct" cur={sort} onSort={onSort} />
          <SortTh l={`+${outcomes.horizon} %`} k="fwd" cur={sort} onSort={onSort} /><SortTh l="MFE R" k="mfe" cur={sort} onSort={onSort} /><th className={TH}>✓/✗</th><th className={TH} />
        </tr>
      </thead>
      <tbody>
        {shown.map(i => {
          const oc = outcomes.outcome[i];
          const ts = candles[i]?.timestamp;
          const vd = verdicts[ts];
          return (
            <tr key={i} id={`review-row-${ts}`} className={`border-b border-slate-100 ${ts === reviewTs ? 'bg-amber-100' : 'hover:bg-slate-50'}`}>
              <td className="p-1.5 px-2 whitespace-nowrap">{formatTimestamp(candles[i]?.timestamp)}</td>
              <td className={`p-1.5 px-2 font-semibold ${m.dir[i] === DIR_BULL ? 'text-green-700' : m.dir[i] === DIR_BEAR ? 'text-red-700' : 'text-slate-500'}`}>
                {dirName[m.dir[i]]}{big[i] ? <span className="ml-1 text-[9px] px-1 rounded bg-slate-200 text-slate-700">BIG</span> : null}
              </td>
              <td className="p-1.5 px-2 whitespace-nowrap text-slate-600">{PATTERN_LABEL[PATTERNS[m.pattern[i]]]}</td>
              <td className="p-1.5 px-2">{ctxName(m.ctx[i])}</td>
              <td className="p-1.5 px-2 whitespace-nowrap">{m.runLen[i] > 0 ? <span className={m.runDir[i] === DIR_BULL ? 'text-green-700' : 'text-red-700'}>{m.runLen[i]} {m.runDir[i] === DIR_BULL ? 'bull' : 'bear'}</span> : <span className="text-slate-300">—</span>}</td>
              <td className="p-1.5 px-2 font-mono">{m.runLen[i] > 0 ? f(m.runPct[i], 3) : ''}</td>
              <td className="p-1.5 px-2 font-mono">{f(m.rangePts[i])}</td>
              <td className="p-1.5 px-2 font-mono">{f(m.rangePct[i], 3)}</td>
              <td className="p-1.5 px-2 font-mono">{f(m.rangeX[i])}</td>
              <td className="p-1.5 px-2 font-mono">{f(m.bodyPct[i], 3)}</td>
              <td className="p-1.5 px-2 font-mono">{f(m.brr[i])}</td>
              <td className="p-1.5 px-2 whitespace-nowrap">
                {oc === OUTCOME_NONE ? <span className="text-slate-300">—</span> : (
                  <span className="inline-flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-sm" style={{ background: OUTCOME_COLOR[OUTCOMES[oc]] }} />{OUTCOME_LABEL[OUTCOMES[oc]]}</span>
                )}
              </td>
              <td className="p-1.5 px-2 font-mono text-slate-500">{oc === 0 || oc === 3 ? `${outcomes.eventBar[i]} bars` : ''}</td>
              <td className="p-1.5 px-2 font-mono">{f(outcomes.maePct[i], 3)}</td>
              <td className="p-1.5 px-2 font-mono">{f(outcomes.mfePct[i], 3)}</td>
              <td className="p-1.5 px-2 font-mono">{f(outcomes.fwdPct[last][i], 3)}</td>
              <td className="p-1.5 px-2 font-mono">{f(outcomes.mfeR[i])}</td>
              <td className="p-1.5 px-2 font-semibold">{vd === 'good' ? <span className="text-green-700">✓</span> : vd === 'bad' ? <span className="text-red-700">✗</span> : ''}</td>
              <td className="p-1.5 px-2">
                <button onClick={() => onReview(sorted, i, labelOf)} title="Review on chart from this candle" className="text-indigo-600 hover:text-indigo-800"><Crosshair size={14} /></button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
    </div>
  );
}

// ── Pattern tables ──────────────────────────────────────────────────────────────────

/** Outcome-% cell with its lift vs the baseline and the CI in the tooltip. Greyed under MIN_N. */
function PctLift({ s, b, k }: { s: OutcomeSummary; b: OutcomeSummary; k: Outcome }) {
  return (
    <td className={`p-1.5 px-2 font-mono whitespace-nowrap ${s.n < MIN_N ? 'text-slate-300' : ''}`} title={`${ci(s.counts[k], s.n)} · baseline ${pc(b.counts[k], b.n)}`}>
      {pc(s.counts[k], s.n, 0)} <span className="text-[10px]">({lift(s.counts[k], s.n, b.counts[k], b.n)})</span>
    </td>
  );
}

function RunTable({ idx, m, outcomes, ov, base, onPick }: {
  idx: number[]; m: CandleMetrics; outcomes: OutcomeArrays; ov: Ov; base: OutcomeSummary; onPick: (k: number) => void;
}) {
  const rows = useMemo(() => {
    const ks = [1, 2, 3, 4, 5, 6, 7];
    return ks.map(k => {
      const inK = idx.filter(i => (k === 7 ? m.runLen[i] >= 7 : m.runLen[i] === k));
      const against = inK.filter(i => m.dir[i] !== DIR_DOJI && m.runDir[i] !== m.dir[i]);
      const withRun = inK.filter(i => m.runDir[i] === m.dir[i]);
      return {
        k, against: summarizeOutcomes(outcomes, ov(against)), withRun: summarizeOutcomes(outcomes, ov(withRun)),
        nA: against.length, nW: withRun.length, runPct: dist(m.runPct, inK),
      };
    });
  }, [idx, m, outcomes, ov]);
  const head = ['Run', 'Median run %', 'Against: n', 'Mix', 'Breakout', 'Reversal', 'With: n', 'Mix', 'Breakout', 'Reversal'];
  return (
    <div>
      <Legend />
      <Table>
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>{head.map((h, i) => <th key={i} className={`${TH} ${i === 2 || i === 6 ? 'border-l border-slate-200' : ''}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.k} onClick={() => onPick(r.k)} className="border-b border-slate-100 cursor-pointer hover:bg-slate-50">
              <td className="p-1.5 px-2 whitespace-nowrap">{r.k === 7 ? '7+' : r.k} candle{r.k > 1 ? 's' : ''}</td>
              <td className="p-1.5 px-2 font-mono">{f(r.runPct.median, 3)}%</td>
              <td className="p-1.5 px-2 font-mono border-l border-slate-200">{r.nA.toLocaleString()}</td>
              <td className={`p-1.5 px-2 ${r.against.n < MIN_N ? 'opacity-40' : ''}`}><MixBar s={r.against} /></td>
              <PctLift s={r.against} b={base} k="breakout" />
              <PctLift s={r.against} b={base} k="reversal" />
              <td className="p-1.5 px-2 font-mono border-l border-slate-200">{r.nW.toLocaleString()}</td>
              <td className={`p-1.5 px-2 ${r.withRun.n < MIN_N ? 'opacity-40' : ''}`}><MixBar s={r.withRun} /></td>
              <PctLift s={r.withRun} b={base} k="breakout" />
              <PctLift s={r.withRun} b={base} k="reversal" />
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function PatternTable({ idx, m, outcomes, ov, base, selected, onToggle }: {
  idx: number[]; m: CandleMetrics; outcomes: OutcomeArrays; ov: Ov; base: OutcomeSummary;
  selected: PatternKey[]; onToggle: (k: PatternKey) => void;
}) {
  const rows = useMemo(() => PATTERNS.map((k, p) => {
    const ids = idx.filter(i => m.pattern[i] === p);
    const o = ov(ids);
    return { k, n: ids.length, s: summarizeOutcomes(outcomes, o), mae: dist(outcomes.maePct, o), mfe: dist(outcomes.mfePct, o) };
  }), [idx, m, outcomes, ov]);
  return (
    <Table>
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr>{['Pattern', 'Candles', '% of set', 'Mix', 'Breakout', 'Climax', 'Pause', 'Reversal', '1R', 'Median reversal %', 'Median run-up %'].map(h => <th key={h} className={TH}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.k} onClick={() => onToggle(r.k)} title={PATTERN_TIP[r.k]}
            className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${selected.includes(r.k) ? 'bg-indigo-50' : ''}`}>
            <td className="p-1.5 px-2 whitespace-nowrap">{PATTERN_LABEL[r.k]}</td>
            <td className="p-1.5 px-2 font-mono">{r.n.toLocaleString()}</td>
            <td className="p-1.5 px-2 font-mono">{pc(r.n, idx.length)}</td>
            <td className={`p-1.5 px-2 ${r.s.n < MIN_N ? 'opacity-40' : ''}`}><MixBar s={r.s} /></td>
            {OUTCOMES.map(k => <PctLift key={k} s={r.s} b={base} k={k} />)}
            <td className="p-1.5 px-2 font-mono">{pc(r.s.rHit[1], r.s.rN, 0)}</td>
            <td className="p-1.5 px-2 font-mono">{f(r.mae.median, 3)}</td>
            <td className="p-1.5 px-2 font-mono">{f(r.mfe.median, 3)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
