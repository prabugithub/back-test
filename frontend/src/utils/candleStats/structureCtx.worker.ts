// Web Worker for the Candle Statistics structure labels (see structureCtx.ts).
// Receives packed candles + structure config, posts back a Uint8Array of CTX_* codes per bar.

import type { StructureConfig } from '../marketStructure';
import { computeStructureCtx, unpackCandles } from './structureCtx';

interface WorkerInput { id: number; ohlc: Float64Array; config: Partial<StructureConfig> }

addEventListener('message', (e: MessageEvent<WorkerInput>) => {
  const { id, ohlc, config } = e.data;
  try {
    const ctx = computeStructureCtx(unpackCandles(ohlc), config);
    postMessage({ id, ctx }, { transfer: [ctx.buffer] });
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
