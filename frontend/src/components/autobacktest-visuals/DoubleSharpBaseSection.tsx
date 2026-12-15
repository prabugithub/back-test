// "Double Sharp Base" card in Session Settings — settings of strategies/doubleSharpBase.ts:
// was the first bottom (top) of a double bottom (top) a sharp V-reversal or a range pivot?
// Read by Candle Statistics → Double Patterns and the Sharp Double Retest exit hook
// (strategies/exits/doubleSharpRetest.ts: all fields except Stats Reversal).

import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_SHARP_BASE } from '../../strategies/doubleSharpBase';
import { DEFAULT_CLIMAX_EXIT } from '../../strategies/exits/climax';
import { DEFAULT_STATS_MIN_GAP } from '../../utils/candleStats/doublePatterns';
import { DEFAULT_SHARP_RETEST } from '../../strategies/exits/doubleSharpRetest';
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
  ['sharpBaseMaxGap', 'Stats Max Gap', 10, 5000, 1, DEFAULT_CLIMAX_EXIT.doubleTopMaxGap, 'Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: most bars between the two bottoms/tops — how far back the first one is searched. Used instead of Double Top Max Gap (Climax exits, Double Top Guard). Raised to Stats Min Gap if below it.'],
  ['sharpBaseTolFrac', 'Stats Tol', 0.05, 1, 0.05, DEFAULT_CLIMAX_EXIT.doubleTopTolFrac, 'Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: how far apart the two bottoms/tops may be and still count as the same level, as a fraction of the pattern height (lower bottom to neck). The exit fires on the first bar after the neck that comes within this of the first bottom/top. Used instead of Double Top Tol (Climax exits, Double Top Guard).'],
  ['sharpBaseReversalFrac', 'Stats Reversal', 0.1, 1.5, 0.1, DEFAULT_CLIMAX_EXIT.doubleTopReversalFrac, 'Candle Statistics → Double tops & bottoms only (the Sharp Double Retest exit does not read it): a "strong reversal" is a bar closing away from the second bottom/top that has retraced this fraction of the way to the neck. Used instead of Double Top Reversal, which is only for trading. 1 = neckline.'],
  // Sharp Double Retest exit only (strategies/exits/doubleSharpRetest.ts) — Candle Stats ignores these.
  ['sharpRetestRevBodyMult', 'Exit Rev Body ×', 0, 20, 0.5, DEFAULT_SHARP_RETEST.revBodyMult, 'Sharp Double Retest exit only (Candle Stats ignores it): B1 / T1 must have reversed strongly. Strong if the bar right after it is a reversal bar (bull after a bottom, bear after a top) whose body is at least this × the average bar range (Avg Range Bars before B1) — OR the 2-bar rule (Exit Rev 2-Bar ×) passes. 0 = this rule off.'],
  ['sharpRetestRev2BarMult', 'Exit Rev 2-Bar ×', 0, 40, 0.5, DEFAULT_SHARP_RETEST.rev2BarMult, 'Sharp Double Retest exit only (Candle Stats ignores it): strong if the close two bars after B1 is at least this × the average bar range above B1\'s low (below T1\'s high) — OR the body rule passes. 0 = this rule off; both 0 = no strong-reversal check.'],
  ['sharpRetestMinProfitR', 'Exit Min Profit R', 0, 50, 0.5, DEFAULT_SHARP_RETEST.minProfitR, 'Sharp Double Retest exit only: at the retest of a sharp B1 / T1, book the trade only if its open profit is at least this many R (R = initial risk, entry → stop before any trail). Smaller winners keep running. 0 = any profit.'],
] as const;

export function DoubleSharpBaseSection({ config, onChange }: Props) {
  return (
    <CardShell title="Double Sharp Base" subtitle="First bottom/top must be a sharp reversal (Candle Stats, Sharp Double Retest exit)">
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
          <span className="text-[10px] text-gray-500" title="Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: fewest bars between the two bottoms/tops. Both always use this, never Double Top Gap; Double Top Gap (Instrumentation Lookbacks) is for the Climax exits and the Double Top Guard. Minimum 2.">Stats Min Gap</span>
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
