import type { Voicing } from '../lib/voicings';

interface Props {
  name?: string;
  voicing: Voicing | null;
  width?: number;
  lefty?: boolean;
  notes?: string[];
}

/** SVG chord box: strings vertical (low E on the left), 5 frets shown. */
export function ChordDiagram({ name, voicing, width = 110, lefty = false, notes }: Props) {
  const strings = voicing?.frets.length ?? 6;
  const frets = 5;
  const padX = 16;
  const top = name ? 34 : 18;
  const gridW = width - padX * 2;
  const sx = gridW / (strings - 1);
  const fy = sx * 1.15;
  const gridH = fy * frets;
  const height = top + gridH + (notes ? 30 : 12);
  const xs = (i: number) => padX + (lefty ? strings - 1 - i : i) * sx;
  const base = voicing?.baseFret ?? 1;
  const r = Math.min(sx, fy) * 0.34;

  return (
    <svg className="diagram" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name ? `${name} chord diagram` : 'chord diagram'}>
      {name && (
        <text x={width / 2} y={16} textAnchor="middle" fontSize={16} fontWeight={700} fill="var(--chord)">
          {name}
        </text>
      )}
      {/* nut or base fret */}
      {base === 1 ? (
        <rect x={padX - 1} y={top - 4} width={gridW + 2} height={5} fill="var(--text)" rx={1} />
      ) : (
        <text x={padX - 6} y={top + fy * 0.65} textAnchor="end" fontSize={11} fill="var(--muted)">
          {base}
        </text>
      )}
      {Array.from({ length: frets + 1 }, (_, i) => (
        <line key={'f' + i} x1={padX} x2={padX + gridW} y1={top + i * fy} y2={top + i * fy} stroke="var(--muted)" strokeWidth={1} />
      ))}
      {Array.from({ length: strings }, (_, i) => (
        <line key={'s' + i} x1={xs(i)} x2={xs(i)} y1={top} y2={top + gridH} stroke="var(--muted)" strokeWidth={1} />
      ))}
      {!voicing && (
        <text x={width / 2} y={top + gridH / 2} textAnchor="middle" fontSize={12} fill="var(--muted)">
          unknown
        </text>
      )}
      {voicing?.barre && (
        <rect
          x={Math.min(xs(voicing.barre.from), xs(voicing.barre.to)) - r}
          y={top + (voicing.barre.fret - base + 0.5) * fy - r}
          width={Math.abs(xs(voicing.barre.to) - xs(voicing.barre.from)) + r * 2}
          height={r * 2}
          rx={r}
          fill="var(--chord)"
        />
      )}
      {voicing?.frets.map((f, i) => {
        const x = xs(i);
        if (f < 0)
          return (
            <text key={i} x={x} y={top - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">
              ×
            </text>
          );
        if (f === 0) return <circle key={i} cx={x} cy={top - 11} r={3.5} fill="none" stroke="var(--text)" strokeWidth={1.3} />;
        const y = top + (f - base + 0.5) * fy;
        if (voicing.barre && f === voicing.barre.fret && i >= voicing.barre.from && i <= voicing.barre.to) return null;
        return <circle key={i} cx={x} cy={y} r={r} fill="var(--chord)" />;
      })}
      {notes &&
        notes.map((n, i) => (
          <text key={'n' + i} x={xs(i)} y={top + gridH + 16} textAnchor="middle" fontSize={10} fill="var(--muted)">
            {n}
          </text>
        ))}
    </svg>
  );
}
