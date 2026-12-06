import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, CornerUpLeft, X } from 'lucide-react';
import { useSessionStore } from '../stores/sessionStore';
import { useNotificationStore } from '../stores/notificationStore';
import { tallyVerdicts, useChartReviewStore, type Verdict } from '../stores/chartReviewStore';
import { formatTimestamp } from '../utils/formatters';
import { useReviewSourceRefresh } from '../hooks/useReviewSourceRefresh';
import type { ActivePage } from './PageNavTabs';

// Floating bar on the chart page while a chart review is active (stores/chartReviewStore.ts).
// Steps through the review list, centring + highlighting each candle, and records ✓ / ✗.
//
// Keys (chosen to avoid playback/trading shortcuts — arrows, Space, B, S, Q, Esc are taken):
//   [  previous      ]  next      \  back to the source page
//   1  ✓ and next    2  ✗ and next    0  clear verdict
//
// Mounted by App.tsx only while the chart page is showing, so a return from the stats page
// re-runs the centre/highlight effect on mount.

interface Props { onNavigate: (page: ActivePage) => void }

export function ChartReviewNavigator({ onNavigate }: Props) {
  const candles = useSessionStore(s => s.candles);
  const currentIndex = useSessionStore(s => s.currentIndex);
  const { active, items, pos, returnPage, verdicts, go, next, prev, mark, stop } = useChartReviewStore();
  const item = active ? items[pos] : undefined;
  const [posText, setPosText] = useState<string | null>(null);
  // Rebuilds a review that carries a ReviewSource when its settings change (e.g. Double Sharp Base).
  useReviewSourceRefresh();

  // Centre + highlight the current candle. Guard against the series having changed under the
  // review (timeframe switch / reload) — the stored index would point at a different candle.
  // Runs only when the item changes (or on mount, i.e. on return to the chart page) — not on
  // every replay step, so playing the chart during a review doesn't keep yanking the view back.
  useEffect(() => {
    if (!item) return;
    const s = useSessionStore.getState();
    const c = s.candles[item.index];
    if (!c || c.timestamp !== item.timestamp || item.index > s.currentIndex) return;
    s.scrollToTime(c.timestamp);
    s.highlightCandle(c.timestamp);
  }, [item]);

  // Series guard: a timeframe switch / reload re-indexes candles, so the stored indices no
  // longer point at the reviewed candles.
  useEffect(() => {
    if (!item) return;
    const c = candles[item.index];
    if (!c || c.timestamp !== item.timestamp) {
      stop();
      useNotificationStore.getState().notify('Chart review ended — the candle data changed.', 'info');
    }
  }, [candles, item, stop]);

  const tally = useMemo(() => tallyVerdicts(verdicts, items.map(i => i.timestamp)), [verdicts, items]);

  const verdictAndNext = (v: Verdict) => {
    mark(v);
    if (pos < items.length - 1) next();
  };
  const backToSource = () => {
    const ts = item?.timestamp;
    onNavigate(returnPage);
    if (ts !== undefined) {
      // The source page is display:none until the navigation renders — scroll after it shows.
      setTimeout(() => document.getElementById(`review-row-${ts}`)?.scrollIntoView({ block: 'center' }), 60);
    }
  };
  const end = () => {
    stop();
    useSessionStore.getState().highlightCandle(null);
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === '[') prev();
      else if (k === ']') next();
      else if (k === '\\') backToSource();
      else if (k === '1') verdictAndNext('good');
      else if (k === '2') verdictAndNext('bad');
      else if (k === '0') mark(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!item) return null;
  const v = verdicts[item.timestamp];
  const hidden = item.index > currentIndex;
  const btn = 'p-1 rounded hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent';

  const commitPos = () => {
    if (posText !== null) {
      const n = Number(posText);
      if (Number.isFinite(n)) go(Math.floor(n) - 1);
    }
    setPosText(null);
  };

  return (
    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[95] flex items-center gap-2 px-2 py-1.5 bg-white/95 border border-indigo-200 shadow-lg rounded-lg text-xs font-sans w-[820px] max-w-[95%]">
      <button className={`${btn} shrink-0`} onClick={prev} disabled={pos === 0} title="Previous  ( [ )"><ChevronLeft size={16} /></button>
      <span className="font-mono whitespace-nowrap shrink-0 w-[92px]">
        <input
          className="w-12 px-1 py-0.5 border border-slate-200 rounded text-center"
          value={posText ?? String(pos + 1)}
          onChange={e => setPosText(e.target.value)}
          onBlur={commitPos}
          onKeyDown={e => { if (e.key === 'Enter') { commitPos(); (e.target as HTMLInputElement).blur(); } }}
          title="Type a number and press Enter to jump"
        />
        <span className="text-slate-500"> / {items.length}</span>
      </span>
      <button className={`${btn} shrink-0`} onClick={next} disabled={pos === items.length - 1} title="Next  ( ] )"><ChevronRight size={16} /></button>

      <div className="w-px h-5 bg-slate-200 shrink-0" />
      <div className="flex-1 min-w-0 truncate">
        <span className="font-semibold text-slate-700">{formatTimestamp(item.timestamp)}</span>
        <span className="text-slate-500"> · {item.label}</span>
        {hidden && <span className="ml-1 text-amber-600">(after replay bar — not shown)</span>}
      </div>

      <div className="w-px h-5 bg-slate-200 shrink-0" />
      <button
        onClick={() => (v === 'good' ? mark(null) : verdictAndNext('good'))}
        className={`shrink-0 px-1.5 py-0.5 rounded border inline-flex items-center gap-0.5 ${v === 'good' ? 'bg-green-600 text-white border-green-600' : 'text-green-700 border-green-300 hover:bg-green-50'}`}
        title="Good pattern, then next  ( 1 ) — click again to clear"
      ><Check size={13} /></button>
      <button
        onClick={() => (v === 'bad' ? mark(null) : verdictAndNext('bad'))}
        className={`shrink-0 px-1.5 py-0.5 rounded border inline-flex items-center gap-0.5 ${v === 'bad' ? 'bg-red-600 text-white border-red-600' : 'text-red-700 border-red-300 hover:bg-red-50'}`}
        title="Bad pattern, then next  ( 2 ) — click again to clear"
      ><X size={13} /></button>
      <span className="whitespace-nowrap font-mono shrink-0 w-[150px] text-right" title="Verdicts in this review">
        <span className="text-green-700">✓{tally.good}</span> <span className="text-red-700">✗{tally.bad}</span>
        <span className="text-slate-400"> · {items.length - tally.good - tally.bad} left</span>
      </span>

      <div className="w-px h-5 bg-slate-200 shrink-0" />
      <button onClick={backToSource} className="shrink-0 px-2 py-0.5 rounded bg-indigo-600 text-white hover:bg-indigo-700 inline-flex items-center gap-1 whitespace-nowrap" title="Back to the list  ( \ )">
        <CornerUpLeft size={13} /> Back to stats
      </button>
      <button className={`${btn} shrink-0`} onClick={end} title="End review (verdicts are kept)"><X size={15} /></button>
    </div>
  );
}
