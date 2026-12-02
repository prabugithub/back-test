import { useMemo } from 'react';
import { dist, groupBy, summarizeOutcomes, type CandleMetrics, type OutcomeArrays } from '../../utils/candleStats';

// Candle Statistics → "Size distribution by year". Compares the size distribution across years
// (level AND shape) and within the year (month × year, time-of-day × year), ignoring the Years
// filter so every year is on screen. Read-only.

type Unit = 'pct' | 'x' | 'pts';
type Ov = (idx: number[]) => number[];

const MIN_N = 30;
const TH = 'p-2 text-left text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Sequential blue ramp, light → dark (steps 100…700 of the reference palette).
const RAMP = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];

const fin = (v: number) => Number.isFinite(v);
function fu(v: number, unit: Unit) {
  if (!fin(v)) return '—';
  return unit === 'pct' ? `${v.toFixed(3)}%` : unit === 'x' ? `${v.toFixed(2)}×` : v.toFixed(2);
}
const pc = (k: number, n: number) => (n > 0 ? `${((100 * k) / n).toFixed(0)}%` : '—');
const monthOf = (day: number) => new Date(day * 86400000).getUTCMonth();

interface Props {
  m: CandleMetrics;
  /** Size values in the page's unit / measure. */
  sizeArr: Float64Array;
  unit: Unit;
  sizeName: string;
  /** Candles under every filter EXCEPT years and size. */
  idx: number[];
  outcomes: OutcomeArrays;
  ov: Ov;
  yearFrom: number | null; yearTo: number | null;
  onPickYear: (y: number) => void;
}

export function YearDistribution({ m, sizeArr, unit, sizeName, idx, outcomes, ov, yearFrom, yearTo, onPickYear }: Props) {
  const all = useMemo(() => dist(sizeArr, idx), [sizeArr, idx]);
  const groups = useMemo(() => groupBy(idx, i => m.year[i]), [idx, m]);
  const rows = useMemo(() => groups.map(g => ({
    year: g.key, d: dist(sizeArr, g.idx), out: summarizeOutcomes(outcomes, ov(g.idx)),
  })), [groups, sizeArr, outcomes, ov]);

  // Box-plot scale shared by every row: 0 … the largest p95.
  const scaleMax = Math.max(...rows.map(r => r.d.p95).filter(fin), 0) || 1;
  const inSel = (y: number) => (yearFrom !== null || yearTo !== null) && (yearFrom === null || y >= yearFrom) && (yearTo === null || y <= yearTo);

  // Month × year: median size.
  const monthGrid = useMemo(() => groups.map(g => {
    const byM: number[][] = Array.from({ length: 12 }, () => []);
    for (const i of g.idx) byM[monthOf(m.day[i])].push(i);
    return { year: g.key, cells: byM.map(ix => ({ n: ix.length, v: ix.length ? dist(sizeArr, ix).median : NaN })) };
  }), [groups, m, sizeArr]);

  // Time of day × year: slot median ÷ that year's median — the SHAPE of the day, level removed.
  const slotGrid = useMemo(() => {
    const slotKeys = [...new Set(idx.map(i => Math.floor(m.minute[i] / 15)))].sort((a, b) => a - b);
    const rowsOut = groups.map(g => {
      const yMed = dist(sizeArr, g.idx).median;
      const bySlot = new Map<number, number[]>();
      for (const i of g.idx) { const s = Math.floor(m.minute[i] / 15); let a = bySlot.get(s); if (!a) bySlot.set(s, a = []); a.push(i); }
      return {
        year: g.key, yMed,
        cells: slotKeys.map(s => { const ix = bySlot.get(s) ?? []; const med = ix.length ? dist(sizeArr, ix).median : NaN; return { n: ix.length, v: med / yMed, med }; }),
      };
    });
    return { slotKeys, rows: rowsOut };
  }, [groups, idx, m, sizeArr]);

  if (rows.length === 0) return <div className="text-xs text-slate-400">No candles under the current filters.</div>;

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {['Year', 'Candles', 'p25', 'Median', 'p75', 'p95'].map(h => <th key={h} className={TH}>{h}</th>)}
              <th className={TH} title="Box = p25–p75, tick = median, whisker to p95. Same scale for every year.">Spread (0 → {fu(scaleMax, unit)})</th>
              <th className={TH} title="Median ÷ the all-years median — the volatility LEVEL of the year">Level</th>
              <th className={TH} title="p25 ÷ median and p95 ÷ median — the SHAPE of the distribution with the level removed. Same numbers year to year = same shape, just rescaled">p25/med · p95/med</th>
              <th className={TH}>Breakout</th>
              <th className={TH}>Reversal</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-200 bg-slate-50/60">
              <td className="p-2 font-semibold text-slate-500">All</td>
              <td className="p-2 font-mono">{all.n.toLocaleString()}</td>
              <td className="p-2 font-mono">{fu(all.p25, unit)}</td>
              <td className="p-2 font-mono font-semibold">{fu(all.median, unit)}</td>
              <td className="p-2 font-mono">{fu(all.p75, unit)}</td>
              <td className="p-2 font-mono">{fu(all.p95, unit)}</td>
              <td className="p-2"><BoxBar d={all} max={scaleMax} /></td>
              <td className="p-2 font-mono">1.00</td>
              <td className="p-2 font-mono">{(all.p25 / all.median).toFixed(2)} · {(all.p95 / all.median).toFixed(2)}</td>
              <td className="p-2" />
              <td className="p-2" />
            </tr>
            {rows.map(r => (
              <tr key={r.year} onClick={() => onPickYear(r.year)} title="Click to set the Years filter to this year"
                className={`border-b border-slate-100 cursor-pointer hover:bg-indigo-50/50 ${inSel(r.year) ? 'bg-indigo-50' : ''}`}>
                <td className={`p-2 font-semibold ${inSel(r.year) ? 'text-indigo-700' : ''}`}>{r.year}</td>
                <td className="p-2 font-mono">{r.d.n.toLocaleString()}</td>
                <td className="p-2 font-mono">{fu(r.d.p25, unit)}</td>
                <td className="p-2 font-mono font-semibold">{fu(r.d.median, unit)}</td>
                <td className="p-2 font-mono">{fu(r.d.p75, unit)}</td>
                <td className="p-2 font-mono">{fu(r.d.p95, unit)}</td>
                <td className="p-2"><BoxBar d={r.d} max={scaleMax} /></td>
                <td className="p-2 font-mono">{(r.d.median / all.median).toFixed(2)}</td>
                <td className="p-2 font-mono">{(r.d.p25 / r.d.median).toFixed(2)} · {(r.d.p95 / r.d.median).toFixed(2)}</td>
                <td className={`p-2 font-mono ${r.out.n < MIN_N ? 'text-slate-300' : ''}`}>{pc(r.out.counts.breakout, r.out.n)}</td>
                <td className={`p-2 font-mono ${r.out.n < MIN_N ? 'text-slate-300' : ''}`}>{pc(r.out.counts.reversal, r.out.n)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Heat
        title={`Median ${sizeName.toLowerCase()} by month`}
        hint="Within-year pattern. Darker = bigger candles. Compare down a column: a month that is dark in only one year is that year's event, not seasonality."
        cols={MONTHS}
        rows={monthGrid.map(r => ({ year: r.year, cells: r.cells.map(c => ({ n: c.n, v: c.v, label: fu(c.v, unit), tip: `median ${fu(c.v, unit)} · ${c.n} candles` })) }))}
        cellLabel={(c) => (unit === 'pct' ? c.v.toFixed(3) : unit === 'x' ? c.v.toFixed(2) : c.v.toFixed(1))}
      />

      <Heat
        title="Time of day ÷ year median"
        hint="Each slot's median ÷ that year's median: the shape of the session with the year's volatility level removed. 1.00 = an average bar for that year. A column that lightens over the years = that time of day has gone quiet."
        cols={slotGrid.slotKeys.map(s => `${String(Math.floor(s / 4)).padStart(2, '0')}:${String((s % 4) * 15).padStart(2, '0')}`)}
        rows={slotGrid.rows.map(r => ({ year: r.year, cells: r.cells.map(c => ({ n: c.n, v: c.v, label: c.v.toFixed(2), tip: `slot median ${fu(c.med, unit)} · year median ${fu(r.yMed, unit)} · ${c.n} candles` })) }))}
        cellLabel={(c) => c.v.toFixed(2)}
      />
    </div>
  );
}

function BoxBar({ d, max }: { d: { p25: number; median: number; p75: number; p95: number }; max: number }) {
  if (!fin(d.median)) return <span className="text-slate-300">—</span>;
  const x = (v: number) => `${Math.max(0, Math.min(100, (100 * v) / max))}%`;
  return (
    <div className="relative h-3 w-48" title={`p25 ${d.p25.toFixed(3)} · median ${d.median.toFixed(3)} · p75 ${d.p75.toFixed(3)} · p95 ${d.p95.toFixed(3)}`}>
      <div className="absolute top-1/2 h-px bg-slate-300" style={{ left: x(d.p75), width: `calc(${x(d.p95)} - ${x(d.p75)})` }} />
      <div className="absolute top-0 h-3 rounded-sm" style={{ left: x(d.p25), width: `calc(${x(d.p75)} - ${x(d.p25)})`, background: '#84b9f3' }} />
      <div className="absolute top-[-1px] h-[14px] w-[2px] bg-[#0e3d7e]" style={{ left: x(d.median) }} />
    </div>
  );
}

interface HeatCell { n: number; v: number; label: string; tip: string }

function Heat({ title, hint, cols, rows, cellLabel }: {
  title: string; hint: string; cols: string[];
  rows: { year: number; cells: HeatCell[] }[];
  cellLabel: (c: HeatCell) => string;
}) {
  // Colour domain from the cells with enough candles (min → max, linear onto the ramp).
  const vals = rows.flatMap(r => r.cells.filter(c => c.n >= MIN_N && fin(c.v)).map(c => c.v));
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const color = (v: number) => {
    const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    return RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.round(t * (RAMP.length - 1))))];
  };
  const dark = (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 0) > 0.55;
  return (
    <div>
      <div className="flex items-baseline gap-2 mb-1 flex-wrap">
        <span className="text-xs font-bold text-slate-600">{title}</span>
        <span className="text-[11px] text-slate-400">{hint}</span>
      </div>
      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg p-2">
        <table className="text-[10px] border-separate" style={{ borderSpacing: 2 }}>
          <thead>
            <tr><th className="px-1 text-left text-slate-400 font-semibold">Year</th>{cols.map(c => <th key={c} className="px-1 text-slate-400 font-semibold whitespace-nowrap">{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.year}>
                <td className="px-1 font-semibold text-slate-600">{r.year}</td>
                {r.cells.map((c, k) => {
                  const ok = c.n >= MIN_N && fin(c.v);
                  return (
                    <td key={k} title={`${r.year} · ${cols[k]} — ${c.tip}${ok ? '' : ' (too few candles, not coloured)'}`}
                      className="px-1 py-0.5 text-center font-mono rounded-sm min-w-[42px]"
                      style={ok ? { background: color(c.v), color: dark(c.v) ? '#ffffff' : '#1e293b' } : { background: '#f8fafc', color: '#cbd5e1' }}>
                      {c.n > 0 && fin(c.v) ? cellLabel(c) : ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-400">
        <span>{fin(lo) ? lo.toFixed(3) : ''}</span>
        <div className="flex h-2 w-40 rounded-sm overflow-hidden">{RAMP.map(c => <div key={c} className="flex-1" style={{ background: c }} />)}</div>
        <span>{fin(hi) ? hi.toFixed(3) : ''}</span>
      </div>
    </div>
  );
}
