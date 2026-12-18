import { useEffect } from 'react';
import { useSessionStore } from '../stores/sessionStore';
import { useChartReviewStore } from '../stores/chartReviewStore';
import { useNotificationStore } from '../stores/notificationStore';

// Keeps an open chart review in step with the settings it was built from. A review whose source
// page passed a ReviewSource (today: Candle Statistics → Double tops & bottoms) is rebuilt when
// the settings that source depends on change, e.g. Session Settings → Double Sharp Base edited
// from the Chart page. Reviews without a source (Candle list, Strategy Report) are never touched.
//
// Cost: nothing unless a review with a source is open AND one of its settings changed; then one
// rebuild, debounced so typing a number doesn't run one per keystroke. The Candle Stats page
// itself stays frozen while hidden.
//
// Mounted by ChartReviewNavigator (chart page only), so settings changed on another page are
// picked up on return to the chart.

const DEBOUNCE_MS = 300;

export function useReviewSourceRefresh(): void {
  const config = useSessionStore(s => s.autoBacktestConfig);
  const active = useChartReviewStore(s => s.active);
  const source = useChartReviewStore(s => s.source);
  const sourceKey = useChartReviewStore(s => s.sourceKey);

  useEffect(() => {
    if (!active || !source) return;
    const cfg = config as unknown as Record<string, unknown>;
    const key = source.keyOf(cfg);
    if (key === sourceKey) return;
    const t = setTimeout(() => {
      const review = useChartReviewStore.getState();
      const session = useSessionStore.getState();
      // Series guard: a different series loaded under the review — the navigator ends it.
      if (!review.active || review.source !== source || review.seriesKey !== (session.candles[0]?.timestamp ?? null)) return;
      // Only candles already revealed — a rebuild never advances replay.
      const items = source.rebuild(cfg).filter(it => it.index <= session.currentIndex
        && session.candles[it.index]?.timestamp === it.timestamp);
      if (items.length === 0) {
        review.replaceItems(null, key);
        useNotificationStore.getState().notify('No patterns match the new settings — the review keeps its previous list.', 'info');
        return;
      }
      review.replaceItems(items, key);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [active, source, sourceKey, config]);
}
