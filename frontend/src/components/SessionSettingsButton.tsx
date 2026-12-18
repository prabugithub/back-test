import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import { useSessionStore } from '../stores/sessionStore';
import type { AutoBacktestConfig } from '../utils/autoBacktestEngine';
import { SessionSettingsPanel } from './autobacktest-visuals/SessionSettingsPanel';
import { ChargesSettingsPanel } from './ChargesSettingsPanel';

/** Self-contained "Session Settings" button + drawer for pages outside the Backtest tab
 * (Chart, Candles). Edits the same store `autoBacktestConfig` the Backtest tab uses, so a
 * change here is seen everywhere (pivots, structure, candle stats) without a reload. */
export function SessionSettingsButton() {
  const config = useSessionStore(s => s.autoBacktestConfig);
  const [isOpen, setIsOpen] = useState(false);
  const [isChargesOpen, setIsChargesOpen] = useState(false);

  // Read the latest config at write time so rapid edits never merge onto a stale copy.
  const onChange = (patch: Partial<AutoBacktestConfig>) => {
    const { autoBacktestConfig, setAutoBacktestConfig } = useSessionStore.getState();
    setAutoBacktestConfig({ ...autoBacktestConfig, ...patch });
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        title="Session Settings"
        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 hover:border-slate-300 transition-all duration-150 active:scale-95 whitespace-nowrap"
      >
        <Settings2 size={14} />
        <span className="hidden xl:inline">Session Settings</span>
      </button>
      <SessionSettingsPanel
        config={config}
        onChange={onChange}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onOpenCharges={() => setIsChargesOpen(true)}
      />
      <ChargesSettingsPanel isOpen={isChargesOpen} onClose={() => setIsChargesOpen(false)} />
    </>
  );
}
