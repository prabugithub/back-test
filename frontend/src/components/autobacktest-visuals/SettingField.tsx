// One numeric setting row for Session Settings cards: label (with tooltip), optional coloured
// marker badge that matches the same marker on the card's diagram, and the number input.
// Hover / focus reports the row to its card so the diagram can highlight the matching part.

export interface SettingFieldProps {
  label: string;
  tip: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  /** Badge text, e.g. "A1" — the same text is drawn next to this setting on the diagram. */
  mark?: string;
  /** Badge / highlight colour (hex). */
  color?: string;
  /** True while this setting's diagram part (or this row) is hovered. */
  active?: boolean;
  onHover?: (on: boolean) => void;
  inputClassName?: string;
}

const DEFAULT_INPUT = 'w-12 px-1.5 py-1 text-xs border rounded text-center';

export function SettingField({
  label, tip, value, min, max, step, onChange, mark, color = '#6b7280', active, onHover, inputClassName = DEFAULT_INPUT,
}: SettingFieldProps) {
  return (
    <div
      className="flex items-center justify-between gap-1 rounded px-0.5 -mx-0.5 transition-colors"
      style={active ? { backgroundColor: `${color}1f` } : undefined}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      onFocus={() => onHover?.(true)}
      onBlur={() => onHover?.(false)}
    >
      <span className="flex items-center gap-1 min-w-0">
        {mark && (
          <span
            className="shrink-0 text-[8px] font-bold leading-none px-1 py-0.5 rounded text-white"
            style={{ backgroundColor: color }}
          >
            {mark}
          </span>
        )}
        <span className="text-[10px] text-gray-500 truncate" title={tip}>{label}</span>
      </span>
      <input
        type="number" min={min} max={max} step={step} value={value}
        onChange={e => onChange(Number(e.target.value))}
        className={inputClassName}
      />
    </div>
  );
}
