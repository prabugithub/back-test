// "Climax Exits" card in Session Settings — the Climax Profit / Climax Reversal exit hooks
// (strategies/exits/climax.ts) and the Double Top Guard (strategies/doubleTopGuard.ts).
// Moved unchanged out of the Instrumentation Lookbacks card; the double-top fields are drawn on
// a schematic double top (DoubleBottomDiagram, mirrored).
//
// Tops/bottoms are the engine's pivot swings and both must sit inside ctx.candles, so Max Gap +
// the trade's length must stay below Exit Hook Candles.

import { useState } from 'react';
import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_CLIMAX_EXIT } from '../../strategies/exits/climax';
import { CardShell } from './CardShell';
import { DoubleBottomDiagram, type DbPartId } from './DoubleBottomDiagram';
import { SettingGroup } from './SettingGroup';
import { GROUP_COLORS } from './groupColors';
import { SettingField } from './SettingField';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

type Key = keyof typeof DEFAULT_CLIMAX_EXIT;
interface Field { key: Key; label: string; min: number; max: number; step?: number; title: string; part?: DbPartId; mark?: string }

const CLIMAX_BAR: Field[] = [
  { key: 'climaxExitLookback', label: 'Climax Lookback', min: 2, max: 200,
    title: 'Climax Profit exit hook: prior bars averaged into the baseline candle range (high − low) the current bar is compared against' },
  { key: 'climaxExitMultiple', label: 'Climax Multiple', min: 1.5, max: 20, step: 0.5,
    title: 'Climax Profit exit hook: a bar whose range is at least this many times the baseline closes any in-profit long or short at that bar\'s close' },
  // Climax Reversal exit hook. Baseline = Climax Lookback.
  { key: 'climaxReversalMultiple', label: 'Climax Rev Multiple', min: 1.5, max: 20, step: 0.5,
    title: 'Climax Reversal exit: a bar whose range is at least this many times the Climax Lookback baseline is a climax bar' },
  { key: 'climaxReversalWindow', label: 'Climax Rev Window', min: 1, max: 200,
    title: 'Climax Reversal exit: a bar closing against the trade within this many bars after the climax bar books the profit.' },
];

const DOUBLE_TOP: Field[] = [
  { key: 'doubleTopMinGap', label: 'Double Top Gap', min: 5, max: 1000, part: 'gap', mark: 'D1',
    title: 'Climax exit hooks: fewest bars between the two tops (long) or two bottoms (short) of a double top / bottom' },
  { key: 'doubleTopMaxGap', label: 'Double Top Max Gap', min: 10, max: 1000, part: 'gap', mark: 'D2',
    title: 'Climax exit hooks: most bars between the two tops / bottoms — how far back the first one is searched. Keep below Exit Hook Candles' },
  { key: 'doubleTopTolFrac', label: 'Double Top Tol', min: 0.05, max: 1, step: 0.05, part: 'tol', mark: 'D3',
    title: 'Climax exit hooks: how far apart the two tops / bottoms may be and still count as the same level, as a fraction of the pattern height (higher top to neckline). 0.2 = within 20% of the height, so a small undercut / shortfall still counts' },
  { key: 'doubleTopReversalFrac', label: 'Double Top Reversal', min: 0.1, max: 1.5, step: 0.1, part: 'reversal', mark: 'D4',
    title: 'Climax Profit exit hook: a reversal is strong once the close has retraced this fraction of the way from the second top / bottom to the neckline, on a bar closing against the trade. 1 = neckline break' },
];

export function ClimaxExitSection({ config, onChange }: Props) {
  const [active, setActive] = useState<DbPartId | null>(null);
  const get = (k: Key) => (config[k] as number | undefined) ?? DEFAULT_CLIMAX_EXIT[k];

  const row = (f: Field, color: string) => (
    <SettingField
      key={f.key} label={f.label} tip={f.title} min={f.min} max={f.max} step={f.step} value={get(f.key)}
      onChange={n => onChange({ [f.key]: n })}
      mark={f.mark} color={color} active={!!f.part && active === f.part}
      onHover={f.part ? on => setActive(on ? f.part! : null) : undefined}
    />
  );

  const marks: Partial<Record<DbPartId, string>> = { gap: 'D1/D2', tol: 'D3', reversal: 'D4' };
  const minGap = get('doubleTopMinGap'), maxGap = get('doubleTopMaxGap');
  const hovered = active ? DOUBLE_TOP.filter(f => f.part === active) : [];

  return (
    <CardShell title="Climax Exits" subtitle="Climax Profit / Climax Reversal exit hooks · Double Top Guard">
      <SettingGroup
        title="Climax bar" color="#64748b"
        summary={<>Climax = range ≥ {get('climaxExitMultiple')}× (Profit) / {get('climaxReversalMultiple')}× (Reversal) the average of the last {get('climaxExitLookback')} bars. Reversal exit: a bar closing against the trade within {get('climaxReversalWindow')} bars after it.</>}
      >
        {CLIMAX_BAR.map(f => row(f, '#64748b'))}
      </SettingGroup>

      <div className="mt-2 rounded-lg bg-slate-50 border border-slate-100 px-1 pt-1">
        <DoubleBottomDiagram
          top groups={['pattern']} active={active} onHover={setActive} marks={marks}
          v={{ minGap, maxGap, tolFrac: get('doubleTopTolFrac'), reversalFrac: get('doubleTopReversalFrac') }}
        />
        <p className="text-[9px] leading-[12px] text-slate-500 px-1 mb-1 h-[24px] overflow-hidden line-clamp-2">
          {hovered.length
            ? hovered.map(f => `${f.mark} ${f.label} = ${get(f.key)}`).join(' · ')
            : 'Double top shown (long trades) — a double bottom (shorts) is the mirror.'}
        </p>
      </div>
      <SettingGroup
        title="D · Double top / bottom" color={GROUP_COLORS.pattern}
        summary={<>Two tops {minGap}–{maxGap} bars apart, the second within {get('doubleTopTolFrac')} × height of the first. Strong reversal (Climax Profit) = close {get('doubleTopReversalFrac')} of the way back to the neck.</>}
      >
        {DOUBLE_TOP.map(f => row(f, GROUP_COLORS.pattern))}
      </SettingGroup>
    </CardShell>
  );
}
