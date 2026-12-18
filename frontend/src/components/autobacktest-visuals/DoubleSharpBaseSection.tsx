// "Double Sharp Base" card in Session Settings — settings of strategies/doubleSharpBase.ts:
// was the first bottom (top) of a double bottom (top) a sharp V-reversal or a range pivot?
// Read by Candle Statistics → Double Patterns and the Sharp Double Retest exit hook
// (strategies/exits/doubleSharpRetest.ts: all fields except Stats Reversal).
//
// Layout: a schematic double bottom (DoubleBottomDiagram) with every setting drawn where it acts,
// then the fields in three groups — Pattern / Sharp first bottom / Exit. Each field's marker
// (A1, B3 …) is drawn next to its element; hovering either highlights the other.
// Config keys, defaults and ranges are unchanged.

import { useState } from 'react';
import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_SHARP_BASE } from '../../strategies/doubleSharpBase';
import { DEFAULT_CLIMAX_EXIT } from '../../strategies/exits/climax';
import { DEFAULT_STATS_MIN_GAP } from '../../utils/candleStats/doublePatterns';
import { DEFAULT_SHARP_RETEST } from '../../strategies/exits/doubleSharpRetest';
import { CardShell } from './CardShell';
import { DoubleBottomDiagram, type DbPartId } from './DoubleBottomDiagram';
import { SettingGroup } from './SettingGroup';
import { GROUP_COLORS } from './groupColors';
import { SettingField } from './SettingField';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

const d = DEFAULT_SHARP_BASE;

type Key = keyof AutoBacktestConfig;
/** [config key, label, min, max, step, default, tooltip, diagram part, marker] */
type Field = readonly [Key, string, number, number, number, number, string, DbPartId, string];

const PATTERN: readonly Field[] = [
  ['sharpBaseMinGap', 'Stats Min Gap', 2, 1000, 1, DEFAULT_STATS_MIN_GAP, 'Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: fewest bars between the two bottoms/tops. Both always use this, never Double Top Gap; Double Top Gap (Climax Exits card) is for the Climax exits and the Double Top Guard. Minimum 2.', 'gap', 'A1'],
  ['sharpBaseMaxGap', 'Stats Max Gap', 10, 5000, 1, DEFAULT_CLIMAX_EXIT.doubleTopMaxGap, 'Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: most bars between the two bottoms/tops — how far back the first one is searched. Used instead of Double Top Max Gap (Climax exits, Double Top Guard). Raised to Stats Min Gap if below it.', 'gap', 'A2'],
  ['sharpBaseTolFrac', 'Stats Tol', 0.05, 1, 0.05, DEFAULT_CLIMAX_EXIT.doubleTopTolFrac, 'Candle Statistics → Double tops & bottoms and the Sharp Double Retest exit: how far apart the two bottoms/tops may be and still count as the same level, as a fraction of the pattern height (lower bottom to neck). The exit fires on the first bar after the neck that comes within this of the first bottom/top. Used instead of Double Top Tol (Climax exits, Double Top Guard).', 'tol', 'A3'],
  ['sharpBaseReversalFrac', 'Stats Reversal', 0.1, 1.5, 0.1, DEFAULT_CLIMAX_EXIT.doubleTopReversalFrac, 'Candle Statistics → Double tops & bottoms only (the Sharp Double Retest exit does not read it): a "strong reversal" is a bar closing away from the second bottom/top that has retraced this fraction of the way to the neck. Used instead of Double Top Reversal, which is only for trading. 1 = neckline.', 'reversal', 'A4'],
];

const SHARP: readonly Field[] = [
  ['sharpBaseAvgBars', 'Avg Range Bars', 5, 1000, 1, d.avgBars, 'Bars before the first bottom/top used for the average bar range, as % of close.', 'avg', 'B1'],
  ['sharpBaseBandMult', 'Band × Avg', 0.5, 20, 0.5, d.bandMult, 'Near-pivot band = average range % × this, set for 5-minute bars (0.1% avg range × 3 = a 0.3% band). Other timeframes are scaled automatically by √(5 ÷ bar minutes) — × 0.58 on 15-minute, × 0.29 on 1-hour — so the band stays about the same price distance. A close inside the band of the pivot price counts as "near".', 'band', 'B2'],
  ['sharpBaseLeftBars', 'Left Bars', 1, 1000, 1, d.leftBars, 'Bars before the first bottom/top that are checked for near closes.', 'left', 'B3'],
  ['sharpBaseMaxLeft', 'Max Left Closes', 0, 1000, 1, d.maxLeft, 'Sharp base: at most this many near closes on the left.', 'left', 'B4'],
  ['sharpBaseRightBars', 'Right Bars', 1, 1000, 1, d.rightBars, 'Bars after the first bottom/top that are checked for near closes. Stops at the neck bar, so the drop into the second bottom is not counted.', 'right', 'B5'],
  ['sharpBaseMaxRight', 'Max Right Closes', 0, 1000, 1, d.maxRight, 'Sharp base: at most this many near closes on the right.', 'right', 'B6'],
  ['sharpBaseMaxMidPct', 'Max Mid Closes %', 0, 100, 5, d.maxMidPct, 'Sharp base: at most this % of ALL bars between the two bottoms/tops may close inside the band of the first one. The window is the pattern itself, so a quick early neck followed by a long drift near the first bottom fails. 100 = off.', 'mid', 'B7'],
  ['sharpBaseMinHeightBand', 'Min Height × Band', 0, 50, 0.5, d.minHeightBand, 'Sharp base: the neck must be at least this many bands away from the first bottom/top (neck − low for a bottom). A neck within about one band never really left the zone. 0 = off.', 'height', 'B8'],
];

// Sharp Double Retest exit only (strategies/exits/doubleSharpRetest.ts) — Candle Stats ignores these.
const EXIT: readonly Field[] = [
  ['sharpRetestRevBodyMult', 'Exit Rev Body ×', 0, 20, 0.5, DEFAULT_SHARP_RETEST.revBodyMult, 'Sharp Double Retest exit only (Candle Stats ignores it): B1 / T1 must have reversed strongly. Strong if the bar right after it is a reversal bar (bull after a bottom, bear after a top) whose body is at least this × the average bar range (Avg Range Bars before B1) — OR the 2-bar rule (Exit Rev 2-Bar ×) passes. 0 = this rule off.', 'body', 'C1'],
  ['sharpRetestRev2BarMult', 'Exit Rev 2-Bar ×', 0, 40, 0.5, DEFAULT_SHARP_RETEST.rev2BarMult, 'Sharp Double Retest exit only (Candle Stats ignores it): strong if the close two bars after B1 is at least this × the average bar range above B1\'s low (below T1\'s high) — OR the body rule passes. 0 = this rule off; both 0 = no strong-reversal check.', 'twoBar', 'C2'],
  ['sharpRetestMinProfitR', 'Exit Min Profit R', 0, 50, 0.5, DEFAULT_SHARP_RETEST.minProfitR, 'Sharp Double Retest exit only: at the retest of a sharp B1 / T1, book the trade only if its open profit is at least this many R (R = initial risk, entry → stop before any trail). Smaller winners keep running. 0 = any profit.', 'profit', 'C3'],
];

const ALL = [...PATTERN, ...SHARP, ...EXIT];

export function DoubleSharpBaseSection({ config, onChange }: Props) {
  const [active, setActive] = useState<DbPartId | null>(null);
  const val = (f: Field) => (config[f[0]] as number | undefined) ?? f[5];
  const get = (key: Key) => val(ALL.find(f => f[0] === key)!);

  const marks: Partial<Record<DbPartId, string>> = {};
  for (const f of ALL) marks[f[7]] = marks[f[7]] ? `${marks[f[7]]}/${f[8]}` : f[8];

  const field = (f: Field, color: string) => (
    <SettingField
      key={f[0]} label={f[1]} min={f[2]} max={f[3]} step={f[4]} value={val(f)} tip={f[6]}
      onChange={n => onChange({ [f[0]]: n })}
      mark={f[8]} color={color} active={active === f[7]}
      onHover={on => setActive(on ? f[7] : null)}
    />
  );

  const minGap = get('sharpBaseMinGap'), maxGap = get('sharpBaseMaxGap');
  const midPct = get('sharpBaseMaxMidPct'), minH = get('sharpBaseMinHeightBand');
  const body = get('sharpRetestRevBodyMult'), two = get('sharpRetestRev2BarMult'), minR = get('sharpRetestMinProfitR');
  const hovered = active ? ALL.filter(f => f[7] === active) : [];

  return (
    <CardShell title="Double Sharp Base" subtitle="First bottom/top must be a sharp reversal (Candle Stats, Sharp Double Retest exit)">
      <div className="rounded-lg bg-slate-50 border border-slate-100 px-1 pt-1">
        <DoubleBottomDiagram
          groups={['pattern', 'sharp', 'exit']} active={active} onHover={setActive} marks={marks}
          v={{
            minGap, maxGap, tolFrac: get('sharpBaseTolFrac'), reversalFrac: get('sharpBaseReversalFrac'),
            avgBars: get('sharpBaseAvgBars'), bandMult: get('sharpBaseBandMult'),
            leftBars: get('sharpBaseLeftBars'), rightBars: get('sharpBaseRightBars'),
            maxLeft: get('sharpBaseMaxLeft'), maxRight: get('sharpBaseMaxRight'),
            maxMidPct: midPct, minHeightBand: minH, revBodyMult: body, rev2BarMult: two, minProfitR: minR,
          }}
        />
        <p className="text-[9px] leading-[12px] text-slate-500 px-1 mb-1 h-[24px] overflow-hidden line-clamp-2">
          {hovered.length
            ? hovered.map(f => `${f[8]} ${f[1]} = ${val(f)}`).join(' · ')
            : 'Double bottom shown — a double top is the mirror. Hover a part or a field to link them.'}
        </p>
      </div>

      <div className="mt-2">
        <SettingGroup
          title="A · Pattern" color={GROUP_COLORS.pattern}
          summary={<>Two bottoms {minGap}–{Math.max(minGap, maxGap)} bars apart, the second within {get('sharpBaseTolFrac')} × height of the first. Strong reversal (Candle Stats only) = close {get('sharpBaseReversalFrac')} of the way back to the neck.</>}
        >
          {PATTERN.map(f => field(f, GROUP_COLORS.pattern))}
        </SettingGroup>
        <SettingGroup
          title="B · Sharp first bottom" color={GROUP_COLORS.sharp}
          summary={<>Band = {get('sharpBaseBandMult')} × avg range of {get('sharpBaseAvgBars')} bars. Sharp if ≤ {get('sharpBaseMaxLeft')} of {get('sharpBaseLeftBars')} bars before and ≤ {get('sharpBaseMaxRight')} of {get('sharpBaseRightBars')} after close in the band{midPct < 100 ? `, ≤ ${midPct}% of the bars between the bottoms do` : ''}{minH > 0 ? `, and the neck is ≥ ${minH} bands away` : ''}.</>}
        >
          {SHARP.map(f => field(f, GROUP_COLORS.sharp))}
        </SettingGroup>
        <SettingGroup
          title="C · Exit (Sharp Double Retest)" color={GROUP_COLORS.exit}
          summary={<>Books a trade at the first retest of a sharp B1 / T1 when open profit ≥ {minR > 0 ? `${minR}R` : 'any'}{body > 0 || two > 0
            ? `, if B1 reversed hard (${[body > 0 && `next body ≥ ${body}× avg`, two > 0 && `2-bar move ≥ ${two}× avg`].filter(Boolean).join(' or ')})`
            : ''}.</>}
        >
          {EXIT.map(f => field(f, GROUP_COLORS.exit))}
        </SettingGroup>
      </div>
    </CardShell>
  );
}
