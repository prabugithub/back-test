// @backtest-only — pure signal evaluation, no side effects, no live imports.

import type { Candle } from '../types';
import {
  getPivotPointsUpTo,
  getAlBrooksMarkersUpTo,
  getAlBrooksLegsAt,
  getEmaValueAt,
  getAtrValueAt,
  DEFAULT_MIN_PIVOT_GAP_BARS,
  MIN_PIVOT_GAP_BARS_MIN,
  MIN_PIVOT_GAP_BARS_MAX,
  pivotOptionsFrom,
  type PivotOptions,
  type PivotConfigKey,
  type PivotPoint,
} from './indicators';
import {
  buildEntryHookContext,
  createHookRunState,
  hookTriggerAt,
  runEntryHook,
  type EntryHook,
  type EntryHookContext,
  type EntryHookMode,
  type HookRunState,
  type HookTrigger,
  type NormalizedDecision,
} from './entryHook';
import {
  buildExitHookContext,
  createExitHookRunState,
  runExitHook,
  type ExitHook,
  type ExitHookEnv,
  type ExitHookMode,
  type ExitHookPositionInput,
  type ExitHookRunState,
  type NormalizedExit,
  type PendingExit,
} from './exitHook';
import { getEntryHook } from '../strategies';
import { getExitHook } from '../strategies/exits';
import { allOfEntry, anyOfExit } from '../strategies/compose';
// Stop-loss primitives live in a LEAF module so `src/strategies/*` can compute the same
// prospective stop this engine will book without importing the engine (which would close a
// runtime cycle — the engine value-imports `getEntryHook` above). See utils/stopLoss.ts.
import {
  findRecentBullPivot,
  findRecentBearPivot,
  resolvePivotForSl,
  slLong,
  slShort,
} from './stopLoss';
import {
  analyzeMarketStructureAt,
  calculateEfficiencyRatio,
  calculateBarOverlap,
  averageBarOverlap,
  calculateBarRanges,
  averageBarRanges,
  calculateBarQuality,
  averageBarQuality,
  averageBarQualityIQR,
  calculateBarBreaks,
  calculateConsecutiveBreaks,
  calculateEMASlope,
  calculateEMAInteraction,
  getPivotSequenceStats,
  averagePivotGapBars,
} from './pivotAnalysis';
import {
  getStructureAt,
  getTrendlineSetupAt,
  getTrendlinesAt,
  structureToLtMarket,
  trendlinePriceAt,
  trendStrength,
  type StructureBroad,
  type StructureState,
  type StructureSub,
  type Trendline,
  type TrendlineSetup,
  type TrendlineSetupKind,
  type TrendlineState,
} from './marketStructure';
import {
  buildLegWindow,
  getMatcher,
  legPatternActive,
  // NOTE the alias: this module already exports its OWN `LegWindow` (a completed
  // breakout leg's {startIndex, endIndex} bounds, used to window the flat quality
  // metrics). The leg-pattern engine's LegWindow is a whole derived feature window over
  // many segments. Two different things, one name — keep them visibly distinct here.
  type LegWindow as LegPatternWindow,
  type LegPatternConfig,
  type Matcher,
} from './legPattern';

// Enumerates every length-`length` combination of the two labels, dash-joined
// (e.g. generateBinaryPatterns('HH','LH') -> 16 strings like 'HH-HH-HH-HH').
// Used by the UI to render a fixed checklist of all possible pivot sequences.
export function generateBinaryPatterns(labelA: string, labelB: string, length = 4): string[] {
  let patterns = [''];
  for (let i = 0; i < length; i++) {
    patterns = patterns.flatMap(p => [labelA, labelB].map(l => p ? `${p}-${l}` : l));
  }
  return patterns;
}

// ─── Per-regime rules ─────────────────────────────────────────────────────────

export interface RegimeRules {
  enabled: boolean;
  direction: 'LONG_ONLY' | 'SHORT_ONLY' | 'BOTH';

  // Entry signal
  entryMode: 'PIVOT' | 'H_SIGNAL' | 'CONFLUENCE';
  allowH1: boolean;
  allowH2: boolean;
  allowL1: boolean;
  allowL2: boolean;
  confluenceLookback: number;

  // Pivot sequence filter
  ltPivotSequence: 'any' | 'HH-HL' | 'LH-HL' | 'HH-LL' | 'LH-LL';

  // High/low pivot-sequence filter — matches the last 4 same-type pivot trend labels
  // (bearish pivots for highs: HH/LH; bullish pivots for lows: HL/LL) against a whitelist
  // of allowed 4-length patterns. Requires 4 pivots of that type to be present; with fewer,
  // passes through (same undefined-passthrough convention as the other quality filters).
  highSeqFilter?: 'none' | 'custom';
  highSeqPatterns?: string[]; // e.g. ['HH-HH-HH-HH', 'LH-HH-HH-HH']
  lowSeqFilter?: 'none' | 'custom';
  lowSeqPatterns?: string[];

  // Inter-pivot spacing filter — average bar-count gap between consecutive pivots across
  // both the high and low sequences (pace of trend/pivot formation).
  pivotGapFilter?: 'none' | 'min' | 'max';
  pivotGapThreshold?: number; // bars, default 5

  // MA filter
  maFilter: 'none' | 'above_ema21' | 'on_or_above_ema21' | 'above_ema60';

  // ATR depth filter — distance of entry price from EMA21 in ATR units
  // 'max': entry must be within threshold ATRs of EMA21 (trend: avoid overextended)
  // 'min': entry must be at least threshold ATRs from EMA21 (range/gap-opposite)
  atrDepthFilter?: 'none' | 'max' | 'min';
  atrDepthThreshold?: number;

  // Kaufman Efficiency Ratio filter — [0,1] over efficiencyRatioLookback bars, near 1 = clean trend, near 0 = chop
  // 'min': entry requires ER >= threshold (trend-following — avoid entering into chop)
  // 'max': entry requires ER <= threshold (range/mean-reversion — avoid entering into a runaway trend)
  efficiencyRatioFilter?: 'none' | 'min' | 'max';
  efficiencyRatioThreshold?: number;

  // Bar overlap filter — [0,1] avg overlap ratio over barOverlapLookback bars
  // 'max': entry requires overlap <= threshold (clean/trending bars — avoid chop)
  // 'min': entry requires overlap >= threshold (choppy/range bars)
  barOverlapFilter?: 'none' | 'min' | 'max';
  barOverlapThreshold?: number;

  // Bar range filter — trend-strength/expansion over barRangeLookback bars
  // 'min'/'max': overall avg bar range (points) must be >=/<= threshold
  // 'dominance': the trade-direction-aligned avg bar range must exceed the opposite side's avg
  //              by barRangeDominanceThreshold× (e.g. bull range > bear range for longs)
  barRangeFilter?: 'none' | 'min' | 'max' | 'dominance';
  barRangeThreshold?: number;
  barRangeDominanceThreshold?: number;

  // High/low break count filter — direction-aligned (highBreakCount for longs, lowBreakCount for shorts)
  // over barBreakLookback bars. 'min': require >= threshold breaks (momentum/persistence). 'max': require <= threshold.
  barBreakFilter?: 'none' | 'min' | 'max';
  barBreakThreshold?: number;

  // Consecutive directional-break filter — longest run of bars that each broke the prior
  // bar's high WITHOUT breaking its low (mirrored for shorts), over consecutiveBreakLookback
  // bars ending at the frozen impulse-leg extreme (entry bar in PIVOT mode). The Brooks
  // "impulse micro-channel" test — distinct from barBreakFilter (total breaks, possibly scattered).
  // 'min': window must contain a run >= threshold (e.g. 4-bar breakout). 'max': run must stay <= threshold.
  consecutiveBreakFilter?: 'none' | 'min' | 'max';
  consecutiveBreakThreshold?: number; // bars, default 4

  // EMA21/EMA50 slope filters — direction-aligned (slope sign flipped for shorts) points-per-bar
  // over ema21SlopeLookback/ema50SlopeLookback bars. 'min': require aligned slope >= threshold
  // (trending in trade's favor). 'max': require aligned slope <= threshold.
  ema21SlopeFilter?: 'none' | 'min' | 'max';
  ema21SlopeThreshold?: number;
  ema50SlopeFilter?: 'none' | 'min' | 'max';
  ema50SlopeThreshold?: number;

  // EMA21 gap-bar ratio filter — [0,1] fraction of bars whose range doesn't touch EMA21
  // over emaInteractionLookback bars, not direction-aligned. 'min': require strong/persistent trend.
  // 'max': require pullback/touch conditions.
  ema20GapBarFilter?: 'none' | 'min' | 'max';
  ema20GapBarThreshold?: number;

  // EMA21 close-above-ratio ("always-in" bias) filter — direction-aligned (closeAboveRatio for longs,
  // 1 - closeAboveRatio for shorts) over emaInteractionLookback bars. 'min': require sustained bias
  // in trade's favor.
  ema20BiasFilter?: 'none' | 'min' | 'max';
  ema20BiasThreshold?: number;

  // Higher timeframe structure required for this regime
  htStructureFilter: 'any' | 'bull_trend' | 'bear_trend' | 'range' | 'reversal';

  // Lower timeframe structure required for this regime — same ltMarket read that
  // getRegimeKey uses to pick which rule-set tries first, but enforced as a hard
  // gate here rather than just an ordering preference (evaluateAutoSignals falls
  // back to trying every enabled regime's rules, not just the matched one, so this
  // is what lets a rule-set refuse to fire outside its intended structure).
  // Optional — old saved configs predate this field; treated as 'any' when unset.
  ltStructureFilter?: 'any' | 'bull_trend' | 'bear_trend' | 'range' | 'reversal';

  // Pivot market-structure gate (utils/marketStructure) — the pivot-only Up/Down/Range
  // classifier plus its 9-regime sub-type. Independent of regimeSource: this gates on the
  // pivot read even when the EMA read picks the regime. Optional; undefined = 'any' / [].
  pivotStructureFilter?: 'any' | StructureBroad;
  pivotSubFilter?: StructureSub[];

  // Trendline setup (utils/marketStructure/trendlines) — a LOCATION condition on top of the
  // Entry Mode trigger: the trigger must fire on the side the setup allows. bounce = touch of
  // a with-trend line that still holds; break_retest = a line closed through, retested and
  // held; failed_break = a close through a line, then back inside (fade). Optional;
  // undefined = 'none'. Bars / zone default 6 / 1 (zone = × the line's touch tolerance).
  trendlineSetup?: 'none' | TrendlineSetupKind;
  trendlineSetupBars?: number;
  trendlineSetupZone?: number;

  // Risk. slMethod 'trendline' = the setup's anchor (line, or failed excursion's extreme)
  // padded by the line's tolerance; falls back to the pivot stop without a setup.
  slMethod: 'pivot' | 'atr' | 'fixed' | 'trendline';
  slAtrMultiplier: number;
  slFixedPoints: number;
  targetRR: number;
  // 'trendline' = the opposite line's price (resistance for a long) when it lies beyond
  // entry, else targetRR. Optional; undefined = 'rr'.
  targetMode?: 'rr' | 'trendline';

  // ── Exit engine (auto-BT positions only; the ENTRY regime's rules manage the
  //    trade for its whole life). All optional — undefined means the mechanism is
  //    off, so saved configs predating these fields behave exactly as before. ──

  // 1. Reversal exit — LT market structure reads against the position (same
  //    with/against test as the Trend Reversal flag: label startsWith Bull/Bear;
  //    'Range' is neutral and resets the against-counter) for N consecutive
  //    checked bars. Fills at bar close, exitReason REVERSAL.
  exitOnReversal?: boolean;
  exitReversalConfirmBars?: number;       // default 1
  // Structure must have read WITH the trade at least once before the exit arms
  // (mirrors checkTrendReversal's withTrendSeen gate). Exposed per-regime because
  // counter-trend regimes (range/reversal) may never see a with-trend read.
  exitReversalRequireWithTrend?: boolean; // default true

  // 2. Opposite-signal exit — an opposite Brooks pullback signal fires on the
  //    current bar (L1/L2 against a long, H1/H2 against a short; 3rd+ signals are
  //    never counted). Fills at bar close, exitReason OPP_SIGNAL.
  exitOnOppSignal?: boolean;
  exitOppAllow1?: boolean;                // default false — 1st opposite signal
  exitOppAllow2?: boolean;                // default true  — 2nd (classic Brooks reversal trigger)

  // 3. Pivot trailing stop — ratchet the SL behind the swing extreme of the most
  //    recent CONFIRMED same-side pivot (bullish pivot's 3-bar min low for longs,
  //    bearish pivot's 3-bar max high for shorts; pivots confirmed through the
  //    PRIOR bar only). Never loosens. Exit still goes through the normal SL
  //    machinery (exitReason SL, trade flagged slTrailed).
  exitTrailPivot?: boolean;
  exitTrailPivotBufferPoints?: number;    // default 2 — pad beyond the swing extreme (matches pivot slDistance's +2)

  // 3b. Trendline exits — the with-trade line: the best support (long) / resistance (short)
  //    of the state at the entry bar, or the current one when it is tighter.
  //    exitOnTrendlineBreak: a close beyond it by more than its tolerance exits at bar close
  //    (exitReason TRENDLINE_BREAK). exitTrailTrendline: ratchet the SL to the line at the
  //    PRIOR bar minus the buffer; with the pivot trail also on, the tighter stop wins.
  exitOnTrendlineBreak?: boolean;
  exitTrailTrendline?: boolean;
  exitTrailTrendlineBufferPoints?: number; // default 2

  // 3c. Profit Lock (R trail) — a step ladder on the trade's own risk. Once the best price
  //    since entry (bars after the entry bar through the PRIOR bar) reaches Start R, the SL
  //    is locked at entry + (floor(peakR / Step R) × Step R − Gap R) × initial risk.
  //    Defaults 2/1/1: +2R locks +1R, +3R locks +2R, … Start 1 / Gap 1 = breakeven at +1R.
  //    Ratchet only; with the pivot/trendline trails also on, the tighter stop wins. Needs
  //    the position's initialRiskPoints (stamped at open) — restored positions without it
  //    are left alone. Exits as SL, attributed 'SL (R lock)' in the Strategy Report.
  exitTrailR?: boolean;
  exitTrailRStartR?: number;              // default 2
  exitTrailRStepR?: number;               // default 1
  exitTrailRGapR?: number;                // default 1

  // 4. Custom exit hook — a user-authored TypeScript function that manages the open
  //    trade bar by bar: hold it, move its stop/target, or close it. Where the three
  //    mechanisms above are declarative switches, this runs arbitrary code, and it is
  //    what replaced the old built-in Leg Decay Exit (that logic now ships as the
  //    'leg-decay' hook in src/strategies/exits/legDecay.ts — same checks, editable).
  //
  //    Addressed by string id rather than held as a function, because the batch simulator
  //    runs in a Web Worker and only the serialized config crosses postMessage — the worker
  //    resolves the id against its own import of src/strategies/exits.
  //
  //    Both fields optional and absent from defaults/presets: undefined IS the identity
  //    state and there is no config-migration layer. Read them only through resolveExitHook.
  exitHookId?: string;
  // 'off'     — not consulted (default).
  // 'gate'    — the built-in signal exits above run first; their verdict reaches the hook as
  //             ctx.pendingExit and the hook has the final say, including vetoing it.
  // 'replace' — the built-in signal exits are skipped; the hook alone decides.
  //
  // Either way the SL/TP touch check and the Pivot Trailing Stop keep running — those are
  // price levels, not opinions. Fills at bar close (or a hook-named price inside the bar),
  // exitReason EXIT_HOOK.
  exitHookMode?: ExitHookMode;
  // Extra exit hooks STACKED on exitHookId (strategies/compose.ts anyOfExit): every hook runs,
  // the first that wants out closes the trade, an exit beats a veto. Lets a new exit condition
  // live in its own file without touching a setup that already works. Ignored without a
  // primary exitHookId. Optional, undefined/[] is the identity state.
  exitHookExtraIds?: string[];

  // ── Leg-pattern rule engine (utils/legPattern) ──────────────────────────────
  // An ORDERED, POSITIONAL shape over the recent leg sequence — "three bull legs of
  // 3-10 candles each, each followed by a shallow retrace" — which none of the flat
  // filters above can express, because a per-window average is precisely the thing that
  // averages a sequence away. Each leg slot carries the conditions on the pullback that
  // FOLLOWED it, nested inside the slot rather than configured separately.
  //
  // Optional and undefined by default — deliberately absent from defaultLongRules /
  // defaultShortRules / defaultRangeRules / AUTO_BT_PRESETS, because undefined IS the
  // identity state and there is no config-migration layer to backfill it. Read it only
  // through passesLegPattern, which treats undefined and enabled:false as a strict no-op.
  legPattern?: LegPatternConfig;

  // ── Custom entry hook (utils/entryHook + src/strategies) ────────────────────
  // A user-authored TypeScript function that decides entries programmatically. Where
  // legPattern above describes a shape declaratively, this runs arbitrary code: it can read
  // the last `entryHookLookback` candles plus every metric the engine computed at the bar,
  // and return false, true, or a decision overriding side / quantity / SL / target.
  //
  // Addressed by string id rather than held as a function, because the batch simulator runs
  // in a Web Worker and only the serialized config crosses postMessage — the worker resolves
  // the id against its own import of src/strategies.
  //
  // Both fields optional and absent from defaults/presets: undefined IS the identity state
  // and there is no config-migration layer. Read them only through resolveEntryHook.
  entryHookId?: string;
  // 'off'     — not consulted (default).
  // 'gate'    — the built-in filter chain runs first; the hook is the final say and may
  //             still override side/qty/SL/target, having seen the engine's own SL/TP.
  // 'replace' — the whole passesXxx chain and the leg-strength block are skipped; every H/L
  //             signal bar goes straight to the hook.
  //
  // NOTE: whenever this is not 'off', allowH1/allowH2 (and allowL1/allowL2) stop gating —
  // EVERY H/L count reaches the hook, including the H3+/L3+ the built-in chain can never
  // enter on. That is the point of the feature; the hook does its own trigger filtering.
  entryHookMode?: EntryHookMode;
  // Extra entry hooks STACKED on entryHookId (strategies/compose.ts allOfEntry): ALL must
  // pass, in order, primary first; the primary's side/qty/SL/target overrides win. Lets a new
  // condition live in its own file without touching a setup that already works. Ignored
  // without a primary entryHookId. Optional, undefined/[] is the identity state.
  entryHookExtraIds?: string[];
}

// ─── Global config ────────────────────────────────────────────────────────────

export interface AutoBacktestConfig {
  enabled: boolean;
  // true  — a signal is skipped entirely while any position is open (default).
  // false — MULTI-TRADE MODE: every qualifying signal opens its own independent
  //         trade with its own SL/TP/qty, running concurrently with the others
  //         (long and short can be open at the same time). See isMultiTradeMode.
  skipIfPositionOpen: boolean;
  // Multi-trade mode only — hard cap on concurrently open independent trades.
  // 0 = unlimited. undefined on configs saved before this field existed, so
  // always read it as `?? MULTI_TRADE_DEFAULT_CAP`.
  maxOpenPositions?: number;

  // Trading time window (IST, 24h "HH:MM" — applied to candle timestamps)
  tradeStartTime: string;  // e.g. "09:15" — skip entries before this
  tradeEndTime: string;    // e.g. "14:30" — skip entries after this

  // Auto quantity sizing
  useAutoQty: boolean;     // false = use manual tradeQuantity from store
  riskPerTrade: number;    // ₹ risked per trade when useAutoQty is true
  minQuantity: number;     // block trade if auto-qty < this
  maxQuantity?: number;    // block trade if auto-qty > this; 0/undefined = no cap
  // Round auto-qty down to a multiple of this; 1 = no rounding. undefined on configs saved
  // before this field existed, so always read it as `?? DEFAULT_LOT_SIZE`.
  lotSize?: number;

  // Intraday auto square-off
  autoSquareOff: boolean;  // close any open position at squareOffTime
  squareOffTime: string;   // "HH:MM" IST — default "15:10"

  // SL/TP fill price mode — governs every backtest exit (manual + auto), not just auto-engine trades
  // 'exact': fill at the sl/tp price itself the instant intrabar high/low touches it (default — no slippage)
  // 'close': legacy — only fire once candle CLOSE crosses the level, filled at that close (can overshoot the
  //          planned risk when a bar gaps through the level intrabar)
  slTpFillMode?: 'exact' | 'close';

  // Chart trade popup (display only — never read by the engine). Optional so configs
  // saved before these existed need no migration; read as `?? true` / `?? false`.
  showTradeConditions?: boolean; // entry/exit condition blocks — default true
  showLegInfo?: boolean;         // Leg Sequence chips + segment band — default false

  // Bar overlap instrumentation — raw regime metric recorded on trade entries
  barOverlapLookback: number; // bars looked back for the bar-overlap average (default 8)

  // Bar range instrumentation — trend-strength metric recorded on trade entries
  barRangeLookback: number; // bars looked back for bar-range trend-strength instrumentation (default 20)

  // Kaufman Efficiency Ratio instrumentation — trend efficiency metric recorded on trade entries
  efficiencyRatioLookback: number; // bars looked back for Kaufman Efficiency Ratio (default 10)

  // High/low break count instrumentation — momentum/persistence metric recorded on trade entries
  barBreakLookback: number; // bars looked back for high/low break counts (default 20)

  // Bar-quality (BRR) instrumentation — plain + IQR-trimmed body-to-range-ratio averages recorded on trade entries
  barQualityLookback?: number; // bars looked back for both BRR averages, brrAvgAtEntry / brrAvgIQRAtEntry (default 20)

  // EMA slope instrumentation — trend momentum metric recorded on trade entries
  ema21SlopeLookback: number; // bars looked back for EMA21 slope (default 10)
  ema50SlopeLookback: number; // bars looked back for EMA50 slope (default 20)

  // EMA21 interaction (Brooks gap-bar / always-in) instrumentation — recorded on trade entries
  emaInteractionLookback: number; // bars looked back for EMA21 gap-bar/always-in interaction stats (default 20)

  // Minimum bars between two consecutive pivots of the SAME type. A qualifying signal
  // closer than this to the last EMITTED same-type pivot is dropped (keep-first), which
  // stops one uninterrupted impulse from printing an LL and then an HL on adjacent bars.
  // Clamped to [1, 10] on read; see resolveMinPivotGapBars. 1 = legacy, no suppression.
  minPivotGapBars?: number;

  // Swing-break pivot lookback: bull-bull-bear (bear-bear-bull) where the third bar CLOSES
  // beyond both prior lows (highs) and one of the 3 bars holds the extreme of the N bars
  // before the pattern. Clamped to [0, 50] on read; see resolvePivotOptions. 0 = off (default).
  pivotSwingBreakBars?: number;

  // Pivot quality (utils/pivotQuality.ts) — all off by default = legacy pivots. Ratios of
  // the bars' own ranges, never point thresholds. Clamped in indicators' pivotOptionsFrom.
  pivotMinCloseLocPct?: number;  // R1: close ≥ % of range from the far end (0–90, 0 = off) — pin bars become neutral
  pivotMinRangePct?: number;     // R1: bar range ≥ % of avg range of pivotRangeAvgBars (0–100, 0 = off)
  pivotRangeAvgBars?: number;    // R1: window for that average (5–100, default 20)
  pivotRejectionBreak?: boolean; // R3: emit the missed pivot when a counter-swing is broken by a strong bar

  // Consecutive directional-break instrumentation — longest unbroken run of prior-high
  // (or prior-low) breaks within the window (Brooks impulse micro-channel)
  consecutiveBreakLookback?: number; // bars looked back for the consecutive-break run search (default 10)

  // Completed-breakout-leg window bounds — in H/L entry modes the leg-strength metrics
  // (ER, overlap, breaks, ranges, gap-bar, consecutive breaks — NOT EMA slopes) window
  // over the completed leg's own bars instead of the fixed lookbacks above.
  legMinBarCount?: number; // legs shorter than this block auto entries when a leg-strength filter is active (default 5)
  legMaxBarCount?: number; // longer legs are trimmed to their most recent this-many bars (default 15)

  // Leg-sequence context instrumentation — the last N Al Brooks impulse legs plus the
  // pullback candles between them, captured on each trade entry (legSequenceAtEntry)
  legSequenceCount?: number;            // number of impulse legs to keep back from entry (default 10)
  legSequenceDetail?: 'full' | 'avg';   // 'full' keeps per-candle brr/clv/uwr/lwr arrays (in-memory/export); 'avg' keeps only averages (default 'full')

  // Custom entry hook rolling window — how many candles (ending at and including the trigger
  // bar) are handed to a user hook as ctx.candles, so a hook never maintains its own history.
  // Clamped to [50, 5000] on read; see resolveHookLookback (default 1200).
  entryHookLookback?: number;

  // Custom exit hook rolling window — how many candles (ending at and including the current
  // bar) are handed to a user exit hook as ctx.candles. Smaller default than the entry
  // hook's: this context is rebuilt on every bar of every OPEN TRADE rather than on signal
  // bars only, and trade management reads recent action far more than deep history.
  // Clamped to [50, 5000] on read; see resolveExitHookLookback (default 400).
  exitHookLookback?: number;

  // Climax Profit exit hook (strategies/exits/climax.ts). Optional — undefined falls back to
  // DEFAULT_CLIMAX_EXIT (in that file), so saved configs need no migration.
  climaxExitLookback?: number; // prior bars averaged into the baseline candle range (default 20)
  climaxExitMultiple?: number; // bar range ÷ baseline at or above which an in-profit trade is closed (default 4)
  doubleTopMinGap?: number;       // same hook: fewest bars between the two tops/bottoms of a double top/bottom (default 25)
  doubleTopMaxGap?: number;       // same hook: most bars between them — how far back the first top/bottom is searched (default 200)
  doubleTopTolFrac?: number;      // same hook: max price gap between the two tops/bottoms, as a fraction of the pattern height (default 0.2)
  doubleTopReversalFrac?: number; // same hook: retrace from the 2nd top/bottom toward the neckline that counts as strong (default 0.5)
  // Double Sharp Base (strategies/doubleSharpBase.ts) — was the 1st bottom/top a sharp reversal?
  // Read by Candle Statistics → Double Patterns and the Sharp Double Retest exit hook
  // (strategies/exits/doubleSharpRetest.ts; every field except sharpBaseReversalFrac).
  // Defaults in DEFAULT_SHARP_BASE.
  sharpBaseAvgBars?: number;   // bars before the pivot averaged into the range % baseline (default 100)
  sharpBaseBandMult?: number;  // near-pivot band = avg range % × this (default 3)
  sharpBaseLeftBars?: number;  // bars before the pivot checked for near closes (default 25)
  sharpBaseRightBars?: number; // bars after it checked, clipped at the neck bar (default 25)
  sharpBaseMaxLeft?: number;   // sharp = at most this many near closes on the left (default 3)
  sharpBaseMaxRight?: number;  // … and on the right (default 3)
  sharpBaseMaxMidPct?: number;    // … and at most this % of the bars between the two bottoms/tops close near the 1st (default 30; 100 = off)
  sharpBaseMinHeightBand?: number; // … and the neck is at least this many bands from the 1st bottom/top (default 2; 0 = off)
  sharpBaseMinGap?: number;        // Candle Stats + Sharp Double Retest: min gap of the DB/DT, used instead of doubleTopMinGap (default 25, min 2)
  sharpBaseMaxGap?: number;        // Candle Stats + Sharp Double Retest: max gap, instead of doubleTopMaxGap (default = DEFAULT_CLIMAX_EXIT's)
  sharpBaseTolFrac?: number;       // Candle Stats + Sharp Double Retest: level tolerance × height, instead of doubleTopTolFrac (default 0.2)
  sharpBaseReversalFrac?: number;  // Candle Stats only: strong-reversal retrace, instead of doubleTopReversalFrac (default 0.5)
  sharpRetestRevBodyMult?: number; // Sharp Double Retest exit only: bar after B1 body ≥ this × avg range = strong B1 (default 2; 0 = off)
  sharpRetestRev2BarMult?: number; // … OR close 2 bars after B1 ≥ this × avg range from B1 (default 4; 0 = off; both 0 = no check)
  sharpRetestMinProfitR?: number;  // Sharp Double Retest exit only: exit only if open profit ≥ this × initial risk (default 7; 0 = any profit)
  // Climax Reversal exit (exits/climaxReversal.ts).
  // Baseline is climaxExitLookback; defaults in DEFAULT_CLIMAX_EXIT.
  climaxReversalMultiple?: number; // bar range ÷ baseline that makes a climax bar (default 4.5)
  climaxReversalWindow?: number;   // most bars after the climax bar the reversal still counts (default 20)
  // Chop Guard entry hook (strategies/chopGuard.ts). Defaults in DEFAULT_CHOP_GUARD there.
  chopMinEfficiency?: number; // efficiency ratio below which an entry is chop and blocked (default 0.2)
  chopMinEmaAtr?: number;     // close must be ≥ this many ATR beyond EMA21 on the trade side (default 0.4)
  // Retrace Guard entry hook (strategies/retraceGuard.ts). Defaults in DEFAULT_RETRACE_GUARD there.
  retraceGuardMinLegPct?: number; // leg into a swing low/high, % of its start price, that makes it major (default 1.6)
  retraceGuardFrac?: number;      // fraction of that leg the bounce must close beyond to arm; bottom of the blocking zone (default 0.5)
  retraceGuardMaxFrac?: number;   // top of the blocking zone — a trigger closing beyond this fraction of the leg is allowed (default 1.25)
  retraceGuardBullBars?: number;  // decent bounce-direction bars required in a row since the major swing (default 3)
  retraceGuardBodyMult?: number;  // body ÷ mean body of the previous barRangeLookback bars for a decent bar (default 1.0)

  // Strong-trend-day windows read by the Strong-Trend H1 entry hook (strategies/strongTrendH1.ts).
  // Optional — undefined falls back to DEFAULT_TREND_DAY_WINDOWS (in that file), so saved configs need no migration.
  trendDayAdrDays?: number;          // prior sessions averaged for the average daily range (default 10)
  trendDayMultiDayLookback?: number; // sessions before yesterday forming the multi-day range (default 5)
  trendDayLateBars?: number;         // yesterday's last N bars read for the late breakout / climax (default 18)
  trendDayPdhBreakBars?: number;     // today's first N bars in which price must trade above PDH (default 6)
  trendDayFirstHourBars?: number;    // bars counted as today's opening range / first hour (default 12)
  trendDayGapBarsMin?: number;       // bars without an EMA21 touch before an H1 far from the EMA is allowed (default 20)
  trendDayMaxEntries?: number;       // max entries the hook approves per session (default 3)

  // Pivot market-structure classifier (utils/marketStructure) — pivot-only thresholds, all
  // ratios of the segment's own swings. Optional; defaults live in STRUCTURE_PARAM_DEFS.
  structureMaxPivots?: number;
  structureMinSwings?: number;
  structureBreakFrac?: number;
  structureStairsMaxDepth?: number;
  structureStairsMaxTime?: number;
  structureAmpRatio?: number;
  structureTightFrac?: number;
  structureWedgeConvergence?: number;
  structureEscapeFrac?: number;
  // Pivot trendlines (utils/marketStructure/trendlines) — window, touch tolerance and
  // selection bounds. Optional; defaults live in TRENDLINE_PARAM_DEFS.
  trendlineDegree?: number;
  trendlineWindowPivots?: number;
  trendlineTolFrac?: number;
  trendlineMaxViolations?: number;
  trendlineMinTouches?: number;
  trendlineTopN?: number;
  // Which classifier picks the regime rule-set (and feeds ltMarket everywhere in the engine).
  // 'ema' (default, undefined) = analyzeMarketStructureAt; 'pivot' = the pivot structure
  // mapped via structureToLtMarket. htMarket stays EMA-based either way.
  regimeSource?: 'ema' | 'pivot';

  // Per-regime rule sets
  uptrend: RegimeRules;   // Bull-Trend, Bull-Trending-range
  downtrend: RegimeRules; // Bear-Trend, Bear-Trending-range
  range: RegimeRules;     // Range
  reversal: RegimeRules;  // Bull-Reversal, Bear-Reversal
}

/** Minimum same-type pivot separation, clamped. Every caller of calculatePivotPoints /
 *  getPivotPointsUpTo that has a config in hand should resolve through this rather than
 *  reading config.minPivotGapBars directly — configs saved before the field existed have
 *  it undefined. */
export function resolveMinPivotGapBars(
  config: Pick<AutoBacktestConfig, 'minPivotGapBars'>,
): number {
  const raw = config.minPivotGapBars ?? DEFAULT_MIN_PIVOT_GAP_BARS;
  if (!Number.isFinite(raw)) return DEFAULT_MIN_PIVOT_GAP_BARS;
  return Math.min(MIN_PIVOT_GAP_BARS_MAX, Math.max(MIN_PIVOT_GAP_BARS_MIN, Math.floor(raw)));
}

/** Every pivot-affecting setting, clamped, as one stable (interned) object. Pass this — not
 *  the bare gap — to calculatePivotPoints / getPivotPointsUpTo wherever a config is in hand. */
export function resolvePivotOptions(
  config: Pick<AutoBacktestConfig, PivotConfigKey>,
): PivotOptions {
  return pivotOptionsFrom(config);
}

// ─── Regime source ────────────────────────────────────────────────────────────

/** The single chokepoint every engine call site reads market structure through. With
 *  regimeSource 'ema' (the default) it IS analyzeMarketStructureAt; with 'pivot' the
 *  ltMarket label comes from the pivot classifier instead (htMarket unchanged). */
export function resolveLtMarketAt(
  candles: Candle[],
  currentIndex: number,
  pivots: PivotPoint[],
  config: AutoBacktestConfig,
): { ltMarket: string; htMarket: string } {
  const read = analyzeMarketStructureAt(candles, currentIndex, pivots);
  if (config.regimeSource !== 'pivot') return read;
  return { ltMarket: structureToLtMarket(getStructureAt(candles, currentIndex, config)), htMarket: read.htMarket };
}

/** Pivot structure gate. A no-op (true) when neither filter is set. */
export function passesPivotStructure(rules: RegimeRules, state: StructureState | null): boolean {
  const broad = rules.pivotStructureFilter ?? 'any';
  const subs = rules.pivotSubFilter ?? [];
  if (broad === 'any' && subs.length === 0) return true;
  if (!state) return false;
  if (broad !== 'any' && state.broad !== broad) return false;
  if (subs.length > 0 && (state.sub === null || !subs.includes(state.sub))) return false;
  return true;
}

export function pivotStructureActive(rules: RegimeRules): boolean {
  return (rules.pivotStructureFilter ?? 'any') !== 'any' || (rules.pivotSubFilter?.length ?? 0) > 0;
}

// ─── Regime key mapping ───────────────────────────────────────────────────────

export type RegimeKey = 'uptrend' | 'downtrend' | 'range' | 'reversal';

export function getRegimeKey(ltMarket: string): RegimeKey {
  if (ltMarket === 'Bull-Trend' || ltMarket === 'Bull-Trending-range') return 'uptrend';
  if (ltMarket === 'Bear-Trend' || ltMarket === 'Bear-Trending-range') return 'downtrend';
  if (ltMarket === 'Bull-Reversal' || ltMarket === 'Bear-Reversal') return 'reversal';
  return 'range';
}

export const REGIME_LABELS: Record<RegimeKey, string> = {
  uptrend: 'Uptrend',
  downtrend: 'Downtrend',
  range: 'Range',
  reversal: 'Reversal',
};

// ─── Defaults ─────────────────────────────────────────────────────────────────

const defaultLongRules: RegimeRules = {
  enabled: false,
  direction: 'LONG_ONLY',
  entryMode: 'CONFLUENCE',
  allowH1: true,
  allowH2: true,
  allowL1: false,
  allowL2: false,
  confluenceLookback: 5,
  ltPivotSequence: 'any',
  maFilter: 'above_ema21',
  htStructureFilter: 'bull_trend',
  ltStructureFilter: 'any',
  // Pre-enabled quality-setup filters — thresholds are scale-invariant (ratios, or
  // sign-only slope) so they're safe defaults across instruments/timeframes.
  barOverlapFilter: 'max',
  barOverlapThreshold: 0.4,
  barRangeFilter: 'dominance',
  barRangeDominanceThreshold: 1.0,
  ema21SlopeFilter: 'min',
  ema21SlopeThreshold: 0,
  ema50SlopeFilter: 'min',
  ema50SlopeThreshold: 0,
  slMethod: 'pivot',
  slAtrMultiplier: 1.5,
  slFixedPoints: 50,
  targetRR: 2,
};

const defaultShortRules: RegimeRules = {
  ...defaultLongRules,
  direction: 'SHORT_ONLY',
  allowH1: false,
  allowH2: false,
  allowL1: true,
  allowL2: true,
  maFilter: 'above_ema21',
  htStructureFilter: 'bear_trend',
};

const defaultRangeRules: RegimeRules = {
  ...defaultLongRules,
  direction: 'BOTH',
  entryMode: 'PIVOT',
  ltPivotSequence: 'any',
  maFilter: 'on_or_above_ema21',
  htStructureFilter: 'any',
  targetRR: 1.5,
  allowH1: true,
  allowH2: true,
  allowL1: true,
  allowL2: true,
  // Range/reversal regimes are chop-tolerant — don't inherit uptrend/downtrend's
  // trend-quality gates by default.
  barOverlapFilter: 'none',
  barRangeFilter: 'none',
  ema21SlopeFilter: 'none',
  ema50SlopeFilter: 'none',
};

// Price-action-only base for the trendline preset: no EMA / EMA-derived structure gates,
// H/L signal trigger, trendline stop. Each regime adds its pivot-structure gate and setup.
const trendlinePaRules: RegimeRules = {
  ...defaultRangeRules,
  enabled: true,
  entryMode: 'H_SIGNAL',
  maFilter: 'none',
  htStructureFilter: 'any',
  ltStructureFilter: 'any',
  slMethod: 'trendline',
  targetRR: 2,
};

// ─── Multi-trade mode ────────────────────────────────────────────────────────
// "Skip if open" unchecked turns the engine from one-net-position into N
// independent concurrent trades. Everything that behaves differently in that
// mode is gated on this single predicate — it is never true in live mode and
// never true while "Skip if open" is checked, so the default/manual/live paths
// are untouched.

export const MULTI_TRADE_DEFAULT_CAP = 5;
export const DEFAULT_LOT_SIZE = 65;

export function isMultiTradeMode(s: {
  isLiveMode: boolean;
  autoBacktestConfig: AutoBacktestConfig;
}): boolean {
  return !s.isLiveMode && s.autoBacktestConfig.enabled && s.autoBacktestConfig.skipIfPositionOpen === false;
}

export const defaultAutoBacktestConfig: AutoBacktestConfig = {
  enabled: false,
  skipIfPositionOpen: true,
  maxOpenPositions: MULTI_TRADE_DEFAULT_CAP,
  tradeStartTime: '09:15',
  tradeEndTime: '14:45',
  useAutoQty: true,
  riskPerTrade: 10000,
  minQuantity: 1,
  maxQuantity: 0,
  lotSize: DEFAULT_LOT_SIZE,
  autoSquareOff: true,
  squareOffTime: '15:10',
  slTpFillMode: 'exact',
  showTradeConditions: true,
  showLegInfo: false,
  barOverlapLookback: 8,
  barRangeLookback: 20,
  efficiencyRatioLookback: 10,
  barBreakLookback: 20,
  barQualityLookback: 20,
  ema21SlopeLookback: 10,
  ema50SlopeLookback: 20,
  emaInteractionLookback: 20,
  consecutiveBreakLookback: 10,
  legMinBarCount: 5,
  legMaxBarCount: 15,
  legSequenceCount: 10,
  legSequenceDetail: 'full',
  uptrend: { ...defaultLongRules, enabled: true },
  downtrend: { ...defaultShortRules, enabled: true },
  range: { ...defaultRangeRules, enabled: false },
  reversal: { ...defaultRangeRules, enabled: false, entryMode: 'CONFLUENCE', direction: 'BOTH', targetRR: 2 },
};

// ─── Presets ─────────────────────────────────────────────────────────────────

export const AUTO_BT_PRESETS: Record<string, Partial<AutoBacktestConfig>> = {
  'Trend Follow': {
    skipIfPositionOpen: true,
    uptrend: {
      enabled: true,
      direction: 'LONG_ONLY',
      entryMode: 'CONFLUENCE',
      allowH1: true, allowH2: true, allowL1: false, allowL2: false,
      confluenceLookback: 5,
      ltPivotSequence: 'HH-HL',
      maFilter: 'above_ema21',
      htStructureFilter: 'bull_trend',
      barOverlapFilter: 'max',
      barOverlapThreshold: 0.4,
      barRangeFilter: 'dominance',
      barRangeDominanceThreshold: 1.0,
      ema21SlopeFilter: 'min',
      ema21SlopeThreshold: 0,
      ema50SlopeFilter: 'min',
      ema50SlopeThreshold: 0,

      slMethod: 'pivot',
      slAtrMultiplier: 1.5,
      slFixedPoints: 50,
      targetRR: 2,
    },
    downtrend: {
      enabled: true,
      direction: 'SHORT_ONLY',
      entryMode: 'CONFLUENCE',
      allowH1: false, allowH2: false, allowL1: true, allowL2: true,
      confluenceLookback: 5,
      ltPivotSequence: 'LH-LL',
      maFilter: 'above_ema21',
      htStructureFilter: 'bear_trend',
      barOverlapFilter: 'max',
      barOverlapThreshold: 0.4,
      barRangeFilter: 'dominance',
      barRangeDominanceThreshold: 1.0,
      ema21SlopeFilter: 'min',
      ema21SlopeThreshold: 0,
      ema50SlopeFilter: 'min',
      ema50SlopeThreshold: 0,

      slMethod: 'pivot',
      slAtrMultiplier: 1.5,
      slFixedPoints: 50,
      targetRR: 2,
    },
    range: {
      enabled: false,
      direction: 'BOTH',
      entryMode: 'PIVOT',
      allowH1: true, allowH2: true, allowL1: true, allowL2: true,
      confluenceLookback: 5,
      ltPivotSequence: 'any',
      maFilter: 'on_or_above_ema21',
      htStructureFilter: 'any',

      slMethod: 'pivot',
      slAtrMultiplier: 1.5,
      slFixedPoints: 50,
      targetRR: 1.5,
    },
    reversal: {
      enabled: false,
      direction: 'BOTH',
      entryMode: 'CONFLUENCE',
      allowH1: true, allowH2: true, allowL1: true, allowL2: true,
      confluenceLookback: 5,
      ltPivotSequence: 'any',
      maFilter: 'on_or_above_ema21',
      htStructureFilter: 'any',

      slMethod: 'atr',
      slAtrMultiplier: 1.5,
      slFixedPoints: 50,
      targetRR: 2,
    },
  },
  'Range Trader': {
    skipIfPositionOpen: true,
    uptrend: { ...defaultLongRules, enabled: false },
    downtrend: { ...defaultShortRules, enabled: false },
    range: {
      enabled: true,
      direction: 'BOTH',
      entryMode: 'PIVOT',
      allowH1: true, allowH2: true, allowL1: true, allowL2: true,
      confluenceLookback: 5,
      ltPivotSequence: 'any',
      maFilter: 'on_or_above_ema21',
      htStructureFilter: 'any',

      slMethod: 'pivot',
      slAtrMultiplier: 1.5,
      slFixedPoints: 50,
      targetRR: 1.5,
    },
    reversal: { ...defaultRangeRules, enabled: false },
  },
  'All Regimes': {
    skipIfPositionOpen: true,
    uptrend: { ...defaultLongRules, enabled: true },
    downtrend: { ...defaultShortRules, enabled: true },
    range: { ...defaultRangeRules, enabled: true, targetRR: 1.5 },
    reversal: { ...defaultRangeRules, enabled: true, entryMode: 'CONFLUENCE', direction: 'BOTH', targetRR: 2 },
  },
  // Price action only — the setup follows the pivot market structure: trends buy/sell the
  // pullback to the with-trend line, ranges fade a failed breakout of a line toward the
  // opposite line, and a break-and-retest catches the turn. Every regime is also gated on
  // the pivot structure itself, because the engine tries every enabled regime each bar.
  'Trendline (structure-aware)': {
    skipIfPositionOpen: true,
    regimeSource: 'pivot',
    uptrend: {
      ...trendlinePaRules, direction: 'LONG_ONLY', allowL1: false, allowL2: false,
      pivotStructureFilter: 'up', trendlineSetup: 'bounce', exitTrailTrendline: true, exitOnTrendlineBreak: true,
    },
    downtrend: {
      ...trendlinePaRules, direction: 'SHORT_ONLY', allowH1: false, allowH2: false,
      pivotStructureFilter: 'down', trendlineSetup: 'bounce', exitTrailTrendline: true, exitOnTrendlineBreak: true,
    },
    range: {
      ...trendlinePaRules, pivotStructureFilter: 'range', trendlineSetup: 'failed_break',
      targetMode: 'trendline', targetRR: 1.5,
    },
    reversal: { ...trendlinePaRules, trendlineSetup: 'break_retest', exitOnTrendlineBreak: true },
  },
};

// ─── Signal result ────────────────────────────────────────────────────────────

// Bundle of instrumentation metrics computed once per bar in evaluateAutoSignals —
// reused both for filter gating (evalLong/evalShort) and, via AutoSignal.entryMetrics,
// for stamping the resulting Trade record without recomputing.
export interface EntryMetricsSnapshot {
  barOverlapAvg?: number;
  barRangeAvg?: number;
  bullBarRangeAvg?: number;
  bearBarRangeAvg?: number;
  efficiencyRatio?: number;
  highBreakCount?: number;
  lowBreakCount?: number;
  brrAvg?: number;
  brrAvgIQR?: number;
  rangeAvg?: number;
  rangeAvgIQR?: number;
  bodyAvg?: number;
  bodyAvgIQR?: number;
  ema21Slope?: number;
  ema50Slope?: number;
  ema20GapBarRatio?: number;
  ema20CloseAboveRatio?: number;
  ema20InteractionWindow?: number;
  pivotHighSeq?: string[];
  pivotLowSeq?: string[];
  pivotGapAvgBars?: number;
  // Length verdict on the completed breakout-leg window the strength metrics above were
  // graded over. Undefined when the currentIndex fallback windows were used instead —
  // PIVOT mode, manual entry with no completed leg yet, or degenerate leg.
  legTooShort?: boolean; // leg shorter than legMinBarCount — auto entries with leg-strength filters active are blocked
  maxConsecutiveHighBreaks?: number;
  maxConsecutiveLowBreaks?: number;
  // Trendline read at the entry bar (utils/marketStructure/trendlines) — stamped onto the
  // signal only, never computed for bars that do not trade. Distances in median swings,
  // + on the line's own side (above support / below resistance).
  tlStrength?: number;      // signed trend strength: + up, − down (0–1 magnitude)
  tlSupDist?: number;
  tlResDist?: number;
  tlChannel?: 'parallel' | 'converging' | 'expanding';
  tlSetup?: TrendlineSetupKind;
}

export interface AutoSignal {
  type: 'BUY' | 'SELL';
  entryPrice: number;
  sl: number;
  tp: number;
  reason: string;
  regime: RegimeKey;
  ltMarket: string;
  htMarket: string;
  llhhPivot: string;
  entryMetrics?: EntryMetricsSnapshot;
  // Set only when a custom entry hook returned an explicit quantity. Undefined leaves
  // sizing to the engine's useAutoQty / riskPerTrade / minQuantity path — see
  // resolveTradeQuantity, which every caller must go through.
  quantity?: number;
  // Which hook produced or approved this signal, for trade attribution.
  hookId?: string;
}

// ─── Main export ──────────────────────────────────────────────────────────────

// The completed breakout-leg window (from AlBrooksMarker.legStartIndex/legEndIndex,
// or calculateAlBrooksLegs for manual entries) over which the trend-strength metrics
// are computed for pullback-continuation entries.
export interface LegWindow {
  startIndex: number;
  endIndex: number;
}

// Instrumentation snapshot for a single bar — shared by evaluateAutoSignals' filter
// gating (below), manual trade entry recording (sharedActions), and the config UI's
// live filter-preview (autobacktest-visuals/). Kept as one function so every call
// site derives every metric identically.
//
// When legWindow is given (H/L-signal entries + direction-matched manual entries),
// the leg-strength metrics (ER, overlap, breaks, bar ranges, EMA20 gap-bar,
// consecutive breaks) window over the COMPLETED breakout leg's own bars — from the
// last H/L fired before the breakout to the swing extreme frozen at the next
// pullback — trimmed to the most recent legMaxBarCount bars for long legs. Pair-wise
// metrics (overlap, breaks, ER, consecutive runs) use windowBars-1 comparisons so
// the window never reaches the bar before the leg start. Legs shorter than
// legMinBarCount are flagged legTooShort (auto entries block on it when a
// leg-strength filter is active; manual entries record over the available bars).
// EMA slopes deliberately keep their configured lookbacks (leg-end anchored).
// Inherently-"now" context (pivots, EMA20 close-above bias) always stays at
// currentIndex. Without legWindow (PIVOT mode, or no completed leg), everything
// windows at currentIndex with the configured Instrumentation Lookbacks, as before.
export function computeEntryMetrics(
  candles: Candle[],
  currentIndex: number,
  config: AutoBacktestConfig,
  legWindow?: LegWindow | null
): EntryMetricsSnapshot {
  const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
  const pivotSeqStats = getPivotSequenceStats(pivots, 4);

  const leg = legWindow && legWindow.endIndex >= 0 ? legWindow : null;
  const end = leg ? leg.endIndex : currentIndex;
  const legBarCount = leg ? Math.max(1, leg.endIndex - leg.startIndex + 1) : undefined;
  const windowBars = legBarCount !== undefined
    ? Math.min(legBarCount, config.legMaxBarCount ?? 15)
    : undefined;

  const barOverlapRatios = calculateBarOverlap(candles, end,
    windowBars !== undefined ? windowBars - 1 : (config.barOverlapLookback ?? 8));
  const barRangeSamples = calculateBarRanges(candles, end,
    windowBars ?? (config.barRangeLookback ?? 20));
  const { barRangeAvg, bullBarRangeAvg, bearBarRangeAvg } = averageBarRanges(barRangeSamples);
  const { highBreakCount, lowBreakCount } =
    calculateBarBreaks(candles, end,
      windowBars !== undefined ? windowBars - 1 : (config.barBreakLookback ?? 20));
  const barQualitySamples = calculateBarQuality(candles, end,
    windowBars ?? (config.barQualityLookback ?? 20));
  // Both BRR averages over the SAME window: the plain mean (every bar counted) and
  // the IQR-trimmed mean (Tukey-fence outliers dropped). Kept side by side so a
  // window skewed by one freak bar is visible as a gap between the two.
  const { brrAvg, rangeAvg, bodyAvg } = averageBarQuality(barQualitySamples);
  const { brrAvgIQR, rangeAvgIQR, bodyAvgIQR } = averageBarQualityIQR(barQualitySamples);
  const legInteraction = calculateEMAInteraction(candles, end, 21,
    windowBars ?? (config.emaInteractionLookback ?? 20));
  // Close-above bias is "always-in" context at the entry bar, not a leg-strength
  // metric — so it windows at currentIndex (with its configured lookback) even
  // when the leg window is active.
  const entryInteraction = end === currentIndex && windowBars === undefined
    ? legInteraction
    : calculateEMAInteraction(candles, currentIndex, 21, config.emaInteractionLookback ?? 20);
  const gapBarRatio = legInteraction.gapBarRatio;
  const closeAboveRatio = entryInteraction.closeAboveRatio;
  const ema20InteractionWindow = entryInteraction.barsCompared;
  const consecutiveBreaks = calculateConsecutiveBreaks(candles,
    windowBars !== undefined ? end - windowBars + 1 : end - (config.consecutiveBreakLookback ?? 10),
    end);
  return {
    barOverlapAvg: averageBarOverlap(barOverlapRatios),
    barRangeAvg,
    bullBarRangeAvg,
    bearBarRangeAvg,
    efficiencyRatio: calculateEfficiencyRatio(candles, end,
      windowBars !== undefined ? windowBars - 1 : (config.efficiencyRatioLookback ?? 10)),
    highBreakCount,
    lowBreakCount,
    brrAvg,
    brrAvgIQR,
    rangeAvg,
    rangeAvgIQR,
    bodyAvg,
    bodyAvgIQR,
    ema21Slope: calculateEMASlope(candles, end, 21, config.ema21SlopeLookback ?? 10),
    ema50Slope: calculateEMASlope(candles, end, 50, config.ema50SlopeLookback ?? 20),
    ema20GapBarRatio: gapBarRatio,
    ema20CloseAboveRatio: closeAboveRatio,
    ema20InteractionWindow,
    pivotHighSeq: pivotSeqStats.highSeq,
    pivotLowSeq: pivotSeqStats.lowSeq,
    pivotGapAvgBars: averagePivotGapBars(pivotSeqStats),
    legTooShort: legBarCount !== undefined
      ? legBarCount < (config.legMinBarCount ?? 5)
      : undefined,
    maxConsecutiveHighBreaks: consecutiveBreaks.maxConsecutiveHighBreaks,
    maxConsecutiveLowBreaks: consecutiveBreaks.maxConsecutiveLowBreaks,
  };
}

// ─── Custom entry hook plumbing ───────────────────────────────────────────────

/** Per-bar hook environment, built once in evaluateAutoSignals and shared by every regime
 *  tried at that bar. The context itself is built per (regime, direction) because it carries
 *  the regime's rules and its instrumentation snapshot. */
export interface HookBarEnv {
  /** The trigger this regime's Entry Mode sees at this bar, or null. Null means the hook
   *  does not run for that regime here. Memoized per entry mode — at most 3 per bar. */
  triggerFor: (rules: RegimeRules) => HookTrigger | null;
  /** Scratch + error bookkeeping that persists across bars for the whole run. */
  runState: HookRunState;
  /** The completed breakout leg on the trigger's own side, or null. Depends only on the
   *  side, so both hook modes hand the hook the same leg. */
  legWindowFor: (trigger: HookTrigger | null) => LegWindow | null;
  buildCtx: (args: {
    rules: RegimeRules;
    regime: RegimeKey;
    trigger: HookTrigger;
    metrics: EntryMetricsSnapshot;
    logs: string[];
  }) => EntryHookContext;
}

/**
 * The hook trigger for one regime at one bar, following that regime's Entry Mode — the same
 * setting that decides what the built-in chain enters on, so a hook and the chain it gates
 * or replaces always agree on WHICH bars are candidates:
 *
 * - `PIVOT`      — the bar a pivot is confirmed on (side from the pivot type).
 * - `H_SIGNAL`   — the raw H/L label, any count.
 * - `CONFLUENCE` — the raw H/L label, only with a same-side pivot within confluenceLookback
 *                  (the same findRecent*Pivot window evalLong/evalShort apply).
 */
export function resolveHookTrigger(
  rules: Pick<RegimeRules, 'entryMode' | 'confluenceLookback'>,
  signal: HookTrigger | null,
  currentPivot: PivotPoint | null,
  pivots: PivotPoint[],
  currentIndex: number,
  candles: Candle[]
): HookTrigger | null {
  if (rules.entryMode === 'PIVOT') {
    if (!currentPivot) return null;
    return {
      source: 'pivot',
      label: 'Pivot',
      side: currentPivot.type === 'bullish' ? 'long' : 'short',
      count: 0,
      barIndex: currentIndex,
      pivot: currentPivot,
    };
  }
  if (!signal) return null;
  if (rules.entryMode === 'H_SIGNAL') return signal;
  const recent = signal.side === 'long'
    ? findRecentBullPivot(pivots, currentIndex, candles, rules.confluenceLookback)
    : findRecentBearPivot(pivots, currentIndex, candles, rules.confluenceLookback);
  return recent ? { ...signal, pivot: recent } : null;
}

/** What a regime's hook settings resolve to. */
export interface ResolvedHook {
  mode: 'gate' | 'replace';
  id: string;
  /** null when the configured id is not in the registry — the regime then takes no trades,
   *  rather than silently falling back to the built-in chain. A hook the user switched on
   *  must never be skipped without saying so (same reasoning as passesLegPattern). */
  hook: EntryHook | null;
}

export function resolveEntryHook(rules: RegimeRules): ResolvedHook | null {
  const mode = rules.entryHookMode ?? 'off';
  if (mode !== 'gate' && mode !== 'replace') return null;
  const ids = entryHookStackIds(rules);
  if (ids.length === 0) return null; // a mode with no hook chosen is still the identity state
  // Every id in the stack must resolve: one unknown id fails the whole stack closed, the same
  // as an unknown primary, rather than quietly trading on the hooks that did resolve.
  const parts = ids.map(id => ({ id, hook: getEntryHook(id) }));
  const hook = parts.every(p => p.hook)
    ? allOfEntry(parts as { id: string; hook: EntryHook }[])
    : null;
  return { mode, id: ids.join('+'), hook };
}

/** Primary entry hook id followed by its stacked extras (deduped, blanks dropped). Empty when
 *  no primary is chosen — extras never run on their own. */
export function entryHookStackIds(rules: RegimeRules): string[] {
  return hookStackIds(rules.entryHookId, rules.entryHookExtraIds);
}

/** Exit-side twin of entryHookStackIds. */
export function exitHookStackIds(rules: RegimeRules): string[] {
  return hookStackIds(rules.exitHookId, rules.exitHookExtraIds);
}

function hookStackIds(primary: string | undefined, extras: string[] | undefined): string[] {
  if (!primary) return [];
  const out = [primary];
  for (const id of extras ?? []) if (id && !out.includes(id)) out.push(id);
  return out;
}

/** True when this regime consults a hook at all — used to widen the allowed H/L set. */
export function entryHookActive(rules: RegimeRules): boolean {
  return resolveEntryHook(rules) !== null;
}

/** Fold a hook's logs and reason into the engine's own reason string. */
function hookReason(base: string, decision: NormalizedDecision, hookId: string): string {
  const head = decision.reason ?? base;
  const tail = decision.logs.length > 0 ? ` | ${decision.logs.join(' ; ')}` : '';
  return `${head} [hook:${hookId}]${tail}`;
}

export function evaluateAutoSignals(
  candles: Candle[],
  currentIndex: number,
  config: AutoBacktestConfig,
  // Per-RUN hook state — the scratch object hooks keep across bars, plus trapped-error
  // bookkeeping. Owned by the caller (batch simulator / store action) because this function
  // is per-bar and stateless. Omitted, each bar gets a fresh one: hooks still work, but
  // ctx.state no longer carries between bars.
  hookRunState?: HookRunState
): AutoSignal | null {
  if (currentIndex < 50 || candles.length < 51) return null;

  const currentCandle = candles[currentIndex];
  const currentTs = currentCandle.timestamp;

  // Pre-compute indicators (shared across every regime's evaluation below) —
  // cached lookups against the full candles array so a bar-by-bar auto-backtest
  // run doesn't re-derive pivots/AlBrooks/EMA/ATR from scratch every single bar.
  const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
  const alBrooks = getAlBrooksMarkersUpTo(candles, currentIndex);
  const ema21 = getEmaAt(candles, currentIndex, 21);
  const ema60 = getEmaAt(candles, currentIndex, 60);
  const atr = getAtrAt(candles, currentIndex);

  // Detect regime from LT market structure
  const { ltMarket, htMarket } = resolveLtMarketAt(candles, currentIndex, pivots, config);
  const matchedRegime = getRegimeKey(ltMarket);
  // Pivot structure — read lazily: only a regime with a pivot-structure gate pays for it
  // (the timeline itself is built once per candles array and cached).
  let pivotStructureMemo: StructureState | null | undefined;
  const pivotStructure = () =>
    pivotStructureMemo === undefined ? (pivotStructureMemo = getStructureAt(candles, currentIndex, config)) : pivotStructureMemo;
  // Trendlines — same lazy pattern: only a regime with a trendline setup / stop / target
  // pays for them. Setups are cached per (kind, bars, zone) across the regimes tried.
  let tlStateMemo: TrendlineState | null | undefined;
  const tlState = () =>
    tlStateMemo === undefined ? (tlStateMemo = getTrendlinesAt(candles, currentIndex, config)) : tlStateMemo;
  const tlSetupCache = new Map<string, TrendlineSetupPair>();
  const tlSetupFor = (rules: RegimeRules): TrendlineSetupPair | null => {
    const kind = trendlineSetupKind(rules);
    if (!kind) return null;
    const bars = Math.max(1, Math.floor(rules.trendlineSetupBars ?? 6));
    const zone = rules.trendlineSetupZone ?? 1;
    const key = `${kind}|${bars}|${zone}`;
    let hit = tlSetupCache.get(key);
    if (!hit) {
      hit = getTrendlineSetupAt(candles, currentIndex, config, kind, bars, zone) ?? { long: null, short: null };
      tlSetupCache.set(key, hit);
    }
    return hit;
  };

  // Shared indicators at this bar
  const currentPivot = pivots.find(p => p.time === currentTs) ?? null;
  const currentAbMarker = alBrooks.find(m => m.time === currentTs) ?? null;
  const pivotSeq = getPivotSeq(pivots);

  // Try the auto-detected regime first — this reproduces the old single-regime behavior
  // exactly when only that regime is configured. Then fall back to any other *enabled*
  // regime, so a regime's H1/H2/entry setup fires whenever its own rules (enabled, HT
  // filter, quality filters) pass, instead of being silently skipped just because the
  // bar happens to be classified into a different regime than the one you configured.
  const regimeOrder: RegimeKey[] = [
    matchedRegime,
    ...(['uptrend', 'downtrend', 'range', 'reversal'] as RegimeKey[]).filter(k => k !== matchedRegime),
  ];

  // computeEntryMetrics's result depends only on (candles, currentIndex, config's
  // GLOBAL lookback fields, legWindow) — never on which regime is asking — and
  // legWindow itself is derived only from currentAbMarker + entryMode==='PIVOT',
  // both bar-level, not per-regime. So across the up-to-4 regimes tried below there
  // are at most 2 distinct snapshots (PIVOT-mode window vs. the one shared H/L leg
  // window). Cache per bar instead of recomputing per regime.
  const entryMetricsCache = new Map<string, EntryMetricsSnapshot>();
  const getEntryMetrics = (legWindow: LegWindow | null): EntryMetricsSnapshot => {
    const key = legWindow ? `${legWindow.startIndex}-${legWindow.endIndex}` : 'none';
    let cached = entryMetricsCache.get(key);
    if (!cached) {
      cached = computeEntryMetrics(candles, currentIndex, config, legWindow);
      entryMetricsCache.set(key, cached);
    }
    return cached;
  };

  // Leg-pattern feature window — same per-bar-cache reasoning as entryMetrics above, but
  // built LAZILY: it is the single most expensive thing on this path, and a session with
  // no pattern configured must never pay for it. Nothing here runs unless some enabled
  // regime's pattern gate actually asks. Keyed on detail because the up-to-4 regimes tried
  // per bar may differ in whether they need the per-candle arrays.
  //
  // legSequenceCount / barRangeLookback / barOverlapLookback all come from Session
  // Settings — no metric window is a literal at this call site.
  const legWindowCache = new Map<string, LegPatternWindow>();
  const legPatternCtx: LegPatternCtx = needsPerCandle => {
    const key = needsPerCandle ? 'full' : 'avg';
    let cached = legWindowCache.get(key);
    if (!cached) {
      cached = buildLegWindow(candles, currentIndex, {
        windowLegs: config.legSequenceCount ?? 10,
        needsPerCandle,
        baselineLookback: config.barRangeLookback,
        overlapLookback: config.barOverlapLookback,
        structureConfig: config,
      });
      legWindowCache.set(key, cached);
    }
    return cached;
  };

  // Custom entry hook environment for this bar. The trigger read comes off the same shared
  // AlBrooks cache the rest of the engine uses, but from `signalsByBar` rather than
  // `markers`: that array is dense, causal by construction and UNFILTERED, so H3/H4/L5 are
  // all present. `markers` is depth-filtered and would silently drop them.
  //
  // Only the label read happens eagerly (one array index). The per-regime trigger — which
  // applies that regime's Entry Mode — and the context are resolved lazily, and only once a
  // regime actually has a hook to run.
  const hookSignal = hookTriggerAt(candles, currentIndex);
  const hookTriggerCache = new Map<string, HookTrigger | null>();

  // The completed breakout leg the hook grades, on the TRIGGER's own side. Derived from
  // getAlBrooksLegsAt rather than currentAbMarker.legStartIndex, because a marker can have
  // been suppressed by the pullback-depth filter on exactly the H3+/L3+ bars this feature
  // exists to reach — leaving the hook with no leg on the bars it most wants one.
  const hookLegWindowFor = (trigger: HookTrigger | null): LegWindow | null => {
    if (!trigger) return null;
    const { bull, bear } = getAlBrooksLegsAt(candles, currentIndex);
    const leg = trigger.side === 'long' ? bull : bear;
    return leg ? { startIndex: leg.startIndex, endIndex: leg.endIndex } : null;
  };

  const hookEnv: HookBarEnv = {
    triggerFor: rules => {
      const key = `${rules.entryMode}:${rules.confluenceLookback}`;
      if (!hookTriggerCache.has(key)) {
        hookTriggerCache.set(key, resolveHookTrigger(rules, hookSignal, currentPivot, pivots, currentIndex, candles));
      }
      return hookTriggerCache.get(key)!;
    },
    runState: hookRunState ?? createHookRunState(),
    legWindowFor: hookLegWindowFor,
    buildCtx: ({ rules, regime, trigger, metrics, logs }) => buildEntryHookContext({
      candles,
      currentIndex,
      config,
      rules,
      regime,
      trigger,
      ltMarket,
      htMarket,
      pivotSeq,
      pivots,
      ema21,
      ema60,
      atr,
      metrics,
      legWindow: hookLegWindowFor(trigger),
      state: hookEnv.runState.state,
      logs,
    }),
  };

  for (const regime of regimeOrder) {
    const regimeRules = config[regime];
    if (!regimeRules.enabled) continue;
    if (!passesStructureFilter(regimeRules.htStructureFilter, htMarket)) continue;
    if (!passesStructureFilter(regimeRules.ltStructureFilter, ltMarket)) continue;
    if (pivotStructureActive(regimeRules) && !passesPivotStructure(regimeRules, pivotStructure())) continue;

    // Trendline setup gate — a location condition; with no setup on either side the regime
    // cannot fire this bar. The side check happens in evalLong/evalShort (and the hook path).
    const tlSetup = tlSetupFor(regimeRules);
    if (tlSetup && !tlSetup.long && !tlSetup.short) continue;
    const extras = riskExtras(regimeRules, tlSetup, tlState);

    // ── Custom entry hook, 'replace' mode ────────────────────────────────────
    // The whole passesXxx chain and the leg-strength block below are skipped: the hook IS
    // the strategy. It still runs behind the enabled + structure + trendline-setup gates
    // above, so a regime can still refuse to fire outside its intended market structure.
    const resolvedHook = resolveEntryHook(regimeRules);
    if (resolvedHook?.mode === 'replace') {
      const signal = evalHook(
        regimeRules, resolvedHook, hookEnv, currentCandle,
        getEntryMetrics(hookEnv.legWindowFor(hookEnv.triggerFor(regimeRules))), pivots, currentIndex, candles, atr,
        pivotSeq, ltMarket, htMarket, regime, extras
      );
      if (signal && (!tlSetup || tlSetup[signal.type === 'BUY' ? 'long' : 'short'])) {
        return stampTrendline(signal, candles, currentIndex, tlState, tlSetup);
      }
      continue; // 'replace' never falls through to the built-in chain
    }

    // For pullback-continuation entries (H_SIGNAL/CONFLUENCE), the leg-strength filters
    // (ER, Bar Overlap, Break Count, ranges, gap-bar, consecutive breaks) window over the
    // COMPLETED breakout leg the marker carries — last H/L fired before the breakout up
    // to the swing extreme frozen at the next pullback, held constant for every signal of
    // the same pullback — trimmed to legMaxBarCount. PIVOT-mode entries have no pullback
    // concept, so they keep the configured lookback windows ending at currentIndex.
    const legWindow = (regimeRules.entryMode !== 'PIVOT' && currentAbMarker
      && currentAbMarker.legStartIndex !== undefined && currentAbMarker.legEndIndex !== undefined)
      ? { startIndex: currentAbMarker.legStartIndex, endIndex: currentAbMarker.legEndIndex }
      : null;

    // Instrumentation snapshot — computed once per candidate regime, used both for filter
    // gating below and (via the returned AutoSignal.entryMetrics) for stamping the resulting
    // Trade without recomputing.
    const entryMetrics = getEntryMetrics(legWindow);

    // Leg-strength filters grade the previous completed leg — with any of them active,
    // an H/L entry with no completed leg yet, or a leg shorter than legMinBarCount, is
    // unproven strength: block it (PIVOT mode is exempt — it has no leg concept).
    if (regimeRules.entryMode !== 'PIVOT' && legStrengthFiltersActive(regimeRules)
      && (!legWindow || entryMetrics.legTooShort)) continue;

    const gate = resolvedHook?.mode === 'gate' ? resolvedHook : null;

    if (regimeRules.direction !== 'SHORT_ONLY' && (!tlSetup || tlSetup.long)) {
      const signal = evalLong(regimeRules, currentCandle, currentPivot, currentAbMarker, pivots, ema21, ema60, atr, currentIndex, candles, pivotSeq, ltMarket, htMarket, regime, entryMetrics, legPatternCtx, gate, hookEnv, extras, tlSetup?.long ?? null);
      if (signal) return stampTrendline(signal, candles, currentIndex, tlState, tlSetup);
    }

    if (regimeRules.direction !== 'LONG_ONLY' && (!tlSetup || tlSetup.short)) {
      const signal = evalShort(regimeRules, currentCandle, currentPivot, currentAbMarker, pivots, ema21, ema60, atr, currentIndex, candles, pivotSeq, ltMarket, htMarket, regime, entryMetrics, legPatternCtx, gate, hookEnv, extras, tlSetup?.short ?? null);
      if (signal) return stampTrendline(signal, candles, currentIndex, tlState, tlSetup);
    }
  }

  return null;
}

// ─── Long evaluation ──────────────────────────────────────────────────────────

function evalLong(
  rules: RegimeRules,
  candle: Candle,
  currentPivot: PivotPoint | null,
  currentAb: { time: number; signal: string } | null,
  pivots: PivotPoint[],
  ema21: number | null,
  ema60: number | null,
  atr: number,
  currentIndex: number,
  candles: Candle[],
  pivotSeq: string,
  ltMarket: string,
  htMarket: string,
  regime: RegimeKey,
  entryMetrics: EntryMetricsSnapshot,
  legPatternCtx: LegPatternCtx | null,
  gate: ResolvedHook | null,
  hookEnv: HookBarEnv,
  extras: RiskExtras,
  tl: TrendlineSetup | null
): AutoSignal | null {
  const isBullPivot = currentPivot?.type === 'bullish';
  // With a hook gating this regime, EVERY H count qualifies as a trigger — allowH1/allowH2
  // stop gating and the hook does its own trigger filtering off ctx.trigger.count. That is
  // the only way H3+ becomes reachable; see the note on RegimeRules.entryHookMode.
  const isHSig = gate
    ? hookEnv.triggerFor(rules)?.side === 'long'
    : currentAb !== null && allowedHSignals(rules).has(currentAb.signal);

  let pivotForSl: PivotPoint | null = isBullPivot ? currentPivot : null;
  let triggerLabel = '';

  if (rules.entryMode === 'PIVOT') {
    if (!isBullPivot) return null;
    triggerLabel = 'Pivot';
  } else if (rules.entryMode === 'H_SIGNAL') {
    if (!isHSig) return null;
    triggerLabel = hSignalLabel(rules, gate, currentAb, hookEnv);
    pivotForSl = findRecentBullPivot(pivots, currentIndex, candles, rules.confluenceLookback * 2);
  } else {
    if (!isHSig) return null;
    const recent = findRecentBullPivot(pivots, currentIndex, candles, rules.confluenceLookback);
    if (!recent) return null;
    pivotForSl = recent;
    triggerLabel = `CONF ${hSignalLabel(rules, gate, currentAb, hookEnv)}`;
  }

  if (rules.ltPivotSequence !== 'any' && pivotSeq !== rules.ltPivotSequence) return null;
  if (!passesMa(rules.maFilter, candle, ema21, ema60, true)) return null;

  const entry = candle.close;
  if (!passesAtrDepth(rules, entry, ema21, atr)) return null;
  if (!passesEfficiencyRatio(rules, entryMetrics.efficiencyRatio)) return null;
  if (!passesBarOverlap(rules, entryMetrics.barOverlapAvg)) return null;
  if (!passesBarRange(rules, entryMetrics.bullBarRangeAvg, entryMetrics.bearBarRangeAvg, entryMetrics.barRangeAvg, true)) return null;
  if (!passesBarBreak(rules, entryMetrics.highBreakCount, entryMetrics.lowBreakCount, true)) return null;
  if (!passesConsecutiveBreak(rules, entryMetrics.maxConsecutiveHighBreaks, entryMetrics.maxConsecutiveLowBreaks, true)) return null;
  if (!passesEmaSlope(rules.ema21SlopeFilter, rules.ema21SlopeThreshold, entryMetrics.ema21Slope, true)) return null;
  if (!passesEmaSlope(rules.ema50SlopeFilter, rules.ema50SlopeThreshold, entryMetrics.ema50Slope, true)) return null;
  if (!passesEma20GapBar(rules, entryMetrics.ema20GapBarRatio)) return null;
  if (!passesEma20Bias(rules, entryMetrics.ema20CloseAboveRatio, true)) return null;
  if (!passesSeqFilter(rules.highSeqFilter, rules.highSeqPatterns, entryMetrics.pivotHighSeq ?? [])) return null;
  if (!passesSeqFilter(rules.lowSeqFilter, rules.lowSeqPatterns, entryMetrics.pivotLowSeq ?? [])) return null;
  if (!passesPivotGap(rules, entryMetrics.pivotGapAvgBars)) return null;
  // Last in the chain, so only the few bars that survived everything above ever build a
  // leg window. Unconfigured regimes never reach the builder at all.
  if (!passesLegPattern(rules, legPatternCtx, true)) return null;

  const sl = slLong(rules, entry, pivotForSl, atr, extras.stop('long'));
  if (sl <= 0 || sl >= entry) return null;
  const risk = entry - sl;
  if (risk <= 0) return null;
  const tp = extras.target('long', entry) ?? entry + risk * rules.targetRR;

  if (tl) triggerLabel = `${TL_SETUP_LABELS[tl.kind]} ${triggerLabel}`;
  const reason = `Long [${REGIME_LABELS[regime]}] ${triggerLabel} | ${pivotSeq || '—'} | LT:${ltMarket} | HT:${htMarket}`;
  const base: AutoSignal = { type: 'BUY', entryPrice: entry, sl, tp, reason, regime, ltMarket, htMarket, llhhPivot: pivotSeq, entryMetrics };

  // The hook gate runs dead last — after every filter AND after sl/tp are computed, so the
  // hook can see the engine's own stop and target before deciding whether to override them.
  if (!gate) return base;
  return applyHookGate(base, gate, hookEnv, rules, entryMetrics, pivotForSl, atr, reason, extras);
}

// ─── Short evaluation ─────────────────────────────────────────────────────────

function evalShort(
  rules: RegimeRules,
  candle: Candle,
  currentPivot: PivotPoint | null,
  currentAb: { time: number; signal: string } | null,
  pivots: PivotPoint[],
  ema21: number | null,
  ema60: number | null,
  atr: number,
  currentIndex: number,
  candles: Candle[],
  pivotSeq: string,
  ltMarket: string,
  htMarket: string,
  regime: RegimeKey,
  entryMetrics: EntryMetricsSnapshot,
  legPatternCtx: LegPatternCtx | null,
  gate: ResolvedHook | null,
  hookEnv: HookBarEnv,
  extras: RiskExtras,
  tl: TrendlineSetup | null
): AutoSignal | null {
  const isBearPivot = currentPivot?.type === 'bearish';
  // See evalLong: a gating hook widens the trigger set to every L count, H3+/L3+ included.
  const isLSig = gate
    ? hookEnv.triggerFor(rules)?.side === 'short'
    : currentAb !== null && allowedLSignals(rules).has(currentAb.signal);

  let pivotForSl: PivotPoint | null = isBearPivot ? currentPivot : null;
  let triggerLabel = '';

  if (rules.entryMode === 'PIVOT') {
    if (!isBearPivot) return null;
    triggerLabel = 'Pivot';
  } else if (rules.entryMode === 'H_SIGNAL') {
    if (!isLSig) return null;
    triggerLabel = hSignalLabel(rules, gate, currentAb, hookEnv);
    pivotForSl = findRecentBearPivot(pivots, currentIndex, candles, rules.confluenceLookback * 2);
  } else {
    if (!isLSig) return null;
    const recent = findRecentBearPivot(pivots, currentIndex, candles, rules.confluenceLookback);
    if (!recent) return null;
    pivotForSl = recent;
    triggerLabel = `CONF ${hSignalLabel(rules, gate, currentAb, hookEnv)}`;
  }

  if (rules.ltPivotSequence !== 'any') {
    const bearEq: Record<string, string> = { 'HH-HL': 'LH-LL', 'LH-HL': 'LH-LL', 'HH-LL': 'LH-LL', 'LH-LL': 'LH-LL' };
    const expected = bearEq[rules.ltPivotSequence] ?? rules.ltPivotSequence;
    if (pivotSeq !== expected) return null;
  }

  if (!passesMa(rules.maFilter, candle, ema21, ema60, false)) return null;

  const entry = candle.close;
  if (!passesAtrDepth(rules, entry, ema21, atr)) return null;
  if (!passesEfficiencyRatio(rules, entryMetrics.efficiencyRatio)) return null;
  if (!passesBarOverlap(rules, entryMetrics.barOverlapAvg)) return null;
  if (!passesBarRange(rules, entryMetrics.bullBarRangeAvg, entryMetrics.bearBarRangeAvg, entryMetrics.barRangeAvg, false)) return null;
  if (!passesBarBreak(rules, entryMetrics.highBreakCount, entryMetrics.lowBreakCount, false)) return null;
  if (!passesConsecutiveBreak(rules, entryMetrics.maxConsecutiveHighBreaks, entryMetrics.maxConsecutiveLowBreaks, false)) return null;
  if (!passesEmaSlope(rules.ema21SlopeFilter, rules.ema21SlopeThreshold, entryMetrics.ema21Slope, false)) return null;
  if (!passesEmaSlope(rules.ema50SlopeFilter, rules.ema50SlopeThreshold, entryMetrics.ema50Slope, false)) return null;
  if (!passesEma20GapBar(rules, entryMetrics.ema20GapBarRatio)) return null;
  if (!passesEma20Bias(rules, entryMetrics.ema20CloseAboveRatio, false)) return null;
  if (!passesSeqFilter(rules.highSeqFilter, rules.highSeqPatterns, entryMetrics.pivotHighSeq ?? [])) return null;
  if (!passesSeqFilter(rules.lowSeqFilter, rules.lowSeqPatterns, entryMetrics.pivotLowSeq ?? [])) return null;
  if (!passesPivotGap(rules, entryMetrics.pivotGapAvgBars)) return null;
  if (!passesLegPattern(rules, legPatternCtx, false)) return null;

  const sl = slShort(rules, entry, pivotForSl, atr, extras.stop('short'));
  if (sl <= 0 || sl <= entry) return null;
  const risk = sl - entry;
  if (risk <= 0) return null;
  const tp = extras.target('short', entry) ?? entry - risk * rules.targetRR;
  if (tp <= 0) return null;

  if (tl) triggerLabel = `${TL_SETUP_LABELS[tl.kind]} ${triggerLabel}`;
  const reason = `Short [${REGIME_LABELS[regime]}] ${triggerLabel} | ${pivotSeq || '—'} | LT:${ltMarket} | HT:${htMarket}`;
  const base: AutoSignal = { type: 'SELL', entryPrice: entry, sl, tp, reason, regime, ltMarket, htMarket, llhhPivot: pivotSeq, entryMetrics };

  if (!gate) return base;
  return applyHookGate(base, gate, hookEnv, rules, entryMetrics, pivotForSl, atr, reason, extras);
}

// ─── Custom entry hook — evaluation ───────────────────────────────────────────

function allowedHSignals(rules: RegimeRules): Set<string> {
  const allowed = new Set<string>();
  if (rules.allowH1) allowed.add('H1');
  if (rules.allowH2) allowed.add('H2');
  return allowed;
}

function allowedLSignals(rules: RegimeRules): Set<string> {
  const allowed = new Set<string>();
  if (rules.allowL1) allowed.add('L1');
  if (rules.allowL2) allowed.add('L2');
  return allowed;
}

// With a gating hook the marker may not exist at all — the pullback-depth filter suppresses
// markers on exactly the H3+/L3+ bars a hook is there to reach — so the label comes from the
// unfiltered trigger instead.
function hSignalLabel(
  rules: RegimeRules,
  gate: ResolvedHook | null,
  currentAb: { time: number; signal: string } | null,
  hookEnv: HookBarEnv
): string {
  if (gate) return hookEnv.triggerFor(rules)?.label ?? '';
  return currentAb?.signal ?? '';
}

/** Build the sl/tp the engine itself would use, for a given side and entry price. Shared by
 *  both hook modes so an overriding hook always starts from the same base the built-in
 *  chain would have produced. */
function hookDefaultsFor(
  rules: RegimeRules,
  pivotForSl: PivotPoint | null,
  atr: number,
  extras: RiskExtras
) {
  return (side: 'long' | 'short', entryPrice: number) => {
    const sl = side === 'long'
      ? slLong(rules, entryPrice, pivotForSl, atr, extras.stop('long'))
      : slShort(rules, entryPrice, pivotForSl, atr, extras.stop('short'));
    if (sl <= 0) return null;
    const risk = side === 'long' ? entryPrice - sl : sl - entryPrice;
    if (risk <= 0) return null;
    const tp = extras.target(side, entryPrice)
      ?? (side === 'long' ? entryPrice + risk * rules.targetRR : entryPrice - risk * rules.targetRR);
    if (tp <= 0) return null;
    return { sl, tp };
  };
}

// ─── Trendline setup / stop / target helpers ──────────────────────────────────

type TrendlineSetupPair = { long: TrendlineSetup | null; short: TrendlineSetup | null };

const TL_SETUP_LABELS: Record<TrendlineSetupKind, string> = {
  bounce: 'TL-bounce', break_retest: 'TL-retest', failed_break: 'TL-failed-BO',
};

function trendlineSetupKind(rules: RegimeRules): TrendlineSetupKind | null {
  const k = rules.trendlineSetup;
  return k && k !== 'none' ? k : null;
}

/** Trendline-derived stop / target for one regime at one bar. Both return null when the
 *  regime does not use them (or no line qualifies), and callers fall back to the regular
 *  slMethod / targetRR — so a config without trendline settings computes exactly as before. */
interface RiskExtras {
  stop(side: 'long' | 'short'): number | null;
  target(side: 'long' | 'short', entry: number): number | null;
}

const NO_EXTRAS: RiskExtras = { stop: () => null, target: () => null };

function riskExtras(
  rules: RegimeRules,
  setup: TrendlineSetupPair | null,
  tlState: () => TrendlineState | null
): RiskExtras {
  const useStop = rules.slMethod === 'trendline';
  const useTarget = rules.targetMode === 'trendline';
  if (!useStop && !useTarget) return NO_EXTRAS;
  return {
    // The stop sits one line-tolerance beyond the anchor — a stop exactly on the line would
    // be taken out by the ordinary touches the line is defined by.
    stop: side => {
      const s = useStop ? setup?.[side] : null;
      if (!s) return null;
      return side === 'long' ? s.anchor - s.line.tolerance : s.anchor + s.line.tolerance;
    },
    // The opposite line, one tolerance short of it (price tends to stall INTO the line).
    target: (side, entry) => {
      if (!useTarget) return null;
      const st = tlState();
      const l = side === 'long' ? st?.resistance[0] : st?.support[0];
      if (!l) return null;
      const tp = side === 'long' ? l.priceNow - l.tolerance : l.priceNow + l.tolerance;
      return (side === 'long' ? tp > entry : tp < entry) && tp > 0 ? tp : null;
    },
  };
}

/** Stamp the trendline read of the entry bar onto the signal's entry metrics — journals and
 *  reports show it. Only signals pay for it, never the bars in between. */
function stampTrendline(
  signal: AutoSignal,
  candles: Candle[],
  currentIndex: number,
  tlState: () => TrendlineState | null,
  setup: TrendlineSetupPair | null
): AutoSignal {
  const st = tlState();
  if (!st) return signal;
  const close = candles[currentIndex].close;
  const ts = trendStrength(st, close);
  const sup = st.support[0], res = st.resistance[0];
  const used = setup?.[signal.type === 'BUY' ? 'long' : 'short'];
  return {
    ...signal,
    entryMetrics: {
      ...signal.entryMetrics,
      tlStrength: ts.dirStrength,
      tlSupDist: sup ? (close - sup.priceNow) / sup.medianSwing : undefined,
      tlResDist: res ? (res.priceNow - close) / res.medianSwing : undefined,
      tlChannel: ts.channel ?? undefined,
      tlSetup: used ? used.kind : undefined,
    },
  };
}

/** Turn a validated decision into an AutoSignal, carrying over the bar-level context. */
function signalFromDecision(
  decision: NormalizedDecision,
  hookId: string,
  reason: string,
  regime: RegimeKey,
  ltMarket: string,
  htMarket: string,
  pivotSeq: string,
  entryMetrics: EntryMetricsSnapshot
): AutoSignal {
  return {
    type: decision.side === 'long' ? 'BUY' : 'SELL',
    entryPrice: decision.entryPrice,
    sl: decision.sl,
    tp: decision.tp,
    reason: hookReason(reason, decision, hookId),
    regime,
    ltMarket,
    htMarket,
    llhhPivot: pivotSeq,
    entryMetrics,
    quantity: decision.quantity,
    hookId,
  };
}

/**
 * 'gate' mode — the built-in chain already approved this entry and computed sl/tp. The hook
 * sees both and has the final say, and may still override side/qty/SL/target.
 */
function applyHookGate(
  base: AutoSignal,
  gate: ResolvedHook,
  hookEnv: HookBarEnv,
  rules: RegimeRules,
  entryMetrics: EntryMetricsSnapshot,
  pivotForSl: PivotPoint | null,
  atr: number,
  reason: string,
  extras: RiskExtras
): AutoSignal | null {
  // A hook the user switched on must never be silently skipped — a missing registry entry
  // means the id was renamed or deleted, and passing the trade through would quietly run a
  // strategy the config no longer describes.
  const trigger = hookEnv.triggerFor(rules);
  if (!gate.hook || !trigger) return null;

  const logs: string[] = [];
  const ctx = hookEnv.buildCtx({ rules, regime: base.regime, trigger, metrics: entryMetrics, logs });
  const decision = runEntryHook({
    hook: gate.hook,
    ctx,
    rules,
    defaults: { compute: hookDefaultsFor(rules, pivotForSl, atr, extras), entryPrice: base.entryPrice },
    logs,
    runState: hookEnv.runState,
  });
  if (!decision) return null;

  return signalFromDecision(
    decision, gate.id, reason, base.regime, base.ltMarket, base.htMarket,
    base.llhhPivot, entryMetrics
  );
}

/**
 * 'replace' mode — no built-in filters ran at all. Every trigger bar the regime's Entry
 * Mode qualifies (pivot bars for PIVOT; H/L signal bars at any counter value for H_SIGNAL;
 * those with a recent same-side pivot for CONFLUENCE) reaches the hook, in an enabled regime
 * that passed the structure gates.
 *
 * Direction is NOT pre-filtered on the trigger's side: a hook is allowed to fade its trigger
 * (short an H3), and runEntryHook checks the FINAL side against rules.direction.
 */
function evalHook(
  rules: RegimeRules,
  resolved: ResolvedHook,
  hookEnv: HookBarEnv,
  candle: Candle,
  entryMetrics: EntryMetricsSnapshot,
  pivots: PivotPoint[],
  currentIndex: number,
  candles: Candle[],
  atr: number,
  pivotSeq: string,
  ltMarket: string,
  htMarket: string,
  regime: RegimeKey,
  extras: RiskExtras
): AutoSignal | null {
  const trigger = hookEnv.triggerFor(rules);
  if (!trigger) return null;
  if (!resolved.hook) return null; // see applyHookGate — fail closed on an unknown id

  // Same pivot the built-in chain would have anchored a pivot-method stop to, so
  // slMethod: 'pivot' keeps working when a hook leaves the stop to the engine.
  // A pivot / confluence trigger carries its own pivot — the one evalLong/evalShort anchor to.
  const pivotForSl = trigger.pivot ?? resolvePivotForSl(trigger.side, pivots, currentIndex, candles, rules);

  const logs: string[] = [];
  const ctx = hookEnv.buildCtx({ rules, regime, trigger, metrics: entryMetrics, logs });
  const decision = runEntryHook({
    hook: resolved.hook,
    ctx,
    rules,
    defaults: { compute: hookDefaultsFor(rules, pivotForSl, atr, extras), entryPrice: candle.close },
    logs,
    runState: hookEnv.runState,
  });
  if (!decision) return null;

  const dirWord = decision.side === 'long' ? 'Long' : 'Short';
  const reason = `${dirWord} [${REGIME_LABELS[regime]}] ${trigger.label} | ${pivotSeq || '—'} | LT:${ltMarket} | HT:${htMarket}`;

  return signalFromDecision(
    decision, resolved.id, reason, regime, ltMarket, htMarket, pivotSeq, entryMetrics
  );
}

/**
 * Run just the hook for one bar, for the config UI's live filter-preview strip.
 *
 * Returns undefined when the hook is not consulted at this bar at all — no hook configured,
 * or no trigger for the regime's Entry Mode — so the strip can omit the column instead of scoring a
 * non-decision as a failure. Otherwise true/false is exactly what the real engine's gate
 * would have concluded, because it goes through the same buildEntryHookContext +
 * runEntryHook path.
 *
 * Caveat worth knowing when reading the strip: each previewed bar gets a FRESH run state,
 * so a hook whose answer depends on ctx.state (a cooldown, a counter) will preview
 * differently from how it behaves inside a real run, where that state accumulates.
 */
export function previewEntryHook(
  candles: Candle[],
  currentIndex: number,
  config: AutoBacktestConfig,
  rules: RegimeRules,
  regime: RegimeKey,
  metrics: EntryMetricsSnapshot
): boolean | undefined {
  const resolved = resolveEntryHook(rules);
  if (!resolved) return undefined;
  const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
  const currentPivot = pivots.find(p => p.time === candles[currentIndex].timestamp) ?? null;
  const trigger = resolveHookTrigger(
    rules, hookTriggerAt(candles, currentIndex), currentPivot, pivots, currentIndex, candles
  );
  if (!trigger) return undefined;
  if (!resolved.hook) return false; // unknown id — fails closed, same as the engine

  const { ltMarket, htMarket } = resolveLtMarketAt(candles, currentIndex, pivots, config);
  const { bull, bear } = getAlBrooksLegsAt(candles, currentIndex);
  const leg = trigger.side === 'long' ? bull : bear;
  const atr = getAtrAt(candles, currentIndex);

  const logs: string[] = [];
  const runState = createHookRunState();
  const ctx = buildEntryHookContext({
    candles,
    currentIndex,
    config,
    rules,
    regime,
    trigger,
    ltMarket,
    htMarket,
    pivotSeq: getPivotSeq(pivots),
    pivots,
    ema21: getEmaAt(candles, currentIndex, 21),
    ema60: getEmaAt(candles, currentIndex, 60),
    atr,
    metrics,
    legWindow: leg ? { startIndex: leg.startIndex, endIndex: leg.endIndex } : null,
    state: runState.state,
    logs,
  });

  // A pivot / confluence trigger carries its own pivot — the one evalLong/evalShort anchor to.
  const pivotForSl = trigger.pivot ?? resolvePivotForSl(trigger.side, pivots, currentIndex, candles, rules);

  return runEntryHook({
    hook: resolved.hook,
    ctx,
    rules,
    defaults: {
      compute: hookDefaultsFor(rules, pivotForSl, atr, NO_EXTRAS),
      entryPrice: candles[currentIndex].close,
    },
    logs,
    runState,
  }) !== null;
}

/**
 * The single place trade quantity is decided, for every caller of evaluateAutoSignals.
 *
 * A hook-set quantity wins outright — it bypasses useAutoQty/riskPerTrade/min/maxQuantity,
 * because a hook that sized the trade has already accounted for its own risk. Otherwise the
 * engine's own sizing applies. Previously this arithmetic was duplicated in the batch
 * simulator and the store action; they must not drift.
 */
export function resolveTradeQuantity(
  signal: AutoSignal,
  config: AutoBacktestConfig,
  fallbackQty: number
): { qty: number; skipReason?: string } {
  if (signal.quantity !== undefined) return { qty: signal.quantity };
  if (!config.useAutoQty) return { qty: fallbackQty };

  const riskPoints = Math.abs(signal.entryPrice - signal.sl);
  // Round DOWN to whole lots so the realised risk never exceeds riskPerTrade.
  const lot = Math.max(1, Math.floor(config.lotSize ?? DEFAULT_LOT_SIZE));
  const qty = riskPoints > 0 ? Math.floor(config.riskPerTrade / riskPoints / lot) * lot : 0;
  if (qty < config.minQuantity || qty === 0) {
    const reason = qty === 0 && lot > 1 ? `qty 0 (< 1 lot of ${lot})` : `qty ${qty} < min ${config.minQuantity}`;
    return {
      qty,
      skipReason: `Skipped: ${reason} (SL ${riskPoints.toFixed(1)} pts too wide)`,
    };
  }
  const maxQty = config.maxQuantity ?? 0;
  if (maxQty > 0 && qty > maxQty) {
    return {
      qty,
      skipReason: `Skipped: qty ${qty} > max ${maxQty} (SL ${riskPoints.toFixed(1)} pts too tight)`,
    };
  }
  return { qty };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// The six strength filters whose metric windows come from the completed breakout leg
// in H/L entry modes. EMA slope and EMA20-bias filters are deliberately excluded —
// slopes keep their configured lookbacks, bias windows at the entry bar.
export function legStrengthFiltersActive(rules: RegimeRules): boolean {
  return (rules.efficiencyRatioFilter ?? 'none') !== 'none'
    || (rules.barOverlapFilter ?? 'none') !== 'none'
    || (rules.barRangeFilter ?? 'none') !== 'none'
    || (rules.barBreakFilter ?? 'none') !== 'none'
    || (rules.ema20GapBarFilter ?? 'none') !== 'none'
    || (rules.consecutiveBreakFilter ?? 'none') !== 'none';
}

export function passesEfficiencyRatio(rules: RegimeRules, effRatio: number | undefined): boolean {
  const filter = rules.efficiencyRatioFilter ?? 'none';
  if (filter === 'none' || effRatio === undefined) return true;
  const threshold = rules.efficiencyRatioThreshold ?? 0.3;
  if (filter === 'min') return effRatio >= threshold;
  if (filter === 'max') return effRatio <= threshold;
  return true;
}

// Flips the sign of a signed metric (slope, break-count differential) so 'min'/'max'
// filters can be expressed as "in the trade's favor" regardless of long/short.
function aligned(value: number | undefined, isLong: boolean): number | undefined {
  if (value === undefined) return undefined;
  return isLong ? value : -value;
}

export function passesBarOverlap(rules: RegimeRules, overlapAvg: number | undefined): boolean {
  const filter = rules.barOverlapFilter ?? 'none';
  if (filter === 'none' || overlapAvg === undefined) return true;
  const threshold = rules.barOverlapThreshold ?? 0.4;
  if (filter === 'min') return overlapAvg >= threshold;
  if (filter === 'max') return overlapAvg <= threshold;
  return true;
}

export function passesBarRange(
  rules: RegimeRules,
  bullAvg: number | undefined,
  bearAvg: number | undefined,
  overallAvg: number | undefined,
  isLong: boolean
): boolean {
  const filter = rules.barRangeFilter ?? 'none';
  if (filter === 'none') return true;
  if (filter === 'dominance') {
    if (bullAvg === undefined || bearAvg === undefined) return true;
    const alignedAvg = isLong ? bullAvg : bearAvg;
    const oppositeAvg = isLong ? bearAvg : bullAvg;
    if (oppositeAvg <= 0) return true;
    const threshold = rules.barRangeDominanceThreshold ?? 1.0;
    return alignedAvg / oppositeAvg >= threshold;
  }
  if (overallAvg === undefined) return true;
  const threshold = rules.barRangeThreshold ?? 0;
  if (filter === 'min') return overallAvg >= threshold;
  if (filter === 'max') return overallAvg <= threshold;
  return true;
}

export function passesBarBreak(
  rules: RegimeRules,
  highBreakCount: number | undefined,
  lowBreakCount: number | undefined,
  isLong: boolean
): boolean {
  const filter = rules.barBreakFilter ?? 'none';
  const alignedCount = isLong ? highBreakCount : lowBreakCount;
  if (filter === 'none' || alignedCount === undefined) return true;
  const threshold = rules.barBreakThreshold ?? 5;
  if (filter === 'min') return alignedCount >= threshold;
  if (filter === 'max') return alignedCount <= threshold;
  return true;
}

export function passesConsecutiveBreak(
  rules: RegimeRules,
  maxHighRun: number | undefined,
  maxLowRun: number | undefined,
  isLong: boolean
): boolean {
  const filter = rules.consecutiveBreakFilter ?? 'none';
  const alignedRun = isLong ? maxHighRun : maxLowRun;
  if (filter === 'none' || alignedRun === undefined) return true;
  const threshold = rules.consecutiveBreakThreshold ?? 4;
  if (filter === 'min') return alignedRun >= threshold;
  if (filter === 'max') return alignedRun <= threshold;
  return true;
}

export function passesSeqFilter(filter: 'none' | 'custom' | undefined, patterns: string[] | undefined, seq: string[]): boolean {
  const mode = filter ?? 'none';
  if (mode === 'none') return true;
  if (seq.length < 4) return true; // not enough pivot history yet — pass through
  if (!patterns || patterns.length === 0) return true; // nothing selected — no-op
  return patterns.includes(seq.join('-'));
}

export function passesPivotGap(rules: RegimeRules, gapAvg: number | undefined): boolean {
  const filter = rules.pivotGapFilter ?? 'none';
  if (filter === 'none' || gapAvg === undefined) return true;
  const threshold = rules.pivotGapThreshold ?? 5;
  if (filter === 'min') return gapAvg >= threshold;
  if (filter === 'max') return gapAvg <= threshold;
  return true;
}

export function passesEmaSlope(
  filter: 'none' | 'min' | 'max' | undefined,
  threshold: number | undefined,
  slope: number | undefined,
  isLong: boolean
): boolean {
  const mode = filter ?? 'none';
  const alignedSlope = aligned(slope, isLong);
  if (mode === 'none' || alignedSlope === undefined) return true;
  const t = threshold ?? 0;
  if (mode === 'min') return alignedSlope >= t;
  if (mode === 'max') return alignedSlope <= t;
  return true;
}

export function passesEma20GapBar(rules: RegimeRules, gapBarRatio: number | undefined): boolean {
  const filter = rules.ema20GapBarFilter ?? 'none';
  if (filter === 'none' || gapBarRatio === undefined) return true;
  const threshold = rules.ema20GapBarThreshold ?? 0.5;
  if (filter === 'min') return gapBarRatio >= threshold;
  if (filter === 'max') return gapBarRatio <= threshold;
  return true;
}

export function passesEma20Bias(rules: RegimeRules, closeAboveRatio: number | undefined, isLong: boolean): boolean {
  const filter = rules.ema20BiasFilter ?? 'none';
  if (filter === 'none' || closeAboveRatio === undefined) return true;
  const alignedRatio = isLong ? closeAboveRatio : 1 - closeAboveRatio;
  const threshold = rules.ema20BiasThreshold ?? 0.5;
  if (filter === 'min') return alignedRatio >= threshold;
  if (filter === 'max') return alignedRatio <= threshold;
  return true;
}

export function passesAtrDepth(rules: RegimeRules, entry: number, ema21: number | null, atr: number): boolean {
  const filter = rules.atrDepthFilter ?? 'none';
  const threshold = rules.atrDepthThreshold ?? 1.5;
  if (filter === 'none' || !ema21 || atr <= 0) return true;
  const depth = Math.abs(entry - ema21) / atr;
  if (filter === 'max') return depth <= threshold;
  if (filter === 'min') return depth >= threshold;
  return true;
}

// Shared LT/HT structure gate — buckets the raw analyzeMarketStructure() string
// (Bull-Trend/Bull-Trending-range/Bear-Trend/Bear-Trending-range/Bull-Reversal/
// Bear-Reversal/Range) against one of the 5 filter options. Deliberately stricter
// than getRegimeKey's uptrend/downtrend bucketing: 'bull_trend'/'bear_trend' here
// match only the clean trend state — the choppy Trending-range variant falls into
// 'range' instead.
export function passesStructureFilter(filter: string | undefined, market: string): boolean {
  const f = filter ?? 'any';
  if (f === 'any') return true;
  if (f === 'bull_trend') return market === 'Bull-Trend';
  if (f === 'bear_trend') return market === 'Bear-Trend';
  if (f === 'reversal') return market === 'Bull-Reversal' || market === 'Bear-Reversal';
  if (f === 'range') return market === 'Range' || market === 'Bull-Trending-range' || market === 'Bear-Trending-range';
  return true;
}

export function passesMa(filter: string, candle: Candle, ema21: number | null, ema60: number | null, forLong: boolean): boolean {
  const buf = 0.0001;
  if (filter === 'none') return true;
  if (filter === 'above_ema21') {
    if (!ema21) return false;
    return forLong ? candle.close > ema21 : candle.close < ema21;
  }
  if (filter === 'on_or_above_ema21') {
    if (!ema21) return false;
    if (forLong) return candle.close > ema21 || (candle.low <= ema21 * (1 + buf) && candle.high >= ema21 * (1 - buf));
    return candle.close < ema21 || (candle.high >= ema21 * (1 - buf) && candle.low <= ema21 * (1 + buf));
  }
  if (filter === 'above_ema60') {
    if (!ema60) return false;
    return forLong ? candle.close > ema60 : candle.close < ema60;
  }
  return true;
}

function getPivotSeq(pivots: PivotPoint[]): string {
  let bull: PivotPoint | null = null;
  let bear: PivotPoint | null = null;
  for (let i = pivots.length - 1; i >= 0; i--) {
    if (pivots[i].type === 'bullish' && !bull) bull = pivots[i];
    if (pivots[i].type === 'bearish' && !bear) bear = pivots[i];
    if (bull && bear) break;
  }
  if (!bull || !bear || !bull.trendLabel || !bear.trendLabel) return '';
  return `${bear.trendLabel}-${bull.trendLabel}`;
}

export function getEmaAt(candles: Candle[], index: number, period: number): number | null {
  return getEmaValueAt(candles, index, period);
}

export function getAtrAt(candles: Candle[], index: number): number {
  return getAtrValueAt(candles, index, 14);
}

// ─── Exit engine (auto-BT positions only) ─────────────────────────────────────
//
// Both per-bar loops (interactive step-through via autoBacktestActions and the
// batch simulator) call these two pure functions so their exit behavior stays
// identical by construction. Canonical per-bar order:
//   1. evaluateTrailStop        (before the SL/TP touch check)
//   2. SL/TP touch check        (existing machinery, possibly-trailed SL)
//   3. evaluateAutoExitSignal   (REVERSAL → OPP_SIGNAL → EXIT_HOOK, fill at close)
//   4. auto square-off
//   5. entry check

export type AutoExitReason = 'REVERSAL' | 'OPP_SIGNAL' | 'TRENDLINE_BREAK' | 'EXIT_HOOK';

export interface AutoExitPositionInfo {
  quantity: number;               // signed — sign gives direction
  averagePrice?: number;          // needed by a custom exit hook (open P&L, breakeven stops)
  stopLoss?: number;
  target?: number;
  entryBarIndex?: number;
  entryRegime?: RegimeKey;        // rules come from config[entryRegime]; fallback: current ltMarket's regime
  exitWithTrendSeen?: boolean;
  exitAgainstBars?: number;
  slTrailed?: boolean;
  initialRiskPoints?: number;     // |entry − SL| at open — the Profit Lock's 1R
  id?: string;                    // multi-trade mode — lets a hook key ctx.state per trade
}

/** Supplies the leg-pattern feature window for the current bar, built at most once per
 *  bar and shared across every regime that asks. See evaluateAutoSignals. */
export type LegPatternCtx = (needsPerCandle: boolean) => LegPatternWindow;

/** True when this regime has a leg pattern that would actually filter something. */
export function legPatternRuleActive(rules: RegimeRules): boolean {
  return legPatternActive(rules.legPattern);
}

/**
 * The leg-pattern entry gate.
 *
 * Deliberately the LAST gate in the chain: it is by far the most expensive one, and the
 * flat scalar filters ahead of it already reject most bars, so the window is built only
 * for the few bars that survive everything else. (Spec §6.1's cheapest-first ordering
 * applies *within* the pattern's own tree — window aggregates before the matcher — which
 * is handled inside the engine. Both orderings hold, at their own levels.)
 *
 * Unconfigured is a strict no-op that never builds a window, so a regime without a
 * pattern pays literally nothing.
 */
export function passesLegPattern(
  rules: RegimeRules,
  legPatternCtx: LegPatternCtx | null,
  isLong: boolean
): boolean {
  const matcher: Matcher | null = getMatcher(rules.legPattern);
  if (!matcher) return true;
  // No context supplied (e.g. a caller that cannot build windows) — the pattern cannot be
  // honoured, and a filter the user switched on must not be silently skipped.
  if (!legPatternCtx) return false;
  return matcher.test(legPatternCtx(matcher.needsPerCandle), isLong);
}

const resolveExitRules = (
  candles: Candle[],
  currentIndex: number,
  entryRegime: RegimeKey | undefined,
  config: AutoBacktestConfig
): RegimeRules => {
  if (entryRegime) return config[entryRegime];
  // Restored old session with an open auto position but no stamped regime —
  // fall back to the regime the current LT structure maps to.
  const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
  const { ltMarket } = resolveLtMarketAt(candles, currentIndex, pivots, config);
  return config[getRegimeKey(ltMarket)];
};

// Phase 1 — pivot trailing stop. Uses only pivots confirmed through bar
// currentIndex-1, so a pivot confirming on the current bar can never move the SL
// that this same bar's touch check then tests. Trails behind the pivot's 3-bar
// swing extreme (the same cluster its slDistance is measured from), padded by
// the buffer. Ratchet only: returns null unless the candidate TIGHTENS the stop.
export function evaluateTrailStop(
  candles: Candle[],
  currentIndex: number,
  position: Pick<AutoExitPositionInfo, 'quantity' | 'stopLoss' | 'entryRegime' | 'entryBarIndex' | 'averagePrice' | 'initialRiskPoints'>,
  config: AutoBacktestConfig
): { newStopLoss: number; source: TrailSource } | null {
  if (currentIndex < 5 || position.quantity === 0) return null;
  const rules = resolveExitRules(candles, currentIndex, position.entryRegime, config);
  if (!rules.exitTrailPivot && !rules.exitTrailTrendline && !rules.exitTrailR) return null;

  const isLong = position.quantity > 0;
  let candidate: number | null = null;
  let source: TrailSource = 'pivot';
  // Keep the tighter of the running candidate and `b`, remembering which mechanism won.
  const offer = (b: number, src: TrailSource) => {
    if (candidate === null || (isLong ? b > candidate : b < candidate)) { candidate = b; source = src; }
  };

  if (rules.exitTrailPivot) {
    const pivots = getPivotPointsUpTo(candles, currentIndex - 1, resolvePivotOptions(config));
    let pivot: PivotPoint | null = null;
    for (let i = pivots.length - 1; i >= 0; i--) {
      if (pivots[i].type === (isLong ? 'bullish' : 'bearish')) { pivot = pivots[i]; break; }
    }
    if (pivot && pivot.barIndex >= 2) {
      const buffer = rules.exitTrailPivotBufferPoints ?? 2;
      const b = pivot.barIndex;
      offer(isLong
        ? Math.min(candles[b].low, candles[b - 1].low, candles[b - 2].low) - buffer
        : Math.max(candles[b].high, candles[b - 1].high, candles[b - 2].high) + buffer, 'pivot');
    }
  }

  // Trendline trail — the with-trade line as known at the PRIOR bar, projected to this one,
  // one line-tolerance plus the buffer beyond it (touches inside the band are the line
  // working, not failing).
  if (rules.exitTrailTrendline) {
    const line = withTradeLine(candles, currentIndex - 1, position.entryBarIndex, isLong, config);
    if (line) {
      const pad = line.tolerance + (rules.exitTrailTrendlineBufferPoints ?? 2);
      const at = trendlinePriceAt(line, currentIndex);
      offer(isLong ? at - pad : at + pad, 'trendline');
    }
  }

  // Profit Lock (R trail) — step ladder on the initial risk, peak read from the bars after
  // the entry bar through the PRIOR bar (same peak the Profit Giveback report measures).
  if (rules.exitTrailR) {
    const lock = rLockStop(candles, currentIndex, position, isLong, rules);
    if (lock !== null) offer(lock, 'rlock');
  }

  const c = candidate as number | null;
  if (c === null || c <= 0) return null;
  if (position.stopLoss !== undefined && (isLong ? c <= position.stopLoss : c >= position.stopLoss)) return null;
  return { newStopLoss: c, source };
}

/** Which built-in trail moved a stop ('hook' = a custom exit hook's sl adjust). */
export type TrailSource = 'pivot' | 'trendline' | 'rlock' | 'hook';
export const TRAIL_SOURCE_LABEL: Record<TrailSource, string> = {
  pivot: 'behind latest pivot', trendline: 'along trendline', rlock: 'profit lock', hook: 'exit hook',
};

/** The Profit Lock stop for this bar, or null when not armed / not measurable. */
function rLockStop(
  candles: Candle[],
  currentIndex: number,
  position: Pick<AutoExitPositionInfo, 'entryBarIndex' | 'averagePrice' | 'initialRiskPoints'>,
  isLong: boolean,
  rules: RegimeRules
): number | null {
  const risk = position.initialRiskPoints;
  const entry = position.averagePrice;
  const ei = position.entryBarIndex;
  if (!risk || risk <= 0 || entry === undefined || ei === undefined) return null;
  const startR = rules.exitTrailRStartR ?? 2;
  const stepR = rules.exitTrailRStepR ?? 1;
  const gapR = rules.exitTrailRGapR ?? 1;
  if (stepR <= 0) return null;
  let best = 0;
  for (let i = ei + 1; i < currentIndex; i++) {
    const move = isLong ? candles[i].high - entry : entry - candles[i].low;
    if (move > best) best = move;
  }
  const peakR = best / risk;
  if (peakR < startR) return null;
  // Small epsilon so 2.9999999 from float division still counts as 3 steps.
  const lockR = Math.floor(peakR / stepR + 1e-9) * stepR - gapR;
  return isLong ? entry + lockR * risk : entry - lockR * risk;
}

/** The line managing a trade at bar `refIndex`: the best support (long) / resistance (short)
 *  of the state at the entry bar, or of the state at `refIndex` when that one sits tighter
 *  (higher for a long) at `refIndex + 1`. Both states are cached; nothing past `refIndex`
 *  is read. Null when neither state has a line. */
function withTradeLine(
  candles: Candle[],
  refIndex: number,
  entryBarIndex: number | undefined,
  isLong: boolean,
  config: AutoBacktestConfig
): Trendline | null {
  const pick = (idx: number | undefined): Trendline | null => {
    if (idx === undefined || idx < 0 || idx > refIndex) return null;
    const st = getTrendlinesAt(candles, idx, config);
    return (isLong ? st?.support[0] : st?.resistance[0]) ?? null;
  };
  const a = pick(entryBarIndex);
  const b = pick(refIndex);
  if (!a || !b) return a ?? b;
  const x = refIndex + 1;
  const pa = trendlinePriceAt(a, x), pb = trendlinePriceAt(b, x);
  return (isLong ? pb > pa : pb < pa) ? b : a;
}

// ─── Custom exit hook — resolution ────────────────────────────────────────────

/** What a regime's exit-hook settings resolve to. */
export interface ResolvedExitHook {
  mode: 'gate' | 'replace';
  id: string;
  /** null when the configured id is not in the registry — the regime then runs NO signal
   *  exits at all, rather than silently falling back to the built-in ones. A mechanism the
   *  user switched on must never be skipped without saying so (same reasoning as
   *  resolveEntryHook and passesLegPattern). */
  hook: ExitHook | null;
}

export function resolveExitHook(rules: RegimeRules): ResolvedExitHook | null {
  const mode = rules.exitHookMode ?? 'off';
  if (mode !== 'gate' && mode !== 'replace') return null;
  const ids = exitHookStackIds(rules);
  if (ids.length === 0) return null; // a mode with no hook chosen is still the identity state
  // One unknown id fails the whole stack closed — see resolveEntryHook.
  const parts = ids.map(id => ({ id, hook: getExitHook(id) }));
  const hook = parts.every(p => p.hook)
    ? anyOfExit(parts as { id: string; hook: ExitHook }[])
    : null;
  return { mode, id: ids.join('+'), hook };
}

/** True when this regime consults an exit hook at all. */
export function exitHookActive(rules: RegimeRules): boolean {
  return resolveExitHook(rules) !== null;
}

/** What evaluateAutoExitSignal hands back. `adjust` is independent of `exit`: a hook may
 *  move the stop on a bar it holds, and the callers must apply it either way. */
export interface AutoExitDecision {
  exit: { reason: AutoExitReason; detail: string; fillPrice?: number } | null;
  /** Stop/target moves requested by a custom exit hook, already validated. Null when there
   *  are none. Takes effect from the NEXT bar — this runs after the touch check. */
  adjust: { stopLoss?: number; target?: number } | null;
  state: { exitWithTrendSeen: boolean; exitAgainstBars: number };
}

// Phase 2 — signal exits, evaluated on bar close (fill = candles[currentIndex].close, or a
// price inside the bar a hook named). Fixed precedence: REVERSAL → OPP_SIGNAL → EXIT_HOOK,
// with the hook able to veto the first two in 'gate' mode and replacing them outright in
// 'replace' mode. Always returns the updated per-bar reversal state — callers must persist
// it onto the position even when exit is null, or the confirm-bars counter resets every bar.
export function evaluateAutoExitSignal(
  candles: Candle[],
  currentIndex: number,
  position: AutoExitPositionInfo,
  config: AutoBacktestConfig,
  // Per-RUN exit-hook state — the scratch object hooks keep across bars and across open
  // trades, plus trapped-error bookkeeping. Owned by the caller because this function is
  // per-bar and stateless. Omitted, each call gets a fresh one: hooks still work, but
  // ctx.state no longer carries between bars.
  exitRunState?: ExitHookRunState
): AutoExitDecision {
  const state = {
    exitWithTrendSeen: position.exitWithTrendSeen ?? false,
    exitAgainstBars: position.exitAgainstBars ?? 0,
  };
  const hold: AutoExitDecision = { exit: null, adjust: null, state };
  if (currentIndex < 50 || position.quantity === 0) return hold;

  const rules = resolveExitRules(candles, currentIndex, position.entryRegime, config);
  const resolvedHook = resolveExitHook(rules);
  if (!rules.exitOnReversal && !rules.exitOnOppSignal && !rules.exitOnTrendlineBreak && !resolvedHook) return hold;
  const isLong = position.quantity > 0;

  // In 'replace' mode the built-in signal exits are skipped entirely — the hook IS the exit
  // strategy. The reversal state machine then stops advancing too, which is correct: nothing
  // consumes it, and a counter nobody reads is just a stale number on the position.
  const runBuiltIns = resolvedHook?.mode !== 'replace';
  let pending: PendingExit | null = null;

  // 1. REVERSAL — LT structure against the position for N consecutive checks
  if (runBuiltIns && rules.exitOnReversal) {
    const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
    const { ltMarket } = resolveLtMarketAt(candles, currentIndex, pivots, config);
    const isAgainst = isLong ? ltMarket.startsWith('Bear') : ltMarket.startsWith('Bull');
    const isWith = isLong ? ltMarket.startsWith('Bull') : ltMarket.startsWith('Bear');
    if (isWith) state.exitWithTrendSeen = true;
    state.exitAgainstBars = isAgainst ? state.exitAgainstBars + 1 : 0;
    const armed = state.exitWithTrendSeen || !(rules.exitReversalRequireWithTrend ?? true);
    if (armed && state.exitAgainstBars >= (rules.exitReversalConfirmBars ?? 1)) {
      pending = { reason: 'REVERSAL', detail: `LT:${ltMarket} against for ${state.exitAgainstBars} bar(s)` };
    }
  }

  // 2. OPP_SIGNAL — opposite Brooks pullback signal on the current bar
  if (runBuiltIns && !pending && rules.exitOnOppSignal) {
    const marker = getAlBrooksMarkersUpTo(candles, currentIndex).find(m => m.time === candles[currentIndex].timestamp) ?? null;
    if (marker) {
      const opp1 = isLong ? 'L1' : 'H1';
      const opp2 = isLong ? 'L2' : 'H2';
      const fired =
        (marker.signal === opp1 && (rules.exitOppAllow1 ?? false)) ||
        (marker.signal === opp2 && (rules.exitOppAllow2 ?? true));
      if (fired) {
        pending = { reason: 'OPP_SIGNAL', detail: `${marker.signal} against ${isLong ? 'long' : 'short'}` };
      }
    }
  }

  // 2b. TRENDLINE_BREAK — this bar's close beyond the with-trade line (as known at the prior
  //     bar) by more than the line's tolerance.
  if (runBuiltIns && !pending && rules.exitOnTrendlineBreak) {
    const line = withTradeLine(candles, currentIndex - 1, position.entryBarIndex, isLong, config);
    if (line) {
      const at = trendlinePriceAt(line, currentIndex);
      const close = candles[currentIndex].close;
      if (isLong ? close < at - line.tolerance : close > at + line.tolerance) {
        pending = {
          reason: 'TRENDLINE_BREAK',
          detail: `close ${close.toFixed(2)} ${isLong ? 'below support' : 'above resistance'} ${at.toFixed(2)} (${line.touches}t)`,
        };
      }
    }
  }

  // 3. EXIT_HOOK — the user's own trade management gets the last word.
  if (resolvedHook) {
    // A mode set against an unregistered id: no exit at all, deliberately. Falling back to
    // the built-ins would make a broken config look like a working one.
    if (!resolvedHook.hook) return { exit: null, adjust: null, state };

    const normalized = runExitHookAt(
      candles, currentIndex, config, rules, position,
      resolvedHook.mode === 'gate' ? pending : null,
      resolvedHook.hook,
      exitRunState ?? createExitHookRunState()
    );

    if (normalized.exit) {
      return {
        exit: { reason: 'EXIT_HOOK', detail: normalized.exit.detail, fillPrice: normalized.exit.fillPrice },
        adjust: normalized.adjust,
        state,
      };
    }
    // An explicit `{ exit: false }` vetoes whatever the built-ins decided. A silent `false`
    // is "no opinion" and lets the pending exit stand — that distinction is the whole point
    // of gate mode.
    if (normalized.veto) return { exit: null, adjust: normalized.adjust, state };
    if (pending) return { exit: { ...pending }, adjust: normalized.adjust, state };
    return { exit: null, adjust: normalized.adjust, state };
  }

  return { exit: pending ? { ...pending } : null, adjust: null, state };
}

/**
 * Builds the hook's context and runs it. Split out of evaluateAutoExitSignal purely to keep
 * that function readable — everything here is the lazy `env` thunk the context defers to,
 * which is why none of these cached lookups happen on a bar whose hook never touches a
 * market field.
 */
function runExitHookAt(
  candles: Candle[],
  currentIndex: number,
  config: AutoBacktestConfig,
  rules: RegimeRules,
  position: AutoExitPositionInfo,
  pendingExit: PendingExit | null,
  hook: ExitHook,
  runState: ExitHookRunState
): NormalizedExit {
  const isLong = position.quantity > 0;
  const logs: string[] = [];

  const env = (): ExitHookEnv => {
    const pivots = getPivotPointsUpTo(candles, currentIndex, resolvePivotOptions(config));
    const { ltMarket, htMarket } = resolveLtMarketAt(candles, currentIndex, pivots, config);
    // The newest COMPLETED leg on the POSITION's side — the same window the old built-in
    // leg-decay check graded, which is what lets the ported 'leg-decay' hook behave
    // identically to the mechanism it replaced.
    const legs = getAlBrooksLegsAt(candles, currentIndex);
    const leg = isLong ? legs.bull : legs.bear;
    const legWindow: LegWindow | null = leg
      ? { startIndex: leg.startIndex, endIndex: leg.endIndex }
      : null;
    return {
      ltMarket,
      htMarket,
      pivotSeq: getPivotSeq(pivots),
      pivots,
      ema21: getEmaAt(candles, currentIndex, 21),
      ema60: getEmaAt(candles, currentIndex, 60),
      atr: getAtrAt(candles, currentIndex),
      legWindow,
      metrics: computeEntryMetrics(candles, currentIndex, config, legWindow),
    };
  };

  const positionInput: ExitHookPositionInput = {
    id: position.id,
    quantity: position.quantity,
    // A position restored from an old session may predate averagePrice being threaded here.
    // 0 would make every open-P&L number nonsense, so fall back to the bar's close: open
    // profit then reads as flat, which is the honest answer when entry is unknown.
    averagePrice: position.averagePrice ?? candles[currentIndex].close,
    stopLoss: position.stopLoss,
    target: position.target,
    entryBarIndex: position.entryBarIndex,
    slTrailed: position.slTrailed,
  };

  const ctx = buildExitHookContext({
    candles,
    currentIndex,
    config,
    rules,
    // The regime that OPENED the trade manages it for its whole life; resolveExitRules
    // already applied the same fallback to pick `rules`, so this only re-derives the label.
    regime: position.entryRegime ?? getRegimeKey(env().ltMarket),
    position: positionInput,
    pendingExit,
    env,
    state: runState.state,
    logs,
  });

  return runExitHook({ hook, ctx, logs, runState });
}

// Count of exit mechanisms switched on for a regime — UI badge helper.
export function countActiveExitMechanisms(rules: RegimeRules): number {
  return [rules.exitOnReversal, rules.exitOnOppSignal, rules.exitTrailPivot, rules.exitOnTrendlineBreak, rules.exitTrailTrendline, rules.exitTrailR, exitHookActive(rules)]
    .filter(Boolean).length;
}

// ─── Current market state utility (used by UI for live display) ───────────────

export function getCurrentMarketState(
  candles: Candle[],
  currentIndex: number,
  // Resolve from the active AutoBacktestConfig via resolvePivotOptions so the header
  // readout classifies structure off the same pivot set the engine trades off.
  minPivotGapBars: number | PivotOptions = DEFAULT_MIN_PIVOT_GAP_BARS,
  // Optional so the readout honours Session Settings → Regime source. Omitted = EMA read.
  config?: AutoBacktestConfig,
): { ltMarket: string; htMarket: string; regime: RegimeKey } {
  if (currentIndex < 25 || candles.length < 26) {
    return { ltMarket: 'Range', htMarket: 'Range', regime: 'range' };
  }
  const pivots = getPivotPointsUpTo(candles, currentIndex, minPivotGapBars);
  const { ltMarket, htMarket } = config ? resolveLtMarketAt(candles, currentIndex, pivots, config) : analyzeMarketStructureAt(candles, currentIndex, pivots);
  return { ltMarket, htMarket, regime: getRegimeKey(ltMarket) };
}
