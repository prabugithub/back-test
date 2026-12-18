# Features Guide — Manual Backtesting System

A complete reference of every feature available in the application.

---

## Table of Contents

1. [Data Loading](#1-data-loading)
2. [Chart Rendering](#2-chart-rendering)
3. [Technical Indicators](#3-technical-indicators)
4. [Drawing Tools](#4-drawing-tools)
5. [Playback & Navigation](#5-playback--navigation)
6. [Trade Execution (Backtesting)](#6-trade-execution-backtesting)
7. [Position Tracking & P&L](#7-position-tracking--pl)
8. [Trade Journal](#8-trade-journal)
9. [Session Statistics](#9-session-statistics)
10. [Trade History](#10-trade-history)
11. [Performance Report](#11-performance-report)
12. [Multi-Timeframe Analysis](#12-multi-timeframe-analysis)
13. [Options Backtesting](#13-options-backtesting)
14. [Performance Analytics Dashboard](#14-performance-analytics-dashboard)
15. [Session Persistence](#15-session-persistence)
16. [Screenshots](#16-screenshots)
17. [Live Trading](#17-live-trading)
18. [Smart Exit (Order Chaser)](#18-smart-exit-order-chaser)
19. [Keyboard Shortcuts](#19-keyboard-shortcuts)
20. [Auto-Backtest Saved Configurations](#20-auto-backtest-saved-configurations)
21. [Trading Charges (F&O)](#21-trading-charges-fo)

---

## 1. Data Loading

**Component:** `InstrumentSelector`

Load historical candlestick data to backtest against.

### Parameters

| Field | Options | Notes |
|-------|---------|-------|
| Security ID | Any Dhan security ID | e.g. `1333` for HDFC Bank |
| Exchange Segment | `NSE_EQ`, `NSE_FNO`, `BSE_EQ` | |
| Instrument Type | `EQUITY`, `INDEX`, `FUTIDX`, `FUTSTK` | |
| Timeframe | 1 min, 5 min, 15 min, 60 min | |
| From Date | Any past date | Max 90 days per request |
| To Date | Any past date | |
| Data Source | API or Local | Local = bundled JSON files in `frontend/src/assets/market-data/` |

### Local instruments (multi-instrument backtesting)

The **Local** source lists every JSON file in `frontend/src/assets/market-data/` in an **Instrument** dropdown. The files are discovered at build time via `import.meta.glob` in `utils/localMarketData.ts`, so you add an instrument by dropping in a file. No code change is needed. Each file is its own lazily-loaded chunk and is fetched only when selected.

- **Naming:** `<NAME>_<N>minute.json` → label `NAME` (underscores → spaces), native bar size `N` minutes. `NIFTY_50_15minute.json` (NIFTY 50, 15 Minutes) is the initial selection on the load screen. `nifty5min_data.json` is the legacy Nifty 50 5-minute file: it is used as the fallback when the 15-minute file is missing, and for sessions saved before datasets could be chosen. Other names are allowed; their bar size is detected from the data.
- **Formats:** columnar `{t,o,h,l,c,v}` (legacy, epoch already shifted +5:30) or rows `[{date:"YYYY-MM-DD HH:mm:ss", open, high, low, close, volume}]` with IST wall-clock dates. Both become true UTC epoch seconds, independent of the browser timezone.
- **Timeframes:** only timeframes ≥ the file's native bars are offered (no 5m for a 15m file). If a reload asks for a finer one, it moves up to the native timeframe with a warning.
- **Excluded:** `nifty50.json` (1-minute, ~100 MB) is excluded from the glob to keep builds small.
- **Persistence:** the selected file is saved as `sessionConfig.localDatasetId`, so Resume, the timeframe switcher and Date Range reloads stay on that instrument. Sessions saved before this field existed load the legacy Nifty 5m file.
- The loaded instrument label (e.g. `NIFTY BANK (Local 15)`) is stamped on trades and snapshots, so the Performance Dashboard instrument filter separates results per index. **Lot size is not per-instrument.** Set `lotSize` in Auto-Backtest config to match the index being tested.

### Caching

- First load fetches from Dhan API and stores in SQLite
- Subsequent loads for the same symbol/interval/date range return instantly from cache
- Cache can be cleared per symbol or in full via `DELETE /api/data/cache`

---

## 2. Chart Rendering

**Component:** `AdvancedChart`  
**Library:** TradingView Lightweight Charts v5

### What is rendered

- **Candlestick series** — open, high, low, close per candle
- **Volume histogram** — below main chart
- **Indicator overlays** — on top of price (SMA, EMA, Pivot, Al Brooks)
- **Trade markers** — coloured triangles at entry/exit points
- **Drawing layers** — canvas overlay for user drawings
- **SL/TP lines** — horizontal lines when a position is open

### Interaction

- Scroll to zoom in/out
- Click and drag to pan
- Chart auto-scales to visible candles
- Responsive to container resize
- **Click any candle** (no drawing tool active, primary chart) to see its **date and time** in the popup header (same "Mon, 15 Jan 2024, 09:30" local-time format as the crosshair label on the time axis) and its **size vs the recent average**: Range (high−low) and Body (|close−open|) of that candle, the mean of each over the **previous N bars** (N = Session Settings → Instrumentation Lookbacks → **Bar Range**, `barRangeLookback`; the clicked candle itself is excluded), and the ratio `×` (e.g. `2.40×` = 2.4 times the average; ≥1.5× is highlighted). Values and averages are shown as **% of price** only (÷ the clicked candle's open, e.g. `0.23%  avg 0.14%`), no points; the candle's Body % is signed and coloured (`+0.40%` green bull, `−0.40%` red bear, unsigned for a doji), the averages stay unsigned; the average follows the Bar Range lookback (50, 100, …) automatically. Near the start of the data it notes how many bars were actually available. Below that, **Candle**: **Body** = body ÷ range, **Close** = close location in the candle's own direction (bull/doji: (close−low) ÷ range, "off low"; bear: (high−close) ÷ range, "off high" — 100% = closed at the extreme it was pushing toward; same rule as pivot quality R1). Zero-range bars show "—". On a candle without a trade this is a small "Candle" popup; on a trade candle it sits at the top of the Trade Record popup.
- **Click a candle with a trade on it** (no drawing tool active) to open the Trade Record popup. For each execution on that bar it shows:
  - **Entry Conditions** (entry fills) — the auto engine's entry reason split into rows: Trigger (`Long [Regime] H2`), Pivots sequence, LT / HT market, and — when an entry hook decided — the hook id and its log (e.g. Chop Guard's `chop ok: er=0.35 ema=+0.80atr`). Manual trades show "Manual entry". Footer: SL, TP, RR and Qty.
  - **Exit Condition** (exit fills, i.e. fills that booked P&L) — the exit-reason badge plus the condition that fired it (`Trade.exitDetail`): `SL 123.45 touched (bar L 122.90)` (with `· gap fill @ …` when the bar opened through the stop and `· trailed SL` when the stop had been trailed), `TP … touched (bar H …)`, `close … ≤ SL …` in close-fill mode, the Reversal / Opposite-Signal / Trendline-Break / Exit-Hook detail text, or `Auto square-off at HH:MM IST`. Footer: fill price, P&L, SL-trailed flag. Trades booked before this field existed show "—". A flip fill shows both blocks.
  - **Leg Sequence** chips (`legSequenceAtEntry`, see section 6) — hidden by default.
  - **Raw record** — the full pretty-printed trade object (every `*AtEntry` field and the journal), collapsed by default.

  Two toggles in Auto-Backtest → **Session Settings → Chart Trade Popup** control it: **Show entry/exit conditions** (`showTradeConditions`, default on) and **Show leg information** (`showLegInfo`, default off — also disables the leg-segment highlight band on the chart). Closes on outside click or when playback advances. Reached automatically after using Trade History's "Jump to entry" (see section 10) since that also highlights the candle.

---

## 3. Technical Indicators

All indicators are calculated client-side and update as candles advance.

### SMA (Simple Moving Average)

- Periods available: **20, 50**
- Toggle: ChartToolbar
- Formula: `SMA(n) = sum(close[i-n+1 .. i]) / n`

### EMA (Exponential Moving Average)

- Periods available: **20, 50**
- Toggle: ChartToolbar
- Formula: `EMA(i) = (close[i] − EMA(i-1)) × (2/(n+1)) + EMA(i-1)`
- Initialised with SMA for first period

### Pivot Points (Reversal Detection)

Auto-marks reversal pivots on the chart.

| Label | Condition |
|-------|-----------|
| Bullish pivot | `close > prev_high` AND `close > open`, after a **bear → bull** turn (2-back red, previous green) |
| Bearish pivot | `close < prev_low` AND `close < open`, after a **bull → bear** turn (2-back green, previous red) |

A pivot is marked on the **second** bar of the new colour. The first bar of the turn never qualifies. For example, after a green 09:15 bar the red 09:30 bar is not a pivot, and the pivot prints on the next red bar (09:45). Full rules are in `INDICATORS_LOGIC.md` §3.

Each pivot marker shows:
- Entry price
- Suggested SL (lowest/highest of current + previous candle ± 2 pts)
- SL distance

### Market Structure (exp.) — pivot structure bands

**Experimental, off by default.** Toggle it under Indicators → **Market Structure (exp.)**. It shades the chart the way a hand-drawn structure read does: **red = Down, blue = Range, green = Up**.
- A vertical line marks each structure change.
- The label at the top reads like `UP · Stairs` or `RANGE · Tight range`. `RANGE → UP?` / `RANGE → DOWN?`, drawn as the blue range band hatched in green or red, means a breakout attempt that has not escaped yet.
- Range segments show their box edges as dashed lines. Trend segments show their protected HL/LH as a dotted line.
- `✕ failed BO` marks where a breakout fell back into the box.
- The toolbar shows a **PS:** badge with the current bar's read.

The layer is read-only: it draws on the canvas and never touches the store, markers or trades. The classifier is described under **Pivot Market Structure** in section 6.

### Trendlines (pivot) — major sloped support / resistance

Toggle it under Indicators → **Trendlines (pivot)**. It draws the major trendlines as of the current replay bar: **red = resistance** (through swing highs) and **green = support** (through swing lows).
- The best line per side is solid. Other kept lines are dashed.
- Dots mark the swing points touching the line. The label at the right end reads `R·3t` / `S·4t` (side · touches).
- Lines update bar by bar. A line disappears as soon as a close breaks through it.

**How a line is chosen** (code: `utils/marketStructure/trendlines.ts`, pivots only, no ATR/EMA):
1. Swing points come from confirmed pivots. Each one is re-anchored to the swing's true high/low, and the sequence is repaired into a proper zigzag.
   - The pivot detector can skip a turn. For example, a gap-down low followed by a rally fires the next high pivot with no low in between.
   - The repair puts that missed extreme back as a swing point. It is often the major low or high.
2. They are filtered to the chosen *Swing degree*, so lines are drawn through major swings, not every wiggle. A degree-2 high is a swing high above the swing highs on either side of it, and a degree-2 low is a swing low below the lows on either side of it. Degree 3 repeats that filter on the degree-2 points, and so on. The newest point of each type only counts once the next one has printed (look-ahead safe). The last *Window* points at that degree are used.
   - The default is degree 2. Lower timeframes need a higher degree for the same multi-day lines: 2 on 15m, 3 on 5m. On the Nifty 29 Jan 2024 15m chart, degree 2 finds the support through the 8, 10 and 18 Jan lows (the 24 Jan wick dips just below it). Degree 3 finds the same line on 5m. Degree 1 gives short-term lines through every swing.
   - If a side has no valid line at the chosen degree, it falls back one degree at a time. A clean trend has no degree-2 lows, so its support comes from the pullback lows instead of disappearing.
3. Every pair of swing highs (lows) at that degree is a candidate resistance (support) line. A candidate is rejected if the current close is beyond it, or if more than *Max closes through* closes crossed it since its first touch. Beyond means past the touch tolerance, which is *Touch tolerance* × the median swing size at that degree.
4. Survivors need *Min touches* swing points (at that degree) within tolerance. They are scored on touches (squared, so a confirming third touch outranks a longer two-point line), span, the size of the reaction off each touch, recency of the last touch, and wick pierces (penalty).
5. Lines whose price at the current bar lies within tolerance of a better line are merged. The top *Lines per side* are kept.

**Settings:** Session Settings → **Trendlines (pivot)**: Swing degree, Window (pivots), Touch tolerance, Max closes through, Min touches, Lines per side.

**Custom entry/exit hooks:** `ctx.trendlines()` returns `{ medianSwing, tolerance, resistance[], support[] }`. Each line has these fields, and the result is look-ahead safe:
- `degree`: the degree the line was built at;
- slope, intercept and `priceNow`;
- touches and touch points, violations, pierces, reaction, span and score;
- `medianSwing`, `tolerance` and `slopeNorm`;
- `distance` = (close − priceNow) ÷ median swing.

**Swing points for hooks:** `ctx.swings(degree = 1)` (entry and exit hooks) returns the swing highs and lows inside the hook's candle window, oldest first, alternating high/low:
- They are built from the engine's pivots (the HH/HL/LH/LL markers) and re-anchored to the **true** high/low of each swing, the same points the trendlines use.
- `degree` 1 = every swing; 2–4 = **major** swings (swing of swings). A degree-2+ point waits until the next same-type swing confirms it.
- `barIndex` is absolute (an index into `ctx.fullCandles`). The result is look-ahead safe and memoized per degree.

**Major Swings chart layer** (Indicators → **Major Swings**): draws those swing points on the chart as of the current replay bar, at the **Swing degree** set in Session Settings → Trendlines (pivot) (default 2 = major swings).
- A dashed purple zigzag joins the points.
- Each point gets a ring and a label: **HH / LH** in red for highs, **HL / LL** in green for lows, compared with the previous major point of the same type. The labels sit further out than the pivot-point markers so both can be on at once.
- Look-ahead safe: the newest high and low appear only once the next same-type swing confirms them. Read-only canvas, no store writes.

**Trend strength** (toolbar badge `TL: ▲ 0.45 · 3t · par` while the Trendlines layer is on):
- **Direction:** read from the with-trend line, meaning rising support (up), falling resistance (down) or neither (flat). A line is flat when it moves less than its own tolerance across its span.
- **Steepness** (`slopeNorm`): net progress per swing cycle (one up and one down swing), in median swings. About 0.3–0.5 is a steady trend; 1+ is very steep, often climactic.
- **Strength 0–1:** min(steepness, 1) × min(touches, 4)/4, cut by 30% when the channel converges.
- **Channel:** best support vs best resistance width since their common start.
  - *parallel*: the trend is healthy.
  - *converging*: a wedge or triangle, so the trend is running out of room.
  - *expanding*: the trend is accelerating or getting volatile.
- **Extension:** how far the close has run from the with-trend line, in median swings. A large value means price is overextended and a pullback to the line is likely.

**Trading with trendlines (auto-backtest, per regime, price action only):**
- **Entry → Trendline Setup:** a location condition. The regime's Entry Signal (Pivot, H/L or Confluence) is still the trigger, but it must fire on the side the setup allows. *Within bars* (default 6) and *Zone ×* (default 1, × the line's touch tolerance) bound it.
  - **Bounce** is for trend pullbacks. A with-trend line was touched (low within the zone) in the window and still holds: rising or flat support for longs, falling or flat resistance for shorts. A long cannot bounce off falling support.
  - **Break & retest** is for a trend turning. A line from a recent state was closed through by more than its tolerance. Then a later bar came back to it, and every close since held on the new side.
  - **Failed breakout** is for ranges. A close went through a line, then price closed back inside and is still inside, and the trade fades it. A false break below support gives a long; above resistance gives a short.
  - Pick the setup by market structure (each regime has its own): bounce in Uptrend/Downtrend, failed breakout in Range, break & retest for the turn.
- **Risk → Trendline SL:** one line-tolerance beyond the setup's line (bounce, retest), or beyond the failed excursion's extreme (failed breakout). Without a setup it falls back to the Pivot SL.
- **Exit → Target → Opposite trendline:** the opposite line (resistance for longs, support for shorts), one tolerance short of it, at entry. If no opposite line lies beyond entry, the RR value is used.
- **Exit → Trendline Exits:**
  - **Exit on line break:** exits at bar close when the close goes beyond the with-trade line by more than its tolerance. The line is the one at entry, or the current one if tighter. Exit reason `TRENDLINE_BREAK` (badge *TL BREAK*). Gate-mode exit hooks can veto it.
  - **Trail along line:** ratchets the SL to the line (as known at the prior bar) minus its tolerance and *Buffer pts*. It never loosens. If the Pivot trail is also on, the tighter stop wins.
- **Leg Pattern → window clauses:**
  - `TL trend strength`, `TL support/resistance distance` (median swings, + on the line's own side), `TL support/resistance touches`, `TL support/resistance slope`.
  - The `TL channel` chips: parallel / converging / expanding.
  - Use these as entry filters with any entry mode. Examples: `TL trend strength ≥ 0.3`, `TL resistance distance ≥ 1` (room to target), `TL channel` ≠ converging.
- **Preset "Trendline (structure-aware)":** regime source = pivot structure, with every EMA filter off. Each regime is also gated on its pivot structure.

  | Regime | Direction | Setup | SL | Target / exits |
  |---|---|---|---|---|
  | Uptrend | long | Bounce | Trendline | Trail + exit on break |
  | Downtrend | short | Bounce | Trendline | Trail + exit on break |
  | Range | both | Failed breakout | Trendline | Opposite-line target |
  | Reversal | both | Break & retest | Trendline | Exit on break |

  On Nifty 15m Jul 2023 – Jun 2024 it takes only a handful of trades. Major-line setups that coincide with an H/L signal are rare. Session auto square-off also ends intraday trades before a trendline exit can act, so turn it off for multi-day trendline trades.
- **Trade records:** every auto entry is stamped with `tlStrengthAtEntry`, `tlSupDistAtEntry`, `tlResDistAtEntry`, `tlChannelAtEntry` and `tlSetupAtEntry`. These appear in the trade popup's raw record, and the entry reason is tagged `TL-bounce` / `TL-retest` / `TL-failed-BO`.
- **Tests:** `npm run backtest:trendline`.

### Swing Sides (L/R %) — left and right move of every swing

Indicators → **Swing Sides (L/R %)**. Display only: the backtest engine does not read it.

For every swing high, the **left side** runs back from the high until a bar with an equal or higher high; its lowest low is where the left side starts. The **right side** runs forward until a higher high; its lowest low is where the right side ends. Swing lows are the mirror. No pivot rule is involved, so a swing the pivot detector misses still gets its sides.

- **Left %** = (high − left low) / left low. **Right %** = (high − right low) / high. Each side also shows its bar count. Label: `L 3.1% 12b · R 2.0% 8b`.
- **Nesting:** every swing is measured at every scale. A small swing sits inside the side of a bigger one, and both are drawn when they pass the filters.
- **Forming / open:** as of the current replay bar. A right side that has not moved **Confirm%** yet is dashed and labelled `forming`. `(open)` means confirmed but no bigger extreme has printed yet, so the right side can still grow. Nothing after the current bar is read.
- **Second label line:** `∠96° · 0.26/0.25 %/b · wick 40% · push 0.8% · break +2b`, meaning apex angle, left/right slope, and reversal quality.
- **No indicators:** everything is read from the candles of the swing itself.
- **Small swings:** set Left % and Right % to 0 and every local high and low is shown. The filters only pick which ones you see.
- **Settings** (the **Swing Sides** dropdown in the chart toolbar while the indicator is on; saved in the browser, not in the session):
  - *Size:* Left % ≥, Right % ≥, Confirm %, Max bars (cap on each side's span, 0 = none).
  - *Candles:* Left bars ≥, Right bars ≥ (candles from side start to the reversal point, and from it to side end).
  - *Slope & angle:* min/max %/bar per side (max 0 = no limit), and Apex ° range. A side's angle compares its move per bar with the average size (high − low) of that side's own candles: about 45° means each bar moved price by a full candle (clean, no overlap); a small angle means overlapping, grinding candles. Apex angle = 180 − left angle − right angle: small = sharp (Λ), large = flat. A clean move on both sides gives about 90°. It uses the straight line from side start to apex.
  - *Reversal quality:* Wick % ≥ (rejection wick of the reversal candle, % of its range), Push % ≥ (how far the close K bars after the reversal is from the reversal price, %), and **Break** (require a candle within K bars to close below the reversal candle's low, above its high for a swing low). K bars is settable.
  - Highs / Lows / both, `Forming`, Reset.
- **Which filters can change later:** left-side, wick and push filters are final once their bars print, so a swing that fails them is dropped. Right-side filters (Right %, Right bars, right slope, apex angle) and Break before its K bars have printed can still change while the right side is open: such a swing is shown dashed as forming until it passes, and dropped if the side closes without passing.
- Code: `utils/swingSides/` (detector), `components/chart/drawSwingSides.ts` (layer), `components/chart/SwingSidesSettings.tsx`, `stores/swingSidesSettings.ts`. Test: `npx tsx scripts/swingSidesSmoke.ts`.

### Al Brooks H/L System

Pullback counting for trend-following setups.

- **H system (Bull context):** Counts H1, H2, H3 pullbacks in uptrends
  - A pullback starts when a bearish candle appears
  - "H" fires when a bullish candle closes above the previous bullish high
- **L system (Bear context):** Mirror logic for downtrends (L1, L2, L3)

Labels appear on the chart at each H/L event.

### ATR (Average True Range)

- Period: 14 (default)
- Displayed in a separate panel below volume
- Used internally for SL calculations

---

## 4. Drawing Tools

**Component:** `ChartToolbar` + `useChartDrawings` hook

All drawings persist in the Zustand store and save with the session.

| Tool | How to use | Description |
|------|-----------|-------------|
| **Trendline** | Click two points | Draws a line between two price levels |
| **Horizontal Line** | Click one point | Extends a horizontal level across the chart |
| **Rectangle** | Click and drag | Highlights a price-time zone |
| **Fibonacci Retracement** | Click high and low | Auto-draws 7 fib levels (0, 23.6, 38.2, 50, 61.8, 78.6, 100%) |
| **Risk/Reward Tool** | Click entry, drag | Visualises risk:reward ratio with coloured zones |
| **Callout / Text** | Click a candle | Adds an annotation label at that point |
| **Measure** (ruler icon, `M`) | Click and drag from start to end | TradingView-style price/date range: shaded box (blue if the end is above the start, red if below) with a label showing price change, % change from the start price, bar count and elapsed time (e.g. `+12.50 (+1.25%)` / `15 bars, 1h 15m`). Saved like any other drawing, so it can be selected, moved, resized or deleted. Bar count is read from the chart at render time, so it stays correct after a reload. |

### Managing Drawings

- **Select** a drawing to move/resize it
- **Delete** selected drawing via toolbar or Delete key
- **Clear All** button removes all drawings from active chart
- Drawings are saved with session and restored on reload

### Auto-save

Drawings are automatically saved to Firestore **2 seconds after any change** (add, move, resize, delete) using a lightweight patch (`updateDoc`) that does not rotate the session history. This means drawings survive a page refresh or live chart reload without requiring a manual Save.

> **Note:** The auto-save patch requires a session document to already exist in Firestore. If you have never manually saved a session, drawings will not persist across page reloads until the first manual save is done.

### Undo (Ctrl+Z)

Up to **5 drawing actions** can be undone with `Ctrl+Z` (or `Cmd+Z` on Mac). Each of the following counts as one undo step:

| Action | Undoable |
|--------|---------|
| Draw a new shape | Yes |
| Delete a drawing | Yes |
| Move (drag) a drawing | Yes — captures state before drag |
| Resize a drawing | Yes — captures state before resize |

Ctrl+Z is ignored when the cursor is inside a text input or textarea (native browser undo still works there).

---

## 5. Playback & Navigation

**Component:** `PlaybackControls`

Simulate real-time market replay candle-by-candle.

### Controls

| Button | Action |
|--------|--------|
| Play ▶ | Auto-advance candles at selected speed |
| Pause ⏸ | Stop auto-advance |
| Step Forward ▶| | Advance one candle |
| Step Backward |◀ | Go back one candle |
| Jump to start | Reset to first candle |
| Jump to end | Skip to last candle |

### Speed Options

`0.5×`, `1×`, `2×`, `3×`, `5×`, `10×`

At 1× speed, one candle advances per second. At 10×, ten candles per second.

### Progress Bar

- Shows current position as percentage of total candles
- Click anywhere on the bar to jump to that position

### SL/TP Auto-Exit

When `autoExitTarget` is enabled in settings, the chart checks on every candle advance whether the candle's low/high breaches the set Stop Loss or Target, and exits automatically. The **fill price** is controlled by `autoBacktestConfig.slTpFillMode` (default `'exact'`), and applies uniformly to every backtest trade — manual and auto-backtest alike:
- **`exact`** (default): fills at the exact SL/TP price the instant intrabar high/low touches it — no slippage beyond the planned risk. **Gap exception:** if a bar *opens* already beyond the SL (e.g. an overnight gap on a carry-over trade), the SL fills at that bar's open, so the loss can exceed the planned risk. TP still fills at the exact target price. Live ticks have no bar open, so they keep the SL price.
- **`close`** (legacy/opt-in): only fires once the candle's *close* crosses the level, filled at that close price — can overshoot the planned risk substantially when a bar gaps through the level intrabar (measured ~51% average overshoot on a real sample before this mode existed).

### Settings Panels

Two separate panels are accessible from the control bar:

#### Data Settings (gear icon ⚙️)

Requires **"Load Data"** to apply. The reload itself runs through `sessionStore.reloadCandlesWithRange()` — the same action backing the [Auto-Backtest Panel's Date Range control](#6-trade-execution-backtesting), so a range/timeframe change behaves identically from either page.

| Field | Description |
|-------|-------------|
| Timeframe | 1 min / 5 min / 15 min / 30 min / 60 min / 4H / Daily |
| From Date | Start of data range |
| To Date | End of data range |
| Jump To Date | Loads full range but starts playback at this date |

**Export Loaded Data** button (below "Load Data"): downloads the candles currently held in the session (`sessionStore.candles`) as a CSV (`Timestamp,DateTime,Open,High,Low,Close,Volume`). This is a pure client-side export of whatever is already loaded — it does **not** trigger a new fetch/reload, and respects whatever timeframe/date range/instrument is currently active (e.g. 5-min Nifty data loaded via the Local source). Disabled when no candles are loaded. Filename: `{instrument}-{timeframe}m-{date}.csv`.

#### Trade Settings (sliders icon ▤)

All changes apply **immediately** — no button needed.

| Setting | Description |
|---------|-------------|
| Target RR Ratio (1:X) | Risk-reward multiplier for TP calculation (default: 2) |
| Auto Exit Target (TP) | When enabled, auto-exits position when TP is hit; when disabled, shows dialog |
| Show Parallel Timeframe | Toggle secondary chart + select its timeframe |

**Mid-trade RR adjustment:** Changing Target RR while a position is open recalculates `position.target` in real-time, so the TP line on the overlay and the auto-exit check both update immediately. This is intentional — you can raise the RR if price action is stronger than expected.

> Guard: if SL/TP were set via the drawing tool (manual levels), changing RR does **not** overwrite them.

---

## Auto-Backtest Strategy Report

The **Strategy Report** section of the Auto-Backtest panel replaces *Entry Position Metrics*. It shows how each part of the current configuration performed. It appears after any run that produced trades. Click the header to open it. It is owned by `components/strategy-report/StrategyReport.tsx`, and the maths is in `utils/strategyReport.ts`.

- **Filter bar.** Slicers for Regime rule-set, Direction, Entry hook stack, Exit rule, Result and Year.
  - Each slicer lists only the values left by the other filters.
- **Breadcrumb.** The drill path: `All trades › Regime: Uptrend › Exit rule: double top`.
  - Click a crumb to step back to it. Click × to drop one filter.
  - Every section below shows only the filtered trades.
- **KPI strip.** Trades (W/L), Net P&L (Gross when charges are hidden), win rate with its 95% confidence interval, profit factor, expectancy (₹ and R per trade), average win / loss with the payoff ratio, max drawdown and the longest losing streak.
- **Configured components.** This list is built from the active config. There is one block per enabled regime, with its direction, entry mode, SL method and RR.
  - **Entry:**
    - The primary entry hook and its mode, or *Built-in chain*.
    - Each stacked guard, e.g. DB/DT Guard or Chop Guard, with its Session Settings parameters and **how many trigger bars it blocked** in the last run. Block counts are kept only for a run made in this browser session.
  - **Exit — what closed the trades:**
    - Every rule the configured exit hooks can fire, with its parameters. For example, Climax Profit lists *climax*, *double top* and *double bottom*.
    - The built-ins that are switched on: TP, SL (initial), SL (trailed), Reversal, Opposite signal, Trendline break and Square-off.
    - Each rule has its trades, win% with confidence band, net P&L, average, average R, PF and share of P&L.
    - A configured rule that never fired shows **0 hits**.
    - Anything that closed trades but is not in the current config is listed as *Observed* or *Not in current config*.
  - Rows with fewer than 20 trades get a **low n** badge.
  - Click any row to drill into it.
- **Breakdown.** Pick any dimension: exit rule, regime, direction, entry trigger (H1/H2/L1…), entry stack, month, year, weekday, entry hour, bars held, R-multiple bucket, LT/HT market or exit reason.
  - Add an optional second dimension to get a heatmap. Each cell shows average P&L as colour, plus win% and count.
  - Click a row or cell to drill in.
- **Profit giveback.** Shows how much open profit trades reached and how much of it they handed back.
  - **Peak (open profit):** the best high (long) or low (short) on the bars **after the entry bar and before the exit bar**.
    - The exit bar is left out because one candle can't show whether its extreme came before the stop.
    - Peak is never below 0.
    - It is measured from the loaded candles. Trades with no initial stop, or outside the loaded candles, are *Not measurable*.
    - All ₹ in this section are **gross** of charges.
  - **Good profit** = peak ≥ **T R**. T defaults to 1R and is set with the input at the top of the section (remembered in this browser).
  - **Totals:**
    - Peak profit available (sum of every trade's peak).
    - Realized gross.
    - **Given back to market** = Σ (peak − profit kept); a loser's whole peak counts.
    - Capture % = realized ÷ peak.
    - How many trades reached T, and how much those trades gave back.
  - **Scenarios.** Trades that reached T split into:
    - *→ full stop*: final ≤ −0.8R.
    - *→ loss*.
    - *→ breakeven*: within ±0.1R.
    - *→ small profit*: kept < 50% of the peak.
    - *→ kept most*.
    - Trades whose peak stayed below T are *Peak < T → win / loss*.
  - Per scenario the table shows: trades, average peak R, average final R, profit given back, swing to exit (also counts the loss beyond entry), net P&L, bars to peak, and bars from peak to exit.
  - Click a scenario to drill in. *Giveback scenario* is also a slicer and a Breakdown dimension, e.g. exit rule × scenario.
  - **Scatter chart:** peak R against final R. The diagonal means "exited at the peak"; the further below it, the more was given back. A **Given back ≥ N R** box filters the scatter to trades whose peak minus profit kept is at least N R. A loser's whole peak counts. 0 shows all trades, and a "shown/total" count sits next to the box. The same filter narrows the **Trades** list at the bottom, shown as a removable amber chip ("Given back ≥ N R · shown/total"). KPIs, scorecard, breakdown and distribution are not affected.
  - **Review all N on chart** (next to the box) steps through the scatter's trades on the chart, newest first, in the chart-review navigator (`[` / `]`, ✓ / ✗, **Back** returns to the backtest page and scrolls to the trade's row). Clicking a point starts the same review from that trade. Each stop centres the entry candle and marks the entry, the peak (with its R) and the exit (final R, green/red), with faint entry and initial-SL levels. Trades after the replay bar, or whose candles aren't loaded, are left out (a notice says how many).
  - The component scorecard adds **Avg peak**, **Given back** and **Capture** columns. The trade list adds **Peak**, **Given back** and **Peak→exit** bars.
  - A TP that fills on the exit bar can show capture above 100%, because its peak excludes that bar.
- **Distribution.** A histogram of R-multiples in 0.5R bins, and the equity curve of the filtered trades.
- **Trades.** The list of filtered trades (drill-through). It can be sorted by entry time, bars held, R or P&L.
  - Click a trade to pan the chart to its entry candle and switch to the chart page. Playback is not moved.
- **Attribution:**
  - New trades carry `entryRegime` and `entryHookId`. For older trades, both are read from the entry reason text.
  - The exit rule is the prefix of the exit hook's detail, e.g. `climax:` or `double top:`.
  - SL exits are split into initial and trailed.
  - R = P&L ÷ (|entry − initial SL| × qty). R is blank when the trade had no stop.

## Auto-Backtest P&L Summary (Yearly / Monthly)

After a backtest run, the Auto-Backtest panel shows a **Profit & Loss Summary (Yearly / Monthly)** section above the *Strategy Report*. It is open by default. Click the header to collapse it.

- One row per year with trade count, win %, and P&L. Click a year to expand its months. **Expand all / Collapse all** toggles every year.
- A **Total** row at the bottom sums the whole run.
- Counts CLOSED positions only. Each trade is placed in the month and year of its **exit** time, in your local timezone.
- When trading charges are ON, it adds **Gross** and **Charges** columns. The last column becomes **Net**, and win % is counted on net P&L.
- **Max Hold** shows the longest holding time in each year, month, and the whole run. It counts only time the market was open, so weekends and holidays between entry and exit are skipped.
  - A trade closed the same day shows hours, e.g. `3h 20m`.
  - A trade held over several days shows full sessions as days, plus the entry-day and exit-day time as hours. For example, Mon 14:00 → Wed 10:00 shows `1d 2h 15m`. One day is one full session (6h 15m on NSE). Extra hours roll over into days.
  - Open days and session hours come from the loaded candles: a date with no candles counts as a weekend or holiday. On daily or higher timeframes, each open day is treated as a 09:15–15:30 IST session.
  - If a trade's dates fall outside the loaded candles, the value starts with `~`. For those days, Mon–Fri 09:15–15:30 is assumed and holidays can't be excluded. Hover the cell to see the trade's entry → exit.
- Component: `components/PnLPeriodReport.tsx`, rendered in `AutoBacktestPanel.tsx`.

---

## 6. Trade Execution (Backtesting)

**Component:** `TradingPanel`  
**Store:** `sessionStore.executeTrade()`

Trades are fully simulated — no real money involved.

### Entering a Trade

1. Set **quantity** in the TradingPanel
2. Click **BUY** or **SELL**
3. A **TradeJournalDialog** opens (optional) to record notes
4. A **TradeExitDialog** confirms exit reason when closing

### Trade Parameters

- **Entry price:** Close price of the current candle
- **Quantity:** User-defined
- **Direction:** BUY (long) or SELL (to close long)
- **Short selling:** Not supported — you cannot sell more than your position

### Manual SL/TP Levels

- Set SL and Target prices in the TradingPanel
- Lines are drawn on the chart
- Enable `autoExitTarget` for automatic execution when levels are hit

### Auto-Backtest Strategy Builder Workflow

**Component:** `AutoBacktestPanel` (full-screen panel, portals to `document.body`). Reachable from the Playback toolbar's Zap button, or directly from any other full-page view via its header's [PageNavTabs](#quick-reference--ui-layout) — see the cross-page navigation note in the Quick Reference section below. Because it's a `createPortal`, App.tsx controls its visibility with a `hidden` prop on the component itself (not a wrapping CSS class) — a wrapping `display:none` div has no effect on portaled content.

Per-regime rules are configured through a 5-section **Market → Entry → Confirmation → Exit → Risk** workflow, rendered as a **single-open accordion**: each section is a collapsible `AccordionSection` header (icon + label + optional badge + chevron) stacked beneath the regime tabs (Uptrend/Downtrend/Range/Reversal), and expanding one section auto-collapses whichever other section was open — only one section's content is ever mounted at a time. Clicking the open section's header again collapses it (all sections closed). Switching regime tabs keeps the same section open (or all collapsed), so you can compare e.g. Market across Bull/Bear/Range/Reversal; a `WorkflowStep` value (`activeStep`) is local UI state only — it is never persisted to `RegimeRules`/`AutoBacktestConfig`, so it doesn't affect saved configs or presets.

- **Market section** — regime Enable toggle, Direction (Long/Short/Both), and two structure gates: **HT Structure** and **LT Structure**. Both offer 5 options (Any / Bull Trend / Bear Trend / Range / Reversal) and gate signal generation in `evaluateAutoSignals` — a regime's rules are skipped for the bar unless both gates pass. `bull_trend`/`bear_trend` match only the clean trend state (the choppy "Trending-range" variant is bucketed under `range`); `reversal` matches either direction. LT Structure reads the same `ltMarket` value used elsewhere to pick which regime's rules try first for a bar — this filter turns that into a hard requirement instead of just an ordering preference, so a regime's rules can be locked to only fire when the bar's own structure genuinely matches (previously a regime's rules could fire on a bar structurally classified into a *different* regime, gated only by whatever other filters were configured). HT Structure now has a real Reversal state too (`pivotAnalysis.ts`'s `analyzeMarketStructure`, mirroring the LT branch's slope+pivot-label logic) — previously HT could only ever read Bull-Trend/Bear-Trend/Range. `ltStructureFilter` is optional and defaults to `'any'`, so saved configs from before this field existed behave unchanged.
- **Entry section** — Entry Signal mode (Pivot/H-L Signal/Confluence) with H1/H2/L1/L2 toggles and confluence lookback, MA Filter, and the single most-recent Pivot Seq filter.
- **Confirmation section** — all Quality Setup Filters (ATR Depth, Efficiency Ratio, Bar Overlap, Bar Range, Break Count, Consecutive Breaks, EMA21/EMA50 Slope, EMA21 Gap-Bar/Bias) plus Pivot Sequence History (High/Low Sequence, Pivot Gap). Its accordion header shows a live badge counting how many of these are currently active.
- **Leg Pattern section** — the ordered leg-shape matcher (see "Leg Pattern — describing a shape, not a threshold" below). Off by default; its accordion header badges the number of configured slots.
- **Exit section** — Target RR, the Price-Action Exit Engine mechanisms (Reversal, Opposite Signal, Pivot Trailing Stop, Trendline Exits, Profit Lock (R trail), Custom Exit Hook — see below), plus a read-only shortcut summarizing the session's auto square-off time and SL/TP fill mode with a button that opens Session Settings. Its accordion header shows a live badge counting how many exit mechanisms are active.
- **Risk section** — Stop-loss method (Pivot/ATR/Fixed) and its amount, plus a read-only shortcut summarizing position-sizing (auto risk-based vs. manual) with a button that opens Session Settings.

Two elements stay pinned above the scrollable accordion regardless of which section is expanded: the **Live Preview Strip** (see below) and a **Strategy Summary** chip bar — a plain-language, read-only recap of the active regime's current rules (direction, entry mode, MA filter, confirmation-filter count, SL method, RR), derived entirely from `RegimeRules` with no new state. Clicking a chip expands the accordion section that owns that setting. The **Run Full Backtest** controls (last-signal status, charges row, progress bar, "Run on main thread" switch and the button itself) are always reachable without scrolling the accordion.

**Responsive layout.** The panel renders one of two layouts, chosen by viewport width (`useMediaQuery('(min-width: 1024px)')` in `AutoBacktestPanel.tsx`), so the settings keep most of the screen even on a laptop at high browser zoom:
- **≥ 1024px — side rail.** A left rail (`w-64`/`xl:w-72`) holds the regime tabs (2×2 grid), Market chips, the saved-configuration controls (select + Load/Delete/Save/Save As/Export/Import), and Presets in a scrollable top part, with the Run controls pinned at the rail's bottom. The right column holds the Live Preview + Strategy Summary strip and the full-height scrollable accordion.
- **< 1024px — compact stacked.** Preview/Summary, then a one-line Market row with a **Configs ▾** toggle that reveals Presets and the saved-configuration controls, then single-row regime tabs, then the accordion. The whole body scrolls (the accordion keeps at least 60% of the viewport height), and a one-row Run bar (status, compact debug switch, button) stays `sticky` at the bottom.
- The header stays on one line where it can: the title block only shows at ≥ 1536px (`2xl`), and Session Settings collapses to an icon below 1280px (`xl`). A `short:` Tailwind variant (`@custom-variant short` in `index.css`, max-height 760px) tightens header padding on short screens.

Session-wide settings that apply across all regimes — Position Management, Trading Window, Quantity/Risk sizing, Auto Square-off, SL/TP Fill Mode, Chart Trade Popup (entry/exit conditions on / leg information off by default — see section 2), and the Instrumentation Lookbacks — live in a **Session Settings** slide-over drawer (opened from a header button), separate from the per-regime workflow since they aren't scoped to Market/Entry/Confirmation/Exit/Risk. The Instrumentation Lookbacks card additionally hosts **Leg Min Bars** / **Leg Max Bars** (defaults 5/15) — the bounds for the completed-breakout-leg metric windows described under Entry Instrumentation below. Every setting that changes the pivot list — **Min Pivot Gap** (default 2, range 1–10, described next), Swing-Break Pivot and Pivot Quality R1/R3 — lives in its own **Pivot Bars** card (`components/autobacktest-visuals/PivotBarsSection.tsx`) right after it.

**Drawer size.** The header's **Expand / Narrow** button switches between the 384px drawer and a wide view (up to 1240px, 96% of the screen) where the cards flow into 2–3 columns, and the diagrams scale up with their cards. The choice is remembered in the browser (`localStorage` `sessionSettings.wide`), not in the session config. **Esc** closes the drawer.

**Pattern-linked cards.** After Instrumentation Lookbacks (now only the trade-record lookbacks + Leg Min/Max Bars, Leg Seq N / Detail) the drawer has one card per consumer: **Hook Windows** (Entry / Exit Hook Candles), **Pivot Bars**, **Double Sharp Base**, **Climax Exits** (Climax Lookback / Multiple, Climax Rev Multiple / Window, Double Top Gap / Max Gap / Tol / Reversal), **Chop Guard**, **Retrace Guard**, **Strong-Trend H1** (`TD …` inputs), then Market Structure and Trendlines. Fields, labels, defaults and ranges are unchanged; only their card moved. Pattern cards show a **live schematic** of the pattern with every setting drawn where it acts. Each field has a coloured marker (A1, B3, D2, E1, R4 …) that is drawn next to its element. Hovering a field highlights its element and hovering an element highlights its field(s). Elements resize as you type, and a switched-off check (e.g. Max Mid 100, Min Height 0, Exit Rev 0) is drawn grey with "off".
- **Double Sharp Base**: a schematic double bottom (tops are the mirror), with fields in three groups, each with a live one-line summary. **A · Pattern**: Stats Min / Max Gap = the B1→B2 gap bracket; Stats Tol = the ± box at B2; Stats Reversal = the dashed line above B2. **B · Sharp first bottom**: Avg Range Bars = the baseline bracket; Band × Avg = the shaded band at B1; Left / Right Bars + Max closes = the brackets and dots beside B1, with the right side clipped at the neck; Max Mid % = the B1→B2 bracket; Min Height × Band = the stacked band ticks up to the neck. **C · Exit (Sharp Double Retest)**: Rev Body × = the bar after B1; Rev 2-Bar × = the arrow two bars on; Min Profit R = the B2 marker. Hover caption: `marker · label = value`.
- **Climax Exits**: Climax-bar fields with a live summary, then a schematic **double top** for the Double Top fields (D1/D2 gap, D3 tol, D4 reversal).
- **Chop Guard**: an ER path whose net ÷ path equals Chop Min ER (E1) and EMA21 with the minimum close Chop Min EMA ATR above it (E2; negative values draw below), long side shown.
- **Retrace Guard**: leg H→L ≥ Major Leg % (R1), arm level Retrace Frac (R2), blocking zone up to Retrace Max (R3) with the allowed regions on either side labelled, N bounce bars (R4) whose body width follows Retrace Body × (R5). Short trigger shown; a long is the mirror.

**Quantity limits.** With *Auto (risk-based)* on, quantity is `floor(₹ Risk / SL distance)`. **Min** and **Max** bound it: if the computed quantity falls below Min (SL too wide) or above Max (SL too tight), the signal is **skipped, not resized**, and the skip reason is logged (e.g. `Skipped: qty 1200 > max 300`). Leave Max empty for no upper limit. **Lot** rounds the quantity *down* to a whole number of lots (default **65**, e.g. 137 becomes 130) so the actual risk never exceeds ₹ Risk; Min/Max then apply to the rounded quantity, and a signal that can't afford one lot is skipped (`Skipped: qty 0 (< 1 lot of 65)`). Set Lot to 1 for no rounding. A custom entry hook that returns its own `quantity` bypasses all of these.

**Min Pivot Gap (`minPivotGapBars`)** — the minimum bar separation between two pivots of the **same type**. Both pivot-detection branches can fire on consecutive bars, and in an uninterrupted impulse the "simple break" branch fires on nearly every one, so without a separation rule one continuous move printed a swing low on bar *i* and another on bar *i+1* — and the second was labelled `HL` purely because that bar's low happened to sit above the previous *bar's* low, with no retracement in between (mirror case: `LH` then `HH` on adjacent bars). The rule is **keep-first**: the first bar of a run of qualifying same-type signals is kept and every later signal within the window is dropped — the surviving pivot is never moved to a different bar and its price and SL distance are unchanged, so nothing repaints. Bullish and bearish are tracked independently, so a genuine fast reversal (a swing low then a swing high two bars later) still registers. Setting it to **1** restores the legacy no-suppression behaviour. Raising it gives a sparser structure skeleton; because market structure is classified off the last **4** pivots, the gap also widens the bar span that regime read covers. Configs saved before this setting existed pick up the default of 2, so their pivot sets — and therefore regime labels, pivot-sequence filters, average-pivot-gap filters and pivot stop-losses — shift accordingly; see `IMPACT.md` for the full fan-out.

**Swing-Break Pivot (`pivotSwingBreakBars`)** (default **0 = off**, range 0–50, in the Pivot Bars card under Min Pivot Gap). This adds a sharp one-bar reversal pivot that the standard detector misses: **bull, bull, then one bear bar that closes below both bull lows** is a swing-high (bearish) pivot. The mirror case, **bear, bear, then one bull bar closing above both bear highs**, is a swing-low (bullish) pivot. It fires only at a real swing. One of the three bars must hold a high at least as high as every bar in the **N bars before the pattern** (for the bullish case, a low at least as low), so the same shape mid-leg, inside a range, or on doji/range bars in a strong trend does not count. Traps it filters out:
- A wick-only break. The bar must close through the lows; a hammer that dips and closes back inside does not count.
- Doji bars. All three bars must be real bull or bear bars.
- A duplicate pivot one bar later from the standard bull→bear→bear rule. The Min Pivot Gap keeps the first pivot.

The pivot price is the confirming bar's high or low (the same convention as the standard pivot), and it gets the usual HH/LH (HL/LL) label and SL distance. With it set to 0, pivots are identical to before. On sample data (5,037 5-min bars) N = 8 added 48 pivots and displaced 18 through the gap rule, so A/B it on two periods before keeping it on. Smoke test: `npm run backtest:swingbreak`.

**Pivot Quality (R1, R3)** (Pivot Bars card, under Swing-Break Pivot; all **off** by default, and with all off pivots are identical to before). The standard pivot only checks a bar's colour, so it fires on doji bars, on pin bars and after a single inside bar, where price never tried to reverse. It also misses rounded tops and bottoms. Every setting is a ratio of the bars' own ranges or a price-vs-price comparison, never a point value, so it behaves the same at NIFTY 10,000 and 25,000. Logic: `utils/pivotQuality.ts`.
- **R1 bar quality.** A pattern bar counts as bull or bear only if it passes these checks:
  - **Pivot Close Loc %** (0–90): the close sits at least this % of the range away from the far end. Pin bars against the push become neutral.
  - **Pivot Min Range %** (0–100) with **Pivot Range Avg Bars** (5–100, default 20): the bar's range is at least this % of the recent average range. Tiny bars become neutral.
- **R3 rejection pivot.** **Rejection Pivot** (checkbox) catches the case where price swings the other way after a pivot and rolls over, and then a strong bar closes beyond every bar since that swing's extreme. It emits the missed pivot on that bar, priced at the rejected extreme.

These rules came from NIFTY 15m chart reviews: an LH on two red dojis after a green pin bar, an LH after an inside green bar, and an LH missed after a real rally to the EMA. On NIFTY 15m (Mar 2026, 450 bars, 96 legacy pivots), Close Loc 30% → 81 pivots, Close Loc 50% → 62, Min Range 30% → 93, Min Range 50% → 72, and R3 alone adds 14. Strict values thin the structure heavily, so start low and A/B on net P&L over two periods. R3 especially needs this: a similar break-pivot idea lowered P&L before. Smoke test: `npx tsx scripts/pivotQualitySmoke.ts` (from `frontend/`).

**Date Range control (header):** a button next to the page title showing the currently loaded span (e.g. `2021-01-01 → 2026-01-20`) — click it to open a compact popover with a **Year** quick-select, **From Date**/**To Date** inputs, and a **Load Data** button, so the date range being backtested can be changed without leaving this page (previously required switching back to the Chart page's Data Settings panel). Reuses the same Year quick-select behaviour as the Chart page (`fromDate` = Jan 1, `toDate` = Dec 31, capped at today for the current year) and keeps the current timeframe from the session's config. Refetches (API source) or re-filters (Local source) via the shared `sessionStore.reloadCandlesWithRange()` action — the same one the Chart page's Data Settings panel uses — so both stay in sync. Disabled until a session is loaded.

### Auto-Backtest Entry Modes — one position vs. independent trades

**Setting:** `skipIfPositionOpen` — the **"Skip if open"** checkbox in the AutoBacktestPanel header, mirrored in Session Settings → **Position Management**.

| Mode | Behaviour |
|------|-----------|
| **Checked (default) — single position** | A signal is ignored outright while any position is open. Exactly one position at a time, exactly as before. Nothing about this path changed. |
| **Unchecked — multi-trade** | Every qualifying signal opens **its own independent trade** with its own quantity, SL, TP and exit. Existing trades are never averaged into, reduced, or flipped. Longs and shorts can be open at the same time — an opposite-direction signal opens a new trade on the other side rather than closing what's running. |

Multi-trade mode is a **backtest-only** mode: it is never active in live trading, and never active while "Skip if open" is checked (`isMultiTradeMode()` in `autoBacktestEngine.ts` is the single predicate every code path gates on).

- **Max concurrent trades** (`maxOpenPositions`, default **5**, `0` = unlimited) — Session Settings → Position Management. Once the cap is reached, further signals are skipped and the reason appears in the Live Preview Strip's status line. Since `evaluateAutoSignals` returns at most one signal per bar, at most one new trade opens per bar.
- **Per-trade lifecycle** — each open trade runs the full canonical order on every bar independently: trail stop → SL/TP touch → signal exits → square-off. One trade hitting its stop does not touch the others. Auto square-off closes them all, each as its own `TIME_OVER` row.
- **Position panel** — `PositionOverlay` shows a NET summary (net quantity, weighted avg price, combined unrealized P&L) plus an expandable **"N trades"** list: one row per open trade with its direction, quantity, entry, SL, TP, live P&L and an ✕ to exit *only* that trade.
- **Manual trading is disabled** while this mode is active — there is no single position for a BUY/SELL to act on. TradingPanel's buttons are greyed out with an explanation, and `initiateTrade` refuses with a notification as a backstop. Exits are per trade, from the position panel.
- **Trade History / reports** — every entry and exit fill carries a `positionId` linking the two, so `groupTradesIntoPositions` pairs them exactly instead of walking a net quantity. Each trade appears once, with its own entry metrics, exit reason and P&L, in Trade History, the Performance Dashboard, the Trade Report and the Entry Metrics Dashboard.
- **Switching modes mid-session** — unchecking with a position open adopts it as the first independent trade. Re-checking with a single trade open collapses it back to the normal position; with **more than one** open, they are all closed at the current bar's close as `MANUAL` rows (with a notification), since single-position mode cannot represent them. Nothing is ever closed silently.
- **Interaction with the rest of the app** — `position` becomes a derived net mirror of the open trades in this mode, so mid-trade RR changes and the overlay's target edit are unavailable (each trade keeps the target its own signal computed). Sessions save and restore the open trades; sessions saved before this mode existed restore straight onto the single-position path.

### Auto-Backtest Price-Action Exit Engine

**Engine:** `evaluateTrailStop` / `evaluateAutoExitSignal` in `autoBacktestEngine.ts` — pure functions called identically by both the interactive step-through (`runAutoTrailStop`/`runAutoExitCheck` in `autoBacktestActions.ts`) and the batch simulator (`batchBacktestSimulator.ts`), so results are identical whether you step through a session or run a full batch backtest.

Al Brooks-style trade management for **auto-entered backtest positions only** — manually entered trades are never touched by any of these mechanisms, only by the existing SL/TP/square-off logic. In multi-trade mode the same engine runs per open trade, managed by the regime that opened *that* trade. Every trade closed by this engine is stamped with a distinct `exitReason` shown in Trade History, the Performance Report, and the Entry Metrics Dashboard, plus an `exitDetail` string (the condition that fired) shown in the chart's Trade Record popup. Configured per regime in the **Exit** step of the Auto-Backtest Strategy Builder; the regime that opened the trade keeps managing it for its whole life, even if the live market structure later maps to a different regime.

All four mechanisms default to **off** — existing saved configurations and sessions are unaffected until explicitly enabled.

Canonical per-bar evaluation order (identical in both loops): trail stop → SL/TP touch check → signal exits (Reversal → Opposite Signal → Custom Exit Hook) → auto square-off → new entry check.

| Mechanism | Toggle | Trigger | Exit Reason |
|-----------|--------|---------|--------------|
| **Reversal Exit** | `exitOnReversal` | The LT market structure (same read as the Trend Reversal flag) reads against the position for `exitReversalConfirmBars` consecutive bars (default 1). `exitReversalRequireWithTrend` (default on) requires structure to have read *with* the trade at least once before the exit can arm — turn off for counter-trend regimes (Range/Reversal), which may never see a with-trend read. | `REVERSAL` |
| **Opposite Signal Exit** | `exitOnOppSignal` | An opposite Brooks pullback signal fires on the current bar against the position (L1/L2 for a long, H1/H2 for a short) — `exitOppAllow1`/`exitOppAllow2` pick which count (default: 2nd only, the classic Brooks reversal trigger; 3rd+ signals never count). | `OPP_SIGNAL` |
| **Pivot Trailing Stop** | `exitTrailPivot` | Ratchets the stop-loss behind the 3-bar swing extreme of the most recent **confirmed** same-side pivot (bullish pivot's low cluster for longs, bearish pivot's high cluster for shorts), padded by `exitTrailPivotBufferPoints` (default 2). Only pivots confirmed through the prior bar are used, so a pivot can never move the same bar's own SL touch check — and the stop only ever tightens, never loosens. The actual exit still goes through the normal SL machinery; the closing trade is flagged `slTrailed`. | `SL` (+ `slTrailed`) |
| **Profit Lock (R trail)** | `exitTrailR` | A step ladder on the trade's own risk (1R = \|entry − SL\| at open). Once the best price since entry reaches **Start R** (`exitTrailRStartR`, default 2), the stop is locked at entry + (floor(peak ÷ **Step R**) × Step R − **Gap R**) × 1R, and climbs as the peak reaches new steps (`exitTrailRStepR` / `exitTrailRGapR`, default 1 / 1). With the defaults, +2R locks +1R, +3R locks +2R, and so on. Start 1 / Gap 1 gives breakeven at +1R. The peak is read from the bars after the entry bar through the prior bar (no lookahead; same peak as the Profit Giveback report). The stop only ever tightens. With the pivot or trendline trail also on, the tighter stop wins. Positions restored from sessions saved before this feature have no stamped 1R and are left alone. In the Strategy Report these exits get their own row, **SL (R lock)**. | `SL` (+ `slTrailed`, `slTrailSource: 'rlock'`) |
| **Custom Exit Hook** | `exitHookMode` + `exitHookId` | A TypeScript function you write decides, bar by bar, whether to hold the trade, move its stop/target, or close it. See "Custom Exit Hook" below. | `EXIT_HOOK` (or `SL` when it only moved the stop) |

Both built-in signal exits (Reversal, Opposite Signal) fill at the current bar's **close** and exit immediately — there is no "tighten stop first" option for them. A Custom Exit Hook may name any price inside the bar instead, and *can* tighten the stop rather than exiting. The Pivot Trailing Stop only ever moves the SL; the actual exit fires later through the regular SL touch check (`slTpFillMode` still governs the fill price there).

> **Removed: Leg Decay Exit.** The built-in mechanism (`exitLegDecay` plus eleven `exitDecayXxx` fields) is gone, replaced by the Custom Exit Hook. Its exact logic ships as the **Leg Decay** hook in `frontend/src/strategies/exits/legDecay.ts` — same five checks, same guards, now editable in code instead of through five dropdowns. Saved configurations that set the old fields simply ignore them; pick the `leg-decay` hook in the Exit step to get the behaviour back. Trades closed by the old mechanism keep their `LEG_DECAY` exit reason in the log and still render with their own badge.

---

### Entry Instrumentation & Quality Setup Filters

Every entry trade (manual, auto-backtest live-replay, and batch backtest) is graded against a set of raw regime metrics. For auto-backtest regimes, 6 of these 7 metric categories **gate entries** — reject a signal outright unless the market-structure condition holds — via a `RegimeRules.xxxFilter` (`none`/`min`/`max`, plus `dominance` for Bar Range) + paired `xxxThreshold`, configured per regime in the **Confirmation** step of the Auto-Backtest Strategy Builder (Uptrend/Downtrend/Range/Reversal tabs). Directional metrics (Break Count, EMA Slope, EMA21 Bias) auto-align to the trade's own direction — one filter+threshold per regime covers both longs and shorts, no manual sign-flipping needed.

The metrics below are computed into an `EntryMetricsSnapshot` once per bar for gating. **Only a subset is additionally stamped on the `Trade` record** — those field names are called out per bullet. The single-leg strength metrics (overlap, bar range, ER, break counts, consecutive breaks) and the graded leg's own index/time bounds are **no longer stamped per trade**: `legSequenceAtEntry` already carries the same leg plus the preceding N-1 legs with richer per-segment detail, so the scalars were pure duplication in the trade log and exports.

- `atrDepthAtEntry` — distance from EMA21 in ATR units. Gates via `atrDepthFilter` (`none`/`max`/`min`) + `atrDepthThreshold` (default `1.5`). *(Stamped on `Trade`.)*
- **Bar Overlap** — per-bar overlap ratio for the last N bars, and its mean (choppiness proxy: high overlap = range/chop, low overlap = clean trend bars). Lookback `N` via the **Overlap** field (default 8). Gates via `barOverlapFilter` (`none`/`max`/`min`) + `barOverlapThreshold` (default `0.4`) — **enabled by default** (`max` 0.4) on Uptrend/Downtrend regimes.
- **Bar Range** — mean candle range (high-low) over the last N bars ending at entry, overall and split by bull/bear bar direction. Lookback `N` via the **Bar Range** field (default 20). An exact doji (close = open) counts toward the overall average only, not bull or bear. Gates via `barRangeFilter`: `none` / `min` / `max` (threshold in points, `barRangeThreshold`) / `dominance` (the trade-direction-aligned average must exceed the opposite side's average by `barRangeDominanceThreshold`×, e.g. bull range > bear range for longs) — **enabled by default** (`dominance` 1.0×) on Uptrend/Downtrend regimes.
- `brrAvgAtEntry` / `brrAvgIQRAtEntry` *(both stamped on `Trade`)* — the plain mean and the IQR-trimmed mean Body-to-Range Ratio (`|close-open|/(high-low)`) over **the same window**: the last N bars ending at entry, or the graded breakout leg's own bars when one applies. `brrAvgAtEntry` counts every bar. `brrAvgIQRAtEntry` first drops values outside the Tukey fence `[Q1-1.5×IQR, Q3+1.5×IQR]`, so one freak doji/marubozu bar can't skew it (falls back to the plain mean if the fence would drop every sample) — meaning the two are identical whenever the window has no outliers, and a wide gap between them is itself the signal that the window was outlier-skewed. Both are companions to the leg-windowed `brrAvg` inside `legSequenceAtEntry`. Lookback `N` via the **Bar Quality** field (default 20, shared by both). Instrumentation only — no `RegimeRules` filter/threshold gate yet.
- `rangeAvgAtEntry` / `rangeAvgIQRAtEntry` and `bodyAvgAtEntry` / `bodyAvgIQRAtEntry` *(all four stamped on `Trade`)* — actual-point-value counterparts to the BRR pair above, over the exact same window and samples (same **Bar Quality** lookback, shared — not a separate setting): `rangeAvg*` is the bar range (`high-low`, in index points) and `bodyAvg*` is the bar body (`|close-open|`, in index points), each as a plain mean and a Tukey-fence IQR-trimmed mean. Use these when you want the outlier-robust average expressed in real price units (e.g. "~40 NIFTY points") rather than BRR's normalized 0–1 ratio. Instrumentation only — no `RegimeRules` filter/threshold gate yet.
- **Bar quality ratios** (BRR / CLV / UWR / LWR) — per-candle ratios across the graded window, oldest→newest (a 7-bar leg yields 7 values — index 0 is the leg's first bar, the last is its swing-extreme bar), plus each series' mean. Carried per segment on `legSequenceAtEntry` (`brr`/`clv`/`uwr`/`lwr` arrays in `full` detail mode, `brrAvg`/`clvAvg`/`uwrAvg`/`lwrAvg` always) — there are no flat `Trade`-level arrays for these. **Body-to-Range Ratio (BRR)** = `|close-open|/(high-low)` — high = trend/conviction bar, low = doji/spinning-top indecision. **Close Location Value (CLV)** = `(close-low)/(high-low)` — near 1 = closed near the high (bullish), near 0 = closed near the low (bearish); "where the bar finished the fight". **Upper/Lower Wick Ratio (UWR/LWR)** = `(high-max(open,close))/(high-low)` and `(min(open,close)-low)/(high-low)` — a large UWR on an up-close bar (or LWR on a down-close bar) exposes rejection at the extreme that the close alone would hide, i.e. a "big bull bar" that's actually a fakeout. Lookback `N` (when no completed leg applies) via the **Bar Quality** field (default 20). Instrumentation only — no `RegimeRules` filter/threshold gates on these yet.
- **Efficiency Ratio** — Kaufman Efficiency Ratio over the last N bars: net price displacement divided by total bar-to-bar distance traveled, bounded 0–1 (near 1 = efficient one-directional trend, near 0 = chop/cancelling moves). Lookback `N` via the **Efficiency** field (default 10). Gates via `efficiencyRatioFilter` (`none`/`min`/`max`) + `efficiencyRatioThreshold` (default `0.3`) — e.g. require ER ≥ threshold to avoid trend-following entries into chop.
- **Break Count** — over the last N bars, how many bars broke the immediately preceding bar's high vs. its low (independent counts — an outside bar counts toward both). A momentum/persistence proxy: a fading trend shows the count dropping even while other metrics still look fine. Lookback `N` via the **Breaks** field (default 20). Gates via `barBreakFilter` (`none`/`min`/`max`) + `barBreakThreshold` (default `5`), direction-aligned (high-break count for longs, low-break count for shorts).
- `ema21SlopeAtEntry` / `ema50SlopeAtEntry` *(stamped on `Trade`)* — points-per-bar rate of change of the EMA21/EMA50 over their own configurable lookbacks (same formula used internally for regime detection). Lookbacks via the **EMA21**/**EMA50** fields (defaults 10 and 20). Gate via `ema21SlopeFilter` / `ema50SlopeFilter` (`none`/`min`/`max`) + paired thresholds (default `0` — sign-only: require the EMA sloping in the trade's favor, any steepness; a nonzero threshold adds a minimum-steepness requirement, but is instrument/timeframe-scale-dependent since slope is in raw price points-per-bar) — **enabled by default** (`min` 0) on Uptrend/Downtrend regimes.
- **Consecutive Breaks** — longest run of consecutive bars that each broke the prior bar's high **without** breaking its low (mirror for low-breaks) — the Brooks "impulse micro-channel" test, e.g. a clean 4-bar breakout. Unlike Break Count (total breaks, possibly scattered), this demands an unbroken streak; outside and inside bars reset the run. In H/L entry modes the run is searched over the completed breakout leg's own bars (see the leg-window paragraph below); the **Consecutive** lookback (Session Settings, default 10) applies to `PIVOT`-mode / entry-bar windows. Gates via `consecutiveBreakFilter` (`none`/`min` "Streak Required"/`max` "Streak Capped") + `consecutiveBreakThreshold` (default `4`), direction-aligned. Off by default on all regimes and presets.
- `legSequenceAtEntry` *(stamped on `Trade`)* — **market-context leg sequence**: the last **Leg Seq N** (Session Settings, default 10) Al Brooks impulse legs *plus the pullback candles between them*, captured as a contiguous `LegSegment[]` ordered **newest→oldest** (index 0 is the segment closest to the entry bar, walking back in time). It is the **only** per-trade record of the graded leg — index 0's `leg` segment is the completed breakout leg the strength filters used, and its `startIndex`/`endIndex`/`startTime`/`endTime`/`barCount` replace the single-leg scalars that used to be stamped alongside it. Being a walkable history, it also covers the N-1 legs before it, for reading structure/trend/context. Legs come from the same H/L signal machinery (`calculateAlBrooksLegHistory`, no pivots); a `leg` segment is one impulse (start→swing-extreme), a `pullback` segment is the retrace between two legs (tagged with the direction opposite to the leg it retraces), so every candle from the oldest kept leg up to the entry bar belongs to exactly one segment — pullbacks are never dropped. Each segment carries `direction`, `barCount`, `startIndex`/`endIndex`, `startTime`/`endTime` (candle timestamps, for index-alignment-free chart mapping), `startPrice`/`endPrice`/`movePct`, the segment's price `high`/`low` (range extremes), per-segment `brrAvg`/`clvAvg`/`uwrAvg`/`lwrAvg`, `highBreakCount`/`lowBreakCount`, `bullCount` (how many of the segment's candles closed bull) and `hlSeq` (the Al Brooks H/L labels fired inside it). **Two detail modes** via **Leg Seq Detail** (Session Settings): `full` also attaches per-candle `brr`/`clv`/`uwr`/`lwr`, `bullBear`, `hl` and raw `o`/`h`/`l`/`c` arrays per segment (in-memory + JSON export); `avg` keeps only the averages/counts/sequences. **No longer instrumentation-only:** the same sequence now also feeds entry gating via the Leg Pattern step (see "Leg Pattern — describing a shape, not a threshold" below), which rebuilds it live from the candles rather than reading the stamped copy — so a restored session whose per-candle arrays were stripped for storage still gates correctly.
  - **Per-candle bull/bear (`bullBear`)** — one entry per candle, oldest→newest, `1` = bull candle (`close > open`), `0` = bear or doji (`close <= open`); e.g. `[1,1,0,1]` for a 4-bar segment. Present on **both** `leg` and `pullback` segments, so you can see the counter-trend candles inside an impulse and the with-trend candles inside a pullback (a "pullback" tagged bear can still contain bull bars). It lines up index-for-index with the `brr`/`clv`/`uwr`/`lwr` arrays and with bars `startIndex…endIndex`. Its sum is `bullCount`, which — unlike the arrays — **is** persisted to Firestore, so bull/bear composition survives a session restore even when the per-candle detail doesn't.
  - **Per-candle Al Brooks H/L (`hl` / `hlSeq`)** — which candle each H1/H2/H3… / L1/L2/L3… pullback signal fired on, from the same H/L state machine that draws the chart's H/L markers (no pivots). `hl` is one entry per candle, oldest→newest, index-aligned with `bullBear`/`brr`/etc: the label on the bar it fired, `null` everywhere else — e.g. `[null,"H1",null,"H2",null,null,"H3",null]`. `hlSeq` is the same thing collapsed to a `'-'`-joined string (`"H1-H2-H3"`, `""` when none), and **is** persisted to Firestore, so the pullback count survives a session restore even when the array doesn't. **At most one label per candle** — H and L are mutually exclusive per bar (on an outside bar that breaks both sides, the close direction decides). Notes on reading it: (1) a segment can legitimately mix H and L labels (`"H7-L1-H8-L2"` on a pullback) — the H and L counters are independent state machines, only the per-bar slot is exclusive; (2) a count can restart mid-segment (`"L1-L2-L1"`) — that means price broke the swing, so Brooks counting reset, not that a signal was lost; (3) the labels are recorded unfiltered, so the ATR pullback-depth filter (which only hides markers on the chart) never leaves a hole like `H1 → H3` in the sequence; (4) a `leg` segment normally opens on its own side's label, since legs only ever start at an H/L bar. The per-candle arrays are **not persisted to Firestore** (stripped on save — averages/structure retained) to keep session docs small; the full arrays are recoverable via **Export JSON (full detail)** on the Performance dashboard. Rendered as a compact leg/pullback chip strip in the chart's trade-record popup; **clicking a chip highlights that segment's candles on the chart** (a translucent band, dashed for pullbacks, panned into view) and **expands a detail panel** with the segment's move/high/low/range/breaks/bull-bear bar counts/Brooks H/L sequence/averages and a per-candle table (Dir ▲/▼ + H/L label + BRR/CLV/UWR/LWR) aligned to the highlighted bars. ("Brooks H/L" is the pullback-count sequence; the separate "H/L breaks" stat is the high/low break counts.) Instrumentation only in Phase 1 (no `RegimeRules` filter gates yet — see Phase 2).
  - **Per-candle OHLC (`o` / `h` / `l` / `c`)** — the raw price of every candle in the segment, as four parallel arrays oldest→newest, index-aligned with `bullBear`/`hl`/`brr`/etc. and with bars `startIndex…endIndex`. This is what makes a segment self-describing: instead of only knowing that bar 3 was a bull bar with BRR 0.82 and an H2 label, you have the prices it actually traded at, so an exported trade is a complete record of the price action leading into the entry — replayable without the original candle data. Careful with the names: `h`/`l` are the **per-candle** high/low series, while the segment's own `high`/`low` fields are the **extremes across the whole segment** (`high` = max of `h`, `low` = min of `l`; likewise `startPrice` = `o[0]` and `endPrice` = the last `c`). Like the other per-candle arrays these are `full`-detail only and **not persisted to Firestore** (stripped on save) — but nothing is really lost on a restore, because the four aggregates that summarise them are always-present fields that do persist; only the bar-by-bar resolution goes, recoverable via **Export JSON (full detail)**. Shown as **O/H/L/C** columns in the segment detail panel's per-candle table (which scrolls sideways now that it carries 11 columns), between the H/L label and the BRR/CLV/UWR/LWR ratios.

  **Completed-breakout-leg windows for pullback entries:** the leg-strength filters — Efficiency Ratio, Bar Overlap, Break Count, Consecutive Breaks, Bar Range (incl. dominance), and EMA21 Gap-Bar — plus the (currently unfiltered) Bar Quality instrumentation (BRR/CLV/UWR/LWR) grade the breakout leg that led into the pullback the entry sits in, over **the leg's own bars** (no fixed lookback). A leg **starts at the last H/L signal bar fired before its breakout** — breaking `hSwingHigh`/`lSwingLow` (the H/L-count reset) confirms it; if the pullback makes a deeper extreme before breaking out, the candidate is discarded and the next H/L signal becomes the new start — and **ends at the swing extreme frozen when the next pullback begins**. Every signal of the same pullback grades the same completed leg; the reference moves only when a newer leg completes. Legs longer than **Leg Max Bars** (Session Settings, default 15) are trimmed to their most recent that-many bars; pair-wise metrics (overlap, breaks, ER, consecutive runs) use one fewer comparison so the window never reaches before the leg start. Auto entries with a leg shorter than **Leg Min Bars** (default 5) — or with no completed leg yet — are **blocked** whenever at least one leg-strength filter is active (`legTooShort` on the metrics snapshot; the Live Filter Preview shows those filters failing). Manual trades are never blocked: they grade the completed leg **matching the trade's direction** (BUY → bull leg, SELL → bear leg, via `calculateAlBrooksLegs`), record over the available bars even when under the minimum, and fall back to entry-bar windows when no leg exists. EMA21/EMA50 Slopes keep their configured Instrumentation Lookbacks (window ending at the leg extreme in H/L modes); EMA21 Bias (always-in direction), ATR Depth, and the pivot-sequence filters always measure at the entry bar, since they describe current context rather than leg strength. `PIVOT`-mode entries keep all windows at the entry bar with the configured lookbacks.
- `ema20GapBarRatioAtEntry` / `ema20CloseAboveRatioAtEntry` / `ema20InteractionWindowAtEntry` — Brooks-style EMA21 interaction over the last N bars ending at entry: the fraction of bars whose full range never touches the EMA21 ("gap bars" — a strong-trend signal) and the fraction of closes above the EMA21 ("always-in" direction bias; below = 1 minus this), plus the actual window size used. Lookback `N` via the **EMA21 Int** field (default 20; switched from EMA20 to EMA21 on 2026-12-16 — trades recorded earlier carry EMA20 values under the same field names). Two independent gates: `ema20GapBarFilter` (`none`/`min`/`max`) + `ema20GapBarThreshold` (default `0.5`, not direction-aligned), and `ema20BiasFilter` (`none`/`min`/`max`) + `ema20BiasThreshold` (default `0.5`, direction-aligned).
- `openBarTimestampAtEntry` / `dayOpenAtEntry` / `prevDayCloseAtEntry` / `gapPointsAtEntry` / `gapPercentAtEntry` / `barsSinceOpenAtEntry` *(all stamped on `Trade`)* — **session-open context**: which bar opened the entry's trading day, how far that day gapped from the previous day's close, and how deep into the session the entry sat. The open bar is the first candle sharing the entry bar's IST calendar day (the 09:15–15:30 IST session never crosses IST midnight, so the calendar day is an exact session key); `gapPointsAtEntry` = `dayOpen − prevDayClose`, **signed** — positive is a gap up, negative a gap down — with `gapPercentAtEntry` the same figure as a percentage of the previous close, so gaps stay comparable across instruments and price levels. `barsSinceOpenAtEntry` is `0` on the open bar itself and counts up through the session, separating opening-range entries from mid-day ones. Weekends and holidays need no special handling: "previous day's close" is simply the last bar before the day boundary, whatever the calendar gap. **No configurable lookback** — every value is fixed by the data's own day boundary, so there is nothing in Session Settings for this. Gap fields are **absent, not `0`**, when the loaded candle array has no previous trading day (i.e. on its very first day), keeping "no data" distinguishable from "flat open"; the open-bar and bars-since-open fields are still present there. Gaps are timeframe-invariant (5m, 15m and 60m report the same gap for a given day) while `barsSinceOpen` scales with the bar size. Unlike the metrics above, these are **not** part of the per-bar `EntryMetricsSnapshot` — they are deterministic from the candle array and entry index alone, so there is nothing for the auto engine to override. Instrumentation only — no `RegimeRules` filter/threshold gate.

Range/Reversal regimes leave all 4 default-on filters at `none` (chop-tolerant by design). When a trade comes from the auto-engine, the stamped instrumentation values are the exact ones used for the entry decision (computed once in `evaluateAutoSignals`), not a fresh recompute — avoids double-running the EMA-slope/EMA-interaction calculations, which rerun EMA over the full visible candle history.

### Visual Filter Configuration

Every filter in the Auto-Backtest panel (Quality Setup Filters plus MA Filter, Pivot Seq, HT Structure, ATR Depth, Efficiency Ratio, and Pivot Sequence History) is configured visually rather than via a raw dropdown + number pair — aimed at reading a threshold as a chart shape instead of an abstract number:

- **Segmented mode buttons** replace the `<select>` (e.g. "Clean/Trend" / "Choppy" instead of "≤ X" / "≥ X").
- **Slider + live-redrawing diagram** replaces the raw number input — a small illustration (shaded candle overlap, an EMA-slope angle, a straight-vs-zigzag efficiency path, a candle-vs-EMA position, a swing-pattern staircase, etc.) redraws as the slider moves, so the threshold is never just a number.
- **"Currently requires: ≥ X" / "≤ X"** appears the instant a mode button is clicked, even before touching the slider — clarifies that a filter's two directional modes (e.g. Trending/Choppy) share one threshold value and only flip which side of it counts as a pass.
- **"Your data: X"** — a live value computed from the currently loaded candles' actual metric, shown next to the label and as a tick mark on the slider, so a threshold can be set relative to what the market is actually doing right now instead of guessing.
- **Live Preview Strip** — a real-candlestick mini-chart pinned above the workflow steps (rebuilt for whichever regime tab is active, stays visible across all 5 steps while you configure), showing the last 30 loaded bars with a pass/fail dot under each bar for the combined set of currently-active filters, plus an "N/30 pass" count. Hovering or focusing any filter's control isolates that filter's own pass/fail on the strip, so cause-and-effect between a slider and the actual candles is visible directly.
- Categorical filters with no numeric threshold — MA Filter, Pivot Seq, HT Structure — get the same segmented-button treatment plus an illustrative diagram (candle position relative to an EMA line, a 2-point swing zigzag, a trend-direction icon), just without a slider.
- Pivot Sequence History patterns are picked from a 4×4 grid where each button shows a mini staircase icon (rising for a run of "Higher" swings, falling for a run of "Lower" swings) instead of only the raw four-letter code.

### Leg Pattern — describing a shape, not a threshold

Every filter above asks a question about an *average*: "was body-to-range at least 0.4?", "did the last four pivots make higher highs?". None of them can ask about a **sequence**. You cannot say:

> *the last three impulse legs all bull, each 3–10 candles, each moving 0.2–0.8%, each followed by a retrace that gives back at most half of it.*

That ordered shape is what the **Leg Pattern** step (its own accordion section, per regime) configures. It runs over the same leg sequence already recorded on every trade (`legSequenceAtEntry`), and it is **off by default** — an unconfigured pattern changes nothing about how the regime trades.

**Positions, not searches.** A pattern is an ordered list: `leg[0]` is the most recent impulse leg, `leg[1]` the one before it, `leg[2]` the one before that. The index *is* the position, so there is nothing to search for — "this is the most recent leg" is simply what `leg[0]` means. Each position states its own direction, so an uptrend shape reads literally as *leg[0] bull, leg[1] bear, leg[2] bull* if that is what you want.

**Pullbacks are not numbered.** The index counts impulse legs only. That is deliberate: numbering raw segments would be unstable, because legs are sometimes adjacent with no retrace between them — measured on real 5-minute data, segment 2 is a leg only 75% of the time and segment 3 only 25%, so a rule written against a segment position would silently drift. Numbering legs keeps every position meaningful; each of `leg[0]`–`leg[3]` runs roughly 46% bull / 54% bear, so "is `leg[0]` bull?" genuinely splits the data.

**Nothing is lost, because each leg carries its own retrace.** Every position has an **"…and then the retrace that followed it"** block describing the pullback immediately after *that* leg. `leg[0]`'s retrace is the one running into the current bar. Because the retrace is attached to a specific leg:

- **"Gave back"** always means a fraction of the leg you just described. Half of *this* leg — never "half of whichever leg happened to be nearby".
- Two positions can never argue about the same retrace, because each owns only the one that followed it.
- A position you leave on "Either" with no conditions is a wildcard: it still has to EXIST, but nothing is asked of it. That is how you say "leg[0] and leg[2] matter, leg[1] can be anything".
- If the window holds fewer legs than your pattern names, the bar is rejected — "there are only two legs and you described three" is not a match.

**Must a retrace exist?** — three answers, and the third is the interesting one:

| Setting | Meaning |
|---|---|
| **Required** | A retrace must have followed this leg. |
| **Optional** | It may be absent — but if it is there, it must still satisfy the conditions. |
| **None** | The leg ran straight on. Matches when it is the newest segment (no retrace *yet*), or when the next segment is another leg. |

**Things worth knowing before you tune it:**

- **The newest segment is still forming.** It runs up to and including the current bar, so its candle count, averages and depth keep growing as the bar advances — a tight ceiling on it can flip from pass to fail mid-bar. Tick *"Require the retrace to be complete"* to exclude it.
- **"Analyse my data"** puts the real distribution (p10–p90) under each field and opens a newly-enabled bound at the middle half of it, so a condition starts near-neutral and gets *tightened*. **Expect the numbers to be humbling** — real impulse legs are far shorter and messier than the ones people picture, and a condition written for a long, clean leg will match almost nothing.
- **"At the current bar"** tells you which part rejected the bar. A pattern matching nothing is the normal starting point, not a malfunction. It also flags conditions it could not *evaluate* (amber) — those **fail** rather than passing, so a high count there means the data is incomplete rather than the spec being too tight.
- **Direction basis.** Legs can be read by where they actually ended up, or by the structural label the leg detector gave them. These disagree more often than expected — a leg can be labelled bull and still close below its open. Note the retrace of a bull leg is labelled *bear*, so leave a nested pullback's direction on "Any" unless you specifically want that inverted convention.
- The **plain-English sentence** under each section is the spec read back to you. If it doesn't say what you meant, the pattern doesn't either.

The **Retrace at the current bar** gate is a separate, whole-structure question: how far back into the recent range price has come, regardless of any single pullback's depth. Its ceiling is capped at 50% — beyond that it stops being a filter.

### Custom Entry Hook — writing the entry logic in code

The Leg Pattern above describes a shape *declaratively*. The **Custom Entry Hook** (last card in the **Entry** step, per regime) goes one step further: it hands a bar to a **TypeScript function you write** and lets that function decide. It exists for the strategy that no combination of thresholds and shapes can state — "if the last three legs did X *and* the session opened above Y *and* my own indicator says Z, go short with double size and a stop under the pullback low".

**Where you write it.** Add a file to `frontend/src/strategies/`, export a function, and register it under an id in `strategies/index.ts`. `strategies/example.ts` is a worked reference with two hooks already registered. Vite hot-reloads on save. The full context type is documented in `utils/entryHook/types.ts`.

```ts
export const myEntry: EntryHook = ctx => {
  if (ctx.trigger.count < 3) return false;              // H3+/L3+ only
  if ((ctx.metrics.efficiencyRatio ?? 0) < 0.4) return false;
  return { side: 'short', quantity: 50, slPoints: 30, targetRR: 2.5 };
};
```

**Hooks that ship registered** (pick one in the Entry step → Custom Entry Hook dropdown):

| Hook | What it takes |
|---|---|
| **Strong-Trend H1** | Long only. First decides whether **today is a strong bull trend day**, the way an Al Brooks trader reads the chart, then buys **H1/H2 near EMA21** on such days only. The day verdict is a **weighted score plus hard vetoes**. *Yesterday:* range vs average daily range (contraction scores, too tight or too wide costs), close in the top quarter, a late breakout that **closes** above the earlier day high in **two pushes** with clean bull bars, no buy climax (2+ oversized bull bars) into the close, pivot structure resolved up (a higher swing low above the day's midpoint), EMA21 rising at the close. *Broader structure* (daily bars built from the 5m data): daily higher lows, breaking out of a multi-day range, not opening just under a multi-day high. *Today:* gap size vs ADR, first bar a bull trend bar whose low holds, a trending (not choppy) first hour, no big bear bar, a run of gap bars above EMA21. **Vetoes kill the day** (no more entries this session): no close above the previous day's high within the first N bars, a close back below it after the break, a big bear bar or two bear closes below EMA21, a close below the opening swing low. An **H1 far from the EMA** is allowed once price has gone 20+ bars without touching it on a very high-scoring day. The old H1-streak / clean-bar / EMA-slope reads are now score points, room to resistance (below) is still a veto, and entries are capped per day. |
| **Higher-High Shallow Pullback** | Long only. H2+, higher high, a bear pullback holding entirely above the previous leg's high and retracing at most 50%. |
| **S/R Guard (trendline + swing resistance)** | Both sides, a **Gate-mode** veto only: your regime's entry, filters, SL, target and size decide the trade, and this can only refuse it. Blocks a long under an intact **falling trendline** (first-to-last touch ≥ 80 bars) or near a **real swing top** from the last 150 bars. Shorts mirror this with rising support and swing bottoms. Never takes the first break; see *S/R Guard* below. |
| **Chop Guard (ER + EMA21 position)** | Both sides, a **Gate-mode** veto only. It skips entries in a choppy market and blocks when **either** of these holds: (1) the **efficiency ratio** over the Session Settings ER lookback is below **Chop Min ER** (default **0.2**), meaning price travels far but gets nowhere; (2) the close is not at least **Chop Min EMA ATR** (default **0.4**) ATRs beyond **EMA21** on the trade's side (above for a long, below for a short), meaning price is hugging its mean. Missing ER, EMA or ATR never blocks. **Why these two:** on the bundled 15m indices (7 × 3 years), the pivot-structure state (up/down/range, sub-type, HH/HL, pivot efficiency) barely changed the R per trade, while these two split it clearly. **Measured** with a pivot-entry config, Gate on vs off: avg R 0.140 → 0.166, profit factor 1.24 → 1.28, trades 4603 → 3720, total R 646 → 618 (before costs). It improved 5 of 7 indices (BANK 0.06 → 0.22R, INFRA 0.22 → 0.29R), left IT flat and made METAL worse (0.19 → 0.14R). Code: `strategies/chopGuard.ts`. `__hook.table()` shows `chopEr` / `chopEmaAtr` / `chopReason`. Tests: `npm run backtest:chopguard`. The old id `climax-rejection` now resolves to this hook, so saved configs keep working. |
| **Double Top / Bottom Guard (neckline)** (`double-top-guard`) | Both sides, a **Gate-mode** veto only. After a strong reversal off a **double bottom**, longs are blocked until a bar **closes above its neckline** (the high between the two bottoms); after a **double top**, shorts are blocked until a bar closes below its neckline. The breakout bar itself may enter, and the other side is never blocked. The pattern is the same one the Climax Profit / Climax Reversal exits use, with the same Session Settings: **Double Top Gap / Max Gap / Tol / Reversal**. A strong reversal is a bar after the second bottom (top) that closes away from it and has retraced at least *Double Top Reversal* of the way to the neckline, with no earlier bar going beyond the second bottom (top). Only the newest reversed pattern is judged. Tops and bottoms come from `ctx.swings(1)`, so they must sit inside Entry Hook Candles. An entry hook cannot see trades, so the block applies after any such reversal, whether or not a trade exited on it. The trade popup's hook log shows e.g. `double bottom 22310.00/22318.50 neck 22450.50 broken`. Code: `strategies/doubleTopGuard.ts`. |
| **Retrace Guard (50% off major low/high)** (`retrace-guard`) | Both sides, a **Gate-mode** veto only. It **arms** once price has bounced off the newest **major swing low**, closed at or above **Retrace Frac** (0.5) of the leg down into it, and printed **Retrace Bars** (3) decent bull bars **in a row** since the low. While armed, a **short** is blocked only if the trigger bar's close is still **inside the bounce zone**, from Retrace Frac up to **Retrace Max** (1.25) of the leg. A trigger that closes back under 50% (the bounce failed) or beyond 125% (the low is stale) is allowed. A close below the low disarms the guard. **Longs** mirror this off a major swing high with bear bars. A *major* swing low is the newest pivot swing low whose leg is ≥ **Major Leg %** (1.6) of the leg-start price. The leg start is the top of the run of lower highs into the low, stopping at any lower low in between, so a small HL during the bounce never replaces the major low. A *decent* bar closes in the bounce direction with body ≥ **Retrace Body ×** (1.0) × the mean body of the previous **Bar Range Lookback** bars. Swings come from `ctx.swings(1)`. Defaults were tuned on the swipe-4 config over 7 NSE 15m indices: blocking every armed trigger until the low broke removed the strategy's best trades (PF 1.84 vs 1.27 kept). The zone version beat no hook in both 3-year periods: ₹8.47M at PF 1.332 vs ₹8.12M at PF 1.310 (last 3 years), and ₹11.92M at PF 1.525 vs ₹11.91M at PF 1.519 (the 3 years before). Example: NIFTY 2020-12-15 12:30 short (low 13403.25, a 1.29% leg) is blocked only with Major Leg % ≤ 1.29. Code: `strategies/retraceGuard.ts`, test `npm run backtest:retraceguard`. |
| **Deep Pullback Continuation** | H2+/L2+ with the structure, clean breakout leg, stop beyond the pullback extreme. |
| **Take Every Signal** | Every H/L signal at any count, with the engine's own sizing and stops — the baseline to measure the others against. |

**S/R Guard.** Set it up in Entry → Custom Entry Hook → *S/R Guard*, mode **Gate**, on each regime it should guard. The code is `strategies/srGuard.ts`.
- **Counter trendline:** a falling resistance line (rising support for shorts) from the pivot trendlines (Session Settings → Trendlines), whose first and last pivot touch are at least **80 bars** apart. While it is intact, that side is blocked however far away it is. Broken lines are remembered for 100 bars so their break can be tracked. A flatter "fan" line drawn through the breakout's own pullback high is ignored.
- **Horizontal resistance (real swing tops, not every pivot):** a bar whose high is the highest of the **10 bars on each side** (bar count), after which price fell at least **0.5%** before closing back above it (move %). Tops within 0.05% merge into one level. An intact level only blocks when price is within **0.3%** of it; an entry with room below it is fine.
- **Second entry, never the first break:** the first close through a line or level is not traded. The side reopens on either:
  - a **retest** (a wick back to it, closing on the breakout side), or
  - a **held pullback** (a swing low that prints after the break and stays above it), or
  - a **re-break** after price fell back inside.
- **Why trend entries survive:** a pullback entry at the bottom of the pullback that made a top a level is at least 0.5% below it, so it is never "near" it. After a break, the first pullback that holds above the level reopens it. In a rising-staircase test every pivot-low entry passed.
- **The verdict is in the trade reason**, e.g. `SR ok: tl=held lvl=intact res=21950.0 room=0.82%`. `__hook.table()`, `__hook.stats('srRoomPct')` and the `srReason` column show the blocked bars too.
- **Tuning:** all thresholds are named constants at the top of `srGuard.ts`. They are **starting values**; tune 0.5% / 0.3% to your instrument and timeframe from `__hook.stats('srRoomPct')`. Tests: `npm run backtest:srguard`.

**Room to resistance (Strong-Trend H1).** The trade is refused when the next resistance overhead is too close to allow the target. Three things make it behave the way a discretionary trader would:

- **Resistance is prior-day swing highs only.** Levels come from the system's own pivots (a *bearish* pivot is a swing high, a *bullish* one a swing low), restricted to **previous trading days**. Today's swing highs are ignored on purpose — they were made by the very move being traded, and a strong trend exceeds them within bars, so counting them would refuse every continuation entry.
- **The test is 1:2 against the engine's real stop.** Entry, the stop the regime would actually place, and the nearest resistance must leave at least a 1:2 reward:risk (more when the regime's own `targetRR` is higher — a 3R target that can't reach 3R is a target you won't make). Nothing overhead at all is *unlimited* room and passes.
- **Broken resistance stops counting — this is what keeps pullback entries alive.** A level counts only while **today's session high has not yet reached it**. Once the session trades up through a prior-day high, that level is support, and the pullback back into it is exactly the entry to take. A naive "is there a swing high above my entry" test rejects those bars, because after the pullback the broken level sits overhead again; measuring against the session high instead drops every already-taken-out level automatically, so the trade is judged against the next *untouched* level above — the one that can actually stop it.

**Strong-trend-day windows (Session Settings → Strong-Trend H1 card, `TD …` inputs).** ADR Days (10), Multi-Day (5), Late Bars (18 — yesterday's last 90 min), PDH Bars (6 — bars allowed to break the previous day's high), 1st Hour (12), Gap Bars (20), Max/Day (3). Ratio thresholds and score weights are named constants at the top of `strategies/strongTrendH1.ts` and are **starting values**; tune them from `__hook.stats('tdScore')`, `__hook.stats('rangeAdr')` and the rest. Every trade's reason starts with the score and the components that produced it, e.g. `TD score=8/6 [contraction+2 lateBreakout+1 goodGap+1 …] pdh=… brk@0 nearEMA …`, and `killed` in the probe row says which veto ended a day.

The trade's reason string carries the verdict (`res=20074.30 rr=9.0/2 sup=none`), and `__hook.stats('headroomRR')` gives the distribution of reward:risk actually available on your instrument. `sup` — the nearest prior-day swing low the session hasn't broken — is measured and recorded but deliberately gates nothing.

Every threshold in these is a named constant at the top of its file with the reasoning written beside it, and every one records its intermediate values through `probe()` **before** it decides — so `__hook.stats('cleanBars')` or `__hook.stats('ema50SlopeAtr')` gives you the real distribution on your own instrument to re-tune against. Window sizes (slope lookbacks, leg-sequence length) come from Session Settings, never from the strategy file.

**When it fires follows the regime's Entry Signal (Trade Settings → Entry mode)** — the same switch the built-in chain enters on, in both Gate and Replace mode:

| Entry mode | The hook fires on | `ctx.trigger` |
|---|---|---|
| **Pivot** | every bar a pivot is confirmed on — whether or not it carries an H/L signal | `{ source: 'pivot', label: 'Pivot', count: 0, side, pivot }` (side from the pivot type) |
| **H/L Signal** | every H/L signal bar, at any count | `{ source: 'signal', label: 'H3', count: 3, side }` |
| **Confluence** | H/L signal bars with a same-side pivot within the Confluence lookback | as H/L Signal, plus the qualifying `pivot` |

With slMethod **Pivot** and no stop from the hook, a pivot/confluence trigger's own pivot anchors the stop — exactly as the built-in chain does.

**In the H/L modes it fires at any count.** This is the headline difference from everything else in the panel. The built-in chain can only ever enter on **H1/H2/L1/L2** — the H1/H2 checkboxes are the whole vocabulary. The signal detector labels H3, H4, L5 and beyond all the same; a hook sees them all. **While a hook is on, those checkboxes stop gating** and your own code does the trigger filtering (`ctx.trigger.count`).

**Two modes**, chosen per regime:

| Mode | Behaviour |
|---|---|
| **Off** | Not consulted. This is the default, and selecting a hook without leaving Off changes nothing. |
| **Gate** | The whole built-in filter chain runs first, SL and TP are computed, and *then* your hook gets the final say — so it can see the engine's own stop and target before deciding whether to veto or override them. |
| **Replace** | Every filter is skipped. Each trigger bar (per Entry mode, above) goes straight to your code, behind only the regime's **enabled** switch and its **market-structure** gates. The summary bar says *"Confirmation filters bypassed by hook"* so the chips can't mislead you. |

**What your function receives.** Everything the engine already computed at that bar, so nothing has to be recalculated or maintained:

- `ctx.candles` — **the last 1200 candles** ending at the trigger bar, oldest-first. The count is **Session Settings → Hook Windows → Entry Hook Candles** (50–5000). This is why a hook never keeps its own history.
- `ctx.trigger` — `{ source: 'signal', label: 'H3', side: 'long', count: 3, barIndex }`, or for Pivot entry mode `{ source: 'pivot', label: 'Pivot', count: 0, pivot, ... }`. Check `source` before filtering on `count`.
- `ctx.metrics` — the same instrumentation snapshot the built-in filters gate on and the trade record is stamped from: efficiency ratio, bar overlap, break counts, BRR averages, EMA slopes, pivot sequences.
- `ctx.pivots`, `ctx.ema21`, `ctx.ema60`, `ctx.atr`, `ctx.ltMarket`, `ctx.htMarket`, `ctx.pivotSeq`, `ctx.regime`.
- `ctx.legWindow` — bar bounds of the completed breakout leg on the trigger's side.
- `ctx.signals` — the recent H/L label history, aligned with `ctx.candles`, for questions like *"was there an L2 in the last 20 bars?"*.
- `ctx.legs()` and `ctx.legFeatures()` — the leg sequence and its derived features, built **only if you ask** so an unused one costs nothing.
- `ctx.state` — a scratch object that **persists across bars for the whole run** and starts empty on the next one. This is where cooldowns, counters and accumulators live.
- `ctx.log(msg)` — a note appended to the trade's reason string.

Nothing reachable from `ctx` describes a bar after the trigger, so a hook cannot accidentally look ahead.

**What it can return.** `false` (skip), `true` (take it exactly as the engine would), or an object overriding any of: `side`, `quantity`, `sl` / `slPoints`, `target` / `targetRR`, `entryPrice`, `reason`.

**It fails closed, on purpose.** Unlike the threshold filters — which pass a bar through when their metric could not be measured — a hook that misbehaves takes *no* trade rather than a wrong one:

- A long stop above entry (or a short stop below), a quantity that floors below 1, or a fill price the trigger bar never traded through → **no trade**, and the reason is recorded.
- A hook that **throws** → no trade on that bar, but the run continues; the first error message and a count are reported.
- A **hook id that isn't registered** (renamed or deleted) → the regime takes no trades, rather than quietly reverting to the built-in chain and running a strategy the config no longer describes.
- A regime's **direction** setting still wins: a `LONG_ONLY` regime will not take a hook's short.

**If the hook seems never to fire, check HT/LT Structure first.** Both structure gates live in the **Market** step and run *before* the hook — a signal outside that structure never reaches your code at all, and nothing in the trade log shows why. They matter because `bull_trend` / `bear_trend` are **shipped defaults** on the Uptrend/Downtrend regimes: measured over real 5-minute NSE data, the default HT Structure alone silences about **65% of signal bars** (691 of 1960 reach the hook). Set both to **Any** if the hook should judge every signal itself. The card warns when either is filtered.

Two smaller things in the same vein: a regime that is **disabled** never runs its hook, and the regime's **direction** still wins — a `LONG_ONLY` regime discards a hook's short. Entry mode decides the trigger bars in both modes (see the table above).

The **Live Preview Strip** shows a hook column, but only on the regime's trigger bars (pivots in Pivot mode, H/L signals otherwise). Note that each previewed bar is evaluated with fresh `ctx.state`, so a hook built around a cooldown will preview differently from how it behaves inside a real run.

**Debugging a hook — the "Run on main thread" switch.** **Run Full Backtest** normally runs the simulation in a **Web Worker**, so a breakpoint inside your hook executes on the worker thread and never pauses the main-thread devtools. That is the "my breakpoint never hits" symptom, and it is why there is a switch.

Turn on **Run on main thread**, in the Custom Entry Hook card and again in the panel footer beside the Run button. The run then executes inline, breakpoints behave normally, and the button relabels to **Run Full Backtest (main thread)** so the active path is never ambiguous. The UI freezes while it runs — expected, and why this is not the default. The setting is remembered in this browser and **never travels with a saved strategy** (it is not part of the auto-backtest config). `?debugHook` in the URL still forces it on, and greys the switch out while present.

**A trap worth knowing.** A breakpoint set through the DevTools **Sources** panel can attach to the *worker's* copy of your strategy file — Vite serves it to both threads as separate module instances. With main-thread mode on, the worker never runs, so a breakpoint bound there silently stops firing. Use `pauseWhen(...)` or a literal `debugger` in the source instead: those live in whichever copy actually executes, so they are immune to this.

**Every hooked run now tells you what happened**, e.g. `Entry hook: main thread · called 1960× · 2 rejected — …`. The call count is the thing to read first:

| It says | It means |
|---|---|
| `called 0×` | Your hook was never reached. A configuration problem, not a debugger problem — check HT/LT Structure in the Market step, the regime's enabled toggle, and (in Gate mode) that Entry Signal isn't Pivot. |
| `called N×` with no trades | Your hook ran and declined every bar. The logic is the thing to look at. |
| `worker` when you expected `main thread` | The switch is off, so no breakpoint will pause. |

`console.log` works on either thread.

**Exploring the data to frame your logic.** `src/strategies/debug.ts` ships two helpers for exactly this:

```ts
import { probe, pauseWhen } from './debug';

export const myHook: EntryHook = ctx => {
  probe(ctx, { myScore: whatever });                       // record one row per trigger bar
  pauseWhen(ctx.trigger.count === 3 && ctx.atr > 5, ctx);  // conditional breakpoint
  return false;                                            // take no trades while exploring
};
```

Run the backtest, then work in the console against `__hook`:

| Call | What you get |
|---|---|
| `__hook.table()` | every trigger bar as a sortable table — label, count, side, structure, close, ATR, EMA gap, leg bars, BRR, efficiency ratio, overlap, EMA slope, plus your own columns |
| `__hook.stats('brrAvg')` | `{n, min, p25, median, p75, max}` — pick a threshold from the real distribution instead of guessing |
| `__hook.where(r => r.count >= 3).length` | how many bars a candidate condition would keep |
| `__hook.ctx` | the last full context object, live — drill into `legs()`, `signals`, `metrics` |
| `copy(__hook.csv())` | the whole run on the clipboard, tab-separated for a spreadsheet |

Rows reset automatically at the start of each run (they key off the run's `ctx.state` identity), so you can iterate without stale data piling up. A bare `debugger` stops on the very first trigger bar out of thousands — `pauseWhen` is what makes stepping usable. And if a hook throws or returns something invalid, the run no longer swallows it silently — the count and first message surface as a notification and a `console.warn`.

Run `npm run backtest:entryhook` for the acceptance suite covering the window contract, causality, the overrides and the fail-closed paths.

### Custom Exit Hook — writing the trade management in code

The exit-side mirror of the Custom Entry Hook, and the last card in the **Exit** step (per regime). Where the entry hook is asked *"should this signal bar become a trade?"*, the exit hook is asked, once per bar a trade is open, *"hold it, move its stop, or close it?"*. It exists for the management rule no combination of switches can state — "give it 8 bars, then demand a new high every 3, and go to breakeven once it pays 1R".

**Where you write it.** Add a file to `frontend/src/strategies/exits/`, export a function, and register it under an id in `strategies/exits/index.ts`. `exits/example.ts` is a worked reference with three hooks registered; `exits/legDecay.ts` is the ported built-in. Vite hot-reloads on save. The full context type is documented in `utils/exitHook/types.ts`.

**Modes** (per regime, default Off):

| Mode | What runs |
|------|-----------|
| **Gate** | Reversal and Opposite Signal evaluate first. Their verdict reaches the hook as `ctx.pendingExit`, and the hook has the final say — return nothing to let it stand, `{ exit: false }` to **veto** it, or an exit of your own. |
| **Replace** | Reversal and Opposite Signal are skipped entirely. Your code alone decides when the trade closes. |

Either way the SL/TP touch check and the Pivot Trailing Stop keep running — those are price levels, not opinions. Turn the trail off yourself if a hook should own the stop.

**What the hook returns.** ⚠ An object return **exits the trade** unless it says `exit: false` — the same convention as the entry hook's `take`. `return { sl: x }` closes the position; `return { exit: false, sl: x }` moves the stop and holds. `return false` always holds.

| Field | Effect |
|-------|--------|
| `exit` | Defaults to `true` on an object return. `false` holds (and vetoes a pending built-in exit in Gate mode). |
| `price` | Fill price for the exit; defaults to the bar's close. Must lie inside the bar's high/low — a price the bar never traded is refused, not clamped. |
| `reason` | Replaces the auto-generated detail text. `ctx.log(...)` output is appended. |
| `sl` / `target` | Move the stop or target, applied whether or not the trade exits. Must stay on the correct side of the close. **Not ratcheted** — a hook may widen a stop, so a trailing hook must refuse to loosen its own. |

**Timing.** The hook runs *after* that bar's SL/TP touch check, so a bar that already stopped out never reaches it, and a stop the hook moves first bites on the **next** bar. That is causally correct — the hook decides on the bar's close.

**What it can read.** `ctx.position` (side, absolute quantity, entry price, `barsInTrade`, current stop/target, `openPoints`, `riskPoints`, `mfePoints`/`maePoints`), the market read the engine computed for the bar (`ltMarket`, `htMarket`, `pivotSeq`, EMAs, ATR, pivots), `ctx.metrics` graded over the newest completed leg on the trade's own side, `ctx.legs()` / `ctx.legFeatures()`, the raw H/L labels in `ctx.signals`, and a `ctx.state` scratch object that persists for the whole run. Everything expensive is built on first access — a hook that reads only `ctx.position` costs almost nothing per bar, which matters because this runs on *every* bar of *every* open trade.

**Hooks that ship registered** (pick one in the Exit step → Custom Exit Hook dropdown):

| Id | What it does |
|----|--------------|
| `leg-decay` | The former built-in Leg Decay Exit: re-grades the newest completed with-trend leg formed after entry (ER, consecutive breaks, break count, EMA21 slope, EMA21 gap-bar) and closes once enough checks fail. |
| `breakeven-trail` | Stop to entry at +1R, then trails 2 ATR behind the best price seen (ratchet only). Cuts any trade still under +0.3R after 20 bars. |
| `time-stop` | Closes anything still open after 30 bars, win or lose. Pairs with Gate mode. |
| `hold-winners` | Gate mode only. Never exits on its own — vetoes a pending Reversal or Opposite-Signal exit while the trade is still up 1.5R or better. |
| `climax-profit` | **4x candle profit booking**, longs and shorts alike. When a bar's range (high − low) is ≥ **Climax Multiple** × the mean range of the prior **Climax Lookback** bars (Session Settings → Climax Exits, default **4x / 20**), any trade that is in profit at that bar's close is closed there. Bar colour is ignored (a 4x bar for or against the trade both count); a losing trade is left to its stop; the entry bar is never judged. **Also: double top / double bottom.** A strong reversal off a double top closes an in-profit **long**; off a double bottom, an in-profit **short**. Tops and bottoms are the engine's pivot swings (`ctx.swings(1)`), re-anchored to the true high/low; no ATR is used. The **second** top/bottom is any swing point since entry that no later bar has gone beyond, newest first. The **first** is the nearest earlier swing point between **Double Top Gap** (default **25**) and **Double Top Max Gap** (default **200**) bars before it, with no bar in between going beyond either top. The two must be within **Double Top Tol** × the pattern height of each other (default **0.2**; height = higher top → neckline), so a second top that falls a little short of the first, or a second bottom that undercuts it a little, still counts. Neckline = the deepest pullback between them. Strong reversal = a bar closing against the trade that has retraced at least **Double Top Reversal** of the way from the second top to the neckline (default **0.5**; 1 = neckline break). Both tops must sit inside the Exit Hook Candles window. Use Gate mode to keep Reversal / Opposite Signal running alongside it. |
| `climax-profit-body` | Same as `climax-profit`, but the bar must be oversized on **both** its range (high − low) **and** its **body** (close − open, ignoring sign): each must be ≥ **Climax Multiple** × its own mean over the prior **Climax Lookback** bars. Long-wick, small-body bars no longer trigger it. The double top/bottom rule is unchanged. Added so the two can be A/B tested. |
| `leg-decay-climax` | `leg-decay` plus the `climax-profit` rules (4x candle and double top/bottom), checked first — for regimes that want both, since a regime holds one exit hook. |
| `climax-reversal` | **Waits for the reversal bar instead of exiting on the big bar.** When an in-trade bar (after the entry bar) has a range ≥ **Climax Rev Multiple** × the mean range of the prior **Climax Lookback** bars (default **4.5x / 20**), the trade is armed. Bar colour is ignored. The first later bar that **closes against the trade** (a bear bar for a long, a bull bar for a short) within **Climax Rev Window** bars (default **20**) closes an in-profit trade at that bar's close. The climax bar itself never exits, and losing trades are left to their stop. Keeps the same **double top / bottom** rule as `climax-profit`. Code: `strategies/exits/climaxReversal.ts`. |
| `double-sharp-retest` | **Exit at the retest of a sharp first bottom / top.** A short in profit is closed at the close of the **first bar that comes back to test a sharp B1** (double bottom). A long in profit is closed at the first test of a sharp T1 (double top). Uses the same rules and settings as Candle Stats → Double tops & bottoms (**Session Settings → Double Sharp Base**), not the trading Double Top settings. **B1** is a degree-1 swing point **Stats Min Gap**..**Stats Max Gap** bars back. **Neck** = the highest high (lowest low for a top) between B1 and the current bar. **Touch** = the bar's low comes within **Stats Tol** × height of B1, without going more than that below it; height = neck − the lower of the two lows. **First touch** = no bar after the neck came that close, and no bar between B1 and now went below the lower of the two. The bars between B1 and the neck are B1's own V, so they don't count. **B1 must be sharp** by the card's verdict (Avg Range Bars, Band × Avg, Left / Right Bars, Max Left / Right Closes, Max Mid Closes %, Min Height × Band), read with the current bar as the second bottom. **B1 must also have reversed strongly**, judged against the average bar range over Avg Range Bars before B1. It is strong if **either** the bar right after B1 is a bull bar whose body is ≥ **Exit Rev Body ×** average (default **2**), **or** the close two bars after B1 is ≥ **Exit Rev 2-Bar ×** average above B1's low (default **4**). For a top, use a bear bar and the distance below T1's high. Set a multiplier to 0 to turn that rule off; with both at 0 the check is off. These two fields are in the Double Sharp Base card and are read only by this exit, not by Candle Stats. On NIFTY 15m (last 4,000 bars, the user's card settings) the check keeps 17 of 145 touches. On 30 Dec, B1's next bar has a 2.3× body, so the exit stays. **Stats Reversal is not used**: it exits on the touch, without waiting for a reversal. **Only big winners are booked:** at the touch, the trade's open profit must be ≥ **Exit Min Profit R** (default **7**) × its *initial* risk. Initial risk is entry → stop as the hook first saw it, normally on the entry bar, before any trail. Smaller winners and losers keep running. 0 = any profit > 0. If the initial risk is unknown (no stop, or the hook was first added while the stop was already trailed), the trade is not exited. The entry bar is never judged. B1 may be before the entry. Swing points come from the full history (`getSwingPointsAt`), so Stats Max Gap is not limited by Exit Hook Candles. Example reason: `sharp double bottom: B1 25878.00 (L 0 / R 0 closes, mid 0%, neck 3.5× band, reversal body 2.3× / 2-bar 2.4× avg) retested 9 bars later, booked … pts (…R)`. NIFTY 15m, 30 Dec 2025: B1 09:15 → exit 11:30. Code: `strategies/exits/doubleSharpRetest.ts`; checks: `npx tsx scripts/doubleSharpRetestSmoke.ts` (from `frontend/`). Stack it under another hook to keep that hook's exits. |
| `leg-decay-climax-reversal` | `leg-decay` plus the `climax-reversal` rules, checked first. |

**Window size.** `ctx.candles` is the last `exitHookLookback` candles, set by **Exit Hook Candles** in Session Settings → Hook Windows (default **400**, clamped `[50, 5000]`). Deliberately smaller than the entry hook's 1200: this window is rebuilt on every bar of every open trade, not only on signal bars.

**Debugging.** The same story as the entry hook — the batch run happens in a Web Worker, so breakpoints never pause until you turn on **Run on main thread** (repeated in this card). `__hook.doctor()` in the console now reports the exit side too: which regimes have a hook, whether Gate mode has anything to gate, and the last run's call/error/rejection counts. An exit hook at **0 calls** almost always means the *entry* side took no trades in that regime.

**Fail-closed, both halves independently.** An invalid exit is refused and the trade stays open; an invalid stop/target move is dropped and the levels keep their old values. A hook that throws is trapped, counted, and treated as having said nothing — the run never aborts. A mode set against an **unregistered id** runs *no* signal exits at all rather than silently falling back to the built-ins.

**Tests:** `npm run backtest:exithook` (94 assertions, incl. the climax-profit long/short/losing/threshold cases; double top/bottom detection: mirrored long/short, min and max gap, height-relative level tolerance, an undercut second bottom, a lower second top inside the trade, weak reversal; and `ctx.swings()`: alternation, true-extreme anchoring, window bounds, degree 2 ⊂ degree 1, memoization) — `off` and a mode with no id both byte-identical to baseline; the window contract and causality guarantees; the position view's derived fields; `exitHookLookback` honoured and clamped; `ctx.state` accumulating within a run then resetting; every fail-closed path; stop moves reaching booked trades and exiting through the normal SL machinery; and each shipped hook running clean over a full backtest. `npm run backtest:exit-smoke` covers the gate/replace/veto semantics inside the engine.

### Stacking hooks — add a condition without touching a working setup

To add an entry or exit condition to a setup that already works, write it in a **new file**, register it, and **stack** it on the primary hook. Both the Custom Entry Hook and the Custom Exit Hook cards show a second section once a primary hook is picked: **Also must pass** on the entry card, **Also check** on the exit card. **+ Add hook** adds a row, ✕ removes it. The primary dropdown and its file stay exactly as they were.

| | Entry stack (AND) | Exit stack (OR) |
|---|---|---|
| Who runs | The primary first, then each extra in order. It stops at the first one that declines. | **Every** hook runs every bar. |
| Result | A trade only when **all** of them accept. | The **first** hook that wants out closes the trade. An exit beats a veto. |
| Overrides | Side, qty, SL and target come from the **primary**. An extra only fills a field the primary left empty, so a guard returning `true` never changes the trade. | If nothing exits but some hook returns `{ exit: false }`, that is a veto (Gate mode). The **tightest** stop any hook asked for is kept, plus the first target. |
| A hook throws | No trade on that bar (fail closed). | Only that hook is skipped. Its error is added to the exit's detail, and the other hooks still exit. |

- **Mode** (Gate / Replace) applies to the whole stack.
- **Unregistered id anywhere in the stack**: the whole stack fails closed, exactly like an unknown primary. That means no entries, or no signal exits. The row turns red, and `__hook.doctor()` names the id.
- **Trade reasons** show the full stack, e.g. `[hook:strong-trend-h1+chop-guard]`.
- **State**: each stacked hook gets its own `ctx.state` (a sub-object per id), so two hooks using the same key cannot clash. A hook used **alone** still gets the run's shared state, unchanged.
- **Caveat for stateful extras**: on a bar an earlier entry hook declines, later ones are not called. An extra keeping a cooldown or a counter only sees bars that got that far, and its `true` does not mean a trade was booked. Put stateful logic in the primary.
- **No extras = no change.** A config without extras resolves to the very same hook function as before. Extras are ignored while no primary is picked, survive a preset switch, and are saved with the configuration.
- The older hand-combined exits (`leg-decay-climax`, `leg-decay-climax-reversal`) stay registered for saved configs. Leg Decay plus a stacked Climax Reversal behaves the same as `leg-decay-climax-reversal`.
- Code: `frontend/src/strategies/compose.ts` (`allOfEntry`, `anyOfExit`), built by `resolveEntryHook` / `resolveExitHook`. Config: `RegimeRules.entryHookExtraIds?` / `exitHookExtraIds?`.

### Pivot Sequence History & Pivot Gap

Two per-regime filters alongside the single most-recent Pivot Seq filter above, both configured in the **Pivot Sequence History (last 4)** section:

- **High/Low Sequence** (`highSeqFilter`/`lowSeqFilter`: Off/Pick patterns, with `highSeqPatterns`/`lowSeqPatterns` holding the chosen whitelist) — matches the last 4 same-type pivots (4 consecutive swing highs for High Sequence, 4 consecutive swing lows for Low Sequence), oldest to newest, against a whitelist of allowed 4-in-a-row patterns (e.g. `HH-HH-HH-HH`, `LH-LH-HH-HH`) picked from all 16 possible combinations. With fewer than 4 pivots recorded yet in the session, the filter passes through — no rejection.
- **Pivot Gap** (Off/Fast/Slow + a bars threshold, default `5`) — average bar-count gap between consecutive pivots across both the high and low sequences, a trend-pace check. **Fast** requires the average gap at or below the threshold (pivots forming quickly — accelerating/choppy). **Slow** requires it at or above (pivots spaced out — a slower, more mature trend).

### Pivot Market Structure — Up / Down / Range + 9-regime taxonomy

This is a structure classifier built **only from pivots**: pivot price, bar index, and the number of candles between pivots. It uses no EMA or ATR. Code: `utils/marketStructure/`. Regime definitions: `market-structure-taxonomy.md`.

**How it reads the market**

The read is re-validated every bar. The window is **adaptive**: it is the whole current structure segment, however many pivots that is (often 20–30+), capped by *Max pivots / segment*.
- **Breakout attempt (still Range):** a close above the range box's high + buffer opens an *attempt*, shown as `RANGE → UP?`. The state stays **Range**, in the same segment with the same box history. It only becomes **Up** once price *escapes*, by either:
  - **Distance:** a close at least *Breakout escape* × the box height beyond the broken edge. The box height is floored at the swing scale (the previous trend's median impulse, else recent swings), so a newly formed sliver of a box is not easy to escape.
  - **Hold + follow-through:** a pullback low holds at or above the broken edge − buffer, and then a close goes above the attempt's best close.
- **Failed breakout:** a close back inside the box (past the edge − buffer) before escaping. The attempt clears and the box keeps the excursion. A correction after a strong trend therefore stays **one** range: each marginal lower low is a failed `DOWN?` attempt and the range low ratchets down to the lowest correction low. A gap out of the range with no follow-through is likewise a failed attempt, not a new trend. Down is the mirror case.
- **Up → Range (break of structure):** a close below the protected HL − buffer. The protected HL is the low that launched the latest HH. Down → Range is the mirror case.
- **Up ↔ Down** always passes through Range. A range can only break once it has both a swing high and a swing low.
- The buffer is *Break buffer* × the segment's median swing size.

**Sub-regimes**, read over the whole segment:

| Context | Sub-regime | Rule |
|---|---|---|
| Trend | Wedge | The last three highs and last three lows both slope with the trend, and the channel narrows by at least *Wedge convergence*. Checked first. |
| Trend | Expanding / Shrinking trend | Mean impulse size in the later half of the segment vs the earlier half (excluding the breakout impulse) is ≥ *Expand/shrink ratio*, or ≤ its inverse. |
| Trend | Stairs | Mean pullback retrace ≤ *Stairs max retrace*, and mean pullback bars ÷ impulse bars ≤ *Stairs max pullback time*. |
| Trend | Trending range | Anything else. |
| Range | Tight range | Height ≤ *Tight range* × the previous trend's median impulse. |
| Range | Expanding triangle | Highs rising and lows falling, each by more than one buffer. |
| Range | Converging triangle | Highs falling and lows rising, each by more than one buffer. |
| Range | Sideways | Anything else. |

Before the segment has *Min swings for sub-regime* swings, the sub-regime is shown as forming (null).

**Settings:** Session Settings → **Market Structure (pivot)**. It holds every threshold above plus **Regime source**.

**Where it is used in the builder** (all opt-in; defaults change nothing):
- **Market step → Pivot Structure:** Any / Up / Down / Range, plus optional sub-regime chips (`pivotStructureFilter`, `pivotSubFilter`). This is a hard gate per rule set and applies in Gate and Replace hook modes too. When any sub-regime is selected, a segment that is still forming fails the gate.
- **Leg Pattern → window clauses:** *Pivot structure* and *Structure sub-regime* chips (`structureBroad` / `structureSub`, matched with `in`).
- **Custom entry/exit hooks:** `ctx.structure()` returns broad, sub, confirmed, keyLevel, rangeHigh/Low, `segmentPivots` and `swings` (each with price, bar index and candle count) and evidence. `ctx.structureLegs()` returns the Brooks legs spanning the segment.
- **Regime source = Pivot structure:** the pivot read replaces the EMA `ltMarket` for:
  - regime selection,
  - the LT Structure filter,
  - the reversal exit,
  - trade journals and the header readouts.

  The mapping:
  - Up + Stairs or Expanding → `Bull-Trend`; other Up → `Bull-Trending-range`.
  - Down, mirrored → `Bear-Trend` / `Bear-Trending-range`.
  - Range → `Range`. Reversal is never selected by the pivot source.

  HT Structure stays EMA-based. Manual-mode Trend Reversal flagging and entry instrumentation's trend-aligned flag also stay EMA-based.

**Tests:**
- `npx tsx scripts/structureVerify.ts` prints the segment list and distribution and runs a look-ahead check.
- `npx tsx scripts/structureSmoke.ts` checks the gate, regime source, leg-pattern clause and hook context against cached candles.

---

### Market Structure Statistics page (Structure tab)

**Component:** `StructureStatsPage.tsx`, the **Structure** tab in [PageNavTabs](#cross-page-navigation-pagenavtabs). **Logic:** `utils/marketStructure/stats.ts` (`computeStructureStats`, `summarize`, `transitionMatrix`, `subTransitions`).

This page gives descriptive statistics of the pivot structure classifier, covering what the market structure itself did. They are not trade results. It recomputes live when the candles or the Session Settings → Market Structure thresholds change.

- **Episode** = one structure segment (`segmentId`): an Up trend, a Down trend or a Range. A breakout attempt belongs to its range episode and is counted in its failed breakouts or as its exit. It is not a separate episode.
- **Header controls:**
  - **Stop at replay bar:** only uses bars up to `currentIndex`, so there is no look-ahead. The last episode is then still *open*.
  - **Episode sub:** *Dominant* (the sub with the most bars in the episode, the default) or *Final* (its sub on its last bar, which is a hindsight label).
  - **Min span:** hides very short episodes.
- **Filter bar:**
  - Structure picker: All / Up trend / Down trend / Range.
  - Sub-regime chips: **All** + the 9 sub-regimes + *Forming* (the sub was never named). These are the same chips as the Builder's Pivot Structure control and narrow to the chosen structure.
  - The filter applies to every section except the per-sub table, which always lists every sub and highlights the selected ones.
  - The filter is saved per browser in `localStorage`.
- **Summary cards:** for each of Up / Down / Range: episodes, candles and % of all candles, median/mean span, median and total move. An opposite-moves card shows the pullback count, pullback points and pullbacks as a % of the total trend move. It also shows the median confirmation lag.
- **Summary by structure:** median · mean · [p25–p75] · max for every metric below.
- **Sub-regimes table:** one row per structure × sub (and Forming). Columns: bars and % (counted bar by bar, so they stay exact even when an episode changed sub), episodes, median span, move and worst pullback, pullback total, efficiency, and how a range exits (up or down %). Clicking a row toggles its chip.
- **What follows what:** a broad transition matrix, *Trend → Range → ?* continuation vs reversal %, and the most common sub-regime changes inside episodes (e.g. Stairs → Wedge).
- **Top 10 lists:**
  - largest up moves and largest down moves
  - worst pullback in up trends and in down trends
  - longest ranges
  - most failed breakouts
  - largest giveback
  - longest trends
- **All episodes:** a sortable detail table. Expanding a row shows its sub path with bars per sub, key levels, classifier evidence and every swing (counter-trend swings are highlighted).
- **Jump to chart:** ⌖ or a top-10 item scrolls to and highlights the episode's anchor candle. An episode after the replay bar asks before advancing replay. Advancing reveals candles and runs SL/TP checks, and it is disabled in live mode. If the Market Structure chart layer is off, a banner offers to turn it on.

**Metric definitions** (pivot-derived; closes are used only for net, capturable and giveback):

| Metric | Definition |
|---|---|
| Span | Hindsight duration: the anchor swing point → the next episode's anchor. A trend's span ends at its extreme, because the following range is anchored there. |
| Labelled bars | Bars the live (causal) label showed this episode. These add up exactly to the candle count. |
| Confirmation lag | The first labelled bar − the anchor bar. |
| Move / height | Trend: the anchor price → the extreme pivot (highest high or lowest low), in points and % of the anchor price. Range: box height (all swing points in the episode), as % of the box low. |
| Capturable | The close on the confirmation bar → the extreme, in the trend direction. This is what was left once the label confirmed. |
| Giveback | The extreme → the last close before the break of structure (blank while the episode is open). |
| Pullbacks (opposite moves) | Counter-trend swings ending on or before the extreme: count, Σ points, worst (points / %), and worst retrace = worst pullback ÷ the impulse before it. Swings after the extreme count as giveback, not pullbacks. |
| Efficiency | \|anchor → last close\| ÷ the total swing path (0–1). |
| Failed breakouts | Breakout attempts in the range that closed back inside the box. |

Swing points are rebuilt from the whole episode. The classifier caps its window at *Max pivots / segment*, but the statistics are not capped. Headless check: `npx tsx scripts/structureStats.ts` checks that bars sum to the candle count and that the episode count equals the number of segment ids, then prints the same tables.

### Candle Statistics page (Candles tab)

**Component:** `CandleStatsPage.tsx`, the **Candles** tab in [PageNavTabs](#cross-page-navigation-pagenavtabs). **Logic:** `utils/candleStats/stats.ts` (`computeCandleMetrics`, `computeOutcomes`, `summarizeOutcomes`, `dist`, `histogram`, `wilson`, `deOverlap`, `streaks`, `clustering`, `groupBy`).

This page gives descriptive statistics of the loaded candles themselves (not trade results): how big they are, how many are dojis or big candles, and what price did after them. It is read-only. Every control is saved per browser in `localStorage['candleStats.filter']`.

**Performance.**
- After the first visit the page stays loaded but frozen while another tab is shown, so data loads and replay steps don't recalculate it. Returning with the same data is instant.
- The trend/range labels (the ~1 s full-history structure pass) are computed in a background Web Worker (`utils/candleStats/structureCtx.ts`). It starts 1 s after each data load or settings change, but not in live mode, so the tab usually finds them ready.
- While new results are calculated, the old ones stay on screen with **updating…**.
- With *Stop at replay bar* on, the stats recalculate 0.3 s after replay stops moving.

- **Units:** *% of price* (default; candle ÷ its open × 100, so 2015 and 2025 NIFTY compare), *× avg range* (candle ÷ mean range of the baseline bars before it, which also removes volatility regimes), or *Points*. *Size by* picks Range (high − low) or Body (|close − open|) for the size filter and histogram.
- **Header controls:**
  - **Year** (first control): **All** or one year. Once a year is picked, an optional **to** end year turns it into a custom range (*only* = that year alone).
    - Picking a new start year selects that year alone, unless a range is set whose end is still after the new start.
    - It uses the same saved Years filter (`yearFrom` / `yearTo`) as before, so saved filters carry over. A saved filter with only an end year shows as starting at the first year.
  - **Doji ≤ x% body** (default 10): a candle with body ≤ x% of its range is a doji, counted apart from bull and bear.
  - **Baseline bars** (blank = Session Settings → Climax Lookback).
  - **Look-ahead bars** (blank = Climax Reversal Window).
  - **Stop at session end:** the look-ahead window ends at the session close.
  - **De-overlap:** outcome stats skip a candle inside the previous counted candle's window, so clusters count once.
  - **Stop at replay bar:** nothing past `currentIndex` is read.
- **Filter bar:**
  - Direction: All / Bull / Bear / Doji.
  - Structure: the causal market-structure label at the candle (All / Up / Down / Range).
  - Size min–max in the current unit (min inclusive, max exclusive).
- **More filters** (collapsible, with an active-filter count and *clear these*):
  - **Prior run** = consecutive same-colour candles ending just before the candle. A doji ends a run, and so does a new session on intraday data. Filters:
    - *Candle vs run*: Any, Against run (the candle is the opposite colour, i.e. a reversal candle), or With run.
    - *Run candles* min–max.
    - *Run move* min–max, as % of price from the first open to the last close.
  - **Candle shape:**
    - Pattern chips, where each candle gets the first match in this order: Bull engulfing, Bear engulfing, Outside bar, Inside bar, Hammer (lower wick ≥ 60% of range), Shooting star (upper wick ≥ 60%), Doji, Plain.
    - Min–max for body ÷ range, upper wick, lower wick and close location, each as % of the candle's range.
  - **What happened after (hindsight):**
    - Outcome chips: Breakout, Climax, Pause, Reversal, Undecided.
    - *Bars to it* min–max: bars to the breakout or reversal.
    - *Reversal* min–max: % move against the candle within the window (MAE).
    - *Run-up* min–max: % move in its favour (MFE). Both are measured from the close over the whole window, with no stop.
    - While any hindsight filter is on, an amber banner warns that the outcome numbers then describe candles picked by their future, so they are not an edge.
  - All range bounds are inclusive and blank means open.
  - Big-candle rule: range ≥ k × avg (default = Climax Multiple, on the Climax exit's baseline, so the count matches the bars the Climax exit flags), range ≥ x % of price, or top x % by range %.
- **Census cards:** candles and per session, bull/bear/doji split, big-candle count (per 1,000 bars and per session), size median · IQR-mean · mean · IQR · p95, and the next-bars outcome mix vs the all-size baseline.
- **Size distribution:** under every other filter, a fixed-width histogram (auto width ≈ p99 / 25, editable; the last bucket is open-ended) with count, %, cumulative %, and each bucket's outcome mix. Clicking a row filters to that bucket.
- **Bull vs Bear vs Doji** and **Trend vs Range candles:** range, body and wicks (median · IQR-mean · mean · [p25–p75] · p90), body ÷ range, close location, big-candle rate, outcome %, and 1R hit %. Each table ignores its own dimension's filter.
- **Selected candles → next H bars:**
  - Outcome % with a 95% Wilson interval, the baseline (direction + structure + year only, so size, run and shape filters are what is tested) and the lift in percentage points.
  - Bars to breakout / reversal.
  - Forward close-to-close return at +1/+3/+5/+H bars, in the candle's direction (% and × its range).
  - *Trade it* table: entry at the close, stop at the candle's far end; share reaching 0.5R / 1R / 2R before the stop, stop rate, MFE / MAE in R.
- **After big candles:** the outcome mix for bull and bear big candles × any / up / down / range structure, with lift vs all candles of the same direction × structure. Rows under 30 candles are greyed out.
- **By year:** candles, doji %, median range in points vs %, IQR-mean %, body %, big count and rate, and breakout % (all vs big).
- **Size distribution by year** (`components/candleStats/YearDistribution.tsx`, just under the size histogram). It **ignores the Years filter** so every year shows, and ignores the size filter (like the histogram); every other filter applies. Unit and Size by (range / body) follow the header.
  - **Year table:** p25 · median · p75 · p95, a box plot on one shared scale (box p25–p75, tick median, whisker p95), **Level** = year median ÷ all-years median, **shape** = p25/median and p95/median, and breakout / reversal %. Same shape numbers with a different level = the same distribution, rescaled (on NIFTY 15m: level 0.110–0.227%, p95/median 2.5–2.8, except 2020 at 3.4). Click a year to set the Years filter to it; click again to clear. Years inside the filter are highlighted.
  - **Month × year heatmap:** median size per calendar month (IST). Read down a column: a month that is dark in one year only is an event, not seasonality.
  - **Time of day × year heatmap:** each 15-min slot's median ÷ that year's median, so the volatility level is removed and only the shape of the session is left. 1.00 = an average bar for the year. On NIFTY 15m the afternoon (12:30–15:15) has gone ~20% quieter in 2023–26 vs 2015–19.
- **Size buckets by year** (`components/candleStats/YearBucketMatrix.tsx`, under Size distribution by year): the histogram's buckets (same bucket width, open-ended last bucket) as rows and every year as columns, plus an **All** column. Each cell = % of that year's candles in the bucket, so each column sums to 100%. A **% / Cum %** toggle switches to cumulative shares (easiest way to see a shift: where each year crosses 50%). Cells are heat-coloured on one global scale; years under 30 candles are grey. Same filter set as Size distribution by year (Years and size filters ignored). Click a year cell to set the Years filter to that year and the Size filter to that bucket; click again to clear both. With Unit = × the volatility level is removed, so only the shape is compared.
  - Cells with fewer than 30 candles are left uncoloured. Colour = one blue ramp, min → max of the table, value printed in every cell.
- **Double tops & bottoms** (`components/candleStats/DoublePatternsSection.tsx`, `utils/candleStats/doublePatterns.ts`). Detection is the Climax exits' `findDoubleTop` over every degree-1 swing point, with this section's own **Session Settings → Double Sharp Base → Stats Min Gap / Max Gap / Tol / Reversal** (not the trading Double Top settings; see Sharp base below). Each pattern is filed under the year of its **second** top. The Years filter and *Stop at replay bar* apply; the candle filters (direction, size, shape…) do not.
  - **After the second top**, within Max Gap bars: **broken** = a bar went beyond top 2 first (not a double top after all); **confirmed** = a close beyond the neckline first; **pending** = neither. **Strong rev.** = a bar closing against the pattern that retraced ≥ Reversal × (top 2 → neck), the signal the exits and guard act on.
  - **After confirmation**, within Max Gap bars, entry at the confirm close, stop beyond the **higher** top, target = neckline − height (measured move): **target** / **failed** (a bar touching both counts as failed) / **open**. **Cut** = the window runs past the data end or replay bar, and is left out of the percentages.
  - Tables: by kind (tops, bottoms, both) and by year, with median bars to confirm and to result, height %, gap, and MFE in R. The All / Tops / Bottoms toggle drives the by-year table and the list.
  - **Sharp base** (`strategies/doubleSharpBase.ts`, Session Settings → **Double Sharp Base** card): separates a sharp V-reversal first top/bottom from a range pivot. Band = average bar range % (Avg Range Bars, default 100, before the pivot) × Band × Avg (3) × √(5 ÷ bar minutes). Band × Avg is set for 5-minute bars, and the √ factor (bar size read from the candle spacing) keeps the band about the same price distance on other timeframes: × 0.58 on 15-minute, × 0.29 on 1-hour, capped at a 375-minute session for daily. It counts bars that **close** within the band of the first bottom's low (first top's high): Left Bars (25) before it, and Right Bars (25) after it, stopping at the neck bar so the drop into the second bottom is not counted. Two whole-pattern checks: **mid** = % of ALL bars between the two bottoms that close inside the band, and **neck** = neck distance from the first bottom in bands. **Sharp** = left ≤ Max Left Closes (3), right ≤ Max Right Closes (3), mid ≤ Max Mid Closes % (30; 100 = off) and neck ≥ Min Height × Band (2; 0 = off). The column shows `L · R · mid% · neck×`. Pattern detection for this section uses the card's own **Stats Min Gap** (default 25, min 2), **Stats Max Gap** (500), **Stats Tol** (0.2) and **Stats Reversal** (0.5). The Double Top Gap / Max Gap / Tol / Reversal settings in the Climax Exits card are not read here; they only drive the Climax exits and the Double Top Guard. In the list, ✓ = sharp and — = fewer than Avg Range Bars before the pivot. The **Base: All / Sharp / Not sharp** switch filters the tables, list and review (Sharp and Not sharp both leave out patterns with no verdict). The **Sharp base / Not sharp** rows always compare both halves for the selected kind. The review label shows the counts and band. Candle Stats only: the exits and the Double Top Guard don't use it.
  - List (newest first, 300 shown): both tops' times, gap, prices, height, tolerance used, stage, strong reversal, result and MFE. ⌖ / **Review all** steps through the patterns on the chart (each stop is the second top) with the chart review navigator.
  - **The review follows Double Sharp Base changes.** If you change any **Session Settings → Double Sharp Base** setting while this review is open, the review list is rebuilt about 300 ms later. This includes changes made from the Chart page's Session Settings button. The rebuild keeps the filters you started with (kind, Base, One per first top, Years, Stop at replay bar) and updates the labels, the sharp / not sharp verdict, the count and the drawings. It stays on the same pattern, or the nearest one if that pattern is no longer in the list. ✓ / ✗ verdicts are kept. Only candles already revealed are included, so a rebuild never advances replay. If nothing matches the new settings, the old list stays and a notice says so. Other settings don't trigger a rebuild, and the Candles list and Strategy Report reviews never change.
  - **On the chart during review:**
    - **T1 / T2** markers (**B1 / B2** for bottoms) on both tops.
    - A dashed **neckline** from top 1 to the bar that confirmed or broke the pattern, tagged *confirmed* / *broken*. For a pending pattern it ends at top 2.
    - **Siblings:** other patterns that share the same first top are drawn faintly. Each gets a small **#k** marker on its second top (k = order by second top, #1 = earliest) and a thin dotted neckline tagged with its stage. When there are siblings, the main marks read **B1 ×N** and **B2 #k**, and the navigator label adds "B1 shared by N patterns (this is #k)".
    - Drawings are clipped to the revealed candles, and they disappear when the review ends. The amber highlight on the second top is unchanged.
  - **Overlapping patterns.** One first top often pairs with several later second tops: any later swing at a similar level counts, as long as nothing in between went beyond it. On NIFTY 15m, 65% of tops and 56% of bottoms share their first top with another pattern, and 95% overlap another pattern in time.
    - The list's **Same 1st** column shows how many patterns share this first top and this one's #k. **Overlaps** counts the other same-kind patterns whose first → second top span overlaps this one. Both are counted over all years.
    - **One per first top** (checkbox next to the kind toggle, off by default) keeps only the earliest second top for each first top. The summary, by-year table and list then count each first top once (NIFTY 15m: tops 1,703 → 999, bottoms 1,496 → 992; target rate 53% → 58% for tops, 58% → 60% for bottoms). The chart review still shows the dropped siblings faintly. Detection, and what the exits and guard see, are unchanged.
  - On NIFTY 15m with the default settings: 3,199 patterns; 21% of tops and 28% of bottoms confirm. Of the confirmed ones, 53% / 58% reach the measured move first. Check: `npx tsx scripts/doublePatternStats.ts <market-data json>`.
- **Time of day** (intraday only, 15-min IST slots): median range %, big rate, breakout and reversal %.
- **Streaks:** P(next bar same colour | a run of exactly k bull / bear bars), for k = 1..6.
- **Volatility clustering:** P(another big candle within 3 bars | big now) vs the base rate.
- **Prior run → this candle:** for runs of 1–6 and 7+ candles, the median run %, then for *against* and *with* candles: n, outcome mix, and breakout and reversal % with lift vs the baseline. Clicking a row sets the *Run candles* filter.
- **Candle patterns:** for each pattern: candles, % of set, outcome mix, each outcome % with lift, 1R %, and median reversal % and run-up %. Clicking a row toggles its chip.
- **Candles list:** filtered, sortable, first 500 shown. Columns include pattern, prior run (count + colour), run %, bars to the event, reversal %, run-up % and the **✓/✗** verdict from chart review.
- **Review on chart** (`ChartReviewNavigator.tsx`, `stores/chartReviewStore.ts`). This lets you verify a search result without switching tabs for every candle.
  - **▶ Review all N on chart** steps through the **whole** filtered list (not just the 500 shown), in the current sort order. ⌖ on a row starts the same review at that row.
  - If some candles are after the replay bar, you get **one** confirm at the start to advance replay to the last of them, instead of a confirm per candle. Cancel reviews only the candles already revealed. In live mode it always reviews only the revealed candles.
  - **The floating bar** at the top of the chart shows `◀ 12 / 165 ▶` (type a number to jump), the candle's time · direction · pattern · structure · outcome, ✓ / ✗ buttons, the running tally, **Back to stats** and ✕ (ends the review and keeps the verdicts).
  - Each step centres the chart on the candle and keeps it highlighted. During a review the highlight does not fade after 3.5 s.
  - **Keys:** `[` previous, `]` next, `\` back to stats, `1` ✓ and next, `2` ✗ and next, `0` clear. These avoid the playback and trading keys. Clicking a lit ✓/✗ clears it.
  - **Back to stats** returns to the page with filters and sort intact, scrolls to the row under review and highlights it amber.
  - **Verdicts** are kept in memory, keyed by candle timestamp, so they survive re-filtering and re-sorting. The list header shows `✓ good ✗ bad · N unreviewed` for the current list and has a "clear verdicts" link. Verdicts are not saved to Firestore and are dropped when a different series loads. A timeframe switch ends the review.

**Outcome rules** (look-ahead window = next H bars; a bull candle is read upward, a bear candle downward, and a doji takes the side it closed on). The first deciding close wins:

| Outcome | Definition |
|---|---|
| Breakout | A close beyond the candle's extreme in its direction (follow-through). |
| Reversal | A close beyond the candle's opposite extreme (full reversal). |
| Climax | Neither, but a close back past the candle's midpoint (≥ 50% retraced, no new extreme). |
| Pause | Neither, and it held on the candle's side of the midpoint. |

A window cut short by the end of the data or by the replay bar is left undecided and is not counted. A window cut by the session end (with *Stop at session end*) is still classified on its bars. For R, a bar touching both the stop and a target counts as stopped. Headless check: `npx tsx scripts/candleStats.ts [--json src/assets/market-data/nifty5min_data.json]`. It runs fixture outcome / Wilson / de-overlap checks, confirms bull + bear + doji = candles, that the big count equals the `isClimaxBar` count, and that histogram and outcome sums match, then prints the tables.

## 7. Position Tracking & P&L

**Store:** `sessionStore`  
**Component:** `PositionOverlay`, `SessionStats`

### Position Calculation (FIFO)

```
Opening a position (BUY):
  total_cost = (existing_qty × avg_price) + (new_qty × new_price)
  avg_price  = total_cost / (existing_qty + new_qty)

Closing a position (SELL):
  realized_pnl = (exit_price − avg_price) × qty_sold

Unrealized P&L (while position is open):
  unrealized_pnl = (current_close − avg_price) × current_qty
```

### What is displayed

| Metric | Location |
|--------|----------|
| Current quantity + avg price | PositionOverlay on chart |
| Unrealized P&L | PositionOverlay, SessionStats |
| Realized P&L | SessionStats |
| Total P&L (Realized + Unrealized) | SessionStats, PlaybackControls |
| Win rate | SessionStats |

---

## 8. Trade Journal

**Component:** `TradeJournalDialog`

Attach structured notes to each trade at the time of entry.

### Auto-Detected Fields

The system analyses the last few candles before your entry and auto-fills:

#### LLHH-Pivot
Identifies the market structure leading into your trade:

| Value | Meaning |
|-------|---------|
| `HH-HL` | Higher High followed by Higher Low (bull trend) |
| `LH-LL` | Lower High followed by Lower Low (bear trend) |
| `HH-LL` | Higher High then Lower Low (reversal in progress) |
| `LH-HL` | Lower High then Higher Low (consolidation/reversal) |

#### PivotPosition
Describes where the entry candle sits relative to the EMA:

| Value | Meaning |
|-------|---------|
| `gap` | All candles since pivot close on the same side as your trade — breakout entry |
| `on-MA` | At least one candle wick touched the EMA — pullback to MA entry |
| `gap-opposite` | All candles close opposite to your trade direction — counter-trend or early entry |

### Manual Fields

- **Confidence level** (1–5)
- **Notes** (free text)
- **Exit reason** — `SL`, `TP`, `MANUAL`, `TIME_OVER`, plus `REVERSAL`/`OPP_SIGNAL`/`EXIT_HOOK` for auto-backtest trades closed by the Price-Action Exit Engine (see section 6). `LEG_DECAY` is retired but still appears on trades booked before the Custom Exit Hook replaced that mechanism
- **R:R Ratio** (auto-calculated from SL/Target)

---

## 9. Session Statistics

**Component:** `SessionStats`

Live summary always visible during a session.

| Metric | Description |
|--------|-------------|
| Realized P&L | Sum of all closed trade P&Ls |
| Unrealized P&L | Current open position P&L at current candle close |
| Total P&L | Realized + Unrealized |
| Trade Count | Total number of completed round-trips |
| Win Rate | % of trades with positive P&L |
| Current Position | Quantity and average entry price |

---

## 10. Trade History

**Component:** `TradeHistoryDialog`

Full log of every trade executed in the session, grouped into positions.

### Layout

Renders as a **full-page view** (`absolute inset-0 z-[105]`, same pattern as the [Performance Analytics Dashboard](#14-performance-analytics-dashboard)) rather than a floating modal — no backdrop, no drag-to-move, no click-outside-to-close. Its header carries the [PageNavTabs](#quick-reference--ui-layout) switcher (replacing the old "Back to Chart"/X-close and the standalone "Dashboard" button — Chart and Dashboard are just other tabs now). Opened from `PositionOverlay`'s detail button or `PlaybackControls`' history trigger (`onOpenHistory`/`onOpenDetail` → `navigateTo('tradeLog')` in `App.tsx`). Kept mounted (hidden via CSS, not unmounted) once opened, so scroll position and expanded position rows survive navigating to another page and back — see the state-persistence note in the Quick Reference section below.

### Columns

| Column | Description |
|--------|-------------|
| # | Trade number |
| Time | Candle timestamp |
| Type | BUY / SELL |
| Price | Execution price |
| Qty | Quantity |
| P&L | Realized profit/loss on close |
| Journal | LLHH-Pivot and PivotPosition if recorded |
| Hold | (Position row) Time the market was open while the position was held. Weekends and holidays are skipped. A same-day trade shows `3h 20m`, and a longer one shows full sessions as days, e.g. `1d 2h 15m`. It works the same way as **Max Hold** in the [Auto-Backtest P&L Summary](#auto-backtest-pl-summary-yearly--monthly). `~` means part of the trade falls outside the loaded candles. Hover a cell to see the total time from entry to exit, weekends and holidays included (in minutes). This replaces the old wall-clock Duration column. |

The **Trend Rev** and **PnL @ Rev** columns are hidden in the position table and the expanded execution table. They are still included in CSV/JSON exports.

### Actions

- **Edit trade** — modify price, quantity, or notes
- **Delete trade** — remove and recalculate all subsequent P&Ls
- **Jump to candle** — click a trade to pan the chart to that candle; only recenters the viewport, does not rewind playback (`currentIndex` is untouched, so no already-revealed candles are hidden). The candle also flashes an amber highlight band + "JUMPED HERE" arrow for ~3.5s so it's visually obvious which one was navigated to. Click the highlighted candle itself to open the same execution-details popup described in section 2 (Chart Rendering → Interaction)
- **Sort** by any column
- **P&L recalculation** propagates correctly through all subsequent trades when one is edited
- **Charges ON/OFF** (header, amber) — shows brokerage/STT/exchange/GST/stamp/SEBI charges and net P&L; the gear next to it edits the rates. See [Trading Charges](#21-trading-charges-fo)

---

## 11. Performance Report

**Component:** `TradeReportDialog`

Deep-dive analytics over all trades in the current session.

### Metrics

| Metric | Description |
|--------|-------------|
| Total P&L | Net profit/loss |
| Win Rate | % profitable trades |
| Profit Factor | Gross profit ÷ gross loss |
| Average Win | Mean P&L on winning trades |
| Average Loss | Mean P&L on losing trades |
| Max Drawdown | Largest peak-to-trough drop in equity |
| Consecutive Wins/Losses | Longest streaks |
| Average R:R | Mean risk-reward ratio achieved |

### Charts & Tables

- **Equity Curve** — cumulative P&L plotted over time
- **Drawdown Chart** — drawdown depth over time
- **Monthly Breakdown** — P&L aggregated by month
- **Daily Breakdown** — P&L by day of week
- **Position Analysis** — size, hold time, and performance by position

---

## 12. Multi-Timeframe Analysis

**Component:** `TimeframeSwitcher`, `AdvancedChart` (secondary instance)

View two timeframes simultaneously for top-down analysis.

### How to enable

1. Toggle **Show Secondary Chart** in settings or toolbar
2. Select a **secondary timeframe** (independent from primary)
3. Candles are resampled client-side from the loaded primary data

For Local data, the primary timeframe switcher disables timeframes finer than the loaded file's native bar size (e.g. 5m on a 15-minute index file).

### Secondary chart features

- Independent indicator set
- Independent drawing layer
- Shared playback position (advances in sync with primary)
- Shared drawing toolbar selection

---

## 13. Options Backtesting

**Component:** `OptionBacktestModal`  
**Endpoint:** `POST /api/options/backtest`  
**Data source:** Dhan API — `POST /v2/charts/rollingoption`

Simulate a credit spread options strategy (Bull Put or Bear Call) layered over your spot backtest trades. For each spot position, two option legs are fetched from the Dhan rolling option API and the spread P&L is calculated at the entry and exit timestamps of the spot trade.

### Inputs

| Field | Description |
|-------|-------------|
| Spot Trades | Auto-populated from the Performance Analytics Dashboard filter |
| Sell Strike Offset | Number of strikes OTM to sell (e.g. 2 = 2 strikes from ATM) |
| Buy Strike Offset | Number of strikes OTM to buy as hedge (must be > Sell offset) |
| Instrument | Auto-detected from the selected instrument — `NIFTY` (securityId 13) or `BANKNIFTY` (securityId 25) |

### Strategy logic

| Spot direction | Options strategy | Sell leg | Buy leg |
|----------------|-----------------|----------|---------|
| LONG | Bull Put Spread | ATM − offsetSell (Put) | ATM − offsetBuy (Put) |
| SHORT | Bear Call Spread | ATM + offsetSell (Call) | ATM + offsetBuy (Call) |

Monthly expiry contracts are used for consistency across historical dates.

### Output

- Per-trade: sell leg entry/exit, buy leg entry/exit, spread P&L
- Summary: total option P&L, spot P&L, win rate, trade count

### Accessing the modal

Available from the **Performance Analytics Dashboard** sidebar via the "Option Backtest (Dhan)" button. Receives the currently filtered positions automatically.

---

## 14. Performance Analytics Dashboard

**Component:** `PerformanceDashboard`  
**Data source:** Firebase Firestore snapshots (`snapshot_session_*` documents)

Cross-session analytics dashboard. Aggregates trades across multiple saved snapshots to give a holistic view of strategy performance over time — unlike the in-session Performance Report which covers only the current session.

### Opening

Reachable from the chart icon in the top toolbar, `TradeHistoryDialog`'s or `AutoBacktestPanel`'s [PageNavTabs](#quick-reference--ui-layout), or any trigger that calls `navigateTo('dashboard')` in `App.tsx`.

### Data loading

On first open, the dashboard calls `listSnapshots()` from `firebaseSessionService.ts`, which fetches all documents in the Firestore `sessions` collection with the `snapshot_session_*` prefix. A loading spinner is shown while fetching. Since the component stays mounted (hidden via CSS) after that first open, snapshots are **not** re-fetched on subsequent visits — filters, the selected sub-tab (Dashboard/Entry Analytics/Detailed Log), and the Detailed Log search box all survive navigating away and back too.

> **Important:** Only **saved snapshots** are included. The current in-memory session is excluded to prevent double-counting. To include your latest trades, save a snapshot first.

### Snapshot selector (sidebar)

| Control | Behaviour |
|---------|-----------|
| Checkbox per snapshot | Check = include in analytics, uncheck = exclude |
| **All** link | Include all snapshots (default state on open) |
| **None** link | Exclude all (useful as a starting point to cherry-pick) |
| Snapshot label | Shows snapshot name + date saved |

Deselecting all checkboxes returns to "all included" mode automatically.

### Filters (sidebar)

| Filter | Options |
|--------|---------|
| Instrument | All, or any instrument found across loaded snapshots |
| Category | All / System / Discretionary |

Date range filter has been removed — snapshot selection replaces it.

### Dashboard tab — Metrics

| Metric | Description |
|--------|-------------|
| Total Net P&L | Sum of realized P&L across all filtered closed positions |
| Win Rate | % of closed positions with positive P&L |
| Profit Factor | Gross profit ÷ gross loss |
| Max Drawdown | Largest peak-to-trough equity drop |
| Expectancy | Average expected P&L per trade |

### Dashboard tab — Charts

- **Equity Growth** — area chart of cumulative P&L over time
- **Profit Distribution** — histogram of P&L values bucketed by ₹500
- **Top 5 Profitable Setups** — ranked by total P&L (LT Market | Entry Signal combos)
- **Top 5 Scenarios to Avoid** — worst-performing setups
- **Entry Signal Effectiveness** — horizontal bar chart, P&L by entry signal
- **Hourly Performance** — area chart, P&L aggregated by hour of day
- **LLHH Pivot Pattern Performance** — horizontal bar chart
- **Entry Position Performance** — horizontal bar chart
- **Category Split** — pie chart (System vs Discretionary) with P&L per category
- **Market Structure Matrix** — heatmap of LT × HT market structure combinations

### Detailed Log tab

Full searchable/sortable position table across all selected snapshots. Each row expands to show individual execution details, journal fields, and screenshot links.

### Export

**Export Filtered Data** button downloads a CSV of all filtered positions (instrument, direction, entry/exit time and price, qty, P&L, journal fields).

### Option Backtest integration

The "Option Backtest (Dhan)" button in the sidebar opens `OptionBacktestModal`, passing the currently filtered positions. Instrument is inferred from the active instrument filter.

---

## 15. Session Persistence

**Service:** `firebaseSessionService.ts`  
**Component:** `BackupHistoryDialog`

Never lose your session — everything is saved to Firebase Firestore.

### Auto-save

The session is automatically saved to Firestore whenever significant changes occur (trades executed, settings changed).

### Manual Save / Snapshot

| Action | Description |
|--------|-------------|
| **Save Session** | Saves current state as "current_session" |
| **Create Snapshot** | Saves a named permanent checkpoint |
| **Restore Snapshot** | Load any named snapshot |
| **Auto-history** | Last 4 saves are archived automatically |
| **Restore from History** | Restore any of the last 4 auto-archives |

### What is saved

- All candles and current playback index
- All trades + journal entries
- Current open position
- Indicator settings
- Chart drawings
- Session configuration

### Local Storage Fallback

`tradeStorage.ts` also writes the session to browser `localStorage` as an additional fallback.

---

## 16. Screenshots

**Component:** `ScreenshotSaveDialog`  
**Endpoint:** `POST /api/screenshot/upload`

Capture and save the chart for trade documentation.

### Steps

1. Press the screenshot button in `ChartToolbar`
2. Chart canvas is captured as a PNG
3. `ScreenshotSaveDialog` opens — enter a filename
4. Choose: **Upload to Google Drive** or **Download locally**

### Google Drive upload

- File is uploaded to the configured Drive folder
- A shareable link is returned and can be copied
- Useful for attaching to trade journals or reviews

---

## 17. Live Trading

**Component:** `LiveTradingPanel`  
**Routes:** `/api/live/*`

Connect to your real Dhan account for live order execution.

> **Requires:** Valid `DHAN_ACCESS_TOKEN` and `DHAN_CLIENT_ID` in backend `.env`

### Features

| Feature | Description |
|---------|-------------|
| Real-time price | WebSocket tick feed via Dhan Market Feed |
| Live positions | Fetch current account positions |
| Place order | Market or limit order to Dhan |
| ATM option lookup | Auto-find nearest expiry + ATM strike for NIFTY/BANKNIFTY |
| Option chain display | Live LTP for ATM CE and PE |
| Greeks display | Option Greeks for ATM options |

### Order Parameters

| Field | Options |
|-------|---------|
| Transaction Type | `BUY`, `SELL` |
| Quantity | Number of lots |
| Order Type | `MARKET`, `LIMIT` |
| Product Type | `INTRADAY`, `CNC`, `MARGIN` |

---

## 18. Smart Exit (Order Chaser)

**Service:** `smartExit.service.ts`  
**Endpoint:** `POST /api/live/smart-exit`

An intelligent exit mechanism that ensures your stop-loss order gets filled even in fast-moving markets.

### How it works

The chaser runs asynchronously — your HTTP call returns immediately with the initial order ID, and the loop continues in the backend.

```
You provide: SL price

Step 1 — Aggressive Limit
  Place limit order at (SL_price − 0.5% buffer)
  Wait 2 seconds
  → If filled: done ✓
  → If still pending: proceed to Step 2

Step 2 — Deeper Limit
  Modify the existing order to (SL_price − 2% buffer)
  Wait 3 seconds
  → If filled: done ✓
  → If still pending: proceed to Step 3

Step 3 — Market Order
  Convert to market order
  → Guaranteed fill ✓
```

### When to use

- When you want a guaranteed SL execution without manual intervention
- Useful for fast moves where limit orders might not fill

---

## 19. Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Space` | Play / Pause playback |
| `→` (Right Arrow) | Step one candle forward |
| `←` (Left Arrow) | Step one candle backward |
| `B` | Quick BUY at current price |
| `S` | Quick SELL at current price |
| `Delete` | Delete selected drawing |
| `Ctrl+Z` / `Cmd+Z` | Undo last drawing action (up to 5) |
| `Esc` | Cancel current drawing tool |

---

## 20. Auto-Backtest Saved Configurations

**Component:** `AutoBacktestPanel`
**Service:** `autoBacktestConfigService.ts`
**Store:** `savedAutoBacktestConfigs`, `activeAutoBacktestConfigId`/`Name`, and the `*AutoBacktestConfig` actions in `autoBacktestActions.ts`

Lets you save the entire current Auto-Backtest filter setup (global settings + all 4 regimes' rules) as a named, persisted configuration — independent of any trading session — so you can build up a library of setups and switch between them.

### Distinct from Quick Presets

The existing **Quick Presets** row (Trend Follow / Range Trader / All Regimes) is a separate, hardcoded, non-editable mechanism (`AUTO_BT_PRESETS` in `autoBacktestEngine.ts`) — clicking one instantly overwrites the current config in memory only. **Saved Configurations** are user-created, editable, and persisted to Firebase Firestore (`autoBacktestConfigs` collection) — they survive a page reload and are available on any device signed into the same Firestore project.

### Actions

| Action | Behaviour |
|--------|-----------|
| **Save As...** | Opens a name prompt, then saves the current full configuration as a new entry. Becomes the "active" configuration. |
| **Save** | Overwrites the currently active configuration with the current filter values. Disabled until a configuration has been loaded or saved via Save As. |
| **Load** | Select an entry from the dropdown, click Load — replaces the entire current configuration (all regimes + global settings) with the saved one. |
| **Delete** | Select an entry, confirm, and it's removed from Firestore and the dropdown. |
| **Export** | Downloads the current in-memory Auto-Backtest configuration (all 4 regimes + global settings) as a JSON file — client-side only, no Firestore write. Includes the active saved-config name (or `unsaved-auto-bt-config`) and an `exportedAt` timestamp. Filename: `autobt-config-{name}-{date}.json`. |
| **Import** | Opens a file picker for a local JSON file — either an Export file (`{name, exportedAt, config}`) or a bare `AutoBacktestConfig` — and applies it as the live config (client-side only, no Firestore write). Fields missing from older files are filled from current defaults (top level and per regime). Detaches from the active saved configuration (so **Save** can't overwrite it); use **Save As** to persist the imported config. Files without any regime object are rejected with an error notification. |

The dropdown lists every saved configuration by name, marking the currently active one. Loading or saving as always keeps the dropdown selection in sync with the active configuration.

### Default configuration on open

When the Auto-Backtest page opens, it automatically loads a saved configuration so you don't start from the built-in defaults: the one you last loaded or saved on this machine, or — if that one no longer exists or you've never loaded one — the top of the list (most recently updated). It only does this while the current config is still the untouched built-in default; if a restored session brought its own config, or you've already edited/applied a preset, nothing is replaced.

---

## 21. Trading Charges (F&O)

**Files:** `utils/charges.ts` (calculator), `stores/chargesStore.ts` (rates + toggle), `services/chargesSettingsService.ts` (Firestore), `components/ChargesSettingsPanel.tsx` (drawer)

See P&L after Indian F&O costs. **Off by default** — turn it on with the **Charges** toggle.

### Charge model (futures basis)
Backtest trades record the underlying price, not option premium, so every fill's turnover is `price × quantity` and futures rates apply:

| Component | Default | Applied to |
|---|---|---|
| Brokerage | ₹20 per executed order | every fill |
| STT | 0.05% | sell-side turnover |
| Exchange txn | 0.00173% | buy + sell turnover |
| SEBI fee | ₹10 / crore | buy + sell turnover |
| IPFT | ₹0.10 / crore | buy + sell turnover |
| Stamp duty | 0.002% | buy-side turnover |
| GST | 18% | brokerage + exchange + SEBI + IPFT |

A flip fill (one order that closes a position and opens the opposite one) is charged brokerage once.

### Where it shows (when ON)
- **Trade Log** — first card becomes *Net P&L (after charges)* with `Gross − Charges`; a breakdown card shows turnover, order count, and each charge component; the positions table gains **Charges** (hover for breakdown) and **Net P&L** columns; win rate, PF, avg win/loss, and longs/shorts are computed on net P&L. CSV/JSON exports include the charges columns and summary.
- **Auto-Backtest** — the Run panel shows `Gross · Charges · Net · Turnover (orders)` for closed trades of the current run, and the *Strategy Report* counts wins, P&L and R net of each position's charges.
- **Auto-Backtest P&L Summary** — adds Gross and Charges columns; the Net column and win% use net P&L.

### Editing rates
Open the drawer from the gear in the Trade Log header, the gear on the Auto-Backtest charges row, or **Session Settings → Trading Charges → Edit rates**. Rates are **global**: they are not stored in the session or the strategy config, so restoring an old snapshot or loading a saved config doesn't change them. They are saved to localStorage plus Firestore `appSettings/charges`. **Reset to defaults** restores the table above.

Charges are a **display-time overlay**: stored trade P&L stays gross, so editing a rate updates every existing trade's charges right away.

Not yet applied in the Performance Report, Performance Dashboard, or Session Statistics, which still show gross P&L.

---

## Quick Reference — UI Layout

```
┌─────────────────────────────────────────────────────┐
│  Instrument Selector  │  Chart Toolbar               │
├─────────────────────────────────────────────────────┤
│                                                     │
│              Advanced Chart (Primary)               │
│         [Candlesticks + Indicators + Drawings]      │
│                                                     │
├─────────────────────────────────────────────────────┤
│  (Optional) Advanced Chart (Secondary Timeframe)   │
├─────────────────────────────────────────────────────┤
│         Playback Controls  │  Session Stats         │
├────────────────┬────────────────────────────────────┤
│  Trading Panel │  Position Overlay                  │
└────────────────┴────────────────────────────────────┘
```

Full-page overlays (open on demand, `absolute inset-0`, stacked by z-index):
- Trade History (`z-[105]`)
- Performance Analytics Dashboard (`z-[110]`, cross-session, snapshot-based)
- Auto-Backtest Panel (`z-[110]`, portals to `document.body`)

### Cross-page navigation (`PageNavTabs`)

**Component:** `PageNavTabs.tsx` — a small pill-button switcher (Chart / Trade Log / Backtest / Dashboard / Structure / Candles) rendered in the header of every full-page view **and** in the chart page's bottom controls bar, so any of the five pages is reachable directly from any other — not just back to the chart.

- **State:** `App.tsx` owns a single `activePage: ActivePage` plus a `visitedPages: Set<ActivePage>` (`'chart'` always included). `navigateTo(page)` sets both.
- **Mount-once, hide-don't-unmount:** a page's component only mounts the first time it's visited (`visitedPages.has(page)`), then stays mounted — visibility toggles via a wrapping `style={{ display: activePage === page ? undefined : 'none' }}` instead of conditional `&&` rendering. This means **scroll position, expanded rows, search text, filter selections, and the active sub-tab are preserved** when navigating away and back, instead of resetting on every open (e.g. Trade History's expanded position row, the Performance Dashboard's Detailed Log search box and Dashboard/Entry Analytics/Detailed Log sub-tab, snapshot data already fetched from Firestore).
- **Exception — portaled components:** `AutoBacktestPanel` renders via `createPortal(..., document.body)`, so a hiding wrapper `<div>` around it in `App.tsx`'s tree has **no effect** — its own root element must carry the hide/show logic. It takes a `hidden?: boolean` prop for this; don't try to hide a portaled component from the caller's side.
- **Check when adding a new full-page view:** give it an `ActivePage` entry, an `onNavigate` prop, embed `<PageNavTabs active="yourPage" onNavigate={onNavigate} />` in its header, and mount it in `App.tsx` following the same `visitedPages.has(...)` + hidden-style pattern (or the `hidden` prop pattern if it's portal-based).

Dialogs (open on demand, floating modal):
- Trade Journal
- Trade Exit Confirmation
- Performance Report (current session)
- Options Backtest (Dhan API)
- Backup History
- Screenshot Save

---

**Last Updated:** 2026-10-06 (Added Trading Charges (F&O): optional gross/charges/net P&L in the Trade Log and Auto-Backtest, with editable global rates)

**Previously:** 2026-07-28 (Added a Date Range control to the Auto-Backtest Panel header so the loaded date span can be changed without leaving that page; extracted the shared `sessionStore.reloadCandlesWithRange()` action so it and the Chart page's Data Settings panel stay in sync)
