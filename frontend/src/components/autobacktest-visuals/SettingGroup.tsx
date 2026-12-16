import type { ReactNode } from 'react';

// A titled group of settings inside a Session Settings card: coloured dot + heading, a live
// plain-English sentence built from the current values, then the fields in two columns.

interface SettingGroupProps {
  title: string;
  color: string;
  /** What these values mean right now, e.g. "Two bottoms 10–200 bars apart". */
  summary?: ReactNode;
  children: ReactNode;
}

export function SettingGroup({ title, color, summary, children }: SettingGroupProps) {
  return (
    <div className="mt-2 first:mt-0">
      <div className="flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <span className="text-[10px] font-semibold uppercase tracking-wide" style={{ color }}>{title}</span>
      </div>
      {summary && <p className="text-[10px] text-gray-400 mt-0.5 mb-1 leading-snug">{summary}</p>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">{children}</div>
    </div>
  );
}

