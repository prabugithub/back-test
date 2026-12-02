// Structure label per bar (CTX_UP / CTX_DOWN / CTX_RANGE / CTX_NONE) for the Candle Statistics
// page, computed off the main thread. The full-history structure timeline takes ~1 s on 70k–200k
// bars; the page only needs each state's `broad`, so a Web Worker (structureCtx.worker.ts) runs the
// same getStructureTimeline with the same config and returns a Uint8Array.
//
// Results are cached per candles array + structure-params key (the main-thread timeline cache's
// key), so a prewarm on data load (App.tsx) is reused when the Candles tab opens.

import type { Candle } from '../../types';
import { pivotOptionsFrom } from '../indicators';
import { getStructureTimeline, resolveStructureParams, type StructureConfig } from '../marketStructure';
import { paramsKey } from '../marketStructure/params';
import { CTX_DOWN, CTX_NONE, CTX_RANGE, CTX_UP } from './stats';

type Cfg = Partial<StructureConfig>;
const FIELDS = 6; // timestamp, open, high, low, close, volume

/** Same mapping as computeCandleMetrics (stats.ts) applies to StructureState.broad. */
export function computeStructureCtx(candles: Candle[], config: Cfg): Uint8Array {
  const states = getStructureTimeline(candles, config);
  const ctx = new Uint8Array(candles.length);
  for (let i = 0; i < candles.length; i++) {
    const s = states[i];
    ctx[i] = !s ? CTX_NONE : s.broad === 'up' ? CTX_UP : s.broad === 'down' ? CTX_DOWN : CTX_RANGE;
  }
  return ctx;
}

export function packCandles(candles: readonly Candle[]): Float64Array {
  const a = new Float64Array(candles.length * FIELDS);
  for (let i = 0, o = 0; i < candles.length; i++, o += FIELDS) {
    const c = candles[i];
    a[o] = c.timestamp; a[o + 1] = c.open; a[o + 2] = c.high; a[o + 3] = c.low; a[o + 4] = c.close; a[o + 5] = c.volume;
  }
  return a;
}

export function unpackCandles(a: Float64Array): Candle[] {
  const out: Candle[] = new Array(a.length / FIELDS);
  for (let i = 0, o = 0; i < out.length; i++, o += FIELDS) {
    out[i] = { timestamp: a[o], open: a[o + 1], high: a[o + 2], low: a[o + 3], close: a[o + 4], volume: a[o + 5] };
  }
  return out;
}

/** Only the config fields the structure timeline reads — keeps the worker message small and cloneable. */
function structureFields(config: Cfg): Cfg {
  const out: Record<string, unknown> = {};
  for (const k of [
    'structureMaxPivots', 'structureMinSwings', 'structureBreakFrac', 'structureStairsMaxDepth', 'structureStairsMaxTime',
    'structureAmpRatio', 'structureTightFrac', 'structureWedgeConvergence', 'structureEscapeFrac',
    'minPivotGapBars', 'pivotSwingBreakBars',
  ] as const) if (config[k] !== undefined) out[k] = config[k];
  return out as Cfg;
}

export function structureCtxKey(config: Cfg): string {
  return paramsKey(resolveStructureParams(config), pivotOptionsFrom(config));
}

// ── Worker plumbing ──
let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, { resolve: (c: Uint8Array) => void; reject: (e: unknown) => void }>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./structureCtx.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<{ id: number; ctx?: Uint8Array; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ctx) p.resolve(e.data.ctx); else p.reject(new Error(e.data.error ?? 'structure worker failed'));
  };
  worker.onerror = (err) => {
    // Worker failed to load or crashed: fail everything in flight (callers fall back to the main thread).
    console.error('Structure ctx worker error:', err);
    workerBroken = true;
    worker?.terminate();
    worker = null;
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  return worker;
}

function runInWorker(candles: Candle[], config: Cfg): Promise<Uint8Array> {
  const w = getWorker();
  if (!w) return Promise.resolve(computeStructureCtx(candles, config));
  const id = nextId++;
  const ohlc = packCandles(candles);
  const p = new Promise<Uint8Array>((resolve, reject) => pending.set(id, { resolve, reject }));
  w.postMessage({ id, ohlc, config: structureFields(config) }, [ohlc.buffer]);
  return p.catch(() => computeStructureCtx(candles, config));
}

const cache = new WeakMap<Candle[], Map<string, Promise<Uint8Array>>>();

/** Structure label per bar for `candles` under `config`. Shared, cached request per candles + params. */
export function getStructureCtx(candles: Candle[], config: Cfg): Promise<Uint8Array> {
  const key = structureCtxKey(config);
  let byKey = cache.get(candles);
  if (!byKey) cache.set(candles, (byKey = new Map()));
  let p = byKey.get(key);
  if (!p) {
    p = runInWorker(candles, config);
    byKey.set(key, p);
  }
  return p;
}

/** Fire-and-forget: start the background pass so the Candles tab finds it ready. */
export function prewarmStructureCtx(candles: Candle[], config: Cfg): void {
  if (candles.length === 0) return;
  getStructureCtx(candles, config).catch(() => { /* surfaced when the page asks */ });
}
