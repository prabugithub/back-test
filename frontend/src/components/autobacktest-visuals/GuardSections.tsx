// Session Settings cards for the Chop Guard and Retrace Guard entry hooks
// (strategies/chopGuard.ts, strategies/retraceGuard.ts), each with a schematic of what its
// numbers control. Fields, labels, ranges and tooltips moved unchanged from the
// Instrumentation Lookbacks card.

import { useState } from 'react';
import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_CHOP_GUARD } from '../../strategies/chopGuard';
import { DEFAULT_RETRACE_GUARD } from '../../strategies/retraceGuard';
import { CardShell } from './CardShell';
import { ChopGuardDiagram, type ChopPartId } from './ChopGuardDiagram';
import { RetraceGuardDiagram, type RetracePartId } from './RetraceGuardDiagram';
import { SettingField } from './SettingField';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

const CHOP_COLOR = '#7c3aed';
const RETRACE_COLOR = '#dc2626';
const DIAGRAM_BOX = 'rounded-lg bg-slate-50 border border-slate-100 px-1 pt-1 mb-2';

/** Chop Guard entry hook. ER uses the Efficiency Ratio lookback; EMA distance is in ATR. */
const CHOP_GUARD_INPUTS: Array<{
  key: keyof typeof DEFAULT_CHOP_GUARD; label: string; title: string; min: number; max: number; step: number;
  part: ChopPartId; mark: string;
}> = [
  { key: 'chopMinEfficiency', label: 'Chop Min ER', min: 0, max: 1, step: 0.05, part: 'er', mark: 'E1',
    title: 'Chop Guard entry hook: an entry is blocked as chop when the efficiency ratio (over the ER lookback) is below this. 0 disables this check' },
  { key: 'chopMinEmaAtr', label: 'Chop Min EMA ATR', min: -2, max: 5, step: 0.1, part: 'ema', mark: 'E2',
    title: 'Chop Guard entry hook: the close must be at least this many ATRs beyond EMA21 on the trade side (above for a long, below for a short). Negative values allow entries slightly on the wrong side' },
];

export function ChopGuardSection({ config, onChange }: Props) {
  const [active, setActive] = useState<ChopPartId | null>(null);
  const get = (k: keyof typeof DEFAULT_CHOP_GUARD) => (config[k] as number | undefined) ?? DEFAULT_CHOP_GUARD[k];
  return (
    <CardShell title="Chop Guard" subtitle={`Entry hook · ER over the Efficiency lookback (${config.efficiencyRatioLookback} bars)`}>
      <div className={DIAGRAM_BOX}>
        <ChopGuardDiagram
          minEr={get('chopMinEfficiency')} minEmaAtr={get('chopMinEmaAtr')}
          active={active} onHover={setActive} color={CHOP_COLOR}
        />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {CHOP_GUARD_INPUTS.map(f => (
          <SettingField
            key={f.key} label={f.label} tip={f.title} min={f.min} max={f.max} step={f.step} value={get(f.key)}
            onChange={n => onChange({ [f.key]: n })}
            mark={f.mark} color={CHOP_COLOR} active={active === f.part}
            onHover={on => setActive(on ? f.part : null)}
          />
        ))}
      </div>
    </CardShell>
  );
}

/** Retrace Guard entry hook. Bar body baseline uses Bar Range Lookback. */
const RETRACE_GUARD_INPUTS: Array<{
  key: keyof typeof DEFAULT_RETRACE_GUARD; label: string; title: string; min: number; max: number; step: number;
  part: RetracePartId; mark: string;
}> = [
  { key: 'retraceGuardMinLegPct', label: 'Major Leg %', min: 0, max: 20, step: 0.1, part: 'leg', mark: 'R1',
    title: 'Retrace Guard entry hook: a swing low (high) is major when the leg into it is at least this % of the leg start price' },
  { key: 'retraceGuardFrac', label: 'Retrace Frac', min: 0.1, max: 1.5, step: 0.05, part: 'frac', mark: 'R2',
    title: 'Retrace Guard entry hook: a close this fraction of the leg back off the major low (high) arms the guard, and a trigger closing back under it is allowed. 0.5 = 50% retrace' },
  { key: 'retraceGuardMaxFrac', label: 'Retrace Max', min: 0.5, max: 5, step: 0.05, part: 'max', mark: 'R3',
    title: 'Retrace Guard entry hook: top of the blocking zone. A trigger whose close is beyond this fraction of the leg is allowed (the major low/high is stale). 1.25 = 125%' },
  { key: 'retraceGuardBullBars', label: 'Retrace Bars', min: 1, max: 10, step: 1, part: 'bars', mark: 'R4',
    title: 'Retrace Guard entry hook: decent bull bars (bear bars off a major high) required in a row since the major swing' },
  { key: 'retraceGuardBodyMult', label: 'Retrace Body ×', min: 0, max: 5, step: 0.1, part: 'body', mark: 'R5',
    title: 'Retrace Guard entry hook: a bar is decent when its body is at least this many times the mean body of the previous Bar Range Lookback bars' },
];

export function RetraceGuardSection({ config, onChange }: Props) {
  const [active, setActive] = useState<RetracePartId | null>(null);
  const get = (k: keyof typeof DEFAULT_RETRACE_GUARD) => (config[k] as number | undefined) ?? DEFAULT_RETRACE_GUARD[k];
  return (
    <CardShell title="Retrace Guard" subtitle="Entry hook · don't fade a strong bounce off an unbroken major low / high">
      <div className={DIAGRAM_BOX}>
        <RetraceGuardDiagram
          minLegPct={get('retraceGuardMinLegPct')} frac={get('retraceGuardFrac')} maxFrac={get('retraceGuardMaxFrac')}
          bars={get('retraceGuardBullBars')} bodyMult={get('retraceGuardBodyMult')}
          active={active} onHover={setActive} color={RETRACE_COLOR}
        />
        <p className="text-[9px] text-slate-500 px-1 pb-1">Short trigger shown — a long is the mirror off a major high, with bear bars.</p>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {RETRACE_GUARD_INPUTS.map(f => (
          <SettingField
            key={f.key} label={f.label} tip={f.title} min={f.min} max={f.max} step={f.step} value={get(f.key)}
            onChange={n => onChange({ [f.key]: n })}
            mark={f.mark} color={RETRACE_COLOR} active={active === f.part}
            onHover={on => setActive(on ? f.part : null)}
          />
        ))}
      </div>
    </CardShell>
  );
}
