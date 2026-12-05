import { useMemo, useState } from 'react';
import { Crosshair, Play } from 'lucide-react';
import type { Candle } from '../../types';
import type { ReviewOverlay } from '../../stores/chartReviewStore';
import { formatTimestamp } from '../../utils/formatters';
import { findDoublePatterns, summarizeDoubles, type DoublePattern, type DoubleSummary } from '../../utils/candleStats/doublePatterns';

// Candle Statistics → "Double tops & bottoms". Patterns from utils/candleStats/doublePatterns
// (the Climax exits' findDoubleTop + Session Settings → Double Top Gap / Max Gap / Tol /
// Reversal) and what happened after them. Read-only.

const MIN_N = 30;
const TH = 'p-2 text-left text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap';
const LIST_MAX = 300;
type KindF = 'all' | 'top' | 'bottom';
type SharpF = 'all' | 'sharp' | 'not';

const fin = (v: number) => Number.isFinite(v);
const pc = (k: number, n: number) => (n > 0 ? `${((100 * k) / n).toFixed(0)}%` : '—');
const f = (v: number, d = 2) => (fin(v) ? v.toFixed(d) : '—');

interface Props {
  candles: Candle[];
  config: Record<string, unknown>;
  /** Last bar that may be read (replay bar with "Stop at replay bar" on). */
  end: number;
  /** Year of each bar and the page's Years filter. */
  yearOf: (i: number) => number;
  yearPass: (i: number) => boolean;
  onReview: (list: number[], startAt: number, labelOf: (i: number) => string, overlayOf?: (i: number) => ReviewOverlay | undefined) => void;
}

export function DoublePatternsSection({ candles, config, end, yearOf, yearPass, onReview }: Props) {
  const [kind, setKind] = useState<KindF>('all');
  // One pattern per first top: keep only the earliest second top for each (kind, top 1), so the
  // tables stop counting the same first top several times.
  const [onePerFirst, setOnePerFirst] = useState(false);
  // Filter by the Double Sharp Base verdict of the first top / bottom (Session Settings → Double
  // Sharp Base). 'sharp' / 'not' drop patterns with no verdict (too few bars for the baseline).
  const [sharpF, setSharpF] = useState<SharpF>('all');
  const { patterns, settings } = useMemo(() => findDoublePatterns(candles, config, end), [candles, config, end]);

  // Sibling groups: every pattern (all years, ignoring the toggle) sharing a kind + first top,
  // ordered by second top. #k in the UI = position in this group.
  const groups = useMemo(() => {
    const g = new Map<string, DoublePattern[]>();
    for (const p of patterns) { const k = `${p.kind}:${p.top1}`; let a = g.get(k); if (!a) g.set(k, a = []); a.push(p); }
    for (const a of g.values()) a.sort((x, y) => x.top2 - y.top2);
    return g;
  }, [patterns]);
  const groupOf = (p: DoublePattern) => groups.get(`${p.kind}:${p.top1}`) ?? [p];

  // Other same-kind patterns overlapping [top 1, top 2] in time (siblings included).
  const overlaps = useMemo(() => {
    const out = new Map<DoublePattern, number>();
    for (const kd of ['top', 'bottom'] as const) {
      const ps = patterns.filter(p => p.kind === kd).sort((a, b) => a.top1 - b.top1);
      for (let a = 0; a < ps.length; a++) {
        let n = 0;
        for (let b = 0; b < ps.length; b++) {
          if (ps[b].top1 > ps[a].top2) break;          // sorted by top1: nothing later overlaps
          if (b !== a && ps[b].top2 >= ps[a].top1) n++;
        }
        out.set(ps[a], n);
      }
    }
    return out;
  }, [patterns]);

  const pool = useMemo(() => (onePerFirst ? [...groups.values()].map(g => g[0]) : patterns), [onePerFirst, groups, patterns]);
  // Before the Sharp base filter — the Sharp vs Not sharp rows compare both halves of this.
  const inYearsAll = useMemo(() => pool.filter(p => yearPass(p.top2)), [pool, yearPass]);
  const inYears = useMemo(() => (sharpF === 'all' ? inYearsAll
    : inYearsAll.filter(p => p.sharp === (sharpF === 'sharp'))), [inYearsAll, sharpF]);
  const shown = useMemo(() => (kind === 'all' ? inYears : inYears.filter(p => p.kind === kind)), [inYears, kind]);

  const kindRows = useMemo(() => {
    const ofKind = kind === 'all' ? inYearsAll : inYearsAll.filter(p => p.kind === kind);
    const tag = kind === 'all' ? '' : kind === 'top' ? ' (tops)' : ' (bottoms)';
    return [
      ['Double tops', summarizeDoubles(inYears.filter(p => p.kind === 'top'))],
      ['Double bottoms', summarizeDoubles(inYears.filter(p => p.kind === 'bottom'))],
      ['Both', summarizeDoubles(inYears)],
      [`Sharp base${tag}`, summarizeDoubles(ofKind.filter(p => p.sharp === true))],
      [`Not sharp${tag}`, summarizeDoubles(ofKind.filter(p => p.sharp === false))],
    ] as [string, DoubleSummary][];
  }, [inYears, inYearsAll, kind]);

  const yearRows = useMemo(() => {
    const g = new Map<number, DoublePattern[]>();
    for (const p of shown) { const y = yearOf(p.top2); let a = g.get(y); if (!a) g.set(y, a = []); a.push(p); }
    return [...g.entries()].sort((a, b) => a[0] - b[0]).map(([y, ps]) => [String(y), summarizeDoubles(ps)] as [string, DoubleSummary]);
  }, [shown, yearOf]);

  const list = useMemo(() => [...shown].sort((a, b) => b.top2 - a.top2), [shown]);
  const byTop2 = useMemo(() => new Map(list.map(p => [p.top2, p])), [list]);
  const labelOf = (i: number) => {
    const p = byTop2.get(i);
    if (!p) return 'Double top / bottom';
    const g = groupOf(p);
    const tag = p.kind === 'top' ? 'T' : 'B';
    const shared = g.length > 1 ? ` · ${tag}1 shared by ${g.length} patterns (this is #${g.indexOf(p) + 1})` : '';
    const sharp = p.sharp === null ? '' : ` · ${tag}1 ${p.sharp ? 'sharp' : 'not sharp'} (L ${p.leftCloses} / R ${p.rightCloses} closes within ${f(p.bandPct ?? NaN)}%, mid ${f(p.midPct ?? NaN, 0)}%, neck ${f(p.heightBands ?? NaN, 1)}× band)`;
    return `Double ${p.kind} · ${p.stage}${p.result ? ` → ${p.result}` : ''} · height ${f(p.heightPct)}%${sharp}${shared}`;
  };
  // Chart drawings per pattern: T1 / T2 (B1 / B2) marks and the neckline from top 1 to the bar
  // that confirmed / broke the pattern (to top 2 while still pending). Sibling patterns on the
  // same first top are drawn faint: their second top (#k) and their neckline.
  const overlayOf = (i: number): ReviewOverlay | undefined => {
    const p = byTop2.get(i);
    if (!p) return undefined;
    const ts = (k: number) => candles[Math.max(0, Math.min(candles.length - 1, k))].timestamp;
    const top = p.kind === 'top';
    const color = top ? '#be123c' : '#047857';
    const tag = top ? 'T' : 'B';
    const g = groupOf(p);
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
  };
  const review = (startAt: number) => onReview(list.map(p => p.top2), startAt, labelOf, overlayOf);
  const time = (i: number) => (i >= 0 && candles[i] ? formatTimestamp(candles[i].timestamp) : '—');

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap text-xs">
        <div className="flex gap-1">
          {([['all', 'All'], ['top', 'Tops'], ['bottom', 'Bottoms']] as [KindF, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setKind(k)}
              className={`px-2.5 py-1 rounded border ${kind === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{l}</button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-slate-600 cursor-pointer"
          title="Many patterns share their first top / bottom (one B1 paired with several later B2s). On: keep only the earliest second top for each first top, so the tables count each first top once. The chart review still shows the siblings faintly.">
          <input type="checkbox" checked={onePerFirst} onChange={e => setOnePerFirst(e.target.checked)} />
          One per first top
        </label>
        <div className="flex gap-1 items-center"
          title="Double Sharp Base of the first top / bottom: few bars CLOSE near its price on either side (Session Settings → Double Sharp Base). Sharp / Not sharp filter the tables, the list and the chart review; patterns with no verdict (too few bars before the first top) are left out of both. The Sharp base / Not sharp rows always compare both.">
          <span className="text-slate-500">Base:</span>
          {([['all', 'All'], ['sharp', 'Sharp'], ['not', 'Not sharp']] as [SharpF, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setSharpF(k)}
              className={`px-2.5 py-1 rounded border ${sharpF === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{l}</button>
          ))}
        </div>
        <span className="text-slate-400" title="Session Settings → Double Sharp Base → Stats Min Gap / Max Gap / Tol / Reversal. This section only: the Double Top Gap / Max Gap / Tol / Reversal settings (Instrumentation Lookbacks) are for trading and are not used here.">
          Session Settings: gap {settings.minGap}–{settings.maxGap} bars · tol {settings.tolFrac} × height · strong reversal {settings.reversalFrac} × depth
        </span>
      </div>

      <SummaryTable first="Kind" rows={kindRows} />
      <SummaryTable first="Year" rows={yearRows} />

      <div className="flex items-center gap-3 text-xs">
        <button onClick={() => review(list[0]?.top2 ?? -1)} disabled={list.length === 0}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white disabled:opacity-40"
          title="Step through every pattern in this list on the chart (newest first); each stop is the second top / bottom">
          <Play size={12} /> Review all {list.length.toLocaleString()} on chart
        </button>
        <span className="text-slate-400">Newest first{list.length > LIST_MAX ? `, showing ${LIST_MAX}` : ''}.</span>
      </div>
      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg max-h-[420px] overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
            <tr>
              {['', 'Kind', 'Top / bottom 1', 'Top / bottom 2', 'Gap'].map(h => <th key={h} className={TH}>{h}</th>)}
              <th className={TH} title="How many patterns (all years) share this first top / bottom, and this pattern's place among them by second top (#1 = earliest)">Same 1st</th>
              <th className={TH} title="Other patterns of the same kind (all years) whose span overlaps this one's first → second top">Overlaps</th>
              <th className={TH} title="Double Sharp Base of the first top / bottom: bars CLOSING within the band of its price, left (before) · right (after, up to the neck bar) · mid (% of all bars between the two tops) · neck distance in bands. ✓ = passes Max Left / Max Right closes, Max Mid Closes % and Min Height × Band">Sharp L · R · mid · neck</th>
              {['Prices (1 · 2 · neck)', 'Height', 'Tol used', 'Stage', 'Strong rev.', 'Result', 'MFE'].map(h => <th key={h} className={TH}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, LIST_MAX).map(p => (
              <tr key={`${p.kind}-${p.top2}`} className="border-b border-slate-100">
                <td className="p-2"><button onClick={() => review(p.top2)} title="Review on chart from this pattern" className="text-indigo-600 hover:text-indigo-800"><Crosshair size={14} /></button></td>
                <td className={`p-2 font-semibold ${p.kind === 'top' ? 'text-rose-700' : 'text-emerald-700'}`}>{p.kind === 'top' ? 'Top' : 'Bottom'}</td>
                <td className="p-2 font-mono whitespace-nowrap">{time(p.top1)}</td>
                <td className="p-2 font-mono whitespace-nowrap">{time(p.top2)}</td>
                <td className="p-2 font-mono">{p.top2 - p.top1}</td>
                <td className="p-2 font-mono">{(() => { const g = groupOf(p); return g.length > 1 ? <span>{g.length} <span className="text-slate-400">#{g.indexOf(p) + 1}</span></span> : <span className="text-slate-300">1</span>; })()}</td>
                <td className={`p-2 font-mono ${(overlaps.get(p) ?? 0) === 0 ? 'text-slate-300' : ''}`}>{overlaps.get(p) ?? 0}</td>
                <td className="p-2 font-mono whitespace-nowrap" title={p.bandPct !== null ? `band ${f(p.bandPct)}%` : 'not enough bars before the first top for the average range'}>
                  {p.sharp === null ? <span className="text-slate-300">—</span>
                    : <span className={p.sharp ? 'text-emerald-700' : 'text-slate-500'}>{p.leftCloses} · {p.rightCloses} · {f(p.midPct ?? NaN, 0)}% · {f(p.heightBands ?? NaN, 1)}×{p.sharp ? ' ✓' : ''}</span>}
                </td>
                <td className="p-2 font-mono whitespace-nowrap">{f(p.price1)} · {f(p.price2)} · {f(p.neck)}</td>
                <td className="p-2 font-mono">{f(p.heightPct)}%</td>
                <td className="p-2 font-mono">{f(p.tolUsed)}</td>
                <td className="p-2 whitespace-nowrap">{p.stage}{p.stageBar >= 0 ? <span className="text-slate-400"> +{p.stageBar - p.top2}</span> : ''}</td>
                <td className="p-2">{p.strongBar >= 0 ? <span>yes <span className="text-slate-400">+{p.strongBar - p.top2}</span></span> : <span className="text-slate-300">no</span>}</td>
                <td className={`p-2 whitespace-nowrap ${p.result === 'target' ? 'text-emerald-700' : p.result === 'failed' ? 'text-rose-700' : 'text-slate-500'}`}>
                  {p.result ?? <span className="text-slate-300">—</span>}{p.resultBar >= 0 ? <span className="text-slate-400"> +{p.resultBar - p.stageBar}</span> : ''}
                </td>
                <td className="p-2 font-mono">{fin(p.mfeR) ? `${f(p.mfeR)}R` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SummaryTable({ first, rows }: { first: string; rows: [string, DoubleSummary][] }) {
  return (
    <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th className={TH}>{first}</th>
            <th className={TH}>Patterns</th>
            <th className={TH} title="A close beyond the neckline before any bar went beyond the second top">Confirmed</th>
            <th className={TH} title="A bar went beyond the second top before the neckline broke — not a double top after all">Broken</th>
            <th className={TH} title="A bar closing against the pattern that retraced ≥ Double Top Reversal of the way to the neck (what the Climax exits and the Double Top Guard act on)">Strong rev.</th>
            <th className={TH} title="Of confirmed (excluding cut): reached the measured move (neck − height) before going back beyond the higher top">→ Target</th>
            <th className={TH} title="Of confirmed (excluding cut): went back beyond the higher top first">→ Failed</th>
            <th className={TH} title="Of confirmed (excluding cut): neither within Max Gap bars">→ Open</th>
            <th className={TH} title="Median bars from the second top to the neckline close">Bars to confirm</th>
            <th className={TH} title="Median bars from the confirm close to target / failure">Bars to result</th>
            <th className={TH} title="Median height (higher top → neck) as % of the neck">Height</th>
            <th className={TH} title="Median bars between the two tops">Gap</th>
            <th className={TH} title="Median best move toward the target, in R (R = confirm close → higher top)">MFE</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, s]) => {
            const dec = s.target + s.failed + s.open;
            const grey = dec < MIN_N ? 'text-slate-300' : '';
            return (
              <tr key={label} className="border-b border-slate-100">
                <td className="p-2 font-semibold">{label}</td>
                <td className="p-2 font-mono">{s.n.toLocaleString()}</td>
                <td className="p-2 font-mono">{pc(s.confirmed, s.n)} <span className="text-[10px] text-slate-400">{s.confirmed}</span></td>
                <td className="p-2 font-mono">{pc(s.broken, s.n)}</td>
                <td className="p-2 font-mono">{pc(s.strong, s.n)}</td>
                <td className={`p-2 font-mono ${grey}`}>{pc(s.target, dec)}</td>
                <td className={`p-2 font-mono ${grey}`}>{pc(s.failed, dec)}</td>
                <td className={`p-2 font-mono ${grey}`}>{pc(s.open, dec)}{s.cut ? <span className="text-[10px] text-slate-400"> +{s.cut} cut</span> : ''}</td>
                <td className="p-2 font-mono">{f(s.barsToConfirm, 0)}</td>
                <td className="p-2 font-mono">{f(s.barsToResult, 0)}</td>
                <td className="p-2 font-mono">{f(s.heightPct)}%</td>
                <td className="p-2 font-mono">{f(s.gap, 0)}</td>
                <td className="p-2 font-mono">{fin(s.mfeR) ? `${f(s.mfeR)}R` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
