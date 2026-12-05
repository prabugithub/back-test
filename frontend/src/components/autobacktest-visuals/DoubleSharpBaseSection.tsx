// "Double Sharp Base" card in Session Settings — settings of strategies/doubleSharpBase.ts:
// was the first bottom (top) of a double bottom (top) a sharp V-reversal or a range pivot?
// Read today by Candle Statistics → Double Patterns only.

import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_SHARP_BASE } from '../../strategies/doubleSharpBase';
import { DEFAULT_CLIMAX_EXIT } from '../../strategies/exits/climax';
import { DEFAULT_STATS_MIN_GAP } from '../../utils/candleStats/doublePatterns';
import { CardShell } from './CardShell';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

const numInput = 'w-12 px-1.5 py-1 text-xs border rounded text-center';
const d = DEFAULT_SHARP_BASE;

const FIELDS = [
  ['sharpBaseAvgBars', 'Avg Range Bars', 5, 1000, 1, d.avgBars, 'Bars before the first bottom/top used for the average bar range, as % of close.'],
  ['sharpBaseBandMult', 'Band × Avg', 0.5, 20, 0.5, d.bandMult, 'Near-pivot band = average range % × this, set for 5-minute bars (0.1% avg range × 3 = a 0.3% band). Other timeframes are scaled automatically by √(5 ÷ bar minutes) — × 0.58 on 15-minute, × 0.29 on 1-hour — so the band stays about the same price distance. A close inside the band of the pivot price counts as "near".'],
  ['sharpBaseLeftBars', 'Left Bars', 1, 1000, 1, d.leftBars, 'Bars before the first bottom/top that are checked for near closes.'],
  ['sharpBaseRightBars', 'Right Bars', 1, 1000, 1, d.rightBars, 'Bars after the first bottom/top that are checked for near closes. Stops at the neck bar, so the drop into the second bottom is not counted.'],
  ['sharpBaseMaxLeft', 'Max Left Closes', 0, 1000, 1, d.maxLeft, 'Sharp base: at most this many near closes on the left.'],
  ['sharpBaseMaxRight', 'Max Right Closes', 0, 1000, 1, d.maxRight, 'Sharp base: at most this many near closes on the right.'],
  ['sharpBaseMaxMidPct', 'Max Mid Closes %', 0, 100, 5, d.maxMidPct, 'Sharp base: at most this % of ALL bars between the two bottoms/tops may close inside the band of the first one. The window is the pattern itself, so a quick early neck followed by a long drift near the first bottom fails. 100 = off.'],
  ['sharpBaseMinHeightBand', 'Min Height × Band', 0, 50, 0.5, d.minHeightBand, 'Sharp base: the neck must be at least this many bands away from the first bottom/top (neck − low for a bottom). A neck within about one band never really left the zone. 0 = off.'],
  // Pattern detection for Candle Stats — used instead of Double Top Max Gap / Tol / Reversal
  // (Instrumentation Lookbacks), which stay for trading only.
  ['sharpBaseMaxGap', 'Stats Max Gap', 10, 5000, 1, DEFAULT_CLIMAX_EXIT.doubleTopMaxGap, 'Candle Statistics → Double tops & bottoms: most bars between the two bottoms/tops — how far back the first one is searched. Used instead of Double Top Max Gap, which is only for trading. Raised to Stats Min Gap if below it.'],
  ['sharpBaseTolFrac', 'Stats Tol', 0.05, 1, 0.05, DEFAULT_CLIMAX_EXIT.doubleTopTolFrac, 'Candle Statistics → Double tops & bottoms: how far apart the two bottoms/tops may be and still count as the same level, as a fraction of the pattern height (lower bottom to neck). Used instead of Double Top Tol, which is only for trading.'],
  ['sharpBaseReversalFrac', 'Stats Reversal', 0.1, 1.5, 0.1, DEFAULT_CLIMAX_EXIT.doubleTopReversalFrac, 'Candle Statistics → Double tops & bottoms: a "strong reversal" is a bar closing away from the second bottom/top that has retraced this fraction of the way to the neck. Used instead of Double Top Reversal, which is only for trading. 1 = neckline.'],
] as const;

export function DoubleSharpBaseSection({ config, onChange }: Props) {
  return (
    <CardShell title="Double Sharp Base" subtitle="First bottom/top must be a sharp reversal (Candle Stats)">
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {FIELDS.map(([key, label, min, max, step, def, tip]) => (
          <div key={key} className="flex items-center justify-between gap-1">
            <span className="text-[10px] text-gray-500" title={tip}>{label}</span>
            <input
              type="number" min={min} max={max} step={step} value={config[key] ?? def}
              onChange={e => onChange({ [key]: Number(e.target.value) })}
              className={numInput}
            />
          </div>
        ))}
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] text-gray-500" title="Candle Statistics → Double tops & bottoms: fewest bars between the two bottoms/tops. Candle Stats always uses this, never Double Top Gap; Double Top Gap (Instrumentation Lookbacks) is only for trading — the Climax exits and the Double Top Guard. Minimum 2.">Stats Min Gap</span>
          <input
            type="number" min={2} max={1000} value={config.sharpBaseMinGap ?? DEFAULT_STATS_MIN_GAP}
            onChange={e => onChange({ sharpBaseMinGap: Number(e.target.value) })}
            className={numInput}
          />
        </div>
      </div>
    </CardShell>
  );
}
