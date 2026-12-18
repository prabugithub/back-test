// Settings for the Swing Sides chart overlay (Indicators → Swing Sides).
// Display-only: kept in its own small store, persisted to localStorage, never read by the
// backtest engine and not part of the Firestore session.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_SWING_SIDES_PARAMS, type SwingSidesParams } from '../utils/swingSides';

interface SwingSidesSettingsState {
  params: SwingSidesParams;
  setParams: (patch: Partial<SwingSidesParams>) => void;
  reset: () => void;
}

export const useSwingSidesSettings = create<SwingSidesSettingsState>()(
  persist(
    (set) => ({
      params: DEFAULT_SWING_SIDES_PARAMS,
      setParams: (patch) => set((s) => ({ params: { ...s.params, ...patch } })),
      reset: () => set({ params: DEFAULT_SWING_SIDES_PARAMS }),
    }),
    {
      name: 'swing-sides-settings',
      merge: (persisted, current) => ({
        ...current,
        // Keep only known keys, so settings removed in a later version (e.g. minPushAtr) drop out.
        params: Object.fromEntries(
          Object.entries(DEFAULT_SWING_SIDES_PARAMS).map(([k, v]) => {
            const saved = (persisted as Partial<SwingSidesSettingsState>)?.params as Record<string, unknown> | undefined;
            return [k, saved && typeof saved[k] === typeof v ? saved[k] : v];
          }),
        ) as unknown as SwingSidesParams,
      }),
    },
  ),
);
