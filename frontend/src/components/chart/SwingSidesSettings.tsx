// Settings dropdown for the Swing Sides overlay, shown in the chart toolbar while the
// indicator is on. Edits only useSwingSidesSettings (display-only, localStorage).

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useSwingSidesSettings } from '../../stores/swingSidesSettings';
import type { SwingSidesParams } from '../../utils/swingSides';

type NumKey = { [K in keyof SwingSidesParams]: SwingSidesParams[K] extends number ? K : never }[keyof SwingSidesParams];

interface Field { key: NumKey; label: string; title: string; step: number; int?: boolean; max?: number }

const GROUPS: Array<{ name: string; hint?: string; fields: Field[] }> = [
  {
    name: 'Size',
    fields: [
      { key: 'minLeftPct', label: 'Left % ≥', title: 'Minimum left-side move %', step: 0.1 },
      { key: 'minRightPct', label: 'Right % ≥', title: 'Minimum right-side move %', step: 0.1 },
      { key: 'confirmPct', label: 'Confirm %', title: 'Right side must move this % before the swing is confirmed; until then it is drawn dashed as forming', step: 0.1 },
      { key: 'maxBars', label: 'Max bars', title: 'Cap on bars each side may span (0 = no cap)', step: 10, int: true },
    ],
  },
  {
    name: 'Candles',
    fields: [
      { key: 'minLeftBars', label: 'Left bars ≥', title: 'Minimum candles from left-side start to the reversal point', step: 1, int: true },
      { key: 'minRightBars', label: 'Right bars ≥', title: 'Minimum candles from the reversal point to right-side end', step: 1, int: true },
    ],
  },
  {
    name: 'Slope & angle',
    hint: 'Slope = side % ÷ bars. Angle compares move per bar with the side\'s own average candle size: 45° = each bar moves one full candle (clean, no overlap). Apex angle small = sharp, large = flat; clean on both sides ≈ 90°.',
    fields: [
      { key: 'minLeftSlope', label: 'Left %/bar ≥', title: 'Minimum left-side slope, % per bar', step: 0.01 },
      { key: 'maxLeftSlope', label: 'Left %/bar ≤', title: 'Maximum left-side slope, % per bar (0 = no limit)', step: 0.01 },
      { key: 'minRightSlope', label: 'Right %/bar ≥', title: 'Minimum right-side slope, % per bar', step: 0.01 },
      { key: 'maxRightSlope', label: 'Right %/bar ≤', title: 'Maximum right-side slope, % per bar (0 = no limit)', step: 0.01 },
      { key: 'minApexAngle', label: 'Apex ° ≥', title: 'Minimum apex angle in degrees (raise to keep only flatter swings)', step: 5, max: 180 },
      { key: 'maxApexAngle', label: 'Apex ° ≤', title: 'Maximum apex angle in degrees (lower to keep only sharper swings)', step: 5, max: 180 },
    ],
  },
  {
    name: 'Reversal quality',
    hint: 'Wick = rejection wick of the reversal candle, % of its range. Push = how far the close K bars later is from the reversal price, %. Break = a candle within K bars closes beyond the reversal candle\'s low (high for a swing low).',
    fields: [
      { key: 'minWickPct', label: 'Wick % ≥', title: 'Minimum rejection wick on the reversal candle, % of its range', step: 5, max: 100 },
      { key: 'minPushPct', label: 'Push % ≥', title: 'Minimum move away from the reversal point after K bars, %', step: 0.1 },
      { key: 'reversalBars', label: 'K bars', title: 'Bars after the reversal point for push and break (minimum 1)', step: 1, int: true },
    ],
  },
];

export function SwingSidesSettings() {
  const params = useSwingSidesSettings((s) => s.params);
  const setParams = useSwingSidesSettings((s) => s.setParams);
  const reset = useSwingSidesSettings((s) => s.reset);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="relative border-l pl-3" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-2 py-1 bg-amber-50 border border-amber-200 rounded text-xs font-medium text-amber-700 hover:bg-amber-100"
        title="Swing Sides settings"
      >
        Swing Sides <ChevronDown size={12} />
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-1 bg-white border rounded-lg shadow-lg p-3 z-[100] w-[340px] space-y-3">
          {GROUPS.map((g) => (
            <div key={g.name}>
              <div className="text-[11px] font-semibold text-gray-700 mb-1">{g.name}</div>
              {g.hint && <div className="text-[10px] text-gray-500 mb-1">{g.hint}</div>}
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                {g.fields.map((f) => (
                  <label key={f.key} className="flex items-center justify-between gap-1 text-[11px] text-gray-600" title={f.title}>
                    {f.label}
                    <input
                      type="number"
                      value={params[f.key]}
                      step={f.step}
                      min={0}
                      max={f.max}
                      onChange={(e) => {
                        let v = Number(e.target.value);
                        if (!Number.isFinite(v) || v < 0) return;
                        if (f.max !== undefined) v = Math.min(v, f.max);
                        if (f.int) v = Math.round(v);
                        setParams({ [f.key]: v } as Partial<SwingSidesParams>);
                      }}
                      className="w-16 px-1 py-0.5 border rounded text-[11px]"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}

          <div className="flex items-center gap-3 border-t pt-2">
            <select
              value={params.kinds}
              onChange={(e) => setParams({ kinds: e.target.value as SwingSidesParams['kinds'] })}
              className="text-[11px] border rounded px-1 py-0.5"
              title="Which swings to show"
            >
              <option value="both">Highs + lows</option>
              <option value="high">Highs</option>
              <option value="low">Lows</option>
            </select>
            <label className="flex items-center gap-1 text-[11px] text-gray-600" title="Require a candle within K bars to close beyond the reversal candle's low (high for a swing low)">
              <input
                type="checkbox"
                checked={params.requireBreak}
                onChange={(e) => setParams({ requireBreak: e.target.checked })}
              />
              Break
            </label>
            <label className="flex items-center gap-1 text-[11px] text-gray-600" title="Show swings whose right side has not passed the filters yet but can still grow">
              <input
                type="checkbox"
                checked={params.includeUnconfirmed}
                onChange={(e) => setParams({ includeUnconfirmed: e.target.checked })}
              />
              Forming
            </label>
            <button onClick={reset} className="ml-auto text-[11px] text-gray-500 hover:text-gray-800 underline">
              Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
