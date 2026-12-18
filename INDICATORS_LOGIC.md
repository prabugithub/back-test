# Technical Indicators Logic

This document details the logic and calculations for the technical indicators and trade performance metrics used in the generic backtesting application.

**Last Updated:** 2026-02-24

---

## 1. Moving Averages

### Simple Moving Average (SMA)
The SMA is calculated by taking the arithmetic mean of a given set of prices over a specific number of days in the past.

- **Formula:** `Sum(Close Price, N) / N`
- **Inputs:**
  - `candles`: Array of candle data.
  - `period`: Number of periods (e.g., 21, 60).
- **Logic:**
  - Iterates through the candles.
  - For each candle `i`, sums the closing prices of the previous `period` candles (inclusive).
  - Divides the sum by `period`.
- **Validation:** Requires at least `period` number of candles.

### Exponential Moving Average (EMA)
The EMA places a greater weight and significance on the most recent data points.

- **Formula:**
  - `Multiplier = 2 / (Period + 1)`
  - `EMA = (Close - Previous EMA) * Multiplier + Previous EMA`
- **Initialization:** The first EMA value is calculated using the SMA of the initial `period`.
- **Logic:**
  - Calculates the initial SMA to start the series.
  - Iterates through subsequent candles, applying the EMA formula recursively.

---

## 2. Fibonacci Retracement

Calculates potential support and resistance levels based on a high and low range.

- **Formula:**
  - `Diff = High - Low`
- **Levels:**
  - **0%:** `Low`
  - **23.6%:** `Low + Diff * 0.236`
  - **38.2%:** `Low + Diff * 0.382`
  - **50%:** `Low + Diff * 0.5`
  - **61.8%:** `Low + Diff * 0.618`
  - **78.6%:** `Low + Diff * 0.786`
  - **100%:** `High`

---

## 3. Reversal Pivot Points

This custom indicator identifies potential bullish and bearish reversal points based on multi-candle patterns. It requires a minimum of 5 candles to calculate.

### Bullish Reversal Pivot
Identifies a potential upward trend reversal.

**Conditions (Any of the following combined patterns):**
1.  **Simple Break:**
    - Current Close > Previous High
    - Current Close > Current Open (Green Candle)
2.  **3-Candle Reversal:**
    - Current is Bullish
    - Previous is Bullish
    - Previous Close < Current Close
    - 2-Back is Bearish
    - (Previous Low < 2-Back Low) OR (2-Back Low < 3-Back Low) OR (Current Low < Previous Low)
3.  **Confirmation:**
    - 2-Back is Bearish AND Previous is Bullish AND ((Previous Low < 2-Back Low) OR (2-Back Low < 3-Back Low) OR (Current Low < Previous Low))

**Logic:**
- A signal is valid if `(Condition 1 OR Condition 2) AND Condition 3` is met.
- Condition 2 additionally requires that the previous candle was not itself an emitted Bullish Pivot.
- A valid signal is only **emitted** if it also clears the Min Pivot Gap (see below).

**Stop Loss Calculation:**
- `MinLow = Min(Current Low, Previous Low)`
- `SL Distance = abs(Current Close - MinLow) + 2` (padding)

### Bearish Reversal Pivot
Identifies a potential downward trend reversal.

**Conditions (Any of the following combined patterns):**
1.  **Simple Break:**
    - Current Close < Previous Low
    - Current Close < Current Open (Red Candle)
2.  **3-Candle Reversal:**
    - Current is Bearish
    - Previous is Bearish
    - Previous Close > Current Close
    - 2-Back is Bullish
    - (Previous High > 2-Back High) OR (2-Back High > 3-Back High) OR (Current High > Previous High)
3.  **Confirmation:**
    - 2-Back is Bullish AND Previous is Bearish AND ((Previous High > 2-Back High) OR (2-Back High > 3-Back High) OR (Current High > Previous High))

**Logic:**
- A signal is valid if `(Condition 1 OR Condition 2) AND Condition 3` is met.
- Condition 2 additionally requires that the previous candle was not itself an emitted Bearish Pivot.
- A valid signal is only **emitted** if it also clears the Min Pivot Gap (see below).

**Stop Loss Calculation:**
- `MaxHigh = Max(Current High, Previous High)`
- `SL Distance = abs(Current Close - MaxHigh) + 2` (padding)

### Why Confirmation requires the previous bar's colour

Both pivot types need a two-bar turn: `bull → bear → bear` for bearish and `bear → bull → bull` for bullish. Without the previous-bar check, **Simple Break** could fire on the *first* opposite bar, such as bull, bull, then a red bar that breaks the low. That bar only starts the turn. The next bar of the same colour often makes the real extreme, so the pivot landed one bar early, at the wrong price and with the wrong HH/LH label. For example, on NIFTY 15m, 21-Dec-2018 09:30 came after a green 09:15, and the real top was 09:45. With Min Pivot Gap = 1, both bars printed: "LH" on 09:30 and "HH" on 09:45.

### Min Pivot Gap (same-type separation)

Both branches above can fire on consecutive bars. In an uninterrupted impulse the **Simple Break**
branch fires on nearly every bar, so without a separation rule one continuous move prints a pivot on
bar `i` and another on bar `i+1` — and the second one gets a full `HL` / `HH` label purely because
that bar's low/high sat above the previous *bar's*, not because any retracement happened.

`Min Pivot Gap` (Session Settings → Instrumentation Lookbacks, `AutoBacktestConfig.minPivotGapBars`,
default **2**, range 1–10, `1` = off/legacy) enforces a minimum bar separation between two pivots of
the **same type**:

- **Keep-first.** The first bar of a run of qualifying same-type signals is emitted; every later
  signal within `minPivotGapBars` of it is dropped outright. The surviving pivot is never moved to a
  different bar, and its `price` / `slDistance` are unchanged.
- **Per type.** Bullish and bearish are tracked independently, so a genuine fast reversal (swing low
  then swing high two bars later) still comes through. Cross-type adjacency is allowed by design.
- **Labels follow the survivors.** `lastBullPrice` / `lastBearPrice` advance only on emit, so an
  `HL` / `LL` / `HH` / `LH` label always compares against the previous *surviving* same-type pivot,
  never against a suppressed bar.
- **Still causal.** Suppression only reads `lastBull/BearBarIndex`, written at emits on bars strictly
  before `i`. The function remains a left-to-right fold, so a pivot once emitted is never moved or
  withdrawn and `getPivotPointsUpTo(candles, i)` still equals a fresh recompute on
  `candles.slice(0, i + 1)`. The memoization in `indicators.ts` depends on this.

Raising the gap yields a sparser structure skeleton. Because `analyzeMarketStructure` classifies off
the last **4** pivots, the gap also widens the bar span that regime read covers.

### Pivot Quality (opt-in, `utils/pivotQuality.ts`)

A pivot is only a pivot if price **tried to reverse**. Two optional rules enforce that. Each is off by default. They use ratios of bar ranges, never points.

- **R1 Bar quality**: a pattern bar is bull or bear only if:
  - Its close is in the correct part of its range: bull `(close−low)/range ≥ minCloseLocPct%`, bear `(high−close)/range ≥ …`. This rules out pin bars against the push.
  - Optionally, `range ≥ minRangePct%` × the average range of the previous `rangeAvgBars` bars. This rules out tiny bars.
- **R3 Rejection pivot**: let `b` be the last bullish pivot, with no bearish pivot since it. If `H = max(high(b, i-1])` is above `high[b]`, and bar `i` is an R1-strong bear bar that closes below every low from H's bar to `i-1`, emit a bearish pivot on bar `i` at price `H`. Bullish is the mirror. This catches rounded tops (lower highs before the break) that the 3-bar pattern cannot see.

Both read only bars ≤ i, so the causal and memoization guarantees above still hold.

---

## 4. Visualisation (Risk-Reward Lines)

When a Pivot Point is detected, the chart renders risk-reward levels based on the calculated Close `Entry` and `SL Distance`.

- **Entry Line:** Plotted at the Close price of the signal candle.
- **Stop Loss (SL) Line:**
  - **Bullish:** `Entry - SL Distance`
  - **Bearish:** `Entry + SL Distance`
- **Target Lines (Risk:Reward):**
  - **1:1:** `Entry +/- (1 * SL Distance)`
  - **1:2:** `Entry +/- (2 * SL Distance)`
  - **1:3:** `Entry +/- (3 * SL Distance)`

---

## 5. Trade Analytics & Performance

Logic for grouping individual trade orders into positions and calculating performance metrics.

### Position Grouping
- **Concept:** Individual `BUY` and `SELL` executions are grouped into a "Position".
- **Opening:** A position starts when the net quantity is 0 and a new trade is executed.
- **Scaling In:** Executing a trade in the same direction as the current position increases the quantity and updates the `Average Entry Price`.
- **Scaling Out:** Executing a trade in the opposite direction reduces the quantity and realizes PnL on the closed portion.
- **Flipping:** If a trade in the opposite direction exceeds the current quantity, the position is closed, and a new position is opened in the opposite direction with the remainder.

### Key Metrics
- **Win Rate:** `(Winning Trades / Total Closed Trades) * 100`
- **Profit Factor:** `Total Profit from Winning Trades / Total Loss from Losing Trades` (Returns `Infinity` if no losses).
- **Average Win:** `Total Profit / Number of Winning Trades`
- **Average Loss:** `Total Loss / Number of Losing Trades`
- **Realized PnL:** Calculated using the difference between Entry Price and Exit Price multiplied by the Quantity closed.

---

## 6. Al Brooks H/L Pullback Counting

Identifies pullback buy/sell signals (H1, H2, H3… and L1, L2, L3…) using a **leg-based model with separate H and L counting**.

### Core Concept
H and L systems are tracked **independently**. Each detects pullback legs within its own trend context (bull for H, bear for L).

### H System (Bull-Context Pullback Counting)
1. **Continuous high breaks** without low breaks = bull trend.
2. **Low break** (`c.low < c1.low`) → **arms** for H signal, sets `hSwingHigh = latestHigh` (running max high since last H signal, captures the true high even through inside bars).
3. **High break** (`c.high > c1.high`) while armed → **H signal fires** (H1, H2, H3…).
4. **Reset:** If price exceeds `hSwingHigh` → `hCount` resets to 0 and arm is cleared. Next signal restarts from H1.

### L System (Bear-Context Pullback Counting)
1. **Continuous low breaks** without high breaks = bear trend.
2. **High break** (`c.high > c1.high`) → **arms** for L signal, sets `lSwingLow = latestLow` (running min low since last L signal).
3. **Low break** (`c.low < c1.low`) while armed → **L signal fires** (L1, L2, L3…).
4. **Reset:** If price drops below `lSwingLow` → `lCount` resets to 0 and arm is cleared.

### Inside Bar Handling
- `latestHigh` / `latestLow` are **running extremes** (not just the previous bar), so swing points capture the true high/low of the preceding move even through clusters of inside bars.
- `latestHigh` resets when an H signal fires; `latestLow` resets when an L signal fires.

### Outside Bar Resolution
When a single bar breaks **both** the previous bar's high and low:
- **Bullish close** (`close >= open`) → fires **H only**
- **Bearish close** (`close < open`) → fires **L only**

### Same-Bar Guard
The bar that **starts** a pullback (arms the system) **cannot** also fire the signal on the same bar. The signal uses the arm state from before the current bar.

### Optional Depth Filter
- When `usePullbackDepth` is enabled, H signals only fire if `c.low <= EMA21 + ATR * multiplier` and L signals only fire if `c.high >= EMA21 - ATR * multiplier`.

### Breakout-Leg Tracking (for strength metrics)

Runs in parallel with the H/L counting (never changes signal timing). Each side tracks a leg through three phases:

1. **Candidate** — every H signal fired replaces the candidate leg-start bar ("until `hSwingHigh` breaks, the newest H is the leg start"). A low break before the breakout discards the candidate — the next H becomes the new start.
2. **Active** — the `hCount` reset (`c.high > hSwingHigh`, minor push-high resets included) confirms the breakout: the candidate becomes an open leg and its running swing high is tracked. A breakout with no candidate (e.g. the H was suppressed on an outside bar) opens no leg — legs only start from an H.
3. **Completed** — the first low break after confirmation freezes the leg: `{startIndex: candidate H bar, endIndex: swing-high bar}`.

Markers carry the most recently **completed** leg of their side (`legStartIndex`/`legEndIndex`, `undefined` before the first completes) — every signal of the same pullback grades the same leg. `calculateAlBrooksLegs` exposes the same lookup per bar (`bull`/`bear` arrays) so manual trade entries on non-signal bars grade the direction-matched leg. Mirrored for L (bear legs confirm on `lSwingLow` break, complete on the next high break).

Strength metrics (Efficiency Ratio, Bar Overlap, Bar Breaks, Bar Ranges, EMA20 Gap-Bar, Consecutive Breaks) window over the completed leg's own bars, trimmed to the most recent `legMaxBarCount` bars; legs shorter than `legMinBarCount` block filtered auto entries (manual entries record over available bars). EMA21/EMA50 slopes keep their configured lookbacks.

---

## Pivot Position Detection (Trade Journal)

Determines where the entry candle sits relative to the EMA at the time of trade entry. Looks at the 3 candles preceding entry.

### Detection Priority (asymmetric)

**For LONG trades:**

| Priority | Label | Rule |
|----------|-------|------|
| 1 (highest) | `gap-opposite` | ALL 3 candle **closes** are below the MA |
| 2 | `on-MA` | ANY candle's **wick (low)** touches or crosses the MA from above |
| 3 (default) | `gap` | Neither above condition met — all candles above MA without touching it |

**For SHORT trades:**

| Priority | Label | Rule |
|----------|-------|------|
| 1 (highest) | `gap-opposite` | ALL 3 candle **closes** are above the MA |
| 2 | `on-MA` | ANY candle's **wick (high)** touches or crosses the MA from below |
| 3 (default) | `gap` | Neither above condition met |

### Key Principles

- **Gap-Opposite** uses close prices only, all 3 must satisfy — strict because it's a counter-trend entry
- **On-MA** uses wicks, only 1 candle needs to touch — lenient because pullbacks to MA are common
- Priority is checked in order; first match wins

### Visual Examples

```
LONG - gap-opposite:  Close1=100, Close2=102, Close3=101, MA=105  → all closes < MA ✓
LONG - on-MA:         Candle with Low=104, MA=105, High=110       → wick touches MA ✓
LONG - gap:           All closes and lows above MA                 → default ✓

SHORT - gap-opposite: Close1=110, Close2=112, Close3=111, MA=105  → all closes > MA ✓
SHORT - on-MA:        Candle with High=106, MA=105, Low=100       → wick touches MA ✓
```
