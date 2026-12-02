/**
 * @backtest-only
 *
 * Pivot-confirmed Al Brooks run — a standalone twin of runAlBrooks (indicators.ts) whose
 * arm / fire events are PIVOT CONFIRMATIONS instead of single-bar breaks:
 *
 *   H system (bull-context pullback counting)
 *     - bearish pivot confirmed (swing high) → pullback started: completes the active bull
 *       leg at its swing extreme, discards a not-yet-confirmed candidate, and ARMS H with
 *       hSwingHigh = running max high since the last H.
 *     - bullish pivot confirmed (swing low) while H was armed BEFORE this bar → H{n} fires.
 *       The candidate leg start is the TRUE swing low (lowest low since the swing high),
 *       not the confirmation bar.
 *     - any bar whose high exceeds hSwingHigh → breakout: hCount resets, candidate becomes
 *       the active bull leg (unchanged from the bar-break machine).
 *   L system — mirror image (bullish pivot arms L, bearish pivot fires L{n}).
 *
 * Output has the exact shape buildLegSequence consumes (legHistory + signalsByBar), so the
 * existing builder produces pivot-based LegSegment[] without modification.
 *
 * Causality: a fold over bars in order; every decision at bar i reads only candles[0..i]
 * and pivots confirmed at bars <= i (calculatePivotPoints is itself causal). Labels are
 * written on the CONFIRMATION bar, never back-dated to the swing extreme. legHistory is
 * pushed in bar order, so completedAt is monotone non-decreasing.
 *
 * Nothing outside src/utils/pivotLegs uses this — the bar-break engine is untouched.
 */
import type { Candle } from '../../types';
import { calculatePivotPoints, type CompletedLeg, type PivotOptions } from '../indicators';

export interface PivotBrooksRun {
  /** Completed legs in completion order; completedAt = confirmation bar of the pivot that froze it. */
  legHistory: CompletedLeg[];
  /** Dense per-bar H/L label, set on the pivot confirmation bar that fired it; null elsewhere. */
  signalsByBar: (string | null)[];
}

export function runPivotBrooks(candles: Candle[], minGapBars: number | PivotOptions): PivotBrooksRun {
  const n = candles?.length ?? 0;
  const legHistory: CompletedLeg[] = [];
  const signalsByBar: (string | null)[] = new Array(n).fill(null);
  if (n < 5) return { legHistory, signalsByBar };

  // Pivot type(s) confirmed on each bar. Same-bar bull+bear is resolved below by close.
  const bullPivotAt = new Uint8Array(n);
  const bearPivotAt = new Uint8Array(n);
  for (const p of calculatePivotPoints(candles, minGapBars)) {
    if (p.barIndex < 0 || p.barIndex >= n) continue;
    if (p.type === 'bullish') bullPivotAt[p.barIndex] = 1;
    else bearPivotAt[p.barIndex] = 1;
  }

  // Extreme over [from, to] inclusive — used to put leg starts on the true swing extreme.
  const lowestBar = (from: number, to: number): number => {
    let bar = to;
    for (let x = Math.max(0, from); x <= to; x++) if (candles[x].low < candles[bar].low) bar = x;
    return bar;
  };
  const highestBar = (from: number, to: number): number => {
    let bar = to;
    for (let x = Math.max(0, from); x <= to; x++) if (candles[x].high > candles[bar].high) bar = x;
    return bar;
  };

  // ── H system ──
  let hCount = 0;
  let hArmed = false;
  let hSwingHigh = -Infinity;
  let hSwingHighBar = -1;
  let latestHigh = -Infinity;      // running max high since last H
  let latestHighBar = -1;
  let hCandidateStart: number | null = null;
  let hActiveStart: number | null = null;
  let hActiveMaxHigh = -Infinity;
  let hActiveMaxHighBar = -1;

  // ── L system ──
  let lCount = 0;
  let lArmed = false;
  let lSwingLow = Infinity;
  let lSwingLowBar = -1;
  let latestLow = Infinity;        // running min low since last L
  let latestLowBar = -1;
  let lCandidateStart: number | null = null;
  let lActiveStart: number | null = null;
  let lActiveMinLow = Infinity;
  let lActiveMinLowBar = -1;

  for (let i = 0; i < n; i++) {
    const c = candles[i];

    if (c.high > latestHigh) { latestHigh = c.high; latestHighBar = i; }
    if (c.low < latestLow) { latestLow = c.low; latestLowBar = i; }

    // Active legs extend to their running swing extreme.
    if (hActiveStart !== null && c.high > hActiveMaxHigh) { hActiveMaxHigh = c.high; hActiveMaxHighBar = i; }
    if (lActiveStart !== null && c.low < lActiveMinLow) { lActiveMinLow = c.low; lActiveMinLowBar = i; }

    // A pending candidate keeps sitting on the true extreme if price extends it before
    // the next opposite pivot confirms.
    if (hCandidateStart !== null && c.low < candles[hCandidateStart].low) hCandidateStart = i;
    if (lCandidateStart !== null && c.high > candles[lCandidateStart].high) lCandidateStart = i;

    let bullPivot = bullPivotAt[i] === 1;
    let bearPivot = bearPivotAt[i] === 1;
    if (bullPivot && bearPivot) {
      // Same tiebreak as the bar-break machine's outside bar: close direction decides.
      const bullishClose = c.close >= c.open;
      bullPivot = bullishClose;
      bearPivot = !bullishClose;
    }

    // Pullback-start events: complete legs, discard candidates (before firing, so a
    // signal on this bar already sees the just-completed leg — mirrors runAlBrooks).
    if (bearPivot) {
      if (hActiveStart !== null) {
        legHistory.push({ direction: 'bull', startIndex: hActiveStart, endIndex: hActiveMaxHighBar, completedAt: i });
        hActiveStart = null;
      }
      hCandidateStart = null;
    }
    if (bullPivot) {
      if (lActiveStart !== null) {
        legHistory.push({ direction: 'bear', startIndex: lActiveStart, endIndex: lActiveMinLowBar, completedAt: i });
        lActiveStart = null;
      }
      lCandidateStart = null;
    }

    const wasHArmed = hArmed;
    const wasLArmed = lArmed;

    // Arm.
    if (bearPivot && !hArmed) {
      hArmed = true;
      hSwingHigh = latestHigh;
      hSwingHighBar = latestHighBar;
    }
    if (bullPivot && !lArmed) {
      lArmed = true;
      lSwingLow = latestLow;
      lSwingLowBar = latestLowBar;
    }

    // Fire H at a confirmed swing low.
    if (bullPivot && wasHArmed) {
      hCount++;
      hArmed = false;
      const lowBar = lowestBar(hSwingHighBar + 1, i);
      hCandidateStart = lowBar;
      latestHighBar = highestBar(lowBar, i);
      latestHigh = candles[latestHighBar].high;
      signalsByBar[i] = `H${hCount}`;
    }
    // Fire L at a confirmed swing high.
    if (bearPivot && wasLArmed) {
      lCount++;
      lArmed = false;
      const highBar = highestBar(lSwingLowBar + 1, i);
      lCandidateStart = highBar;
      latestLowBar = lowestBar(highBar, i);
      latestLow = candles[latestLowBar].low;
      signalsByBar[i] = `L${lCount}`;
    }

    // Breakout resets (per-bar price check, unchanged from the bar-break machine).
    if (hSwingHigh !== -Infinity && c.high > hSwingHigh) {
      hCount = 0;
      hArmed = false;
      hSwingHigh = -Infinity;
      if (hCandidateStart !== null) {
        hActiveStart = hCandidateStart;
        hActiveMaxHighBar = highestBar(hCandidateStart, i);
        hActiveMaxHigh = candles[hActiveMaxHighBar].high;
        hCandidateStart = null;
      }
    }
    if (lSwingLow !== Infinity && c.low < lSwingLow) {
      lCount = 0;
      lArmed = false;
      lSwingLow = Infinity;
      if (lCandidateStart !== null) {
        lActiveStart = lCandidateStart;
        lActiveMinLowBar = lowestBar(lCandidateStart, i);
        lActiveMinLow = candles[lActiveMinLowBar].low;
        lCandidateStart = null;
      }
    }
  }

  return { legHistory, signalsByBar };
}
