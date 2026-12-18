// Chop Guard schematic (strategies/chopGuard.ts), long side shown:
//   left  — a price path whose efficiency ratio (net move ÷ path length) equals Chop Min ER:
//           a path this choppy or worse is blocked. 0 = sawtooth / check off; 1 = straight line.
//   right — EMA21 and the close Chop Min EMA ATR above it (below for a negative value).
// Hover reports 'er' / 'ema'; `active` highlights one.

export type ChopPartId = 'er' | 'ema';

interface Props {
  minEr: number;
  minEmaAtr: number;
  active: ChopPartId | null;
  onHover: (id: ChopPartId | null) => void;
  color: string;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

export function ChopGuardDiagram({ minEr, minEmaAtr, active, onHover, color }: Props) {
  const op = (id: ChopPartId) => (active !== null && active !== id ? 0.3 : 1);
  const sw = (id: ChopPartId) => (active === id ? 2 : 1.3);

  // ER path: 8 alternating steps, up a / down b with a + b = 1 → ER = (a − b) / (a + b).
  const er = Math.min(1, Math.max(0, minEr));
  const a = (1 + er) / 2, b = (1 - er) / 2;
  const unit = 16, x0 = 14, dx = 16, y0 = 72;
  const pts: [number, number][] = [[x0, y0]];
  for (let i = 0; i < 8; i++) {
    const [px, py] = pts[pts.length - 1];
    pts.push([px + dx, py - (i % 2 === 0 ? a : -b) * unit]);
  }
  const [ex, ey] = pts[pts.length - 1];
  const erOff = minEr <= 0;

  // EMA side: 14px per ATR, clamped to the box.
  const emaY = 52;
  const d = Math.max(-2, Math.min(3, minEmaAtr));
  const closeY = emaY - d * 14;

  return (
    <svg viewBox="0 0 340 96" width="100%" className="block select-none" onMouseLeave={() => onHover(null)}>
      <g opacity={op('er')} style={{ cursor: 'pointer' }} onMouseEnter={() => onHover('er')} onMouseLeave={() => onHover(null)}>
        <rect x={4} y={4} width={160} height={88} fill="transparent" />
        <polyline points={pts.map(p => p.join(',')).join(' ')} fill="none" stroke={erOff ? '#9ca3af' : '#334155'} strokeWidth={sw('er')} strokeLinejoin="round" />
        <line x1={x0} y1={y0} x2={ex} y2={ey} stroke={erOff ? '#9ca3af' : color} strokeWidth={sw('er')} strokeDasharray="3 2" />
        <text x={84} y={88} fontSize={7.5} textAnchor="middle" fill={erOff ? '#9ca3af' : color}>
          {erOff ? 'E1 ER check off' : `E1 ER (net ÷ path) < ${fmt(minEr)} is blocked`}
        </text>
        <text x={ex + 4} y={ey} fontSize={7} fill="#64748b" dominantBaseline="middle">net</text>
      </g>

      <line x1={170} y1={8} x2={170} y2={88} stroke="#e2e8f0" />

      <g opacity={op('ema')} style={{ cursor: 'pointer' }} onMouseEnter={() => onHover('ema')} onMouseLeave={() => onHover(null)}>
        <rect x={176} y={4} width={160} height={88} fill="transparent" />
        <path d={`M182,${emaY + 6} C230,${emaY + 2} 270,${emaY - 2} 300,${emaY}`} fill="none" stroke="#f59e0b" strokeWidth={1.4} />
        <text x={304} y={emaY} fontSize={7} fill="#b45309" dominantBaseline="middle">EMA21</text>
        <line x1={286} y1={emaY} x2={286} y2={closeY} stroke={color} strokeWidth={sw('ema')} />
        <line x1={279} y1={closeY} x2={293} y2={closeY} stroke={color} strokeWidth={sw('ema')} />
        <circle cx={286} cy={closeY} r={2.4} fill={color} />
        <text x={254} y={88} fontSize={7.5} textAnchor="middle" fill={color}>
          {minEmaAtr >= 0
            ? `E2 long: close ≥ ${fmt(minEmaAtr)} ATR above EMA21`
            : `E2 long: up to ${fmt(-minEmaAtr)} ATR below EMA21`}
        </text>
        <text x={276} y={closeY} fontSize={7} textAnchor="end" fill="#64748b" dominantBaseline="middle">min close</text>
      </g>
    </svg>
  );
}
