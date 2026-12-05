import { useMemo, useState } from 'react';
import { groupBy, histogram, type CandleMetrics } from '../../utils/candleStats';

// Candle Statistics → "<Size> buckets by year". The same buckets as the main histogram (rows) for
// every year at once (columns): each cell = share of THAT year's candles in the bucket, so every
// column sums to 100% and years of different length compare fairly. Ignores the Years filter.
// Read-only; clicking a cell sets the Years + Size filters to that year and bucket.

type Unit = 'pct' | 'x' | 'pts';

const MIN_N = 30;
const TH = 'px-1 text-slate-400 font-semibold whitespace-nowrap';
// Sequential blue ramp, light → dark (same as YearDistribution).
const RAMP = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];
const fin = (v: number) => Number.isFinite(v);

interface Props {
  m: CandleMetrics;
  sizeArr: Float64Array;
  unit: Unit;
  /** Candles under every filter EXCEPT years and size. */
  idx: number[];
  binWidth: number;
  yearFrom: number | null; yearTo: number | null;
  sizeMin: number | null; sizeMax: number | null;
  onPick: (lo: number, hi: number | null, year: number) => void;
}

export function YearBucketMatrix({ m, sizeArr, unit, idx, binWidth, yearFrom, yearTo, sizeMin, sizeMax, onPick }: Props) {
  const [cum, setCum] = useState(false);

  const data = useMemo(() => {
    const buckets = histogram(sizeArr, idx, binWidth, 40);
    const years = groupBy(idx, i => m.year[i]).map(g => ({ year: g.key, n: g.idx.length }));
    const col = new Map(years.map((y, k) => [y.year, k]));
    // counts[bucket][yearCol]
    const counts = buckets.map(b => {
      const c = new Array<number>(years.length).fill(0);
      for (const i of b.idx) c[col.get(m.year[i])!]++;
      return c;
    });
    const total = buckets.reduce((t, b) => t + b.idx.length, 0);
    return { buckets, years, counts, total };
  }, [sizeArr, idx, binWidth, m]);

  const { buckets, years, counts, total } = data;
  if (buckets.length === 0 || years.length === 0) return <div className="text-xs text-slate-400">No candles under the current filters.</div>;

  // share[bucket][col] (col 0 = All, then years), as % — plain or cumulative down the column.
  const ns = [total, ...years.map(y => y.n)];
  const raw = buckets.map((b, j) => [b.idx.length, ...counts[j]]);
  const running = ns.map(() => 0);
  const cumRaw = raw.map(r => r.map((c, k) => (running[k] += c)));
  const share = (j: number, k: number) => (ns[k] > 0 ? (100 * (cum ? cumRaw[j][k] : raw[j][k])) / ns[k] : NaN);

  // Global colour domain over year cells with enough candles.
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < buckets.length; j++) for (let k = 0; k <= years.length; k++) {
    if (ns[k] < MIN_N) continue;
    const v = share(j, k); if (!fin(v)) continue;
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const tOf = (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 0.5);
  const color = (v: number) => RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.round(tOf(v) * (RAMP.length - 1))))];

  const dec = binWidth >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(binWidth)));
  const lbl = (v: number) => (unit === 'pct' ? `${v.toFixed(dec)}%` : unit === 'x' ? `${v.toFixed(dec)}×` : v.toFixed(dec));
  const yearSel = (y: number) => yearFrom === y && yearTo === y;

  return (
    <div>
      <div className="flex items-center gap-3 text-xs text-slate-600 mb-2 flex-wrap">
        <div className="flex rounded border border-slate-200 overflow-hidden">
          {([['%', false], ['Cum %', true]] as const).map(([t, v]) => (
            <button key={t} onClick={() => setCum(v)} className={`px-2 py-0.5 ${cum === v ? 'bg-indigo-600 text-white' : 'bg-white hover:bg-slate-50'}`}>{t}</button>
          ))}
        </div>
        <span className="text-slate-400">Bucket width follows the histogram above. Tip: Unit = × removes each year's volatility level, leaving only the shape.</span>
      </div>
      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg p-2">
        <table className="text-[10px] border-separate" style={{ borderSpacing: 2 }}>
          <thead>
            <tr>
              <th className={`${TH} text-left`}>Bucket</th>
              <th className={TH}>All</th>
              {years.map(y => <th key={y.year} className={`${TH} ${yearSel(y.year) ? 'text-indigo-700' : ''}`} title={`${y.n.toLocaleString()} candles`}>{y.year}</th>)}
            </tr>
          </thead>
          <tbody>
            {buckets.map((b, j) => {
              const bHi = fin(b.hi) ? b.hi : null;
              const rowSel = sizeMin === b.lo && sizeMax === bHi;
              const range = `${lbl(b.lo)} – ${bHi === null ? '∞' : lbl(bHi)}`;
              return (
                <tr key={b.lo}>
                  <td className={`px-1 font-mono whitespace-nowrap ${rowSel ? 'text-indigo-700 font-semibold' : 'text-slate-600'}`}>{range}</td>
                  {ns.map((n, k) => {
                    const v = share(j, k);
                    const ok = n >= MIN_N && fin(v);
                    const year = k === 0 ? null : years[k - 1].year;
                    const sel = year !== null && rowSel && yearSel(year);
                    const tip = `${year ?? 'All years'} · ${range} — ${raw[j][k].toLocaleString()} candles · ${(100 * raw[j][k] / (n || 1)).toFixed(1)}% (cum ${(100 * cumRaw[j][k] / (n || 1)).toFixed(1)}%)${ok ? '' : ' · too few candles, not coloured'}`;
                    return (
                      <td key={k} title={year === null ? tip : `${tip}\nClick to filter to this year and bucket`}
                        onClick={year === null ? undefined : () => onPick(b.lo, bHi, year)}
                        className={`px-1 py-0.5 text-center font-mono rounded-sm min-w-[42px] ${year === null ? '' : 'cursor-pointer'} ${sel ? 'ring-2 ring-indigo-500' : ''} ${k === 0 ? 'border-r-2 border-white' : ''}`}
                        style={ok ? { background: color(v), color: tOf(v) > 0.55 ? '#ffffff' : '#1e293b' } : { background: '#f8fafc', color: '#cbd5e1' }}>
                        {fin(v) && raw[j][k] + (cum ? cumRaw[j][k] : 0) > 0 ? v.toFixed(1) : ''}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-400">
        <span>{fin(lo) ? `${lo.toFixed(1)}%` : ''}</span>
        <div className="flex h-2 w-40 rounded-sm overflow-hidden">{RAMP.map(c => <div key={c} className="flex-1" style={{ background: c }} />)}</div>
        <span>{fin(hi) ? `${hi.toFixed(1)}%` : ''}</span>
        <span>· % of each year's candles{cum ? ', cumulative' : ''}</span>
      </div>
    </div>
  );
}
