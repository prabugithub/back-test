// Schematic double bottom (or, with `top`, a mirrored double top) with every Double Sharp Base /
// Double Top setting drawn where it acts. The price path is fixed; each element's size follows
// its setting (clamped so it stays readable). Hovering an element reports its id so the card can
// highlight the matching field, and `active` highlights the element of a hovered field.
//
// Price is drawn in pattern units: 0 = the first bottom's low (B1), 1 = the neck. Bar counts are
// drawn on a √ scale (25 bars ≈ 40px) — a schematic, not a chart.

import type { ReactNode } from 'react';
import { GROUP_COLORS } from './groupColors';

export type DbPartId =
  | 'gap' | 'tol' | 'reversal'                                           // pattern
  | 'avg' | 'band' | 'left' | 'right' | 'mid' | 'height'                 // sharp first bottom
  | 'body' | 'twoBar' | 'profit';                                        // exit
export type DbGroup = 'pattern' | 'sharp' | 'exit';

export interface DbValues {
  minGap: number; maxGap: number; tolFrac: number; reversalFrac?: number;
  avgBars?: number; bandMult?: number; leftBars?: number; rightBars?: number;
  maxLeft?: number; maxRight?: number; maxMidPct?: number; minHeightBand?: number;
  revBodyMult?: number; rev2BarMult?: number; minProfitR?: number;
}

interface Props {
  v: DbValues;
  groups: DbGroup[];
  /** Mirror into a double top (T1 / T2, neck below). */
  top?: boolean;
  active: DbPartId | null;
  onHover: (id: DbPartId | null) => void;
  /** Field markers drawn in front of each element's label, e.g. { gap: 'A1 A2' }. */
  marks?: Partial<Record<DbPartId, string>>;
}

const W = 340, H = 180;
const X_B1 = 118, X_NECK = 190, X_B2 = 270;
const OFF = '#9ca3af';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const barsPx = (n: number, k: number, lo: number, hi: number) => clamp(Math.sqrt(Math.max(0, n)) * k, lo, hi);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

// Fixed schematic path: (x, price in pattern units).
const PATH: [number, number][] = [
  [8, 0.85], [30, 0.95], [52, 0.7], [72, 0.78], [96, 0.42], [X_B1, 0],
  [134, 0.45], [150, 0.62], [166, 0.82], [X_NECK, 1], [208, 0.76], [224, 0.82],
  [246, 0.4], [X_B2, 0.03], [290, 0.36], [306, 0.3], [334, 0.92],
];

export function DoubleBottomDiagram({ v, groups, top = false, active, onHover, marks = {} }: Props) {
  const show = (g: DbGroup) => groups.includes(g);
  // Pattern units → y. Bottom: B1 at y 130, neck at y 40. Top: mirrored (T1 at 40, neck at 130).
  const py = (p: number) => (top ? 40 + p * 90 : 130 - p * 90);
  const s = top ? -1 : 1; // +1 = "beyond the level" is downward on screen
  const yL = py(0);

  const el = (id: DbPartId, color: string, hit: [number, number, number, number], children: ReactNode, off = false) => {
    const dim = active !== null && active !== id;
    return (
      <g
        key={id}
        opacity={dim ? 0.3 : 1}
        style={{ cursor: 'pointer', transition: 'opacity 120ms' }}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={() => onHover(null)}
        stroke={off ? OFF : color}
        fill={off ? OFF : color}
        strokeWidth={active === id ? 2 : 1.2}
      >
        <rect x={hit[0]} y={hit[1]} width={hit[2]} height={hit[3]} fill="transparent" stroke="none" />
        {children}
      </g>
    );
  };
  const label = (id: DbPartId, x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end' = 'middle') => (
    <text x={x} y={y} fontSize={7.5} textAnchor={anchor} stroke="none" dominantBaseline="middle">
      {marks[id] ? `${marks[id]} ` : ''}{text}
    </text>
  );
  const bracket = (x1: number, x2: number, y: number, tick: number) =>
    `M${x1},${y - tick} L${x1},${y} L${x2},${y} L${x2},${y - tick}`;

  const P = GROUP_COLORS.pattern, S = GROUP_COLORS.sharp, E = GROUP_COLORS.exit;
  const tag = top ? 'T' : 'B';

  // ── Sharp geometry ──
  const bandMult = v.bandMult ?? 3;
  const bandF = clamp(bandMult * 0.065, 0.02, 0.45);
  const avgF = bandF / Math.max(bandMult, 0.01); // one average bar range, in pattern units
  const lw = barsPx(v.leftBars ?? 25, 8, 6, 90);
  const rw = barsPx(v.rightBars ?? 25, 8, 6, 120);
  const rEnd = Math.min(X_B1 + 2 + rw, X_NECK);
  const avgW = barsPx(v.avgBars ?? 100, 9, 10, 108);
  const dots = (n: number, x1: number, x2: number) => {
    const k = Math.min(8, Math.max(0, Math.floor(n)));
    return Array.from({ length: k }, (_, i) => (
      <circle key={i} cx={x1 + ((i + 0.5) * (x2 - x1)) / k} cy={py(bandF / 2)} r={1.6} stroke="none" />
    ));
  };
  const midOff = (v.maxMidPct ?? 30) >= 100;
  const hBands = v.minHeightBand ?? 2;
  const hTop = clamp(hBands * bandF, 0, 1.08);

  // ── Pattern geometry ──
  const tol = clamp(v.tolFrac, 0, 1);
  const tolLo = Math.min(tol, 0.4); // beyond the level: kept inside the frame
  const rev = clamp(v.reversalFrac ?? 0.5, 0, 1.2);

  // ── Exit geometry ──
  const body = v.revBodyMult ?? 2, two = v.rev2BarMult ?? 4, minR = v.minProfitR ?? 7;
  const bodyTop = clamp(0.02 + body * avgF, 0.02, 0.9);
  const twoTop = clamp(two * avgF, 0, 0.95);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block select-none" onMouseLeave={() => onHover(null)}>
      {/* neck + level guides */}
      <line x1={150} y1={py(1)} x2={336} y2={py(1)} stroke="#cbd5e1" strokeDasharray="3 3" />
      <text x={336} y={py(1) - s * 6} fontSize={7} textAnchor="end" fill="#94a3b8">neck</text>
      <line x1={X_B1} y1={yL} x2={X_B2 + 20} y2={yL} stroke="#e2e8f0" strokeDasharray="2 3" />

      {/* sharp: near-band shading under everything else */}
      {show('sharp') && el('band', S, [X_B1 - lw, Math.min(yL, py(bandF)), rEnd - X_B1 + lw, Math.abs(yL - py(bandF))], (
        <>
          <rect x={X_B1 - lw} y={Math.min(yL, py(bandF))} width={rEnd - X_B1 + lw} height={Math.abs(yL - py(bandF))}
            opacity={0.18} stroke="none" />
          {X_B1 - lw - 3 >= 64
            ? label('band', X_B1 - lw - 3, py(bandF / 2), `band ${fmt(bandMult)}×avg`, 'end')
            : label('band', X_B1 - lw + 2, py(bandF) - s * 5, `band ${fmt(bandMult)}×avg`, 'start')}
        </>
      ))}

      {/* price path */}
      <polyline points={PATH.map(([x, p]) => `${x},${py(p)}`).join(' ')} fill="none" stroke="#334155" strokeWidth={1.4} strokeLinejoin="round" />
      <text x={X_B1} y={yL + s * 20} fontSize={8} fontWeight={700} textAnchor="middle" fill="#334155">{tag}1</text>
      <text x={X_B2} y={yL + s * 20} fontSize={8} fontWeight={700} textAnchor="middle" fill="#334155">{tag}2</text>

      {show('sharp') && (
        <>
          {el('left', S, [X_B1 - lw, Math.min(yL, yL + s * 18), lw, 18], (
            <>
              <path d={bracket(X_B1 - lw, X_B1 - 1, yL + s * 5, s * 3)} fill="none" />
              {dots(v.maxLeft ?? 3, X_B1 - lw, X_B1 - 2)}
              {label('left', X_B1 - 6, yL + s * 13, `L ${v.leftBars ?? 25} · ≤${v.maxLeft ?? 3}`, 'end')}
            </>
          ))}
          {el('right', S, [X_B1 + 2, Math.min(yL, yL + s * 18), X_B1 + 2 + rw - (X_B1 + 2), 18], (
            <>
              <path d={bracket(X_B1 + 2, rEnd, yL + s * 5, s * 3)} fill="none" />
              {X_B1 + 2 + rw > X_NECK && (
                <line x1={X_NECK} y1={yL + s * 5} x2={X_B1 + 2 + rw} y2={yL + s * 5} stroke={OFF} strokeDasharray="2 2" />
              )}
              {dots(v.maxRight ?? 3, X_B1 + 3, rEnd)}
              {label('right', X_B1 + 6, yL + s * 13, `R ${v.rightBars ?? 25} · ≤${v.maxRight ?? 3}`, 'start')}
            </>
          ))}
          {el('avg', S, [X_B1 - avgW, 148, avgW, 16], (
            <>
              <path d={bracket(X_B1 - avgW, X_B1 - 8, 153, 3)} fill="none" />
              {label('avg', X_B1 - avgW / 2, 160, `avg range ${v.avgBars ?? 100} bars`)}
            </>
          ))}
          {el('mid', S, [X_B1 + 8, 148, X_B2 - X_B1 - 16, 16], (
            <>
              <path d={bracket(X_B1 + 8, X_B2 - 8, 153, 3)} fill="none" strokeDasharray={midOff ? '2 2' : undefined} />
              {label('mid', (X_B1 + X_B2) / 2, 160, midOff ? 'mid off' : `mid ≤${fmt(v.maxMidPct ?? 30)}% in band`)}
            </>
          ), midOff)}
          {el('height', S, [X_NECK + 4, Math.min(yL, py(hTop)), 22, Math.abs(yL - py(hTop))], (
            <>
              <line x1={X_NECK + 10} y1={yL} x2={X_NECK + 10} y2={py(hTop)} strokeDasharray={hBands <= 0 ? '2 2' : undefined} />
              {Array.from({ length: Math.min(12, Math.floor(hBands)) }, (_, i) => (
                <line key={i} x1={X_NECK + 7} y1={py((i + 1) * bandF)} x2={X_NECK + 13} y2={py((i + 1) * bandF)} />
              ))}
              {label('height', X_NECK + 15, py(hBands <= 0 ? 0.25 : Math.min(hTop / 2, 0.25)), hBands <= 0 ? 'height off' : `≥${fmt(hBands)} bands`, 'start')}
            </>
          ), hBands <= 0)}
        </>
      )}

      {show('pattern') && (
        <>
          {el('gap', P, [X_B1, 164, X_B2 - X_B1, 16], (
            <>
              <path d={bracket(X_B1, X_B2, 169, 4)} fill="none" />
              {label('gap', (X_B1 + X_B2) / 2, 175, `gap ${v.minGap}–${v.maxGap} bars`)}
            </>
          ))}
          {el('tol', P, [X_B2 - 18, Math.min(py(tol), py(-tolLo)), 36, Math.abs(py(tol) - py(-tolLo))], (
            <>
              <rect x={X_B2 - 16} y={Math.min(py(tol), py(-tolLo))} width={32} height={Math.abs(py(tol) - py(-tolLo))}
                fill="none" strokeDasharray="3 2" />
              {label('tol', X_B2 + 19, py(tol), `±${fmt(v.tolFrac)}h`, 'start')}
            </>
          ))}
          {v.reversalFrac !== undefined && el('reversal', P, [X_B2 + 4, py(rev) - 5, 66, 10], (
            <>
              <line x1={X_B2 + 6} y1={py(rev)} x2={336} y2={py(rev)} strokeDasharray="4 2" />
              {label('reversal', X_B2 + 6, py(rev) - s * 5, `rev ${fmt(v.reversalFrac)}h`, 'start')}
            </>
          ))}
        </>
      )}

      {show('exit') && (
        <>
          {el('body', E, [X_B1 + 3, Math.min(py(0.02), py(bodyTop)), 8, Math.abs(py(0.02) - py(bodyTop))], (
            <>
              <rect x={X_B1 + 5} y={Math.min(py(0.02), py(bodyTop))} width={4} height={Math.abs(py(0.02) - py(bodyTop))}
                fillOpacity={0.6} />
              {label('body', X_B1 + 19, py(twoTop) - s * 12, body <= 0 ? 'body off' : `body ≥${fmt(body)}×avg`, 'start')}
            </>
          ), body <= 0)}
          {el('twoBar', E, [X_B1 + 11, Math.min(yL, py(twoTop)), 8, Math.max(4, Math.abs(yL - py(twoTop)))], (
            <>
              <line x1={X_B1 + 15} y1={yL} x2={X_B1 + 15} y2={py(twoTop)} strokeDasharray={two <= 0 ? '2 2' : undefined} />
              <circle cx={X_B1 + 15} cy={py(twoTop)} r={1.8} stroke="none" />
              {label('twoBar', X_B1 + 19, py(twoTop) - s * 3, two <= 0 ? '2-bar off' : `2-bar ≥${fmt(two)}×avg`, 'start')}
            </>
          ), two <= 0)}
          {el('profit', E, [X_B2 - 6, yL - 6, 66, 12], (
            <>
              <circle cx={X_B2} cy={py(0.03)} r={3.2} fill="none" strokeWidth={1.6} />
              {label('profit', X_B2 + 19, yL + s * 8, minR <= 0 ? 'exit >0R' : `exit ≥${fmt(minR)}R`, 'start')}
            </>
          ))}
        </>
      )}
    </svg>
  );
}
