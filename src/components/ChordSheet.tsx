import { Fragment, memo, useMemo } from 'react';
import { parseChordPro, type Chunk, type Line } from '../lib/chordpro';
import { isChord } from '../lib/music';

interface Props {
  chordpro: string;
  /** Map a written chord to the displayed chord (transpose/capo). */
  display?: (chord: string) => string;
  onChordTap?: (displayed: string) => void;
  monoChords?: boolean;
  fontScale?: number;
}

interface Piece {
  chord?: string;
  text: string;
}

function toWords(chunks: Chunk[]): Piece[][] {
  const pieces: Piece[] = [];
  for (const c of chunks) {
    const parts = c.text.replace(/\s{2,}/g, ' ').match(/\S*\s*/g)?.filter((p) => p.length) ?? [];
    if (!parts.length) pieces.push({ chord: c.chord, text: '' });
    parts.forEach((p, i) => pieces.push({ chord: i === 0 ? c.chord : undefined, text: p }));
  }
  const words: Piece[][] = [];
  let cur: Piece[] = [];
  for (const p of pieces) {
    cur.push(p);
    if (/\s$/.test(p.text)) {
      words.push(cur);
      cur = [];
    }
  }
  if (cur.length) words.push(cur);
  return words;
}

function LineView({ line, display, onChordTap }: { line: Line; display: (c: string) => string; onChordTap?: (c: string) => void }) {
  if (line.type === 'empty') return <div className="line" />;
  if (line.type === 'comment') return <div className={'comment ' + line.style}>{line.text}</div>;
  if (line.type === 'tab') return <>{line.text + '\n'}</>;
  const hasChords = line.chunks.some((c) => c.chord);
  const chordsOnly = hasChords && line.chunks.every((c) => !c.text.trim());
  const chordEl = (raw: string, key?: number) => {
    const shown = display(raw);
    const ok = isChord(raw) || /^(n\.?c\.?|x\d+|\||%)$/i.test(raw);
    return (
      <span
        key={key}
        className={'chord' + (ok ? '' : ' bad')}
        role={ok ? 'button' : undefined}
        title={ok ? undefined : 'Not recognized as a chord'}
        onClick={ok && onChordTap ? () => onChordTap(shown) : undefined}
      >
        {shown}
      </span>
    );
  };
  if (chordsOnly) {
    return (
      <div className="line has-chords" style={{ whiteSpace: 'pre' }}>
        {line.chunks.map((c, i) => (
          <Fragment key={i}>
            {c.chord ? chordEl(c.chord) : null}
            <span>{c.text.length > 1 ? c.text.slice(1) : ''}</span>
          </Fragment>
        ))}
      </div>
    );
  }
  const words = toWords(line.chunks);
  return (
    <div className={'line' + (hasChords ? ' has-chords' : '')}>
      {words.map((w, wi) => (
        <span className="word" key={wi}>
          {w.map((p, pi) => (
            <span className="chunk" key={pi}>
              {hasChords && (p.chord ? chordEl(p.chord) : <span className="chord">{'​'}</span>)}
              <span className="lyric">{p.text || (p.chord ? ' ' : '')}</span>
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

export const ChordSheet = memo(function ChordSheet({ chordpro, display = (c) => c, onChordTap, monoChords, fontScale = 1 }: Props) {
  const parsed = useMemo(() => parseChordPro(chordpro), [chordpro]);
  return (
    <div className={'sheet' + (monoChords ? ' mono-chords' : '')} style={{ ['--sheet-size' as string]: `calc(var(--font-size) * ${fontScale})` }}>
      {parsed.sections.map((s, si) => (
        <div key={si} className={'section ' + s.kind}>
          {s.label && <div className="section-label">{s.label}</div>}
          {s.kind === 'tab' || s.kind === 'grid' ? (
            <div className="tab-block">
              {s.lines.map((l, li) => (
                <LineView key={li} line={l} display={display} />
              ))}
            </div>
          ) : (
            s.lines.map((l, li) => <LineView key={li} line={l} display={display} onChordTap={onChordTap} />)
          )}
        </div>
      ))}
    </div>
  );
});
