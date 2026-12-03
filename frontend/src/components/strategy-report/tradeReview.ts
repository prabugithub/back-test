import { useSessionStore } from '../../stores/sessionStore';
import { useNotificationStore } from '../../stores/notificationStore';
import { useChartReviewStore, type ReviewItem, type ReviewOverlay } from '../../stores/chartReviewStore';
import type { Candle } from '../../types';
import { type ReportTrade, fmtMoney, fmtR } from '../../utils/strategyReport';

// Strategy Report → chart review (stores/chartReviewStore + ChartReviewNavigator): step through
// a list of backtest trades on the chart. Each stop is the trade's entry candle; the overlay
// marks entry, peak (attachExcursions' best bar) and exit, plus the initial SL level.
// UI-only: reads candles / replay bar, never writes the session.

const toSec = (ts: number) => (ts > 1e11 ? Math.round(ts / 1000) : ts);

function indexAtOrBefore(candles: Candle[], tsSec: number): number {
  let lo = 0, hi = candles.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].timestamp <= tsSec) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function overlayFor(t: ReportTrade, candles: Candle[], ei: number): ReviewOverlay {
  const long = t.direction === 'Long';
  const sign = long ? 1 : -1;
  const xi = indexAtOrBefore(candles, toSec(t.exitTs));
  const exitTs = xi >= ei ? candles[xi].timestamp : candles[ei].timestamp;
  const marks: NonNullable<ReviewOverlay['marks']> = [
    { time: candles[ei].timestamp, price: t.entryPrice, label: `${long ? 'L' : 'S'} entry`, above: !long, color: '#4f46e5' },
  ];
  if (t.mfePts !== null && t.mfePts > 0 && t.barsToPeak !== null && candles[ei + t.barsToPeak]) {
    marks.push({
      time: candles[ei + t.barsToPeak].timestamp, price: t.entryPrice + sign * t.mfePts,
      label: `peak ${fmtR(t.mfeR)}`, above: long, color: '#d97706',
    });
  }
  if (t.exitPrice !== null && xi >= ei) {
    marks.push({
      time: exitTs, price: t.exitPrice, label: `exit ${fmtR(t.finalR)}`, above: long,
      color: t.grossPnl > 0 ? '#16a34a' : '#dc2626',
    });
  }
  return {
    marks,
    line: { from: candles[ei].timestamp, to: exitTs, price: t.entryPrice, label: 'entry', color: '#4f46e5', faint: true },
    lines: t.riskPts !== null
      ? [{ from: candles[ei].timestamp, to: exitTs, price: t.entryPrice - sign * t.riskPts, label: 'initial SL', color: '#dc2626', faint: true }]
      : [],
  };
}

function labelFor(t: ReportTrade): string {
  const given = t.givebackRs ? ` · gave back ${fmtMoney(-t.givebackRs)}` : '';
  return `${t.direction} · peak ${fmtR(t.mfeR)} → final ${fmtR(t.finalR)} (${fmtMoney(t.grossPnl)})${given} · exit ${t.exitRule}`;
}

/**
 * Start a chart review over `rows` (newest entry first), positioned on `startId` (or the first).
 * Trades whose entry is past the replay bar, or whose candles aren't loaded, are skipped.
 * Returns false when nothing could be reviewed.
 */
export function startTradeReview(rows: ReportTrade[], startId: string | null, navigate: () => void): boolean {
  const { candles, currentIndex } = useSessionStore.getState();
  const notify = useNotificationStore.getState().notify;
  const sorted = [...rows].sort((a, b) => b.entryTs - a.entryTs);
  const items: (ReviewItem & { id: string })[] = [];
  let hidden = 0;
  for (const t of sorted) {
    const ei = indexAtOrBefore(candles, t.entryTsSec);
    if (ei < 0) continue;
    if (ei > currentIndex) { hidden++; continue; }
    items.push({ id: t.id, index: ei, timestamp: candles[ei].timestamp, label: labelFor(t), overlay: overlayFor(t, candles, ei) });
  }
  if (items.length === 0) {
    notify('None of these trades are on the loaded chart (or they are after the replay bar).', 'info');
    return false;
  }
  if (hidden > 0) notify(`${hidden} trade(s) after the replay bar were left out of the review.`, 'info');
  const pos = Math.max(0, items.findIndex(i => i.id === startId));
  useChartReviewStore.getState().start(items, pos, 'backtest', candles[0]?.timestamp ?? null);
  navigate();
  return true;
}
