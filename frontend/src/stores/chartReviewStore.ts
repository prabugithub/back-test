import { create } from 'zustand';
import type { ActivePage } from '../components/PageNavTabs';

// Chart review — step through a list of candles (e.g. a Candle Stats search result) on the
// chart without bouncing between tabs, and mark each one ✓ / ✗ while verifying.
//
// UI-only state: never read by the engine, never persisted to Firestore. Verdicts are kept in
// memory keyed by candle TIMESTAMP (not index) so they survive re-filtering / re-sorting the
// source list; they are cleared when a different candle series is loaded (see
// ChartReviewNavigator's series guard).

export type Verdict = 'good' | 'bad';

export interface ReviewItem {
  /** Index into sessionStore.candles at the time the review started. */
  index: number;
  /** Candle timestamp — used to validate the index still points at the same candle. */
  timestamp: number;
  /** One-line description shown in the navigator bar. */
  label: string;
  /** Optional drawings shown on the chart while this item is under review. */
  overlay?: ReviewOverlay;
}

/** Chart drawings for one review item. Times are candle timestamps; anything outside the
 *  revealed candles is clipped (a mark whose candle is not revealed is skipped). */
export interface ReviewOverlay {
  /** Point markers on a candle's high (above) or low (below). `faint` = context (e.g. a
   *  sibling pattern), drawn smaller and translucent. */
  marks?: { time: number; price: number; label: string; above: boolean; color: string; faint?: boolean }[];
  /** Horizontal level from one candle to another (e.g. a neckline). */
  line?: ReviewLine;
  /** Extra levels, e.g. the necklines of sibling patterns (usually `faint`). */
  lines?: ReviewLine[];
}

export interface ReviewLine { from: number; to: number; price: number; label: string; color: string; faint?: boolean }

interface ChartReviewState {
  active: boolean;
  items: ReviewItem[];
  pos: number;
  /** Page the review was launched from — "Back to stats" returns here. */
  returnPage: ActivePage;
  /** First candle timestamp of the series the review was built on (series guard). */
  seriesKey: number | null;
  verdicts: Record<number, Verdict>;

  start: (items: ReviewItem[], pos: number, returnPage: ActivePage, seriesKey: number | null) => void;
  go: (pos: number) => void;
  next: () => void;
  prev: () => void;
  /** Set (or clear, with null) the verdict of the current item. */
  mark: (v: Verdict | null) => void;
  stop: () => void;
  clearVerdicts: () => void;
}

export const useChartReviewStore = create<ChartReviewState>((set, get) => ({
  active: false,
  items: [],
  pos: 0,
  returnPage: 'chart',
  seriesKey: null,
  verdicts: {},

  start: (items, pos, returnPage, seriesKey) => {
    if (items.length === 0) return;
    // A different series makes old timestamp-keyed verdicts meaningless.
    const verdicts = get().seriesKey === seriesKey ? get().verdicts : {};
    set({ active: true, items, pos: Math.min(Math.max(0, pos), items.length - 1), returnPage, seriesKey, verdicts });
  },
  go: (pos) => {
    const { items } = get();
    if (items.length === 0) return;
    set({ pos: Math.min(Math.max(0, pos), items.length - 1) });
  },
  next: () => get().go(get().pos + 1),
  prev: () => get().go(get().pos - 1),
  mark: (v) => {
    const { items, pos, verdicts } = get();
    const it = items[pos];
    if (!it) return;
    const nextVerdicts = { ...verdicts };
    if (v === null) delete nextVerdicts[it.timestamp];
    else nextVerdicts[it.timestamp] = v;
    set({ verdicts: nextVerdicts });
  },
  stop: () => set({ active: false }),
  clearVerdicts: () => set({ verdicts: {} }),
}));

/** ✓ / ✗ tally over a list of timestamps. */
export function tallyVerdicts(verdicts: Record<number, Verdict>, timestamps: number[]): { good: number; bad: number } {
  let good = 0, bad = 0;
  for (const t of timestamps) {
    const v = verdicts[t];
    if (v === 'good') good++; else if (v === 'bad') bad++;
  }
  return { good, bad };
}
