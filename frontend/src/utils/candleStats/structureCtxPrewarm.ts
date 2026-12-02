// Starts the Candle Statistics structure pass (structureCtx.ts, in a Web Worker) in the background
// after data loads or structure settings change, so the Candles tab finds it ready. Subscribes to
// the store directly (no React re-renders). Skipped in live mode, where candles change every tick.

import { useSessionStore } from '../../stores/sessionStore';
import { prewarmStructureCtx } from './structureCtx';

const DEBOUNCE_MS = 1000;

/** Call once (App mount). Returns the unsubscribe / cleanup. */
export function startStructureCtxPrewarm(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { candles, autoBacktestConfig, isLiveMode } = useSessionStore.getState();
      if (!isLiveMode && candles.length > 0) prewarmStructureCtx(candles, autoBacktestConfig);
    }, DEBOUNCE_MS);
  };
  const unsub = useSessionStore.subscribe((s, prev) => {
    if (s.candles !== prev.candles || s.autoBacktestConfig !== prev.autoBacktestConfig || s.isLiveMode !== prev.isLiveMode) schedule();
  });
  schedule();
  return () => { clearTimeout(timer); unsub(); };
}
