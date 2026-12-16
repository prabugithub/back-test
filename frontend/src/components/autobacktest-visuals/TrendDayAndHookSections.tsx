// Session Settings cards moved unchanged out of the Instrumentation Lookbacks card:
//   • Hook Windows    — candles handed to custom entry / exit hooks as ctx.candles
//   • Strong-Trend H1 — trend-day windows read only by the Strong-Trend H1 entry hook

import type { AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_TREND_DAY_WINDOWS } from '../../strategies/strongTrendH1';
import { DEFAULT_ENTRY_HOOK_LOOKBACK, ENTRY_HOOK_LOOKBACK_MIN, ENTRY_HOOK_LOOKBACK_MAX } from '../../utils/entryHook';
import { DEFAULT_EXIT_HOOK_LOOKBACK, EXIT_HOOK_LOOKBACK_MIN, EXIT_HOOK_LOOKBACK_MAX } from '../../utils/exitHook';
import { CardShell } from './CardShell';
import { SettingField } from './SettingField';

interface Props {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
}

const WIDE_INPUT = 'w-16 px-1.5 py-1 text-xs border rounded text-center';

export function HookWindowsSection({ config, onChange }: Props) {
  return (
    <CardShell title="Hook Windows" subtitle="Candles handed to custom entry / exit hooks">
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        <SettingField
          label="Entry Hook Candles" inputClassName={WIDE_INPUT} step={50}
          tip="How many candles (ending at the trigger bar) a Custom Entry Hook receives as ctx.candles, so your algorithm never has to maintain its own history"
          min={ENTRY_HOOK_LOOKBACK_MIN} max={ENTRY_HOOK_LOOKBACK_MAX}
          value={config.entryHookLookback ?? DEFAULT_ENTRY_HOOK_LOOKBACK}
          onChange={n => onChange({ entryHookLookback: n })}
        />
        {/* Deliberately a smaller default than the entry hook's: this window is rebuilt
            on every bar of every OPEN TRADE, not only on signal bars. */}
        <SettingField
          label="Exit Hook Candles" inputClassName={WIDE_INPUT} step={50}
          tip="How many candles (ending at the current bar) a Custom Exit Hook receives as ctx.candles. Rebuilt every bar a trade is open, so keep it no larger than your trade management actually reads"
          min={EXIT_HOOK_LOOKBACK_MIN} max={EXIT_HOOK_LOOKBACK_MAX}
          value={config.exitHookLookback ?? DEFAULT_EXIT_HOOK_LOOKBACK}
          onChange={n => onChange({ exitHookLookback: n })}
        />
      </div>
    </CardShell>
  );
}

const TREND_DAY_INPUTS: {
  key: keyof typeof DEFAULT_TREND_DAY_WINDOWS; label: string; title: string; min: number; max: number;
}[] = [
  { key: 'trendDayAdrDays', label: 'TD ADR Days', min: 3, max: 40, title: 'Strong-Trend H1: prior sessions averaged into the average daily range (ADR) that every day-range ratio is measured against' },
  { key: 'trendDayMultiDayLookback', label: 'TD Multi-Day', min: 2, max: 20, title: 'Strong-Trend H1: sessions before yesterday that form the multi-day range — breaking out of it scores up, opening just under its high scores down' },
  { key: 'trendDayLateBars', label: 'TD Late Bars', min: 6, max: 40, title: "Strong-Trend H1: yesterday's last N bars read for the late breakout (two bull legs, clean bars) and the buy-climax check" },
  { key: 'trendDayPdhBreakBars', label: 'TD PDH Bars', min: 1, max: 30, title: "Strong-Trend H1: today's first N bars in which price must trade above the previous day's high (a gap above counts). No break in time = not a trend day" },
  { key: 'trendDayFirstHourBars', label: 'TD 1st Hour', min: 3, max: 30, title: "Strong-Trend H1: bars treated as today's opening range / first hour for the trend-vs-chop read" },
  { key: 'trendDayGapBarsMin', label: 'TD Gap Bars', min: 5, max: 60, title: 'Strong-Trend H1: consecutive bars not touching EMA21 after which an H1 far from the EMA is allowed on a strong day (Brooks 20 gap bars)' },
  { key: 'trendDayMaxEntries', label: 'TD Max/Day', min: 1, max: 10, title: 'Strong-Trend H1: most entries the hook approves in one session' },
];

export function TrendDaySection({ config, onChange }: Props) {
  return (
    <CardShell title="Strong-Trend H1" subtitle="Trend-day windows (Strong-Trend H1 entry hook only)">
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {TREND_DAY_INPUTS.map(({ key, label, title, min, max }) => (
          <SettingField
            key={key} label={label} tip={title} min={min} max={max}
            value={(config[key] as number | undefined) ?? DEFAULT_TREND_DAY_WINDOWS[key]}
            onChange={n => onChange({ [key]: n })}
          />
        ))}
      </div>
    </CardShell>
  );
}
