// Retrace Guard schematic (strategies/retraceGuard.ts), short side shown: a major leg from H down
// to the major low L, then a bounce of N decent bull bars. A short trigger whose close sits in the
// shaded zone (Retrace Frac → Retrace Max of the leg) is blocked; below it the bounce failed,
// above it the low is stale — both allowed. A long is the mirror off a major high.
// Price is in leg units: 0 = L, 1 = H.

import type { ReactNode } from 'react';

export type RetracePartId = 'leg' | 'frac' | 'max' | 'bars' | 'body';

interface Props {
  minLegPct: number; frac: number; maxFrac: number; bars: number; bodyMult: number;
  active: RetracePartId | null;
  onHover: (id: RetracePartId | null) => void;
  color: string;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

export function RetraceGuardDiagram({ minLegPct, frac, maxFrac, bars, bodyMult, active, onHover, color }: Props) {
  const py = (f: number) => 136 - f * 72;      // L at y 136, H at y 64, 1.5 × leg at y 28
  const show = (f: number) => Math.max(0, Math.min(1.5, f));
  const fracShow = Math.min(1.3, show(frac));
  const yFrac = py(fracShow), yMax = py(Math.min(1.5, Math.max(fracShow + 0.15, show(maxFrac))));
  const op = (id: RetracePartId) => (active !== null && active !== id ? 0.3 : 1);
  const sw = (id: RetracePartId) => (active === id ? 2 : 1.2);
  const g = (id: RetracePartId, hit: [number, number, number, number], children: ReactNode) => (
    <g opacity={op(id)} style={{ cursor: 'pointer' }} onMouseEnter={() => onHover(id)} onMouseLeave={() => onHover(null)}>
      <rect x={hit[0]} y={hit[1]} width={hit[2]} height={hit[3]} fill="transparent" />
      {children}
    </g>
  );

  // Bounce: N bull candles from L up to the Retrace Frac level; body width grows with Body ×.
  const n = Math.max(1, Math.min(8, Math.floor(bars)));
  const xL = 112, step = 12;
  const rise = (py(0) - yFrac) / n;
  const bw = Math.max(2, Math.min(8, 2 + bodyMult * 2));
  const candles = Array.from({ length: n }, (_, i) => {
    const x = xL + 10 + i * step;
    const y1 = py(0) - i * rise - 2, y2 = py(0) - (i + 1) * rise;
    return { x, top: Math.min(y1, y2), h: Math.max(2, Math.abs(y1 - y2)) };
  });
  const xEnd = xL + 10 + n * step;

  return (
    <svg viewBox="0 0 340 164" width="100%" className="block select-none" onMouseLeave={() => onHover(null)}>
      {/* blocking zone */}
      {g('max', [150, yMax - 4, 186, 8], (
        <>
          <rect x={150} y={yMax} width={186} height={Math.max(1, yFrac - yMax)} fill={color} opacity={0.12} />
          <line x1={150} y1={yMax} x2={336} y2={yMax} stroke={color} strokeWidth={sw('max')} strokeDasharray="4 2" />
          <text x={336} y={yMax - 5} fontSize={7.5} textAnchor="end" fill={color}>R3 max {fmt(maxFrac)} × leg{maxFrac > 1.5 ? ' ↑' : ''}</text>
        </>
      ))}
      <text x={300} y={(yMax + yFrac) / 2} fontSize={8} fontWeight={700} textAnchor="middle" fill={color} dominantBaseline="middle">short blocked</text>
      <text x={152} y={yMax - 5} fontSize={7} fill="#16a34a">allowed — low is stale ↑</text>
      <text x={300} y={yFrac + 12} fontSize={7} textAnchor="middle" fill="#16a34a">allowed — bounce failed</text>

      {/* leg H → L */}
      {g('leg', [10, py(1) - 6, xL - 4, py(0) - py(1) + 12], (
        <>
          <polyline points={`14,${py(0.9)} 30,${py(1)} 48,${py(0.72)} 62,${py(0.8)} 86,${py(0.3)} 96,${py(0.38)} ${xL},${py(0)}`}
            fill="none" stroke="#334155" strokeWidth={sw('leg')} strokeLinejoin="round" />
          <line x1={30} y1={py(1)} x2={30} y2={py(0)} stroke={color} strokeWidth={sw('leg')} />
          <text x={34} y={(py(1) + py(0)) / 2 + 10} fontSize={7.5} fill={color}>R1 leg ≥ {fmt(minLegPct)}%</text>
          <text x={30} y={py(1) - 5} fontSize={8} fontWeight={700} textAnchor="middle" fill="#334155">H</text>
          <text x={xL - 4} y={py(0) + 4} fontSize={8} fontWeight={700} textAnchor="end" fill="#334155">L</text>
        </>
      ))}

      {/* Retrace Frac level */}
      {g('frac', [xL, yFrac - 4, 224, 8], (
        <>
          <line x1={xL} y1={yFrac} x2={336} y2={yFrac} stroke={color} strokeWidth={sw('frac')} />
          <text x={xL + 2} y={yFrac - 5} fontSize={7.5} fill={color}>R2 arm at {fmt(frac)} × leg</text>
        </>
      ))}

      {/* bounce bars */}
      {g('bars', [xL + 4, yFrac, xEnd - xL, py(0) - yFrac], (
        <>
          {candles.map((c, i) => (
            <rect key={i} x={c.x - bw / 2} y={c.top} width={bw} height={c.h} fill="#22c55e" stroke="#15803d"
              strokeWidth={active === 'bars' ? 1.2 : 0.6} />
          ))}
          <text x={xL + 6} y={py(0) + 11} fontSize={7.5} textAnchor="start" fill={color}>R4 {bars} bull bars in a row</text>
        </>
      ))}
      {g('body', [xL + 4, py(0) + 16, xEnd - xL + 30, 12], (
        <text x={xL + 6} y={py(0) + 22} fontSize={7.5} textAnchor="start" fill={color}>
          R5 each body ≥ {fmt(bodyMult)}× avg body
        </text>
      ))}
    </svg>
  );
}
