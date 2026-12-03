import { X, Settings2 } from 'lucide-react';
import { useChargesStore } from '../../stores/chargesStore';
import { MULTI_TRADE_DEFAULT_CAP, DEFAULT_LOT_SIZE, type AutoBacktestConfig } from '../../utils/autoBacktestEngine';
import { DEFAULT_TREND_DAY_WINDOWS } from '../../strategies/strongTrendH1';
import { DEFAULT_CLIMAX_EXIT } from '../../strategies/exits/climax';
import { DEFAULT_CHOP_GUARD } from '../../strategies/chopGuard';
import { DEFAULT_RETRACE_GUARD } from '../../strategies/retraceGuard';

/** Retrace Guard entry hook. Bar body baseline uses Bar Range Lookback. */
const RETRACE_GUARD_INPUTS: Array<{
  key: keyof typeof DEFAULT_RETRACE_GUARD; label: string; title: string; min: number; max: number; step: number;
}> = [
  { key: 'retraceGuardMinLegPct', label: 'Major Leg %', min: 0, max: 20, step: 0.1,
    title: 'Retrace Guard entry hook: a swing low (high) is major when the leg into it is at least this % of the leg start price' },
  { key: 'retraceGuardFrac', label: 'Retrace Frac', min: 0.1, max: 1.5, step: 0.05,
    title: 'Retrace Guard entry hook: a close this fraction of the leg back off the major low (high) arms the guard, and a trigger closing back under it is allowed. 0.5 = 50% retrace' },
  { key: 'retraceGuardMaxFrac', label: 'Retrace Max', min: 0.5, max: 5, step: 0.05,
    title: 'Retrace Guard entry hook: top of the blocking zone. A trigger whose close is beyond this fraction of the leg is allowed (the major low/high is stale). 1.25 = 125%' },
  { key: 'retraceGuardBullBars', label: 'Retrace Bars', min: 1, max: 10, step: 1,
    title: 'Retrace Guard entry hook: decent bull bars (bear bars off a major high) required in a row since the major swing' },
  { key: 'retraceGuardBodyMult', label: 'Retrace Body ×', min: 0, max: 5, step: 0.1,
    title: 'Retrace Guard entry hook: a bar is decent when its body is at least this many times the mean body of the previous Bar Range Lookback bars' },
];

/** Chop Guard entry hook. ER uses the Efficiency Ratio lookback; EMA distance is in ATR. */
const CHOP_GUARD_INPUTS: Array<{
  key: keyof typeof DEFAULT_CHOP_GUARD; label: string; title: string; min: number; max: number; step: number;
}> = [
  { key: 'chopMinEfficiency', label: 'Chop Min ER', min: 0, max: 1, step: 0.05,
    title: 'Chop Guard entry hook: an entry is blocked as chop when the efficiency ratio (over the ER lookback) is below this. 0 disables this check' },
  { key: 'chopMinEmaAtr', label: 'Chop Min EMA ATR', min: -2, max: 5, step: 0.1,
    title: 'Chop Guard entry hook: the close must be at least this many ATRs beyond EMA21 on the trade side (above for a long, below for a short). Negative values allow entries slightly on the wrong side' },
];
import {
  DEFAULT_ENTRY_HOOK_LOOKBACK,
  ENTRY_HOOK_LOOKBACK_MIN,
  ENTRY_HOOK_LOOKBACK_MAX,
} from '../../utils/entryHook';
import {
  DEFAULT_EXIT_HOOK_LOOKBACK,
  EXIT_HOOK_LOOKBACK_MIN,
  EXIT_HOOK_LOOKBACK_MAX,
} from '../../utils/exitHook';
import { STRUCTURE_PARAM_DEFS, TRENDLINE_PARAM_DEFS } from '../../utils/marketStructure';
import { CardShell } from './CardShell';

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

interface SessionSettingsPanelProps {
  config: AutoBacktestConfig;
  onChange: (patch: Partial<AutoBacktestConfig>) => void;
  isOpen: boolean;
  onClose: () => void;
  /** Opens the global trading-charges drawer (rates live outside AutoBacktestConfig). */
  onOpenCharges?: () => void;
}

// Session-wide settings that apply across all regimes (Trading Window, Quantity,
// Square-off, SL/TP Fill Mode, Instrumentation Lookbacks) — moved out of the always-visible
// sidebar into a collapsible drawer, since they aren't part of the per-regime
// Market/Entry/Confirmation/Exit/Risk workflow. Same fields, same onChange calls as before.
export function SessionSettingsPanel({ config, onChange, isOpen, onClose, onOpenCharges }: SessionSettingsPanelProps) {
  const showCharges = useChargesStore(s => s.showCharges);
  const setShowCharges = useChargesStore(s => s.setShowCharges);
  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-black/20 z-[115] transition-opacity duration-300 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />
      <div
        className={`fixed inset-y-0 right-0 w-96 bg-white border-l border-slate-200 shadow-2xl z-[120] overflow-y-auto transition-transform duration-300 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 sticky top-0 bg-white">
          <div className="flex items-center gap-2">
            <Settings2 size={16} className="text-slate-500" />
            <h3 className="text-sm font-bold text-slate-800">Session Settings</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          <CardShell title="Position Management">
            <label className="flex items-center gap-1.5 cursor-pointer select-none mb-1.5">
              <input
                type="checkbox"
                checked={config.skipIfPositionOpen}
                onChange={e => onChange({ skipIfPositionOpen: e.target.checked })}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Skip signal if a position is open</span>
            </label>
            {config.skipIfPositionOpen ? (
              <span className="text-[10px] text-gray-400">
                One position at a time — new signals are ignored until it closes.
              </span>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-gray-500" title="Hard cap on independent trades running at the same time. 0 = unlimited.">
                    Max concurrent trades
                  </span>
                  <input
                    type="number" min={0} value={config.maxOpenPositions ?? MULTI_TRADE_DEFAULT_CAP}
                    onChange={e => onChange({ maxOpenPositions: Number(e.target.value) })}
                    className="w-16 px-1.5 py-1 text-xs border rounded text-center"
                    title="0 = unlimited"
                  />
                </div>
                <span className="text-[10px] text-amber-600 mt-1 block">
                  Every signal opens its own trade with its own SL/TP — longs and shorts can run
                  at the same time. Manual trading is disabled in this mode.
                </span>
              </>
            )}
          </CardShell>

          <CardShell title="Trading Window (IST)">
            <div className="flex items-center gap-2">
              <input
                type="time"
                value={config.tradeStartTime}
                onChange={e => onChange({ tradeStartTime: e.target.value })}
                className="flex-1 px-2 py-1.5 text-xs border rounded-lg"
              />
              <span className="text-xs text-gray-400">→</span>
              <input
                type="time"
                value={config.tradeEndTime}
                onChange={e => onChange({ tradeEndTime: e.target.value })}
                className="flex-1 px-2 py-1.5 text-xs border rounded-lg"
              />
            </div>
          </CardShell>

          <CardShell title="Quantity">
            <label className="flex items-center gap-1.5 cursor-pointer select-none mb-1.5">
              <input
                type="checkbox"
                checked={config.useAutoQty}
                onChange={e => onChange({ useAutoQty: e.target.checked })}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Auto (risk-based)</span>
            </label>
            {config.useAutoQty ? (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 flex-1">
                  <span className="text-[10px] text-gray-500">₹ Risk</span>
                  <input
                    type="number" step={1000} min={100} value={config.riskPerTrade}
                    onChange={e => onChange({ riskPerTrade: Number(e.target.value) })}
                    className="w-full px-1.5 py-1 text-xs border rounded text-right"
                    title="Risk per trade (₹)"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-gray-500">Min</span>
                  <input
                    type="number" min={1} value={config.minQuantity}
                    onChange={e => onChange({ minQuantity: Number(e.target.value) })}
                    className="w-14 px-1.5 py-1 text-xs border rounded text-center"
                    title="Minimum quantity — skip trade if auto-qty is below this"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-gray-500">Max</span>
                  <input
                    type="number" min={0} value={config.maxQuantity || ''} placeholder="∞"
                    onChange={e => onChange({ maxQuantity: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-14 px-1.5 py-1 text-xs border rounded text-center"
                    title="Maximum quantity — skip trade if auto-qty is above this (empty = no cap)"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-gray-500">Lot</span>
                  <input
                    type="number" min={1} value={config.lotSize ?? DEFAULT_LOT_SIZE}
                    onChange={e => onChange({ lotSize: Math.max(1, Math.floor(Number(e.target.value)) || 1) })}
                    className="w-14 px-1.5 py-1 text-xs border rounded text-center"
                    title="Lot size — auto-qty is rounded down to a multiple of this (1 = no rounding)"
                  />
                </div>
              </div>
            ) : (
              <span className="text-[10px] text-gray-400">Using manual qty from trade panel</span>
            )}
          </CardShell>

          <CardShell title="Square-off">
            <label className="flex items-center gap-1.5 cursor-pointer select-none mb-1.5">
              <input
                type="checkbox"
                checked={config.autoSquareOff}
                onChange={e => onChange({ autoSquareOff: e.target.checked })}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Auto square-off</span>
            </label>
            {config.autoSquareOff && (
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={config.squareOffTime}
                  onChange={e => onChange({ squareOffTime: e.target.value })}
                  className="flex-1 px-2 py-1.5 text-xs border rounded-lg"
                  title="Close any open position at this IST time"
                />
                <span className="text-[10px] text-orange-600 font-medium">IST</span>
              </div>
            )}
          </CardShell>

          <CardShell title="SL/TP Fill Price">
            <select
              value={config.slTpFillMode ?? 'exact'}
              onChange={e => onChange({ slTpFillMode: e.target.value as AutoBacktestConfig['slTpFillMode'] })}
              className="w-full px-2 py-1.5 text-xs border rounded-lg"
              title="Exact: fill at the sl/tp price the instant intrabar high/low touches it. Close: legacy — only fire once candle close crosses the level."
            >
              <option value="exact">Exact touch (no slippage)</option>
              <option value="close">Close cross (legacy)</option>
            </select>
          </CardShell>

          <CardShell title="Chart Trade Popup">
            <label className="flex items-center gap-1.5 cursor-pointer select-none mb-1.5"
              title="Clicking a trade bar shows why it entered (trigger, pivots, LT/HT, hook) and why it exited (SL/TP touch, reversal, hook, square-off)">
              <input
                type="checkbox"
                checked={config.showTradeConditions ?? true}
                onChange={e => onChange({ showTradeConditions: e.target.checked })}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Show entry/exit conditions</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer select-none"
              title="Leg Sequence chips for the trade (click a chip to highlight its candles on the chart)">
              <input
                type="checkbox"
                checked={config.showLegInfo ?? false}
                onChange={e => onChange({ showLegInfo: e.target.checked })}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Show leg information</span>
            </label>
          </CardShell>

          <CardShell title="Trading Charges">
            <label className="flex items-center gap-1.5 cursor-pointer select-none mb-1.5">
              <input
                type="checkbox"
                checked={showCharges}
                onChange={e => setShowCharges(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs text-gray-600 font-medium">Show charges &amp; net P&amp;L in results</span>
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-gray-400">
                F&amp;O futures rates (brokerage, STT, exchange, GST, stamp, SEBI). Global — not saved with this strategy.
              </span>
              {onOpenCharges && (
                <button
                  onClick={onOpenCharges}
                  className="shrink-0 px-2 py-1 text-[10px] font-semibold text-amber-700 border border-amber-200 rounded hover:bg-amber-50"
                >
                  Edit rates
                </button>
              )}
            </div>
          </CardShell>

          <CardShell title="Instrumentation Lookbacks">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for bar-overlap instrumentation on trade records">Overlap</span>
                <input
                  type="number" min={2} max={20} value={config.barOverlapLookback}
                  onChange={e => onChange({ barOverlapLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for bull/bear bar-range (trend strength) instrumentation on trade records">Bar Range</span>
                <input
                  type="number" min={5} max={50} value={config.barRangeLookback}
                  onChange={e => onChange({ barRangeLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for Kaufman Efficiency Ratio instrumentation on trade records">Efficiency</span>
                <input
                  type="number" min={3} max={30} value={config.efficiencyRatioLookback}
                  onChange={e => onChange({ efficiencyRatioLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for high/low break-count instrumentation on trade records">Breaks</span>
                <input
                  type="number" min={5} max={50} value={config.barBreakLookback}
                  onChange={e => onChange({ barBreakLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for the body-to-range-ratio average instrumentation on trade records — sizes both the plain mean (brrAvgAtEntry) and the IQR-trimmed mean (brrAvgIQRAtEntry)">Bar Quality</span>
                <input
                  type="number" min={5} max={50} value={config.barQualityLookback ?? 20}
                  onChange={e => onChange({ barQualityLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for EMA21 slope instrumentation on trade records">EMA21</span>
                <input
                  type="number" min={3} max={30} value={config.ema21SlopeLookback}
                  onChange={e => onChange({ ema21SlopeLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for EMA50 slope instrumentation on trade records">EMA50</span>
                <input
                  type="number" min={3} max={40} value={config.ema50SlopeLookback}
                  onChange={e => onChange({ ema50SlopeLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back for EMA20 gap-bar / always-in interaction instrumentation on trade records">EMA20 Int</span>
                <input
                  type="number" min={5} max={50} value={config.emaInteractionLookback}
                  onChange={e => onChange({ emaInteractionLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Bars looked back when searching for the longest consecutive high/low-break run (Consecutive Breaks filter)">Consecutive</span>
                <input
                  type="number" min={4} max={30} value={config.consecutiveBreakLookback ?? 10}
                  onChange={e => onChange({ consecutiveBreakLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Minimum bars between two pivots of the SAME type. A qualifying signal closer than this to the last pivot of the same type is dropped (the first one is kept), so a single impulse can't print an LL and then an HL on adjacent bars. Raise it for a sparser structure skeleton. 1 = off (legacy).">Min Pivot Gap</span>
                <input
                  type="number" min={1} max={10} value={config.minPivotGapBars ?? 2}
                  onChange={e => onChange({ minPivotGapBars: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Swing-break pivot: bull, bull, then ONE bear bar that CLOSES below both bull lows is a swing-high pivot (mirror: bear, bear, bull closing above both highs = swing-low pivot) — but only if one of those 3 bars holds the highest high (lowest low) of the N bars before the pattern, so mid-leg / range / doji patterns don't count. 0 = off (legacy).">Swing-Break Pivot</span>
                <input
                  type="number" min={0} max={50} value={config.pivotSwingBreakBars ?? 0}
                  onChange={e => onChange({ pivotSwingBreakBars: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {([
                ['pivotMinCloseLocPct', 'Pivot Close Loc %', 0, 90, 0, 'Pivot quality R1: a bull bar must close at least this % of its range above its low (bear: below its high). Pin bars against the push (long wick, close at the wrong end) become neutral. 0 = off.'],
                ['pivotMinRangePct', 'Pivot Min Range %', 0, 100, 0, 'Pivot quality R1: a pattern bar\'s range must be at least this % of the average range of the previous "Pivot Range Avg Bars" bars. Tiny bars become neutral. Scales with volatility, not price. 0 = off.'],
                ['pivotRangeAvgBars', 'Pivot Range Avg Bars', 5, 100, 20, 'Window (bars) for the average range used by Pivot Min Range %.'],
              ] as const).map(([key, label, min, max, def, tip]) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={tip}>{label}</span>
                  <input
                    type="number" min={min} max={max} value={config[key] ?? def}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-12 px-1.5 py-1 text-xs border rounded text-center"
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
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Minimum bars a completed breakout leg needs before its strength metrics count — H/L entries with a shorter (or no) leg are blocked while any leg-strength filter is active">Leg Min Bars</span>
                <input
                  type="number" min={2} max={20} value={config.legMinBarCount ?? 5}
                  onChange={e => onChange({ legMinBarCount: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Longer legs are trimmed to their most recent this-many bars when computing leg-strength metrics (ER, overlap, breaks, ranges, gap-bar, consecutive)">Leg Max Bars</span>
                <input
                  type="number" min={5} max={50} value={config.legMaxBarCount ?? 15}
                  onChange={e => onChange({ legMaxBarCount: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Number of recent Al Brooks impulse legs (plus the pullbacks between them) captured as market-context on each trade entry (legSequenceAtEntry)">Leg Seq N</span>
                <input
                  type="number" min={1} max={20} value={config.legSequenceCount ?? 10}
                  onChange={e => onChange({ legSequenceCount: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="How many candles (ending at the trigger bar) a Custom Entry Hook receives as ctx.candles, so your algorithm never has to maintain its own history">Entry Hook Candles</span>
                <input
                  type="number"
                  min={ENTRY_HOOK_LOOKBACK_MIN}
                  max={ENTRY_HOOK_LOOKBACK_MAX}
                  step={50}
                  value={config.entryHookLookback ?? DEFAULT_ENTRY_HOOK_LOOKBACK}
                  onChange={e => onChange({ entryHookLookback: Number(e.target.value) })}
                  className="w-16 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {/* Deliberately a smaller default than the entry hook's: this window is rebuilt
                  on every bar of every OPEN TRADE, not only on signal bars. */}
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="How many candles (ending at the current bar) a Custom Exit Hook receives as ctx.candles. Rebuilt every bar a trade is open, so keep it no larger than your trade management actually reads">Exit Hook Candles</span>
                <input
                  type="number"
                  min={EXIT_HOOK_LOOKBACK_MIN}
                  max={EXIT_HOOK_LOOKBACK_MAX}
                  step={50}
                  value={config.exitHookLookback ?? DEFAULT_EXIT_HOOK_LOOKBACK}
                  onChange={e => onChange({ exitHookLookback: Number(e.target.value) })}
                  className="w-16 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {/* Climax Profit window — read only by the climax-profit / leg-decay-climax exit hooks.
                  The baseline is taken from ctx.candles, so it must stay below Exit Hook Candles. */}
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax Profit exit hook: prior bars averaged into the baseline candle range (high − low) the current bar is compared against">Climax Lookback</span>
                <input
                  type="number" min={2} max={200}
                  value={config.climaxExitLookback ?? DEFAULT_CLIMAX_EXIT.climaxExitLookback}
                  onChange={e => onChange({ climaxExitLookback: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax Profit exit hook: a bar whose range is at least this many times the baseline closes any in-profit long or short at that bar's close">Climax Multiple</span>
                <input
                  type="number" min={1.5} max={20} step={0.5}
                  value={config.climaxExitMultiple ?? DEFAULT_CLIMAX_EXIT.climaxExitMultiple}
                  onChange={e => onChange({ climaxExitMultiple: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {/* Double top/bottom rule of the same hook (Climax Profit and Climax Reversal).
                  Tops/bottoms are the engine's pivot swings, and both must sit inside
                  ctx.candles, so Max Gap + the trade's length must stay below Exit Hook Candles. */}
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax exit hooks: fewest bars between the two tops (long) or two bottoms (short) of a double top / bottom">Double Top Gap</span>
                <input
                  type="number" min={5} max={1000}
                  value={config.doubleTopMinGap ?? DEFAULT_CLIMAX_EXIT.doubleTopMinGap}
                  onChange={e => onChange({ doubleTopMinGap: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax exit hooks: most bars between the two tops / bottoms — how far back the first one is searched. Keep below Exit Hook Candles">Double Top Max Gap</span>
                <input
                  type="number" min={10} max={1000}
                  value={config.doubleTopMaxGap ?? DEFAULT_CLIMAX_EXIT.doubleTopMaxGap}
                  onChange={e => onChange({ doubleTopMaxGap: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax exit hooks: how far apart the two tops / bottoms may be and still count as the same level, as a fraction of the pattern height (higher top to neckline). 0.2 = within 20% of the height, so a small undercut / shortfall still counts">Double Top Tol</span>
                <input
                  type="number" min={0.05} max={1} step={0.05}
                  value={config.doubleTopTolFrac ?? DEFAULT_CLIMAX_EXIT.doubleTopTolFrac}
                  onChange={e => onChange({ doubleTopTolFrac: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax Profit exit hook: a reversal is strong once the close has retraced this fraction of the way from the second top / bottom to the neckline, on a bar closing against the trade. 1 = neckline break">Double Top Reversal</span>
                <input
                  type="number" min={0.1} max={1.5} step={0.1}
                  value={config.doubleTopReversalFrac ?? DEFAULT_CLIMAX_EXIT.doubleTopReversalFrac}
                  onChange={e => onChange({ doubleTopReversalFrac: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {/* Climax Reversal exit hook. Baseline = Climax Lookback. */}
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax Reversal exit: a bar whose range is at least this many times the Climax Lookback baseline is a climax bar">Climax Rev Multiple</span>
                <input
                  type="number" min={1.5} max={20} step={0.5}
                  value={config.climaxReversalMultiple ?? DEFAULT_CLIMAX_EXIT.climaxReversalMultiple}
                  onChange={e => onChange({ climaxReversalMultiple: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-gray-500" title="Climax Reversal exit: a bar closing against the trade within this many bars after the climax bar books the profit.">Climax Rev Window</span>
                <input
                  type="number" min={1} max={200}
                  value={config.climaxReversalWindow ?? DEFAULT_CLIMAX_EXIT.climaxReversalWindow}
                  onChange={e => onChange({ climaxReversalWindow: Number(e.target.value) })}
                  className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                />
              </div>
              {CHOP_GUARD_INPUTS.map(({ key, label, title, min, max, step }) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={title}>{label}</span>
                  <input
                    type="number" min={min} max={max} step={step}
                    value={config[key] ?? DEFAULT_CHOP_GUARD[key]}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                  />
                </div>
              ))}
              {/* Retrace Guard entry hook — major-swing bounce veto. */}
              {RETRACE_GUARD_INPUTS.map(({ key, label, title, min, max, step }) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={title}>{label}</span>
                  <input
                    type="number" min={min} max={max} step={step}
                    value={config[key] ?? DEFAULT_RETRACE_GUARD[key]}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                  />
                </div>
              ))}
              {/* Strong-trend-day windows — read only by the Strong-Trend H1 entry hook. */}
              {TREND_DAY_INPUTS.map(({ key, label, title, min, max }) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={title}>{label}</span>
                  <input
                    type="number" min={min} max={max}
                    value={config[key] ?? DEFAULT_TREND_DAY_WINDOWS[key]}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-12 px-1.5 py-1 text-xs border rounded text-center"
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 mt-2">
              <span className="text-[10px] text-gray-500" title="Full keeps per-candle BRR/CLV/UWR/LWR arrays for every leg/pullback (in-memory + export); Averages keeps only the per-segment averages (also what is persisted to the cloud session)">Leg Seq Detail</span>
              <select
                value={config.legSequenceDetail ?? 'full'}
                onChange={e => onChange({ legSequenceDetail: e.target.value as AutoBacktestConfig['legSequenceDetail'] })}
                className="flex-1 max-w-[9rem] px-2 py-1 text-xs border rounded-lg"
              >
                <option value="full">Full (per-candle)</option>
                <option value="avg">Averages only</option>
              </select>
            </div>
          </CardShell>

          {/* Pivot-only market-structure classifier (utils/marketStructure). Read by the
              Market-step Pivot Structure gate, leg-pattern structure clauses, hook
              ctx.structure() and the experimental chart layer. */}
          <CardShell title="Market Structure (pivot)">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span
                className="text-[10px] text-gray-500"
                title="Which classifier picks the regime rule-set (Uptrend / Downtrend / Range) on each bar, and feeds ltMarket to the LT Structure filter, reversal exit and trade records. EMA = the original EMA21-slope read. Pivot = the pivot-only structure below (Up + Stairs/Expanding → Bull-Trend, other Up → Bull-Trending-range, Range → Range; Reversal is never selected). HT Structure stays EMA-based either way."
              >
                Regime source
              </span>
              <select
                value={config.regimeSource ?? 'ema'}
                onChange={e => onChange({ regimeSource: e.target.value as AutoBacktestConfig['regimeSource'] })}
                className="flex-1 max-w-[9rem] px-2 py-1 text-xs border rounded-lg"
              >
                <option value="ema">EMA (current)</option>
                <option value="pivot">Pivot structure</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {STRUCTURE_PARAM_DEFS.map(({ key, label, title, min, max, step, def }) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={title}>{label}</span>
                  <input
                    type="number" min={min} max={max} step={step}
                    value={config[key] ?? def}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-14 px-1.5 py-1 text-xs border rounded text-center"
                  />
                </div>
              ))}
            </div>
          </CardShell>

          {/* Pivot trendlines (utils/marketStructure/trendlines). Read by the Trendlines chart
              layer and hook ctx.trendlines(). */}
          <CardShell title="Trendlines (pivot)">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {TRENDLINE_PARAM_DEFS.map(({ key, label, title, min, max, step, def }) => (
                <div key={key} className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-gray-500" title={title}>{label}</span>
                  <input
                    type="number" min={min} max={max} step={step}
                    value={config[key] ?? def}
                    onChange={e => onChange({ [key]: Number(e.target.value) })}
                    className="w-14 px-1.5 py-1 text-xs border rounded text-center"
                  />
                </div>
              ))}
            </div>
          </CardShell>
        </div>
      </div>
    </>
  );
}
