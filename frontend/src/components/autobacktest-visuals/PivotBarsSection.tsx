// "Pivot Bars" card in Session Settings — every setting that changes the pivot list, in one place.
// The legacy pivot inputs (Min Pivot Gap, Swing-Break, R1 Close Loc / Min Range / Range Avg Bars,
// Rejection Pivot) are moved here unchanged from the Instrumentation Lookbacks card.

import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { CardShell } from './CardShell';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

const numInput = 'w-12 px-1.5 py-1 text-xs border rounded text-center';

export function PivotBarsSection({ config, onChange }: Props) {
  return (
    <CardShell title="Pivot Bars" subtitle="Everything that changes the pivot list">
      {/* ── Legacy pivot settings (moved here unchanged) ── */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] text-gray-500" title="Minimum bars between two pivots of the SAME type. A qualifying signal closer than this to the last pivot of the same type is dropped (the first one is kept), so a single impulse can't print an LL and then an HL on adjacent bars. Raise it for a sparser structure skeleton. 1 = off (legacy).">Min Pivot Gap</span>
          <input
            type="number" min={1} max={10} value={config.minPivotGapBars ?? 2}
            onChange={e => onChange({ minPivotGapBars: Number(e.target.value) })}
            className={numInput}
          />
        </div>
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] text-gray-500" title="Swing-break pivot: bull, bull, then ONE bear bar that CLOSES below both bull lows is a swing-high pivot (mirror: bear, bear, bull closing above both highs = swing-low pivot) — but only if one of those 3 bars holds the highest high (lowest low) of the N bars before the pattern, so mid-leg / range / doji patterns don't count. 0 = off (legacy).">Swing-Break Pivot</span>
          <input
            type="number" min={0} max={50} value={config.pivotSwingBreakBars ?? 0}
            onChange={e => onChange({ pivotSwingBreakBars: Number(e.target.value) })}
            className={numInput}
          />
        </div>
        {([
          ['pivotMinCloseLocPct', 'Pivot Close Loc %', 0, 90, 0, 'Pivot quality R1 (all pattern bars, legacy): a bull bar must close at least this % of its range above its low (bear: below its high). Pin bars against the push (long wick, close at the wrong end) become neutral. 0 = off.'],
          ['pivotMinRangePct', 'Pivot Min Range %', 0, 100, 0, 'Pivot quality R1 (all pattern bars, legacy): a pattern bar\'s range must be at least this % of the average range of the previous "Pivot Range Avg Bars" bars. Tiny bars become neutral. Scales with volatility, not price. 0 = off.'],
          ['pivotRangeAvgBars', 'Pivot Range Avg Bars', 5, 100, 20, 'Window (bars) for the average range used by Pivot Min Range %.'],
        ] as const).map(([key, label, min, max, def, tip]) => (
          <div key={key} className="flex items-center justify-between gap-1">
            <span className="text-[10px] text-gray-500" title={tip}>{label}</span>
            <input
              type="number" min={min} max={max} value={config[key] ?? def}
              onChange={e => onChange({ [key]: Number(e.target.value) })}
              className={numInput}
            />
          </div>
        ))}
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] text-gray-500" title="Pivot quality R3: after a pivot, if price swings the other way and then a strong bar (passing the R1 settings) closes beyond every bar since that swing's extreme, emit the missed pivot at that bar, priced at the rejected extreme. Catches rounded tops/bottoms the 3-bar pattern misses. Validate on net P&L: a similar break-pivot idea lowered P&L before.">Rejection Pivot</span>
          <input
            type="checkbox" checked={config.pivotRejectionBreak ?? false}
            onChange={e => onChange({ pivotRejectionBreak: e.target.checked })}
          />
        </div>
      </div>

    </CardShell>
  );
}
